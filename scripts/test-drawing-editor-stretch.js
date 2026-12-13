'use strict';
/** 도면 편집기 스트레치(S): 걸침 창 안 꼭짓점만 옮기고, 창 밖 점은 그대로. */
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
const st = api && api._stretchObj;
assert.strictEqual(typeof st, 'function', '_stretchObj 노출');

const near = (a, b, msg) => assert(Math.abs(a - b) < 1e-6, msg + ': ' + a + ' != ' + b);
const box = { x0: 360, y0: 100, x1: 420, y1: 600 }; // x 360~420 세로 띠

// 선: 창 안 끝점만 이동
let r = st({ t: 'line', x1: 100, y1: 400, x2: 380, y2: 400, lw: 3 }, box, 50, 0);
assert.deepStrictEqual([r.x1, r.y1, r.x2, r.y2], [100, 400, 430, 400]);
// 선: 양 끝 다 창 밖이면 그대로(null)
assert.strictEqual(st({ t: 'line', x1: 0, y1: 0, x2: 100, y2: 0 }, box, 50, 0), null);
// 벽: 양 끝 다 창 안이면 통째 이동
r = st({ t: 'wall', x1: 370, y1: 200, x2: 410, y2: 300, th: 10 }, box, 5, 7);
assert.deepStrictEqual([r.x1, r.y1, r.x2, r.y2], [375, 207, 415, 307]);

// 폴리선: 창 안 꼭짓점만
r = st({ t: 'poly', pts: [[100, 500], [380, 500], [380, 560]], closed: false }, box, 50, 0);
assert.deepStrictEqual(r.pts, [[100, 500], [430, 500], [430, 560]]);

// 네모: 오른쪽 변만 창 안 → 폭만 늘어난 네모(중심 이동)
r = st({ t: 'rect', x: 300, y: 200, w: 200, h: 100, rot: 0, lw: 3 }, box, 50, 0);
assert.strictEqual(r.t, 'rect');
near(r.w, 250, 'rect w'); near(r.h, 100, 'rect h'); near(r.x, 325, 'rect x'); near(r.y, 200, 'rect y');
// 네모: 오른쪽 변을 왼쪽으로 줄이기
r = st({ t: 'rect', x: 300, y: 200, w: 200, h: 100, rot: 0 }, box, -80, 0);
near(r.w, 120, 'rect shrink w'); near(r.x, 260, 'rect shrink x');
// 네모: 모서리 하나만 → 닫힌 폴리선
r = st({ t: 'rect', x: 300, y: 200, w: 200, h: 100, rot: 0, lw: 3 }, { x0: 390, y0: 240, x1: 420, y1: 270 }, 45, 45);
assert.strictEqual(r.t, 'poly');
assert.strictEqual(r.closed, true);
assert.strictEqual(r.lw, 3, '선 굵기 유지');
assert.deepStrictEqual(r.pts, [[200, 150], [400, 150], [445, 295], [200, 250]]);
assert(!('w' in r) && !('rot' in r), '네모 속성은 버림');
// 네모: 오른쪽 변을 대각선으로 → 평행사변형(폴리선)
r = st({ t: 'rect', x: 300, y: 200, w: 200, h: 100, rot: 0 }, box, 20, 30);
assert.strictEqual(r.t, 'poly');
// 회전된 네모: 회전축 방향으로 늘리면 네모 유지
r = st({ t: 'rect', x: 0, y: 0, w: 100, h: 50, rot: 90 }, { x0: -100, y0: 40, x1: 100, y1: 100 }, 0, 30);
assert.strictEqual(r.t, 'rect');
near(r.w, 130, 'rot rect w'); near(r.h, 50, 'rot rect h'); near(r.y, 15, 'rot rect y');
// 네모 통째로 창 안 → 이동
r = st({ t: 'rect', x: 390, y: 200, w: 20, h: 20, rot: 0 }, box, 10, 10);
assert.deepStrictEqual([r.t, r.x, r.y, r.w], ['rect', 400, 210, 20]);

// 기호·글자: 기준점이 창 안일 때만 이동
r = st({ t: 'sym', k: 'door1', x: 390, y: 300, w: 40, h: 40, rot: 0 }, box, 10, 0);
assert.strictEqual(r.x, 400);
assert.strictEqual(st({ t: 'text', text: 'A', x: 10, y: 10, size: 12 }, box, 10, 0), null);

// 원본은 바꾸지 않음
const orig = { t: 'line', x1: 0, y1: 0, x2: 380, y2: 0 };
st(orig, box, 50, 0);
assert.strictEqual(orig.x2, 380, '원본 유지');

// 연결: S 단축키·팔레트 버튼·포인터 단계
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'shared', 'drawing-editor.js'), 'utf8');
assert(/e\.code === 'KeyS'\) startStretch\(\)/.test(src), 'S 단축키');
assert(/id: 'stretch', label: '스트레치'/.test(src), '팔레트 버튼');
assert(/kind: 'stretchbox'/.test(src) && /stretchPickTargets\(/.test(src) && /finishStretch\(dx, dy\)/.test(src), '창→기준점→위치 단계');

console.log('test-drawing-editor-stretch: ok');
