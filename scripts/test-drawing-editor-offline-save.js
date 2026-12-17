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

    // 3) 2026-12-17 새 도면은 기기에 저장하고 「올려야 함」만 표시 — 서버 올리기는 동기화가 뒤에서 한다(저장 창이 기다리지 않게)
    const keep = extractFunction(app, '    async function keepNewFloorDrawing(');
    const order = ['await persistFloorDrawingAssetsForFloor(bldg, floorCode);', "idbSet('floorDrawingPdfs', key, pdf)", 'mirrorFloorDrawingToLiveBuildings(bldg, floorCode);', 'markPendingDrawingUpload(key', 'saveStateToLocalStorage();'].map((x) => keep.indexOf(x));
    assert.ok(order.every((at, k) => at > 0 && (!k || at > order[k - 1])), '기기 저장(그림·PDF) → 목록의 건물에 반영 → 표시 → 상태 저장');
    const rep = extractFunction(app, '    async function replaceFloorDrawingFromEditor(');
    const iKeep = rep.indexOf('await keepNewFloorDrawing(bldg, floorCode);');
    const iLoad = rep.indexOf('loadFloorDrawing(floorCode, { forceClear: true });');
    const iSync = rep.indexOf('syncStateToFirebase()');
    assert.ok(iKeep > 0 && iLoad > iKeep && iSync > iLoad, '편집기: 기기 저장 → 화면 표시 → 동기화에 맡김');
    const edit = app.slice(app.indexOf('// Process newly added drawings and merge into existing bldg'), app.indexOf('// 사용자가 지정한 층 이름·순서를 유지한 채 도면 층 목록을 고정'));
    assert.ok(edit.includes('await keepNewFloorDrawing(bldg, item.floorCode);'), '건물 수정창');
    const add = app.slice(app.indexOf('const floorDrawingsMap = {};'), app.indexOf('showDrawingsSavedToast(name, notOnServer'));
    assert.ok(add.indexOf('markPendingDrawingUpload(`${newBuildingId}_${fc}`') > add.indexOf('await persistBuildingDrawingAssetsNow(newBldg);'), '새 건물: 기기 저장 뒤 표시');
    [rep, edit, add].forEach((src) => {
        assert.ok(!/uploadFloorDrawing(Tiers|Pdf)?\(/.test(src), '저장 창에서 서버 올리기를 하지 않음(기다리지도, 두 번 올리지도 않게)');
        assert.ok(!/invalidateFloorDrawingBeforeReplace\((?![^;]*cloudLater: true)/.test(src) && !/markFloorPdfRemoved\((?![^;]*cloudLater: true)/.test(src), '서버의 옛 도면 지우기도 기다리지 않음');
    });
    assert.ok(/if \(opts && opts\.cloudLater\) return;/.test(pdfRm) && pdfRm.indexOf('floorPdfRemovedAt') < pdfRm.indexOf('opts.cloudLater'), 'PDF를 뺀 시각은 남긴다');

    // 4) 뒤에서 올리기: 새로 넣은 도면 먼저, 올리는 사이 또 넣은 도면도 이어서
    const sync = extractFunction(app, '    async function syncStateToFirebase(');
    assert.ok(sync.indexOf('{ pendingOnly: true }') > 0 && sync.indexOf('{ pendingOnly: true }') < sync.indexOf('await uploadFloorDrawingPdfsForSync('), '방금 넣은 도면 먼저');
    const phaseSrc = extractFunction(app, '    async function runDrawingUploadPhase(');
    const phase = async (upload, pendingMap) => {
        const st = { map: pendingMap, sched: 0, toasts: [] };
        const run = new Function('st', 'window', 'PHOTO_SYNC_WAIT_MS', 'let _drawingDrain = null, _drawingUploadFails = 0, _drawingRetryN = 0; const scheduleDrawingRetry = () => {}; const readPendingDrawingUploads = () => Object.assign({}, st.map); const scheduleSyncToFirebase = () => { st.sched++; }; const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms)); const console = { warn() {} };\n' + phaseSrc + '\nreturn runDrawingUploadPhase;')(
            st, { state: { companyId: 'c', buildings: [] }, showToast: (m) => st.toasts.push(m) }, 50);
        await run(() => upload(st));
        await new Promise((r) => setTimeout(r, 5));
        return st;
    };
    let st = await phase(async (x) => { delete x.map.a; }, { a: 1, b: 2 });
    assert.strictEqual(st.sched, 1); assert.deepStrictEqual(st.toasts, ['도면 1개 층을 서버에 올렸습니다.']);
    st = await phase(async (x) => { x.map.c = 9; }, { a: 1 });
    assert.strictEqual(st.sched, 1, '올리는 사이 새로 넣은 도면은 이어서 올린다'); assert.deepStrictEqual(st.toasts, []);
    st = await phase(async (x) => { x.map.a = 5; }, { a: 1 });
    assert.strictEqual(st.sched, 1, '올리는 사이 같은 층을 또 바꿔도 이어서');
    st = await phase(async () => { throw new Error('서버 무응답'); }, { a: 1 });
    assert.strictEqual(st.sched, 0, '실패만 했으면 곧바로 다시 돌지 않는다(몇 분마다 깨우기가 다시 올림)');

    // 5) 건물 열기: 열 층의 도면이 기기에 있으면 서버 확인을 기다리지 않는다
    assert.ok(/if \(openCode && floorHasDrawingData\(bldg, openCode\) && !isDeletedDrawingFloor\(bldg, openCode\)\) \{[^]*?\} else \{\s*await cleanFloors;/.test(app));
    console.log('test-drawing-editor-offline-save: ok');
})().catch((e) => { console.error(e); process.exit(1); });
