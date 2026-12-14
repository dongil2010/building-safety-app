'use strict';
/** 2026-12-14 점검 목록 6차 [B63~B70·T32~T34·I28~I30·U36~U38] — 고친 자리 확인 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const { extractFunction } = require('./lib-extract-fn');

const p05 = read('app/05-ndt-strength.js');
const p06 = read('app/06-defect-edit.js');
const p11 = read('app/11-cad-import.js');
const p16 = read('app/16-backup-auth-init.js');

// ---- [B63] 회차 일괄 작업: 시각·동기화 대상·전체 층 되돌리기 ----
const promote = extractFunction(p06, 'async function promotePreviousRoundToCurrentBulk(');
assert.ok(/pushDefectHistory\(keys\)/.test(promote) && /touchDefectUpdatedAt\(d\)/.test(promote) && /markFloorKeyDirty\(k\)/.test(promote), '전회차→현회차: 시각·층 표시·전체 층 되돌리기');
const clearCO = extractFunction(p06, 'async function clearCarriedOverBulk(');
assert.ok(/pushDefectHistory\(keys\)/.test(clearCO) && /touchDefectUpdatedAt\(d\)/.test(clearCO) && /markFloorKeyDirty\(k\)/.test(clearCO), '전회차 체크 해제');
// [U36] 숫자 입력 대신 선택 창
assert.ok(/window\.appChoose\(/.test(clearCO) && !/appPrompt/.test(clearCO), '해제 범위는 선택 창');
assert.ok(/touchDefectUpdatedAt\(d\)/.test(extractFunction(p06, 'async function executeSurveyRoundReassign(')), '회차 재지정');
assert.ok(/touchDefectUpdatedAt\(d\)/.test(extractFunction(p05, 'function stampDefectsLeavingRound(')), '다음 회차로 떠나기');
const archive = extractFunction(p06, 'async function archiveDefectPhotosToPrevRound(');
assert.ok(/recordDefectPhotoState\(d, oldPhotoIds, \[\]\)/.test(archive) && /stampDefectPhotosChangedIfSafe\(d\)/.test(archive), '현차 사진 비움 기록');

// ---- [B64] 겹친 마킹 정리: 묘비·사진 ----
const twins = extractFunction(p05, 'function dropOverlappingRoundTwins(');
assert.ok(/trackDefectDeletion\(k, d\.id, d\)/.test(twins) && /deleteAllPhotosForDefect\(d, \{ deferCloudFloorKey: k \}\)/.test(twins), '겹친 마킹 묘비·사진');

// ---- [B65] 백업 삭제: 다른 건물·점검이 쓰는 사진 보호 ----
{
    const src = extractFunction(p16, 'function photoIdsUsedOutsideBuilding(') + '\n' + extractFunction(p16, 'function defectPhotoIdsOfList(');
    const window = { state: { defects: {
        A_1F: [{ id: 'a1', photoIds: ['a1_u1'] }],
        B_1F: [{ id: 'b1', photoIds: ['a1_u1', 'b1_u1'], prevRoundPhotoIds: ['b1_prev_u1'] }]
    } } };
    const defectPhotoIdList = (e, n, kind) => (kind ? (e.prevRoundPhotoIds || []) : (e.photoIds || [])).slice(0, n);
    const f = new Function('window', 'defectPhotoIdList', src + '; return photoIdsUsedOutsideBuilding;')(window, defectPhotoIdList);
    const used = f('A');
    assert.ok(used.has('a1_u1') && used.has('b1_prev_u1') && !used.has('nope'), '다른 건물이 쓰는 사진은 남김');
    assert.ok(!f('B').has('b1_u1'), '그 건물 자신의 사진은 빼고 셈');
}
assert.ok(/photoIdsUsedOutsideBuilding\(backup\.buildingId/.test(extractFunction(p16, 'async function deleteBuildingBackup(')), '백업 삭제에 적용');

// ---- [B66] 비파괴 사진 못 찾음 캐시 ----
assert.ok(/result\.restoredNdt[\s\S]{0,300}getStrengthPhotoDocId\(bldg\.id, pid\)/.test(extractFunction(p16, 'async function restoreBuildingBackup(')), '되살린 비파괴 사진 캐시 해제');

// ---- [B67] 스르륵 업데이트 ?v= 유지 ----
const P = require(path.join(root, 'js', 'core', 'offline-precache.js'));
assert.deepStrictEqual(P.localAssetsOf('<script src="app.js?v=9"></script>', { keepQuery: true }), ['app.js?v=9']);

// ---- [B68] 마킹 위치 맞추기 ----
assert.ok(/window\.endDrawingAlign = endDrawingAlign;/.test(p11), 'endDrawingAlign 노출');
assert.ok(/window\.drawingAlignState && typeof window\.endDrawingAlign === 'function'\) window\.endDrawingAlign\(\)/.test(read('app/02-buildings.js')), '탭 전환 때 닫기');
assert.ok(/finally \{\s*st\.busy = false;\s*\}/.test(extractFunction(p11, 'async function confirmDrawingAlign(')), '확정 잠금은 finally에서 풂');

// ---- [B69] 탈퇴 비밀번호 그대로 ----
const delAcc = p16.slice(p16.indexOf('window.deleteAccount = async function'), p16.indexOf('window.deleteAccount = async function') + 600);
assert.ok(/const pwd = String\(password \|\| ''\);/.test(delAcc) && !/\.trim\(\)/.test(delAcc.split('if (!pwd)')[0]), '비밀번호 trim 안 함');

// ---- [B70] 요약 원인 일관 ----
const sc = read('js/report/summary-core.js');
assert.ok(/g\.rep\.content, mergedCauseOf\(g\.rep, g\.items\) \|\| g\.cause \|\| '-', g\.repair\.short/.test(sc), '원인 및 보수방안 표');
assert.ok(/opinionLine\(g\.rep\.content, mergedCauseOf\(g\.rep, g\.items\) \|\| g\.cause\)/.test(sc), '책임기술자 의견');

// ---- [T32] ----
assert.ok(/유일한 관리자는 내보낼 수 없습니다/.test(p16) && !/유일한 관리자는 보낼 수/.test(p16));
// ---- [T33] ----
const cam = read('android/app/src/main/java/kr/buildingsafety/inspection/camera/CustomCameraActivity.java');
assert.ok(!/fail\([^)]*getMessage\(\)/.test(cam), '카메라 영문 예외 안 보임');
// ---- [T34] ----
const undo = extractFunction(p06, 'function restoreDefectPhotosAfterUndo(');
assert.ok(/deferredDeletePhotoIdSet\(\)/.test(undo) && /return missing;/.test(undo), '클라우드에 남은 사진은 복원 못함으로 안 셈');
assert.ok(/function deferredDeletePhotoIdSet\(/.test(p16));

// ---- [I28] 가입 실패 정리 ----
assert.ok(/made\.joinCode\) await tryDel\(db\.collection\('joinCodes'\)/.test(p16) && /made\.companyRef\) await tryDel\(made\.companyRef\)/.test(p16), '고아 회사·가입 코드 정리');
assert.strictEqual((p16.match(/window\._explicitAuth = false;   \/\/ 2026-12-14 \[I28\]/g) || []).length, 2, '두 가입 함수 모두 _explicitAuth 복구');

// ---- [I29] 다크 모드 패널 ----
const css = read('styles.css');
['.grid-lines-panel', '.report-review-panel', '.area-tool-panel', '.stats-panel', '.survey-find-bar', '.map-selected-defect-popup', '.detail-loc-popup', '.sk-card']
    .forEach((c) => assert.ok(new RegExp('body\\.theme-dark [^{]*' + c.replace('.', '\\.')).test(css), c + ' 다크 대응'));
assert.ok(!/background:#f8fafc; border:1px solid #cbd5e1; padding:0\.6rem/.test(p16), '회원 승인 카드 테마 변수');

// ---- [I30] 되돌리기 전차 사진 ----
assert.ok(/recordDefectPrevPhotoState\(d, prevIdsBefore, prevIdsAfter\)/.test(extractFunction(p06, 'function reconcileDefectHistoryJump(')), '되돌리기 전차 사진 기록·캐시');

// ---- [U37] 백업 목록·비교 ----
assert.ok(/id="bbOnlyChanged" checked/.test(p16) && /bb-kind-badge/.test(p16) && /buildingBackupFilter/.test(p16), '차이 있는 층만·자동/수동·검색');
// ---- [U38] 측정값 복사 ----
assert.ok(/data-ms-copy=/.test(p11) && /async function copyMeasureText\(/.test(p11), '측정값 눌러 복사');

console.log('test-audit-2026-12-14b: ok');
