'use strict';
/** 2026-12-14 점검 목록 10차 [B71~B75·T35·T36·I31~I33·U39~U41] — 고친 자리 확인 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const p03 = read('app/03-canvas.js');
const p04 = read('app/04-ndt-disp.js');
const p08 = read('app/08-defect-presets.js');
const p09 = read('app/09-settings-input-camera.js');
const p14 = read('app/14-extras.js');

// ---- [B71] 게이지 저장: 층 표시·수정 시각·제목·도면 ----
const save = extractFunction(p08, 'function saveNdtCrackMonitorForSelectedDefect(');
const defectBranch = save.slice(save.indexOf("const idx = (state.defects[key] || [])"));
assert.ok(/touchDefectUpdatedAt\(d\)/.test(defectBranch) && /markFloorKeyDirty\(key\)/.test(defectBranch), '결함 연결 게이지: 시각·층 표시');
assert.ok(/ndtCrackMonitorModalTitle/.test(defectBranch) && /drawNdtCanvas\(\)/.test(defectBranch) && /drawCanvas\(\)/.test(defectBranch), '제목·도면 갱신');
assert.ok(/markFloorKeyDirty\(key\)/.test(extractFunction(p08, 'function createCrackGaugeMarkAt(')), '새 게이지 마킹 층 표시');

// ---- [B72] 결함 연결 게이지는 비파괴 도면 기준 대리 항목으로 그리고 고름 ----
assert.ok(/function getCurrentFloorDefectGaugeProxies\(/.test(p08));
assert.ok(/gaugeProxies\.forEach\(\(p\) => drawNdtPin\(ctx, p, gaugeProxies\)\)/.test(p04), 'drawNdtPin으로 그림(비파괴 회전각·게이지 크기)');
assert.ok(/function findNdtPinAt\(vx, vy, listOverride\)/.test(p03), '대리 항목 히트');
assert.strictEqual((p04.match(/findNdtPinAt\(vx, vy, getCurrentFloorDefectGaugeProxies\(\)\)/g) || []).length, 3, '누름·커서·터치 모두 대리 항목으로');
assert.ok(!/findHitPinPart\(vx, vy\)/.test(p04), '결함위치도 히트(다른 결함·필터) 안 씀');
assert.ok(/moved < 6 && defect && defect\.id/.test(p04) && /tapMoved < 14 && !isNdtPinching/.test(p04), '핀 위에서 끌면 도면 이동, 탭이면 팝업');

// ---- [B73] 측정 있는 게이지는 유형이 바뀌어도 ----
const needs = extractFunction(p08, 'function defectNeedsCrackMonitorUi(');
assert.ok(/return crackMonitorHasMeasurements\(defect\)/.test(needs));

// ---- [B74] 층별 현황 점프 탭 전환 ----
const sw = extractFunction(p04, 'function switchNdtCategoryFromSurvey(');
assert.ok(/switchTab\('tab-gauge'\)/.test(sw) && /switchTab\('tab-ndt'\)/.test(sw));

// ---- [B75] 현재 층 엑셀 ----
const xls = p14.slice(p14.indexOf('window.exportToExcel = function'), p14.indexOf("const btnExportExcel = document.getElementById('btnExportExcel')"));
assert.ok(/getSurveyTableSourceDefects\(\)/.test(xls) && /d\._exteriorFloorCode \|\| floorCode/.test(xls) && /외부 전체/.test(xls), '외부 통합·층 이름');
assert.ok(!/window\.state\.currentFloor \|\| ''\)\) 상태조사표/.test(xls), '제목에 층 코드 대신 층 이름');

// ---- [T35] 음성 인식 ----
assert.ok(/SPEECH_ERR_KO/.test(p14) && !/'음성 인식 감지 오류: ' \+ event\.error/.test(p14));
// ---- [T36] ----
const p15 = read('app/15-firebase-sync.js');
assert.ok(!/넣지 못했습니다: [^`]*\(e && e\.message\) \|\| e/.test(p15), '전차 종합결론·비파괴 업로드 한글');
const sp = read('js/struct-plan-page.js');
assert.ok(!/err && err\.message \? err\.message : err/.test(sp) && /function errKo\(/.test(sp), '구조도 화면 한글');
assert.ok(/js\/core\/error-ko\.js/.test(read('struct-plan.html')));

// ---- [I31] 편집기 회전·뒤집기 자판 위치 ----
const de = read('js/shared/drawing-editor.js');
assert.ok(/e\.code === 'KeyR'\)\) act\(e\.shiftKey \? 'rotL' : 'rotR'\)/.test(de) && /e\.code === 'KeyF'\)\) act\('flip'\)/.test(de));

// ---- [I32] 조사표 게이지 구역 ----
const sec = extractFunction(p08, 'function renderSurveyCrackMonitorSection(');
assert.ok(/listExteriorFloorCodesForBuilding\(bid\)/.test(sec) && /isLegacyCrackMonitorDefect\(d\)/.test(sec));

// ---- [I33] 다른 층 게이지 지우기 ----
assert.ok(/deleteNdtItem\(id, \{ floorCode: rec\.floorCode \}\)/.test(p08) && !/if \(rec\.floorCode !== state\.currentFloor\) return;/.test(p08));
assert.ok(/const floorCode = \(options && options\.floorCode\) \|\| state\.currentFloor;/.test(p04));

// ---- [U39] 결함창 바로가기 ----
assert.ok(/id="btnDefectOpenGaugeLog"/.test(read('index.html')) && /btnDefectOpenGaugeLog/.test(p09) && /openNdtCrackMonitorDefect\(d\.id, floor\)/.test(p09));
// ---- [U40] ----
const css = read('styles.css');
assert.ok(/body\.theme-dark #tab-ndt \.gauge-floor-nav-touch \.ndt-touch-cat-btn/.test(css) && /이 층엔 없음 — 층을 누르면 이동/.test(p04));
// ---- [U41] ----
const cam = read('android/app/src/main/java/kr/buildingsafety/inspection/camera/CustomCameraActivity.java');
assert.ok(/private void syncDetailButton\(\)/.test(cam) && /extMode >= 0 \? "노이즈 제거: 야간 처리가 맡음"/.test(cam));

console.log('test-audit-2026-12-14c: ok');
