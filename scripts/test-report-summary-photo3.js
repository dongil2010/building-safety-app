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
assert.ok(/^․ 2026년 하반기 점검 중 구조체/.test(op));
assert.ok(/양호한 것으로/.test(P.opinionOf('aux', [], meta)));

const model = P.buildModel(picks, meta, { structure: '없음' }, { nonStructure: '직접 쓴 의견' }, defects);
// ④ 부분별 점검결과: 분류·손상유형마다 한 줄, 고른 결함이 대표
assert.deepStrictEqual(model.partRows.filter((r) => r.cat !== 'load').map((r) => r.cells[1]), ['균열', '백태', '균열']);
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

// 사진 자르기: 칸이 더 넓으면 위아래를 자른다
assert.strictEqual(P.cropFractions(400, 300, 4000, 3000), null);
const fr = P.cropFractions(400, 300, 17000, 10000);
assert.ok(fr.w === 1 && Math.abs(fr.h - (400 / 300) / 1.7) < 1e-9);
const PICX = '<hp:pic><hp:orgSz width="200000" height="150000"/><hp:curSz width="13124" height="9843"/><hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="200000" y="0"/><hc:pt2 x="200000" y="150000"/><hc:pt3 x="0" y="150000"/></hp:imgRect><hp:imgClip left="0" right="41900" top="0" bottom="31350"/><hp:imgDim dimwidth="41900" dimheight="31350"/><hp:sz width="13124" widthRelTo="ABSOLUTE" height="9843" heightRelTo="ABSOLUTE" protect="0"/></hp:pic>';
const cx = P.cropPicXml(PICX, 1, 0.5);
assert.ok(/<hp:orgSz width="200000" height="75000"\/>/.test(cx) && /dimheight="15675"/.test(cx) && /<hc:pt2 x="200000" y="75000"\/>/.test(cx) && /bottom="15675"/.test(cx));

// 의견 칸 줄 간격 180%, 머리 줄에 건물명 없음
assert.ok(/^․ 2026년 하반기 점검 중 구조체/.test(P.opinionOf('structure', [], meta)));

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
assert.ok(!/<hp:t>․ 2026년/.test(sec.slice(sec.indexOf('⑤ 현장조사'))), '종합결과 의견 칸에는 머리 줄이 없다');
const hdr = files['Contents/header.xml'];
const tplCnt = parseInt(/paraProperties itemCnt="(\d+)"/.exec(tplFiles['Contents/header.xml'])[1], 10);
assert.ok(parseInt(/paraProperties itemCnt="(\d+)"/.exec(hdr)[1], 10) > tplCnt, '줄 간격 180% 문단모양이 더해졌다');
const addedIds = [];
hdr.replace(/<hh:paraPr\b[^>]*\bid="(\d+)"[\s\S]*?<\/hh:paraPr>/g, (m, id) => { if (+id >= tplCnt && /value="180"/.test(m)) addedIds.push(id); return m; });
assert.ok(addedIds.length, '줄 간격 180% 문단모양');
assert.ok(addedIds.some((id) => sec.indexOf('paraPrIDRef="' + id + '"') >= 0), '의견 칸이 180% 문단모양을 쓴다');
// 종합결과 표가 길면 행 단위로 나뉘어 각 표가 한 쪽 높이 안
const manyOps = (k) => Array.from({ length: 4 }, (_, i) => Object.assign({}, pk, { line: k + '줄' + i, op: '- ' + k + ' 긴 의견 문장 '.repeat(12) + i }));
const longOp = P.buildModel({ structure: manyOps('가'), nonStructure: manyOps('나'), public: manyOps('다'), interior: manyOps('라') }, meta, {}, {}, defects);
const longSec = H.buildFiles(tplFiles, longOp, {}, { surveyOnly: true })['Contents/section0.xml'];
assert.ok(V.validateSection(longSec).ok);
const lb = longSec.slice(longSec.indexOf('<hp:p'), longSec.lastIndexOf('</hs:sec>'));
const ah = [];
H.topElements(lb, 'hp:p').forEach((p) => {
    const px = lb.slice(p.start, p.end);
    H.topElements(px, 'hp:tbl').forEach((t) => {
        const tx = px.slice(t.start, t.end);
        if (H.tableKind(H.parseTable(tx)) === 'analysis') ah.push(+/<hp:sz\b[^>]*height="(\d+)"/.exec(tx)[1]);
    });
});
assert.ok(ah.length >= 3, '종합결과 표가 나뉘었다: ' + ah.join(','));
assert.ok(ah.every((h) => h <= 60000), '종합결과 표 높이: ' + ah.join(','));
['① 점검 주요결과', '② 실시결과', '⑥ 주요 결함사항', '보고서 본문 요약'].forEach((t) => assert.ok(sec.indexOf(t) < 0, t + ' 가 남아 있다'));
assert.ok(sec.indexOf('지하1층 보 균열 (균열폭:0.6mm)') >= 0);
assert.ok(sec.indexOf('옥상층 : 추가 중량물 없음') >= 0);

