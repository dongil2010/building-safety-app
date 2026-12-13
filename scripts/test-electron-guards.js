'use strict';
// 2026-12-02 진단 A-6 — PC 프로그램(Electron) 내장 서버·바깥 열기·믿는 화면 확인
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
function sliceTop(header) {
    const at = src.indexOf(header);
    assert.ok(at >= 0, header + ' 없음');
    const end = src.indexOf('\n}\n', at);
    return src.slice(at, end + 3);
}
const remoteLine = src.match(/^const REMOTE_URL = .*$/m)[0];
const constLines = ['APP_HOST', 'APP_BASE', 'CDN_HOSTS'].map((n) => src.match(new RegExp('^const ' + n + ' = .*$', 'm'))[0].replace('const ', 'var '));
const ctx = { path, URL, String };
vm.createContext(ctx);
vm.runInContext([remoteLine.replace('const ', 'var ')].concat(constLines, [sliceTop('function resolveServedPath('), sliceTop('function isExternalOpenable('), sliceTop('function isTrustedAppUrl('),
    sliceTop('function offlineCopyTarget('), sliceTop('function bundledFallbackPath(')]).join('\n'), ctx);

// ---- 내장 서버 경로 ----
const root = path.join(os.tmpdir(), 'bsa-app');
const ok = (p, rel) => assert.strictEqual(ctx.resolveServedPath(root, p), path.join(root, rel), p);
const no = (p) => assert.strictEqual(ctx.resolveServedPath(root, p), null, p + ' 는 막아야 함');
ok('/', 'index.html');
ok('/index.html', 'index.html');
ok('/js/shared/gemini-proxy.js', path.join('js', 'shared', 'gemini-proxy.js'));
ok('/%ED%95%9C%EA%B8%80.html', '한글.html');
no('/../secret.txt');
no('/%2e%2e/%2e%2e/Windows/win.ini');
no('/..%2f..%2fsecret');
no('/..%5c..%5csecret');
no('/../bsa-app-evil/x.js');          // 옆 폴더(이름이 같은 말로 시작) — 예전 startsWith 검사로는 통과
no('/.git/config');
no('/.claude/launch.json');
no('/%E0%A4%A');                       // 잘못된 % — 예전엔 예외로 앱 전체가 죽음
no('/a%00b');

// ---- 바깥 열기 ----
['https://example.com', 'http://example.com/x'].forEach((u) => assert.strictEqual(ctx.isExternalOpenable(u), true, u));
['file:///C:/Windows/System32/calc.exe', 'smb://evil/share', 'javascript:alert(1)', 'ms-settings:', 'not a url'].forEach((u) => assert.strictEqual(ctx.isExternalOpenable(u), false, u));

// ---- 믿는 화면 ----
const local = 'http://127.0.0.1:37645/index.html';
assert.strictEqual(ctx.isTrustedAppUrl('https://dongil2010.github.io/building-safety-app/', null), true);
assert.strictEqual(ctx.isTrustedAppUrl('https://dongil2010.github.io/building-safety-app/report-summary.html', local), true);
assert.strictEqual(ctx.isTrustedAppUrl('http://127.0.0.1:37645/struct-plan.html', local), true);
assert.strictEqual(ctx.isTrustedAppUrl('https://attacker.github.io/building-safety-app/', local), false, '다른 github.io');
assert.strictEqual(ctx.isTrustedAppUrl('https://dongil2010.github.io/other-repo/', local), false, '같은 계정 다른 저장소');
assert.strictEqual(ctx.isTrustedAppUrl('http://127.0.0.1:8000/', local), false, '이 PC의 다른 서버');
assert.strictEqual(ctx.isTrustedAppUrl('http://localhost:37645/', local), false, '호스트 이름이 다르면 다른 출처');
assert.strictEqual(ctx.isTrustedAppUrl('http://127.0.0.1:8000/', null), false, '시작 주소 없으면 로컬 안 믿음');

