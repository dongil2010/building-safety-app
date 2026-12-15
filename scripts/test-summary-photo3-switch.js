#!/usr/bin/env node
'use strict';

/**
 * 2026-12-15 [B99·U51] 보고서 요약 「3장 만들기」(js/report/summary-photo3.js)
 *  - AI 응답을 기다리는 사이 다른 건물로 바꾸면 그 응답을 새 건물에 넣지 않는다. 건물명만 고친 것이면 넣는다.
 *  - 결함 번호가 밀렸을 때 결함을 다시 찾은 뒤에 「외부」 앞말을 정리한다.
 *  - 건물명을 고치면 옛 이름으로 저장한 것은 지운다. 확대(🔍)는 Enter·Space로도 된다.
 */
const assert = require('assert');
const PREFIX = 'bsaReportSummaryPhoto3.v1:';

const store = new Map();
global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); }
};
const api = require('../js/report/summary-photo3.js');

function fakeEl() {
    const on = {};
    return {
        innerHTML: '', on,
        addEventListener: (t, f) => { on[t] = f; },
        querySelector: () => null, querySelectorAll: () => [], closest: () => null
    };
}
const defect = (o) => Object.assign({ id: '1', floor: '1층', no: '1', content: '균열', category: 'structure', typeKey: '균열', photoIds: ['p1'], photoNos: [] }, o);

let data;
const setBuilding = (name, defects) => { data = { storeBase: name, defects: defects || [defect()], overview: [], photoUrl: { p1: 'x' }, meta: { buildingName: name }, fileName: '' }; };
const notes = [];
setBuilding('A');
const host = { el: fakeEl(), anaEl: fakeEl(), data: () => data, note: (t) => notes.push(t) };
const p3 = api.mount(host);
const saved = (name) => JSON.parse(store.get(PREFIX + name) || 'null');

let answer;
globalThis.BSA.reportSummaryAi = { requestPureOpinion: () => new Promise((r) => { answer = r; }) };
function clickAi() {
    const btn = { closest: (s) => (s === 'tr' ? { getAttribute: () => 'structure' } : btn), getAttribute: () => 'ai' };
    host.anaEl.on.click({ target: btn });
}
const settle = () => new Promise((r) => setTimeout(r, 0));

(async () => {
    // 1) 다른 건물로 전환
    p3.render();
    clickAi();
    assert.match(host.anaEl.innerHTML, /AI 작성 중/);
    setBuilding('B');
    p3.render();
    assert.ok(!/AI 작성 중/.test(host.anaEl.innerHTML), '새 건물 단추는 눌 수 있다');
    answer('A 건물 의견');
    await settle();
    assert.ok(!/A 건물 의견/.test(host.anaEl.innerHTML) && !saved('B'), '새 건물에 안 들어간다');
    assert.match(notes[notes.length - 1], /다른 건물로 바뀌어/);

    // 2) 건물명만 고침: 의견은 들어가고 옛 키는 지워진다
    clickAi();
    setBuilding('B2');
    p3.rekey();
    answer('B 건물 의견');
    await settle();
    assert.strictEqual(saved('B2').aiOp.structure, 'B 건물 의견');
    assert.ok(!store.has(PREFIX + 'B'), '옛 이름 저장은 남지 않는다');
    p3.rekey();
    assert.ok(saved('B2'), '이름이 그대로면 지우지 않는다');

    // 3) 번호가 밀린 뒤 다시 불러오기: 제 결함(외부 창호 …)의 앞말은 남는다
    store.set(PREFIX + 'C', JSON.stringify({ picks: { exterior: [{ id: '1', floor: '외부', no: '3', photo: 'p9', pi: 0, line: '외부 창호 실링 열화', caption: '외부 창호 실링 열화', op: '' }] } }));
    setBuilding('C', [defect({ id: '1' }), defect({ id: '2', floor: '외부', no: '3', content: '외부 창호 실링 열화', category: 'exterior', photoIds: ['p3'] })]);
    p3.render();
    p3.rekey();
    const pick = saved('C').picks.exterior[0];
    assert.deepStrictEqual([pick.id, pick.photo, pick.line], ['2', 'p3', '외부 창호 실링 열화']);

    // 4) 확대 키보드
    const body = [];
    const mk = () => ({ setAttribute() {}, addEventListener() {}, remove() {}, querySelector: () => ({ focus() {} }) });
    global.document = { activeElement: null, createElement: mk, addEventListener() {}, removeEventListener() {}, body: { appendChild: (x) => body.push(x) } };
    let stopped = 0;
    const key = (k, zoom) => host.el.on.keydown({ key: k, target: { closest: () => (zoom ? { getAttribute: () => 'img' } : null) }, preventDefault: () => { stopped++; }, stopPropagation() {} });
    key('Enter', true); key(' ', true); key('a', true); key('Enter', false);
    assert.deepStrictEqual([body.length, stopped], [2, 2]);

    console.log('test-summary-photo3-switch: ok');
})().catch((e) => { console.error(e); process.exit(1); });