// 기존 방식(옵션 없음)은 표 15개 그대로
const allSec = H.buildFiles(tplFiles, Object.assign({ summaryRows: [], partRows: [], causeRows: [], repair: {} }, model), {})['Contents/section0.xml'];
assert.ok(allSec.indexOf('⑥ 주요 결함사항') >= 0);

// 3. 부분별 점검결과: 줄 빼기·칸 고치기
const auto = P.partRowsAuto(picks, defects);
// 결함 없는 분류: 양호 줄, 하중조사: 추가하중 없음 두 줄
{
    const ga = P.partRowsAuto({}, defects.concat([{ id: 'g1', floor: '부대시설', content: '철재난간 상태양호', category: 'aux', good: true, photoIds: [], photoNos: [] }]));
    const aux = ga.filter((r) => r.cat === 'aux');
    assert.deepStrictEqual(aux.map((r) => r.cells.slice(1, 4)), [['-', '부대시설', '철재난간 상태양호']]);
    assert.deepStrictEqual(ga.filter((r) => r.cat === 'load').map((r) => r.cells.slice(1, 4)), [['추가하중', '옥상층', '추가하중 없음'], ['추가하중', '지상층', '추가하중 없음']]);
}
const fin = P.partRowsFinal(picks, defects, { partOff: { [auto[1].key]: true }, partEdits: { [auto[0].key]: { 4: '고친 원인' } } });
assert.strictEqual(fin.length, auto.length - 1);
assert.strictEqual(fin[0].cells[4], '고친 원인');
// 4. 종합결과: 따로 고친 것이 한글 파일 종합결과 표에만 들어간다
const m2 = P.buildModel(picks, meta, {}, {}, defects, '보수 없음', { anaEdits: { structure: { result: '종합 줄1\n종합 줄2', opinion: '- 종합 의견' } }, partOff: { [auto[1].key]: true } });
assert.deepStrictEqual(m2.analysis.structure.lines.map((l) => l.text), ['종합 줄1', '종합 줄2']);
assert.strictEqual(m2.analysis.nonStructure.body, m2.cats.nonStructure.body, '안 고친 분류는 자동');
const s2 = H.buildFiles(tplFiles, m2, {}, { surveyOnly: true })['Contents/section0.xml'];
assert.ok(V.validateSection(s2).ok);
const anaPart = s2.slice(s2.indexOf('⑤ 현장조사'));
assert.ok(anaPart.indexOf('1. 종합 줄1') >= 0 && anaPart.indexOf('- 종합 의견') >= 0 && anaPart.indexOf('1. 보수 없음') >= 0);
assert.ok(s2.slice(0, s2.indexOf('⑤ 현장조사')).indexOf('종합 줄1') < 0, '외관조사 표에는 안 들어간다');
// AI 순수 의견: 원인추정을 프롬프트에 넣지 않는다
const AI = require('../js/report/summary-ai.js');
const prompt = AI.buildPureOpinionPrompt({ catLabel: '구조체', roundLabel: '2026년 하반기', items: [{ text: '지하1층 보 균열', type: '균열', width: 0.6 }], typeCounts: { 균열: 3 } });
assert.ok(/균열폭 0.6mm/.test(prompt) && !/원인추정 /.test(prompt.split('보고서에 싣기로')[1]));
assert.strictEqual(AI.parsePureOpinion('```json\n{"opinion": "균열은 건조수축으로 판단됨.\\n- 전반적으로 양호함."}\n```'), '- 균열은 건조수축으로 판단됨.\n- 전반적으로 양호함.');

