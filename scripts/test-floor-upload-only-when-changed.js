#!/usr/bin/env node
'use strict';
/**
 * 2026-12-17 「접속만 하면 도면·메모 변경을 올린다」 — 앱을 닫거나 홈으로 나가거나 무엇이든 저장하면 보고 있던 층을 무조건 「올릴 것」으로 찍었다.
 * 서버와 같은 것이 확실한 층만 건너뛰고, 조금이라도 다르거나 모르면 예전처럼 올리는지(빠뜨리지 않는지) 본다.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractFunction } = require('./lib-extract-fn.js');
const G = require('../js/core/floor-sync-guard.js');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const clone = (x) => JSON.parse(JSON.stringify(x));

const PACK = {
    markings: { items: [{ id: 'd1', no: 'NO.01', x: 10, y: 20, width: '0.3', photoIds: ['p1'], photoUrls: ['https://s/p1'] }, { id: 'd2', no: 'NO.02', x: 1, y: 2 }], deletedIds: ['x2', 'x1'], deletedAt: { x1: 1, x2: 2 } },
    photos: { urlsById: { p1: 'https://s/p1' } },
    ndt: { items: [{ id: 'n1', no: '1', crackGaugeLog: { a: 1, hasPrevPhoto: true } }], deletedIds: [], deletedAt: {}, displacementGroups: [], customDrawing: null },
    buildingId: 'B', drawing: { rasterUrl: 'https://s/r', pdfUrl: '', tiers: { 4000: 'https://s/t' } }, alignLog: [],
    memos: { items: [{ id: 'm1', x: 1, y: 1, text: '메모' }], deletedIds: [], deletedAt: {} },
    sketches: { items: [], deletedIds: [], deletedAt: {} }, guideShapes: { items: [], deletedIds: [], deletedAt: {} },
    structMembers: { items: [], deletedIds: [], deletedAt: {}, overlay: null }
};

// 1) 지문: 내용이 아닌 차이는 무시, 내용 차이는 하나라도 잡는다
const sig = G.floorPackSig(PACK);
const same = (f) => { const p = clone(PACK); f(p); return G.floorPackSig(p) === sig; };
assert.ok(same(() => {}), '저장했다 다시 읽은 것');
assert.ok(same((p) => { p.markings.deletedIds.reverse(); }), '삭제 기록 순서');
assert.ok(same((p) => { const d = p.markings.items[0]; p.markings.items[0] = { width: d.width, y: d.y, x: d.x, no: d.no, id: d.id, photoIds: d.photoIds }; }), '칸 순서·사진 주소');
assert.ok(same((p) => { delete p.sketches; delete p.guideShapes; delete p.structMembers; p.markings.items[1].memo = ''; }), '빈 칸과 없는 칸');
assert.ok(same((p) => { p.ndt.items[0].crackGaugeLog.hasPrevPhoto = false; }), '게이지 사진을 아직 안 불러온 것');
assert.ok(same((p) => { p.drawing.rasterUrl = ''; }), '도면 주소는 도면 올리기가 따로 챙긴다');
[
    ['폭 한 글자', (p) => { p.markings.items[0].width = '0.5'; }],
    ['마킹 이동', (p) => { p.markings.items[1].x = 2; }],
    ['마킹 추가', (p) => { p.markings.items.push({ id: 'd3' }); }],
    ['마킹 삭제', (p) => { p.markings.items.pop(); p.markings.deletedIds.push('d2'); }],
    ['마킹 순서', (p) => { p.markings.items.reverse(); }],
    ['사진 추가', (p) => { p.markings.items[1].photoIds = ['p9']; }],
    ['비파괴', (p) => { p.ndt.items[0].no = '2'; }],
    ['비파괴 전용 도면', (p) => { p.ndt.customDrawing = { id: 'i', at: 1 }; }],
    ['주석', (p) => { p.memos.items[0].text = '메모2'; }],
    ['손글씨', (p) => { p.sketches.items.push({ id: 's1', strokes: [[1, 2]] }); }],
    ['가이드', (p) => { p.guideShapes.items.push({ id: 'g1' }); }],
    ['구조 부재', (p) => { p.structMembers.items.push({ id: 'k1' }); }],
    ['구조도 겹쳐 보기', (p) => { p.structMembers.overlay = { id: 'o' }; }],
    ['마킹 맞추기', (p) => { p.alignLog.push({ id: 'a1' }); }],
    ['꺼짐(false)으로 바꿈', (p) => { p.markings.items[0].show = false; }],
    ['0으로 바꿈', (p) => { p.markings.items[0].count = 0; }]
].forEach(([name, f]) => assert.ok(!same(f), name + ' 은 바뀐 것으로 잡아야 한다'));

// 2) 쓰기 생략: 서버에 없는 것이 이 기기에 하나라도 있으면 쓴다
const proof = G.floorServerProof(clone(PACK));
const on = (f) => { const p = clone(PACK); f(p); return G.packOnServer(p, proof); };
assert.strictEqual(on(() => {}), true);
assert.strictEqual(on((p) => { p.drawing = { rasterUrl: '', pdfUrl: '', tiers: {} }; p.photos.urlsById = {}; }), true, '주소를 아직 안 받은 기기가 서버 주소를 빈 값으로 덮지 않는다');
assert.strictEqual(on((p) => { p.photos.urlsById.p2 = 'https://s/p2'; }), false, '새 사진 주소는 올린다');
assert.strictEqual(on((p) => { p.drawing.tiers[8000] = 'https://s/t8'; }), false, '새 도면 주소는 올린다');
assert.strictEqual(on((p) => { p.drawing.rasterUrl = 'https://s/r2'; }), false, '바뀐 도면 주소');
assert.strictEqual(on((p) => { p.buildingId = 'C'; }), false, '다른 동 묶음');
assert.strictEqual(G.packOnServer(clone(PACK), G.floorServerProof(Object.assign(clone(PACK), { buildingId: undefined }))), false, '동 표시가 없는 옛 문서는 한 번 새로 쓴다');
assert.strictEqual(G.packOnServer(clone(PACK), null), false, '서버 기억이 없으면(없는 문서·옛 방식) 쓴다');

// 3) 기억: 회사별로 나뉘고, 오래된 것부터 버리고, 저장 공간이 차도 멈추지 않는다
const mem = {}; let co = 'a';
const st = G.createSyncedSigs({ storage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = v; } }, storageKey: () => 's_' + co, max: 2 });
st.set('f1', '1'); st.set('f2', '2'); st.set('f1', '1b'); st.set('f3', '3');
assert.deepStrictEqual(JSON.parse(mem.s_a), { f1: '1b', f3: '3' });
co = 'b'; assert.strictEqual(st.get('f1'), ''); co = 'a'; assert.strictEqual(st.get('f1'), '1b');
st.drop('f1'); assert.strictEqual(st.get('f1'), '');
const full = G.createSyncedSigs({ storage: { getItem: () => '망가짐{', setItem: () => { throw new Error('QuotaExceededError'); } } });
full.set('f', '1'); assert.strictEqual(full.get('f'), '1');

// 4) 앱의 실제 함수: 같을 때만 건너뛴다
const FNS = ['markCurrentFloorDirty', 'floorSyncedSigs', 'floorNeedsUpload', 'floorPackSigSafe', 'floorSyncedMark', 'rememberFloorSynced', 'forgetFloorSynced', 'rememberIfSameAsServer', 'finishFloorIfAlreadyOnServer', 'floorCodeFromFloorKey']
    .map((n) => extractFunction(app, 'function ' + n + '(')).join('\n');
function device() {
    const ls = {};
    const ctx = vm.createContext({ console: { warn() {}, info() {} }, localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } } });
    vm.runInContext(`var window = globalThis; window.BSA = {}; var _dirtyFloorKeys = new Set(); var _floorSyncedSigs = null; var _activeLocalStateCompanyId = 'c1';
        var B = { id: 'B' }; var cur = 'B_1F'; var journal = false; var local = null; var path = 'sites/a/floors/1F'; var finished = [];
        var currentInspectionFloorKey = () => cur, floorHasJournalPending = () => journal, findBuildingForFloorKey = (k) => (k.indexOf('B_') === 0 ? B : null),
            buildFloorPack = () => ({ pack: local, items: [], offlineSent: new Map() }), floorBundleHasContent = (p) => p.markings.items.length > 0,
            getFloorScopeRef = () => ({ path }), markFloorKeyDirty = (k) => _dirtyFloorKeys.add(k), syncJournal = () => ({ mark: () => 7 }),
            finishFloorUploaded = (k, d) => { finished.push([k, d.journalSeq]); _dirtyFloorKeys.delete(k); };`, ctx);
    ctx.BSA.floorSyncGuard = G;
    ctx.local = clone(PACK);
    vm.runInContext(FNS, ctx);
    return ctx;
}
let d = device();
assert.strictEqual(d.markCurrentFloorDirty(), true, '처음(모름)에는 올린다');
d = device();
d.rememberIfSameAsServer(d.B, '1F', G.floorServerProof(clone(PACK)));
assert.strictEqual(d.markCurrentFloorDirty(), false, '받은 그대로면 찍지 않는다');
assert.strictEqual(d._dirtyFloorKeys.size, 0);
d.local.memos.items[0].text = '고침';
assert.strictEqual(d.markCurrentFloorDirty(), true, '고치면(일지에 안 적히는 주석도) 찍는다');
d = device(); d.rememberFloorSynced(d.B, '1F', G.floorPackSig(PACK)); d.journal = true;
assert.strictEqual(d.markCurrentFloorDirty(), true, '일지에 남은 변경이 있으면 무조건 올린다');
d = device(); d.rememberFloorSynced(d.B, '1F', G.floorPackSig(PACK)); d.path = 'sites/b/floors/1F';
assert.strictEqual(d.markCurrentFloorDirty(), true, '현장명·회차를 바꿔 서버 칸이 달라지면 새 칸에 올린다');
d = device(); d.rememberFloorSynced(d.B, '1F', G.floorPackSig(PACK));
const lostOnServer = clone(PACK); lostOnServer.markings.items.pop();
d.rememberIfSameAsServer(d.B, '1F', G.floorServerProof(lostOnServer));
assert.strictEqual(d.markCurrentFloorDirty(), true, '서버에서 마킹이 빠져 있으면 다시 올려 채운다');
d = device(); d.rememberFloorSynced(d.B, '1F', G.floorPackSig(PACK)); d.forgetFloorSynced(d.B, '1F');
assert.strictEqual(d.markCurrentFloorDirty(), true, '서버 층 문서가 없어졌으면 올린다');
d = device(); d.local = clone(PACK); d.local.markings.items = [];
assert.strictEqual(d.markCurrentFloorDirty(), false, '받은 적 없는 빈 층은 올릴 것이 없다');
d = device(); d.cur = null;
assert.strictEqual(d.markCurrentFloorDirty(), false);
d = device(); d.buildFloorPack = () => { throw new Error('x'); };
assert.strictEqual(d.markCurrentFloorDirty(), true, '확인에 실패하면 올린다');
d = device(); d._dirtyFloorKeys.add('B_1F');
assert.strictEqual(d.finishFloorIfAlreadyOnServer(d.B, '1F', G.floorServerProof(clone(PACK))), true);
assert.deepStrictEqual(clone(d.finished), [['B_1F', 7]], '서버에 이미 다 있으면 쓰지 않고 끝');
d.local.markings.items[0].width = '9';
assert.strictEqual(d.finishFloorIfAlreadyOnServer(d.B, '1F', G.floorServerProof(clone(PACK))), false);

// 5) 앱을 닫을 때의 저장: 바뀐 것이 있을 때만 예약
const leave = extractFunction(app, 'function saveStateOnLeave(');
function closeApp(mut, o) {
    const opt = o || {};
    const ls = { k: '{"__savedAt":5,"defects":{"a":1}}' }; let clock = 100; let sched = 0;
    const ctx = { _suppressSyncOnSave: !!opt.suppress, _activeLocalStateCompanyId: 'c', window: { state: {} }, getLocalStorageStateKey: () => 'k', localStorage: { getItem: (k) => ls[k] }, Date: { now: () => clock }, Number,
        scheduleSyncToFirebase: () => { sched++; assert.strictEqual(ctx._suppressSyncOnSave, false); } };
    ctx.saveStateToLocalStorage = () => { assert.strictEqual(ctx._suppressSyncOnSave, true); clock++; if (!opt.quota) ls.k = `{"__savedAt":${clock},"defects":${mut}}`; };
    vm.runInNewContext(leave + '\nsaveStateOnLeave();', ctx);
    assert.strictEqual(ctx._suppressSyncOnSave, !!opt.suppress);
    return sched;
}
assert.strictEqual(closeApp('{"a":1}'), 0, '안 고치고 닫으면 올릴 것 없음');
assert.strictEqual(closeApp('{"a":2}'), 1, '고치고 바로 닫으면 올릴 것으로');
assert.strictEqual(closeApp('{"a":2}', { quota: true }), 1, '저장 공간이 차서 못 썼으면 올릴 것으로');
assert.strictEqual(closeApp('{"a":2}', { suppress: true }), 0);
assert.ok(/addEventListener\('pagehide', \(\) => \{\s*try \{\s*if \(typeof flushDefectAutoApply === 'function'\) flushDefectAutoApply\(\);\s*saveStateOnLeave\(\);/.test(app));

// 6) 연결: 홈으로 나가기·동기화 본체
assert.ok(/if \(targetTabId === 'tab-home' && markCurrentFloorDirty\(\) && /.test(app), '홈으로 나갈 때 다를 때만');
assert.ok(/!floorCandidates\.includes\(currentKey\) && floorNeedsUpload\(currentKey\)\) floorCandidates\.unshift\(currentKey\)/.test(app), '보고 있는 층도 다를 때만');
assert.ok(/curB && curF && _dirtyFloorKeys\.has\(/.test(extractFunction(app, 'function pickDirtyFloorsForSyncBatch(')));
// 층을 찍지 않는 저장(건물 정보·설정)도 오프라인·앱 종료 뒤에 이어서 올라간다
const sched = extractFunction(app, 'function scheduleSyncToFirebase(');
assert.ok(sched.indexOf('noteRootSyncPending()') > 0 && sched.indexOf('noteRootSyncPending()') < sched.indexOf('navigator.onLine'), '오프라인이어도 적어 둔다');
const sync = extractFunction(app, 'async function syncStateToFirebase(');
assert.ok(sync.indexOf('clearRootSyncPending(rootSeqAtStart)') > sync.lastIndexOf('docRef.set(dataToSync'), '회사 문서 쓰기가 끝난 뒤에만 지운다');
assert.ok(/if \(hasRootSyncPending\(\)\) \{ scheduleSyncToFirebase\(\{ skipMarkCurrent: true \}\); return; \}/.test(extractFunction(app, 'function reconnectFirestoreSync(')));
const root = vm.createContext({ localStorage: { m: {}, getItem(k) { return this.m[k] || null; }, setItem(k, v) { this.m[k] = v; }, removeItem(k) { delete this.m[k]; } } });
vm.runInContext("var _rootSyncSeq = 0; var _activeLocalStateCompanyId = 'c';" + ['rootSyncPendingKey', 'noteRootSyncPending', 'hasRootSyncPending', 'clearRootSyncPending'].map((n) => extractFunction(app, 'function ' + n + '(')).join('\n'), root);
root.noteRootSyncPending(); const at = root._rootSyncSeq; root.noteRootSyncPending(); root.clearRootSyncPending(at);
assert.strictEqual(root.hasRootSyncPending(), true, '올리는 동안 또 저장했으면 남긴다');
root.clearRootSyncPending(root._rootSyncSeq); assert.strictEqual(root.hasRootSyncPending(), false);

console.log('test-floor-upload-only-when-changed: ok');
