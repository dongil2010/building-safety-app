/**
 * 구조 부재 레이어(2026-10-14) — 구조도에서 가져온 기둥·벽·거더·빔·슬래브 기호를 층 도면 위에 둔다.
 * 결함이 아니다: 화면 전용. 한글·PDF·그림 내보내기·엑셀에 안 들어간다(DOM 위에만 그림).
 * 가이드(guide-shapes)와는 따로 둔 별도 자료다.
 *
 * state.structMembers[층키] = [{ id, type, label, x, y, w, h, createdAt, updatedAt }]
 *   - x,y = 기호 가운데, w,h = 기호 크기. 도면 원본 픽셀 좌표(결함 x/y와 같은 좌표계).
 *   - 층 묶음(pack.structMembers)에 실어 가이드와 같은 규칙(updatedAt·묘비)으로 합친다.
 *   - 고칠 때마다 updatedAt = max(now, 이전+1) — 늦게 고친 기기가 이긴다.
 * 화면(겹쳐 보기·옮기기·가져오기)은 js/tabs/struct-layer.js — 쓸 때만 불러온다.
 *
 * 구조도 그림(2026-10-14): state.structOverlays[층키] = { url, storagePath, x0, y0, x1, y1, fit:{a,b,tx,ty}, color, updatedAt }
 *   - 구조도 PDF의 한 부분(x0~y1, 구조도 쪽 좌표)을 색 입힌 반투명 그림(PNG)으로 만들어 클라우드(Storage)에 올리고,
 *     층 도면에는 fit(기준점 2개 맞춤)으로 겹친다. 층 묶음에는 주소·위치만 싣는다(그림 본문은 Storage).
 *   - 뺄 때는 { removed:true, updatedAt } 을 남겨 다른 기기에서도 빠진다. 합칠 때는 updatedAt 나중 것이 이긴다.
 * 구조도 페이지 → 앱 넘기기: 같은 브라우저의 IndexedDB(bsa_struct_handoff) — 그림이 커서 localStorage에는 못 담는다.
 */
