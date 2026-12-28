/**
 * 도면 편집기 — DXF 층 벡터 저장(2026-11-24)
 * DXF로 올린 층은 그림이 아니라 캐드 선 자료(벡터 PDF 안 /BSADxf 스트림, js/core/dxf-view.js 모델)로 고친다.
 *  - 편집기 개체(js/shared/drawing-editor.js drawObj)를 「기록용 가짜 캔버스」(createRecorder)로 그려 선·채움·글자·지우기 영역을 얻는다.
 *    흰색으로 칠한 곳(지우개·영역 지우기·문 아래 벽 뚫기·창문 안쪽 …) = 지우기 영역(볼록 다각형).
 *  - 지우기 영역은 그 앞에 있던 선(원래 캐드 선 + 먼저 그린 개체)을 잘라낸다(Cyrus-Beck). 채움·글자는 가운데가 영역 안이면 뺀다.
 *  - 결과를 「펼친 DXF」(dxf-read.js flattenDxf 모양, 캐드 실좌표)로 돌려준다 → dxf-to-pdf.js convertFlatToPdf(옛 fit 그대로).
 * 좌표: 편집기 = 도면 그림 픽셀(refW×refH, 마킹과 같은 기준). PDF 점 = (x·pageW/refW, pageH − y·pageH/refH). 캐드 = 점/s + ox.
 */
