/**
 * NO. 박스(번호칸) 자동 정리 — 순수 계산 모듈 (DOM 없음, 2026-09-30)
 *
 * 마킹 점(화살표 끝)·영역은 절대 안 움직이고 박스 자리만 고른다.
 * - 후보(2026-12-17 「45도 강제 빼」): 박스마다 기준점(화살표 끝들의 가운데)에서 **360°(15° 간격)** × 가까운 거리 6단계 + 지금 자리.
 *         각도는 따지지 않고(같은 길이면 지금 박스가 있는 쪽 대각선부터 볼 뿐) 안 겹치는 가장 가까운 자리를 고른다.
 *         그래도 충돌이 남거나 지시선이 긴 박스만 더 먼 거리까지 다시 찾는다.
 * - 비용(2026-11-24 +): 박스가 도면 선·글자 위에 올라간 정도(opts.ink — 잉크 비율, 약하게: 빈 곳을 고르게).
 * - 비용: 박스끼리 겹침, 박스가 마킹 점을 가림, 박스가 다른 지시선을 가림(또는 내 지시선이 다른 박스를 지남),
 *         지시선끼리 교차, 지시선이 다른 마킹 점을 지남 — 이것들은 「충돌」(강하게).
 *         지시선 길이(짧으면 약하게, 박스 높이 2배를 넘으면 제곱으로 강하게), 도면 밖,
 *         지금 자리에서 옮긴 거리(opts.fresh면 0 — 「모든 박스」는 지금 자리에 매이지 않고 새로 놓는다).
 * - 탐욕 배치(붐비는 박스부터) → 개선 몇 번. 같은 입력이면 늘 같은 결과(난수 없음, 동점은 후보 순서).
 * - 지시선이 길거나 충돌이 남은 박스는 360°로 다시 찾고, 그래도 길면 길을 막는 옆 박스 몇 개까지 함께 옮겨 본다(2026-12-17).
 * - 이웃(닿을 수 있는 범위가 겹치는 박스)만 비교해 수백 개도 빠르게.
 *
 * 입력 item: {
 *   id, cx, cy,                 지금 박스 가운데(이미지 좌표)
 *   ext: { l, t, r, b },        가운데에서 박스 왼·위·오른·아래 끝까지(이미지 좌표, 「중요」 글자·회전 포함)
 *   targets: [{ x, y }] 또는 [{ rect: { x1, y1, x2, y2 } }](영역: 지시선이 영역 테두리에 꽂힘),
 *   movable: bool
 * }
 * opts: { bounds: { w, h }, fresh: bool, obstacles: [{ x1, y1, x2, y2 }](범례 등 — 박스가 피함), unit(화면에 보이는 박스 높이 기준, 없으면 짧은 쪽 중앙값),
 *         ink: buildInkMap(...) 결과(도면 선·글자 밀도 — 박스가 빈 곳을 고르게, 2026-11-24) }
 * 결과: { moves: { id: { x, y } }, before: 충돌 수, after: 충돌 수, cost }
 */
