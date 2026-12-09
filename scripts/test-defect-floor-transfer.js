#!/usr/bin/env node
'use strict';

/**
 * 2026-12-09 고른 마킹을 다른 층으로 복사·이동 — 번호 계획(합성 데이터)
 *  - 묶음은 하나만 골라도 묶음 전체가 같이 간다
 *  - 받는 층 마지막 번호 뒤로 이어 붙인다(빈 번호를 채우지 않음 — 겹치지 않게)
 *  - 원래 번호 순서대로, 외부끼리 이동(keepNumbers)은 번호 그대로
 *  - 화면: PC·모바일 버튼, 선택 수에 따라 보이기, 클릭 연결
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractFunction } = require('./lib-extract-fn');

const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext([
    extractFunction(app, 'function defectTransferMainNo('),
    extractFunction(app, 'function planDefectFloorTransfer(')
].join('\n') + '\nthis.plan = planDefectFloorTransfer;', ctx);
const plan = (...a) => JSON.parse(JSON.stringify(ctx.plan(...a)));

const src = [
    { id: 'a', no: 'NO.03' },
    { id: 'b1', no: 'NO.01', groupId: 'g1', groupNo: 'NO.01' },
    { id: 'b2', no: 'NO.01', groupId: 'g1', groupNo: 'NO.01' },
    { id: 'b3', no: 'NO.01-2', groupId: 'g1', groupNo: 'NO.01', surveyExtra: true },
    { id: 'c', no: 'NO.02' }
];
// 받는 층: 1, 2, 5 (3·4 빈 번호) → 6부터
const dst = [{ id: 'x', no: 'NO.01' }, { id: 'y', no: 'NO.02' }, { id: 'z', no: 'NO.05' }];

let p = plan(src, ['a', 'b2'], dst, {});
assert.deepStrictEqual(p.members.map((d) => d.id).sort(), ['a', 'b1', 'b2', 'b3'], '묶음 전체가 같이 간다');
assert.strictEqual(p.units.length, 2, '번호칸 2개');
assert.deepStrictEqual(p.units.map((u) => [u.oldMain, u.newMain]), [[1, 6], [3, 7]], '원래 번호 순으로 마지막 번호 뒤에');

p = plan(src, ['c'], [], {});
assert.deepStrictEqual(p.units.map((u) => u.newMain), [1], '빈 층이면 1번부터');

p = plan(src, ['a', 'c'], dst, { keepNumbers: true });
assert.deepStrictEqual(p.units.map((u) => u.newMain), [2, 3], '외부끼리 이동은 번호 그대로');

// 외부 번호 공간: 옮기는 마킹 자신은 최대 번호 계산에서 뺀다
p = plan(src, ['a'], src.concat(dst), {});
assert.strictEqual(p.units[0].newMain, 6, '자기 자신 번호는 세지 않음');

p = plan(src, [], dst, {});
assert.strictEqual(p.members.length, 0, '고른 것이 없으면 빈 계획');

// ---- 화면 ----
assert.ok(/id="btnTransferSelectedDefects"[^>]*hidden disabled/.test(html), 'PC 버튼');
assert.ok(/id="mobileBtnTransferSelected"[^>]*hidden disabled/.test(html), '모바일 버튼');
assert.ok(/\['btnTransferSelectedDefects', 'mobileBtnTransferSelected'\]\.forEach/.test(app), '선택 수에 따라 보이기');
assert.ok(/\['btnTransferSelectedDefects', \(\) => openDefectTransferModal\(\)\]/.test(app), 'PC 클릭 연결');
assert.ok(/\['mobileBtnTransferSelected', \(\) => openDefectTransferModal\(\)\]/.test(app), '모바일 클릭 연결');
assert.ok(/delete defectHistory\[sk\];\s*delete defectHistory\[dk\];/.test(app), '이동 뒤 두 층 되돌리기 기록 비움');

// 2026-12-09 PC: 창 안을 누르면 수정창이 닫히며 선택이 풀린다 → 창을 열 때 고른 마킹을 기억해 그것으로 옮긴다
assert.ok(/_defectTransferPick = \{ bId: state\.currentBuildingId, floor: state\.currentFloor, ids: pickedIds \};/.test(app), '창 열 때 고른 마킹 기억');
assert.ok(/transferSelectedDefectsToFloor\(dstFc, mode, pick\.ids\)/.test(app), '기억한 마킹으로 실행');
assert.ok(/Array\.isArray\(pickedIds\) \? pickedIds\.slice\(\)/.test(app), '넘겨받은 마킹을 우선');
assert.ok(/isDefectModalOpen\(\) && typeof closeDefectModal === 'function'\) \{\s*closeDefectModal\(\);/.test(app), '수정창을 먼저 저장하며 닫음');

console.log('test-defect-floor-transfer: OK');
