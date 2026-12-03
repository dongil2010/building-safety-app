'use strict';
// 영역 네모 줄이기 최소 크기(2026-12-02): 예전 12px 제한 때문에 가는 네모를 더 얇게 못 줄였다 → 2px
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn.js');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const fn = extractFunction(src, 'function applyAreaResizeLocal(');
// 돌리지 않은 네모 기준의 간단한 좌표 도우미
const ctx = {
    AREA_RESIZE_MIN_PX: Number((src.match(/const AREA_RESIZE_MIN_PX = ([0-9.]+);/) || [])[1]),
    getAreaAabb: (d) => ({ w: d.areaX2 - d.areaX1, h: d.areaY2 - d.areaY1 }),
    areaImgToLocal: (d, x, y) => ({ x: x - (d.areaX1 + d.areaX2) / 2, y: y - (d.areaY1 + d.areaY2) / 2 }),
    areaLocalToImg: (d, x, y) => ({ x: x + (d.areaX1 + d.areaX2) / 2, y: y + (d.areaY1 + d.areaY2) / 2 })
};
assert.strictEqual(ctx.AREA_RESIZE_MIN_PX, 2);
const apply = new Function(...Object.keys(ctx), fn + '\nreturn applyAreaResizeLocal;')(...Object.values(ctx));

// 높이 60 → 아래 변을 위로 끌어 4px 높이로
const d = { areaX1: 0, areaY1: 0, areaX2: 400, areaY2: 60 };
apply(d, 200, 4, null, 'areaY2');
assert(Math.abs((d.areaY2 - d.areaY1) - 4) < 1e-9, '4px 높이로 줄어듦: ' + (d.areaY2 - d.areaY1));
// 더 끌어도 2px 아래로는 안 줄어듦(0으로 사라지지 않게)
apply(d, 200, 0.5, null, 'areaY2');
assert(Math.abs((d.areaY2 - d.areaY1) - 2) < 1e-9, '최소 2px: ' + (d.areaY2 - d.areaY1));

// 가까이 붙은 꼭짓점: 끄는 방향으로 고르기(2026-12-03)
const pick = new Function(extractFunction(src, 'function pickAreaHandleByDrag(') + ';return pickAreaHandleByDrag;')();
const tl = { x: 0, y: 0, id: 'tl' }, bl = { x: 0, y: 3, id: 'bl' };
assert.strictEqual(pick([tl, bl], 0, 1, 0, -20).id, 'tl', '위로 끌면 위쪽 점');
assert.strictEqual(pick([tl, bl], 0, 1, 0, 25).id, 'bl', '아래로 끌면 아래쪽 점');
assert.strictEqual(pick([tl, bl], 0, 2.6, -30, 2.6).id, 'bl', '옆으로 끌면 누른 곳에 가까운 점');
assert.strictEqual(pick([tl, bl], 0, 0.2, -30, 0.2).id, 'tl');
assert.strictEqual(pick([tl], 0, 0, 5, 5).id, 'tl');
assert.strictEqual(pick([], 0, 0, 5, 5), null);
// 선·다각형의 거의 겹친 점(왼쪽 점·오른쪽 점)
const a = { x: 100, y: 50, id: 'a' }, b = { x: 104, y: 50, id: 'b' };
assert.strictEqual(pick([a, b], 102, 50, 80, 50).id, 'a', '왼쪽으로 끌면 왼쪽 점');
assert.strictEqual(pick([a, b], 102, 50, 130, 52).id, 'b', '오른쪽으로 끌면 오른쪽 점');
console.log('test-area-resize-min: ok');
