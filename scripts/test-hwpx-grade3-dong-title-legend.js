/**
 * 2026-11-24 3종 한글 상태조사표
 *  - 여러 동 한 파일: 동 첫 층에만 「N) 동 상태조사표」, 나머지 층은 제목 글자 없음
 *  - 동(건물)마다 마지막 표 밑에 「※ 범례 : B1-지하1층 / 1-지상1층 / … / R-옥상층 / O-외부」
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', '13-report-export.js'), 'utf8');
const s = src.indexOf('            const FLOOR_LEGEND_RESERVE_H');
const e = src.indexOf("return items.length ? `※ 범례 : ${items.join(' / ')}` : '';", s);
assert.ok(s > 0 && e > s, '범례 코드를 찾지 못함');
const block = src.slice(s, src.indexOf('};', e) + 2);

const prefixOf = (fc) => ({ B1F: 'B1', '1F': '1', '2F': '2', '3F': '3', '4F': '4', ROOF: 'R', EXT_1: 'O', 부대시설: 'A' }[fc]);
const raw = { B1F: '지하1층', '1F': '지상1층', '2F': '지상2층', '3F': '지상3층', '4F': '지상4층', ROOF: '옥상층 (ROOF)', EXT_1: '외부1', 부대시설: '부대시설' };
const mk = new Function('floorsData', 'getGrade3FloorPrefix', 'getFloorLabel',
    block + '\nreturn { isDongLastSurveySlot, buildDongFloorLegendText };');

// 여러 동: A동(지하1층~4층·옥상·외부), B동(1~2층·외부)
const A = { rawLabel: (fc) => raw[fc] };
const B = { rawLabel: (fc) => raw[fc] };
const fd = ['B1F', '1F', '2F', '3F', '4F', 'ROOF'].map((fc) => ({ floorCode: fc, dongPart: A }))
    .concat([{ floorCode: 'EXT_1', dongPart: A, exteriorCombined: true }])
    .concat(['1F', '2F'].map((fc) => ({ floorCode: fc, dongPart: B })))
    .concat([{ floorCode: 'EXT_1', dongPart: B, exteriorCombined: true }]);
let f = mk(fd, prefixOf, (fc) => raw[fc]);
assert.deepStrictEqual(fd.map((_, i) => f.isDongLastSurveySlot(i)), [false, false, false, false, false, false, true, false, false, true]);
assert.strictEqual(f.buildDongFloorLegendText(6), '※ 범례 : B1-지하1층 / 1-지상1층 / 2-지상2층 / 3-지상3층 / 4-지상4층 / R-옥상층 / O-외부');
assert.strictEqual(f.buildDongFloorLegendText(9), '※ 범례 : 1-지상1층 / 2-지상2층 / O-외부');

// 한 동(동 정보 없음): 마지막 층 밑에만, 외부 없으면 외부도 없음
const one = ['1F', '2F'].map((fc) => ({ floorCode: fc }));
f = mk(one, prefixOf, (fc) => raw[fc]);
assert.deepStrictEqual(one.map((_, i) => f.isDongLastSurveySlot(i)), [false, true]);
assert.strictEqual(f.buildDongFloorLegendText(1), '※ 범례 : 1-지상1층 / 2-지상2층');

// 제목: 여러 동이면 동 첫 층에만 「N) 동 상태조사표」
assert.ok(src.includes('t.textContent = `${surveyDongTitleNo}) ${curDongPart.dongLabel} 상태조사표 `;'));
// 범례 자리만큼 동 마지막 쪽 표를 줄인다
assert.ok(src.includes('fitSurveyPageRows(destTbl, fitRows, legendReserve)'));

// 2026-12-01 한 동: 층마다 나오던 「N) 층 상태조사표」 머리말 없음
const g3src = src.slice(src.indexOf('async function exportHwpxSurveyTable3('));
assert.ok(!g3src.includes('${titleFloor} 상태조사표'), '한 동 층 머리말이 남아 있음');
// 2026-12-01 사진첩·중점관리 비교사진은 표가 아니라 범례 다음(표 바로 밑에 범례가 남게)
assert.ok(src.includes('floorLegendPara = legendP;'));
assert.ok(src.includes('grade3HwpxCompareAnchorPara = floorLegendPara || lastTblPara;'));

// 2026-12-01 머리말 없는 3종 한글을 다시 가져올 때: 번호 접두사 + 범례로 층 나누기
const imp = fs.readFileSync(path.join(__dirname, '..', 'js', 'shared', 'hwpx-import.js'), 'utf8').replace(/\r\n/g, '\n');
const is = imp.indexOf('    /** 블록 안 「※ 범례');
const ie = imp.indexOf('    /**\n     * @param {ArrayBuffer} buffer');
assert.ok(is > 0 && ie > is);
const im = new Function(imp.slice(is, ie) + '\nreturn { readFloorLegend, splitGrade3ByPrefix };')();
const lg = im.readFloorLegend(['표', '※ 범례 : 1-지상1층', '※ 범례 : B1-지하층 / 1-지상1층 / RF-지붕층 / O-외부']);
assert.deepStrictEqual(lg, { 1: '지상1층', B1: '지하층', RF: '지붕층', O: '외부' });
const rows = ['B1-1', 'B1-2', '1-1', '1-2-1', 'RF-1', 'O-1'].map((no) => ({ no }));
assert.deepStrictEqual(im.splitGrade3ByPrefix(rows, lg, '').map((g) => [g.floorLabel, g.defects.length]),
    [['지하층', 2], ['지상1층', 2], ['지붕층', 1], ['외부', 1]]);
assert.deepStrictEqual(im.splitGrade3ByPrefix(rows, {}, '본관동').map((g) => g.floorLabel),
    ['본관동 지하1층', '본관동 지상1층', '본관동 RF', '본관동 외부']);

console.log('test-hwpx-grade3-dong-title-legend: ok');