(function (root) {
    'use strict';

    const W = {
        box: 1000,        // 박스끼리 겹침(1쌍)
        boxArea: 300,     // + 겹친 넓이(단위² 기준)
        point: 3000,      // 박스가 마킹 점을 가림(점 하나) — 가장 강하게
        leaderBox: 600,   // 지시선이 다른 박스를 지남
        cross: 900,       // 지시선끼리 교차
        leaderPoint: 500, // 지시선이 다른 마킹 점을 지남
        diag: 0,          // 지시선 각도는 따지지 않음(2026-12-17 사용자: 예각·둔각 상관없음. 예전엔 45°에서 벗어난 만큼 60)
        diagInk: 0,
        length: 0.5,      // 지시선 길이(단위당) — 같은 조건이면 가까운 쪽(길면 아래 far가 강하게)
        outside: 2000,    // 도면 밖
        obstacle: 600,    // 범례 등 가림
        area: 40,         // 다른 영역 마킹 위에 올라감(약하게)
        ink: 160,         // 2026-11-24 도면 선·글자 위에 올라감(√잉크 비율 — 선 한 줄만 지나도 꽤 큼) — 빈 곳 우선, 「충돌」은 아님
        move: 0.25,       // 지금 자리에서 옮긴 거리(단위당)
        stay: 3           // 지금 자리 그대로 두면 덜어 줌(충돌 없는 박스가 괜히 안 움직이게)
    };
    // 지시선이 FAR_FREE(박스 높이 배수)보다 길면 (넘은 길이)² 당. 2026-12-17 늘 적용 — 예전엔 도면(잉크)을 볼 때만이라,
    // 12-16에 「도면 선 피하기」를 끄면서 같이 꺼져 45°를 지키려고 멀리 뺐다
    W.far = 4;
    const FAR_FREE = 2;
    const MAX_BLOCKERS = 3; // 같이 비켜 줄 옆 박스 수
    const MAX_TRIES = 16; // 막힌 박스 하나에 시험해 볼 자리 수
    const MAX_ROOMS = 100; // 한 번 정리에 자리 만들기 시도 수
    const LONG = 2.5; // 지시선이 이보다(박스 높이 배수) 길면 「멀리 간 박스」 — 다시 찾는다
    const HARD = 100; // 이보다 큰 비용 항목 = 「충돌」

    function num(v, d) {
        const n = Number(v);
        return Number.isFinite(n) ? n : d;
    }

    function rectOf(cx, cy, ext, m) {
        const mm = m || 0;
        return { x1: cx - ext.l - mm, y1: cy - ext.t - mm, x2: cx + ext.r + mm, y2: cy + ext.b + mm };
    }

    function overlapArea(a, b) {
        const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
        const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
        return w > 0 && h > 0 ? w * h : 0;
    }

    function inRect(p, r) {
        return p.x > r.x1 && p.x < r.x2 && p.y > r.y1 && p.y < r.y2;
    }

    function clamp(v, lo, hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    /** 박스 가운데에서 가장 가까운 사각형(영역) 테두리 점 */
    function nearestOnRectBorder(p, r) {
        const x = clamp(p.x, r.x1, r.x2);
        const y = clamp(p.y, r.y1, r.y2);
        if (x !== p.x || y !== p.y) return { x, y };
        // 안에 있으면 가장 가까운 변으로
        const d = [p.x - r.x1, r.x2 - p.x, p.y - r.y1, r.y2 - p.y];
        const k = d.indexOf(Math.min.apply(null, d));
        if (k === 0) return { x: r.x1, y: p.y };
        if (k === 1) return { x: r.x2, y: p.y };
        if (k === 2) return { x: p.x, y: r.y1 };
        return { x: p.x, y: r.y2 };
    }

    function targetPoint(t, cx, cy) {
        if (t.rect) return nearestOnRectBorder({ x: cx, y: cy }, t.rect);
        return { x: t.x, y: t.y };
    }

    /** 박스(가운데 cx,cy, 끝 거리 e)에서 p에 가장 가까운 모서리 */
    function nearestCorner(cx, cy, e, p) {
        const xs = [cx - e.l, cx + e.r]; const ys = [cy - e.t, cy + e.b];
        let best = null; let bd = Infinity;
        // 그리는 쪽(getRectCornerAnchorLocal)과 같은 순서: 오른위 → 왼위 → 오른아래 → 왼아래(동점이면 앞)
        [[1, 0], [0, 0], [1, 1], [0, 1]].forEach(([i, j]) => {
            const d = Math.hypot(p.x - xs[i], p.y - ys[j]);
            if (d < bd - 1e-9) { bd = d; best = { x: xs[i], y: ys[j] }; }
        });
        return best;
    }

    /** 가운데→p 방향 광선이 박스 테두리와 만나는 점(둥근·원형 박스 근사) */
    function rayOnBox(cx, cy, e, p) {
        const dx = p.x - cx; const dy = p.y - cy;
        if (Math.hypot(dx, dy) < 1e-9) return { x: cx, y: cy - e.t };
        const hx = dx >= 0 ? e.r : e.l; const hy = dy >= 0 ? e.b : e.t;
        const k = Math.min(Math.abs(dx) > 1e-9 ? hx / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hy / Math.abs(dy) : Infinity);
        return { x: cx + dx * k, y: cy + dy * k };
    }

    /**
     * 지시선: 박스 → 마킹 점. 2026-11-26 화면에 그리는 것과 같게 — 사각형 박스는 **가장 가까운 모서리**에서 나감
     * (예전엔 테두리에서 가장 가까운 점으로 계산해서, 정리 후에도 실제 선은 엇갈리거나 다른 점을 지났음).
     * 점이 여럿이면 점들 가운데에 가까운 모서리 하나에서 함께(그 선이 박스를 관통하면 그 점만 자기 모서리 — getGroupLeaderBoxAnchor).
     * item.lead(「중요」·균열폭 뺀 박스 끝 거리 + shape)가 없으면 예전처럼 테두리 가장 가까운 점.
     */
    function leadersFor(item, cx, cy) {
        const lead = item.lead;
        if (!lead) {
            const box = rectOf(cx, cy, item.ext, 0);
            return item.targets.map((t) => {
                const p = targetPoint(t, cx, cy);
                const a = { x: clamp(p.x, box.x1, box.x2), y: clamp(p.y, box.y1, box.y2) };
                return { a, b: p };
            });
        }
        const pts = item.targets.map((t) => targetPoint(t, cx, cy));
        if (lead.shape !== 'rect') return pts.map((p) => ({ a: rayOnBox(cx, cy, lead, p), b: p }));
        let shared = null;
        if (pts.length >= 2) {
            const c = pts.reduce((s, p) => ({ x: s.x + p.x / pts.length, y: s.y + p.y / pts.length }), { x: 0, y: 0 });
            shared = nearestCorner(cx, cy, lead, c);
        }
        const inner = rectOf(cx, cy, lead, -Math.max(0.5, Math.min(lead.t + lead.b, lead.l + lead.r) * 0.025));
        return pts.map((p) => {
            const own = nearestCorner(cx, cy, lead, p);
            const a = (shared && !segHitsRect(shared, p, inner)) ? shared : own;
            return { a, b: p };
        });
    }

    function orient(p, q, r) {
        const v = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
        return v > 1e-9 ? 1 : (v < -1e-9 ? -1 : 0);
    }

    function segCross(a, b, c, d) {
        // 끝점을 공유하면(같은 마킹 점) 교차 아님
        const eq = (u, v) => Math.abs(u.x - v.x) < 1e-6 && Math.abs(u.y - v.y) < 1e-6;
        if (eq(a, c) || eq(a, d) || eq(b, c) || eq(b, d)) return false;
        const o1 = orient(a, b, c);
        const o2 = orient(a, b, d);
        const o3 = orient(c, d, a);
        const o4 = orient(c, d, b);
        return o1 * o2 < 0 && o3 * o4 < 0;
    }

    /** 선분이 사각형 안을 지나는지(Liang–Barsky) — 테두리에 닿기만 하는 건 아님 */
    function segHitsRect(a, b, r) {
        const shrink = 0.5;
        const x1 = r.x1 + shrink; const y1 = r.y1 + shrink; const x2 = r.x2 - shrink; const y2 = r.y2 - shrink;
        if (x2 <= x1 || y2 <= y1) return false;
        let t0 = 0; let t1 = 1;
        const dx = b.x - a.x; const dy = b.y - a.y;
        const clip = (p, q) => {
            if (Math.abs(p) < 1e-12) return q >= 0;
            const t = q / p;
            if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
            return true;
        };
        if (!clip(-dx, a.x - x1) || !clip(dx, x2 - a.x) || !clip(-dy, a.y - y1) || !clip(dy, y2 - a.y)) return false;
        return t1 - t0 > 1e-6;
    }

    function median(arr) {
        const s = arr.slice().sort((x, y) => x - y);
        return s.length ? s[Math.floor(s.length / 2)] : 0;
    }

    function prepare(items, opts) {
        const o = opts || {};
        const list = (items || []).filter((it) => it && it.id != null && Number.isFinite(num(it.cx, NaN)) && Number.isFinite(num(it.cy, NaN)))
            .map((it) => ({
                id: String(it.id),
                cx0: Number(it.cx),
                cy0: Number(it.cy),
                ext: {
                    l: Math.max(1, num(it.ext && it.ext.l, 20)),
                    t: Math.max(1, num(it.ext && it.ext.t, 10)),
                    r: Math.max(1, num(it.ext && it.ext.r, 20)),
                    b: Math.max(1, num(it.ext && it.ext.b, 10))
                },
                targets: (Array.isArray(it.targets) ? it.targets : []).map((t) => {
                    if (t && t.rect) {
                        const r = t.rect;
                        return { rect: { x1: Math.min(r.x1, r.x2), y1: Math.min(r.y1, r.y2), x2: Math.max(r.x1, r.x2), y2: Math.max(r.y1, r.y2) } };
                    }
                    return { x: num(t && t.x, NaN), y: num(t && t.y, NaN) };
                }).filter((t) => t.rect || (Number.isFinite(t.x) && Number.isFinite(t.y))),
                movable: !!it.movable,
                lead: validLead(it.lead),
                // 잉크를 볼 칸(숫자 부분 — 「NO.」는 도면에 걸쳐도 됨). 없으면 박스 전체
                inkExt: validInkExt(it.inkExt)
            }));
        // 2026-12-17 거리 단위 = 화면에 보이는 박스 높이(짧은 쪽). 도면을 90° 돌려 보는 층은 이미지 좌표에서 박스가 세로로 길어,
        // 예전엔 박스 **너비**(높이의 약 2.6배)를 단위로 잡았다 — 지시선·여백이 모두 그만큼 커져 박스가 도면 끝까지 밀려났다
        const unit = num(o.unit, 0) > 0 ? Number(o.unit) : Math.max(4, median(list.map((it) => Math.min(it.ext.t + it.ext.b, it.ext.l + it.ext.r))) || 20);
        const bounds = o.bounds && num(o.bounds.w, 0) > 0 && num(o.bounds.h, 0) > 0 ? { x1: 0, y1: 0, x2: Number(o.bounds.w), y2: Number(o.bounds.h) } : null;
        const obstacles = (Array.isArray(o.obstacles) ? o.obstacles : []).filter((r) => r && [r.x1, r.y1, r.x2, r.y2].every((v) => Number.isFinite(Number(v))));
        const ink = o.ink && o.ink.I && o.ink.cw > 0 && o.ink.ch > 0 ? o.ink : null;
        const P = { list, unit, bounds, obstacles, fresh: !!o.fresh, ink };
        P.anchors = list.map(anchorOf);
        // 먼저 보는 대각선 = 지금 박스가 있는 쪽(같은 값이면 덜 움직이게). 정확히 위·옆이면 오른쪽 위.
        const Q = Math.SQRT1_2;
        P.dirs = P.anchors.map((a, i) => ({ x: (list[i].cx0 - a.x >= 0 ? 1 : -1) * Q, y: (list[i].cy0 - a.y > 0 ? 1 : -1) * Q }));
        return P;
    }

    /** 지시선이 나가는 박스(「중요」·균열폭 뺀 박스 끝 거리) + 모양('rect'|'rounded'|'circle') */
    function validLead(e) {
        if (!e) return null;
        const v = { l: Number(e.l), t: Number(e.t), r: Number(e.r), b: Number(e.b), shape: e.shape || 'rect' };
        return [v.l, v.t, v.r, v.b].every((x) => Number.isFinite(x) && x > 0) ? v : null;
    }

    function validInkExt(e) {
        if (!e) return null;
        const v = { l: Number(e.l), t: Number(e.t), r: Number(e.r), b: Number(e.b) };
        return [v.l, v.t, v.r, v.b].every(Number.isFinite) && v.l + v.r > 0 && v.t + v.b > 0 ? v : null;
    }

    /** 잉크를 볼 사각형 — 숫자 칸이 있으면 그것(여백 조금), 없으면 박스 전체(+여백) */
    function inkRectOf(P, it, x, y) {
        return it.inkExt ? rectOf(x, y, it.inkExt, 0.05 * P.unit) : rectOf(x, y, it.ext, 0.1 * P.unit);
    }

    function anchorOf(it) {
        const pts = it.targets.map((t) => (t.rect ? { x: (t.rect.x1 + t.rect.x2) / 2, y: (t.rect.y1 + t.rect.y2) / 2 } : t));
        if (!pts.length) return { x: it.cx0, y: it.cy0 };
        return pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
    }

    // 지금 박스 쪽 대각선 기준(도): 대각선 넷 → ±15° → 나머지 360°. 비용이 같을 때만 앞엣것
    const ANGLES = [0, 90, -90, 180, 15, -15, 75, -75, 105, -105, 165, -165];
    const ANGLES_ALL = ANGLES.concat([30, -30, 60, -60, 120, -120, 150, -150, 45, -45, 135, -135]); // 360°를 15° 간격(축 방향은 맨 끝)
    const DISTS_NEAR = [0.8, 1.2, 2, 3, 4.5, 6.5]; // 1단계(먼 자리는 2단계에서만)
    const DISTS_WIDE = [0.8, 1.2, 2, 3, 4.5, 6.5, 9, 12, 16, 21];

    /** 가운데에서 (ux,uy) 쪽 테두리까지 거리 — 사각형 반폭 기준 */
    function reachAlong(ux, uy, ex, ey) {
        const ax = Math.abs(ux); const ay = Math.abs(uy);
        if (ax < 1e-9) return ey;
        if (ay < 1e-9) return ex;
        return Math.min(ex / ax, ey / ay);
    }

    function candidatesFor(P, i, wide) {
        const it = P.list[i];
        const out = [{ x: it.cx0, y: it.cy0 }];
        if (!it.movable) return out;
        const a = P.anchors[i];
        const d0 = P.dirs[i];
        const base = Math.atan2(d0.y, d0.x);
        // 영역은 영역 테두리 밖에서 시작
        let hw = 0; let hh = 0;
        it.targets.forEach((t) => {
            if (!t.rect) return;
            hw = Math.max(hw, (t.rect.x2 - t.rect.x1) / 2);
            hh = Math.max(hh, (t.rect.y2 - t.rect.y1) / 2);
        });
        const bounds = P.bounds;
        const dists = wide ? DISTS_WIDE : DISTS_NEAR;
        const angles = ANGLES_ALL;
        dists.forEach((dk) => {
            angles.forEach((deg) => {
                const th = base + deg * Math.PI / 180;
                const ux = Math.cos(th); const uy = Math.sin(th);
                // 지시선이 딱 이 각도가 되게: 마킹 점에서 이 방향으로 g만큼 간 곳에 박스의 **가까운 모서리**(축 방향이면 변 가운데)를 둔다
                const areaReach = (hw || hh) ? reachAlong(ux, uy, hw, hh) : 0;
                const g = dk * P.unit + areaReach;
                const ce = it.lead || it.ext; // 지시선이 나가는 모서리 = 「중요」·균열폭 뺀 박스 모서리
                let x = a.x + ux * g + (ux > 1e-6 ? ce.l : (ux < -1e-6 ? -ce.r : 0));
                let y = a.y + uy * g + (uy > 1e-6 ? ce.t : (uy < -1e-6 ? -ce.b : 0));
                if (bounds) {
                    x = clamp(x, bounds.x1 + it.ext.l, bounds.x2 - it.ext.r);
                    y = clamp(y, bounds.y1 + it.ext.t, bounds.y2 - it.ext.b);
                }
                out.push({ x, y });
            });
        });
        return out;
    }

    /** 점 p에서 선분 ab까지 거리 */
    function distToSeg(p, a, b) {
        const dx = b.x - a.x; const dy = b.y - a.y;
        const l2 = dx * dx + dy * dy;
        const t = l2 > 1e-12 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1) : 0;
        return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    }

    function unionRect(a, b) {
        if (!a) return Object.assign({}, b);
        return { x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) };
    }

    function pointsOf(it) {
        return it.pts || (it.pts = it.targets.filter((t) => !t.rect));
    }

    /** item i를 (x,y)에 둘 때 비용 — 이웃의 지금 자리(pos) 기준. placed(j)=false인 이웃은 박스·지시선 무시(점은 늘 있음).
     *  limit: 비용은 더해지기만 하니 이 값을 넘으면 그만 계산(어차피 안 뽑힘 — 결과는 같고 빠르기만 함) */
    function costAt(P, i, x, y, pos, placed, detail, limit) {
        const it = P.list[i];
        const u = P.unit;
        const m = 0.15 * u;
        const box = rectOf(x, y, it.ext, 0);
        const boxM = rectOf(x, y, it.ext, m);
        const leads = leadersFor(it, x, y);
        let cost = 0;
        let hard = 0;
        const pr = 0.5 * u;
        const boxP = rectOf(x, y, it.ext, pr);
        // 내 마킹 점도 가리면 안 됨
        pointsOf(it).forEach((p) => { if (inRect(p, boxP)) { cost += W.point; hard += 1; } });
        leads.forEach((l) => {
            const len = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) / u;
            cost += W.length * len;
            // 지시선을 길게 빼지 않게(2026-11-24 현장): 박스 높이 FAR_FREE배 넘는 만큼 제곱으로
            if (len > FAR_FREE) cost += W.far * (len - FAR_FREE) * (len - FAR_FREE);
        });
        if (!P.fresh) cost += W.move * Math.hypot(x - it.cx0, y - it.cy0) / u;
        // 지시선이 가장 가까운 45° 대각선에서 벗어난 각도 — 어느 대각선이든 같다 (새로 놓는 게 아니면 지금 자리는 따지지 않음 — 충돌 없는 박스가 괜히 안 움직이게)
        if (P.fresh || Math.abs(x - it.cx0) > 1e-6 || Math.abs(y - it.cy0) > 1e-6) {
            const an = P.anchors[i];
            // 지시선 각도 = 기준점 → 박스에서 가장 가까운 점
            const ap = (it.lead && it.lead.shape === 'rect') ? nearestCorner(x, y, it.lead, an) : { x: clamp(an.x, box.x1, box.x2), y: clamp(an.y, box.y1, box.y2) };
            const vx = ap.x - an.x; const vy = ap.y - an.y;
            const vl = Math.hypot(vx, vy);
            const dev = vl > 1e-6 ? Math.abs(Math.atan2(Math.abs(vy), Math.abs(vx)) - Math.PI / 4) : Math.PI / 4;
            cost += (P.ink ? W.diagInk : W.diag) * dev;
        }
        const lp = 0.3 * u; // 지시선이 다른 마킹 점을 지난다고 보는 거리
        if (P.bounds) {
            const inside = overlapArea(box, P.bounds);
            const all = (box.x2 - box.x1) * (box.y2 - box.y1);
            if (inside < all - 1e-6) { cost += W.outside; hard += 1; }
        }
        P.obstacles.forEach((r) => { if (overlapArea(box, r) > 0) { cost += W.obstacle; hard += 1; } });
        // 도면 선·글자 위면 숫자가 안 보임 → 숫자 칸(없으면 박스) 안 잉크 비율만큼(충돌 아님). 「NO.」는 걸쳐도 됨
        // √: 숫자를 가로지르는 선 한 줄(넓이로는 몇 %)도 글자를 가리니 작은 비율에 민감하게
        if (P.ink) cost += W.ink * Math.sqrt(inkDensity(P.ink, inkRectOf(P, it, x, y)));
        const nb = P.neighbors[i];
        const stopAt = limit === undefined ? Infinity : limit;
        for (let k = 0; k < nb.length; k++) {
            if (cost > stopAt) return cost;
            const j = nb[k];
            const jt = P.list[j];
            pointsOf(jt).forEach((p) => { if (inRect(p, boxP)) { cost += W.point; hard += 1; } });
            jt.targets.forEach((t) => { if (t.rect && overlapArea(box, t.rect) > 0) cost += W.area; });
            if (!placed[j]) continue;
            const q = pos[j];
            const jb = rectOf(q.x, q.y, jt.ext, 0);
            const jbM = rectOf(q.x, q.y, jt.ext, m);
            const ov = overlapArea(boxM, jbM);
            if (ov > 0) { cost += W.box + W.boxArea * ov / (u * u); hard += 1; }
            const jl = P.leadCache[j];
            jl.forEach((l) => { if (segHitsRect(l.a, l.b, box)) { cost += W.leaderBox; hard += 1; } });
            // 내 지시선이 남의 마킹 점을, 남의 지시선이 내 마킹 점을 지나면 안 됨(그 지시선 끝에 붙어 있는 점은 어쩔 수 없으니 제외)
            pointsOf(jt).forEach((p) => {
                leads.forEach((l) => {
                    if (Math.hypot(p.x - l.b.x, p.y - l.b.y) > lp && distToSeg(p, l.a, l.b) < lp) { cost += W.leaderPoint; hard += 1; }
                });
            });
            pointsOf(it).forEach((p) => {
                jl.forEach((l) => {
                    if (Math.hypot(p.x - l.b.x, p.y - l.b.y) > lp && distToSeg(p, l.a, l.b) < lp) { cost += W.leaderPoint; hard += 1; }
                });
            });
            leads.forEach((l) => {
                if (segHitsRect(l.a, l.b, jb)) { cost += W.leaderBox; hard += 1; }
                jl.forEach((l2) => { if (segCross(l.a, l.b, l2.a, l2.b)) { cost += W.cross; hard += 1; } });
            });
        }
        if (detail) detail.hard = hard;
        return cost;
    }

    function buildNeighbors(P, cands) {
        const n = P.list.length;
        const reach = P.list.map((it, i) => {
            let r = null;
            cands[i].forEach((c) => { r = unionRect(r, rectOf(c.x, c.y, it.ext, 0.5 * P.unit)); });
            it.targets.forEach((t) => {
                r = unionRect(r, t.rect ? t.rect : { x1: t.x - P.unit, y1: t.y - P.unit, x2: t.x + P.unit, y2: t.y + P.unit });
            });
            return r;
        });
        // x 정렬 후 훑기(수백 개도 빠르게)
        const order = reach.map((r, i) => i).sort((a, b) => reach[a].x1 - reach[b].x1 || a - b);
        const nbs = P.list.map(() => []);
        for (let a = 0; a < n; a++) {
            const i = order[a];
            for (let b = a + 1; b < n; b++) {
                const j = order[b];
                if (reach[j].x1 > reach[i].x2) break;
                if (reach[j].y1 <= reach[i].y2 && reach[j].y2 >= reach[i].y1) {
                    nbs[i].push(j);
                    nbs[j].push(i);
                }
            }
        }
        nbs.forEach((l) => l.sort((x, y) => x - y));
        return nbs;
    }

    function countConflicts(P, pos) {
        const placed = P.list.map(() => true);
        let c = 0;
        P.list.forEach((it, i) => {
            const d = {};
            costAt(P, i, pos[i].x, pos[i].y, pos, placed, d);
            c += d.hard;
        });
        return c;
    }

    function conflictsAtCurrent(items, opts) {
        const P = prepare(items, opts);
        const cands = P.list.map((it) => [{ x: it.cx0, y: it.cy0 }]);
        P.neighbors = buildNeighbors(P, cands);
        const pos = P.list.map((it) => ({ x: it.cx0, y: it.cy0 }));
        P.leadCache = P.list.map((it, i) => leadersFor(it, pos[i].x, pos[i].y));
        const placed = P.list.map(() => true);
        const out = {};
        P.list.forEach((it, i) => {
            const d = {};
            costAt(P, i, pos[i].x, pos[i].y, pos, placed, d);
            out[it.id] = d.hard;
        });
        return out;
    }

    function layoutBoxes(items, opts) {
        const P = prepare(items, opts);
        const n = P.list.length;
        const passes = Math.max(0, Math.round(num(opts && opts.passes, 8)));
        const stay = P.fresh ? 0 : W.stay;
        const cands = P.list.map((it, i) => candidatesFor(P, i, false));
        P.neighbors = buildNeighbors(P, cands);
        const pos = P.list.map((it) => ({ x: it.cx0, y: it.cy0 }));
        P.leadCache = P.list.map((it, i) => leadersFor(it, pos[i].x, pos[i].y));
        const allPlaced = P.list.map(() => true);
        const before = countConflicts(P, pos);
        // 붐비는 박스부터(이웃 많은 순), 같으면 위→아래, 왼→오른, id
        const movers = P.list.map((it, i) => i).filter((i) => P.list[i].movable);
        movers.sort((a, b) => (P.neighbors[b].length - P.neighbors[a].length)
            || (P.list[a].cy0 - P.list[b].cy0) || (P.list[a].cx0 - P.list[b].cx0)
            || (P.list[a].id < P.list[b].id ? -1 : (P.list[a].id > P.list[b].id ? 1 : 0)));
        const placed = P.list.map((it) => !it.movable);
        const pick = (i, pl) => {
            let best = -1; let bestC = Infinity;
            cands[i].forEach((c, k) => {
                const v = costAt(P, i, c.x, c.y, pos, pl, null, bestC + stay) - (k === 0 ? stay : 0);
                if (v < bestC - 1e-9) { bestC = v; best = k; }
            });
            return { k: best, cost: bestC };
        };
        const setPos = (i, c) => {
            pos[i] = { x: c.x, y: c.y };
            P.leadCache[i] = leadersFor(P.list[i], c.x, c.y);
        };
        movers.forEach((i) => {
            const r = pick(i, placed);
            if (r.k >= 0) setPos(i, cands[i][r.k]);
            placed[i] = true;
        });
        // 다시 볼 필요 없는 박스 건너뜀: 내 비용은 나·이웃 자리로만 정해지니, 지난번 본 뒤로 아무도 안 움직였으면
        // 다시 봐도 같은 결론(결과는 똑같고 빠르기만 함 — 잉크 비용으로 패스가 늘어도 수백 개 OK)
        let tick = 0;
        const movedAt = P.list.map(() => 0);
        const improve = () => {
            const seenAt = P.list.map(() => -1);
            for (let pass = 0; pass < passes; pass++) {
                let changed = 0;
                movers.forEach((i) => {
                    if (seenAt[i] >= 0 && movedAt[i] <= seenAt[i] && !P.neighbors[i].some((j) => movedAt[j] > seenAt[i])) return;
                    seenAt[i] = tick;
                    const it = P.list[i];
                    const atStart = Math.abs(pos[i].x - it.cx0) < 1e-6 && Math.abs(pos[i].y - it.cy0) < 1e-6;
                    const cur = costAt(P, i, pos[i].x, pos[i].y, pos, allPlaced) - (atStart ? stay : 0);
                    const r = pick(i, allPlaced);
                    if (r.k >= 0 && r.cost < cur - 1e-6) {
                        const c = cands[i][r.k];
                        if (Math.abs(c.x - pos[i].x) > 1e-6 || Math.abs(c.y - pos[i].y) > 1e-6) {
                            setPos(i, c);
                            tick += 1;
                            movedAt[i] = tick;
                            changed += 1;
                        }
                    }
                });
                if (!changed) break;
            }
        };
        /**
         * 3단계(2026-12-17 「새로고침해도 멀리 가는 박스」): 한 번에 하나씩만 옮기면, 가까운 자리를 옆 박스가 막고 있을 때
         * 옆 박스는 제 자리가 좋으니 안 비키고 이 박스만 멀리 밀려난다. 가까운 자리에 먼저 놓아 보고, 막던 박스(최대 3개)를
         * 다시 놓아 **합친 비용**이 줄 때만 받아들인다.
         */
        const untangle = () => {
            const full = (i) => costAt(P, i, pos[i].x, pos[i].y, pos, allPlaced);
            let budget = MAX_ROOMS; // 시간이 아니라 횟수로 끊는다(같은 입력 = 같은 결과)
            for (let round = 0; round < 3; round++) {
                let changed = 0;
                const bad = movers.filter(isBad).sort((a, b) => leadLen(b) - leadLen(a) || a - b);
                for (let q = 0; q < bad.length; q++) {
                    if (budget-- <= 0) return;
                    if (isBad(bad[q]) && makeRoom(bad[q], full)) changed += 1;
                }
                if (!changed) break;
                improve();
            }
        };
        const makeRoom = (i, full) => {
            const nb = P.neighbors[i];
            const now = full(i);
            const pl = allPlaced.slice();
            nb.forEach((j) => { if (P.list[j].movable) pl[j] = false; });
            // 옮길 수 있는 옆 박스가 없다고 치고 좋은 자리부터
            const tries = cands[i].map((c) => ({ c, v: costAt(P, i, c.x, c.y, pos, pl, null, now) }))
                .filter((t) => t.v < now - 1).sort((a, b) => a.v - b.v).slice(0, MAX_TRIES);
            const home = pos[i];
            let best = null;
            for (let t = 0; t < tries.length; t++) {
                setPos(i, tries[t].c);
                // 이 자리를 막는 옆 박스
                const blockers = [];
                for (let k = 0; k < nb.length && blockers.length <= MAX_BLOCKERS; k++) {
                    const j = nb[k];
                    if (!P.list[j].movable) continue;
                    // 이 이웃 하나만 놓고 비교(모든 이웃을 다시 훑지 않게)
                    P.neighbors[i] = [j];
                    const off = costAt(P, i, pos[i].x, pos[i].y, pos, pl);
                    pl[j] = true;
                    const self = costAt(P, i, pos[i].x, pos[i].y, pos, pl) - off;
                    pl[j] = false;
                    P.neighbors[i] = nb;
                    if (self > HARD || pointsOf(P.list[i]).some((p) => inRect(p, rectOf(pos[j].x, pos[j].y, P.list[j].ext, 0.5 * P.unit)))) blockers.push(j);
                }
                if (blockers.length && blockers.length <= MAX_BLOCKERS) {
                    const old = blockers.map((j) => pos[j]);
                    // 옮기기 전 합친 비용
                    const spot = pos[i];
                    setPos(i, home);
                    const was = now + blockers.reduce((s, j) => s + full(j), 0);
                    setPos(i, spot);
                    const on = allPlaced.slice();
                    blockers.forEach((j) => { on[j] = false; });
                    blockers.forEach((j) => {
                        const r = pick(j, on);
                        if (r.k >= 0) setPos(j, cands[j][r.k]);
                        on[j] = true;
                    });
                    const gain = was - full(i) - blockers.reduce((s, j) => s + full(j), 0);
                    if (gain > 1 && (!best || gain > best.gain + 1e-6)) best = { gain, spot, js: blockers, at: blockers.map((j) => pos[j]) };
                    blockers.forEach((j, k) => setPos(j, old[k]));
                }
                setPos(i, home);
            }
            if (!best) return false;
            const put = (j, p) => {
                setPos(j, p);
                tick += 1;
                movedAt[j] = tick;
            };
            put(i, best.spot);
            best.js.forEach((j, k) => put(j, best.at[k]));
            return true;
        };
        improve();
        // 2단계: 그래도 충돌이 남았거나 지시선이 긴 박스만 360°·더 먼 거리까지 넓혀 다시 찾는다
        const hardOf = (i) => { const d = {}; costAt(P, i, pos[i].x, pos[i].y, pos, allPlaced, d); return d.hard; };
        const leadLen = (i) => P.leadCache[i].reduce((m, l) => Math.max(m, Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) / P.unit), 0);
        // 새로 놓을 때만 길이를 본다 — 「겹친 박스만」은 충돌 없는 박스를 건드리지 않는다
        const isBad = (i) => hardOf(i) > 0 || (P.fresh && leadLen(i) > LONG);
        const stuck = movers.filter(isBad);
        if (stuck.length) {
            stuck.forEach((i) => { cands[i] = candidatesFor(P, i, true); });
            P.neighbors = buildNeighbors(P, cands.map((c, i) => c.concat([pos[i]])));
            improve();
            untangle();
        }
        let after = countConflicts(P, pos);
        // 나빠지면(드묾) 그대로 둠
        if (after > before) {
            P.list.forEach((it, i) => setPos(i, { x: it.cx0, y: it.cy0 }));
            after = before;
        }
        const moves = {};
        P.list.forEach((it, i) => {
            if (Math.hypot(pos[i].x - it.cx0, pos[i].y - it.cy0) > 0.5) moves[it.id] = { x: pos[i].x, y: pos[i].y };
        });
        let cost = 0;
        for (let i = 0; i < n; i++) cost += costAt(P, i, pos[i].x, pos[i].y, pos, allPlaced);
        // 도면(잉크) 위 박스 수 — 옮길 수 있던 박스만
        const onInk = (x, y, it) => (P.ink && inkDensity(P.ink, inkRectOf(P, it, x, y)) > INK_ON ? 1 : 0);
        let inkBefore = 0; let inkAfter = 0;
        movers.forEach((i) => { const it = P.list[i]; inkBefore += onInk(it.cx0, it.cy0, it); inkAfter += onInk(pos[i].x, pos[i].y, it); });
        return { moves, before, after, cost, unit: P.unit, inkBefore, inkAfter };
    }

    /**
     * 2026-11-24 「첫 마킹 찍을 때 다른 마킹이랑 안 겹치게」 — 새 박스 하나만 옮긴다.
     * fixedItems(이미 있는 박스들)는 절대 안 움직이고, 마킹 점(화살표 끝)·영역도 그대로.
     * 지금 자리(item.cx, cy)에 충돌이 없으면 그대로 두고, 있으면 layoutBoxes와 같은 후보(360°)에서
     * 가장 가까운 덜 겹치는 자리를 고른다.
     * 결과: { x, y, moved, before(새 박스 충돌 수), after }
     */
    function placeNewBox(fixedItems, item, opts) {
        if (!item || !Number.isFinite(num(item.cx, NaN)) || !Number.isFinite(num(item.cy, NaN))) return null;
        const id = item.id != null ? String(item.id) : '__new_box__';
        const all = (fixedItems || []).filter((it) => it && String(it.id) !== id)
            .map((it) => Object.assign({}, it, { movable: false }))
            .concat([Object.assign({}, item, { id, movable: true })]);
        const o = Object.assign({}, opts || {}, { fresh: false });
        const conf = conflictsAtCurrent(all, o);
        const before = conf[id] || 0;
        const stay = { x: Number(item.cx), y: Number(item.cy), moved: false, before, after: before };
        if (!before) return stay;
        const res = layoutBoxes(all, o);
        const mv = res.moves[id];
        if (!mv) return stay;
        const after = conflictsAtCurrent(all.map((it) => (it.id === id ? Object.assign({}, it, { cx: mv.x, cy: mv.y }) : it)), o)[id] || 0;
        if (after >= before) return stay;
        return { x: mv.x, y: mv.y, moved: true, before, after };
    }

    /**
     * 2026-11-24 도면 잉크 지도 — 도면(배경 그림)을 작게 줄인 RGBA(흰 바탕에 합성)를 받아 칸마다 「진한 정도」(0~1)를 매기고
     * 적분 이미지(합계표)로 만든다. 박스 사각형 안 평균은 inkDensity로 O(1).
     * rgba: Uint8(Clamped)Array (cw*ch*4), imgW·imgH: 이미지 좌표(마킹 좌표) 크기.
     * 바탕이 누런 스캔이어도 되게, 밝기 중앙값(=바탕)보다 충분히 어두운 것만 잉크로 본다.
     * 줄이면서 가는 선이 옅은 회색이 되므로 옅은 것도 조금은 센다.
     */
    function buildInkMap(rgba, pw, ph, imgW, imgH, o) {
        pw = Math.floor(num(pw, 0)); ph = Math.floor(num(ph, 0));
        const iw = num(imgW, 0); const ih = num(imgH, 0);
        if (!rgba || pw <= 0 || ph <= 0 || iw <= 0 || ih <= 0 || rgba.length < pw * ph * 4) return null;
        // pool: 픽셀 pool×pool을 칸 하나로 — 칸 값은 그 안 **가장 진한** 픽셀(가는 선이 줄이며 사라지지 않게)
        const pool = Math.max(1, Math.floor(num(o && o.pool, 1)));
        const n = pw * ph;
        const lum = new Uint8Array(n);
        const hist = new Uint32Array(256);
        for (let p = 0, q = 0; p < n; p++, q += 4) {
            const a = rgba[q + 3] / 255; // 투명 = 흰 바탕
            const l = Math.round((0.299 * rgba[q] + 0.587 * rgba[q + 1] + 0.114 * rgba[q + 2]) * a + 255 * (1 - a));
            lum[p] = l;
            hist[l] += 1;
        }
        let acc = 0; let med = 255;
        for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc * 2 >= n) { med = v; break; } }
        const hi = Math.min(240, med - 12); // 이보다 밝으면 바탕
        const span = 80; // hi-span 이하면 완전 잉크(줄이며 옅어진 가는 선도 거의 잉크로)
        const cw = Math.ceil(pw / pool); const ch = Math.ceil(ph / pool);
        const W1 = cw + 1;
        const I = new Float64Array(W1 * (ch + 1));
        for (let y = 0; y < ch; y++) {
            let row = 0;
            const py1 = y * pool; const py2 = Math.min(ph, py1 + pool);
            for (let x = 0; x < cw; x++) {
                const px1 = x * pool; const px2 = Math.min(pw, px1 + pool);
                let mn = 255;
                for (let py = py1; py < py2; py++) {
                    const rowOff = py * pw;
                    for (let px = px1; px < px2; px++) { const l = lum[rowOff + px]; if (l < mn) mn = l; }
                }
                const d = (hi - mn) / span;
                row += d <= 0 ? 0 : (d >= 1 ? 1 : d);
                I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row;
            }
        }
        // 칸 크기는 픽셀 pool개 기준(마지막 칸이 덜 차도 무시할 만함)
        return { cw, ch, sx: pw / pool / iw, sy: ph / pool / ih, I };
    }

    /** 지금 자리에서 박스(+약간 여백) 안 잉크 비율 — 「겹친 박스만」에서 도면 위 박스도 고르게. { id: 0~1 } */
    function inkAtCurrent(items, opts) {
        const P = prepare(items, opts);
        const out = {};
        P.list.forEach((it) => { out[it.id] = P.ink ? inkDensity(P.ink, inkRectOf(P, it, it.cx0, it.cy0)) : 0; });
        return out;
    }
    const INK_ON = 0.02; // 박스가 「도면 위」라고 보는 잉크 비율(선 한 줄 정도)

    /** 이미지 좌표 사각형 안 잉크 평균(0~1). 칸 일부 걸침도 넓이 비율대로(적분 이미지를 쌍선형으로 읽음) */
    function inkDensity(ink, r) {
        if (!ink || !r) return 0;
        const x1 = clamp(r.x1 * ink.sx, 0, ink.cw); const x2 = clamp(r.x2 * ink.sx, 0, ink.cw);
        const y1 = clamp(r.y1 * ink.sy, 0, ink.ch); const y2 = clamp(r.y2 * ink.sy, 0, ink.ch);
        const area = (x2 - x1) * (y2 - y1);
        if (!(area > 1e-9)) return 0;
        const W1 = ink.cw + 1; const I = ink.I;
        const S = (x, y) => {
            const xi = Math.min(ink.cw - 1, Math.floor(x)); const yi = Math.min(ink.ch - 1, Math.floor(y));
            const fx = x - xi; const fy = y - yi;
            const a = I[yi * W1 + xi]; const b = I[yi * W1 + xi + 1];
            const c = I[(yi + 1) * W1 + xi]; const d = I[(yi + 1) * W1 + xi + 1];
            return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
        };
        const sum = S(x2, y2) - S(x1, y2) - S(x2, y1) + S(x1, y1);
        return clamp(sum / area, 0, 1);
    }

    /**
     * 화면 기준 사각형(박스 가운데 0,0 — 박스는 화면에 수평으로 그려짐) → 이미지 좌표 { l, t, r, b }(가운데에서 끝까지, 음수 가능).
     * 숫자 칸(「NO.」 뺀 부분)처럼 박스 일부만 따로 볼 때 씀.
     */
    function rectExtent(sx1, sy1, sx2, sy2, rotationDeg) {
        const r = ((Math.round(num(rotationDeg, 0) / 90) * 90) % 360 + 360) % 360;
        const rad = -r * Math.PI / 180;
        const c = Math.round(Math.cos(rad)); const s = Math.round(Math.sin(rad));
        const pts = [[sx1, sy1], [sx2, sy1], [sx2, sy2], [sx1, sy2]].map(([x, y]) => ({ x: x * c - y * s, y: x * s + y * c }));
        const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y);
        return { l: -Math.min.apply(null, xs), t: -Math.min.apply(null, ys), r: Math.max.apply(null, xs), b: Math.max.apply(null, ys) };
    }

    /** 가운데 기준 박스 끝 거리(회전 반영). 박스는 화면 기준 수평으로 그려지고(역회전), 「중요」는 화면 왼쪽 위 모서리 */
    function boxExtent(w, h, rotationDeg, badge) {
        const bw = badge ? Math.max(0, num(badge.w, 0)) : 0;
        const bh = badge ? Math.max(0, num(badge.h, 0)) : 0;
        const rightExtra = badge ? Math.max(0, num(badge.right, 0)) : 0;
        // 화면 기준 사각형(가운데 0,0): 왼쪽·위로 「중요」 글자 반쯤 튀어나옴. 균열폭은 우측(badge.right)
        const sx1 = -w / 2 - bw / 2; const sy1 = -h / 2 - bh / 2; const sx2 = w / 2 + rightExtra; const sy2 = h / 2;
        const r = ((Math.round(num(rotationDeg, 0) / 90) * 90) % 360 + 360) % 360;
        // 화면 → 이미지: 그릴 때 이미지 좌표에서 -rot 만큼 돌려 그림 → 로컬 (x,y)는 이미지에서 rot(-rot)(x,y)
        const rad = -r * Math.PI / 180;
        const c = Math.round(Math.cos(rad)); const s = Math.round(Math.sin(rad));
        const pts = [[sx1, sy1], [sx2, sy1], [sx2, sy2], [sx1, sy2]].map(([x, y]) => ({ x: x * c - y * s, y: x * s + y * c }));
        const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y);
        return { l: -Math.min.apply(null, xs), t: -Math.min.apply(null, ys), r: Math.max.apply(null, xs), b: Math.max.apply(null, ys) };
    }

    const api = { layoutBoxes, placeNewBox, conflictsAtCurrent, boxExtent, segCross, segHitsRect, buildInkMap, inkDensity, inkAtCurrent, INK_ON, rectExtent, WEIGHTS: W, HARD };
    root.BSA = root.BSA || {};
    root.BSA.boxAutoLayout = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
