/**
 * 2026-11-04 회사 루트 문서(safety_app/{회사}) 1MB 한도 넘어도 올라가게 — 큰 칸 나눠 쓰기(범용 조각).
 * 건물 정보는 건물마다 문서(js/core/building-docs.js)로 옮기고, 여기 조각은 그 뒤에도 남는 큰 공통 칸(삭제 기록 등)·
 * 건물 하나가 ~900KB를 넘을 때의 대비(나누기·붙이기 함수 재사용)로 쓴다. opts.fields로 나눌 칸을 정한다.
 *
 * 사고: 루트 문서가 1,048,588 B로 한도(1,048,576 B)를 넘어 쓰기가 통째로 거부 → 건물 정보·작성 상태가 못 올라감.
 *
 * 방식(커지면만, 작으면 예전 그대로):
 *  - 커지는 칸(buildings, deletedBuildingIds)을 JSON 하나로 묶어 UTF-8 기준 조각(rootShards/{writeId}_{i})으로 먼저 쓰고,
 *    마지막에 루트 문서에 목차(rootShards: { v, writeId, n, fields, bytes, at, prev })를 쓰면서 루트의 옛 칸은 지운다.
 *    조각 문서는 writeId마다 새로 만들고 고치지 않는다 → 목차가 가리키는 조각은 늘 온전하다(반쯤 쓴 상태를 읽지 않음).
 *  - 한 번 나눠 쓰기 시작하면(서버에 목차가 있으면) 계속 나눠 쓴다(목차·옛 칸이 엇갈리지 않게).
 *  - 읽을 때: 목차가 있으면 조각을 읽어 붙이고, 루트에 남은 옛 칸(구버전 기기가 쓴 것)과 합친다.
 *      buildings: 건물 id로 합침, 둘 다 있으면 metaUpdatedAt 큰 쪽(같으면 조각). 삭제 기록(deletedBuildingIds): 합집합.
 *    → 어느 쪽에도 있던 건물이 빠지지 않는다. 조각을 못 읽으면 이전 목차(prev) → 그래도 안 되면 옛 칸만(엄격 모드면 실패).
 *  - 정리: 새 목차를 쓴 뒤, 그 전전 writeId 조각만 지운다(바로 전 것은 읽는 중인 기기를 위해 남긴다).
 * Firestore를 직접 부르지 않는다: docRef 비슷한 객체와 지우기 표시(deleteSentinel)를 받아 쓴다 — app.js·테스트 공용.
 */
