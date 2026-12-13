'use strict';
/** 7차 점검 목록(B49~B55·T26~T28·I23·I24·U30~U32) 회귀 테스트 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const app = read('app.js');
const H = require('../js/core/data-health.js');

// ---------- B49: 비파괴만 지워진 층도 되살리기 ----------
{
    const snap = {
        floorKey: 'b1_1F', floorCode: '1F',
        defects: [],
        ndtData: [{ id: 'n1', category: '강도' }, { id: 'n2', category: '탄산화' }],
        ndtDisplacementGroups: [{ id: 'g1', category: '변위', groupNo: 1 }],
        after: { defects: [], ndtData: [], ndtDisplacementGroups: [] }
    };
    const slice = { defects: [], ndtData: [{ id: 'n2', category: '탄산화' }], ndtDisplacementGroups: [] };
    const cands = H.ndtRestoreCandidates(snap, slice);
    assert.deepStrictEqual(cands.map((c) => [c.id, c.kind, c.selected]), [['n1', 'ndt', true], ['g1', 'group', true]],
        '지금 없는 비파괴만 후보, 작업이 지운 것은 기본 선택');
    // 작업 직후 기록이 없는 옛 백업: 보여만 주고 고르지 않음
    const legacy = Object.assign({}, snap, { after: null });
    assert.deepStrictEqual(H.ndtRestoreCandidates(legacy, slice).map((c) => c.selected), [false, false]);
    // 결함 없이 비파괴만 되살리기
    const sl2 = { defects: [], ndtData: [], ndtDisplacementGroups: [] };
    const r = H.applyRestoreToFloor(sl2, snap, { ids: [], ndtIds: ['n1', 'g1'], now: 1000 });
    assert.deepStrictEqual(r.restoredNdtIds, ['n1', 'g1']);
    assert.strictEqual(sl2.ndtData.length, 1);
    assert.strictEqual(sl2.ndtDisplacementGroups.length, 1);

    // 되살린 사진의 「지움 기록」(+시각)을 「다시 넣음」(-시각)으로
    const dsnap = { defects: [{ id: 'd1', photoIds: ['p1', 'p2'], photoState: { p0: 50 } }] };
    const cur = { defects: [{ id: 'd1', photoIds: [], photoState: { p1: 900, p2: 950 } }] };
    H.applyRestoreToFloor(cur, dsnap, { ids: ['d1'], now: 1000 });
    const ps = cur.defects[0].photoState;
    assert(ps.p1 < 0 && ps.p2 < 0, '되살린 사진은 다시 넣음 기록');
    assert(Math.abs(ps.p1) > 950, '지움 기록보다 늦은 시각');
    assert.strictEqual(ps.p0, 50, '다른 사진 기록은 그대로');

    assert(/if \(!ids\.length && !ndtIds\.length\) \{\s*window\.showToast\('되살릴 행이 없습니다\.'/.test(app), '결함·비파괴 둘 다 없을 때만 막음');
    assert(/bulk-restore-ndt-check/.test(app), '되살리기 창에 비파괴 행');
    assert(/refreshNdtViewsAfterDataChange\(\);/.test(app), '되살린 뒤 비파괴 화면 다시 그림');
    assert(/'비파괴 ' \+ nNdt \+ '건'/.test(app), '완료 안내에 비파괴 건수');
}

// ---------- B52·U32: 층 도면 삭제 ----------
{
    const del = app.slice(app.indexOf('window.deleteExistingFloorDrawing = async function'));
    assert(/dispGroupCount/.test(del.slice(0, 3000)), '구역도 경고에 셈');
    assert(/자동 백업/.test(del.slice(0, 3000)), '[U32] 확인창에 되살리는 방법');
    const fnSrc = app.slice(app.indexOf('    function clearFloorDrawingSettingsForDelete('), app.indexOf('    window.clearFloorDrawingSettingsForDelete'));
    const win = { state: {
        floorGridLines: { b_2F: { lines: [1] }, b_1F: { lines: [2] } },
        floorPrintCrops: { b_2F: { nx: 0 }, 'b_2F#ndt': { nx: 1 }, b_1F: { nx: 2 } },
        floorDrawingDarken: { b_2F: 2, b_1F: 1 }
    } };
    const clear = new Function('window', 'getFloorMapStyleKey', fnSrc + '; return clearFloorDrawingSettingsForDelete;')(win, (b, f) => b + '_' + f);
    clear('b', '2F');
    assert.strictEqual(win.state.floorGridLines.b_2F, null, '그리드선은 null(키 유지 — 병합에서 되살아나지 않게)');
    assert('b_2F' in win.state.floorGridLines);
    assert.strictEqual(win.state.floorPrintCrops.b_2F, null);
    assert.strictEqual(win.state.floorPrintCrops['b_2F#ndt'], null, '비파괴 출력 자르기도');
    assert.strictEqual(win.state.floorDrawingDarken.b_2F, 0);
    assert.deepStrictEqual(win.state.floorGridLines.b_1F, { lines: [2] }, '다른 층은 그대로');
    assert.strictEqual(win.state.floorDrawingDarken.b_1F, 1);
}

// ---------- I23·U31: 비파괴 중복 정리 ----------
{
    const clean = app.slice(app.indexOf('window.cleanDuplicateNdt = async function'), app.indexOf('function showDataHealthBanner('));
    assert(/refreshNdtViewsAfterDataChange\(\)/.test(clean), '[I23] 정리 뒤 비파괴 화면 다시 그림');
    assert(/previewAndCleanDuplicateNdt\(bldg, f\.floorCode, label, bar\)/.test(app), '[U31] 배너에서 미리보기 → 정리');
    assert(/cleanDuplicateNdt\(floorCode, \{ apply: true \}\)/.test(app));
}

// ---------- B50: PDF 강도·탄산화 표 ----------
{
    const pdf = app.slice(app.indexOf("{ items: strengthNdtItemsCombined, catLabel: '강도' }"), app.indexOf('4-3. 🔬 강도·탄산화 공통 측정 위치도'));
    assert(/window\.ndtStrengthCarbTable\(catLabel, stdItems, bldg\)/.test(pdf), 'PDF가 엑셀과 같은 표');
    assert(!/평균결과|item\.status \|\| '양호'|valuesText/.test(pdf), '옛 칸 없음');
}

// ---------- T27·T28·I24 ----------
{
    assert(!/address: '서울특별시 강남구', inspector: '홍길동'/.test(app), '[T27] 예시 건물 없음');
    assert(!/\|\| '\(주\)한국안전진단기술원'/.test(app), '[T27] 예시 회사 없음');
    assert(/const filename = `\$\{bldgName\}_\$\{typeName\}_보고서_\$\{dateStr\}\.pdf`;/.test(app), '[T28] 점검 종류로 파일 이름');
    assert(/failedPageNos\.push\(i \+ 1\)/.test(app) && /쪽을 그림으로 만들지 못했습니다/.test(app), '[I24] 빈 쪽 + 안내');
}

// ---------- B53·B55: 조사표 ----------
{
    const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const cellSrc = app.slice(app.indexOf('    function renderScreenSurveyCellHtml('), app.indexOf('    function escapeSurveyAttr('));
    const cell = new Function('getSurveyCellText', 'escapeSurveyAttr', 'getDefectGridLocText', 'isDefectRepaired', 'getStyleColor', 'PRIORITY_REPAIRED_COLOR',
        cellSrc + '; return renderScreenSurveyCellHtml;')((k, d) => d[k], esc, undefined, () => false, () => '#000', '#999');
    const out = cell('remark', { remark: '<0.1mm <img src=x onerror=alert(1)>' }, {});
    assert(!/<img/.test(out) && /&lt;0\.1mm/.test(out), '[B53] 비고 글자 이스케이프');
    assert(/&lt;A구역&gt;/.test(cell('defectType', { defectType: '<A구역>' }, {})));
    assert(/<strong[^>]*>12<\/strong>/.test(cell('no', { no: '12' }, {})), '보통 글자는 그대로');

    const hdr = app.slice(app.indexOf('    function isSurveyColumnRenamed('), app.indexOf('    function renderSurveyTableHeader('));
    const mk = new Function('DEFAULT_SURVEY_COLUMNS', 'GRADE3_SURVEY_COLUMNS', 'isGrade3Building', 'isSurveyPortraitCompact', 'escapeSurveyAttr', 'SURVEY_HEADER_TWO_LINE', 'SURVEY_HEADER_SHORT',
        hdr + '; return formatSurveyHeaderHtml;');
    const defs = [{ key: 'component', label: '부재종류' }, { key: 'remark', label: '비고' }];
    const fmt = mk(defs, [], () => false, () => false, esc, { component: '부재<br>종류' }, { component: '부재' });
    assert.strictEqual(fmt({ key: 'component', label: '부재종류' }), '부재<br>종류', '기본 이름은 두 줄 고정');
    assert.strictEqual(fmt({ key: 'component', label: '구성 부재명' }), '구성 부재명', '[B55] 바꾼 이름 반영');
    assert.strictEqual(fmt({ key: 'component', label: '<b>XY' }), '&lt;b&gt;XY', '바꾼 이름도 이스케이프');
    const fmtCompact = mk(defs, [], () => false, () => true, esc, {}, { component: '부재' });
    assert.strictEqual(fmtCompact({ key: 'component', label: '구성부재명칭' }), '구성부재명칭', '좁은 화면에서도 바꾼 이름');
}

// ---------- B54 ----------
{
    const btn = read('js/shared/app-update-button.js');
    assert(/r\.needPermission/.test(btn) && /알 수 없는 앱 설치/.test(btn), '설치 권한 안내');
    assert(/needPermission: needPerm/.test(read('js/core/mobile-app-update.js')));
}

// ---------- U30 ----------
{
    const page = read('js/struct-plan-page.js');
    const bind = page.slice(page.indexOf('    function bind() {'));
    assert(!/addEventListener\('mouse(down|move|up)'/.test(bind), '마우스 전용 이벤트 없음');
    assert(/cv\.style\.touchAction = 'none'/.test(bind) && /pointercancel/.test(bind));
}

// ---------- T26 ----------
{
    ['app/14-extras.js', 'app/11-cad-import.js'].forEach((f) => {
        const src = read(f);
        assert(!/showToast\??\.?\([^\n]*\+ \(?(e|err)\.message/.test(src), f + ': 영어 원문 그대로 안내 없음');
    });
    assert(/function bsaErrKo\(e\)/.test(app));
    assert(/function errKoDE\(e\)/.test(read('js/shared/drawing-editor.js')));
}

console.log('test-inspection-round7-fixes: ok');
