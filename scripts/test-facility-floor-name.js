/**
 * 2026-12-07 「부대시설 도면이 자꾸 외부로 잡히고 이미 있는 층이라고 한다」
 * node scripts/test-facility-floor-name.js
 */
const assert = require('assert');
global.window = global;
const fi = require('../js/core/floor-identity.js');
const fr = require('../js/core/floor-rename.js');
require('../js/core/state.js');

// 파일 이름에 외부·입면이 같이 있어도 부대시설은 이름 그대로 층
['부대시설', '외부 부대시설', '부대시설 입면도', '부대시설(외부)'].forEach((stem) => {
    const a = fi.assignParsedFloorForUpload(window.parseFloorInfoFromFilename(stem + '.pdf'), []);
    assert.strictEqual(a.floorCode, stem);
    assert.strictEqual(a.floorLabel, stem);
    assert.strictEqual(a.matched, true);
    assert.strictEqual(window.isExteriorFloorCode(a.floorCode, a.floorLabel), false, stem);
});
// 같은 이름이 이미 있으면 덮어쓰지 않는다
assert.strictEqual(fi.assignParsedFloorForUpload(window.parseFloorInfoFromFilename('부대시설.pdf'), ['부대시설']).floorCode, '부대시설-2');
// 외부로 등록된 층도 이름을 부대시설로 바꾸면 외부가 아니다. 일반 외부는 그대로
assert.strictEqual(window.isExteriorFloorCode('EXT_1', '부대시설'), false);
assert.strictEqual(window.isExteriorFloorCode('EXT_1', '외부1'), true);
assert.strictEqual(window.isExteriorFloorCode('외부 대피계단', '외부 대피계단'), true);

// 이름 바꾸기: 괄호 속이 다르면 다른 층, 층 코드 괄호만 무시
const bldg = (list) => ({ floorsList: list });
const check = (list, code, name) => fr.validate(bldg(list), code, name, list.map((f) => f.floorCode));
assert.strictEqual(check([{ floorCode: 'a', floorLabel: '부대시설(정화조)' }, { floorCode: 'b', floorLabel: 'x' }], 'b', '부대시설(경비실)').ok, true);
assert.strictEqual(check([{ floorCode: '1F', floorLabel: '지상 1층 (1F)' }, { floorCode: 'b', floorLabel: 'x' }], 'b', '지상 1층').ok, false);
// 화면 이름이 다른 층의 처음 등록 이름과 겹치면 어느 층인지 알려 준다
const hidden = check([{ floorCode: '부대시설', floorLabel: '외부' }, { floorCode: 'EXT_1', floorLabel: '외부1' }], 'EXT_1', '부대시설');
assert.strictEqual(hidden.ok, false);
assert.ok(hidden.reason.includes('"외부"'), hidden.reason);

console.log('test-facility-floor-name: ok');
