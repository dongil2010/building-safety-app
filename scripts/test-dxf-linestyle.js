'use strict';
// DXF 도면 넣기(2026-12-02): 선 가중치·점선(선 종류)·해치(솔리드 = 연한 회색, 무늬 = 선)
const assert = require('assert');
const R = require('../js/core/dxf-read.js');
const P = require('../js/core/dxf-to-pdf.js');
const V = require('../js/core/dxf-view.js');
const E = require('../js/core/drawing-edit-vector.js');

function dxf(sections) {
    const out = [];
    const push = (c, v) => { out.push(String(c).padStart(3, ' '), String(v)); };
    sections.forEach((sec) => {
        push(0, 'SECTION');
        push(2, sec.name);
        sec.items.forEach((pair) => push(pair[0], pair[1]));
        push(0, 'ENDSEC');
    });
    push(0, 'EOF');
    return out.join('\r\n') + '\r\n';
}
const ent = (type, pairs) => [[0, type]].concat(pairs);
const near = (a, b, eps, msg) => assert(Math.abs(a - b) <= (eps || 1e-6), (msg || '') + ` ${a} ≈ ${b}`);

// 표: 선 종류 DASHED(10 선, 5 틈) · CENTER(점 포함), 레이어 HID(점선, 0.50mm) · THK(실선, 0.70mm)
const tables = { name: 'TABLES', items: [].concat(
    [[0, 'TABLE'], [2, 'LTYPE'], [70, 3]],
    ent('LTYPE', [[2, 'CONTINUOUS'], [70, 0], [3, 'Solid'], [72, 65], [73, 0], [40, 0]]),
    ent('LTYPE', [[2, 'DASHED'], [70, 0], [3, '__ __'], [72, 65], [73, 2], [40, 15], [49, 10], [74, 0], [49, -5], [74, 0]]),
    ent('LTYPE', [[2, 'DOTS'], [70, 0], [3, '. .'], [72, 65], [73, 2], [40, 4], [49, 0], [74, 0], [49, -4], [74, 0]]),
    [[0, 'ENDTAB']],
    [[0, 'TABLE'], [2, 'LAYER'], [70, 3]],
    ent('LAYER', [[2, '0'], [70, 0], [62, 7], [6, 'CONTINUOUS'], [370, -3]]),
    ent('LAYER', [[2, 'HID'], [70, 0], [62, 1], [6, 'DASHED'], [370, 50]]),
    ent('LAYER', [[2, 'THK'], [70, 0], [62, 2], [6, 'CONTINUOUS'], [370, 70]]),
    [[0, 'ENDTAB']]
) };
const header = { name: 'HEADER', items: [[9, '$LTSCALE'], [40, 1], [9, '$LWDEFAULT'], [70, 25]] };

// 점선: 길이 100 선 → 10 선 + 5 틈 → 7조각(마지막은 90~100)
{
    const f = R.flattenDxf(R.parseDxf(dxf([header, tables, { name: 'ENTITIES', items: ent('LINE', [[8, 'HID'], [10, 0], [20, 0], [11, 100], [21, 0]]) }])));
    assert.strictEqual(f.polylines.length, 7, '점선 조각 수');
    near(f.polylines[0].pts[0], 0); near(f.polylines[0].pts[2], 10);
    near(f.polylines[1].pts[0], 15); near(f.polylines[1].pts[2], 25);
    near(f.polylines[6].pts[0], 90); near(f.polylines[6].pts[2], 100);
    f.polylines.forEach((p) => assert.strictEqual(p.lwt, 50, '레이어 선 가중치 0.50'));
    assert.strictEqual(f.stats.dashedLines, 1);
    console.log('레이어 점선·선 가중치: ok');
}

// 객체 자체 값이 레이어보다 먼저: 6=CONTINUOUS·370=-3(기본) → 실선, 가중치 없음. 48(선 종류 배율) 2배
{
    const f = R.flattenDxf(R.parseDxf(dxf([header, tables, { name: 'ENTITIES', items: [].concat(
        ent('LINE', [[8, 'HID'], [6, 'CONTINUOUS'], [370, -3], [10, 0], [20, 0], [11, 100], [21, 0]]),
        ent('LINE', [[8, 'THK'], [6, 'DASHED'], [48, 2], [10, 0], [20, 10], [11, 100], [21, 10]])
    ) }])));
    const plain = f.polylines.filter((p) => p.pts[1] === 0);
    assert.strictEqual(plain.length, 1, '실선 하나');
    assert.strictEqual(plain[0].lwt, undefined, '기본 가중치는 표시 안 함');
    const dashed = f.polylines.filter((p) => p.pts[1] === 10);
    assert.strictEqual(dashed.length, 4, '배율 2 → 20 선 + 10 틈: 0-20, 30-50, 60-80, 90-100');
    near(dashed[1].pts[0], 30);
    dashed.forEach((p) => assert.strictEqual(p.lwt, 70));
    console.log('객체 선 종류·가중치·배율: ok');
}

