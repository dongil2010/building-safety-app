/**
 * 도면 행·열(통심) 선 — 순수 계산 모듈 (DOM 없음)
 *
 * 2026-09-28 실험(exp/grid-lines). 도면(층)마다 열(X)·행(Y) 선을 두고, 마킹 점이 어느 칸에 있는지
 * 「X1~X2/Y1~Y2」처럼 위치 글자를 만든다(열/행 사이는 「/」, 공백 없음).
 *
 * - 좌표: 선 꼭짓점은 **이미지 좌표**(결함 x/y와 같은 좌표계, 회전 전)로 저장한다.
 *   번호 순서(왼→오른, 위→아래)는 도면을 **화면에 보이는 회전** 기준으로 매긴다.
 * - 번호는 **먼저 그은 선이 작은 번호**(그룹마다 seq = 그은 순서). 옮기거나 돌려도 번호는 그대로,
 *   선을 지우면 뒤 번호가 하나씩 당겨진다(빈 번호 없음). 「위치 순서로 다시 매기기」로 한 번에 왼→오른/위→아래 순서로.
 *   위치 찾기(이웃 선)는 여전히 공간 기준이고, 범위는 작은 번호~큰 번호로 쓴다(X3·X1 이웃 → X1~X3).
 * - 빈 번호 건너뛰기·번호 직접 지정(2026-11-02): 그룹의 skip(건너뛸 번호 목록 — 자동 번호가 이 값을 건너뜀: skip [3] → 1,2,4,5)과
 *   선의 num(그 선의 번호를 직접 지정 — 자동 번호 대신 머리글+num). 둘 다 없으면 예전과 똑같다(데이터·지문 동일).
 *   번호 순서(범위 ~ 방향, 이웃)는 계속 그은 순서(seq) 기준이라 num을 줘도 이웃·범위 판단은 안 바뀐다.
 * - 선은 꼭짓점 2개 이상인 꺾은선. 각도 자유(꺾인 열·날개동). 같은 축에 그룹을 여러 개 둘 수 있다
 *   (그룹마다 머리글·시작 번호·방향·기본 폭).
 * - 폭(band): 선에서 수직 거리 ≤ 폭/2 안이면 그 선 하나(X2), 아니면 이웃 두 선 사이(X1~X2).
 * - 바깥: 맨 끝 선 밖이면 바깥 쪽을 비운 범위 — 번호가 작은 쪽 끝이면 「~X1」, 큰 쪽 끝이면 「X7~」
 *   (범위를 작은 번호~큰 번호로 쓰는 것과 같은 방향. 끝 선과 안쪽 이웃 선의 번호를 비교, 선이 하나면 왼쪽/위 바깥 「~X1」, 오른쪽/아래 「X1~」).
 * - 슬래브·보(B)·철골보(B)·빔도 보통 폭 규칙(폭 안이면 X2) — 2026-09-28 「늘 범위」 규칙은 없앰.
 * - 거더(보(G)·철골보(G)·거더·철골거더·큰보): 먼저 보통 폭 규칙. 한 축이라도 폭 안이면 보통 규칙 그대로.
 *   어느 축의 폭에도 안 들면 선 하나에 붙인다: 가장 가까운 열 선과 행 선까지 거리를 재서
 *   더 가까운 축은 선 이름 하나, 다른 축은 늘 범위(X2/Y1~Y2, X1~X3/Y3). 같으면 열(X) 우선.
 *   (영역은 영역 전체가 한 선의 폭 안에 들어야 「폭 안」)
 *   영역 거더는 긴 쪽 방향(가로로 길면 행 선 위 → Y 하나, 세로로 길면 X 하나, 1.5배 이상일 때), 아니면 가운데 점 기준.
 * - G/B 안 정한 그냥 「보」·「철골보」, 접합부, 그 밖의 부재는 보통 규칙(폭 안이면 X2).
 * - 구역(zones, 2026-09-28): 한 도면에 여러 층이 그려진 경우 사각형 구역마다 따로 번호를 매긴다.
 *   그룹은 zoneId로 한 구역에 속하고(없으면 「구역 밖」 그룹), 마킹 위치는 마킹 점들의 가운데가 든 구역의 그룹만으로 계산한다
 *   (구역이 겹치면 작은 구역 우선, 어느 구역에도 없으면 구역 밖 그룹). 구역이 없는 도면은 예전과 똑같다.
 *   구역 floorLabel(층 이름)은 저장만 — 위치/층 글자는 아직 안 바꿈.
 */
