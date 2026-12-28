'use strict';
/**
 * 2026-12-28 「이 기기 저장 공간이 가득 차서…」 알림이 저장이 잘 되는 중에도 뜨고, 두 개씩 겹쳐 떴다.
 * 저장본이 한도(약 5,000 K자)를 넘어 매번 IndexedDB 예비 저장으로 가는 기기에서:
 *  1) 탭 하나: 큰 저장이 끝나기 전에 작아진 새 저장이 기기에 바로 들어가면 → 실패로 잘못 알리고, 새 저장본을 옛것으로 덮거나 지웠다
 *  2) 창 두 개: 늦게 끝난 옛 저장이 새 예비 저장본을 덮었다
 *  3) 디스크가 차서 쓰기가 취소(abort)되면 저장 줄이 멈춰, 그 뒤 저장이 알림도 없이 모두 안 됐다
 *  4) 끊긴 IndexedDB 연결을 새로고침 전까지 계속 썼다
 *  5) 진짜 실패가 이어질 때 2분 제한이 풀려 알림이 겹쳤다 — 진짜 실패 알림 자체는 남아 있어야 한다
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn.js');
const LQ = require('../js/core/ls-quota.js');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

function slice(from, to) {
    const a = src.indexOf(from);
    const b = src.indexOf(to, a);
    assert.ok(a >= 0 && b > a, '구간 없음: ' + from);
    return src.slice(a, b);
}
const quotaSrc = slice('    const _idbStateFallbackKeys = new Set();', '    /** 콘솔 진단: bsaStorageReport()');
const idbSrc = slice('    function openLocalBackupDb() {', '    /**\n     * 옮기기 전 기기 저장본 1회 백업');
const saveSrc = extractFunction(src, 'function saveStateToLocalStorage(');

const KEY = 'building_safety_app_state_v2_c_c1';
const T0 = 1798440000000;
const LIMIT = 20000;     // 시험용 한도(글자) — 앱의 5,100,000 대신(빈 저장본도 몇천 자라 넉넉히)
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function quotaError() { const e = new Error('full'); e.name = 'QuotaExceededError'; e.code = 22; return e; }

/** 작은 IndexedDB 흉내 — 작업은 만든 순서대로 하나씩, 취소되면 쓴 것이 남지 않는다 */
function mkIndexedDb() {
    let data = new Map();
    const jobs = [];
    let running = false;
    const ctl = { abortWrites: 0, abortError: null, badKeys: new Set(), opens: 0, dbs: [], get: (k) => data.get(k), set: (k, v) => data.set(k, v) };
    async function pump() {
        if (running) return;
        running = true;
        while (jobs.length) {
            const tx = jobs.shift();
            const draft = new Map(data);
            tx.error = null;
            while (tx.reqs.length && !tx.error) {
                await wait();
                const r = tx.reqs.shift();
                if (r.op === 'get' && ctl.badKeys.has(r.key)) {
                    r.req.error = new Error('읽기 실패');
                    let prevented = false;
                    let stopped = false;
                    const ev = { target: r.req, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } };
                    if (r.req.onerror) r.req.onerror(ev);
                    if (!stopped && tx.onerror) tx.onerror(ev);
                    if (!prevented) tx.error = r.req.error;
                    continue;
                }
                if (r.op === 'get') r.req.result = draft.get(r.key);
                if (r.op === 'put') { draft.set(r.key, r.value); ctl.badKeys.delete(r.key); }
                if (r.op === 'delete') draft.delete(r.key);
                if (r.req.onsuccess) r.req.onsuccess({ target: r.req });
            }
            await wait();
            if (!tx.error && tx.mode === 'readwrite' && ctl.abortWrites > 0) { ctl.abortWrites -= 1; tx.error = ctl.abortError || quotaError(); }
            if (tx.error) { if (tx.onabort) tx.onabort({ target: tx }); continue; }
            data = draft;
            if (tx.oncomplete) tx.oncomplete({ target: tx });
        }
        running = false;
    }
    ctl.indexedDB = {
        open() {
            const req = {};
            ctl.opens += 1;
            const db = {
                closed: false,
                objectStoreNames: { contains: () => true },
                close() { db.closed = true; },
                transaction(_name, mode) {
                    if (db.closed) { const e = new Error('closing'); e.name = 'InvalidStateError'; throw e; }
                    const tx = { mode, reqs: [] };
                    const add = (op) => (a, b) => {
                        const r = { req: {}, op, key: op === 'put' ? b : a, value: op === 'put' ? a : undefined };
                        tx.reqs.push(r);
                        return r.req;
                    };
                    tx.objectStore = () => ({ get: add('get'), put: add('put'), delete: add('delete') });
                    jobs.push(tx);
                    setTimeout(pump, 0);
                    return tx;
                }
            };
            ctl.dbs.push(db);
            setTimeout(() => { req.result = db; req.onsuccess(); }, 0);
            return req;
        }
    };
    return ctl;
}

