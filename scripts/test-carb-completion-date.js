'use strict';
// 2026-12-28 탄산화 준공년월일(측정 위치 위 칸) — 증축처럼 준공일이 다른 곳은 그 날짜로, 안 적으면 건물정보 준공일로.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const extractFunction = require('./lib-extract-fn.js').extractFunction || require('./lib-extract-fn.js');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
const html = read('index.html');
const fn = (name) => extractFunction(app, 'function ' + name + '(');
const SM = require('../js/core/sync-merge.js');

// ---- 흉내 화면 ----
function el(id) {
    const on = {};
    return {
        id, value: '', textContent: '', innerHTML: '', hidden: false, dataset: {}, _cls: new Set(), _on: on,
        classList: { toggle(c, v) { if (v) this._s.add(c); else this._s.delete(c); }, _s: new Set() },
        addEventListener(t, f) { (on[t] = on[t] || []).push(f); },
        fire(t) { (on[t] || []).forEach((f) => f({ target: this })); }
    };
}
const els = {};
['ndtCarbCompletionDate', 'btnNdtCarbCompletionReset', 'ndtCarbCompletionHint', 'ndtCarbResults', 'ndtCarbDepth', 'ndtCarbCover', 'ndtAvgValue', 'ndtCategory']
    .forEach((id) => { els[id] = el(id); });
const doc = { activeElement: null, getElementById: (id) => els[id] || null };
const H = new Function('document', `
const window = { state: { currentBuilding: null }, setTimeout: (f) => f() };
let saves = 0;
function scheduleNdtAutoApply() { saves++; }
${['parseYmdParts', 'getConcreteAgeInDays', 'calcCarbonation', 'carbOwnCompletionDate', 'getCarbAgeInDays', 'refreshCarbItemResults',
        'getBuildingCompletionDateForInput', 'readNdtCarbCompletionInput', 'setNdtCarbCompletionInput', 'syncNdtCarbCompletionInput',
        'initNdtCarbCompletionInput', 'recalcNdtCarbonation'].map(fn).join('\n')}
return { window, carbOwnCompletionDate, getCarbAgeInDays, getConcreteAgeInDays, refreshCarbItemResults, readNdtCarbCompletionInput,
    setNdtCarbCompletionInput, initNdtCarbCompletionInput, recalcNdtCarbonation, saves: () => saves };
`)(doc);

const bldg = { id: 'b', completionDate: '1996-12-28', date: '2026-12-28' };
const old = { id: 'c1', category: '탄산화', carbDepth: 10, carbCover: 40 };

// ---- 계산 ----
{
    const a = H.refreshCarbItemResults(old, bldg);
    assert.strictEqual(a.carbAgeDays, H.getConcreteAgeInDays(bldg), '날짜 칸이 없던 옛 자료는 건물정보 그대로');
    ['', null, undefined, '0002-01-01', '2016.12.28', 'abc'].forEach((v) => {
        assert.deepStrictEqual(H.refreshCarbItemResults(Object.assign({}, old, { carbCompletionDate: v }), bldg).carbLifeYears, a.carbLifeYears, '빈 값·치는 중: ' + v);
    });
    const own = Object.assign({}, old, { carbCompletionDate: '2016-12-28' });
    const frozen = JSON.stringify(own);
    const b = H.refreshCarbItemResults(own, bldg);
    assert.strictEqual(b.carbAgeDays, 3652, '이 항목 날짜로 10년');
    assert.ok(Math.abs(b.carbRate - 10 / Math.sqrt(3652 / 365)) < 1e-9);
    assert.ok(Math.abs(b.carbLifeYears - 16 * 3652 / 365) < 1e-9);
    assert.ok(Math.abs(b.carbRemainingLifeYears - 15 * 3652 / 365) < 1e-9);
    assert.strictEqual(JSON.stringify(own), frozen, '저장 데이터는 안 바뀜');
    assert.strictEqual(bldg.completionDate, '1996-12-28', '건물정보는 안 바뀜');
    // 건물정보를 고치면 따로 안 적은 것만 바뀐다
    const bldg2 = Object.assign({}, bldg, { completionDate: '2006-12-28' });
    assert.notStrictEqual(H.refreshCarbItemResults(old, bldg2).carbAgeDays, a.carbAgeDays);
    assert.strictEqual(H.refreshCarbItemResults(own, bldg2).carbAgeDays, 3652);
    // 건물정보에 준공일이 없어도 따로 적은 항목은 계산된다
    assert.strictEqual(H.refreshCarbItemResults(old, { id: 'x', date: '2026-12-28' }).carbLifeYears, null);
    assert.strictEqual(H.refreshCarbItemResults(own, { id: 'x', date: '2026-12-28' }).carbAgeDays, 3652);
    assert.strictEqual(H.refreshCarbItemResults(Object.assign({}, old, { carbCompletionDate: '2027-01-01' }), bldg).carbLifeYears, null, '점검일보다 늦은 날짜');
}