(function (root) {
    'use strict';

    const AXES = ['col', 'row'];
    /** 열 축과 행 축 사이 구분(2026-09-28 사용자 요청: 「An/Xn」) */
    const AXIS_SEP = '/';
    const DEFAULT_PREFIX = { col: 'X', row: 'Y' };

    /**
     * 열·행 두 칸을 「/」로 잇되 앞 알파벳 순서로(2026-11-30 사용자 요청: 늘 X1/Y1처럼 앞 글자가 빠른 쪽 먼저).
     * 번호가 숫자든 글자든 상관없이 선 이름 맨 앞 글자(~ 건너뜀)만 비교. 둘 중 하나라도 글자로 시작 안 하거나 같으면 예전대로 열 먼저.
     */
    function joinAxisParts(parts) {
        const list = (parts || []).filter(Boolean);
        if (list.length === 2) {
            const lead = (t) => { const m = String(t).match(/^[~\s]*([A-Za-z])/); return m ? m[1].toUpperCase() : ''; };
            const a = lead(list[0]);
            const b = lead(list[1]);
            if (a && b && b < a) list.reverse();
        }
        return list.join(AXIS_SEP);
    }
    /**
     * 번호 방식(2026-09-30): 없음/'num' = 숫자(1, 2, 3 — 예전 그대로), 'upper' = A, B, C.
     * 글자는 엑셀 열 이름처럼 이어짐(Z 다음 AA, AB …). 시작 번호 1 = A, 2 = B.
     * 소문자(a, b, c)는 잠깐 있다가 뺌(사용자 요청: 대문자) — 저장된 'lower'는 대문자로 읽는다.
     * 숫자 그룹은 저장할 때 numbering 키가 아예 없다(예전 데이터 모양 그대로).
     */
    const NUMBERINGS = ['num', 'upper'];

    function normalizeNumbering(v) {
        return v === 'upper' || v === 'lower' ? 'upper' : 'num'; // 옛 'lower' → 대문자
    }

    /** 1 → a, 26 → z, 27 → aa (lower=false면 대문자). 1보다 작으면 숫자 그대로 */
    function seqToLetters(n, lower) {
        let k = Math.round(Number(n));
        if (!Number.isFinite(k) || k < 1) return String(Number.isFinite(k) ? k : '');
        let s = '';
        while (k > 0) {
            const r = (k - 1) % 26;
            s = String.fromCharCode(65 + r) + s;
            k = Math.floor((k - 1) / 26);
        }
        return lower ? s.toLowerCase() : s;
    }

    /** 글자 번호 → 숫자 (A → 1, Z → 26, AA → 27). 글자가 아니면 null */
    function lettersToSeq(str) {
        const t = String(str == null ? '' : str).trim().toUpperCase();
        if (!/^[A-Z]+$/.test(t)) return null;
        let n = 0;
        for (let i = 0; i < t.length; i++) n = n * 26 + (t.charCodeAt(i) - 64);
        return n;
    }

    /** 입력 한 토큰(「3」「C」)을 번호로. 숫자(정수)면 그대로, 글자 번호 방식이면 글자도 허용. 못 읽으면 null */
    function parseNumberToken(raw, numbering) {
        const t = String(raw == null ? '' : raw).trim();
        if (!t) return null;
        if (/^-?\d+$/.test(t)) return parseInt(t, 10);
        return normalizeNumbering(numbering) === 'upper' ? lettersToSeq(t) : null;
    }

    /** 건너뛸 번호 목록 정리 — 정수만, 중복 없이 오름차순 */
    function normalizeSkip(arr) {
        const out = [];
        (Array.isArray(arr) ? arr : []).forEach((v) => {
            const n = Number(v);
            if (v !== null && v !== '' && Number.isInteger(n) && !out.includes(n)) out.push(n);
        });
        return out.sort((a, b) => a - b);
    }

    /** 「3, 7」「C,G」 같은 입력 글 → 번호 목록 (읽을 수 없는 토큰은 버림) */
    function parseSkipText(text, numbering) {
        return normalizeSkip(String(text == null ? '' : text).split(/[\s,;、]+/)
            .map((tok) => parseNumberToken(tok, numbering)).filter((n) => n != null));
    }

    /** 건너뛸 번호를 입력 칸에 보일 글 (글자 방식이면 C, G) */
    function formatSkipText(group) {
        const g = group || {};
        const mode = normalizeNumbering(g.numbering);
        return normalizeSkip(g.skip).map((n) => (mode === 'num' || n < 1 ? String(n) : seqToLetters(n, false))).join(', ');
    }

    /** 그룹의 k번째(0부터) 자동 번호 — 시작 번호부터 세되 skip에 든 번호는 건너뜀 */
    function groupNumberAt(group, k) {
        const g = group || {};
        const skip = new Set(normalizeSkip(g.skip));
        let v = Math.round(num(g.start, 1));
        let i = 0;
        const want = Math.max(0, Math.round(num(k, 0)));
        for (let guard = 0; guard < 100000; guard++) {
            if (!skip.has(v)) {
                if (i === want) return v;
                i++;
            }
            v++;
        }
        return v;
    }

    /** 그룹의 n번째(시작 번호 포함한 값) 선 이름 — 머리글 + 번호/글자 */
    function groupSeqLabel(group, n) {
        const g = group || {};
        const mode = normalizeNumbering(g.numbering);
        const body = mode === 'num' ? String(n) : seqToLetters(n, false);
        return `${g.prefix == null ? '' : g.prefix}${body}`;
    }

    /** 거더 — 가까운 열/행 선 하나에 붙임(다른 축은 범위). 접합부는 제외 */
    const GIRDER_MEMBER_RULES = {
        exclude: ['접합부'],
        contains: ['거더', 'GIRDER'],
        endsWith: ['(G)'],
        exact: ['큰보']
    };

    function matchMemberRules(name, r) {
        // 전각 괄호 （G） ·［G］도 (G)로
        const n = String(name == null ? '' : name).replace(/[（［]/g, '(').replace(/[）］]/g, ')').replace(/\s+/g, '').toUpperCase();
        if (!n) return false;
        if ((r.exclude || []).some((k) => n.includes(k.toUpperCase()))) return false;
        if ((r.contains || []).some((k) => n.includes(k.toUpperCase()))) return true;
        if ((r.endsWith || []).some((k) => n.endsWith(k.toUpperCase()))) return true;
        return (r.exact || []).some((k) => n === k.toUpperCase());
    }

    function isGirderMember(name, rules) {
        return matchMemberRules(name, rules || GIRDER_MEMBER_RULES);
    }

    function num(v, d) {
        const n = Number(v);
        return Number.isFinite(n) ? n : d;
    }

    function uid(prefix) {
        return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    }

    // 2026-11-12 사용자 요청: 행·열 기본 폭은 도면 크기와 상관없이 10(도면 px). 예전엔 짧은 변의 0.8%(4000px 도면이면 약 22).
    // 이미 저장된 그룹의 폭(band)은 그대로 — 새로 만드는 그룹과 폭을 안 준 그룹에만 적용된다.
    const DEFAULT_BAND = 10;
    function defaultBand(_w, _h) {
        return DEFAULT_BAND;
    }

    function sanitizePts(pts) {
        return (Array.isArray(pts) ? pts : [])
            .map((p) => ({ x: num(p && p.x, NaN), y: num(p && p.y, NaN) }))
            .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    }

    function createGroup(axis, opts) {
        const o = opts || {};
        const ax = axis === 'row' ? 'row' : 'col';
        const out = {
            id: o.id || uid('gg'),
            axis: ax,
            prefix: o.prefix != null ? String(o.prefix) : DEFAULT_PREFIX[ax],
            start: Math.round(num(o.start, 1)),
            angle: num(o.angle, 0),
            band: Math.max(0, num(o.band, 0)),
            lines: Array.isArray(o.lines) ? o.lines : []
        };
        if (o.zoneId) out.zoneId = String(o.zoneId); // 구역에 속한 그룹만(없으면 키 자체가 없음)
        const nb = normalizeNumbering(o.numbering);
        if (nb !== 'num') out.numbering = nb; // 숫자는 키 없음(예전 데이터 그대로)
        // 2026-10-21 내림차순(번호를 거꾸로: 1,2,3 → 3,2,1). 오름차순(기본)은 키 없음
        if (o.reverse === true) out.reverse = true;
        // 2026-11-02 건너뛸 번호(없으면 키 자체가 없음 — 예전 데이터 모양 그대로)
        const sk = normalizeSkip(o.skip);
        if (sk.length) out.skip = sk;
        return out;
    }

    // ---- 구역(한 도면에 여러 층) ----
    function rectFromPoints(a, b) {
        return {
            x1: Math.min(a.x, b.x),
            y1: Math.min(a.y, b.y),
            x2: Math.max(a.x, b.x),
            y2: Math.max(a.y, b.y)
        };
    }

    function normalizeZone(z) {
        if (!z || typeof z !== 'object') return null;
        const poly = sanitizePts(z.poly);
        const hasPoly = poly.length >= 3;
        const r = hasPoly ? polyBBox(poly) : (z.rect && typeof z.rect === 'object' ? z.rect : z);
        const xs = [num(r.x1, NaN), num(r.x2, NaN)];
        const ys = [num(r.y1, NaN), num(r.y2, NaN)];
        if (![...xs, ...ys].every(Number.isFinite)) return null;
        const rect = rectFromPoints({ x: xs[0], y: ys[0] }, { x: xs[1], y: ys[1] });
        if (rect.x2 - rect.x1 < 1 || rect.y2 - rect.y1 < 1) return null;
        const out = {
            id: z.id ? String(z.id) : uid('gz'),
            name: String(z.name == null ? '' : z.name).trim() || '구역',
            rect
        };
        const fl = String(z.floorLabel == null ? '' : z.floorLabel).trim();
        if (fl) out.floorLabel = fl;
        const ang = normalizeZoneAngle(z.angle);
        if (ang) out.angle = ang; // 돌리지 않은 구역은 예전 모양 그대로(키 없음)
        if (hasPoly) out.poly = poly; // 사각형 구역은 예전 모양 그대로(키 없음)
        return out;
    }

    // 2026-11-09 다각형 구역: poly는 돌리기 전 기준의 꼭짓점들, rect는 언제나 그 꼭짓점들을 감싼 사각형(회전 중심·저장 호환용).
    function polyBBox(pts) {
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
    }

    function polyArea(pts) {
        let a = 0;
        pts.forEach((p, i) => {
            const q = pts[(i + 1) % pts.length];
            a += p.x * q.y - q.x * p.y;
        });
        return Math.abs(a) / 2;
    }

    function pointInPoly(p, pts) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const a = pts[i];
            const b = pts[j];
            if (distToSegment(p, a, b).dist < 1e-9) return true; // 경계 위는 안쪽(사각형 판정과 같게)
            if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
        }
        return inside;
    }

    function zoneArea(z) {
        if (z.poly && z.poly.length >= 3) return polyArea(z.poly);
        return (z.rect.x2 - z.rect.x1) * (z.rect.y2 - z.rect.y1);
    }

    function zoneWorldPoly(z) {
        return (z.poly || []).map((p) => zoneWorldPoint(z, p));
    }

    /** 도면 위 꼭짓점들로 모양을 바꾼다. 꼭짓점이 바뀌면 감싼 사각형의 가운데(회전 중심)도 바뀌므로, 각도는 두고 도면 위 자리가 그대로이게 맞춘다 */
    function setZonePolyWorld(z, world) {
        const ang = z.angle || 0;
        const O = { x: 0, y: 0 };
        const q = world.map((p) => rotatePointDeg(p, O, -ang));
        const b = polyBBox(q);
        const qc = rectCenter(b);
        const wc = rotatePointDeg(qc, O, ang);
        const dx = wc.x - qc.x;
        const dy = wc.y - qc.y;
        z.poly = q.map((p) => ({ x: p.x + dx, y: p.y + dy }));
        z.rect = polyBBox(z.poly);
        return z;
    }

    /** 사각형 구역을 같은 자리·같은 각도의 네 꼭짓점 다각형으로 */
    function zoneToPolygon(z) {
        if (!z || !z.rect || z.poly) return z;
        const r = z.rect;
        z.poly = [{ x: r.x1, y: r.y1 }, { x: r.x2, y: r.y1 }, { x: r.x2, y: r.y2 }, { x: r.x1, y: r.y2 }];
        return z;
    }

    function zoneSetVertex(z, i, pWorld) {
        if (!z || !z.poly || !z.poly[i]) return false;
        const w = zoneWorldPoly(z);
        w[i] = { x: pWorld.x, y: pWorld.y };
        setZonePolyWorld(z, w);
        return true;
    }

    /** 가장 가까운 변에 꼭짓점 추가. 새 꼭짓점 번호 반환 */
    function zoneInsertVertex(z, pWorld) {
        if (!z || !z.poly) return -1;
        const w = zoneWorldPoly(z);
        let at = 0;
        let best = Infinity;
        w.forEach((a, i) => {
            const d = distToSegment(pWorld, a, w[(i + 1) % w.length]).dist;
            if (d < best) {
                best = d;
                at = i + 1;
            }
        });
        w.splice(at, 0, { x: pWorld.x, y: pWorld.y });
        setZonePolyWorld(z, w);
        return at;
    }

    /** 꼭짓점 삭제(세 개는 남긴다) */
    function zoneRemoveVertex(z, i) {
        if (!z || !z.poly || z.poly.length <= 3 || !z.poly[i]) return false;
        const w = zoneWorldPoly(z);
        w.splice(i, 1);
        setZonePolyWorld(z, w);
        return true;
    }

    /** 끌어 옮기기 — 사각형과 꼭짓점을 같이(orig: 시작할 때의 rect, origPoly: 시작할 때의 꼭짓점) */
    function moveZone(z, orig, origPoly, dx, dy) {
        z.rect = moveRect(orig, dx, dy);
        if (origPoly) z.poly = origPoly.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    }

    function createZone(opts) {
        const o = opts || {};
        return normalizeZone({ id: o.id || uid('gz'), name: o.name, floorLabel: o.floorLabel, rect: o.rect, angle: o.angle, poly: o.poly });
    }

    // 2026-11-09 구역 회전: rect는 돌리기 전 사각형, angle(도, 화면 시계 방향)은 사각형 가운데를 중심으로 돌린 각도.
    /** -180 초과 ~ 180 이하로 */
    function normalizeZoneAngle(v) {
        const n = num(v, 0);
        let a = ((n % 360) + 360) % 360;
        if (a > 180) a -= 360;
        return Math.round(a * 100) / 100 || 0;
    }

    function rectCenter(r) {
        return { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
    }

    function rotatePointDeg(p, c, deg) {
        const rad = num(deg, 0) * Math.PI / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dx = p.x - c.x;
        const dy = p.y - c.y;
        return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
    }

    /** 도면 위 점 → 돌리기 전 사각형 기준 점 */
    function zoneLocalPoint(z, p) {
        return (z && z.angle) ? rotatePointDeg(p, rectCenter(z.rect), -z.angle) : p;
    }

    /** 돌리기 전 사각형 기준 점 → 도면 위 점 */
    function zoneWorldPoint(z, p) {
        return (z && z.angle) ? rotatePointDeg(p, rectCenter(z.rect), z.angle) : p;
    }

    /** 선 방향으로 쓰는 각도(180° 돌려도 같은 선) → -90 이상 90 미만 */
    function lineAngleFromZoneAngle(deg) {
        const a = (((num(deg, 0) + 90) % 180) + 180) % 180 - 90;
        return Math.round(a * 100) / 100 || 0;
    }

    /** 구역을 angleDeg로 돌린다 — 구역에 속한 선도 같이 돌고, 새로 긋는 선 각도도 따라간다. 돌린 양(도) 반환 */
    function rotateZone(grid, zone, angleDeg) {
        if (!zone || !zone.rect) return 0;
        const next = normalizeZoneAngle(angleDeg);
        const delta = next - (zone.angle || 0);
        if (!delta) return 0;
        const c = rectCenter(zone.rect);
        ((grid && grid.groups) || []).forEach((g) => {
            if (g.zoneId !== zone.id) return;
            (g.lines || []).forEach((ln) => {
                ln.pts = (ln.pts || []).map((p) => rotatePointDeg(p, c, delta));
            });
            g.angle = lineAngleFromZoneAngle(num(g.angle, 0) + delta);
        });
        if (next) zone.angle = next; else delete zone.angle;
        return delta;
    }

    /** 고른 구역의 회전 손잡이(윗변 가운데에서 dist만큼 위) 위치 */
    function zoneRotateHandle(z, dist) {
        const r = z.rect;
        return zoneWorldPoint(z, { x: (r.x1 + r.x2) / 2, y: r.y1 - dist });
    }

    /** 돌린 구역도 맞은편 모서리는 도면 위 그 자리에 그대로 둔다 */
    function resizeZoneCorner(rect, angleDeg, corner, p) {
        if (!angleDeg) return resizeRectCorner(rect, corner, p);
        const zone = { rect, angle: angleDeg };
        const cs = [{ x: rect.x1, y: rect.y1 }, { x: rect.x2, y: rect.y1 }, { x: rect.x2, y: rect.y2 }, { x: rect.x1, y: rect.y2 }];
        const opp = zoneWorldPoint(zone, cs[(((Number(corner) || 0) % 4) + 6) % 4]);
        const c = { x: (opp.x + p.x) / 2, y: (opp.y + p.y) / 2 };
        const v = rotatePointDeg(p, c, -angleDeg);
        const hw = Math.abs(v.x - c.x);
        const hh = Math.abs(v.y - c.y);
        return { x1: c.x - hw, y1: c.y - hh, x2: c.x + hw, y2: c.y + hh };
    }

    function findZone(grid, id) {
        if (!id) return null;
        return ((grid && grid.zones) || []).find((z) => z.id === id) || null;
    }

    function rectContains(r, p) {
        return p.x >= r.x1 && p.x <= r.x2 && p.y >= r.y1 && p.y <= r.y2;
    }

    /** 점이 든 구역(겹치면 넓이가 작은 구역) — 없으면 null */
    function zoneAt(grid, p) {
        let best = null;
        let bestA = Infinity;
        ((grid && grid.zones) || []).forEach((z) => {
            if (!z || !z.rect) return;
            const lp = zoneLocalPoint(z, p);
            if (!rectContains(z.rect, lp)) return;
            if (z.poly && !pointInPoly(lp, z.poly)) return;
            const a = zoneArea(z);
            if (a < bestA) {
                best = z;
                bestA = a;
            }
        });
        return best;
    }

    /** 마킹 점들(핀은 화살표 끝 한 점, 영역은 네 모서리)의 가운데가 든 구역 */
    function zoneForPoints(grid, pointsImg) {
        const pts = sanitizePts(pointsImg);
        if (!pts.length) return null;
        const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
        return zoneAt(grid, c);
    }

    // ---- 구역 이름 = 위치 (2026-12-11) ----
    // 행·열 선을 안 그은 구역은 이름(「화장실」「A구역」)이 그대로 마킹 위치가 된다. 선이 있는 구역은 예전처럼 행·열만.
    function zoneHasLines(grid, zoneId) {
        return ((grid && grid.groups) || []).some((g) => g.zoneId === zoneId && (g.lines || []).length);
    }

    /** parts: 마킹마다 점 배열(묶음 화살표면 여러 개). 든 구역 이름들을 ', '로 — 없으면 '' */
    function zoneNameForParts(rawGrid, parts) {
        const grid = normalizeGrid(rawGrid);
        if (!(grid.zones || []).length) return '';
        const names = [];
        (parts || []).forEach((pts) => {
            const z = zoneForPoints(grid, pts);
            if (z && !zoneHasLines(grid, z.id) && names.indexOf(z.name) === -1) names.push(z.name);
        });
        return names.join(', ');
    }

    /** 구역 이름 + 상세 위치(실 이름). 상세 위치에 이미 구역 이름이 적혀 있으면 한 번만 */
    function joinZoneRoom(zone, room, maxUnits, measure) {
        const z = String(zone == null ? '' : zone).trim();
        const r = String(room == null ? '' : room).trim();
        if (!z || !r) return z || r;
        if (r.indexOf(z) >= 0) return r;
        const one = `${z} ${r}`;
        const m = typeof measure === 'function' ? measure : gridLocTextEm;
        return Number(maxUnits) > 0 && m(one) > Number(maxUnits) ? `${z}\n${r}` : one;
    }

    /** 구역이 있으면: 점들이 든 구역의 그룹만(구역 밖이면 구역 없는 그룹만) 남긴 grid */
    function restrictGridToZone(grid, pointsImg) {
        if (!grid || !(grid.zones || []).length) return grid;
        const z = zoneForPoints(grid, pointsImg);
        const zid = z ? z.id : null;
        return Object.assign({}, grid, { groups: (grid.groups || []).filter((gr) => (gr.zoneId || null) === zid) });
    }

    /** 구역 모서리(corner 0~3: 왼위·오른위·오른아래·왼아래) 또는 테두리(corner null) 누름 */
    function hitZone(grid, pImg, tol) {
        let best = null;
        ((grid && grid.zones) || []).forEach((z) => {
            const r = z.rect;
            const p = zoneLocalPoint(z, pImg); // 돌린 구역은 돌리기 전 사각형에서 판정
            if (z.poly) {
                z.poly.forEach((v, i) => {
                    const d = Math.hypot(p.x - v.x, p.y - v.y);
                    if (d <= tol * 1.5 && (!best || best.corner == null || d < best.dist)) best = { zoneId: z.id, corner: i, dist: d };
                });
                z.poly.forEach((v, i) => {
                    const de = distToSegment(p, v, z.poly[(i + 1) % z.poly.length]).dist;
                    if (de <= tol && (!best || (best.corner == null && de < best.dist))) best = { zoneId: z.id, corner: null, dist: de };
                });
                return;
            }
            [[r.x1, r.y1], [r.x2, r.y1], [r.x2, r.y2], [r.x1, r.y2]].forEach(([x, y], i) => {
                const d = Math.hypot(p.x - x, p.y - y);
                if (d <= tol * 1.5 && (!best || best.corner == null || d < best.dist)) best = { zoneId: z.id, corner: i, dist: d };
            });
            const inX = p.x >= r.x1 - tol && p.x <= r.x2 + tol;
            const inY = p.y >= r.y1 - tol && p.y <= r.y2 + tol;
            const de = Math.min(
                inY ? Math.abs(p.x - r.x1) : Infinity,
                inY ? Math.abs(p.x - r.x2) : Infinity,
                inX ? Math.abs(p.y - r.y1) : Infinity,
                inX ? Math.abs(p.y - r.y2) : Infinity
            );
            if (de <= tol && (!best || (best.corner == null && de < best.dist))) best = { zoneId: z.id, corner: null, dist: de };
        });
        return best;
    }

    function moveRect(r, dx, dy) {
        return { x1: r.x1 + dx, y1: r.y1 + dy, x2: r.x2 + dx, y2: r.y2 + dy };
    }

    /** 모서리 하나를 p로(맞은편 모서리는 그대로) */
    function resizeRectCorner(r, corner, p) {
        const cs = [{ x: r.x1, y: r.y1 }, { x: r.x2, y: r.y1 }, { x: r.x2, y: r.y2 }, { x: r.x1, y: r.y2 }];
        const opp = cs[(((Number(corner) || 0) % 4) + 6) % 4];
        return rectFromPoints(opp, p);
    }

    /** seq 없는 선(예전 실험 데이터 등)은 저장된 배열 순서(= 그은 순서)대로 뒤에 붙임 */
    function assignMissingSeq(group) {
        const lines = group.lines || [];
        let max = 0;
        lines.forEach((ln) => { if (Number.isFinite(ln.seq)) max = Math.max(max, ln.seq); });
        lines.forEach((ln) => { if (!Number.isFinite(ln.seq)) ln.seq = ++max; });
        return group;
    }

    function nextSeq(group) {
        let max = 0;
        (group.lines || []).forEach((ln) => { if (Number.isFinite(Number(ln.seq))) max = Math.max(max, Number(ln.seq)); });
        return max + 1;
    }

    /** 그은 순서대로 선 추가(번호 = 시작 번호 + 그은 순서) */
    function addLineToGroup(group, line) {
        assignMissingSeq(group);
        line.seq = nextSeq(group);
        group.lines.push(line);
        return line;
    }

    /** 번호 순서(seq, 없거나 같으면 배열 순서) → 선별 0부터의 번호 칸 */
    function numberRanks(lines) {
        const arr = (lines || []).map((ln, i) => ({ ln, i }));
        let max = 0;
        arr.forEach(({ ln }) => { if (Number.isFinite(ln.seq)) max = Math.max(max, ln.seq); });
        const key = ({ ln, i }) => (Number.isFinite(ln.seq) ? ln.seq : max + 1 + i);
        arr.sort((a, b) => key(a) - key(b) || a.i - b.i);
        const map = new Map();
        arr.forEach(({ ln }, k) => map.set(ln, k));
        return map;
    }

    function normalizeGrid(raw) {
        const g = raw && typeof raw === 'object' ? raw : {};
        const zones = (Array.isArray(g.zones) ? g.zones : []).map(normalizeZone).filter(Boolean);
        const zoneIds = new Set(zones.map((z) => z.id));
        const groups = (Array.isArray(g.groups) ? g.groups : []).map((gr) => {
            const out = createGroup(gr && gr.axis, gr || {});
            if (out.zoneId && !zoneIds.has(out.zoneId)) delete out.zoneId; // 없는 구역 → 구역 밖 그룹
            out.lines = (Array.isArray(gr && gr.lines) ? gr.lines : []).map((ln) => {
                const pts = sanitizePts(ln && ln.pts);
                if (pts.length < 2) return null;
                const line = { id: (ln && ln.id) || uid('gl'), pts };
                if (ln && ln.seq !== null && ln.seq !== '' && Number.isFinite(Number(ln.seq))) line.seq = Number(ln.seq);
                if (ln && ln.label != null && String(ln.label).trim()) line.label = String(ln.label).trim();
                if (ln && ln.band != null && ln.band !== '' && Number.isFinite(Number(ln.band))) line.band = Math.max(0, Number(ln.band));
                // 2026-11-02 번호 직접 지정(정수만)
                if (ln && ln.num != null && ln.num !== '' && Number.isInteger(Number(ln.num))) line.num = Number(ln.num);
                return line;
            }).filter(Boolean);
            assignMissingSeq(out);
            return out;
        });
        const out = {
            version: 1,
            visible: g.visible !== false,
            autoLocation: g.autoLocation !== false,
            groups
        };
        if (zones.length) out.zones = zones; // 구역 없는 도면은 예전 모양 그대로
        // 도면 크기(선 좌표 기준) · 다른 층에서 복사해 와서 아직 이 층 도면 크기에 못 맞춘 원본 크기 — 있을 때만(Firestore에 undefined 금지)
        const rw = num(g.refW, 0);
        const rh = num(g.refH, 0);
        if (rw > 0 && rh > 0) {
            out.refW = rw;
            out.refH = rh;
        }
        const ps = g.pendingScale;
        if (ps && num(ps.w, 0) > 0 && num(ps.h, 0) > 0) out.pendingScale = { w: num(ps.w, 0), h: num(ps.h, 0) };
        return out;
    }

    // ---- 회전(화면에 보이는 방향) ----
    function toDisplay(p, rot, w, h) {
        const r = ((num(rot, 0) % 360) + 360) % 360;
        if (r === 90) return { x: h - p.y, y: p.x };
        if (r === 180) return { x: w - p.x, y: h - p.y };
        if (r === 270) return { x: p.y, y: w - p.x };
        return { x: p.x, y: p.y };
    }

    function toImage(v, rot, w, h) {
        const r = ((num(rot, 0) % 360) + 360) % 360;
        if (r === 90) return { x: v.y, y: h - v.x };
        if (r === 180) return { x: w - v.x, y: h - v.y };
        if (r === 270) return { x: w - v.y, y: v.x };
        return { x: v.x, y: v.y };
    }

    function vecToImage(d, rot) {
        const r = ((num(rot, 0) % 360) + 360) % 360;
        if (r === 90) return { x: d.y, y: -d.x };
        if (r === 180) return { x: -d.x, y: -d.y };
        if (r === 270) return { x: -d.y, y: d.x };
        return { x: d.x, y: d.y };
    }

    function norm(v) {
        const l = Math.hypot(v.x, v.y);
        return l > 1e-9 ? { x: v.x / l, y: v.y / l } : { x: 0, y: 0 };
    }

    /** 축별 선 방향을 한쪽으로 맞춤 — 열: 아래로(+y), 행: 오른쪽으로(+x) (화면 기준) */
    function orientDir(d, axis) {
        if (axis === 'row') return (d.x < 0 || (Math.abs(d.x) < 1e-9 && d.y < 0)) ? { x: -d.x, y: -d.y } : d;
        return (d.y < 0 || (Math.abs(d.y) < 1e-9 && d.x > 0)) ? { x: -d.x, y: -d.y } : d;
    }

    /** 번호가 커지는 쪽 법선 — 열: 오른쪽(+x), 행: 아래(+y) */
    function normalOf(d, axis) {
        return axis === 'row' ? { x: -d.y, y: d.x } : { x: d.y, y: -d.x };
    }

    /** 각도(도) → 화면 방향. 열은 세로에서 시계 방향, 행은 가로에서 시계 방향 */
    function dirFromAngle(axis, angleDeg) {
        const a = num(angleDeg, 0) * Math.PI / 180;
        return axis === 'row' ? { x: Math.cos(a), y: Math.sin(a) } : { x: -Math.sin(a), y: Math.cos(a) };
    }

    function angleFromDir(axis, d) {
        const o = orientDir(norm(d), axis);
        const a = axis === 'row' ? Math.atan2(o.y, o.x) : Math.atan2(-o.x, o.y);
        return Math.round(a * 180 / Math.PI * 10) / 10;
    }

    function groupDir(group, ctx) {
        const acc = { x: 0, y: 0 };
        (group.lines || []).forEach((ln) => {
            const pts = ln.pts || [];
            if (pts.length < 2) return;
            const a = toDisplay(pts[0], ctx.rot, ctx.w, ctx.h);
            const b = toDisplay(pts[pts.length - 1], ctx.rot, ctx.w, ctx.h);
            const d = orientDir(norm({ x: b.x - a.x, y: b.y - a.y }), group.axis);
            acc.x += d.x;
            acc.y += d.y;
        });
        const n = norm(acc);
        if (n.x === 0 && n.y === 0) return orientDir(dirFromAngle(group.axis, group.angle), group.axis);
        return orientDir(n, group.axis);
    }

    /** 부호 있는 거리(화면 좌표). 끝 구간은 무한히 연장, 가운데 꺾인 점은 구간에 묶음 */
    function signedDistance(p, ptsDisp, axis, D) {
        let best = null;
        const last = ptsDisp.length - 2;
        for (let i = 0; i <= last; i++) {
            const a = ptsDisp[i];
            const b = ptsDisp[i + 1];
            let s = norm({ x: b.x - a.x, y: b.y - a.y });
            if (s.x === 0 && s.y === 0) continue;
            if (s.x * D.x + s.y * D.y < 0) s = { x: -s.x, y: -s.y };
            const segLen = Math.hypot(b.x - a.x, b.y - a.y);
            const ax = a.x;
            const ay = a.y;
            // a에서 b 방향으로의 투영(원래 방향 기준)
            const ob = norm({ x: b.x - a.x, y: b.y - a.y });
            let t = (p.x - ax) * ob.x + (p.y - ay) * ob.y;
            if (i > 0) t = Math.max(0, t);
            if (i < last) t = Math.min(segLen, t);
            const q = { x: ax + ob.x * t, y: ay + ob.y * t };
            const n = normalOf(s, axis);
            const dx = p.x - q.x;
            const dy = p.y - q.y;
            const dist = Math.hypot(dx, dy);
            const sd = dx * n.x + dy * n.y;
            const signed = Math.abs(sd) > 1e-9 ? Math.sign(sd) * dist : 0;
            if (!best || dist < Math.abs(best.sd) - 1e-9) best = { sd: signed, dist, along: q };
        }
        return best ? best.sd : Infinity;
    }

    /** 공간 순서(왼→오른 / 위→아래)로 정렬한 선 + 이름(번호는 그은 순서) */
    function orderedLines(group, ctx) {
        const D = groupDir(group, ctx);
        const N = normalOf(D, group.axis);
        const items = (group.lines || []).filter((ln) => ln && ln.pts && ln.pts.length >= 2).map((ln) => {
            const pd = ln.pts.map((p) => toDisplay(p, ctx.rot, ctx.w, ctx.h));
            const c = pd.reduce((acc, p) => ({ x: acc.x + p.x / pd.length, y: acc.y + p.y / pd.length }), { x: 0, y: 0 });
            return { line: ln, ptsDisp: pd, offset: c.x * N.x + c.y * N.y };
        });
        // 번호 칸은 배열 순서(그은 순서) 기준으로 먼저 매기고, 그다음 공간 순서로 정렬
        const ranks = numberRanks(items.map((it) => it.line));
        items.sort((a, b) => a.offset - b.offset);
        items.forEach((it) => {
            const k0 = ranks.get(it.line);
            // 내림차순: 마지막 번호부터(오름차순 1,2,3 → 3,2,1)
            const k = group.reverse === true ? (ranks.size - 1 - k0) : k0;
            it.numberIndex = k;
            // 번호 직접 지정(line.num)이 있으면 그 번호, 없으면 시작 번호부터 건너뛸 번호를 빼고 센 자동 번호
            it.autoName = groupSeqLabel(group, Number.isInteger(it.line.num) ? it.line.num : groupNumberAt(group, k));
            it.name = it.line.label || it.autoName;
        });
        return { items, D, N };
    }

    function lineBand(line, group, ctx) {
        if (line.band != null && Number.isFinite(Number(line.band))) return Math.max(0, Number(line.band));
        if (group.band > 0) return group.band;
        return defaultBand(ctx.w, ctx.h);
    }

    /**
     * 한 점의 그룹 안 위치. pos: 선 i 위(폭 안)=i, 선 i와 i+1 사이=i+0.5, 맨 앞 밖=-0.5, 맨 뒤 밖=n-0.5
     */
    function locateInGroup(pImg, group, ctx, ordered, opts) {
        const forceRange = !!(opts && opts.forceRange);
        const od = ordered || orderedLines(group, ctx);
        const items = od.items;
        const n = items.length;
        if (!n) return null;
        const p = toDisplay(pImg, ctx.rot, ctx.w, ctx.h);
        const sds = items.map((it) => signedDistance(p, it.ptsDisp, group.axis, od.D));
        // 폭 안
        let onIdx = -1;
        let onDist = Infinity;
        items.forEach((it, i) => {
            const half = forceRange ? 1e-6 : lineBand(it.line, group, ctx) / 2;
            if (Math.abs(sds[i]) <= half && Math.abs(sds[i]) < onDist) {
                onIdx = i;
                onDist = Math.abs(sds[i]);
            }
        });
        // 선 방향 범위(날개동 그룹 구분용)
        const alongs = [];
        items.forEach((it) => it.ptsDisp.forEach((q) => alongs.push(q.x * od.D.x + q.y * od.D.y)));
        const pa = p.x * od.D.x + p.y * od.D.y;
        const aMin = Math.min(...alongs);
        const aMax = Math.max(...alongs);
        const margin = Math.max(8, (aMax - aMin) * 0.03);
        const inExtent = pa >= aMin - margin && pa <= aMax + margin;
        let nearestIdx = 0;
        sds.forEach((sd, i) => { if (Math.abs(sd) < Math.abs(sds[nearestIdx])) nearestIdx = i; });
        const nearest = Math.abs(sds[nearestIdx]);
        if (onIdx >= 0 && forceRange && n > 1) {
            // 늘 범위(forceRange — 거더의 다른 축)인데 선 위에 딱 걸침 → 이웃 칸 중 반대편 선 번호가 더 작은 쪽(이웃이 하나면 그쪽)
            const a = onIdx - 1;
            const b = onIdx + 1;
            let side;
            if (a < 0) side = b;
            else if (b >= n) side = a;
            else side = items[a].numberIndex <= items[b].numberIndex ? a : b;
            return { pos: (onIdx + side) / 2, n, inExtent, bracket: 0, nearest, nearestIdx, bounded: true };
        }
        if (onIdx >= 0) return { pos: onIdx, n, inExtent, bracket: 0, nearest, nearestIdx, bounded: true };
        let lower = -1;
        let upper = -1;
        sds.forEach((sd, i) => {
            if (sd > 0 && (lower < 0 || sd < sds[lower])) lower = i;
            if (sd < 0 && (upper < 0 || sd > sds[upper])) upper = i;
        });
        if (lower >= 0 && upper >= 0) {
            const lo = Math.min(lower, upper);
            const hi = Math.max(lower, upper);
            const pos = (hi - lo === 1) ? lo + 0.5 : (lower < upper ? lower + 0.5 : lower - 0.5);
            return { pos, n, inExtent, bracket: Math.abs(sds[lower]) + Math.abs(sds[upper]), nearest, nearestIdx, bounded: true };
        }
        if (lower >= 0) return { pos: n - 0.5, n, inExtent, bracket: Infinity, nearest, nearestIdx, bounded: false };
        return { pos: -0.5, n, inExtent, bracket: Infinity, nearest, nearestIdx, bounded: false };
    }

    function nameAt(items, idx) {
        return items[Math.max(0, Math.min(items.length - 1, idx))].name;
    }

    function joinRange(items, a, b) {
        if (a === b) return nameAt(items, a);
        const ia = items[a];
        const ib = items[b];
        // 번호 순서(작은 번호 먼저)
        return ia.numberIndex <= ib.numberIndex ? `${ia.name}~${ib.name}` : `${ib.name}~${ia.name}`;
    }

    /** 여러 점(영역 꼭짓점)을 한 그룹 기준 글자로 */
    function labelForPositions(items, positions) {
        const n = items.length;
        if (!n || !positions.length) return '';
        const allLow = positions.every((q) => q < 0);
        const allHigh = positions.every((q) => q > n - 1);
        if (allLow || allHigh) {
            const edge = allLow ? 0 : n - 1;
            const name = nameAt(items, edge);
            // 끝 선이 안쪽 이웃보다 번호가 작으면 바깥은 「작은 쪽」 → ~X1, 크면 X7~ (선 하나면 공간 방향)
            const tildeFirst = n === 1
                ? allLow
                : items[edge].numberIndex < items[allLow ? 1 : n - 2].numberIndex;
            return tildeFirst ? `~${name}` : `${name}~`;
        }
        const minP = Math.min(...positions);
        const maxP = Math.max(...positions);
        if (minP === maxP && Number.isInteger(minP)) return nameAt(items, minP);
        const a = Math.max(0, Math.floor(minP));
        const b = Math.min(n - 1, Math.ceil(maxP));
        return joinRange(items, a, b);
    }

    function rankLocate(res) {
        if (!res) return 9;
        if (res.bounded && res.inExtent) return 0;
        if (res.bounded) return 1;
        if (res.inExtent) return 2;
        return 3;
    }

    /** 축 하나: 그룹이 여럿이면 양쪽으로 감싸는 그룹 → 선 범위 안 → 가까운 그룹 순 */
    function locateAxis(grid, axis, pointsImg, ctx, opts) {
        const best = pickAxis(grid, axis, pointsImg, ctx, opts);
        return best ? best.label : '';
    }

    function pickAxis(grid, axis, pointsImg, ctx, opts) {
        const groups = (grid.groups || []).filter((g) => g.axis === axis && (g.lines || []).length);
        if (!groups.length || !pointsImg.length) return null;
        let best = null;
        groups.forEach((g) => {
            const od = orderedLines(g, ctx);
            const results = pointsImg.map((p) => locateInGroup(p, g, ctx, od, opts));
            if (results.some((r) => !r)) return;
            const rank = Math.max(...results.map(rankLocate));
            const score = results.reduce((s, r) => s + (Number.isFinite(r.bracket) ? r.bracket : r.nearest * 4), 0);
            if (!best || rank < best.rank || (rank === best.rank && score < best.score)) {
                best = { rank, score, od, results, label: labelForPositions(od.items, results.map((r) => r.pos)) };
            }
        });
        return best;
    }

    /** 부재 규칙 이름: 'girder'(거더 규칙) | 'normal'(보통 폭 규칙) */
    function memberRule(name) {
        return isGirderMember(name) ? 'girder' : 'normal';
    }

    /** 계산 방식이 바뀌면 올림 → 화면이 저장된 행·열 위치를 다시 계산함 */
    const GRID_LOC_ALGO = 7; // 4: 끝 선 바깥 ~X1 / X7~, 5: 열/행 구분 「/」, 6: 구역(한 도면 여러 층)마다 따로, 7: 앞 알파벳 순(X/Y)

    function roundPts(pts) {
        return pts.map((p) => `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`).join(';');
    }

    /** 행·열 선 내용 지문(선 추가·삭제·이동·이름·번호·폭·머리글이 바뀌면 달라짐) */
    function gridSignature(rawGrid) {
        const grid = normalizeGrid(rawGrid);
        const parts = [];
        const zones = grid.zones || [];
        zones.forEach((z) => parts.push(`z|${z.name}|${roundPts([{ x: z.rect.x1, y: z.rect.y1 }, { x: z.rect.x2, y: z.rect.y2 }])}${z.angle ? `|a${z.angle}` : ''}${z.poly ? `|p${roundPts(z.poly)}` : ''}`));
        (grid.groups || []).forEach((g) => {
            // 번호 방식은 글자일 때만 붙임(숫자 그룹 지문은 예전과 같아 저장된 위치를 다시 계산하지 않음)
            parts.push(`g${g.axis}|${g.prefix}|${g.start}|${g.band}${g.zoneId ? `|z${zones.findIndex((z) => z.id === g.zoneId)}` : ''}${g.numbering ? `|n${g.numbering}` : ''}${g.reverse ? '|r' : ''}${normalizeSkip(g.skip).length ? `|s${normalizeSkip(g.skip).join('.')}` : ''}`);
            (g.lines || []).forEach((ln) => {
                parts.push(`l${ln.seq}|${ln.label || ''}|${ln.band != null ? ln.band : ''}|${roundPts(ln.pts)}${Number.isInteger(ln.num) ? `|N${ln.num}` : ''}`);
            });
        });
        const str = parts.join('#');
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619) >>> 0;
        }
        return `${grid.groups.length}.${str.length}.${h.toString(36)}`;
    }

    /** 결함 하나의 계산 입력 지문(계산 방식 + 선 지문 + 부재 규칙 + 점) — 같으면 다시 계산할 필요 없음 */
    function gridLocStamp(sig, pointsImg, member) {
        return `${GRID_LOC_ALGO}|${sig}|${memberRule(member)}|${roundPts(sanitizePts(pointsImg))}`;
    }

    /** 거더: 한 축은 가장 가까운 선 이름 하나, 다른 축은 범위 */
    function girderLocation(grid, pts, ctx) {
        const center = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
        const info = {};
        AXES.forEach((ax) => { info[ax] = pickAxis(grid, ax, [center], ctx, { forceRange: true }); });
        if (!info.col && !info.row) return '';
        let snap = null;
        if (pts.length > 1) {
            const dp = pts.map((p) => toDisplay(p, ctx.rot, ctx.w, ctx.h));
            const w = Math.max(...dp.map((q) => q.x)) - Math.min(...dp.map((q) => q.x));
            const h = Math.max(...dp.map((q) => q.y)) - Math.min(...dp.map((q) => q.y));
            if (w > h * 1.5 && info.row) snap = 'row';
            else if (h > w * 1.5 && info.col) snap = 'col';
        }
        if (!snap) {
            if (info.col && info.row) snap = info.col.results[0].nearest <= info.row.results[0].nearest ? 'col' : 'row';
            else snap = info.col ? 'col' : 'row';
        }
        return joinAxisParts(AXES.map((ax) => {
            const b = info[ax];
            if (!b) return '';
            if (ax === snap) {
                const r = b.results[0];
                return b.od.items[r.nearestIdx].name;
            }
            return locateAxis(grid, ax, pts, ctx, { forceRange: true });
        }));
    }

    /**
     * 마킹 점(들) → 「X1~X2/Y1~Y2」. ctx: { rot, w, h }
     * opts: { member: 부재 명칭 } 또는 { girder: true } / { forceRange: true }(폭 무시·늘 범위 — 거더 규칙 안에서만 씀)
     *   — 거더면 폭 먼저, 어느 폭에도 안 들 때만 가까운 선 하나 + 다른 축 범위. 그 밖의 부재(슬래브·보(B) 포함)는 보통 폭 규칙
     */
    function computeGridLocation(rawGrid, pointsImg, ctx, opts) {
        const pts = sanitizePts(pointsImg);
        if (!pts.length) return '';
        // 구역이 있으면 마킹이 든 구역의 선만(구역 밖이면 구역 없는 선만) — 번호도 구역마다 따로
        const grid = restrictGridToZone(normalizeGrid(rawGrid), pts);
        const c = { rot: num(ctx && ctx.rot, 0), w: num(ctx && ctx.w, 4000), h: num(ctx && ctx.h, 3000) };
        const o = opts || {};
        const girder = o.girder != null ? !!o.girder : (o.forceRange == null && isGirderMember(o.member));
        if (girder) {
            // 폭 안(영역은 전체가 한 선 폭 안)인 축이 하나라도 있으면 보통 규칙 그대로, 아니면 가까운 선에 붙임
            const normal = {};
            let girderInBand = false;
            AXES.forEach((ax) => {
                const b = pickAxis(grid, ax, pts, c, { forceRange: false });
                normal[ax] = b ? b.label : '';
                if (b && b.results.length && b.results.every((r) => Number.isInteger(r.pos) && r.pos === b.results[0].pos)) girderInBand = true;
            });
            if (girderInBand) return joinAxisParts(AXES.map((ax) => normal[ax]));
            return girderLocation(grid, pts, c);
        }
        const lo = { forceRange: !!o.forceRange };
        return joinAxisParts(AXES.map((ax) => locateAxis(grid, ax, pts, c, lo)));
    }

    /**
     * 위치 글자 자동 입력 — 사용자가 직접 쓴 글은 덮지 않는다.
     * detail: 지금 위치(층 제외), prevAuto: 지난번 자동으로 넣은 글자, nextAuto: 새로 계산한 글자
     * → { detail, auto } (auto가 ''이면 더 이상 자동 추적 안 함)
     */
    function applyAutoLocation(detail, prevAuto, nextAuto) {
        const cur = String(detail == null ? '' : detail).trim();
        const prev = String(prevAuto == null ? '' : prevAuto).trim();
        const next = String(nextAuto == null ? '' : nextAuto).trim();
        const tracked = prev && (cur === prev || cur.startsWith(prev + ' '));
        if (!cur) return next ? { detail: next, auto: next } : { detail: '', auto: '' };
        if (!tracked) return { detail: cur, auto: '' };
        const rest = cur.slice(prev.length).trim();
        if (!next) return { detail: rest, auto: '' };
        return { detail: rest ? `${next} ${rest}` : next, auto: next };
    }

    // ---- 결함 칸 구조: 행·열(gridLoc)과 상세 위치(실 이름) ----
    /** 예전 실험 데이터: 상세 위치 앞에 붙은 자동 칸 이름을 떼어냄 → { grid, room } */
    function splitLegacyGridLocation(detail, legacyAuto) {
        const cur = String(detail == null ? '' : detail).trim();
        const auto = String(legacyAuto == null ? '' : legacyAuto).trim();
        if (auto && (cur === auto || cur.startsWith(auto + ' '))) return { grid: auto, room: cur.slice(auto.length).trim() };
        return { grid: '', room: cur };
    }

    /**
     * 상세 위치 글에서 행·열 표기만 뺀 나머지(실 이름·위치는 그대로) — 2026-10-31
     * o.known: 그 결함의 행·열 값(그대로 일치하는 글자를 뺌), o.prefixes: 그 층 선 머리글자(기본 X·Y).
     * 머리글자가 맞는 표기만 뺀다: X4, X4~X5, X4~X5/Y1~Y2, X1-Y2, X1,Y2. 「기둥 C1 하부」의 C1은 안 건드린다.
     */
    /** 2026-11-18 그 층 모든 선의 화면 이름(직접 붙인 이름 또는 머리글자+번호 자동 이름 G1·GA …) — 상세위치 행·열 지우기용 */
    function gridLineNames(rawGrid) {
        const out = [];
        try {
            (normalizeGrid(rawGrid).groups || []).forEach((g) => {
                orderedLines(g, { rot: 0, w: 4000, h: 3000 }).items.forEach((it) => { if (it.name) out.push(String(it.name)); });
            });
        } catch (e) { /* 이름을 못 구하면 X·Y·머리글자 규칙만 */ }
        return out;
    }

    function stripGridTextFromDetail(detail, o) {
        const x = o || {};
        let text = String(detail == null ? '' : detail).trim();
        if (!text) return '';
        (x.known || []).forEach((k) => {
            const g = String(k == null ? '' : k).trim();
            if (!g) return;
            [g].concat(g.split(/\s*,\s*/)).filter(Boolean).forEach((s) => { text = text.split(s).join(' '); });
        });
        const prefixes = ['X', 'Y'].concat(x.prefixes || [])
            .map((p) => String(p == null ? '' : p).trim()).filter(Boolean)
            .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // 2026-11-18 o.names: 그 층 선 이름(직접 붙인 이름 W1·WA 등) — 머리글자+숫자 꼴이 아니어도 지운다(광주글로벌모터스)
        const names = Array.from(new Set((x.names || []).map((n) => String(n == null ? '' : n).trim()).filter(Boolean)))
            .sort((a, b) => b.length - a.length);
        const tails = new Set();
        names.forEach((n) => { for (let i = 1; i < n.length; i += 1) tails.add(n.slice(i)); });
        const full = names.map(esc).concat([`(?:${Array.from(new Set(prefixes)).join('|')})\\d+`]).join('|');
        // 한 칸: 이름 전체 · 짧은 표기(X1~2의 2, WC~D의 D, 머리글자 뺀 「1~2/GA」의 1) · 숫자, 뒤에 붙은 보조 번호(GA-1, GF1)
        const tok = `(?:(?:${full})|${Array.from(tails).sort((a, b) => b.length - a.length).map(esc).concat(['\\d+']).join('|')})(?:-?\\d+)?`;
        // 열린 범위(W7~, ~W1)도 한 덩어리
        const range = `(?:${tok}(?:\\s*~(?:\\s*${tok})?)?|~\\s*${tok})`;
        const re = new RegExp(`(^|[^A-Za-z0-9])(${range}(?:\\s*[/,\\-]\\s*${range})*)(?![A-Za-z0-9])`, 'gi');
        // 지우는 건 이름 전체가 하나라도 든 덩어리, 또는 「~C」처럼 ~ 뒤 글자 — 「101호」「A동」의 숫자·글자만으로는 안 지움
        const hasFull = new RegExp(`(?:^|[^A-Za-z0-9])(?:${full})(?![A-Za-z])`, 'i');
        text = text.replace(re, (m, pre, body) => ((hasFull.test(body) || /~\s*[A-Za-z]/.test(body)) ? `${pre} ` : m));
        return text.replace(/\(\s*\)/g, ' ')
            .replace(/\s+/g, ' ')
            .replace(/^[\s,/·-]+|[\s,/·-]+$/g, '')
            .trim();
    }

    /**
     * 2026-11-06 행·열 표기만 짧게: X01 → X1, X1~X2 → X1~2. 저장값은 그대로(바꾸면 전 마킹이 수정된 것으로 올라간다).
     * 머리글자가 다른 범위(A1~B2)·글자가 붙은 이름(X3a)·숫자뿐인 범위(1~2)는 그대로.
     */
    function compactGridLoc(text) {
        const trimZero = (name) => name.replace(/^([^\d~]*)0+(\d+)$/, '$1$2');
        return String(text == null ? '' : text).replace(/[^,/\s]+/g, (seg) => {
            const parts = seg.split('~');
            if (parts.length !== 2) return trimZero(seg);
            const a = trimZero(parts[0]);
            const b = trimZero(parts[1]);
            const ma = a.match(/^([^\d]+)(\d+)$/);
            const mb = b.match(/^([^\d]+)(\d+)$/);
            return (ma && mb && ma[1] === mb[1]) ? `${a}~${mb[2]}` : `${a}~${b}`;
        });
    }

    /** 위치 칸 두 줄: 행·열 → 다음 줄 실 이름. 하나만 있으면 한 줄 */
    // roomFirst: 실 이름 → 다음 줄 행·열 (2026-10-30 1·2종 한글 출력 요청)
    function formatLocationCell(grid, room, roomFirst) {
        const g = String(grid == null ? '' : grid).trim();
        const r = String(room == null ? '' : room).trim();
        if (g && r) return roomFirst ? `${r}\n${g}` : `${g}\n${r}`;
        return g || r;
    }

    /**
     * 한글/PDF 상태조사표 위치 칸. 행·열이 없으면 ''(→ 부르는 쪽이 예전 출력 그대로)
     * o: { gridLoc, legacyAuto, zoneLoc(구역 이름), detail(층을 뺀 상세 위치) } — 구역 이름은 상세 위치 앞에 붙는다
     */
    function reportLocationCell(o) {
        const x = o || {};
        let grid = String(x.gridLoc == null ? '' : x.gridLoc).trim();
        let room = String(x.detail == null ? '' : x.detail).trim();
        if (x.legacyAuto) {
            const sp = splitLegacyGridLocation(room, x.legacyAuto);
            if (sp.grid) {
                room = sp.room;
                if (!grid) grid = sp.grid;
            }
        }
        const zone = String(x.zoneLoc == null ? '' : x.zoneLoc).trim();
        if (!grid && !zone) return '';
        room = joinZoneRoom(zone, room, x.maxUnits, x.measure);
        if (!grid) return room;
        grid = compactGridLoc(grid);
        if (Number(x.maxUnits) > 0) grid = splitGridLocLines(grid, x.maxUnits, x.measure).join('\n');
        return formatLocationCell(grid, room, !!x.roomFirst);
    }

    // ---- 한글/PDF 위치 칸 줄나눔: 행·열이 칸 폭을 넘을 때만 '/' 뒤(여러 쌍이면 ', ' 뒤 먼저)에서 줄바꿈 ----
    /** 글자 폭 어림(em, 1 = 글자 크기): 영문 대문자 0.62 · 그 밖의 영문·숫자·~·/ 0.55 · 공백 0.3 · 한글 등 1 */
    function gridLocTextEm(text) {
        let n = 0;
        Array.from(String(text == null ? '' : text)).forEach((ch) => {
            if (ch === ' ') n += 0.3;
            else if (/[A-Z]/.test(ch)) n += 0.62;
            else if (/[\u0021-\u007E]/.test(ch)) n += 0.55;
            else n += 1;
        });
        return n;
    }

    /**
     * 칸 한 줄에 들어가는 폭(em). o: { cellWidth, marginLeft, marginRight, fontHeight(HWPUNIT), safety }
     * (칸 폭 − 좌우 여백) ÷ 글자 크기 × 안전 여유(기본 0.92). 알 수 없으면 0
     */
    function cellTextUnits(o) {
        const x = o || {};
        const w = Number(x.cellWidth) || 0;
        const fh = Number(x.fontHeight) || 0;
        if (w <= 0 || fh <= 0) return 0;
        const usable = w - (Number(x.marginLeft) || 0) - (Number(x.marginRight) || 0);
        if (usable <= 0) return 0;
        const safety = Number(x.safety) > 0 ? Number(x.safety) : 0.92;
        return (usable / fh) * safety;
    }

    /**
     * 행·열 글자를 칸 폭(maxUnits em)에 맞춰 줄 배열로. 들어가면 한 줄 그대로.
     * 넘치면: 쌍(', ' 구분)을 통째로 먼저 옮기고, 한 쌍이 혼자서도 넘치면 그 쌍만 '/' 뒤에서 나눔.
     * 'A1~A2' 같은 토큰 중간은 절대 안 자름('/'는 윗줄 끝, ','도 윗줄 끝에 남김). 빈 줄 없음
     */
    function splitGridLocLines(grid, maxUnits, measure) {
        const g = String(grid == null ? '' : grid).replace(/\s+/g, ' ').trim();
        if (!g) return [];
        const m = typeof measure === 'function' ? measure : gridLocTextEm;
        const max = Number(maxUnits);
        if (!(max > 0) || m(g) <= max) return [g];
        const pairs = g.split(/\s*,\s*/).filter(Boolean);
        const atoms = [];
        pairs.forEach((p, pi) => {
            const lastPair = pi === pairs.length - 1;
            const tail = lastPair ? '' : ',';
            if (m(p + tail) <= max || p.indexOf('/') < 0) {
                atoms.push({ text: p + tail, pairEnd: !lastPair });
                return;
            }
            const segs = p.split('/').map((x) => x.trim());
            segs.forEach((s, si) => {
                const segLast = si === segs.length - 1;
                const text = s + (segLast ? tail : '/');
                if (text) atoms.push({ text, pairEnd: segLast && !lastPair });
            });
        });
        const lines = [];
        let cur = '';
        let prevPairEnd = false;
        atoms.forEach((a) => {
            if (!cur) {
                cur = a.text;
            } else {
                const cand = cur + (prevPairEnd ? ' ' : '') + a.text;
                if (m(cand) <= max) cur = cand;
                else {
                    lines.push(cur);
                    cur = a.text;
                }
            }
            prevPairEnd = a.pairEnd;
        });
        if (cur) lines.push(cur);
        return lines;
    }

    /**
     * PDF(HTML) 위치 칸 첫 줄: 쌍마다 inline-block(쉼표 뒤에서 먼저 넘어감), 쌍 안은 '/' 뒤에만 줄바꿈 허용(<wbr>)
     * esc: HTML 이스케이프 함수
     */
    function gridLocBreakableHtml(grid, esc) {
        const e = typeof esc === 'function' ? esc : (s) => String(s);
        const g = String(grid == null ? '' : grid).replace(/\s+/g, ' ').trim();
        if (!g) return '';
        const pairs = g.split(/\s*,\s*/).filter(Boolean);
        return pairs.map((p, i) => {
            const text = p + (i < pairs.length - 1 ? ',' : '');
            return `<span style="display:inline-block;">${text.split('/').map((s) => e(s)).join('/<wbr>')}</span>`;
        }).join(' ');
    }

    // ---- 편집 ----
    /** 점 p를 지나는 선(화면 각도 angle)을 도면 경계까지 */
    /** bounds(선택): 구역 사각형 { x1, y1, x2, y2, angle? } — 주면 도면 경계 대신 구역 경계까지(angle이 있으면 돌린 사각형 경계) */
    function makeLineThrough(pImg, axis, angleDeg, ctx, bounds) {
        const dDisp = dirFromAngle(axis, angleDeg);
        const d = norm(vecToImage(dDisp, ctx.rot));
        const bx = bounds && [bounds.x1, bounds.y1, bounds.x2, bounds.y2].every((v) => Number.isFinite(Number(v)))
            ? { x1: Number(bounds.x1), y1: Number(bounds.y1), x2: Number(bounds.x2), y2: Number(bounds.y2) }
            : { x1: 0, y1: 0, x2: ctx.w, y2: ctx.h };
        const w = bx.x2 - bx.x1;
        const h = bx.y2 - bx.y1;
        // 돌린 구역: 점·방향을 돌리기 전 사각형 기준으로 옮겨 자른다(회전은 길이를 안 바꾸므로 t는 그대로 쓴다)
        const clipAngle = bounds ? num(bounds.angle, 0) : 0;
        const clipP = clipAngle ? rotatePointDeg(pImg, rectCenter(bx), -clipAngle) : pImg;
        const clipD = clipAngle ? rotatePointDeg(d, { x: 0, y: 0 }, -clipAngle) : d;
        let t0 = -Infinity;
        let t1 = Infinity;
        [[clipP.x, clipD.x, bx.x1, bx.x2], [clipP.y, clipD.y, bx.y1, bx.y2]].forEach(([p0, dv, lo, hi]) => {
            if (Math.abs(dv) < 1e-9) return;
            const a = (lo - p0) / dv;
            const b = (hi - p0) / dv;
            t0 = Math.max(t0, Math.min(a, b));
            t1 = Math.min(t1, Math.max(a, b));
        });
        // 다각형 구역: 누른 점이 든 구간(앞뒤로 가장 가까운 변)까지만 — 오목한 모양의 움푹 들어간 곳을 넘지 않게
        const clipPoly = bounds && Array.isArray(bounds.poly) && bounds.poly.length >= 3 ? bounds.poly : null;
        if (clipPoly) {
            let back = -Infinity;
            let front = Infinity;
            clipPoly.forEach((a, i) => {
                const b = clipPoly[(i + 1) % clipPoly.length];
                const ex = b.x - a.x;
                const ey = b.y - a.y;
                const den = clipD.x * ey - clipD.y * ex;
                if (Math.abs(den) < 1e-9) return;
                const t = ((a.x - clipP.x) * ey - (a.y - clipP.y) * ex) / den;
                const u = ((a.x - clipP.x) * clipD.y - (a.y - clipP.y) * clipD.x) / den;
                if (u < -1e-9 || u > 1 + 1e-9) return;
                if (t <= 0 && t > back) back = t;
                if (t >= 0 && t < front) front = t;
            });
            if (Number.isFinite(back) && Number.isFinite(front) && front - back >= 1) {
                t0 = back;
                t1 = front;
            }
        }
        if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 - t0 < 1) {
            const L = Math.hypot(w, h) / 2;
            t0 = -L;
            t1 = L;
        }
        return {
            id: uid('gl'),
            pts: [
                { x: pImg.x + d.x * t0, y: pImg.y + d.y * t0 },
                { x: pImg.x + d.x * t1, y: pImg.y + d.y * t1 }
            ]
        };
    }

    /**
     * 2026-10-21 「순서 뒤집기」 — 선 위치는 그대로, 번호 순서(seq)만 거꾸로(1,2,3 → 3,2,1 / A,B,C → C,B,A).
     * 개별 이름을 준 선은 이름 그대로. 반환: 되돌리기용 이전 seq 목록 [{ id, seq }]
     */
    function reverseLineOrder(group) {
        if (!group || !Array.isArray(group.lines)) return [];
        const prev = group.lines.map((ln) => ({ id: ln.id, seq: ln.seq }));
        const ranks = numberRanks(group.lines);
        const n = ranks.size;
        group.lines.forEach((ln) => { ln.seq = n - ranks.get(ln); });
        return prev;
    }

    /** reverseLineOrder 되돌리기 */
    function restoreLineSeqs(group, prev) {
        if (!group || !Array.isArray(prev)) return false;
        const m = new Map(prev.map((p) => [p.id, p.seq]));
        group.lines.forEach((ln) => {
            if (!m.has(ln.id)) return;
            const s = m.get(ln.id);
            if (Number.isFinite(s)) ln.seq = s; else delete ln.seq;
        });
        return true;
    }

    /**
     * 2026-11-04 행·열 간격을 전체 비율로 늘리거나 줄임.
     * 선마다 「그룹 방향에 수직인 위치(offset)」를 기준 선에서 factor배로 — 선은 통째로(각도·꺾임 그대로) 평행 이동한다.
     * anchor: { lineId } 그 선 고정 / 'first' 첫 선(열: 맨 왼쪽, 행: 맨 위) / 'last' 끝 선 / 'center' 가운데(양쪽으로 벌어짐). 못 찾으면 첫 선.
     * factor는 0.1~5로 제한. 반환: 되돌리기용 이전 좌표 [{ id, pts }] (옮길 선이 없으면 빈 배열)
     */
    function scaleSpacing(group, factor, ctx, anchor) {
        if (!group || !Array.isArray(group.lines)) return [];
        const k = Math.max(0.1, Math.min(5, num(factor, 1)));
        if (!(k > 0) || Math.abs(k - 1) < 1e-9) return [];
        const od = orderedLines(group, ctx);
        const items = od.items;
        if (items.length < 2) return [];
        let aOff = items[0].offset;
        const mode = anchor && typeof anchor === 'object' ? 'line' : anchor;
        if (mode === 'last') aOff = items[items.length - 1].offset;
        else if (mode === 'center') aOff = (items[0].offset + items[items.length - 1].offset) / 2;
        else if (mode === 'line') {
            const hit = items.find((it) => it.line.id === anchor.lineId);
            if (hit) aOff = hit.offset;
        }
        const prev = [];
        items.forEach((it) => {
            const shift = (it.offset - aOff) * (k - 1);
            if (Math.abs(shift) < 1e-9) return;
            prev.push({ id: it.line.id, pts: it.line.pts.map((p) => ({ x: p.x, y: p.y })) });
            it.line.pts = it.ptsDisp.map((p) => {
                const v = { x: p.x + od.N.x * shift, y: p.y + od.N.y * shift };
                const q = toImage(v, ctx.rot, ctx.w, ctx.h);
                return { x: roundTo(q.x, 2), y: roundTo(q.y, 2) };
            });
        });
        return prev;
    }

    /** scaleSpacing 되돌리기: [{ id, pts }]를 그룹의 같은 선에 되돌림 */
    function restoreLinePts(group, prev) {
        if (!group || !Array.isArray(prev)) return false;
        const m = new Map(prev.map((p) => [p.id, p.pts]));
        (group.lines || []).forEach((ln) => {
            if (m.has(ln.id)) ln.pts = m.get(ln.id).map((p) => ({ x: p.x, y: p.y }));
        });
        return true;
    }

    /** 한 번만: 지금 화면 기준 위치 순서(왼→오른 / 위→아래)로 번호를 다시 매김 */
    function renumberBySpatialOrder(group, ctx) {
        const od = orderedLines(group, ctx);
        od.items.forEach((it, i) => { it.line.seq = i + 1; });
        const order = new Map(od.items.map((it, i) => [it.line, i]));
        group.lines.sort((x, y) => (order.has(x) ? order.get(x) : 1e9) - (order.has(y) ? order.get(y) : 1e9));
        return group;
    }

    function lineAngle(line, axis, ctx) {
        const pts = line.pts || [];
        if (pts.length < 2) return 0;
        const a = toDisplay(pts[0], ctx.rot, ctx.w, ctx.h);
        const b = toDisplay(pts[pts.length - 1], ctx.rot, ctx.w, ctx.h);
        return angleFromDir(axis, { x: b.x - a.x, y: b.y - a.y });
    }

    /** 선을 가운데를 중심으로 각도 맞춤 (꺾은선은 전체를 회전) */
    function setLineAngle(line, axis, angleDeg, ctx) {
        const pts = line.pts || [];
        if (pts.length < 2) return line;
        const cur = lineAngle(line, axis, ctx);
        let delta = (num(angleDeg, cur) - cur) * Math.PI / 180;
        // 화면 시계 방향 회전 → 이미지 좌표에서도 회전 방향은 같다(회전·평행이동만)
        const c = pts.reduce((acc, p) => ({ x: acc.x + p.x / pts.length, y: acc.y + p.y / pts.length }), { x: 0, y: 0 });
        const cos = Math.cos(delta);
        const sin = Math.sin(delta);
        line.pts = pts.map((p) => {
            const dx = p.x - c.x;
            const dy = p.y - c.y;
            return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
        });
        return line;
    }

    function distToSegment(p, a, b) {
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const L2 = vx * vx + vy * vy;
        let t = L2 > 0 ? ((p.x - a.x) * vx + (p.y - a.y) * vy) / L2 : 0;
        t = Math.max(0, Math.min(1, t));
        const q = { x: a.x + vx * t, y: a.y + vy * t };
        return { dist: Math.hypot(p.x - q.x, p.y - q.y), q, t };
    }

    // ---- 2026-11-27 구역 안에서는 다른 구역(구역 밖 포함)의 선을 숨김 ----
    // 「행열 구역 설정하면 해당 구역 내부에는 선이 사라지게」: 마킹 위치는 이미 그 자리 구역의 그룹만으로 계산하므로(restrictGridToZone)
    // 화면에서도 선은 「그 선이 쓰이는 곳」 — 그 자리의 구역(zoneAt)이 선 그룹의 구역과 같은 곳 — 에서만 보이게 한다. 저장된 선은 그대로.

    /** 구역 테두리(도면 좌표 꼭짓점들) */
    function zoneOutlineWorld(z) {
        if (!z || !z.rect) return [];
        if (z.poly && z.poly.length >= 3) return zoneWorldPoly(z);
        const r = z.rect;
        return [{ x: r.x1, y: r.y1 }, { x: r.x2, y: r.y1 }, { x: r.x2, y: r.y2 }, { x: r.x1, y: r.y2 }].map((p) => zoneWorldPoint(z, p));
    }

    /**
     * 다른 구역의 꼭짓점·변(테두리) 및 행·열 선 꼭짓점에 스냅한다.
     * 우선순위: ① 구역 꼭짓점 / extraVertices ② 행·열 선 꼭짓점 ③ 구역 변(테두리) 위 가장 가까운 점.
     * 반환: { x, y, kind: 'vertex' | 'edge', dist } | null
     */
    function snapPointToGrid(grid, p, opts) {
        if (!grid || !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
        const o = opts || {};
        const vTol = o.vertexTol != null ? o.vertexTol : 12;
        const eTol = o.edgeTol != null ? o.edgeTol : 9;
        const excludeId = o.excludeZoneId || null;
        const zones = (grid.zones || []).filter((z) => z && z.rect && (!excludeId || z.id !== excludeId));

        // 1) 구역 꼭짓점 + 추가 후보(예: 다각형 찍기 첫 점)
        let bestV = null;
        const tryVertex = (q) => {
            if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y)) return;
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            if (d <= vTol && (!bestV || d < bestV.dist)) {
                bestV = { x: q.x, y: q.y, kind: 'vertex', dist: d };
            }
        };
        const outlines = zones.map((z) => zoneOutlineWorld(z));
        outlines.forEach((pts) => pts.forEach(tryVertex));
        if (Array.isArray(o.extraVertices)) o.extraVertices.forEach(tryVertex);
        if (bestV) return bestV;

        // 2) 행·열 선 꼭짓점
        (grid.groups || []).forEach((g) => {
            (g.lines || []).forEach((ln) => {
                (ln.pts || []).forEach(tryVertex);
            });
        });
        if (bestV) return bestV;

        // 3) 구역 변(테두리) 위 투영
        let bestE = null;
        outlines.forEach((pts) => {
            const n = pts.length;
            if (n < 2) return;
            for (let i = 0; i < n; i++) {
                const res = distToSegment(p, pts[i], pts[(i + 1) % n]);
                if (res.dist <= eTol && (!bestE || res.dist < bestE.dist)) {
                    bestE = { x: res.q.x, y: res.q.y, kind: 'edge', dist: res.dist };
                }
            }
        });
        return bestE;
    }

    /**
     * 구역을 통째로 옮길 때 이동한 각 꼭짓점을 다른 구역 꼭짓점·변에 스냅한다.
     * vertex가 edge보다 우선, 같은 종류면 거리가 가장 가까운 후보를 택한다.
     * 반환: { dx, dy, hit }
     */
    function snapZoneMove(grid, movingWorldPts, dx, dy, opts) {
        if (!grid || !Array.isArray(movingWorldPts) || !movingWorldPts.length) return { dx, dy, hit: null };
        let best = null;
        for (let i = 0; i < movingWorldPts.length; i++) {
            const v = movingWorldPts[i];
            if (!v) continue;
            const cand = { x: v.x + dx, y: v.y + dy };
            const hit = snapPointToGrid(grid, cand, opts);
            if (!hit) continue;
            if (!best) {
                best = { cand, hit };
            } else {
                const bestIsV = best.hit.kind === 'vertex';
                const hitIsV = hit.kind === 'vertex';
                if ((hitIsV && !bestIsV) || (hitIsV === bestIsV && hit.dist < best.hit.dist)) {
                    best = { cand, hit };
                }
            }
        }
        if (!best) return { dx, dy, hit: null };
        return {
            dx: dx + (best.hit.x - best.cand.x),
            dy: dy + (best.hit.y - best.cand.y),
            hit: best.hit
        };
    }

    /** 이 점에서 이 그룹 선이 보이나(쓰이나) — 그 자리 구역이 그룹 구역과 같을 때 */
    function groupActiveAt(grid, group, p) {
        if (!grid || !(grid.zones || []).length) return true;
        const z = zoneAt(grid, p);
        return (z ? z.id : null) === ((group && group.zoneId) || null);
    }

    /** 꼭짓점이 보이나 — 구역 경계 위 끝점(돌린 구역의 계산 오차 포함)은 이웃 쪽으로 조금 들어간 자리도 본다 */
    function vertexVisible(grid, group, line, vi) {
        const pts = (line && line.pts) || [];
        const q = pts[vi];
        if (!q) return false;
        if (groupActiveAt(grid, group, q)) return true;
        return [pts[vi - 1], pts[vi + 1]].some((n) => {
            if (!n) return false;
            const L = Math.hypot(n.x - q.x, n.y - q.y);
            if (!(L > 0)) return false;
            const e = Math.min(0.5, L / 2) / L;
            return groupActiveAt(grid, group, { x: q.x + (n.x - q.x) * e, y: q.y + (n.y - q.y) * e });
        });
    }

    /**
     * 선에서 보이는 부분들 → [[점…], …] (각각 이어진 꺾은선). 구역이 없으면 [line.pts] 그대로.
     * 선분마다 구역 테두리와 만나는 자리에서 자르고, 잘린 토막의 가운데가 그룹 구역에 들면 남긴다.
     */
    function visibleLineParts(grid, group, line) {
        const pts = (line && line.pts) || [];
        if (pts.length < 2) return [];
        const zones = (grid && grid.zones) || [];
        if (!zones.length) return [pts];
        const outlines = zones.map(zoneOutlineWorld).filter((o) => o.length >= 3);
        const parts = [];
        let cur = null;
        const push = (p) => {
            const last = cur[cur.length - 1];
            if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1e-6) cur.push({ x: p.x, y: p.y });
        };
        for (let i = 0; i < pts.length - 1; i++) {
            const a = pts[i];
            const b = pts[i + 1];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const ts = [0, 1];
            outlines.forEach((o) => {
                o.forEach((c, k) => {
                    const d = o[(k + 1) % o.length];
                    const ex = d.x - c.x;
                    const ey = d.y - c.y;
                    const den = dx * ey - dy * ex;
                    if (Math.abs(den) < 1e-12) return;
                    const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / den;
                    const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / den;
                    if (t > 0 && t < 1 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(t);
                });
            });
            ts.sort((x, y) => x - y);
            for (let k = 0; k < ts.length - 1; k++) {
                const t0 = ts[k];
                const t1 = ts[k + 1];
                if (t1 - t0 < 1e-9) continue;
                const tm = (t0 + t1) / 2;
                const on = groupActiveAt(grid, group, { x: a.x + dx * tm, y: a.y + dy * tm });
                if (!on) {
                    if (cur && cur.length >= 2) parts.push(cur);
                    cur = null;
                    continue;
                }
                if (!cur) cur = [];
                push({ x: a.x + dx * t0, y: a.y + dy * t0 });
                push({ x: a.x + dx * t1, y: a.y + dy * t1 });
            }
        }
        if (cur && cur.length >= 2) parts.push(cur);
        return parts;
    }

    // ---- 2026-11-27 구역 안에서 자동 잡기 ----
    /** 선분 [x1,y1,x2,y2]를 사각형 r 안으로 자름(Liang–Barsky) → 잘린 선분 또는 null */
    function clipSegToRect(s, r) {
        let t0 = 0;
        let t1 = 1;
        const x1 = s[0], y1 = s[1];
        const dx = s[2] - x1;
        const dy = s[3] - y1;
        const sides = [[-dx, x1 - r.x1], [dx, r.x2 - x1], [-dy, y1 - r.y1], [dy, r.y2 - y1]];
        for (let i = 0; i < 4; i++) {
            const pv = sides[i][0];
            const qv = sides[i][1];
            if (Math.abs(pv) < 1e-12) {
                if (qv < 0) return null;
                continue;
            }
            const t = qv / pv;
            if (pv < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
            else { if (t < t0) return null; if (t < t1) t1 = t; }
        }
        if (t1 - t0 < 1e-9) return null;
        return [x1 + dx * t0, y1 + dy * t0, x1 + dx * t1, y1 + dy * t1];
    }

    /**
     * 자동 잡기 입력(도면 전체의 선분·작은 선분·글자, 이미지 좌표)을 구역 하나로 잘라 구역 기준 좌표로 옮긴다.
     * 돌린 구역은 돌리기 전 사각형 기준(구역과 같이 돈 건물이 똑바로 선 좌표)으로, 원점은 사각형 왼위.
     * 반환: { data, dims, toWorld(p) } — 찾은 결과 점은 toWorld로 도면 좌표로 되돌린다. 구역이 이상하면 null.
     */
    function zoneDetectionInput(zone, data) {
        if (!zone || !zone.rect) return null;
        const r = zone.rect;
        const w = r.x2 - r.x1;
        const h = r.y2 - r.y1;
        if (!(w > 1 && h > 1)) return null;
        const poly = zone.poly && zone.poly.length >= 3 ? zone.poly : null;
        const inside = (lp) => rectContains(r, lp) && (!poly || pointInPoly(lp, poly));
        const toLocal = (x, y) => zoneLocalPoint(zone, { x, y });
        const segIn = (list) => {
            const out = [];
            (list || []).forEach((s) => {
                if (!s || s.length < 4) return;
                const a = toLocal(num(s[0], NaN), num(s[1], NaN));
                const b = toLocal(num(s[2], NaN), num(s[3], NaN));
                if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return;
                const c = clipSegToRect([a.x, a.y, b.x, b.y], r);
                if (!c) return;
                if (poly && !inside({ x: (c[0] + c[2]) / 2, y: (c[1] + c[3]) / 2 })) return; // 다각형: 가운데가 안쪽인 선분만
                out.push([c[0] - r.x1, c[1] - r.y1, c[2] - r.x1, c[3] - r.y1]);
            });
            return out;
        };
        const ang = num(zone.angle, 0);
        const texts = [];
        (data && data.texts || []).forEach((t) => {
            if (!t) return;
            const lp = toLocal(num(t.x, NaN), num(t.y, NaN));
            if (!Number.isFinite(lp.x) || !Number.isFinite(lp.y) || !inside(lp)) return;
            const o = Object.assign({}, t, { x: lp.x - r.x1, y: lp.y - r.y1 });
            if (ang && Number.isFinite(t.dx) && Number.isFinite(t.dy)) {
                const v = rotatePointDeg({ x: t.dx, y: t.dy }, { x: 0, y: 0 }, -ang);
                o.dx = v.x;
                o.dy = v.y;
            }
            texts.push(o);
        });
        return {
            data: { segments: segIn(data && data.segments), small: segIn(data && data.small), texts },
            dims: { w, h },
            toWorld: (p) => zoneWorldPoint(zone, { x: p.x + r.x1, y: p.y + r.y1 })
        };
    }

    /**
     * 이미지 좌표 기준 가장 가까운 선/꼭짓점. tol: 이미지 좌표 허용 거리.
     * opts.visibleOnly: 구역 때문에 숨긴 부분(visibleLineParts 밖)은 안 잡음 — opts.keepLineId 선은 숨긴 부분도 잡음(고른 선)
     */
    function hitTest(rawGrid, pImg, tol, opts) {
        const grid = rawGrid && rawGrid.groups ? rawGrid : normalizeGrid(rawGrid);
        const o = opts || {};
        const filter = !!(o.visibleOnly && (grid.zones || []).length);
        let bestV = null;
        let bestL = null;
        (grid.groups || []).forEach((g) => {
            (g.lines || []).forEach((ln) => {
                const check = filter && ln.id !== o.keepLineId;
                (ln.pts || []).forEach((q, vi) => {
                    const d = Math.hypot(pImg.x - q.x, pImg.y - q.y);
                    if (check && !vertexVisible(grid, g, ln, vi)) return;
                    if (d <= tol * 1.3 && (!bestV || d < bestV.dist)) bestV = { groupId: g.id, lineId: ln.id, vertexIndex: vi, dist: d };
                });
                for (let i = 0; i < ln.pts.length - 1; i++) {
                    const r = distToSegment(pImg, ln.pts[i], ln.pts[i + 1]);
                    if (check && r.dist <= tol && !groupActiveAt(grid, g, r.q)) continue;
                    if (r.dist <= tol && (!bestL || r.dist < bestL.dist)) {
                        bestL = { groupId: g.id, lineId: ln.id, vertexIndex: null, segIndex: i, dist: r.dist, point: r.q };
                    }
                }
            });
        });
        const best = bestV || bestL;
        return best;
    }

    /** 선 위 가장 가까운 자리에 꺾인 점 추가 → 새 꼭짓점 번호 */
    function insertVertex(line, pImg) {
        let bestI = 0;
        let bestD = Infinity;
        let bestQ = null;
        for (let i = 0; i < line.pts.length - 1; i++) {
            const r = distToSegment(pImg, line.pts[i], line.pts[i + 1]);
            if (r.dist < bestD) {
                bestD = r.dist;
                bestI = i;
                bestQ = r.q;
            }
        }
        line.pts.splice(bestI + 1, 0, { x: bestQ.x, y: bestQ.y });
        return bestI + 1;
    }

    function removeVertex(line, idx) {
        if (!line || line.pts.length <= 2 || idx <= 0 || idx >= line.pts.length - 1) return false;
        line.pts.splice(idx, 1);
        return true;
    }

    function findLine(grid, lineId) {
        for (const g of (grid.groups || [])) {
            const ln = (g.lines || []).find((l) => l.id === lineId);
            if (ln) return { group: g, line: ln };
        }
        return null;
    }

    // ---- 다른 층으로 복사 (2026-09-28) ----
    function roundTo(v, digits) {
        const m = Math.pow(10, digits);
        return Math.round(v * m) / m;
    }

    function countGridLines(rawGrid) {
        return normalizeGrid(rawGrid).groups.reduce((s, g) => s + (g.lines || []).length, 0);
    }

    /**
     * 선 좌표·폭을 도면 크기 비율대로 맞춤(제자리). 좌표는 이미지 px — 가로는 dstW/srcW, 세로는 dstH/srcH.
     * 폭(띠)은 짧은 변 비율. 그룹 기본 폭이 원본 도면의 기본값(짧은 변 0.8%)이면 대상 도면의 기본값으로.
     * 크기 하나라도 모르거나 같으면 그대로. 바뀌면 true
     */
    function scaleGridInPlace(grid, srcW, srcH, dstW, dstH) {
        const sw = num(srcW, 0);
        const sh = num(srcH, 0);
        const dw = num(dstW, 0);
        const dh = num(dstH, 0);
        if (!(sw > 0 && sh > 0 && dw > 0 && dh > 0) || !grid) return false;
        const sx = dw / sw;
        const sy = dh / sh;
        if (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9) return false;
        const sb = Math.min(dw, dh) / Math.min(sw, sh);
        const srcDefault = defaultBand(sw, sh);
        (grid.zones || []).forEach((z) => {
            if (!z || !z.rect) return;
            z.rect = {
                x1: roundTo(z.rect.x1 * sx, 2),
                y1: roundTo(z.rect.y1 * sy, 2),
                x2: roundTo(z.rect.x2 * sx, 2),
                y2: roundTo(z.rect.y2 * sy, 2)
            };
            if (z.poly) {
                z.poly = z.poly.map((p) => ({ x: roundTo(p.x * sx, 2), y: roundTo(p.y * sy, 2) }));
                z.rect = polyBBox(z.poly);
            }
        });
        (grid.groups || []).forEach((g) => {
            (g.lines || []).forEach((ln) => {
                ln.pts = sanitizePts(ln.pts).map((p) => ({ x: roundTo(p.x * sx, 2), y: roundTo(p.y * sy, 2) }));
                if (ln.band != null && ln.band !== '' && Number.isFinite(Number(ln.band))) ln.band = roundTo(Math.max(0, Number(ln.band)) * sb, 1);
            });
            const gb = num(g.band, 0);
            if (gb > 0) g.band = gb === srcDefault ? defaultBand(dw, dh) : roundTo(gb * sb, 1);
        });
        return true;
    }

    /**
     * 2026-11-16 도면 교체 후 「마킹 맞추기」 변환 T(x' = a·x + c·y + e, y' = b·x + d·y + f)를 행·열 선·구역에도 적용(제자리).
     * c·d가 없으면 2점(닮음) 변환으로 보고 c = −b, d = a. 3점(아핀) 변환이면 가로·세로 배율이 다를 수 있다.
     * 마킹과 같은 변환이라 행·열 위치(gridLoc)가 그대로 유지된다. 폭(띠)은 배율만큼. 바뀌면 true
     */
    function transformGridInPlace(grid, T) {
        if (!grid || !T || !Number.isFinite(T.a) || !Number.isFinite(T.b) || !Number.isFinite(T.e) || !Number.isFinite(T.f)) return false;
        const tc = Number.isFinite(T.c) ? T.c : -T.b;
        const td = Number.isFinite(T.d) ? T.d : T.a;
        const sx = Math.hypot(T.a, T.b), sy = Math.hypot(tc, td);
        const s = Math.sqrt(Math.abs(T.a * td - T.b * tc));
        if (!(s > 0)) return false;
        const deg = Math.atan2(T.b, T.a) * 180 / Math.PI;
        const rotated = Math.abs(deg) > 1e-9;
        const map = (p) => ({ x: T.a * p.x + tc * p.y + T.e, y: T.b * p.x + td * p.y + T.f });
        const r2 = (p) => ({ x: roundTo(p.x, 2), y: roundTo(p.y, 2) });
        (grid.zones || []).forEach((z) => {
            if (!z || !z.rect) return;
            const nextAng = normalizeZoneAngle((z.angle || 0) + deg);
            if (z.poly) {
                const world = zoneWorldPoly(z).map(map);
                if (nextAng) z.angle = nextAng; else delete z.angle;
                setZonePolyWorld(z, world);
                z.poly = z.poly.map(r2);
                z.rect = polyBBox(z.poly);
            } else {
                const c = map(rectCenter(z.rect));
                const hw = (z.rect.x2 - z.rect.x1) / 2 * sx;
                const hh = (z.rect.y2 - z.rect.y1) / 2 * sy;
                z.rect = { x1: roundTo(c.x - hw, 2), y1: roundTo(c.y - hh, 2), x2: roundTo(c.x + hw, 2), y2: roundTo(c.y + hh, 2) };
                if (nextAng) z.angle = nextAng; else delete z.angle;
            }
        });
        (grid.groups || []).forEach((g) => {
            (g.lines || []).forEach((ln) => {
                ln.pts = sanitizePts(ln.pts).map((p) => r2(map(p)));
                if (ln.band != null && ln.band !== '' && Number.isFinite(Number(ln.band))) ln.band = roundTo(Math.max(0, Number(ln.band)) * s, 1);
            });
            const gb = num(g.band, 0);
            if (gb > 0) g.band = roundTo(gb * s, 1);
            if (rotated) g.angle = lineAngleFromZoneAngle(num(g.angle, 0) + deg);
        });
        return true;
    }

    /**
     * 다른 층으로 복사할 행·열 설정 — 선(꺾은 점 포함)·그룹·머리글·시작 번호·각도·기본 폭·선 이름·선 폭·번호 순서(seq)·
     * 보이기/자동 입력 설정을 모두 복사하고 그룹·선 id는 새로 만든다(원본과 겹치지 않게).
     * o: { srcW, srcH, dstW, dstH } 도면 크기(이미지 좌표계).
     *  - 둘 다 알면 비율대로 맞추고 refW/refH를 대상 크기로.
     *  - 대상 크기를 모르면 좌표는 그대로 두고 pendingScale(원본 크기)을 남김 → 그 층을 열어 도면 크기를 알 때 resolvePendingScale.
     *  - 원본 크기도 모르면 그대로.
     */
    function cloneGridForFloor(rawSrc, o) {
        const opt = o || {};
        const src = normalizeGrid(rawSrc);
        // 구역도 새 id로(그룹의 zoneId는 새 구역 id로 이어 줌)
        const zoneMap = {};
        const zones = (src.zones || []).map((z) => {
            const nz = { id: uid('gz'), name: z.name, rect: { x1: z.rect.x1, y1: z.rect.y1, x2: z.rect.x2, y2: z.rect.y2 } };
            if (z.floorLabel) nz.floorLabel = z.floorLabel;
            if (z.angle) nz.angle = z.angle;
            if (z.poly) nz.poly = z.poly.map((p) => ({ x: p.x, y: p.y }));
            zoneMap[z.id] = nz.id;
            return nz;
        });
        const out = {
            version: 1,
            visible: src.visible,
            autoLocation: src.autoLocation,
            groups: src.groups.map((g) => {
                const ng = createGroup(g.axis, { prefix: g.prefix, start: g.start, angle: g.angle, band: g.band, numbering: g.numbering, reverse: g.reverse === true, skip: g.skip, zoneId: g.zoneId ? zoneMap[g.zoneId] : '' });
                ng.lines = (g.lines || []).map((ln) => {
                    const line = { id: uid('gl'), pts: ln.pts.map((p) => ({ x: p.x, y: p.y })) };
                    if (Number.isFinite(ln.seq)) line.seq = ln.seq;
                    if (ln.label) line.label = ln.label;
                    if (ln.band != null) line.band = ln.band;
                    if (Number.isInteger(ln.num)) line.num = ln.num;
                    return line;
                });
                return ng;
            })
        };
        if (zones.length) out.zones = zones;
        // 원본이 아직 자기 도면 크기에 못 맞춘 복사본이면 그 좌표 기준은 pendingScale 크기
        const sw = src.pendingScale ? src.pendingScale.w : num(opt.srcW, 0);
        const sh = src.pendingScale ? src.pendingScale.h : num(opt.srcH, 0);
        const dw = num(opt.dstW, 0);
        const dh = num(opt.dstH, 0);
        const srcKnown = sw > 0 && sh > 0;
        const dstKnown = dw > 0 && dh > 0;
        if (srcKnown && dstKnown) {
            scaleGridInPlace(out, sw, sh, dw, dh);
            out.refW = dw;
            out.refH = dh;
        } else if (srcKnown) {
            out.pendingScale = { w: sw, h: sh };
        }
        return out;
    }

    /** 복사해 온 선(pendingScale)을 이 층 도면 크기에 맞춤(제자리). 맞췄으면 true */
    function resolvePendingScale(grid, dstW, dstH) {
        if (!grid || !grid.pendingScale) return false;
        const dw = num(dstW, 0);
        const dh = num(dstH, 0);
        if (!(dw > 0 && dh > 0)) return false;
        scaleGridInPlace(grid, grid.pendingScale.w, grid.pendingScale.h, dw, dh);
        delete grid.pendingScale;
        grid.refW = dw;
        grid.refH = dh;
        return true;
    }

    const api = {
        DEFAULT_PREFIX,
        NUMBERINGS,
        normalizeNumbering,
        seqToLetters,
        lettersToSeq,
        parseNumberToken,
        normalizeSkip,
        parseSkipText,
        formatSkipText,
        groupNumberAt,
        groupSeqLabel,
        AXIS_SEP,
        joinAxisParts,
        GIRDER_MEMBER_RULES,
        isGirderMember,
        memberRule,
        GRID_LOC_ALGO,
        gridSignature,
        gridLocStamp,
        defaultBand,
        createGroup,
        normalizeGrid,
        toDisplay,
        toImage,
        dirFromAngle,
        orderedLines,
        lineBand,
        locateInGroup,
        computeGridLocation,
        applyAutoLocation,
        splitLegacyGridLocation,
        formatLocationCell,
        reportLocationCell,
        zoneNameForParts,
        joinZoneRoom,
        gridLocTextEm,
        cellTextUnits,
        stripGridTextFromDetail,
        gridLineNames,
        compactGridLoc,
        splitGridLocLines,
        gridLocBreakableHtml,
        makeLineThrough,
        addLineToGroup,
        nextSeq,
        renumberBySpatialOrder,
        reverseLineOrder,
        restoreLineSeqs,
        scaleSpacing,
        restoreLinePts,
        lineAngle,
        setLineAngle,
        hitTest,
        visibleLineParts,
        groupActiveAt,
        vertexVisible,
        zoneDetectionInput,
        insertVertex,
        removeVertex,
        findLine,
        signedDistance,
        countGridLines,
        scaleGridInPlace,
        transformGridInPlace,
        cloneGridForFloor,
        resolvePendingScale,
        rectFromPoints,
        createZone,
        findZone,
        zoneAt,
        zoneForPoints,
        restrictGridToZone,
        hitZone,
        moveRect,
        resizeRectCorner,
        resizeZoneCorner,
        moveZone,
        polyArea,
        zoneWorldPoly,
        zoneToPolygon,
        zoneSetVertex,
        zoneInsertVertex,
        zoneRemoveVertex,
        rotateZone,
        zoneRotateHandle,
        zoneOutlineWorld,
        snapPointToGrid,
        snapZoneMove,
        zoneLocalPoint,
        zoneWorldPoint,
        rectCenter,
        lineAngleFromZoneAngle
    };
    root.BSA = root.BSA || {};
    root.BSA.gridLines = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
