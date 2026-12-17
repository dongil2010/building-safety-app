#!/usr/bin/env node
'use strict';
/**
 * 2026-12-17 「서버 응답 없음(문서/잠금)」 — 서버·인터넷이 멀쩡해도 이 기기 저장소(IndexedDB)가 바쁘면 Firestore의 읽기·잠금이 전부 같이 멈춘다.
 * 예전엔 20초가 지나면 무조건 실패로 치고 연결까지 끊었다 붙여, 진행 중이던 다른 읽기까지 끊었다. 이유를 가려 처리하는지 본다(앱의 실제 코드).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const from = app.indexOf('    const FS_READ_TIMEOUT_MS = 20000;');
const to = app.indexOf('    window.bsaKickFirestoreNetworkIfStuck = ');
assert.ok(from > 0 && to > from);
// 시간만 1/200로 줄인다
const code = app.slice(from, to).replace('= 20000;', '= 100;').replace('= 180000;', '= 900;').replace('FS_PROBE_MS = 5000', 'FS_PROBE_MS = 25')
    .replace('FS_PROBE_MS + 3000', 'FS_PROBE_MS + 15').replace(/arm\(10000\)/g, 'arm(50)').replace('due > 3000', 'due > LATE').replace(/120000/g, '600');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});

function env(o) {
    const st = { storageBusy: false, netDown: false, kicks: 0, reply: () => sleep(5).then(() => 'doc') };
    class Doc {
        get(opt) {
            if (opt && opt.source === 'cache') return st.storageBusy ? never() : Promise.reject(new Error('없음'));
            return st.reply();
        }
    }
    class Query { get() { return st.reply(); } }
    class Col extends Query { doc() { return new Doc(); } }
    const db = { collection: () => new Col(), runTransaction: () => st.reply(), disableNetwork: async () => { st.kicks++; }, enableNetwork: async () => {} };
    const ctx = vm.createContext({
        console: { info() {}, warn() {} }, setTimeout, clearTimeout, Date, Promise, Math, Object, String, navigator: { onLine: true }, LATE: (o && o.late) || 3000,
        db, firebaseConfig: { projectId: 'p' }, fetch: () => (st.netDown ? never() : Promise.resolve({}))
    });
    vm.runInContext(code + '\ninstallFirestoreTimeouts(); globalThis.kick = kickFirestoreNetworkIfStuck;', ctx);
    return { st, db, kick: ctx.kick };
}
const fail = (p) => p.then(() => null, (e) => e);

(async () => {
    let t = env();
    assert.strictEqual(await t.db.collection('a').doc('b').get(), 'doc');
    assert.strictEqual(await t.db.runTransaction(() => {}), 'doc');

    // 기기 저장소가 바쁨 → 실패로 치지 않고 기다렸다 받는다. 연결도 안 끊는다
    t = env(); t.st.storageBusy = true;
    t.st.reply = () => sleep(300).then(() => { t.st.storageBusy = false; return 'late'; });
    assert.strictEqual(await t.db.runTransaction(() => {}), 'late', '저장소가 풀리면 이어진다');
    assert.strictEqual(t.st.kicks, 0);
    // 끝내 안 풀리면 언젠가는 실패(동기화가 영원히 「진행 중」으로 남지 않게)
    t = env(); t.st.storageBusy = true; t.st.reply = never;
    let e = await fail(t.db.collection('a').doc('b').get());
    assert.strictEqual(e.code, 'unavailable'); assert.strictEqual(e.stall, 'storage'); assert.strictEqual(t.st.kicks, 0);
    assert.ok(/여러 탭/.test(e.message), '무엇을 하면 되는지 알린다');

    // 인터넷이 막힘 → 실패하되 연결을 끊지 않는다(받던 것까지 끊지 않게)
    t = env(); t.st.netDown = true; t.st.reply = never;
    e = await fail(t.db.collection('a').get());
    assert.strictEqual(e.stall, 'network'); await sleep(20); assert.strictEqual(t.st.kicks, 0);
    assert.strictEqual(await t.kick({ code: 'unavailable' }), false);

    // 연결만 굳음 → 다시 붙인다(30초에 한 번)
    t = env(); t.st.reply = never;
    const [a, b] = await Promise.all([fail(t.db.runTransaction(() => {})), fail(t.db.collection('a').doc('b').get())]);
    assert.strictEqual(a.stall, 'stuck'); assert.strictEqual(b.stall, 'stuck'); await sleep(40);
    assert.strictEqual(t.st.kicks, 1);

    // 화면이 꺼졌다 켜져 타이머가 먼저 울림 → 와 있는 답을 처리할 틈을 준다
    t = env({ late: 10 }); t.st.reply = () => sleep(125).then(() => 'woke');
    const p = t.db.collection('a').doc('b').get();
    await sleep(60); const until = Date.now() + 70; while (Date.now() < until) { /* 앱이 멈춘 동안 */ }
    assert.strictEqual(await p, 'woke'); assert.strictEqual(t.st.kicks, 0);

    assert.ok(/if \(e && e\.stall\) err\.stall = e\.stall;/.test(app), '쓰기 전 읽기 실패도 이유를 잃지 않는다');
    assert.ok(/e && e\.stall && FS_STALL_TEXT\[e\.stall\] \?/.test(app), '올리기 실패 안내에 이유를 쓴다');
    console.log('test-firestore-stall-reason: ok');
    process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
