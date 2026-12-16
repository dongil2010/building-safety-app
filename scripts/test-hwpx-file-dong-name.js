'use strict';
// 2026-12-16 「한글 출력할때 현장명+동 이름 인데 동이름 만 나오게」
//  1) 한글 파일 이름은 동 이름만(동이 없는 현장은 현장명 그대로)
//  2) 현장명은 한글 문서 정보에 남겨 「보고서 요약」이 다른 현장의 같은 동 이름과 섞지 않는다
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
const page = read('js/report/summary-page.js');

const ctx = {};
vm.createContext(ctx);
vm.runInContext([
    'function normalizeSiteVaultKey(', 'function normalizeDongLabel(', 'function inferSiteAndDongFromName(',
    'function getBuildingSiteName(', 'function getBuildingDongLabel(', 'function hwpxFileDongName(',
    'async function stampHwpxBuildingName('
].map((h) => extractFunction(app, h)).join('\n'), ctx);
vm.runInContext(['function sourceNameFromHpf(', 'function guessMeta('].map((h) => extractFunction(page, h)).join('\n'), ctx);

// ---- 1) 파일 이름 ----
const name = (b) => ctx.hwpxFileDongName(b);
assert.strictEqual(name({ name: '🏢 상일여고 본관', siteName: '상일여고', dong: '본관' }), '본관');
assert.strictEqual(name({ name: '🏢 행복아파트 101동', siteName: '행복아파트', dong: '101동' }), '101동');
assert.strictEqual(name({ name: '🏢 행복아파트 101동' }), '101동', '동 칸이 없는 예전 건물');
assert.strictEqual(name({ name: '🏢 상일여고', siteName: '상일여고', dong: '' }), '상일여고', '동이 없으면 현장명');
assert.strictEqual(name({ name: '🏢 광주 치평동', siteName: '광주 치평동', dong: '' }), '광주 치평동', '현장명이 동으로 끝나도 자르지 않는다');
assert.strictEqual(name({}), '건축물');

const dongs = extractFunction(app, 'async function exportHwpxSurveyTableDongs(');
assert.ok(dongs.includes("fileName: parts.map((p) => hwpxFileDongName(p.bldg)).join('_'),"), '여러 동: 동 이름만 잇는다');
['async function exportHwpxSurveyTable3(', 'async function exportHwpxSurveyTable12('].forEach((h) => {
    assert.ok(extractFunction(app, h).includes('(dongOpts && dongOpts.fileName) || hwpxFileDongName(bldg)'), h + ' 파일 이름');
});
assert.ok(extractFunction(app, 'async function exportHwpxSurveyTable12(').includes('await stampHwpxBuildingName(zip, (dongOpts && dongOpts.fullName)'));

// ---- 2) 문서 정보 ↔ 보고서 요약 ----
const hpfOf = (subject) => '<opf:metadata><opf:title>제목</opf:title><opf:meta name="creator" content="text">.</opf:meta>'
    + subject + '<opf:meta name="description" content="text" xml:space="preserve">\n</opf:meta></opf:metadata>';
const stamp = async (hpf, full) => {
    const files = { 'Contents/content.hpf': hpf };
    await ctx.stampHwpxBuildingName({
        file: (p, v) => (v === undefined ? (files[p] == null ? null : { async: async () => files[p] }) : (files[p] = v))
    }, full);
    return files['Contents/content.hpf'];
};
(async () => {
    const blank = '<opf:meta name="subject" content="text"/>';
    const file = 'A동_상태조사표_전체층_20261216.hwpx';
    const metaOf = async (full) => ctx.guessMeta(file, ctx.sourceNameFromHpf(await stamp(hpfOf(blank), full)));

    const one = await metaOf('상일여고 A동');
    const two = await metaOf('치평중 A동');
    assert.strictEqual(one.buildingName, '상일여고 A동');
    assert.strictEqual(one.roundLabel, '2026년 하반기');
    assert.notStrictEqual(one.buildingName, two.buildingName, '다른 현장의 같은 동 이름이 섞이지 않는다');

    // 특수문자: XML이 깨지지 않고, 예전 파일 이름에서 읽던 건물명과 같다(전에 저장한 작업이 이어진다)
    const odd = 'A&B <신관>(1) $& 101동';
    const out = await stamp(hpfOf(blank), odd);
    assert.ok(out.includes('A&amp;B &lt;신관&gt;(1) $&amp; 101동'));
    assert.strictEqual(ctx.sourceNameFromHpf(out), odd);
    const oldFile = odd.replace(/[^a-zA-Z0-9가-힣_-]/g, '_') + '_상태조사표_전체층_20261216.hwpx';
    assert.strictEqual(ctx.guessMeta(file, odd).buildingName, ctx.guessMeta(oldFile).buildingName);

    // 이미 값이 있으면 바꾸고 하나만 남는다 / 예전 파일(빈 값)은 지금처럼 파일 이름으로
    const twice = await stamp(out, '다른현장 B동');
    assert.strictEqual(twice.split('name="subject"').length, 2);
    assert.strictEqual(ctx.sourceNameFromHpf(twice), '다른현장 B동');
    assert.strictEqual(ctx.sourceNameFromHpf(hpfOf(blank)), '');
    assert.strictEqual(ctx.guessMeta('상일여고_A동_상태조사표_전체층_20260301.hwpx', '').buildingName, '상일여고 A동');
    console.log('test-hwpx-file-dong-name: ok');
})().catch((e) => { console.error(e); process.exit(1); });
