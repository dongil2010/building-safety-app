'use strict';
/** 도면 편집기: 선택 안 된 개체는 첫 클릭에선 고르기만 하고, 끌어서 옮기기는 이미 선택된 것만. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'shared', 'drawing-editor.js'), 'utf8');
const start = src.indexOf('function onPointerDown(e)');
assert(start > 0, 'onPointerDown 없음');
const body = src.slice(start, src.indexOf("placeSymbol(t.slice(4)", start));

// 그린 개체: 새로 고르면 return, startMoveDrag 는 그 뒤에만
const objBlock = body.match(/if \(!S\.selSet\.has\(idx\)\) \{([\s\S]*?)\}\s*startMoveDrag\(p\);/);
assert(objBlock, '개체 선택 블록 없음');
assert(/return;\s*$/.test(objBlock[1].trim()), '선택 안 된 개체를 고른 뒤 바로 이동을 시작하면 안 됨');

// CAD 선·글자: 새로 고르면 cadmove-pending 없이 return
const cadBlock = body.match(/if \(!cadSet\.has\(dxfHit\.index\)\) \{([\s\S]*?)\}\s*\/\/[^\n]*\n\s*S\.drag = \{ kind: 'cadmove-pending'/);
assert(cadBlock, 'CAD 선택 블록 없음');
assert(/return;\s*$/.test(cadBlock[1].trim()), 'CAD 선을 고른 뒤 바로 이동 대기하면 안 됨');

// 안내선: 다른 안내선을 고를 땐 gmove 없이 return
assert(/if \(S\.gsel !== gi\) \{[\s\S]*?return;\s*\}\s*S\.drag = \{ kind: 'gmove'/.test(body), '안내선도 첫 클릭은 고르기만');

// 잡기 점 표시는 선택된 개체에만
assert(/if \(!S\.selSet\.has\(hIdx\)\) hIdx = -2;/.test(src), '잡기 점 표시 제한 없음');

console.log('test-drawing-editor-select-before-move: ok');
