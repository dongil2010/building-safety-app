/**
 * 행·열(통심) 선 자동 잡기 — 순수 계산 모듈 (DOM·pdf.js 없음)
 *
 * 2026-11-02 사용자 요청: 「행열 자동으로 잡아줄 수 있냐 / 캐드 PDF / 축 번호는 원일 수도, 네모 두꺼운 선 옆 번호일 수도」.
 * 캐드 벡터 PDF에서 읽은 선분·글자(이미지 좌표, js/pdf-vector-snap.js)로 통심선을 찾는다.
 *
 * ★ 2026-11-02 「선 말고 번호 풍선이랑 글자 쪽을 봐야하는데」 — 1순위는 **축 번호 표시**다(선은 보조).
 *   (가) 번호 풍선: 작은 선들이 닫힌 고리(원·네모·마름모)를 이루고 크기가 알맞으면 풍선. 안에 도면 글자가 있으면 그 이름.
 *   (나) 도면 글자: 1, A, X1, ①, 가 … 모양의 글자(풍선 밖에 번호만 있어도).
 *   (다) 같은 높이(또는 같은 세로줄)에 나란히 늘어선 표시 3개 이상(풍선이면 2개 이상)이 한 축의 번호 줄이다.
 *        위쪽 줄은 열(수직선 위치 = 표시의 x), 왼쪽 줄은 행(수평선 위치 = 표시의 y). 번호가 1,2,3처럼 이어지는지도 본다.
 *   (라) 위·아래(왼·오른쪽)에 같은 번호 줄이 또 있으면 그 사이가 선 길이, 하나뿐이면 반대편 도면 끝까지.
 *        표시 근처에 긴 선이 있으면 그 선 위치·길이를 쓴다(풍선 가운데에 정확히 맞춤).
 *   표시를 못 찾았을 때만 아래 선 기반 방식으로 돌아간다.
 *
 * (보조) 선 기반: 수직·수평 선을 찾는다.
 *
 * 1) 수직/수평(±1°) 선분만 모아 같은 위치(±0.05%)끼리 묶고, 일점쇄선처럼 끊어진 조각을 이어 한 줄로(틈 1.2%까지).
 * 2) 도면 폭·높이의 일정 비율(기본 30%) 이상 가로지르는 줄만 후보. 도면 테두리(가장자리 + 거의 전체 길이)는 뺀다.
 * 3) 근거 등급 — 선 끝에 축 번호가 있으면 가장 확실:
 *      A: 끝에 도면 글자(1, A, X1, ①, 가 …)가 있거나 작은 선들이 모인 곳(원·네모 축 번호 모양)
 *      B: 끊어진 선(일점쇄선) 여러 조각
 *      C: 긴 실선(도면의 60% 이상) — A·B가 하나도 없을 때만, 「확실하지 않음」
 *    A가 있으면 A만, 없으면 B, 그것도 없으면 C를 돌려준다. (벽선 같은 실선이 섞이지 않게)
 * 4) 글자가 같은 축 선의 90% 이상에 있고 서로 다르면 그 글자를 선 이름으로(도면 표기 그대로). 아니면 자동 번호.
 * 5) 같은 축 선은 모두 같은 길이(합친 범위)로 맞춘다.
 *
 * 좌표는 입력과 같은 이미지 좌표(회전 전). 반환의 cols = 수직선(x 고정), rows = 수평선(y 고정).
 * 화면 회전에 따른 열/행 바꿈은 부르는 쪽(app.js)이 한다.
 */