function mkLocalStorage() {
    const m = new Map();
    return {
        get length() { return m.size; },
        key: (i) => Array.from(m.keys())[i] ?? null,
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem(k, v) { if (String(v).length > LIMIT) throw quotaError(); m.set(k, String(v)); },
        removeItem: (k) => { m.delete(k); }
    };
}

/** 앱 창 하나 — idb·localStorage를 넘기면 다른 창과 같이 쓴다 */
function openApp(shared, clock) {
    const toasts = [];
    const logs = [];
    const log = (kind) => (...a) => logs.push(kind + ' ' + a.map((x) => (x instanceof Error ? x.name + ' ' + x.message : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' '));
    const window = {
        state: { buildings: [], defects: {}, companyId: 'c1' },
        BSA: { lsQuota: LQ },
        indexedDB: shared.idb.indexedDB,
        showToast: (msg) => { toasts.push({ at: clock.now, msg }); }
    };
    const D = { now: () => clock.now };
    const app = new Function('window', 'localStorage', 'indexedDB', 'navigator', 'Date', 'console', `
        let db = {};
        let _suppressSyncOnSave = true;
        let _companySwitchInProgress = false;
        let _localStorageSaveFailedNotified = false;
        let _localStorageSaveFailedAt = 0;
        let _activeLocalStateCompanyId = 'c1';
        function persistLocalImagesToIndexedDb() {}
        function defectPhotoIdAt() { return ''; }
        function getLocalStorageStateKey(c) { return 'building_safety_app_state_v2_c_' + c; }
        function isLocalDataContextCurrent() { return true; }
        function gaugeStripForLocal(r) { return r; }
        ${idbSrc}
        ${quotaSrc.replace(/const LS_STATE_MAX_CHARS = \d+;/, 'const LS_STATE_MAX_CHARS = ' + LIMIT + ';')}
        ${saveSrc}
        return { save: saveStateToLocalStorage, queue: queueQuotaStateSave };
    `)(window, shared.ls, shared.idb.indexedDB, { onLine: true }, D, { info: log('info'), warn: log('warn'), log: log('log'), error: log('error') });
    return {
        toasts, logs, window,
        /** chars: 저장본 크기를 정하는 메모 길이, tag: 어느 저장인지 */
        save(tag, chars) {
            clock.now += 5;
            window.state.defects = { b_1F: [{ id: tag, note: 'x'.repeat(chars) }] };
            app.save();
            return clock.now;
        },
        queue: app.queue
    };
}
function setup() {
    const clock = { now: T0 };
    const shared = { idb: mkIndexedDb(), ls: mkLocalStorage() };
    return { clock, shared, open: () => openApp(shared, clock) };
}
/** 다시 열 때 앱이 읽는 저장본(readIdbStateFallbackIfNewer와 같은 기준) */
function reopened(shared) {
    const fb = shared.idb.get('state:' + KEY);
    const ls = shared.ls.getItem(KEY);
    if (fb && !(ls && LQ.savedAtOf(ls) >= LQ.savedAtOf(fb.raw))) return fb.raw;
    return ls || '';
}
const SMALL = 10;
const BIG = 2 * LIMIT;
const scenarios = [];
const scenario = (name, fn) => scenarios.push([name, fn]);

scenario('큰 저장본은 예비 저장소에 남고 알림이 없다', async () => {
    const t = setup(); const app = t.open();
    for (let i = 0; i < 8; i++) { app.save('n' + i, BIG); await wait(i % 3); }
    await wait(150);
    assert.ok(reopened(t.shared).includes('"n7"'), '마지막 저장이 남음');
    assert.strictEqual(app.toasts.length, 0);
});

scenario('탭 하나: 큰 저장 도중 작아진 새 저장이 들어와도 새것이 남고 잘못된 알림이 없다', async () => {
    // 끼어드는 때를 조금씩 옮겨 가며 본다
    await Promise.all(Array.from({ length: 15 }, async (_v, gap) => {
        const t = setup(); const app = t.open();
        app.save('first', BIG); await wait(100);
        app.save('older', BIG); await wait(gap);
        app.save('newer', SMALL);
        assert.ok(t.shared.ls.getItem(KEY).includes('"newer"'), '작은 저장은 기기에 바로');
        await wait(450);
        assert.ok(reopened(t.shared).includes('"newer"'), gap + 'ms: 새 저장본이 남아야 함');
        assert.strictEqual(app.toasts.length, 0, gap + 'ms: 실패가 아니다');
    }));
});

scenario('창 두 개: 늦게 끝난 옛 저장이 새 저장본을 덮지 않는다', async () => {
    const t = setup(); const a = t.open(); const b = t.open();
    const old = '{"__savedAt":' + (T0 + 10) + ',"who":"old","x":"' + 'a'.repeat(BIG) + '"}';
    const fresh = '{"__savedAt":' + (T0 + 20) + ',"who":"fresh","x":"' + 'a'.repeat(BIG) + '"}';
    t.clock.now = T0 + 30;
    a.queue(KEY, fresh); b.queue(KEY, old);
    await wait(450);
    assert.ok(reopened(t.shared).includes('"fresh"'));
    assert.strictEqual(a.toasts.length + b.toasts.length, 0);
});

scenario('창 두 개: 한 창이 기기에 저장하며 치우는 예비본이 다른 창의 더 새 것이면 남긴다', async () => {
    const t = setup(); const a = t.open(); const b = t.open();
    a.save('a1', BIG); await wait(60);
    a.save('a2', SMALL);            // 예비본 치우기 예약
    b.save('b1', BIG);              // 더 새 예비본
    await wait(100);
    assert.ok(reopened(t.shared).includes('"b1"'));
});

scenario('쓰기가 취소돼도 줄이 멈추지 않는다 — 한 번이면 다시 써서 알림 없이 끝난다', async () => {
    const t = setup(); const app = t.open();
    t.shared.idb.abortWrites = 1;
    app.save('one', BIG);
    await wait(500);
    assert.ok(reopened(t.shared).includes('"one"'), '다시 써서 남음');
    assert.strictEqual(app.toasts.length, 0);
    assert.ok(app.logs.some((l) => /기기 저장 실패/.test(l) && /QuotaExceededError/.test(l)), '실패 이유가 콘솔에 남음');
    app.save('two', BIG); await wait(60);
    assert.ok(reopened(t.shared).includes('"two"'), '그 뒤 저장도 계속');
});

scenario('진짜로 계속 실패하면 알리고, 2분 안에는 한 번만, 2분 뒤에는 다시 알린다', async () => {
    const t = setup(); const app = t.open();
    t.shared.idb.abortWrites = 1e9;
    for (let i = 0; i < 5; i++) { app.save('f' + i, BIG); await wait(20); }
    await wait(450);
    assert.strictEqual(app.toasts.length, 1, '겹쳐 뜨지 않음');
    assert.ok(/저장 공간이 가득 차서/.test(app.toasts[0].msg));
    t.clock.now += 121000;
    app.save('later', BIG); await wait(450);
    assert.strictEqual(app.toasts.length, 2, '계속 실패하면 2분 뒤 다시');
    // 되살아났다가 한참 뒤 또 실패하면 2분을 기다리지 않고 알린다
    t.shared.idb.abortWrites = 0;
    app.save('ok', BIG); await wait(60);
    assert.ok(reopened(t.shared).includes('"ok"'));
    t.shared.idb.abortWrites = 1e9;
    t.clock.now += 30000;
    app.save('again', BIG); await wait(450);
    assert.strictEqual(app.toasts.length, 3);
});

scenario('공간 부족이 아닌 실패는 「가득 찼다」고 말하지 않는다', async () => {
    const t = setup(); const app = t.open();
    t.shared.idb.abortWrites = 1e9;
    t.shared.idb.abortError = Object.assign(new Error('disk'), { name: 'UnknownError' });
    app.save('u', BIG); await wait(450);
    assert.strictEqual(app.toasts.length, 1);
    assert.ok(!/가득/.test(app.toasts[0].msg) && /저장하지 못했습니다/.test(app.toasts[0].msg));
});

scenario('실패 이유가 오류로 바로 오는 경우에도 연달아 저장하면 알림은 하나', async () => {
    const t = setup(); const app = t.open();
    t.shared.idb.indexedDB.open = () => { const e = new Error('no'); e.name = 'InvalidStateError'; throw e; };
    for (let i = 0; i < 4; i++) { app.save('e' + i, BIG); await wait(20); }
    await wait(450);
    assert.strictEqual(app.toasts.length, 1);
});

scenario('끊긴 예비 저장소 연결은 다시 연다', async () => {
    const t = setup(); const app = t.open();
    app.save('c1', BIG); await wait(60);
    t.shared.idb.dbs.forEach((d) => d.close());
    app.save('c2', BIG); await wait(450);
    assert.ok(reopened(t.shared).includes('"c2"'));
    assert.strictEqual(app.toasts.length, 0);
});

scenario('있던 예비본이 손상돼 못 읽거나, 시계가 틀렸을 때 찍힌 「미래」 저장본이어도 새 저장을 막지 않는다', async () => {
    let t = setup(); let app = t.open();
    t.shared.idb.set('state:' + KEY, { raw: '{}', savedAt: 1 });
    t.shared.idb.badKeys.add('state:' + KEY);
    app.save('fixed', BIG); await wait(450);
    assert.ok(reopened(t.shared).includes('"fixed"'));
    t = setup(); app = t.open();
    const future = T0 + 86400000;
    t.shared.idb.set('state:' + KEY, { raw: '{"__savedAt":' + future + '}', savedAt: future });
    app.save('now', BIG); await wait(60);
    assert.ok(reopened(t.shared).includes('"now"'));
    assert.strictEqual(app.toasts.length, 0);
});

scenario('회사를 바꾸는 사이 저장 두 개가 밀려도 회사마다 마지막 것이 남는다', async () => {
    const t = setup(); const app = t.open();
    const mk = (who, at) => '{"__savedAt":' + (T0 + at) + ',"who":"' + who + '","x":"' + 'a'.repeat(BIG) + '"}';
    app.queue(KEY, mk('c1-old', 1)); app.queue(KEY, mk('c1-last', 2)); app.queue(KEY + '_other', mk('c2', 3));
    await wait(150);
    assert.ok(reopened(t.shared).includes('c1-last'));
    assert.ok(t.shared.idb.get('state:' + KEY + '_other'));
});

scenario('옮기는 사이 새로 들어온 기기 저장본을 지우지 않는다(freeSpace)', async () => {
    const ls = mkLocalStorage(); const db = new Map();
    ls.setItem(KEY, '{"__savedAt":1700000000000}');
    const put = async (k, v) => { db.set(k, v); ls.setItem(KEY, '{"__savedAt":1700000000005}'); };
    await LQ.freeSpace(ls, { put, putState: put, get: async (k) => db.get(k) || null }, { currentStateKey: 'x' });
    assert.strictEqual(LQ.savedAtOf(ls.getItem(KEY)), 1700000000005);
});

(async () => {
    // 서로 자료를 나누지 않으니 한꺼번에 돌린다. 끝까지 안 끝나는 것(멈춤)도 실패로 본다
    const results = await Promise.all(scenarios.map(async ([name, fn]) => {
        try { await Promise.race([fn(), wait(20000).then(() => { throw new Error('끝나지 않음'); })]); return [name, null]; } catch (e) { return [name, e]; }
    }));
    results.forEach(([name, e]) => console.log((e ? '실패 ' : 'ok   ') + name + (e ? ' — ' + e.message : '')));
    if (results.some(([, e]) => e)) process.exit(1);
    console.log('test-local-save-fallback-races: ok');
    process.exit(0);
})();
