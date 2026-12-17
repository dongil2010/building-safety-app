#!/usr/bin/env node
'use strict';
/**
 * 2026-12-17 마킹을 다른 층으로 옮기는 동안 다른 기기가 같은 마킹을 고치거나 옮긴 경우(sync-merge settleMovedDefects)
 *  - 한 층에만 남고, 다른 기기의 내용 수정은 옮긴 층에 합쳐진다
 *  - 어느 층을 먼저 합쳐도 결과가 같고, 두 번 돌려도 바뀌지 않는다
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const api = require('../js/core/sync-merge.js');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const clone = (x) => JSON.parse(JSON.stringify(x));
const base = { id: 'aaa1111', no: 'NO.05', crackWidth: '0.1', location: '1F 기둥', x: 1, y: 1, contentUpdatedAt: 100, updatedAt: 100, positionUpdatedAt: 100 };
const moved = (to, at, no) => Object.assign(clone(base), { no, location: `${to} 기둥`, floorMovedAt: at, floorMovedTo: to, fieldAt: { location: at }, contentBaseAt: 100, contentUpdatedAt: at, updatedAt: at, positionUpdatedAt: at, noAt: at, noAtVal: no });
const edited = (at, f) => { const r = Object.assign(clone(base), f, { fieldAt: {}, contentBaseAt: 100, contentUpdatedAt: at, updatedAt: at }); Object.keys(f).forEach((k) => { r.fieldAt[k] = at; }); return r; };
const settle = (map, code, incoming) => {
    const tomb = [];
    const r = api.settleMovedDefects(map, 'b_', code, incoming || [], { remove: (k, rec) => tomb.push(`${k}:${rec.id}`), relabel: (d, from, to) => { d.location = d.location.replace(from, to); } });
    return Object.assign(r, { tomb });
};

// 1) 서로 다른 층으로 옮김 → 나중에 옮긴 3F만. 합치는 순서와 무관
{
    const mk = () => ({ b_2F: [moved('2F', 200, 'NO.11')], b_3F: [moved('3F', 300, 'NO.21')], c_2F: [moved('2F', 900, 'NO.1')] });
    const a = mk(); const b = mk();
    const r = settle(a, '2F'); settle(b, '3F');
    assert.deepStrictEqual(a, b);
    assert.deepStrictEqual([a.b_2F.length, a.b_3F.length, a.c_2F.length], [0, 1, 1], '다른 건물은 그대로');
    assert.strictEqual(a.b_3F[0].no, 'NO.21');
    assert.deepStrictEqual(r.tomb, ['b_2F:aaa1111']);
    assert.deepStrictEqual(settle(a, '3F').changedKeys, []);
}
// 2) 옮기기 전·후 수정 — 원래 층에 되살아난 사본이든, 묘비에 걸려 빠진 서버 사본이든 옮긴 층에 합쳐진다
for (const at of [150, 400]) {
    const e = edited(at, { crackWidth: '0.7' });
    const alive = { b_1F: [clone(e)], b_2F: [moved('2F', 200, 'NO.11')] };
    const buried = { b_1F: [], b_2F: [moved('2F', 200, 'NO.11')] };
    settle(alive, '1F', [clone(e)]);
    settle(buried, '1F', [clone(e)]);
    assert.deepStrictEqual(alive, buried);
    const d = alive.b_2F[0];
    assert.strictEqual(alive.b_1F.length, 0);
    assert.deepStrictEqual([d.crackWidth, d.no, d.location, d.floorMovedTo], ['0.7', 'NO.11', '2F 기둥', '2F']);
    assert.deepStrictEqual(settle(alive, '1F', [clone(e)]).changedKeys, [], '다시 합쳐도 그대로');
}
// 3) 원래 층에서 상세위치를 고쳤으면 층 이름만 바꿔서 따라간다
{
    const m = { b_1F: [], b_2F: [moved('2F', 200, 'NO.11')] };
    const e = edited(400, { location: '1F 보' });
    settle(m, '1F', [e]);
    assert.strictEqual(m.b_2F[0].location, '2F 보');
    assert.deepStrictEqual(settle(m, '1F', [e]).changedKeys, []);
}
// 4) 되돌려 옮김 → 원래 층이 이긴다
{
    const m = { b_1F: [moved('1F', 500, 'NO.09')], b_2F: [moved('2F', 200, 'NO.11')] };
    settle(m, '2F', m.b_2F.slice());
    assert.deepStrictEqual([m.b_1F.length, m.b_2F.length], [1, 0]);
}
// 5) 새 층 도면에 맞춰 자리를 다시 잡았으면, 원래 층에서 나중에 옮긴 자리가 덮지 않는다
{
    const w = Object.assign(moved('2F', 200, 'NO.11'), { x: 50, positionUpdatedAt: 9000 });
    const m = { b_1F: [], b_2F: [w] };
    settle(m, '1F', [Object.assign(clone(base), { x: 77, positionUpdatedAt: 9500 })]);
    assert.strictEqual(m.b_2F[0].x, 50);
}
// 6) 옮긴 표시가 없는 같은 id(옛 데이터)·층 이름이 안 맞는 사본은 손대지 않는다
{
    const m = { b_1F: [clone(base)], b_2F: [clone(base)], b_3F: [moved('9F', 200, 'NO.1')] };
    const before = clone(m);
    assert.deepStrictEqual(settle(m, '1F').changedKeys, []);
    assert.deepStrictEqual(m, before);
}
// 7) 같은 층 안 병합에서도 이동 표시는 나중 것, 내용 칸으로 치지 않는다
assert.strictEqual(api.mergeDefectRecord(moved('2F', 200, 'a'), moved('2F', 300, 'b')).floorMovedAt, 300);
assert.strictEqual(api.isDefectContentField('floorMovedAt'), false);
// 8) 앱 연결: 묶음 정리보다 먼저, 세 가지 옮기기 모두 표시를 찍고 복사본은 표시를 뺀다
assert.ok(/settleMovedDefectFloors\(bldg, floorCode, \(markings\.items \|\| \[\]\)\.concat\(defectsBefore\)\);\s*settleMergedGroups\(floorKey\);/.test(app));
assert.strictEqual((app.match(/[^n] stampDefectFloorMoved\(/g) || []).length, 3);
assert.ok(/delete c\.floorMovedAt; delete c\.floorMovedTo;/.test(app));
console.log('test-floor-move-conflict: ok');
