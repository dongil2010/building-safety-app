/**
 * PC용 스마트 안전점검 — Electron 창.
 * 로컬 정적 리소스(HTML, JS, CSS, 템플릿 등)를 앱 내부에 완전 내장하여 로컬 서버(127.0.0.1)로 구동.
 * 폰·태블릿 설치 파일 업데이트는 Firebase Storage (js/core/mobile-app-update.js).
 *
 * 실행: npm run electron
 * 설치 파일: npm run electron:dist
 */
const { app, BrowserWindow, dialog, shell, net, ipcMain } = require('electron');

const REMOTE_URL = 'https://dongil2010.github.io/building-safety-app/';
// 2026-12-02 A-6: 내장 서버 포트를 고정 — 브라우저 저장소(localStorage·IndexedDB)는 주소+포트 단위라, 예전처럼
// 실행할 때마다 아무 포트(0)를 쓰면 오프라인으로 켤 때마다 빈 저장소가 열려 그동안 한 작업이 안 보였다.
// 이 포트를 다른 프로그램이 쓰고 있으면 그때만 아무 포트로.
const LOCAL_PORT = 37645;

/* ---- 보안 확인(2026-12-02 A-6) — 순수 함수, scripts/test-electron-guards.js 가 따로 돌린다 ---- */
/** 요청 경로 → 내줄 파일 경로. 폴더 밖·점(.)으로 시작하는 경로·잘못된 % 는 null */
function resolveServedPath(rootDir, rawPathname) {
    let pathname;
    try { pathname = decodeURIComponent(rawPathname || '/'); } catch (_) { return null; }
    if (pathname === '/' || pathname === '') pathname = '/index.html';
    if (pathname.indexOf(String.fromCharCode(0)) >= 0) return null;
    const root = path.resolve(rootDir);
    const filePath = path.resolve(root, '.' + path.sep + pathname.replace(/^[\/]+/, ''));
    const rel = path.relative(root, filePath);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    if (rel.split(/[\/]/).some(function (seg) { return seg.charAt(0) === '.'; })) return null;
    return filePath;
}
/** 바깥 브라우저로 열어도 되는 주소(웹 주소만 — file:·smb: 등은 OS가 프로그램을 실행할 수 있다) */
function isExternalOpenable(url) {
    try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:'; } catch (_) { return false; }
}
/** 우리 앱 화면 주소인가 — 배포 주소(그 저장소 경로만)·실제로 연 주소(appStartUrl)와 같은 출처만 */
function isTrustedAppUrl(urlStr, startUrl) {
    try {
        const u = new URL(urlStr);
        const remote = new URL(REMOTE_URL);
        if (u.origin === remote.origin) return u.pathname.indexOf(remote.pathname) === 0;
        if (startUrl) {
            const st = new URL(startUrl);
            if (st.origin !== remote.origin && u.origin === st.origin) return true;
        }
        return false;
    } catch (_) { return false; }
}

/** 배포된 웹 최신판에 닿는지 확인(오프라인이면 내장 파일로 실행). */
function remoteReachable(timeoutMs) {
    return new Promise(function (resolve) {
        let done = false;
        const finish = function (ok) { if (!done) { done = true; resolve(ok); } };
        try {
            const req = net.request({ url: REMOTE_URL + 'web-version.json?t=' + Date.now(), cache: 'no-store' });
            req.on('response', function (res) { finish(res.statusCode >= 200 && res.statusCode < 400); res.on('data', function () {}); });
            req.on('error', function () { finish(false); });
            req.end();
        } catch (_) { finish(false); }
        setTimeout(function () { finish(false); }, timeoutMs);
    });
}
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.hwpx': 'application/octet-stream',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain; charset=utf-8'
};

let localServer = null;
let localServerPromise = null;
let quitConfirmed = false;

/**
 * 내장 서버는 한 번만 띄운다. did-fail-load가 여러 번 나도 이미 떠 있는(또는 뜨는 중인) 서버를 다시 쓴다 —
 * 예전엔 매번 새로 띄워 고정 포트(37645)가 겹쳐 임의 포트로 밀렸고, 출처가 바뀌어 저장 데이터(localStorage)가 따로 놀았다.
 */
function ensureLocalServer(rootDir) {
    if (!localServerPromise) {
        localServerPromise = startLocalServer(rootDir).then(function (res) {
            localServer = res.server;
            return res;
        }).catch(function (err) {
            localServerPromise = null;
            throw err;
        });
    }
    return localServerPromise;
}

