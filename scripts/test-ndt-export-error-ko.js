'use strict';
// 2026-12-13 점검 목록 2차: 비파괴 CSV(B11)·처짐 배지(B12)·한글 오류 안내(I9)·건물 ID(B17)·Data URL 한글(B18)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');

// ---- B11: CSV 셀 큰따옴표 이스케이프, 옛 속성(valuesText·avgValue·status)으로 강도·탄산화를 안 내보냄 ----
{
    const ndtExportText = new Function(extractFunction(app, 'function ndtExportText(') + '; return ndtExportText;')();
    // 정규식 안 큰따옴표 때문에 extractFunction 대신 줄 단위로 자른다
    const csvStart = app.indexOf('    function ndtCsvCell(');
    const csvSrc = app.slice(csvStart, app.indexOf('\n    }\n', csvStart) + 6);
    const ndtCsvCell = new Function('ndtExportText', csvSrc + '; return ndtCsvCell;')(ndtExportText);
    assert.strictEqual(ndtCsvCell('2" 배관'), '"2"" 배관"');
    assert.strictEqual(ndtCsvCell(undefined), '""', 'undefined는 빈칸');
    assert.strictEqual(ndtCsvCell(null), '""');
    assert.strictEqual(ndtCsvCell(NaN), '""');
    assert.strictEqual(ndtCsvCell(24), '"24"');
    const sections = extractFunction(app, 'function buildNdtExportSections(');
    assert.ok(!/valuesText|item\.status\b/.test(sections), '강도·탄산화에 옛 속성을 쓰지 않음');
    // 2026-12-13 [B50] 강도·탄산화 칸은 엑셀·PDF 공용 ndtStrengthCarbTable 에서
    const scTable = extractFunction(app, 'function ndtStrengthCarbTable(');
    assert.ok(/ndtStrengthCarbTable\('강도'/.test(sections) && /ndtStrengthCarbTable\('탄산화'/.test(sections), '엑셀은 공용 표를 씀');
    assert.ok(!/valuesText|item\.status\b/.test(scTable), '공용 표도 옛 속성을 쓰지 않음');
    assert.ok(/'설계기준강도\(MPa\)', '추정강도\(MPa\)'/.test(scTable) && /'탄산화깊이\(mm\)', '피복두께\(mm\)'/.test(scTable));
    assert.ok(/'플랜지1', '플랜지2', '플랜지3'/.test(sections) && !/플렌지/.test(sections), '플랜지 표기');
    const csv = extractFunction(app, 'function exportNdtCurrentFloorCsv(');
    assert.ok(!/currentBuildingId\}_/.test(csv) && /비파괴조사결과_\$\{bName\}/.test(csv), '파일명은 건물 이름');
    const dl = extractFunction(app, 'function ndtExportDownloadBlob(');
    assert.ok(/setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 10000\)/.test(dl), '주소 해제 지연');
}

// ---- B12: 처짐 배지는 480 기준, 기울기 배지는 750 기준 ----
{
    const src = extractFunction(app, 'function ndtGradeBadgeHtml(');
    const tableStart = app.indexOf('const NDT_GRADE_RANGE_TEXT = {');
    const tableEnd = app.indexOf('};', tableStart) + 2;
    const badge = new Function(app.slice(tableStart, tableEnd) + '\n' + src + '; return ndtGradeBadgeHtml;')();
    assert.ok(badge('a등급', 'member').includes('1/480이상') && !badge('a등급', 'member').includes('750'));
    assert.ok(badge('a등급', 'tilt').includes('1/750이상'));
    assert.ok(badge('c등급', 'member').includes('1/240'));
    assert.ok(/class="badge ndt-grade-badge g-c"/.test(badge('c등급', 'tilt')), '색은 CSS 클래스');
    assert.strictEqual(badge('', 'tilt'), '');
    assert.ok(!/color:#4ade80/.test(extractFunction(app, 'function renderNdtSummaryTable(')), '결과표에 다크용 형광색 직접 지정 없음');
}

// ---- I9: 한글 오류 안내 ----
{
    const { describeErrorKo } = require(path.join(root, 'js', 'core', 'error-ko.js'));
    assert.ok(describeErrorKo({ name: 'QuotaExceededError', message: 'The quota has been exceeded.' }).includes('저장공간'));
    assert.ok(describeErrorKo(new TypeError('Failed to fetch')).includes('네트워크'));
    assert.ok(describeErrorKo({ name: 'PasswordException', message: 'No password given' }).includes('암호'));
    assert.ok(describeErrorKo(new Error('Invalid PDF structure')).includes('손상'));
    assert.strictEqual(describeErrorKo(new Error('도면을 그림으로 바꾸지 못했습니다')), '도면을 그림으로 바꾸지 못했습니다', '한글 오류는 그대로');
    assert.ok(describeErrorKo(new Error('weird xyz')).includes('(weird xyz)'));
}

// ---- B17: 같은 밀리초에도 건물 ID가 겹치지 않음 ----
{
    const src = extractFunction(app, 'function makeUniqueBuildingId(');
    const make = new Function('window', 'Date', 'let _lastBuildingIdTs = 0;\n' + src + '; return makeUniqueBuildingId;');
    const win = { state: { buildings: [{ id: 'bldg-1000' }] } };
    const fixedDate = { now: () => 1000 };
    const f = make(win, fixedDate);
    const a = f(); const b = f(); const c = f();
    assert.ok(a !== 'bldg-1000' && new Set([a, b, c]).size === 3, 'ID 중복 없음');
    assert.ok(!/const newBuildingId = 'bldg-' \+ Date\.now\(\)/.test(app), 'Date.now()만 쓰는 곳이 남지 않음');
}

// ---- B18: 비-base64 Data URL 한글 바이트 ----
{
    const src = fs.readFileSync(path.join(root, 'js', 'core', 'firebase-storage-assets.js'), 'utf8');
    assert.ok(/new TextEncoder\(\)\.encode\(decoded\)/.test(src));
}

// ---- B14: 기준점 두 개가 가까우면 다시 받기 ----
{
    const click = extractFunction(app, 'function handleCadCalibrationClick(');
    assert.ok(/첫 번째 기준점과 너무 가깝습니다/.test(click));
    const fin = extractFunction(app, 'async function finishCad2PointCalibration(');
    assert.ok(/candidateModes\.length === 0/.test(fin));
}

console.log('test-ndt-export-error-ko: ok');
