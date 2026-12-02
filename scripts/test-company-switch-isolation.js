'use strict';
// 2026-12-02 보안 진단 B-1 — 로그인·로그아웃·회사 나가기·계정 삭제 뒤 다른 계정 로그인 때
// 앞 회사 데이터가 새 회사(또는 공용 칸)에 저장·업로드되지 않게.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');

function sliceFn(src, header) {
    const at = src.indexOf(header);
    assert.ok(at >= 0, header + ' 없음');
    const lineStart = src.lastIndexOf('\n', at) + 1;
    const indent = src.slice(lineStart, at);
    const close = '\n' + indent + '}\n';
    const end = src.indexOf(close, at);
    assert.ok(end > at, header + ' 끝 없음');
    return src.slice(at, end + close.length);
}

// ---- 1) 저장 칸 = 메모리 주인 회사, 회사 전환 중엔 업로드 안 함 ----
const save = sliceFn(app, 'function saveStateToLocalStorage(');
assert.ok(save.includes('getLocalStorageStateKey(_activeLocalStateCompanyId)'), '저장 칸은 _activeLocalStateCompanyId 기준');
assert.ok(!save.includes('getLocalStorageStateKey(window.state.companyId)'), 'window.state.companyId로 저장 칸을 고르지 않음');
assert.ok(/cloudContextOk && typeof scheduleSyncToFirebase === 'function'/.test(save), '전환 중엔 올리기 예약 안 함');

// ---- 2) 올리기·리스너·설정 기록 입구마다 전환 중 차단 ----
[
    'function scheduleSyncToFirebase(',
    'async function syncStateToFirebase(',
    'function reconnectFirestoreSync(',
    'function listenToRealtimeUpdates(',
    'function trackCompanySettingsLocal('
].forEach((h) => {
    const body = sliceFn(app, h).slice(0, 700);
    assert.ok(body.includes('isLocalDataContextCurrent()'), h + ' 에 회사 전환 중 차단이 있어야 함');
});
assert.ok(sliceFn(app, 'function dirtyFloorsStorageKey(').includes('_activeLocalStateCompanyId'));
assert.ok(sliceFn(app, 'function offlinePendingFlushKey(').includes('_activeLocalStateCompanyId'));

// ---- 3) 로그인: 회사 ID를 바꾸기 전에 앞 회사 동기화를 정리 ----
const enter = sliceFn(app, 'async function enterAppAsUser(');
const iPrep = enter.indexOf('prepareCompanySyncRuntimeForSwitch(');
const iSet = enter.indexOf('window.state.companyId = profile.companyId');
assert.ok(iPrep > 0 && iSet > 0 && iPrep < iSet, 'prepareCompanySyncRuntimeForSwitch 가 companyId 변경보다 먼저');

// ---- 4) 저장되는 칸은 전부 회사 전환 때 비우거나 기본값으로 ----
const dataToSave = save.slice(save.indexOf('const dataToSave = {'), save.indexOf('const stateKeyForSave'));
const savedKeys = (dataToSave.match(/^\s{12,20}([A-Za-z_]+):/gm) || []).map((l) => l.trim().replace(':', ''));
assert.ok(savedKeys.length > 50, '저장 칸 목록 읽기');
const cleared = sliceFn(app, 'function clearInspectionStateInMemory(');
const scopedList = app.slice(app.indexOf('const COMPANY_SCOPED_SETTING_KEYS'), app.indexOf(']);', app.indexOf('const COMPANY_SCOPED_SETTING_KEYS')));
const notMeta = savedKeys.filter((k) => !['__savedAt', 'lastUsedBuildingId', 'areaStyleDefault'].includes(k));
const missing = notMeta.filter((k) => !cleared.includes(`window.state.${k} =`) && !scopedList.includes(`'${k}'`));
assert.deepStrictEqual(missing, [], '회사 전환 때 안 비우는 저장 칸(앞 회사 값이 남음): ' + missing.join(', '));

// ---- 5) 실제 switchCompanyLocalDataContext 를 돌려 본다 ----
const block = app.slice(app.indexOf('    const LOCAL_STATE_KEY_LEGACY'), app.indexOf('    async function readIdbStateFallbackIfNewer('));
const ls = new Map();
const calls = [];
const ctx = {
    console,
    setTimeout: () => 0,
    localStorage: {
        getItem: (k) => (ls.has(k) ? ls.get(k) : null),
        setItem: (k, v) => ls.set(k, String(v)),
        removeItem: (k) => ls.delete(k),
        key: (i) => Array.from(ls.keys())[i],
        get length() { return ls.size; }
    },
    window: {
        state: {
            companyId: null,
            styleColors: { defect: '#ff0000' }, // 기본값(앱을 읽은 순간)
            surveyColumns: null,
            buildings: []
        }
    }
};
ctx.window._photoCache = {};
vm.createContext(ctx);
vm.runInContext(`
let _suppressSyncOnSave = false;
${block}
async function readIdbStateFallbackIfNewer() { return null; }
const _idbStateFallbackKeys = new Set();
const __idbDeleted = [];
function localBackupIo() { return { del: async (k) => { __idbDeleted.push(k); } }; }
async function prepareCompanySyncRuntimeForSwitch(prev) { __calls.push('prepare:' + prev + ':memory=' + JSON.stringify(window.state.buildings)); }
// 진짜 저장처럼: 메모리 주인 회사 칸에 쓴다
function saveStateToLocalStorage() {
    localStorage.setItem(getLocalStorageStateKey(_activeLocalStateCompanyId), JSON.stringify({ buildings: window.state.buildings, styleColors: window.state.styleColors }));
}
function loadStateFromLocalStorage(o) {
    const raw = localStorage.getItem(getLocalStorageStateKey(o.companyId));
    if (!raw) return;
    const p = JSON.parse(raw);
    window.state.buildings = p.buildings || [];
    if (p.styleColors) window.state.styleColors = p.styleColors;
}
this.__api = { switchCompanyLocalDataContext, isLocalDataContextFor, getActive: () => _activeLocalStateCompanyId, idbDeleted: __idbDeleted };
`.replace('__calls', '__calls'), Object.assign(ctx, { __calls: calls }));