function startLocalServer(rootDir) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            let parsedUrl;
            try { parsedUrl = new URL(req.url, 'http://127.0.0.1'); } catch (_) { parsedUrl = null; }
            // 2026-12-02 A-6: 잘못된 %·폴더 밖(옆 폴더 포함)·점 경로는 403 — 예전엔 잘못된 %로 앱 전체가 죽었다
            const filePath = parsedUrl ? resolveServedPath(rootDir, parsedUrl.pathname) : null;
            if (!filePath) {
                res.statusCode = 403;
                res.end('Forbidden');
                return;
            }

            fs.readFile(filePath, (err, data) => {
                if (err) {
                    res.statusCode = 404;
                    res.end('Not Found');
                    return;
                }
                const ext = path.extname(filePath).toLowerCase();
                res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
                res.setHeader('Cache-Control', 'no-cache');
                res.end(data);
            });
        });

        let triedFixed = false;
        const onListening = () => {
            const port = server.address().port;
            resolve({ server, port, url: `http://127.0.0.1:${port}/index.html` });
        };
        server.on('error', (err) => {
            if (!triedFixed && err && err.code === 'EADDRINUSE') {
                triedFixed = true;
                server.listen(0, '127.0.0.1', onListening);
                return;
            }
            reject(err);
        });
        server.listen(LOCAL_PORT, '127.0.0.1', onListening);
    });
}

function decodeTasklistOutput(out) {
    const buf = Buffer.isBuffer(out) ? out : Buffer.from(String(out), 'latin1');
    if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.toString('utf16le');
    let zeros = 0;
    const sample = Math.min(buf.length, 80);
    for (let i = 1; i < sample; i += 2) {
        if (buf[i] === 0) zeros += 1;
    }
    if (sample > 8 && zeros > sample / 4) return buf.toString('utf16le');
    return buf.toString('latin1');
}

/** 설치/제거 프로세스가 있으면 종료 질문을 띄우지 않고 바로 닫는다. */
function installerIsRunning() {
    if (process.platform !== 'win32') return false;
    try {
        const out = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], {
            windowsHide: true,
            timeout: 4000
        });
        const text = decodeTasklistOutput(out);
        return /Setup\s*\d+\.\d+/.test(text)
            || /old-uninstaller\.exe/i.test(text)
            || /Uninstall\s/.test(text);
    } catch (err) {
        return false;
    }
}

function createWindow(startUrl) {
    const win = new BrowserWindow({
        width: 1440,
        height: 900,
        minWidth: 1024,
        minHeight: 700,
        title: '스마트 안전점검',
        icon: path.join(__dirname, '..', 'branding', 'icon.png'),
        autoHideMenuBar: true,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            preload: path.join(__dirname, 'preload.js')
        }
    });

    win.on('close', function (event) {
        if (quitConfirmed) return;
        if (installerIsRunning()) {
            quitConfirmed = true;
            app.exit(0);
            return;
        }
        event.preventDefault();
        const choice = dialog.showMessageBoxSync(win, {
            type: 'warning',
            buttons: ['종료', '취소'],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
            title: '스마트 안전점검',
            message: '프로그램을 종료할까요?',
            detail: '저장이 끝나지 않았으면 취소를 누르고 잠시 기다리세요.'
        });
        if (choice === 0) {
            quitConfirmed = true;
            win.close();
        }
    });

    win.webContents.on('did-fail-load', function (e, code, desc, url, isMainFrame) {
        if (!isMainFrame || startUrl !== REMOTE_URL || code === -3) return;
        ensureLocalServer(path.resolve(__dirname, '..')).then(function (res) {
            appStartUrl = res.url;
            win.loadURL(res.url);
        }).catch(function () {});
    });
    // 첫 화면(index.html)만 캐시를 다시 확인한다 — 나머지 파일은 ?v= 토큰으로 바뀌므로 HTTP 캐시를 그대로 쓴다
    win.loadURL(startUrl, startUrl === REMOTE_URL ? { extraHeaders: 'pragma: no-cache\n' } : undefined);
    win.webContents.setWindowOpenHandler(function (details) {
        // 같은 앱 화면(보고서 요약·구조도 페이지 등)은 앱 안 새 창으로, 웹 주소는 바깥 브라우저로, 그 밖(file: 등)은 막는다
        if (isTrustedAppUrl(details.url, appStartUrl)) return { action: 'allow' };
        if (isExternalOpenable(details.url)) shell.openExternal(details.url);
        return { action: 'deny' };
    });
    // 앱 창이 다른 사이트로 넘어가지 않게(넘어가면 그 사이트가 앱 권한(CAD 파일 읽기 등)을 얻는다)
    win.webContents.on('will-navigate', function (e, url) {
        if (isTrustedAppUrl(url, appStartUrl)) return;
        e.preventDefault();
        if (isExternalOpenable(url)) shell.openExternal(url);
    });
}

