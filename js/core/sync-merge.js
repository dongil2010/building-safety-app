/**
 * 다기기 동기화: 결함/NDT 고유코드 병합 + 삭제 묘비(tombstone).
 * DOM·Firebase는 쓰지 않는다. 사진 캐시는 호출 측에서 넘긴다.
 */
(function (root) {
    'use strict';

    // 수정 이력 합치기. 브라우저는 index.html이 edit-history.js를 먼저 싣고,
    // Node 테스트는 require로 가져온다 (로드 순서는 test-edit-history.js가 지킨다).
    var editHistory = (root.BSA && root.BSA.editHistory)
        || (typeof require === 'function' ? require('./edit-history.js') : null);

    var DEFECT_POSITION_FIELDS = [
        'x', 'y', 'targetX', 'targetY', 'mapMarkedAt', 'mapUnregistered',
        'vertices', 'points', 'areaAngle', 'width', 'height', 'rotation',
        'shapeType', 'areaX1', 'areaY1', 'areaX2', 'areaY2', 'areaShape',
        'areaPoints', 'areaDrawings', 'areaFillStyle', 'areaBorderStyle',
        'boxManual' // 박스를 직접 옮김(2026-09-30 박스 자동 정리) — 박스 자리와 함께 따라감
    ];

    /**
     * 묶음(그룹) 소속 칸. 2026-09-28: 「통합 해제」 뒤 다시 통합됨 — 병합이 groupId를 항상 서버 것으로
     * 되살렸다(기기에서 지운 칸은 Object.assign에 안 남음). 묶기·풀기 때 groupUpdatedAt을 찍고,
     * 둘 중 하나라도 찍혀 있으면 나중 쪽의 소속을 통째로 따른다(없는 칸은 지움).
     */
    var DEFECT_GROUP_FIELDS = ['groupId', 'groupNo', 'mergedFrom', 'surveyNumbered'];

    function getDefectGroupUpdatedAt(rec) {
        return Number(rec && rec.groupUpdatedAt) || 0;
    }

    function getRecordUpdatedAt(rec, kind) {
        if (!rec) return 0;
        if (rec.updatedAt) return Number(rec.updatedAt) || 0;
        var id = rec.id || '';
        if (kind === 'pin') {
            var pm = /^pin-(\d+)/.exec(id);
            if (pm) return Number(pm[1]) || 0;
        }
        if (kind === 'ndt') {
            var nm = /^(?:ndt_|ndtg_|ndtp_)(\d+)/.exec(id);
            if (nm) return Number(nm[1]) || 0;
        }
        return 0;
    }

    function getDefectContentUpdatedAt(rec) {
        if (!rec) return 0;
        if (rec.contentUpdatedAt) return Number(rec.contentUpdatedAt) || 0;
        return getRecordUpdatedAt(rec, 'pin');
    }

    /**
     * 2026-12-16 번호(no·직접 준 하위번호 표시) 전용 시각. 예전엔 번호도 updatedAt(아무 칸이나 고친 시각)을 따라, A가 번호를
     * 바꾼 뒤 B가 다른 칸을 고치면 B의 옛 번호가 이겨 번호가 되돌아가거나(맞바꾼 경우) 같은 번호가 둘이 됐다.
     *  - noAtVal: noAt이 맞는 번호 값. 지금 번호와 다르면 = 시각을 안 찍고 바꾼 것 → updatedAt을 번호 시각으로 본다
     *    (번호를 직접 바꾸는 곳이 여러 군데라, 한 곳이 빠져도 되돌아가지 않게 값으로 확인한다).
     *  - 기록이 없는 옛 데이터는 예전 규칙(updatedAt) 그대로.
     */
    function defectNoKey(rec) {
        return String(rec && rec.no != null ? rec.no : '') + (rec && rec.noManual ? '*' : '');
    }

    function getDefectNoUpdatedAt(rec) {
        if (!rec) return 0;
        if (rec.noAtVal != null && rec.noAtVal === defectNoKey(rec)) return Number(rec.noAt) || 0;
        return Math.max(getDefectContentUpdatedAt(rec), Number(rec.updatedAt) || 0);
    }

    /** 지금 번호와 그 시각을 적어 둔다 — 이미 맞으면 그대로 */
    function settleDefectNo(rec) {
        if (!rec || rec.noAtVal === defectNoKey(rec)) return rec;
        rec.noAt = getDefectNoUpdatedAt(rec);
        rec.noAtVal = defectNoKey(rec);
        return rec;
    }

    function getDefectPositionUpdatedAt(rec) {
        if (!rec) return 0;
        return Number(rec.positionUpdatedAt) || 0;
    }

    /**
     * 조사표 가져오기(엑셀/한글) — 번호가 같은 기존 결함에 내용을 채울 때의 규칙.
     *
     * 2026-09-21 사고: 「지하1층 주차장-1」 NO.01~NO.10이 부재·결함 '기타',
     * 원인 '건조수축'으로 한꺼번에 바뀌었다. 가져오기가 번호로 기존 결함을 찾아 내용을
     * 채우는데, **가져온 칸이 비어 있어도 기본값으로 덮어썼기** 때문이다
     * (`componentRaw || '기타'`, `causeRaw || '건조수축'`). 헤더가 안 맞거나 번호만 있는
     * 시트를 불러오면 현장에서 작성한 내용이 통째로 사라진다.
     *
     * 규칙: **가져온 값이 있을 때만 덮어쓴다.** 비어 있으면 기존 내용을 그대로 두고,
     * 기존도 비어 있을 때만 기본값을 쓴다(새로 만드는 행과 같아짐).
     */
    function pickImportedText(incoming, existing, fallback) {
        var inc = incoming == null ? '' : String(incoming).trim();
        if (inc) return inc;
        var cur = existing == null ? '' : String(existing).trim();
        if (cur) return cur;
        return fallback == null ? '' : String(fallback).trim();
    }

    /**
     * 가져온 빈 칸이 기존 내용을 지울 뻔한 횟수.
     * 0이 아니면 헤더 불일치·내용 없는 시트일 수 있어 사용자에게 알린다.
     * pairs: [{ incoming, existing }, …]
     */
    function countKeptExistingOnImport(pairs) {
        var n = 0;
        (pairs || []).forEach(function (p) {
            if (!p) return;
            var inc = p.incoming == null ? '' : String(p.incoming).trim();
            var cur = p.existing == null ? '' : String(p.existing).trim();
            if (!inc && cur) n += 1;
        });
        return n;
    }

    /**
     * 결함 수정 폼 저장 — 사용자가 안 건드린 칸은 저장된 원래 값을 그대로 쓴다.
     *
     * 2026-09-21: 폼은 값 하나만 바꿔도(또는 창을 닫거나 페이지를 떠나도) 모든 칸을 다시
     * 저장한다. 그런데 조사내용·원인은 화면 칩에서 다시 조립되면서 값이 샜다.
     *  - '경사,수직균열' → '수직균열' ('경사'가 칩 목록에 없어 버려짐)
     *  - '철근의 부식·팽창에 의한 …' → '철근의 부식, 팽창에 의한 …' (구분자 바뀜)
     * 둘 다 실제 「지하1층 주차장-1」 값이다. 조립 규칙을 하나씩 고치면 또 다른 값에서 샌다.
     *
     * 규칙: 폼을 열었을 때 화면이 보여준 값(baseline)과 지금 화면 값이 같으면 사용자가
     * 안 바꾼 것이므로 저장값(stored)을 쓴다. 다르면 사용자가 바꾼 것이므로 화면 값을 쓴다.
     * baseline을 모르면(새 핀 등) 화면 값을 쓴다 — 예전 동작 그대로라 안전하다.
     */
    function keepStoredIfUntouched(uiValue, baselineValue, storedValue) {
        if (baselineValue === undefined) return uiValue;
        if (uiValue !== baselineValue) return uiValue;
        return storedValue == null ? uiValue : storedValue;
    }

    /**
     * 지금 돌고 있는 코드가 배포된 최신본과 다른가 — 다르면 클라우드에 쓰면 안 된다.
     *
     * 2026-09-21: 지운 층이 되살아나고, 옛 데이터가 새 데이터를 덮은 사고들은 모두
     * **업데이트 안 된 기기**가 옛 코드로 동기화하면서 생겼다. 고친 코드를 배포해도 그
     * 기기에서 새로고침하기 전까지는 옛 규칙으로 계속 쓴다.
     *
     * running: window.BSA_APP_VERSION (배포 때 prepare-pages.py가 커밋 짧은 해시로 박는다)
     * deployed: web-version.json 내용 ({ sha, short })
     * host: location.hostname
     *
     * **확실할 때만 true.** 오프라인·로컬 개발·값을 모름·형식이 달라 비교 불가 → false.
     * 잘못 막으면 전원의 동기화가 멈추므로, 애매하면 막지 않는 쪽으로 둔다.
     */
    function isOutdatedBuild(running, deployed, host) {
        var h = host == null ? '' : String(host).toLowerCase();
        if (!h || h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return false;
        if (!deployed || typeof deployed !== 'object') return false;
        var short = deployed.short == null ? '' : String(deployed.short).trim().toLowerCase();
        var sha = deployed.sha == null ? '' : String(deployed.sha).trim().toLowerCase();
        if (!short && !sha) return false;
        if (short === 'local' || sha === 'local') return false;
        var run = running == null ? '' : String(running).trim().toLowerCase();
        if (!run) return false;
        var HEX = /^[0-9a-f]{7,40}$/;
        // 둘 다 커밋 해시 모양일 때만 비교한다. 한쪽이 시각 라벨(20260921_111044) 같은
        // 다른 형식이면 배포 경로가 바뀐 것이므로 판단하지 않는다(전원 차단 방지).
        if (!HEX.test(run)) return false;
        if (short && HEX.test(short)) {
            if (run === short) return false;
            if (short.indexOf(run) === 0 || run.indexOf(short) === 0) return false;
        }
        if (sha && HEX.test(sha)) {
            if (sha.indexOf(run) === 0) return false;
        }
        if (!(short && HEX.test(short)) && !(sha && HEX.test(sha))) return false;
        return true;
    }

    function mergeDeletedIdsMaps(serverMap, localMap) {
        var out = Object.assign({}, serverMap || {});
        Object.entries(localMap || {}).forEach(function (entry) {
            var key = entry[0];
            var ids = entry[1];
            var set = new Set([].concat(out[key] || [], ids || []));
            if (set.size > 0) out[key] = Array.from(set);
        });
        return out;
    }

    function mergeDeletedAtMaps(serverMap, localMap) {
        var out = {};
        var keys = new Set([].concat(
            Object.keys(serverMap || {}),
            Object.keys(localMap || {})
        ));
        keys.forEach(function (key) {
            var sm = (serverMap && serverMap[key]) || {};
            var lm = (localMap && localMap[key]) || {};
            var ids = new Set([].concat(Object.keys(sm), Object.keys(lm)));
            var merged = {};
            ids.forEach(function (id) {
                var t = Math.max(Number(sm[id]) || 0, Number(lm[id]) || 0);
                if (t > 0) merged[id] = t;
            });
            if (Object.keys(merged).length) out[key] = merged;
        });
        return out;
    }

    /**
     * 삭제 vs 수정 — 2026-09-30: 삭제한 사람이 **못 본 수정**이 있으면 수정이 이긴다.
     * 묘비 값(deletedAt)은 "지운 시각"이 아니라 tombstoneStampFor로 구한 "지울 때 본 수정 시각"이다.
     * 그보다 나중 수정 시각을 가진 사본 = 지운 사람이 모르는 수정 → 살린다. 비교 규칙은 예전과 같아
     * 옛 기기(지운 시각을 넣는 코드)와도 섞여 돌아간다.
     */
    function recordSurvivesDelete(rec, deletedAt, kind) {
        if (!rec || !rec.id) return false;
        var ts = Number(deletedAt) || 0;
        if (ts <= 0) return false;
        // 2026-12-17 번호 당기기·위치 이동만 한 것은 지운 것을 되살리지 않는다(결함과 같은 규칙)
        if (kind === 'ndt') return getNdtContentUpdatedAt(rec) > ts;
        // 2026-10-21 되살린 결함(오프라인 내용 수정이 삭제를 이김)은 되살린 시각이 묘비보다 나중이면 산다 — 다른 기기의 옛 묘비가 다시 지우지 않게
        if ((Number(rec.revivedAt) || 0) > ts) return true;
        // 아직 안 올라간 **오프라인** 내용 수정(위치만 옮긴 것은 아님) — 지운 쪽이 볼 수 없었던 수정이라 이긴다
        if (hasPendingOfflineContentEdit(rec)) return true;
        return getDefectContentUpdatedAt(rec) > ts;
    }

    /** 오프라인에서 고친 내용이 아직 안 올라갔는가(touchDefectUpdatedAt가 오프라인·서버 닿지 않을 때 찍고, 층을 올리면 지운다) */
    function hasPendingOfflineContentEdit(rec) {
        return !!(rec && (Number(rec.offlineEditAt) || 0) > 0);
    }

    /** 묘비를 이기고 살아난 결함에 되살린 시각을 남긴다(묘비보다 나중) — 서버·다른 기기로 퍼진다 */
    function stampRevived(rec, deletedAt) {
        if (!rec) return rec;
        rec.revivedAt = Math.max(Number(rec.revivedAt) || 0, (Number(deletedAt) || 0) + 1);
        return rec;
    }

    /** 지울 때 묘비에 적을 값 — 이 기기가 본 마지막 수정 시각(0이면 1: 0은 "묘비 시각 없음"으로 읽힌다) */
    function tombstoneStampFor(rec, kind) {
        var t = kind === 'ndt' ? getRecordUpdatedAt(rec, 'ndt') : Math.max(getDefectContentUpdatedAt(rec), Number(rec && rec.revivedAt) || 0);
        return Math.max(1, Number(t) || 0);
    }

    /**
     * 병합에서 묘비를 이기고 살아난 기록. { 층키: [{ id, keptLocal, deletedHere }] }
     * - keptLocal: 이 기기에 사본이 있었다(이 기기의 수정이 살렸다)
     * - deletedHere: 이 기기가 지운 것(다른 사람 수정으로 되살아났다 — 알릴 대상)
     */
    function collectRevived(revived, key, deletedSet, activeIds, localById, localDeletedList) {
        var localDel = new Set(localDeletedList || []);
        var list = [];
        deletedSet.forEach(function (id) {
            if (!activeIds.has(id)) return;
            list.push({ id: id, keptLocal: localById.has(id), deletedHere: localDel.has(id) });
        });
        if (list.length) revived[key] = list;
    }

    function mergePhotoArrays(primaryArr, secondaryArr) {
        var seen = new Set();
        var out = [];
        function add(p) {
            if (!p) return;
            var key = String(p);
            if (seen.has(key)) return;
            seen.add(key);
            out.push(p);
        }
        (primaryArr || []).forEach(add);
        (secondaryArr || []).forEach(add);
        return out;
    }

    function collectPhotoSrcById(ids, photos, urls, photoCache) {
        var map = {};
        if (!Array.isArray(ids) || !ids.length) return map;
        ids.forEach(function (pid, i) {
            if (!pid) return;
            var key = String(pid);
            var cands = [
                Array.isArray(urls) ? urls[i] : null,
                Array.isArray(photos) ? photos[i] : null,
                photoCache && photoCache[pid]
            ];
            for (var c = 0; c < cands.length; c++) {
                if (cands[c]) { map[key] = cands[c]; break; }
            }
        });
        return map;
    }

    function alignPhotoSrcArrayToIds(ids, srcById) {
        if (!Array.isArray(ids) || !ids.length) return [];
        return ids.map(function (pid) {
            return (pid && srcById && srcById[String(pid)]) || null;
        });
    }

    function isLightweightCloudPhotoRef(src) {
        var t = String(src || '').trim();
        if (!t || t.length < 12 || t.length > 4096) return false;
        if (t.indexOf('data:') === 0) return false;
        return /^https?:\/\//i.test(t) || /^gs:\/\//i.test(t);
    }

    /** firebase-storage-assets.js sanitizeStoragePathSegment 와 같은 규칙(사진 파일 이름 비교용) */
    function photoIdStorageStem(pid) {
        var s = String(pid == null ? '' : pid).trim();
        s = s.replace(/^\uD83C\uDFE2\s*/, '');
        s = s.replace(/[\\/]/g, '_').replace(/[#?[\]*]/g, '_').replace(/\s+/g, '_');
        s = s.replace(/\.\.+/g, '.').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
        return s.slice(0, 180);
    }

    /**
     * 2026-12-03 다음 회차 복제 사진: 사진 ID와 다른 사진의 Storage 파일(…/photos/<다른 ID>.jpg)을 가리키는 주소인가.
     * 원본 사진을 못 받았을 때 옛 회차 주소가 새 사진 ID에 그대로 붙어, 옛 회차를 지우면 새 회차 사진이 깨졌다.
     * 주소를 못 읽거나 사진 폴더가 아니면 판단하지 않는다(false).
     */
    function isForeignPhotoStorageRef(url, pid) {
        if (!pid || !isLightweightCloudPhotoRef(url)) return false;
        var t = String(url).trim();
        var at = t.indexOf('/o/');
        if (at < 0) return false;
        var path;
        try {
            path = decodeURIComponent(t.slice(at + 3).split(/[?#]/)[0]);
        } catch (e) {
            return false;
        }
        var parts = path.split('/');
        if (parts.length < 2 || parts[parts.length - 2] !== 'photos') return false;
        var file = parts[parts.length - 1];
        var dot = file.lastIndexOf('.');
        var stem = dot > 0 ? file.slice(0, dot) : file;
        return stem !== String(pid) && stem !== photoIdStorageStem(pid);
    }

    function collectPackedPhotoUrlMap(ids, urls, photos, photoCache) {
        var map = {};
        var n = Math.max(
            Array.isArray(ids) ? ids.length : 0,
            Array.isArray(urls) ? urls.length : 0,
            Array.isArray(photos) ? photos.length : 0
        );
        for (var i = 0; i < n; i++) {
            var pid = ids && ids[i];
            var cands = [
                urls && urls[i],
                photos && photos[i],
                pid && photoCache && photoCache[pid]
            ];
            var picked = '';
            var foreign = '';
            for (var c = 0; c < cands.length; c++) {
                if (isLightweightCloudPhotoRef(cands[c])) {
                    // 다른 사진의 파일 주소는 이 사진 자신의 주소가 없을 때만(복사해 올리기 전까지 보이게)
                    if (isForeignPhotoStorageRef(cands[c], pid)) {
                        if (!foreign) foreign = String(cands[c]).trim();
                        continue;
                    }
                    picked = String(cands[c]).trim();
                    break;
                }
            }
            if (!picked) picked = foreign;
            if (pid && picked) map[String(pid)] = picked;
        }
        return map;
    }

    /**
     * 사진 목록을 어느 쪽에서 통째로 가져올지 정한다. 'server' | 'local' | null(합집합).
     *
     * 2026-09-21: 사진은 서버·기기 photoIds의 **합집합**으로 병합돼, 지운 사진이 되살아났다.
     * 옛 기기뿐 아니라 **같은 기기에서도** — 동기화는 "서버+기기"를 합친 뒤 올리는데,
     * 지운 직후엔 서버에 아직 그 사진이 있기 때문이다.
     *
     * 사진 번호는 사진 고유 번호가 아니라 **자리 번호**(결함id_0, _1, …)라서 가운데를 지우면
     * 뒤 사진이 당겨진다. 그래서 번호별 삭제 기록은 맞지 않는다(다시 추가한 사진이 같은 자리를
     * 써서 막힘). 대신 사용자가 사진을 바꿀 때 photosUpdatedAt을 찍고, 나중에 바꾼 쪽 목록을
     * 통째로 따른다.
     *
     * - 둘 다 찍힘 → 나중 쪽
     * - 한쪽만 찍힘 → 반대쪽이 그 뒤에 따로 바뀐 게 없을 때만 찍힌 쪽. 반대쪽이 더 나중에
     *   바뀌었으면 사진이 추가됐을 수 있어 합집합(사진을 잃는 것보다 되살아나는 게 덜 나쁘다)
     * - 둘 다 없음(옛 데이터) → 합집합(예전 동작)
     */
    /**
     * 건물(회차) 휴지통 상태 병합 — 2026-09-21.
     * 예전엔 복원 표시(_trashRestoredAt)가 복원한 기기에만 있고 서버로 안 올라가서,
     * 휴지통 상태를 들고 있던 다른 기기가 동기화 때 휴지통으로 되돌렸다(→ 30일 뒤 그 기기가
     * 영구 삭제하면 모든 기기에서 사라짐). 복원 시각(trashRestoredAt)을 서버에도 올리고,
     * 휴지통 시각과 복원 시각 중 나중 것을 따른다.
     * 반환: { trashedAt: string|null, trashRestoredAt: string|null }
     */
    function resolveBuildingTrashState(localB, remoteB) {
        function at(v) {
            var t = v ? Date.parse(String(v)) : NaN;
            return isFinite(t) ? t : 0;
        }
        function latest(list) {
            var best = null;
            var bestAt = 0;
            list.forEach(function (v) {
                var t = at(v);
                if (t > bestAt) { bestAt = t; best = String(v); }
            });
            return { value: best, at: bestAt };
        }
        var trash = latest([localB && localB.trashedAt, remoteB && remoteB.trashedAt]);
        var restore = latest([
            localB && localB._trashRestoredAt,
            localB && localB.trashRestoredAt,
            remoteB && remoteB.trashRestoredAt
        ]);
        if (trash.at && trash.at > restore.at) {
            return { trashedAt: trash.value, trashRestoredAt: restore.value };
        }
        return { trashedAt: null, trashRestoredAt: restore.value };
    }

    function pickPhotoListSide(serverRec, localRec) {
        var sp = Number(serverRec && serverRec.photosUpdatedAt) || 0;
        var lp = Number(localRec && localRec.photosUpdatedAt) || 0;
        if (!sp && !lp) return null;
        if (sp && lp) return lp >= sp ? 'local' : 'server';
        if (lp) return getDefectContentUpdatedAt(serverRec) > lp ? null : 'local';
        return getDefectContentUpdatedAt(localRec) > sp ? null : 'server';
    }

    function extractInlinePhotos(defect, kind) {
        if (!defect) return [];
        if (kind === 'prev') {
            return (Array.isArray(defect.prevRoundPhotos) ? defect.prevRoundPhotos : []).filter(Boolean);
        }
        return (Array.isArray(defect.photos) ? defect.photos : []).filter(Boolean);
    }

    // -----------------------------------------------------------------------------------------
    // 칸 단위·사진 ID 단위 병합 (2026-09-29)
    //
    // 두 사람이 오프라인에서 같은 결함을 고치면(A는 비고, B는 폭) 결함 한 건을 통째로 "나중에 고친 쪽"이
    // 이겨서 A의 비고가 사라졌다. 사진도 목록 통째라, A가 지우고 B가 추가하면 한쪽이 사라지거나 지운
    // 사진이 (파일은 이미 지워져) 깨진 채 되살아났다.
    //
    // - fieldAt { 칸: 시각 }: touchDefectUpdatedAt이 직전 값과 비교해 **바뀐 칸만** 찍는다.
    //   contentBaseAt: 칸별 기록을 시작하기 전(또는 무엇이 바뀌었는지 모를 때) 모든 칸의 시각.
    //   칸 시각 = fieldAt[칸] || contentBaseAt || contentUpdatedAt(옛 데이터 → 예전처럼 통째).
    // - photoState { 사진ID: 시각 }: +시각 = 그때 지움, -시각 = 그때 다시 넣음(되돌리기). 사진마다
    //   절댓값이 큰 쪽을 따르고, 기록이 없는 사진은 양쪽 목록을 합친다.
    // -----------------------------------------------------------------------------------------
    var NON_CONTENT_FIELDS = new Set([
        'id', 'no', 'noManual', 'noAt', 'noAtVal', 'groupNo', 'cadNo', 'isCadImported', 'groupId', 'surveyExtra', 'surveyNumbered', 'mergedFrom',
        'updatedAt', 'contentUpdatedAt', 'positionUpdatedAt', 'groupUpdatedAt', 'photosUpdatedAt', 'photoOrderAt',
        'fieldAt', 'contentBaseAt', 'fieldAtThrough', 'photoState', 'prevPhotoState', 'revivedAt', 'offlineEditAt', 'floorMovedAt', 'floorMovedTo',
        'photos', 'photoIds', 'photoUrls', 'prevRoundPhotos', 'prevRoundPhotoIds', 'prevRoundPhotoUrls'
    ].concat(DEFECT_POSITION_FIELDS, DEFECT_GROUP_FIELDS));

    function isDefectContentField(key) {
        return !!key && key.charAt(0) !== '_' && !NON_CONTENT_FIELDS.has(key);
    }

    /** 값 비교용 짧은 해시(기기 메모리에만 둔다 — 서버에 안 올라감) */
    function hashValue(v) {
        var s;
        try { s = JSON.stringify(v === undefined ? null : v); } catch (_e) { s = String(v); }
        var h = 5381;
        for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
        return h.toString(36) + ':' + s.length;
    }

    /** 결함 내용 칸 → 해시. touchDefectUpdatedAt이 직전 것과 비교해 바뀐 칸을 찾는다. */
    function defectContentHashes(rec) {
        var out = {};
        if (!rec) return out;
        Object.keys(rec).forEach(function (k) {
            if (isDefectContentField(k)) out[k] = hashValue(rec[k]);
        });
        return out;
    }

    /** 직전 해시(prev)와 지금 결함을 비교해 바뀐 칸 이름 */
    function changedContentFields(prevHashes, rec) {
        var cur = defectContentHashes(rec);
        var keys = new Set(Object.keys(prevHashes || {}).concat(Object.keys(cur)));
        var out = [];
        keys.forEach(function (k) {
            if ((prevHashes || {})[k] !== cur[k]) out.push(k);
        });
        return { changed: out, hashes: cur };
    }

    function isFieldTracked(rec) {
        return !!(rec && rec.fieldAt && typeof rec.fieldAt === 'object');
    }

    function contentBaseOf(rec) {
        if (rec && rec.contentBaseAt != null && isFinite(Number(rec.contentBaseAt))) return Number(rec.contentBaseAt);
        return getDefectContentUpdatedAt(rec);
    }

    /**
     * fieldAt이 맞는 마지막 내용 시각. 칸 기록을 모르는 기기(18:03 전 코드를 켜 둔 기기)나 되살리기는
     * fieldAt을 그대로 둔 채 contentUpdatedAt만 올린다 — 그 시각이 이보다 나중이면 무엇이 바뀌었는지
     * 모르므로 그 기기 쪽 모든 칸을 그 시각으로 본다(예전 통째 병합과 같다). 안 그러면 나중에 고친
     * 칸이 옛 fieldAt을 달고 져서 되돌아간다(2026-09-29 저녁 "고친 게 옛 값으로 돌아감").
     */
    function fieldTrackedThrough(rec) {
        var t = Number(rec.fieldAtThrough) || 0;
        if (t > 0) return t;
        t = Number(rec.contentBaseAt) || 0;
        var fa = rec.fieldAt || {};
        Object.keys(fa).forEach(function (k) { t = Math.max(t, Number(fa[k]) || 0); });
        return t;
    }

    function fieldTs(rec, key) {
        var fa = rec && rec.fieldAt;
        var t = fa && Number(fa[key]);
        var own = t > 0 ? t : contentBaseOf(rec);
        if (isFieldTracked(rec)) {
            var untracked = getDefectContentUpdatedAt(rec);
            if (untracked > fieldTrackedThrough(rec)) return Math.max(own, untracked);
        }
        return own;
    }

    /** merged(통째 병합 결과)의 내용 칸을 칸별로 다시 고른다. 동점이면 서버. */
    function applyFieldLevelContent(merged, serverRec, localRec) {
        if (!isFieldTracked(serverRec) && !isFieldTracked(localRec)) return;
        var keys = new Set();
        Object.keys(serverRec).concat(Object.keys(localRec)).forEach(function (k) {
            if (isDefectContentField(k)) keys.add(k);
        });
        var base = Math.max(contentBaseOf(serverRec), contentBaseOf(localRec));
        var fieldAt = {};
        keys.forEach(function (k) {
            var ts = fieldTs(serverRec, k);
            var tl = fieldTs(localRec, k);
            var win = tl > ts ? localRec : serverRec;
            var lose = win === localRec ? serverRec : localRec;
            if (win[k] !== undefined) merged[k] = win[k];
            // 2026-12-02 B-5: 이긴 쪽이 그 칸을 **지운 기록**(fieldAt[칸])이 있으면 지운 채로 둔다. 예전엔 반대쪽 옛 값을
            // 되살려서 보수 사진 연결·그리드 위치처럼 지운 칸이 다른 기기와 합치면 다시 생겼다.
            // 칸 기록이 없으면(옛 기기·그 칸을 모르는 기기) 예전처럼 반대쪽 값을 둔다.
            else if (win.fieldAt && Number(win.fieldAt[k]) > 0 && Number(win.fieldAt[k]) >= (win === localRec ? ts : tl)) delete merged[k];
            else if (lose[k] !== undefined) merged[k] = lose[k];
            var t = Math.max(ts, tl);
            if (t > base) fieldAt[k] = t;
        });
        merged.fieldAt = fieldAt;
        merged.contentBaseAt = base;
    }

    function photoStateOf(rec) {
        return (rec && rec.photoState && typeof rec.photoState === 'object') ? rec.photoState : null;
    }

    /** 사진 ID에 박힌 생성 시각(고유 ID 꼬리 u + 36진 시각). 옛 자리 번호면 0. */
    function photoIdCreatedAt(pid) {
        // createDefectPhotoId: 'u' + Date.now().toString(36)(8자리, 2059년까지) + 난수
        var m = /_u([0-9a-z]{8})[0-9a-z]*$/.exec(String(pid || ''));
        if (!m) return 0;
        var t = parseInt(m[1], 36);
        return isFinite(t) ? t : 0;
    }

    /**
     * 사진 ID 단위 병합. 반환: 합친 ID 순서 + 합친 photoState. 한쪽이라도 photoState가 있어야 쓴다.
     * 기록이 없는 사진이 한쪽에만 있으면:
     *   - 사진을 나중에 바꾼 쪽이 photoState를 가진 새 기기면 → 그쪽은 모르는 사진(상대가 새로 넣음) → 살린다
     *   - 아니면(옛 기기가 나중) 예전 규칙: 나중 쪽 목록을 따르되, 그 뒤에 만든 고유 ID 사진은 살린다
     */
    function mergePhotoIdLists(serverRec, localRec) {
        var sIds = Array.isArray(serverRec.photoIds) ? serverRec.photoIds.filter(Boolean) : [];
        var lIds = Array.isArray(localRec.photoIds) ? localRec.photoIds.filter(Boolean) : [];
        var sState = photoStateOf(serverRec) || {};
        var lState = photoStateOf(localRec) || {};
        var sp = Number(serverRec.photosUpdatedAt) || 0;
        var lp = Number(localRec.photosUpdatedAt) || 0;
        var newer = lp > sp ? localRec : serverRec;
        var newerIds = newer === localRec ? lIds : sIds;
        var olderIds = newer === localRec ? sIds : lIds;
        var newerTracked = !!photoStateOf(newer);
        var newerAt = Math.max(sp, lp);

        var state = {};
        Object.keys(sState).concat(Object.keys(lState)).forEach(function (pid) {
            var a = Number(sState[pid]) || 0;
            var b = Number(lState[pid]) || 0;
            state[pid] = Math.abs(b) > Math.abs(a) ? b : a;
        });

        var inNewer = new Set(newerIds);
        var out = [];
        var seen = new Set();
        function keep(pid) {
            if (seen.has(pid)) return;
            var st = state[pid];
            if (st > 0) return;                       // 지운 기록이 더 나중
            if (!st && !inNewer.has(pid)) {
                // 한쪽(옛 쪽)에만 있고 기록 없음
                if (!newerTracked && !(photoIdCreatedAt(pid) > newerAt)) return;
            }
            seen.add(pid);
            out.push(pid);
        }
        newerIds.forEach(keep);
        olderIds.forEach(keep);
        // 2026-10-16 순서(대표 사진)는 따로: 순서를 나중에 바꾼 쪽(photoOrderAt) 순서 → 그쪽이 모르는(상대가 추가한) 사진은 뒤에
        var so = Number(serverRec.photoOrderAt) || 0;
        var lo = Number(localRec.photoOrderAt) || 0;
        if (so || lo) {
            var orderIds = lo > so ? lIds : sIds;
            var kept = new Set(out);
            var re = [];
            var reSeen = new Set();
            orderIds.forEach(function (pid) { if (kept.has(pid) && !reSeen.has(pid)) { reSeen.add(pid); re.push(pid); } });
            out.forEach(function (pid) { if (!reSeen.has(pid)) { reSeen.add(pid); re.push(pid); } });
            out = re;
        }
        return { ids: out, state: state };
    }

    /** 사진 지움 기록 두 개를 합친다 — 사진마다 절댓값(시각)이 큰 쪽. 둘 다 없으면 null. */
    function mergePhotoStateMaps(a, b) {
        var sa = (a && typeof a === 'object') ? a : null;
        var sb = (b && typeof b === 'object') ? b : null;
        if (!sa && !sb) return null;
        var out = {};
        Object.keys(sa || {}).concat(Object.keys(sb || {})).forEach(function (pid) {
            var x = Number(sa && sa[pid]) || 0;
            var y = Number(sb && sb[pid]) || 0;
            out[pid] = Math.abs(y) > Math.abs(x) ? y : x;
        });
        return out;
    }

    function mergeDefectRecord(serverRec, localRec, photoCache) {
        if (!serverRec) return localRec ? Object.assign({}, localRec) : null;
        if (!localRec) return Object.assign({}, serverRec);

        // 시각이 같으면 **서버**를 따른다. 앱에서 고치면 시각이 항상 올라가므로, 같은 시각에 내용이
        // 다른 건 서버에 직접 넣은 복구뿐이다. 2026-09-27 겨자씨 「지하1층 주차장-2」: 9/21 서버 복구가
        // 시각을 안 올렸고, 9/19 껍데기를 든 옛 기기가 동점으로 이겨 9개를 되돌렸다.
        var serverContentTs = getDefectContentUpdatedAt(serverRec);
        var localContentTs = getDefectContentUpdatedAt(localRec);
        var localContentWins = localContentTs > serverContentTs;
        var contentNewer = localContentWins ? localRec : serverRec;
        var contentOlder = localContentWins ? serverRec : localRec;
        var merged = Object.assign({}, contentOlder, contentNewer);
        // 칸별 기록이 있으면 내용 칸은 칸마다 나중 것(2026-09-29). 없으면 위 통째 결과 그대로.
        applyFieldLevelContent(merged, serverRec, localRec);

        var serverPosTs = getDefectPositionUpdatedAt(serverRec);
        var localPosTs = getDefectPositionUpdatedAt(localRec);
        if (serverPosTs > 0 || localPosTs > 0) {
            var posNewer = localPosTs >= serverPosTs ? localRec : serverRec;
            // 2026-12-02 B-5: 위치는 나중에 고친 쪽이 통째로 정한다 — 그쪽에 없는 칸은 지운다(그룹 칸과 같게).
            // 예전엔 없는 칸을 건너뛰어 반대쪽 값이 남았다: 영역 마킹을 점 마킹으로 바꿔도(areaShape·areaPoints 삭제)
            // 다른 기기와 합치면 옛 영역 칸이 살아나 다시 영역이 됐다.
            DEFECT_POSITION_FIELDS.forEach(function (field) {
                if (posNewer[field] !== undefined) merged[field] = posNewer[field];
                else delete merged[field];
            });
        }

        var serverNoTs = Math.max(serverContentTs, Number(serverRec.updatedAt) || 0);
        var localNoTs = Math.max(localContentTs, Number(localRec.updatedAt) || 0);
        // 번호도 동점이면 서버 — 같은 날 창평 B1F에서 옛 기기의 옛 번호가 이겨 번호가 겹쳤다
        var serverNumTs = getDefectNoUpdatedAt(serverRec);
        var localNumTs = getDefectNoUpdatedAt(localRec);
        var mergedNumTs = Math.max(serverNumTs, localNumTs);
        var noSource = localNumTs > serverNumTs ? localRec : serverRec;
        // 번호가 아닌 나머지(캐드 원본 번호·조사표 번호 표시)는 예전처럼 나중에 고친 쪽
        var metaSource = localNoTs > serverNoTs ? localRec : serverRec;
        if (noSource.no != null && noSource.no !== '') merged.no = noSource.no;
        else if (serverRec.no) merged.no = serverRec.no;
        else if (localRec.no) merged.no = localRec.no;
        // 2026-11-11 직접 준 하위번호 표시(noManual)는 번호(no)와 같은 쪽을 따른다(js/shared/defect-sub-no.js)
        if (noSource.noManual) merged.noManual = true;
        else delete merged.noManual;
        if (noSource.groupNo != null && noSource.groupNo !== '') merged.groupNo = noSource.groupNo;
        else if (serverRec.groupNo) merged.groupNo = serverRec.groupNo;
        else if (localRec.groupNo) merged.groupNo = localRec.groupNo;
        if (metaSource.cadNo != null && metaSource.cadNo !== '') merged.cadNo = metaSource.cadNo;
        if (metaSource.isCadImported != null) merged.isCadImported = metaSource.isCadImported;
        if (serverRec.groupId) merged.groupId = serverRec.groupId;
        else if (localRec.groupId) merged.groupId = localRec.groupId;
        if (serverRec.surveyExtra || localRec.surveyExtra) merged.surveyExtra = true;
        if (Object.prototype.hasOwnProperty.call(metaSource, 'surveyNumbered')) {
            merged.surveyNumbered = !!metaSource.surveyNumbered;
        } else if (localRec.surveyNumbered === false || serverRec.surveyNumbered === false) {
            merged.surveyNumbered = false;
        }
        var serverGroupTs = getDefectGroupUpdatedAt(serverRec);
        var localGroupTs = getDefectGroupUpdatedAt(localRec);
        if (serverGroupTs > 0 || localGroupTs > 0) {
            // 동점이면 서버(다른 칸과 같은 규칙)
            var groupSide = localGroupTs > serverGroupTs ? localRec : serverRec;
            DEFECT_GROUP_FIELDS.forEach(function (field) {
                if (groupSide[field] === undefined) delete merged[field];
                else merged[field] = groupSide[field];
            });
            // 소속이 바뀐 경우 번호도 그쪽 것(묶이면 대표 번호, 풀리면 원래 번호)
            if (String(serverRec.groupId || '') !== String(localRec.groupId || '')
                && groupSide.no != null && groupSide.no !== '') {
                merged.no = groupSide.no;
            }
            // 2026-12-16 같은 묶음인데 번호가 갈렸으면 박스 번호(groupNo)도 번호를 정한 쪽 것 — 표와 도면 번호가 어긋나지 않게
            else if (String(serverRec.no || '') !== String(localRec.no || '') && merged.groupId && noSource.groupNo) {
                merged.groupNo = noSource.groupNo;
            }
            merged.groupUpdatedAt = Math.max(serverGroupTs, localGroupTs);
            // 2026-10-16 소속이 갈렸으면 NO.박스 자리(x, y)도 소속을 정한 쪽 것 — 풀린 마킹이 옛 공유 박스 자리에
            // 겹쳐 남거나, 묶인 마킹이 혼자 옛 자리에 남지 않게. 화살표 끝·영역은 위치 시각 규칙 그대로.
            if (String(serverRec.groupId || '') !== String(localRec.groupId || '')) {
                ['x', 'y'].forEach(function (f) { if (groupSide[f] !== undefined) merged[f] = groupSide[f]; });
                // 2026-12-17 묶인 줄 모르고 다른 기기가 나중에 옮긴 자리는 「풀면 돌아갈 자리」로 — 묶음이 풀릴 때 옛 자리로 되돌아가지 않게
                var freeSide = groupSide === localRec ? serverRec : localRec;
                if (!freeSide.groupId && merged.mergedFrom && getDefectPositionUpdatedAt(freeSide) > getDefectPositionUpdatedAt(groupSide)
                    && isFinite(freeSide.x) && isFinite(freeSide.y)) {
                    merged.mergedFrom = Object.assign({}, merged.mergedFrom, { x: freeSide.x, y: freeSide.y });
                }
            }
        }

        var serverPhotoIds = Array.isArray(serverRec.photoIds) ? serverRec.photoIds : [];
        var localPhotoIds = Array.isArray(localRec.photoIds) ? localRec.photoIds : [];
        var idMerged = null;
        if ((photoStateOf(serverRec) || photoStateOf(localRec)) && (serverPhotoIds.length || localPhotoIds.length)) {
            // 사진 ID 단위(2026-09-29) — 고유 ID라 양쪽 이미지·URL을 섞어 써도 된다
            idMerged = mergePhotoIdLists(serverRec, localRec);
            merged.photoState = idMerged.state;
            if (serverRec.photoOrderAt || localRec.photoOrderAt) {
                merged.photoOrderAt = Math.max(Number(serverRec.photoOrderAt) || 0, Number(localRec.photoOrderAt) || 0);
            }
            merged.photosUpdatedAt = Math.max(Number(serverRec.photosUpdatedAt) || 0, Number(localRec.photosUpdatedAt) || 0);
            if (idMerged.ids.length) {
                merged.photoIds = idMerged.ids;
                var idSrc = Object.assign(
                    {},
                    collectPhotoSrcById(serverPhotoIds, serverRec.photos, serverRec.photoUrls, photoCache),
                    collectPhotoSrcById(localPhotoIds, localRec.photos, localRec.photoUrls, photoCache)
                );
                var idPhotos = alignPhotoSrcArrayToIds(idMerged.ids, idSrc);
                if (idPhotos.some(Boolean)) merged.photos = idPhotos;
                else delete merged.photos;
                var idUrlMap = Object.assign(
                    {},
                    collectPackedPhotoUrlMap(serverPhotoIds, serverRec.photoUrls, extractInlinePhotos(serverRec), photoCache),
                    collectPackedPhotoUrlMap(localPhotoIds, localRec.photoUrls, extractInlinePhotos(localRec), photoCache)
                );
                var idUrls = idMerged.ids.map(function (pid) { return idUrlMap[String(pid)] || ''; });
                if (idUrls.some(Boolean)) merged.photoUrls = idUrls;
                else delete merged.photoUrls;
            } else {
                delete merged.photoIds;
                delete merged.photos;
                delete merged.photoUrls;
            }
        }
        var photoSide = idMerged ? null : pickPhotoListSide(serverRec, localRec);
        if (idMerged) {
            // 위에서 처리함
        } else if (photoSide) {
            // 나중에 사진을 바꾼 쪽 목록을 통째로 따른다. 이미지·URL도 **그쪽 것만** 쓴다 —
            // 자리 번호라 반대쪽의 같은 번호는 다른 사진일 수 있다(가운데 삭제로 당겨졌을 때).
            var src = photoSide === 'local' ? localRec : serverRec;
            var srcIds = Array.isArray(src.photoIds) ? src.photoIds.slice() : [];
            merged.photosUpdatedAt = Math.max(
                Number(serverRec.photosUpdatedAt) || 0,
                Number(localRec.photosUpdatedAt) || 0
            );
            if (srcIds.length) {
                merged.photoIds = srcIds;
                var sideSrcById = collectPhotoSrcById(srcIds, src.photos, src.photoUrls, photoCache);
                var sidePhotos = alignPhotoSrcArrayToIds(srcIds, sideSrcById);
                if (sidePhotos.some(Boolean)) merged.photos = sidePhotos;
                else delete merged.photos;
                var sideUrlMap = collectPackedPhotoUrlMap(srcIds, src.photoUrls, extractInlinePhotos(src), photoCache);
                var sideUrls = srcIds.map(function (pid) { return (pid && sideUrlMap[String(pid)]) || ''; });
                if (sideUrls.some(Boolean)) merged.photoUrls = sideUrls;
                else delete merged.photoUrls;
            } else {
                var inline = extractInlinePhotos(src);
                if (inline.length) merged.photos = inline.slice();
                else delete merged.photos;
                delete merged.photoIds;
                delete merged.photoUrls;
            }
        }
        var mergedPhotoIds = (photoSide || idMerged) ? [] : mergePhotoArrays(serverPhotoIds, localPhotoIds);
        if (photoSide || idMerged) {
            // 위에서 처리함
        } else if (mergedPhotoIds.length) {
            merged.photoIds = mergedPhotoIds;
            var srcById = Object.assign(
                {},
                collectPhotoSrcById(serverPhotoIds, serverRec.photos, serverRec.photoUrls, photoCache),
                collectPhotoSrcById(localPhotoIds, localRec.photos, localRec.photoUrls, photoCache)
            );
            var alignedPhotos = alignPhotoSrcArrayToIds(mergedPhotoIds, srcById);
            if (alignedPhotos.some(Boolean)) merged.photos = alignedPhotos;
            else delete merged.photos;
            var packedUrlMap = Object.assign(
                {},
                collectPackedPhotoUrlMap(serverPhotoIds, serverRec.photoUrls, extractInlinePhotos(serverRec), photoCache),
                collectPackedPhotoUrlMap(localPhotoIds, localRec.photoUrls, extractInlinePhotos(localRec), photoCache)
            );
            var packedUrls = mergedPhotoIds.map(function (pid) {
                return (pid && packedUrlMap[String(pid)]) || '';
            });
            if (packedUrls.some(Boolean)) merged.photoUrls = packedUrls;
            else delete merged.photoUrls;
        } else {
            merged.photos = mergePhotoArrays(
                extractInlinePhotos(serverRec),
                extractInlinePhotos(localRec)
            );
            delete merged.photoIds;
            delete merged.photoUrls;
        }

        var serverPrevPhotoIds = Array.isArray(serverRec.prevRoundPhotoIds) ? serverRec.prevRoundPhotoIds : [];
        var localPrevPhotoIds = Array.isArray(localRec.prevRoundPhotoIds) ? localRec.prevRoundPhotoIds : [];
        var mergedPrevPhotoIds = mergePhotoArrays(serverPrevPhotoIds, localPrevPhotoIds);
        // 2026-12-14 [B56] 전차 사진도 ID별 지움 기록(prevPhotoState, +시각 = 지움 / -시각 = 다시 넣음).
        // 예전엔 순수 합집합이라 지운 전차 사진이 다음 동기화 때 (파일은 이미 지워져) 깨진 채 되살아났다.
        var prevStateMerged = mergePhotoStateMaps(serverRec.prevPhotoState, localRec.prevPhotoState);
        if (prevStateMerged) {
            merged.prevPhotoState = prevStateMerged;
            mergedPrevPhotoIds = mergedPrevPhotoIds.filter(function (pid) { return !(Number(prevStateMerged[pid]) > 0); });
        }
        if (mergedPrevPhotoIds.length) {
            merged.prevRoundPhotoIds = mergedPrevPhotoIds;
            var prevSrcById = Object.assign(
                {},
                collectPhotoSrcById(serverPrevPhotoIds, serverRec.prevRoundPhotos, serverRec.prevRoundPhotoUrls, photoCache),
                collectPhotoSrcById(localPrevPhotoIds, localRec.prevRoundPhotos, localRec.prevRoundPhotoUrls, photoCache)
            );
            var alignedPrev = alignPhotoSrcArrayToIds(mergedPrevPhotoIds, prevSrcById);
            if (alignedPrev.some(Boolean)) merged.prevRoundPhotos = alignedPrev;
            else delete merged.prevRoundPhotos;
            var packedPrevMap = Object.assign(
                {},
                collectPackedPhotoUrlMap(serverPrevPhotoIds, serverRec.prevRoundPhotoUrls, extractInlinePhotos(serverRec, 'prev'), photoCache),
                collectPackedPhotoUrlMap(localPrevPhotoIds, localRec.prevRoundPhotoUrls, extractInlinePhotos(localRec, 'prev'), photoCache)
            );
            var packedPrev = mergedPrevPhotoIds.map(function (pid) {
                return (pid && packedPrevMap[String(pid)]) || '';
            });
            if (packedPrev.some(Boolean)) merged.prevRoundPhotoUrls = packedPrev;
            else delete merged.prevRoundPhotoUrls;
        } else {
            merged.prevRoundPhotos = mergePhotoArrays(
                extractInlinePhotos(serverRec, 'prev'),
                extractInlinePhotos(localRec, 'prev')
            );
            delete merged.prevRoundPhotoIds;
            delete merged.prevRoundPhotoUrls;
        }

        // 수정 이력은 **합집합**이다. Object.assign이 덮어쓴 결과를 그대로 두면 오프라인에서
        // 각자 고친 기기 한쪽의 이력이 통째로 날아간다 — 균열 진전 기록이라 복구가 안 된다.
        if (editHistory) {
            var mergedHistory = editHistory.mergeHistories(serverRec.editHistory, localRec.editHistory);
            if (mergedHistory.length) merged.editHistory = mergedHistory;
            else delete merged.editHistory;
        }

        merged.contentUpdatedAt = Math.max(serverContentTs, localContentTs, Number(merged.contentUpdatedAt) || 0);
        if (isFieldTracked(merged)) merged.fieldAtThrough = merged.contentUpdatedAt;
        var rv = Math.max(Number(serverRec.revivedAt) || 0, Number(localRec.revivedAt) || 0);
        if (rv > 0) merged.revivedAt = rv; else delete merged.revivedAt;
        // 오프라인 수정 표시는 이 기기 것만(서버 사본에는 안 실린다)
        if (Number(localRec.offlineEditAt) > 0) merged.offlineEditAt = Number(localRec.offlineEditAt); else delete merged.offlineEditAt;
        // 층 이동 표시는 나중에 옮긴 쪽(settleMovedDefects가 어느 층 것이 맞는지 가릴 때 쓴다)
        var moveSide = (Number(localRec.floorMovedAt) || 0) > (Number(serverRec.floorMovedAt) || 0) ? localRec : serverRec;
        if (Number(moveSide.floorMovedAt) > 0) {
            merged.floorMovedAt = Number(moveSide.floorMovedAt);
            merged.floorMovedTo = moveSide.floorMovedTo;
        }
        merged.positionUpdatedAt = Math.max(serverPosTs, localPosTs, Number(merged.positionUpdatedAt) || 0);
        merged.updatedAt = Math.max(
            getRecordUpdatedAt(serverRec, 'pin'),
            getRecordUpdatedAt(localRec, 'pin'),
            merged.contentUpdatedAt,
            merged.positionUpdatedAt,
            Number(merged.updatedAt) || 0
        );
        merged.noAt = mergedNumTs;
        merged.noAtVal = defectNoKey(merged);
        return merged;
    }

    // ---- 2026-12-16 비파괴 갈래별 병합 ----
    // 예전엔 항목을 통째로 나중 것으로 덮어, A가 측정값을 고치고 B가 메모를 적으면 먼저 고친 쪽이 사라졌다.
    // 갈래: p 위치 / n 번호 / m 메모 / d 나머지(측정값과 계산 결과) + 목록(측점·사진)은 하나씩.
    // 측정값은 칸마다 섞지 않는다 — A의 타격값에 B의 평균·등급이 붙으면 없는 결과가 만들어진다. d는 한 묶음으로 나중 것.
    // brAt { 갈래: [시각, 값 해시] }: 해시가 지금 값과 다르면 시각을 안 찍고 바꾼 것 → updatedAt을 그 갈래 시각으로 본다.
    var NDT_BRANCH_FIELDS = {
        p: ['x', 'y', 'boxX', 'boxY', 'targetX', 'targetY'],
        n: ['no', 'groupNo'],
        m: ['memo']
    };
    var NDT_BRANCHES = ['p', 'n', 'm', 'd'];
    // 목록 칸은 하나씩 합친다 — 같은 측정 구역에 둘이 다른 측점을 넣거나, 같은 항목에 둘이 사진을 넣어도 모두 남게.
    // brAt[칸] { 항목 id: [시각, 값 해시(0 = 지움)] }. 기록에 있던 것이 목록에 없으면 지운 것, 기록에도 없으면 모르는 것(상대가 새로 넣음).
    var NDT_LIST_KEY = {
        points: function (p) { return p && p.id ? String(p.id) : ''; },
        photoIds: function (p) { return typeof p === 'string' ? p : ''; },
        // 균열 게이지·팁 회차별 측정 — 회차·날짜마다 한 줄
        'crackGaugeLog.readings': gaugeReadingKey,
        'crackTipLog.readings': gaugeReadingKey
    };
    function gaugeReadingKey(r) { return r && (r.roundKey || r.date) ? String(r.roundKey || '') + '|' + String(r.date || '') : ''; }
    function getListField(rec, f) {
        var i = f.indexOf('.');
        if (i < 0) return rec ? rec[f] : undefined;
        var o = rec && rec[f.slice(0, i)];
        return o && typeof o === 'object' ? o[f.slice(i + 1)] : undefined;
    }
    function setListField(rec, f, v) {
        var i = f.indexOf('.');
        if (i < 0) { rec[f] = v; return; }
        var k = f.slice(0, i);
        var o = Object.assign({}, rec[k] || {});
        o[f.slice(i + 1)] = v;
        rec[k] = o;
    }
    var NDT_LIST_FIELDS = Object.keys(NDT_LIST_KEY);
    var NDT_FIELD_BRANCH = {};
    Object.keys(NDT_BRANCH_FIELDS).forEach(function (b) {
        NDT_BRANCH_FIELDS[b].forEach(function (k) { NDT_FIELD_BRANCH[k] = b; });
    });
    var NDT_META_FIELDS = new Set(['id', 'updatedAt', 'brAt']);
    // 저장할 때마다 날짜로 다시 계산되는 칸·기기에만 있는 사진 — 이것만 달라진 것은 측정값을 고친 것이 아니다
    var NDT_HASH_SKIP = new Set([
        'strengthAgeDays', 'strengthAlpha', 'carbAgeDays', 'carbRemainMm', 'carbRate', 'carbLifeYears', 'carbRemainingLifeYears',
        'ageDays', 'alpha', 'ro', 'results', 'formulaAvg', 'finalStrength', 'ratio',
        'strengthResults', 'strengthRo', 'strengthFormulaAvg', 'strengthFinal', 'strengthRatio', 'strengthGrade',
        'tiltRatio', 'sectionRatio', 'sectionGrade', 'fpAvg', 'prevPhoto', 'currPhoto', 'hasPrevPhoto', 'hasCurrPhoto', 'inspectorName'
    ]);

    /** 빈 값(없음·null·''·false·빈 목록)은 같은 것으로 — 저장만 다시 눌러도 생기는 빈 칸을 수정으로 세지 않게. 키 순서도 무시 */
    function ndtCanon(v, depth, keepAll) {
        if (v === undefined || v === null || v === '' || v === false) return undefined;
        if (typeof v === 'number') return isFinite(v) ? v : undefined;
        if (Array.isArray(v)) {
            if (!v.length) return undefined;
            return v.map(function (x) { var c = ndtCanon(x, depth + 1, keepAll); return c === undefined ? null : c; });
        }
        if (typeof v === 'object') {
            var out = {};
            var any = false;
            Object.keys(v).sort().forEach(function (k) {
                if (!keepAll && NDT_HASH_SKIP.has(k)) return;
                var c = ndtCanon(v[k], depth + 1, keepAll);
                if (c !== undefined) { out[k] = c; any = true; }
            });
            return any ? out : undefined;
        }
        return v;
    }

    /** 결함 기록 두 개가 같은가 — 비파괴용 「건너뛸 칸」(조사자·비율 등) 없이 전부 견준다 */
    function sameDefectRecord(a, b) {
        return hashValue(ndtCanon(a, 0, true)) === hashValue(ndtCanon(b, 0, true));
    }

    /** 하나씩 합칠 수 있는 목록인가 — id 없는 측점이 섞인 옛 기록은 예전처럼 통째(d 갈래)로 */
    function ndtListMergeable(rec, field) {
        var v = getListField(rec, field);
        if (v === undefined || v === null) return true;
        if (!Array.isArray(v)) return false;
        var seen = new Set();
        return v.every(function (x) {
            var k = NDT_LIST_KEY[field](x);
            if (!k || seen.has(k)) return false;
            seen.add(k);
            return true;
        });
    }

    function ndtBranchOf(key) { return NDT_FIELD_BRANCH[key] || 'd'; }

    /** 목록 항목마다 { 시각, 지움? } — 지금 목록과 기록(brAt)을 견준다 */
    function ndtListStates(rec, field) {
        var out = new Map();
        var base = (rec.brAt && rec.brAt[field]) || {};
        var at = getRecordUpdatedAt(rec, 'ndt');
        var list = getListField(rec, field);
        (Array.isArray(list) ? list : []).forEach(function (item) {
            var k = NDT_LIST_KEY[field](item);
            var h = hashValue(ndtCanon(item, 0));
            var e = base[k];
            out.set(k, { item: item, hash: h, at: (Array.isArray(e) && e[1] === h) ? Number(e[0]) || 0 : at });
        });
        Object.keys(base).forEach(function (k) {
            if (out.has(k)) return;
            var e = base[k];
            out.set(k, { item: null, hash: 0, at: e[1] === 0 ? Number(e[0]) || 0 : at });
        });
        return out;
    }

    function ndtListBase(states) {
        var o = {};
        states.forEach(function (s, k) { o[k] = [s.at, s.hash]; });
        return o;
    }

    function mergeNdtList(serverRec, localRec, field, localNewer) {
        var s = ndtListStates(serverRec, field);
        var l = ndtListStates(localRec, field);
        var states = new Map();
        var first = localNewer ? l : s;
        var second = localNewer ? s : l;
        [first, second].forEach(function (m) {
            m.forEach(function (_v, k) {
                if (states.has(k)) return;
                var a = s.get(k), b = l.get(k);
                states.set(k, !a ? b : !b ? a : (b.at > a.at ? b : a)); // 동점이면 서버
            });
        });
        var items = [];
        states.forEach(function (v) { if (v.hash !== 0) items.push(v.item); });
        return { items: items, base: ndtListBase(states) };
    }

    function ndtBranchHash(rec, branch) {
        var part = {};
        // 강도: 타격값이 있으면 평균 글·등급은 타격값과 재령으로 저절로 계산된 것 — 날짜가 바뀌어 달라진 것을 수정으로 세지 않는다
        var derived = (Array.isArray(rec.strengthReadings) && rec.strengthReadings.length)
            || (Array.isArray(rec.strengthSlots) && rec.strengthSlots.some(function (s) { return s && Array.isArray(s.readings) && s.readings.length; }))
            || (rec.carbDepth !== undefined && rec.carbDepth !== null && rec.carbDepth !== '');
        Object.keys(rec).forEach(function (k) {
            if (NDT_META_FIELDS.has(k) || k.charAt(0) === '_' || ndtBranchOf(k) !== branch) return;
            if (derived && (k === 'avgValue' || k === 'valuesText' || k === 'grade')) return;
            if (NDT_LIST_KEY[k] && ndtListMergeable(rec, k)) return;
            part[k] = rec[k];
            if (k === 'strengthSlots' && Array.isArray(rec[k])) {
                part[k] = rec[k].map(function (s) { var o = Object.assign({}, s); if (Array.isArray(o.readings) && o.readings.length) { delete o.grade; delete o.avg; delete o.finalAvg; } return o; });
            }
            var sub = k + '.readings';
            if (NDT_LIST_KEY[sub] && rec[k] && typeof rec[k] === 'object' && ndtListMergeable(rec, sub)) {
                part[k] = Object.assign({}, rec[k]);
                delete part[k].readings;
            }
        });
        return hashValue(ndtCanon(part, 0));
    }

    /**
     * 입력창 저장을 지금 기록 위에 다시 얹는다. 창을 연 뒤(base) 다른 기기 값이 들어왔으면(cur), 창에서 실제로 바꾼 것만 next에서 가져온다.
     * 예전엔 창을 열 때의 옛 값까지 통째로 저장돼, 메모 한 줄만 적어도 그 사이 받은 남의 측정값·번호가 지워졌다.
     */
    function rebaseNdtForm(base, cur, next) {
        if (!base || !cur || !next) return next;
        var same = function (a, b) { return hashValue(ndtCanon(a, 0)) === hashValue(ndtCanon(b, 0)); };
        var pick = {};
        NDT_BRANCHES.forEach(function (b) { pick[b] = ndtBranchHash(next, b) === ndtBranchHash(base, b) ? cur : next; });
        var out = Object.assign({}, next);
        Object.keys(cur).concat(Object.keys(next)).forEach(function (k) {
            if (NDT_META_FIELDS.has(k)) return;
            var from = pick[ndtBranchOf(k)];
            if (from[k] !== undefined) out[k] = from[k];
            else delete out[k];
        });
        NDT_LIST_FIELDS.forEach(function (f) {
            if (![base, cur, next].every(function (r) { return ndtListMergeable(r, f); })) return;
            var key = NDT_LIST_KEY[f];
            var toMap = function (r) { return new Map((getListField(r, f) || []).map(function (x) { return [key(x), x]; })); };
            var B = toMap(base), C = toMap(cur), N = toMap(next);
            if (!B.size && !C.size && !N.size) return;
            var list = [];
            N.forEach(function (x, k) {
                if (B.has(k) && same(x, B.get(k))) { if (C.has(k)) list.push(C.get(k)); return; } // 창에서 안 건드림 → 지금 값(남이 지웠으면 지움)
                list.push(x);
            });
            C.forEach(function (x, k) { if (!N.has(k) && !B.has(k)) list.push(x); }); // 창을 연 뒤 남이 새로 넣은 것
            setListField(out, f, list);
        });
        out.id = cur.id;
        out.updatedAt = cur.updatedAt;
        if (cur.brAt) out.brAt = cur.brAt; else delete out.brAt;
        return out;
    }

    /** 측정값·메모·측점·사진을 마지막으로 고친 시각. 갈래 기록이 없으면 updatedAt */
    function getNdtContentUpdatedAt(rec) {
        if (!rec || !rec.brAt) return getRecordUpdatedAt(rec, 'ndt');
        var t = Math.max(ndtBranchTs(rec, 'd'), ndtBranchTs(rec, 'm'));
        NDT_LIST_FIELDS.forEach(function (f) {
            if (!ndtListMergeable(rec, f)) return;
            ndtListStates(rec, f).forEach(function (s) { t = Math.max(t, s.at); });
        });
        return t;
    }

    /** 비파괴 기록 두 개의 내용이 같은가(시각·저절로 계산되는 칸은 빼고) */
    function sameNdtContent(a, b) {
        return NDT_BRANCHES.every(function (x) { return ndtBranchHash(a, x) === ndtBranchHash(b, x); })
            && NDT_LIST_FIELDS.every(function (f) { return hashValue(ndtCanon(getListField(a, f), 0)) === hashValue(ndtCanon(getListField(b, f), 0)); });
    }

    function ndtBranchTs(rec, branch) {
        var e = rec && rec.brAt && rec.brAt[branch];
        if (Array.isArray(e) && e[1] === ndtBranchHash(rec, branch)) return Number(e[0]) || 0;
        return getRecordUpdatedAt(rec, 'ndt');
    }

    /** 지금 값 기준으로 갈래 시각을 적어 둔다(읽어 들인 뒤·합친 뒤). 이후 바뀐 갈래만 새 시각이 된다 */
    function settleNdtBranches(rec) {
        if (!rec || !rec.id) return rec;
        var br = {};
        NDT_BRANCHES.forEach(function (b) { br[b] = [ndtBranchTs(rec, b), ndtBranchHash(rec, b)]; });
        NDT_LIST_FIELDS.forEach(function (f) {
            if (!ndtListMergeable(rec, f)) return;
            var st = ndtListStates(rec, f);
            if (st.size) br[f] = ndtListBase(st);
        });
        rec.brAt = br;
        return rec;
    }

    /**
     * 도면 맞추기처럼 사람이 고친 게 아닌 좌표 변환 — 갈래 시각을 유지한다(바뀐 갈래만 bump만큼).
     * 지금 시각을 찍으면 그 전에 다른 기기가 옮긴 것·지운 것을 이겨 버린다.
     */
    function transformNdtKeepingStamps(rec, fn, bump) {
        if (!rec || typeof fn !== 'function') return rec;
        settleNdtBranches(rec);
        var before = rec.brAt;
        fn(rec);
        var br = {};
        NDT_BRANCHES.forEach(function (b) {
            var h = ndtBranchHash(rec, b);
            br[b] = [before[b][0] + (h !== before[b][1] ? (Number(bump) || 0) : 0), h];
        });
        NDT_LIST_FIELDS.forEach(function (f) {
            if (!before[f]) return;
            var o = {};
            Object.keys(before[f]).forEach(function (k) { o[k] = before[f][k].slice(); });
            (getListField(rec, f) || []).forEach(function (item) {
                var e = o[NDT_LIST_KEY[f](item)];
                var h = hashValue(ndtCanon(item, 0));
                if (e && e[1] !== h) { e[0] += Number(bump) || 0; e[1] = h; }
            });
            br[f] = o;
        });
        rec.brAt = br;
        return rec;
    }

    // 비파괴 기록·부동침하 구역. 결함과 같은 이유로 시각이 같으면 서버 (2026-09-27)
    function mergeNdtRecord(serverRec, localRec) {
        var serverTs = getRecordUpdatedAt(serverRec, 'ndt');
        var localTs = getRecordUpdatedAt(localRec, 'ndt');
        var localWins = localTs > serverTs;
        var newer = localWins ? localRec : serverRec;
        var older = localWins ? serverRec : localRec;
        var merged = Object.assign({}, older, newer);
        // 갈래 기록이 없는 것(옛 데이터·메모·가이드 도형 등 이 함수를 같이 쓰는 기록)은 예전처럼 통째로
        if (!serverRec.brAt && !localRec.brAt) return merged;
        var side = {};
        var ts = {};
        NDT_BRANCHES.forEach(function (b) {
            var s = ndtBranchTs(serverRec, b);
            var l = ndtBranchTs(localRec, b);
            side[b] = l > s ? localRec : serverRec;   // 동점이면 서버
            ts[b] = Math.max(s, l);
        });
        Object.keys(merged).forEach(function (k) {
            if (NDT_META_FIELDS.has(k)) return;
            var win = side[ndtBranchOf(k)];
            var lose = win === localRec ? serverRec : localRec;
            if (win[k] !== undefined) merged[k] = win[k];
            else if (lose[k] !== undefined) merged[k] = lose[k];
        });
        var br = {};
        NDT_LIST_FIELDS.forEach(function (f) {
            if (!getListField(serverRec, f) && !getListField(localRec, f)) return;
            if (!ndtListMergeable(serverRec, f) || !ndtListMergeable(localRec, f)) return;
            var r = mergeNdtList(serverRec, localRec, f, localWins);
            setListField(merged, f, r.items);
            br[f] = r.base;
        });
        merged.updatedAt = Math.max(serverTs, localTs);
        NDT_BRANCHES.forEach(function (b) { br[b] = [ts[b], ndtBranchHash(merged, b)]; });
        merged.brAt = br;
        return merged;
    }

    function mergeIdRecordArrays(serverArr, localArr, deletedIds, kind, deletedAtById, photoCache) {
        var deleted = new Set(deletedIds || []);
        var delAt = deletedAtById || {};
        var byId = new Map();
        var localById = new Map((localArr || []).filter(function (r) { return r && r.id; }).map(function (r) {
            return [r.id, r];
        }));
        (serverArr || []).forEach(function (rec) {
            if (!rec || !rec.id) return;
            var localMatch = localById.get(rec.id);
            var at = Number(delAt[rec.id]) || 0;
            if (deleted.has(rec.id)
                && !recordSurvivesDelete(rec, at, kind)
                && !recordSurvivesDelete(localMatch, at, kind)) {
                return;
            }
            if (localMatch) {
                if (kind === 'pin') byId.set(rec.id, mergeDefectRecord(rec, localMatch, photoCache));
                else if (kind === 'ndt') byId.set(rec.id, mergeNdtRecord(rec, localMatch));
                else {
                    byId.set(rec.id,
                        getRecordUpdatedAt(localMatch, kind) >= getRecordUpdatedAt(rec, kind) ? localMatch : rec
                    );
                }
            } else {
                byId.set(rec.id, Object.assign({}, rec));
            }
        });
        (localArr || []).forEach(function (rec) {
            if (!rec || !rec.id || byId.has(rec.id)) return;
            var at = Number(delAt[rec.id]) || 0;
            if (deleted.has(rec.id) && !recordSurvivesDelete(rec, at, kind)) return;
            byId.set(rec.id, Object.assign({}, rec));
        });
        return Array.from(byId.values());
    }

    function mergeDefectsMaps(serverMap, localMap, serverDeleted, localDeleted, serverDeletedAt, localDeletedAt, opts) {
        opts = opts || {};
        var photoCache = opts.photoCache;
        var mergedDeleted = mergeDeletedIdsMaps(serverDeleted, localDeleted);
        var mergedDeletedAt = mergeDeletedAtMaps(serverDeletedAt, localDeletedAt);
        Object.entries(mergedDeleted).forEach(function (entry) {
            var key = entry[0];
            var ids = entry[1];
            if (!mergedDeletedAt[key]) mergedDeletedAt[key] = {};
            (ids || []).forEach(function (id) {
                if (mergedDeletedAt[key][id] == null) mergedDeletedAt[key][id] = 0;
            });
        });
        var keys = new Set([].concat(
            Object.keys(serverMap || {}),
            Object.keys(localMap || {}),
            Object.keys(mergedDeleted || {})
        ));
        var defects = {};
        var revived = {};

        keys.forEach(function (key) {
            var delAt = mergedDeletedAt[key] || {};
            var deletedSet = new Set(mergedDeleted[key] || []);
            var serverArr = (serverMap && serverMap[key]) || [];
            var localArr = (localMap && localMap[key]) || [];
            var serverById = new Map((serverArr || []).filter(function (r) { return r && r.id; }).map(function (r) {
                return [r.id, r];
            }));
            var localById = new Map((localArr || []).filter(function (r) { return r && r.id; }).map(function (r) {
                return [r.id, r];
            }));

            var ordered = [];
            serverArr.forEach(function (sRec) {
                if (!sRec || !sRec.id) return;
                var lRec = localById.get(sRec.id);
                var at = Number(delAt[sRec.id]) || 0;
                if (deletedSet.has(sRec.id)
                    && !recordSurvivesDelete(sRec, at, 'pin')
                    && !recordSurvivesDelete(lRec, at, 'pin')) {
                    return;
                }
                var mergedRec = lRec ? mergeDefectRecord(sRec, lRec, photoCache) : Object.assign({}, sRec);
                if (deletedSet.has(sRec.id) && at > 0 && hasPendingOfflineContentEdit(lRec)) stampRevived(mergedRec, at);
                ordered.push(mergedRec);
            });
            localArr.forEach(function (lRec) {
                if (!lRec || !lRec.id || serverById.has(lRec.id)) return;
                var at = Number(delAt[lRec.id]) || 0;
                if (deletedSet.has(lRec.id) && !recordSurvivesDelete(lRec, at, 'pin')) return;
                var keep = Object.assign({}, lRec);
                if (deletedSet.has(lRec.id) && at > 0 && hasPendingOfflineContentEdit(lRec)) stampRevived(keep, at);
                ordered.push(keep);
            });

            if (typeof opts.renumberFloorDefects === 'function') {
                opts.renumberFloorDefects(ordered, { preserveOrder: true });
            }
            defects[key] = ordered;

            var activeIds = new Set(ordered.map(function (d) { return d.id; }));
            collectRevived(revived, key, deletedSet, activeIds, localById, localDeleted && localDeleted[key]);
            var stillDeleted = [];
            var stillDeletedAt = {};
            deletedSet.forEach(function (id) {
                if (activeIds.has(id)) return;
                stillDeleted.push(id);
                stillDeletedAt[id] = Number(delAt[id]) || 0;
            });
            if (stillDeleted.length > 0) mergedDeleted[key] = stillDeleted;
            else delete mergedDeleted[key];
            if (Object.keys(stillDeletedAt).length > 0) mergedDeletedAt[key] = stillDeletedAt;
            else delete mergedDeletedAt[key];
        });

        return { defects: defects, deletedDefectIds: mergedDeleted, deletedDefectAt: mergedDeletedAt, revived: revived };
    }

    // ---- 2026-12-17 층 이동이 다른 기기의 수정·이동과 겹친 경우 ----
    // 병합은 층마다 따로 해서, 같은 마킹을 A는 2층·B는 3층으로 옮기면 두 층에 다 남고, 옮긴 뒤 원래 층 사본에 들어온
    // 수정은 묘비에 걸려 버려졌다. 옮길 때 찍은 floorMovedAt·floorMovedTo로 한 층만 남기고 내용은 합친다.

    /** 옮긴 층의 기록이 정하는 칸(번호·묶음 소속·원본 번호) — 원래 층 사본의 것을 따르지 않는다 */
    var FLOOR_OWNED_FIELDS = ['no', 'noManual', 'noAt', 'noAtVal', 'groupNo', 'groupId', 'mergedFrom', 'surveyNumbered', 'groupUpdatedAt',
        'surveyExtra', 'mergeSourceId', 'cadNo', 'isCadImported', 'floorMovedAt', 'floorMovedTo'];

    /** keep(옮긴 층)에 stray(다른 층 사본)의 나중 수정을 합친 새 기록. relabel(rec): 상세위치의 층 이름을 keep 층으로 */
    function absorbMovedCopy(keep, stray, photoCache, relabel) {
        var merged = mergeDefectRecord(keep, stray, photoCache);
        function take(fields) {
            fields.forEach(function (f) { if (keep[f] === undefined) delete merged[f]; else merged[f] = keep[f]; });
        }
        take(FLOOR_OWNED_FIELDS);
        // 옮긴 뒤 새 층 도면에 맞춰 자리를 잡았으면 그 자리. 아니면 나중에 옮긴 자리
        var keepPos = getDefectPositionUpdatedAt(keep);
        var movedAt = Number(keep.floorMovedAt) || 0;
        if ((movedAt > 0 && keepPos > movedAt + 1000) || keepPos >= getDefectPositionUpdatedAt(stray)) take(DEFECT_POSITION_FIELDS.concat(['positionUpdatedAt']));
        else if (keep.groupId) {
            // 묶인 마킹의 번호칸은 묶음이 같이 쓴다 — 혼자 떨어져 나가지 않게 두고, 옮긴 자리는 풀 때 쓴다
            take(['x', 'y']);
            if (merged.mergedFrom && !stray.groupId && isFinite(stray.x) && isFinite(stray.y)) {
                merged.mergedFrom = Object.assign({}, merged.mergedFrom, { x: stray.x, y: stray.y });
            }
        }
        var off = Math.max(Number(keep.offlineEditAt) || 0, Number(stray.offlineEditAt) || 0);
        if (off > 0) merged.offlineEditAt = off; else delete merged.offlineEditAt;
        if (relabel && merged.location && merged.location !== keep.location) relabel(merged);
        return merged;
    }

    /**
     * 삭제에 걸려 이 기기에서 빠졌던 사본(buried)이 남의 수정으로 되살아난 마킹(live)보다 나중에 고친 것이 있으면 합친 새 기록, 없으면 null.
     * 예: C가 옮김 → E가 지움(C에서도 빠짐) → D의 수정으로 되살아남 → C가 옮긴 자리가 사라지고 옛 자리로 나타났다.
     */
    function restoreBuriedEdits(live, buried, relabel) {
        if (!live || !buried || live.id !== buried.id) return null;
        var merged = absorbMovedCopy(live, buried, null, relabel);
        BURIED_PHOTO_FIELDS.forEach(function (f) { if (live[f] === undefined) delete merged[f]; else merged[f] = live[f]; });
        if (live.offlineEditAt === undefined) delete merged.offlineEditAt;
        return sameDefectRecord(merged, live) ? null : merged;
    }
    var BURIED_PHOTO_FIELDS = ['photos', 'photoIds', 'photoUrls', 'prevRoundPhotos', 'prevRoundPhotoIds', 'prevRoundPhotoUrls',
        'photoState', 'prevPhotoState', 'photosUpdatedAt', 'photoOrderAt'];
    /** 보관용 사본 — 사진은 뺀다(사진은 되살아난 쪽 것을 쓴다) */
    function buriedCopyOf(rec) {
        var c = Object.assign({}, rec);
        BURIED_PHOTO_FIELDS.concat(['offlineEditAt']).forEach(function (f) { delete c[f]; });
        Object.keys(c).forEach(function (k) { if (k.charAt(0) === '_') delete c[k]; });
        return c;
    }

    /** 층마다 남기는 「다른 층으로 옮겨 나감」 기록 { 마킹 id: { to, at } } 합치기 — 나중에 옮긴 것이 남고, 최근 500개까지 */
    function mergeMovedOut(a, b) {
        var out = {};
        [a, b].forEach(function (m) {
            Object.keys(m || {}).forEach(function (id) {
                var e = m[id];
                if (!e || !e.to || !(Number(e.at) > 0)) return;
                var cur = out[id];
                if (!cur || Number(e.at) > cur.at || (Number(e.at) === cur.at && String(e.to) > cur.to)) out[id] = { to: String(e.to), at: Number(e.at) };
            });
        });
        var ids = Object.keys(out);
        if (ids.length > 500) {
            ids.sort(function (x, y) { return out[y].at - out[x].at || (x < y ? -1 : 1); }).slice(500).forEach(function (id) { delete out[id]; });
        }
        return out;
    }

    function movedHere(rec, code) {
        return rec && String(rec.floorMovedTo || '') === code ? (Number(rec.floorMovedAt) || 0) : 0;
    }

    /**
     * 한 건물 안에서 같은 마킹이 여러 층에 있으면 마지막에 옮긴 층 하나만 남긴다(옮긴 표시가 없는 옛 중복은 손대지 않음).
     * incoming: 방금 합친 층(floorCode)의 원본들(서버 사본·합치기 전 이 기기 사본) — 묘비에 걸려 빠진 수정도 옮긴 층에 합친다.
     * opts.remove(key, rec): 빠진 층에 묘비를 남긴다. opts.relabel(rec, fromCode, toCode).
     * defects의 층 배열을 새 배열로 바꾼다. 반환 { changedKeys, removed: [{ id, from, to }] }
     */
    function settleMovedDefects(defects, prefix, floorCode, incoming, opts) {
        opts = opts || {};
        var holders = new Map();
        Object.keys(defects || {}).forEach(function (key) {
            if (key.indexOf(prefix) !== 0) return;
            var code = key.slice(prefix.length);
            (defects[key] || []).forEach(function (rec) {
                if (!rec || !rec.id) return;
                if (!holders.has(rec.id)) holders.set(rec.id, []);
                holders.get(rec.id).push({ key: key, code: code, rec: rec });
            });
        });
        var strays = new Map();
        (incoming || []).forEach(function (rec) {
            if (!rec || !rec.id) return;
            if (!strays.has(rec.id)) strays.set(rec.id, []);
            strays.get(rec.id).push({ code: floorCode, rec: rec });
        });
        var changed = new Set();
        var removed = [];
        holders.forEach(function (list, id) {
            if (list.length < 2 && !strays.has(id)) return;
            var win = null;
            list.forEach(function (h) {
                var at = movedHere(h.rec, h.code);
                if (!at) return;
                var best = win ? movedHere(win.rec, win.code) : 0;
                if (at > best || (at === best && h.code > win.code)) win = h;
            });
            if (!win) return;
            var others = list.filter(function (h) { return h !== win; });
            if (win.code !== floorCode) others = others.concat(strays.get(id) || []);
            if (!others.length) return;
            var merged = win.rec;
            others.forEach(function (o) {
                merged = absorbMovedCopy(merged, o.rec, opts.photoCache, opts.relabel && function (r) { opts.relabel(r, o.code, win.code); });
            });
            if (!sameDefectRecord(merged, win.rec)) {
                defects[win.key] = defects[win.key].map(function (r) { return r === win.rec ? merged : r; });
                changed.add(win.key);
            }
            others.forEach(function (o) {
                if (!o.key) return;
                defects[o.key] = defects[o.key].filter(function (r) { return r !== o.rec; });
                changed.add(o.key);
                removed.push({ id: id, from: o.code, to: win.code });
                if (opts.remove) opts.remove(o.key, o.rec, win.code, movedHere(win.rec, win.code));
            });
        });
        return { changedKeys: Array.from(changed), removed: removed };
    }

    function mergeNdtDataMaps(serverMap, localMap, serverDeleted, localDeleted, serverDeletedAt, localDeletedAt) {
        var mergedDeleted = mergeDeletedIdsMaps(serverDeleted, localDeleted);
        var mergedDeletedAt = mergeDeletedAtMaps(serverDeletedAt, localDeletedAt);
        Object.entries(mergedDeleted).forEach(function (entry) {
            var key = entry[0];
            var ids = entry[1];
            if (!mergedDeletedAt[key]) mergedDeletedAt[key] = {};
            (ids || []).forEach(function (id) {
                if (mergedDeletedAt[key][id] == null) mergedDeletedAt[key][id] = 0;
            });
        });
        var keys = new Set([].concat(
            Object.keys(serverMap || {}),
            Object.keys(localMap || {}),
            Object.keys(mergedDeleted || {})
        ));
        var ndtData = {};
        var revived = {};
        keys.forEach(function (key) {
            ndtData[key] = mergeIdRecordArrays(
                serverMap && serverMap[key],
                localMap && localMap[key],
                mergedDeleted[key],
                'ndt',
                mergedDeletedAt[key]
            );
            var activeIds = new Set((ndtData[key] || []).map(function (d) { return d && d.id; }).filter(Boolean));
            var localById = new Map(((localMap && localMap[key]) || []).filter(function (r) { return r && r.id; })
                .map(function (r) { return [r.id, r]; }));
            collectRevived(revived, key, new Set(mergedDeleted[key] || []), activeIds, localById,
                localDeleted && localDeleted[key]);
            var stillDeleted = (mergedDeleted[key] || []).filter(function (id) { return !activeIds.has(id); });
            if (stillDeleted.length) {
                mergedDeleted[key] = stillDeleted;
                var stillAt = {};
                stillDeleted.forEach(function (id) {
                    stillAt[id] = Number(mergedDeletedAt[key] && mergedDeletedAt[key][id]) || 0;
                });
                mergedDeletedAt[key] = stillAt;
            } else {
                delete mergedDeleted[key];
                delete mergedDeletedAt[key];
            }
        });
        return { ndtData: ndtData, deletedNdtIds: mergedDeleted, deletedNdtAt: mergedDeletedAt, revived: revived };
    }

    var api = {
        getRecordUpdatedAt: getRecordUpdatedAt,
        getDefectContentUpdatedAt: getDefectContentUpdatedAt,
        getDefectPositionUpdatedAt: getDefectPositionUpdatedAt,
        getDefectGroupUpdatedAt: getDefectGroupUpdatedAt,
        DEFECT_POSITION_FIELDS: DEFECT_POSITION_FIELDS,
        mergeDeletedIdsMaps: mergeDeletedIdsMaps,
        mergeDeletedAtMaps: mergeDeletedAtMaps,
        pickImportedText: pickImportedText,
        keepStoredIfUntouched: keepStoredIfUntouched,
        pickPhotoListSide: pickPhotoListSide,
        isDefectContentField: isDefectContentField,
        defectContentHashes: defectContentHashes,
        changedContentFields: changedContentFields,
        applyFieldLevelContent: applyFieldLevelContent,
        mergePhotoIdLists: mergePhotoIdLists,
        photoIdCreatedAt: photoIdCreatedAt,
        resolveBuildingTrashState: resolveBuildingTrashState,
        isOutdatedBuild: isOutdatedBuild,
        countKeptExistingOnImport: countKeptExistingOnImport,
        recordSurvivesDelete: recordSurvivesDelete,
        hasPendingOfflineContentEdit: hasPendingOfflineContentEdit,
        stampRevived: stampRevived,
        tombstoneStampFor: tombstoneStampFor,
        mergePhotoArrays: mergePhotoArrays,
        collectPhotoSrcById: collectPhotoSrcById,
        alignPhotoSrcArrayToIds: alignPhotoSrcArrayToIds,
        isLightweightCloudPhotoRef: isLightweightCloudPhotoRef,
        collectPackedPhotoUrlMap: collectPackedPhotoUrlMap,
        isForeignPhotoStorageRef: isForeignPhotoStorageRef,
        extractInlinePhotos: extractInlinePhotos,
        mergeDefectRecord: mergeDefectRecord,
        mergeNdtRecord: mergeNdtRecord,
        getDefectNoUpdatedAt: getDefectNoUpdatedAt,
        settleDefectNo: settleDefectNo,
        settleNdtBranches: settleNdtBranches,
        rebaseNdtForm: rebaseNdtForm,
        sameNdtContent: sameNdtContent,
        transformNdtKeepingStamps: transformNdtKeepingStamps,
        mergeIdRecordArrays: mergeIdRecordArrays,
        mergeDefectsMaps: mergeDefectsMaps,
        settleMovedDefects: settleMovedDefects,
        restoreBuriedEdits: restoreBuriedEdits,
        buriedCopyOf: buriedCopyOf,
        mergeMovedOut: mergeMovedOut,
        mergeNdtDataMaps: mergeNdtDataMaps
    };

    root.BSA = root.BSA || {};
    root.BSA.syncMerge = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