// 새 방식 부분별 점검결과 칸 너비
{
    const lb2 = s2.slice(s2.indexOf('<hp:p'), s2.lastIndexOf('</hs:sec>'));
    let widths = null;
    H.topElements(lb2, 'hp:p').forEach((p) => {
        const px = lb2.slice(p.start, p.end);
        H.topElements(px, 'hp:tbl').forEach((t) => {
            const pt = H.parseTable(px.slice(t.start, t.end));
            if (!widths && H.tableKind(pt) === 'part') widths = pt.rows[1].cells.map((c) => c.width);
        });
    });
    assert.deepStrictEqual(widths, [4000, 3500, 4800, 13800, 14042, 2100]);
}

// AI 답의 등급 판정 줄은 뺀다
assert.strictEqual(AI.parsePureOpinion('{"opinion": "- 균열은 건조수축으로 판단됨.\\n- 종합 상태등급은 B등급으로 판단됨.\\n- 전반 평가: C등급"}'), '- 균열은 건조수축으로 판단됨.');
assert.ok(/등급/.test(prompt) && /쓰지 않는다/.test(prompt));

// 사진은 자르거나 줄이지 않고, 넘치면 글 줄 간격을 줄이거나 의견 줄부터 다음 쪽으로(2026-12-08 사용자)
{
    const PIC = '<hp:pic id="1" zOrder="1" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="2" reverse="0">'
        + '<hp:offset x="0" y="0"/><hp:orgSz width="200000" height="150000"/><hp:curSz width="20584" height="15438"/><hp:flip horizontal="0" vertical="0"/>'
        + '<hp:rotationInfo angle="0" centerX="10292" centerY="7719" rotateimage="1"/><hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>'
        + '<hc:scaMatrix e1="0.10292" e2="0" e3="0" e4="0" e5="0.10292" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>'
        + '<hc:img binaryItemIDRef="x" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>'
        + '<hp:sz width="20584" widthRelTo="ABSOLUTE" height="15438" heightRelTo="ABSOLUTE" protect="0"/></hp:pic>';
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const ph = { p1: { picXml: PIC, bytes, ext: 'jpg' }, p2: { picXml: PIC, bytes, ext: 'jpg' }, p3: { picXml: PIC, bytes, ext: 'jpg' }, p4: { picXml: PIC, bytes, ext: 'jpg' } };
    const many = Array.from({ length: 14 }, (_, i) => ({ id: 'x' + i, photo: i < 4 ? 'p' + (i + 1) : '', line: '지상' + i + '층 기둥 균열 및 철근노출 부위 확인 필요한 긴 문구', caption: '사진' + i, op: '- 지상' + i + '층 기둥 균열은 건조수축 및 하중 등에 의한 결함으로 판단되며 추가 관찰이 필요함.' }));
    const mm = P.buildModel({ structure: many }, meta, {}, {}, defects);
    const out = H.buildFiles(tplFiles, mm, ph, { surveyOnly: true });
    const sx = out['Contents/section0.xml'];
    assert.ok(V.validateSection(sx).ok);
    assert.deepStrictEqual(V.checkManifest(out['Contents/content.hpf'], Object.keys(out)), []);
    assert.strictEqual(Object.keys(out).filter((k) => /BinData\/rsphoto/.test(k)).length, 4, '사진 4장만 한 번씩');
    const sb = sx.slice(sx.indexOf('<hp:p'), sx.lastIndexOf('</hs:sec>'));
    const sv = [];
    H.topElements(sb, 'hp:p').forEach((p) => {
        const px = sb.slice(p.start, p.end);
        H.topElements(px, 'hp:tbl').forEach((t) => {
            const tx = px.slice(t.start, t.end);
            if (H.tableKind(H.parseTable(tx)) === 'survey' || /점\s*검\s*내\s*용/.test(tx)) sv.push({ h: +/<hp:sz\b[^>]*height="(\d+)"/.exec(tx)[1], tx });
        });
    });
    assert.strictEqual(sv.length, 9, '구조체 표가 둘로 나뉘었다');
    assert.ok(sv.every((x) => x.h <= 64400), sv.map((x) => x.h).join(','));
    // 사진 칸 높이는 템플릿 그대로(13526)
    assert.ok(/<hp:cellSz width="17450" height="13526"\/>/.test(sv[0].tx), '사진 칸을 줄이지 않았다');
    assert.ok(/책임기술자/.test(sv[1].tx) && !/관련사진/.test(sv[1].tx), '둘째 표는 의견부터');
}