// ---- 입력칸 ----
{
    const d = els.ndtCarbCompletionDate;
    const reset = els.btnNdtCarbCompletionReset;
    const hint = els.ndtCarbCompletionHint;
    H.window.state.currentBuilding = Object.assign({}, bldg);
    els.ndtCategory.value = '탄산화'; els.ndtCarbDepth.value = '10'; els.ndtCarbCover.value = '40';
    H.initNdtCarbCompletionInput();
    H.initNdtCarbCompletionInput();
    assert.strictEqual(d._on.input.length, 1, '두 번 불러도 한 번만 붙는다');

    H.setNdtCarbCompletionInput(null); H.recalcNdtCarbonation();
    assert.strictEqual(d.value, '1996-12-28', '안 적으면 건물정보 날짜가 보인다');
    assert.strictEqual(H.readNdtCarbCompletionInput(), null, '저장은 빈 값');
    assert.strictEqual(reset.hidden, true);

    const type = (v) => { doc.activeElement = d; d.value = v; d.fire('input'); };
    type('0002-12-28');
    assert.strictEqual(H.readNdtCarbCompletionInput(), null, '연도를 치는 중에는 저장 안 함');
    assert.ok(hint.classList._s.has('is-warn'));
    type('2016-12-28');
    assert.strictEqual(H.readNdtCarbCompletionInput(), '2016-12-28');
    assert.strictEqual(reset.hidden, false);
    assert.strictEqual(els.ndtAvgValue.value, '잔존수명 150년 (깊이10mm/피복40mm)');
    type('2027-01-01');
    assert.ok(/수명을 계산할 수 없습니다/.test(hint.textContent) && /점검일과 같거나 늦어/.test(els.ndtCarbResults.innerHTML));

    // 비우면 바로 건물정보로 계산하고, 칸을 벗어나면 그 날짜가 다시 보인다
    type('');
    assert.strictEqual(d.value, '', '치는 중에는 되채우지 않는다');
    assert.strictEqual(H.readNdtCarbCompletionInput(), null);
    doc.activeElement = null; d.fire('blur');
    assert.strictEqual(d.value, '1996-12-28');
    type('1996-12-28');
    assert.strictEqual(H.readNdtCarbCompletionInput(), null, '건물정보와 같은 날짜는 따로 적은 것이 아님');

    // 되돌리기 단추, 입력창을 연 채 건물정보를 고침
    type('2016-12-28'); doc.activeElement = null;
    const n = H.saves(); reset.fire('click');
    assert.strictEqual(d.value, '1996-12-28'); assert.strictEqual(H.saves(), n + 1, '단추도 저장된다');
    H.window.state.currentBuilding.completionDate = '2006-12-28'; H.recalcNdtCarbonation();
    assert.strictEqual(d.value, '2006-12-28');
    H.setNdtCarbCompletionInput({ carbCompletionDate: '2016-12-28' });
    H.window.state.currentBuilding.completionDate = '2001-01-01'; H.recalcNdtCarbonation();
    assert.strictEqual(d.value, '2016-12-28', '따로 적은 날짜는 그대로');
    H.window.state.currentBuilding.completionDate = ''; H.setNdtCarbCompletionInput(null);
    assert.strictEqual(d.value, ''); assert.ok(/건물정보에 준공일이 없습니다/.test(hint.textContent));
}

