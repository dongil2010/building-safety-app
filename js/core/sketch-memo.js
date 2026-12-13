/**
 * 2026-10-16 손글씨 메모(도면 메모 버튼 → 흰 종이 팝업). 층(회차별 건물 id + 층)마다 여러 장.
 *
 * - 결함 아님: state.sketchMemos[층키] = [{ id, title, w, h, strokes, by, createdAt, updatedAt }]
 * - 선(stroke): { c: 색, w: 기본 굵기, e: 지우개면 1, p: [x, y, 필압(0~100), x, y, 필압, …] } — 좌표는 정수(w×h 종이 기준)
 * - 동기화: 층 묶음(pack.sketches = { items, deletedIds, deletedAt })에 실려 텍스트 메모와 같은 규칙으로 합친다
 *   (updatedAt 더 나중 장이 이김, 지운 장은 묘비). 그림은 벡터(선 좌표)라 이미지 파일을 따로 올리지 않는다.
 * - 브라우저(window.BSA.sketchMemo)·node(require) 둘 다.
 */
(function (root) {
    'use strict';

    var MAX_POINTS = 60000;       // 한 장 전체 점 수 한도(약 수백 KB) — 넘으면 저장 시 알려준다
    var COLORS = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#f59e0b'];

    function newId(now) { return 'sketch_' + (Number(now) || Date.now()) + '_' + Math.random().toString(36).slice(2, 8); }

    function ensureMaps(st) {
        if (!st.sketchMemos || typeof st.sketchMemos !== 'object') st.sketchMemos = {};
        if (!st.deletedSketchIds || typeof st.deletedSketchIds !== 'object') st.deletedSketchIds = {};
        if (!st.deletedSketchAt || typeof st.deletedSketchAt !== 'object') st.deletedSketchAt = {};
        return st;
    }

    function cleanStroke(s) {
        if (!s || !Array.isArray(s.p) || s.p.length < 3) return null;
        var p = [];
        for (var i = 0; i + 2 < s.p.length; i += 3) {
            var x = Math.round(Number(s.p[i]) || 0);
            var y = Math.round(Number(s.p[i + 1]) || 0);
            var pr = Math.max(0, Math.min(100, Math.round(Number(s.p[i + 2]) || 0)));
            p.push(x, y, pr);
        }
        if (!p.length) return null;
        var out = { c: String(s.c || COLORS[0]).slice(0, 16), w: Math.max(1, Math.min(60, Math.round(Number(s.w) || 3))), e: s.e ? 1 : 0, p: p };
        if (s.i) out.i = String(s.i).slice(0, 40);   // 2026-10-16 획 ID — 여러 사람이 같은 메모에 이어 쓴 획을 합칠 때 씀
        return out;
    }

    function pointCount(strokes) {
        return (strokes || []).reduce(function (n, s) { return n + ((s && s.p) ? s.p.length / 3 : 0); }, 0);
    }

    function listFor(st, floorKey) {
        if (!st || !floorKey) return [];
        return ((st.sketchMemos || {})[floorKey] || []).filter(function (m) { return m && m.id; })
            .slice().sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
    }

    /** 새 장 또는 같은 id 장을 통째로 바꾼다. 반환: 저장된 장 */
    function saveSheet(st, floorKey, sheet, now) {
        if (!st || !floorKey || !sheet) return null;
        ensureMaps(st);
        var t = Number(now) || Date.now();
        var list = st.sketchMemos[floorKey] || (st.sketchMemos[floorKey] = []);
        var cur = sheet.id ? list.find(function (r) { return r && r.id === sheet.id; }) : null;
        // 2026-12-13 [B36] 지운 획 기록(gone) — 이 메모에서 작성 중 되돌리기·전체 지우기로 뺀, 이미 저장됐던 획 ID.
        //   병합(획 합집합) 때 서버 쪽 옛 사본에 남은 그 획이 되살아나지 않게 한다. 지운 획을 다시 실행(redo)으로 살리면
        //   새 획 ID를 줘서(다른 기기에 남은 gone 기록과 부딪히지 않게) 새 획으로 다룬다.
        var oldGone = goneSetOf(cur);
        var strokes = (sheet.strokes || []).map(cleanStroke).filter(Boolean).map(function (x) {
            if (oldGone.has(strokeKey(x)) && x.i) x.i = reviveStrokeId(x.i, t);
            return x;
        });
        var gone = new Set(oldGone);
        (sheet.gone || []).forEach(function (k) { if (k && String(k).indexOf('i:') === 0) gone.add(String(k)); });
        strokes = strokes.filter(function (x) { return !gone.has(strokeKey(x)); });
        var rec = {
            id: (cur && cur.id) || sheet.id || newId(t),
            // [U23] 빈 제목으로 지우는 것도 저장되게(예전엔 빈 값이면 옛 제목으로 돌아갔다). 제목을 안 넘기면(null) 그대로
            title: String(sheet.title != null ? sheet.title : ((cur && cur.title) || '')).trim().slice(0, 60),
            w: Math.max(100, Math.round(Number(sheet.w) || (cur && cur.w) || 1200)),
            h: Math.max(100, Math.round(Number(sheet.h) || (cur && cur.h) || 1600)),
            strokes: strokes,
            // 2026-10-16 도면 메모 목록 항목: 도면 위 자리(원본 픽셀). 없으면 화면에서 차례대로 자리를 정해 보여 준다
            x: pickNum(sheet.x, cur && cur.x),
            y: pickNum(sheet.y, cur && cur.y),
            by: sheet.by || (cur && cur.by) || '',
            // 2026-10-20 개인 계정별 메모 — 계정 uid(이름이 같아도 다른 계정이면 다른 사람)
            byUid: String(sheet.byUid || (cur && cur.byUid) || '').slice(0, 128),
            createdAt: (cur && cur.createdAt) || Number(sheet.createdAt) || t,
            updatedAt: Math.max(t, ((cur && cur.updatedAt) || 0) + 1)
        };
        if (!rec.byUid) delete rec.byUid;
        if (gone.size) rec.gone = capGone(Array.from(gone));
        if (rec.x == null) delete rec.x;
        if (rec.y == null) delete rec.y;
        if (cur) list[list.indexOf(cur)] = rec; else list.push(rec);
        // 같은 id 묘비가 있으면(지운 뒤 되돌리기 등) 새 저장이 더 나중이라 병합에서 살아남는다
        return rec;
    }

    var MAX_GONE = 3000;   // 한 장의 지운 획 기록 한도(오래된 것부터 버림 — 획 ID 한 개 약 20자)
    function goneSetOf(rec) {
        return new Set(((rec && Array.isArray(rec.gone)) ? rec.gone : []).map(String));
    }
    function capGone(arr) { return arr.length > MAX_GONE ? arr.slice(arr.length - MAX_GONE) : arr; }
    function reviveStrokeId(id, now) {
        return String(id).slice(0, 24) + 'r' + (Number(now) || Date.now()).toString(36) + Math.random().toString(36).slice(2, 5);
    }
    /**
     * 2026-12-13 [B36] 저장할 때 「지운 획」으로 남길 키: 저장소에 있던 획 중 이번 창에서 그렸다가(sessionKeys) 지금 창에는 없는 것.
     * 열었을 때 있던 획(남의 것 포함)은 창에서 지울 수 없으므로 여기 들어오지 않는다. 획 ID 있는 것만.
     */
    function goneKeysForSave(editorStrokes, storedStrokes, sessionKeys) {
        var drop = sessionKeys instanceof Set ? sessionKeys : new Set(sessionKeys || []);
        var keep = new Set((editorStrokes || []).map(strokeKey));
        var out = [];
        (storedStrokes || []).forEach(function (x) {
            var k = strokeKey(x);
            if (x && x.i && drop.has(k) && !keep.has(k)) out.push(k);
        });
        return out;
    }
    /** 두 사본의 지운 획 기록을 합치고, 그 획을 뺀 합집합 */
    function unionStrokesWithGone(a, aGone, b, bGone) {
        var gone = new Set();
        (aGone || []).forEach(function (k) { gone.add(String(k)); });
        (bGone || []).forEach(function (k) { gone.add(String(k)); });
        var strokes = unionStrokes(a, b).filter(function (x) { return !gone.has(strokeKey(x)); });
        return { strokes: strokes, gone: capGone(Array.from(gone)) };
    }

    function pickNum(a, b) {
        if (a != null && isFinite(Number(a))) return Math.round(Number(a));
        if (b != null && isFinite(Number(b))) return Math.round(Number(b));
        return null;
    }

    /**
     * 2026-10-16 메모 이름: 작성자(개인)별 「메모-1, 메모-2 …」(그 사람이 만든 순서). 다른 사람 이름이면 앞에 이름.
     * me: 지금 사용자 이름(같으면 이름 생략). 메모는 고치거나 지우지 않고 늘 새 항목으로 쌓인다.
     */
    function authorKey(rec) { return String((rec && rec.by) || '').trim(); }
    /**
     * 2026-12-13 [B36] 같은 작성자인가 — 계정 uid가 양쪽에 있으면 uid로(동명이인·이름 변경에도 맞게, memo-author-sync와 같은 기준),
     * 한쪽이라도 uid가 없으면(옛 메모·이름만 넘긴 호출) 이름으로.
     */
    function sameAuthor(rec, me) {
        var m = normMe(me);
        if (!rec) return false;
        if (rec.byUid && m.uid) return String(rec.byUid) === m.uid;
        var n = authorKey(rec);
        return !!n && !!m.name && n === m.name;
    }
    /** 번호 묶음 키: 나면 'me', 아니면 계정 uid → 이름 → '' */
    function groupKeyFor(rec, me) { return sameAuthor(rec, me) ? 'me' : ownerKey(rec); }
    function labelFor(st, floorKey, id, me) {
        var list = listFor(st, floorKey);
        var rec = list.find(function (r) { return r.id === id; });
        var who = rec ? groupKeyFor(rec, me) : 'me';
        var mine = list.filter(function (r) { return groupKeyFor(r, me) === who; });
        var i = rec ? mine.indexOf(rec) : -1;
        var n = i >= 0 ? i + 1 : mine.length + 1;
        var name = rec && who !== 'me' ? authorKey(rec) : '';
        return (name ? name + ' ' : '') + '메모-' + n;
    }

    /**
     * 2026-10-19 「손글씨 기능에서 기존에 작성한거 부터 보여줘야지 계속 새 손글씨 보이면 안됨」:
     * 메모 버튼으로 열 때 처음 보일 장 — 내가 마지막으로 고친 메모, 내 것이 없으면 이 층에서 마지막으로 고친 메모.
     * 메모가 하나도 없을 때만 null(새 종이). 새 메모는 「＋ 새 메모」로만 만든다.
     */
    function pickInitialSheet(st, floorKey, me) {
        var list = listFor(st, floorKey);
        if (!list.length) return null;
        var newest = function (arr) {
            return arr.slice().sort(function (a, b) {
                return ((b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)) || ((b.createdAt || 0) - (a.createdAt || 0));
            })[0] || null;
        };
        var mine = list.filter(function (r) { return sameAuthor(r, me); });
        return newest(mine.length ? mine : list);
    }

    /** 창 위 메모 탭(만든 순서) — { id, label, by, mine, updatedAt, strokes } */
    function sheetTabs(st, floorKey, me) {
        return listFor(st, floorKey).map(function (r) {
            return {
                id: r.id,
                label: labelFor(st, floorKey, r.id, me),
                title: r.title || '',
                by: authorKey(r),
                mine: sameAuthor(r, me),
                updatedAt: r.updatedAt || r.createdAt || 0,
                strokes: (r.strokes || []).length
            };
        });
    }

    /**
     * 저장할 획 = 창의 획 + 저장소에만 있는 획(창을 연 뒤 다른 기기·사람이 같은 메모에 이어 쓴 것).
     * 이번에 창에서 그렸다가 되돌리기·전체 지우기로 뺀 획(sessionKeys)만 되살리지 않는다. 획 ID로 합친다(덮어쓰기 없음).
     */
    function mergeEditorStrokes(editorStrokes, storedStrokes, sessionKeys) {
        var drop = sessionKeys instanceof Set ? sessionKeys : new Set(sessionKeys || []);
        var keepStored = (storedStrokes || []).filter(function (x) { return x && !drop.has(strokeKey(x)); });
        return unionStrokes(editorStrokes || [], keepStored);
    }

    /** 자리가 없는 옛 장(팝업 전용 시절) → 도면 왼쪽 위부터 차례로(모든 기기에서 같은 자리, 저장은 안 함) */
    function placedPoint(st, floorKey, rec, imgW, imgH) {
        if (rec && rec.x != null && rec.y != null) return { x: Number(rec.x), y: Number(rec.y), legacy: false };
        var list = listFor(st, floorKey).filter(function (r) { return r.x == null || r.y == null; });
        var i = Math.max(0, list.findIndex(function (r) { return r.id === (rec && rec.id); }));
        var W = Number(imgW) || 1200, H = Number(imgH) || 800;
        return { x: Math.round(W * 0.04), y: Math.round(H * 0.06 + i * H * 0.06), legacy: true };
    }

    function deleteSheet(st, floorKey, id) {
        if (!st || !floorKey || !id) return false;
        ensureMaps(st);
        var list = st.sketchMemos[floorKey] || [];
        var rec = list.find(function (r) { return r && r.id === id; });
        if (!rec) return false;
        st.sketchMemos[floorKey] = list.filter(function (r) { return r && r.id !== id; });
        var ids = new Set(st.deletedSketchIds[floorKey] || []);
        ids.add(id);
        st.deletedSketchIds[floorKey] = Array.from(ids);
        if (!st.deletedSketchAt[floorKey]) st.deletedSketchAt[floorKey] = {};
        st.deletedSketchAt[floorKey][id] = Math.max(1, Number(rec.updatedAt) || 0);
        return true;
    }

    function packFor(st, floorKey) {
        return {
            items: listFor(st, floorKey).map(function (m) {
                var o = { id: m.id, title: m.title || '', w: m.w, h: m.h, strokes: m.strokes || [], by: m.by || '', createdAt: m.createdAt || 0, updatedAt: m.updatedAt || 0 };
                if (m.byUid) o.byUid = m.byUid;
                if (Array.isArray(m.gone) && m.gone.length) o.gone = m.gone.slice();   // [B36] 지운 획 기록(옛 앱은 모르는 칸 — 무시)
                if (m.fromFloor) o.fromFloor = m.fromFloor;
                if (m.x != null && m.y != null) { o.x = m.x; o.y = m.y; }
                return o;
            }),
            deletedIds: ((st && st.deletedSketchIds) || {})[floorKey] || [],
            deletedAt: ((st && st.deletedSketchAt) || {})[floorKey] || {}
        };
    }

    function packHasContent(pack) {
        if (!pack) return false;
        return !!((pack.items && pack.items.length) || (pack.deletedIds && pack.deletedIds.length));
    }

    /** 획 하나의 같음 판정 키: 획 ID, 없으면(옛 획) 내용 그대로 */
    function strokeKey(s) {
        if (!s) return '';
        if (s.i) return 'i:' + s.i;
        return 'h:' + s.c + '|' + s.w + '|' + (s.e ? 1 : 0) + '|' + (s.p || []).join(',');
    }

    /**
     * 2026-10-16 같은 메모(같은 id)를 여러 사람·기기가 이어 쓰면 획을 합친다(합집합) — 나중 저장이 통째로 이겨
     * 남의 획이 사라지지 않게. 순서: 한쪽(a) 순서 + 다른 쪽에만 있는 획을 뒤에.
     * (2026-12-13 [B36] 작성 중 지운 저장된 획은 장의 gone 기록으로 따로 뺀다 — unionStrokesWithGone)
     */
    function unionStrokes(a, b) {
        var seen = new Set();
        var out = [];
        (a || []).concat(b || []).forEach(function (s) {
            var k = strokeKey(s);
            if (!k || seen.has(k)) return;
            seen.add(k);
            out.push(s);
        });
        return out;
    }

    /** 서버 층 묶음의 손글씨를 이 기기 것과 합친다. 같은 메모는 획 합집합, 나머지는 mergeNdtDataMaps 그대로. pack이 없으면 아무것도 안 한다. */
    function mergePackIntoState(st, floorKey, pack, mergeFn) {
        if (!st || !floorKey || !pack || typeof mergeFn !== 'function') return false;
        ensureMaps(st);
        var localList = st.sketchMemos[floorKey] || [];
        var localById = {};
        localList.forEach(function (r) { if (r && r.id) localById[r.id] = r; });
        var serverItems = (pack.items || []).map(function (sv) {
            var lc = sv && sv.id ? localById[sv.id] : null;
            if (!lc) return sv;
            // [B36] 획 합집합에서 어느 쪽이든 「지운 획」으로 적힌 것은 뺀다(서버 옛 사본에 남은 지운 획이 되살아나던 문제)
            var mg = unionStrokesWithGone(sv.strokes, sv.gone, lc.strokes, lc.gone);
            var at = Math.max(Number(sv.updatedAt) || 0, Number(lc.updatedAt) || 0);
            lc.strokes = mg.strokes;
            lc.updatedAt = at;
            if (mg.gone.length) lc.gone = mg.gone;
            var out = Object.assign({}, sv, { strokes: mg.strokes, updatedAt: at });
            if (mg.gone.length) out.gone = mg.gone;
            return out;
        });
        var o1 = {}; o1[floorKey] = serverItems;
        var o2 = {}; o2[floorKey] = pack.deletedIds || [];
        var o3 = {}; o3[floorKey] = pack.deletedAt || {};
        var r = mergeFn(o1, st.sketchMemos, o2, st.deletedSketchIds, o3, st.deletedSketchAt);
        st.sketchMemos = r.ndtData;
        st.deletedSketchIds = r.deletedNdtIds;
        st.deletedSketchAt = r.deletedNdtAt || {};
        return true;
    }

    /** 선 하나 그리기(필압 → 굵기). ctx 좌표계 = 종이 좌표 × scale */
    function drawStroke(ctx, s, scale) {
        var p = s.p;
        var k = Number(scale) || 1;
        ctx.save();
        ctx.globalCompositeOperation = s.e ? 'destination-out' : 'source-over';
        ctx.strokeStyle = s.e ? '#000' : s.c;
        ctx.fillStyle = s.e ? '#000' : s.c;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        var base = s.w * (s.e ? 3 : 1);
        var widthAt = function (pr) { return Math.max(0.6, base * (s.e ? 1 : (0.3 + 0.9 * (pr / 100)))) * k; };
        if (p.length === 3) {
            ctx.beginPath();
            ctx.arc(p[0] * k, p[1] * k, widthAt(p[2]) / 2, 0, Math.PI * 2);
            ctx.fill();
        } else {
            for (var i = 3; i + 2 < p.length; i += 3) {
                ctx.beginPath();
                ctx.lineWidth = widthAt((p[i - 1] + p[i + 2]) / 2);
                ctx.moveTo(p[i - 3] * k, p[i - 2] * k);
                ctx.lineTo(p[i] * k, p[i + 1] * k);
                ctx.stroke();
            }
        }
        ctx.restore();
    }

    // ---- 2026-10-20 「메모는 층을 분류하지 말고 그냥 통합 · 기본은 개인 계정별 · 출력하면 각자 쓴 것들」 ----
    // 저장·동기화는 그대로 층 묶음(층키)에 실린다(획 합집합·묘비 병합 그대로, 서버 형식 안 바뀜). 보이는 것·출력은 건물 전체를
    // 한데 모아 계정(작성자)별로 본다. 새 메모는 건물의 기본 층(homeFloorKey)에 저장, 고친 메모는 원래 있던 층키에 그대로.
    // 옛 층별 메모: 작성자(by)가 있으면 그 사람 것, 없으면 「이전 메모」.
    var LEGACY_LABEL = '이전 메모';
    function normMe(me) {
        if (me && typeof me === 'object') return { uid: String(me.uid || '').trim(), name: String(me.name || '').trim() };
        return { uid: '', name: String(me || '').trim() };
    }
    /** 작성자 묶음 키: 계정 uid → 없으면 이름 → 둘 다 없으면 '' (이전 메모) */
    function ownerKey(rec) {
        if (!rec) return '';
        if (rec.byUid) return 'u:' + String(rec.byUid);
        var n = authorKey(rec);
        return n ? 'n:' + n : '';
    }
    function isMine(rec, me) {
        var m = normMe(me);
        if (!rec) return false;
        if (rec.byUid) return !!m.uid && rec.byUid === m.uid;
        var n = authorKey(rec);
        return !!n && !!m.name && n === m.name;
    }
    // 2026-10-20 「메모는 회차에 붙게」: 메모는 층이 아니라 회차(= 회차별 건물 기록)에 붙는다.
    // 저장 자리 = 그 건물의 예약 층키 `${건물id}_ROUND_SKETCH_MEMO` — 서버에서도 같은 회차 경로
    // (sites/…/rounds/{회차}/…/floors/ROUND_SKETCH_MEMO, 기존 규칙이 허용하는 자리)에 층 묶음과 같은 방식으로 실린다.
    // 실제 층이 아니므로 층을 지워도 메모는 안 지워진다.
    var ROUND_CODE = 'ROUND_SKETCH_MEMO';
    function roundKeyFor(bldgId) { return bldgId ? String(bldgId) + '_' + ROUND_CODE : ''; }
    /**
     * 옛 층별 메모를 회차 자리로 복사(원본은 그대로 둔다 — 확인 뒤 정리). 몇 번 불러도 같다.
     * 같은 id가 이미 있으면 획 합집합·나중 시각, 회차 자리에서 지운 메모(묘비)는 다시 넣지 않는다. 반환: 바뀐 장 수
     */
    function migrateFloorMemosToRound(st, bldgId) {
        if (!st || !bldgId || !st.sketchMemos) return 0;
        ensureMaps(st);
        var rk = roundKeyFor(bldgId);
        var prefix = String(bldgId) + '_';
        var dead = new Set((st.deletedSketchIds[rk] || []).map(String));
        var list = st.sketchMemos[rk] || [];
        var byId = {};
        list.forEach(function (r) { if (r && r.id) byId[r.id] = r; });
        var changed = 0;
        Object.keys(st.sketchMemos).forEach(function (k) {
            if (k === rk || k.indexOf(prefix) !== 0) return;
            (st.sketchMemos[k] || []).forEach(function (r) {
                if (!r || !r.id || dead.has(String(r.id))) return;
                var cur = byId[r.id];
                if (!cur) {
                    var copy = JSON.parse(JSON.stringify(r));
                    copy.fromFloor = k.slice(prefix.length);
                    list.push(copy);
                    byId[r.id] = copy;
                    changed++;
                    return;
                }
                var mg = unionStrokesWithGone(cur.strokes, cur.gone, r.strokes, r.gone);
                var merged = mg.strokes;
                if (mg.gone.length) cur.gone = mg.gone;
                if (merged.length !== (cur.strokes || []).length) {
                    cur.strokes = merged;
                    cur.updatedAt = Math.max(Number(cur.updatedAt) || 0, Number(r.updatedAt) || 0) + 1;
                    changed++;
                }
            });
        });
        if (changed) st.sketchMemos[rk] = list;
        return changed;
    }
    /** 이 회차(건물)의 메모 [{ floorKey, rec }] — 만든 순서 */
    function listForBuilding(st, bldgId) {
        if (!st || !bldgId || !st.sketchMemos) return [];
        var k = roundKeyFor(bldgId);
        var out = (st.sketchMemos[k] || []).filter(function (r) { return r && r.id; }).map(function (r) { return { floorKey: k, rec: r }; });
        out.sort(function (a, b) { return ((a.rec.createdAt || 0) - (b.rec.createdAt || 0)) || (a.rec.id < b.rec.id ? -1 : a.rec.id > b.rec.id ? 1 : 0); });
        return out;
    }
    function floorKeyOf(st, bldgId, id) {
        var hit = listForBuilding(st, bldgId).find(function (x) { return x.rec.id === id; });
        return hit ? hit.floorKey : '';
    }
    function findInBuilding(st, bldgId, id) {
        var hit = listForBuilding(st, bldgId).find(function (x) { return x.rec.id === id; });
        return hit ? hit.rec : null;
    }
    /** 내 것 + 이전 메모(작성자 모름) — 2026-10-27부터 창·출력 번호는 numberedForBuilding(모든 계정)을 쓴다 */
    function visibleForMe(st, bldgId, me) {
        return listForBuilding(st, bldgId).filter(function (x) { return isMine(x.rec, me) || !ownerKey(x.rec); });
    }
    /**
     * 2026-10-27 「손글씨 메모도 서버에 올리면 다른 기기·계정에서 동기화돼 보이고, 먼저 동기화한 것이 1번, 나중 것은 2번…」
     * 이 회차(건물)의 모든 계정 메모를 서버 번호표(st.sketchSeq[건물id] = { 스케치id: 번호 }) 순으로 1, 2, 3…
     * 번호표에 없는 메모(아직 서버에 번호가 안 잡힌 것: 오프라인 작성 등)는 번호 있는 메모 뒤에 만든 순서로 이어 붙는다.
     * 화면 번호만 정한다 — 스케치 id·내용은 그대로. 지운 메모는 목록에서 빠지므로 번호는 늘 빈틈없이 1부터.
     * 반환: [{ rec, floorKey, no, seq(0=번호 미확정), provisional }]
     */
    function seqMapFor(st, bldgId) {
        var store = (st && st.sketchSeq) || api.seqStore || {};
        var m = store[bldgId] || {};
        return (m && typeof m === 'object') ? m : {};
    }
    function numberedForBuilding(st, bldgId) {
        var seq = seqMapFor(st, bldgId);
        var list = listForBuilding(st, bldgId).map(function (x) {
            var n = Math.floor(Number(seq[x.rec.id]));
            x.seq = (isFinite(n) && n > 0) ? n : 0;
            return x;
        });
        list.sort(function (a, b) {
            if (!!a.seq !== !!b.seq) return a.seq ? -1 : 1;
            if (a.seq !== b.seq) return a.seq - b.seq;
            return ((a.rec.createdAt || 0) - (b.rec.createdAt || 0)) || (a.rec.id < b.rec.id ? -1 : a.rec.id > b.rec.id ? 1 : 0);
        });
        return list.map(function (x, i) {
            return { rec: x.rec, floorKey: x.floorKey, no: i + 1, seq: x.seq, provisional: !x.seq };
        });
    }
    function numberLabel(no) { return '메모-' + no; }
    function buildingTabs(st, bldgId, me) {
        return numberedForBuilding(st, bldgId).map(function (x) {
            var r = x.rec;
            return {
                id: r.id, title: r.title || '', by: authorKey(r), mine: isMine(r, me),
                label: numberLabel(x.no), no: x.no, provisional: x.provisional,
                updatedAt: r.updatedAt || r.createdAt || 0, strokes: (r.strokes || []).length
            };
        });
    }
    function nextMineLabel(st, bldgId, _me) {
        return numberLabel(listForBuilding(st, bldgId).length + 1);
    }
    /** 지울 수 있는 메모인가 — 내 것, 또는 작성자 모르는 이전 메모. 다른 계정이 쓴 메모는 지울 수 없다(보기·이어 쓰기만) */
    function canDelete(rec, me) {
        return !!rec && (isMine(rec, me) || !ownerKey(rec));
    }
    /** 처음 보일 장 — 내가 마지막으로 고친 메모. 내 것이 없으면 null(새 종이) */
    function pickInitialForBuilding(st, bldgId, me) {
        var mine = listForBuilding(st, bldgId).filter(function (x) { return isMine(x.rec, me); }).map(function (x) { return x.rec; });
        if (!mine.length) return null;
        return mine.slice().sort(function (a, b) {
            return ((b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)) || ((b.createdAt || 0) - (a.createdAt || 0));
        })[0];
    }
    /**
     * 한글 출력 — 모든 계정 메모를 창과 같은 순서(서버 번호 순)로 「메모-1, 메모-2 …」(작성자 이름 없음).
     * 빈 종이·지우개만 있는 장은 빼고, 출력 번호는 빠진 번호 없이 1부터 이어 붙인다(창 번호 no는 따로 담음).
     */
    function outputGroups(st, bldgId) {
        return numberedForBuilding(st, bldgId).filter(function (x) {
            var r = x.rec;
            return Array.isArray(r.strokes) && r.strokes.some(function (s) { return s && !s.e; });
        }).map(function (x, i) {
            return { rec: x.rec, author: authorKey(x.rec), label: numberLabel(i + 1), no: x.no };
        });
    }
    /** 새 메모를 저장할 층키 — 건물 층 목록의 첫 층(늘 동기화되는 층), 없으면 지금 층 */
    function homeFloorKey(bldgId, floorCodes, currentFloor) {
        var codes = (floorCodes || []).filter(Boolean);
        var code = codes.length ? codes[0] : currentFloor;
        return (bldgId && code) ? String(bldgId) + '_' + code : '';
    }

    var api = {
        seqStore: null,   // 앱이 기기에 보관한 번호표 { 건물id: { 스케치id: 번호 } }를 꽂는다(st.sketchSeq가 없을 때 기본)
        MAX_POINTS: MAX_POINTS,
        COLORS: COLORS,
        ensureMaps: ensureMaps,
        cleanStroke: cleanStroke,
        pointCount: pointCount,
        listFor: listFor,
        saveSheet: saveSheet,
        deleteSheet: deleteSheet,
        labelFor: labelFor,
        pickInitialSheet: pickInitialSheet,
        sheetTabs: sheetTabs,
        mergeEditorStrokes: mergeEditorStrokes,
        goneKeysForSave: goneKeysForSave,
        unionStrokes: unionStrokes,
        unionStrokesWithGone: unionStrokesWithGone,
        sameAuthor: sameAuthor,
        strokeKey: strokeKey,
        placedPoint: placedPoint,
        packFor: packFor,
        packHasContent: packHasContent,
        mergePackIntoState: mergePackIntoState,
        drawStroke: drawStroke,
        LEGACY_LABEL: LEGACY_LABEL,
        ownerKey: ownerKey,
        isMine: isMine,
        listForBuilding: listForBuilding,
        floorKeyOf: floorKeyOf,
        findInBuilding: findInBuilding,
        visibleForMe: visibleForMe,
        buildingTabs: buildingTabs,
        nextMineLabel: nextMineLabel,
        pickInitialForBuilding: pickInitialForBuilding,
        outputGroups: outputGroups,
        numberedForBuilding: numberedForBuilding,
        seqMapFor: seqMapFor,
        canDelete: canDelete,
        homeFloorKey: homeFloorKey,
        ROUND_CODE: ROUND_CODE,
        roundKeyFor: roundKeyFor,
        migrateFloorMemosToRound: migrateFloorMemosToRound
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) {
        root.BSA = root.BSA || {};
        root.BSA.sketchMemo = api;
    }
})(typeof window !== 'undefined' ? window : null);
