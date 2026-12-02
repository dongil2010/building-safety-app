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
console.log('test-area-resize-min: ok');
