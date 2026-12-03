'use strict';
/**
 * 2026-12-03 09:31:00.403 회사 프리셋·핀 색 515칸이 서버에서 한 번에 지워진 사고.
 * 설정 추적 기록(bsa_settings_sync_v1_회사)의 「전에 본 칸」은 남았는데 기기 저장본 없이(또는 빈 메모리로) 켜지면
 * 빈 설정이 전부 「지운 칸」으로 올라갔다. 막는 것:
 *  1) 회사 전환 중(메모리를 비우고 저장본을 읽는 사이)에는 저장·설정 추적 금지 — 빈 메모리가 저장본을 덮지 않게
 *  2) 저장본을 못 읽고 켜지면 그 회사 추적 기록을 버린다 — 서버 값을 그대로 받는다
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const csm = require(path.join(root, 'js', 'core', 'company-settings-merge.js'));

// ---- 정적: 저장·추적·쓰기·받기가 전환 중에는 멈춘다 ----
const save = extractFunction(app, 'function saveStateToLocalStorage(');
assert.ok(/^function saveStateToLocalStorage\(\) \{\s*\/\/[^\n]*\n\s*if \(_companySwitchInProgress\) \{/.test(save), '저장 맨 앞에서 전환 중이면 건너뜀');
const track = extractFunction(app, 'function trackCompanySettingsLocal(');
assert.ok(/if \(_companySwitchInProgress\) return false;/.test(track), '설정 추적도 건너뜀');
const write = extractFunction(app, 'async function writeCompanySettingsPerKey(');
assert.ok(write.indexOf('if (_companySwitchInProgress) return { writes: 0, adopted: 0 };') < write.indexOf('trackCompanySettingsLocal();'), '설정 올리기도 건너뜀');
assert.ok(/const csStore = \(csApi && !_companySwitchInProgress\) \? companySettingsStore\(\) : null;/.test(app), '설정 받기도 건너뜀');
const sw = extractFunction(app, 'async function switchCompanyLocalDataContext(');
assert.ok(sw.indexOf('saveStateToLocalStorage(); } catch') < sw.indexOf('_companySwitchInProgress = true;'), '앞 회사 저장은 전환 표시 전에(막히면 안 됨)');
assert.ok(sw.indexOf('_companySwitchInProgress = true;') < sw.indexOf('clearInspectionStateInMemory();'), '메모리를 비우기 전에 전환 표시');
assert.ok(/finally \{\s*_companySwitchInProgress = false;\s*\}/.test(sw), '실패해도 전환 표시는 풀림');
const load = extractFunction(app, 'function loadStateFromLocalStorage(');
assert.ok(/_lastLoadedStateSavedAt = Number\(parsed && parsed\.__savedAt\) \|\| 1;/.test(load), '읽은 저장본 시각 기록');

// ---- 동작: 실제 switchCompanyLocalDataContext + reconcileCompanySettingsStoreAfterLoad ----
const block = app.slice(app.indexOf('    const LOCAL_STATE_KEY_LEGACY'), app.indexOf('    async function readIdbStateFallbackIfNewer('));
const reconcile = extractFunction(app, 'function reconcileCompanySettingsStoreAfterLoad(');
const ls = new Map();
const ctx = {
    console: { info() {}, warn() {}, log() {} },
    setTimeout: () => 0,
    localStorage: {
        getItem: (k) => (ls.has(k) ? ls.get(k) : null),
        setItem: (k, v) => ls.set(k, String(v)),
        removeItem: (k) => ls.delete(k),
        key: (i) => Array.from(ls.keys())[i],
        get length() { return ls.size; }
    },
    window: { state: { companyId: null, buildings: [], customDefectCauses: {} }, BSA: { errorLog: { record: (e) => ctx.__logs.push(e) } } },
    __logs: [],
    __skipped: 0,
    __hook: null
};
ctx.window._photoCache = {};
vm.createContext(ctx);
vm.runInContext(`
let _suppressSyncOnSave = false;
let _companySettingsStore = null;
let _companySettingsStoreKey = '';
${block}
${reconcile}
const _idbStateFallbackKeys = new Set();
function localBackupIo() { return { del: async () => {} }; }
async function prepareCompanySyncRuntimeForSwitch() {}
// IndexedDB 예비 저장본을 기다리는 동안 다른 곳(타이머 등)이 저장을 부른다
async function readIdbStateFallbackIfNewer() {
    await Promise.resolve();
    if (__hook) __hook();
    saveStateToLocalStorage();
    return null;
}
// 진짜 저장의 맨 앞 줄과 같게(위 정적 검사가 같은지 확인)
function saveStateToLocalStorage() {
    if (_companySwitchInProgress) { __skipped++; return; }
    localStorage.setItem(getLocalStorageStateKey(_activeLocalStateCompanyId), JSON.stringify({ __savedAt: 999, buildings: window.state.buildings }));
}
function loadStateFromLocalStorage(o) {
    const raw = localStorage.getItem(getLocalStorageStateKey(o.companyId));
    if (!raw) return;
    const p = JSON.parse(raw);
    _lastLoadedStateSavedAt = Number(p && p.__savedAt) || 1;
    window.state.buildings = p.buildings || [];
}
this.__api = {
    switchCompanyLocalDataContext,
    inSwitch: () => _companySwitchInProgress,
    lastLoaded: () => _lastLoadedStateSavedAt,
    setCachedStore: (k, s) => { _companySettingsStoreKey = k; _companySettingsStore = s; },
    cachedStore: () => _companySettingsStore
};
`, ctx);

const STORE_A = 'bsa_settings_sync_v1_A';
const STATE_A = 'building_safety_app_state_v2_c_A';

(async () => {
    const api = ctx.__api;
    const S = ctx.window.state;

    // 1) 저장본 없음 + 추적 기록 있음(12-03 모양) → 기다리는 동안 저장은 건너뛰고, 기록은 버린다
    ls.set(STORE_A, JSON.stringify({ v: 1, base: { 'customDefectCauses/박락': 'x:1' }, at: {}, dirty: {} }));
    api.setCachedStore(STORE_A, { base: { 'customDefectCauses/박락': 'x:1' } });
    let sawSwitchFlag = false;
    ctx.__hook = () => { sawSwitchFlag = api.inSwitch(); };
    S.companyId = 'A';
    await api.switchCompanyLocalDataContext('A', 'u1');
    assert.strictEqual(sawSwitchFlag, true, '저장본을 기다리는 동안 전환 중 표시');
    assert.strictEqual(ctx.__skipped, 1, '그 사이 저장은 건너뜀');
    assert.ok(!ls.has(STATE_A), '빈 메모리가 저장본 자리에 써지지 않음');
    assert.strictEqual(api.inSwitch(), false, '전환이 끝나면 표시 풀림');
    assert.ok(!ls.has(STORE_A), '저장본 없이 켜졌으니 설정 추적 기록을 버림');
    assert.strictEqual(api.cachedStore(), null, '메모리의 기록도 버림');
    assert.ok(ctx.__logs.some((e) => e.kind === 'settings-store-reset'), '현장 오류 기록에 남김');

    // 2) 저장본이 있으면 기록은 그대로
    S.companyId = null;
    await api.switchCompanyLocalDataContext(null, null);   // A에서 나갈 때 A 메모리를 A 칸에 저장(정상)
    ls.set(STATE_A, JSON.stringify({ __savedAt: 1700000000000, buildings: [{ id: 'b1' }] }));
    ls.set(STORE_A, JSON.stringify({ v: 1, base: { 'customDefectCauses/박락': 'x:1' }, at: {}, dirty: {} }));
    ctx.__logs.length = 0;
    S.companyId = 'A';
    await api.switchCompanyLocalDataContext('A', 'u1');
    assert.strictEqual(api.lastLoaded(), 1700000000000);
    assert.ok(ls.has(STORE_A), '저장본을 읽었으면 기록 유지');
    assert.strictEqual(S.buildings[0].id, 'b1');
    assert.strictEqual(ctx.__logs.length, 0);

    // 3) 읽다가 오류가 나도 전환 표시는 풀린다(안 풀리면 저장이 영영 멈춘다)
    ctx.__hook = () => { throw new Error('IndexedDB 오류'); };
    S.companyId = null;
    await api.switchCompanyLocalDataContext(null, null).catch(() => {});
    assert.strictEqual(api.inSwitch(), false, '오류 뒤에도 표시 풀림');
    ctx.__hook = null;

    // ---- 병합 수준: 기록을 남겼을 때와 버렸을 때 ----
    const server = { customDefectCauses: { '박락': ['시공 미흡'], '타일': ['부착 불량'] }, settingsAt: {} };
    const fullBase = csm.initStore(csm.flatten(server));
    const emptyLocal = { customDefectCauses: {} };
    // 기록을 남기면(예전): 빈 설정이 「지운 칸」 → 서버에서 지움
    {
        const store = JSON.parse(JSON.stringify(fullBase));
        csm.applyIncoming(store, emptyLocal, server, 100);
        const plan = csm.planWrite(store, csm.flatten(emptyLocal), server);
        assert.strictEqual(plan.writes.filter((w) => w.value === undefined).length, 2, '예전 동작 재현: 두 칸 삭제');
    }
    // 기록을 버리면(지금): 서버 값을 받고 지울 것 없음
    {
        const store = csm.initStore(csm.flatten(emptyLocal));
        const inc = csm.applyIncoming(store, emptyLocal, server, 100);
        assert.deepStrictEqual(inc.values.customDefectCauses, server.customDefectCauses, '서버 값을 받음');
        const plan = csm.planWrite(store, csm.flatten({ customDefectCauses: inc.values.customDefectCauses }), server);
        assert.strictEqual(plan.writes.length, 0, '올릴 것 없음');
    }

    console.log('test-settings-blank-state-guard: ok');
})().catch((e) => { console.error(e); process.exit(1); });