// 공중이용부위: 맨홀·집수정 주위 침하는 도로포장 칸
{
    const pm = P.buildModel({ public: [{ id: '', photo: '', line: '맨홀 주위 침하', caption: '', op: '' }, { id: '', photo: '', line: '집수정 주위 침하', caption: '', op: '' }, { id: '', photo: '', line: '난간 녹 발생', caption: '', op: '' }] }, meta, {}, {}, defects);
    const ps = H.buildFiles(tplFiles, pm, {}, { surveyOnly: true })['Contents/section0.xml'];
    const pub = ps.slice(ps.indexOf('공중 이용 부위'));
    const at = (t) => pub.indexOf(t);
    assert.ok(at('추락방지') < at('난간 녹 발생') && at('난간 녹 발생') < at('도로포장'), '난간은 추락방지');
    assert.ok(at('도로포장') < at('맨홀 주위 침하') && at('도로포장') < at('집수정 주위 침하') && at('집수정 주위 침하') < at('도로부 신축이음부'), '맨홀·집수정은 도로포장');
}

// 부분별 점검결과 발생원인은 대표 결함 자신의 원인(묶음에서 가장 많은 원인이 아니라)
{
    const mk = (id, content, cause) => ({ id, floor: '지상1층', content, cause, category: 'interior', typeKey: '균열', good: false, photoIds: [], photoNos: [] });
    const ds = [mk('w1', '벽체 타일 균열', '타일 시공 미흡 또는 벽체 균열 및 이격'), mk('w2', '벽체 타일 균열', '타일 시공 미흡 또는 벽체 균열 및 이격'), mk('f1', '바닥 타일 균열', '바닥 슬래브 거동 및 타일 시공 미흡')];
    const rows = P.partRowsAuto({ interior: [{ id: 'f1', photo: '', line: '바닥 타일 균열', caption: '', op: '' }] }, ds).filter((r) => r.cat === 'interior');
    assert.deepStrictEqual(rows[0].cells.slice(3, 5), ['바닥 타일 균열', '바닥 슬래브 거동 및 타일 시공 미흡']);
}

