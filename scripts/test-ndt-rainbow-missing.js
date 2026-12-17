/**
 * 2026-12-17 비파괴 마킹: 데이터를 다 안 넣었으면 무지개색(화면에서만).
 * 부재 종류·치수(측정값)가 비면 2(강하게), 위치·설계값만 비면 1(약하게), 다 넣으면 0.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn.js');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

const G = require('../js/core/ndt-grade.js');
const src = ['function ndtItemMissingLevel(', 'function ndtDispGroupMissingLevel('].map((h) => extractFunction(app, h)).join('\n');
const make = new Function('getNdtMeasureDimKind', 'resolveNdtSteelMeasuredFromItem', 'crackMonitorHasMeasurements', 'ndtDispGroupLevelsComplete',
    `${src}\nreturn { item: ndtItemMissingLevel, group: ndtDispGroupMissingLevel };`);
const M = make((n) => (/슬래브|벽/.test(n) ? 'thickness' : 'beam'),
    (i) => ({ web: i.measuredWeb, flange: i.measuredFlange, webWidth: i.measuredWebWidth, flangeWidth: i.measuredFlangeWidth }),
    (i) => !!i.has, G.groupLevelsComplete);
const lv = (base, over) => M.item(Object.assign({}, base, over));

const beam = { category: '실측', component: '보', location: '1층 로비', measureDimMode: 'beam', designWidth: 400, designDepth: 600, measuredWidth: 400, measuredDepth: 600, avgValue: '400' };
assert.strictEqual(lv(beam), 0);
assert.strictEqual(lv(beam, { component: '' }), 2, '부재 종류 = 1순위');
assert.strictEqual(lv(beam, { measuredWidth: null, avgValue: '-' }), 2, '치수 = 1순위');
assert.strictEqual(lv(beam, { measuredDepth: null }), 2, '춤만 빠져도');
assert.strictEqual(lv(beam, { measuredDepth: null, measureOneSide: 'primary' }), 0, '「이쪽만 측정」이면 안 잰 쪽은 빈 게 맞음');
assert.strictEqual(lv(beam, { measuredWidth: null, measureOneSide: 'secondary' }), 0);
assert.strictEqual(lv(beam, { location: '' }), 1, '위치 = 2순위');
assert.strictEqual(lv(beam, { designWidth: null, designDepth: null }), 1, '설계치수 = 2순위');
assert.strictEqual(lv(beam, { location: '', component: '' }), 2, '둘 다면 1순위로');
assert.strictEqual(M.item({ category: '실측', component: '슬래브', location: 'a', measureDimMode: 'thickness', designWidth: 150, measuredWidth: 150 }), 0);
const steel = { category: '실측', component: '철골보', location: 'a', measureDimMode: 'steel', designWeb: 8, designFlange: 13, designWebWidth: 400, designFlangeWidth: 200, measuredWeb: 8, measuredFlange: 13, measuredWebWidth: 400, measuredFlangeWidth: 200 };
assert.strictEqual(lv(steel), 0);
assert.strictEqual(lv(steel, { measuredFlange: null }), 2);

const st = { category: '강도', component: '기둥', location: 'a', designStrength: 24, strengthSlots: [{ location: 'a', readings: ['35', '36'] }] };
assert.strictEqual(lv(st), 0);
assert.strictEqual(lv(st, { strengthSlots: [{ location: 'a', readings: ['', null] }] }), 2);
assert.strictEqual(lv(st, { designStrength: null }), 1);
assert.strictEqual(lv(st, { location: '', strengthSlots: [{ location: '', readings: [35] }] }), 1);

const cb = { category: '탄산화', component: '벽', location: 'a', carbDepth: 0, carbCover: 40 };
assert.strictEqual(lv(cb), 0, '깊이 0mm는 정상 값');
assert.strictEqual(lv(cb, { carbDepth: null }), 2);

const fp = { category: '내화피복', component: '보', location: 'a', fireproofDesign: '20', fpFlange: { readings: [20], unavailable: false }, fpWeb: { readings: [], unavailable: false } };
assert.strictEqual(lv(fp), 0);
assert.strictEqual(lv(fp, { fpFlange: { readings: [] } }), 2);
assert.strictEqual(lv(fp, { fpFlange: { readings: [], unavailable: true }, fpWeb: { readings: [], unavailable: true } }), 0, '측정 불가');

const tl = { category: '기울기', location: 'a', height: '10m', avgValue: '12mm' };
assert.strictEqual(lv(tl), 0);
assert.strictEqual(lv(tl, { avgValue: '-' }), 2);
assert.strictEqual(M.item({ category: '균열모니터' }), 2);
assert.strictEqual(M.item({ category: '균열모니터', has: true }), 0);

const gr = { measureLength: 6, points: [{ level: 10 }, { level: 0 }] };
assert.strictEqual(M.group(gr), 0);
assert.strictEqual(M.group(Object.assign({}, gr, { measureLength: null })), 2);
assert.strictEqual(M.group(Object.assign({}, gr, { points: [{ level: 10 }, { level: null }] })), 2);

// 화면(paintNdtCanvas)에서만 — 출력이 같이 쓰는 drawNdtPin·구역 그리기에는 없다
const paint = extractFunction(app, 'function paintNdtCanvas(');
assert.ok(paint.includes('drawNdtItemRainbow(') && paint.includes('drawNdtDispGroupRainbow('));
assert.strictEqual(app.split('drawNdtItemRainbow(').length - 1, 3, '정의 1 + 화면 2');
assert.strictEqual(app.split('drawNdtDispGroupRainbow(').length - 1, 2, '정의 1 + 화면 1');
['function drawNdtPin(', 'function drawNdtDisplacementGroup('].forEach((h) => assert.ok(!extractFunction(app, h).includes('Rainbow')));
console.log('test-ndt-rainbow-missing: ok');
