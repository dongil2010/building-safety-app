#!/usr/bin/env node
'use strict';

/**
 * 2026-10-14 구조 부재 레이어 — 구조도에서 찾은 부재 기호를 층 도면 위에 반투명하게 겹쳐 보고 옮기기·지우기·추가.
 * 부재 수 점·가이드와는 따로 둔 자료(state.structMembers, pack.structMembers). 화면 전용(출력 제외).
 * 화면 코드(js/tabs/struct-layer.js)는 쓸 때만 불러온다.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const S = require(path.join(root, 'js', 'core', 'struct-members.js'));
const syncMerge = require(path.join(root, 'js', 'core', 'sync-merge.js'));
const mergeFn = syncMerge.mergeNdtDataMaps || (syncMerge.default && syncMerge.default.mergeNdtDataMaps);
assert.strictEqual(typeof mergeFn, 'function', 'sync-merge.mergeNdtDataMaps');

// ---- 넣기·고치기·지우기 ----
const st = {};
const FK = 'b1_1F';
const a = S.add(st, FK, { type: '거더', label: 'fG1', x: 100.04, y: 50, w: 40, h: 12 }, { now: 1000 });
assert.ok(a && a.id && a.x === 100 && a.updatedAt === 1000);
assert.strictEqual(S.add(st, FK, { type: '모름', x: 1, y: 1, w: 1, h: 1 }), null, '모르는 종류는 안 넣는다');
assert.strictEqual(S.add(st, FK, { type: '빔', x: 1, y: 1, w: 0, h: 1 }), null, '크기 없는 것은 안 넣는다');
const b = S.add(st, FK, { type: '기둥', label: 'C1', x: 10, y: 10, w: 12, h: 12 }, { now: 1000 });
assert.notStrictEqual(a.id, b.id, '같은 시각에 넣어도 id가 다르다');
assert.strictEqual(S.listFor(st, FK).length, 2);
assert.strictEqual(S.listFor(st, 'b1_2F').length, 0, '층마다 따로');
assert.ok(S.hasAny(st, FK) && !S.hasAny(st, 'b1_2F'));

const moved = S.update(st, FK, a.id, { x: 120, y: 60 }, 1000);
assert.ok(moved.x === 120 && moved.y === 60 && moved.updatedAt === 1001, '고칠 때마다 시각이 앞으로 간다');
assert.strictEqual(S.update(st, FK, a.id, { type: '빔' }, 2000).type, '빔');
assert.strictEqual(S.update(st, FK, a.id, { type: '엉뚱' }, 2001).type, '빔', '모르는 종류로는 안 바뀐다');
assert.deepStrictEqual(Object.assign({}, S.countsByType(S.listFor(st, FK))), { '기둥': 1, '벽': 0, '거더': 0, '빔': 1, '슬래브': 0 });

// 고르기: 겹치면 작은 것
assert.strictEqual(S.hitTest(S.listFor(st, FK), 10, 10, 0).id, b.id);
assert.strictEqual(S.hitTest(S.listFor(st, FK), 500, 500, 2), null);

const gone = S.remove(st, FK, b.id);
assert.ok(gone && gone.id === b.id);
assert.strictEqual(S.listFor(st, FK).length, 1);
assert.ok(st.deletedStructMemberIds[FK].includes(b.id) && st.deletedStructMemberAt[FK][b.id] === 1000, '묘비 = 마지막 수정 시각');
// 되살리기(같은 id로 다시 넣기)는 묘비를 걷고 더 늦은 시각을 받는다
const back = S.add(st, FK, gone, { id: gone.id, now: 500 });
assert.ok(back.updatedAt > 1000 && !st.deletedStructMemberIds[FK].includes(b.id));

// ---- 기준점 2개 맞춤 ----
// 구조도 (0,0)-(100,0) 을 도면 (1000,2000)-(1200,2000) 에: 2배, 회전 없음
let fit = S.fitTwoPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 1000, y: 2000 }, { x: 1200, y: 2000 });
assert.ok(Math.abs(fit.scale - 2) < 1e-9 && Math.abs(fit.angle) < 1e-9);
let p = S.applyFit(fit, { x: 50, y: 10, w: 20, h: 6 });
assert.ok(Math.abs(p.x - 1100) < 1e-6 && Math.abs(p.y - 2020) < 1e-6 && Math.abs(p.w - 40) < 1e-6 && Math.abs(p.h - 12) < 1e-6);
// 90° 돌아간 도면: 가로·세로 크기가 바뀐다
fit = S.fitTwoPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 500, y: 500 }, { x: 500, y: 600 });
assert.ok(Math.abs(fit.scale - 1) < 1e-9 && Math.abs(fit.angle - 90) < 1e-9);
p = S.applyFit(fit, { x: 100, y: 0, w: 20, h: 6 });
assert.ok(Math.abs(p.x - 500) < 1e-6 && Math.abs(p.y - 600) < 1e-6 && Math.abs(p.w - 6) < 1e-6 && Math.abs(p.h - 20) < 1e-6);
// 기준점 두 개가 같은 곳이면 맞출 수 없다
assert.strictEqual(S.fitTwoPoints({ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 0 }, { x: 9, y: 9 }), null);
assert.strictEqual(S.fitTwoPoints({ x: 0, y: 0 }, { x: 9, y: 9 }, { x: 5, y: 5 }, { x: 5, y: 5 }), null);

// ---- 가져오기: 있던 부재는 지우고(묘비) 새로 넣는다 ----
fit = S.fitTwoPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 1000, y: 2000 }, { x: 1200, y: 2000 });
const before = S.listFor(st, FK).map((d) => d.id);
const n = S.importMembers(st, FK, [
    { type: '기둥', label: 'C1', x: 0, y: 0, w: 6, h: 6 },
    { type: '거더', label: '1G1', x: 50, y: 0, w: 12, h: 5 },
    { type: '엉뚱', label: '?', x: 1, y: 1, w: 1, h: 1 }
], fit, 5000);
assert.strictEqual(n, 2, '모르는 종류는 건너뛴다');
const now = S.listFor(st, FK);
assert.deepStrictEqual(now.map((d) => d.label).sort(), ['1G1', 'C1']);
assert.ok(now.every((d) => !before.includes(d.id)), '새 id');
assert.ok(before.every((id) => st.deletedStructMemberIds[FK].includes(id)), '있던 부재는 묘비로');
assert.ok(now.find((d) => d.label === '1G1').x === 1100 && now.find((d) => d.label === '1G1').w === 24);
assert.strictEqual(S.importMembers(st, FK, [{ type: '기둥', x: 0, y: 0, w: 1, h: 1 }], null), 0, '맞춤이 없으면 아무것도 안 한다');
assert.strictEqual(S.listFor(st, FK).length, 2, '맞춤 없이 부르면 있던 것도 그대로');

// ---- 층 묶음으로 다른 기기와 합치기 ----
const other = {};
S.mergePackIntoState(other, FK, S.packFor(st, FK), mergeFn);
assert.deepStrictEqual(S.listFor(other, FK).map((d) => d.label).sort(), ['1G1', 'C1'], '받은 기기에 그대로');
// 다른 기기가 하나를 옮기고 하나를 지움 → 이 기기에 반영
const g1 = S.listFor(other, FK).find((d) => d.label === '1G1');
const c1 = S.listFor(other, FK).find((d) => d.label === 'C1');
S.update(other, FK, g1.id, { x: 1500 }, 9000);
S.remove(other, FK, c1.id);
S.mergePackIntoState(st, FK, S.packFor(other, FK), mergeFn);
assert.deepStrictEqual(S.listFor(st, FK).map((d) => d.label), ['1G1']);
assert.strictEqual(S.listFor(st, FK)[0].x, 1500, '늦게 고친 쪽이 이긴다');
assert.ok(S.packHasContent(S.packFor(st, FK)) && !S.packHasContent(S.packFor({}, FK)));
// 깨진 항목은 받지 않는다
S.mergePackIntoState(st, FK, { items: [{ id: 'bad', type: '거더', x: 'x', y: 1, w: 1, h: 1 }], deletedIds: [], deletedAt: {} }, mergeFn);
assert.ok(!S.listFor(st, FK).some((d) => d.id === 'bad'));

// ---- 앱 배선 ----
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert.ok(app.includes('structMembers: (window.BSA && window.BSA.structMembers) ? window.BSA.structMembers.packFor(window.state, floorKey)'), '층 묶음에 싣기');
assert.ok(app.includes('window.BSA.structMembers.mergePackIntoState(window.state, floorKey, bundle.structMembers'), '층 묶음에서 받기');
assert.ok(app.includes('window.BSA.structMembers.packHasContent(bundle.structMembers)'), '부재만 있는 층도 올린다');
assert.ok(app.includes('structMembers: window.state.structMembers || {}'), '기기 저장');
assert.ok(app.includes("if (parsed.structMembers && typeof parsed.structMembers === 'object') window.state.structMembers = parsed.structMembers;"), '기기에서 불러오기');
assert.ok(app.includes('window.state.structMembers = {};'), '건물 바꿀 때 비우기');
assert.ok(html.indexOf('js/core/struct-members.js') > 0 && html.indexOf('js/core/struct-members.js') < html.indexOf('src="app.js'), '자료 모듈은 app.js 앞에');
assert.ok(/id="btnStructLayer"/.test(html), '도구 패널 단추');
// 화면 코드는 쓸 때만 불러온다(index.html에 스크립트 태그가 없다)
assert.ok(!/struct-layer\.js/.test(html), '화면 코드는 index.html에 싣지 않는다');
assert.ok(app.includes("s.src = 'js/tabs/struct-layer.js?v=' + encodeURIComponent(window.BSA_APP_VERSION || '');"), '쓸 때 불러오기');
assert.ok(fs.existsSync(path.join(root, 'js', 'tabs', 'struct-layer.js')));
// 화면 전용: 캔버스 그리기·출력 함수에서 structMembers를 읽지 않는다
const uses = app.split('\n').filter((ln) => /structMembers/.test(ln) && /ctx\.|hwp|Hwp|pdf|Pdf|xlsx|Excel/.test(ln));
assert.deepStrictEqual(uses, [], '출력·캔버스에서 구조 부재를 읽지 않는다');
// 화면 코드는 DOM(SVG)으로만 그린다
const layer = fs.readFileSync(path.join(root, 'js', 'tabs', 'struct-layer.js'), 'utf8');
assert.ok(!/getContext\(/.test(layer) && /data-html2canvas-ignore/.test(layer), 'SVG로만 그리고 화면 캡처에서도 뺀다');
// 구조도 페이지 → 앱 넘기기 열쇠가 양쪽에서 같다
const pageJs = fs.readFileSync(path.join(root, 'js', 'struct-plan-page.js'), 'utf8');
// 구조도 그림이 커서 localStorage가 아니라 IndexedDB로 넘긴다(같은 모듈의 saveHandoff/loadHandoff)
assert.ok(pageJs.includes('window.BSA.structMembers.saveHandoff(data)') && layer.includes('api.loadHandoff()'));
assert.ok(!/localStorage\.setItem\('bsa_struct_handoff'/.test(pageJs), '그림을 localStorage에 넣지 않는다');
assert.ok(/js\/core\/struct-members\.js/.test(fs.readFileSync(path.join(root, 'struct-plan.html'), 'utf8')), '구조도 페이지도 넘기기 모듈을 싣는다');
// 구조도 그림은 이 건물 회차 폴더의 floorDrawings 로 올린다(저장소 규칙을 바꾸지 않는다)
assert.ok(app.includes("SA.companyScopedAssetPath(companyId, 'floorDrawings', `struct_${bId}_${fc}_${Date.now()}`, 'png', storageScopeForBuildingId(bId))"));
assert.ok(app.includes('structOverlays: window.state.structOverlays || {}') && app.includes('window.state.structOverlays = {};'));

// ---- 구조도 그림 ----
const so = {};
const FIT = { a: 2, b: 0, tx: 10, ty: 20 };
assert.strictEqual(S.overlayFor(so, FK), null);
assert.strictEqual(S.setOverlay(so, FK, { url: '', x0: 0, y0: 0, x1: 10, y1: 10, fit: FIT }), null, '주소 없으면 안 둔다');
assert.strictEqual(S.setOverlay(so, FK, { url: 'https://x/a.png', x0: 5, y0: 0, x1: 5, y1: 10, fit: FIT }), null, '넓이 없으면 안 둔다');
const o1 = S.setOverlay(so, FK, { url: 'https://x/a.png', storagePath: 'p/a.png', x0: 0, y0: 0, x1: 300, y1: 200, fit: FIT, color: '#2563eb' }, 100);
assert.ok(o1 && S.overlayFor(so, FK).url === 'https://x/a.png' && o1.updatedAt === 100);
const o2 = S.setOverlay(so, FK, { url: 'https://x/b.png', x0: 0, y0: 0, x1: 300, y1: 200, fit: FIT }, 50);
assert.strictEqual(o2.updatedAt, 101, '시각은 앞으로만 간다');
// 층 묶음: 그림만 있는 층도 올린다
const opack = S.packFor(so, FK);
assert.ok(S.packHasContent(opack) && opack.overlay.url === 'https://x/b.png');
const so2 = {};
S.mergePackIntoState(so2, FK, opack, mergeFn);
assert.strictEqual(S.overlayFor(so2, FK).url, 'https://x/b.png', '다른 기기에 그림 주소가 간다');
// 늦게 바꾼 쪽이 이긴다 · 뺀 것도 다른 기기에 간다
S.mergePackIntoState(so2, FK, { items: [], deletedIds: [], deletedAt: {}, overlay: Object.assign({}, opack.overlay, { url: 'https://x/old.png', updatedAt: 1 }) }, mergeFn);
assert.strictEqual(S.overlayFor(so2, FK).url, 'https://x/b.png', '옛 그림이 새 그림을 덮지 않는다');
assert.ok(S.removeOverlay(so, FK, 200));
assert.strictEqual(S.overlayFor(so, FK), null);
S.mergePackIntoState(so2, FK, S.packFor(so, FK), mergeFn);
assert.strictEqual(S.overlayFor(so2, FK), null, '뺀 그림은 다른 기기에서도 빠진다');
// 깨진 그림 정보는 받지 않는다
S.mergePackIntoState(so2, 'b1_9F', { items: [], deletedIds: [], deletedAt: {}, overlay: { url: 'u', x0: 'a', updatedAt: 9 } }, mergeFn);
assert.strictEqual(S.overlayFor(so2, 'b1_9F'), null);
// 그림 레이어: 번호표는 그림이 있으면 기본으로 숨기고, 그림은 기준점 맞춤 행렬로 얹는다
// 기둥·거더·빔 도형은 늘 그리고(그림이 있어도), 「이름」 단추는 이름표 글자만 켜고 끈다(기본 숨김)
assert.ok(layer.includes("function marksOn() { return pref(MARKS_KEY, '') === '1'; }"));
assert.ok(layer.includes('            items.forEach(function (d) {') && layer.includes('if (showLabels && d.label) {'));
assert.ok(!layer.includes('if (showMarks) items.forEach'), '그림이 있다고 도형을 숨기지 않는다');
// 도형만 가져오면 예전 그림은 뺀다
assert.ok(layer.includes('if (hadOverlay && api.removeOverlay(state(), floorKey) && hadOverlay.storagePath) B.deleteStoragePath(hadOverlay.storagePath);'));
assert.ok(layer.includes("'matrix(' + [over.fit.a, over.fit.b, -over.fit.b, over.fit.a, over.fit.tx, over.fit.ty].join(' ') + ')'"));

// ---- 되돌리기·다시 하기(applyRecord): 바뀐 부재만 기록한 모습으로 맞춘다 ----
{
    const su = {};
    const su2 = {};
    const p = S.add(su, FK, { type: '기둥', label: 'C1', x: 10, y: 10, w: 12, h: 12 }, { now: 100 });
    const before = Object.assign({}, p);
    S.update(su, FK, p.id, { x: 50, type: '벽' }, 200);
    const after = Object.assign({}, S.listFor(su, FK)[0]);
    // 옮기기·종류 바꾸기 되돌리기 → 다시 하기
    assert.ok(S.applyRecord(su, FK, p.id, before, 300));
    let cur = S.listFor(su, FK)[0];
    assert.ok(cur.x === 10 && cur.type === '기둥' && cur.label === 'C1' && cur.updatedAt === 300, '되돌린 것도 새 시각(다른 기기에 퍼진다)');
    assert.ok(S.applyRecord(su, FK, p.id, after, 400));
    assert.ok(S.listFor(su, FK)[0].x === 50 && S.listFor(su, FK)[0].type === '벽');
    // 지우기 되돌리기: 같은 id로 되살아나고 묘비가 걷힌다 → 합쳐도 살아 있다
    const rm = S.remove(su, FK, p.id);
    assert.strictEqual(S.listFor(su, FK).length, 0);
    S.mergePackIntoState(su2, FK, S.packFor(su, FK), mergeFn);
    assert.ok(S.applyRecord(su, FK, p.id, rm, 500));
    cur = S.listFor(su, FK);
    assert.ok(cur.length === 1 && cur[0].id === p.id && cur[0].createdAt === 100, '같은 id·처음 만든 시각으로 되살린다');
    assert.ok(!(su.deletedStructMemberIds[FK] || []).includes(p.id), '묘비가 걷힌다');
    S.mergePackIntoState(su2, FK, S.packFor(su, FK), mergeFn);
    assert.strictEqual(S.listFor(su2, FK).length, 1, '되살린 부재가 지운 것을 받은 기기에서도 살아난다');
    // 추가 되돌리기(rec=null) = 지우기, 없는 것을 지우면 false
    assert.ok(S.applyRecord(su, FK, p.id, null, 600));
    assert.strictEqual(S.listFor(su, FK).length, 0);
    assert.strictEqual(S.applyRecord(su, FK, p.id, null, 700), false);
    // 그 사이 다른 기기에서 들어온 부재는 건드리지 않는다
    const other = S.add(su, FK, { type: '빔', x: 1, y: 1, w: 4, h: 2 }, { now: 800 });
    S.applyRecord(su, FK, p.id, before, 900);
    assert.ok(S.listFor(su, FK).some((d) => d.id === other.id), '다른 부재는 그대로');
}
// 화면: 편집 중 Ctrl+Z/Y는 구조 부재가 받고(결함 되돌리기로 안 넘김), 가져오기는 그 층 기록을 버린다
assert.ok(layer.includes("if (isZ && !e.shiftKey) undo(); else redo();"));
assert.ok(layer.includes("e.code === 'KeyZ'"), '한글 입력 상태에서도 Ctrl+Z');
assert.ok(layer.includes('if (ui.hist) delete ui.hist[floorKey];'));

// ---- 지금은 기둥·거더·빔만(벽·슬래브는 우선 뺌), 색: 기둥 빨강 · 거더 파랑 · 빔 황토 ----
assert.deepStrictEqual(S.ACTIVE_TYPES, ['기둥', '거더', '빔']);
assert.ok(S.TYPES.includes('벽') && S.TYPES.includes('슬래브'), '예전 벽·슬래브 자료도 깨지지 않게 저장 종류는 그대로');
assert.strictEqual(S.COLORS['기둥'], '#dc2626');
assert.strictEqual(S.COLORS['거더'], '#2563eb');
assert.strictEqual(S.COLORS['빔'], '#b7791f');
assert.ok(layer.includes('function list() { return api.listFor(state(), B.floorKey()).filter(active); }'), '화면은 세 종류만');
assert.ok(layer.includes('(d.members || []).filter(active)'), '가져올 때도 세 종류만');
{
    const page = fs.readFileSync(path.join(root, 'js', 'struct-plan-page.js'), 'utf8');
    const html = fs.readFileSync(path.join(root, 'struct-plan.html'), 'utf8');
    assert.ok(page.includes("var USE_TYPES = ['기둥', '거더', '빔'];"));
    assert.ok(page.includes("'빔': '#b7791f'"), '페이지와 앱 색이 같다');
    assert.ok(!/<option value="(벽|슬래브)">/.test(html), '종류 바꾸기에 벽·슬래브 없음');
}

// ---- 거더·빔 두께 통일: 종류마다 중간값 두께, 길이·중심·방향은 그대로, 기둥은 그대로 ----
{
    const ms = [
        { type: '거더', x: 50, y: 10, w: 100, h: 2.9 }, { type: '거더', x: 50, y: 60, w: 100, h: 3.6 }, { type: '거더', x: 10, y: 50, w: 2.9, h: 80 },
        { type: '빔', x: 30, y: 30, w: 60, h: 1.4 }, { type: '빔', x: 70, y: 40, w: 2.2, h: 50 }, { type: '빔', x: 80, y: 40, w: 1.4, h: 50 },
        { type: '기둥', x: 0, y: 0, w: 4, h: 3.5 }
    ];
    assert.deepStrictEqual(Object.assign({}, S.beamThickness(ms)), { '거더': 2.9, '빔': 1.4 });
    const u = S.unifyThickness(ms);
    assert.ok(u.filter((d) => d.type === '거더').every((d) => Math.min(d.w, d.h) === 2.9), '거더는 모두 2.9');
    assert.ok(u.filter((d) => d.type === '빔').every((d) => Math.min(d.w, d.h) === 1.4), '빔은 모두 1.4');
    assert.ok(u[1].w === 100 && u[1].x === 50 && u[1].y === 60, '길이·중심 그대로(가로)');
    assert.ok(u[4].h === 50 && u[4].w === 1.4, '세로 보는 폭만 바뀐다');
    assert.deepStrictEqual(u[6], ms[6], '기둥은 그대로');
    assert.strictEqual(ms[1].h, 3.6, '원본은 안 바꾼다(사본)');
}
// 화면: 종류 바꾸면 그 종류 두께, 새로 넣는 보는 가로 막대(통일 두께)
assert.ok(layer.includes('api.update(state(), B.floorKey(), ui.selId, patchForType(cur, t))'));
assert.ok(layer.includes('return { w: Math.max(len, thick * 3), h: thick };'));
{
    const page = fs.readFileSync(path.join(root, 'js', 'struct-plan-page.js'), 'utf8');
    assert.ok(page.includes('st.members = unifyBeams(clone(st.shapes.members));'), '페이지: 읽은 보 두께 통일');
    assert.ok((page.match(/st\.members = unifyBeams\(st\.members\);/g) || []).length >= 2, '페이지: 종류 바꾸면 다시 통일');
    // 페이지 편집(2026-10-17): 앱 레이어처럼 고르기·옮기기·끝 늘이기·그리기·지우기·되돌리기
    const html = fs.readFileSync(path.join(root, 'struct-plan.html'), 'utf8');
    ['value="edit"', 'value="draw:거더"', 'value="draw:빔"', 'id="btnUndo"', 'id="btnDel"'].forEach((s) => assert.ok(html.includes(s), '페이지 편집 칸: ' + s));
    assert.ok(page.includes("if (action.indexOf('draw:') === 0) { addLinePoint(p, action.slice(5)); return; }"), '페이지: 거더·빔 두 점 그리기');
    assert.ok(page.includes('MS.splitRun({ horiz: horiz, from: from, to: to, perp: perp, minLen: th * 0.5 }, cutters)'), '페이지: 사이 기둥·거더에서 끊음');
    assert.ok(page.includes('var g = grabEnd(p, pad);'), '페이지: 고른 보 끝 잡고 늘이기');
    assert.ok(page.includes('st.mdrag ||'), '페이지: 부재를 끌 때는 화면 이동 안 함');
    assert.ok(!/action === '기둥' && readMode\(\) === 'ai'/.test(page), '페이지: 빈 곳 기둥 추가는 모든 방식에서');
}

// ---- 기둥 크기(2026-10-17): 고른 기둥 모서리를 끌어 크기 바꾸기, 새 기둥은 이 층에서 마지막으로 고친 크기로 ----
assert.ok(layer.includes('var cornerGrab = grabCorner(p, pad);'), '고른 기둥 모서리 잡기');
assert.ok(layer.includes("else if (dr.mode === 'size') Object.assign(d, sizeTo(dr, p));"), '끄는 동안 크기');
assert.ok(layer.includes("if (e.type !== 'pointercancel') rememberColumnSize(now.w, now.h);"), '고친 크기를 기억');
assert.ok(layer.includes("if (type === '기둥') { var cs = savedColumnSize(); if (cs) return cs; }"), '새 기둥은 기억한 크기로');
assert.ok(layer.includes("var COL_SIZE_KEY = 'bsa_struct_col_size:';") && layer.includes('COL_SIZE_KEY + B.floorKey()'), '층마다 따로 기억');
assert.ok(layer.includes("return type === '기둥' ? { w: s * 0.4, h: s * 0.4 } : { w: s, h: s * 0.5 };"), '구조도 없는 층 첫 기둥은 정사각형');

// ---- 기둥 줄(2026-10-17): 줄 찾기 · 끝 끌면 기울이기 · 가운데 끌면 줄째 옮기기 ----
{
    const C = (id, x, y) => ({ id, type: '기둥', x, y, w: 10, h: 10 });
    const cols = [C('a', 0, 0), C('b', 100, 0), C('c', 200, 0), C('d', 0, 100), C('e', 103, 100), C('f', 200, 100),
        C('g', 0, 200), C('h', 106, 200), C('i', 200, 200), C('z', 50, 350), { id: 'G1', type: '거더', x: 50, y: 0, w: 80, h: 6 }];
    const L = S.columnLines(cols, 4, 30);
    const got = L.map((l) => l.dir + ':' + l.ids.slice().sort().join('')).sort();
    assert.deepStrictEqual(got, ['h:abc', 'h:def', 'h:ghi', 'v:adg', 'v:beh', 'v:cfi'], '세로 3·가로 3줄(살짝 기운 줄 포함, 홀로 떨어진 기둥·거더 제외): ' + got);
    const beh = L.find((l) => l.ids.includes('e') && l.dir === 'v');
    assert.ok(Math.abs(beh.p0.y - 0) < 1e-6 && Math.abs(beh.p1.y - 200) < 1e-6 && beh.p1.x > beh.p0.x, '기운 줄 양 끝');
    assert.deepStrictEqual(S.columnLines(cols, 4, 1).filter((l) => l.dir === 'v').map((l) => l.ids.slice().sort().join('')).sort(), ['adg', 'cfi'], '허용 각도 밖이면 줄 아님');
    assert.deepStrictEqual(S.columnLines([C('a', 0, 0)], 4), [], '기둥 하나는 줄 아님');
    const r = S.rotateAbout({ x: 10, y: 0 }, { x: 0, y: 0 }, Math.PI / 2);
    assert.ok(Math.abs(r.x) < 1e-9 && Math.abs(r.y - 10) < 1e-9, '점 돌리기');
}
assert.ok(layer.includes('ui.lines = api.columnLines(items,'), '편집 「줄」에서 줄 찾기');
assert.ok(layer.includes('data-act="lines"'), '「줄」 단추');
assert.ok(layer.includes('var lg = grabLine(p);'), '줄 손잡이 잡기');
assert.ok(layer.includes("tf = function (q) { return api.rotateAbout(q, dr.pivot, ang); };"), '끝 = 반대쪽 끝을 축으로 기울이기');
assert.ok(layer.includes("tf = function (q) { return { x: q.x + dx, y: q.y + dy }; };"), '가운데 = 줄째 옮기기');
assert.ok(layer.includes('if (changes.length) pushHist(fk, changes);'), '줄 끌기는 되돌리기 한 번에');

// ---- 거더·빔은 시작→끝 두 번 눌러 추가(기둥에 붙어 면에서 면까지), 추가 중엔 기둥을 눌러도 고르지 않음 ----
assert.ok(/if \(isLineType\(ui\.addType\)\) \{[\s\S]{0,200}else addLinePoint\(p, pad\);\s*return;/.test(layer), '추가 중엔 고르기 전에 시작·끝 점(손가락은 뗄 때, 2026-10-20)');
assert.ok(layer.includes("if (hit.type === '기둥') return { id: hit.id, x: hit.x, y: hit.y, hx: hit.w / 2, hy: hit.h / 2, on: '기둥' };"), '기둥 중심에 붙는다');
assert.ok(layer.includes('var from = horiz ? lo.x + lo.hx : lo.y + lo.hy, to = horiz ? hi.x - hi.hx : hi.y - hi.hy;'), '기둥 면에서 면까지');
assert.ok(layer.includes("if (ui.pend) { ui.pend = null; ui.builtSig = ''; sync(); }"), 'Esc로 시작 점 취소');
// ---- 고른 거더·빔은 끝 손잡이를 끌어 늘이고 줄인다(반대 끝 고정, 기둥·거더 면에 붙음, 뒤집히지 않음) ----
assert.ok(layer.includes('var endGrab = grabEnd(p, pad);'));
assert.ok(layer.includes("if (dr.mode === 'end') Object.assign(d, dr.slant ? stretchSlant(dr, p) : stretchTo(dr, dr.horiz ? p.x : p.y));"));
assert.ok(layer.includes("var sp = snapPoint(pe, padE, d.type, d.id);"), '놓을 때 기둥·거더 면에 붙임(자기 자신 빼고)');
assert.ok(layer.includes("var lo = dr.which === 'e' ? dr.fixed : Math.min(at, dr.fixed - dr.minLen);"), '반대 끝을 넘어가도 뒤집히지 않음');
// ---- 직접 그릴 때 줄 맞춤: 같은 종류·같은 방향 보의 중심선이 가까우면 그 줄에 ----
assert.ok(layer.includes('var perp = alignPerp(type, horiz, horiz ? (s.y + a.y) / 2 : (s.x + a.x) / 2, th, pad);'));
assert.ok(layer.includes("if (d.type !== type || d.ang || (d.w >= d.h) !== horiz) return;"), '같은 종류·같은 방향끼리만');
// 기둥도 다른 기둥의 세로줄·가로줄에 따로 맞춤 — 새로 찍을 때만. 찍은 뒤 끌어 옮기면 놓은 자리 그대로(2026-10-17)
assert.ok(layer.includes("var at = ui.addType === '기둥' ? alignColumn(p.x, p.y, Math.max(sz.w, sz.h), pad) : p;"));
assert.ok(!layer.includes('now = alignColumn(d.x, d.y'), '옮길 때는 찍을 때 줄 맞춤을 안 씀');
// 옮길 때: 원래 줄엔 약하게(화면 6px), 다른 줄(먼저 옮긴 기둥의 새 줄 포함)엔 붙음 — 끄는 동안 바로 보임
assert.ok(layer.includes('var al = alignColumnMove(d.x, d.y, Math.max(d.w, d.h), padM, d.id, dr.orig);'), '끄는 동안 줄 맞춤');
{
    // alignColumnMove를 떼어 내 실제로 돌려 본다
    const src = layer.slice(layer.indexOf('function withGridSnap('), layer.indexOf('function addLinePoint('));
    const cols = [{ id: 'a', type: '기둥', x: 100, y: 0 }, { id: 'b', type: '기둥', x: 100, y: 50 }, { id: 'm', type: '기둥', x: 130, y: 100 }];
    let grid = null;
    const f = new Function('list', 'gridSets', 'api', 'ui', src + '; return alignColumnMove;')(() => cols, () => S.gridLineSets(grid), S, {});
    const orig = { x: 100, y: 100 };   // 옮기는 기둥(c)은 원래 x=100 줄, m은 먼저 옮겨 x=130 새 줄
    assert.deepStrictEqual(f(108, 100, 10, 2, 'c', orig), { x: 108, y: 100 }, '원래 줄(100)에서 8 떨어지면 안 붙음(약하게)');
    assert.deepStrictEqual(f(101, 140, 10, 2, 'c', orig), { x: 100, y: 140 }, '원래 줄에 아주 가까우면 붙음(세로로만 옮길 때)');
    assert.deepStrictEqual(f(127, 100, 10, 2, 'c', orig), { x: 130, y: 100 }, '먼저 옮긴 기둥의 새 줄(130)에 붙음');
    assert.deepStrictEqual(f(118, 77, 10, 2, 'c', orig), { x: 118, y: 77 }, '어느 줄에서도 멀면 그대로');
    // 2026-12-06 행·열 선(예전 통심선 대신) 교차점에도 붙음
    grid = { groups: [{ axis: 'col', lines: [{ pts: [{ x: 160, y: 0 }, { x: 160, y: 800 }] }] }, { axis: 'row', lines: [{ pts: [{ x: 0, y: 80 }, { x: 1000, y: 80 }] }] }] };
    assert.deepStrictEqual(f(157, 76, 10, 2, 'c', orig), { x: 160, y: 80 }, '행·열 교차점에 붙음');
    grid.visible = false;
    assert.deepStrictEqual(f(157, 76, 10, 2, 'c', orig), { x: 157, y: 76 }, '숨긴 행·열엔 안 붙음');
}
// ---- 2026-12-06 통심선 → 행·열 선으로 통일: 기둥은 행·열(꺾인·기운 선 포함) 교차점에 붙고, 「통심선」 메뉴는 없음 ----
{
    const grid = {
        groups: [
            { axis: 'col', lines: [{ pts: [{ x: 100, y: 0 }, { x: 100, y: 800 }] }, { pts: [{ x: 300, y: 0 }, { x: 300, y: 400 }, { x: 400, y: 800 }] }] },   // 두 번째 열 선은 y=400에서 꺾임
            { axis: 'row', lines: [{ pts: [{ x: 0, y: 50 }, { x: 1000, y: 50 }] }, { pts: [{ x: 0, y: 600 }, { x: 1000, y: 600 }] }] }
        ]
    };
    const sets = S.gridLineSets(grid);
    assert.strictEqual(sets.col.length, 2); assert.strictEqual(sets.row.length, 2);
    assert.deepStrictEqual(S.snapToGridLines(96, 56, sets, 10), { x: 100, y: 50, onCol: true, onRow: true }, '교차점에 붙음');
    assert.deepStrictEqual(S.snapToGridLines(250, 53, sets, 10), { x: 250, y: 50, onCol: false, onRow: true }, '가까운 선 하나에만(선 위 점)');
    const k = S.snapToGridLines(355, 597, sets, 10);   // 꺾인 열 선(300,400)-(400,800) 위 y=600 → x=350
    assert.ok(k.onCol && k.onRow && Math.abs(k.x - 350) < 1e-9 && Math.abs(k.y - 600) < 1e-9, '꺾인 선과 행 선의 교차점');
    assert.deepStrictEqual(S.snapToGridLines(500, 300, sets, 10), { x: 500, y: 300, onCol: false, onRow: false }, '멀면 그대로');
    const cross = S.gridCrossings(sets);
    assert.deepStrictEqual(cross.map((p) => [Math.round(p.x), Math.round(p.y)]), [[100, 50], [100, 600], [300, 50], [350, 600]], '열 2 × 행 2 = 교차점 4곳');
    const cols = [{ id: 'c', type: '기둥', x: 302, y: 49, w: 20, h: 20 }, { id: 'g', type: '거더', x: 100, y: 600, w: 40, h: 6 }];
    assert.deepStrictEqual(S.emptyCrossings(cross, cols).map((p) => [Math.round(p.x), Math.round(p.y)]), [[100, 50], [100, 600], [350, 600]], '기둥 있는 곳만 뺌(거더는 기둥 아님)');
    assert.deepStrictEqual(S.gridCrossings(S.gridLineSets({ groups: [grid.groups[0]] })), [], '행 선이 없으면 교차점 없음');
    assert.deepStrictEqual(S.gridLineSets(Object.assign({}, grid, { visible: false })), { col: [], row: [] }, '숨긴 행·열은 안 씀');
    assert.deepStrictEqual(S.gridLineSets(Object.assign({}, grid, { pendingScale: { w: 10, h: 10 } })), { col: [], row: [] }, '다른 층에서 복사해 크기 맞추기 전 선은 안 씀');
    assert.deepStrictEqual(S.gridLineSets(null), { col: [], row: [] });
    // 옛 '통심선' 자료(서버 샘플 건물 1개 층)는 지우지 않고 남겨 두되 부재 개수엔 안 셈
    const st = {};
    const old = S.add(st, 'F', { type: '통심선', label: '', x: 300, y: 400, w: 1, h: 800 });
    assert.ok(old && S.isLegacyGrid(old), '옛 통심선 자료도 깨지지 않고 읽힘');
    assert.ok(!('통심선' in S.countsByType(S.listFor(st, 'F'))), '부재 개수에 안 셈');
    assert.ok(!S.ACTIVE_TYPES.includes('통심선'), '부재 목록(ACTIVE)엔 안 들어감');
}
assert.ok(!layer.includes('data-act="grid"') && !layer.includes('startGridDrag') && !layer.includes('gridMode'), '「통심선」 긋기·옮기기 메뉴 없음');
assert.ok(!/gridRecord|snapToGrid\(|emptyGridCrossings/.test(S && Object.keys(S).join(' ')), '옛 통심선 계산 함수 없음');
assert.ok(layer.includes('data-act="fillcross"') && layer.includes('function fillGridCrossings()'), '「교차점 기둥 넣기」 단추(행·열 교차점)');
assert.ok(layer.includes("var pts = api.emptyCrossings ? api.emptyCrossings(gridCrossPts(), list()) : [];"), '교차점은 행·열 선에서');
assert.ok(layer.includes("var fk = B.floorKey(), sz = defaultSize('기둥'), changes = [];"), '마지막으로 고친 기둥 크기로');
assert.ok(layer.includes("var g = api.snapToGridLines ? api.snapToGridLines(x, y, gridSets(), Math.min(pad * 3, size * 0.75)) : null;"), '기둥 찍을 때 행·열 교차점에 붙음(화면 약 18px 안)');
assert.ok(layer.includes("var grid = typeof B.gridLines === 'function' ? B.gridLines() : null;"), '행·열 선은 브리지로 읽기만');
// 행·열(floorGridLines)은 회사 공통 설정 — 구조 부재 쪽은 읽기만, 절대 쓰거나 비우지 않는다(11-06·12-03 소실 사고)
{
    const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    const i = appJs.indexOf('gridLines: () => {'), bridge = appJs.slice(i, appJs.indexOf('onMapTab:', i));
    assert.ok(i > 0 && bridge.includes('G.normalizeGrid(raw)'), '브리지는 정리한 사본을 돌려줌');
    assert.ok(!/floorGridLines(s*[[^]]*])?s*=[^=]/.test(bridge) && !/deletes+state.floorGridLines/.test(bridge), '브리지가 행·열에 안 씀');
    assert.ok(!/floorGridLines(s*[[^]]*])?s*=[^=]/.test(layer) && !/deletes+[w.]*floorGridLines/.test(layer), '구조 부재 화면이 행·열에 안 씀');
    // 실제로: 행·열 사본을 읽고 교차점 기둥을 넣어도 원래 행·열 자료는 그대로
    const G = require(path.join(root, 'js', 'shared', 'grid-lines.js'));
    const raw = { groups: [{ id: 'g1', axis: 'col', prefix: 'X', start: 1, lines: [{ id: 'l1', seq: 1, pts: [{ x: 10, y: 0 }, { x: 10, y: 100 }] }] },
        { id: 'g2', axis: 'row', prefix: 'Y', start: 1, lines: [{ id: 'l2', seq: 1, pts: [{ x: 0, y: 20 }, { x: 100, y: 20 }] }] }] };
    const before = JSON.stringify(raw);
    const st = { floorGridLines: { b_1F: raw } };
    const copy = G.normalizeGrid(st.floorGridLines.b_1F);
    const pts = S.emptyCrossings(S.gridCrossings(S.gridLineSets(copy)), []);
    pts.forEach((q) => S.add(st, 'b_1F', { type: '기둥', label: '', x: q.x, y: q.y, w: 4, h: 4 }));
    copy.groups[0].lines[0].pts[0].x = 999;   // 사본을 고쳐도
    assert.strictEqual(S.listFor(st, 'b_1F').length, 1, '교차점 1곳에 기둥');
    assert.strictEqual(JSON.stringify(st.floorGridLines.b_1F), before, '원래 행·열은 그대로');
    assert.deepStrictEqual(Object.keys(st.floorGridLines), ['b_1F']);
}
// 2026-11-26 「스냅이 지 맘대로 꽂힘」: 붙는 거리를 화면 px로 묶음(확대해도 먼 선에 안 붙음), Alt = 안 붙임
assert.ok(layer.includes("var reach = Math.min(Math.max(pad * 2, size * 0.5), pad * 3), bx = x"), '기둥 줄 맞춤도 화면 약 18px 안');
assert.ok(layer.includes("if (ui.noSnap) return { x: x, y: y };"), 'Alt 누르면 안 붙음');
assert.ok(layer.includes("if (ui.editing && e.button === 1) {"), '휠 버튼 끌기 = 도면 이동');
assert.ok(layer.includes("if (ui.selId && !list().some(function (d) { return d.id === ui.selId; })) ui.selId = '';"), '고른 것이 없어졌으면 종류 단추 = 추가 모드');
{
}

// ---- 이어 그리기 끊기: 거더는 사이 기둥에서, 빔은 사이 거더에서 끊고 다시 시작 ----
{
    // 기둥 3개(x=0, 100, 200, 10x10) — 거더를 첫 기둥 면(5)~끝 기둥 면(195)으로
    const cols = [0, 100, 200].map((x) => ({ type: '기둥', x, y: 0, w: 10, h: 10 }));
    assert.deepStrictEqual(S.splitRun({ horiz: true, from: 5, to: 195, perp: 0, minLen: 2 }, cols),
        [{ from: 5, to: 95 }, { from: 105, to: 195 }], '거더: 가운데 기둥에서 두 칸');
    assert.deepStrictEqual(S.splitRun({ horiz: true, from: 5, to: 195, perp: 30, minLen: 2 }, cols),
        [{ from: 5, to: 195 }], '중심선이 안 지나가는 기둥에서는 안 끊는다');
    // 빔(세로): 가로 거더 3줄(y=0, 50, 100, 두께 4)을 가로지른다 → 거더 면에서 끊김
    const girders = [0, 50, 100].map((y) => ({ type: '거더', x: 40, y, w: 80, h: 4 }));
    assert.deepStrictEqual(S.splitRun({ horiz: false, from: 2, to: 98, perp: 40, minLen: 1 }, girders),
        [{ from: 2, to: 48 }, { from: 52, to: 98 }], '빔: 가운데 거더에서 두 칸');
    // 겹친 자르개는 한 덩어리, 너무 짧은 조각은 뺀다
    assert.deepStrictEqual(S.splitRun({ horiz: true, from: 0, to: 100, perp: 0, minLen: 3 },
        [{ x: 50, y: 0, w: 10, h: 10 }, { x: 56, y: 0, w: 10, h: 10 }, { x: 98, y: 0, w: 2, h: 10 }]),
        [{ from: 0, to: 45 }, { from: 61, to: 97 }]);
}
assert.ok(layer.includes("return d.type === '기둥' || (type === '빔' && isLineType(d.type) && !d.ang && (d.w >= d.h) !== horiz);"), '거더는 기둥, 빔은 가로지르는 보·기둥에서 끊김');
assert.ok(layer.includes('pushHist(fk, changes);'), '나눠 그린 칸은 되돌리기 한 번에');

// ---- 비스듬한 거더·빔(2026-10-17): ang(도)·w=길이·h=두께, 면에서 면까지, 사이 기둥·거더에서 끊음, 누르기·끝 늘이기 ----
{
    const C = (id, x, y) => ({ id, type: '기둥', x, y, w: 20, h: 20 });
    const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, msg + ': ' + a + ' ≠ ' + b);
    // (0,0) → (300,300) 45° 길, 가운데 (150,150) 기둥
    const segs = S.slantedRun({ x: 0, y: 0, hx: 10, hy: 10 }, { x: 300, y: 300, hx: 10, hy: 10 }, 6, [C('a', 0, 0), C('m', 150, 150), C('z', 300, 300), C('off', 150, 40)]);
    assert.strictEqual(segs.length, 2, '가운데 기둥에서 두 칸: ' + JSON.stringify(segs));
    segs.forEach((g) => assert.ok(Math.abs(g.ang - 45) < 0.01 && g.h === 6));
    const f = 10 * Math.SQRT2;   // 45°로 20×20 기둥 면까지 거리
    near(segs[0].w, 150 * Math.SQRT2 - 2 * f, '첫 칸 길이 = 면에서 면까지');
    near(segs[0].x, (f + (150 * Math.SQRT2 - f)) / 2 / Math.SQRT2, '첫 칸 가운데');
    // 빔: 가로지르는 거더(가로 막대)에서 끊김
    const gir = { id: 'G', type: '거더', x: 150, y: 100, w: 400, h: 8 };
    const bs = S.slantedRun({ x: 100, y: 0, hx: 0, hy: 0 }, { x: 200, y: 200, hx: 0, hy: 0 }, 4, [gir]);
    assert.strictEqual(bs.length, 2, '빔은 거더에서 끊김: ' + JSON.stringify(bs));
    // 누르기: 돌린 막대 안쪽만
    const bar = { id: 'B', type: '거더', x: 100, y: 100, w: 200, h: 10, ang: 45 };
    assert.ok(S.hitTest([bar], 150, 150, 0), '막대 위');
    assert.ok(!S.hitTest([bar], 190, 100, 0), '돌리기 전 네모 안이지만 막대 밖');
    const e = S.barEnds(bar);
    near(e[1].x, 100 + 100 * Math.SQRT1_2, '끝 점 x'); near(e[1].y, 100 + 100 * Math.SQRT1_2, '끝 점 y');
    // 저장·되돌리기: ang 유지, 0이면 지움
    const st = {};
    const r = S.add(st, 'F', { type: '빔', x: 1, y: 2, w: 50, h: 4, ang: 30 });
    assert.strictEqual(r.ang, 30);
    assert.strictEqual(S.add(st, 'F', { type: '빔', x: 1, y: 2, w: 50, h: 4 }).ang, undefined, '각도 없으면 칸도 없음(옛 자료 그대로)');
    S.update(st, 'F', r.id, { ang: 0 });
    assert.strictEqual(S.listFor(st, 'F').find((d) => d.id === r.id).ang, undefined, '0이면 지움');
    S.applyRecord(st, 'F', r.id, Object.assign({}, r, { ang: 30 }));
    assert.strictEqual(S.listFor(st, 'F').find((d) => d.id === r.id).ang, 30, '되돌리기로 각도 돌아옴');
}
assert.ok(layer.includes('if (Math.min(dev, 90 - dev) > SLANT_MIN_DEG && api.slantedRun) {'), '8° 넘게 기울면 비스듬한 보');
assert.ok(layer.includes("if (d.ang) r.setAttribute('transform', 'rotate(' + d.ang + ' ' + d.x + ' ' + d.y + ')');"), '돌려 그림');
assert.ok(layer.includes('api.barEnds(selD).map('), '비스듬한 보 끝 손잡이');

// 2026-10-20 현장(폰·태블릿) 편집: 왼쪽 도구 줄 입구, 편집 막은 브라우저 터치 제스처를 막고 직접 이동·확대, 추가는 손 뗄 때
{
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    assert.ok(/id="mobileBtnStructLayer"/.test(html), '폰·태블릿 입구 단추');
    assert.ok(app.includes("['btnStructLayer', 'mobileBtnStructLayer'].forEach"), '두 단추 모두 연결');
    assert.ok(/getView:[\s\S]{0,200}setView:[\s\S]{0,600}viewDone:/.test(app), '브리지 화면 이동·확대');
    assert.ok(layer.includes('touch-action:none'), '편집 중 브라우저 제스처 막기');
    assert.ok(layer.includes("startTap(e, function () { addAt(p, pad); })"), '기둥 추가는 손 뗄 때');
    assert.ok(layer.includes("startTap(e, function () { addLinePoint(p, pad); })"), '거더·빔 점도 손 뗄 때');
    assert.ok(layer.includes('if (ui.selId && !ui.addType) {'), '추가 중 종류 단추는 고른 부재를 바꾸지 않음');
}

// 2026-11-04 슬래브 수 자동: 거더·빔(+기둥)으로 사방이 막힌 칸 수
{
    const SP = 600, TH = 30, COL = 60;
    const frame = (nx, ny, gap) => {
        const out = [];
        for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) out.push({ type: '기둥', x: i * SP, y: j * SP, w: COL, h: COL });
        for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) out.push({ type: '거더', x: i * SP + SP / 2, y: j * SP, w: SP - COL - (gap || 0), h: TH });
        for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) out.push({ type: '거더', x: i * SP, y: j * SP + SP / 2, w: TH, h: SP - COL - (gap || 0) });
        return out;
    };
    assert.strictEqual(S.countSlabPanels(frame(3, 2)), 6, '거더로 둘러싼 칸');
    const split = frame(3, 2).concat([0, 1, 2].flatMap((i) => [0, 1].map((j) => ({ type: '빔', x: i * SP + SP / 2, y: j * SP + SP / 2, w: TH * 0.8, h: SP - TH }))));
    assert.strictEqual(S.countSlabPanels(split), 12, '빔이 칸을 나눔');
    assert.strictEqual(S.countSlabPanels(frame(3, 2, 20)), 6, '이음매가 조금 떠도 막힌 칸');
    assert.strictEqual(S.countSlabPanels(frame(3, 2).filter((d) => d.type === '기둥')), 0, '보 없으면 0');
    assert.strictEqual(S.countSlabPanels(frame(3, 2).filter((d) => !(d.type === '거더' && d.y === 0))), 3, '한 변이 열린 칸은 안 셈');
    assert.strictEqual(S.countSlabPanels(frame(1, 1).concat([{ type: '빔', x: SP / 2, y: SP / 2, w: SP * 1.41 - COL, h: TH, ang: 45 }])), 2, '비스듬한 빔');
    assert.strictEqual(S.countSlabPanels(frame(1, 1).concat([
        { type: '빔', x: SP / 2, y: SP / 2 - TH, w: SP - COL, h: TH }, { type: '빔', x: SP / 2, y: SP / 2 + TH * 0.9, w: SP - COL, h: TH }
    ])), 2, '나란한 보 사이 좁은 틈은 칸 아님');
    assert.strictEqual(S.countSlabPanels(frame(20, 12)), 240, '큰 층');
}

// 2026-11-04 다른 층에 복사: 같은 좌표·새 id, 이미 그린 층은 덮어쓰기일 때만(묘비), 구조도 그림은 안 옮김
{
    const cs = {};
    const g1 = S.add(cs, 'b_1F', { type: '거더', label: 'G1', x: 100, y: 50, w: 200, h: 20, ang: 15 }, { now: 10 });
    S.add(cs, 'b_1F', { type: '기둥', label: 'C1', x: 0, y: 50, w: 30, h: 30 }, { now: 10 });
    S.add(cs, 'b_1F', { type: '통심선', label: '', x: 300, y: 400, w: 1, h: 800 }, { now: 10 });   // 옛 통심선 — 복사 안 함(2026-12-06)
    const r = S.copyFloor(cs, 'b_1F', 'b_2F', { now: 20 });
    assert.strictEqual(r.skipped, false);
    const to = S.listFor(cs, 'b_2F');
    assert.strictEqual(to.length, 2, '부재만(옛 통심선은 안 옮김)');
    assert.ok(!to.some((d) => d.type === '통심선'));
    const g2 = to.find((d) => d.type === '거더');
    assert.ok(g2.id !== g1.id && g2.x === 100 && g2.y === 50 && g2.ang === 15 && g2.label === 'G1', '같은 자리·새 id');
    assert.strictEqual(S.listFor(cs, 'b_1F').length, 3, '원래 층은 그대로');
    assert.ok(r.changes.every((c) => c.before === null && c.after), '받는 층 되돌리기용 기록');
    // 이미 그린 층: 덮어쓰기 아니면 건너뜀
    const r2 = S.copyFloor(cs, 'b_1F', 'b_2F', { now: 30 });
    assert.strictEqual(r2.skipped, true);
    assert.strictEqual(r2.existing, 2);
    assert.strictEqual(S.listFor(cs, 'b_2F').length, 2);
    // 덮어쓰기: 옛것은 묘비, 새것으로
    const oldIds = S.listFor(cs, 'b_2F').map((d) => d.id);
    const r3 = S.copyFloor(cs, 'b_1F', 'b_2F', { overwrite: true, now: 40 });
    assert.strictEqual(S.listFor(cs, 'b_2F').length, 2);
    assert.ok(oldIds.every((id) => cs.deletedStructMemberIds.b_2F.indexOf(id) >= 0), '지운 것은 다른 기기에서도 빠지게 묘비');
    assert.strictEqual(r3.changes.filter((c) => c.after === null).length, 2);
    assert.strictEqual(S.copyFloor(cs, 'b_1F', 'b_1F', {}).skipped, true, '같은 층은 안 함');
    assert.strictEqual(S.copyFloor(cs, 'b_9F', 'b_3F', {}).skipped, true, '빈 층에서는 안 함');
}

console.log('test-struct-members: ok');

