'use strict';
// 2026-12-08 「오프라인 상태에서 도면 수정하니 도면이 안 보이고 온라인으로 돌아와도 안 보임(핀은 있음)」
// 오프라인이면 서버 지우기·올리기 약속이 끝나지 않아, 옛 도면을 지운 채 새 도면을 기기에 저장하기 전에 멈췄다.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

(async () => {
    // 1) 서버 단계: 오프라인이면 부르지도 않고, 온라인이어도 끝나지 않으면 시간 제한 뒤 null
    const withTimeoutSrc = extractFunction(app, '    function withTimeout(');
    const stepSrc = extractFunction(app, '    function floorDrawingCloudStep(');
    const make = (onLine) => new Function('navigator', 'console', `${withTimeoutSrc}\n${stepSrc}\nreturn floorDrawingCloudStep;`)(
        { onLine }, { warn() {} });
    let called = 0;
    const off = make(false);
    assert.strictEqual(await off(() => { called++; return new Promise(() => {}); }), null);
    assert.strictEqual(called, 0, '오프라인이면 서버 단계를 부르지 않음');
    const on = make(true);
    const t0 = Date.now();
    assert.strictEqual(await on(() => new Promise(() => {}), 50), null, '끝나지 않는 약속은 시간 제한');
    assert.ok(Date.now() - t0 < 1000);
    assert.strictEqual(await on(() => Promise.resolve(true)), true);
    assert.strictEqual(await on(() => Promise.reject(new Error('x'))), null);

    // 2) 교체 전 지우기: 서버 티어 지우기는 이 단계로(멈추지 않게)
    const inv = extractFunction(app, '    async function invalidateFloorDrawingBeforeReplace(');
    assert.ok(/floorDrawingCloudStep\(\(\) => \(typeof deleteFloorDrawingTiersFromCloud/.test(inv), '서버 티어 지우기 = 시간 제한');
    const pdfRm = extractFunction(app, '    async function markFloorPdfRemoved(');
    assert.ok(/floorDrawingCloudStep\(\(\) => deleteFloorDrawingPdfFromCloud/.test(pdfRm), '서버 PDF 지우기 = 시간 제한');

    // 3) 편집기 저장: 기기 저장·화면 표시가 서버 올리기보다 먼저, 올리기는 모두 시간 제한 단계로
    const rep = extractFunction(app, '    async function replaceFloorDrawingFromEditor(');
    const iPersist = rep.indexOf('await persistFloorDrawingAssetsForFloor(bldg, floorCode);');
    const iLocal = rep.indexOf('saveStateToLocalStorage();');
    const iLoad = rep.indexOf('loadFloorDrawing(floorCode, { forceClear: true });');
    const iUp = rep.indexOf('uploadFloorDrawing(bldg.id');
    assert.ok(iPersist > 0 && iLocal > 0 && iLoad > 0 && iUp > 0);
    assert.ok(iPersist < iUp && iLocal < iUp && iLoad < iUp, '기기 저장·표시 먼저, 서버 올리기는 나중');
    assert.ok(/markPendingDrawingUpload\(`\$\{bldg\.id\}_\$\{floorCode\}`/.test(rep.slice(0, iUp)), '연결되면 동기화가 올리게 표시');
    assert.ok(!/await upload\w+\(/.test(rep), '서버 올리기를 바로 기다리지 않음(끝나지 않을 수 있음)');
    ['uploadFloorDrawing(', 'uploadFloorDrawingTiers(', 'uploadFloorDrawingPdf('].forEach((n) => {
        assert.ok(rep.includes(`floorDrawingCloudStep(() => ${n}`), `${n} = 시간 제한 단계`);
    });
    console.log('test-drawing-editor-offline-save: ok');
})().catch((e) => { console.error(e); process.exit(1); });
