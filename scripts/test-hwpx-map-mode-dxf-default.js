'use strict';
// 2026-12-07 DXF로 올린 현장은 한글 출력 위치도 형식이 EMF로 먼저 선택된다.
// 2026-12-09 DXF로 올린 층의 위치도(결함·비파괴·균열게이지)는 고른 형식과 상관없이 늘 EMF.
//   도면 층이 전부 DXF면 묻지 않고, 섞여 있으면 PDF·그림 층의 형식만 묻는다.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const askSrc = extractFunction(app, 'async function askHwpxMapImageMode(');
const stateSrc = extractFunction(app, 'function hwpxDongsDxfState(');
const fromDxfSrc = extractFunction(app, 'function hwpxFloorFromDxf(');
const hintSrc = extractFunction(app, 'function hwpxNdtMapDxfHint(');
const locSrc = extractFunction(app, 'async function hwpxLocationMapSvgPicture(');
const ndtSrc = extractFunction(app, 'async function hwpxNdtMapEmfPicture(');

function makeAsk(saved, pick) {
    const store = { v: saved };
    const seen = { asked: false };
    const localStorage = { getItem: () => store.v, setItem: (_k, v) => { store.v = v; } };
    const window = {
        appChoose: async (msg, _items, opts) => {
            seen.asked = true;
            seen.msg = msg;
            seen.def = opts.defaultIndex;
            return pick === undefined ? opts.defaultIndex : pick;
        }
    };
    const ask = new Function('window', 'localStorage', 'HWPX_MAP_MODE_KEY', `${askSrc}; return askHwpxMapImageMode;`)(window, localStorage, 'k');
    return { ask, store, seen };
}

