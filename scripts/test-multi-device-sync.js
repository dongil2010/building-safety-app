#!/usr/bin/env node
'use strict';
/**
 * 2026-12-16 여러 기기가 오프라인에서 작업하고 한꺼번에 올릴 때 — 앱의 실제 함수(app.js에서 잘라 옴)를 기기마다 따로 띄워
 * 서버 한 곳에 올린다. 올리는 순서를 모두 바꿔 보며, 어떤 순서든 기기·서버가 같은 결과가 되는지도 본다.
 * 서버 쓰기는 층 잠금으로 한 대씩이라(syncStateToFirebase) 「읽기 → 합치기 → 쓰기」를 한 덩어리로 흉내 낸다.
 * 여기서 안 보는 것: 실제 통신·사진·도면 파일 올리기.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractFunction } = require('./lib-extract-fn.js');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const LIBS = ['js/core/edit-history.js', 'js/core/sync-merge.js', 'js/core/no-conflict.js', 'js/core/marking-align.js', 'js/shared/defect-merge.js'].map(read);
const FNS = ['defectContentSnap', 'seedDefectContentSnaps', 'bsaSyncNow', 'bsaStampAfter', 'touchDefectUpdatedAt', 'touchDefectPositionUpdatedAt',
    'nextRecordStamp', 'touchNdtUpdatedAt', 'stampDefectNumberChanged', 'keepDefectContentStamp', 'stampDefectNoNow', 'tombstoneValue', 'settleNdtBranchBaselines',
    'mergeDefectsMaps', 'mergeNdtDataMaps', 'emptyFloorBundle', 'bundleFromPackObject', 'reconcileFloorAlign', 'mergeFloorBundleIntoState',
    'resolveOfflineNoConflicts', 'settleMergedGroups', 'settleMovedDefectFloors', 'restoreBuriedDefectEdits', 'moveFloorExtrasByTransform', 'defectHistoryBranchDiff', 'reconcileDefectHistoryJump', 'writeBulkFloorSlice']
    .map((n) => extractFunction(app, 'function ' + n + '(')).join('\n')
    + '\n' + extractFunction(app, 'async function confirmDrawingAlignNow(');
const K = 'B_1F';
const clone = (x) => JSON.parse(JSON.stringify(x));

function device(name, pack) {
    const ctx = vm.createContext({ console: { log() {}, info() {}, warn() {}, error: console.error }, setTimeout });
    vm.runInContext(`var window = globalThis; var clock = 1000; Date.now = () => clock; var navigator = { onLine: false };
        var state = { defects: {}, ndtData: {}, ndtDisplacementGroups: {}, deletedDefectIds: {}, deletedDefectAt: {}, deletedNdtIds: {}, deletedNdtAt: {}, floorAlignLog: {}, currentBuildingId: 'B', currentFloor: '1F' };
        var isEditingOffline = () => !navigator.onLine;
        var noop = () => {}; var ensureSyncMetaState = noop, dropStaleDefectPhotoSlotCache = noop, handleRevivedRecords = noop, seedPhotoCacheFromUrlMap = noop,
            applyFloorDrawingPayload = noop, mergeNdtDrawingRef = noop, saveStateToLocalStorage = noop, markFloorKeyDirty = noop, emptyFloorDrawingPayload = () => ({}),
            carryLocalCrackMonitorPhotos = (a, b) => b, renumberFloorDefects = (d) => d, journalCurrentFloorKey = () => 'B_1F', stripFloorCodeSuffix = (x) => x,
            getFloorLabelFromCode = (x) => x, drawingAlignFloorKey = () => 'B_1F', endDrawingAlign = noop, drawingAlignInfoText = () => '', drawingAlignDbOp = async () => null,
            untrackDefectDeletion = noop, trackDefectDeletion = noop, reviveDeletedFloorIfWorkRemains = noop, noteMovedAwayCandidates = noop, mergeMovedOutIntoState = noop, formatDefectNoSeq = (n) => 'NO.' + String(n).padStart(2, '0'), restoreDefectPhotosAfterUndo = () => 0, deleteAllPhotosForDefect = async () => {};
        var _drawingAlignPendingKeys = new Set(); window.showToast = noop; window.state = state;`, ctx);
    LIBS.forEach((l) => vm.runInContext(l, ctx));
    vm.runInContext(FNS, ctx);
    const D = {
        name, ctx, st: ctx.state,
        at(t) { ctx.clock = t; return D; },
        pin: (id) => ctx.state.defects[K].find((d) => d.id === id),
        ndt: (id) => ctx.state.ndtData[K].find((d) => d.id === id),
        edit(id, o) { const d = D.pin(id); Object.assign(d, o); ctx.touchDefectUpdatedAt(d); return D; },
        renum(id, no) { const d = D.pin(id); d.no = no; if (d.groupId) d.groupNo = no; ctx.stampDefectNumberChanged(d, true); return D; },
        move(id, x, y) { const d = D.pin(id); d.x = x; d.y = y; ctx.touchDefectPositionUpdatedAt(d); return D; },
        add(o) { const d = Object.assign({ x: 10, y: 10 }, clone(o)); ctx.state.defects[K].push(d); ctx.touchDefectUpdatedAt(d); ctx.touchDefectPositionUpdatedAt(d); return D; },
        del(id) {
            const d = D.pin(id); const s = ctx.state;
            s.defects[K] = s.defects[K].filter((x) => x !== d);
            (s.deletedDefectIds[K] = s.deletedDefectIds[K] || []).push(id);
            (s.deletedDefectAt[K] = s.deletedDefectAt[K] || {})[id] = ctx.tombstoneValue(d, 'pin');
            return D;
        },
        ndtEdit(id, o) { const d = D.ndt(id); Object.assign(d, o); ctx.touchNdtUpdatedAt(d); return D; },
        async align(T) { const s = { T, floorKey: K, moveNdt: true }; ctx.drawingAlignState = s; await ctx.confirmDrawingAlignNow(s); return D; },
        pack() {
            const s = ctx.state;
            return clone({
                markings: { items: s.defects[K].map(({ offlineEditAt, ...r }) => r), deletedIds: s.deletedDefectIds[K] || [], deletedAt: s.deletedDefectAt[K] || {} },
                ndt: { items: s.ndtData[K] || [], deletedIds: s.deletedNdtIds[K] || [], deletedAt: s.deletedNdtAt[K] || {}, displacementGroups: s.ndtDisplacementGroups[K] || [] },
                buildingId: 'B', alignLog: s.floorAlignLog[K] || []
            });
        },
        recv(p) { ctx.mergeFloorBundleIntoState({ id: 'B' }, '1F', ctx.bundleFromPackObject(vm.runInContext('(' + JSON.stringify(p) + ')', ctx))); },
        sync(srv) {
            D.recv(srv.pack);
            srv.pack = D.pack();
            ctx.state.defects[K].forEach((d) => { delete d.offlineEditAt; });
            return D;
        },
        // 앱을 껐다 켬: 저장본으로 다시 읽음(칸 비교 기준은 메모리에만 있어 새로 잡힌다)
        restart() {
            vm.runInContext(`state = window.state = JSON.parse(JSON.stringify(state)); window.__bsaDefectContentSnap = null; seedDefectContentSnaps(state.defects); settleNdtBranchBaselines(state.ndtData);`, ctx);
            D.st = ctx.state; return D;
        }
    };
    D.recv(pack);
    return D;
}

const pin = (id, no, o) => Object.assign({ id, no, x: 10, y: 10, targetX: 20, targetY: 20, crackWidth: '0.2', cause: '건조수축', remark: '', updatedAt: 500, contentUpdatedAt: 500, positionUpdatedAt: 500 }, o);
const START = {
    markings: { items: [pin('a', 'NO.01'), pin('b', 'NO.02', { x: 50, y: 60 }), pin('c', 'NO.03', { x: 80, y: 20 })], deletedIds: [], deletedAt: {} },
    ndt: {
        items: [{ id: 'ndt_1', no: 'NO.01', category: '강도', targetX: 5, targetY: 5, boxX: 8, boxY: 8, strengthReadings: [30], avgValue: 30, memo: '', updatedAt: 500 }], deletedIds: [], deletedAt: {},
        displacementGroups: [{ id: 'ndtg_1', groupNo: 'NO.01', boxX: 3, boxY: 4, points: [{ id: 'p1', x: 1, y: 2, level: 10 }], memo: '', updatedAt: 500 }]
    },
    buildingId: 'B'
};
const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
let runs = 0;

/** acts: 기기마다 하나 — 모두 같은 출발점에서 오프라인으로 작업한 뒤, 가능한 모든 순서로 올린다 */
async function scenario(name, acts, check, opts) {
    const o = opts || {};
    for (const restart of [false, true]) {
        for (const order of perms(acts.map((_, i) => i))) {
            const srv = { pack: clone(o.start || START) };
            const ds = acts.map((_, i) => device('기기' + (i + 1), srv.pack));
            for (let i = 0; i < acts.length; i++) { await acts[i](ds[i]); if (restart) ds[i].restart(); }
            for (let round = 0; round < 3; round++) order.forEach((i) => ds[i].at(9000 + round * 100 + i).sync(srv));
            const label = `${name} (순서 ${order.map((i) => i + 1).join('→')}${restart ? ', 앱 껐다 켬' : ''})`;
            const view = (p) => JSON.stringify(p.markings.items.map((d) => [d.id, d.no, d.x, d.y, d.crackWidth, d.cause, d.remark]).sort())
                + JSON.stringify(p.ndt.items.map((d) => [d.id, d.no, d.boxX, d.avgValue, d.memo]).sort()) + JSON.stringify(p.ndt.displacementGroups.map((g) => [g.id, g.boxX, g.points]));
            ds.forEach((d) => assert.strictEqual(view(d.pack()), view(srv.pack), label + ': ' + d.name + '와 서버가 다름'));
            const by = (id) => srv.pack.markings.items.find((d) => d.id === id);
            check({ by, pins: srv.pack.markings.items, ndt: srv.pack.ndt.items[0], grp: srv.pack.ndt.displacementGroups[0], label });
            runs++;
        }
    }
}
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.05, `${m}: ${a} ≠ ${b}`);
const uniqueNos = (r) => assert.strictEqual(new Set(r.pins.map((p) => p.no)).size, r.pins.length, r.label + ': 번호 겹침 ' + r.pins.map((p) => p.id + '=' + p.no));
const T1 = { a: 2, b: 0, c: 0, d: 2, e: 100, f: 50, scale: 2, angleDeg: 0 };
const T2 = { a: 0.5, b: 0.1, c: -0.1, d: 0.5, e: 7, f: 9, scale: 0.5, angleDeg: 11 };
const tp = (T, x, y) => [T.a * x + T.c * y + T.e, T.b * x + T.d * y + T.f];

