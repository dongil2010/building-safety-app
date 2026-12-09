'use strict';
// 2026-12-09 「도면 지워도 안 지워지고, 지운 층에 같은 이름으로 다시 넣어도 안 들어감」
// 수정 창 건물 객체와 목록(state.buildings) 객체가 갈라졌을 때 묘비·다시 넣은 시각이 목록 쪽에도 맞춰지는지
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn.js');
const T = require('../js/core/drawing-floor-tombstone.js');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const src = extractFunction(app, 'function liveBuildingCopiesOf(')
    + '\n' + extractFunction(app, 'function mirrorFloorTombstoneToLiveBuildings(');

const win = { state: { buildings: [], currentBuilding: null }, currentEditingBuilding: null };
const session = new Set();
const stripDeletedDrawingFloorsFromBuilding = (b) => T.stripDeletedDrawingFloorsFromBuilding(b, session);
let dirty = 0;
const markBuildingMetaDirty = () => { dirty++; };
// eslint-disable-next-line no-new-func
const mirror = new Function('window', 'stripDeletedDrawingFloorsFromBuilding', 'markBuildingMetaDirty',
    src + '\nreturn mirrorFloorTombstoneToLiveBuildings;')(win, stripDeletedDrawingFloorsFromBuilding, markBuildingMetaDirty);

const mk = () => ({
    id: 'B1',
    floorsList: [{ floorCode: '1F' }, { floorCode: '2F' }],
    drawingFloorCodes: ['1F', '2F'],
    floorDrawings: { '1F': 'a', '2F': 'b' },
    floorDrawingTiers: { '2F': { 4000: 'b' } },
    deletedDrawingFloorCodes: [],
    deletedDrawingFloorAt: {}
});

// 1) 삭제: 수정 창 객체(editing)에서 지웠는데 목록 객체(live)는 동기화가 새로 바꿔 끼운 것
const editing = mk();
const live = mk();
win.state.buildings = [live];
win.currentEditingBuilding = editing;
T.rememberDeletedDrawingFloor(editing, '2F', session, 5000);
T.stripDeletedDrawingFloorsFromBuilding(editing, session);
mirror(editing, '2F');
assert.deepStrictEqual(live.deletedDrawingFloorCodes, ['2F'], '목록 객체에도 묘비');
assert.strictEqual(live.deletedDrawingFloorAt['2F'], 5000, '삭제 시각도');
assert(!live.floorDrawings['2F'] && !live.floorDrawingTiers['2F'], '목록 객체의 도면도 지움');
assert(!live.floorsList.some((f) => f.floorCode === '2F'), '층 목록에서 빠짐');
assert(!live.drawingFloorCodes.includes('2F'));
assert(live.floorDrawings['1F'] === 'a', '다른 층은 그대로');
assert(live._pendingCloudSync && dirty > 0, '서버로 올릴 표시');

// 2) 다시 넣기: 수정 창 객체에서 묘비를 풀었는데, 목록 객체는 또 새로 바뀌어 옛 묘비를 들고 있음
const live2 = JSON.parse(JSON.stringify(live));
win.state.buildings = [live2];
T.forgetDeletedDrawingFloor(editing, '2F', session, 9000);
mirror(editing, '2F');
assert(!live2.deletedDrawingFloorCodes.includes('2F'), '목록 객체의 옛 묘비도 풀림');
assert(!('2F' in live2.deletedDrawingFloorAt));
assert.strictEqual(live2.drawingFloorRevivedAt['2F'], 9000, '다시 넣은 시각이 목록 객체에도 — 서버 옛 묘비를 이김');
// 서버가 옛 묘비(5000)를 들고 와 합쳐도 다시 넣은 층이 살아 있어야 함
const merged = JSON.parse(JSON.stringify(live2));
merged.deletedDrawingFloorCodes = T.mergeDeletedDrawingFloorCodes(live2.deletedDrawingFloorCodes, ['2F']);
merged.deletedDrawingFloorAt = T.mergeDeletedDrawingFloorAt(live2.deletedDrawingFloorAt, { '2F': 5000 });
merged.drawingFloorRevivedAt = T.mergeDrawingFloorRevivedAt(live2.drawingFloorRevivedAt, {});
T.applyDrawingFloorRevivals(merged, null);
assert(!T.isDeletedDrawingFloor(merged, '2F'), '동기화 뒤에도 다시 넣은 층 유지');

// 3) 다시 넣은 뒤 또 지우면 지운 것이 이김(목록 객체에 더 나중 다시 넣은 시각이 있어도)
const live3 = JSON.parse(JSON.stringify(live2));
live3.drawingFloorRevivedAt['2F'] = 20000;
win.state.buildings = [live3];
T.rememberDeletedDrawingFloor(editing, '2F', session, 10000);
mirror(editing, '2F');
assert(live3.deletedDrawingFloorAt['2F'] > 20000, '지금 지운 것이 다시 넣은 시각보다 나중');
const m3 = JSON.parse(JSON.stringify(live3));
T.applyDrawingFloorRevivals(m3, null);
assert(T.isDeletedDrawingFloor(m3, '2F'), '다시 지운 층은 지워진 채');

// 앱에서 실제로 부르는지
assert(/rememberDeletedDrawingFloor\(bldg, floorCode\);[\s\S]{0,4000}mirrorFloorTombstoneToLiveBuildings\(bldg, floorCode\)/.test(app), '층 도면 삭제가 목록 객체에도 반영');
assert(/forgetDeletedDrawingFloor\(bldg, item\.floorCode, \{ force: true \}\);\s*mirrorFloorTombstoneToLiveBuildings\(bldg, item\.floorCode\)/.test(app), '다시 넣기가 목록 객체 묘비도 풂');
assert(/function mirrorFloorDrawingToLiveBuildings\([^)]*\) \{[\s\S]{0,300}mirrorFloorTombstoneToLiveBuildings\(bldg, floorCode\)/.test(app), '새 도면 복사 전 묘비부터');

console.log('test-drawing-tombstone-live-copies: ok');
