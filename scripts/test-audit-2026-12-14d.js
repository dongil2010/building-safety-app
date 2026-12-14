'use strict';
/** 2026-12-14 점검 목록 11차 [B76~B81·T37·T38·I34~I36·U42~U44] — 고친 자리 확인 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const p01 = read('app/01-base.js');
const p07 = read('app/07-defect-component.js');
const p10 = read('app/10-marking.js');
const p11 = read('app/11-cad-import.js');

// ---- [T38] 조사 (으)로 ----
{
    // (정규식 안의 「]}」 때문에 lib-extract-fn으로는 못 자른다 — 글자로 자름)
    const a = p01.indexOf('    function bsaJosaRo(');
    const b = p01.indexOf('    window.bsaJosaRo = bsaJosaRo;');
    const f = new Function(p01.slice(a, b) + '; return bsaJosaRo;')();
    assert.strictEqual(f('지상 2층'), '으로');
    assert.strictEqual(f('옥탑'), '으로');
    assert.strictEqual(f('지하1층 주차장-2'), '로');
    assert.strictEqual(f('외부'), '로');
    assert.strictEqual(f('1F'), '로');
    assert.strictEqual(f('「기둥」'), '으로', '닫는 괄호는 건너뜀');
    assert.strictEqual(f('「보」'), '로');
    assert.strictEqual(f('창고'), '로');
    assert.strictEqual(f('식당'), '으로');
    assert.strictEqual(f('호텔'), '로', 'ㄹ받침은 로');
}
assert.ok(!/\(으\)로 \$\{mode === 'move'/.test(p10) && /bsaJosaRo\(dstLabel\)/.test(p10), '복사·이동 안내 조사');

// ---- [B76] 층 복사 ----
const tr = extractFunction(p10, 'async function transferSelectedDefectsToFloor(');
assert.ok(/idMap\.set\(d\.id, c\.id\)/.test(tr) && /c\.mergeSourceId = idMap\.get\(c\.mergeSourceId\)/.test(tr), '통합 행 mergeSourceId 재매핑');
assert.ok(/delete c\.photoState; delete c\.prevPhotoState;/.test(tr) && /delete c\.crackGaugeLog; delete c\.crackTipLog;/.test(tr), '지움 기록·게이지 기록 정리');
// ---- [T37] ----
assert.ok(/'마킹을 옮기지 못했습니다: ' \+ bsaErrKo\(e\)/.test(p10));

// ---- [B77] G/B·박스 정리 ----
const gb = extractFunction(p07, 'function applyMemberGbChoice(');
assert.ok(/pushDefectHistory\(Array\.from\(willKeys\)\)/.test(gb) && /markFloorKeyDirty\(k\)/.test(gb), 'G/B 되돌리기·층 표시');
assert.ok(/markFloorKeyDirty\(`\$\{state\.currentBuildingId\}_\$\{state\.currentFloor\}`\)/.test(extractFunction(p10, 'function applyMarkingBoxAutoLayout(')), '박스 정리 층 표시');

// ---- [I34] 행·열 단축키 자판 위치 ----
assert.ok(/e\.code === 'KeyZ'\) && \(ge\.orderUndo \|\| ge\.spacingUndo\)/.test(p10) && /e\.key === 'F' \|\| e\.code === 'KeyF'\) && !e\.ctrlKey/.test(p10));
// ---- [I35] 확인창 대기 중 층 전환 ----
const gp = extractFunction(p10, 'async function onGridPanelClick(');
assert.ok(/const gridKeyAtClick = getGridFloorKey\(\);/.test(gp));
assert.strictEqual((gp.match(/freshAfterConfirm\(/g) || []).length, 3, 'delGroup·renumber·clearAll 모두 다시 읽음');

// ---- [B78]·[U44] 비파괴 벡터 PDF ----
const br = read('js/pdf-vector-bridge.js');
const nd = br.slice(br.indexOf('window.exportCurrentFloorNdtVectorPdf'));
assert.ok(/window\.getNdtCategory\(\)/.test(nd) && /all\.filter\(pickCat\)/.test(nd), '지금 종목만');
assert.ok(/getPdfRefPixelSize/.test(nd) && /stRef\.floorCode === floorCode/.test(nd), '기준 크기');
assert.ok(/_벡터_\$\{ymd\}\.pdf/.test(nd) && !/Date\.now\(\)\}\.pdf/.test(nd), '파일 이름');
const p12 = read('app/12-survey-table.js');
const pin = extractFunction(p12, 'window.buildVectorNdtPinDrawPlan = function(');
assert.ok(!/useCircleTip: true/.test(pin) && /useCircleTip,/.test(pin), '화살표 끝 모양');

// ---- [B79] 내용 비우기 ----
const cl = extractFunction(p11, 'async function clearDefectContentsOnFloor(');
assert.ok(/freshTargets\.forEach/.test(cl) && /!== floorKey\)/.test(cl) && !/targets\.forEach/.test(cl.replace(/freshTargets\.forEach/g, '')));

// ---- [B80]·[U42] 요약 화면 ----
const sp = read('js/report/summary-page.js');
const reset = sp.slice(sp.indexOf("$('btnReset')"), sp.indexOf("$('btnAlignPrev')"));
assert.ok(!/catOverride = \{\}/.test(reset) && !/core\.classify\(d\)/.test(reset), '한 작성안 되돌리기는 분류 옮김을 그대로');
assert.ok(/ev\.target\.value = '';\n        if \(!f\) return;\n        f\.arrayBuffer\(\)\.then\(\(buf\) => loadBuffer/.test(sp) && /ev\.target\.value = '';   \/\/ \[U42\]/.test(sp));
assert.ok(/this\.value = ''; if \(f\) openFile\(f\);/.test(read('js/struct-plan-page.js')));

// ---- [B81]·[U43] 사진 보내기 ----
const pr = read('js/core/photo-relay-native.js');
assert.ok(/if \(await callNative\('senderRetry'/.test(pr) && /return ok;/.test(pr), '다시 연결 성공일 때만 안내');
assert.ok(/plugin\.openWifiSettings\(\)\)\n\s*\.catch/.test(pr), 'Wi-Fi 설정 실패 처리');
assert.strictEqual((pr.match(/makeDiagCopyable\(el\('p', 'relay-diag/g) || []).length, 3, '진단 줄 세 곳 모두 눌러 복사');

// ---- [I36] PC 프로그램 임시 파일 ----
const em = read('electron/main.js');
assert.ok(/if \(tmp\) \{ try \{ if \(fs\.existsSync\(tmp\)\) fs\.unlinkSync\(tmp\);/.test(em));

console.log('test-audit-2026-12-14d: ok');
