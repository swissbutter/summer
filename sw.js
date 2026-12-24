const CACHE_NAME = 'summer-editor-v1.6';

// 캐시 가능한 외부 정적 리소스 호스트만 허용한다.
// Google API(googleapis.com)나 인증(accounts.google.com) 응답은 절대 캐시하지 않는다.
const CACHEABLE_HOSTS = new Set([
    'unpkg.com',
    'cdn.jsdelivr.net',

    'fonts.googleapis.com',
    'fonts.gstatic.com',
    'hangeul.pstatic.net',
]);

// 캐시할 핵심 파일 목록
const CORE_ASSETS = [
    './',
    './index.html',
    './manifest.json',
    './icon-192.png',
    './icon-512.png',
    './sagak_icon.png',
    './src/config.js',
    './src/tailwind.compiled.css?v=1.2.5',
    './src/styles.css?v=1.2.3',
    './src/data.js?v=1.2.3',
    './src/google-drive.js?v=1.2.5',
    './src/sagak-crypto.js?v=1.2.5',
    './src/app.compiled.js?v=1.2.5',
];

// 설치: 핵심 파일 캐시
self.addEventListener('install', (e) => {
    e.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(CORE_ASSETS);
        }).then(() => self.skipWaiting())
    );
});

// 활성화: 구버전 캐시 삭제
self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys
                    .filter((key) => key.startsWith('summer-editor-v') && key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            )
        ).then(() => self.clients.claim())
    );
});

// 요청 처리: 네트워크 우선 및 캐시 폴백, CDN 캐싱
self.addEventListener('fetch', (e) => {
    const url = e.request.url;

    // GET 요청만 캐싱
    if (e.request.method !== 'GET') return;

    let requestUrl;
    try {
        requestUrl = new URL(url);
    } catch {
        return;
    }

    // API 응답은 캐시하지 않는다 (원고/사용자 데이터 보호)
    if (requestUrl.pathname.startsWith('/api/')) return;

    // 인증 헤더가 포함된 요청(Drive API 등)은 서비스 워커가 가로채지 않는다.
    if (e.request.headers.get('Authorization')) return;

    // 외부 CDN 정적 리소스만 캐싱 (Stale-While-Revalidate)
    if (requestUrl.origin !== self.location.origin) {
        if (!CACHEABLE_HOSTS.has(requestUrl.hostname)) return;

        e.respondWith(
            caches.match(e.request).then((cached) => {
                const networkFetch = fetch(e.request).then((response) => {
                    if (response && response.status === 200) {
                        const clone = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
                    }
                    return response;
                }).catch(() => cached);

                return cached || networkFetch;
            })
        );
        return;
    }

    if (!CORE_ASSETS.some(asset => new URL(asset, self.registration.scope).href === url)) return;
    // 로컬 파일 (app.compiled.js, styles.css 등)은 항상 네트워크 최신 우선 + 실패시 캐시
    e.respondWith(
        fetch(e.request).then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
                const clone = response.clone();
                caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
            }
            return response;
        }).catch(() => caches.match(e.request))
    );
});
