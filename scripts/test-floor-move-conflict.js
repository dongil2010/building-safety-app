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
// 6-2) 삭제에 걸려 빠졌던 사본의 나중 이동이, 남의 수정으로 되살아난 마킹에 다시 합쳐진다
{
    const live = Object.assign(edited(400, { crackWidth: '0.7' }), { photoIds: ['a'] });
    const buried = api.buriedCopyOf(Object.assign(clone(base), { x: 1005, y: 1005, positionUpdatedAt: 300, photoIds: ['a', 'b'], offlineEditAt: 5, _tmp: 1 }));
    assert.ok(!('photoIds' in buried) && !('offlineEditAt' in buried) && !('_tmp' in buried));
    const d = api.restoreBuriedEdits(live, buried);
    assert.deepStrictEqual([d.x, d.crackWidth, d.no, d.photoIds], [1005, '0.7', 'NO.05', ['a']]);
    assert.strictEqual(api.restoreBuriedEdits(d, buried), null, '한 번 합치면 그대로');
    assert.strictEqual(api.restoreBuriedEdits(Object.assign(clone(live), { positionUpdatedAt: 900, updatedAt: 900, fieldAtThrough: 400 }), buried), null, '더 나중에 옮긴 자리는 그대로');
    // 그 사이 묶였으면 묶음 번호칸은 그대로, 풀 때 돌아갈 자리만 바뀐다
    const tied = Object.assign(clone(live), { groupId: 'g', groupNo: 'NO.01', mergedFrom: { no: 'NO.05', x: 1, y: 1 } });
    const t = api.restoreBuriedEdits(tied, buried);
    assert.deepStrictEqual([t.x, t.mergedFrom.x, t.groupId], [1, 1005, 'g']);
}
// 6-3) 비파괴용 「건너뛸 칸」과 이름이 같은 칸만 달라도 바뀐 것으로 센다(안 올리면 다른 기기에 안 간다)
{
    const m = { b_1F: [], b_2F: [moved('2F', 200, 'NO.11')] };
    const res = settle(m, '1F', [edited(400, { inspectorName: '홍길동' })]);
    assert.strictEqual(m.b_2F[0].inspectorName, '홍길동');
    assert.ok(res.changedKeys.includes('b_2F'));
}
// 7) 같은 층 안 병합에서도 이동 표시는 나중 것, 내용 칸으로 치지 않는다
assert.strictEqual(api.mergeDefectRecord(moved('2F', 200, 'a'), moved('2F', 300, 'b')).floorMovedAt, 300);
assert.strictEqual(api.isDefectContentField('floorMovedAt'), false);
// 8) 앱 연결: 묶음 정리보다 먼저, 세 가지 옮기기 모두 표시를 찍고 복사본은 표시를 뺀다
assert.ok(/restoreBuriedDefectEdits\(bldg, floorCode, defectsBefore\);\s*settleMovedDefectFloors\(bldg, floorCode, \(markings\.items \|\| \[\]\)\.concat\(defectsBefore\)\);\s*settleMergedGroups\(floorKey\);\s*noteMovedAwayCandidates\(/.test(app));
assert.strictEqual((app.match(/[^n] stampDefectFloorMoved\(/g) || []).length, 3);
assert.ok(/delete c\.floorMovedAt; delete c\.floorMovedTo;/.test(app));
assert.ok(/if \(mode === 'copy'\) touchDefectPositionUpdatedAt\(c\);/.test(app), '층 이동은 위치 시각을 새로 찍지 않는다');
// 9) 옮긴 층을 모르는 기기가 원래 층에 되살린 마킹: 다른 층을 서버에서 찾아 합친다. 못 읽으면 다음에 다시
{
    const vm = require('vm');
    const { extractFunction } = require('./lib-extract-fn.js');
    const run = async (floors, failCode) => {
        const store = {}; const merged = []; const timers = [];
        const ctx = vm.createContext({
            console: { warn() {} }, db: {}, navigator: { onLine: true }, _syncInFlight: false, isRemoteSyncing: false, FLOOR_READ_CONCURRENCY: 4,
            localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } },
            setTimeout: (fn, ms) => { timers.push(ms); return 1; }, saveStateToLocalStorage() {},
            window: { state: { companyId: 'c', buildings: [{ id: 'b' }], defects: { b_1F: [{ id: 'd1' }] } } },
            runPool: async (l, n, f) => { for (const x of l) await f(x); }, buildingFloorCodesForBackup: () => ['1F', '2F', '3F'],
            readFloorBundleStrict: async (b, c) => { if (c === failCode) throw new Error('x'); return { markings: { items: floors[c] || [] } }; },
            mergeFloorBundleIntoState: (b, c) => merged.push(c)
        });
        vm.runInContext("const MOVED_AWAY_KEY='k'; let _movedAwayTimer=null, _movedAwayRunning=false;"
            + ['readMovedAwayQueue', 'writeMovedAwayQueue', 'noteMovedAwayCandidates', 'scheduleMovedAwayRecheck'].map((n) => extractFunction(app, `function ${n}(`)).join('\n')
            + extractFunction(app, 'async function recheckMovedAwayDefects('), ctx);
        ctx.noteMovedAwayCandidates({ id: 'b' }, '1F', [{ id: 'd1', keptLocal: true }, { id: 'd9', keptLocal: true }]);
        await ctx.recheckMovedAwayDefects();
        return { merged, left: Object.keys(JSON.parse(store.k)) };
    };
    (async () => {
        assert.deepStrictEqual(await run({ '2F': [{ id: 'd1', floorMovedTo: '2F' }], '3F': [{ id: 'zz' }] }), { merged: ['2F'], left: [] });
        assert.deepStrictEqual(await run({}), { merged: [], left: [] }, '그냥 지운 것이 되살아난 경우는 그대로');
        assert.deepStrictEqual(await run({}, '3F'), { merged: [], left: ['d1'] });
        console.log('test-floor-move-conflict: ok');
    })().catch((e) => { console.error(e); process.exit(1); });
}
