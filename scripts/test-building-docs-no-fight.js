#!/usr/bin/env node
'use strict';
/**
 * 2026-12-17 설치판에서 건물 하나를 새로 올렸더니 올리기·받기가 전부 막힌 일(SERVER_READ_FOR_WRITE: Failed to get document from server).
 *  ① 건물 지문이 칸 순서까지 따져, 내용이 같은 건물도 기기마다 「바뀜」 → 건물 하나 고칠 때마다 회사 건물 164개를 다시 씀
 *  ② 고친 시각이 같은데 값이 다른 칸·범례 자리는 기기마다 제 값을 남겨, 두 기기가 번갈아 끝없이 덮어씀
 *  ③ 스트림 연결은 받은 글자를 쌓아 두고 소식마다 통째로 복사 → 화면이 몇 분씩 멈추고 서버 읽기가 시간 초과
 * 실제 모듈(writeSplit·createBaseline)과 실제 병합(building-meta-merge·legend-layout)으로 기기 두 대를 흉내 낸다.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const B = require('../js/core/building-docs.js');
const M = require('../js/core/building-meta-merge.js');
const L = require('../js/core/legend-layout.js');
const ROOT = path.join(__dirname, '..');
const DEL = { __delete: true };
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const reversed = (v) => (Array.isArray(v) ? v.map(reversed) : (isObj(v) ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, reversed(v[k])])) : v));

/** 서버 흉내 — Firestore처럼 merge:true는 안쪽 칸까지 합치고, 받을 때 칸 순서는 이름순 */
function makeServer() {
    const docs = new Map(); const writes = [];
    const deep = (d, s) => Object.keys(s).forEach((k) => { if (s[k] === DEL) delete d[k]; else if (isObj(s[k])) { if (!isObj(d[k])) d[k] = {}; deep(d[k], s[k]); } else if (s[k] !== undefined) d[k] = clone(s[k]); });
    const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : (isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v));
    const ref = (p) => ({
        collection: (c) => ({ doc: (id) => ref(p + '/' + c + '/' + id) }),
        get: async () => ({ exists: docs.has(p), data: () => sorted(clone(docs.get(p))) }),
        set: async (d) => { const n = clone(docs.get(p)) || {}; deep(n, d); docs.set(p, n); writes.push(p.split('/').pop()); },
        update: async () => {}, delete: async () => { docs.delete(p); }
    });
    return { root: ref('safety_app/c'), docs, writes, buildings: () => [...docs].filter(([k]) => /buildingMeta\/[^/]+$/.test(k)).map(([k, d]) => [k.split('/').pop(), sorted(clone(d))]) };
}
function makeStorage() { const m = {}; return { m, getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; }

/** 앱의 받기·합치기·올리기를 줄인 기기 */
function makeDevice(server, buildings) {
    const dev = { buildings: clone(buildings), storage: makeStorage(), docs: {} };
    const merge = (remote, local) => {
        if (!local) return clone(remote);
        const merged = clone(remote);
        M.overlay(merged, local, remote);
        L.overlayOnMerged(merged, local);
        // 전경사진: 합집합, 순서는 이 기기 것 먼저(app mergeOverviewPhotoLists)
        const ids = new Set(); const ov = [];
        (local.overviewPhotos || []).concat(remote.overviewPhotos || []).forEach((p) => { if (!ids.has(p.id)) { ids.add(p.id); ov.push(p); } });
        if (ov.length) merged.overviewPhotos = ov;
        return merged;
    };
    const strip = (b) => { const { _pendingCloudSync, _metaFieldHash, ...rest } = b; return rest; };
    dev.restart = () => { dev.docs = {}; dev.baseline = B.createBaseline({ storage: dev.storage, storageKey: () => 'k' }); };
    dev.restart();
    dev.pull = async () => {
        const col = server.root.collection(B.COLLECTION);
        for (const [id, d] of server.buildings()) dev.docs[id] = await B.resolveDoc(col, id, d, { chunkCache: {} });
        const view = B.expandView({ rootSplit: { v: 1 } }, dev.docs);
        const remoteIds = new Set(view.buildings.map((b) => b.id));
        dev.buildings = dev.buildings.filter((b) => !remoteIds.has(b.id)).concat(view.buildings.map((r) => merge(r, dev.buildings.find((b) => b.id === r.id))));
    };
    dev.sync = async () => {
        await dev.pull();
        const before = server.writes.length;
        const pending = new Set(dev.buildings.filter((b) => b._pendingCloudSync).map((b) => b.id));
        await B.writeSplit(server.root, { buildings: clone(dev.buildings.map(strip)) }, [], {}, {
            docs: dev.docs, chunkCache: {}, del: () => DEL, fieldPath: (a, b) => [a, b], baseline: dev.baseline, isPending: (id) => pending.has(id),
            mergeFresh: (sb, id) => { const i = dev.buildings.findIndex((b) => b.id === id); dev.buildings[i] = merge(sb, dev.buildings[i]); return clone(strip(dev.buildings[i])); }
        });
        dev.buildings.forEach((b) => { delete b._pendingCloudSync; });
        return server.writes.slice(before);
    };
    dev.get = (id) => dev.buildings.find((b) => b.id === id);
    return dev;
}
const N = 40;
const bld = (i) => ({ id: 'b' + i, name: '건물 ' + i, siteName: '농산물센터 ' + i, notes: '', metaUpdatedAt: 1000 + i, metaFieldAt: { siteName: 900, name: 900, notes: 900 },
    roundDates: { '2026년_하반기': { date: '2026-12-18', at: 5 } }, floorsList: [{ floorCode: '1F', floorLabel: '1층' }],
    locationMapLegendBox: { x: 200, y: 180, nx: 0.05, ny: 0.06, locked: true }, overviewPhotos: [{ id: 'p' + i, caption: '' }] });

(async () => {
    // 칸 순서만 다르면 같은 지문, 값이 다르면 다른 지문
    assert.strictEqual(B.hashOf(bld(1)), B.hashOf(reversed(bld(1))), '칸 순서는 상관없음');
    assert.notStrictEqual(B.hashOf(bld(1)), B.hashOf(Object.assign(bld(1), { notes: 'x' })));
    assert.strictEqual(B.hashOf(bld(1)), B.hashOf(Object.assign(bld(1), { _drawingEpoch: { '1F': 3 }, gone: undefined })), '기기 안에서만 쓰는 칸·빈 값은 뺌');
    assert.notStrictEqual(B.hashOf({ a: [1, 2] }), B.hashOf({ a: [2, 1] }), '목록 순서는 내용');

    // 사고 때 서버 모습: 옛 방식 지문(h)·내용은 같음 → 업데이트 뒤 첫 동기화에서 하나도 다시 쓰지 않는다
    const server = makeServer();
    for (let i = 0; i < N; i++) await server.root.collection(B.COLLECTION).doc('b' + i).set({ v: 1, at: 1000 + i, h: '1f2:p7hwtu', b: bld(i), deleted: false, settings: { floorGridLines: {} } });
    server.writes.length = 0;
    const listA = Array.from({ length: N }, (_, i) => bld(i));
    const listB = listA.map((b, i) => { const r = reversed(clone(b)); r.locationMapLegendBox.nx = 0.3 + i / 1000; return r; });
    // 두 기기에서 옛날부터 갈라져 있던 값(고친 시각은 똑같음) — 실제: 「농산물」/「농상물」
    listB[7].siteName = '농상물센터 7';
    const A = makeDevice(server, listA); const C = makeDevice(server, listB);
    assert.deepStrictEqual(await A.sync(), [], '내용이 같으면 안 씀');
    const firstC = await C.sync();
    assert.deepStrictEqual(firstC, ['b7'], '범례 자리만 다른 건물은 안 쓰고, 갈라진 건물만 한 번');
    for (let r = 0; r < 4; r++) {
        assert.deepStrictEqual(await A.sync(), [], 'A가 되덮지 않음 ' + r);
        assert.deepStrictEqual(await C.sync(), [], 'C가 되덮지 않음 ' + r);
    }

    // 새 건물 하나 → 그 건물만
    const neu = bld(100); A.buildings.push(Object.assign(neu, { _pendingCloudSync: true }));
    assert.deepStrictEqual(await A.sync(), ['b100'], '새 건물 하나만');
    assert.deepStrictEqual(await C.sync(), [], '받은 기기는 쓰지 않음');
    assert.ok(C.get('b100'), '다른 기기가 받음');

    // 고침 표시를 안 남기는 수정(전경사진 추가)도 올라간다 — 앱을 껐다 켜도
    C.get('b3').overviewPhotos.push({ id: 'new', caption: '정면' });
    C.restart();
    assert.deepStrictEqual(await C.sync(), ['b3'], '전경사진 추가');
    assert.deepStrictEqual(await A.sync(), []);
    assert.ok(A.get('b3').overviewPhotos.some((p) => p.id === 'new'), '다른 기기가 받음');
    // 범례를 실제로 옮기면 올라간다. 받은 기기는 제 자리를 남기되 되덮지 않는다
    A.get('b5').locationMapLegendBox.nx = 0.77;
    assert.deepStrictEqual(await A.sync(), ['b5'], '범례 옮김');
    assert.deepStrictEqual(await C.sync(), []);
    assert.deepStrictEqual(await A.sync(), []);
    assert.strictEqual(server.docs.get('safety_app/c/buildingMeta/b5').b.locationMapLegendBox.nx, 0.77);
    // 이름을 고치면(시각이 새로 찍힘) 갈라져 있던 값이 모든 기기에서 하나로
    const fix = A.get('b7'); M.stampChangedFields(fix, 1, true); fix.siteName = '농산물센터 7(본관)'; M.markDirty(fix, 999999);
    assert.deepStrictEqual(await A.sync(), ['b7']);
    assert.deepStrictEqual(await C.sync(), []);
    assert.strictEqual(C.get('b7').siteName, '농산물센터 7(본관)');
    // 두 기기가 같은 건물의 다른 칸을 고치면 둘 다 남는다
    M.markDirty(Object.assign(A.get('b9'), { notes: 'A 메모' }), 1000001);
    await C.pull(); M.markDirty(Object.assign(C.get('b9'), { name: 'C 이름' }), 1000002);
    await A.sync(); await C.sync(); await A.sync();
    [A, C].forEach((d) => { assert.strictEqual(d.get('b9').notes, 'A 메모'); assert.strictEqual(d.get('b9').name, 'C 이름'); });

    // 서버 문서 객체를 화면 쪽이 그대로 물고 있다가 고쳐도(같은 객체) 「서버와 같음」으로 보지 않는다
    {
        const s = makeServer(); const one = bld(1);
        await s.root.collection(B.COLLECTION).doc('b1').set({ v: 1, at: 1, h: 'old', b: one, deleted: false });
        const d = await B.resolveDoc(s.root.collection(B.COLLECTION), 'b1', s.buildings()[0][1], {});
        const live = d.b; live.floorsList.push({ floorCode: '2F', floorLabel: '2층' });
        const base = B.createBaseline({ storage: makeStorage(), storageKey: () => 'k' });
        assert.strictEqual(B.planBuildingWrites([live], [], { b1: d }, { baseline: base, isPending: () => false }).length, 1, '고친 건물은 올림');
    }
    // 기억은 줄여서 저장·복원되고, 없어진 건물은 빠진다. 저장 공간이 없어도 멈추지 않는다
    {
        const st = makeStorage(); const b1 = B.createBaseline({ storage: st, storageKey: () => 'k' });
        b1.set('x', B.fieldSigs(bld(1))); b1.set('y', B.fieldSigs({ id: 'y', only: 1 })); b1.flush(['x', 'y']);
        const b2 = B.createBaseline({ storage: st, storageKey: () => 'k' });
        assert.deepStrictEqual(b2.get('x'), B.fieldSigs(bld(1))); assert.deepStrictEqual(b2.get('y'), B.fieldSigs({ id: 'y', only: 1 }));
        b2.flush(['x']); assert.strictEqual(B.createBaseline({ storage: st, storageKey: () => 'k' }).get('y'), null);
        const full = B.createBaseline({ storage: { getItem: () => '{깨짐', setItem: () => { throw new Error('Quota'); } }, storageKey: () => 'k' });
        full.set('x', { a: '1' }); full.flush(); assert.deepStrictEqual(full.get('x'), { a: '1' });
    }
    // 도면이 뜨기 전(1×1)에는 범례 비율을 재지 않고, 이미 깨진 비율은 쓰지 않는다
    assert.strictEqual(L.stampNormalized({ x: 211.5, y: 181, nx: 0.05, ny: 0.06 }, 1, 1).nx, 0.05);
    assert.deepStrictEqual(L.resolveOrigin({ x: 211.5, y: 181, nx: 211.5, ny: 181 }, 4000, 2800, 0), { x: 211.5, y: 181 });

    // 앱 연결
    const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    assert.ok(/baseline: buildingSyncBaseline\(\),\s*isPending: \(id\) => pendingIds\.has\(id\),/.test(app), '이 기기에서 고친 건물만');
    assert.ok(/db\.settings\(\{ ignoreUndefinedProperties: true, experimentalForceLongPolling: true \}\);/.test(app), '롱 폴링 고정');
    assert.ok(!/experimentalAutoDetectLongPolling/.test(app), '스트림(자동 감지)으로 되돌리지 않음');
    console.log('test-building-docs-no-fight: ok');
})().catch((e) => { console.error(e); process.exit(1); });
