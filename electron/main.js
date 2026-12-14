/**
 * PC용 스마트 안전점검 — Electron 창.
 * 로컬 정적 리소스(HTML, JS, CSS, 템플릿 등)를 앱 내부에 완전 내장하여 로컬 서버(127.0.0.1)로 구동.
 * 폰·태블릿 설치 파일 업데이트는 Firebase Storage (js/core/mobile-app-update.js).
 *
 * 실행: npm run electron
 * 설치 파일: npm run electron:dist
 */
const { app, BrowserWindow, dialog, shell, net, ipcMain, session } = require('electron');

const REMOTE_URL = 'https://dongil2010.github.io/building-safety-app/';
const APP_HOST = 'dongil2010.github.io';
const APP_BASE = '/building-safety-app/';
// 2026-12-13 [B27] 외부 라이브러리 호스트 — 오프라인이면 저장 사본·설치본 _cdn/ 폴더로 대신 준다(Android OfflineAwareWebViewClient 와 같은 목록)
const CDN_HOSTS = ['www.gstatic.com', 'cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const MAX_COPY_BYTES = 20 * 1024 * 1024;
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

/**
 * 2026-12-13 [B27] 오프라인 사본을 둘 요청인가 — 앱 정적 파일(배포 주소 아래, web-version.json 제외)·외부 라이브러리.
 * 돌려주는 값: { kind: 'app', rel } | { kind: 'cdn', host, pathname } | null. 순수 함수(scripts/test-electron-guards.js).
 */
function offlineCopyTarget(urlStr) {
    let u;
    try { u = new URL(urlStr); } catch (_) { return null; }
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (host === APP_HOST) {
        if (u.pathname.indexOf(APP_BASE) !== 0) return null;
        let rel = u.pathname.slice(APP_BASE.length);
        if (rel === '' || rel.endsWith('/')) rel += 'index.html';
        if (/(^|\/)web-version\.json$/.test(rel)) return null; // 오프라인이면 "모름"이어야 한다
        return { kind: 'app', rel: rel };
    }
    if (CDN_HOSTS.indexOf(host) >= 0) return { kind: 'cdn', host: host, pathname: u.pathname };
    return null;
}
/** 설치본 안의 대체 파일 경로(앱 파일은 설치 폴더, 외부 라이브러리는 _cdn/<host>/<path>) — 폴더 밖이면 null */
function bundledFallbackPath(rootDir, target) {
    if (!target) return null;
    if (target.kind === 'app') return resolveServedPath(rootDir, '/' + target.rel);
    return resolveServedPath(path.join(rootDir, '_cdn'), '/' + target.host + target.pathname);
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
        // 2026-12-13 [B27] 예전엔 매개변수 startUrl 을 봐서, 내장 서버로 바꾼 뒤에도 "배포 주소"로 여겨 다시 바꾸려 했다.
        // 지금은 오프라인이어도 배포 주소(같은 출처)를 내장 사본으로 띄우므로, 여기까지 오는 건 사본마저 없을 때뿐이다.
        if (!isMainFrame || code === -3 || appStartUrl !== REMOTE_URL || fellBackToLocal) return;
        fellBackToLocal = true;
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
let fellBackToLocal = false;

/* ---- 2026-12-13 [B27] 같은 출처로 오프라인 실행 ----
 * 예전엔 온라인이면 https://dongil2010.github.io, 오프라인이면 http://127.0.0.1:37645 를 열었다. 저장소(localStorage·
 * IndexedDB)·로그인은 출처마다 따로라, 사무실에서 로그인·「오프라인 준비」를 해 둬도 현장(오프라인)에선 빈 앱이 열렸고,
 * 오프라인에서 입력한 것도 온라인으로 다시 켜면 안 보였다. 또 내장 서버엔 외부 라이브러리가 없어 한글 출력·PDF·아이콘이 죽었다.
 * 지금: 항상 배포 주소를 연다. https 요청을 가로채 — 앱 파일·외부 라이브러리 GET 은 인터넷으로 받아 사본을 남기고(userData/net-cache),
 * 못 받으면 사본 → 설치본 파일(_cdn 포함) 순서로 대신 준다. 그 밖(Firestore·Auth·Storage·POST 등)은 손대지 않고 그대로 보낸다.
 */
function copyKey(urlStr) {
    const u = new URL(urlStr);
    let p = u.pathname;
    if (p.endsWith('/')) p += 'index.html';
    return require('crypto').createHash('sha1').update(u.hostname.toLowerCase() + p).digest('hex'); // ?v= 는 빼고(오프라인에서 늘 찾게)
}
function mimeFor(p) {
    return MIME_TYPES[path.extname(String(p || '')).toLowerCase()] || 'application/octet-stream';
}
function copyResponse(data, mime, target) {
    const headers = { 'content-type': mime, 'cache-control': 'no-cache' };
    if (target.kind === 'cdn') headers['access-control-allow-origin'] = '*'; // 글꼴·모듈은 이게 있어야 읽힌다(원래 서버도 * 를 준다)
    return new Response(data, { status: 200, headers: headers });
}
/** 2026-12-13 [B46] 요청 주소의 ?v= 토큰('' = 없음) */
function versionToken(urlStr) {
    try { return new URL(urlStr).searchParams.get('v') || ''; } catch (_) { return ''; }
}
function currentAppVersion() {
    try { return String(app.getVersion() || ''); } catch (_) { return ''; }
}
/** 사본 메타 { v, appVersion } — 옛 사본(메타 없음)은 null */
function readCopyMeta(body) {
    try { return JSON.parse(fs.readFileSync(body + '.meta', 'utf8')); } catch (_) { return null; }
}
/**
 * 사본이 이 요청에 딱 맞나 — 요청에 ?v= 가 있으면 같은 토큰으로 받은 사본만.
 * 순수 판단(scripts/test-electron-guards.js): 다르면 약전계라도 새 파일을 끝까지(30초) 기다린다.
 */
function copyMatchesRequest(meta, urlStr) {
    const want = versionToken(urlStr);
    if (!want) return true;
    return !!(meta && meta.v === want);
}
/**
 * 사본보다 설치본을 먼저 줄까 — 사본이 다른 설치 버전에서(또는 메타 없이) 만들어졌고 설치본 파일이 있으면.
 * 인터넷 없는 PC에 새 .exe 를 덮어 설치해도 옛 net-cache 코드로 부팅되지 않게.
 */
function preferBundledOverCopy(meta, bundledExists, appVersion) {
    if (!bundledExists) return false;
    return !(meta && meta.appVersion && meta.appVersion === appVersion);
}
function readOfflineCopy(cacheDir, rootDir, urlStr, target) {
    const file = bundledFallbackPath(rootDir, target);
    const bundledExists = !!(file && fs.existsSync(file));
    try {
        const key = copyKey(urlStr);
        const body = path.join(cacheDir, key);
        if (fs.existsSync(body)) {
            const meta = readCopyMeta(body);
            if (!preferBundledOverCopy(meta, bundledExists, currentAppVersion())) {
                let mime = (meta && meta.mime) || '';
                if (!mime) { try { mime = fs.readFileSync(body + '.mime', 'utf8').trim(); } catch (_) { /* 없음 */ } }
                return { data: fs.readFileSync(body), mime: mime || mimeFor(target.rel || target.pathname) };
            }
        }
    } catch (_) { /* 아래로 */ }
    if (file) {
        try { return { data: fs.readFileSync(file), mime: mimeFor(file) }; } catch (_) { /* 없음 */ }
    }
    return null;
}
function writeOfflineCopy(cacheDir, urlStr, data, mime) {
    let tmp = '';
    try {
        const body = path.join(cacheDir, copyKey(urlStr));
        tmp = body + '.' + process.pid + '.' + Date.now() + '.tmp';
        fs.writeFileSync(tmp, data);
        fs.renameSync(tmp, body);
        fs.writeFileSync(body + '.mime', mime || '');
        fs.writeFileSync(body + '.meta', JSON.stringify({ mime: mime || '', v: versionToken(urlStr), appVersion: currentAppVersion(), at: Date.now() }));
    } catch (_) { /* 사본은 덤 — 못 써도 화면은 그대로 */ } finally {
        // 2026-12-14 [I36] 이름 바꾸기가 실패하면(파일 잠금·백신 검사) 임시 파일이 net-cache에 쌓였다 — 남았으면 지운다
        if (tmp) { try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) { /* ignore */ } }
    }
}
function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
        const t = setTimeout(function () { reject(new Error('timeout')); }, ms);
        promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
}
function installOfflineFallback(rootDir) {
    const cacheDir = path.join(app.getPath('userData'), 'net-cache');
    try { fs.mkdirSync(cacheDir, { recursive: true }); } catch (_) { /* ignore */ }
    const passThrough = function (request) { return net.fetch(request, { bypassCustomProtocolHandlers: true }); };
    session.defaultSession.protocol.handle('https', async function (request) {
        const target = request.method === 'GET' && !request.headers.get('range') ? offlineCopyTarget(request.url) : null;
        if (!target) return passThrough(request);
        const copyBody = path.join(cacheDir, copyKey(request.url));
        // 2026-12-13 [B46] 같은 ?v= 사본일 때만 짧게 기다린다 — 새 배포 직후 약전계에서 「새 HTML + 옛 app.js」가 섞이지 않게
        const haveCopy = fs.existsSync(copyBody) && copyMatchesRequest(readCopyMeta(copyBody), request.url);
        try {
            // 사본이 있으면 약한 신호에 오래 매달리지 않는다
            const res = await withTimeout(passThrough(request), haveCopy ? 8000 : 30000);
            if (res.status !== 200) {
                if (res.status >= 500) throw new Error('HTTP ' + res.status);
                return res; // 304·404 등은 그대로(진짜 오류는 화면이 보게)
            }
            const len = Number(res.headers.get('content-length') || 0);
            if (len > MAX_COPY_BYTES) return res;
            const data = Buffer.from(await res.arrayBuffer());
            const mime = (res.headers.get('content-type') || '').trim() || mimeFor(target.rel || target.pathname);
            if (data.length <= MAX_COPY_BYTES) writeOfflineCopy(cacheDir, request.url, data, mime);
            return copyResponse(data, mime, target);
        } catch (err) {
            const copy = readOfflineCopy(cacheDir, rootDir, request.url, target);
            if (copy) return copyResponse(copy.data, copy.mime, target);
            throw err;
        }
    });
}