// 2026-12-09 원인 통합: 같은 분류 + 같은 부재 + 같은 손상유형의 원인을 모은다(많은 순 최대 3개). 부재가 다르면 따로.
{
    const mk = (id, cat, content, cause) => ({ id, category: cat, content, cause, typeKey: core.typeKeyOf(content), photoIds: ['p' + id] });
    const pool = [
        mk('w1', 'nonStructure', '창 하부 벽체 경사균열', '개구부 주위 응력집중'),
        mk('w2', 'nonStructure', '벽체 수직균열', '건조수축 및 재료적 특성'),
        mk('w3', 'nonStructure', '벽체 수평균열', '건조수축 및 재료적 특성, 주변부재의 구속'),
        mk('w4', 'nonStructure', '조적벽체 균열', '경과년수 증대에 따른 노후화'),
        mk('t1', 'interior', '바닥 타일 균열', '타일 시공 미흡'),
        mk('t2', 'interior', '벽체 타일 균열', '벽체 균열 및 이격')
    ];
    const mc = core.mergedCauseOf(pool[0], pool);
    assert.deepStrictEqual(mc.split(', ').sort(), ['개구부 주위 응력집중', '건조수축 및 재료적 특성', '주변부재의 구속'].sort(), mc);
    assert.ok(mc.startsWith('건조수축'), '많이 나온 원인이 앞: ' + mc);
    assert.strictEqual(core.mergedCauseOf(pool[4], pool), '타일 시공 미흡', '바닥 타일 ≠ 벽체 타일');
    assert.strictEqual(core.mergedCauseOf(pool[3], pool), '경과년수 증대에 따른 노후화', '조적벽체는 벽체와 따로');
    const op1 = P.newPick(pool[0], 'pw1', pool).op;
    assert.ok(/응력집중/.test(op1) && /건조수축/.test(op1) && /등에 의한 결함으로 판단됨/.test(op1), op1);
}
// 2026-12-30 누수 없는 균열에는 다른 균열에서 모은 물 관련 원인(상부 방수층 파손 등)을 넣지 않는다(사용자)
{
    // 조사표 한 줄: 번호/위치/조사내용/크기/구조/비구조/진행/누수/원인/비고
    const row = (no, content, leak, cause) => [String(no), '-', content, '0.2/1.0', '○', '', '', leak ? '○' : '', cause, '사진' + no];
    const make = (rows) => core.buildDefects([{ floorLabel: '지하1층', rows, photos: Object.fromEntries(rows.map((r) => [r[0], 'img' + r[0]])) }]);
    const DS = '건조수축 및 재료적 특성';
    const ds = make([
        row(1, '슬래브 균열', false, DS),
        row(2, '슬래브 균열', false, DS + ', 주변부재의 구속'),
        row(3, '슬래브 균열 및 누수흔적', false, DS + ', 상부 방수층 파손'),
        row(4, '슬래브 균열', true, DS + ', 결함부위 수분유입'),
        row(5, '슬래브 균열', false, DS + ', 상부 배관 누수'),
        row(6, '슬래브 균열', false, '')
    ]);
    assert.ok(ds.every((d) => d.typeKey === '균열' && d.category === 'structure'), '모두 구조체 균열로 묶이는 상황');
    const op = (i) => P.newPick(ds[i], '', ds).op;
    const WATER = /방수|누수|수분/;
    assert.strictEqual(op(0), '- 슬래브 균열은 ' + DS + ', 주변부재의 구속 등에 의한 결함으로 판단됨.', '마른 균열: 물 원인만 빠지고 모으기는 그대로');
    assert.strictEqual(core.mergedCauseOf(ds[5], ds), DS + ', 주변부재의 구속', '자기 원인이 비어도 물 원인은 안 가져옴');
    assert.ok(/상부 방수층 파손/.test(op(2)), '누수흔적이 적힌 균열은 그대로: ' + op(2));
    assert.ok(/수분유입/.test(op(3)), '누수 칸에 표시된 균열은 그대로: ' + op(3));
    // 마른 균열이라도 자기에게 적힌 물 원인은 남고, 남의 물 원인은 안 붙는다
    assert.ok(/상부 배관 누수/.test(op(4)) && !/방수층|수분유입/.test(op(4)), op(4));

    // 의견 · 부분별 점검결과 · 원인 및 보수방안이 서로 같은 원인
    const texts = (id) => {
        const g = core.buildGroups(ds, [id]);
        return { op: core.buildOpinion('structure', g, {}), part: core.buildPartRows(g)[0].cells[4], cause: core.buildCauseRows(g)[0].cells[2] };
    };
    const dry = texts(ds[0].id);
    assert.ok(!WATER.test(dry.op + dry.part + dry.cause), JSON.stringify(dry));
    assert.ok(dry.op.includes(dry.part) && dry.part === dry.cause, '세 곳이 같음');
    assert.ok(/상부 방수층 파손/.test(texts(ds[2].id).part), '누수 있는 대표는 그대로');

    // 모은 원인이 비어 묶음에서 가장 많은 원인으로 넘어갈 때도 물 원인은 안 들어감
    const few = make([row(1, '슬래브 균열', false, ''), row(2, '슬래브 균열 및 누수흔적', false, '상부 방수층 파손')]);
    const fg = core.buildGroups(few, [few[0].id]);
    assert.strictEqual(core.buildPartRows(fg)[0].cells[4], '-');
    assert.ok(!WATER.test(core.buildOpinion('structure', fg, {})));

    // 물이 샌 것과 상관없는 말은 빼지 않는다
    const pipe = make([row(1, '벽체 균열', false, DS), row(2, '벽체 균열', false, '배관 관통부 시공미흡, 급격한 수분 증발')]);
    assert.ok(/배관 관통부 시공미흡/.test(core.mergedCauseOf(pipe[0], pipe)) && /수분 증발/.test(core.mergedCauseOf(pipe[0], pipe)));
    // 균열이 아닌 결함(오염 …)은 바뀌지 않는다
    const stain = make([row(1, '슬래브 오염', false, '관리미흡'), row(2, '슬래브 오염', false, '상부 방수층 파손')]);
    assert.ok(/상부 방수층 파손/.test(core.mergedCauseOf(stain[0], stain)));
}
// 2026-12-30 끝의 「추정」만 다른 원인은 하나로 센다(사용자: 천장마감재 오염에 「상부 배관 누수 추정, 상부 배관 누수, 상부 방수층 파손」)
{
    const make = (content, causes) => core.buildDefects([{ floorLabel: '지상1층', rows: causes.map((c, i) => [String(i + 1), '-', content, '-', '', '○', '', '', c, '사진' + (i + 1)]), photos: Object.fromEntries(causes.map((c, i) => [i + 1, 'img' + i])) }]);
    const P1 = '상부 배관 누수';
    const P2 = '상부 방수층 파손';
    const ds = make('천장 마감재 오염', [P1 + ' 추정', P1, P2]);
    ds.forEach((d) => {
        const op = P.newPick(d, '', ds).op;
        assert.ok(!/추정/.test(op) && op.split(P1).length === 2 && op.split(P2).length === 2, '한 번씩만: ' + op);
    });
    assert.strictEqual(P.newPick(ds[0], '', ds).op, '- 천장 마감재 오염은 ' + P1 + ', ' + P2 + ' 등에 의한 결함으로 판단됨.');
    assert.strictEqual(ds[0].cause, P1 + ' 추정', '조사표에 적힌 원인 글자는 그대로');
    // 적는 법이 달라도 같은 원인
    [' 추정', '추정', '(추정)', ' (추정)', '로 추정', '로 추정됨', ' 추정됨.', '에 의한 것으로 추정', '인 것으로 추정됨', ' 추정 등', ' 등 추정', '（추정）'].forEach((tail) => {
        const one = make('천장 마감재 오염', [P1 + tail]);
        assert.strictEqual(core.mergedCauseOf(one[0], one), P1, '「' + P1 + tail + '」');
    });
    assert.strictEqual(core.mergedCauseOf(make('천장 마감재 오염', ['상부 방수층 파손으로 추정'])[0], []), P2);
    // 끝이 아닌 곳은 건드리지 않고, 「추정」만 적힌 칸은 빈칸으로 본다
    assert.strictEqual(core.mergedCauseOf(make('천장 마감재 오염', ['추정 하중 초과'])[0], []), '추정 하중 초과');
    assert.strictEqual(core.mergedCauseOf(make('천장 마감재 오염', ['추정'])[0], []), '');
    // 의견 · 부분별 점검결과 · 원인 및 보수방안이 같은 원인
    const g = core.buildGroups(ds, [ds[0].id]);
    const part = core.buildPartRows(g)[0].cells[4];
    assert.strictEqual(part, P1 + ', ' + P2);
    assert.strictEqual(core.buildCauseRows(g)[0].cells[2], part);
    assert.ok(core.buildOpinion(ds[0].category, g, {}).includes(part));
    // 누수 없는 균열 규칙은 「추정」이 붙어 있어도 그대로
    const cr = make('벽체 균열', ['건조수축 및 재료적 특성', P2 + ' 추정']);
    assert.strictEqual(core.mergedCauseOf(cr[0], cr), '건조수축 및 재료적 특성');
    assert.ok(core.mergedCauseOf(cr[1], cr).split(', ').includes(P2), '자기에게 적힌 원인은 그대로');
}
// 2026-12-09 설치 항목(모빌렉·옥상 조경·가시설물 설치)은 비구조체가 아니라 하중조사
{
    const ds = core.buildDefects([
        { floorLabel: '지하1층', rows: [['1', '서고', '모빌렉 설치', '-', '', '○', '', '', '-', '사진1']] },
        { floorLabel: '옥상층', rows: [['1', '옥상', '옥상 조경 설치', '-', '', '○', '', '', '-', '사진2'], ['2', '옥상', '가시설물 설치', '-', '', '○', '', '', '-', ''], ['3', '옥상', '실외기 앵커 설치 미흡', '-', '', '○', '', '', '시공미흡', '']], photos: { 2: 'img2' } }
    ]);
    assert.deepStrictEqual(ds.map((d) => d.category), ['load', 'load', 'load', 'nonStructure']);
    assert.ok(!core.buildGroups(ds, []).some((g) => g.category === 'load'), '보수·원인 표에는 안 들어감');
    const rows = P.partRowsAuto({}, ds).filter((r) => r.cat === 'load');
    assert.deepStrictEqual(rows.map((r) => r.cells.slice(1, 5)), [
        ['추가하중', '지하1층', '모빌렉 설치', '-'], ['추가하중', '옥상층', '옥상 조경 설치', '-'], ['추가하중', '옥상층', '가시설물 설치', '-']
    ]);
    const lg = P.typeGroups(ds, 'load', []);
    assert.strictEqual(lg[0].type, '추가하중');
    assert.strictEqual(P.newPick(lg[0].items[0], 'img2', ds).op, '', '하중 항목은 의견 줄 없음');
}