// 점(0) 무늬 → 길이 0 조각, 닫힌 폴리선(사각형 둘레 40)은 이어서 무늬
{
    const f = R.flattenDxf(R.parseDxf(dxf([header, tables, { name: 'ENTITIES', items: ent('LWPOLYLINE', [[8, '0'], [6, 'DOTS'], [90, 4], [70, 1],
        [10, 0], [20, 0], [10, 10], [20, 0], [10, 10], [20, 10], [10, 0], [20, 10]]) }])));
    assert.strictEqual(f.polylines.length, 10, '둘레 40 / 4 = 10점');
    f.polylines.forEach((p) => { assert.strictEqual(p.pts.length, 4); near(p.pts[0], p.pts[2]); near(p.pts[1], p.pts[3]); });
    console.log('점 무늬·닫힌 폴리선: ok');
}

// 블록 안 BYBLOCK: INSERT의 선 종류·가중치를 받는다. 블록 배율만큼 무늬도 커진다
{
    const blocks = { name: 'BLOCKS', items: [].concat(
        ent('BLOCK', [[8, '0'], [2, 'B1'], [70, 0], [10, 0], [20, 0]]),
        ent('LINE', [[8, '0'], [6, 'BYBLOCK'], [370, -2], [10, 0], [20, 0], [11, 30], [21, 0]]),
        ent('ENDBLK', [[8, '0']])
    ) };
    const f = R.flattenDxf(R.parseDxf(dxf([header, tables, blocks, { name: 'ENTITIES', items:
        ent('INSERT', [[8, '0'], [2, 'B1'], [6, 'DASHED'], [370, 35], [10, 0], [20, 0], [41, 2], [42, 2]]) }])));
    // 블록 안 30 선(무늬 10/5) → 0-10, 15-25 → 배율 2배로 0-20, 30-50 (그리고 끝 30 직전 — 블록 안 30에서 끝)
    assert.strictEqual(f.polylines.length, 2);
    near(f.polylines[1].pts[0], 30); near(f.polylines[1].pts[2], 50);
    f.polylines.forEach((p) => assert.strictEqual(p.lwt, 35));
    console.log('블록 BYBLOCK: ok');
}

