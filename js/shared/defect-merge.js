/**
 * 결함 통합(여러 마킹 → 번호칸 하나 + 화살표 여러 개) · 통합 해제
 *
 * 2026-09-28. 기존 「화살표 추가 + 번호 부여」 모델을 그대로 쓴다.
 *  - 가장 작은 번호 X의 마킹이 번호칸(그룹 대표). 나머지 마킹은 같은 groupId의 화살표가 되어
 *    번호칸(X 위치)에서 자기 원래 자리(targetX/Y)를 가리킨다.
 *  - 통합된 화살표는 「번호 부여」와 같이 surveyNumbered:true + 결함표 행(surveyExtra)을 하나씩 받는다
 *    → 조사표·한글·PDF·엑셀에 X-1(대표), X-2, X-3 … 행(원래 번호 순).
 *  - 결함 내용·사진은 옮기지 않고 원래 마킹(화살표)에 그대로 둔다. 결함표 행에는 mergeSourceId로
 *    원래 마킹을 가리키게 하고, 보고서 행은 원래 마킹의 내용·사진으로 만든다(사진 저장소는 결함 id 기준이라 옮기면 위험).
 *  - 원래 번호·위치는 mergedFrom에 남겨 두어 「통합 해제」로 되돌린다.
 *  - 다른 마킹 번호는 당기지 않는다(빈 번호는 새 마킹이 먼저 채우고, 「빈 번호 당기기」로 정리 가능).
 */
