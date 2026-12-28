'use strict';
/**
 * 2026-09-30 사고: 기기 저장 공간(localStorage)이 차서 setItem이 실패하면 서버 올리기 예약까지 건너뛰어,
 * CAD 핀·엑셀 가져오기가 기기에도 서버에도 안 남고 새로고침하면 사라졌다.
 * - 기기 저장이 실패해도 scheduleSyncToFirebase는 불려야 한다
 * - 실패 알림은 계속 실패하면 다시 뜬다(2분 간격)
 * - 엑셀 가져오기는 넣은 층을 모두 dirty로 표시한다(지금 보고 있지 않은 층 포함)
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function extractFunction(name) {
    const start = src.indexOf('    function ' + name + '(');
    assert.ok(start >= 0, name + ' 없음');
    let i = src.indexOf('{', start);
    let depth = 0;
    for (; i < src.length; i++) {
        const c = src[i];
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) break; }
    }
    return src.slice(start, i + 1);
}

const fnSrc = extractFunction('saveStateToLocalStorage');

function run({ quota, now }) {
    const calls = { sync: 0, toasts: [] };
    const store = {};
    const localStorage = {
        setItem(k, v) {
            if (quota && String(k).indexOf('state') >= 0) {
                const e = new Error('quota'); e.name = 'QuotaExceededError'; e.code = 22; throw e;
            }
            store[k] = v;
        },
        getItem(k) { return store[k] || null; }
    };
    const window = {
        state: { buildings: [], defects: { b_1F: [{ id: 'a1', no: '1' }] }, companyId: 'c1', currentTab: 'tab-survey' },
        BSA: { lsQuota: require('../js/core/ls-quota.js') },
        showToast(msg, type) { calls.toasts.push([msg, type]); }
    };
    const factory = new Function('window', 'localStorage', 'navigator', 'Date', 'ctx', `
        let state = window.state;
        let db = {};
        let _suppressSyncOnSave = false;
        let _companySwitchInProgress = false;   // 2026-12-03 회사 전환 중 저장 건너뛰기(app/01-base.js)
        let _localStorageSaveFailedNotified = ctx.notified || false;
        let _localStorageSaveFailedAt = ctx.failedAt || 0;
        function persistLocalImagesToIndexedDb() {}
        function defectPhotoIdAt() { return ''; }
        function getLocalStorageStateKey(c) { return 'building_safety_app_state_v2_c_' + c; }
        // 2026-12-02 B-1: 저장 칸·업로드는 메모리 주인 회사 기준 — 여기선 이미 c1로 들어와 있는 상태
        let _activeLocalStateCompanyId = 'c1';
        function isLocalDataContextCurrent() { return _activeLocalStateCompanyId === window.state.companyId; }
        function persistUserDefectPinPresetsLocal() {}
        function scheduleSyncUserDefectPinPresets() {}
        function scheduleSyncToFirebase() { ctx.calls.sync++; }
        function gaugeStripForLocal(r) { return r; }
        function scheduleGaugePhotoMigrate() {}
        const _idbStateFallbackKeys = new Set();
        function dropIdbStateFallback() {}
        function queueQuotaStateSave(k, j) { ctx.calls.queued = (ctx.calls.queued || 0) + 1; }
        ${fnSrc}
        saveStateToLocalStorage();
        return { notified: _localStorageSaveFailedNotified, failedAt: _localStorageSaveFailedAt };
    `);
    const ctx = { calls, notified: false, failedAt: 0 };
    const fakeDate = { now: () => now || 1000 };
    const out = factory(window, localStorage, { onLine: true }, fakeDate, ctx);
    return { calls, out, ctx };
}

// 1) 정상 저장 → 예약 1번, 알림 없음
let r = run({ quota: false });
assert.strictEqual(r.calls.sync, 1);
assert.strictEqual(r.calls.toasts.length, 0);

// 2) 저장 공간 가득 → 그래도 예약. 2026-10-20부터는 바로 오류를 띄우지 않고 정리·재시도·IndexedDB 예비 저장을 건다
r = run({ quota: true });
assert.strictEqual(r.calls.sync, 1, '기기 저장이 실패해도 서버 올리기 예약');
assert.strictEqual(r.calls.queued, 1, '가득 차면 정리·재시도 대기열');
assert.strictEqual(r.calls.toasts.length, 0, '정리 전에는 오류를 띄우지 않음');

// 3) 정리·예비 저장까지 실패했을 때의 알림: 가득/서버에 올리는 중, 2분 간격
const notifySrc = extractFunction('notifyLocalSaveFailed');
assert.ok(/가득/.test(notifySrc) && /서버에 올리는 중/.test(notifySrc));
assert.ok(/if \(localSaveFailNoticeHeld\(nowMs\)\) return;/.test(notifySrc));
assert.ok(/_localStorageSaveFailedNotified \? 120000 : 10500/.test(extractFunction('localSaveFailNoticeHeld')));
// 실제로 실패시키고 알림·재시도를 보는 시험은 test-local-save-fallback-races.js

// 3-1) 2026-12-02 IndexedDB 예비 저장: 다른 탭이 그 사이 더 새 저장본을 써 두면 실패가 아님, 한도를 넘는 저장본은 기기 저장 시도 안 함
{
    const LQ = require('../js/core/ls-quota.js');
    const underSrc = (() => {
        const start = src.indexOf('    async function saveStateUnderQuota(');
        assert.ok(start >= 0, 'saveStateUnderQuota 없음');
        let i = src.indexOf('{', start); let depth = 0;
        for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (depth === 0) break; } }
        return src.slice(start, i + 1);
    })();
    async function under({ json, otherTabWrites, lsFull }) {
        const calls = { lsSet: 0, freed: 0 };
        const idb = {};
        const localStorage = {
            setItem() { calls.lsSet++; if (lsFull) { const e = new Error('q'); e.name = 'QuotaExceededError'; throw e; } },
            removeItem() {}, getItem() { return null; }, key() { return null }, length: 0
        };
        const io = {
            putState: async (k, v) => { idb[k] = v; if (otherTabWrites) idb[k] = otherTabWrites; },
            get: async (k) => idb[k] || null,
            del: async (k) => { delete idb[k]; }
        };
        const f = new Function('window', 'localStorage', 'io', 'LS_STATE_MAX_CHARS', `
            const _idbStateFallbackKeys = new Set();
            function localBackupIo() { return io; }
            function dropIdbStateFallback() {}
            ${underSrc}
            return saveStateUnderQuota;`);
        const fn = f({ BSA: { lsQuota: Object.assign({}, LQ, { setWithRetry: async (...a) => { calls.freed++; return LQ.setWithRetry(...a); } }) } }, localStorage, io, 100);
        const { ok, why } = await fn('k', json);
        return { ok, why, calls };
    }
    const mk = (t, pad) => '{"__savedAt":' + t + ',"x":"' + 'a'.repeat(pad) + '"}';
    (async () => {
        // 한도(테스트 100자)를 넘는 저장본: 기기 저장·공간 정리 시도 없이 예비 저장
        let r = await under({ json: mk(1796170000000, 200), lsFull: true });
        assert.strictEqual(r.ok, true);
        assert.strictEqual(r.calls.freed, 0, '한도를 넘으면 정리·재시도 안 함');
        assert.strictEqual(r.calls.lsSet, 0, '한도를 넘으면 기기 저장 시도 안 함');
        // 다른 탭이 더 새 저장본을 써 둠 → 성공
        r = await under({ json: mk(1796170000000, 200), otherTabWrites: { raw: mk(1796170005000, 210), savedAt: 1796170005000 } });
        assert.strictEqual(r.ok, true, '더 새 저장본이 남아 있으면 실패 알림 없음');
        // 다른 탭이 더 옛 저장본으로 덮음 → 실패(알림)
        r = await under({ json: mk(1796170000000, 200), otherTabWrites: { raw: mk(1796160000000, 210), savedAt: 1796160000000 } });
        assert.strictEqual(r.ok, false, '옛 저장본이 남으면 실패');
        assert.ok(/더 옛 저장본/.test(r.why), '실패 이유를 남긴다');
        // 작은 저장본은 예전처럼 기기 저장 먼저
        r = await under({ json: mk(1796170000000, 10) });
        assert.strictEqual(r.ok, true);
        assert.strictEqual(r.calls.lsSet, 1);
        console.log('test-local-save-quota-still-syncs: 예비 저장 ok');
    })().catch((e) => { console.error(e); process.exit(1); });
}

// 4) 엑셀 가져오기: 넣은 층 dirty
const excelStart = src.indexOf('window.confirmImportDefectExcel = async function');
const excelEnd = src.indexOf('guardConfirmImportDefectExcel', excelStart);
const excelSrc = src.slice(excelStart, excelEnd);
assert.ok(/if \(importedThisFloor > 0 \|\| matchedThisFloor > 0\) \{[\s\S]{0,200}markFloorKeyDirty\(key\)/.test(excelSrc),
    '엑셀 가져오기는 넣은 층마다 markFloorKeyDirty');

console.log('test-local-save-quota-still-syncs: ok');
