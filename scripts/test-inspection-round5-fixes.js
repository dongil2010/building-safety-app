#!/usr/bin/env node
'use strict';
/**
 * 2026-12-13 점검 목록 5차 — 순수 로직 수정 확인(테스트 데이터만)
 *  B36 손글씨 메모: 지운 획이 병합에서 되살아나지 않음 · 작성자는 계정 uid 우선
 *  B37 DXF 빗금: 꼭짓점을 스치는 빗금선에서 안팎이 뒤집히지 않음
 *  B38 통심 위치 결합: 정규식 \s (소문자 s를 지우지 않음)
 *  I17 계정별 메모: 지운 기록을 모든 층에 복제하지 않음
 *  T19 조사 (으)로
 *  B35 뒤로가기: 누락 창 연결(정적)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

// ---- B36 ----
const sk = require(path.join(ROOT, 'js', 'core', 'sketch-memo.js'));
(function () {
    const st = {};
    const F = 'B_ROUND_SKETCH_MEMO';
    const s1 = { c: '#000', w: 3, e: 0, p: [1, 1, 50, 5, 5, 50], i: 'sA' };
    const s2 = { c: '#000', w: 3, e: 0, p: [9, 9, 50, 7, 7, 50], i: 'sB' };
    const rec = sk.saveSheet(st, F, { title: '옥상', strokes: [s1, s2], by: '김', byUid: 'U1' }, 100);
    const serverCopy = JSON.parse(JSON.stringify(sk.packFor(st, F)));   // 서버에 올라간 사본(획 2개)
    // 같은 창에서 s2를 되돌리기로 빼고 저장
    const session = new Set([sk.strokeKey(s1), sk.strokeKey(s2)]);
    const editor = [s1];
    const stored = sk.listFor(st, F)[0].strokes;
    const gone = sk.goneKeysForSave(editor, stored, session);
    assert.deepStrictEqual(gone, ['i:sB'], '되돌리기로 뺀 저장된 획만 지운 기록');
    sk.saveSheet(st, F, { id: rec.id, title: '옥상', strokes: sk.mergeEditorStrokes(editor, stored, session), gone }, 200);
    assert.strictEqual(sk.listFor(st, F)[0].strokes.length, 1);
    // 서버 옛 사본(s2 포함)과 병합해도 s2가 되살아나지 않음
    const mergeFn = (o1, cur, d1, dcur, a1, acur) => {
        // 간단한 mergeNdtDataMaps 대역: 같은 id는 updatedAt 나중 것
        const out = Object.assign({}, cur);
        Object.keys(o1).forEach((k) => {
            const byId = {};
            (cur[k] || []).concat(o1[k] || []).forEach((r) => { const c = byId[r.id]; if (!c || (r.updatedAt || 0) >= (c.updatedAt || 0)) byId[r.id] = r; });
            out[k] = Object.values(byId);
        });
        return { ndtData: out, deletedNdtIds: Object.assign({}, dcur, d1), deletedNdtAt: Object.assign({}, acur, a1) };
    };
    sk.mergePackIntoState(st, F, serverCopy, mergeFn);
    const after = sk.listFor(st, F)[0];
    assert.deepStrictEqual(after.strokes.map((x) => x.i), ['sA'], '지운 획이 서버 사본과 만나도 되살아나지 않음');
    assert.ok(after.gone.indexOf('i:sB') >= 0, '지운 기록 유지');
    assert.ok(sk.packFor(st, F).items[0].gone.indexOf('i:sB') >= 0, '지운 기록이 서버로도 실림');
    // 다른 사람이 서버에 더한 획은 합쳐짐
    const other = JSON.parse(JSON.stringify(sk.packFor(st, F)));
    other.items[0].strokes.push({ c: '#f00', w: 3, e: 0, p: [3, 3, 50], i: 'sC' });
    other.items[0].updatedAt = 300;
    sk.mergePackIntoState(st, F, other, mergeFn);
    assert.deepStrictEqual(sk.listFor(st, F)[0].strokes.map((x) => x.i).sort(), ['sA', 'sC']);
    // 지운 획을 다시 실행(redo)으로 살려 저장하면 새 획 ID로 살아남음
    sk.saveSheet(st, F, { id: rec.id, strokes: sk.listFor(st, F)[0].strokes.concat([s2]) }, 400);
    const revived = sk.listFor(st, F)[0].strokes;
    assert.strictEqual(revived.length, 3, '다시 살린 획은 남음');
    assert.ok(revived.every((x) => x.i !== 'sB'), '살린 획은 새 ID');
    // 제목은 비워서 저장할 수 있다(U23)
    sk.saveSheet(st, F, { id: rec.id, title: '' , strokes: revived }, 500);
    assert.strictEqual(sk.listFor(st, F)[0].title, '');
})();
(function () {
    // 동명이인(이름 같고 계정 다름) · 이름 변경(계정 같음)
    const st = { sketchMemos: { F: [
        { id: 'a', by: '김', byUid: 'U1', createdAt: 1, updatedAt: 1, strokes: [] },
        { id: 'b', by: '김', byUid: 'U2', createdAt: 2, updatedAt: 5, strokes: [] }
    ] } };
    const me = { uid: 'U1', name: '김' };
    assert.strictEqual(sk.pickInitialSheet(st, 'F', me).id, 'a', '동명이인 메모를 내 것으로 안 봄');
    const tabs = sk.sheetTabs(st, 'F', me);
    assert.deepStrictEqual(tabs.map((t) => t.mine), [true, false]);
    assert.strictEqual(sk.labelFor(st, 'F', 'b', me), '김 메모-1', '남의 메모는 그 사람 번호·이름');
    const renamed = { uid: 'U1', name: '김철수' };
    assert.strictEqual(sk.labelFor(st, 'F', 'a', renamed), '메모-1', '이름을 고쳐도 내 메모');
    assert.ok(sk.sheetTabs(st, 'F', renamed)[0].mine);
    // 이름만 넘기는 옛 호출은 이름 비교 그대로
    assert.strictEqual(sk.pickInitialSheet(st, 'F', '김').id, 'b');
})();

// ---- B37 ----
(function () {
    const src = fs.readFileSync(path.join(ROOT, 'js', 'core', 'dxf-write.js'), 'utf8');
    const a = src.indexOf('function clipLineToPolygon(');
    let depth = 0; let i = src.indexOf('{', a); const start = a;
    for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (!depth) break; } }
    const clip = vm.runInNewContext('(' + src.slice(start, i + 1) + ')', { Math });
    // 마름모(꼭짓점 (0,-10),(10,0),(0,10),(-10,0)) — 수평선 y=0 은 왼쪽·오른쪽 꼭짓점을 정확히 지난다(지나가는 꼭짓점)
    const diamond = [{ x: 0, y: -10 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: -10, y: 0 }];
    let segs = clip(-20, 0, 20, 0, diamond);
    assert.strictEqual(segs.length, 1);
    assert.ok(Math.abs(segs[0].x1 + 10) < 1e-9 && Math.abs(segs[0].x2 - 10) < 1e-9, '안쪽 한 토막');
    // 수평선 y=-10 은 위 꼭짓점만 스친다 — 빗금이 바깥에 그어지면 안 됨
    segs = clip(-20, -10, 20, -10, diamond);
    assert.ok(segs.every((sg) => Math.abs(sg.x2 - sg.x1) < 1e-9), '스치는 꼭짓점: 바깥 빗금 없음');
    // 오목 다각형(아래가 파인 모양): 수평선이 파인 꼭짓점(위로 솟은 안쪽 꼭짓점)을 스칠 때 두 토막
    const notch = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 5 }, { x: 0, y: 10 }];
    segs = clip(-5, 5, 25, 5, notch);
    const total = segs.reduce((n, sg) => n + Math.abs(sg.x2 - sg.x1), 0);
    // 줄이 파인 꼭짓점(10,5)에 닿기만 하므로 0~20 전체가 안쪽(예전엔 교점 3개라 10~20 이 빠졌다)
    assert.ok(Math.abs(total - 20) < 1e-9 && segs.every((sg) => Math.min(sg.x1, sg.x2) >= -1e-9 && Math.max(sg.x1, sg.x2) <= 20 + 1e-9), '영역 밖으로 안 나감');
    // 위로 솟은 꼭짓점 둘(10,5)·(30,5)을 스치고 지나가는 줄 — 교점 홀짝이 깨지면 바깥(파인 곳 위)에 빗금이 생긴다
    const crown = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 10 }, { x: 30, y: 5 }, { x: 20, y: 10 }, { x: 10, y: 5 }, { x: 0, y: 10 }];
    clip(-5, 5, 45, 5, crown).forEach((sg) => {
        const mx = (sg.x1 + sg.x2) / 2;
        assert.ok(mx > 0 && mx < 40, '왕관 모양 안쪽');
    });
    // 45° 빗금 여러 줄이 꼭짓점을 지나도 모든 토막의 가운데가 다각형 안
    const inside = (px, py, poly) => {
        let c = false;
        for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
            const pk = poly[k], pj = poly[j];
            if ((pk.y > py) !== (pj.y > py) && px < ((pj.x - pk.x) * (py - pk.y)) / (pj.y - pk.y) + pk.x) c = !c;
        }
        return c;
    };
    const tri = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
    for (let d = -12; d <= 12; d += 1) {
        clip(d - 20, -20, d + 20, 20, tri).forEach((sg) => {
            assert.ok(inside((sg.x1 + sg.x2) / 2, (sg.y1 + sg.y2) / 2, tri) || Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1) < 1e-9, '45° 빗금 d=' + d);
        });
    }
})();

// ---- B38 ----
(function () {
    const G = require(path.join(ROOT, 'js', 'shared', 'grid-lines.js'));
    const j = G.joinAxisParts;
    const out = j(['s1', 'a2']);
    assert.ok(/^a2/.test(out), '「s1」의 s를 지우지 않고 a < s 순서: ' + out);
    assert.strictEqual(j(['  B3', ' A1']), ' A1/  B3', '앞 공백을 건너뛰고 첫 영문자로 순서');
})();

// ---- I17 ----
(function () {
    const A = require(path.join(ROOT, 'js', 'core', 'memo-author-sync.js'));
    const st = {
        drawingMemos: { 'B_1F': [{ id: 'memo_1' }], 'B_2F': [], 'B_3F': [{ id: 'old-legacy-9' }] },
        deletedMemoIds: {}, sketchMemos: {}, deletedSketchIds: {}
    };
    const p = { v: 1, memos: {}, sketches: [], deleted: { memo_1: 9, 'old-legacy-9': 9, sketch_1_x: 9, memo_gone: 9 } };
    const P = A.toPacks(p, 'B', 'ROUND_SKETCH_MEMO', Object.keys(st.drawingMemos), st);
    assert.deepStrictEqual(P.memoPacks['B_1F'].deletedIds, ['memo_1'], '그 메모가 있는 층에만');
    assert.deepStrictEqual(P.memoPacks['B_3F'].deletedIds, ['old-legacy-9'], '옛 형식 id 지운 기록도 실림');
    assert.ok(!P.memoPacks['B_2F'], '관계없는 층에는 복제 안 함');
    assert.deepStrictEqual(P.sketchPack.deletedIds, ['sketch_1_x']);
    const total = Object.keys(P.memoPacks).reduce((n, k) => n + P.memoPacks[k].deletedIds.length, 0);
    assert.strictEqual(total, 2, '층 수 × 지운 수로 불지 않음');
})();

// ---- T19 ----
(function () {
    const R = require(path.join(ROOT, 'js', 'core', 'photo-relay-native.js'));
    assert.strictEqual(R.josaRo('갤럭시 탭 (192.168.0.5)'), '로');
    assert.strictEqual(R.josaRo('갤럭시 탭 (10.0.0.3)'), '으로');
    assert.strictEqual(R.josaRo('태블릿'), '으로');
    assert.strictEqual(R.josaRo('갤럭시'), '로');
    assert.strictEqual(R.josaRo('서울'), '로');
    const src = fs.readFileSync(path.join(ROOT, 'js', 'core', 'photo-relay-native.js'), 'utf8');
    assert.ok(src.indexOf('} 로 바로') < 0, '조사 앞 띄어쓰기 없음');
    assert.ok(src.indexOf('영문 32자(한글 약 10자)까지') >= 0);
})();

// ---- B35 (정적) ----
(function () {
    const app = fs.readFileSync(path.join(ROOT, 'app', '02-buildings.js'), 'utf8');
    assert.ok(/function closeTopDynamicOverlayForBack\(\)[\s\S]{0,200}bsaPhotoCrop[\s\S]{0,400}drawingEditor[\s\S]{0,500}sketchMemoOverlay[\s\S]{0,400}printCropModal/.test(app), '동적 창: 자르기 → 편집기 → 손글씨 → 출력 범위');
    assert.ok(/closeTopGenericModalForBack\(\)\) return true;/.test(app), '나머지 정적 모달 일괄 처리');
    assert.ok(/BACK_NEVER_CLOSE_IDS = new Set\(\['loginOverlay'\]\)/.test(app), '로그인 화면은 닫지 않음');
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    ['addDongModal', 'addSurveyRoundModal', 'memberApprovalModal', 'resetPasswordModal', 'deleteAccountModal',
        'drawingPreviewLightbox', 'styleColorModal', 'locationMapLegendModal', 'surveyColumnModal', 'importDefectExcelModal', 'surveyRoundReassignModal']
        .forEach((id) => {
            const at = html.indexOf('id="' + id + '"');
            assert.ok(at > 0 && /class="modal-overlay/.test(html.slice(html.lastIndexOf('<div', at), at)), id + ' 는 .modal-overlay');
            assert.ok(html.slice(at, at + 900).indexOf('class="modal-close"') > 0, id + ' 에 닫기 버튼');
        });
    const de = fs.readFileSync(path.join(ROOT, 'js', 'shared', 'drawing-editor.js'), 'utf8');
    assert.ok(/backPress: backPress/.test(de) && /close: close/.test(de), '도면 편집기 뒤로가기 API');
})();

console.log('test-inspection-round5-fixes: ok');
