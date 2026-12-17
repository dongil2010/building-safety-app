/**
 * 2026-12-06 회차 보관 — 끝난 회차의 층 데이터를 이 기기 저장본에서 내리고 서버에만 둔다.
 *
 * 왜: 이 PC 크롬 저장본이 780만 자(127개 건물, 결함 549만 자)라 localStorage 한도를 넘었고,
 *  saveStateToLocalStorage가 고칠 때마다 전체를 다시 썼다(버벅임·저장 실패 위험).
 *
 * 규칙(사용자 승인 2026-12-06):
 *  - 대상: ① 보고서 작성완료 체크된 회차 — 이 기기에서 7일 넘게 안 연 것(2026-12-08 사용자: 14→7일)
 *          ② 같은 현장에 더 새 회차가 있는 옛 회차 — 14일 넘게 안 연 것.
 *  - 지금 연 건물·휴지통 건물·오프라인 준비한 건물·안 올라간 층/사진/일지가 있는 건물은 내리지 않는다(cache-purge-guard).
 *  - 내리기 전에 서버 층 묶음을 다시 읽어 이 기기의 결함·비파괴·메모 id가 전부 서버에 있는지(또는 서버 묘비) 확인한다.
 *  - 내리는 것은 층 단위 데이터(결함·비파괴·메모·스케치·가이드·구조 부재와 그 묘비)뿐. 건물 목록·메타·회사 설정은 그대로.
 *    (회사 설정 칸 — floorGridLines 등 — 은 FLOOR_MAP_FIELDS에 절대 넣지 않는다: 12-03 「없음 = 지움」 사고)
 *  - 보관 표시는 이 기기에만(localStorage). 서버에는 아무것도 새로 쓰지 않는다. 서버 병합은 합집합이라
 *    기기에 층이 없으면 서버 것을 받아 올 뿐 삭제로 올라가지 않는다.
 *  - 보관한 건물을 열면(또는 회차 복사 원본으로 쓰면) 서버에서 전 층을 받아 보관을 푼다. 오프라인이면 열지 않는다.
 * 순수 함수 — app.js와 테스트가 같이 쓴다.
 */
