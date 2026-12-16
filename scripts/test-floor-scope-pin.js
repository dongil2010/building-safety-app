'use strict';
/**
 * 2026-12-02 광주학생교육문화회관: 같은 이름 건물이 둘(먼저 만든 빈 건물 A + 작업한 건물 B).
 * B의 결함 173건은 서버 dongs/b_{B} 칸에 있었다. A를 지우면 B가 혼자 남아 칸 계산이 동 없는 칸으로 바뀌어
 * 결함이 안 보였다(지우기 전에도 회차 목록은 첫 건물 A만 그려 B가 목록에 없었다).
 *  - 칸이 겹치는 묶음의 뒤 건물에는 칸(floorScopeDong)을 적어 두고, 적힌 칸은 다른 건물이 지워져도 그대로 쓴다
 *  - floorScopeDong은 건물 정보 병합 칸(KEYS)에 있어 다른 기기로도 간다
 *  - 한 동짜리 현장의 회차 줄은 같은 회차 건물을 모두 그리고, 그때 삭제는 회차 통째가 아니라 그 건물만
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
// siteVaultDocId 는 정규식 안 따옴표 때문에 extractFunction 이 끝을 못 찾는다 — 끝 줄까지 직접 자른다
const svStart = app.indexOf('    function siteVaultDocId(');
const svEnd = app.indexOf("return id || 'unnamed';", svStart);
assert.ok(svStart > 0 && svEnd > svStart);
const fns = [app.slice(svStart, app.indexOf('}', svEnd) + 1)].concat(
    ['function effectiveFloorDongKey(', 'function floorScopeOwnerOrder(', 'function getFloorScopeRef(', 'function floorScopeOwnerId(', 'function pinDuplicateFloorScopes(']
        .map((h) => extractFunction(app, h))).join('\n');

function makeEnv(buildings) {
    const window = { state: { companyId: 'c1', buildings, deletedBuildingIds: [] } };
    const dirty = [];
    // 경로만 모으는 가짜 Firestore
    const node = (p) => ({ path: p, collection: (c) => ({ doc: (d) => node(`${p}/${c}/${d}`) }) });
    const db = { collection: (c) => ({ doc: (d) => node(`${c}/${d}`) }) };
    const f = new Function('window', 'db', 'dirty', 'setTimeout', `
        const console = { info() {}, warn() {} };
        function getCompanyDocId() { return window.state.companyId; }
        function getBuildingSiteName(b) { return b.siteName; }
        function getBuildingSurveyRoundKey(b) { return b.round; }
        function isSiteMultiDong() { return false; }
        function getBuildingDongLabel(b) { return b.dong || ''; }
        function filterActiveBuildings(list, del) { return list.filter((b) => !(del || []).includes(b.id)); }
        function markBuildingMetaDirty(b) { dirty.push(b.id); }
        function saveStateToLocalStorage() {}
        function getFirestoreSiteKey(bldg) { return siteVaultDocId(getBuildingSiteName(bldg)); }
        function getFirestoreRoundKey(bldg) { return siteVaultDocId(getBuildingSurveyRoundKey(bldg) || 'unknown'); }
        function getFirestoreDongKey(bldg) { return ''; }
        ${fns}
        return { getFloorScopeRef, pinDuplicateFloorScopes };
    `);
    return Object.assign(f(window, db, dirty, () => {}), { window, dirty });
}

const A = { id: 'bldg-1796120574029', siteName: '광주학생교육문화회관', round: '2026년_하반기' };
const B = { id: 'bldg-1796120811311', siteName: '광주학생교육문화회관', round: '2026년_하반기' };
const env = makeEnv([A, B]);
const floorPath = (b) => env.getFloorScopeRef(b, 'B2F').path;
const base = 'safety_app/c1/sites/광주학생교육문화회관/rounds/2026년_하반기';

// 1) 먼저 만든 A는 동 없는 칸, B는 건물 id 칸 — 예전과 같은 경로
assert.strictEqual(floorPath(A), `${base}/floors/B2F`);
assert.strictEqual(floorPath(B), `${base}/dongs/b_bldg-1796120811311/floors/B2F`);
// 2) B에 칸이 적히고 수정 표시(다른 기기로 감), A에는 안 적힘
assert.strictEqual(B.floorScopeDong, 'b_bldg-1796120811311');
assert.strictEqual(A.floorScopeDong, undefined);
assert.deepStrictEqual(env.dirty, ['bldg-1796120811311']);
// 3) A를 지워도 B는 그대로 건물 id 칸(예전엔 동 없는 빈 칸으로 바뀌었다)
env.window.state.deletedBuildingIds.push(A.id);
assert.strictEqual(floorPath(B), `${base}/dongs/b_bldg-1796120811311/floors/B2F`);
// 4) 다시 적지 않는다(한 번만 수정 표시)
assert.strictEqual(env.pinDuplicateFloorScopes(), 0);
assert.deepStrictEqual(env.dirty, ['bldg-1796120811311']);
// 5) 혼자인 건물은 칸을 적지 않고 동 없는 칸
const solo = { id: 'bldg-1', siteName: '혼자', round: '2026년_하반기' };
const env2 = makeEnv([solo]);
assert.strictEqual(env2.getFloorScopeRef(solo, '1F').path, 'safety_app/c1/sites/혼자/rounds/2026년_하반기/floors/1F');
assert.strictEqual(solo.floorScopeDong, undefined);
// 6) 목록을 그리기 전에 미리 적는다(층을 한 번도 안 연 기기에서 지워도 안전)
const B3 = { id: B.id, siteName: B.siteName, round: B.round };
const env3 = makeEnv([{ id: A.id, siteName: A.siteName, round: A.round }, B3]);
assert.strictEqual(env3.pinDuplicateFloorScopes(), 1);
assert.strictEqual(B3.floorScopeDong, 'b_bldg-1796120811311');

// 7) 다른 기기로 가는 칸
const mm = require('../js/core/building-meta-merge.js');
assert.ok(mm.KEYS.includes('floorScopeDong'), 'floorScopeDong 은 건물 정보 병합 칸');
assert.ok(/'roundDone', 'floorScopeDong', 'floorScopeSite', 'floorScopeRound'\n\s*\];/.test(app), 'app.js 예비 KEYS 에도');

// 8) 회차 목록: 같은 회차 건물을 모두 그리고, 삭제는 그 건물만 / 목록 그리기 전에 칸 고정
const dash = app.slice(app.indexOf('const allBldgs = filterActiveBuildings(window.state.buildings, window.state.deletedBuildingIds);'));
assert.ok(/window\.pinDuplicateFloorScopes\(\)/.test(dash.slice(0, 600)), '목록 그리기 전에 칸 고정');
assert.ok(/return members\.map\(\(b0, mi\) => \{/.test(app), '같은 회차 건물 모두');
assert.ok(/dupCount > 1\s*\n\s*\/\/[^\n]*\n\s*\? `<button[^`]*data-action="dong-delete" data-bldg-id="\$\{safeId\}"/.test(app), '여럿이면 그 건물만 삭제');

// 9) 2026-12-11 동 이름 바꾸기: 원래 칸을 고정('-' = 동 칸 없음)하면 이름이 바뀌어도 같은 경로
const P1 = { id: 'bldg-p1', siteName: '이름바꿈', round: '2026년_하반기', floorScopeDong: '-' };
const env4 = makeEnv([P1]);
assert.strictEqual(env4.getFloorScopeRef(P1, '1F').path, 'safety_app/c1/sites/이름바꿈/rounds/2026년_하반기/floors/1F');
P1.floorScopeDong = '101동';
assert.strictEqual(env4.getFloorScopeRef(P1, '1F').path, 'safety_app/c1/sites/이름바꿈/rounds/2026년_하반기/dongs/101동/floors/1F');
assert.ok(/await window\.pinFloorScopeBeforeDongRename\(bldg\)[\s\S]{0,700}bldg\.dong = dong;/.test(app), '이름 바꾸기 전에 칸 고정');
assert.ok(/await window\.pinFloorScopeBeforeDongRename\(bldg\)[\s\S]{0,400}pinSiteFloorScopesBeforeDongChange\(bldg\)/.test(app), '같은 현장 건물 칸도 고정');
assert.ok(/if \(isSiteMultiDong\(site\)\) return 0;/.test(extractFunction(app, 'function pinSiteFloorScopesBeforeDongChange(')), '이미 여러 동이면 고정 안 함');
assert.ok(/if \(!doc \|\| !doc\.exists\) \{[\s\S]{0,200}recoverMovedFloorScope\(bldg, floorCode\)/.test(app), '빈 층이면 예전 칸 찾기');
const pinFn = extractFunction(app, 'async function pinFloorScopeBeforeDongRename(');
assert.ok(/if \(checked && !found\) return 'empty';/.test(pinFn), '서버 칸이 비면 고정 안 함(되돌리기 복구)');

console.log('test-floor-scope-pin: ok');
