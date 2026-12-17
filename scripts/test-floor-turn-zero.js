'use strict';
/**
 * 2026-12-17 「지금 방향을 0도로」 — 도면을 90° 단위로 돌려 다시 저장
 * - 마킹 변환이 화면 회전과 같은 자리 / DXF: 돌린 뒤에도 마킹의 원래 캐드 좌표가 그대로 / 출력 범위·변위 방향
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const MA = require('../js/core/marking-align.js');
const P = require('../js/core/dxf-to-pdf.js');
const W = require('../js/core/dxf-write.js');
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= (e || 1e-6), `${m || ''} ${a} ≠ ${b}`);

// 화면 회전(paintMapCanvas)과 같은 자리: 90° = translate(H,0)·rotate(90)
const w = 4000, h = 2828;
[[90, (x, y) => [h - y, x]], [180, (x, y) => [w - x, h - y]], [270, (x, y) => [y, w - x]]].forEach(([deg, want]) => {
    const T = MA.quarterTurnTransform(deg, w, h);
    const p = MA.applyPoint(T, 300, 700);
    assert.deepStrictEqual([p.x, p.y], want(300, 700), deg + '°');
    // 네 번(또는 두 번) 돌리면 제자리
    let q = { x: 300, y: 700 }, cw = w, ch = h;
    for (let i = 0; i < 4; i++) { q = MA.applyPoint(MA.quarterTurnTransform(deg, cw, ch), q.x, q.y); if (deg !== 180) [cw, ch] = [ch, cw]; }
    near(q.x, 300); near(q.y, 700);
});

// DXF: 그림 좌표 → 캐드 좌표가 돌리기 전후로 같다(두 번 이어 돌려도)
const flat = { polylines: [{ pts: [1000, 2000, 5000, 2000, 5000, 4000], closed: false, lwt: 30 }], texts: [{ x: 1500, y: 2500, h: 100, rot: 0, text: '가' }], unit: 4 };
const fit0 = P.computeFit({ minX: 1000, minY: 2000, maxX: 5000, maxY: 4000 });
const cad = (fit, iw, ih, x, y) => P.unrotateWorld(fit, ...P.pdfToWorld(fit, x * fit.pageW / iw, fit.pageH - y * fit.pageH / ih));
[90, 180, 270].forEach((deg) => {
    let cur = { flat, fit: P.buildMeta(fit0, 4, 'a.dxf') };
    let iw = 4000, ih = 4000 * fit0.pageH / fit0.pageW, pt = { x: 900, y: 700 };
    const want = cad(cur.fit, iw, ih, pt.x, pt.y);
    for (let n = 0; n < 3; n++) {
        const T = MA.quarterTurnTransform(deg, iw, ih);
        pt = MA.applyPoint(T, pt.x, pt.y);
        if (deg !== 180) [iw, ih] = [ih, iw];
        const r = P.rotateFlat(cur.flat, cur.fit, deg);
        cur = { flat: r.flat, fit: P.parseMetaFromKeywords(P.encodeMeta(P.buildMeta(r.fit, 4, 'a.dxf'))) };
        const got = cad(cur.fit, iw, ih, pt.x, pt.y);
        near(got[0], want[0], 1e-6, `${deg}° ${n}번째 x`); near(got[1], want[1], 1e-6, `${deg}° ${n}번째 y`);
        assert.strictEqual(Number(cur.fit.rot) || 0, (deg * (n + 1)) % 360);
        // 선·글자도 원래 캐드 좌표로 되돌아온다
        const l0 = P.unrotateWorld(cur.fit, cur.flat.polylines[0].pts[0], cur.flat.polylines[0].pts[1]);
        near(l0[0], 1000, 1e-6); near(l0[1], 2000, 1e-6);
        near((cur.flat.texts[0].rot + (Number(cur.fit.rot) || 0)) % 360, 0);
        // 쪽 안에 들어 있다
        const pg = P.worldToPdf(cur.fit, cur.flat.polylines[0].pts[0], cur.flat.polylines[0].pts[1]);
        assert.ok(pg[0] >= 0 && pg[0] <= cur.fit.pageW && pg[1] >= 0 && pg[1] <= cur.fit.pageH);
    }
    assert.strictEqual(cur.flat.polylines[0].lwt, 30, '선 가중치 유지');
});
assert.ok(!('rot' in P.buildMeta(fit0, 4, '')), '안 돌린 도면의 표시는 예전 그대로');

// DXF 쓰기: 글자가 원래 캐드 방향에 맞게 돈다
const dxf = W.buildMarkingDxf({ plans: [{ label: 'NO.01', color: '#ff0000', fontSize: 10, boxX: 50, boxY: 50, boxW: 40, boxH: 15, leaders: [] }], toWorld: (x, y) => ({ x, y: -y }), unitPerPx: 1, textRot: 90 });
assert.ok(/\r?\nNO\.01\r?\n(?:41\r?\n[^\n]*\n)?50\r?\n90\r?\n/.test(dxf.replace(/^ +/gm, '')), 'NO 글자 90°');
assert.ok(!/NO\.01\r?\n50\r?\n/.test(W.buildMarkingDxf({ plans: [{ label: 'NO.01', color: '#ff0000', fontSize: 10, boxX: 50, boxY: 50, boxW: 40, boxH: 15, leaders: [] }], toWorld: (x, y) => ({ x, y: -y }), unitPerPx: 1 })), '안 돌린 도면은 그대로');

// 출력 범위
assert.deepStrictEqual(MA.rotateStoredCrop({ nx: 0.1, ny: 0.2, nw: 0.3, nh: 0.4, lc: 'tl' }, 90), { nx: 0.4, ny: 0.1, nw: 0.4, nh: 0.3, lc: 'tl' });
assert.deepStrictEqual(MA.rotateStoredCrop(MA.rotateStoredCrop({ nx: 0.1, ny: 0.2, nw: 0.3, nh: 0.4 }, 90), 270), { nx: 0.1, ny: 0.2, nw: 0.3, nh: 0.4 });
assert.strictEqual(MA.rotateStoredCrop(null, 90), null);

// 기울기 변위 방향: 왼쪽·오른쪽으로 고른 것은 도면 기준 글자라 같이 돈다
const tilt = { category: '기울기', dispSide: 'left', dispDirection: '↑', boxX: 1, boxY: 1, targetX: 2, targetY: 2 };
MA.transformNdtItem(tilt, MA.quarterTurnTransform(90, w, h));
assert.strictEqual(tilt.dispDirection, '→');
assert.strictEqual(MA.rotateDirGlyph('-', 90), '-');
const plain = { dispSide: 'left', dispDirection: '↑', boxX: 1, boxY: 1 };
MA.transformNdtItem(plain, { a: 1.2, b: 0, e: 5, f: 5 });
assert.strictEqual(plain.dispDirection, '↑', '크기만 맞출 때는 그대로');

// 앱 연결: 새 도면을 띄우기 전에 좌표를 옮기고, 층을 바꿀 때 옛 각도를 되쓰지 않는다
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
assert.ok(app.indexOf('opts.beforeShow(bldg)') > app.indexOf('await keepNewFloorDrawing(bldg, floorCode);\n        // 2026-12-17') || /beforeShow\(bldg\)/.test(app));
assert.ok(/getSavedFloorDrawingRotation\(state\.currentBuildingId, prevFloor\) === null/.test(app));
assert.ok(/entry\.rot0 = 1/.test(app) && /e\.rot0 && !known\.has/.test(app));
assert.ok(/id="btnFixDrawingRotation"/.test(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')));

// 다른 기기: 옛 도면에서 새로 찍은 마킹은 돌려 주고, 보기 각도는 한 번만 0으로
{
    const { extractFunction } = require('./lib-extract-fn');
    const T = MA.quarterTurnTransform(90, w, h);
    const entry = Object.assign(MA.makeAlignEntry(T, { d: true, n: true }, 1000, 'al_1'), { rot0: 1 });
    const state = { floorAlignLog: {}, defects: { b_1F: [{ id: 'a', x: 100, y: 200 }, { id: 'mine', x: 300, y: 700 }] }, ndtData: {}, ndtDisplacementGroups: {} };
    const fixed = [];
    const run = new Function('window', 'applyRemoteRotationFix', extractFunction(app, 'function reconcileFloorAlign(') + '\nreturn reconcileFloorAlign;')(
        { state, BSA: { markingAlign: MA, syncMerge: require('../js/core/sync-merge.js') } }, (k) => fixed.push(k));
    const moved = MA.applyPoint(T, 100, 200);
    const bundle = { alignLog: JSON.parse(JSON.stringify([entry])), markings: { items: [{ id: 'a', x: moved.x, y: moved.y }] }, ndt: {} };
    run('b_1F', bundle);
    assert.deepStrictEqual(state.defects.b_1F.map((d) => [d.x, d.y]), [[h - 200, 100], [h - 700, 300]]);
    assert.deepStrictEqual(fixed, ['b_1F']);
    run('b_1F', bundle);
    assert.deepStrictEqual(state.defects.b_1F[1], { id: 'mine', x: h - 700, y: 300 }, '두 번 안 돌림');
    assert.strictEqual(fixed.length, 1, '그 뒤 사용자가 돌려 보는 각도는 안 건드림');
}
// 글자 메모도 같이 돈다 · 돌린 도면이 올라가기 전에는 좌표를 올리지 않는다(10분까지)
{
    const { extractFunction } = require('./lib-extract-fn');
    const DM = require('../js/core/drawing-memo.js');
    const state = { drawingMemos: { b_1F: [{ id: 'm', x: 100, y: 200, text: 'a', updatedAt: 5 }] } };
    const turn = new Function('window', 'state', 'floorNdtUsesOwnDrawing', 'moveFloorExtrasByTransform', 'gridLib', 'bsaSyncNow',
        extractFunction(app, 'function turnFloorCoordinates(') + '\nreturn turnFloorCoordinates;')(
        { BSA: { markingAlign: MA, drawingMemo: DM } }, state, () => true, () => ({ ndt: 0, struct: 0 }), () => null, () => 2000);
    turn('b_1F', MA.quarterTurnTransform(90, w, h), 90, w, h);
    const m = state.drawingMemos.b_1F[0];
    assert.deepStrictEqual([m.x, m.y, m.updatedAt], [h - 200, 100, 6], '시각은 바로 다음으로만');
    // 다른 기기가 오프라인에서 나중에 고친 글자·새로 적은 메모·가이드: 글자는 남고 자리는 돌아간다
    {
        const SM = require('../js/core/sync-merge.js');
        const GS = require('../js/core/guide-shapes.js');
        const log = state.floorAlignLog.b_1F;
        const B = { defects: {}, ndtData: {}, ndtDisplacementGroups: {},
            drawingMemos: { b_1F: [{ id: 'm', x: 100, y: 200, text: 'B가 고침', updatedAt: 50 }, { id: 'n', x: 300, y: 700, text: '새', updatedAt: 60 }] },
            guideShapes: { b_1F: [{ id: 'g', type: 'line', x1: 100, y1: 200, x2: 300, y2: 700, updatedAt: 9 }] } };
        const rec = (st) => new Function('window', 'applyRemoteRotationFix', extractFunction(app, 'function reconcileFloorAlign(') + '\nreturn reconcileFloorAlign;')(
            { state: st, BSA: { markingAlign: MA, syncMerge: SM } }, () => {});
        const bundle = { alignLog: log, memos: DM.packFor(state, 'b_1F') };
        for (let i = 0; i < 2; i++) DM.mergePackIntoState(B, 'b_1F', rec(B)('b_1F', JSON.parse(JSON.stringify(bundle))).memos, SM.mergeNdtDataMaps);
        const got = Object.fromEntries(B.drawingMemos.b_1F.map((x) => [x.id, [x.x, x.y, x.text]]));
        assert.deepStrictEqual(got, { m: [h - 200, 100, 'B가 고침'], n: [h - 700, 300, '새'] });
        const g = B.guideShapes.b_1F[0];
        assert.deepStrictEqual([g.x1, g.y1, g.x2, g.y2, g.updatedAt], [h - 200, 100, h - 700, 300, 9]);
        // 반대로 돌린 기기가 아직 안 돌린 서버 층을 받을 때: 서버 사본을 돌려서 합친다
        const A = JSON.parse(JSON.stringify(Object.assign({ defects: {}, ndtData: {}, ndtDisplacementGroups: {} }, state)));
        const old = { alignLog: [], memos: { items: [{ id: 'm', x: 100, y: 200, text: '서버', updatedAt: 70 }] } };
        assert.deepStrictEqual(rec(A)('b_1F', old).memos.items.map((x) => [x.x, x.y]), [[h - 200, 100]]);
        assert.strictEqual(old.memos.items[0].x, 100);
        // 「마킹 맞추기」(메모를 안 옮기는 기록)에는 메모가 안 움직인다
        const C = { defects: {}, drawingMemos: { b_1F: [{ id: 'm', x: 1, y: 2, updatedAt: 1 }] } };
        rec(C)('b_1F', { alignLog: [MA.makeAlignEntry({ a: 2, b: 0, e: 5, f: 5 }, { d: 1, n: 1 }, 9, 'z')] });
        assert.strictEqual(C.drawingMemos.b_1F[0].x, 1);
        assert.ok(GS);
    }
    let pend = { b_1F: 1500 }; let clock = 1e6;
    const waits = new Function('window', 'readPendingDrawingUploads', 'Date', 'const _turnHoldSince = new Map();' + extractFunction(app, 'function floorWaitsForTurnedDrawing(') + '\nreturn floorWaitsForTurnedDrawing;')(
        { state }, () => pend, { now: () => clock });
    assert.strictEqual(waits('b_1F'), true);
    clock += 11 * 60000; assert.strictEqual(waits('b_1F'), false, '도면이 계속 안 올라가도 마킹은 올린다');
    pend = {}; assert.strictEqual(waits('b_1F'), false);
    pend = { b_1F: 9000 }; assert.strictEqual(waits('b_1F'), false, '나중에 넣은 다른 도면은 기다리지 않는다');
    assert.ok(/floorCandidates\.filter\(\(k\) => floorWaitsForTurnedDrawing\(k\)\)/.test(app));
}
console.log('test-floor-turn-zero: ok');
