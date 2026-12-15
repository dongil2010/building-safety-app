'use strict';
// 결함에 붙은 균열 게이지 삭제(2026-12-15) — 게이지 창 「마킹 삭제」가 눌러도 아무 일이 없던 문제
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { extractFunction } = require('./lib-extract-fn.js');
const sm = require('../js/core/sync-merge.js');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const pure = ['function emptyCrackGaugeLog(', 'function emptyCrackTipLog(', 'function normalizeCrackMonitorPhoto(',
    'function normalizeCrackGaugeLog(', 'function normalizeCrackTipLog(', 'function crackMonitorLogsHaveData(',
    'function crackMonitorHasMeasurements('].map((h) => extractFunction(app, h)).join('\n');

// 1) 회차·날짜만 있는 빈 줄(창을 열면 자동으로 들어감)은 측정이 아니다
const has = new Function(pure + '\nreturn { m: crackMonitorHasMeasurements, d: crackMonitorLogsHaveData };')();
const blank = { roundKey: '2026년_하반기', date: '2026-12-15', xMm: '', yMm: '', note: '' };
const blankTip = { roundKey: '2026년_하반기', date: '2026-12-15', lengthMm: '', incrementMm: '', note: '' };
const opened = { crackGaugeLog: { gaugeNo: 'G-01', readings: [blank] }, crackTipLog: { readings: [blankTip] } };
assert.strictEqual(has.m(opened), false, '열기만 한 게이지는 측정 없음');
assert.strictEqual(has.d(opened), true, '게이지 자체는 있음');
assert.strictEqual(has.m({ crackGaugeLog: { gaugeNo: 'G-01', readings: [{ ...blank, xMm: '0' }] } }), true, 'X=0도 측정');
assert.strictEqual(has.m({ crackGaugeLog: { gaugeNo: 'G-01', readings: [{ ...blank, note: '파손' }] } }), true, '비고도 기록');
assert.strictEqual(has.m({ crackGaugeLog: null, crackTipLog: { readings: [{ ...blankTip, lengthMm: '120' }] } }), true, '팁 길이');
assert.strictEqual(has.m({ crackGaugeLog: { gaugeNo: 'G-01', initialX: '10', readings: [] } }), true, '초기값');
assert.strictEqual(has.m({ crackGaugeLog: { gaugeNo: 'G-01', hasPrevPhoto: true, readings: [blank] } }), true, '사진 있음 표시');
assert.strictEqual(has.m({}), false);

// 2) 결함 연결 게이지 삭제 — 결함은 남고 게이지·팁 기록만 없어진다
(async () => {
    const run = async (answer) => {
        const defect = { id: 'd1', no: 'NO.65', component: '벽체', defectType: '수직균열', photoIds: ['p1'], crackGaugeLog: { gaugeNo: 'G-01', readings: [{ ...blank, xMm: '1.2' }] }, crackTipLog: { readings: [] } };
        const list = [defect];
        const log = [];
        const win = { confirmDelete: async (m) => { log.push(m); return answer; }, showToast: () => log.push('toast') };
        const fn = new Function('window', 'findCrackMonitorDefectRecord', 'pushDefectHistory', 'touchDefectUpdatedAt', 'markFloorKeyDirty', 'saveStateToLocalStorage', 'syncStateToFirebase', 'renderNdtSummaryTable', 'drawNdtCanvas', 'drawCanvas',
            pure + '\n' + extractFunction(app, 'async function deleteDefectLinkedCrackGauge(') + '\nreturn deleteDefectLinkedCrackGauge;')(
            win, (id) => ({ defect: list.find((d) => d.id === id), floorCode: 'B2', key: 'b_B2', kind: 'defect' }),
            (keys) => log.push('history:' + keys.join() + ':' + !!defect.crackGaugeLog), () => log.push('touch'), (k) => log.push('dirty:' + k),
            () => log.push('save'), () => {}, () => {}, () => {}, () => {});
        return { ok: await fn('d1', 'B2'), list, log };
    };
    const yes = await run(true);
    assert.strictEqual(yes.ok, true);
    assert.strictEqual(yes.list.length, 1, '결함은 남는다');
    assert.strictEqual(yes.list[0].crackGaugeLog, null);
    assert.strictEqual(yes.list[0].crackTipLog, null);
    assert.deepStrictEqual(yes.list[0].photoIds, ['p1'], '결함 사진 그대로');
    assert.ok(/G-01/.test(yes.log[0]) && /측정값/.test(yes.log[0]) && /결함\(마킹\)은 그대로/.test(yes.log[0]), '무엇이 지워지는지 알린다');
    assert.deepStrictEqual(yes.log.slice(1, 5), ['history:b_B2:true', 'touch', 'dirty:b_B2', 'save'], '지우기 전 되돌리기 저장 → 시각·층 표시 → 저장');
    const no = await run(false);
    assert.strictEqual(no.ok, false);
    assert.strictEqual(no.list[0].crackGaugeLog.gaugeNo, 'G-01', '취소하면 그대로');
    assert.strictEqual(no.log.length, 1);

    // 3) 다른 기기와 합쳐도 지운 게이지가 되살아나지 않는다(양쪽 방향)
    const old = { id: 'd1', defectType: '수직균열', crackGaugeLog: { gaugeNo: 'G-01', readings: [] }, updatedAt: 100, contentUpdatedAt: 100 };
    const gone = { ...old, crackGaugeLog: null, crackTipLog: null, updatedAt: 200, contentUpdatedAt: 200, contentBaseAt: 100, fieldAt: { crackGaugeLog: 200, crackTipLog: 200 }, fieldAtThrough: 200 };
    assert.strictEqual(sm.mergeDefectRecord(old, gone, {}).crackGaugeLog, null, '서버 옛 기록에 지지 않음');
    assert.strictEqual(sm.mergeDefectRecord(gone, old, {}).crackGaugeLog, null, '다른 기기의 옛 기록이 덮지 않음');

    // 4) 버튼: 결함 연결 게이지도 처리하고, 숨김이 실제로 먹는다
    assert.ok(/if \(rec\.kind === 'defect'\) \{\s*if \(!\(await deleteDefectLinkedCrackGauge\(id, rec\.floorCode\)\)\) return;/.test(app));
    assert.ok(/#btnDeleteNdtCrackGaugeMark\[hidden\]\s*\{\s*display: none;/.test(css), '.btn display가 hidden을 이기지 않게');
    console.log('test-crack-gauge-delete: OK');
})().catch((e) => { console.error(e); process.exit(1); });