{   // 층 묶음 지문: 글자 수가 같은 한 글자 차이도 반드시 다르게
    const fp = new Function(extractFunction(app, 'function fingerprintBulkString(') + '; return fingerprintBulkString;')();
    const base = JSON.stringify(Array.from({ length: 3000 }, (_, i) => ({ id: 'p' + i, crackWidth: '0.2' })));
    const ids = new Set([fp(base)]);
    for (let i = 0; i < 500; i++) { const at = Math.floor(i * base.length / 500); ids.add(fp(base.slice(0, at) + '#' + base.slice(at + 1))); }
    assert.strictEqual(ids.size, 501, '한 글자만 바뀐 층을 같은 것으로 봄');
}

(async () => {
    await scenario('5대 중 4대가 새 마킹 10개씩', [0, 1, 2, 3].map((i) => (d) => { for (let k = 0; k < 10; k++) d.at(2000 + i).add({ id: `n${i}_${k}`, no: 'NO.' + String(4 + k).padStart(2, '0') }); }),
        (r) => { assert.strictEqual(r.pins.length, 43, r.label); uniqueNos(r); });
    await scenario('같은 마킹 다른 칸', [(d) => d.at(2000).edit('a', { crackWidth: '0.5' }), (d) => d.at(3000).edit('a', { cause: '누수' }), (d) => d.at(2500).edit('a', { remark: '확인' })],
        (r) => { const a = r.by('a'); assert.deepStrictEqual([a.crackWidth, a.cause, a.remark], ['0.5', '누수', '확인'], r.label); });
    await scenario('같은 칸은 나중 값', [(d) => d.at(2000).edit('a', { crackWidth: '0.5' }), (d) => d.at(3000).edit('a', { crackWidth: '0.7' })], (r) => assert.strictEqual(r.by('a').crackWidth, '0.7', r.label));
    await scenario('삭제 + 오프라인 내용 수정 → 살림', [(d) => d.at(4000).del('a'), (d) => d.at(3000).edit('a', { crackWidth: '0.5' })], (r) => assert.strictEqual(r.by('a') && r.by('a').crackWidth, '0.5', r.label));
    await scenario('삭제 + 위치만 이동 → 삭제', [(d) => d.at(2000).del('a'), (d) => d.at(3000).move('a', 99, 99)], (r) => assert.ok(!r.by('a'), r.label));

    // ---- 번호 ----
    await scenario('번호 변경 + 나중에 내용 수정', [(d) => d.at(2000).renum('a', 'NO.09'), (d) => d.at(3000).edit('a', { crackWidth: '0.5' })],
        (r) => assert.deepStrictEqual([r.by('a').no, r.by('a').crackWidth], ['NO.09', '0.5'], r.label));
    await scenario('번호 변경 + 나중에 위치 이동', [(d) => d.at(2000).renum('a', 'NO.09'), (d) => d.at(3000).move('a', 99, 98)],
        (r) => assert.deepStrictEqual([r.by('a').no, r.by('a').x], ['NO.09', 99], r.label));
    await scenario('번호 변경 + 내용 수정 + 이동 3대', [(d) => d.at(2000).renum('a', 'NO.09'), (d) => d.at(3000).edit('a', { remark: '1' }).at(3100).edit('a', { remark: '2' }), (d) => d.at(4000).move('a', 99, 98)],
        (r) => assert.deepStrictEqual([r.by('a').no, r.by('a').remark, r.by('a').x], ['NO.09', '2', 99], r.label));
    await scenario('01·02 맞바꿈 + 01 내용 수정', [(d) => d.at(2000).renum('a', 'NO.02').renum('b', 'NO.01'), (d) => d.at(3000).edit('a', { crackWidth: '0.5' })],
        (r) => { uniqueNos(r); assert.strictEqual(r.by('a').no, 'NO.02', r.label); });
    await scenario('번호를 04로 변경 + 다른 기기가 새 04', [(d) => d.at(2000).renum('a', 'NO.04'), (d) => d.at(3000).add({ id: 'n', no: 'NO.04' })], (r) => { uniqueNos(r); assert.strictEqual(r.pins.length, 4); });
    await scenario('두 기기가 다른 마킹을 같은 번호로', [(d) => d.at(2000).renum('a', 'NO.09'), (d) => d.at(3000).renum('b', 'NO.09')], uniqueNos);
    await scenario('시각을 안 찍고 번호만 바꾼 코드가 있어도', [(d) => { const p = d.at(2000).pin('a'); p.no = 'NO.09'; p.updatedAt = 2000; }, (d) => d.at(1500).edit('a', { remark: 'x' })], (r) => assert.strictEqual(r.by('a').no, 'NO.09', r.label));
    await scenario('내용 수정 + 다른 기기가 나중에 번호만 변경 → 내용 유지', [(d) => d.at(2000).edit('a', { crackWidth: '0.5' }), (d) => d.at(3000).renum('a', 'NO.09')],
        (r) => assert.deepStrictEqual([r.by('a').no, r.by('a').crackWidth], ['NO.09', '0.5'], r.label));
    await scenario('삭제 + 다른 기기가 번호만 변경 → 삭제 유지', [(d) => d.at(2000).del('a'), (d) => d.at(3000).renum('a', 'NO.09')], (r) => assert.ok(!r.by('a'), r.label));
    const grouped = clone(START);
    grouped.markings.items.forEach((d) => { d.groupId = d.id; d.groupNo = d.no; });
    await scenario('묶음 마킹 번호 변경 + 내용 수정', [(d) => d.at(2000).renum('a', 'NO.09'), (d) => d.at(3000).edit('a', { remark: 'x' })],
        (r) => assert.deepStrictEqual([r.by('a').no, r.by('a').groupNo], ['NO.09', 'NO.09'], r.label), { start: grouped });
    {   // 일부러 같은 번호를 준 것은 건드리지 않는다
        const srv = { pack: clone(START) }; const A = device('A', srv.pack);
        A.at(2000).renum('a', 'NO.02').at(9000).sync(srv);
        assert.deepStrictEqual(srv.pack.markings.items.map((d) => d.no), ['NO.02', 'NO.02', 'NO.03'], '혼자 일부러 준 같은 번호');
    }

    // ---- 비파괴 ----
    await scenario('비파괴 측정값 + 메모 + 이동', [(d) => d.at(2000).ndtEdit('ndt_1', { strengthReadings: [44], avgValue: 44 }), (d) => d.at(3000).ndtEdit('ndt_1', { memo: '메모' }), (d) => d.at(2500).ndtEdit('ndt_1', { boxX: 77 })],
        (r) => assert.deepStrictEqual([r.ndt.avgValue, r.ndt.strengthReadings[0], r.ndt.memo, r.ndt.boxX], [44, 44, '메모', 77], r.label));
    await scenario('비파괴 측정값은 섞지 않음', [(d) => d.at(2000).ndtEdit('ndt_1', { strengthReadings: [44], avgValue: 44 }), (d) => d.at(3000).ndtEdit('ndt_1', { strengthReadings: [55], avgValue: 55 })],
        (r) => assert.deepStrictEqual([r.ndt.avgValue, r.ndt.strengthReadings[0]], [55, 55], r.label));
    await scenario('비파괴 메모만 고쳐 저장할 때 다시 계산된 날짜 칸·빈 칸은 측정 수정이 아님', [(d) => d.at(2000).ndtEdit('ndt_1', { strengthReadings: [44], avgValue: 44 }), (d) => d.at(3000).ndtEdit('ndt_1', { memo: 'm', strengthAgeDays: 999, carbDepth: null, photoIds: [] })],
        (r) => assert.deepStrictEqual([r.ndt.avgValue, r.ndt.memo], [44, 'm'], r.label));

    {   // 남이 지운 비파괴를 번호만 당긴 기기가 되살리지 않는다 / 측정값을 고친 것은 살린다
        for (const edit of [{ no: 'NO.07' }, { strengthReadings: [99], avgValue: 99 }]) {
            const srv = { pack: clone(START) }; const A = device('A', srv.pack); const B = device('B', srv.pack);
            const r = A.ndt('ndt_1'); A.st.ndtData[K] = []; A.st.deletedNdtIds[K] = ['ndt_1']; A.st.deletedNdtAt[K] = { ndt_1: r.updatedAt };
            B.at(3000).ndtEdit('ndt_1', edit); A.at(9000).sync(srv); B.at(9001).sync(srv); A.at(9002).sync(srv);
            assert.strictEqual(srv.pack.ndt.items.length, edit.no ? 0 : 1, '비파괴 삭제 대 ' + JSON.stringify(edit));
        }
    }

    // ---- 도면 교체 후 마킹 맞추기 ----
    const aligned = (r, id, x, y, T) => { const [ex, ey] = tp(T, x, y); near(r.by(id).x, ex, r.label + ' ' + id + '.x'); near(r.by(id).y, ey, r.label + ' ' + id + '.y'); };
    await scenario('맞추기 + 나중에 옛 도면에서 이동·새 마킹', [(d) => d.at(2000).align(T1), (d) => d.at(3000).move('a', 15, 16).add({ id: 'n', no: 'NO.04', x: 30, y: 40 }).ndtEdit('ndt_1', { boxX: 9 })],
        (r) => { aligned(r, 'a', 15, 16, T1); aligned(r, 'b', 50, 60, T1); aligned(r, 'n', 30, 40, T1); near(r.ndt.boxX, 118, r.label); near(r.ndt.targetX, 110, r.label); near(r.grp.points[0].x, 102, r.label); });
    await scenario('맞추기 전에 다른 기기가 옮긴 것도 살림', [(d) => d.at(3000).align(T1), (d) => d.at(2000).move('a', 15, 16)], (r) => aligned(r, 'a', 15, 16, T1));
    await scenario('맞추기 + 내용 수정 + 번호 변경', [(d) => d.at(2000).align(T1), (d) => d.at(3000).edit('a', { remark: 'x' }), (d) => d.at(2500).renum('a', 'NO.09')],
        (r) => { aligned(r, 'a', 10, 10, T1); assert.deepStrictEqual([r.by('a').remark, r.by('a').no], ['x', 'NO.09'], r.label); });
    await scenario('맞추기 + 다른 기기가 삭제', [(d) => d.at(3000).align(T1), (d) => d.at(2000).del('a')], (r) => { assert.ok(!r.by('a'), r.label); aligned(r, 'b', 50, 60, T1); });
    await scenario('두 기기가 따로 맞춤 → 나중에 맞춘 것 한 번만', [(d) => d.at(2000).align(T1), (d) => d.at(3000).align(T2), (d) => d.at(2500).move('a', 15, 16)],
        (r) => { aligned(r, 'a', 15, 16, T2); aligned(r, 'b', 50, 60, T2); });
    await scenario('두 번 이어 맞춤', [async (d) => { await d.at(2000).align(T1); await d.at(2100).align(T2); }, (d) => d.at(3000).add({ id: 'n', no: 'NO.04', x: 30, y: 40 })],
        (r) => { const [x, y] = tp(T1, 30, 40); aligned(r, 'n', x, y, T2); });
    await scenario('맞추기를 되돌림', [async (d) => {
        const before = clone(d.st.defects[K]);
        await d.at(2000).align(T1);
        const after = clone(d.st.defects[K]);
        d.at(2100).st.defects[K] = vm.runInContext('(' + JSON.stringify(before) + ')', d.ctx);
        d.ctx.reconcileDefectHistoryJump(K, vm.runInContext('(' + JSON.stringify(after) + ')', d.ctx), d.st.defects[K]);
    }, (d) => d.at(3000).add({ id: 'n', no: 'NO.04', x: 30, y: 40 })], (r) => { near(r.by('a').x, 10, r.label); near(r.by('n').x, 30, r.label); });
    {   // 이미 맞춰진 좌표인데 기록만 없는 기기(업데이트 직전에 받은 경우) — 두 번 옮기지 않는다
        const srv = { pack: clone(START) }; const A = device('A', srv.pack); await A.at(2000).align(T1); A.at(2100).sync(srv);
        const old = clone(srv.pack); delete old.alignLog;
        const B = device('B', old); B.at(3000).move('b', 400, 400).at(9000).sync(srv); A.at(9100).sync(srv);
        const a = srv.pack.markings.items.find((d) => d.id === 'a'); const b = srv.pack.markings.items.find((d) => d.id === 'b');
        near(a.x, 120, '기록 없는 기기 a'); near(b.x, 400, '기록 없는 기기 b');
    }

    {   // 중간에 기록이 빠진 사본이 올라와도(옛 버전 기기) 결함이 이미 맞춰져 있으면 비파괴를 또 옮기지 않는다
        const srv = { pack: clone(START) }; const A = device('A', srv.pack); await A.at(2000).align(T1); A.at(2100).sync(srv);
        delete srv.pack.alignLog; const n = srv.pack.ndt.items[0]; Object.assign(n, { boxX: 300, boxY: 300, targetX: 310, targetY: 310, updatedAt: 2200 }); srv.pack.ndt.displacementGroups = [];
        device('C', srv.pack).at(2400).sync(srv); A.at(2500).sync(srv);
        near(srv.pack.ndt.items[0].boxX, 300, '비파괴가 두 번 옮겨짐');
        near(srv.pack.markings.items.find((d) => d.id === 'a').x, 120, '결함이 두 번 옮겨짐');
    }
    await scenario('맞추기 전 백업으로 되살림', [async (d) => {
        const snap = clone({ defects: d.st.defects[K], ndtData: d.st.ndtData[K], ndtDisplacementGroups: d.st.ndtDisplacementGroups[K] });
        await d.at(2000).align(T1); d.at(2100);
        snap.defects.forEach((x) => { x.updatedAt = x.contentUpdatedAt = x.positionUpdatedAt = 2100; delete x.noAt; delete x.noAtVal; });
        snap.ndtData.concat(snap.ndtDisplacementGroups).forEach((x) => { x.updatedAt = 2100; delete x.brAt; });
        d.ctx.writeBulkFloorSlice(K, vm.runInContext('(' + JSON.stringify(snap) + ')', d.ctx));
    }, (d) => d.at(3000).add({ id: 'n', no: 'NO.04', x: 30, y: 40 }).ndtEdit('ndt_1', { boxX: 9 })],
    (r) => { near(r.by('a').x, 10, r.label); near(r.by('n').x, 30, r.label); near(r.ndt.boxX, 9, r.label); near(r.grp.boxX, 3, r.label); });

    // ---- 무작위: 작업·올리기·껐다 켜기를 마구 섞어도 끝에는 모두 같고 아무것도 안 빠진다 ----
    let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    for (let g = 0; g < 60; g++) {
        const srv = { pack: clone(START) }; const ds = [0, 1, 2, 3].map((i) => device('기기' + i, srv.pack));
        let t = 2000; const made = new Set(['a', 'b', 'c']); const deleted = new Set(); const lastWidth = {};
        for (let s = 0; s < 60; s++) {
            const d = ds[rnd(4)]; d.at(t += 10); const list = d.st.defects[K]; const p = list[rnd(Math.max(1, list.length))]; const op = rnd(9);
            if (op === 0 || !p) { const id = `g${g}_${s}`; const max = Math.max(0, ...list.map((x) => parseInt(x.no.slice(3), 10))); d.add({ id, no: 'NO.' + String(max + 1).padStart(2, '0') }); made.add(id); }
            else if (op <= 2) { d.edit(p.id, { crackWidth: String(t) }); lastWidth[p.id] = String(t); }
            else if (op === 3) d.move(p.id, rnd(500), rnd(500));
            else if (op === 4 && list.length > 1) { const q = list.find((x) => x !== p); const n = p.no; d.renum(p.id, q.no); d.renum(q.id, n); }
            else if (op === 5) { d.del(p.id); deleted.add(p.id); }
            else if (op === 6 && s % 7 === 0) await d.align(rnd(2) ? T1 : T2);
            else if (op === 7) d.restart();
            else d.sync(srv);
        }
        for (let r = 0; r < 3; r++) ds.forEach((d) => d.at(t += 10).sync(srv));
        const v = (p) => JSON.stringify(p.markings.items.map((d) => [d.id, d.no, d.x, d.y, d.crackWidth]).sort());
        ds.forEach((d) => assert.strictEqual(v(d.pack()), v(srv.pack), `무작위 ${g}: ${d.name}와 서버가 다름`));
        const left = new Map(srv.pack.markings.items.map((d) => [d.id, d]));
        made.forEach((id) => { if (!deleted.has(id)) assert.ok(left.has(id), `무작위 ${g}: 안 지운 마킹 ${id}가 사라짐`); });
        left.forEach((d, id) => { if (lastWidth[id] && !deleted.has(id)) assert.strictEqual(d.crackWidth, lastWidth[id], `무작위 ${g}: ${id} 마지막 균열 폭`); });
        const nos = srv.pack.markings.items.map((d) => d.no);
        assert.strictEqual(new Set(nos).size, nos.length, `무작위 ${g}: 번호 겹침 ${nos}`);
        runs++;
    }
    console.log(`test-multi-device-sync: ok (${runs}가지 경우)`);
})().catch((e) => { console.error(e); process.exit(1); });
