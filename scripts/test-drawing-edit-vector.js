'use strict';
// 도면 편집기 DXF 벡터 저장(2026-11-24): 지우기 영역으로 캐드 선 자르기 · 기록용 캔버스 · 편집 결과 → 펼친 DXF(옛 좌표계 그대로)
const assert = require('assert');
const V = require('../js/core/drawing-edit-vector.js');
const P = require('../js/core/dxf-to-pdf.js');
const DV = require('../js/core/dxf-view.js');

const near = (a, b, eps, msg) => assert(Math.abs(a - b) <= (eps || 1e-6), (msg || '') + ` ${a} ≈ ${b}`);

// 볼록 다각형 안 구간
{
    const sq = V.makeConvex([[0, 0], [10, 0], [10, 10], [0, 10]]);
    const iv = V.segInside(sq, -5, 5, 15, 5);
    near(iv[0], 0.25); near(iv[1], 0.75);
    assert.strictEqual(V.segInside(sq, -5, 20, 15, 20), null, '밖');
    // 시계 방향으로 줘도 같다
    const cw = V.makeConvex([[0, 10], [10, 10], [10, 0], [0, 0]]);
    const iv2 = V.segInside(cw, -5, 5, 15, 5);
    near(iv2[0], 0.25); near(iv2[1], 0.75);
    assert(V.pointInConvex(sq, 5, 5) && !V.pointInConvex(sq, 11, 5));
    console.log('볼록 다각형 구간: ok');
}

// 폴리선 자르기: 가운데가 잘리면 두 조각, 안 닿으면 null, 닫힌 사각형은 한 줄로 이어짐
{
    const hole = V.makeConvex([[4, -1], [6, -1], [6, 1], [4, 1]]);
    const pieces = V.cutPolyline([0, 0, 10, 0], false, [hole]);
    assert.strictEqual(pieces.length, 2);
    assert.deepStrictEqual(pieces[0].map((v) => Math.round(v * 1000) / 1000), [0, 0, 4, 0]);
    assert.deepStrictEqual(pieces[1].map((v) => Math.round(v * 1000) / 1000), [6, 0, 10, 0]);
    assert.strictEqual(V.cutPolyline([0, 5, 10, 5], false, [hole]), null, '안 닿음');
    // 꺾인 폴리선: 꺾인 점에서 끊기지 않고 이어진다
    const bent = V.cutPolyline([0, 0, 10, 0, 10, 10], false, [V.makeConvex([[-1, -1], [2, -1], [2, 1], [-1, 1]])]);
    assert.strictEqual(bent.length, 1);
    assert.deepStrictEqual(bent[0].map((v) => Math.round(v)), [2, 0, 10, 0, 10, 10]);
    // 닫힌 사각형 윗변 가운데를 지우면 한 줄(열린 폴리선)로
    const rect = [0, 0, 10, 0, 10, 10, 0, 10];
    const cut = V.cutPolyline(rect, true, [V.makeConvex([[4, 9], [6, 9], [6, 11], [4, 11]])]);
    assert.strictEqual(cut.length, 1, '닫힌 선은 이어 붙여 한 줄');
    const c = cut[0].map((v) => Math.round(v));
    assert.deepStrictEqual([c[0], c[1]], [4, 10]);
    assert.deepStrictEqual([c[c.length - 2], c[c.length - 1]], [6, 10]);
    // 완전히 덮으면 빈 목록
    assert.deepStrictEqual(V.cutPolyline([2, 2, 3, 3], false, [V.makeConvex([[0, 0], [5, 0], [5, 5], [0, 5]])]), []);
    console.log('폴리선 자르기: ok');
}