// ---- 저장·합치기 ----
{
    const rec = (o) => Object.assign({ id: 'ndt_1', category: '탄산화', no: 'NO.01', carbDepth: 10, carbCover: 40, memo: '', updatedAt: 1000 }, o);
    const base = SM.settleNdtBranches ? SM.settleNdtBranches(rec()) : rec();
    const c = (o) => JSON.parse(JSON.stringify(o));
    // 옛 자료를 열었다 닫아 null 칸만 생긴 것은 고친 것이 아니다
    const opened = Object.assign(c(base), { carbCompletionDate: null });
    const cur = Object.assign(c(base), { carbDepth: 12, updatedAt: 2000 });
    assert.strictEqual(SM.rebaseNdtForm(base, cur, opened).carbDepth, 12, '남의 측정값을 덮지 않음');
    // 한쪽은 날짜, 한쪽은 메모 → 둘 다 남는다
    const A = Object.assign(c(base), { carbCompletionDate: '2016-12-28', updatedAt: 2000 });
    const B = Object.assign(c(base), { memo: '확인', updatedAt: 3000 });
    [[A, B], [B, A]].forEach(([s, l]) => {
        const m = SM.mergeNdtRecord(c(s), c(l));
        assert.deepStrictEqual([m.carbCompletionDate, m.memo], ['2016-12-28', '확인']);
    });
    // 나중에 비운 것이 이긴다(옛 날짜가 되살아나지 않음)
    const A0 = SM.settleNdtBranches(c(A));
    const cleared = Object.assign(c(A0), { carbCompletionDate: null, updatedAt: 5000 });
    [[A0, cleared], [cleared, A0]].forEach(([s, l]) => assert.ok(!SM.mergeNdtRecord(c(s), c(l)).carbCompletionDate, '비운 것 유지'));
    assert.ok(!SM.rebaseNdtForm(A0, A0, Object.assign(c(A0), { carbCompletionDate: null })).carbCompletionDate, '입력창에서 비움');
}

// ---- 화면·저장 자리 ----
{
    const wrap = html.indexOf('id="ndtCarbCompletionFieldWrap"');
    assert.ok(wrap > 0 && wrap < html.indexOf('id="ndtLocationFieldWrap"') && wrap > html.indexOf('id="groupNdtStandardFields"'), '측정 위치 바로 위');
    assert.ok(/<input type="date" id="ndtCarbCompletionDate"/.test(html), '건물정보 준공일과 같은 날짜 칸');
    assert.ok(/carbCompletionWrap\.style\.display = \(cat === '탄산화'\) \? '' : 'none'/.test(app), '탄산화에서만 보임');
    assert.ok(/carbDepth: null, carbCover: null, carbCompletionDate: null/.test(app), '다른 종류는 빈 값');
    // 엑셀·PDF 표, 지난 회차 표, 통계도 다시 계산한 값(목록·한글은 test-ndt-age-after-completion-date.js)
    assert.ok(/refreshCarbItemResults\(raw, bldg/.test(fn('ndtStrengthCarbTable')) && /refreshCarbItemResults\(raw, bldg\)/.test(fn('collectNdtPayload')));
    assert.ok(/refreshCarb\(item, statsBldg\)/.test(read('js/tabs/stats.js')));
    // 탄산화 재령은 한 곳(getCarbAgeInDays)에서만 — 다른 곳이 건물 날짜로 따로 계산하면 화면과 보고서가 달라진다
    assert.strictEqual((app.match(/getConcreteAgeInDays\(/g) || []).length, 2, '정의 1 + getCarbAgeInDays 1');
}

console.log('test-carb-completion-date: ok');
