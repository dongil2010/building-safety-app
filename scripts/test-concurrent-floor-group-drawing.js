#!/usr/bin/env node
'use strict';
/**
 * 2026-12-17 두 기기가 동시에 한 「층 삭제 · 결함 통합 · 도면 교체」
 *  1) 통합이 겹쳐 깨진 묶음 정리(reconcileGroups): 마킹은 안 없어지고, 어느 기기에서 돌려도 같고, 두 번 돌려도 같다
 *  2) 지운 층에 남의 작업이 남으면 층을 살린다 — 예전에 지운 층의 찌꺼기로는 살리지 않는다
 *  3) 도면은 「바꾼 시각」이 나중인 것이 이긴다(올린 순서 무관)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractFunction } = require('./lib-extract-fn');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const M = require('../js/shared/defect-merge.js');
const clone = (x) => JSON.parse(JSON.stringify(x));

// ---- 1) 묶음 ----
const pin = (id, n) => ({ id, no: `NO.0${n}`, x: n * 100, y: 50, targetX: n * 100 + 20, targetY: 70 });
const arrow = (id, n, gid, gno) => Object.assign(pin(id, n), { no: gno, groupId: gid, groupNo: gno, x: 1, y: 1, surveyNumbered: true, groupUpdatedAt: 10,
    mergedFrom: { no: `NO.0${n}`, surveyNumbered: null, x: n * 100, y: 50, targetX: n * 100 + 20, targetY: 70, at: 5 } });
const base = (id, n) => Object.assign(pin(id, n), { groupId: id, groupNo: `NO.0${n}` });
const row = (id, src, gid, no, extra) => Object.assign({ id, surveyExtra: true, mergeSourceId: src, groupId: gid, groupNo: no.replace(/-\d+$/, ''), no }, extra);
const run = (list, deletedIds) => {
    const a = clone(list);
    const r = M.reconcileGroups(a, { deletedIds });
    const b = clone(list).reverse();
    M.reconcileGroups(b, { deletedIds });
    const key = (l) => JSON.stringify(l.slice().sort((x, y) => (x.id < y.id ? -1 : 1)));
    assert.strictEqual(key(a), key(b), '목록 순서가 달라도 같은 결과');
    const again = clone(a);
    assert.strictEqual(M.reconcileGroups(again, { deletedIds }).changed, false, '두 번째는 바뀔 것 없음');
    assert.strictEqual(a.filter((d) => !d.surveyExtra).length, list.filter((d) => !d.surveyExtra).length, '마킹 수 그대로');
    return { a, r, by: (id) => a.find((d) => d.id === id) };
};
{
    // A가 1+2+3, B가 3+4(3이 대표) → 3은 B 묶음 대표, A 묶음의 3번 행은 빠짐
    const { by } = run([base('p1', 1), arrow('p2', 2, 'p1', 'NO.01'), base('p3', 3), arrow('p4', 4, 'p3', 'NO.03'),
        row('e2', 'p2', 'p1', 'NO.01-2'), row('e3', 'p3', 'p1', 'NO.01-3'), row('e4', 'p4', 'p3', 'NO.03-2')]);
    assert.ok(!by('e3') && by('e2') && by('e4'));
    assert.strictEqual(by('p3').groupId, 'p3');
}
{
    // 둘 다 1+2를 통합 → 같은 마킹의 행은 하나만(사진 넣은 쪽을 남김)
    const { by } = run([base('p1', 1), arrow('p2', 2, 'p1', 'NO.01'), row('ea', 'p2', 'p1', 'NO.01-2'), row('eb', 'p2', 'p1', 'NO.01-2', { photoIds: ['x'] })]);
    assert.ok(!by('ea') && by('eb'));
    assert.strictEqual(by('eb').no, 'NO.01-2');
}
{
    // 대표가 풀려 혼자 남은 화살표 → 원래 자리·번호로 통합 해제
    const { by } = run([pin('p1', 1), arrow('p2', 2, 'p1', 'NO.01'), row('e2', 'p2', 'p1', 'NO.01-2')]);
    assert.ok(!by('e2'));
    assert.strictEqual(by('p2').groupId, undefined);
    assert.strictEqual(by('p2').no, 'NO.02');
    assert.strictEqual(by('p2').x, 200);
}
{
    // 대표가 지워지고 화살표 둘 → 작은 번호가 새 대표
    const { by } = run([arrow('p2', 2, 'p1', 'NO.01'), arrow('p3', 3, 'p1', 'NO.01'), row('e2', 'p2', 'p1', 'NO.01-2'), row('e3', 'p3', 'p1', 'NO.01-3')], ['p1']);
    assert.strictEqual(by('p2').mergedFrom, null);
    assert.deepStrictEqual([by('p2').no, by('p3').no, by('e3').no], ['NO.02', 'NO.02', 'NO.02-2']);
    assert.ok(!by('e2'));
}
{
    // 멀쩡한 묶음·「번호 부여」 행·원래 마킹을 모르는 행은 손대지 않는다
    const ok = [base('p1', 1), arrow('p2', 2, 'p1', 'NO.01'), row('e2', 'p2', 'p1', 'NO.01-2'),
        base('p5', 5), { id: 'm1', surveyExtra: true, groupId: 'p5', groupNo: 'NO.05', no: 'NO.05-2' }, row('e9', 'gone', 'p5', 'NO.05-3')];
    const a = clone(ok);
    assert.strictEqual(M.reconcileGroups(a, {}).changed, false);
    assert.deepStrictEqual(a, ok);
}

// ---- 2) 층 ----
{
    const src = ['readFloorsDeletedHere', 'noteFloorDeletedHere', 'floorHasLiveWork', 'reviveDeletedFloorIfWorkRemains', 'keepRemotelyDeletedFloorsWithWork']
        .map((n) => extractFunction(app, `function ${n}(`)).join('\n');
    const mk = () => {
        const ls = new Map();
        const ctx = vm.createContext({ console: { warn() {}, info() {} }, localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, v) } });
        vm.runInContext(`var window = globalThis; window.state = { defects: {}, ndtData: {}, ndtDisplacementGroups: {} };
            var FLOORS_DELETED_HERE_KEY = 'k'; var _sessionDeletingDrawingFloors = new Set(); var _dirtyFloorKeys = new Set();
            var pend = {}; var readPendingDrawingUploads = () => pend; var markPendingDrawingUpload = (k, at) => { pend[k] = at; };
            var bsaSyncNow = () => 9000; var noteFloorKeptForWork = () => {}; var getFloorLabelFromCode = (c) => c;
            var collectDrawingPayloadEvidenceCodes = (b) => new Set(Object.keys(b.floorDrawings || {}));
            var isDeletedDrawingFloor = (b, c) => (b.deletedDrawingFloorCodes || []).includes(c);
            var forgetDeletedDrawingFloor = (b, c) => { b.deletedDrawingFloorCodes = b.deletedDrawingFloorCodes.filter((x) => x !== c); delete b.deletedDrawingFloorAt[c]; return true; };
            var mergeDiscoveredFloorsIntoBuilding = (b, s) => s.forEach((c) => b.floorsList.push({ floorCode: c }));\n${src}`, ctx);
        return ctx;
    };
    const dead = () => ({ id: 'B', floorsList: [{ floorCode: '1F' }], drawingFloorCodes: ['1F'], deletedDrawingFloorCodes: ['2F'], deletedDrawingFloorAt: { '2F': 5000 } });
    const alive = () => ({ id: 'B', floorsList: [{ floorCode: '1F' }, { floorCode: '2F' }], floorDrawings: { '2F': 'data:x' } });
    const has2F = (b) => b.floorsList.some((f) => f.floorCode === '2F');
    const work = [{ id: 'q', updatedAt: 4000 }];

    let c = mk(); let m = dead();
    c.state.defects.B_2F = work; c._dirtyFloorKeys.add('B_2F');
    c.keepRemotelyDeletedFloorsWithWork(m, alive(), dead());
    assert.ok(has2F(m), '아직 안 올린 작업이 있는 층은 남의 삭제로 사라지지 않는다');
    assert.strictEqual(c.pend.B_2F, 9000, '도면도 다시 올린다');

    c = mk(); m = dead(); c.state.defects.B_2F = work;
    c.keepRemotelyDeletedFloorsWithWork(m, alive(), dead());
    assert.ok(!has2F(m), '안 올린 작업이 없으면 삭제를 따른다');

    c = mk(); m = dead(); c.state.defects.B_2F = work; c._dirtyFloorKeys.add('B_2F');
    c.keepRemotelyDeletedFloorsWithWork(m, dead(), dead());
    assert.ok(!has2F(m), '이미 지워진 걸로 알고 있던 층은 전체 올리기로 되살아나지 않는다');

    c = mk(); m = dead();
    c.keepRemotelyDeletedFloorsWithWork(m, Object.assign(alive(), { floorPdfUpdatedAt: { '2F': 6000 } }), dead());
    assert.ok(has2F(m), '삭제보다 나중에 도면을 바꿨으면 살린다');

    c = mk(); m = dead(); c.state.defects.B_2F = work;
    assert.strictEqual(c.reviveDeletedFloorIfWorkRemains(m, '2F'), false, '예전에 지운 층의 찌꺼기로는 안 살린다');
    c.noteFloorDeletedHere('B_2F', 5000);
    assert.strictEqual(c.reviveDeletedFloorIfWorkRemains(m, '2F'), true, '이 기기가 모르고 지운 남의 작업이면 살린다');
    c = mk(); m = dead(); c.state.defects.B_2F = [{ id: 'q', updatedAt: 5001 }];
    assert.strictEqual(c.reviveDeletedFloorIfWorkRemains(m, '2F'), true, '삭제보다 나중에 고친 작업이면 살린다');
}

// ---- 3) 도면 ----
(async () => {
    const doc = {};
    const ctx = vm.createContext({
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } },
        firestoreStorageMetaFields: (u) => ({ storagePath: u.storagePath }),
        storagePathFromSnapData: (d) => d.storagePath || null,
        enqueueFirestoreWrite: (f) => f(), scheduleChunkPartsCleanup() {},
        db: { runTransaction: async (f) => f({ get: async () => ({ exists: !!doc.v, data: () => doc.v }), set: (_r, p) => { doc.v = p; } }) }
    });
    vm.runInContext(extractFunction(app, 'async function writeFirestoreStorageMeta('), ctx);
    const ref = { set: async (p) => { doc.v = p; } };
    await ctx.writeFirestoreStorageMeta(ref, { storagePath: 'late' }, { drawnAt: 200 });
    await assert.rejects(ctx.writeFirestoreStorageMeta(ref, { storagePath: 'early' }, { drawnAt: 100 }), (e) => e.code === 'newer-drawing');
    assert.strictEqual(doc.v.storagePath, 'late', '먼저 바꾼 도면이 늦게 올라와도 나중 도면을 덮지 않는다');
    assert.strictEqual(await ctx.writeFirestoreStorageMeta(ref, { storagePath: 'newest' }, { drawnAt: 300 }), 'late', '밀려난 파일을 돌려줘 지우게 한다');
    await assert.rejects(ctx.writeFirestoreStorageMeta(ref, { storagePath: 'fill' }, { drawnAt: 0 }), (e) => e.code === 'newer-drawing', '빈 칸 채우기가 새로 바꾼 도면을 덮지 않는다');
    doc.v = null;
    await ctx.writeFirestoreStorageMeta(ref, { storagePath: 'fill' }, { drawnAt: 0 });
    assert.deepStrictEqual([doc.v.storagePath, 'drawnAt' in doc.v], ['fill', false], '정말 없으면 채운다');
    console.log('test-concurrent-floor-group-drawing: ok');
})().catch((e) => { console.error(e); process.exit(1); });