// 기록용 캔버스: 흰 사각형 = 지우기, 검은 선 = 선, 잘림 영역 안만, 글자 각도
{
    const R = V.createRecorder([1, 0, 0, -1, 0, 100]); // 그림 픽셀(y 아래) → 점(y 위), 쪽 높이 100
    const ctx = R.ctx;
    ctx.save(); ctx.fillStyle = '#fff'; ctx.fillRect(10, 10, 20, 10); ctx.restore();
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 50); ctx.lineTo(40, 50); ctx.stroke();
    ctx.save(); ctx.beginPath(); ctx.rect(10, 40, 10, 20); ctx.clip();
    ctx.beginPath(); ctx.moveTo(0, 45); ctx.lineTo(40, 45); ctx.stroke();
    ctx.restore();
    ctx.save(); ctx.translate(50, 50); ctx.rotate(Math.PI / 2); ctx.font = '600 12px sans-serif'; ctx.fillText('실', 0, 0); ctx.restore();
    const ev = R.events;
    assert.strictEqual(ev[0].type, 'erase');
    assert.deepStrictEqual(ev[0].polys[0].bbox, [10, 80, 30, 90], '흰 사각형 → 점 좌표 지우기 영역');
    assert.strictEqual(ev[1].type, 'line');
    assert.deepStrictEqual(ev[1].pts, [0, 50, 40, 50]);
    near(ev[1].w, 2);
    assert.strictEqual(ev[2].type, 'line');
    assert.deepStrictEqual(ev[2].pts.map((v) => Math.round(v)), [10, 55, 20, 55], '잘림 영역 안만');
    assert.strictEqual(ev[3].type, 'text');
    near(ev[3].rot, -90, 1e-9, '화면 시계 90° = 점 공간 −90°');
    near(ev[3].size, 12);
    // 흰 선(지우개) = 캡슐 지우기
    const R2 = V.createRecorder([1, 0, 0, 1, 0, 0]);
    R2.ctx.strokeStyle = '#fff'; R2.ctx.lineWidth = 4;
    R2.ctx.beginPath(); R2.ctx.moveTo(0, 0); R2.ctx.lineTo(10, 0); R2.ctx.stroke();
    assert.strictEqual(R2.events[0].type, 'erase');
    const cap = R2.events[0].polys[0];
    assert(V.pointInConvex(cap, 5, 1.9) && !V.pointInConvex(cap, 5, 2.2) && V.pointInConvex(cap, -1.5, 0));
    console.log('기록용 캔버스: ok');
}