// 해치: 솔리드 = 연한 회색 채움, 무늬(ANSI31 45도 간격 3.175) = 경계 안쪽만 선, 구멍(안쪽 고리)은 비움
const square = (x0, y0, x1, y1) => [[92, 1], [93, 4],
    [72, 1], [10, x0], [20, y0], [11, x1], [21, y0],
    [72, 1], [10, x1], [20, y0], [11, x1], [21, y1],
    [72, 1], [10, x1], [20, y1], [11, x0], [21, y1],
    [72, 1], [10, x0], [20, y1], [11, x0], [21, y0], [97, 0]];
{
    const items = [].concat(
        ent('HATCH', [[8, '0'], [10, 0], [20, 0], [30, 0], [210, 0], [220, 0], [230, 1], [2, 'SOLID'], [70, 1], [71, 0], [91, 1]].concat(square(200, 0, 210, 10), [[75, 0], [76, 1], [98, 0]])),
        ent('HATCH', [[8, 'THK'], [10, 0], [20, 0], [30, 0], [210, 0], [220, 0], [230, 1], [2, 'LINES'], [70, 0], [71, 0], [91, 2]]
            .concat(square(0, 0, 100, 100), square(40, 40, 60, 60),
                [[75, 0], [76, 1], [52, 0], [41, 1], [77, 0], [78, 1],
                    [53, 0], [43, 0], [44, 0], [45, 0], [46, 10], [79, 0],
                    [98, 0]]))
    );
    const f = R.flattenDxf(R.parseDxf(dxf([header, tables, { name: 'ENTITIES', items }])));
    const fills = f.polylines.filter((p) => p.fill);
    assert.strictEqual(fills.length, 1);
    assert.strictEqual(fills[0].fillGray, R.SOLID_HATCH_GRAY, '솔리드 해치는 연한 회색');
    assert(R.SOLID_HATCH_GRAY > 0.7 && R.SOLID_HATCH_GRAY < 0.95);
    const lines = f.polylines.filter((p) => !p.fill);
    // 수평선 y = 10, 20, … 90 (경계 위 0·100은 반열림 규칙으로 하나만 — 여기선 위쪽 100이 빠지고 0도 빠짐)
    const ys = new Set(lines.map((p) => Math.round(p.pts[1])));
    for (let y = 10; y <= 90; y += 10) assert(ys.has(y), 'y=' + y + ' 선');
    // 구멍 지나는 줄(y=50)은 두 조각: 0-40, 60-100
    const y50 = lines.filter((p) => Math.round(p.pts[1]) === 50).map((p) => [Math.min(p.pts[0], p.pts[2]), Math.max(p.pts[0], p.pts[2])]).sort((a, b) => a[0] - b[0]);
    assert.strictEqual(y50.length, 2);
    near(y50[0][0], 0); near(y50[0][1], 40); near(y50[1][0], 60); near(y50[1][1], 100);
    lines.forEach((p) => assert.strictEqual(p.lwt, 70, '해치 레이어 가중치'));
    assert.strictEqual(f.stats.patternHatches, 1);
    assert.strictEqual(f.stats.skipped.patternHatch, 0);
    console.log('솔리드·무늬 해치: ok');

    // 무늬에 점선(79=2: 5 선, -5 틈), 각도 45도 — 모든 조각이 경계 안
    const items2 = ent('HATCH', [[8, '0'], [10, 0], [20, 0], [30, 0], [210, 0], [220, 0], [230, 1], [2, 'ANSI32'], [70, 0], [71, 0], [91, 1]]
        .concat(square(0, 0, 100, 100), [[75, 0], [76, 1], [52, 0], [41, 1], [77, 0], [78, 1],
            [53, 45], [43, 0], [44, 0], [45, -7.0710678], [46, 7.0710678], [79, 2], [49, 5], [49, -5], [98, 0]]));
    const g = R.flattenDxf(R.parseDxf(dxf([header, tables, { name: 'ENTITIES', items: items2 }])));
    assert(g.polylines.length > 50, '점선 무늬 조각들');
    g.polylines.forEach((p) => {
        for (let i = 0; i < p.pts.length; i++) assert(p.pts[i] >= -1e-6 && p.pts[i] <= 100 + 1e-6, '경계 안');
        const L = Math.hypot(p.pts[2] - p.pts[0], p.pts[3] - p.pts[1]);
        assert(L <= 5 + 1e-6, '조각 길이 ≤ 5');
        near(Math.abs(p.pts[3] - p.pts[1]), Math.abs(p.pts[2] - p.pts[0]), 1e-6, '45도');
    });
    console.log('무늬 해치 점선·각도: ok');

    // PDF 내용 흐름: 솔리드 해치 0.82 g, 가중치 주석, 굵기 = 기본 × 70/25
    const fit = P.computeFit(f.bounds);
    const content = P.buildPathContent(f, fit, { lineWidth: 0.1 });
    assert(/\n0\.82 g\n/.test(content), '연한 회색 채움');
    assert(content.includes('%BSA lwt 70\n0.28 w\n'), '선 가중치 표시 + 굵기');

    // 화면 엔진이 다시 읽는다
    const model = V.parsePaths(new Uint8Array(Buffer.from(content, 'latin1')));
    let nFill = 0, nLwt = 0;
    for (let i = 0; i < model.n; i++) {
        if (model.flags[i] & 2) { nFill++; assert.strictEqual(model.shade[i], Math.round(0.82 * 255)); }
        else { assert.strictEqual(model.lwt[i], 70); nLwt++; }
    }
    assert.strictEqual(nFill, 1); assert(nLwt > 5);
    near(model.lw, 0.1, 1e-9, '기본 굵기는 첫 w');

    // 캔버스(CPU)로 그리기: 채움 색이 연한 회색, 가중치 선은 픽셀 굵기 4(0.70mm)
    const seen = { fill: [], lw: [] };
    const ctx = new Proxy({}, {
        get(t, k) { if (k in t) return t[k]; return () => {}; },
        set(t, k, v) { t[k] = v; if (k === 'fillStyle') seen.fill.push(v); if (k === 'lineWidth') seen.lw.push(v); return true; }
    });
    model.pageW = fit.pageW; model.pageH = fit.pageH; model.texts = [];
    const sc = 800 / fit.pageW;
    V.render(ctx, model, [sc, 0, 0, -sc, 0, fit.pageH * sc], 800, Math.ceil(fit.pageH * sc));
    assert(seen.fill.includes('#d1d1d1'), '연한 회색으로 채움: ' + seen.fill.join(','));
    assert(seen.lw.includes(4), '0.70mm → 4픽셀: ' + seen.lw.join(','));

    // 도면 편집기로 다시 저장해도 밝기·가중치 유지
    const meta = { s: fit.s, ox: fit.ox, oy: fit.oy, pageW: fit.pageW, pageH: fit.pageH, unit: 0 };
    const ed = E.buildEditedFlat(model, meta, []);
    const content2 = P.buildPathContent(ed.flat, fit, { lineWidth: 0.1 });
    assert(/\n0\.82 g\n/.test(content2), '편집 뒤에도 연한 회색');
    assert(content2.includes('%BSA lwt 70\n0.28 w\n'), '편집 뒤에도 가중치');
    console.log('PDF·화면·편집기 왕복: ok');
}

// 너무 촘촘한 점선(무늬가 허용 오차보다 작음)은 실선으로
{
    const tiny = { name: 'TABLES', items: [].concat(
        [[0, 'TABLE'], [2, 'LTYPE'], [70, 1]],
        ent('LTYPE', [[2, 'FINE'], [70, 0], [73, 2], [40, 0.002], [49, 0.001], [49, -0.001]]),
        [[0, 'ENDTAB']]) };
    const f = R.flattenDxf(R.parseDxf(dxf([tiny, { name: 'ENTITIES', items: ent('LINE', [[8, '0'], [6, 'FINE'], [10, 0], [20, 0], [11, 1000], [21, 0]]) }])), { tol: 0.05 });
    assert.strictEqual(f.polylines.length, 1, '실선 하나');
    console.log('촘촘한 점선 → 실선: ok');
}

console.log('test-dxf-linestyle: ok');