(function (root) {
    'use strict';

    var DAY_MS = 24 * 60 * 60 * 1000;
    var IDLE_MS = 14 * DAY_MS;
    // 2026-12-08 사용자: 보고서 작성완료 회차는 7일 안 열면 내린다(옛 회차는 그대로 14일)
    var IDLE_REPORT_DONE_MS = 7 * DAY_MS;
    var STORE_PREFIX = 'bsa_round_archive_v1_';

    /** 층 키(「건물id_층」)로 묶인 state 맵 — 서버 층 묶음(writeFloorSyncBundle pack)에 실리는 것만 */
    var FLOOR_MAP_FIELDS = [
        'defects', 'deletedDefectIds', 'deletedDefectAt', 'defectMovedOut',
        'ndtData', 'ndtDisplacementGroups', 'ndtDrawingRefs', 'deletedNdtIds', 'deletedNdtAt',
        'drawingMemos', 'deletedMemoIds', 'deletedMemoAt',
        'sketchMemos', 'deletedSketchIds', 'deletedSketchAt',
        'guideShapes', 'deletedGuideShapeIds', 'deletedGuideShapeAt', 'floorAlignLog',
        'structMembers', 'deletedStructMemberIds', 'deletedStructMemberAt'
    ];

    /** 서버와 대조할 종류: [state 맵, 서버 묶음에서 꺼내는 함수(items, deletedIds)] */
    var VERIFY_KINDS = [
        ['defects', function (b) { return b && b.markings; }, 'items'],
        ['ndtData', function (b) { return b && b.ndt; }, 'items'],
        ['ndtDisplacementGroups', function (b) { return b && b.ndt; }, 'displacementGroups'],
        ['drawingMemos', function (b) { return b && b.memos; }, 'items'],
        ['sketchMemos', function (b) { return b && b.sketches; }, 'items'],
        ['guideShapes', function (b) { return b && b.guideShapes; }, 'items'],
        ['structMembers', function (b) { return b && b.structMembers; }, 'items']
    ];

    function storeKey(companyId) { return STORE_PREFIX + String(companyId || 'local'); }

    function normalizeStore(v) {
        var s = (v && typeof v === 'object') ? v : {};
        var out = { archived: {}, opened: {} };
        ['archived', 'opened'].forEach(function (k) {
            var m = s[k];
            if (!m || typeof m !== 'object') return;
            Object.keys(m).forEach(function (id) { var t = Number(m[id]); if (id && t > 0) out[k][id] = t; });
        });
        return out;
    }

    function parseStore(raw) {
        try { return normalizeStore(raw ? JSON.parse(raw) : null); } catch (_e) { return normalizeStore(null); }
    }

    /** 이 건물 id의 층 키인가 — 다른(더 긴) 건물 id의 키는 빼고 (예: 「b」와 「b_2」) */
    function keyBelongsTo(key, bldgId, otherIds) {
        var k = String(key || '');
        var prefix = String(bldgId) + '_';
        if (!bldgId || k.indexOf(prefix) !== 0) return false;
        var others = otherIds || [];
        for (var i = 0; i < others.length; i++) {
            var o = String(others[i] || '');
            if (!o || o === String(bldgId) || o.length <= String(bldgId).length) continue;
            if (k.indexOf(o + '_') === 0) return false;
        }
        return true;
    }

    /** 이 건물에 기기 층 데이터가 있나(내릴 게 있나) */
    function hasFloorData(st, bldgId, otherIds) {
        var s = st || {};
        for (var i = 0; i < FLOOR_MAP_FIELDS.length; i++) {
            var m = s[FLOOR_MAP_FIELDS[i]];
            if (!m || typeof m !== 'object') continue;
            var keys = Object.keys(m);
            for (var j = 0; j < keys.length; j++) {
                if (keyBelongsTo(keys[j], bldgId, otherIds)) return true;
            }
        }
        return false;
    }

    /**
     * 끝난 회차인가: 'report-done' | 'older-round' | ''
     * deps: roundKeyOf(b), roundRank(rk), siteKeyOf(b), isReportDone(b)
     */
    function finishedReason(bldg, all, deps) {
        if (!bldg || !bldg.id) return '';
        var d = deps || {};
        if (d.isReportDone && d.isReportDone(bldg)) return 'report-done';
        if (!d.roundKeyOf || !d.roundRank || !d.siteKeyOf) return '';
        var site = d.siteKeyOf(bldg);
        var myRank = Number(d.roundRank(d.roundKeyOf(bldg)));
        if (!site || !Number.isFinite(myRank)) return '';
        var newer = (all || []).some(function (o) {
            if (!o || o.id === bldg.id || (d.isTrashed && d.isTrashed(o))) return false;
            if (d.siteKeyOf(o) !== site) return false;
            var r = Number(d.roundRank(d.roundKeyOf(o)));
            return Number.isFinite(r) && r > myRank;
        });
        return newer ? 'older-round' : '';
    }

    /**
     * 보관 후보 고르기.
     * ctx: { now, idleMs, currentId, store(normalizeStore), lastOpenedAt(id)→ms|0, fallbackOpenedAt(b)→ms|0,
     *        isTrashed(b), hasFloorData(b), deps(finishedReason용) }
     * 마지막으로 연 시각을 모르면 fallbackOpenedAt(점검일 등), 그것도 없으면 now(→ 14일 뒤부터 대상).
     * 반환: { archive: [{ id, why }], seed: { id: ms } (처음 본 건물의 기준 시각 — 저장해 둔다) }
     */
    function selectCandidates(buildings, ctx) {
        var c = ctx || {};
        var now = Number(c.now) || Date.now();
        // idleMs를 주면(콘솔·시험) 두 이유 모두 그 값, 안 주면 작성완료 7일·옛 회차 14일
        var idleFixed = Number(c.idleMs) > 0 ? Number(c.idleMs) : 0;
        var store = normalizeStore(c.store);
        var archive = [];
        var seed = {};
        (buildings || []).forEach(function (b) {
            if (!b || !b.id) return;
            var id = String(b.id);
            if (store.archived[id]) return;
            if (c.currentId && id === String(c.currentId)) return;
            if (c.isTrashed && c.isTrashed(b)) return;
            var opened = Math.max(store.opened[id] || 0, (c.lastOpenedAt && Number(c.lastOpenedAt(id))) || 0);
            if (!opened) {
                opened = (c.fallbackOpenedAt && Number(c.fallbackOpenedAt(b))) || 0;
                if (!(opened > 0) || opened > now) opened = now;
                seed[id] = opened;
            }
            var why = finishedReason(b, buildings, Object.assign({ isTrashed: c.isTrashed }, c.deps || {}));
            if (!why) return;
            var idle = idleFixed || (why === 'report-done' ? IDLE_REPORT_DONE_MS : IDLE_MS);
            if (now - opened < idle) return;
            if (c.hasFloorData && !c.hasFloorData(b)) return;
            archive.push({ id: id, why: why });
        });
        return { archive: archive, seed: seed };
    }

    function idsOf(arr) {
        var s = new Set();
        (Array.isArray(arr) ? arr : []).forEach(function (r) { if (r && r.id != null) s.add(String(r.id)); });
        return s;
    }

    /**
     * 기기의 층 데이터 중 서버 층 묶음에 없는 id(서버 묘비에 있는 것은 「지워진 것」이라 괜찮음).
     * bundle이 없으면(서버 문서 없음) 기기에 있는 것 전부가 없는 것.
     * 반환: [{ kind, id }]
     */
    function missingOnServer(st, floorKey, bundle) {
        var s = st || {};
        var out = [];
        VERIFY_KINDS.forEach(function (spec) {
            var local = ((s[spec[0]] || {})[floorKey]) || [];
            if (!Array.isArray(local) || !local.length) return;
            var pack = spec[1](bundle) || {};
            var server = idsOf(pack[spec[2]]);
            (Array.isArray(pack.deletedIds) ? pack.deletedIds : []).forEach(function (x) { if (x != null) server.add(String(x)); });
            local.forEach(function (r) {
                if (!r || r.id == null) return;
                if (!server.has(String(r.id))) out.push({ kind: spec[0], id: String(r.id) });
            });
        });
        return out;
    }

    /** 이 건물의 층 키 전부(FLOOR_MAP_FIELDS 어디든) */
    function floorKeysOf(st, bldgId, otherIds) {
        var s = st || {};
        var set = new Set();
        FLOOR_MAP_FIELDS.forEach(function (f) {
            var m = s[f];
            if (!m || typeof m !== 'object') return;
            Object.keys(m).forEach(function (k) { if (keyBelongsTo(k, bldgId, otherIds)) set.add(k); });
        });
        return Array.from(set);
    }

    /**
     * 층 데이터를 state에서 뺀다(제자리). 맵 객체는 새로 만들지 않고 키만 지운다.
     * 반환: { keys: [층 키], removed: { 필드: 개수 } }
     */
    function evictBuilding(st, bldgId, otherIds) {
        var s = st || {};
        var keys = floorKeysOf(s, bldgId, otherIds);
        var removed = {};
        FLOOR_MAP_FIELDS.forEach(function (f) {
            var m = s[f];
            if (!m || typeof m !== 'object') return;
            keys.forEach(function (k) {
                if (Object.prototype.hasOwnProperty.call(m, k)) {
                    delete m[k];
                    removed[f] = (removed[f] || 0) + 1;
                }
            });
        });
        return { keys: keys, removed: removed };
    }

    var api = {
        IDLE_MS: IDLE_MS, IDLE_REPORT_DONE_MS: IDLE_REPORT_DONE_MS, FLOOR_MAP_FIELDS: FLOOR_MAP_FIELDS, VERIFY_KINDS: VERIFY_KINDS,
        storeKey: storeKey, normalizeStore: normalizeStore, parseStore: parseStore,
        keyBelongsTo: keyBelongsTo, hasFloorData: hasFloorData, finishedReason: finishedReason,
        selectCandidates: selectCandidates, missingOnServer: missingOnServer,
        floorKeysOf: floorKeysOf, evictBuilding: evictBuilding
    };
    if (root) {
        root.BSA = root.BSA || {};
        root.BSA.roundArchive = api;
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