(function (root) {
    'use strict';

    const DEFAULTS = {
        minSpanFrac: 0.30,      // 이만큼 이상 가로지르는 줄만(도면 폭·높이 대비)
        posTolFrac: 0.0005,     // 같은 위치로 보는 오차(긴 변 대비)
        gapFrac: 0.012,         // 끊어진 선 조각을 잇는 틈(긴 변 대비)
        angleTol: 0.02,         // tan(각도) — 약 1.1°
        frameEdgeFrac: 0.015,   // 가장자리 이만큼 안 + 거의 전체 길이면 도면 테두리
        weakSpanFrac: 0.60,     // C등급(긴 실선) 최소 길이
        labelRadiusFrac: 0.035, // 선 끝에서 축 번호를 찾는 거리
        bubbleMinSegs: 4,       // 선 끝 둘레의 작은 선 수(원·네모 축 번호)
        bubbleMinDiaFrac: 0.006, // 번호 풍선 지름(긴 변 대비) 범위
        bubbleMaxDiaFrac: 0.05,
        alignTolFrac: 0.006,    // 같은 높이(세로줄)로 보는 오차
        snapTolFrac: 0.012,     // 표시 ↔ 긴 선·반대편 표시를 같은 축으로 보는 거리
        outerOnly: true,        // 2026-11-02 도면 외곽(건물 바깥)에 있는 번호만 — 주차칸·방 번호 같은 안쪽 번호는 제외
        outerBand: 0.10         // 외곽으로 보는 폭(건물 영역의 위·아래·왼·오른쪽 가장자리 10% 안쪽까지 + 그 바깥)
    };

    // 도면 글자로 인정하는 축 번호 모양: 1, 12, A, AB, X1, Y3, A-1, 1-1, ①, ⓐ, 가, A'
    // 2026-11-02 프라임(Y'1 · Y′2 · A')도 축 번호: ' ’ ′ ʼ ´ `
    const PR = "['\u2019\u2032\u02BC\u00B4`]";
    const LABEL_RE = new RegExp('^(?:[A-Za-z]{1,2}' + PR + '?[-_]?\\d{1,3}(?:-\\d{1,2})?[A-Za-z]?' + PR + '?|\\d{1,3}(?:-\\d{1,2})?[A-Za-z]?' + PR + '?|[A-Za-z]{1,2}' + PR + '?|[가-힣]' + PR + '?|[①-⑳]|[ⓐ-ⓩ]|[Ⓐ-Ⓩ])$');

    function isLabelText(s) {
        return LABEL_RE.test(String(s == null ? '' : s).trim());
    }

    function num(v, d) {
        const n = Number(v);
        return Number.isFinite(n) ? n : d;
    }

    /** 수직/수평 선분 → { pos, a0, a1 } (axis: 'col'=수직 x 고정, 'row'=수평 y 고정) */
    function splitAxisSegments(segments, angleTol) {
        const cols = [];
        const rows = [];
        (segments || []).forEach((s) => {
            if (!s || s.length < 4) return;
            const x1 = num(s[0], NaN), y1 = num(s[1], NaN), x2 = num(s[2], NaN), y2 = num(s[3], NaN);
            if (![x1, y1, x2, y2].every(Number.isFinite)) return;
            const dx = Math.abs(x2 - x1);
            const dy = Math.abs(y2 - y1);
            if (dx <= dy * angleTol && dy > 0) cols.push({ pos: (x1 + x2) / 2, a0: Math.min(y1, y2), a1: Math.max(y1, y2) });
            else if (dy <= dx * angleTol && dx > 0) rows.push({ pos: (y1 + y2) / 2, a0: Math.min(x1, x2), a1: Math.max(x1, x2) });
        });
        return { cols, rows };
    }

    /** 같은 위치 조각을 묶고 틈이 gap 이하면 한 줄로 이어 붙인다 → [{ pos, a0, a1, covered, pieces }] */
    function chainPieces(pieces, posTol, gap) {
        const sorted = pieces.slice().sort((p, q) => p.pos - q.pos);
        // 2026-12-09 진남수영장 2층 「X5를 잘못 잡음」: 예전엔 바로 앞 조각과 posTol 안이면 계속 이어 묶어서(사슬처럼 번짐)
        // 통심선 옆 계단·난간·해치의 촘촘한 세로선들이 한 덩어리(8천 조각)가 되었고, 그 평균 위치(600mm 옆)로 선이 끌려갔다.
        // 이제는 같은 자리(posTol/4 안) 조각을 먼저 모은 뒤, 길이 합이 큰 자리부터 ±posTol 안의 자리만 끌어당겨 묶는다(번지지 않음).
        const fine = Math.max(posTol * 0.25, 1e-9);
        const buckets = [];
        sorted.forEach((p) => {
            const last = buckets[buckets.length - 1];
            if (last && p.pos - last.start <= fine) {
                last.items.push(p);
                last.w += p.a1 - p.a0;
                last.pw += p.pos * (p.a1 - p.a0);
            } else {
                buckets.push({ start: p.pos, items: [p], w: p.a1 - p.a0, pw: p.pos * (p.a1 - p.a0) });
            }
        });
        buckets.forEach((b) => { b.pos = b.w > 0 ? b.pw / b.w : b.start; b.claimed = false; });
        const order = buckets.map((_b, i) => i).sort((i, j) => (buckets[j].w - buckets[i].w) || (i - j));
        const clusters = [];
        order.forEach((i) => {
            const seed = buckets[i];
            if (seed.claimed) return;
            seed.claimed = true;
            const items = seed.items.slice();
            for (let j = i - 1; j >= 0 && seed.pos - buckets[j].pos <= posTol; j--) {
                if (!buckets[j].claimed) { buckets[j].claimed = true; buckets[j].items.forEach((it) => items.push(it)); }
            }
            for (let j = i + 1; j < buckets.length && buckets[j].pos - seed.pos <= posTol; j++) {
                if (!buckets[j].claimed) { buckets[j].claimed = true; buckets[j].items.forEach((it) => items.push(it)); }
            }
            clusters.push({ items, pos: seed.pos });
        });
        clusters.sort((p, q) => p.pos - q.pos);
        const out = [];
        clusters.forEach((c) => {
            const items = c.items.slice().sort((p, q) => p.a0 - q.a0);
            let cur = null;
            const flush = () => {
                if (!cur) return;
                const w = cur.items.reduce((s, it) => s + (it.a1 - it.a0), 0) || 1;
                const pos = cur.items.reduce((s, it) => s + it.pos * (it.a1 - it.a0), 0) / w;
                // 겹친 조각이 이중으로 세어지지 않게 덮은 길이는 합집합으로
                let covered = 0;
                let curEnd = -Infinity;
                cur.items.forEach((it) => {
                    const s0 = Math.max(it.a0, curEnd);
                    if (it.a1 > s0) covered += it.a1 - s0;
                    curEnd = Math.max(curEnd, it.a1);
                });
                out.push({ pos, a0: cur.a0, a1: cur.a1, covered, pieces: cur.items.length });
            };
            items.forEach((it) => {
                if (cur && it.a0 - cur.a1 <= gap) {
                    cur.items.push(it);
                    cur.a1 = Math.max(cur.a1, it.a1);
                } else {
                    flush();
                    cur = { items: [it], a0: it.a0, a1: it.a1 };
                }
            });
            flush();
        });
        return out;
    }

    /** 선 끝(E)에서 바깥 방향(u)으로 가까운 도면 글자 → 글자 또는 '' */
    function labelAtEnd(texts, E, u, radius) {
        let best = null;
        (texts || []).forEach((t) => {
            if (!t || !isLabelText(t.str)) return;
            const dx = t.x - E.x;
            const dy = t.y - E.y;
            const along = dx * u.x + dy * u.y;          // 바깥으로 얼마나
            const cross = Math.abs(dx * -u.y + dy * u.x); // 선에서 옆으로 얼마나
            if (along < -radius * 0.35 || along > radius * 1.8 || cross > radius * 0.9) return;
            const d = Math.hypot(dx, dy);
            if (!best || d < best.d) best = { str: String(t.str).trim(), d };
        });
        return best ? best.str : '';
    }

    /** 선 끝 둘레에 작은 선이 모여 있는가(원·네모 축 번호, 글자를 선으로 그린 경우 포함) */
    function bubbleAtEnd(small, E, u, radius, minSegs) {
        const cx = E.x + u.x * radius * 0.5;
        const cy = E.y + u.y * radius * 0.5;
        const r2 = radius * radius;
        let n = 0;
        for (let i = 0; i < (small || []).length; i++) {
            const s = small[i];
            const mx = (s[0] + s[2]) / 2;
            const my = (s[1] + s[3]) / 2;
            const dx = mx - cx;
            const dy = my - cy;
            if (dx * dx + dy * dy <= r2) n++;
            if (n >= minSegs) return true;
        }
        return false;
    }

    function detectAxis(axis, pieces, dims, data, o) {
        const L = Math.max(dims.w, dims.h);
        const full = axis === 'col' ? dims.h : dims.w;     // 선이 달리는 방향의 도면 길이
        const across = axis === 'col' ? dims.w : dims.h;   // 선 위치가 놓이는 방향
        const chains = chainPieces(pieces, L * o.posTolFrac, L * o.gapFrac);
        const radius = L * o.labelRadiusFrac;
        const out = [];
        chains.forEach((c) => {
            const span = c.a1 - c.a0;
            if (span < full * o.minSpanFrac) return;
            // 도면 테두리: 가장자리 근처 + 거의 전체 길이
            const edge = across * o.frameEdgeFrac;
            if ((c.pos < edge || c.pos > across - edge) && span >= full * 0.9) return;
            const ends = axis === 'col'
                ? [{ p: { x: c.pos, y: c.a0 }, u: { x: 0, y: -1 } }, { p: { x: c.pos, y: c.a1 }, u: { x: 0, y: 1 } }]
                : [{ p: { x: c.a0, y: c.pos }, u: { x: -1, y: 0 } }, { p: { x: c.a1, y: c.pos }, u: { x: 1, y: 0 } }];
            let label = '';
            let bubble = false;
            ends.forEach((e) => {
                if (!label) label = labelAtEnd(data.texts, e.p, e.u, radius);
                if (!bubble) bubble = bubbleAtEnd(data.small, e.p, e.u, radius, o.bubbleMinSegs);
            });
            const dashed = c.pieces >= 3 && c.covered < span * 0.92;
            // 축 번호 모양만으로 A등급이 되려면 끊어진 선이거나 도면의 절반 이상 — 선 끝에 잡다한 선이 몰린 짧은 실선(벽 접합부 등)은 제외
            const tier = (label || (bubble && (dashed || span >= full * 0.5))) ? 'A' : (dashed ? 'B' : (span >= full * o.weakSpanFrac ? 'C' : ''));
            if (!tier) return;
            out.push({ pos: c.pos, a0: c.a0, a1: c.a1, label, tier, pieces: c.pieces });
        });
        // 가장 좋은 등급만
        ['A', 'B', 'C'].some((t) => {
            const hit = out.filter((l) => l.tier === t);
            if (!hit.length) return false;
            out.length = 0;
            hit.forEach((l) => out.push(l));
            return true;
        });
        out.sort((p, q) => p.pos - q.pos);
        if (!out.length) return { lines: [], tier: '' };
        // 같은 축 선은 같은 길이(합친 범위)로
        const a0 = Math.min.apply(null, out.map((l) => l.a0));
        const a1 = Math.max.apply(null, out.map((l) => l.a1));
        out.forEach((l) => { l.a0 = a0; l.a1 = a1; });
        // 글자: 90% 이상에 있고 서로 달라야 도면 표기 그대로 쓴다
        const labelled = out.filter((l) => l.label);
        const distinct = new Set(labelled.map((l) => l.label)).size === labelled.length;
        const useLabels = labelled.length >= Math.ceil(out.length * 0.9) && distinct && out.length > 0;
        out.forEach((l) => { if (!useLabels) l.label = ''; });
        return { lines: out, tier: out[0].tier, labelled: useLabels };
    }

    // =====================================================================
    // 1순위: 번호 풍선 · 도면 글자
    // =====================================================================

    /** 작은 선분들을 끝점이 맞닿은 것끼리 묶어, 닫힌 고리 모양(원·네모·마름모) 중 풍선 크기인 것의 가운데·반지름 */
    function findBubbles(small, dims, o) {
        const L = Math.max(dims.w, dims.h);
        const eps = Math.max(1.5, L * 0.0008);
        const rMin = L * o.bubbleMinDiaFrac / 2;
        const rMax = L * o.bubbleMaxDiaFrac / 2;
        const segs = (small || []).filter((q) => q && q.length >= 4);
        const n = segs.length;
        if (!n) return [];
        const parent = new Array(n);
        for (let i = 0; i < n; i++) parent[i] = i;
        const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
        const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[ra] = rb; };
        // 끝점 공간 해시
        const cell = eps * 2;
        const grid = new Map();
        const key = (x, y) => Math.floor(x / cell) + ',' + Math.floor(y / cell);
        for (let i = 0; i < n; i++) {
            [[segs[i][0], segs[i][1]], [segs[i][2], segs[i][3]]].forEach(([x, y]) => {
                const cx = Math.floor(x / cell);
                const cy = Math.floor(y / cell);
                for (let dx = -1; dx <= 1; dx++) {
                    for (let dy = -1; dy <= 1; dy++) {
                        const arr = grid.get((cx + dx) + ',' + (cy + dy));
                        if (arr) arr.forEach((j) => {
                            const t = segs[j];
                            if (Math.hypot(t[0] - x, t[1] - y) <= eps || Math.hypot(t[2] - x, t[3] - y) <= eps) union(i, j);
                        });
                    }
                }
                const k = key(x, y);
                const a = grid.get(k);
                if (a) a.push(i); else grid.set(k, [i]);
            });
        }
        const comps = new Map();
        for (let i = 0; i < n; i++) {
            const r = find(i);
            if (!comps.has(r)) comps.set(r, []);
            comps.get(r).push(i);
        }
        const found = [];
        comps.forEach((idxs0) => {
            if (idxs0.length < 3 || idxs0.length > 400) return;
            // 2026-11-02 풍선 옆에 붙은 선(번호 풍선에서 뻗은 지시선·통심선 토막)이 덩어리를 가로로 늘려 풍선으로 못 알아보던 문제:
            // 한쪽 끝이 아무와도 안 이어진 선분(= 달랑 붙은 선)을 반복해서 떼면 닫힌 고리만 남는다.
            let idxs = idxs0.slice();
            for (let guard = 0; guard < idxs0.length; guard++) {
                const dangling = idxs.filter((i) => {
                    const q = segs[i];
                    return [[q[0], q[1]], [q[2], q[3]]].some(([x, y]) => !idxs.some((j) => {
                        if (j === i) return false;
                        const t = segs[j];
                        return Math.hypot(t[0] - x, t[1] - y) <= eps || Math.hypot(t[2] - x, t[3] - y) <= eps;
                    }));
                });
                if (!dangling.length) break;
                const drop = new Set(dangling);
                idxs = idxs.filter((i) => !drop.has(i));
                if (idxs.length < 3) break;
            }
            if (idxs.length < 3) return;
            // 2026-11-02 「여기로 찍혀야함」 — 풍선 가운데가 아니라 풍선에서 뻗은 지시선(ㄴ자로 꺾인 것 포함)의 끝이 실제 통심선 위치다.
            // 떼어 낸 선분 중 어디에도 안 이어진 자유 끝점을 지시선 끝 후보로 둔다.
            const keep = new Set(idxs);
            const tips = [];
            idxs0.forEach((i) => {
                if (keep.has(i)) return;
                const q = segs[i];
                [[q[0], q[1]], [q[2], q[3]]].forEach(([x, y]) => {
                    const free = !idxs0.some((j) => {
                        if (j === i) return false;
                        const t = segs[j];
                        return Math.hypot(t[0] - x, t[1] - y) <= eps || Math.hypot(t[2] - x, t[3] - y) <= eps;
                    });
                    if (free) tips.push({ x, y });
                });
            });
            const tipFor = (cx, cy, r) => {
                let best = null;
                tips.forEach((t) => {
                    const d = Math.hypot(t.x - cx, t.y - cy);
                    if (d <= r * 1.05 || d > r * 6) return;
                    if (!best || d < best.d) best = { x: t.x, y: t.y, d };
                });
                return best ? { tipX: best.x, tipY: best.y } : {};
            };
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            const pts = [];
            idxs.forEach((i) => {
                const q = segs[i];
                pts.push([q[0], q[1]], [q[2], q[3]]);
                x0 = Math.min(x0, q[0], q[2]); x1 = Math.max(x1, q[0], q[2]);
                y0 = Math.min(y0, q[1], q[3]); y1 = Math.max(y1, q[1], q[3]);
            });
            const w = x1 - x0;
            const h = y1 - y0;
            // 끝점이 가운데(cx, cy)에서 비슷한 거리(원·마름모·네모 꼭짓점) — 들쭉날쭉한 덩어리(글자·해칭)는 제외
            const roundish = (list, cx, cy) => {
                if (list.length < 3) return false;
                const dist = list.map((q) => Math.hypot(q[0] - cx, q[1] - cy));
                const mean = dist.reduce((a, b) => a + b, 0) / dist.length;
                return dist.filter((d) => Math.abs(d - mean) > mean * 0.3).length <= dist.length * 0.15;
            };
            const short = Math.min(w, h);
            const long = Math.max(w, h);
            const rShort = short / 2;
            if (rShort < rMin || rShort > rMax) return;
            if (w >= h * 0.75 && h >= w * 0.75) {
                // 거의 정사각 틀: 풍선 하나
                const cx = (x0 + x1) / 2;
                const cy = (y0 + y1) / 2;
                const rr = Math.max(w, h) / 2;
                if (roundish(pts, cx, cy)) found.push(Object.assign({ x: cx, y: cy, r: rr }, tipFor(cx, cy, rr)));
                return;
            }
            // 2026-11-02 풍선이 서로 맞닿아 한 덩어리가 된 경우(Y4·Y5처럼 위아래로 붙은 원): 긴 쪽을 짧은 쪽 크기로 n등분
            const k = Math.round(long / short);
            if (k < 2 || k > 8 || Math.abs(long / short - k) > 0.15) return;
            const horizontal = w > h;
            const step = long / k;
            const parts = [];
            for (let i = 0; i < k; i++) {
                const cx = horizontal ? x0 + step * (i + 0.5) : (x0 + x1) / 2;
                const cy = horizontal ? (y0 + y1) / 2 : y0 + step * (i + 0.5);
                const half = step / 2;
                const inBox = pts.filter((q) => Math.abs(q[0] - cx) <= half + 1 && Math.abs(q[1] - cy) <= half + 1);
                if (!roundish(inBox, cx, cy)) return; // 한 칸이라도 원이 아니면 이 덩어리는 풍선 줄이 아니다
                parts.push(Object.assign({ x: cx, y: cy, r: half }, tipFor(cx, cy, half)));
            }
            parts.forEach((b) => found.push(b));
        });
        // 이중 원 등 겹친 것은 바깥 것 하나만
        found.sort((a, b) => b.r - a.r);
        const kept = [];
        found.forEach((f) => {
            if (!kept.some((k) => Math.hypot(k.x - f.x, k.y - f.y) < k.r * 0.6)) kept.push(f);
        });
        return kept;
    }

    /**
     * PDF 글자 한 조각(pdf.js getTextContent 항목) → 화면(이미지) 좌표의 글자 가운데와 읽는 방향.
     * 2026-11-02 90도 돌아간 글자(수평선 쪽 번호)를 못 읽던 문제: 글자 시작점(기준선)만 쓰면 돌아간 글자는 가운데에서
     * 글자 높이만큼 옆으로 벗어난다. 글자 방향·위쪽을 항목 행렬(transform)에서 구해 가운데를 직접 계산한다.
     * convert(x, y): PDF 사용자 좌표 → 이미지 좌표 [x, y] (viewport.convertToViewportPoint)
     * 반환: { str, x, y, dx, dy } (dx, dy = 글자 읽는 방향의 단위 벡터, 이미지 좌표) 또는 null
     */
    function textFromItem(item, convert) {
        if (!item || !item.transform || typeof convert !== 'function') return null;
        const str = String(item.str == null ? '' : item.str).trim();
        if (!str) return null;
        const tr = item.transform;
        const a = num(tr[0], 0), b = num(tr[1], 0), c = num(tr[2], 0), d = num(tr[3], 0);
        const e = num(tr[4], 0), f = num(tr[5], 0);
        const lenX = Math.hypot(a, b);
        const fontH = Math.hypot(c, d) || lenX || 1;
        // 글자 방향(가로)과 위쪽(세로) 단위 벡터 — 사용자 좌표
        let ux = lenX > 1e-9 ? a / lenX : 1;
        let uy = lenX > 1e-9 ? b / lenX : 0;
        const vx = fontH > 1e-9 ? c / fontH : -uy;
        const vy = fontH > 1e-9 ? d / fontH : ux;
        let w = Math.abs(num(item.width, 0));
        if (!(w > 0)) w = str.length * fontH * 0.55;           // 폭을 모르면 글자 수로 어림
        const h = Math.abs(num(item.height, 0)) || fontH;
        const cxU = e + ux * (w / 2) + vx * (h * 0.35);        // 기준선에서 위로 글자 높이의 ~1/3(대문자·숫자 가운데)
        const cyU = f + uy * (w / 2) + vy * (h * 0.35);
        const pc = convert(cxU, cyU);
        const p0 = convert(e, f);
        const p1 = convert(e + ux, f + uy);
        let dx = p1[0] - p0[0];
        let dy = p1[1] - p0[1];
        const dl = Math.hypot(dx, dy) || 1;
        // 글자 크기(이미지 좌표): 읽는 방향 길이 tw, 높이 th
        const sc = dl;
        dx /= dl;
        dy /= dl;
        return { str, x: pc[0], y: pc[1], dx, dy, tw: w * sc, th: h * sc };
    }

    /** 풍선 안 글자(여러 조각이면 읽는 방향 순으로 이어 붙임) → 도면 글자 모양이면 그 글자, 아니면 '' */
    function textInside(texts, b) {
        const rawInside = (texts || []).filter((t) => t && Math.hypot(t.x - b.x, t.y - b.y) <= b.r * 1.3);
        const tightInside = rawInside.filter((t) => Math.hypot(t.x - b.x, t.y - b.y) <= b.r * 1.05);
        const inside = tightInside.length ? tightInside : rawInside;
        if (!inside.length) return '';
        // 읽는 방향(가로·세로·돌아간 글자 모두)에 따라 위치 순으로 정렬
        const dir = inside.find((t) => Number.isFinite(t.dx) && Number.isFinite(t.dy));
        const ux = dir ? dir.dx : 1;
        const uy = dir ? dir.dy : 0;
        // 번호 글자 조각만(쉼표·마침표가 든 치수 글자, 긴 숫자 제외) 읽는 순서로
        const pieces = inside
            .filter((t) => {
                const s = String(t.str).trim();
                return !/^\d{4,}$/.test(s) && /^[A-Za-z0-9'\u2019\u2032\u02BC\u00B4`_\-가-힣①-⑳ⓐ-ⓩⒶ-Ⓩ]{1,5}$/.test(s);
            })
            .sort((p, q) => (p.x * ux + p.y * uy) - (q.x * ux + q.y * uy));
        // 이어 붙인 가장 긴 글자부터(Y + 1 → Y1), 같은 길이면 풍선 가운데에 가까운 조합
        for (let n = Math.min(pieces.length, 4); n >= 1; n--) {
            let best = null;
            for (let i = 0; i + n <= pieces.length; i++) {
                const win = pieces.slice(i, i + n);
                const str = win.map((t) => String(t.str).trim()).join('');
                if (!isLabelText(str)) continue;
                const d = win.reduce((a, t) => a + Math.hypot(t.x - b.x, t.y - b.y), 0) / n;
                if (!best || d < best.d) best = { str, d };
            }
            if (best) return best.str;
        }
        return '';
    }

    /**
     * 2026-11-18 광주 굿모닝병원 지하1층: 축 번호가 「X」(큰 글자)와 「0」(작은 아래첨자)처럼 따로 쓴 글자 두 개였다.
     * 따로 보면 X·X·X…(이름이 다 같음)와 0·1·2…(숫자만) 줄이 되어 열을 엉뚱하게 잡았다.
     * 읽는 방향으로 바로 뒤에 붙은 숫자(1~3자리)를 앞 글자(영문 1~2자)에 이어 하나의 글자(X0)로 만든다.
     */
    function joinSplitLabels(texts) {
        const list = (texts || []).filter(Boolean);
        const used = new Set();
        const out = [];
        list.forEach((t, i) => {
            if (used.has(i)) return;
            const s = String(t.str).trim();
            if (!/^[A-Za-z]{1,2}['’′ʼ´`]?$/.test(s) || !(t.th > 0)) { out.push(t); return; }
            const ux = Number.isFinite(t.dx) ? t.dx : 1;
            const uy = Number.isFinite(t.dy) ? t.dy : 0;
            const tw = t.tw > 0 ? t.tw : t.th * 0.6 * s.length;
            let best = null;
            list.forEach((q, j) => {
                if (j === i || used.has(j)) return;
                if (!/^\d{1,3}(?:-\d{1,2})?[A-Za-z]?$/.test(String(q.str).trim())) return; // 9 · 9-1(가지 번호) · 1A · 1a
                const qx = Number.isFinite(q.dx) ? q.dx : 1;
                const qy = Number.isFinite(q.dy) ? q.dy : 0;
                if (qx * ux + qy * uy < 0.98) return;           // 같은 읽는 방향
                const rx = q.x - t.x, ry = q.y - t.y;
                const along = rx * ux + ry * uy;
                const perp = Math.abs(-rx * uy + ry * ux);
                const qw = q.tw > 0 ? q.tw : (q.th || t.th) * 0.6 * String(q.str).trim().length;
                // 2026-11-27 「X9」처럼 숫자가 앞 글자에 겹치게 붙거나(가운데 어림이 어긋나 along ≤ 0) 조금 비켜 쓴 도면도 잇는다
                if (along <= -t.th * 0.5 || along > tw / 2 + qw / 2 + t.th * 0.8) return;
                if (perp > Math.max(t.th, q.th || 0) * 0.8) return;
                if (!best || along < best.along) best = { j, q, along, qw };
            });
            if (!best) { out.push(t); return; }
            used.add(best.j);
            const q = best.q;
            // 합친 글자 상자: 앞 글자 시작 ~ 숫자 끝, 가운데는 그 사이
            const start = -tw / 2;
            const end = best.along + best.qw / 2;
            const mid = (start + end) / 2;
            out.push(Object.assign({}, t, {
                str: s + String(q.str).trim(),
                x: t.x + ux * mid,
                y: t.y + uy * mid,
                tw: end - start,
                th: Math.max(t.th, q.th || 0)
            }));
        });
        // Pass 2: 「X1」 + 「A」 또는 Pass 1 결과(「X1」) + 「a」처럼 뒤에 붙은 알파벳 한 글자를 잇는다
        const used2 = new Set();
        const out2 = [];
        out.forEach((t, i) => {
            if (used2.has(i)) return;
            const s = String(t.str).trim();
            if (!/^[A-Za-z]{1,2}['’′ʼ´`]?[-_]?\d{1,3}(?:-\d{1,2})?$/.test(s) || !(t.th > 0)) { out2.push(t); return; }
            const ux = Number.isFinite(t.dx) ? t.dx : 1;
            const uy = Number.isFinite(t.dy) ? t.dy : 0;
            const tw = t.tw > 0 ? t.tw : t.th * 0.6 * s.length;
            let best = null;
            out.forEach((q, j) => {
                if (j === i || used2.has(j)) return;
                if (!/^[A-Za-z]$/.test(String(q.str).trim())) return;
                const qx = Number.isFinite(q.dx) ? q.dx : 1;
                const qy = Number.isFinite(q.dy) ? q.dy : 0;
                if (qx * ux + qy * uy < 0.98) return;
                const rx = q.x - t.x, ry = q.y - t.y;
                const along = rx * ux + ry * uy;
                const perp = Math.abs(-rx * uy + ry * ux);
                const qw = q.tw > 0 ? q.tw : (q.th || t.th) * 0.6 * String(q.str).trim().length;
                if (along <= -t.th * 0.5 || along > tw / 2 + qw / 2 + t.th * 0.8) return;
                if (perp > Math.max(t.th, q.th || 0) * 0.8) return;
                if (!best || along < best.along) best = { j, q, along, qw };
            });
            if (!best) { out2.push(t); return; }
            used2.add(best.j);
            const q = best.q;
            const start = -tw / 2;
            const end = best.along + best.qw / 2;
            const mid = (start + end) / 2;
            out2.push(Object.assign({}, t, {
                str: s + String(q.str).trim(),
                x: t.x + ux * mid,
                y: t.y + uy * mid,
                tw: end - start,
                th: Math.max(t.th, q.th || 0)
            }));
        });
        return out2;
    }

    /**
     * 2026-11-27 「X9」가 「9」로 잡히던 문제: joinSplitLabels가 읽는 방향·가운데 어림으로 못 이은 「X」와 「9」가
     * 아주 가까이(글자 높이 1.6배 안) 따로 남아 있으면 방향과 상관없이 「X9」로 묶는다. 가장 가까운 짝부터.
     */
    function pairLeftoverLabels(texts) {
        const list = (texts || []).filter(Boolean);
        const LET = /^[A-Za-z]{1,2}['’′ʼ´`]?$/;
        const DIG = /^\d{1,3}(?:-\d{1,2})?[A-Za-z]?$/;
        const pairs = [];
        list.forEach((t, i) => {
            if (!LET.test(String(t.str).trim()) || !(t.th > 0)) return;
            list.forEach((q, j) => {
                if (!DIG.test(String(q.str).trim())) return;
                const d = Math.hypot(q.x - t.x, q.y - t.y);
                if (d <= Math.max(t.th, q.th || 0) * 1.6) pairs.push({ i, j, d });
            });
        });
        if (!pairs.length) return list;
        pairs.sort((a, b) => a.d - b.d);
        const used = new Set();
        const merged = new Map();
        pairs.forEach((p) => {
            if (used.has(p.i) || used.has(p.j)) return;
            used.add(p.i);
            used.add(p.j);
            const t = list[p.i];
            const q = list[p.j];
            merged.set(p.i, Object.assign({}, t, {
                str: String(t.str).trim() + String(q.str).trim(),
                x: (t.x + q.x) / 2,
                y: (t.y + q.y) / 2,
                th: Math.max(t.th, q.th || 0)
            }));
        });
        const out = [];
        list.forEach((t, i) => {
            if (merged.has(i)) out.push(merged.get(i));
            else if (!used.has(i)) out.push(t);
        });
        return out;
    }

    /** 표시 후보: 풍선(안 글자 포함) + 풍선 밖의 도면 글자 */
    function findMarkers(data, dims, o) {
        const bubbles = findBubbles(data.small, dims, o);
        const markers = bubbles.map((b) => ({ x: b.x, y: b.y, r: b.r, bubble: true, label: textInside(data.texts, b), tipX: b.tipX, tipY: b.tipY }));
        pairLeftoverLabels(joinSplitLabels(data.texts)).forEach((t) => {
            if (!t || !isLabelText(t.str)) return;
            if (bubbles.some((b) => Math.hypot(t.x - b.x, t.y - b.y) <= b.r * 1.3)) return; // 이미 풍선 안
            markers.push({ x: t.x, y: t.y, r: 0, bubble: false, label: String(t.str).trim(), dx: t.dx, dy: t.dy, tw: t.tw, th: t.th });
        });
        return markers;
    }

    /** 번호 글자 → 순서 값(1, 2 … / A=1, B=2 / X3 → 3 / ① → 1 / 가=1). 못 읽으면 null */
    function labelOrder(str) {
        const t = String(str == null ? '' : str).trim().replace(/['\u2019\u2032\u02BC\u00B4`]+/g, '');
        if (!t) return null;
        // 2026-11-27 가지 번호(X9-1 · 1-1)는 X9와 X10 사이로 — 9.01, 뒤 알파벳(X1A · X1a · Y1b)은 1.01 · 1.02
        const br = t.match(/(\d+)-(\d{1,2})([A-Za-z])?$/);
        if (br) return parseInt(br[1], 10) + parseInt(br[2], 10) / 100 + (br[3] ? (br[3].toUpperCase().charCodeAt(0) - 64) / 10000 : 0);
        const sub = t.match(/(\d+)([A-Za-z])$/);
        if (sub) return parseInt(sub[1], 10) + (sub[2].toUpperCase().charCodeAt(0) - 64) / 100;
        let m = t.match(/(\d+)(?!.*\d)/);
        if (m) return parseInt(m[1], 10);
        if (/^[A-Za-z]{1,2}$/.test(t)) return t.toUpperCase().split('').reduce((a, c) => a * 26 + (c.charCodeAt(0) - 64), 0);
        const circ = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'.indexOf(t);
        if (circ >= 0) return circ + 1;
        const ko = '가나다라마바사아자차카타파하'.indexOf(t);
        if (ko >= 0) return ko + 1;
        return null;
    }

    /**
     * 번호 글자의 계열(모양). 2026-11-02 증축으로 번호 체계가 바뀌는 도면(A~D 다음 1~4, X1~ 다음 A1~, Y'1~ 다음 Y1~)을
     * 한 줄로 알아보기 위해 「같은 계열 안에서는 번호가 이어지고, 계열이 바뀌는 곳은 새 시작」으로 본다.
     *  X1·X2 → 'X#' / A1 → 'A#' / 1·2 → '#' / A·B → 'L' / 가·나 → 'K' / ①② → 'C' / Y'1 → "Y'#"
     */
    function labelClass(label) {
        const t = String(label == null ? '' : label).trim().replace(/['\u2019\u2032\u02BC\u00B4`]/g, "'");
        if (!t) return '';
        if (/^[A-Za-z]{1,2}'?$/.test(t)) return t.indexOf("'") >= 0 ? "L'" : 'L';
        if (/^[가-힣]'?$/.test(t)) return 'K';
        if (/^[①-⑳]$/.test(t)) return 'C';
        return t.replace(/\d+(?:-\d{1,2})?[A-Za-z]?(?='?$)/g, '#').toUpperCase(); // X9-1·X1A·X1a도 X1과 같은 계열
    }

    /** 위치순 번호 줄을 계열별로 나눈 번호 → 계열 번호 목록(0부터). 글자 없는 표시는 앞 계열을 따른다 */
    function seriesIndexes(labels) {
        let cur = 0;
        let prevClass = '';
        return (labels || []).map((lb) => {
            const c = labelClass(lb);
            if (c && prevClass && c !== prevClass) cur++;
            if (c) prevClass = c;
            return cur;
        });
    }

    /** 위치순으로 늘어선 번호가 한 방향으로 이어지는 정도(0~1). 글자가 없으면 1. 계열이 바뀌는 곳은 새 시작으로 봐 건너뛴다 */
    function sequenceScore(group) {
        const items = group.items
            .map((m) => ({ v: labelOrder(m.label), c: labelClass(m.label) }))
            .filter((x) => x.v != null);
        if (items.length < 2) return group.items.some((m) => m.label) ? 0.3 : 1;
        const pairs = items.length - 1;
        let best = 0;
        [1, -1].forEach((dir) => {
            let ok = 0;
            let breaks = 0;
            for (let i = 1; i < items.length; i++) {
                if (items[i].c !== items[i - 1].c) { ok++; breaks++; } // 계열 바뀜 = 새 시작
                else if ((items[i].v - items[i - 1].v) * dir > 0) ok++;
            }
            // 계열이 너무 자주 바뀌면(A,3,B,7…) 번호 줄이 아니다 — 새 계열 시작은 많아야 전체의 40%
            if (breaks > Math.max(1, Math.floor(pairs * 0.4))) return;
            best = Math.max(best, ok / pairs);
        });
        return best;
    }

    /** axis 'col': 같은 높이(y)에 늘어선 표시 묶음(수직선 위치 = x) / 'row': 같은 x에 늘어선 묶음(수평선 위치 = y) */
    function alignGroups(markers, axis, dims, o) {
        const L = Math.max(dims.w, dims.h);
        const tol = L * o.alignTolFrac;
        const cross = (m) => (axis === 'col' ? m.y : m.x);   // 묶음을 정하는 값
        const along = (m) => (axis === 'col' ? m.x : m.y);   // 선 위치가 될 값
        const sorted = markers.slice().sort((a, b) => cross(a) - cross(b));
        const groups = [];
        sorted.forEach((m) => {
            const g = groups.find((q) => Math.abs(q.cross - cross(m)) <= tol);
            if (g) {
                g.items.push(m);
                g.cross = g.items.reduce((s, it) => s + cross(it), 0) / g.items.length;
            } else {
                groups.push({ cross: cross(m), items: [m] });
            }
        });
        const minGap = L * 0.01;
        const out = [];
        groups.forEach((g) => {
            g.items.sort((a, b) => along(a) - along(b));
            // 너무 붙은 표시(같은 풍선의 중복 글자)는 하나만
            const uniq = [];
            g.items.forEach((m) => {
                const last = uniq[uniq.length - 1];
                if (last && along(m) - along(last) < minGap) {
                    if (m.bubble && !last.bubble) uniq[uniq.length - 1] = m;
                    else if (!m.bubble && !last.bubble) {
                        // 2026-11-27 「X」와 「9」가 따로 남은 표시(못 이은 축 번호): 글자+숫자로 합친다(「9」만 남지 않게)
                        const ls = String(last.label || '');
                        const ms = String(m.label || '');
                        const letter = /^[A-Za-z]{1,2}['’′ʼ´`]?$/;
                        const digits = /^\d{1,3}(?:-\d{1,2})?[A-Za-z]?$/;
                        let lab = '';
                        if (letter.test(ls) && digits.test(ms)) lab = ls + ms;
                        else if (letter.test(ms) && digits.test(ls)) lab = ms + ls;
                        if (lab) uniq[uniq.length - 1] = Object.assign({}, last, { label: lab, x: (last.x + m.x) / 2, y: (last.y + m.y) / 2 });
                    }
                    return;
                }
                uniq.push(m);
            });
            g.items = uniq;
            const bubbles = uniq.filter((m) => m.bubble).length;
            const need = bubbles >= Math.ceil(uniq.length * 0.6) ? 2 : 3;
            if (uniq.length < need) return;
            g.bubbleFrac = bubbles / uniq.length;
            g.seq = sequenceScore(g);
            if (g.seq < 0.7) return; // 번호가 이어지지 않는 늘어섬(치수 글자 등)은 축 번호가 아니다
            g.score = uniq.length * (g.bubbleFrac >= 0.6 ? 2 : 1) * g.seq;
            out.push(g);
        });
        out.sort((a, b) => b.score - a.score);
        return out;
    }

    /**
     * 건물 영역(footprint) — 선분 가운데점의 3~97% 범위. 축 번호 풍선은 건물 바깥에 몇 개뿐이라 이 범위 바깥(또는 가장자리)에 놓인다.
     * 2026-11-02 「주차칸 숫자를 인식해버림 / 기본적으로 외곽에 있는 숫자나 알파벳」 — 건물 안쪽 번호는 축 번호가 아니다.
     */
    function footprintRange(data, dims) {
        const xs = [];
        const ys = [];
        const add = (q) => { xs.push((q[0] + q[2]) / 2); ys.push((q[1] + q[3]) / 2); };
        // 수직·수평 선분(벽·칸막이·치수선)만 — 번호 풍선의 작은 선(원 둘레)이 영역을 바깥으로 끌어당기지 않게
        (data.segments || []).forEach(add);
        if (xs.length < 30) return { x0: 0, x1: dims.w, y0: 0, y1: dims.h, ok: false };
        xs.sort((a, b) => a - b);
        ys.sort((a, b) => a - b);
        const at = (arr, f) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * f)))];
        const r = { x0: at(xs, 0.03), x1: at(xs, 0.97), y0: at(ys, 0.03), y1: at(ys, 0.97) };
        // 건물이 도면의 30%도 안 차지하면(자료가 적거나 일부만 읽힘) 외곽 판정을 하지 않는다
        r.ok = (r.x1 - r.x0) >= dims.w * 0.3 && (r.y1 - r.y0) >= dims.h * 0.3;
        return r;
    }

    /** 번호 줄(묶음)이 건물 영역 바깥·가장자리에 있나. 열 묶음(같은 y)은 위·아래, 행 묶음(같은 x)은 왼·오른쪽 가장자리 */
    function isOuterGroup(axis, g, fp, o) {
        if (!o.outerOnly || !fp || !fp.ok) return true;
        const lo = axis === 'col' ? fp.y0 : fp.x0;
        const hi = axis === 'col' ? fp.y1 : fp.x1;
        const band = (hi - lo) * o.outerBand;
        return g.cross <= lo + band || g.cross >= hi - band;
    }

    /** 도면 내용 범위(테두리·바깥 점 무시) — 반대편 끝까지 그을 때 쓴다 */
    function contentRange(segments, dims) {
        const xs = [];
        const ys = [];
        (segments || []).forEach((q) => {
            xs.push((q[0] + q[2]) / 2);
            ys.push((q[1] + q[3]) / 2);
        });
        if (xs.length < 4) return { x0: 0, x1: dims.w, y0: 0, y1: dims.h };
        xs.sort((a, b) => a - b);
        ys.sort((a, b) => a - b);
        const at = (arr, f) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * f)))];
        return { x0: at(xs, 0.01), x1: at(xs, 0.99), y0: at(ys, 0.01), y1: at(ys, 0.99) };
    }

    /** 표시 묶음 → 선들. counterpart: 반대편(위↔아래) 묶음이 있으면 그 사이가 길이 */
    /**
     * 2026-11-16 「행열 선 못찾고 이름에다 박는거」 — 번호가 풍선 없이 글자만 있고 통심선이 글자 옆의 짧은 기둥선(깃발 모양)일 때,
     * 글자 가운데에 박지 않고 글자 바로 옆의 짧은 수직(행이면 수평) 선에 맞춘다.
     * pieces: 이 축의 선분 조각 [{ pos, a0, a1 }]. 못 찾으면 null.
     */
    function poleBesideText(axis, m, pieces) {
        if (!m || m.bubble || !(m.th > 0) || !pieces || !pieces.length) return null;
        const col = axis === 'col';
        const ax = Math.abs(num(m.dx, 1)), ay = Math.abs(num(m.dy, 0));
        const bw = ax * m.tw + ay * m.th;   // x 방향 크기
        const bh = ay * m.tw + ax * m.th;   // y 방향 크기
        const hp = (col ? bw : bh) / 2;     // 선 위치 방향 반폭
        const ha = (col ? bh : bw) / 2;     // 선이 달리는 방향 반폭
        const c = col ? m.x : m.y;
        const k = col ? m.y : m.x;
        const reach = hp + m.th * 1.2;
        let best = null;
        const cands = [];
        pieces.forEach((p) => {
            const len = p.a1 - p.a0;
            if (len < m.th * 0.7 || len > m.th * 6) return;   // 글자 높이 안팎의 짧은 기둥선만
            const d = Math.abs(p.pos - c);
            if (d > reach) return;
            const ov = Math.min(p.a1, k + ha) - Math.max(p.a0, k - ha);
            if (ov < Math.min(len, ha * 2) * 0.5) return;     // 글자 높이와 겹쳐야
            cands.push({ d, p, len });
            // 2026-11-18 깃발(▌) 모양 표시: 짧은 테두리선 여럿 중 가장 긴 기둥(도면 쪽으로 더 내려온 선)이 통심선이다
            // (굿모닝병원 지하1층: 기둥 1300 · 깃발 테두리 780). 길이가 거의 같으면 가까운 쪽.
            if (!best || len > best.len * 1.1 || (len >= best.len / 1.1 && d < best.d)) best = { d, p, len };
        });
        // 2026-12-08 대영전자 광주사업장 1층: 축 번호 옆 깃발(◣ 폭 15px 네모)의 두 테두리 길이가 똑같아서 글자 쪽 테두리를
        // 골랐고, 실제 통심선(반대쪽 테두리에서 일점쇄선으로 도면 끝까지 이어지는 선)보다 모든 행·열이 깃발 폭만큼 밀렸다.
        // 고른 기둥과 같은 깃발(글자 높이 0.6배 안)의 테두리들만 놓고, 「같은 위치로 도면 쪽까지 이어지는 조각의 길이 합」을 재서
        // 글자 높이 10배 이상·다른 테두리의 1.5배 이상 길게 이어지는 선이 있으면 그 선을 고른다(옆 축 번호의 깃발은 멀어서 안 섞임).
        const local = best ? cands.filter((cd) => Math.abs(cd.p.pos - best.p.pos) <= m.th * 0.6) : [];
        if (local.length > 1) {
            const tol = Math.max(0.75, m.th * 0.02);
            let ext = null;
            local.forEach((cd) => {
                let sum = 0;
                pieces.forEach((q) => {
                    if (Math.abs(q.pos - cd.p.pos) <= tol) sum += q.a1 - q.a0;
                });
                if (!ext || sum > ext.sum * 1.05 || (sum >= ext.sum / 1.05 && cd.d < ext.cd.d)) ext = { sum, cd };
            });
            if (ext && ext.sum >= m.th * 10) {
                const others = local.filter((cd) => cd !== ext.cd && Math.abs(cd.p.pos - ext.cd.p.pos) > tol);
                // 다른 후보보다 확실히 길게 이어질 때만(둘 다 길면 예전 규칙 그대로)
                const runner = others.reduce((mx, cd) => {
                    let sum = 0;
                    pieces.forEach((q) => { if (Math.abs(q.pos - cd.p.pos) <= tol) sum += q.a1 - q.a0; });
                    return Math.max(mx, sum);
                }, 0);
                if (ext.sum >= runner * 1.5) return ext.cd.p;
            }
        }
        return best ? best.p : null;
    }

    function linesFromGroup(axis, g, counter, dims, content, chains, o, pieces) {
        const L = Math.max(dims.w, dims.h);
        const snapTol = L * o.snapTolFrac;
        const full = axis === 'col' ? [content.y0, content.y1] : [content.x0, content.x1];
        // 선 위치: 풍선에서 뻗은 지시선의 끝이 있으면 그 좌표(열은 x, 행은 y), 없으면 풍선 가운데
        const along = (m) => (axis === 'col' ? (Number.isFinite(m.tipX) ? m.tipX : m.x) : (Number.isFinite(m.tipY) ? m.tipY : m.y));
        const crossOf = (m) => (axis === 'col' ? m.y : m.x);
        const lines = [];
        g.items.forEach((m) => {
            let pos = along(m);
            let a0;
            let a1;
            // 반대편 묶음에서 같은 위치(±허용)의 표시
            const twin = counter ? counter.items.find((q) => Math.abs(along(q) - pos) <= snapTol * 0.6) : null;
            if (twin) {
                pos = (pos + along(twin)) / 2;
                a0 = Math.min(crossOf(m), crossOf(twin));
                a1 = Math.max(crossOf(m), crossOf(twin));
            } else {
                // 이 줄이 도면의 어느 쪽에 있나 → 반대편 내용 끝까지
                const mid = (full[0] + full[1]) / 2;
                const c = crossOf(m);
                if (c <= mid) { a0 = c; a1 = full[1]; } else { a0 = full[0]; a1 = c; }
            }
            // 근처 긴 선이 있으면 그 위치·길이(더 정확).
            // 2026-11-02 입면도(X1~X19)에서 풍선 옆을 지나가는 다른 세로선(지시선·치수선)에 달라붙어 선이 엉뚱한 곳에 그어지던 문제:
            // ① 풍선 가운데(또는 지시선 끝)와 아주 가깝고(풍선 반지름의 절반·최소 0.3%) ② 그 선이 풍선에서 이어져 나온 것(한쪽 끝이 풍선 4배 이내)일 때만 맞춘다.
            const rr = m.r || 0;
            const tight = Math.max(rr * 0.5, L * 0.003, 3);
            const near = Math.max(rr * 4, L * 0.02);
            // 지시선이 있으면 그 끝에서부터 얼마나 떨어져 시작하는지(풍선 ~ 지시선 ~ 틈 ~ 통심선)
            const cm = axis === 'col' ? (Number.isFinite(m.tipY) ? m.tipY : m.y) : (Number.isFinite(m.tipX) ? m.tipX : m.x);
            let best = null;
            const fits = (ch, d, maxD) => {
                if (d > maxD) return false;
                if (Math.min(Math.abs(ch.a0 - cm), Math.abs(ch.a1 - cm)) > near) return false;
                const overlap = Math.min(ch.a1, a1) - Math.max(ch.a0, a0);
                return overlap >= (a1 - a0) * 0.5;
            };
            chains.forEach((ch) => {
                const d = Math.abs(ch.pos - pos);
                if (!fits(ch, d, tight)) return;
                if (!best || d < best.d) best = { d, ch };
            });
            // 2026-11-11 풍선이 통심선에서 조금 떨어져 그려진 도면(X5 풍선이 실선보다 오른쪽에 있음): 좁은 범위에 선이 없으면
            // 조금 더 넓게 찾되, 후보가 한 줄뿐일 때만 쓴다(입면도처럼 옆 선이 여럿이면 풍선 가운데를 그대로 둔다).
            // 2026-12-08 대영전자 1층: 글자 옆 깃발 기둥이 있는 표시(풍선 아님)는 넓게 찾지 않는다 — 옆 축(X18) 근처의 뭉친 선에
            // X17이 달라붙고 X18이 중복으로 빠졌다. 깃발 기둥이 곧 통심선 위치다.
            const pole = best ? null : poleBesideText(axis, m, pieces);
            if (!best && !pole) {
                const wide = Math.max(rr * 2.5, L * 0.02);
                const cands = [];
                chains.forEach((ch) => {
                    const d = Math.abs(ch.pos - pos);
                    if (d > tight && fits(ch, d, wide)) cands.push({ d, ch });
                });
                if (cands.length === 1) best = cands[0];
            }
            if (best) {
                pos = best.ch.pos;
                a0 = Math.min(a0, best.ch.a0);
                a1 = Math.max(a1, best.ch.a1);
            } else if (pole) {
                pos = pole.pos;
            }
            lines.push({ pos, a0, a1, label: m.label || '', tier: 'M' });
        });
        // 같은 위치 중복 제거
        lines.sort((a, b) => a.pos - b.pos);
        const dedup = [];
        lines.forEach((l) => {
            const last = dedup[dedup.length - 1];
            if (last && l.pos - last.pos < L * 0.004) return;
            dedup.push(l);
        });
        return dedup;
    }

    function finishLines(lines) {
        if (!lines.length) return { lines: [], labelled: false, seriesCount: 0 };
        const labelled = lines.filter((l) => l.label);
        const distinct = new Set(labelled.map((l) => l.label)).size === labelled.length;
        const useLabels = labelled.length >= Math.ceil(lines.length * 0.9) && distinct;
        lines.forEach((l) => { if (!useLabels) l.label = ''; });
        // 번호 계열(A~D 다음 1~4 …): 도면 글자를 쓸 때만 나눈다. 계열마다 선 길이를 따로 맞춘다(증축동은 범위가 다를 수 있음)
        const idx = useLabels ? seriesIndexes(lines.map((l) => l.label)) : lines.map(() => 0);
        lines.forEach((l, i) => { l.series = idx[i]; });
        const seriesCount = (idx.length ? Math.max.apply(null, idx) : 0) + 1;
        for (let k = 0; k < seriesCount; k++) {
            const mem = lines.filter((l) => l.series === k);
            if (!mem.length) continue;
            const a0 = Math.min.apply(null, mem.map((l) => l.a0));
            const a1 = Math.max.apply(null, mem.map((l) => l.a1));
            mem.forEach((l) => { l.a0 = a0; l.a1 = a1; });
        }
        return { lines, labelled: useLabels, seriesCount };
    }

    function detectByMarkers(data, dims, o) {
        const markers = findMarkers(data, dims, o);
        if (markers.length < 2) return null;
        const content = contentRange(data.segments, dims);
        const L = Math.max(dims.w, dims.h);
        const split = splitAxisSegments(data.segments, o.angleTol);
        const colChains = chainPieces(split.cols, L * o.posTolFrac, L * o.gapFrac).filter((c) => c.a1 - c.a0 >= dims.h * 0.2);
        const rowChains = chainPieces(split.rows, L * o.posTolFrac, L * o.gapFrac).filter((c) => c.a1 - c.a0 >= dims.w * 0.2);
        const fp = footprintRange(data, dims);
        const pick = (axis, chains) => {
            const groups = alignGroups(markers, axis, dims, o).filter((g) => isOuterGroup(axis, g, fp, o));
            if (!groups.length) return { lines: [], labelled: false };
            const best = groups[0];
            const span = axis === 'col' ? dims.h : dims.w;
            // 반대편에 같은 번호 줄이 또 있으면(위·아래 / 왼·오른쪽) 그 사이가 선 길이
            const counter = groups.find((g) => g !== best && Math.abs(g.cross - best.cross) >= span * 0.15
                && g.items.filter((m) => best.items.some((q) => Math.abs((axis === 'col' ? m.x - q.x : m.y - q.y)) <= L * o.snapTolFrac * 0.6)).length >= Math.ceil(best.items.length * 0.6));
            return finishLines(linesFromGroup(axis, best, counter || null, dims, content, chains, o, axis === 'col' ? split.cols : split.rows));
        };
        const c = pick('col', colChains);
        const r = pick('row', rowChains);
        if (!c.lines.length && !r.lines.length) return null;
        return { c, r };
    }

    /**
     * data: { segments: [[x1,y1,x2,y2]…](수직·수평 위주, 이미지 좌표), small: [[…]](작은 선분 — 번호 풍선 모양 판정용),
     *         texts: [{ str, x, y }](글자 중심, 이미지 좌표) }
     * dims: { w, h } 이미지 좌표 크기. opts: DEFAULTS 덮어쓰기.
     * 반환: { cols: [{ x, y1, y2, label, tier }], rows: [{ y, x1, x2, label, tier }], weak: bool, source: 'markers'|'lines' }
     *   tier: 'M' 번호 풍선·글자 기반 / 'A'·'B'·'C' 선 기반(C = 확실하지 않음)
     */
    function detect(data, dims, opts) {
        const o = Object.assign({}, DEFAULTS, opts || {});
        const d = data || {};
        const dm = { w: num(dims && dims.w, 0), h: num(dims && dims.h, 0) };
        if (!(dm.w > 0 && dm.h > 0)) return { cols: [], rows: [], weak: false };
        // 1순위: 번호 풍선·글자
        const m = detectByMarkers(d, dm, o);
        if (m) {
            return {
                cols: m.c.lines.map((l) => ({ x: l.pos, y1: l.a0, y2: l.a1, label: l.label, tier: 'M', series: l.series || 0 })),
                rows: m.r.lines.map((l) => ({ y: l.pos, x1: l.a0, x2: l.a1, label: l.label, tier: 'M', series: l.series || 0 })),
                weak: false,
                labelled: { cols: !!m.c.labelled, rows: !!m.r.labelled },
                seriesCount: { cols: m.c.seriesCount || (m.c.lines.length ? 1 : 0), rows: m.r.seriesCount || (m.r.lines.length ? 1 : 0) },
                source: 'markers'
            };
        }
        // 보조: 선 기반
        const split = splitAxisSegments(d.segments, o.angleTol);
        const c = detectAxis('col', split.cols, dm, d, o);
        const r = detectAxis('row', split.rows, dm, d, o);
        return {
            cols: c.lines.map((l) => ({ x: l.pos, y1: l.a0, y2: l.a1, label: l.label, tier: l.tier })),
            rows: r.lines.map((l) => ({ y: l.pos, x1: l.a0, x2: l.a1, label: l.label, tier: l.tier })),
            weak: [c.tier, r.tier].filter(Boolean).every((t) => t === 'C') && !!(c.lines.length || r.lines.length),
            labelled: { cols: !!c.labelled, rows: !!r.labelled },
            source: 'lines'
        };
    }

    const api = { joinSplitLabels, footprintRange, isOuterGroup, DEFAULTS, LABEL_RE, isLabelText, labelClass, seriesIndexes, textFromItem, poleBesideText, textInside, splitAxisSegments, chainPieces, labelAtEnd, bubbleAtEnd, findBubbles, findMarkers, alignGroups, labelOrder, detect };
    root.BSA = root.BSA || {};
    root.BSA.gridAutoDetect = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