(function (root) {
    'use strict';

    function mainNoOf(d) {
        const raw = String((d && (d.groupNo || d.no)) || '').replace(/^NO\.?\s*/i, '').replace(/-\d+$/, '').trim();
        const m = raw.match(/(\d+)/);
        return m ? parseInt(m[1], 10) : 0;
    }

    function isMergedArrow(d) {
        return !!(d && !d.surveyExtra && d.mergedFrom && typeof d.mergedFrom === 'object');
    }

    /** 통합으로 생긴 결함표 행 → 원래 마킹(없으면 null) */
    function findMergeSource(list, extra) {
        if (!extra || !extra.surveyExtra || !extra.mergeSourceId) return null;
        return (list || []).find((d) => d && d.id === extra.mergeSourceId && !d.surveyExtra && d.groupId === extra.groupId) || null;
    }

    /** 결함표 행이 연결된(보고서에 자기 행이 따로 나가는) 통합 화살표인가 */
    function hasLinkedMergeRow(list, arrow) {
        if (!isMergedArrow(arrow)) return false;
        return (list || []).some((e) => e && e.surveyExtra && e.mergeSourceId === arrow.id && e.groupId === arrow.groupId);
    }

    /** 선택 id → 마킹 단위(그룹은 하나) */
    function collectMergeUnits(list, selectedIds) {
        const arr = list || [];
        const ids = new Set(Array.from(selectedIds || []).map(String));
        const units = [];
        const seen = new Set();
        arr.forEach((d) => {
            if (!d || !ids.has(String(d.id)) || d.surveyExtra) return;
            const key = d.groupId ? `g:${d.groupId}` : `d:${d.id}`;
            if (seen.has(key)) return;
            seen.add(key);
            const members = d.groupId ? arr.filter((m) => m && m.groupId === d.groupId) : [d];
            const marking = members.filter((m) => !m.surveyExtra);
            units.push({ key, groupId: d.groupId || null, members, marking, main: mainNoOf(d), defect: d });
        });
        return units;
    }

    /**
     * 통합 가능 여부. 대표 = 가장 작은 번호(같으면 먼저 나온 것). 대표는 이미 화살표 여러 개인 그룹이어도 되고,
     * 나머지는 화살표 하나짜리 단독 마킹이어야 한다(여러 화살표 그룹을 쪼개 넣지 않음).
     */
    function planMerge(list, selectedIds) {
        const units = collectMergeUnits(list, selectedIds);
        if (units.length < 2) return { ok: false, reason: '통합하려면 마킹을 2개 이상 선택하세요.' };
        const numbered = units.filter((u) => u.main > 0);
        if (numbered.length !== units.length) return { ok: false, reason: '번호가 없는 마킹은 통합할 수 없습니다.' };
        const sorted = units.slice().sort((a, b) => a.main - b.main);
        const base = sorted[0];
        const others = sorted.slice(1);
        const bad = others.find((u) => u.members.length !== 1);
        if (bad) {
            return { ok: false, reason: `NO.${String(bad.main).padStart(2, '0')} 마킹은 화살표가 여러 개이거나 결함표 행이 있어 다른 마킹에 넣을 수 없습니다. 가장 작은 번호 쪽으로만 합칠 수 있습니다.` };
        }
        const dupMain = others.find((u) => u.main === base.main);
        if (dupMain) return { ok: false, reason: '같은 번호의 마킹끼리는 통합할 수 없습니다.' };
        return { ok: true, base, others, baseMain: base.main };
    }

    function num(v) {
        const n = Number(v);
        return Number.isFinite(n) ? n : undefined;
    }

    /**
     * 통합 실행(list를 바꿈). ops:
     *  - boxOf(baseUnit) → { x, y, groupId, groupNo } : 대표 번호칸 위치·그룹(대표에 그룹을 만들어 줌)
     *  - cloneExtra(src) → 새 결함표 행(surveyExtra, 그룹 번호 N-k는 앱이 매김) — 앱의 「번호 부여」와 같은 함수
     *  - areaAttach(boxX, boxY, d) → { x, y } | null : 영역 마킹 화살표 끝점
     *  - touch(d) : 수정 시각(동기화)
     *  - now() : 시각
     * 반환: { base, arrows:[...], extras:[...] }
     */
    function applyMerge(list, plan, ops) {
        const o = ops || {};
        const now = typeof o.now === 'function' ? o.now() : ((typeof window !== 'undefined' && typeof window.bsaSyncNow === 'function') ? window.bsaSyncNow() : Date.now());
        const box = o.boxOf(plan.base);
        const arrows = [];
        const extras = [];
        plan.others.forEach((u, idx) => {
            const d = u.defect;
            const hadTarget = num(d.targetX) !== undefined && num(d.targetY) !== undefined;
            d.mergedFrom = {
                no: d.no || '',
                groupId: d.groupId || null,
                groupNo: d.groupNo || null,
                surveyNumbered: d.surveyNumbered === undefined ? null : d.surveyNumbered,
                x: num(d.x),
                y: num(d.y),
                targetX: hadTarget ? num(d.targetX) : null,
                targetY: hadTarget ? num(d.targetY) : null,
                order: idx + 1,
                at: now
            };
            const tipX = hadTarget ? num(d.targetX) : num(d.x);
            const tipY = hadTarget ? num(d.targetY) : num(d.y);
            d.groupId = box.groupId;
            d.groupNo = box.groupNo;
            d.no = box.groupNo;
            d.surveyNumbered = true;
            d.groupUpdatedAt = Math.max(now, (Number(d.groupUpdatedAt) || 0) + 1); // 동기화: 소속은 나중에 바꾼 쪽(sync-merge)
            d.x = box.x;
            d.y = box.y;
            d.targetX = tipX;
            d.targetY = tipY;
            if (d.shapeType === 'area' && typeof o.areaAttach === 'function') {
                const at = o.areaAttach(box.x, box.y, d);
                if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) {
                    d.targetX = at.x;
                    d.targetY = at.y;
                }
            }
            if (typeof o.touch === 'function') o.touch(d);
            arrows.push(d);
        });
        arrows.forEach((d) => {
            const extra = o.cloneExtra(d);
            if (extra) {
                extra.mergeSourceId = d.id;
                extras.push(extra);
            }
        });
        return { base: plan.base.defect, arrows, extras };
    }

    /** 선택에 들어 있는 「통합된」 그룹 id들 */
    function mergedGroupIdsInSelection(list, selectedIds) {
        const out = [];
        collectMergeUnits(list, selectedIds).forEach((u) => {
            if (u.groupId && u.marking.some(isMergedArrow) && out.indexOf(u.groupId) === -1) out.push(u.groupId);
        });
        return out;
    }

    function planUnmerge(list, groupId) {
        const arr = list || [];
        const arrows = arr.filter((d) => d && d.groupId === groupId && isMergedArrow(d))
            .sort((a, b) => (a.mergedFrom.order || 0) - (b.mergedFrom.order || 0));
        if (!arrows.length) return { ok: false, reason: '통합된 마킹이 아닙니다.' };
        const pairs = arrows.map((a) => ({
            arrow: a,
            extras: arr.filter((e) => e && e.surveyExtra && e.groupId === groupId && e.mergeSourceId === a.id)
        }));
        // 2026-12-13 [B43] 동기화·재접속 뒤엔 인라인 사진이 비고 id·주소만 남는다 — 전회차 id·주소·사진 주소도 본다
        const has = (v) => Array.isArray(v) && v.filter(Boolean).length > 0;
        const withPhotos = pairs.find((p) => p.extras.some((e) => has(e.photos) || has(e.photoIds) || has(e.photoUrls)
            || has(e.prevRoundPhotos) || has(e.prevRoundPhotoIds) || has(e.prevRoundPhotoUrls)));
        if (withPhotos) {
            return { ok: false, reason: '통합 뒤 결함표 행에 따로 넣은 사진이 있어 통합 해제할 수 없습니다. 그 사진을 먼저 지워 주세요.' };
        }
        return { ok: true, groupId, pairs };
    }

    /** 쓰고 있는 본번호(그룹은 한 번). exclude: 계산에서 뺄 결함 id Set */
    function usedMainNumbers(list, exclude) {
        const used = new Set();
        const seenGroup = new Set();
        (list || []).forEach((d) => {
            if (!d || d.surveyExtra || (exclude && exclude.has(d.id))) return;
            if (d.groupId) {
                if (seenGroup.has(d.groupId)) return;
                seenGroup.add(d.groupId);
            }
            const m = mainNoOf(d);
            if (m > 0) used.add(m);
        });
        return used;
    }

    /**
     * 통합 해제(list를 바꿈). 원래 번호가 비어 있으면 그 번호, 아니면 가장 작은 빈 번호.
     * ops: formatNo(n), removeExtra(extra) : 목록에서 빼고 묘비, touch(d)
     * 반환: [{ id, no }]
     */
    function applyUnmerge(list, plan, ops) {
        const o = ops || {};
        const fmt = typeof o.formatNo === 'function' ? o.formatNo : (n) => `NO.${String(n).padStart(2, '0')}`;
        const now = typeof o.now === 'function' ? o.now() : ((typeof window !== 'undefined' && typeof window.bsaSyncNow === 'function') ? window.bsaSyncNow() : Date.now());
        const exclude = new Set(plan.pairs.map((p) => p.arrow.id));
        const used = usedMainNumbers(list, exclude);
        const out = [];
        plan.pairs.forEach((p) => {
            const a = p.arrow;
            const mf = a.mergedFrom || {};
            p.extras.forEach((e) => { if (typeof o.removeExtra === 'function') o.removeExtra(e); });
            let n = mainNoOf({ no: mf.no });
            if (!(n > 0) || used.has(n)) {
                n = 1;
                while (used.has(n)) n += 1;
            }
            used.add(n);
            a.no = fmt(n);
            delete a.groupId;
            delete a.groupNo;
            if (mf.surveyNumbered === null || mf.surveyNumbered === undefined) delete a.surveyNumbered;
            else a.surveyNumbered = mf.surveyNumbered;
            if (Number.isFinite(mf.x)) a.x = mf.x;
            if (Number.isFinite(mf.y)) a.y = mf.y;
            if (Number.isFinite(mf.targetX) && Number.isFinite(mf.targetY)) {
                a.targetX = mf.targetX;
                a.targetY = mf.targetY;
            } else {
                delete a.targetX;
                delete a.targetY;
            }
            // delete 대신 null: 동기화 병합(Object.assign 옛값+새값)에서 옛 mergedFrom이 되살아나지 않게
            a.mergedFrom = null;
            // 동기화: 서버에 남은 옛 groupId(통합 상태)가 이기지 않게 소속 변경 시각을 찍는다
            a.groupUpdatedAt = Math.max(now, (Number(a.groupUpdatedAt) || 0) + 1);
            if (typeof o.touch === 'function') o.touch(a);
            out.push({ id: a.id, no: a.no });
        });
        return out;
    }

    /**
     * 보고서 행: 통합으로 생긴 결함표 행(X-k)은 원래 마킹의 내용·사진으로 채운다(행 id = 원래 마킹 id).
     * 원래 마킹이 없어졌으면 null(→ 부르는 쪽이 결함표 행 그대로).
     */
    function mergedExtraReportRow(list, extra) {
        const src = findMergeSource(list, extra);
        if (!src) return null;
        return Object.assign({}, src, {
            no: extra.no,
            groupId: extra.groupId,
            groupNo: extra.groupNo,
            surveyExtra: true,
            _mergeExtraId: extra.id,
            _groupMemberIds: [src.id]
        });
    }

    /**
     * 2026-09-28 복구: 고치기 전 판에서 「통합 해제」한 마킹이 동기화로 옛 묶음(groupId)에 되돌아간 경우.
     * 통합 해제만 mergedFrom을 null로 남기므로(다른 곳은 안 씀), mergedFrom === null 인데 남의 묶음에
     * 들어 있고 소속 변경 시각(groupUpdatedAt)이 없으면 되돌아간 것이다 → 다시 풀고 가장 작은 빈 번호.
     * 혼자 남은 대표 묶음도 푼다. 반환: 고친 결함 id 목록.
     */
    function repairStaleRemergedArrows(list, ops) {
        const arr = list || [];
        const o = ops || {};
        const fmt = typeof o.formatNo === 'function' ? o.formatNo : (n) => `NO.${String(n).padStart(2, '0')}`;
        const now = typeof o.now === 'function' ? o.now() : ((typeof window !== 'undefined' && typeof window.bsaSyncNow === 'function') ? window.bsaSyncNow() : Date.now());
        const stale = arr.filter((d) => d && !d.surveyExtra && d.mergedFrom === null
            && d.groupId && d.groupId !== d.id && !(Number(d.groupUpdatedAt) > 0));
        if (!stale.length) return [];
        const staleIds = new Set(stale.map((d) => d.id));
        const used = usedMainNumbers(arr, staleIds);
        const groups = new Set();
        const out = [];
        stale.forEach((d) => {
            groups.add(d.groupId);
            let n = 1;
            while (used.has(n)) n += 1;
            used.add(n);
            delete d.groupId;
            delete d.groupNo;
            delete d.surveyNumbered;
            d.no = fmt(n);
            d.groupUpdatedAt = Math.max(now, (Number(d.groupUpdatedAt) || 0) + 1);
            d.updatedAt = Math.max(Number(d.updatedAt) || 0, now);
            out.push(d.id);
        });
        groups.forEach((gid) => {
            const left = arr.filter((m) => m && m.groupId === gid);
            if (left.length !== 1 || left[0].surveyExtra) return;
            const only = left[0];
            only.no = String(only.groupNo || only.no || '').replace(/-\d+$/, '') || only.no;
            delete only.groupId;
            delete only.groupNo;
            if (only.surveyNumbered === false) delete only.surveyNumbered;
            only.groupUpdatedAt = Math.max(now, (Number(only.groupUpdatedAt) || 0) + 1);
            only.updatedAt = Math.max(Number(only.updatedAt) || 0, now);
            out.push(only.id);
        });
        return out;
    }

    /**
     * 2026-12-17 여러 기기가 오프라인에서 겹치는 마킹을 각자 통합·해제한 뒤 합쳐지면 묶음이 깨졌다
     * (원래 마킹이 다른 묶음으로 간 결함표 행, 대표 없는 묶음, 같은 행 두 개, 갈린 번호). 합친 직후 한 번 정리한다.
     *  - 같은 자료면 어느 기기에서 돌려도 같은 결과(시각을 새로 찍지 않고 +1, 정렬은 번호·id).
     *  - 마킹은 절대 지우지 않는다. 지우는 것은 내용이 없는 중복 「결함표 행」뿐이고, 사진을 따로 넣은 행은 남긴다.
     * ops: formatNo(n), deletedIds(이 층에서 지운 id), removeExtra(extra)
     */
    function reconcileGroups(list, ops) {
        const arr = Array.isArray(list) ? list : [];
        const o = ops || {};
        const fmt = typeof o.formatNo === 'function' ? o.formatNo : (n) => `NO.${String(n).padStart(2, '0')}`;
        const deleted = new Set(o.deletedIds || []);
        const res = { changed: false, removed: [], unmerged: [], collapsed: [] };
        const has = (v) => Array.isArray(v) && v.filter(Boolean).length > 0;
        const ownPhotos = (e) => ['photos', 'photoIds', 'photoUrls', 'prevRoundPhotos', 'prevRoundPhotoIds', 'prevRoundPhotoUrls'].some((k) => has(e[k]));
        const byId = new Map();
        arr.forEach((d) => { if (d && d.id) byId.set(d.id, d); });
        const suffix = (d) => { const m = /-(\d+)$/.exec(String((d && d.no) || '')); return m ? Number(m[1]) : 0; };
        const byIdAsc = (a, b) => (String(a.id) < String(b.id) ? -1 : 1);
        const bump = (d) => { d.groupUpdatedAt = (Number(d.groupUpdatedAt) || 0) + 1; res.changed = true; };
        const drop = new Set();
        // 번호를 바꾸면 번호 시각도 1 올린다(sync-merge getDefectNoUpdatedAt과 같은 규칙) — 안 올리면 서버의 옛 번호가 이겨 되돌아간다
        const noKey = (d) => String(d.no != null ? d.no : '') + (d.noManual ? '*' : '');
        const setNo = (d, n) => {
            if (d.no === n) return;
            const at = d.noAtVal != null && d.noAtVal === noKey(d) ? Number(d.noAt) || 0
                : Math.max(Number(d.contentUpdatedAt) || 0, Number(d.updatedAt) || 0);
            d.no = n;
            d.noAt = at + 1;
            d.noAtVal = noKey(d);
        };

        // 1) 결함표 행: 원래 마킹이 있는 묶음으로 옮기거나(사진이 있을 때) 뺀다, 같은 마킹의 행은 하나만
        const rowOf = new Map();
        const linked = arr.filter((e) => e && e.surveyExtra && e.mergeSourceId)
            .sort((a, b) => (ownPhotos(b) - ownPhotos(a)) || byIdAsc(a, b));
        const inPlace = (e) => { const s = byId.get(e.mergeSourceId); return !!(s && isMergedArrow(s) && s.groupId && s.groupId === e.groupId); };
        linked.filter(inPlace).concat(linked.filter((e) => !inPlace(e))).forEach((e) => {
            const src = byId.get(e.mergeSourceId);
            if (!src && !deleted.has(e.mergeSourceId)) return; // 원래 마킹을 모르면 손대지 않는다
            const ok = !!(src && isMergedArrow(src) && src.groupId);
            if (ok && !rowOf.has(src.id)) {
                rowOf.set(src.id, e);
                if (e.groupId !== src.groupId) { e.groupId = src.groupId; e.groupNo = src.groupNo; bump(e); }
                return;
            }
            if (ownPhotos(e)) return;
            drop.add(e);
        });

        const groupsOf = () => {
            const g = new Map();
            arr.forEach((d) => {
                if (!d || !d.groupId || drop.has(d)) return;
                if (!g.has(d.groupId)) g.set(d.groupId, []);
                g.get(d.groupId).push(d);
            });
            return Array.from(g.entries()).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
        };
        const freeNo = (want, self) => {
            const used = usedMainNumbers(arr.filter((d) => !drop.has(d)), new Set(self));
            let n = want;
            if (!(n > 0) || used.has(n)) { n = 1; while (used.has(n)) n += 1; }
            return n;
        };

        // 2) 대표가 다른 묶음으로 갔거나 풀렸거나 지워진 묶음: 하나 남으면 통합 해제, 여럿이면 가장 작은 원래 번호가 새 대표
        groupsOf().forEach(([, members]) => {
            const marks = members.filter((m) => !m.surveyExtra);
            if (!marks.length || marks.some((m) => !isMergedArrow(m))) return;
            marks.sort((a, b) => (mainNoOf({ no: a.mergedFrom.no }) - mainNoOf({ no: b.mergedFrom.no })) || byIdAsc(a, b));
            const head = marks[0];
            const rows = members.filter((m) => m.surveyExtra && m.mergeSourceId === head.id);
            if (marks.length === 1 && rows.every((e) => !ownPhotos(e)) && members.length === 1 + rows.length) {
                const mf = head.mergedFrom;
                rows.forEach((e) => drop.add(e));
                setNo(head, fmt(freeNo(mainNoOf({ no: mf.no }), [head.id])));
                delete head.groupId;
                delete head.groupNo;
                if (mf.surveyNumbered === null || mf.surveyNumbered === undefined) delete head.surveyNumbered;
                else head.surveyNumbered = mf.surveyNumbered;
                if (Number.isFinite(mf.x)) head.x = mf.x;
                if (Number.isFinite(mf.y)) head.y = mf.y;
                head.positionUpdatedAt = (Number(head.positionUpdatedAt) || 0) + 1; // 안 올리면 같은 시각의 옛 자리가 기기마다 남는다
                head.mergedFrom = null;
                bump(head);
                res.unmerged.push(head.id);
                return;
            }
            const no = fmt(freeNo(mainNoOf({ no: head.mergedFrom.no }), marks.map((m) => m.id)));
            rows.forEach((e) => { if (!ownPhotos(e)) drop.add(e); });
            // 새 대표의 원래 번호칸 자리로 — 옛 대표 자리에 두면 옛 대표 박스와 겹쳐 그려진다
            const at = head.mergedFrom;
            if (at.surveyNumbered === null || at.surveyNumbered === undefined) delete head.surveyNumbered;
            else head.surveyNumbered = at.surveyNumbered;
            if (Number.isFinite(at.x) && Number.isFinite(at.y)) {
                marks.forEach((m) => { m.x = at.x; m.y = at.y; m.positionUpdatedAt = (Number(m.positionUpdatedAt) || 0) + 1; });
            }
            head.mergedFrom = null;
            marks.forEach((m) => { m.groupNo = no; setNo(m, no); bump(m); });
            members.forEach((m) => { if (m.surveyExtra) m.groupNo = no; });
            res.unmerged.push(head.id);
        });

        // 3) 혼자 남은 묶음은 푼다. 이번에 뺀 행이 없어도 통합·해제를 거친 묶음이 10분 넘게 혼자면 푼다
        //    (바로 풀면 다른 기기가 「화살표 추가」 중인 묶음까지 풀린다)
        const idle = (d) => Number(d.groupUpdatedAt) > 0 && Number(o.now) - Math.max(Number(d.groupUpdatedAt), Number(d.updatedAt) || 0) > 600000;
        groupsOf().forEach(([, members]) => {
            if (members.length !== 1 || members[0].surveyExtra || !(drop.size || idle(members[0]))) return;
            const d = members[0];
            setNo(d, String(d.groupNo || d.no || '').replace(/-\d+$/, '') || d.no);
            delete d.groupId;
            delete d.groupNo;
            if (d.surveyNumbered === false) delete d.surveyNumbered;
            bump(d);
            res.collapsed.push(d.id);
        });

        // 4) 통합 묶음 번호: 대표 번호 하나로, 결함표 행은 N-2, N-3 …(겹치지 않게)
        groupsOf().forEach(([, members]) => {
            if (!members.some(isMergedArrow)) return;
            const marks = members.filter((m) => !m.surveyExtra);
            const rep = marks.filter((m) => !isMergedArrow(m)).sort((a, b) => (a.id === a.groupId ? -1 : b.id === b.groupId ? 1 : byIdAsc(a, b)))[0];
            if (!rep) return;
            const no = String(rep.groupNo || rep.no || '').replace(/-\d+$/, '');
            if (!no) return;
            const set = (d, n) => {
                if (d.groupNo === no && d.no === n) return;
                d.groupNo = no;
                setNo(d, n);
                res.changed = true;
            };
            marks.forEach((m) => set(m, no));
            members.filter((m) => m.surveyExtra).sort((a, b) => (suffix(a) - suffix(b)) || byIdAsc(a, b))
                .forEach((e, i) => set(e, `${no}-${i + 2}`));
        });

        if (drop.size) {
            res.changed = true;
            for (let i = arr.length - 1; i >= 0; i--) {
                if (!drop.has(arr[i])) continue;
                const e = arr[i];
                arr.splice(i, 1);
                res.removed.push(e.id);
                if (typeof o.removeExtra === 'function') o.removeExtra(e);
            }
        }
        return res;
    }

    const api = {
        reconcileGroups,
        repairStaleRemergedArrows,
        mainNoOf,
        isMergedArrow,
        findMergeSource,
        hasLinkedMergeRow,
        collectMergeUnits,
        planMerge,
        applyMerge,
        mergedGroupIdsInSelection,
        planUnmerge,
        usedMainNumbers,
        applyUnmerge,
        mergedExtraReportRow
    };
    root.BSA = root.BSA || {};
    root.BSA.shared = root.BSA.shared || {};
    root.BSA.shared.defectMerge = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