// 2026-12-09 5장 주요 결함사항 원인 및 보수방안: 3. 부분별 점검결과에서 남긴 결함 줄만(양호·하중 줄 제외)
{
    const ds = core.buildDefects([{ floorLabel: '지상1층', rows: [
        ['1', '', '벽체 수직균열', '0.3/1.0', '', '○', '', '', '건조수축 및 재료적 특성', ''],
        ['2', '', '슬래브 백태', '-', '○', '', '', '', '상부 방수층 파손', ''],
        ['3', '', '난간 상태양호', '-', '', '○', '', '', '-', '']
    ] }]);
    const auto = P.causeRowsAuto({}, ds, {});
    assert.ok(auto.length >= 2 && auto.every((r) => !/양호/.test(r.cells[1])), JSON.stringify(auto));
    assert.ok(auto.every((r) => r.cells.length === 5 && r.cells[3] && r.cells[4] === '-'));
    const wall = auto.filter((r) => /벽체/.test(r.cells[1]))[0];
    assert.strictEqual(wall.cells[2], '건조수축 및 재료적 특성');
    // 3번 표에서 뺀 줄은 안 나온다, 고친 칸은 따라온다
    const partKey = 'part|' + wall.key.replace(/^cause\|/, '');
    const off = P.causeRowsAuto({}, ds, { partOff: { [partKey]: true } });
    assert.ok(!off.some((r) => r.key === wall.key));
    const ed = P.causeRowsFinal({}, ds, { partEdits: { [partKey]: { 3: '각 층 벽체 균열' } }, causeEdits: { [wall.key]: { 3: '직접 쓴 보수방안' } } });
    const w2 = ed.filter((r) => r.key === wall.key)[0];
    assert.deepStrictEqual([w2.cells[1], w2.cells[3]], ['각 층 벽체 균열', '직접 쓴 보수방안']);
    // 한글: 원인·보수방안 표만
    const cm = P.buildModel({}, { buildingName: '시험' }, {}, {}, ds, '', {});
    const sec = H.buildFiles(tplFiles, cm, {}, { causeOnly: true })['Contents/section0.xml'];
    assert.ok(sec.includes('직접') === false && sec.includes('건조수축 및 재료적 특성'));
    assert.ok(!/주요 외관조사|현장조사 결과분석|부분별 점검결과/.test(sec.replace(/<[^>]*>/g, '')), '다른 표·소제목 없음');
    assert.ok(sec.includes('5장 주요 결함사항 원인 및 보수방안') && sec.includes('주요 결함사항 원인 및 보수방안'));
}

