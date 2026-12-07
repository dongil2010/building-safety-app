// 2026-12-07 종별 미지정 동은 같은 현장·회차의 3종을 따른다(동에 저장된 값이 있으면 그대로)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractFunction } = require('./lib-extract-fn');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const state = { buildings: [], deletedBuildingIds: [] };
const ctx = {
    state,
    getBuildingSiteName: (b) => b.siteName || '',
    getBuildingSurveyRoundKey: (b) => b.round || 'r1'
};
vm.createContext(ctx);
vm.runInContext(extractFunction(app, 'function isGrade3Building('), ctx);

const mk = (id, facilityGrade, extra) => Object.assign({ id, siteName: 'S', facilityGrade }, extra);
const check = (target, others) => {
    state.buildings = [target, ...others];
    return ctx.isGrade3Building(target);
};

assert.strictEqual(check(mk('a', ''), [mk('b', '제3종시설물')]), true, '미지정 동은 3종 현장을 따른다');
assert.strictEqual(check(mk('a', ''), [mk('b', '제3종시설물'), mk('c', '')]), true, '미지정 동끼리는 판단에서 뺀다');
assert.strictEqual(check(mk('a', '제2종시설물'), [mk('b', '제3종시설물')]), false, '저장된 종별은 그대로');
assert.strictEqual(check(mk('a', ''), [mk('b', '제3종시설물'), mk('c', '제2종시설물')]), false, '섞인 현장은 추정하지 않는다');
assert.strictEqual(check(mk('a', ''), [mk('b', '제3종시설물', { siteName: '다른현장' })]), false, '다른 현장은 안 본다');
assert.strictEqual(check(mk('a', ''), [mk('b', '제3종시설물', { round: 'r0' })]), false, '다른 회차는 안 본다');
assert.strictEqual(check(mk('a', ''), []), false, '혼자면 예전처럼 1·2종');

console.log('test-dong-grade-inherit: ok');
