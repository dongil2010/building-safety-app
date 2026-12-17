'use strict';
/**
 * 2026-12-17 도면 편집 캐드식 고르기
 * - 클릭·드래그는 계속 더하기, Shift면 빼기, 좌→우 = 다 들어온 것만, 우→좌 = 조금이라도 닿은 것
 * - 그리기·붙여넣기 뒤 저절로 선택된 것에는 쌓지 않고 새로 고름
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { extractFunction } = require('./lib-extract-fn');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'shared', 'drawing-editor.js'), 'utf8').replace(/\r\n/g, '\n');
const V = require('../js/core/drawing-edit-vector.js');
const names = ['clearSelection', 'syncSingleSel', 'beginPick', 'applyPick', 'rectCorners', 'eraseBounds', 'objBounds', 'pointInPolyPts', 'segBoxHit', 'objInBox'];
const E = new Function('vecApi', `var S = { lw: 1, objs: [], selSet: new Set(), cadSel: { lines: new Set(), texts: new Set() }, sel: -1, gsel: -1 };
${names.map((n) => extractFunction(src, `function ${n}(`)).join('\n')}
return { S, applyPick, clearSelection, objInBox };`)(() => V);
const S = E.S;
const ids = (s) => Array.from(s).sort((a, b) => a - b);

// 그린 뒤 저절로 선택된 0번 → 새로 고르면 빠짐
S.selSet.add(0);
E.applyPick([1], null, null);
assert.deepStrictEqual(ids(S.selSet), [1]);
// 다음 드래그는 더해짐(이미 고른 것도 그대로)
E.applyPick([1, 2], [7, 8], [3]);
assert.deepStrictEqual([ids(S.selSet), ids(S.cadSel.lines), ids(S.cadSel.texts)], [[1, 2], [7, 8], [3]]);
E.applyPick([], [], []);
assert.strictEqual(S.selSet.size, 2, '아무것도 안 잡혀도 그대로');
// Shift = 빼기(안 고른 9번은 더해지지 않음)
E.applyPick([2], [7, 9], [3], true);
assert.deepStrictEqual([ids(S.selSet), ids(S.cadSel.lines), ids(S.cadSel.texts)], [[1], [8], []]);
E.clearSelection();
assert.ok(!S.selSet.size && !S.cadSel.lines.size && S.picked === false);

// 좌→우(window) / 우→좌(crossing)
const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
const ln = (x1, y1, x2, y2) => ({ t: 'line', x1, y1, x2, y2, lw: 1 });
assert.ok(E.objInBox(ln(1, 1, 9, 9), box, 'window'));
assert.ok(!E.objInBox(ln(1, 1, 11, 9), box, 'window'), '끝이 나가면 안 잡힘');
assert.ok(E.objInBox(ln(1, 1, 11, 9), box, 'crossing'));
assert.ok(E.objInBox(ln(-50, 5, 50, 5), box, 'crossing'), '가로질러도 잡힘');
assert.ok(!E.objInBox(ln(-5, 8, 4, 17), box, 'crossing'), '네모 모서리 밖을 비껴가면 안 잡힘');
const wall = { t: 'wall', x1: -50, y1: 14, x2: 50, y2: 14, th: 10 };
assert.ok(E.objInBox(wall, box, 'crossing'), '벽은 두께가 닿아도 잡힘');
assert.ok(!E.objInBox(Object.assign({}, wall, { y1: 16, y2: 16 }), box, 'crossing'));

// 누르는 쪽: Shift는 개체 위에서도 빼기 네모, 빈 곳을 마우스로 눌러도 안 풀림
const down = extractFunction(src, 'function onPointerDown(');
assert.ok(/e\.shiftKey && e\.pointerType !== 'touch'\) \{[\s\S]*?kind: 'boxsel'[^}]*shift: true/.test(down));
assert.ok(!/if \(!e\.shiftKey\) clearSelection/.test(down));
console.log('test-drawing-editor-cad-select: ok');