// 2026-12-09 보수방안 문구 회사 공용 모음: 2개 이상 보고서에서 쓴 문구만 기본값
{
    const RP = require('../js/report/repair-phrases.js');
    const k = RP.keyOf('nonStructure', '균열', '벽체 수직균열');
    assert.strictEqual(k, 'nonStructure|균열|벽체');
    assert.strictEqual(RP.keyOf('interior', '균열', '바닥 타일 균열') === RP.keyOf('interior', '균열', '벽체 타일 균열'), false, '부재가 다르면 다른 키');
    assert.strictEqual(RP.idOf(k, '표면처리 공법'), RP.idOf(k, ' 표면처리  공법 '));
    const docs = [
        { id: 'a', key: k, text: 'A안', reports: ['r1'] },
        { id: 'b', key: k, text: 'B안', reports: ['r1', 'r2'] },
        { id: 'c', key: 'x', text: 'C', reports: ['r1', 'r2', 'r3'] }
    ];
    const r = RP.rank(docs, k);
    assert.deepStrictEqual([r.best, r.list.map((x) => x.text)], ['B안', ['B안', 'A안']]);
    assert.strictEqual(RP.rank([docs[0]], k).best, '', '1번만 쓴 문구는 기본값 아님');
    // 5장 줄: 회사 기본값이 있으면 그것, 없으면 기존 문구
    const ds = core.buildDefects([{ floorLabel: '지상1층', rows: [['1', '', '벽체 수직균열', '0.3/1.0', '', '○', '', '', '건조수축 및 재료적 특성', '']] }]);
    const withP = P.causeRowsAuto({}, ds, { phraseFor: (c, t, x) => RP.rank(docs, RP.keyOf(c, t, x)) });
    const wr = withP.filter((x) => /벽체/.test(x.cells[1]))[0];
    assert.strictEqual(wr.cells[3], 'B안');
    assert.ok(wr.shared && wr.base && wr.base !== 'B안');
    const noP = P.causeRowsAuto({}, ds, {}).filter((x) => /벽체/.test(x.cells[1]))[0];
    assert.strictEqual(noP.cells[3], wr.base);
}

console.log('test-report-summary-photo3: ok');