// ---- 2026-12-13 [B27] 같은 출처 오프라인 사본 ----
const T = (u) => JSON.parse(JSON.stringify(ctx.offlineCopyTarget(u)));
assert.deepStrictEqual(T('https://dongil2010.github.io/building-safety-app/'), { kind: 'app', rel: 'index.html' });
assert.deepStrictEqual(T('https://dongil2010.github.io/building-safety-app/app.js?v=123'), { kind: 'app', rel: 'app.js' });
assert.strictEqual(ctx.offlineCopyTarget('https://dongil2010.github.io/building-safety-app/web-version.json'), null, '버전 파일은 사본 안 씀');
assert.strictEqual(ctx.offlineCopyTarget('https://dongil2010.github.io/other-repo/x.js'), null);
assert.strictEqual(ctx.offlineCopyTarget('https://firestore.googleapis.com/v1/x'), null, 'API 는 손대지 않음');
assert.strictEqual(ctx.offlineCopyTarget('http://cdnjs.cloudflare.com/x.js'), null, 'https 만');
assert.deepStrictEqual(T('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'), { kind: 'cdn', host: 'cdnjs.cloudflare.com', pathname: '/ajax/libs/jszip/3.10.1/jszip.min.js' });
assert.strictEqual(ctx.bundledFallbackPath(root, ctx.offlineCopyTarget('https://dongil2010.github.io/building-safety-app/js/a.js')), path.join(root, 'js', 'a.js'));
assert.strictEqual(ctx.bundledFallbackPath(root, ctx.offlineCopyTarget('https://www.gstatic.com/firebasejs/9.22.0/firebase-app-compat.js')),
    path.join(root, '_cdn', 'www.gstatic.com', 'firebasejs', '9.22.0', 'firebase-app-compat.js'));
assert.strictEqual(ctx.bundledFallbackPath(root, ctx.offlineCopyTarget('https://dongil2010.github.io/building-safety-app/%2e%2e/%2e%2e/x')), null, '폴더 밖 막음');
assert.ok(/protocol\.handle\('https'/.test(src), 'https 요청을 가로채 오프라인 사본으로');
assert.ok(/bypassCustomProtocolHandlers: true/.test(src), '그 밖 요청은 그대로 보냄');
assert.ok(!/startUrl !== REMOTE_URL/.test(src), 'did-fail-load 는 실제로 연 주소(appStartUrl)를 본다');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
assert.ok(pkg.build.files.includes('_cdn/**/*'), '설치본에 외부 라이브러리 사본');
assert.ok(/bundle-cdn-assets\.js --src \. --out _cdn/.test(pkg.scripts['electron:dist']));

// ---- 2026-12-13 [B46] 사본의 ?v=·설치 버전 ----
vm.runInContext([sliceTop('function versionToken('), sliceTop('function copyMatchesRequest('), sliceTop('function preferBundledOverCopy(')].join('\n'), ctx);
const appJs = (v) => 'https://dongil2010.github.io/building-safety-app/app.js' + (v ? '?v=' + v : '');
assert.strictEqual(ctx.copyMatchesRequest({ v: 'A' }, appJs('A')), true, '같은 ?v= 사본은 짧게 기다림');
assert.strictEqual(ctx.copyMatchesRequest({ v: 'A' }, appJs('B')), false, '새 ?v= 면 옛 사본을 믿지 않음');
assert.strictEqual(ctx.copyMatchesRequest(null, appJs('B')), false, '메타 없는 옛 사본도');
assert.strictEqual(ctx.copyMatchesRequest(null, appJs('')), true, '?v= 없는 요청은 사본 그대로');
assert.strictEqual(ctx.preferBundledOverCopy({ appVersion: '1.0.19' }, true, '1.0.20'), true, '새 설치본이 옛 사본보다 먼저');
assert.strictEqual(ctx.preferBundledOverCopy(null, true, '1.0.20'), true);
assert.strictEqual(ctx.preferBundledOverCopy({ appVersion: '1.0.20' }, true, '1.0.20'), false, '같은 설치에서 받은 사본은 그대로');
assert.strictEqual(ctx.preferBundledOverCopy({ appVersion: '1.0.19' }, false, '1.0.20'), false, '설치본에 없으면 사본');

// ---- 연결 ----
assert.ok(src.includes('const filePath = parsedUrl ? resolveServedPath(rootDir, parsedUrl.pathname) : null;'));
assert.ok(/setWindowOpenHandler[\s\S]{0,400}isExternalOpenable\(details\.url\)/.test(src), '바깥 열기 전에 주소 확인');
assert.ok(/on\('will-navigate'/.test(src), '다른 사이트로 넘어가기 막음');
assert.ok(/function trustedSender[\s\S]{0,600}return isTrustedAppUrl\(/.test(src));
assert.ok(!/github\\\.io\$\/i\.test/.test(src), '*.github.io 아무 사이트를 믿지 않음');
assert.ok(src.includes('server.listen(LOCAL_PORT, \'127.0.0.1\''), '고정 포트로 오프라인 저장소 유지');

console.log('test-electron-guards: ok');
