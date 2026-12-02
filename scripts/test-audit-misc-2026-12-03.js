'use strict';
// 2026-12-03 보안 진단 남은 항목 묶음(D-3·E)
// - 「올라간 사진」 표시: 사진마다 localStorage 전체를 풀고 다시 쓰지 않음(회사별 메모리 Set, 모아서 저장)
// - 오류 기록: 로그인 전에 난 오류도 보낼 때 회사를 채움
// - 구조도 임시 그림(blob:) 주소 해제
// - 앱 오프라인 사본(prepare-www)에 요약 보고서·구조도 페이지, 요약 보고서 스크립트 버전 표시
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
function sliceFn(src, header) {
    const at = src.indexOf(header);
    assert.ok(at >= 0, header + ' 없음');
    const lineStart = src.lastIndexOf('\n', at) + 1;
    const indent = src.slice(lineStart, at);
    const close = '\n' + indent + '}\n';
    return src.slice(at, src.indexOf(close, at) + close.length);
}

// ---- 사진 표시 캐시 ----
(function () {
    const store = { 'bsaCloudPhotoStorage:c1': JSON.stringify(['p1']) };
    let gets = 0, sets = 0;
    const timers = [];
    const ctx = {
        window: { state: { companyId: 'c1' }, addEventListener() {} },
        localStorage: {
            getItem: (k) => { gets++; return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
            setItem: (k, v) => { sets++; store[k] = v; }
        },
        setTimeout: (fn) => { timers.push(fn); return timers.length; },
        clearTimeout: () => {},
        getCompanyDocId: () => ctx.window.state.companyId,
        syncJournal: null
    };
    vm.createContext(ctx);
    const at = app.indexOf('    let _photoMarkCache = ');
    const end = app.indexOf('\n    function findBuildingById(', at);
    assert.ok(at > 0 && end > at);
    vm.runInContext(sliceFn(app, 'function photoStorageMarkKey(') + app.slice(at, end), ctx);
    for (let i = 0; i < 5000; i++) ctx.isPhotoMarkedOnStorage('x' + i);
    assert.strictEqual(gets, 1, '회사별로 한 번만 읽음(예전엔 사진마다)');
    assert.strictEqual(ctx.isPhotoMarkedOnStorage('p1'), true);
    for (let i = 0; i < 3000; i++) ctx.markPhotoOnStorage('n' + i);
    assert.strictEqual(sets, 0, '표시마다 쓰지 않음(예전엔 표시마다 전체를 다시 씀)');
    timers.forEach((fn) => fn());
    assert.strictEqual(sets, 1, '모아서 한 번 저장');
    assert.strictEqual(JSON.parse(store['bsaCloudPhotoStorage:c1']).length, 3001);
    ctx.unmarkPhotoOnStorage('p1');
    ctx.window._cloudSyncedPhotoIds.delete('p1');
    assert.strictEqual(ctx.isPhotoMarkedOnStorage('p1'), false);
    // 회사가 바뀌면 앞 회사 것을 먼저 저장하고 새 회사 목록을 읽음
    ctx.window.state.companyId = 'c2';
    ctx.window._cloudSyncedPhotoIds.clear();
    assert.strictEqual(ctx.isPhotoMarkedOnStorage('n1'), false, '다른 회사 표시가 섞이지 않음');
    assert.ok(!JSON.parse(store['bsaCloudPhotoStorage:c1']).includes('p1'), '앞 회사 지움도 저장됨');
    assert.ok(/window\.addEventListener\('pagehide', flushPhotoMarks\)/.test(app), '앱을 닫을 때 바로 저장');
})();

// ---- 오류 기록 회사 채우기 ----
const errLog = read('js/core/error-log.js');
assert.ok(/if \(!doc\.companyId && st\.companyId\) doc\.companyId = clip\(st\.companyId, LIMITS\.companyId\);/.test(errLog));

// ---- 구조도 임시 그림 해제 ----
const sl = read('js/tabs/struct-layer.js');
assert.ok(/function dropTempOverlay\(rec\)/.test(sl) && /URL\.revokeObjectURL\(u\)/.test(sl));
assert.ok(!/ui\.tempOverlay = null;\n/.test(sl.replace('if (ui.tempOverlay === rec) ui.tempOverlay = null;', '')), '임시 그림을 해제 없이 버리는 곳 없음');

// ---- 배포 목록 ----
const www = read('scripts/prepare-www.ps1');
['report-summary.html', 'struct-plan.html'].forEach((f) => assert.ok(www.includes("'" + f + "'"), 'prepare-www.ps1 에 ' + f));
const rs = read('report-summary.html');
const localScripts = rs.match(/<script src="js\/[^"]+"/g) || [];
assert.ok(localScripts.length >= 5 && localScripts.every((s) => /\?v=/.test(s)), '요약 보고서 스크립트마다 버전 표시');
assert.ok(read('scripts/prepare-pages.py').includes('for page_name in ("struct-plan.html", "report-summary.html"):'));

console.log('test-audit-misc-2026-12-03: ok');
