#!/usr/bin/env node
'use strict';
/**
 * 모바일 결함위치도 하단 툴바(#mobileMapFabBar):
 * - 쓸모 없어진 「일괄 수정」(mobileBtnBulkEditSelected) · 「통합」(mobileBtnMergeSelected) 제거
 * - 대신 「도면편집」(mobileBtnEditFloorDrawing) 배치해 도면 편집창(drawing-editor.js) 실행
 * - PC 툴바의 일괄 수정 · 통합 · 도면 편집과 모바일 통합해제(mobileBtnUnmergeSelected)는 유지
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const editorJs = fs.readFileSync(path.join(ROOT, 'js', 'shared', 'drawing-editor.js'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

function sliceBetween(src, startNeedle, endNeedle) {
    const s = src.indexOf(startNeedle);
    assert.ok(s >= 0, 'missing: ' + startNeedle);
    const e = src.indexOf(endNeedle, s + startNeedle.length);
    assert.ok(e > s, 'missing end after ' + startNeedle);
    return src.slice(s, e);
}

const fabHtml = sliceBetween(html, 'id="mobileMapFabBar"', '</nav>');
const editBtnMatch = fabHtml.match(/<button\b[^>]*id="mobileBtnEditFloorDrawing"[^>]*>[\s\S]*?<\/button>/);
assert.ok(editBtnMatch, '하단 툴바에 mobileBtnEditFloorDrawing 버튼이 있어야 함');
assert.ok(editBtnMatch[0].includes('<span>도면편집</span>'), '도면편집 라벨 포함');
const editOpenTag = editBtnMatch[0].match(/<button\b[^>]*>/)[0];
assert.ok(!/\bhidden\b/i.test(editOpenTag), 'mobileBtnEditFloorDrawing 은 기본 표시(hidden 아님)');
assert.ok(!/\bdisabled\b/i.test(editOpenTag), 'mobileBtnEditFloorDrawing 은 기본 활성(disabled 아님)');

assert.ok(!html.includes('mobileBtnBulkEditSelected'), '모바일 일괄 수정 버튼 제거');
assert.ok(!html.includes('mobileMapBulkEditLabel'), '모바일 일괄 수정 라벨 제거');
assert.ok(!html.includes('mobileBtnMergeSelected'), '모바일 통합 버튼 제거');
assert.ok(fabHtml.includes('id="mobileBtnUnmergeSelected"'), '모바일 통합해제 버튼 유지');

['btnBulkEditSelectedDefects', 'btnMergeSelectedDefects', 'btnUnmergeSelectedDefects', 'btnEditFloorDrawing'].forEach((id) => {
    assert.ok(html.includes('id="' + id + '"'), 'PC 툴바 ' + id + ' 유지');
});

const bindStart = editorJs.indexOf('function bindButton()');
const bindBody = editorJs.slice(bindStart, editorJs.indexOf('window.BSA', bindStart));
assert.ok(bindBody.includes("'btnEditFloorDrawing'") && bindBody.includes("'mobileBtnEditFloorDrawing'"),
    'drawing-editor.js 가 PC·모바일 도면편집 버튼을 모두 바인딩');
assert.ok(bindBody.includes('open()'), '도면편집 버튼 클릭 시 open() 호출');

assert.ok(!app.includes('mobileBtnBulkEditSelected'), 'app.js 에서 mobileBtnBulkEditSelected 제거');
assert.ok(!app.includes('mobileBtnMergeSelected'), 'app.js 에서 mobileBtnMergeSelected 제거');
assert.ok(app.includes("fab.classList.toggle('has-merge', showUnmerge)"), 'app.js 가 showUnmerge 기준으로 has-merge 토글');

console.log('test-mobile-map-bottom-toolbar: ok');
