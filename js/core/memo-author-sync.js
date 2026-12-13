/**
 * 2026-10-23 계정별 메모 저장(「메모는 서버에 저장」·「계정별로 따로」).
 * 주석(drawingMemos)·손글씨(sketchMemos)를 작성 계정마다 문서 하나에 따로 올린다:
 *   …/rounds/{회차}/(dongs/{동}/)floors/MEMOS_BY_{uid}   (기존 규칙의 floors/{floorCode} 자리 — 규칙 변경 불필요)
 * 문서: { kind:'memosByAuthor', byUid, by, buildingId, payload: JSON, updatedAt }
 * payload: { v:1, memos: { 층코드: [주석…] }, sketches: [손글씨…], deleted: { id: 지운 시각 } }
 * - 각 계정은 자기 문서만 쓴다 → 다른 계정 메모를 덮거나 지울 수 없다. 문서는 절대 지우지 않는다.
 * - 읽을 때는 모든 계정 문서 + 예전 공용 칸(층 묶음 memos/sketches)을 모두 합친다.
 * 브라우저(window.BSA.memoAuthorSync)·node(require) 둘 다.
 */
(function (root) {
    'use strict';
    var PREFIX = 'MEMOS_BY_';
    var KIND = 'memosByAuthor';
    // 2026-10-27 손글씨 메모 번호(건물마다 한 문서): { id: 서버에 올라온 순서 번호 } — 먼저 서버에 번호가 잡힌 메모가 1번, 나중 것은 다음 번호.
    // 번호 부여는 트랜잭션(동시에 올려도 같은 번호를 두 장에 주지 않음). 스케치 id·내용은 건드리지 않고, 화면에 보이는 번호만 이 순서로 정한다.
    var SEQ_DOC = 'MEMOS_SEQ';
    var SEQ_KIND = 'memoSeq';

    function docIdFor(uid) { return PREFIX + String(uid || '').replace(/[^A-Za-z0-9_-]/g, '_'); }
    function normMe(me) { return { uid: String((me && me.uid) || '').trim(), name: String((me && me.name) || '').trim() }; }
    function isMine(rec, me) {
        var m = normMe(me);
        if (!rec || !m.uid) return false;
        if (rec.byUid) return String(rec.byUid) === m.uid;
        return !!m.name && String(rec.by || '').trim() === m.name;   // 계정 표시 전 옛 메모: 이름이 같으면 내 것
    }
    function stamp(rec, me) {
        var m = normMe(me);
        var o = Object.assign({}, rec);
        if (!o.byUid) o.byUid = m.uid;
        if (!o.by) o.by = m.name;
        return o;
    }

    /** 이 건물(회차별 건물 id)에서 내가 쓴 주석·손글씨 */
    function collectMine(st, bldgId, me, roundCode) {
        var prefix = String(bldgId) + '_';
        var out = { v: 1, memos: {}, sketches: [], deleted: {} };
        var dm = (st && st.drawingMemos) || {};
        Object.keys(dm).forEach(function (k) {
            if (k.indexOf(prefix) !== 0) return;
            var fc = k.slice(prefix.length);
            (dm[k] || []).forEach(function (m) {
                if (m && m.id && isMine(m, me)) (out.memos[fc] = out.memos[fc] || []).push(stamp(m, me));
            });
        });
        var sm = (st && st.sketchMemos) || {};
        Object.keys(sm).forEach(function (k) {
            if (k.indexOf(prefix) !== 0) return;
            (sm[k] || []).forEach(function (m) {
                if (!m || !m.id || !isMine(m, me)) return;
                var o = stamp(m, me);
                if (k !== prefix + roundCode && !o.fromFloor) o.fromFloor = k.slice(prefix.length);
                out.sketches.push(o);
            });
        });
        return out;
    }

    /** 이 건물의 지운 기록(주석·손글씨) { id: 시각 } */
    function collectTombs(st, bldgId) {
        var prefix = String(bldgId) + '_';
        var t = {};
        [['deletedMemoIds', 'deletedMemoAt'], ['deletedSketchIds', 'deletedSketchAt']].forEach(function (pair) {
            var ids = (st && st[pair[0]]) || {};
            var at = (st && st[pair[1]]) || {};
            Object.keys(ids).forEach(function (k) {
                if (k.indexOf(prefix) !== 0) return;
                (ids[k] || []).forEach(function (id) { t[id] = Math.max(t[id] || 0, Number((at[k] || {})[id]) || 1); });
            });
        });
        return t;
    }

    function itemsOf(p) {
        var list = [];
        if (!p) return list;
        Object.keys(p.memos || {}).forEach(function (fc) { (p.memos[fc] || []).forEach(function (m) { if (m && m.id) list.push({ kind: 'memo', fc: fc, rec: m }); }); });
        (p.sketches || []).forEach(function (m) { if (m && m.id) list.push({ kind: 'sketch', rec: m }); });
        return list;
    }

    /**
     * 서버의 내 문서 + 이 기기 내 메모 → 새 내 문서. 같은 id는 updatedAt 나중 것.
     * 지운 기록은 「내 문서에 있던 id」만(남의 메모 지운 기록은 남의 문서에 영향 없음), 시각이 메모보다 나중이면 뺀다.
     */
    function mergeDocs(serverP, localP, localTombs) {
        var byId = {};
        var deleted = Object.assign({}, (serverP && serverP.deleted) || {});
        itemsOf(serverP).concat(itemsOf(localP)).forEach(function (it) {
            var cur = byId[it.rec.id];
            if (!cur || (Number(it.rec.updatedAt) || 0) >= (Number(cur.rec.updatedAt) || 0)) byId[it.rec.id] = it;
        });
        var known = {};
        itemsOf(serverP).forEach(function (it) { known[it.rec.id] = 1; });
        itemsOf(localP).forEach(function (it) { known[it.rec.id] = 1; });
        Object.keys(localTombs || {}).forEach(function (id) {
            if (known[id] || deleted[id]) deleted[id] = Math.max(Number(deleted[id]) || 0, Number(localTombs[id]) || 1);
        });
        var out = { v: 1, memos: {}, sketches: [], deleted: deleted };
        Object.keys(byId).forEach(function (id) {
            var it = byId[id];
            if (deleted[id] && deleted[id] >= (Number(it.rec.updatedAt) || 0)) return;
            if (it.kind === 'memo') (out.memos[it.fc] = out.memos[it.fc] || []).push(it.rec);
            else out.sketches.push(it.rec);
        });
        return out;
    }

    function countItems(p) { return itemsOf(p).length; }

    // ---- 2026-10-27 손글씨 메모 번호 ----
    function cleanSeq(m) {
        var out = {};
        Object.keys(m || {}).forEach(function (id) {
            var n = Math.floor(Number(m[id]));
            if (id && isFinite(n) && n > 0) out[id] = n;
        });
        return out;
    }
    /** 서버 번호 문서 → { id: 번호 } (깨졌으면 {}) */
    function parseSeqDoc(data) {
        try {
            var o = JSON.parse((data && data.payload) || 'null');
            return cleanSeq(o && o.seq);
        } catch (_e) { return {}; }
    }
    function seqDocPayload(map) { return JSON.stringify({ v: 1, seq: cleanSeq(map) }); }
    /** 이 기기가 아는 손글씨 메모(살아 있는 것) 전부 [{ id, createdAt }] — 번호를 줄 대상 */
    function sketchItems(st, bldgId, roundCode) {
        var rk = String(bldgId) + '_' + roundCode;
        return (((st && st.sketchMemos) || {})[rk] || []).filter(function (r) { return r && r.id; })
            .map(function (r) { return { id: r.id, createdAt: Number(r.createdAt) || 0 }; });
    }
    /**
     * 서버 번호 + 아직 번호 없는 메모 → 새 번호표. 이미 있는 번호는 그대로(안 바뀜), 없는 것은 (만든 시각, id) 순으로 가장 큰 번호 다음부터.
     * 반환: { map, added }
     */
    function assignSeq(serverMap, items) {
        var map = cleanSeq(serverMap);
        var max = 0;
        Object.keys(map).forEach(function (id) { if (map[id] > max) max = map[id]; });
        var add = (items || []).filter(function (it) { return it && it.id && !map[it.id]; })
            .sort(function (a, b) { return ((Number(a.createdAt) || 0) - (Number(b.createdAt) || 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
        add.forEach(function (it) { map[it.id] = ++max; });
        return { map: map, added: add.length };
    }
    /** 이 기기 번호표 + 서버 번호표 → 합친 번호표(같은 id는 서버 것) */
    function mergeSeq(localMap, serverMap) {
        return Object.assign({}, cleanSeq(localMap), cleanSeq(serverMap));
    }

    /**
     * 문서 내용 → 층 묶음 모양(합치기용). { memoPacks: { 층키: pack }, sketchPack }
     * st(선택, 2026-12-13 [I17]): 이 기기 상태를 주면 지운 기록을 그 메모가 실제로 있는 층(또는 이미 묘비가 있는 층)에만 싣는다.
     *   예전엔 이 건물 모든 층 pack에 복제해 deletedMemoIds가 층 수 × 지운 수로 불었다. st가 없으면 예전 방식(모든 층).
     *   종류 구분도 /^memo_/만 보지 않고 st에서 찾은 자리(주석/손글씨)로 정한다 — 옛 형식 id 지운 기록이 빠지지 않게.
     */
    function toPacks(p, bldgId, roundCode, extraFloorKeys, st) {
        var prefix = String(bldgId) + '_';
        var memoPacks = {};
        var del = (p && p.deleted) || {};
        var delIds = Object.keys(del);
        Object.keys((p && p.memos) || {}).forEach(function (fc) {
            memoPacks[prefix + fc] = { items: p.memos[fc] || [], deletedIds: [], deletedAt: {} };
        });
        (extraFloorKeys || []).forEach(function (k) {
            if (String(k).indexOf(prefix) === 0 && !memoPacks[k]) memoPacks[k] = { items: [], deletedIds: [], deletedAt: {} };
        });
        var sk = { items: (p && p.sketches) || [], deletedIds: [], deletedAt: {} };
        var sketchKey = prefix + roundCode;
        function addMemoTomb(k, id) {
            if (!memoPacks[k]) memoPacks[k] = { items: [], deletedIds: [], deletedAt: {} };
            memoPacks[k].deletedIds.push(id);
            memoPacks[k].deletedAt[id] = del[id];
        }
        function addSketchTomb(id) { sk.deletedIds.push(id); sk.deletedAt[id] = del[id]; }
        if (st && typeof st === 'object') {
            // 이 기기에서 각 id가 있는 자리: 주석 층키들 / 손글씨
            var memoAt = {};
            var sketchIds = {};
            [['drawingMemos', false], ['deletedMemoIds', true]].forEach(function (pair) {
                var m = st[pair[0]] || {};
                Object.keys(m).forEach(function (k) {
                    if (k.indexOf(prefix) !== 0 || k === sketchKey) return;
                    (m[k] || []).forEach(function (r) {
                        var id = pair[1] ? r : (r && r.id);
                        if (id == null) return;
                        id = String(id);
                        (memoAt[id] = memoAt[id] || {})[k] = 1;
                    });
                });
            });
            [['sketchMemos', false], ['deletedSketchIds', true]].forEach(function (pair) {
                var m = st[pair[0]] || {};
                Object.keys(m).forEach(function (k) {
                    if (k.indexOf(prefix) !== 0) return;
                    (m[k] || []).forEach(function (r) {
                        var id = pair[1] ? r : (r && r.id);
                        if (id != null) sketchIds[String(id)] = 1;
                    });
                });
            });
            delIds.forEach(function (id) {
                if (/^sketch_/.test(id) || sketchIds[id]) { addSketchTomb(id); return; }
                // 이 기기에 그 메모가 없으면(아직 안 받았거나 이미 지움) 실을 층이 없다 — 다음에 받을 때 다시 본다
                Object.keys(memoAt[id] || {}).forEach(function (k) { addMemoTomb(k, id); });
            });
            Object.keys(memoPacks).forEach(function (k) {
                var pk = memoPacks[k];
                if (!pk.items.length && !pk.deletedIds.length && (extraFloorKeys || []).indexOf(k) >= 0) delete memoPacks[k];
            });
        } else {
            // 예전 방식: 지운 기록은 어느 층 것인지 모르므로 이 건물 모든 층 pack에 같이 싣는다(id가 고유) — 손글씨가 아니면 주석
            Object.keys(memoPacks).forEach(function (k) {
                delIds.forEach(function (id) { if (!/^sketch_/.test(id)) addMemoTomb(k, id); });
            });
            delIds.forEach(function (id) { if (/^sketch_/.test(id)) addSketchTomb(id); });
        }
        return { memoPacks: memoPacks, sketchPack: sk, sketchKey: sketchKey };
    }

    var api = { PREFIX: PREFIX, KIND: KIND, docIdFor: docIdFor, isMine: isMine, collectMine: collectMine, collectTombs: collectTombs, mergeDocs: mergeDocs, toPacks: toPacks, countItems: countItems,
        SEQ_DOC: SEQ_DOC, SEQ_KIND: SEQ_KIND, parseSeqDoc: parseSeqDoc, seqDocPayload: seqDocPayload, sketchItems: sketchItems, assignSeq: assignSeq, mergeSeq: mergeSeq };
    root.BSA = root.BSA || {};
    root.BSA.memoAuthorSync = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
