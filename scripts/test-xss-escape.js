'use strict';
// 2026-12-02 보안 진단 A-5 — 저장된 값(이름·건물명·결함 ID·사진 주소)이 화면 HTML로 새어 스크립트가 되지 않게.
//  1) 이스케이프 함수가 따옴표까지 바꾼다
//  2) jsArgAttr: onclick="fn(...)" 인자로 넣어도 브라우저가 되돌린 뒤 JS 문자열 하나로만 읽힌다
//  3) 관리자 회원 승인 창·휴대폰 연동 사진이 지켜진다(코드 모양 검사)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const stateJs = fs.readFileSync(path.join(root, 'js', 'core', 'state.js'), 'utf8').replace(/\r\n/g, '\n');

// lib-extract-fn 은 정규식 안 따옴표(/'/g)를 문자열 시작으로 읽어서 — 들여쓰기로 함수 끝을 찾는다
function sliceFn(src, header) {
    const at = src.indexOf(header);
    assert.ok(at >= 0, header + ' 없음');
    const lineStart = src.lastIndexOf('\n', at) + 1;
    const indent = src.slice(lineStart, at);
    const close = '\n' + indent + '}\n';
    const end = src.indexOf(close, at);
    assert.ok(end > at, header + ' 끝 없음');
    return src.slice(at, end + close.length);
}

const ctx = {};
vm.createContext(ctx);
vm.runInContext([
    sliceFn(stateJs, 'function escapeHtml('),
    sliceFn(stateJs, 'function jsArgAttr('),
    sliceFn(app, 'function escapeReportHtml('),
    sliceFn(app, 'function escapeSurveyAttr('),
    sliceFn(app, 'function isSafeRelayImageDataUrl(')
].join('\n'), ctx);

const evil = `x"' onerror=alert(1) <img src=x>`;
['escapeHtml', 'escapeReportHtml', 'escapeSurveyAttr'].forEach((fn) => {
    const out = ctx[fn](evil);
    assert.ok(!/["'<>]/.test(out), fn + ' 따옴표·꺾쇠 남음: ' + out);
});

// 브라우저가 속성값을 되돌리는 것(&quot; → ")을 흉내 낸 뒤 JS로 읽어 본다
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
["a'b", 'a"b', "');alert(1);//", '</script><b>', 'a\\b', '정상ID_123', null].forEach((v) => {
    const attr = ctx.jsArgAttr(v);
    assert.ok(!/["'<>]/.test(attr), 'jsArgAttr 속성 안에 날것 따옴표: ' + attr);
    const got = vm.runInNewContext('(' + decode(attr) + ')');
    assert.strictEqual(got, v == null ? '' : String(v), 'jsArgAttr 값 그대로 돌아옴: ' + v);
});

assert.strictEqual(ctx.isSafeRelayImageDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);
assert.strictEqual(ctx.isSafeRelayImageDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
['data:text/html;base64,PHNjcmlwdD4=', 'javascript:alert(1)', 'data:image/jpeg;base64,AAAA" onerror="alert(1)',
    'https://evil.example/x.jpg', 'data:image/svg+xml;base64,PHN2Zz4=', '', null, {}].forEach((v) => {
    assert.strictEqual(ctx.isSafeRelayImageDataUrl(v), false, '휴대폰 연동 사진 거부: ' + String(v));
});

// 관리자 회원 승인 창 — 신청자가 정한 이름·아이디는 이스케이프, uid는 data-uid로
const approval = sliceFn(app, 'async function renderMemberApprovalLists(');
assert.ok(approval.indexOf("${d.name || '이름없음'}") < 0, '신청자 이름 날것으로 넣지 않음');
assert.ok(approval.indexOf("escapeHtml(d.name || '이름없음')") > 0);
assert.ok(approval.indexOf('escapeHtml(bsaAccountLabel(d.email, d.loginId))') > 0);
assert.ok(approval.indexOf("'${docSnap.id}'") < 0, 'uid를 JS 문자열 안에 넣지 않음');

// 휴대폰 연동 받는 쪽이 검사를 거친다 + 세션 ID는 crypto 난수
const receive = sliceFn(app, 'function receivePhoneRelayPhoto(');
assert.ok(/^[^]*?\{[^]*?if \(!isSafeRelayImageDataUrl\(dataUrl\)\)/.test(receive.slice(0, 400)), '받자마자 그림인지 검사');
assert.ok(app.indexOf('const sessionId = createPhoneRelaySessionId();') > 0);
assert.ok(app.indexOf('rel_${Date.now()}_${Math.random()') < 0);

// 인라인 핸들러 안에 '${…}' 로 값 넣는 옛 모양이 다시 생기지 않게
const handlerArgs = app.match(/on[a-z]+="[^"]*'\$\{[^{}]+\}'[^"]*"/g) || [];
assert.deepStrictEqual(handlerArgs, [], "onclick 안의 '${…}' — jsArgAttr(…)로: " + handlerArgs.slice(0, 3).join(' | '));

console.log('test-xss-escape: ok');
