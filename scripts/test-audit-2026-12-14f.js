'use strict';
/** 2026-12-14 점검 목록 13차 [B89~B94·T41·T42·I41·I42·U47] — 고친 자리 확인 (I40 규칙은 따로) */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

// ---- [B89] HWPX 가져오기 ----
const hi = read('js/shared/hwpx-import.js');
assert.ok(/if \(n\.localName === 'tbl'\) return false;/.test(extractFunction(hi, 'function paraText(')), '표 밖 글자만');
assert.ok(/for \(let i = Math\.max\(0, startIdx\); i < endIdx; i\+\+\)/.test(hi), '제목 문단부터 표 수집');
assert.ok(/Contents\\\/section\(\\d\+\)\\\.xml/.test(hi) && /for \(const secPath of secPaths\)/.test(hi), '모든 구역');

// ---- [B90] 사진 중계 ----
const pc = read('photo-capture.html');
assert.ok(/function outstanding\(\) \{ return pending\.size \+ preparingCount; \}/.test(pc));
assert.ok(/if \(outstanding\(\) === 0\) return;/.test(pc) && /preparingCount \+= files\.length;/.test(pc) && /setPickEnabled\(connected && preparingCount === 0\)/.test(pc));
assert.ok(/실패·눌러 지우기/.test(pc));

// ---- [B91]·[B94]·[I41]·[U47] ----
const p14 = read('app/14-extras.js');
assert.ok(/inputField\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\);\n\s*inputField\.dispatchEvent\(new Event\('change'/.test(p14), '음성 입력 이벤트');
assert.ok(/function releaseAnnotationOffscreen\(\)/.test(p14) && (p14.match(/releaseAnnotationOffscreen\(\);/g) || []).length >= 2, '화면 밖 캔버스 해제');
assert.ok(/e\.key === 'Z' \|\| e\.code === 'KeyZ'\)\) \{/.test(p14), 'Ctrl+Z 한글 입력');
assert.ok(/function redoPhotoAnnotation\(\)/.test(p14) && /id="btnRedoAnnotation"/.test(read('index.html')), '다시 실행');
{
    // 가이드 사각형 넓이: 45° 돌려도 0이 아님
    const gs = read('js/core/guide-shapes.js');
    assert.ok(/Math\.abs\(\(p\[1\]\.sx - p\[0\]\.sx\) \* \(p\[3\]\.sy - p\[0\]\.sy\) - \(p\[1\]\.sy - p\[0\]\.sy\) \* \(p\[3\]\.sx - p\[0\]\.sx\)\)/.test(gs));
    const p = [{ sx: 0, sy: -1 }, { sx: 1, sy: 0 }, { sx: 0, sy: 1 }, { sx: -1, sy: 0 }];
    const area = Math.abs((p[1].sx - p[0].sx) * (p[3].sy - p[0].sy) - (p[1].sy - p[0].sy) * (p[3].sx - p[0].sx));
    assert.strictEqual(area, 2);
}

// ---- [B92] 키패드 ----
const kp = read('js/shared/measure-keypad.js');
assert.ok(/return isNumTarget\(x\) && !isFieldGone\(x\);/.test(kp) && !/res\.value === el\.value && k === 'BS'/.test(kp));

// ---- [B93] 스르륵 업데이트 ----
{
    const su = require(path.join(root, 'js', 'core', 'silent-update.js'));
    let resolveFirst;
    const calls = [];
    const ctl = su.createController({
        prefetch: () => { calls.push(1); return calls.length === 1 ? new Promise((r) => { resolveFirst = r; }) : Promise.resolve(true); },
        apply: () => {}, isBusy: () => false, isOnline: () => true
    });
    (async () => {
        const p1 = ctl.noteNewVersion('sha1');
        await new Promise((r) => setTimeout(r, 0));
        const p2 = ctl.noteNewVersion('sha2');
        assert.strictEqual(ctl.state().ready, false);
        resolveFirst(true);
        await p1; await p2;
        assert.strictEqual(calls.length, 2, 'sha2를 다시 받음');
        assert.strictEqual(ctl.state().ready, true);
        assert.strictEqual(ctl.state().pendingSha, 'sha2');
        done();
    })().catch((e) => { console.error(e); process.exit(1); });
}

function done() {
    // ---- [T41] 앱 받기 실패 안내 ----
    const mu = require(path.join(root, 'js', 'core', 'mobile-app-update.js'));
    assert.strictEqual(mu.failureMessage('서명이 맞지 않습니다'), '앱을 받지 못했습니다: 서명이 맞지 않습니다');
    assert.ok(/인터넷을 확인/.test(mu.failureMessage('java.net.SocketTimeoutException: timeout')));
    assert.ok(/apk\.failureMessage\(r\.error\)/.test(read('js/shared/app-update-button.js')));

    // ---- [T42] 조사·층 이름 ----
    const p01 = read('app/01-base.js');
    const a = p01.indexOf('    function bsaHasBatchim(');
    const b = p01.indexOf('    window.bsaJosaIGa = bsaJosaIGa;');
    const f = new Function(p01.slice(a, b) + '; return { ig: bsaJosaIGa, er: bsaJosaEulReul };')();
    assert.strictEqual(f.ig('101동'), '이');
    assert.strictEqual(f.ig('본관'), '이');
    assert.strictEqual(f.ig('A동'), '이');
    assert.strictEqual(f.ig('별관 2'), '가');
    assert.strictEqual(f.er('2026년 하반기'), '를');
    assert.strictEqual(f.er('「101동」'), '을');
    const p06 = read('app/06-defect-edit.js');
    assert.ok(!/state\.currentFloor \+ '만'/.test(p06) && !/`\$\{state\.currentFloor\}만`/.test(p06), '층 코드 대신 층 이름');
    ['app/04-ndt-disp.js', 'app/05-ndt-strength.js', 'app/06-defect-edit.js'].forEach((pth) => {
        assert.ok(!/이\(가\)|을\(를\)|\(으\)로/.test(read(pth)), pth + ' 고정 조사 없음');
    });

    // ---- [I42] 외래어 표기 ----
    const rr = require(path.join(root, 'js', 'core', 'report-review.js'));
    assert.strictEqual(rr.fixAllTypos('스라브 균열'), '슬래브 균열');
    assert.strictEqual(rr.fixAllTypos('슬라브 하부'), '슬래브 하부');
    assert.strictEqual(rr.fixAllTypos('파라팻 균열'), '파라펫 균열');

    console.log('test-audit-2026-12-14f: ok');
}

// ---- [I40] 익명 로그인(사진 중계용)으로 회사·가입 코드·가입 신청을 못 만든다 ----
{
    const rules = read('firestore.rules');
    const blockOf = (head) => rules.slice(rules.indexOf(head), rules.indexOf(head) + 900);
    const anon = "request.auth.token.firebase.sign_in_provider != 'anonymous'";
    assert.ok(/allow create: if request\.auth != null &&\n\s*request\.auth\.token\.firebase\.sign_in_provider != 'anonymous' &&\n\s*exists\(/.test(blockOf('match /joinCodes/{code}')), 'joinCodes create');
    assert.ok(blockOf('match /companies/{companyId}').indexOf(anon) >= 0, 'companies create');
    assert.ok(blockOf('match /pendingRequests/{uid}').indexOf(anon) >= 0, 'pendingRequests create');
}