let appStartUrl = null;

/**
 * CAD 핀: 바탕화면 cad_defects_import.json 읽기(읽기 전용, 이 파일 이름만).
 * 바탕화면·OneDrive 바탕 화면 중 가장 최근에 저장된 것. 우리 앱 화면(배포 주소·내장 서버)에서 온 요청만.
 */
function cadImportCandidates() {
    const env = process.env;
    const home = env.USERPROFILE || require('os').homedir();
    const name = 'cad_defects_import.json';
    const ones = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial, home && path.join(home, 'OneDrive')].filter(Boolean);
    const out = [];
    try { out.push(path.join(app.getPath('desktop'), name)); } catch (_) { /* ignore */ }
    // 2026-10-21 레지스트리 User Shell Folders「Desktop」(바탕화면을 옮긴 경우·OneDrive 백업)
    registryDesktopDirs().forEach(function (d) { out.push(path.join(d, name)); });
    if (home) out.push(path.join(home, 'Desktop', name), path.join(home, '바탕 화면', name));
    ones.forEach(function (od) { out.push(path.join(od, '바탕 화면', name), path.join(od, 'Desktop', name)); });
    return out.filter(function (p, i) { return out.indexOf(p) === i; });
}
function registryDesktopDirs() {
    if (process.platform !== 'win32') return [];
    const out = [];
    ['User Shell Folders', 'Shell Folders'].forEach(function (key) {
        try {
            const txt = require('child_process').execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\' + key, '/v', 'Desktop'],
                { encoding: 'utf8', windowsHide: true, timeout: 3000 });
            const m = /Desktop\s+REG_(?:EXPAND_)?SZ\s+(.+)/i.exec(txt);
            if (m) out.push(m[1].trim().replace(/%([^%]+)%/g, function (all, v) { return process.env[v] || all; }));
        } catch (_) { /* 없음 */ }
    });
    return out;
}
/** 우리 창의 맨 위 화면에서 온 요청만 — 배포 주소·내장 서버·실제로 연 주소(appStartUrl)의 출처 */
function trustedSender(event) {
    try {
        if (event.senderFrame && event.sender && event.sender.mainFrame && event.senderFrame !== event.sender.mainFrame) return false;
        // 2026-12-02 A-6: 예전엔 *.github.io 아무 사이트(attacker.github.io/building-safety-app/)와 이 PC의 아무
        // localhost 페이지도 믿어서 바탕화면 파일을 읽을 수 있었다 — 우리 배포 주소·실제로 연 주소만
        return isTrustedAppUrl(event.senderFrame ? event.senderFrame.url : event.sender.getURL(), appStartUrl);
    } catch (_) { return false; }
}
ipcMain.handle('bsa:read-cad-import-json', async function (event) {
    if (!trustedSender(event)) return { found: false, error: 'untrusted' };
    let best = null;
    for (const p of cadImportCandidates()) {
        try {
            const st = fs.statSync(p);
            if (!st.isFile() || st.size > 30 * 1024 * 1024) continue;
            if (!best || st.mtimeMs > best.mtime) best = { path: p, mtime: st.mtimeMs };
        } catch (_) { /* 없음 */ }
    }
    if (!best) return { found: false };
    return { found: true, path: best.path, mtime: best.mtime, text: fs.readFileSync(best.path, 'utf8') };
});

app.whenReady().then(async function () {
    let startUrl = process.env.BSA_START_URL;
    if (!startUrl && process.env.BSA_OFFLINE !== '1') {
        // 설치본 내장 파일은 설치 시점에 고정되므로, 온라인이면 배포된 최신 웹을 연다.
        // 예전엔 매 실행 clearCache()로 HTTP 캐시 전체(도면 티어·라이브러리 등 대용량)를 지워 매번 다시 받았다 —
        // 최신 화면은 첫 문서만 no-cache로 다시 확인하는 것(createWindow)으로 충분하다.
        if (await remoteReachable(5000)) startUrl = REMOTE_URL;
    }
    if (!startUrl) {
        try {
            const rootDir = path.resolve(__dirname, '..');
            const res = await ensureLocalServer(rootDir);
            startUrl = res.url;
        } catch (err) {
            console.error('Failed to start local server, fallback to GitHub Pages:', err);
            startUrl = 'https://dongil2010.github.io/building-safety-app/';
        }
    }
    appStartUrl = startUrl;
    createWindow(appStartUrl);
    app.on('activate', function () {
        if (BrowserWindow.getAllWindows().length === 0) createWindow(appStartUrl);
    });
});

app.on('window-all-closed', function () {
    if (localServer) {
        try { localServer.close(); } catch (_) {}
    }
    if (process.platform !== 'darwin') app.quit();
});
