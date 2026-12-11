/**
 * 2026-12-11 구역 이름 위치 — 행·열 선 없이 구역만 나눠도 구역 안 마킹의 위치 칸에 구역 이름이 나온다.
 *  - 선을 그은 구역은 예전처럼 행·열만, 구역 밖은 비움, 이름을 바꾸거나 구역을 지우면 따라 바뀜
 *  - 결함의 zoneLoc 칸에 따로 저장(gridLoc·location은 안 건드림)
 *  - 한글/PDF: 1·2종 위치 칸 「구역 실이름」, 3종 구분 칸 「지상1층 구역 실이름」
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const G = require(path.join(__dirname, '..', 'js', 'shared', 'grid-lines.js'));
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const takeFn = (name) => {
    const s = app.indexOf(`\n    function ${name}(`);
    assert.ok(s >= 0, name);
    return app.slice(s + 1, app.indexOf('\n    }\n', s) + 7);
};

const raw = () => ({
    zones: [
        { id: 'a', name: 'A구역', rect: { x1: 0, y1: 0, x2: 1000, y2: 1000 } },
        { id: 'wc', name: '화장실01', rect: { x1: 100, y1: 100, x2: 300, y2: 300 } },
        { id: 'p', name: '계단실', poly: [{ x: 2000, y: 0 }, { x: 3000, y: 0 }, { x: 2000, y: 1000 }] },
        { id: 'g', name: '1F', rect: { x1: 0, y1: 2000, x2: 1000, y2: 3000 } }
    ],
    groups: [{ axis: 'col', prefix: 'X', start: 1, band: 20, zoneId: 'g', lines: [{ pts: [{ x: 500, y: 2000 }, { x: 500, y: 3000 }] }] }]
});
const zn = (...parts) => G.zoneNameForParts(raw(), parts);
assert.strictEqual(zn([{ x: 900, y: 900 }]), 'A구역');
assert.strictEqual(zn([{ x: 200, y: 200 }]), '화장실01', '겹치면 작은 구역');
assert.strictEqual(zn([{ x: 2100, y: 100 }]), '계단실', '다각형 구역');
assert.strictEqual(zn([{ x: 2900, y: 900 }]), '', '다각형 밖(감싼 사각형 안)');
assert.strictEqual(zn([{ x: 500, y: 2500 }]), '', '선을 그은 구역은 이름 대신 행·열');
assert.strictEqual(zn([{ x: 3900, y: 2900 }]), '', '구역 밖');
assert.strictEqual(zn([{ x: 900, y: 900 }], [{ x: 2100, y: 100 }], [{ x: 800, y: 800 }]), 'A구역, 계단실', '묶음 화살표는 마킹마다');
assert.strictEqual(G.zoneNameForParts({ groups: [] }, [[{ x: 1, y: 1 }]]), '');
{
    const r = raw();
    const s0 = G.gridSignature(r);
    r.zones[0].name = 'B구역';
    assert.notStrictEqual(G.gridSignature(r), s0, '이름을 바꾸면 다시 계산');
}

// 위치 칸 글자
const cell = (o) => G.reportLocationCell(o);
assert.strictEqual(cell({ zoneLoc: '화장실01', detail: '' }), '화장실01', '이름 속 0을 줄이지 않음');
assert.strictEqual(cell({ zoneLoc: 'A구역', detail: '거실' }), 'A구역 거실');
assert.strictEqual(cell({ zoneLoc: 'A구역', detail: 'A구역 거실' }), 'A구역 거실', '이미 적혀 있으면 한 번만');
assert.strictEqual(cell({ zoneLoc: 'A구역', detail: '지하주차장 입구', maxUnits: 6 }), 'A구역\n지하주차장 입구', '칸보다 길면 두 줄');
assert.strictEqual(cell({ zoneLoc: 'A구역', gridLoc: 'X1/Y2', detail: '거실' }), 'X1/Y2\nA구역 거실');
assert.strictEqual(cell({ zoneLoc: '', detail: '거실' }), '', '구역·행·열 없으면 예전 그대로');

// 앱 흐름
const defects = [];
const ctx = {
    G, console, WeakMap,
    state: { currentBuildingId: 'b', currentFloor: '1F', rotationAngle: 0, currentTab: 'tab-map', floorGridLines: { b_1F: raw() } },
    window: { BSA: { gridLines: G } }, document: { getElementById: () => null }, elements: { defectModal: null },
    setTimeout: () => 0, isDraggingPin: false, isDraggingPinGroup: false,
    getFloorMapStyleKey: (b, f) => `${b}_${f}`, getFloorPlanDisplayDims: () => ({ w: 4000, h: 3000 }),
    extractDefectLocationDetail: (l) => String(l || ''), composeDefectLocation: (r) => r,
    touchDefectUpdatedAt: () => assert.fail('내용 수정으로 잡으면 안 됨'),
    filterMapPlacedDefects: (l) => l, getCurrentFloorDefects: () => defects, saveStateToLocalStorage: () => {},
    bsaStampAfter: (t) => (Number(t) || 0) + 1, defectContentSnap: () => new Map()
};
vm.createContext(ctx);
vm.runInContext('const gridLocStampMap = new WeakMap();\n' + ['gridLib', 'getMemberNameApi', 'memberNameOut', 'getGridFloorKey', 'getGridCtx',
    'getCurrentFloorGrid', 'gridHasLines', 'gridHasContent', 'currentGridHasLines', 'computeZoneNameForPoints', 'gridMemberName',
    'computeGridAutoLocationForPoints', 'gridNum', 'getDefectGridPoints', 'getGridGroupMembers', 'getDefectGridPointsForLoc',
    'getDefectGridMemberForLoc', 'migrateLegacyGridLocation', 'refreshGridLocHintInModal', 'touchDefectGridLocAuto', 'applyGridAutoLocationToDefect',
    'gridLocStampOf', 'scheduleGridLocFreshness', 'refreshStaleGridLocForCurrentFloor', 'mergeGroupGridLocProp', 'getDefectGridLocText'].map(takeFn).join('\n')
    + '\nthis.api = { run: refreshStaleGridLocForCurrentFloor, merge: mergeGroupGridLocProp, text: getDefectGridLocText };', ctx);
const pin = { id: 'p1', targetX: 900, targetY: 900, location: '거실', contentUpdatedAt: 100 };
const inGrid = { id: 'p2', targetX: 500, targetY: 2500, location: '' };
const out = { id: 'p3', targetX: 3900, targetY: 2900, location: '' };
defects.push(pin, inGrid, out);
assert.strictEqual(ctx.api.run(), 2);
assert.strictEqual(pin.zoneLoc, 'A구역');
assert.ok(!('gridLoc' in pin) && pin.location === '거실' && pin.contentUpdatedAt === 100, '사람이 쓴 글·수정 시각은 그대로');
assert.ok(pin.fieldAt.zoneLoc > 100, '칸 시각만 — 다른 기기 병합용');
assert.ok(!('zoneLoc' in inGrid) && inGrid.gridLoc === 'X1', '선 있는 구역: 행·열만');
assert.ok(!('zoneLoc' in out) && !('gridLoc' in out));
assert.strictEqual(ctx.api.run(), 0, '다시 계산할 것 없음');
assert.strictEqual(ctx.api.text(pin), 'A구역', '화면 조사표');
// 옮기면 따라감 · 이름 바꾸기 · 자동 입력 끔 · 구역 삭제
pin.targetX = 2100; pin.targetY = 100;
ctx.api.run();
assert.strictEqual(pin.zoneLoc, '계단실');
const g = ctx.state.floorGridLines.b_1F;
g.zones.find((z) => z.id === 'p').name = '주계단';
ctx.api.run();
assert.strictEqual(pin.zoneLoc, '주계단');
g.autoLocation = false;
g.zones.find((z) => z.id === 'p').name = '안 바뀜';
assert.strictEqual(ctx.api.run(), 0);
assert.strictEqual(pin.zoneLoc, '주계단', '자동 입력을 끄면 그대로');
g.autoLocation = true;
delete g.zones;
g.groups = [];
ctx.api.run();
assert.ok(!('zoneLoc' in pin), '구역을 지우면 이름도 지움');
assert.strictEqual(JSON.stringify(ctx.api.merge([{ zoneLoc: 'A' }, { zoneLoc: 'B' }, { zoneLoc: 'A' }])), '{"zoneLoc":"A, B"}');

// 3종 구분 칸
const c3 = {
    gridLib: () => G, state: { currentFloor: '1F' }, isExteriorFloorCode: (f) => f === 'EXT_1', getGrade3FloorPrefix: () => '',
    getDefectLocationFloorLabel: (f) => (f === 'EXT_1' ? '정면' : '지상1층')
};
vm.createContext(c3);
vm.runInContext(['isGrade3OutsideDrawing', 'grade3LocationDetailOnly', 'grade3DivisionText'].map(takeFn).join('\n') + '\nthis.f = grade3DivisionText;', c3);
assert.strictEqual(c3.f({ location: '지상1층', zoneLoc: 'A구역' }, { floorCode: '1F' }, '지상1층'), '지상1층 A구역');
assert.strictEqual(c3.f({ location: '지상1층 거실', zoneLoc: 'A구역' }, { floorCode: '1F' }, '지상1층'), '지상1층 A구역 거실');
assert.strictEqual(c3.f({ location: '지상1층 거실' }, { floorCode: '1F' }, '지상1층'), '지상1층 거실', '구역 없으면 예전 그대로');
// 3종 사진표 위치 칸도 층 이름을 같이
c3.defectLocationUsesFloor = () => true;
c3.extractDefectLocationDetail = (l) => String(l || '').replace(/^지상1층\s*/, '');
vm.runInContext(takeFn('getDefectGridRoomForReport') + '\nthis.room = getDefectGridRoomForReport;', c3);
assert.strictEqual(c3.room({ location: '지상1층 거실', zoneLoc: 'A구역' }, '1F', undefined, { roomFirst: true }), '지상1층 A구역 거실');
c3.defectLocationUsesFloor = () => false;
assert.strictEqual(c3.room({ location: '거실', zoneLoc: 'A구역' }, '1F', undefined, { roomFirst: true }), 'A구역 거실', '1·2종');
console.log('test-zone-name-location: ok');