/**
 * 예전 판(오프라인=127.0.0.1:37645)에서 입력하고 아직 못 올린 데이터가 있을 수 있다 — 처음 한 번 물어본다.
 * 「예전 화면 열기」를 고르면 그 실행만 예전 내장 서버 출처로 열어 동기화를 마치게 한다.
 */
function legacyLocalStoreExists() {
    try {
        const dir = path.join(app.getPath('userData'), 'IndexedDB');
        return fs.readdirSync(dir).some(function (n) { return n.indexOf('http_127.0.0.1_' + LOCAL_PORT) === 0; });
    } catch (_) { return false; }
}
function askOpenLegacyLocal() {
    const flag = path.join(app.getPath('userData'), 'legacy-local-origin-asked');
    if (process.env.BSA_LEGACY_LOCAL === '1') return true;
    if (fs.existsSync(flag) || !legacyLocalStoreExists()) return false;
    const choice = dialog.showMessageBoxSync({
        type: 'question',
        buttons: ['새 화면으로 시작(권장)', '예전 오프라인 화면 열기'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: '스마트 안전점검',
        message: '이제 온라인·오프라인 모두 같은 저장소를 씁니다.',
        detail: '예전 판에서 인터넷 없이 입력하고 아직 서버에 올리지 못한 자료가 있으면 「예전 오프라인 화면 열기」로 한 번 열어 '
            + '인터넷이 되는 곳에서 동기화를 마친 뒤 프로그램을 다시 켜세요.\n(나중에 다시 열려면 환경 변수 BSA_LEGACY_LOCAL=1 로 실행)'
    });
    if (choice === 0) { try { fs.writeFileSync(flag, new Date().toISOString()); } catch (_) { /* ignore */ } }
    return choice === 1;
}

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
    const rootDir = path.resolve(__dirname, '..');
    let startUrl = process.env.BSA_START_URL;
    // 2026-12-13 [B27] 온라인·오프라인 모두 배포 주소(같은 출처)를 연다 — 오프라인이면 가로채기가 사본·설치본 파일로 대신 준다.
    // 최신 화면은 첫 문서만 no-cache로 다시 확인하는 것(createWindow)으로 충분하다.
    let offlineFallbackOk = false;
    // 비상 스위치: BSA_NO_INTERCEPT=1 이면 가로채기를 끄고 예전처럼(온라인=배포 주소, 오프라인=내장 서버) 연다
    if (process.env.BSA_NO_INTERCEPT !== '1') {
        try { installOfflineFallback(rootDir); offlineFallbackOk = true; } catch (err) { console.error('offline fallback unavailable:', err); }
    }
    const legacy = !startUrl && askOpenLegacyLocal();
    if (!startUrl && !legacy && process.env.BSA_OFFLINE !== '1') {
        // 가로채기를 못 켠 경우(예외)에만 예전처럼 연결을 확인한다
        if (offlineFallbackOk || await remoteReachable(5000)) startUrl = REMOTE_URL;
    }
    if (!startUrl) {
        try {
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