(async () => {
    const api = ctx.__api;
    const S = ctx.window.state;
    // A 회사로 들어감 → A 데이터·A 색
    S.companyId = 'A';
    await api.switchCompanyLocalDataContext('A', 'u1');
    S.buildings = [{ id: 'bA', name: 'A회사 건물' }];
    S.styleColors = { defect: '#00ff00' };
    ctx.window._photoCache.p1 = 'data:image/jpeg;base64,AAAA';
    assert.strictEqual(api.isLocalDataContextFor('A'), true);

    // 옛 순서 재현: 로그인 코드가 companyId를 먼저 B로 바꾼 뒤 전환
    S.companyId = 'B';
    assert.strictEqual(api.isLocalDataContextFor(S.companyId), false, '전환 사이 = 업로드 차단 상태');
    await api.switchCompanyLocalDataContext('B', 'u2');

    assert.ok(calls[calls.length - 1].startsWith('prepare:A:memory=[{"id":"bA"'), '메모리를 비우기 전에 A 정리');
    const aSaved = JSON.parse(ls.get('building_safety_app_state_v2_c_A'));
    assert.strictEqual(aSaved.buildings[0].id, 'bA', 'A 데이터는 A 칸에');
    assert.ok(!ls.has('building_safety_app_state_v2_c_B'), 'A 데이터가 B 칸에 안 들어감');
    assert.strictEqual(JSON.stringify(S.buildings), JSON.stringify([]), 'B 메모리에 A 건물 없음');
    assert.strictEqual(JSON.stringify(S.styleColors), JSON.stringify({ defect: '#ff0000' }), 'B(이 기기 저장본 없음)는 A 색이 아니라 기본값');
    assert.strictEqual(JSON.stringify(Object.keys(ctx.window._photoCache)), JSON.stringify([]), '사진 캐시 비움');
    assert.strictEqual(api.getActive(), 'B');

    // 로그아웃(옛 순서: companyId=null 먼저) → A 아닌 B 데이터가 B 칸으로, 공용(레거시) 칸엔 안 감
    S.buildings = [{ id: 'bB' }];
    S.companyId = null;
    await api.switchCompanyLocalDataContext(null, null);
    assert.strictEqual(JSON.parse(ls.get('building_safety_app_state_v2_c_B')).buildings[0].id, 'bB');
    assert.ok(!ls.has('building_safety_app_state_v2'), '로그아웃 때 회사 데이터가 공용 칸에 안 감');
    assert.strictEqual(JSON.stringify(S.buildings), JSON.stringify([]));

    // A로 다시 → A 데이터 그대로
    S.companyId = 'A';
    await api.switchCompanyLocalDataContext('A', 'u1');
    assert.strictEqual(S.buildings[0].id, 'bA');
    assert.strictEqual(JSON.stringify(S.styleColors), JSON.stringify({ defect: '#00ff00' }));

    // ---- 6) 공용(가입 전) 칸 정리 ----
    // 옛 로그아웃이 남긴 회사 데이터가 공용 칸에 있음 + 회사별 칸 있음 → 회사 없는 계정이 로그인해도 안 보임
    ls.set('building_safety_app_state_v2', JSON.stringify({ buildings: [{ id: 'leakedA' }] }));
    ls.set('bsa_dirty_floors_v1', JSON.stringify(['leakedA_1F']));
    S.companyId = null;
    await api.switchCompanyLocalDataContext(null, 'u3');
    assert.ok(!ls.has('building_safety_app_state_v2'), '공용 칸 지움');
    assert.ok(!ls.has('bsa_dirty_floors_v1'), '공용 칸 못 올린 층 지움');
    assert.ok(api.idbDeleted.includes('state:building_safety_app_state_v2'), 'IndexedDB 예비 저장본도 지움');
    assert.strictEqual(JSON.stringify(S.buildings), JSON.stringify([]), '회사 없는 계정에 옛 회사 건물 안 보임');
    assert.ok(ls.has('building_safety_app_state_v2_c_A') && ls.has('building_safety_app_state_v2_c_B'), '회사별 칸은 그대로');

    // 회사별 칸이 하나도 없는 기기: 가입 전 데이터는 지우지 않고 첫 회사로 옮긴다(기존 이관 그대로)
    ls.clear();
    ls.set('building_safety_app_state_v2', JSON.stringify({ buildings: [{ id: 'preJoin' }] }));
    S.companyId = 'C';
    await api.switchCompanyLocalDataContext('C', 'u4');
    // (이관 자체는 진짜 loadStateFromLocalStorage가 한다 — 여기선 정리가 이관 전에 지우지 않는지만)
    assert.strictEqual(JSON.parse(ls.get('building_safety_app_state_v2')).buildings[0].id, 'preJoin', '회사별 칸 없으면 공용 칸 안 지움');
    assert.ok(/if \(!saved && companyId && !hasAnyCompanyScopedLocalState\(\)\)/.test(app), '가입 전 데이터 이관 조건 그대로');

    console.log('test-company-switch-isolation: ok');
})().catch((e) => { console.error(e); process.exit(1); });