(async () => {
    // 도면 층이 전부 DXF: 묻지 않고 EMF, 저장값 그대로
    let t = makeAsk('png');
    assert.strictEqual(await t.ask('all'), 'emf');
    assert.strictEqual(t.seen.asked, false);
    assert.strictEqual(t.store.v, 'png');
    // 섞인 현장: PDF·그림 층 형식만 묻는다(지난번 것 먼저, 고른 것 적어 둠). DXF 층은 늘 EMF라고 알린다
    t = makeAsk(null);
    assert.strictEqual(await t.ask('some'), 'png');
    assert.ok(/DXF로 올린 층의 위치도는 늘 EMF/.test(t.seen.msg));
    t = makeAsk('emf', 0);
    assert.strictEqual(await t.ask('some'), 'png');
    assert.strictEqual(t.store.v, 'png');
    // 취소
    t = makeAsk(null, null);
    assert.strictEqual(await t.ask('some'), null);
    // DXF 없는 현장: 예전 그대로(지난번 것, 없으면 PNG)
    t = makeAsk(null);
    assert.strictEqual(await t.ask('none'), 'png');
    assert.ok(!/DXF로 올린 층/.test(t.seen.msg));
    t = makeAsk('emf');
    assert.strictEqual(await t.ask('none'), 'emf');
    t = makeAsk('png', 1);
    assert.strictEqual(await t.ask('none'), 'emf');
    assert.strictEqual(t.store.v, 'emf');

    // DXF 층 판별: 화면 벡터 보기·현장 DXF 표시·기기 기억 중 하나면 DXF, 도면 지운 층은 아님
    const keySet = new Set(['b1_3F']);
    const fromDxf = new Function('window', 'isFloorDxfView', 'isFloorDxfMarked', 'dxfFloorKeySet',
        `${fromDxfSrc}; return hwpxFloorFromDxf;`)(
        { isFloorPdfRemoved: (_b, fc) => fc === 'RM' },
        (_b, fc) => fc === '1F' || fc === 'RM',
        (_b, fc) => fc === '2F',
        () => keySet
    );
    const b1 = { id: 'b1' };
    assert.strictEqual(fromDxf(b1, '1F'), true);
    assert.strictEqual(fromDxf(b1, '2F'), true);
    assert.strictEqual(fromDxf(b1, '3F'), true);
    assert.strictEqual(fromDxf(b1, '4F'), false);
    assert.strictEqual(fromDxf(b1, 'RM'), false);
    assert.strictEqual(fromDxf(null, '1F'), false);

    // 고른 동의 DXF 상태: 도면 있는 층만 센다
    const dxfState = new Function('listNdtFloorCodesForBuilding', 'hwpxFloorFromDxf', `${stateSrc}; return hwpxDongsDxfState;`)(
        () => ['B1', '1F', '2F'],
        (b, fc) => b.id === 'dxf' && fc !== 'B1'
    );
    assert.strictEqual(dxfState([{ id: 'pdf', floorDrawings: { B1: 'x', '1F': 'y' } }]), 'none');
    assert.strictEqual(dxfState([{ id: 'dxf', floorDrawings: { '1F': 'y', '2F': 'z' } }]), 'all');
    assert.strictEqual(dxfState([{ id: 'dxf', floorDrawings: { B1: 'x', '1F': 'y' } }]), 'some');
    assert.strictEqual(dxfState([{ id: 'dxf', floorDrawings: {} }, { id: 'pdf', floorDrawings: { '1F': 'y' } }]), 'some');

    // 비파괴 바탕: 전용 도면이 있으면 그 도면(DXF·PDF로 올렸으면 'maybe'), 없으면 층 도면
    const st = { currentBuildingId: 'b1', ndtImages: { b1_2F: 'img' }, ndtDrawingRefs: { b1_3F: { id: 'n3', pdfId: 'p3' }, b1_2F: { id: 'n2' } } };
    const hint = new Function('window', 'ndtDrawingRefFor', 'hwpxFloorFromDxf', `${hintSrc}; return hwpxNdtMapDxfHint;`)(
        { state: st },
        (k) => st.ndtDrawingRefs[k] || null,
        (_b, fc) => fc !== '4F'
    );
    assert.strictEqual(hint(b1, '1F'), 'yes');
    assert.strictEqual(hint(b1, '2F'), 'no');
    assert.strictEqual(hint(b1, '3F'), 'maybe');
    assert.strictEqual(hint(b1, '4F'), 'no');

    // 결함위치도: PNG를 골라도 DXF 층은 EMF, 그 밖은 그림
    const toasts = [];
    const mkLoc = (mode, isDxf, emf) => new Function('_hwpxMapImageMode', 'hwpxFloorFromDxf', 'hwpxRenderBuilding', 'renderFloorPlanEmfForReport',
        'noteHwpxDxfEmfFallback', 'getFloorLabel', `${locSrc}; return hwpxLocationMapSvgPicture;`)(
        mode, () => isDxf, () => b1, async () => emf, (l) => toasts.push(l), (fc) => fc
    );
    const EMF = { bytes: new Uint8Array([1]), w: 10, h: 20 };
    assert.strictEqual((await mkLoc('png', true, EMF)('1F')).ext, 'emf');
    assert.strictEqual(await mkLoc('png', false, EMF)('1F'), null);
    assert.strictEqual((await mkLoc('emf', false, EMF)('1F')).mime, 'image/emf');
    assert.strictEqual(await mkLoc('png', true, null)('1F'), null);
    assert.deepStrictEqual(toasts, ['1F'], 'DXF 층 EMF 실패는 알린다');

    // 비파괴·균열게이지 위치도
    const mkNdt = (mode, h, r) => new Function('_hwpxMapImageMode', 'hwpxNdtMapDxfHint', 'renderNdtFloorPlanEmfForReport',
        'noteHwpxDxfEmfFallback', 'getFloorLabel', `${ndtSrc}; return hwpxNdtMapEmfPicture;`)(
        mode, () => h, async () => r, () => {}, (fc) => fc
    );
    const VEC = { bytes: new Uint8Array([1]), w: 1, h: 1, vector: true };
    const IMG = { bytes: new Uint8Array([1]), w: 1, h: 1, vector: false };
    assert.strictEqual((await mkNdt('png', 'yes', IMG)(b1, '1F', '실측')).ext, 'emf');
    assert.strictEqual(await mkNdt('png', 'no', VEC)(b1, '1F', '실측'), null);
    assert.strictEqual((await mkNdt('png', 'maybe', VEC)(b1, '1F', '실측')).ext, 'emf');
    assert.strictEqual(await mkNdt('png', 'maybe', IMG)(b1, '1F', '실측'), null);
    assert.strictEqual((await mkNdt('emf', 'no', IMG)(b1, '1F', '실측')).ext, 'emf');

    // 연결
    assert.ok(app.includes('askHwpxMapImageMode(hwpxDongsDxfState(dongBuildings))'), '한글 출력에 연결');
    assert.strictEqual((app.match(/return await hwpxNdtMapEmfPicture\(/g) || []).length, 2, '한 동·여러 동 비파괴 위치도');
    assert.ok(app.includes("emfPic = await hwpxNdtMapEmfPicture(owner.b, floorCode, '균열모니터')"), '균열게이지 위치도');
    assert.ok(!/if \(_hwpxMapImageMode !== 'emf'\) return null;/.test(app), 'EMF 고를 때만 EMF로 나가는 옛 분기 없음');
    console.log('test-hwpx-map-mode-dxf-default: ok');
})().catch((e) => { console.error(e); process.exit(1); });
