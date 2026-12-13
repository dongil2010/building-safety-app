'use strict';
/** 도면 편집기 트림(TR)·연장(EX) 계산 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const prevWin = global.window;
const prevDoc = global.document;
global.window = global;
global.document = { readyState: 'complete', getElementById: () => null, addEventListener: () => {} };
let api;
try {
    require('../js/shared/drawing-editor.js');
    api = global.window.BSA && global.window.BSA.drawingEditor;
} finally {
    if (prevWin === undefined) delete global.window; else global.window = prevWin;
    if (prevDoc === undefined) delete global.document; else global.document = prevDoc;
}
const trim = api._trimPath, extend = api._extendPath;
assert.strictEqual(typeof trim, 'function');
assert.strictEqual(typeof extend, 'function');
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const R = (pts) => pts.map((q) => [r6(q[0]), r6(q[1])]);

// 가로선 0~100, 세로 경계 x=30, x=70
const cut = [[30, -50, 30, 50], [70, -50, 70, 50]];
const ln = { pts: [[0, 0], [100, 0]], closed: false };

// 가운데 토막 누르기 → 두 토막 남음
let r = trim(ln, cut, { x: 50, y: 1 });
assert.deepStrictEqual(r.pieces.map(R), [[[0, 0], [30, 0]], [[70, 0], [100, 0]]]);
assert.deepStrictEqual(R(r.removed), [[30, 0], [70, 0]]);
// 끝 토막 누르기 → 한 토막
r = trim(ln, cut, { x: 90, y: 0 });
assert.deepStrictEqual(r.pieces.map(R), [[[0, 0], [70, 0]]]);
r = trim(ln, cut, { x: 5, y: 0 });
assert.deepStrictEqual(r.pieces.map(R), [[[30, 0], [100, 0]]]);
// 경계 없음 → null
assert.strictEqual(trim(ln, [[0, 10, 100, 10]], { x: 50, y: 0 }), null);
// 끝에 닿기만 한 경계는 자를 자리 아님
assert.strictEqual(trim(ln, [[100, -10, 100, 10]], { x: 50, y: 0 }), null);

// 폴리선(ㄱ자) 0,0 → 100,0 → 100,100, 경계 y=50 가로선
const pl = { pts: [[0, 0], [100, 0], [100, 100]], closed: false };
r = trim(pl, [[50, 50, 150, 50]], { x: 100, y: 80 });
assert.deepStrictEqual(r.pieces.map(R), [[[0, 0], [100, 0], [100, 50]]]);
r = trim(pl, [[50, 50, 150, 50]], { x: 20, y: 0 });
assert.deepStrictEqual(r.pieces.map(R), [[[100, 50], [100, 100]]]);

// 닫힌 네모(0..100) — 세로 경계 x=50 가 위·아래 변을 자름. 오른쪽 반을 누르면 왼쪽 ㄷ자만 남음
const sq = { pts: [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], closed: true };
r = trim(sq, [[50, -10, 50, 110]], { x: 100, y: 50 });
assert.strictEqual(r.pieces.length, 1);
assert.deepStrictEqual(R(r.pieces[0]), [[50, 100], [0, 100], [0, 0], [50, 0]]);
// 왼쪽 반을 누르면(시작점을 지나는 쪽) 오른쪽 ㄷ자
r = trim(sq, [[50, -10, 50, 110]], { x: 0, y: 50 });
assert.deepStrictEqual(R(r.pieces[0]), [[50, 0], [100, 0], [100, 100], [50, 100]]);
// 닫힌 도형에 교차 1곳뿐이면 자를 수 없음
assert.strictEqual(trim(sq, [[50, 50, 50, 150]], { x: 0, y: 50 }), null);

// 연장: 끝 쪽 누르기 → 가장 가까운 경계까지
// 뒤쪽(x=30·70) 경계는 무시하고 앞쪽 x=150 까지
let ex = extend(ln, cut.concat([[150, -50, 150, 50]]), { x: 95, y: 0 });
assert.deepStrictEqual(R(ex.pts), [[0, 0], [150, 0]]);
ex = extend(ln, [[150, -50, 150, 50], [200, -50, 200, 50]], { x: 95, y: 0 });
assert.deepStrictEqual(R(ex.pts), [[0, 0], [150, 0]]);
assert.strictEqual(ex.atStart, false);
// 시작 쪽 누르기 → 왼쪽으로
ex = extend(ln, [[-40, -5, -40, 5]], { x: 3, y: 0 });
assert.deepStrictEqual(R(ex.pts), [[-40, 0], [100, 0]]);
// 경계를 비켜 가면 null
assert.strictEqual(extend(ln, [[150, 10, 150, 50]], { x: 95, y: 0 }), null);
// 폴리선 끝 연장: 마지막 토막 방향(아래로)
ex = extend(pl, [[0, 180, 300, 180]], { x: 100, y: 95 });
assert.deepStrictEqual(R(ex.pts), [[0, 0], [100, 0], [100, 180]]);
// 닫힌 경로는 연장 안 함
assert.strictEqual(extend(sq, [[0, 180, 300, 180]], { x: 0, y: 0 }), null);
// 이미 경계에 닿은 끝은 그 경계를 건너 다음 경계로
ex = extend(ln, [[100, -5, 100, 5], [130, -5, 130, 5]], { x: 99, y: 0 });
assert.deepStrictEqual(R(ex.pts), [[0, 0], [130, 0]]);

// 연결: TR·EX 키, 팔레트 버튼, 누르기 단계
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'shared', 'drawing-editor.js'), 'utf8');
assert(/e\.code === 'KeyR' && seqHit\('KeyT'\)\) startTrimExtend\('trim'\)/.test(src), 'T→R 트림');
assert(/e\.code === 'KeyX' && seqHit\('KeyE'\)\) startTrimExtend\('extend'\)/.test(src), 'E→X 연장');
assert(/id: 'trim', label: '트림'/.test(src) && /id: 'extend', label: '연장'/.test(src), '팔레트 버튼');
assert(/S\.cadOp\.phase === 'pick'\) \{\s*trimExtendClick\(p\)/.test(src), '누르면 바로 실행');

console.log('test-drawing-editor-trim-extend: ok');
