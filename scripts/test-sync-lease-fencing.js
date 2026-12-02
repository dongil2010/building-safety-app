'use strict';
// 2026-12-02 진단 B-4 3단계 — 올리는 도중 잠금을 빼앗기면 남은 층을 쓰지 않는다(펜싱)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
function sliceFn(src, header) {
    const at = src.indexOf(header);
    assert.ok(at >= 0, header + ' 없음');
    const lineStart = src.lastIndexOf('\n', at) + 1;
    const indent = src.slice(lineStart, at);
    const close = '\n' + indent + '}\n';
    return src.slice(at, src.indexOf(close, at) + close.length);
}

// 가짜 Firestore: 잠금 문서 하나
function fakeLeaseDoc(lease, opts) {
    const o = opts || {};
    const doc = {
        data: { syncLease: lease },
        writes: 0,
        get: async () => { if (o.fail) throw new Error('offline'); return { exists: true, data: () => doc.data }; }
    };
    return doc;
}
const ctx = {
    console: { warn() {} },
    bsaSyncNow: () => 1000,
    db: {
        runTransaction: async (fn) => fn({
            get: (ref) => ref.get(),
            set: (ref, v) => { ref.writes++; ref.data = Object.assign({}, ref.data, v); }
        })
    }
};
vm.createContext(ctx);
vm.runInContext(sliceFn(app, 'async function heartbeatCompanySyncLease(') + sliceFn(app, 'async function isSyncLeaseStillMine('), ctx);

(async () => {
    const mine = { token: 'tA' };
    // 아직 내 잠금 → ok, heartbeat 씀
    let d = fakeLeaseDoc({ token: 'tA', heartbeatAt: 1 });
    assert.strictEqual(await ctx.heartbeatCompanySyncLease(d, mine), 'ok');
    assert.strictEqual(d.writes, 1);
    assert.strictEqual(await ctx.isSyncLeaseStillMine(d, mine), true);
    // 다른 기기가 가져감 → lost, 남의 잠금은 건드리지 않음
    d = fakeLeaseDoc({ token: 'tB', heartbeatAt: 1 });
    assert.strictEqual(await ctx.heartbeatCompanySyncLease(d, mine), 'lost');
    assert.strictEqual(d.writes, 0, '남의 잠금에 heartbeat를 쓰면 안 됨');
    assert.strictEqual(await ctx.isSyncLeaseStillMine(d, mine), false);
    // 잠금이 없어짐(풀림) → lost
    d = fakeLeaseDoc(null);
    assert.strictEqual(await ctx.heartbeatCompanySyncLease(d, mine), 'lost');
    assert.strictEqual(await ctx.isSyncLeaseStillMine(d, mine), false);
    // 확인 실패(네트워크) → 막지 않음
    d = fakeLeaseDoc({ token: 'tB' }, { fail: true });
    assert.strictEqual(await ctx.heartbeatCompanySyncLease(d, mine), 'error');
    assert.strictEqual(await ctx.isSyncLeaseStillMine(d, mine), true);

    // ---- 동기화 본체 연결 ----
    const sync = sliceFn(app, 'async function syncStateToFirebase(');
    assert.ok(/const lostLeaseFloorKeys = new Set\(\);/.test(sync));
    assert.ok(/heartbeatCompanySyncLease\(fl\.ref, fl\.info\)\.then\(\(st\) => \{\s*if \(st === 'lost'[^]*?lostLeaseFloorKeys\.add\(key\)/.test(sync), 'heartbeat가 잃은 층을 적음');
    // 층 쓰기 루프: 잠금 확인 → (잃었으면) 올릴 것 표시 남기고 건너뜀 → 그 다음에야 쓰기
    const loopAt = sync.indexOf('if (floorsSkipWrite.has(floorKey) || !floorReadRev.has(floorKey)) continue;');
    assert.ok(loopAt > 0);
    const loop = sync.slice(loopAt, loopAt + 3000);
    const iCheck = loop.indexOf('isSyncLeaseStillMine(myFloorLease.ref, myFloorLease.info)');
    const iLost = loop.indexOf('lostLeaseFloorKeys.has(floorKey)');
    const iDirty = loop.indexOf('markFloorKeyDirty(floorKey);');
    const iWrite = loop.indexOf('await writeFloorSyncBundle(floorBldg, code);');
    assert.ok(iLost > 0 && iCheck > 0 && iDirty > 0 && iWrite > 0, '루프 요소 찾기');
    assert.ok(iLost < iWrite && iCheck < iWrite && iDirty < iWrite, '쓰기 전에 잠금 확인·건너뛰기');

    console.log('test-sync-lease-fencing: ok');
})().catch((e) => { console.error(e); process.exit(1); });