(function (root) {
    'use strict';

    // 저장된 자료가 가질 수 있는 종류(옛 벽·슬래브 자료도 깨지지 않게 그대로).
    // 통심선(2026-10-17~12-06): 예전에 구조 부재 안에 따로 긋던 그리드 선. 2026-12-06 앱 「행·열(통심) 선」으로 통일하며 긋는 메뉴는 없앴고,
    //   서버·기기에 남은 옛 자료가 깨지지 않게 종류만 남겨 둔다(화면·개수·복사에서 뺌, 지우지 않음).
    var TYPES = ['기둥', '벽', '거더', '빔', '슬래브', '통심선'];
    var ACTIVE_TYPES = ['기둥', '거더', '빔'];                   // 지금 화면에서 다루는 종류(벽·슬래브는 우선 뺌, 2026-10-14)
    var GRID_TYPE = '통심선';
    var COLORS = { '기둥': '#dc2626', '벽': '#7c3aed', '거더': '#2563eb', '빔': '#b7791f', '슬래브': '#16a34a', '통심선': '#0d9488' };   // 기둥 빨강 · 거더 파랑 · 빔 황토 · 통심선 청록

    function ensureMaps(st) {
        if (!st.structMembers || typeof st.structMembers !== 'object') st.structMembers = {};
        if (!st.deletedStructMemberIds || typeof st.deletedStructMemberIds !== 'object') st.deletedStructMemberIds = {};
        if (!st.deletedStructMemberAt || typeof st.deletedStructMemberAt !== 'object') st.deletedStructMemberAt = {};
        if (!st.structOverlays || typeof st.structOverlays !== 'object') st.structOverlays = {};
        return st;
    }
    function num(v) { return Math.round(Number(v) * 10) / 10; }
    function valid(d) {
        return !!(d && d.id && TYPES.indexOf(d.type) >= 0
            && [d.x, d.y, d.w, d.h].every(function (v) { return Number.isFinite(Number(v)); }) && d.w > 0 && d.h > 0);
    }
    function listFor(st, floorKey) {
        if (!st || !floorKey) return [];
        return ((st.structMembers || {})[floorKey] || []).filter(valid);
    }
    function hasAny(st, floorKey) { return listFor(st, floorKey).length > 0; }
    function nextStamp(prev, now) { return Math.max(Number(now) || Date.now(), (Number(prev) || 0) + 1); }
    var _seq = 0;
    function newId(now) { _seq = (_seq + 1) % 100000; return 'st_' + now + '_' + _seq + '_' + Math.random().toString(36).slice(2, 7); }

    /** 부재 하나 추가 → 부재. rec: { type, label?, x, y, w, h } */
    function add(st, floorKey, rec, opts) {
        if (!st || !floorKey || !rec) return null;
        var o = opts || {};
        var now = Number(o.now) || Date.now();
        var d = { id: o.id || rec.id || newId(now), type: rec.type, label: String(rec.label == null ? '' : rec.label).slice(0, 12),
            x: num(rec.x), y: num(rec.y), w: num(rec.w), h: num(rec.h), createdAt: Number(o.createdAt) || now, updatedAt: now };
        // 비스듬한 거더·빔(2026-10-17): ang = 기운 각도(도, 화면 시계 방향 +). 이때 w = 길이, h = 두께, 가운데를 축으로 돌린 막대
        var ang = Number(rec.ang);
        if (Number.isFinite(ang) && Math.abs(ang) > 0.01) d.ang = Math.round(ang * 100) / 100;
        if (!valid(d)) return null;
        ensureMaps(st);
        if (!st.structMembers[floorKey]) st.structMembers[floorKey] = [];
        var ids = st.deletedStructMemberIds[floorKey];
        if (ids && ids.indexOf(d.id) >= 0) {
            // 되살리기(되돌리기): 묘비보다 늦은 시각이어야 합칠 때 이긴다
            var at = (st.deletedStructMemberAt[floorKey] || {})[d.id];
            d.updatedAt = nextStamp(at, now);
            st.deletedStructMemberIds[floorKey] = ids.filter(function (k) { return k !== d.id; });
            if (st.deletedStructMemberAt[floorKey]) delete st.deletedStructMemberAt[floorKey][d.id];
        }
        st.structMembers[floorKey] = st.structMembers[floorKey].filter(function (x) { return x && x.id !== d.id; }).concat([d]);
        return d;
    }

    /** 옮기기·종류·기호 고치기 → 고친 부재 */
    function update(st, floorKey, id, patch, now) {
        var d = listFor(st, floorKey).find(function (x) { return x.id === id; });
        if (!d || !patch) return null;
        ['x', 'y', 'w', 'h'].forEach(function (k) { if (patch[k] != null && Number.isFinite(Number(patch[k]))) d[k] = num(patch[k]); });
        if (patch.type != null && TYPES.indexOf(patch.type) >= 0) d.type = patch.type;
        if (patch.label != null) d.label = String(patch.label).slice(0, 12);
        if (patch.ang != null) {
            var a = Number(patch.ang);
            if (Number.isFinite(a) && Math.abs(a) > 0.01) d.ang = Math.round(a * 100) / 100; else delete d.ang;
        }
        d.updatedAt = nextStamp(d.updatedAt, now);
        return d;
    }

    function remove(st, floorKey, id) {
        if (!st || !floorKey || !id) return null;
        ensureMaps(st);
        var list = st.structMembers[floorKey] || [];
        var rec = list.find(function (d) { return d && d.id === id; });
        if (!rec) return null;
        st.structMembers[floorKey] = list.filter(function (d) { return d && d.id !== id; });
        var ids = st.deletedStructMemberIds[floorKey] || [];
        if (ids.indexOf(id) < 0) ids = ids.concat([id]);
        st.deletedStructMemberIds[floorKey] = ids;
        if (!st.deletedStructMemberAt[floorKey]) st.deletedStructMemberAt[floorKey] = {};
        // 묘비 = 이 기기가 본 마지막 수정 시각(다른 기기가 그 뒤에 고친 것은 살아남는다 — sync-merge 규칙)
        st.deletedStructMemberAt[floorKey][id] = Math.max(1, Number(rec.updatedAt) || 0);
        return Object.assign({}, rec);
    }

    /**
     * 되돌리기·다시 하기(2026-10-14): 부재 하나를 기록해 둔 모습(rec)으로 맞춘다. rec = null 이면 없앤다.
     * 바뀐 부재만 건드리므로 그 사이 다른 기기에서 들어온 부재는 그대로 둔다. → 바뀌었으면 true
     */
    function applyRecord(st, floorKey, id, rec, now) {
        if (!st || !floorKey || !id) return false;
        var cur = listFor(st, floorKey).find(function (d) { return d.id === id; });
        if (!rec) return !!(cur && remove(st, floorKey, id));
        if (cur) return !!update(st, floorKey, id, { x: rec.x, y: rec.y, w: rec.w, h: rec.h, type: rec.type, label: rec.label, ang: rec.ang || 0 }, now);
        return !!add(st, floorKey, rec, { id: id, createdAt: rec.createdAt, now: now });
    }

    /**
     * 다른 층에 복사(2026-11-04): fromKey 층의 부재를 같은 도면 좌표로 toKey 층에 새 id로 넣는다.
     * 층마다 기준점 두 개를 다시 찍지 않으려는 것 — 어긋나면 그 층에서 「전체 옮기기」로 맞춘다.
     * 받는 층에 이미 그린 게 있으면 overwrite일 때만 지우고(묘비) 넣고, 아니면 건너뛴다.
     * 구조도 그림(overlay)은 복사하지 않는다.
     * → { skipped: true } 또는 { skipped: false, changes: [{ id, before, after }] } (받는 층 되돌리기용)
     */
    function copyFloor(st, fromKey, toKey, opts) {
        var o = opts || {};
        // 옛 통심선(2026-12-06 없앰)은 옮기지 않는다 — 행·열 선은 행·열 「다른 층 복사」로
        var src = listFor(st, fromKey).filter(function (d) { return !isLegacyGrid(d); });
        if (!src.length || !toKey || toKey === fromKey) return { skipped: true, changes: [] };
        var old = listFor(st, toKey).filter(function (d) { return !isLegacyGrid(d); });
        if (old.length && !o.overwrite) return { skipped: true, existing: old.length, changes: [] };
        var changes = [];
        old.forEach(function (d) {
            var rec = remove(st, toKey, d.id);
            if (rec) changes.push({ id: rec.id, before: Object.assign({}, rec), after: null });
        });
        var now = Number(o.now) || Date.now();
        src.forEach(function (d) {
            var rec = add(st, toKey, { type: d.type, label: d.label, x: d.x, y: d.y, w: d.w, h: d.h, ang: d.ang }, { now: now });
            if (rec) changes.push({ id: rec.id, before: null, after: Object.assign({}, rec) });
        });
        return { skipped: false, changes: changes };
    }

    /** 이 층 부재를 모두 지운다(묘비를 남겨 다른 기기에도 지워진다) → 지운 개수 */
    function clear(st, floorKey) {
        var list = listFor(st, floorKey).slice();
        list.forEach(function (d) { remove(st, floorKey, d.id); });
        return list.length;
    }

    /**
     * 거더·빔 두께 통일(2026-10-14): 종류마다 두께(짧은 변)를 그 종류의 중간값으로 맞춘다. 길이·중심선은 그대로.
     * list 의 사본을 돌려준다. 다른 종류(기둥 등)는 그대로.
     */
    var BEAM_TYPES = ['거더', '빔'];
    function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s.length ? s[Math.floor(s.length / 2)] : 0; }
    function beamThickness(list) {
        var out = {};
        BEAM_TYPES.forEach(function (t) {
            var v = (list || []).filter(function (d) { return d && d.type === t; }).map(function (d) { return Math.min(d.w, d.h); });
            if (v.length) out[t] = median(v);
        });
        return out;
    }
    function unifyThickness(list) {
        var th = beamThickness(list);
        return (list || []).map(function (d) {
            var t = d && th[d.type];
            if (!t) return d;
            var c = Object.assign({}, d);
            if (c.w >= c.h) c.h = t; else c.w = t;
            return c;
        });
    }
    /** 기둥 크기(2026-10-16): 모든 기둥을 같은 크기의 정사각형으로 — 한 변 = 기둥 (가로+세로)/2 의 중간값. 가운데는 그대로 */
    function columnSize(list) {
        var v = (list || []).filter(function (d) { return d && d.type === '기둥'; }).map(function (d) { return (d.w + d.h) / 2; });
        return v.length ? median(v) : 0;
    }
    function unifyColumns(list) {
        var side = columnSize(list);
        if (!side) return (list || []).slice();
        return (list || []).map(function (d) { return d && d.type === '기둥' ? Object.assign({}, d, { w: side, h: side }) : d; });
    }

    function countsByType(list) {
        var out = {};
        TYPES.forEach(function (t) { if (t !== GRID_TYPE) out[t] = 0; });   // 통심선은 부재가 아니라 세지 않는다
        (list || []).forEach(function (d) { if (out[d.type] != null) out[d.type]++; });
        return out;
    }

    /**
     * 슬래브 수 자동 세기(2026-11-04): 슬래브를 따로 그리지 않아도 거더·빔(+기둥)으로 사방이 막힌 칸 하나 = 슬래브 하나.
     * 부재를 격자(긴 변 약 900칸)에 칠하고 바깥에서 물을 부어 안 닿는 빈칸 덩어리를 센다.
     * 손으로 그려 이음매가 살짝 떠도 막히도록 거더·빔은 끝을 보 두께만큼 늘리고 두께도 조금 두껍게 칠한다.
     * 보 두께보다 좁은 틈(나란한 보 사이 등)은 칸으로 안 센다. 한쪽이 열린 캔틸레버 슬래브는 못 센다.
     */
    function countSlabPanels(list) {
        var items = (list || []).filter(function (d) { return d && (d.type === '기둥' || BEAM_TYPES.indexOf(d.type) >= 0); });
        if (!items.some(function (d) { return BEAM_TYPES.indexOf(d.type) >= 0; })) return 0;
        var th = median(items.filter(function (d) { return BEAM_TYPES.indexOf(d.type) >= 0; }).map(function (d) { return Math.min(d.w, d.h); })) || 1;
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        items.forEach(function (d) {
            var r = Math.max(d.w, d.h) / 2 + th * 2;
            minX = Math.min(minX, d.x - r); maxX = Math.max(maxX, d.x + r);
            minY = Math.min(minY, d.y - r); maxY = Math.max(maxY, d.y + r);
        });
        var cell = Math.max((maxX - minX) / 900, (maxY - minY) / 900, th / 3, 0.5);
        var W = Math.ceil((maxX - minX) / cell) + 3, H = Math.ceil((maxY - minY) / cell) + 3;
        var grid = new Uint8Array(W * H);   // 0 빈칸, 1 부재, 2 바깥
        items.forEach(function (d) {
            var beam = BEAM_TYPES.indexOf(d.type) >= 0;
            var a = (Number(d.ang) || 0) * Math.PI / 180;
            // 막대는 길이 쪽 u, 두께 쪽 v(각도 없는 세로 막대는 w<h)
            var len = a ? d.w : Math.max(d.w, d.h), thick = a ? d.h : Math.min(d.w, d.h);
            if (!a && d.h > d.w) a = Math.PI / 2;
            var hu = (beam ? len / 2 + th : len / 2 + th * 0.25) + cell;
            var hv = (beam ? Math.max(thick, th) / 2 + th * 0.25 : thick / 2 + th * 0.25) + cell * 0.75;
            if (!beam) { hu = Math.max(d.w, d.h) / 2 + th * 0.25 + cell; hv = hu; a = 0; }
            var c = Math.cos(a), s = Math.sin(a);
            var ext = Math.abs(hu * c) + Math.abs(hv * s), eyt = Math.abs(hu * s) + Math.abs(hv * c);
            var i0 = Math.max(0, Math.floor((d.x - ext - minX) / cell) + 1), i1 = Math.min(W - 1, Math.ceil((d.x + ext - minX) / cell) + 1);
            var j0 = Math.max(0, Math.floor((d.y - eyt - minY) / cell) + 1), j1 = Math.min(H - 1, Math.ceil((d.y + eyt - minY) / cell) + 1);
            for (var j = j0; j <= j1; j++) {
                for (var i = i0; i <= i1; i++) {
                    var px = minX + (i - 1 + 0.5) * cell - d.x, py = minY + (j - 1 + 0.5) * cell - d.y;
                    if (Math.abs(px * c + py * s) <= hu && Math.abs(-px * s + py * c) <= hv) grid[j * W + i] = 1;
                }
            }
        });
        var stack = [];
        var fill = function (start, mark) {
            var n = 0, bx0 = W, bx1 = -1, by0 = H, by1 = -1;
            stack.length = 0;
            stack.push(start);
            grid[start] = mark;
            while (stack.length) {
                var k = stack.pop(), x = k % W, y = (k - x) / W;
                n++;
                if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
                if (x > 0 && !grid[k - 1]) { grid[k - 1] = mark; stack.push(k - 1); }
                if (x < W - 1 && !grid[k + 1]) { grid[k + 1] = mark; stack.push(k + 1); }
                if (y > 0 && !grid[k - W]) { grid[k - W] = mark; stack.push(k - W); }
                if (y < H - 1 && !grid[k + W]) { grid[k + W] = mark; stack.push(k + W); }
            }
            return { n: n, w: bx1 - bx0 + 1, h: by1 - by0 + 1 };
        };
        fill(0, 2);
        var minSide = (th * 2) / cell, minArea = Math.pow((th * 3) / cell, 2);
        var count = 0;
        for (var k = 0; k < grid.length; k++) {
            if (grid[k]) continue;
            var r = fill(k, 3);
            if (r.n >= minArea && Math.min(r.w, r.h) >= minSide) count++;
        }
        return count;
    }

    /**
     * 구조도 좌표 → 층 도면 좌표 맞춤(늘이기·돌리기·옮기기, 뒤집기는 없음).
     * 구조도에서 찍은 기준점 둘(s1, s2)이 층 도면의 두 점(a1, a2)에 오도록 한다.
     * → { a, b, tx, ty, scale, angle } : X = a·x − b·y + tx, Y = b·x + a·y + ty. 두 기준점이 너무 가까우면 null.
     */
    function fitTwoPoints(s1, s2, a1, a2) {
        var sx = s2.x - s1.x, sy = s2.y - s1.y, ax = a2.x - a1.x, ay = a2.y - a1.y;
        var den = sx * sx + sy * sy;
        if (!(den > 1e-6) || !(ax * ax + ay * ay > 1e-6)) return null;
        var a = (ax * sx + ay * sy) / den, b = (ay * sx - ax * sy) / den;
        return { a: a, b: b, tx: a1.x - (a * s1.x - b * s1.y), ty: a1.y - (b * s1.x + a * s1.y),
            scale: Math.hypot(a, b), angle: Math.atan2(b, a) * 180 / Math.PI };
    }
    /** 맞춤을 부재 하나에 적용 → { x, y, w, h }. 90°쯤 돌아간 맞춤이면 가로·세로 크기를 바꾼다. */
    function applyFit(fit, m) {
        var quarter = Math.abs(Math.round(fit.angle / 90)) % 2 === 1;
        return { x: fit.a * m.x - fit.b * m.y + fit.tx, y: fit.b * m.x + fit.a * m.y + fit.ty,
            w: (quarter ? m.h : m.w) * fit.scale, h: (quarter ? m.w : m.h) * fit.scale };
    }

    /**
     * 구조도에서 찾은 부재를 이 층에 들인다. 이 층에 있던 부재는 모두 지우고(묘비) 새로 넣는다.
     * members: [{ type, label, x, y, w, h }] (구조도 좌표), fit: fitTwoPoints 결과 → 넣은 개수
     */
    function importMembers(st, floorKey, members, fit, now) {
        if (!st || !floorKey || !fit) return 0;
        clear(st, floorKey);
        var t = Number(now) || Date.now();
        var n = 0;
        (members || []).forEach(function (m) {
            var p = applyFit(fit, m);
            if (add(st, floorKey, { type: m.type, label: m.label, x: p.x, y: p.y, w: p.w, h: p.h }, { now: t })) n++;
        });
        return n;
    }

    /**
     * 기둥 줄(2026-10-17): 기둥 2개 이상이 가로(h)·세로(v)로, 또는 조금 기울어(maxDeg 안) 늘어선 줄을 찾는다.
     * 기둥은 세로줄 하나·가로줄 하나에만 든다(많이 늘어선 줄부터). tol = 줄에서 벗어나도 되는 거리(도면 픽셀).
     * → [{ dir:'v'|'h', ids:[…], p0:{x,y}, p1:{x,y} }]  p0·p1 = 줄 양 끝(맨 끝 기둥 가운데를 줄에 내린 점)
     */
    function columnLines(list, tol, maxDeg) {
        var cols = (list || []).filter(function (d) { return d && d.type === '기둥' && Number.isFinite(d.x) && Number.isFinite(d.y); });
        var lim = Math.tan(((maxDeg == null ? 30 : maxDeg) * Math.PI) / 180), t = Math.max(1e-6, Number(tol) || 0);
        var out = [];
        ['v', 'h'].forEach(function (dir) {
            // 세로줄은 x = a + b·y, 가로줄은 y = a + b·x 로 본다(u = 줄을 따라가는 좌표, w = 가로지르는 좌표)
            var U = function (d) { return dir === 'v' ? d.y : d.x; }, W = function (d) { return dir === 'v' ? d.x : d.y; };
            var cands = [], seen = {};
            for (var i = 0; i < cols.length; i++) {
                for (var j = i + 1; j < cols.length; j++) {
                    var du = U(cols[j]) - U(cols[i]);
                    if (Math.abs(du) < 1e-9) continue;
                    var b = (W(cols[j]) - W(cols[i])) / du;
                    if (Math.abs(b) > lim) continue;
                    var a = W(cols[i]) - b * U(cols[i]);
                    var k = Math.sqrt(1 + b * b);
                    var mem = cols.filter(function (d) { return Math.abs(W(d) - (a + b * U(d))) / k <= t; });
                    if (mem.length < 2) continue;
                    var key = mem.map(function (d) { return d.id; }).sort().join('|');
                    if (seen[key]) continue;
                    seen[key] = true;
                    cands.push(mem);
                }
            }
            // 많이 늘어선 줄부터, 같으면 덜 기운 줄부터
            var slope = function (mem) {
                var n = mem.length, su = 0, sw = 0, suu = 0, suw = 0;
                mem.forEach(function (d) { su += U(d); sw += W(d); suu += U(d) * U(d); suw += U(d) * W(d); });
                var den = n * suu - su * su;
                var b = Math.abs(den) < 1e-9 ? 0 : (n * suw - su * sw) / den;
                return { a: (sw - b * su) / n, b: b };
            };
            cands.sort(function (p, q) { return q.length - p.length || Math.abs(slope(p).b) - Math.abs(slope(q).b); });
            var used = {};
            cands.forEach(function (mem) {
                var free = mem.filter(function (d) { return !used[d.id]; });
                if (free.length < 2 || free.length < mem.length) return;   // 이미 다른 줄에 든 기둥이 섞이면 버림
                free.forEach(function (d) { used[d.id] = true; });
                var f = slope(free);
                var us = free.map(U), u0 = Math.min.apply(null, us), u1 = Math.max.apply(null, us);
                var P = function (u) { var w = f.a + f.b * u; return dir === 'v' ? { x: w, y: u } : { x: u, y: w }; };
                out.push({ dir: dir, ids: free.map(function (d) { return d.id; }), p0: P(u0), p1: P(u1) });
            });
        });
        return out;
    }
    // ---------- 행·열(통심) 선 읽기(2026-12-06) ----------
    // 예전엔 구조 부재 안에 「통심선」을 따로 그었지만(2026-10-17, type '통심선'), 앱의 「행·열(통심) 선」과 겹쳐 없앴다.
    // 이제 기둥 붙이기·「교차점 기둥 넣기」는 그 층 행·열 선(state.floorGridLines, 이미지 좌표 꺾은선 pts)을 읽기만 한다.
    // 옛 '통심선' 자료는 지우지 않고 화면·개수·복사에서만 뺀다(사용자 결정: 옮기지 않음).
    function finitePt(p) { return !!p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)); }
    /** 행·열 자료(normalizeGrid 모양) → { col: [꺾은선 pts…], row: [...] }. 숨긴 행·열(visible:false)·크기 맞추기 전(pendingScale)은 없음으로 */
    function gridLineSets(grid) {
        var out = { col: [], row: [] };
        if (!grid || typeof grid !== 'object' || grid.visible === false || grid.pendingScale) return out;
        (grid.groups || []).forEach(function (gr) {
            var ax = gr && gr.axis === 'row' ? 'row' : 'col';
            ((gr && gr.lines) || []).forEach(function (ln) {
                var pts = ((ln && ln.pts) || []).filter(finitePt).map(function (p) { return { x: Number(p.x), y: Number(p.y) }; });
                if (pts.length >= 2) out[ax].push(pts);
            });
        });
        return out;
    }
    /** 점 p에서 꺾은선 pts까지 가장 가까운 점 → { x, y, d } */
    function nearestOnLine(p, pts) {
        var best = null;
        for (var i = 0; i + 1 < pts.length; i++) {
            var a = pts[i], b = pts[i + 1], vx = b.x - a.x, vy = b.y - a.y, L = vx * vx + vy * vy;
            var t = L > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / L)) : 0;
            var q = { x: a.x + vx * t, y: a.y + vy * t };
            q.d = Math.hypot(p.x - q.x, p.y - q.y);
            if (!best || q.d < best.d) best = q;
        }
        return best;
    }
    /** 꺾은선 두 개가 만나는 점들 */
    function lineCrossings(A, Bp) {
        var out = [];
        for (var i = 0; i + 1 < A.length; i++) {
            for (var j = 0; j + 1 < Bp.length; j++) {
                var p = A[i], r = { x: A[i + 1].x - p.x, y: A[i + 1].y - p.y };
                var q = Bp[j], s = { x: Bp[j + 1].x - q.x, y: Bp[j + 1].y - q.y };
                var den = r.x * s.y - r.y * s.x;
                if (Math.abs(den) < 1e-9) continue;   // 나란함
                var t = ((q.x - p.x) * s.y - (q.y - p.y) * s.x) / den, u = ((q.x - p.x) * r.y - (q.y - p.y) * r.x) / den;
                if (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) out.push({ x: p.x + r.x * t, y: p.y + r.y * t });
            }
        }
        return out;
    }
    /** 열 선 × 행 선 교차점 전부(0.5 안으로 겹치는 점은 하나로), 왼→오른·위→아래 순 → [{ x, y }] */
    function gridCrossings(sets) {
        var out = [];
        ((sets && sets.col) || []).forEach(function (c) {
            ((sets && sets.row) || []).forEach(function (r) {
                lineCrossings(c, r).forEach(function (p) {
                    if (!out.some(function (o) { return Math.abs(o.x - p.x) < 0.5 && Math.abs(o.y - p.y) < 0.5; })) out.push(p);
                });
            });
        });
        return out.sort(function (a, b) { return (a.x - b.x) || (a.y - b.y); });
    }
    /**
     * 기둥 자리를 행·열 선에 붙인다: 열 선·행 선 중 reach 안에서 가장 가까운 것을 따로 고르고,
     * 둘 다 있으면 두 선이 만나는 점(교차점), 하나만 있으면 그 선 위 가장 가까운 점. 기운·꺾인 선도 그대로.
     * weak = { p: 원래 자리, reach }: 원래 자리가 올라 있던 선은 그 작은 거리 안에서만 붙는다(옮길 때 조금만 끌어도 빠져나오게).
     * → { x, y, onCol, onRow } (안 붙으면 x·y 그대로, on* false)
     */
    function snapToGridLines(x, y, sets, reach, weak) {
        var p = { x: x, y: y };
        var pick = function (lines) {
            var best = null;
            (lines || []).forEach(function (pts) {
                var q = nearestOnLine(p, pts);
                if (!q) return;
                var lim = reach;
                if (weak && weak.p) { var w = nearestOnLine(weak.p, pts); if (w && w.d < 0.5) lim = Math.min(reach, weak.reach); }
                if (q.d <= lim && (!best || q.d < best.q.d)) best = { q: q, pts: pts };
            });
            return best;
        };
        var c = pick(sets && sets.col), r = pick(sets && sets.row);
        if (c && r) {
            var cross = null;
            lineCrossings(c.pts, r.pts).forEach(function (k) {
                var d = Math.hypot(k.x - x, k.y - y);
                if (d <= reach * 1.5 && (!cross || d < cross.d)) cross = { x: k.x, y: k.y, d: d };
            });
            if (cross) return { x: cross.x, y: cross.y, onCol: true, onRow: true };
            if (r.q.d < c.q.d) c = null; else r = null;   // 두 선이 이 근처에서 안 만나면 더 가까운 선 하나에만
        }
        var one = c || r;
        if (!one) return { x: x, y: y, onCol: false, onRow: false };
        return { x: one.q.x, y: one.q.y, onCol: !!c, onRow: !!r };
    }

    /**
     * 교차점 중 기둥이 아직 없는 곳(「교차점 기둥 넣기」). points = gridCrossings 결과.
     * 이미 기둥 가운데가 교차점에서 (그 기둥 반폭) 안이면 있는 것으로 본다. → [{ x, y }]
     */
    function emptyCrossings(points, members) {
        var cols = (members || []).filter(function (d) { return d && d.type === '기둥'; });
        return (points || []).filter(function (q) {
            return !cols.some(function (d) { return Math.abs(d.x - q.x) <= Math.max(d.w / 2, 1) && Math.abs(d.y - q.y) <= Math.max(d.h / 2, 1); });
        }).map(function (q) { return { x: q.x, y: q.y }; });
    }
    /** 옛 '통심선' 자료인지(화면·개수·복사에서 뺄 때) */
    function isLegacyGrid(d) { return !!d && d.type === GRID_TYPE; }

    /** 점 p를 중심 c로 ang(라디안) 돌린 점 */
    function rotateAbout(p, c, ang) {
        var cs = Math.cos(ang), sn = Math.sin(ang), dx = p.x - c.x, dy = p.y - c.y;
        return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
    }

    /** 점 (x,y)를 부재 d 기준 좌표로: u = 막대 방향(가로 w 쪽), v = 가로지르는 방향(세로 h 쪽). 각도 없으면 그냥 가운데 기준 */
    function toLocal(d, x, y) {
        var dx = x - d.x, dy = y - d.y, a = (Number(d.ang) || 0) * Math.PI / 180;
        if (!a) return { u: dx, v: dy };
        var c = Math.cos(a), s = Math.sin(a);
        return { u: dx * c + dy * s, v: -dx * s + dy * c };
    }
    /** 막대 d의 양 끝 점(비스듬한 것 포함) — [시작, 끝] */
    function barEnds(d) {
        var a = (Number(d.ang) || 0) * Math.PI / 180;
        if (!a) return d.w >= d.h ? [{ x: d.x - d.w / 2, y: d.y }, { x: d.x + d.w / 2, y: d.y }] : [{ x: d.x, y: d.y - d.h / 2 }, { x: d.x, y: d.y + d.h / 2 }];
        var c = Math.cos(a) * d.w / 2, s = Math.sin(a) * d.w / 2;
        return [{ x: d.x - c, y: d.y - s }, { x: d.x + c, y: d.y + s }];
    }
    /** 가운데에서 방향 (ux,uy)로 나가 네모(반폭 hx·hy) 면에 닿는 거리 */
    function faceDist(hx, hy, ux, uy) {
        var a = Math.abs(ux) > 1e-9 ? hx / Math.abs(ux) : Infinity, b = Math.abs(uy) > 1e-9 ? hy / Math.abs(uy) : Infinity;
        var t = Math.min(a, b);
        return Number.isFinite(t) ? t : 0;
    }
    /**
     * 비스듬한 보 그리기(2026-10-17): 중심 s→a 사이에 비스듬한 막대를 놓고, 길 위의 받침(cutters)에서 끊는다.
     * s·a = { x, y, hx, hy }(hx·hy = 그 끝이 붙은 기둥 반폭, 없으면 0), th = 두께.
     * 받침: 기둥은 가운데가 길에서 (반폭) 안이면, 보는 그 보의 중심선과 길이 만나면 그 자리에서 끊는다.
     * → [{ x, y, w(길이), h(두께), ang(도) }]
     */
    function slantedRun(s, a, th, cutters) {
        var dx = a.x - s.x, dy = a.y - s.y, L = Math.hypot(dx, dy);
        if (!(L > 0)) return [];
        var ux = dx / L, uy = dy / L;
        var from = faceDist(s.hx || 0, s.hy || 0, ux, uy), to = L - faceDist(a.hx || 0, a.hy || 0, ux, uy);
        var cuts = [];
        (cutters || []).forEach(function (d) {
            if (!d) return;
            if (d.type === '기둥') {
                var px = d.x - s.x, py = d.y - s.y, t = px * ux + py * uy, perp = Math.abs(-px * uy + py * ux);
                if (perp > Math.max(d.w, d.h) / 2) return;
                var f = faceDist(d.w / 2, d.h / 2, ux, uy);
                if (t + f <= from || t - f >= to) return;
                cuts.push([Math.max(from, t - f), Math.min(to, t + f)]);
            } else {
                // 보: 중심선끼리 만나는 곳
                var e = barEnds(d), ex = e[1].x - e[0].x, ey = e[1].y - e[0].y;
                var den = ux * ey - uy * ex;
                if (Math.abs(den) < 1e-9) return;   // 나란함
                var wx = e[0].x - s.x, wy = e[0].y - s.y;
                var tt = (wx * ey - wy * ex) / den, k = (wx * uy - wy * ux) / den;
                if (k < 0 || k > 1 || tt <= from || tt >= to) return;
                var sinA = Math.abs(den) / Math.hypot(ex, ey), half = Math.min(d.w, d.h) / 2 / Math.max(sinA, 0.2);
                cuts.push([Math.max(from, tt - half), Math.min(to, tt + half)]);
            }
        });
        cuts.sort(function (p, q) { return p[0] - q[0]; });
        var segs = [], cur = from;
        cuts.forEach(function (c) { if (c[0] > cur) segs.push([cur, c[0]]); cur = Math.max(cur, c[1]); });
        if (to > cur) segs.push([cur, to]);
        var deg = Math.atan2(uy, ux) * 180 / Math.PI;
        return segs.filter(function (g) { return g[1] - g[0] > th * 0.5; }).map(function (g) {
            var m = (g[0] + g[1]) / 2;
            return { x: s.x + ux * m, y: s.y + uy * m, w: g[1] - g[0], h: th, ang: Math.round(deg * 100) / 100 };
        });
    }

    /** 도면 좌표 점에 걸린 부재(작은 것 우선). pad = 여유(도면 픽셀) */
    function hitTest(list, x, y, pad) {
        var best = null, bestArea = Infinity;
        (list || []).forEach(function (d) {
            var q = toLocal(d, x, y);   // 비스듬한 보는 막대 방향으로 돌려 본다
            if (Math.abs(q.u) > d.w / 2 + (pad || 0) || Math.abs(q.v) > d.h / 2 + (pad || 0)) return;
            var area = d.w * d.h;
            if (area < bestArea) { bestArea = area; best = d; }
        });
        return best;
    }

    /**
     * 이어 그리기 끊기(2026-10-16): 시작→끝 사이를 가로지르는 부재(cutters)에서 보를 끊어 여러 칸으로 나눈다.
     * 거더는 중간 기둥에서, 빔은 중간 거더(·기둥)에서 끊고 그 다음부터 다시 시작한다.
     * run: { horiz, from, to, perp, minLen } (from·to = 보가 지나는 방향 좌표, perp = 중심선)
     * 중심선이 그 부재를 지나고, 부재가 from~to 안쪽에 걸쳐 있을 때만 끊는다. → [{ from, to }, …] (짧은 조각은 뺀다)
     */
    function splitRun(run, cutters) {
        var horiz = !!run.horiz, from = Number(run.from), to = Number(run.to), perp = Number(run.perp);
        var minLen = Math.max(0, Number(run.minLen) || 0);
        var cuts = [];
        (cutters || []).forEach(function (d) {
            if (!d) return;
            var a0 = horiz ? d.x - d.w / 2 : d.y - d.h / 2, a1 = horiz ? d.x + d.w / 2 : d.y + d.h / 2;
            var p0 = horiz ? d.y - d.h / 2 : d.x - d.w / 2, p1 = horiz ? d.y + d.h / 2 : d.x + d.w / 2;
            if (perp < p0 || perp > p1) return;            // 중심선이 안 지나감
            if (a1 <= from || a0 >= to) return;            // 구간 밖(양 끝 기둥 면 바깥)
            cuts.push([Math.max(a0, from), Math.min(a1, to)]);
        });
        cuts.sort(function (p, q) { return p[0] - q[0]; });
        var out = [], cur = from;
        cuts.forEach(function (c) {
            if (c[0] > cur) out.push({ from: cur, to: c[0] });
            cur = Math.max(cur, c[1]);
        });
        if (to > cur) out.push({ from: cur, to: to });
        return out.filter(function (s) { return s.to - s.from > minLen; });
    }

    // ---------- 구조도 그림 ----------
    function validOverlay(o) {
        return !!(o && !o.removed && typeof o.url === 'string' && o.url && o.fit
            && [o.x0, o.y0, o.x1, o.y1, o.fit.a, o.fit.b, o.fit.tx, o.fit.ty].every(function (v) { return Number.isFinite(Number(v)); })
            && o.x1 > o.x0 && o.y1 > o.y0);
    }
    /** 이 층 구조도 그림(없거나 뺐으면 null) */
    function overlayFor(st, floorKey) {
        var o = ((st && st.structOverlays) || {})[floorKey];
        return validOverlay(o) ? o : null;
    }
    /** 구조도 그림 두기 → 둔 것(시각은 앞으로만 간다) */
    function setOverlay(st, floorKey, rec, now) {
        if (!st || !floorKey || !rec) return null;
        ensureMaps(st);
        var prev = st.structOverlays[floorKey];
        var o = { url: rec.url, storagePath: rec.storagePath || '', x0: num(rec.x0), y0: num(rec.y0), x1: num(rec.x1), y1: num(rec.y1),
            fit: { a: Number(rec.fit && rec.fit.a), b: Number(rec.fit && rec.fit.b), tx: Number(rec.fit && rec.fit.tx), ty: Number(rec.fit && rec.fit.ty) },
            color: rec.color || '', updatedAt: nextStamp(prev && prev.updatedAt, now) };
        if (!validOverlay(o)) return null;
        st.structOverlays[floorKey] = o;
        return o;
    }
    /** 구조도 그림 빼기(다른 기기에도 빠지게 표시를 남긴다) → 뺀 그림 또는 null */
    function removeOverlay(st, floorKey, now) {
        var o = overlayFor(st, floorKey);
        if (!o) return null;
        st.structOverlays[floorKey] = { removed: true, updatedAt: nextStamp(o.updatedAt, now) };
        return o;
    }

    function packFor(st, floorKey) {
        return {
            items: listFor(st, floorKey).map(function (d) { return Object.assign({}, d); }),
            deletedIds: ((st && st.deletedStructMemberIds) || {})[floorKey] || [],
            deletedAt: ((st && st.deletedStructMemberAt) || {})[floorKey] || {},
            overlay: ((st && st.structOverlays) || {})[floorKey] || null
        };
    }
    function packHasContent(pack) {
        return !!(pack && ((pack.items && pack.items.length) || (pack.deletedIds && pack.deletedIds.length) || pack.overlay));
    }
    function mergePackIntoState(st, floorKey, pack, mergeFn) {
        if (!st || !floorKey || !pack || typeof mergeFn !== 'function') return false;
        ensureMaps(st);
        var one = function (v) { var o = {}; o[floorKey] = v; return o; };
        var r = mergeFn(one((pack.items || []).filter(valid)), st.structMembers, one(pack.deletedIds || []), st.deletedStructMemberIds,
            one(pack.deletedAt || {}), st.deletedStructMemberAt);
        st.structMembers = r.ndtData;
        st.deletedStructMemberIds = r.deletedNdtIds;
        st.deletedStructMemberAt = r.deletedNdtAt || {};
        // 구조도 그림: 늦게 바꾼 쪽이 이긴다
        var inc = pack.overlay;
        if (inc && (inc.removed || validOverlay(inc)) && Number.isFinite(Number(inc.updatedAt))) {
            var cur = st.structOverlays[floorKey];
            if (!cur || Number(inc.updatedAt) > (Number(cur.updatedAt) || 0)) st.structOverlays[floorKey] = Object.assign({}, inc);
        }
        return true;
    }

    // ---------- 구조도 페이지 → 앱 넘기기(같은 브라우저 IndexedDB) ----------
    var HANDOFF_DB = 'bsa_struct_handoff', HANDOFF_STORE = 'h';
    function handoffDb() {
        return new Promise(function (resolve, reject) {
            if (typeof indexedDB === 'undefined') { reject(new Error('이 브라우저는 IndexedDB를 쓸 수 없습니다.')); return; }
            var req = indexedDB.open(HANDOFF_DB, 1);
            req.onupgradeneeded = function () { req.result.createObjectStore(HANDOFF_STORE); };
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = function () { reject(req.error); };
        });
    }
    function handoffTx(mode, fn) {
        return handoffDb().then(function (db) {
            return new Promise(function (resolve, reject) {
                var tx = db.transaction(HANDOFF_STORE, mode);
                var out = fn(tx.objectStore(HANDOFF_STORE));
                tx.oncomplete = function () { db.close(); resolve(out && 'result' in out ? out.result : undefined); };
                tx.onerror = function () { db.close(); reject(tx.error); };
            });
        });
    }
    /** data: { at, fileName, refs:[{x,y},{x,y}], members:[…], overlay?:{ blob, x0,y0,x1,y1, color } } */
    function saveHandoff(data) { return handoffTx('readwrite', function (s) { return s.put(data, 'latest'); }); }
    function loadHandoff() { return handoffTx('readonly', function (s) { return s.get('latest'); }); }

    var api = { TYPES: TYPES, ACTIVE_TYPES: ACTIVE_TYPES, COLORS: COLORS, ensureMaps: ensureMaps, listFor: listFor, hasAny: hasAny, add: add, update: update, remove: remove,
        applyRecord: applyRecord, clear: clear, copyFloor: copyFloor, beamThickness: beamThickness, unifyThickness: unifyThickness, countsByType: countsByType, countSlabPanels: countSlabPanels, fitTwoPoints: fitTwoPoints, applyFit: applyFit, importMembers: importMembers,
        hitTest: hitTest, splitRun: splitRun, columnLines: columnLines, rotateAbout: rotateAbout,
        toLocal: toLocal, barEnds: barEnds, faceDist: faceDist, slantedRun: slantedRun,
        GRID_TYPE: GRID_TYPE, isLegacyGrid: isLegacyGrid, gridLineSets: gridLineSets, nearestOnLine: nearestOnLine, lineCrossings: lineCrossings, gridCrossings: gridCrossings, snapToGridLines: snapToGridLines, emptyCrossings: emptyCrossings, columnSize: columnSize, unifyColumns: unifyColumns, overlayFor: overlayFor, setOverlay: setOverlay, removeOverlay: removeOverlay,
        saveHandoff: saveHandoff, loadHandoff: loadHandoff, packFor: packFor, packHasContent: packHasContent, mergePackIntoState: mergePackIntoState };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.structMembers = api; }
})(typeof window !== 'undefined' ? window : null);