(function (root) {
    'use strict';

    var CAP_RATIO = 0.72; // dxf-to-pdf.js와 같다
    var HANGUL_RE = /[\uAC00-\uD7A3\u3130-\u318F\u1100-\u11FF]/;
    var HANGUL_RATIO = 0.96; // dxf-view.js 맑은 고딕 한글(asc+desc)과 일치
    function textHeightRatio(str) { return HANGUL_RE.test(String(str || '')) ? HANGUL_RATIO : CAP_RATIO; }

    // ───────── 기하 ─────────

    function polyArea(pts) {
        var a = 0;
        for (var i = 0, n = pts.length; i < n; i++) {
            var p = pts[i], q = pts[(i + 1) % n];
            a += p[0] * q[1] - q[0] * p[1];
        }
        return a / 2;
    }

    /** 볼록 다각형 → 변마다 바깥 법선 */
    function makeConvex(pts) {
        var clean = [];
        for (var i = 0; i < pts.length; i++) {
            var p = pts[i], last = clean[clean.length - 1];
            if (!last || Math.abs(p[0] - last[0]) > 1e-9 || Math.abs(p[1] - last[1]) > 1e-9) clean.push([p[0], p[1]]);
        }
        if (clean.length > 1) {
            var f = clean[0], l = clean[clean.length - 1];
            if (Math.abs(f[0] - l[0]) < 1e-9 && Math.abs(f[1] - l[1]) < 1e-9) clean.pop();
        }
        if (clean.length < 3) return null;
        var area = polyArea(clean);
        if (Math.abs(area) < 1e-12) return null;
        var sgn = area > 0 ? 1 : -1; // 반시계(양)면 바깥 법선 = (dy, -dx)
        var edges = [];
        var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (var k = 0; k < clean.length; k++) {
            var a = clean[k], b = clean[(k + 1) % clean.length];
            var dx = b[0] - a[0], dy = b[1] - a[1];
            edges.push({ px: a[0], py: a[1], nx: sgn * dy, ny: -sgn * dx });
            if (a[0] < x0) x0 = a[0]; if (a[0] > x1) x1 = a[0];
            if (a[1] < y0) y0 = a[1]; if (a[1] > y1) y1 = a[1];
        }
        return { pts: clean, edges: edges, bbox: [x0, y0, x1, y1] };
    }

    /** 선분 P0→P1 중 볼록 다각형 안에 든 구간 [t0, t1] | null */
    function segInside(poly, x0, y0, x1, y1) {
        var tE = 0, tL = 1, dx = x1 - x0, dy = y1 - y0;
        var E = poly.edges;
        for (var i = 0; i < E.length; i++) {
            var e = E[i];
            var N = e.nx * (x0 - e.px) + e.ny * (y0 - e.py);
            var D = e.nx * dx + e.ny * dy;
            if (Math.abs(D) < 1e-15) { if (N > 0) return null; continue; }
            var t = -N / D;
            if (D > 0) { if (t < tL) tL = t; } else if (t > tE) tE = t;
            if (tE >= tL) return null;
        }
        return [tE, tL];
    }

    function pointInConvex(poly, x, y) {
        var E = poly.edges;
        for (var i = 0; i < E.length; i++) {
            if (E[i].nx * (x - E[i].px) + E[i].ny * (y - E[i].py) > 1e-9) return false;
        }
        return true;
    }

    function bboxOverlap(a, b) { return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]); }

    /** 선분을 두께 r로 감싼 볼록 다각형(양 끝 반원은 6조각) */
    function capsule(ax, ay, bx, by, r) {
        var dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
        var pts = [];
        var k, ang, steps = 6;
        if (L < 1e-9) {
            for (k = 0; k < 12; k++) { ang = (k / 12) * Math.PI * 2; pts.push([ax + Math.cos(ang) * r, ay + Math.sin(ang) * r]); }
            return makeConvex(pts);
        }
        var base = Math.atan2(dy, dx);
        for (k = 0; k <= steps; k++) { ang = base - Math.PI / 2 + (k / steps) * Math.PI; pts.push([bx + Math.cos(ang) * r, by + Math.sin(ang) * r]); }
        for (k = 0; k <= steps; k++) { ang = base + Math.PI / 2 + (k / steps) * Math.PI; pts.push([ax + Math.cos(ang) * r, ay + Math.sin(ang) * r]); }
        return makeConvex(pts);
    }

    /**
     * 폴리선(평평한 배열 [x,y,…])에서 다각형들 안 구간을 빼고 남은 조각들(평평한 배열 목록).
     * 하나도 안 잘리면 null(그대로 둠).
     */
    function cutPolyline(flatPts, closed, polys) {
        var n = flatPts.length / 2;
        if (n < 2) return null;
        var segCount = closed ? n : n - 1;
        var out = [], cur = null, touched = false;
        for (var s = 0; s < segCount; s++) {
            var i0 = s, i1 = (s + 1) % n;
            var x0 = flatPts[i0 * 2], y0 = flatPts[i0 * 2 + 1], x1 = flatPts[i1 * 2], y1 = flatPts[i1 * 2 + 1];
            var sb = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
            var ivs = [];
            for (var k = 0; k < polys.length; k++) {
                if (!bboxOverlap(sb, polys[k].bbox)) continue;
                var iv = segInside(polys[k], x0, y0, x1, y1);
                if (iv && iv[1] - iv[0] > 1e-9) ivs.push(iv);
            }
            if (!ivs.length) {
                if (!cur) { cur = [x0, y0]; }
                cur.push(x1, y1);
                continue;
            }
            touched = true;
            ivs.sort(function (a, b) { return a[0] - b[0]; });
            // 겹치는 구간 합치기 → 남는 구간
            var keep = [], t = 0;
            for (var j = 0; j < ivs.length; j++) {
                if (ivs[j][0] > t) keep.push([t, ivs[j][0]]);
                if (ivs[j][1] > t) t = ivs[j][1];
            }
            if (t < 1) keep.push([t, 1]);
            var dx = x1 - x0, dy = y1 - y0;
            var reachedEnd = false;
            for (var q = 0; q < keep.length; q++) {
                var a = keep[q][0], b = keep[q][1];
                if (b - a < 1e-6) continue;
                var ax = x0 + dx * a, ay = y0 + dy * a, bx = x0 + dx * b, by = y0 + dy * b;
                if (a <= 1e-9 && cur) cur.push(bx, by);
                else {
                    if (cur && cur.length >= 4) out.push(cur);
                    cur = [ax, ay, bx, by];
                }
                if (b < 1 - 1e-9) { out.push(cur); cur = null; } else reachedEnd = true;
            }
            if (!reachedEnd) { if (cur && cur.length >= 4) out.push(cur); cur = null; }
        }
        if (!touched) return null;
        if (cur && cur.length >= 4) out.push(cur);
        // 닫힌 폴리선: 마지막 조각이 첫 조각에 이어지면 붙인다
        if (closed && out.length > 1) {
            var first = out[0], lastP = out[out.length - 1];
            if (Math.abs(first[0] - lastP[lastP.length - 2]) < 1e-9 && Math.abs(first[1] - lastP[lastP.length - 1]) < 1e-9
                && Math.abs(first[0] - flatPts[0]) < 1e-9 && Math.abs(first[1] - flatPts[1]) < 1e-9) {
                out[0] = lastP.concat(first.slice(2));
                out.pop();
            }
        }
        return out;
    }

    // ───────── 기록용 캔버스 ─────────

    function isWhite(style) {
        var s = String(style || '').replace(/\s+/g, '').toLowerCase();
        return s === '#fff' || s === '#ffffff' || s === 'white' || s === 'rgb(255,255,255)';
    }

    function parseShade01(style) {
        var s = String(style || '').replace(/\s+/g, '').toLowerCase();
        var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
        var r = 128, g = 128, b = 128;
        if (m) {
            var h = m[1];
            if (h.length === 3) { r = parseInt(h[0] + h[0], 16); g = parseInt(h[1] + h[1], 16); b = parseInt(h[2] + h[2], 16); }
            else { r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16); }
        } else {
            var m2 = /^rgba?\((\d+),(\d+),(\d+)/.exec(s);
            if (!m2) return undefined;
            r = +m2[1]; g = +m2[2]; b = +m2[3];
        }
        return Math.round(((0.299 * r + 0.587 * g + 0.114 * b) / 255) * 100) / 100;
    }

    /**
     * 캔버스 2D 흉내(편집기 drawObj가 쓰는 만큼). 처음 변환 base = [a,b,c,d,e,f](그림 픽셀 → PDF 점).
     * events: { type:'line', pts, closed, w } | { type:'fill', pts } | { type:'erase', polys } | { type:'text', x, y, size, rot, text }
     * (좌표·굵기·크기는 모두 PDF 점)
     */
    function createRecorder(base) {
        var events = [];
        var M = base.slice();
        var st = {
            lineWidth: 1, fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif',
            textAlign: 'start', textBaseline: 'alphabetic', lineCap: 'butt', lineJoin: 'miter', clips: []
        };
        var stack = [];
        var path = [], sub = null;
        function tp(x, y) { return [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]]; }
        function scaleK() { return Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1; }
        function mul(a, b, c, d, e, f) {
            M = [M[0] * a + M[2] * b, M[1] * a + M[3] * b, M[0] * c + M[2] * d, M[1] * c + M[3] * d,
                M[0] * e + M[2] * f + M[4], M[1] * e + M[3] * f + M[5]];
        }
        function addPt(x, y) {
            if (!sub) { sub = { pts: [], closed: false }; path.push(sub); }
            sub.pts.push(tp(x, y));
        }
        function arcPts(cx, cy, rx, ry, rot, a0, a1, ccw) {
            var sweep = a1 - a0;
            if (!ccw && sweep < 0) sweep += Math.PI * 2 * Math.ceil(-sweep / (Math.PI * 2));
            if (ccw && sweep > 0) sweep -= Math.PI * 2 * Math.ceil(sweep / (Math.PI * 2));
            if (Math.abs(a1 - a0) >= Math.PI * 2 - 1e-9) sweep = ccw ? -Math.PI * 2 : Math.PI * 2;
            var steps = Math.max(8, Math.ceil(Math.abs(sweep) / (Math.PI / 24)));
            var cr = Math.cos(rot || 0), sr = Math.sin(rot || 0);
            for (var i = 0; i <= steps; i++) {
                var t = a0 + (sweep * i) / steps;
                var ex = Math.cos(t) * rx, ey = Math.sin(t) * ry;
                addPt(cx + ex * cr - ey * sr, cy + ex * sr + ey * cr);
            }
        }
        function flatOf(pts) { var a = []; for (var i = 0; i < pts.length; i++) a.push(pts[i][0], pts[i][1]); return a; }
        /** 지금 잘림 영역(여러 볼록 다각형의 교집합) 안 조각만 */
        function clipToCurrent(flatPts, closed) {
            if (!st.clips.length) return [{ pts: flatPts, closed: closed }];
            var n = flatPts.length / 2, segN = closed ? n : n - 1, out = [], cur = null;
            for (var s = 0; s < segN; s++) {
                var i1 = (s + 1) % n;
                var x0 = flatPts[s * 2], y0 = flatPts[s * 2 + 1], x1 = flatPts[i1 * 2], y1 = flatPts[i1 * 2 + 1];
                var tE = 0, tL = 1, ok = true;
                for (var c = 0; c < st.clips.length && ok; c++) {
                    for (var k = 0; k < st.clips[c].length && ok; k++) {
                        var iv = segInside(st.clips[c][k], x0, y0, x1, y1);
                        if (!iv) { ok = false; break; }
                        if (iv[0] > tE) tE = iv[0];
                        if (iv[1] < tL) tL = iv[1];
                    }
                }
                if (!ok || tL - tE < 1e-9) { if (cur) { out.push({ pts: cur, closed: false }); cur = null; } continue; }
                var dx = x1 - x0, dy = y1 - y0;
                var ax = x0 + dx * tE, ay = y0 + dy * tE, bx = x0 + dx * tL, by = y0 + dy * tL;
                if (cur && tE < 1e-9) cur.push(bx, by);
                else { if (cur) out.push({ pts: cur, closed: false }); cur = [ax, ay, bx, by]; }
                if (tL < 1 - 1e-9) { out.push({ pts: cur, closed: false }); cur = null; }
            }
            if (cur) out.push({ pts: cur, closed: false });
            if (out.length === 1 && closed && out[0].pts.length / 2 === n + 1) return [{ pts: flatPts, closed: true }];
            return out;
        }
        function convexOfPath() {
            var list = [];
            path.forEach(function (sp) { if (sp.pts.length >= 3) { var cv = makeConvex(sp.pts); if (cv) list.push(cv); } });
            return list;
        }
        var ctx = {
            canvas: null,
            setLineDash: function () {}, getLineDash: function () { return []; },
            save: function () { stack.push({ M: M.slice(), st: Object.assign({}, st, { clips: st.clips.slice() }) }); },
            restore: function () { var s = stack.pop(); if (s) { M = s.M; st = s.st; } },
            translate: function (x, y) { mul(1, 0, 0, 1, x, y); },
            scale: function (x, y) { mul(x, 0, 0, y, 0, 0); },
            rotate: function (a) { var c = Math.cos(a), s = Math.sin(a); mul(c, s, -s, c, 0, 0); },
            beginPath: function () { path = []; sub = null; },
            moveTo: function (x, y) { sub = { pts: [], closed: false }; path.push(sub); sub.pts.push(tp(x, y)); },
            lineTo: function (x, y) { addPt(x, y); },
            closePath: function () { if (sub) { sub.closed = true; var f = sub.pts[0]; sub = { pts: [f], closed: false }; path.push(sub); } },
            rect: function (x, y, w, h) {
                sub = { pts: [tp(x, y), tp(x + w, y), tp(x + w, y + h), tp(x, y + h)], closed: true };
                path.push(sub);
                sub = { pts: [tp(x, y)], closed: false }; path.push(sub);
            },
            arc: function (cx, cy, r, a0, a1, ccw) { arcPts(cx, cy, r, r, 0, a0, a1, ccw); },
            ellipse: function (cx, cy, rx, ry, rot, a0, a1, ccw) { arcPts(cx, cy, rx, ry, rot, a0, a1, ccw); },
            stroke: function () {
                var w = st.lineWidth * scaleK();
                var white = isWhite(st.strokeStyle);
                path.forEach(function (sp) {
                    if (sp.pts.length < 1) return;
                    if (white) {
                        var polys = [];
                        var pts = sp.pts.slice();
                        if (sp.closed) pts.push(pts[0]);
                        if (pts.length === 1) polys.push(capsule(pts[0][0], pts[0][1], pts[0][0], pts[0][1], w / 2));
                        for (var i = 0; i + 1 < pts.length; i++) polys.push(capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], w / 2));
                        events.push({ type: 'erase', polys: polys.filter(Boolean) });
                        return;
                    }
                    if (sp.pts.length < 2) return;
                    clipToCurrent(flatOf(sp.pts), sp.closed).forEach(function (piece) {
                        if (piece.pts.length >= 4) events.push({ type: 'line', pts: piece.pts, closed: piece.closed, w: w });
                    });
                });
            },
            fill: function () {
                var white = isWhite(st.fillStyle);
                path.forEach(function (sp) {
                    if (sp.pts.length < 3) return;
                    if (white) {
                        var cv = makeConvex(sp.pts);
                        if (cv) events.push({ type: 'erase', polys: [cv] });
                    } else {
                        var sh01 = parseShade01(st.fillStyle);
                        var fev = { type: 'fill', pts: flatOf(sp.pts) };
                        if (sh01 != null) fev.shade = sh01;
                        events.push(fev);
                    }
                });
            },
            clip: function () { var list = convexOfPath(); if (list.length) st.clips.push(list); },
            fillRect: function (x, y, w, h) { var p = path, s2 = sub; ctx.beginPath(); ctx.rect(x, y, w, h); ctx.fill(); path = p; sub = s2; },
            strokeRect: function (x, y, w, h) { var p = path, s2 = sub; ctx.beginPath(); ctx.rect(x, y, w, h); ctx.stroke(); path = p; sub = s2; },
            clearRect: function () {},
            fillText: function (text, x, y) {
                var m = /(\d+(?:\.\d+)?)px/.exec(st.font || '');
                var px = m ? parseFloat(m[1]) : 10;
                var p = tp(x, y);
                // 글자 방향(점 공간, y 위쪽) → 반시계 각도
                var rot = Math.atan2(M[1], M[0]) * 180 / Math.PI;
                events.push({ type: 'text', x: p[0], y: p[1], size: px * scaleK(), rot: rot, text: String(text) });
            },
            strokeText: function () {},
            measureText: function (t) { var m = /(\d+(?:\.\d+)?)px/.exec(st.font || ''); return { width: String(t).length * (m ? parseFloat(m[1]) : 10) * 0.6 }; },
            drawImage: function () {}
        };
        ['lineWidth', 'fillStyle', 'strokeStyle', 'font', 'textAlign', 'textBaseline', 'lineCap', 'lineJoin'].forEach(function (k) {
            Object.defineProperty(ctx, k, { get: function () { return st[k]; }, set: function (v) { st[k] = v; } });
        });
        ['imageSmoothingEnabled', 'imageSmoothingQuality', 'globalAlpha'].forEach(function (k) { ctx[k] = null; });
        return { ctx: ctx, events: events };
    }

    /** 그림 픽셀 ↔ PDF 점 변환 */
    function modelToDocPt(xPt, yPt, refW, refH, pageW, pageH) {
        return [(xPt * refW) / pageW, refH - (yPt * refH) / pageH];
    }
    function docToModelPt(xDoc, yDoc, refW, refH, pageW, pageH) {
        return [(xDoc * pageW) / refW, ((refH - yDoc) * pageH) / refH];
    }

    function segDistPt(px, py, x1, y1, x2, y2) {
        var dx = x2 - x1, dy = y2 - y1;
        var L = dx * dx + dy * dy;
        var t = L > 1e-18 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L)) : 0;
        return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }

    /** Liang-Barsky 선분-사각형 교차 판정(경계 포함) */
    function segIntersectsRect(x1, y1, x2, y2, rx0, ry0, rx1, ry1) {
        var dx = x2 - x1, dy = y2 - y1;
        var t0 = 0, t1 = 1;
        var p = [-dx, dx, -dy, dy];
        var q = [x1 - rx0, rx1 - x1, y1 - ry0, ry1 - y1];
        for (var i = 0; i < 4; i++) {
            if (Math.abs(p[i]) < 1e-15) {
                if (q[i] < 0) return false;
            } else {
                var r = q[i] / p[i];
                if (p[i] < 0) {
                    if (r > t1) return false;
                    if (r > t0) t0 = r;
                } else {
                    if (r < t0) return false;
                    if (r < t1) t1 = r;
                }
            }
        }
        return t0 <= t1;
    }

    /** 두 유한 선분 교점 [x, y] | null */
    function segCrossPt(x1, y1, x2, y2, x3, y3, x4, y4) {
        var d1x = x2 - x1, d1y = y2 - y1, d2x = x4 - x3, d2y = y4 - y3;
        var den = d1x * d2y - d1y * d2x;
        var sc = Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y);
        if (!(sc > 1e-12) || Math.abs(den) <= 1e-9 * sc) return null;
        var t = ((x3 - x1) * d2y - (y3 - y1) * d2x) / den;
        var u = ((x3 - x1) * d1y - (y3 - y1) * d1x) / den;
        if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
        return [x1 + t * d1x, y1 + t * d1y];
    }

    function pointInRing(coords, s, cnt, px, py) {
        var inside = false;
        for (var i = 0, j = cnt - 1; i < cnt; j = i++) {
            var xi = coords[s + i * 2], yi = coords[s + i * 2 + 1];
            var xj = coords[s + j * 2], yj = coords[s + j * 2 + 1];
            if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-15) + xi)) {
                inside = !inside;
            }
        }
        return inside;
    }

    function toHiddenChecker(h) {
        if (!h) return null;
        if (typeof h.has === 'function') return function (i) { return h.has(i); };
        if (Array.isArray(h)) {
            var set = new Set(h);
            return function (i) { return set.has(i); };
        }
        return function (i) { return !!h[i]; };
    }

    function textLocalBoundsPt(t) {
        var h = t[2], ha = t[4] | 0, va = t[5] | 0, str = String(t[6] || '');
        var w = 0;
        for (var i = 0; i < str.length; i++) w += str.charCodeAt(i) > 255 ? h * 1.35 : h * 0.8;
        w = Math.max(w, h * 0.6);
        var lx0 = ha === 1 ? -w / 2 : (ha === 2 ? -w : 0);
        var ly0 = va === 2 ? -h / 2 : (va === 3 ? -h : 0);
        return { lx0: lx0, lx1: lx0 + w, ly0: ly0, ly1: ly0 + h };
    }

    function hitTestDxfModel(model, refW, refH, docPt, tolDoc, hiddenLines, hiddenTexts) {
        if (!model || !(model.pageW > 0) || !(model.pageH > 0) || !(refW > 0) || !(refH > 0) || !docPt) return null;
        var pt = docToModelPt(docPt.x, docPt.y, refW, refH, model.pageW, model.pageH);
        var px = pt[0], py = pt[1];
        var kx = model.pageW / refW, ky = model.pageH / refH;
        var tolPt = Math.max(1e-6, (tolDoc || 6) * Math.max(kx, ky));
        var hidL = toHiddenChecker(hiddenLines);
        var hidT = toHiddenChecker(hiddenTexts);
        var coords = model.coords, start = model.start, count = model.count, flags = model.flags, bbox = model.bbox;

        var bestLine = null, bestLineD = tolPt;
        var bestFill = null;
        for (var p = 0; p < model.n; p++) {
            if (hidL && hidL(p)) continue;
            var cnt = count[p];
            if (cnt < 2) continue;
            var bi = p * 4;
            if (px < bbox[bi] - tolPt || px > bbox[bi + 2] + tolPt || py < bbox[bi + 1] - tolPt || py > bbox[bi + 3] + tolPt) continue;
            var s = start[p] * 2;
            if (flags[p] & 2) {
                if (cnt >= 3 && !bestFill && pointInRing(coords, s, cnt, px, py)) {
                    bestFill = { kind: 'line', index: p, dist: 0 };
                }
                continue;
            }
            var closed = !!(flags[p] & 1);
            var segN = closed ? cnt : cnt - 1;
            var minD = Infinity;
            for (var q = 0; q < segN; q++) {
                var q1 = (q + 1) % cnt;
                var d = segDistPt(px, py, coords[s + q * 2], coords[s + q * 2 + 1], coords[s + q1 * 2], coords[s + q1 * 2 + 1]);
                if (d < minD) minD = d;
            }
            if (minD <= bestLineD) {
                bestLineD = minD;
                bestLine = { kind: 'line', index: p, dist: minD / Math.max(kx, ky) };
            }
        }
        if (bestLine) return bestLine;

        var texts = model.texts || [];
        var bestText = null, bestTextD = Infinity;
        for (var ti = 0; ti < texts.length; ti++) {
            if (hidT && hidT(ti)) continue;
            var t = texts[ti];
            var tb = textLocalBoundsPt(t);
            var rot = -((t[3] || 0) * Math.PI) / 180;
            var c = Math.cos(rot), sn = Math.sin(rot);
            var dx = px - t[0], dy = py - t[1];
            var lx = dx * c - dy * sn, ly = dx * sn + dy * c;
            if (lx >= tb.lx0 - tolPt && lx <= tb.lx1 + tolPt && ly >= tb.ly0 - tolPt && ly <= tb.ly1 + tolPt) {
                var tc = textCenter(t);
                var td = Math.hypot(px - tc[0], py - tc[1]);
                if (td < bestTextD) {
                    bestTextD = td;
                    bestText = { kind: 'text', index: ti, dist: td / Math.max(kx, ky) };
                }
            }
        }
        if (bestText) return bestText;
        return bestFill;
    }

    function boxSelectDxfModel(model, refW, refH, boxDoc, mode, hiddenLines, hiddenTexts) {
        var out = { lines: [], texts: [] };
        if (!model || !(model.pageW > 0) || !(model.pageH > 0) || !(refW > 0) || !(refH > 0) || !boxDoc) return out;
        var dx0 = Math.min(boxDoc.x0, boxDoc.x1), dx1 = Math.max(boxDoc.x0, boxDoc.x1);
        var dy0 = Math.min(boxDoc.y0, boxDoc.y1), dy1 = Math.max(boxDoc.y0, boxDoc.y1);
        var pMin = docToModelPt(dx0, dy1, refW, refH, model.pageW, model.pageH);
        var pMax = docToModelPt(dx1, dy0, refW, refH, model.pageW, model.pageH);
        var rx0 = pMin[0], ry0 = pMin[1], rx1 = pMax[0], ry1 = pMax[1];
        var win = mode === 'window';
        var hidL = toHiddenChecker(hiddenLines);
        var hidT = toHiddenChecker(hiddenTexts);
        var coords = model.coords, start = model.start, count = model.count, flags = model.flags, bbox = model.bbox;

        for (var p = 0; p < model.n; p++) {
            if (hidL && hidL(p)) continue;
            var cnt = count[p];
            if (cnt < 2) continue;
            var bi = p * 4;
            var bx0 = bbox[bi], by0 = bbox[bi + 1], bx1 = bbox[bi + 2], by1 = bbox[bi + 3];
            if (win) {
                if (bx0 >= rx0 && bx1 <= rx1 && by0 >= ry0 && by1 <= ry1) out.lines.push(p);
                continue;
            }
            if (bx1 < rx0 || bx0 > rx1 || by1 < ry0 || by0 > ry1) continue;
            if (bx0 >= rx0 && bx1 <= rx1 && by0 >= ry0 && by1 <= ry1) { out.lines.push(p); continue; }
            var s = start[p] * 2;
            var isFill = !!(flags[p] & 2);
            var segN = (isFill || (flags[p] & 1)) ? cnt : cnt - 1;
            var hit = false;
            for (var q = 0; q < segN; q++) {
                var q1 = (q + 1) % cnt;
                if (segIntersectsRect(coords[s + q * 2], coords[s + q * 2 + 1], coords[s + q1 * 2], coords[s + q1 * 2 + 1], rx0, ry0, rx1, ry1)) {
                    hit = true;
                    break;
                }
            }
            if (!hit && isFill && cnt >= 3) {
                hit = pointInRing(coords, s, cnt, (rx0 + rx1) / 2, (ry0 + ry1) / 2);
            }
            if (hit) out.lines.push(p);
        }

        var texts = model.texts || [];
        for (var ti = 0; ti < texts.length; ti++) {
            if (hidT && hidT(ti)) continue;
            var t = texts[ti];
            var tb = textLocalBoundsPt(t);
            var rot = ((t[3] || 0) * Math.PI) / 180;
            var cs = Math.cos(rot), sn = Math.sin(rot);
            var corners = [
                [tb.lx0, tb.ly0], [tb.lx1, tb.ly0], [tb.lx1, tb.ly1], [tb.lx0, tb.ly1]
            ].map(function (c) { return [t[0] + c[0] * cs - c[1] * sn, t[1] + c[0] * sn + c[1] * cs]; });
            if (win) {
                if (corners.every(function (pt) { return pt[0] >= rx0 && pt[0] <= rx1 && pt[1] >= ry0 && pt[1] <= ry1; })) {
                    out.texts.push(ti);
                }
            } else {
                var tc = textCenter(t);
                var hitT = (tc[0] >= rx0 && tc[0] <= rx1 && tc[1] >= ry0 && tc[1] <= ry1);
                if (!hitT) {
                    for (var k = 0; k < 4; k++) {
                        var c0 = corners[k], c1 = corners[(k + 1) % 4];
                        if (segIntersectsRect(c0[0], c0[1], c1[0], c1[1], rx0, ry0, rx1, ry1)) { hitT = true; break; }
                    }
                }
                if (hitT) out.texts.push(ti);
            }
        }
        return out;
    }

    function extractDxfEntityAsObj(model, refW, refH, kind, idx, baseLwDoc) {
        if (!model || !(model.pageW > 0) || !(model.pageH > 0) || !(refW > 0) || !(refH > 0)) return null;
        var pw = model.pageW, ph = model.pageH;
        var kScale = Math.sqrt((refW / pw) * (refH / ph));
        if (kind === 'text') {
            var t = model.texts && model.texts[idx];
            if (!t) return null;
            var tc = textCenter(t);
            var dc = modelToDocPt(tc[0], tc[1], refW, refH, pw, ph);
            var str = String(t[6] || '');
            return {
                t: 'text',
                x: dc[0],
                y: dc[1],
                text: str,
                size: Math.max(2, (t[2] / textHeightRatio(str)) * kScale),
                rot: ((-(t[3] || 0)) % 360 + 360) % 360,
                cadText: true
            };
        }
        if (kind !== 'line' || idx < 0 || idx >= model.n) return null;
        var cnt = model.count[idx], s = model.start[idx] * 2;
        if (cnt < 2) return null;
        var pts = [];
        for (var q = 0; q < cnt; q++) {
            pts.push(modelToDocPt(model.coords[s + q * 2], model.coords[s + q * 2 + 1], refW, refH, pw, ph));
        }
        var isFill = !!(model.flags[idx] & 2);
        if (isFill) {
            return { t: 'fill', pts: pts, shade: model.shade ? model.shade[idx] : 128 };
        }
        var baseLw = baseLwDoc > 0 ? baseLwDoc : Math.max(0.5, Math.max(refW, refH) / 4000);
        var wPt = model.width[idx];
        var lwt = model.lwt ? model.lwt[idx] : 0;
        var lw = (wPt > (model.lw || 0.15) * 1.05) ? (wPt * kScale) : (lwt > 25 ? (baseLw * lwt / 25) : baseLw);
        var closed = !!(model.flags[idx] & 1);
        if (cnt === 2) {
            return { t: 'line', x1: pts[0][0], y1: pts[0][1], x2: pts[1][0], y2: pts[1][1], lw: lw };
        }
        // 닫힌 4점(또는 시작=끝 5점) 축정렬 사각형이면 rect 개체로 복원
        var rectPts = null;
        if (closed && cnt === 4) rectPts = pts;
        else if (cnt === 5 && Math.hypot(pts[4][0] - pts[0][0], pts[4][1] - pts[0][1]) < 1e-2) rectPts = pts.slice(0, 4);
        if (rectPts) {
            var eps = Math.max(1e-2, Math.max(refW, refH) * 1e-5);
            var axisOk = true;
            for (var i = 0; i < 4; i++) {
                var a = rectPts[i], b = rectPts[(i + 1) % 4], c = rectPts[(i + 2) % 4];
                var abx = Math.abs(b[0] - a[0]) < eps, aby = Math.abs(b[1] - a[1]) < eps;
                var bcx = Math.abs(c[0] - b[0]) < eps, bcy = Math.abs(c[1] - b[1]) < eps;
                if (!((abx && bcy) || (aby && bcx))) { axisOk = false; break; }
            }
            if (axisOk) {
                var rx0 = Math.min(rectPts[0][0], rectPts[1][0], rectPts[2][0], rectPts[3][0]);
                var rx1 = Math.max(rectPts[0][0], rectPts[1][0], rectPts[2][0], rectPts[3][0]);
                var ry0 = Math.min(rectPts[0][1], rectPts[1][1], rectPts[2][1], rectPts[3][1]);
                var ry1 = Math.max(rectPts[0][1], rectPts[1][1], rectPts[2][1], rectPts[3][1]);
                if (rx1 - rx0 > eps && ry1 - ry0 > eps) {
                    return { t: 'rect', x: (rx0 + rx1) / 2, y: (ry0 + ry1) / 2, w: rx1 - rx0, h: ry1 - ry0, rot: 0, lw: lw };
                }
            }
        }
        return { t: 'poly', pts: pts, closed: closed, lw: lw };
    }

    function findDxfSnap(model, refW, refH, docPt, tolDoc, hiddenLines) {
        if (!model || !(model.pageW > 0) || !(model.pageH > 0) || !(refW > 0) || !(refH > 0) || !docPt) return null;
        var pt = docToModelPt(docPt.x, docPt.y, refW, refH, model.pageW, model.pageH);
        var px = pt[0], py = pt[1];
        var kx = model.pageW / refW, ky = model.pageH / refH;
        var tolPt = Math.max(1e-6, (tolDoc || 12) * Math.max(kx, ky));
        var hidL = toHiddenChecker(hiddenLines);
        var coords = model.coords, start = model.start, count = model.count, flags = model.flags, bbox = model.bbox;

        var nearby = [];
        var MAX_SEGS = 64;
        var boxTol = tolPt * 2.5;
        for (var p = 0; p < model.n && nearby.length < MAX_SEGS; p++) {
            if (hidL && hidL(p)) continue;
            if (flags[p] & 2) continue;
            var cnt = count[p];
            if (cnt < 2) continue;
            var bi = p * 4;
            if (px < bbox[bi] - boxTol || px > bbox[bi + 2] + boxTol || py < bbox[bi + 1] - boxTol || py > bbox[bi + 3] + boxTol) continue;
            var s = start[p] * 2;
            var segN = (flags[p] & 1) ? cnt : cnt - 1;
            for (var q = 0; q < segN && nearby.length < MAX_SEGS; q++) {
                var q1 = (q + 1) % cnt;
                var x1 = coords[s + q * 2], y1 = coords[s + q * 2 + 1];
                var x2 = coords[s + q1 * 2], y2 = coords[s + q1 * 2 + 1];
                if (segDistPt(px, py, x1, y1, x2, y2) <= boxTol) {
                    nearby.push({ x1: x1, y1: y1, x2: x2, y2: y2, poly: p });
                }
            }
        }
        if (!nearby.length) return null;

        var bestEnd = null, bestEndD = tolPt;
        var bestCross = null, bestCrossD = tolPt;
        var bestMid = null, bestMidD = tolPt;
        for (var i = 0; i < nearby.length; i++) {
            var sg = nearby[i];
            var d1 = Math.hypot(px - sg.x1, py - sg.y1);
            if (d1 < bestEndD) { bestEndD = d1; bestEnd = [sg.x1, sg.y1]; }
            var d2 = Math.hypot(px - sg.x2, py - sg.y2);
            if (d2 < bestEndD) { bestEndD = d2; bestEnd = [sg.x2, sg.y2]; }
            var mx = (sg.x1 + sg.x2) / 2, my = (sg.y1 + sg.y2) / 2;
            var dm = Math.hypot(px - mx, py - my);
            if (dm < bestMidD) { bestMidD = dm; bestMid = [mx, my]; }
        }
        if (bestEnd) {
            var de = modelToDocPt(bestEnd[0], bestEnd[1], refW, refH, model.pageW, model.pageH);
            return { x: de[0], y: de[1], kind: 'end' };
        }
        for (var i2 = 0; i2 < nearby.length; i2++) {
            var a = nearby[i2];
            for (var j = i2 + 1; j < nearby.length; j++) {
                var b = nearby[j];
                if (a.poly === b.poly) continue;
                var cp = segCrossPt(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1, b.x2, b.y2);
                if (!cp) continue;
                var dc = Math.hypot(px - cp[0], py - cp[1]);
                if (dc < bestCrossD) { bestCrossD = dc; bestCross = cp; }
            }
        }
        if (bestCross) {
            var dcr = modelToDocPt(bestCross[0], bestCross[1], refW, refH, model.pageW, model.pageH);
            return { x: dcr[0], y: dcr[1], kind: 'cross' };
        }
        if (bestMid) {
            var dmd = modelToDocPt(bestMid[0], bestMid[1], refW, refH, model.pageW, model.pageH);
            return { x: dmd[0], y: dmd[1], kind: 'mid' };
        }
        return null;
    }

    /** 그림 픽셀 → PDF 점 변환(캔버스 행렬) */
    function pxToPtMatrix(refW, refH, pageW, pageH) {
        var sx = pageW / refW, sy = pageH / refH;
        return [sx, 0, 0, -sy, 0, pageH];
    }

    // ───────── 모델 + 개체 → 펼친 DXF ─────────

    /** 글자 대략 상자 가운데(점) — 지우기 판정용 */
    function textCenter(t) {
        var x = t[0], y = t[1], h = t[2], rot = (t[3] || 0) * Math.PI / 180, ha = t[4] | 0, va = t[5] | 0, str = String(t[6] || '');
        var w = 0;
        for (var i = 0; i < str.length; i++) w += str.charCodeAt(i) > 255 ? h * 1.35 : h * 0.8;
        var dx = ha === 1 ? 0 : (ha === 2 ? -w / 2 : w / 2);
        var dy = va === 2 ? 0 : (va === 3 ? -h / 2 : h / 2);
        var c = Math.cos(rot), s = Math.sin(rot);
        return [x + dx * c - dy * s, y + dx * s + dy * c];
    }

    function polyCentroid(flatPts) {
        var n = flatPts.length / 2, sx = 0, sy = 0;
        for (var i = 0; i < n; i++) { sx += flatPts[i * 2]; sy += flatPts[i * 2 + 1]; }
        return [sx / n, sy / n];
    }

    /**
     * model: dxf-view 모델(PDF 점) · meta: { s, ox, oy, pageW, pageH } · events: createRecorder 결과(PDF 점)
     * opts.baseLwPt: 편집기 기본 선 굵기를 PDF 점으로 바꾼 값(이 굵기 그린 선 = 캐드 기본 선)
     * 반환: { flat, stats }
     */
    function buildEditedFlat(model, meta, events, opts) {
        opts = opts || {};
        var lw = model.lw > 0 ? model.lw : 0.15;
        var baseLwPt = opts.baseLwPt > 0 ? opts.baseLwPt : lw;
        var s = meta.s, ox = meta.ox, oy = meta.oy;
        var stats = { cutLines: 0, removedLines: 0, removedFills: 0, removedTexts: 0, addedLines: 0, addedFills: 0, addedTexts: 0 };
        var hidL = toHiddenChecker(opts.hiddenLines);
        var hidT = toHiddenChecker(opts.hiddenTexts);

        // 선: 원래 캐드 선은 번호로만 들고 있다가 잘릴 때만 배열로 꺼낸다
        var lines = [];
        var fills = [];
        var p;
        for (p = 0; p < model.n; p++) {
            if (hidL && hidL(p)) {
                if (model.flags[p] & 2) stats.removedFills++;
                else if (model.count[p] >= 2) stats.removedLines++;
                continue;
            }
            if (model.flags[p] & 2) fills.push({ i: p, group: model.group[p] });
            else if (model.count[p] >= 2) lines.push({ i: p });
        }
        // 2026-12-02 채움 밝기(솔리드 해치 연한 회색)·캐드 선 가중치를 다시 저장할 때도 그대로
        function fillGrayOf(F) {
            if (F.shade != null) return F.shade;
            if (F.i == null || !model.shade) return undefined;
            return model.shade[F.i] / 255;
        }
        function lineLwt(L) { return L.lwt != null ? L.lwt : (L.i != null && model.lwt ? model.lwt[L.i] : 0); }
        function linePts(L) {
            if (L.pts) return L.pts;
            var st = model.start[L.i] * 2, cnt = model.count[L.i];
            return Array.prototype.slice.call(model.coords.subarray(st, st + cnt * 2));
        }
        function lineBbox(L) {
            if (L.i != null && !L.pts) {
                var b = model.bbox;
                return [b[L.i * 4], b[L.i * 4 + 1], b[L.i * 4 + 2], b[L.i * 4 + 3]];
            }
            var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, a = L.pts;
            for (var k = 0; k < a.length; k += 2) {
                if (a[k] < x0) x0 = a[k]; if (a[k] > x1) x1 = a[k];
                if (a[k + 1] < y0) y0 = a[k + 1]; if (a[k + 1] > y1) y1 = a[k + 1];
            }
            return [x0, y0, x1, y1];
        }
        function lineClosed(L) { return L.pts ? !!L.closed : !!(model.flags[L.i] & 1); }
        function lineWidthPt(L) { return L.pts ? L.w : model.width[L.i]; }
        var texts = [];
        (model.texts || []).forEach(function (t, ti) {
            if (hidT && hidT(ti)) { stats.removedTexts++; return; }
            texts.push({ t: t });
        });
        var groupSeq = 1e7;

        events.forEach(function (ev) {
            if (ev.type === 'erase') {
                var polys = ev.polys;
                if (!polys.length) return;
                var eb = [Infinity, Infinity, -Infinity, -Infinity];
                polys.forEach(function (pg) {
                    eb[0] = Math.min(eb[0], pg.bbox[0]); eb[1] = Math.min(eb[1], pg.bbox[1]);
                    eb[2] = Math.max(eb[2], pg.bbox[2]); eb[3] = Math.max(eb[3], pg.bbox[3]);
                });
                var next = [];
                for (var li = 0; li < lines.length; li++) {
                    var L = lines[li];
                    if (!bboxOverlap(lineBbox(L), eb)) { next.push(L); continue; }
                    var pieces = cutPolyline(linePts(L), lineClosed(L), polys);
                    if (!pieces) { next.push(L); continue; }
                    stats.cutLines++;
                    var w = lineWidthPt(L), lt0 = lineLwt(L);
                    pieces.forEach(function (pc) { next.push({ pts: pc, closed: false, w: w, lwt: lt0 }); });
                }
                lines = next;
                fills = fills.filter(function (F) {
                    var c = F.pts ? polyCentroid(F.pts) : (function () {
                        var st = model.start[F.i] * 2, cnt = model.count[F.i];
                        return polyCentroid(model.coords.subarray(st, st + cnt * 2));
                    })();
                    for (var k = 0; k < polys.length; k++) if (pointInConvex(polys[k], c[0], c[1])) { stats.removedFills++; return false; }
                    return true;
                });
                texts = texts.filter(function (T) {
                    var c = T.t ? textCenter(T.t) : [T.x, T.y];
                    for (var k = 0; k < polys.length; k++) if (pointInConvex(polys[k], c[0], c[1])) { stats.removedTexts++; return false; }
                    return true;
                });
            } else if (ev.type === 'line') {
                var wPt = lw * (ev.w / baseLwPt);
                lines.push({ pts: ev.pts.slice(), closed: !!ev.closed, w: wPt > lw * 1.3 ? wPt : lw });
                stats.addedLines++;
            } else if (ev.type === 'fill') {
                fills.push({ pts: ev.pts.slice(), group: ++groupSeq, shade: ev.shade });
                stats.addedFills++;
            } else if (ev.type === 'text') {
                texts.push({ x: ev.x, y: ev.y, size: ev.size, rot: ev.rot, text: ev.text });
                stats.addedTexts++;
            }
        });

        // 점 → 캐드 실좌표
        function toWorld(a) {
            var out = new Array(a.length);
            for (var k = 0; k < a.length; k += 2) { out[k] = a[k] / s + ox; out[k + 1] = a[k + 1] / s + oy; }
            return out;
        }
        var polylines = [];
        // 채움 먼저(원래 순서·묶음 유지 — buildPathContent가 같은 fillId끼리 짝홀 규칙)
        fills.forEach(function (F) {
            var pts = F.pts ? F.pts : (function () {
                var st = model.start[F.i] * 2, cnt = model.count[F.i];
                return Array.prototype.slice.call(model.coords.subarray(st, st + cnt * 2));
            })();
            var fpl = { pts: toWorld(pts), closed: true, fill: true, fillId: F.group, width: 0 };
            var fg = fillGrayOf(F);
            if (fg != null) fpl.fillGray = Math.round(fg * 100) / 100;
            polylines.push(fpl);
        });
        lines.forEach(function (L) {
            var w = lineWidthPt(L), lt1 = lineLwt(L);
            // 선 가중치 선은 PDF 굵기가 가중치에서 나오므로 폭은 따로 안 준다(굵기 두 번 안 쌓이게)
            var wl = lt1 > 25 ? lw * lt1 / 25 : lw;
            var pl = { pts: toWorld(linePts(L)), closed: lineClosed(L), fill: false, width: (w > wl * 1.01) ? w / s : 0 };
            if (lt1 > 25) pl.lwt = lt1;
            polylines.push(pl);
        });
        var flatTexts = [];
        texts.forEach(function (T) {
            if (T.t) {
                var t = T.t;
                flatTexts.push({ x: t[0] / s + ox, y: t[1] / s + oy, h: t[2] / s, rot: t[3] || 0, hAlign: t[4] | 0, vAlign: t[5] | 0, text: String(t[6] || '') });
            } else {
                flatTexts.push({ x: T.x / s + ox, y: T.y / s + oy, h: (T.size * textHeightRatio(T.text)) / s, rot: T.rot || 0, hAlign: 1, vAlign: 2, text: T.text });
            }
        });
        var bounds = { minX: ox, minY: oy, maxX: meta.pageW / s + ox, maxY: meta.pageH / s + oy };
        return {
            flat: { polylines: polylines, texts: flatTexts, bounds: bounds, unit: meta.unit | 0 },
            stats: stats
        };
    }

    /** Sutherland-Hodgman: 닫힌 다각형(평평한 [x,y,…])을 축 정렬 사각형 [minX,maxX]×[minY,maxY] 안으로 자른다 */
    function clipPolygonToRect(flatPts, minX, minY, maxX, maxY) {
        var n = flatPts.length / 2;
        if (n < 3) return [];
        var poly = [];
        for (var i = 0; i < n; i++) poly.push([flatPts[i * 2], flatPts[i * 2 + 1]]);
        var clipEdge = function (pts, inside, intersect) {
            if (!pts.length) return [];
            var out = [];
            var prev = pts[pts.length - 1];
            var prevIn = inside(prev);
            for (var k = 0; k < pts.length; k++) {
                var cur = pts[k];
                var curIn = inside(cur);
                if (curIn) {
                    if (!prevIn) out.push(intersect(prev, cur));
                    out.push(cur);
                } else if (prevIn) {
                    out.push(intersect(prev, cur));
                }
                prev = cur;
                prevIn = curIn;
            }
            return out;
        };
        poly = clipEdge(poly, function (p) { return p[0] >= minX; }, function (a, b) {
            var t = (minX - a[0]) / ((b[0] - a[0]) || 1e-12);
            return [minX, a[1] + t * (b[1] - a[1])];
        });
        poly = clipEdge(poly, function (p) { return p[0] <= maxX; }, function (a, b) {
            var t = (maxX - a[0]) / ((b[0] - a[0]) || 1e-12);
            return [maxX, a[1] + t * (b[1] - a[1])];
        });
        poly = clipEdge(poly, function (p) { return p[1] >= minY; }, function (a, b) {
            var t = (minY - a[1]) / ((b[1] - a[1]) || 1e-12);
            return [a[0] + t * (b[0] - a[0]), minY];
        });
        poly = clipEdge(poly, function (p) { return p[1] <= maxY; }, function (a, b) {
            var t = (maxY - a[1]) / ((b[1] - a[1]) || 1e-12);
            return [a[0] + t * (b[0] - a[0]), maxY];
        });
        if (poly.length < 3) return [];
        var out = new Array(poly.length * 2);
        for (var j = 0; j < poly.length; j++) { out[j * 2] = poly[j][0]; out[j * 2 + 1] = poly[j][1]; }
        return out;
    }

    /**
     * 도면 편집기 자르기 영역(cropRect = { x, y, w, h }, 도면 좌표 0..refW × 0..refH)에 맞춰
     * 펼친 DXF(flat)를 자르고, 새 PDF fit({ s, ox, oy, pageW, pageH, rot })을 돌려준다.
     * 캐드 실좌표는 그대로 유지되고, 자르기 바깥 선·채움·글자만 깔끔하게 잘린다.
     */
    function cropEditedFlat(flat, meta, cropRect, refW, refH) {
        var s = meta.s, ox = meta.ox, oy = meta.oy;
        var cadW = meta.pageW / s, cadH = meta.pageH / s;
        var cx = cropRect.x, cy = cropRect.y, cw = cropRect.w, ch = cropRect.h;
        var minX = ox + (cx / refW) * cadW;
        var maxX = ox + ((cx + cw) / refW) * cadW;
        // 화면 y는 아래로 증가, 캐드·PDF y는 위로 증가
        var minY = oy + ((refH - (cy + ch)) / refH) * cadH;
        var maxY = oy + ((refH - cy) / refH) * cadH;

        var longPt = Math.max(meta.pageW, meta.pageH);
        var newPageW = cw >= ch ? longPt : longPt * (cw / ch);
        var newPageH = cw >= ch ? longPt * (ch / cw) : longPt;
        var newS = newPageW / Math.max(1e-9, maxX - minX);
        var newFit = { s: newS, ox: minX, oy: minY, pageW: newPageW, pageH: newPageH, rot: meta.rot || 0 };

        var rectPoly = makeConvex([[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]);
        var outPolys = [];
        (flat.polylines || []).forEach(function (pl) {
            var pts = pl.pts;
            if (!pts || pts.length < 4) return;
            if (pl.fill) {
                var clipped = clipPolygonToRect(pts, minX, minY, maxX, maxY);
                if (clipped.length >= 6) {
                    var nf = Object.assign({}, pl, { pts: clipped, closed: true });
                    outPolys.push(nf);
                }
                return;
            }
            var n = pts.length / 2;
            var segCount = pl.closed ? n : n - 1;
            var cur = null;
            for (var si = 0; si < segCount; si++) {
                var i0 = si, i1 = (si + 1) % n;
                var x0 = pts[i0 * 2], y0 = pts[i0 * 2 + 1], x1 = pts[i1 * 2], y1 = pts[i1 * 2 + 1];
                var iv = segInside(rectPoly, x0, y0, x1, y1);
                if (!iv) {
                    if (cur && cur.length >= 4) outPolys.push(Object.assign({}, pl, { pts: cur, closed: false }));
                    cur = null;
                    continue;
                }
                var ax = x0 + (x1 - x0) * iv[0], ay = y0 + (y1 - y0) * iv[0];
                var bx = x0 + (x1 - x0) * iv[1], by = y0 + (y1 - y0) * iv[1];
                if (cur && Math.abs(cur[cur.length - 2] - ax) < 1e-6 && Math.abs(cur[cur.length - 1] - ay) < 1e-6) {
                    cur.push(bx, by);
                } else {
                    if (cur && cur.length >= 4) outPolys.push(Object.assign({}, pl, { pts: cur, closed: false }));
                    cur = [ax, ay, bx, by];
                }
                if (iv[1] < 1 - 1e-9) {
                    if (cur && cur.length >= 4) outPolys.push(Object.assign({}, pl, { pts: cur, closed: false }));
                    cur = null;
                }
            }
            if (cur && cur.length >= 4) {
                outPolys.push(Object.assign({}, pl, { pts: cur, closed: false }));
            }
        });
        var outTexts = (flat.texts || []).filter(function (t) {
            return t && t.x >= minX && t.x <= maxX && t.y >= minY && t.y <= maxY;
        });
        return {
            flat: {
                polylines: outPolys,
                texts: outTexts,
                bounds: { minX: minX, minY: minY, maxX: maxX, maxY: maxY },
                unit: flat.unit | 0
            },
            fit: newFit
        };
    }

    var api = {
        makeConvex: makeConvex,
        segInside: segInside,
        pointInConvex: pointInConvex,
        capsule: capsule,
        cutPolyline: cutPolyline,
        createRecorder: createRecorder,
        pxToPtMatrix: pxToPtMatrix,
        modelToDocPt: modelToDocPt,
        docToModelPt: docToModelPt,
        segDistPt: segDistPt,
        segIntersectsRect: segIntersectsRect,
        segCrossPt: segCrossPt,
        hitTestDxfModel: hitTestDxfModel,
        boxSelectDxfModel: boxSelectDxfModel,
        extractDxfEntityAsObj: extractDxfEntityAsObj,
        findDxfSnap: findDxfSnap,
        buildEditedFlat: buildEditedFlat,
        cropEditedFlat: cropEditedFlat
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.drawingEditVector = api; }
})(typeof window !== 'undefined' ? window : globalThis);