// 모델 + 편집 → 펼친 DXF: 옛 좌표계 그대로, 지운 곳 잘림, 새 선·글자 추가, 다시 읽으면 같은 모양
(async () => {
    const meta = { v: 1, s: 0.5, ox: 1000, oy: 2000, pageW: 200, pageH: 100, unit: 4, src: 'a.dxf' };
    // 원래 캐드 선: 가로 벽선(점 좌표 0,50 → 200,50) + 채움 하나 + 글자 하나
    const content = 'q\n0 G 0 g\n0.5 g\n150 10 m\n160 10 l\n160 20 l\n150 20 l\nh\nf*\n0 g\n0.15 w\n0 50 m\n200 50 l\nS\nQ\n';
    const model = DV.parsePaths(Buffer.from(content, 'latin1'));
    model.pageW = 200; model.pageH = 100;
    model.texts = [[100, 80, 4, 0, 1, 2, 'ROOM']];
    model.lw = 0.15;
    const refW = 400, refH = 200; // 그림 픽셀 = 점 × 2
    const R = V.createRecorder(V.pxToPtMatrix(refW, refH, meta.pageW, meta.pageH));
    // 벽선 가운데(그림 x 180~220, y 100 근처)를 흰색으로 지우기
    R.ctx.save(); R.ctx.fillStyle = '#fff'; R.ctx.fillRect(180, 90, 40, 20); R.ctx.restore();
    // 채움 가운데를 지우기 → 채움 빠짐
    R.ctx.save(); R.ctx.fillStyle = '#fff'; R.ctx.fillRect(305, 165, 10, 10); R.ctx.restore();
    // 새 선(편집기 기본 굵기 2px = 점 1)
    R.ctx.lineWidth = 2; R.ctx.beginPath(); R.ctx.moveTo(0, 20); R.ctx.lineTo(100, 20); R.ctx.stroke();
    // 새 글자
    R.ctx.save(); R.ctx.translate(40, 40); R.ctx.font = '600 20px sans-serif'; R.ctx.fillText('사무실', 0, 0); R.ctx.restore();
    const res = V.buildEditedFlat(model, meta, R.events, { baseLwPt: 1 });
    const flat = res.flat;
    assert.strictEqual(res.stats.cutLines, 1);
    assert.strictEqual(res.stats.removedFills, 1);
    assert.strictEqual(res.stats.addedLines, 1);
    assert.strictEqual(res.stats.addedTexts, 1);
    const lines = flat.polylines.filter((p) => !p.fill);
    assert.strictEqual(lines.length, 3, '벽선 두 조각 + 새 선');
    // 벽선 첫 조각: 점 0..90 → 캐드 x = 점/0.5 + 1000
    near(lines[0].pts[0], 1000); near(lines[0].pts[2], 90 / 0.5 + 1000, 1e-6);
    near(lines[1].pts[0], 110 / 0.5 + 1000, 1e-6);
    near(lines[0].pts[1], 50 / 0.5 + 2000);
    assert.strictEqual(lines[2].width, 0, '편집기 기본 굵기 = 캐드 기본 선');
    near(lines[2].pts[1], (100 - 10) / 0.5 + 2000, 1e-6, '그림 y 20 → 점 90');
    assert.strictEqual(flat.polylines.filter((p) => p.fill).length, 0);
    assert.strictEqual(flat.texts.length, 2);
    const nt = flat.texts[1];
    assert.strictEqual(nt.text, '사무실');
    near(nt.h, (10 * 0.96) / 0.5, 1e-9, '한글 글자 높이: 20px → 10점 × 0.96 (2026-12-28 82e1b31: 화면 dxf-view.js 한글 비율과 같게)');
    assert.strictEqual(nt.hAlign, 1); assert.strictEqual(nt.vAlign, 2);
    near(flat.bounds.minX, 1000); near(flat.bounds.maxX, 200 / 0.5 + 1000);

    // 내용 흐름으로 다시 쓰고(옛 fit) 다시 읽으면 같은 점 좌표
    const fit = { s: meta.s, ox: meta.ox, oy: meta.oy, pageW: meta.pageW, pageH: meta.pageH };
    const content2 = P.buildPathContent(flat, fit, { lineWidth: 0.15 });
    const m2 = DV.parsePaths(Buffer.from(content2, 'latin1'));
    assert.strictEqual(m2.n, 3);
    near(m2.coords[0], 0, 0.01); near(m2.coords[2], 90, 0.01);
    console.log('편집 → 펼친 DXF(옛 좌표계): ok');

    // ---- CAD 선택 · 박스 선택 · 개체 추출 · OSNAP · 삭제/복사 저장(2026-12-12) ----
    const cadContent = [
        'q', '0 G 0 g',
        '0.5 g', '150 10 m 170 10 l 170 25 l 150 25 l h f*',
        '0 g 0.15 w',
        '10 50 m 90 50 l S',
        '50 20 m 50 80 l S',
        '110 60 m 140 60 l 140 80 l 110 80 l h S',
        '10 10 m 30 10 l 30 30 l S',
        'Q'
    ].join('\n');
    const cadModel = DV.parsePaths(Buffer.from(cadContent, 'latin1'));
    cadModel.pageW = 200; cadModel.pageH = 100; cadModel.lw = 0.15;
    cadModel.texts = [[125, 70, 4, 0, 1, 2, 'ROOM']];

    // 1. hitTestDxfModel (선·채움·글자 및 hidden 제외)
    const hLine = V.hitTestDxfModel(cadModel, 400, 200, { x: 40, y: 100 }, 8);
    assert.deepStrictEqual({ kind: hLine.kind, index: hLine.index }, { kind: 'line', index: 1 });
    const hRectEdge = V.hitTestDxfModel(cadModel, 400, 200, { x: 220, y: 60 }, 8);
    assert.deepStrictEqual({ kind: hRectEdge.kind, index: hRectEdge.index }, { kind: 'line', index: 3 });
    const hFill = V.hitTestDxfModel(cadModel, 400, 200, { x: 320, y: 165 }, 8);
    assert.deepStrictEqual({ kind: hFill.kind, index: hFill.index }, { kind: 'line', index: 0 });
    const hText = V.hitTestDxfModel(cadModel, 400, 200, { x: 250, y: 60 }, 8);
    assert.deepStrictEqual({ kind: hText.kind, index: hText.index }, { kind: 'text', index: 0 });
    assert.strictEqual(V.hitTestDxfModel(cadModel, 400, 200, { x: 40, y: 100 }, 8, new Set([1]), null), null);
    assert.strictEqual(V.hitTestDxfModel(cadModel, 400, 200, { x: 250, y: 60 }, 8, null, new Set([0])), null);
    console.log('hitTestDxfModel: ok');

    // 2. boxSelectDxfModel (Window vs Crossing)
    const winSel = V.boxSelectDxfModel(cadModel, 400, 200, { x0: 215, y0: 35, x1: 285, y1: 85 }, 'window');
    assert.deepStrictEqual(winSel.lines, [3]);
    assert.deepStrictEqual(winSel.texts, [0]);
    const crossSel = V.boxSelectDxfModel(cadModel, 400, 200, { x0: 90, y0: 90, x1: 110, y1: 110 }, 'crossing');
    assert.deepStrictEqual(crossSel.lines, [1, 2], '끝점 없는 교차 구간도 crossing 선택');
    const emptyWin = V.boxSelectDxfModel(cadModel, 400, 200, { x0: 90, y0: 90, x1: 110, y1: 110 }, 'window');
    assert.deepStrictEqual(emptyWin, { lines: [], texts: [] });
    console.log('boxSelectDxfModel: ok');

    // 3. extractDxfEntityAsObj (line, rect, poly, fill, text)
    const exLine = V.extractDxfEntityAsObj(cadModel, 400, 200, 'line', 1, 1);
    assert.strictEqual(exLine.t, 'line');
    near(exLine.x1, 20); near(exLine.y1, 100); near(exLine.x2, 180); near(exLine.y2, 100);
    const exRect = V.extractDxfEntityAsObj(cadModel, 400, 200, 'line', 3, 1);
    assert.strictEqual(exRect.t, 'rect');
    near(exRect.x, 250); near(exRect.y, 60); near(exRect.w, 60); near(exRect.h, 40);
    const exPoly = V.extractDxfEntityAsObj(cadModel, 400, 200, 'line', 4, 1);
    assert.strictEqual(exPoly.t, 'poly');
    assert.strictEqual(exPoly.closed, false);
    assert.strictEqual(exPoly.pts.length, 3);
    const exFill = V.extractDxfEntityAsObj(cadModel, 400, 200, 'line', 0, 1);
    assert.strictEqual(exFill.t, 'fill');
    const exText = V.extractDxfEntityAsObj(cadModel, 400, 200, 'text', 0, 1);
    assert.strictEqual(exText.t, 'text');
    assert.strictEqual(exText.text, 'ROOM');
    console.log('extractDxfEntityAsObj: ok');

    // 4. findDxfSnap (끝점, 교차점, 중간점, hidden 제외)
    const snEnd = V.findDxfSnap(cadModel, 400, 200, { x: 22, y: 101 }, 10);
    assert.strictEqual(snEnd && snEnd.kind, 'end');
    near(snEnd.x, 20); near(snEnd.y, 100);
    const snCross = V.findDxfSnap(cadModel, 400, 200, { x: 101, y: 99 }, 10);
    assert.strictEqual(snCross && snCross.kind, 'cross');
    near(snCross.x, 100); near(snCross.y, 100);
    const snMid = V.findDxfSnap(cadModel, 400, 200, { x: 41, y: 179 }, 10);
    assert.strictEqual(snMid && snMid.kind, 'mid');
    near(snMid.x, 40); near(snMid.y, 180);
    assert.strictEqual(V.findDxfSnap(cadModel, 400, 200, { x: 101, y: 99 }, 10, new Set([1, 2])), null);
    console.log('findDxfSnap: ok');

    // 5. buildEditedFlat + hiddenLines/hiddenTexts + 복사된 rect 저장 round-trip
    const R3 = V.createRecorder(V.pxToPtMatrix(400, 200, meta.pageW, meta.pageH));
    R3.ctx.save();
    R3.ctx.translate(exRect.x + 20, exRect.y + 10);
    R3.ctx.lineWidth = 1;
    R3.ctx.strokeRect(-exRect.w / 2, -exRect.h / 2, exRect.w, exRect.h);
    R3.ctx.restore();
    const res3 = V.buildEditedFlat(cadModel, meta, R3.events, {
        baseLwPt: 0.5,
        hiddenLines: new Set([1]),
        hiddenTexts: new Set([0])
    });
    assert.strictEqual(res3.stats.removedLines, 1);
    assert.strictEqual(res3.stats.removedTexts, 1);
    assert.strictEqual(res3.stats.addedLines, 1);
    assert.strictEqual(res3.flat.texts.length, 0);
    const res3Lines = res3.flat.polylines.filter((p) => !p.fill);
    assert.strictEqual(res3Lines.length, 4, '원래 4개 선 중 1개 삭제 + 복사된 rect 1개 = 4개');
    const copiedRectWorld = res3Lines[3];
    assert.strictEqual(copiedRectWorld.closed, true);
    // 원래 rect PDF pt (110..140, 60..80) + 이동 (+10, -5) => (120..150, 55..75) => world (/0.5 + 1000, /0.5 + 2000)
    near(copiedRectWorld.pts[0], 120 / 0.5 + 1000, 1e-6);
    near(copiedRectWorld.pts[1], 75 / 0.5 + 2000, 1e-6);
    console.log('hiddenLines/hiddenTexts + 복사 round-trip: ok');

    // 6. 업그레이드된 기호 전체 벡터 렌더링 + 비율 고정 + 실거리 축척 계산 확인
    const prevWin = global.window;
    const prevDoc = global.document;
    global.window = global;
    global.document = { readyState: 'complete', getElementById: () => null, addEventListener: () => {} };
    let editorApi;
    try {
        require('../js/shared/drawing-editor.js');
        editorApi = global.window.BSA && global.window.BSA.drawingEditor;
    } finally {
        if (prevWin === undefined) delete global.window; else global.window = prevWin;
        if (prevDoc === undefined) delete global.document; else global.document = prevDoc;
    }
    const symMap = editorApi && editorApi.symbols;
    assert(symMap && symMap.door1 && symMap.door2 && symMap.door1Both && symMap.door2Both, '문 4종 등록 확인');
    ['door1', 'door2', 'door1Both', 'door2Both'].forEach((k) => {
        assert.strictEqual(symMap[k].lockAspect, true, k + ' lockAspect');
        assert.strictEqual(symMap[k].cut, true, k + ' cut');
    });
    assert.strictEqual(symMap.door1Both.cutAt, 'center');
    assert.strictEqual(symMap.door2Both.cutAt, 'center');

    // 모든 기호(wipe 제외)가 unsupported Canvas2D API 없이 벡터로 렌더링되는지 + mmSize 보유 검증
    const Rall = V.createRecorder(V.pxToPtMatrix(400, 200, meta.pageW, meta.pageH));
    Object.keys(symMap).forEach((k) => {
        if (k === 'wipe') return;
        const sym = symMap[k];
        assert(Array.isArray(sym.mmSize) && sym.mmSize[0] > 0 && sym.mmSize[1] > 0, k + ' mmSize 확인');
        const Rs = V.createRecorder(V.pxToPtMatrix(400, 200, meta.pageW, meta.pageH));
        Rs.ctx.save();
        Rs.ctx.translate(100, 100);
        sym.draw(Rs.ctx, { k: k, cut: sym.cut ? 8 : 0, leaf: sym.leaf ? 2 : 0 }, sym.size[0] * 10, sym.size[1] * 10, 1);
        Rs.ctx.restore();
        const hasVector = Rs.events.some((ev) => ev.type === 'line' || ev.type === 'fill');
        assert(hasVector, k + ' 벡터 선/채움 생성 확인');
        Rall.ctx.save();
        Rall.ctx.translate(100, 100);
        sym.draw(Rall.ctx, { k: k, cut: sym.cut ? 8 : 0, leaf: sym.leaf ? 2 : 0 }, sym.size[0] * 10, sym.size[1] * 10, 1);
        Rall.ctx.restore();
    });

    const R4 = V.createRecorder(V.pxToPtMatrix(400, 200, meta.pageW, meta.pageH));
    R4.ctx.save();
    R4.ctx.translate(100, 100);
    symMap.door1Both.draw(R4.ctx, { k: 'door1Both', cut: 10, leaf: 2 }, 36, 72, 1);
    R4.ctx.translate(120, 0);
    symMap.door2Both.draw(R4.ctx, { k: 'door2Both', cut: 10, leaf: 2 }, 60, 60, 1);
    R4.ctx.restore();
    const doorErases = R4.events.filter((e) => e.type === 'erase');
    assert(doorErases.length >= 2, '양방향 문 벽 뚫기 erase 생성');
    const doorLines = R4.events.filter((e) => e.type === 'line');
    assert(doorLines.length >= 6, '양방향 문 원호 + 문짝 벡터 선 생성: ' + doorLines.length);
    assert(doorLines.some((e) => !e.closed && e.pts.length >= 40), '180도 원호 24+ 세그먼트 생성');
    const res4 = V.buildEditedFlat(cadModel, meta, R4.events, { baseLwPt: 0.5 });
    assert(res4.stats.addedLines >= 6 && res4.stats.cutLines >= 1, '문 추가선(' + res4.stats.addedLines + ') 및 벽선 자르기(' + res4.stats.cutLines + ') 확인');

    // DXF 실거리(mm/px) 축척 계산 검증
    const mmScaleMm = editorApi._computeDxfMmPerPx({ meta: { s: 0.5, pageW: 200, pageH: 100, unit: 4 } }, 400, 200);
    near(mmScaleMm, 1, 1e-9, 'unit:4(mm) 실거리 축척');
    const mmScaleMeter = editorApi._computeDxfMmPerPx({ meta: { s: 0.5, pageW: 200, pageH: 100, unit: 6 } }, 400, 200);
    near(mmScaleMeter, 1000, 1e-6, 'unit:6(m) 실거리 축척');
    console.log('전체 기호 벡터·실거리 축척: ok');

    console.log('test-drawing-edit-vector: ok');
})().catch((e) => { console.error(e); process.exit(1); });
