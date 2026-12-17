'use strict';
// 2026-10-16 층 동기화 덮어쓰기 방지: 상태 가리기·버전 재확인·사라짐 감지 + 실제 병합(sync-merge)과 함께
const assert = require('assert');
const path = require('path');
const G = require(path.join(__dirname, '..', 'js', 'core', 'floor-sync-guard.js'));
const SM = require(path.join(__dirname, '..', 'js', 'core', 'sync-merge.js'));

(async () => {
    // 1) 문서 상태
    assert.strictEqual(G.classifyFloorSnap(false, null), 'missing');
    assert.strictEqual(G.classifyFloorSnap(true, { chunkStatus: 'uploading' }), 'busy');
    assert.strictEqual(G.classifyFloorSnap(true, { chunkStatus: 'failed' }), 'busy');
    assert.strictEqual(G.classifyFloorSnap(true, { chunkStatus: 'ready' }), 'ready');
    assert.strictEqual(G.classifyFloorSnap(true, { dataUrl: 'x' }), 'ready');
    assert.strictEqual(G.revOf({}), 0);                 // 옛 문서 호환
    assert.strictEqual(G.revOf({ syncRev: 7 }), 7);

    // 2) 실데이터에 가까운 병합: 오프라인 기기(A)가 B1/B2를 들고 있고, 그동안 다른 기기가 B3 추가·B2 수정·B4 삭제
    const T0 = 1760500000000;
    const serverItems = [
        { id: 'B1', no: 'NO.01', defectType: '균열', updatedAt: T0, contentUpdatedAt: T0 },
        { id: 'B2', no: 'NO.02', defectType: '누수', size: '0.3x2.0', updatedAt: T0 + 5000, contentUpdatedAt: T0 + 5000 },
        { id: 'B3', no: 'NO.03', defectType: '백태', updatedAt: T0 + 6000, contentUpdatedAt: T0 + 6000 }
    ];
    const serverDeleted = ['B4'];
    const serverDeletedAt = { B4: T0 + 100 };
    const localItems = [
        { id: 'B1', no: 'NO.01', defectType: '균열', size: '0.2x1.0', updatedAt: T0 + 9000, contentUpdatedAt: T0 + 9000 }, // 오프라인 수정
        { id: 'B2', no: 'NO.02', defectType: '누수', updatedAt: T0, contentUpdatedAt: T0 },
        { id: 'B4', no: 'NO.04', defectType: '파손', updatedAt: T0, contentUpdatedAt: T0 },   // 서버에서 지워진 것
        { id: 'A9', no: 'NO.05', defectType: '균열', updatedAt: T0 + 9500, contentUpdatedAt: T0 + 9500 } // 오프라인 신규
    ];
    const K = 'b1_1F';
    const m = SM.mergeDefectsMaps({ [K]: serverItems }, { [K]: localItems }, { [K]: serverDeleted }, {}, { [K]: serverDeletedAt }, {});
    const ids = m.defects[K].map((d) => d.id).sort();
    assert.deepStrictEqual(ids, ['A9', 'B1', 'B2', 'B3']);          // B3(남의 추가) 유지, B4(서버 삭제) 안 살아남
    const b1 = m.defects[K].find((d) => d.id === 'B1');
    const b2 = m.defects[K].find((d) => d.id === 'B2');
    assert.strictEqual(b1.size, '0.2x1.0');                            // 내 오프라인 수정(더 나중)
    assert.strictEqual(b2.size, '0.3x2.0');                            // 남의 수정(더 나중) 유지
    assert.deepStrictEqual(G.lostServerIds(serverItems, m.defects[K], m.deletedDefectIds[K]), []);

    // 3) 위험 A 재현: 서버를 못 읽었는데 빈 층으로 보고 합쳤다면 B3가 묘비 없이 사라진다 → 감지됨
    const bad = SM.mergeDefectsMaps({ [K]: [] }, { [K]: localItems }, {}, {}, {}, {});
    assert.deepStrictEqual(G.lostServerIds(serverItems, bad.defects[K], []), ['B3']);

    // 4) 버전 재확인 시나리오(모킹)
    let server = { rev: 3, busy: false };
    let rereads = 0;
    let r = await G.confirmRevBeforeWrite(3, async () => server, async () => { rereads++; return server.rev; }, 3);
    assert.deepStrictEqual(r, { ok: true, rev: 3 }); assert.strictEqual(rereads, 0);
    // 읽은 뒤 다른 기기가 씀 → 한 번 다시 읽고 통과
    server = { rev: 4, busy: false }; rereads = 0;
    r = await G.confirmRevBeforeWrite(3, async () => server, async () => { rereads++; return 4; }, 3);
    assert.deepStrictEqual(r, { ok: true, rev: 4 }); assert.strictEqual(rereads, 1);
    // 계속 바뀜 → 이번엔 안 씀
    let n = 10;
    r = await G.confirmRevBeforeWrite(3, async () => ({ rev: ++n }), async () => n, 3);
    assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'changed-repeatedly');
    // 다른 기기가 쓰는 중(busy) → 기다렸다 다시 읽음, 끝나면 통과
    let calls = 0;
    r = await G.confirmRevBeforeWrite(5, async () => (++calls === 1 ? { rev: 6, busy: true } : { rev: 6, busy: false }), async () => 6, 3);
    assert.deepStrictEqual(r, { ok: true, rev: 6 });
    // 다시 읽기 실패(서버 못 읽음) → 안 씀
    r = await G.confirmRevBeforeWrite(1, async () => ({ rev: 2 }), async () => { throw new Error('offline'); }, 3);
    assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'reread-failed');
    assert.strictEqual(r.error.message, 'offline', '통신 문제인지 가릴 수 있게 원래 오류를 남긴다');
    // 확인 자체 실패 → 안 씀
    r = await G.confirmRevBeforeWrite(1, async () => { throw new Error('net'); }, async () => 1, 3);
    assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'check-failed'); assert.strictEqual(r.error.message, 'net');

    // 2026-10-16 사고: 빈(기본) 상태 기기가 회사 문서를 덮어써 건물 21개 → 예시 1개. 쓰기 직전 서버와 견줘 막는다.
    const srvB = [{ id: 'b1', name: '장성문화예술회관' }, { id: 'b2', name: '영광종합병원' }, { id: 'b3', name: '지운 건물' }];
    const demoOnly = [{ id: 'bldg-cheomdan-hospital', name: '🏢 첨단병원' }];
    assert.deepStrictEqual(G.lostServerBuildings(srvB, demoOnly, ['b3']).map((b) => b.id), ['b1', 'b2'], '예시만 있는 기기는 서버 건물을 지운다 → 막음');
    assert.deepStrictEqual(G.lostServerBuildings(srvB, [{ id: 'b1' }, { id: 'b2' }, { id: 'b9' }], ['b3']), [], '삭제기록 있는 건물·새 건물은 괜찮다');
    assert.deepStrictEqual(G.lostServerBuildings(srvB, [{ id: 'b1' }, { id: 'b2' }], []).map((b) => b.id), ['b3'], '삭제기록 없이 빠지면 막음');
    assert.deepStrictEqual(G.lostServerBuildings(undefined, demoOnly, []), [], '서버가 비었으면 막을 것 없음');
    const appSrc = require('fs').readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
    assert.ok(appSrc.includes("const guardSnap = await docRef.get({ source: 'server' });"), '쓰기 직전 서버에서 다시 읽음');
    // 2026-10-21 멈추는 대신 서버본과 건물 id로 합쳐서 쓴다(오래된 목록이 건물을 지우지 못함)
    assert.ok(/guardApi\.lostServerBuildings\(guardData\.buildings, sanitizedBuildings, mergedDeletedBuildings\)[\s\S]{0,1200}dataToSync\.buildings = sanitizedBuildings\.concat\(keepServer\)[\s\S]{0,4000}await docRef\.set\(dataToSync, \{ merge: true \}\);/.test(appSrc), '빠지면 서버 건물을 합쳐서 씀');
    assert.ok(/const localOnly = filterDeletedBuildings\(\s*\(localBuildings \|\| \[\]\)\.filter\(\(b\) => b\?\.id && !remoteIds\.has\(b\.id\)\),/.test(appSrc), '삭제 기록 없는 로컬 건물은 병합에서 유지');
    // 2026-10-16 추가: 동기화 쓰기 전 서버 기준 문서는 서버에서 온 것만 — 서버 읽기 실패 시 캐시로 넘어가지 않고 이번엔 안 씀
    assert.ok(appSrc.includes("async function fetchCompanyDocSnapForWrite(docRef) {\n        try {\n            return await docRef.get({ source: 'server' });"), '쓰기용 읽기는 서버만');
    assert.ok(/async function serverRootDataForWrite\(docRef\) \{[\s\S]{0,300}?if \(!splitNotReady && _lastRootSnapshotFromServer && /.test(appSrc), '리스너 문서는 서버에서 온 것만');
    assert.strictEqual((appSrc.match(/await serverRootDataForWrite\(docRef\)/g) || []).length, 2, '동기화 두 곳 모두');
    assert.ok(!/serverData = Object\.assign\(\{\}, _lastRootSnapshotData\)/.test(appSrc), '캐시 루트 문서를 그대로 쓰던 옛 코드 없음');
    assert.ok(appSrc.includes('_lastRootSnapshotFromServer = !(doc && doc.metadata && doc.metadata.fromCache);'));
    // 2026-11-06 서버 확인: 다른 기기가 지운 마킹은 「서버에 없음」이 아니다
    {
        const r = G.splitMissingMarkings([{ id: 'a' }, { id: 'b' }, { id: 'c' }, null], new Set(['a']), ['b']);
        assert.deepStrictEqual(r, { missing: ['c'], deletedElsewhere: ['b'] });
        const fk = 'B_1F';
        const m = SM.mergeDefectsMaps(
            { [fk]: [{ id: 'a', updatedAt: 1 }] },
            { [fk]: [{ id: 'a', updatedAt: 1 }, { id: 'b', updatedAt: 1 }] },
            { [fk]: ['b'] }, { [fk]: [] }, { [fk]: { b: 100 } }, { [fk]: {} }
        );
        assert.deepStrictEqual(m.defects[fk].map((d) => d.id), ['a'], '지운 마킹은 이 기기에서도 빠짐');
        assert.ok(appSrc.includes('guard.splitMissingMarkings(local, ids, serverMarkings.deletedIds)'), '서버 확인이 삭제 기록을 본다');
    }
    console.log('test-floor-sync-guard: ok');
})().catch((e) => { console.error(e); process.exit(1); });