(function (root) {
    'use strict';

    var SHARD_FIELDS = ['buildings', 'deletedBuildingIds'];
    var THRESHOLD_BYTES = 800 * 1024;   // Firestore 크기 셈(숫자 8B 등)과 JSON 차이 여유
    /**
     * 2026-12-03 조각 끄기 기준. 예전엔 한 번 나누면(목차가 있으면) 루트가 작아져도 계속 나눴다 — 건물은 11-04에
     * 건물 문서로 옮겨 조각엔 지운 건물 목록(1KB)만 남았는데도 동기화마다 새 조각을 만들고, 두 기기가 같이 쓰면
     * 정리가 못 따라가 버려진 조각이 254개 쌓였다. 루트가 이보다 작으면 조각을 끄고 칸을 루트에 직접 쓴다.
     * (나누는 기준 THRESHOLD_BYTES와 사이를 두어, 경계에서 켰다 껐다 하지 않게)
     */
    var UNSHARD_BYTES = 400 * 1024;
    var PART_BYTES = 700 * 1024;
    var SUBCOLLECTION = 'rootShards';

    function utf8Bytes(str) {
        var s = String(str), n = 0;
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if (c < 0x80) n += 1;
            else if (c < 0x800) n += 2;
            else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) { n += 4; i++; }
            else n += 3;
        }
        return n;
    }

    function jsonBytes(v) {
        try { return utf8Bytes(JSON.stringify(v === undefined ? null : v)); } catch (_e) { return 0; }
    }

    /** UTF-8 maxBytes 이하 조각들로(서로게이트 쌍은 자르지 않음) */
    function splitUtf8(str, maxBytes) {
        var s = String(str), out = [], start = 0, bytes = 0;
        var max = Math.max(4, maxBytes | 0);
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i), w, len = 1;
            if (c < 0x80) w = 1;
            else if (c < 0x800) w = 2;
            else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) { w = 4; len = 2; }
            else w = 3;
            if (bytes + w > max && i > start) { out.push(s.slice(start, i)); start = i; bytes = 0; }
            bytes += w;
            i += len - 1;
        }
        if (start < s.length || !out.length) out.push(s.slice(start));
        return out;
    }

    function isPlainValue(v) {
        // FieldValue(지우기·서버 시각 등) 같은 표시 객체는 크기 셈·조각에서 뺀다
        if (v === null || typeof v !== 'object') return true;
        if (Array.isArray(v)) return true;
        var p = Object.getPrototypeOf(v);
        return p === Object.prototype || p === null;
    }

    function plainPart(obj, skip) {
        var out = {};
        Object.keys(obj || {}).forEach(function (k) {
            if (skip && skip[k]) return;
            var v = obj[k];
            if (v === undefined || !isPlainValue(v)) return;
            out[k] = v;
        });
        return out;
    }

    function shardDocId(writeId, i) { return String(writeId) + '_' + i; }

    function newWriteId(now, rnd) {
        var t = Number(now) || Date.now();
        var r = Math.floor((typeof rnd === 'function' ? rnd() : Math.random()) * 1e9).toString(36);
        return 'w' + t.toString(36) + r;
    }

    /**
     * 쓰기 계획.
     * opts: { serverRaw(루트 문서 그대로), force, thresholdBytes, partBytes, writeId, now }
     * → { sharded:false, bytes } | { sharded:true, bytes, manifest, parts:[{id, data}], fields, deleteIds:[] }
     */
    function planRootWrite(dataToSync, opts) {
        var o = opts || {};
        var server = o.serverRaw || {};
        var prev = server.rootShards && server.rootShards.writeId ? server.rootShards : null;
        var fieldsList = Array.isArray(o.fields) && o.fields.length ? o.fields : SHARD_FIELDS;
        var shardSkip = {};
        fieldsList.forEach(function (k) { shardSkip[k] = true; });
        // 루트에 남을 다른 칸(서버에 있던 설정 + 이번에 쓰는 일반 칸)까지 더해 루트 크기를 어림
        var mainRest = Object.assign(plainPart(server, Object.assign({ rootShards: true }, shardSkip)), plainPart(dataToSync, shardSkip));
        var shardObj = {};
        var fields = [];
        fieldsList.forEach(function (k) {
            if (dataToSync && Array.isArray(dataToSync[k])) { shardObj[k] = dataToSync[k]; fields.push(k); }
        });
        var bytes = jsonBytes(mainRest) + jsonBytes(shardObj);
        var threshold = o.thresholdBytes || THRESHOLD_BYTES;
        var unshardBelow = o.unshardBytes != null ? Number(o.unshardBytes) : UNSHARD_BYTES;
        // 2026-12-03 목차가 있어도 루트가 작아졌으면 조각을 끈다 — 목차가 다루던 칸이 이번 쓰기에 모두(배열로) 있을 때만
        // (없는 칸이 있으면 루트에 직접 쓸 내용이 없어 조각을 끄면 그 칸이 사라진다)
        if (prev && !o.force && bytes < unshardBelow) {
            var prevFields = Array.isArray(prev.fields) && prev.fields.length ? prev.fields : fieldsList;
            var allHere = prevFields.every(function (k) { return dataToSync && Array.isArray(dataToSync[k]); });
            if (allHere) return { sharded: false, unshard: true, bytes: bytes, fields: prevFields, prev: { writeId: String(prev.writeId), n: Number(prev.n) || 0 } };
        }
        var want = !!o.force || !!prev || bytes > threshold;
        if (!want || !fields.length) return { sharded: false, bytes: bytes };
        var writeId = o.writeId || newWriteId(o.now);
        var json = JSON.stringify(shardObj);
        var chunks = splitUtf8(json, o.partBytes || PART_BYTES);
        var at = Number(o.now) || Date.now();
        var parts = chunks.map(function (p, i) {
            return { id: shardDocId(writeId, i), data: { writeId: writeId, i: i, n: chunks.length, p: p, at: at } };
        });
        var manifest = {
            v: 1, writeId: writeId, n: chunks.length, fields: fields, bytes: utf8Bytes(json), at: at,
            prev: prev ? { writeId: String(prev.writeId), n: Number(prev.n) || 0 } : null
        };
        // 전전 조각만 지운다(바로 전 목차의 조각은 아직 읽는 기기가 있을 수 있음)
        var deleteIds = [];
        if (prev && prev.prev && prev.prev.writeId && String(prev.prev.writeId) !== writeId) {
            for (var i = 0; i < (Number(prev.prev.n) || 0); i++) deleteIds.push(shardDocId(prev.prev.writeId, i));
        }
        return { sharded: true, bytes: bytes, manifest: manifest, parts: parts, fields: fields, deleteIds: deleteIds, shardObj: shardObj };
    }

    /** 조각 문서 데이터 배열 → 원래 객체. 하나라도 빠지거나 writeId가 다르면 null */
    function assembleShards(manifest, docsData) {
        if (!manifest || !manifest.writeId) return null;
        var n = Number(manifest.n) || 0;
        if (!n || !docsData || docsData.length < n) return null;
        var strs = [];
        for (var i = 0; i < n; i++) {
            var d = docsData[i];
            if (!d || String(d.writeId) !== String(manifest.writeId) || Number(d.i) !== i || typeof d.p !== 'string') return null;
            strs.push(d.p);
        }
        try {
            var obj = JSON.parse(strs.join(''));
            return obj && typeof obj === 'object' ? obj : null;
        } catch (_e) { return null; }
    }

    function metaAt(b) {
        var n = Number(b && b.metaUpdatedAt);
        return isFinite(n) ? n : 0;
    }

    /** 루트 옛 칸 + 조각 내용 합치기 — 어느 쪽 건물도 빠지지 않게 */
    function mergeExpanded(raw, shardObj) {
        var out = Object.assign({}, raw || {});
        if (!shardObj) return out;
        var legacyB = Array.isArray(out.buildings) ? out.buildings : [];
        var shardB = Array.isArray(shardObj.buildings) ? shardObj.buildings : null;
        if (shardB) {
            var byId = {}, order = [];
            shardB.forEach(function (b) { if (b && b.id) { if (!byId[b.id]) order.push(b.id); byId[b.id] = b; } });
            legacyB.forEach(function (b) {
                if (!b || !b.id) return;
                if (!byId[b.id]) { byId[b.id] = b; order.push(b.id); return; }
                if (metaAt(b) > metaAt(byId[b.id])) byId[b.id] = b;
            });
            out.buildings = order.map(function (id) { return byId[id]; });
        }
        if (Array.isArray(shardObj.deletedBuildingIds) || Array.isArray(out.deletedBuildingIds)) {
            var seen = {}, del = [];
            (shardObj.deletedBuildingIds || []).concat(Array.isArray(out.deletedBuildingIds) ? out.deletedBuildingIds : [])
                .forEach(function (id) { if (id && !seen[id]) { seen[id] = true; del.push(id); } });
            out.deletedBuildingIds = del;
        }
        return out;
    }

    // ---- Firestore 비슷한 docRef로 쓰고 읽기 ----
    var _cache = {};          // writeId → 붙인 객체(조각은 바뀌지 않아 캐시해도 된다)
    var _cacheOrder = [];
    function cachePut(writeId, obj) {
        if (!writeId || !obj) return;
        if (!_cache[writeId]) _cacheOrder.push(writeId);
        _cache[writeId] = obj;
        while (_cacheOrder.length > 4) delete _cache[_cacheOrder.shift()];
    }
    function cacheClear() { _cache = {}; _cacheOrder = []; }

    async function readManifest(docRef, man, getOpts) {
        if (!man || !man.writeId) return null;
        if (_cache[man.writeId]) return _cache[man.writeId];
        var n = Number(man.n) || 0;
        if (!n) return null;
        var col = docRef.collection(SUBCOLLECTION);
        var snaps = await Promise.all(Array.from({ length: n }, function (_, i) {
            return col.doc(shardDocId(man.writeId, i)).get(getOpts);
        }));
        var obj = assembleShards(man, snaps.map(function (s) { return s && s.exists ? s.data() : null; }));
        if (obj) cachePut(man.writeId, obj);
        return obj;
    }

    /**
     * 2026-11-10 목차가 가리키는 조각이 없을 때: 서버에 남아 있는 조각 묶음(옛 목차·끊긴 쓰기 것)을 모두 읽어
     * 삭제 기록(deletedBuildingIds)을 합집합으로 되찾는다. 삭제 기록은 원래 합집합으로만 합치므로 옛 묶음을 더해도 안전하다.
     * 이전 목차만 쓰면 그 뒤에 다른 기기가 올린 「건물 영구 삭제」 기록이 빠져, 지운 건물을 아직 가진 기기가 되살릴 수 있다.
     * 목록을 못 읽으면(가짜 docRef·오류) null — 부르는 쪽은 예전처럼 이전 목차만으로 이어 간다.
     */
    async function recoverDeletedIdsFromAllShards(docRef, getOpts) {
        var col = docRef && typeof docRef.collection === 'function' ? docRef.collection(SUBCOLLECTION) : null;
        if (!col || typeof col.get !== 'function') return null;
        var qs = await col.get(getOpts);
        var groups = {};
        (qs && qs.docs ? qs.docs : []).forEach(function (d) {
            var v = d && typeof d.data === 'function' ? d.data() : null;
            if (!v || !v.writeId) return;
            (groups[v.writeId] = groups[v.writeId] || []).push(v);
        });
        var seen = {}, ids = [], sets = 0;
        Object.keys(groups).forEach(function (wid) {
            var list = groups[wid].slice().sort(function (a, b) { return Number(a.i) - Number(b.i); });
            var obj = assembleShards({ writeId: wid, n: Number(list[0].n) || list.length }, list);
            if (!obj) return;
            sets++;
            (Array.isArray(obj.deletedBuildingIds) ? obj.deletedBuildingIds : []).forEach(function (id) {
                if (id && !seen[id]) { seen[id] = true; ids.push(id); }
            });
        });
        return { deletedBuildingIds: ids, sets: sets };
    }

    /**
     * 루트 문서 데이터(raw)를 조각까지 붙여 펼친다. 목차가 없으면 raw 그대로.
     * opts.strict: 조각을 못 읽으면 예외(쓰기 전 확인용 — 남의 건물을 모르고 덮어쓰지 않게)
     */
    async function expandRootData(docRef, raw, opts) {
        var o = opts || {};
        var data = raw || {};
        var man = data.rootShards;
        if (!man || !man.writeId || !docRef) return data;
        var obj = null, err = null, prevObj = null;
        try { obj = await readManifest(docRef, man, o.getOpts); } catch (e) { err = e; }
        if (!obj && man.prev && man.prev.writeId) {
            try { prevObj = await readManifest(docRef, man.prev, o.getOpts); } catch (e2) { err = err || e2; }
            if (!o.strict) obj = prevObj;   // 쓰기 전에는 최신 목차만 믿는다
        }
        if (!obj) {
            if (o.strict) {
                // 2026-11-10 서버가 답은 했는데(읽기 오류 없음) 목차가 가리키는 조각이 없는 경우 — 기다려도 생기지 않으므로
                // 예전처럼 실패시키면 회사 전체가 영영 못 올린다(현장 폰 「ROOT_SHARDS_UNREADABLE」 반복). 이전 목차·루트 칸으로
                // 이어 가고, 이번 쓰기가 새 조각·목차를 다시 만든다. 읽기 자체가 실패한 경우(인터넷 등)는 그대로 실패(다음에 다시).
                if (!err) {
                    if (typeof console !== 'undefined') console.warn('[루트 조각] 목차가 가리키는 조각이 서버에 없음 — 이전 목차·루트 칸으로 이어 감', man.writeId);
                    var healed = mergeExpanded(data, prevObj || {});
                    // 남아 있는 다른 조각 묶음에서 삭제 기록을 되찾아 합친다(이전 목차 뒤에 올라온 삭제 기록이 빠지지 않게)
                    var rec = null;
                    try { rec = await recoverDeletedIdsFromAllShards(docRef, o.getOpts); } catch (_e0) { rec = null; }
                    if (rec && rec.deletedBuildingIds.length) healed = mergeExpanded(healed, { deletedBuildingIds: rec.deletedBuildingIds });
                    try { if (typeof o.onDangling === 'function') o.onDangling(man, !!prevObj, rec); } catch (_e) { /* ignore */ }
                    return healed;
                }
                var x = new Error('ROOT_SHARDS_UNREADABLE: 건물 목록 조각을 읽지 못해 이번에는 쓰지 않습니다(다음에 다시)' + (err && err.message ? ' — ' + err.message : ''));
                x.code = 'unavailable';
                throw x;
            }
            if (typeof console !== 'undefined') console.warn('[루트 조각] 읽기 실패 — 루트 문서 칸만 씀', man.writeId, err);
            return data;
        }
        return mergeExpanded(data, obj);
    }

    /**
     * 루트 문서 쓰기(커지면 나눠서). dataToSync는 고쳐서 쓴다.
     * ctx: { deleteSentinel(): FieldValue.delete(), serverRaw, force, now, writeId, thresholdBytes, partBytes, commitRoot }
     * commitRoot(data): 목차를 쓰는 루트 쓰기를 대신 한다(앱은 트랜잭션으로 — 아래 설명). 없으면 docRef.set(merge).
     * → plan
     */
    async function writeRootDoc(docRef, dataToSync, ctx) {
        var c = ctx || {};
        var plan = planRootWrite(dataToSync, c);
        if (plan.unshard) {
            // 조각 끄기: 칸을 루트에 직접 쓰고 목차를 지운다. 서버 조각 내용(펼친 보기)과 합쳐서 — 지운 건물 목록이 빠지지 않게
            var ex = c.expandedServer || null;
            plan.fields.forEach(function (k) {
                if (k === 'deletedBuildingIds' && ex && Array.isArray(ex[k])) {
                    var seen = {}, out = [];
                    dataToSync[k].concat(ex[k]).forEach(function (id) { if (id && !seen[id]) { seen[id] = true; out.push(id); } });
                    dataToSync[k] = out;
                }
            });
            dataToSync.rootShards = c.deleteSentinel();
            if (typeof c.commitRoot === 'function') await c.commitRoot(dataToSync);
            else await docRef.set(dataToSync, { merge: true });
            cacheClear();
            return plan;
        }
        if (plan.sharded) {
            var col = docRef.collection(SUBCOLLECTION);
            for (var i = 0; i < plan.parts.length; i++) {
                await col.doc(plan.parts[i].id).set(plan.parts[i].data);
            }
            plan.fields.forEach(function (k) { dataToSync[k] = c.deleteSentinel(); });
            dataToSync.rootShards = plan.manifest;
            cachePut(plan.manifest.writeId, plan.shardObj);
        }
        // 2026-11-10 목차 쓰기는 「기기 대기열에 남지 않는」 방법으로(앱: 트랜잭션). 보통 set은 인터넷이 끊기면 기기에 남았다가
        // 며칠 뒤 다시 켰을 때 그대로 올라간다 — 그 사이 다른 기기가 두 번 쓰면 이 목차의 조각은 이미 정리돼, 서버 목차가
        // 없는 조각을 가리키게 된다(「목차가 가리키는 조각 없음」의 유력한 원인). 트랜잭션은 그 자리에서 되거나 실패한다.
        if (plan.sharded && typeof c.commitRoot === 'function') await c.commitRoot(dataToSync);
        else await docRef.set(dataToSync, { merge: true });
        if (plan.sharded && plan.deleteIds.length) {
            for (var j = 0; j < plan.deleteIds.length; j++) {
                try { await docRef.collection(SUBCOLLECTION).doc(plan.deleteIds[j]).delete(); } catch (_e) { /* 정리는 다음에 */ }
            }
        }
        return plan;
    }

    /**
     * 2026-12-03 버려진 조각 정리. 조각 묶음은 목차가 가리키는 것(keep) 말고는 다시 읽히지 않는다(조각 없음 복구의
     * 삭제 기록 되찾기도 목차에 합쳐진 뒤엔 필요 없음). 지금 쓰는 중인 다른 기기의 조각을 지우지 않게 olderThanMs 넘은 것만.
     * opts: { keep:[writeId], olderThanMs, now, limit } → { deleted, kept, listed } (목록을 못 읽으면 null)
     */
    async function cleanupStaleShards(docRef, opts) {
        var o = opts || {};
        var col = docRef && typeof docRef.collection === 'function' ? docRef.collection(SUBCOLLECTION) : null;
        if (!col || typeof col.get !== 'function') return null;
        var keep = {};
        (o.keep || []).forEach(function (w) { if (w) keep[String(w)] = true; });
        var now = Number(o.now) || Date.now();
        var older = Number(o.olderThanMs) >= 0 ? Number(o.olderThanMs) : 60 * 60 * 1000;
        var limit = Number(o.limit) > 0 ? Number(o.limit) : 500;
        var qs = await col.get(o.getOpts);
        var docs = qs && qs.docs ? qs.docs : [];
        var res = { deleted: 0, kept: 0, listed: docs.length };
        for (var i = 0; i < docs.length; i++) {
            var d = docs[i];
            var v = d && typeof d.data === 'function' ? d.data() : null;
            var w = v && v.writeId ? String(v.writeId) : '';
            var at = Number(v && v.at) || 0;
            if ((w && keep[w]) || !at || now - at < older || res.deleted >= limit) { res.kept++; continue; }
            try {
                var ref = d.ref && typeof d.ref.delete === 'function' ? d.ref : col.doc(d.id);
                await ref.delete();
                res.deleted++;
            } catch (_e) { res.kept++; }
        }
        return res;
    }

    function isDocTooLargeError(err) {
        var msg = String((err && err.message) || err || '');
        return /exceeds the maximum allowed size|cannot be written because its size|maximum allowed size of 1,?048,?576/i.test(msg);
    }

    var api = {
        SHARD_FIELDS: SHARD_FIELDS, THRESHOLD_BYTES: THRESHOLD_BYTES, UNSHARD_BYTES: UNSHARD_BYTES, PART_BYTES: PART_BYTES, SUBCOLLECTION: SUBCOLLECTION,
        cleanupStaleShards: cleanupStaleShards,
        utf8Bytes: utf8Bytes, jsonBytes: jsonBytes, splitUtf8: splitUtf8, planRootWrite: planRootWrite,
        assembleShards: assembleShards, mergeExpanded: mergeExpanded, expandRootData: expandRootData,
            recoverDeletedIdsFromAllShards: recoverDeletedIdsFromAllShards,
        writeRootDoc: writeRootDoc, isDocTooLargeError: isDocTooLargeError, shardDocId: shardDocId, _cacheClear: cacheClear
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.rootDocShards = api; }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
