/**
 * 2026-10-16 층 동기화 안전장치(덮어쓰기 방지). 브라우저(window.BSA.floorSyncGuard)·node(require) 둘 다.
 *  - 층 문서 상태 가리기: 없음(missing) / 다른 기기가 쓰는 중·깨짐(busy) / 읽을 수 있음(ready)
 *    → busy·읽기 실패는 '빈 층'이 아니다. 그 층은 이번에 쓰지 않고 다음 동기화에서 다시 한다.
 *  - 층 버전(syncRev): 쓸 때마다 서버에서 1씩 올린다(FieldValue.increment). 읽은 뒤 바뀌었으면 다시 읽고 합쳐서 쓴다.
 *    옛 문서(syncRev 없음)는 0으로 본다.
 *  - 쓰기 전후 비교: 서버에 있던 마킹이 묘비(삭제 기록) 없이 빠지면 경고한다.
 */
(function (root) {
    'use strict';

    function classifyFloorSnap(exists, data) {
        if (!exists) return 'missing';
        var d = data || {};
        if (d.chunkStatus === 'uploading' || d.chunkStatus === 'failed') return 'busy';
        return 'ready';
    }

    function revOf(data) {
        var n = Number(data && data.syncRev);
        return Number.isFinite(n) && n > 0 ? n : 0;
    }

    /** 서버 마킹 중 쓰려는 목록에도 없고 묘비에도 없는 id = 아무 이유 없이 사라지는 것 */
    function lostServerIds(serverItems, writeItems, deletedIds) {
        var keep = new Set();
        (writeItems || []).forEach(function (r) { if (r && r.id) keep.add(r.id); });
        (deletedIds || []).forEach(function (id) { if (id) keep.add(id); });
        var out = [];
        (serverItems || []).forEach(function (r) {
            if (r && r.id && !keep.has(r.id)) out.push(r.id);
        });
        return out;
    }

    /**
     * 2026-11-06 사고: 수정 창에 아직 안 뜬 사진(다른 사람이 넣어 동기화로 들어옴·아직 못 받음)이 창의 사진 목록에 없다는
     * 이유로 「지운 사진」이 되어 서버 사본까지 지워졌다. 창에 보인 적 없는 사진은 사용자가 지울 수 없었으니 지운 것이 아니다.
     * beforePairs: 저장 전 [{id,url}] · shownIds: 창에 보인 사진 id Set(null이면 판단 안 함) · afterIds: 창이 남긴 id
     * → 그대로 남겨야 할 [{id,url}]
     */
    function unseenPhotoPairs(beforePairs, shownIds, afterIds) {
        if (!shownIds) return [];
        var after = new Set(afterIds || []);
        var seen = new Set();
        var out = [];
        (beforePairs || []).forEach(function (p) {
            if (!p || !p.id || after.has(p.id) || shownIds.has(p.id) || seen.has(p.id)) return;
            seen.add(p.id);
            out.push({ id: p.id, url: p.url || null });
        });
        return out;
    }

    /**
     * 2026-11-06 서버 확인: 이 기기 마킹 중 서버 목록에 없는 것을 나눈다.
     * deletedElsewhere = 서버에 삭제 기록이 있음(다른 기기가 지움) — 못 올린 것이 아니다.
     * missing = 서버에 마킹도 삭제 기록도 없음 — 정말 안 올라간 것.
     */
    function splitMissingMarkings(localItems, serverIds, serverDeletedIds) {
        var del = new Set(serverDeletedIds || []);
        var out = { missing: [], deletedElsewhere: [] };
        (localItems || []).forEach(function (d) {
            if (!d || !d.id || (serverIds && serverIds.has(d.id))) return;
            (del.has(d.id) ? out.deletedElsewhere : out.missing).push(d.id);
        });
        return out;
    }

    /**
     * 쓰기 직전 버전 확인을 몇 번까지 다시 할지 정하는 작은 상태기계.
     * check(): 서버 rev를 돌려주는 async 함수, reread(): 다시 읽고 합친 뒤 새 rev를 돌려주는 async 함수(실패 시 throw).
     * 반환: { ok: true, rev } 이면 써도 됨 / { ok: false, reason, error? } 이면 이번엔 쓰지 말 것(층은 '올릴 것'으로 남김)
     */
    async function confirmRevBeforeWrite(readRev, check, reread, maxTries) {
        var rev = Number(readRev) || 0;
        var tries = Math.max(1, Number(maxTries) || 3);
        for (var i = 0; i < tries; i++) {
            var cur;
            try { cur = await check(); } catch (e) { return { ok: false, reason: 'check-failed', error: e }; }
            if (cur && cur.busy) {
                // 다른 기기가 쓰는 중 — 기다렸다 다시
            } else if ((Number(cur && cur.rev) || 0) === rev) {
                return { ok: true, rev: rev };
            }
            try { rev = Number(await reread()) || 0; } catch (e) { return { ok: false, reason: 'reread-failed', error: e }; }
        }
        return { ok: false, reason: 'changed-repeatedly' };
    }

    /**
     * 2026-10-16 사고: 어떤 기기가 빈(기본) 상태로 회사 문서를 덮어써 건물 21개가 예시 1개로, 회사 설정이 기본값으로 바뀌었다.
     * 쓰기 직전에 서버를 다시 읽어, 서버에 있던 건물(삭제기록 없는 것) 중 이번 쓰기에서 빠지는 것을 돌려준다.
     * 하나라도 있으면 쓰지 않는다(건물은 삭제기록으로만 지운다 — 목록에서 그냥 빠지는 일은 없어야 한다).
     * → 빠지는 건물 [{ id, name }]
     */
    function lostServerBuildings(serverBuildings, writeBuildings, deletedIds) {
        var del = {}, keep = {};
        (deletedIds || []).forEach(function (id) { if (id) del[id] = true; });
        (writeBuildings || []).forEach(function (b) { if (b && b.id) keep[b.id] = true; });
        return (serverBuildings || []).filter(function (b) {
            return b && b.id && !del[b.id] && !keep[b.id];
        }).map(function (b) { return { id: b.id, name: b.name || '' }; });
    }

    /**
     * 2026-10-20 「올려야 할 층」 중 건물이 없는 것 — 서버 목록을 받은 뒤(동기화 중 병합 직후)에만 부른다.
     * buildings: 서버+업로드 대기 건물을 합친 목록. 층 키 「건물id_층」의 건물을 가장 긴 id로 찾고(app의 findBuildingForFloorKey와 같음),
     * 못 찾았거나 그 건물이 삭제 목록에 있으면 고아. 사고: 현장명 없이 도면만 올라간 유령 건물 층이 남아 「올리는 중 172/176」이 안 끝남.
     * → 고아 층 키 배열
     */
    function orphanDirtyFloorKeys(dirtyKeys, buildings, deletedIds) {
        var del = {};
        (deletedIds || []).forEach(function (id) { if (id) del[String(id)] = true; });
        var ids = (buildings || []).filter(function (b) { return b && b.id; }).map(function (b) { return String(b.id); });
        return (dirtyKeys || []).map(String).filter(function (k) {
            var best = '';
            ids.forEach(function (id) {
                if (k.indexOf(id + '_') === 0 && id.length > best.length) best = id;
            });
            return !best || !!del[best];
        });
    }

    // ---- 2026-12-17 「접속만 해도 도면·메모 변경을 올림」 — 층 내용 지문 ----
    // 예전엔 홈 화면으로 가거나 무엇이든 저장하면 보고 있던 층을 무조건 「올릴 것」으로 찍었다. 앱을 열기만 해도 마지막에 보던 층이
    // 통째로 다시 올라갔고, 기기마다 같은 층을 올리느라 서로 기다렸다. 이제 마지막으로 서버와 같았던 내용과 다를 때만 찍는다.
    // 모르면(지문 없음) 다르다고 본다 — 빠뜨리는 것보다 한 번 더 올리는 쪽이 안전하다.

    /** 사진 주소는 사진이 올라갈 때 따로 표시하고, 게이지 사진 있음 표시는 사진을 불러왔는지에 따라 흔들려 내용 비교에서 뺀다 */
    var SIG_SKIP = { photoUrls: 1, prevRoundPhotoUrls: 1, hasPrevPhoto: 1, hasCurrPhoto: 1, offlineEditAt: 1 };
    /** 칸 순서·빈 칸(없음·null·''·[]·{})과 무관한 글자열. 빈 값이면 '' */
    function stableJson(v) {
        if (v === undefined || v === null || v === '' || typeof v === 'function') return '';
        if (typeof v !== 'object') return JSON.stringify(v) || '';
        if (Array.isArray(v)) return v.length ? '[' + v.map(function (x) { return stableJson(x) || 'null'; }).join(',') + ']' : '';
        var out = [];
        Object.keys(v).sort().forEach(function (k) {
            if (SIG_SKIP[k]) return;
            var s = stableJson(v[k]);
            if (s) out.push(JSON.stringify(k) + ':' + s);
        });
        return out.length ? '{' + out.join(',') + '}' : '';
    }
    function hashText(str) {
        var h1 = 2166136261;
        var h2 = 5381;
        for (var i = 0; i < str.length; i++) {
            var c = str.charCodeAt(i);
            h1 = Math.imul(h1 ^ c, 16777619);
            h2 = (Math.imul(h2, 33) + c) | 0;
        }
        return str.length.toString(36) + '.' + (h1 >>> 0).toString(36) + '.' + (h2 >>> 0).toString(36);
    }
    function sortedIds(part) {
        if (!part || typeof part !== 'object' || !Array.isArray(part.deletedIds)) return part;
        return Object.assign({}, part, { deletedIds: part.deletedIds.map(String).sort() });
    }
    /** 층 묶음(마킹·비파괴·메모·손글씨·가이드·구조 부재·맞추기 기록)의 지문. 도면·사진 주소는 넣지 않는다(각자 올리는 길이 따로 표시) */
    function floorPackSig(pack) {
        var p = pack || {};
        return hashText(stableJson({
            markings: sortedIds(p.markings), ndt: sortedIds(p.ndt), memos: sortedIds(p.memos), sketches: sortedIds(p.sketches),
            guideShapes: sortedIds(p.guideShapes), structMembers: sortedIds(p.structMembers), alignLog: p.alignLog
        }));
    }
    /** 서버 층 묶음의 기억(합치기 전에 만든다 — 합치면서 원본이 바뀔 수 있다). packOnServer에 넘긴다 */
    function floorServerProof(serverPack) {
        if (!serverPack || typeof serverPack !== 'object') return null;
        var d = serverPack.drawing || {};
        return {
            sig: floorPackSig(serverPack),
            buildingId: serverPack.buildingId || '',
            photos: Object.assign({}, (serverPack.photos && serverPack.photos.urlsById) || {}),
            drawing: { rasterUrl: d.rasterUrl || '', pdfUrl: d.pdfUrl || '', tiers: Object.assign({}, d.tiers || {}) }
        };
    }
    /** 이 기기 묶음에 서버에 없는 것이 하나도 없으면 true — 그러면 쓸 필요가 없다 */
    function packOnServer(localPack, proof) {
        if (!localPack || !proof || proof.buildingId !== (localPack.buildingId || '')) return false;
        if (floorPackSig(localPack) !== proof.sig) return false;
        var within = function (mine, theirs) {
            return Object.keys(mine || {}).every(function (k) { return !mine[k] || mine[k] === (theirs || {})[k]; });
        };
        var d = localPack.drawing || {};
        return within((localPack.photos || {}).urlsById, proof.photos)
            && within({ r: d.rasterUrl, p: d.pdfUrl }, { r: proof.drawing.rasterUrl, p: proof.drawing.pdfUrl })
            && within(d.tiers, proof.drawing.tiers);
    }

    /**
     * 층 → 마지막으로 서버와 같았던 내용의 지문(회사별, 기기 저장소). 오래 안 쓴 층부터 버린다 — 버려진 층은 「모름」이 되어 한 번 더 올릴 뿐이다.
     * opts.storage: { getItem, setItem } · opts.storageKey(): 회사별 키 · opts.max
     */
    function createSyncedSigs(opts) {
        var save = function () { try { if (storage) storage.setItem(loaded, JSON.stringify(map)); } catch (_e) { /* 저장 공간 부족 — 이번 실행에서만 기억 */ } };
        var storage = (opts && opts.storage) || null;
        var keyFn = (opts && opts.storageKey) || function () { return 'bsa_floor_synced_sig_v1'; };
        var max = (opts && opts.max) || 300;
        var map = null;
        var loaded = null;
        function load() {
            var k = keyFn();
            if (map && loaded === k) return map;
            loaded = k;
            map = {};
            try {
                var obj = JSON.parse((storage && storage.getItem(k)) || '{}');
                if (obj && typeof obj === 'object' && !Array.isArray(obj)) map = obj;
            } catch (_e) { /* 망가진 기록은 새로 */ }
            return map;
        }
        return {
            get: function (floorKey) { return load()[floorKey] || ''; },
            set: function (floorKey, sig) {
                if (!floorKey || !sig) return;
                load();
                if (map[floorKey] === sig) return;
                delete map[floorKey];
                map[floorKey] = sig;
                var keys = Object.keys(map);
                for (var i = 0; i < keys.length - max; i++) delete map[keys[i]];
                save();
            },
            /** 서버와 다르거나 서버 층이 없어졌다 — 「모름」으로 돌려 다음 저장 때 올리게 한다 */
            drop: function (floorKey) {
                load();
                if (!map[floorKey]) return;
                delete map[floorKey];
                save();
            }
        };
    }

    var api = {
        hashText: hashText,
        floorPackSig: floorPackSig,
        floorServerProof: floorServerProof,
        packOnServer: packOnServer,
        createSyncedSigs: createSyncedSigs,
        classifyFloorSnap: classifyFloorSnap,
        revOf: revOf,
        lostServerIds: lostServerIds,
        splitMissingMarkings: splitMissingMarkings,
        unseenPhotoPairs: unseenPhotoPairs,
        confirmRevBeforeWrite: confirmRevBeforeWrite,
        lostServerBuildings: lostServerBuildings,
        orphanDirtyFloorKeys: orphanDirtyFloorKeys
    };
    if (root) {
        root.BSA = root.BSA || {};
        root.BSA.floorSyncGuard = api;
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
