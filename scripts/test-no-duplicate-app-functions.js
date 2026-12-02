'use strict';
// 2026-12-02 진단 D-1 — app.js(app/ 조각 16개를 이은 한 클로저)에 같은 이름 함수를 두 번 선언하면
// 뒤 것이 앞 것을 조용히 덮어쓴다(호이스팅). withTimeout·isDefectModalOpen이 그랬다.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
// 'init'은 app.js 끝의 따로 도는 IIFE(고급 필터 떠 있는 창) 안 — 다른 범위라 괜찮다
const ALLOWED = new Set(['init']);
const seen = new Map();
const dups = [];
app.split(/\r?\n/).forEach((line, i) => {
    const m = /^    (?:async )?function ([A-Za-z0-9_$]+)\(/.exec(line);
    if (!m) return;
    const name = m[1];
    if (seen.has(name) && !ALLOWED.has(name)) dups.push(name + ' (app.js ' + seen.get(name) + '줄, ' + (i + 1) + '줄)');
    if (!seen.has(name)) seen.set(name, i + 1);
});
assert.deepStrictEqual(dups, [], '같은 클로저에 같은 이름 함수가 두 번 — 뒤 것이 앞 것을 덮어씀: ' + dups.join(', ') +
    '\n  어느 조각인지: node scripts/app-parts.js where <줄>');
console.log('test-no-duplicate-app-functions: ok');
