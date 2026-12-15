'use strict';
/**
 * 전차 비파괴 장비조사(정밀점검 3년 주기) 확인 기능 검증
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const api = require(path.join(root, 'js', 'core', 'prev-ndt.js'));

// 1) 과거 회차 탐색 + 3년 주기 정밀점검 최우선 + 같은 동 우선 + 미래/삭제 제외
{
    const cur = {
        id: 'b_cur',
        siteName: '한빛빌딩',
        dong: 'A동',
        inspectionYear: '2026',
        inspectionPeriod: '하반기',
        inspectionType: '정밀안전점검'
    };
    const list = [
        cur,
        { id: 'b_future', siteName: '한빛빌딩', dong: 'A동', inspectionYear: '2027', inspectionPeriod: '상반기', inspectionType: '정밀안전점검' },
        { id: 'b_other_site', siteName: '다른현장', dong: 'A동', inspectionYear: '2023', inspectionPeriod: '상반기', inspectionType: '정밀안전점검' },
        { id: 'b_trashed', siteName: '한빛빌딩', dong: 'A동', inspectionYear: '2023', inspectionPeriod: '상반기', inspectionType: '정밀안전점검', trashedAt: '2026-01-01' },
        { id: 'b_reg_2025', siteName: '한빛빌딩', dong: 'A동', inspectionYear: '2025', inspectionPeriod: '하반기', inspectionType: '정기안전점검' },
        { id: 'b_other_dong_3yr', siteName: '한빛빌딩', dong: 'B동', inspectionYear: '2023', inspectionPeriod: '하반기', inspectionType: '정밀안전점검' },
        { id: 'b_prec_2020', siteName: '한빛빌딩', dong: 'A동', inspectionYear: '2020', inspectionPeriod: '하반기', inspectionType: '정밀안전점검' },
        { id: 'b_prec_3yr', siteName: '한빛빌딩', dong: 'A동', inspectionYear: '2023', inspectionPeriod: '하반기', inspectionType: '정밀안전점검' }
    ];
    const cands = api.findPrevNdtRoundCandidates(list, cur);
    assert.deepStrictEqual(
        cands.map((c) => c.building.id),
        ['b_prec_3yr', 'b_prec_2020', 'b_reg_2025', 'b_other_dong_3yr'],
        '같은 동 3년 주기 정밀점검이 맨 앞, 그다음 같은 동 과거 정밀·정기, 다른 동은 뒤'
    );
    assert.strictEqual(cands[0].isThreeYearCycle, true);
    assert.strictEqual(cands[0].yearDiff, 3);
    assert.ok(cands[0].label.includes('3년주기'));

    // 정기안전점검만 있는 현장은 가장 최근 회차가 맨 앞
    const regOnly = api.findPrevNdtRoundCandidates([
        cur,
        { id: 'r1', siteName: '한빛빌딩', dong: 'A동', inspectionYear: '2024', inspectionPeriod: '상반기', inspectionType: '정기안전점검' },
        { id: 'r2', siteName: '한빛빌딩', dong: 'A동', inspectionYear: '2025', inspectionPeriod: '하반기', inspectionType: '정기안전점검' }
    ], cur);
    assert.deepStrictEqual(regOnly.map((c) => c.building.id), ['r2', 'r1']);
}

// 2) 첨부 이미지 메타 sanitize · merge(삭제 tombstone 존중) · remove · move · setTag
{
    const localB = {
        id: 'b1',
        prevNdtImages: [
            { id: 'n1', name: '1층 위치도', tag: '위치도', dataUrl: 'data:image/jpeg;base64,AAA', addedAt: 100 },
            { id: 'n2', name: '강도 사진', tag: '강도', addedAt: 200 }
        ],
        prevNdtDeleted: { n3: 500 }
    };
    const remoteB = {
        id: 'b1',
        prevNdtImages: [
            { id: 'n1', name: '', tag: '기타', addedAt: 100 },
            { id: 'n3', name: '지운 사진', tag: '사진', addedAt: 300 },
            { id: 'n4', name: '탄산화 표', tag: '탄산화', addedAt: 400 }
        ],
        prevNdtDeleted: { n2: 600 }
    };
    const sanitized = api.sanitize(localB.prevNdtImages);
    assert.strictEqual(sanitized[0].dataUrl, undefined, 'dataUrl은 메타 저장에서 뺀다');
    assert.strictEqual(sanitized[0].tag, '위치도');

    const merged = api.merge(localB, remoteB);
    assert.deepStrictEqual(merged.images.map((x) => x.id), ['n1', 'n4'], '삭제 tombstone 양쪽 모두 반영');
    assert.strictEqual(merged.images[0].tag, '위치도');
    assert.strictEqual(merged.deleted.n2, 600);
    assert.strictEqual(merged.deleted.n3, 500);

    const bEdit = { id: 'b2', prevNdtImages: [{ id: 'a', name: 'A', tag: '기타' }, { id: 'b', name: 'B', tag: '사진' }] };
    assert.strictEqual(api.setTag(bEdit, 'a', '강도'), true);
    assert.strictEqual(bEdit.prevNdtImages[0].tag, '강도');
    assert.strictEqual(api.move(bEdit, 'a', 1), true);
    assert.deepStrictEqual(bEdit.prevNdtImages.map((x) => x.id), ['b', 'a']);
    assert.strictEqual(api.remove(bEdit, 'b', 999), true);
    assert.deepStrictEqual(bEdit.prevNdtImages.map((x) => x.id), ['a']);
    assert.strictEqual(bEdit.prevNdtDeleted.b, 999);
}

// 3) 한글 표 상한 · merge · removeTable
{
    const longText = '가'.repeat(300);
    const bigRow = Array.from({ length: 30 }, (_, i) => i === 0 ? longText : `c${i}`);
    const bigRows = Array.from({ length: 100 }, () => bigRow);
    const san = api.sanitizeTables([{ id: 't1', title: '반발경도 시험 결과', category: '강도', rows: bigRows }]);
    assert.strictEqual(san.length, 1);
    assert.strictEqual(san[0].rows.length, api.MAX_TABLE_ROWS);
    assert.strictEqual(san[0].rows[0].length, api.MAX_TABLE_COLS);
    assert.strictEqual(san[0].rows[0][0].length, api.MAX_CELL_CHARS);

    const mergedTbl = api.mergeTables(
        { prevNdtTables: [{ id: 't1', title: '표1', rows: [['a']] }], prevNdtTablesDeleted: {} },
        { prevNdtTables: [{ id: 't2', title: '표2', rows: [['b']] }], prevNdtTablesDeleted: { t1: 123 } }
    );
    assert.deepStrictEqual(mergedTbl.tables.map((t) => t.id), ['t2']);
    const bTbl = { prevNdtTables: [{ id: 't2', title: '표2', rows: [['b']] }] };
    assert.strictEqual(api.removeTable(bTbl, 't2', 777), true);
    assert.strictEqual(bTbl.prevNdtTables.length, 0);
    assert.strictEqual(bTbl.prevNdtTablesDeleted.t2, 777);
}

// 4) HWPX XML 표 추출 · 비파괴 표 분류 · HWP 표 변환
{
    const xml = `
        <hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
            <hp:p><hp:run><hp:t>1. 일반 건축물 개요</hp:t></hp:run></hp:p>
            <hp:tbl><hp:tr><hp:tc><hp:p><hp:run><hp:t>건물명</hp:t></hp:run></hp:p></hp:tc><hp:tc><hp:p><hp:run><hp:t>한빛빌딩</hp:t></hp:run></hp:p></hp:tc></hp:tr></hp:tbl>
            <hp:p><hp:run><hp:t>7.1.2 콘크리트 반발경도 측정 결과</hp:t></hp:run></hp:p>
            <hp:tbl>
                <hp:tr><hp:tc><hp:p><hp:run><hp:t>번호</hp:t></hp:run></hp:p></hp:tc><hp:tc><hp:p><hp:run><hp:t>설계기준강도</hp:t></hp:run></hp:p></hp:tc><hp:tc><hp:p><hp:run><hp:t>추정강도</hp:t></hp:run></hp:p></hp:tc></hp:tr>
                <hp:tr><hp:tc><hp:p><hp:run><hp:t>S-1</hp:t></hp:run></hp:p></hp:tc><hp:tc><hp:p><hp:run><hp:t>24</hp:t></hp:run></hp:p></hp:tc><hp:tc><hp:p><hp:run><hp:t>26.5</hp:t></hp:run></hp:p></hp:tc></hp:tr>
            </hp:tbl>
            <hp:p><hp:run><hp:t>7.1.3 탄산화 깊이 측정</hp:t></hp:run></hp:p>
            <hp:tbl>
                <hp:tr><hp:tc><hp:p><hp:run><hp:t>번호</hp:t></hp:run></hp:p></hp:tc><hp:tc><hp:p><hp:run><hp:t>피복두께(mm)</hp:t></hp:run></hp:p></hp:tc></hp:tr>
                <hp:tr><hp:tc><hp:p><hp:run><hp:t>C-1</hp:t></hp:run></hp:p></hp:tc><hp:tc><hp:p><hp:run><hp:t>32.0</hp:t></hp:run></hp:p></hp:tc></hp:tr>
            </hp:tbl>
        </hs:sec>
    `;
    const extracted = api.extractTablesFromHwpxXml(xml);
    assert.strictEqual(extracted.length, 3);
    assert.strictEqual(extracted[0].category, '');
    assert.strictEqual(extracted[1].category, '강도');
    assert.strictEqual(extracted[2].category, '탄산화');

    const filtered = api.filterNdtTables(extracted, '지난보고서.hwpx');
    assert.strictEqual(filtered.matched, true);
    assert.strictEqual(filtered.tables.length, 2);
    assert.strictEqual(filtered.tables[0].sourceName, '지난보고서.hwpx');

    const hwpRows = api.hwpTableToRows({
        rows: 2,
        cols: 2,
        cells: [
            { row: 0, col: 0, lines: ['위치'] },
            { row: 0, col: 1, lines: ['기울기'] },
            { row: 1, col: 0, lines: ['북측 외벽'] },
            { row: 1, col: 1, lines: ['1/820'] }
        ]
    });
    assert.deepStrictEqual(hwpRows, [['위치', '기울기'], ['북측 외벽', '1/820']]);
    assert.strictEqual(api.classifyNdtTable('외벽 기울기 측정', hwpRows), '기울기');
    assert.strictEqual(api.classifyNdtTable('부재실측 결과', [['부재명', '설계치수']]), '실측');
    assert.strictEqual(api.classifyNdtTable('부동침하 계측', [['기울기(1/L)', 'a등급']]), '부동침하');
    assert.strictEqual(api.classifyNdtTable('내화피복 두께 측정', [['플랜지', '25mm']]), '내화피복');
}

// 5) 요약 집계
{
    const sum = api.summarizeNdtData(
        [{ category: '강도' }, { category: '강도' }, { category: '탄산화' }, { category: '균열게이지' }],
        [{ category: '변위' }, { category: '부재변위' }]
    );
    assert.strictEqual(sum.total, 6);
    assert.strictEqual(sum.counts['강도'], 2);
    assert.strictEqual(sum.counts['탄산화'], 1);
    assert.strictEqual(sum.counts['균열모니터'], 1);
    assert.strictEqual(sum.counts['변위'], 1);
    assert.strictEqual(sum.counts['부재변위'], 1);
}

// 2026-12-15 [B96] 표가 문단 안에 든 실제 한글 구조: 앞 표 글자가 다음 표 제목이 되지 않고, 칸 안의 표가 바깥 행을 끊지 않는다
{
    const P = (t) => '<hp:p><hp:run><hp:t>' + t + '</hp:t></hp:run></hp:p>';
    const T = (rows, pre) => '<hp:p><hp:run>' + (pre ? '<hp:t>' + pre + '</hp:t>' : '') + '<hp:tbl>' + rows.map((r) => '<hp:tr>' + r.map((c) => '<hp:tc>' + (c[0] === '<' ? c : P(c)) + '</hp:tc>').join('') + '</hp:tr>').join('') + '</hp:tbl></hp:run></hp:p>';
    const inner = T([['안1', '안2'], ['안3', '안4']]);
    const got = api.extractTablesFromHwpxXml('<s>' + P('반발경도 측정 결과') + '<hp:p id="0"/>'
        + T([['번호', '추정강도'], ['S-1', '26.5']])
        + T([['번호', '탄산화 깊이'], ['C-1', '3.0']])
        + T([['이름', inner, '끝'], ['둘째', '나', '다']], '기타 사항') + '</s>');
    assert.deepStrictEqual(got.map((t) => [t.title, t.category]), [['반발경도 측정 결과', '강도'], ['반발경도 측정 결과', '탄산화'], ['기타 사항', '']]);
    assert.deepStrictEqual(got[2].rows, [['이름', '안1 안2 안3 안4', '끝'], ['둘째', '나', '다']]);
}

// 6) 앱 연결 확인
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
assert.ok(html.includes('js/core/prev-ndt.js'), 'index.html에 prev-ndt.js 로드');
assert.ok(html.includes('js/report/hwp-read.js'), 'index.html에 hwp-read.js 로드');
assert.ok(/id="btnOpenPrevNdt"/.test(html) && /id="mobileNdtBtnPrevNdt"/.test(html), 'PC/모바일 비파괴 탭 진입 버튼');
assert.ok(/id="prevNdtModal"/.test(html) && /id="prevNdtViewer"/.test(html), '전차 비파괴 모달 및 확대 뷰어');
assert.ok(app.includes('window.openPrevNdtModal = openPrevNdtModal'), '전차 비파괴 열기 함수 공개');
assert.ok(app.includes('window.bsaPrevNdt ='), '뒤로가기/상태 API 공개');
assert.ok(app.includes("photoId.indexOf('pndt_') === 0"), 'pndt_ 사진 스토리지 경로 매핑');
assert.ok(app.includes('window.BSA.prevNdt.merge(localMatch, b)'), '건물 동기화 병합 연결');
assert.ok(app.includes('window.BSA.prevNdt.mergeTables(localMatch, b)'), '한글 표 동기화 병합 연결');
assert.ok(app.includes('window.bsaPrevNdt && window.bsaPrevNdt.closeTop()'), '뒤로가기 창 닫기 연결');

console.log('test-prev-ndt: ok');
