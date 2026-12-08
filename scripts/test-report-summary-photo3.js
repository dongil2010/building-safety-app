/**
 * 보고서 요약 새 방식 「사진 골라 3장 만들기」(js/report/summary-photo3.js) 테스트 (node)
 * 결함종류별 묶기, 고른 사진 → 한글 출력 내용, ③ 표만 남기는 한글 파일.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { readZip } = require('./lib/mini-zip.js');
const core = require('../js/report/summary-core.js');
const P = require('../js/report/summary-photo3.js');
const H = require('../js/report/summary-hwpx.js');
const V = require('../js/shared/hwpx-validate.js');

// 층 하나, 조사표 행: 번호/위치/조사내용/크기/구조/비구조/진행/누수/원인/비고
const row = (no, content, size, struct, cause, remark) => [String(no), 'X1', content, size || '-', struct ? '○' : '', struct ? '' : '○', '', '', cause || '-', remark || '-'];
const defects = core.buildDefects([{
    floorLabel: '지하1층',
    rows: [
        row(1, '슬래브 균열', '0.3/1.0', true, '건조수축', '사진1'),
        row(2, '보 균열', '0.6/1.0', true, '하중', '사진2'),
        row(3, '기둥 백태', '-', true, '누수', '사진3'),
        row(4, '슬래브 균열', '0.2/1.0', true, '건조수축', '-'),
        row(5, '블록벽체 균열', '0.5/1.0', false, '건조수축', '사진4'),
        row(6, '기둥 상태양호', '-', true, '-', '사진5')
    ],
    photos: { 1: 'img1', 2: 'img2', 3: 'img3', 4: 'img4', 5: 'img5' }
}]);

// 구조체: 사진 있는 결함만, 균열은 부재별(폭 큰 보 균열이 위), 양호는 맨 끝
const g = P.typeGroups(defects, 'structure');
assert.deepStrictEqual(g.map((x) => x.type), ['보 균열', '슬래브 균열', '백태', '양호']);
assert.strictEqual(g[1].count, 1, '사진 없는 균열은 빠진다');
assert.strictEqual(g[0].show, 2, '균열은 부재별 2장');
assert.strictEqual(g[2].show, 3, '나머지는 3장');
assert.strictEqual(P.crackMemberOf({ content: '기둥-벽체 이격' }), '기둥·보-벽체 이격');
assert.strictEqual(P.crackMemberOf({ content: '바닥 균열' }), '바닥 균열');
assert.strictEqual(P.crackMemberOf({ content: '조적벽체 수직균열' }), '조적벽체 균열');
// 누수 표시가 된 균열은 누수 후보에도 나온다
const leakD = Object.assign({}, defects[0], { id: 'L', leak: true });
assert.deepStrictEqual(P.typeGroups([leakD], 'structure').map((x) => x.type), ['슬래브 균열', '누수']);
assert.strictEqual(P.slotsOf('structure'), 4);
assert.strictEqual(P.slotsOf('exterior'), 2);

// 하중조사: 앱 전경사진에서 고른다
const ovG = P.typeGroups(defects, 'load', [{ key: 'ov1', caption: '옥상 전경' }]);
assert.strictEqual(ovG.length, 1);
assert.strictEqual(ovG[0].items[0].photoIds[0], 'ov1');
const ovPick = P.newPick(ovG[0].items[0], 'ov1');
assert.deepStrictEqual([ovPick.line, ovPick.caption, ovPick.op], ['옥상 전경', '옥상 전경', '']);
assert.deepStrictEqual(P.typeGroups(defects, 'load', []), []);

// 고르기 → 조사결과·사진 설명·의견
const pk = P.newPick(g[0].items[0], 'img2');
assert.strictEqual(pk.line, '지하1층 보 균열 (균열폭:0.6mm)');
assert.strictEqual(pk.caption, '지하1층 보 균열');
assert.ok(/하중 등에 의한 결함으로 판단됨/.test(pk.op));
const good = P.newPick(g[3].items[0], 'img5');
assert.strictEqual(good.op, '', '양호는 의견 줄 없음');

const meta = { buildingName: '시험건물', roundLabel: '2026년 하반기' };
const picks = { structure: [pk, Object.assign({}, pk, { op: pk.op }), good], load: [{ id: '', photo: '', line: '옥상층 : 추가 중량물 없음', caption: '', op: '' }] };
const op = P.opinionOf('structure', picks.structure, meta);
assert.strictEqual(op.split('\n').length, 2, '같은 의견 줄은 한 번만');
assert.ok(/^․ 시험건물에 대하여 실시한 2026년 하반기 점검 중 구조체/.test(op));
assert.ok(/양호한 것으로/.test(P.opinionOf('aux', [], meta)));

const model = P.buildModel(picks, meta, { structure: '없음' }, { nonStructure: '직접 쓴 의견' }, defects);
// ④ 부분별 점검결과: 분류·손상유형마다 한 줄, 고른 결함이 대표
assert.deepStrictEqual(model.partRows.map((r) => r.cells[1]), ['균열', '백태', '균열']);
assert.strictEqual(model.partRows[0].cells[3], '보 균열');
assert.strictEqual(model.cats.structure.lines.length, 2, '같은 문구는 한 줄만');
assert.strictEqual(model.cats.structure.photos.length, 3);
assert.strictEqual(model.cats.structure.major, '없음');
assert.strictEqual(model.cats.aux.major, '해당사항 없음');
assert.strictEqual(model.cats.nonStructure.opinion, '직접 쓴 의견');
assert.deepStrictEqual(model.cats.load.photos, []);
assert.strictEqual(model.cats.load.lines[0].text, '옥상층 : 추가 중량물 없음');

// 사진 자리를 넘겨 고르면 넘친 것은 글만(사진 칸에는 앞의 것만)
const over = P.buildModel({ exterior: [pk, Object.assign({}, pk, { photo: 'a', line: '둘' }), Object.assign({}, pk, { photo: 'b', line: '셋' })] }, meta);
assert.strictEqual(over.cats.exterior.lines.length, 3);
assert.deepStrictEqual(over.cats.exterior.photos.map((x) => x.key), ['img2', 'a']);

// 한글 파일: ③ 외관조사 표 8개만 남고 다른 장은 빠진다
const tpl = readZip(fs.readFileSync(path.join(__dirname, '..', 'templates', 'hwpx_report_summary.hwpx')));
const tplFiles = {};
Object.keys(tpl).forEach((k) => { tplFiles[k] = /\.(xml|hpf|rdf|txt)$/.test(k) || k === 'mimetype' ? tpl[k].toString('utf8') : tpl[k]; });
const files = H.buildFiles(tplFiles, model, {}, { surveyOnly: true });
const sec = files['Contents/section0.xml'];
assert.ok(V.validateSection(sec).ok, '구조 오류');
const body = sec.slice(sec.indexOf('<hp:p'), sec.lastIndexOf('</hs:sec>'));
const kinds = [];
H.topElements(body, 'hp:p').forEach((p) => {
    const px = body.slice(p.start, p.end);
    H.topElements(px, 'hp:tbl').forEach((t) => kinds.push(H.tableKind(H.parseTable(px.slice(t.start, t.end)))));
});
assert.deepStrictEqual(kinds, new Array(8).fill('survey').concat(['part', 'analysis', 'analysis']));
assert.ok(/<hp:secPr\b/.test(sec), '구역 설정 문단은 남는다');
assert.ok(sec.indexOf('주요 외관조사 결과') >= 0);
assert.ok(sec.indexOf('④ 부분별 점검결과') >= 0);
assert.ok(sec.indexOf('⑤ 현장조사 결과분석') >= 0);
assert.ok(!/<hp:t>․ 시험건물/.test(sec.slice(sec.indexOf('⑤ 현장조사'))), '종합결과 의견 칸에는 머리 줄이 없다');
['① 점검 주요결과', '② 실시결과', '⑥ 주요 결함사항', '보고서 본문 요약'].forEach((t) => assert.ok(sec.indexOf(t) < 0, t + ' 가 남아 있다'));
assert.ok(sec.indexOf('지하1층 보 균열 (균열폭:0.6mm)') >= 0);
assert.ok(sec.indexOf('옥상층 : 추가 중량물 없음') >= 0);

// 기존 방식(옵션 없음)은 표 15개 그대로
const allSec = H.buildFiles(tplFiles, Object.assign({ summaryRows: [], partRows: [], causeRows: [], repair: {} }, model), {})['Contents/section0.xml'];
assert.ok(allSec.indexOf('⑥ 주요 결함사항') >= 0);

console.log('test-report-summary-photo3: ok');
