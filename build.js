// Run with node build.js or deno run --allow-env --allow-read --allow-write --allow-run=deno build.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import { execFileSync } from 'node:child_process';
const tmp = fs.mkdtempSync(path.join(__dirname, '.build-'));
try {
    const input = path.join(tmp, 'app.jsx');
    const output = path.join(tmp, 'bundle.js');
    fs.copyFileSync(path.join(__dirname, 'src/app.js'), input);
    execFileSync('deno', ['bundle', '--no-config', '--no-remote', '--no-npm', '--format=iife',
        '--platform=browser', '--minify', input, '-o', output], { stdio: 'inherit' });
    execFileSync('deno', ['run', '--no-lock', '--allow-sys', '--allow-read', '--allow-env',
        '--allow-write=' + tmp, 'npm:tailwindcss@3.4.17', '-c', 'tailwind.config.cjs',
        '-i', 'src/tailwind.css', '-o', path.join(tmp, 'style.css'), '--minify'],
        { cwd: __dirname, stdio: 'inherit' });
    fs.renameSync(path.join(tmp, 'style.css'), path.join(__dirname, 'src/tailwind.compiled.css'));
    fs.renameSync(output, path.join(__dirname, 'src/app.compiled.js'));
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
