        window.GoogleDriveAPI = (() => {
            const TOKEN_KEY = 'sagak_drive_token';
            const EXPIRY_KEY = 'sagak_drive_token_expiry';
            const EXPIRY_MARGIN = 30000;
            const AUTH_EXPIRED_MESSAGE = 'Google 로그인 세션이 만료되었습니다. 다시 로그인해주세요.';

            const makeAuthError = (cause, message) => {
                const err = new Error(message || AUTH_EXPIRED_MESSAGE);
                err.code = 'AUTH_REQUIRED';
                err.cause = cause;
                return err;
            };

            const notifyAuthExpired = () => {
                try {
                    window.dispatchEvent(new CustomEvent('sagak:auth-expired'));
                } catch (e) {}
            };

            const clearToken = () => {
                if (api._refreshTimer) clearTimeout(api._refreshTimer);
                api.accessToken = null;
                api.tokenExpiresAt = 0;
                try {
                    sessionStorage.removeItem(TOKEN_KEY);
                    sessionStorage.removeItem(EXPIRY_KEY);
                } catch (e) {}
            };

            const api = {
                accessToken: sessionStorage.getItem(TOKEN_KEY) || null,
                tokenExpiresAt: parseInt(sessionStorage.getItem(EXPIRY_KEY) || '0', 10),

                isAuthError(error) {
                    return !!error && (error.code === 'AUTH_REQUIRED' || error.status === 401);
                },

                requestAccessToken(interactive) {
                    return new Promise((resolve, reject) => {
                        if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
                            reject(new Error('Google 인증 스크립트를 아직 불러오지 못했습니다. 잠시 후 다시 시도해주세요.'));
                            return;
                        }
                        try {
                            const client = window.google.accounts.oauth2.initTokenClient({
                                client_id: window.GOOGLE_CLIENT_ID,
                                scope: window.GOOGLE_DRIVE_SCOPE,
                                callback: (resp) => {
                                    if (!resp || resp.error) {
                                        reject(makeAuthError(
                                            resp && resp.error ? new Error(resp.error) : null,
                                            '로그인이 취소되었습니다.'
                                        ));
                                        return;
                                    }
                                    api.accessToken = resp.access_token;
                                    api.tokenExpiresAt = Date.now() + (parseInt(resp.expires_in || '3600', 10) * 1000) - EXPIRY_MARGIN;
                                    try {
                                        sessionStorage.setItem(TOKEN_KEY, api.accessToken);
                                        sessionStorage.setItem(EXPIRY_KEY, api.tokenExpiresAt.toString());
                                    } catch (e) {}
                                    api.scheduleRefresh();
                                    resolve(api.accessToken);
                                },
                                error_callback: (err) => {
                                    reject(makeAuthError(
                                        err instanceof Error ? err : new Error((err && err.type) || ''),
                                        interactive
                                            ? '로그인 창이 닫혔거나 취소되었습니다.'
                                            : AUTH_EXPIRED_MESSAGE
                                    ));
                                }
                            });
                            client.requestAccessToken(interactive ? { prompt: 'select_account' } : { prompt: 'none' });
                        } catch (e) {
                            reject(makeAuthError(e));
                        }
                    });
                },

                // 기본은 조용한(silent) 갱신만 시도한다.
                // 팝업은 반드시 사용자의 클릭(제스처) 안에서 열어야 차단되지 않으므로,
                // 실패 시 AUTH_REQUIRED 오류를 던져 UI에서 재로그인 창을 띄우게 한다.
                async ensureAccessToken(options) {
                    const interactive = !!(options && options.interactive);
                    if (api.accessToken && Date.now() < api.tokenExpiresAt) return api.accessToken;
                    try {
                        return await api.requestAccessToken(false);
                    } catch (silentError) {
                        if (interactive) {
                            try {
                                return await api.requestAccessToken(true);
                            } catch (interactiveError) {
                                throw makeAuthError(interactiveError);
                            }
                        }
                        throw makeAuthError(silentError);
                    }
                },

                // 탭 복귀/포커스 시 만료 여부를 확인한다. 실패하면 재로그인 이벤트를 보낸다.
                async refreshIfNeeded() {
                    if (api.accessToken && Date.now() < api.tokenExpiresAt) return true;
                    // 이 탭에서 발급받은 토큰 기록이 없으면 조용히 넘어간다.
                    if (!api.accessToken && !api.tokenExpiresAt) return false;
                    try {
                        await api.requestAccessToken(false);
                        return true;
                    } catch (e) {
                        clearToken();
                        notifyAuthExpired();
                        return false;
                    }
                },

                scheduleRefresh() {
                    if (api._refreshTimer) clearTimeout(api._refreshTimer);
                    const timeLeft = api.tokenExpiresAt - Date.now() - 120000;
                    if (timeLeft <= 0) return;
                    api._refreshTimer = setTimeout(async () => {
                        try {
                            await api.requestAccessToken(false);
                        } catch (e) {
                            // 자동 팝업은 차단되므로 시도하지 않고 UI에 알린다.
                            clearToken();
                            notifyAuthExpired();
                        }
                    }, timeLeft);
                },

                revoke() {
                    const token = api.accessToken;
                    clearToken();
                    if (token && window.google && window.google.accounts && window.google.accounts.oauth2) {
                        window.google.accounts.oauth2.revoke(token, () => {});
                    }
                },

                async _checkResponse(res, fallbackMessage) {
                    if (res.ok) return res;
                    let text = '';
                    try { text = await res.text(); } catch (e) {}
                    let detail = '';
                    try {
                        const parsed = JSON.parse(text);
                        detail = (parsed && parsed.error && parsed.error.message) || '';
                    } catch (e) {
                        detail = text;
                    }
                    const isAuthFailure = res.status === 401 ||
                        (res.status === 403 && /invalid.?credentials|unauthenticated|insufficient/i.test(text));
                    if (isAuthFailure) {
                        const err = makeAuthError(new Error(detail || String(res.status)));
                        err.status = res.status;
                        throw err;
                    }
                    throw new Error(fallbackMessage + (detail ? ': ' + detail : ''));
                },

                async fetchProfile(token) {
                    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                        headers: { Authorization: `Bearer ${token}` }
                    });
                    await api._checkResponse(res, '사용자 정보를 가져오지 못했습니다.');
                    return res.json();
                },

                async findFile(token, filename) {
                    const q = encodeURIComponent(`name = '${filename.replace(/'/g, "\\'")}' and trashed = false`);
                    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name,modifiedTime)`, {
                        headers: { Authorization: `Bearer ${token}` }
                    });
                    await api._checkResponse(res, '드라이브 조회에 실패했습니다.');
                    const data = await res.json();
                    return data.files || [];
                },

                async uploadJson(token, filename, jsonObj, existingFileId) {
                    const metadata = { name: filename, mimeType: 'application/json' };
                    const boundary = 'sagak_' + Date.now();
                    const body =
                        `--${boundary}\r\n` +
                        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
                        JSON.stringify(metadata) + `\r\n` +
                        `--${boundary}\r\n` +
                        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
                        JSON.stringify(jsonObj) + `\r\n` +
                        `--${boundary}--`;

                    const url = existingFileId
                        ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart`
                        : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;
                    const res = await fetch(url, {
                        method: existingFileId ? 'PATCH' : 'POST',
                        headers: {
                            Authorization: `Bearer ${token}`,
                            'Content-Type': `multipart/related; boundary=${boundary}`
                        },
                        body
                    });
                    await api._checkResponse(res, '드라이브 저장에 실패했습니다.');
                    return res.json();
                },

                async downloadFile(token, fileId) {
                    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
                        headers: { Authorization: `Bearer ${token}` }
                    });
                    await api._checkResponse(res, '드라이브 파일을 불러오지 못했습니다.');
                    return res.json();
                }
            };

            if (api.accessToken && api.tokenExpiresAt) {
                api.scheduleRefresh();
            }

            return api;
        })();
