/**
 * 도면 교체 후 마킹 위치 맞추기 — 순수 계산 (2026-11-12)
 *
 * PDF 도면을 DXF로 바꾸면 테두리·도면 범위가 달라져 그림 좌표(4000px 기준)가 어긋난다.
 * 도면 내용 자체는 같은 축척이므로, 옛 도면과 새 도면에서 같은 점 두 쌍을 찍으면
 * 「이동 + 배율 (+ 회전)」 한 번으로 그 층 마킹 전체를 옮길 수 있다.
 *
 * 변환 T:  x' = a·x + c·y + e,   y' = b·x + d·y + f   (캔버스 transform(a,b,c,d,e,f)과 같은 순서)
 *   - 2점(solveSimilarity): 닮음 변환 — c = −b, d = a (a = s·cosθ, b = s·sinθ). 작은 기울기는 0으로 버린다.
 *   - 3점(solveAffine3, 2026-11-16): 세 쌍을 정확히 지나는 아핀 변환 — 회전(작은 기울기 포함)·가로세로 배율 차이·
 *     뒤집힘까지 맞춘다. 세 점이 한 줄에 있으면 못 구함.
 *   c·d가 없는 옛 변환 객체는 c = −b, d = a 로 읽는다.
 *
 * 브라우저(app/11-cad-import.js)가 화면·저장을 맡고, 여기는 계산만 한다(node 시험: scripts/test-marking-align.js).
 */
(function (root) {
    'use strict';

    /** 이 각도(도)보다 작게 기울면 손 떨림으로 보고 회전 없이 맞춘다 — 도면이 살짝 기울어 핀 글자가 비뚤어지는 일 방지 */
    var DEFAULT_SNAP_ANGLE_DEG = 1.5;

    function isNum(v) { return typeof v === 'number' && isFinite(v); }

    /**
     * 두 쌍(옛 → 새)으로 닮음 변환을 구한다. 못 구하면(두 점이 너무 가까움) null.
     * opts.snapAngleDeg: 이보다 작은 회전은 0으로(기본 1.5°). opts.allowRotation === false 면 늘 회전 없음.
     */
    function solveSimilarity(oldPts, newPts, opts) {
        opts = opts || {};
        if (!oldPts || !newPts || oldPts.length < 2 || newPts.length < 2) return null;
        var p1 = oldPts[0], p2 = oldPts[1], q1 = newPts[0], q2 = newPts[1];
        var pdx = p2.x - p1.x, pdy = p2.y - p1.y;
        var qdx = q2.x - q1.x, qdy = q2.y - q1.y;
        var pl = Math.hypot(pdx, pdy), ql = Math.hypot(qdx, qdy);
        if (!(pl > 1e-6) || !(ql > 1e-6)) return null;
        var s = ql / pl;
        var theta = Math.atan2(qdy, qdx) - Math.atan2(pdy, pdx);
        while (theta > Math.PI) theta -= 2 * Math.PI;
        while (theta < -Math.PI) theta += 2 * Math.PI;
        var snapDeg = isNum(opts.snapAngleDeg) ? opts.snapAngleDeg : DEFAULT_SNAP_ANGLE_DEG;
        var rotated = true;
        if (opts.allowRotation === false || Math.abs(theta * 180 / Math.PI) < snapDeg) {
            theta = 0;
            rotated = false;
        }
        var a = s * Math.cos(theta), b = s * Math.sin(theta);
        // 이동: 두 점의 가운데끼리 맞춘다(회전을 0으로 고정했을 때도 두 점 오차를 반씩 나눔)
        var pcx = (p1.x + p2.x) / 2, pcy = (p1.y + p2.y) / 2;
        var qcx = (q1.x + q2.x) / 2, qcy = (q1.y + q2.y) / 2;
        var e = qcx - (a * pcx - b * pcy);
        var f = qcy - (b * pcx + a * pcy);
        return withInfo({ a: a, b: b, c: -b, d: a, e: e, f: f, mode: 2 });
    }

    function mC(T) { return isNum(T.c) ? T.c : -T.b; }
    function mD(T) { return isNum(T.d) ? T.d : T.a; }

    /** 행렬에서 화면에 보일 정보(배율·회전·뒤집힘·가로세로 배율)를 채운다 */
    function withInfo(T) {
        var c = mC(T), d = mD(T);
        var sx = Math.hypot(T.a, T.b), sy = Math.hypot(c, d);
        var det = T.a * d - T.b * c;
        T.c = c; T.d = d;
        T.scaleX = sx;
        T.scaleY = sy;
        T.scale = Math.sqrt(Math.abs(det));
        T.angleDeg = Math.atan2(T.b, T.a) * 180 / Math.PI;
        T.mirrored = det < 0;
        T.rotated = Math.abs(T.angleDeg) > 1e-9;
        // 기울어짐(가로축과 세로축이 직각에서 벗어난 정도, 도) — 3점을 손으로 찍은 오차가 여기 나온다
        var cosk = (sx > 0 && sy > 0) ? (T.a * c + T.b * d) / (sx * sy) : 0;
        T.skewDeg = Math.asin(Math.max(-1, Math.min(1, cosk))) * 180 / Math.PI;
        return T;
    }

    /**
     * 세 쌍(옛 → 새)으로 아핀 변환을 구한다(세 점을 정확히 지남). 세 점이 거의 한 줄이면 null.
     * 회전은 작아도 버리지 않는다 — 도면이 살짝 돌아간 경우를 맞추려고 쓰는 모드다.
     */
    function solveAffine3(oldPts, newPts) {
        if (!oldPts || !newPts || oldPts.length < 3 || newPts.length < 3) return null;
        var p = oldPts, q = newPts;
        var ux = p[1].x - p[0].x, uy = p[1].y - p[0].y;
        var vx = p[2].x - p[0].x, vy = p[2].y - p[0].y;
        var det = ux * vy - uy * vx;
        var lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy), lw = Math.hypot(p[2].x - p[1].x, p[2].y - p[1].y);
        var lmax = Math.max(lu, lv, lw);
        // 삼각형 높이가 가장 긴 변의 3% 미만이면 거의 한 줄 — 조금만 잘못 찍어도 크게 틀어진다
        if (!(lmax > 1e-6) || Math.abs(det) / lmax < 0.03 * lmax) return null;
        var qux = q[1].x - q[0].x, quy = q[1].y - q[0].y;
        var qvx = q[2].x - q[0].x, qvy = q[2].y - q[0].y;
        if (Math.abs(qux * qvy - quy * qvx) < 1e-6) return null;
        // [a c; b d] · [u v] = [qu qv]  →  M = Q · P⁻¹
        var i11 = vy / det, i12 = -vx / det, i21 = -uy / det, i22 = ux / det;
        var a = qux * i11 + qvx * i21, c = qux * i12 + qvx * i22;
        var b = quy * i11 + qvy * i21, d = quy * i12 + qvy * i22;
        var e = q[0].x - (a * p[0].x + c * p[0].y);
        var f = q[0].y - (b * p[0].x + d * p[0].y);
        return withInfo({ a: a, b: b, c: c, d: d, e: e, f: f, mode: 3 });
    }

    /** 찍은 점 수(2 또는 3)에 맞춰 변환을 구한다 */
    function solveTransform(oldPts, newPts, opts) {
        var n = Math.min((oldPts || []).length, (newPts || []).length);
        if (n >= 3) return solveAffine3(oldPts, newPts);
        return solveSimilarity(oldPts, newPts, opts);
    }

    /**
     * T 뒤에 화면 미세 조정을 더한 새 변환.
     * 중심 (cx,cy) 기준으로 배율 ds·회전 dr(도, 시계 방향 +: 화면 y가 아래라서) 후 이동 dx·dy.
     */
    function adjustTransform(T, opt) {
        if (!T) return null;
        opt = opt || {};
        var ds = isNum(opt.ds) && opt.ds > 0 ? opt.ds : 1;
        var dr = isNum(opt.dr) ? opt.dr * Math.PI / 180 : 0;
        var cx = isNum(opt.cx) ? opt.cx : 0, cy = isNum(opt.cy) ? opt.cy : 0;
        var dx = isNum(opt.dx) ? opt.dx : 0, dy = isNum(opt.dy) ? opt.dy : 0;
        // p' = c + ds·R·(T(p) − c) + d
        var k = ds * Math.cos(dr), m = ds * Math.sin(dr);
        var c0 = mC(T), d0 = mD(T);
        var a = k * T.a - m * T.b, b = m * T.a + k * T.b;
        var c = k * c0 - m * d0, d = m * c0 + k * d0;
        var ex = T.e - cx, fy = T.f - cy;
        var e = cx + k * ex - m * fy + dx;
        var f = cy + m * ex + k * fy + dy;
        return withInfo({ a: a, b: b, c: c, d: d, e: e, f: f, mode: T.mode || 2 });
    }

    /**
     * 2026-12-17 도면 그림(w×h)을 시계 방향 deg(90·180·270)로 돌릴 때의 마킹 변환 — 화면에서 그 각도로 돌려 보던 것과 같은 자리.
     * 새 그림 크기는 90·270이면 h×w.
     */
    function quarterTurnTransform(deg, w, h) {
        var q = ((Math.round((Number(deg) || 0) / 90) % 4) + 4) % 4;
        if (q === 1) return { a: 0, b: 1, c: -1, d: 0, e: h, f: 0 };
        if (q === 2) return { a: -1, b: 0, c: 0, d: -1, e: w, f: h };
        if (q === 3) return { a: 0, b: -1, c: 1, d: 0, e: 0, f: w };
        return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    }

    var DIR_GLYPHS = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
    /** 8방향 화살표 글자를 deg만큼(시계 방향) 돌린다. 화살표가 아니면 그대로 */
    function rotateDirGlyph(g, deg) {
        var i = DIR_GLYPHS.indexOf(g);
        if (i < 0) return g;
        return DIR_GLYPHS[((i + Math.round((Number(deg) || 0) / 45)) % 8 + 8) % 8];
    }

    /** 저장된 출력 범위(비율 { nx, ny, nw, nh })를 도면과 같이 돌린다 */
    function rotateStoredCrop(c, deg) {
        if (!c || typeof c !== 'object') return c;
        var q = ((Math.round((Number(deg) || 0) / 90) % 4) + 4) % 4;
        var x = Number(c.nx), y = Number(c.ny), w = Number(c.nw), h = Number(c.nh);
        if (!q || [x, y, w, h].some(function (v) { return !isFinite(v); })) return c;
        var r = function (v) { return Math.round(v * 1e5) / 1e5; };
        var p = q === 1 ? [1 - y - h, x, h, w] : (q === 2 ? [1 - x - w, 1 - y - h, w, h] : [y, 1 - x - w, h, w]);
        return Object.assign({}, c, { nx: r(p[0]), ny: r(p[1]), nw: r(p[2]), nh: r(p[3]) });
    }

    function applyPoint(T, x, y) {
        return { x: T.a * x + mC(T) * y + T.e, y: T.b * x + mD(T) * y + T.f };
    }

    function round2(v) { return Math.round(v * 100) / 100; }

    function mapXY(T, obj, kx, ky) {
        if (!obj || !isNum(obj[kx]) || !isNum(obj[ky])) return;
        var p = applyPoint(T, obj[kx], obj[ky]);
        obj[kx] = round2(p.x);
        obj[ky] = round2(p.y);
    }

    function mapPointList(T, list) {
        if (!Array.isArray(list)) return;
        list.forEach(function (p) { mapXY(T, p, 'x', 'y'); });
    }

    function isPolyArea(d) {
        return (d.areaShape === 'polygon' || d.areaShape === 'polyline')
            && Array.isArray(d.areaPoints) && d.areaPoints.length >= 2;
    }

    /** 결함 마킹 하나를 옮긴다(제자리). 핀 박스·지시 끝·영역(사각·타원·다각형·선)·영역 안 손그림 */
    function transformDefect(d, T) {
        if (!d || !T) return;
        mapXY(T, d, 'x', 'y');
        mapXY(T, d, 'targetX', 'targetY');
        if (isNum(d.areaX1) && isNum(d.areaY1) && isNum(d.areaX2) && isNum(d.areaY2)) {
            if (isPolyArea(d)) {
                mapPointList(T, d.areaPoints);
                var xs = d.areaPoints.map(function (p) { return Number(p.x); });
                var ys = d.areaPoints.map(function (p) { return Number(p.y); });
                d.areaX1 = Math.min.apply(null, xs); d.areaX2 = Math.max.apply(null, xs);
                d.areaY1 = Math.min.apply(null, ys); d.areaY2 = Math.max.apply(null, ys);
            } else {
                // 사각·타원: 가운데를 옮기고, 도형의 가로축·세로축을 T로 보내 크기·기울기를 구한다
                // (3점 모드의 가로세로 배율 차이·뒤집힘도 반영. 기울어짐(skew)은 직사각형으로 근사)
                var x1 = Math.min(d.areaX1, d.areaX2), x2 = Math.max(d.areaX1, d.areaX2);
                var y1 = Math.min(d.areaY1, d.areaY2), y2 = Math.max(d.areaY1, d.areaY2);
                var c = applyPoint(T, (x1 + x2) / 2, (y1 + y2) / 2);
                var hadAngle = isNum(Number(d.areaAngle)) && d.areaAngle != null && d.areaAngle !== '';
                var th0 = (hadAngle ? Number(d.areaAngle) : 0) * Math.PI / 180;
                var tc = mC(T), td = mD(T);
                var uxX = T.a * Math.cos(th0) + tc * Math.sin(th0), uxY = T.b * Math.cos(th0) + td * Math.sin(th0);
                var uyX = -T.a * Math.sin(th0) + tc * Math.cos(th0), uyY = -T.b * Math.sin(th0) + td * Math.cos(th0);
                var hw = (x2 - x1) / 2 * Math.hypot(uxX, uxY), hh = (y2 - y1) / 2 * Math.hypot(uyX, uyY);
                d.areaX1 = round2(c.x - hw); d.areaX2 = round2(c.x + hw);
                d.areaY1 = round2(c.y - hh); d.areaY2 = round2(c.y + hh);
                var ang = Math.atan2(uxY, uxX) * 180 / Math.PI;
                if (Math.abs(ang) < 1e-9) ang = 0;
                if (hadAngle || ang !== 0) {
                    ang = ((ang % 360) + 540) % 360 - 180;
                    d.areaAngle = round2(ang);
                }
                // 옛 앱이 다각형 점을 남겨 둔 사각형도 같이 옮겨 둔다(모양을 바꿨다 되돌릴 때 엉뚱한 곳에 안 나오게)
                if (Array.isArray(d.areaPoints)) mapPointList(T, d.areaPoints);
            }
        } else if (Array.isArray(d.areaPoints)) {
            mapPointList(T, d.areaPoints);
        }
        if (Array.isArray(d.areaDrawings)) {
            d.areaDrawings.forEach(function (st) { if (st) mapPointList(T, st.points); });
        }
    }

    /** 비파괴 핀(강도·탄산화·기울기·실측 등) */
    function transformNdtItem(it, T) {
        if (!it || !T) return;
        mapXY(T, it, 'x', 'y');
        mapXY(T, it, 'boxX', 'boxY');
        mapXY(T, it, 'targetX', 'targetY');
        // 기울기 변위방향: 왼쪽·오른쪽으로 고른 것은 글자가 도면 기준 방향이라 같이 돈다(2026-12-17)
        if ((it.dispSide === 'left' || it.dispSide === 'right') && it.dispDirection) {
            it.dispDirection = rotateDirGlyph(it.dispDirection, Math.atan2(T.b, T.a) * 180 / Math.PI);
        }
    }

    /** 부동침하·부재변위 구역(박스 + 측점들) */
    function transformDispGroup(g, T) {
        if (!g || !T) return;
        mapXY(T, g, 'boxX', 'boxY');
        mapPointList(T, g.points);
    }

    /**
     * 구조 부재 기호 하나(2026-11-26) — { x, y(가운데), w(가로·막대 길이), h(세로·두께), ang?(도) }.
     * 가운데를 옮기고, 부재의 가로축·세로축을 T로 보내 길이·두께·각도를 구한다.
     * 90°·180° 근처로 돌면 ang 없이 가로·세로를 바꿔 둔다(곧은 기둥·보가 비스듬한 막대로 바뀌지 않게).
     * 제자리에서 바꾸지 않고 바뀐 값 { x, y, w, h, ang } 을 돌려준다(저장은 BSA.structMembers.update로).
     */
    function transformStructMember(m, T) {
        if (!m || !T || !isNum(Number(m.x)) || !isNum(Number(m.y))) return null;
        var c = applyPoint(T, Number(m.x), Number(m.y));
        var th = (Number(m.ang) || 0) * Math.PI / 180;
        var tc = mC(T), td = mD(T);
        var ux = T.a * Math.cos(th) + tc * Math.sin(th), uy = T.b * Math.cos(th) + td * Math.sin(th);
        var vx = -T.a * Math.sin(th) + tc * Math.cos(th), vy = -T.b * Math.sin(th) + td * Math.cos(th);
        var w = Number(m.w) * Math.hypot(ux, uy), h = Number(m.h) * Math.hypot(vx, vy);
        var ang = Math.atan2(uy, ux) * 180 / Math.PI;
        var q = Math.round(ang / 90);
        if (Math.abs(ang - q * 90) < 0.05) {
            if (Math.abs(q) % 2 === 1) { var t = w; w = h; h = t; }
            ang = 0;
        } else {
            ang = ((ang % 180) + 270) % 180 - 90;   // 막대는 앞뒤가 같다 → -90~90
        }
        return { x: round2(c.x), y: round2(c.y), w: round2(w), h: round2(h), ang: round2(ang) };
    }

    /**
     * 구조도 그림 맞춤(fit: X = a·x − b·y + tx, Y = b·x + a·y + ty)에 T를 이어 붙인다 → 새 fit.
     * fit은 닮음 변환만 담으므로 3점 변환(가로세로 배율 차이)은 가로축 기준으로 근사한다.
     */
    function composeOverlayFit(fit, T) {
        if (!fit || !T || ![fit.a, fit.b, fit.tx, fit.ty].every(function (v) { return isNum(Number(v)); })) return null;
        var fa = Number(fit.a), fb = Number(fit.b);
        var tc = mC(T), td = mD(T);
        // 열1 = M·(a, b), 열2 = M·(−b, a) → 닮음꼴 (A, B)는 두 열의 평균
        var A1 = T.a * fa + tc * fb, B1 = T.b * fa + td * fb;
        var A2 = -T.b * fb + td * fa, B2 = T.a * fb - tc * fa;   // 열2 = (−B, A) → B = −열2.x, A = 열2.y
        var p = applyPoint(T, Number(fit.tx), Number(fit.ty));
        var A = (A1 + A2) / 2, B = (B1 + B2) / 2;
        return { a: A, b: B, tx: p.x, ty: p.y };
    }

    // ---- 2026-12-16 층마다 「마킹 맞추기」 기록 — 옛 도면에서 작업한 기기와 합칠 때 좌표 기준을 맞춘다 ----
    // 예전엔 A가 도면을 바꾸고 마킹을 맞춘 뒤, 아직 옛 도면을 보던 B가 옮기거나 새로 찍은 마킹이 옛 좌표 그대로 새 도면에 남았다.
    // 기록 한 건: { id, at, T:{a,b,c,d,e,f}, s:{ d:1 결함, n:1 비파괴 } }. 층 묶음(pack.alignLog)과 state.floorAlignLog에 같이 둔다.
    // 서버 사본과 기기 사본에 적용된 기록이 다르면, 합치기 전에 빠진 변환을 적용해 같은 도면 좌표로 만든다.
    function matrixOf(T) { return { a: T.a, b: T.b, c: mC(T), d: mD(T), e: T.e, f: T.f }; }

    function invertTransform(T) {
        if (!T) return null;
        var m = matrixOf(T);
        var det = m.a * m.d - m.b * m.c;
        if (!isFinite(det) || Math.abs(det) < 1e-12) return null;
        return {
            a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det,
            e: (m.c * m.f - m.d * m.e) / det, f: (m.b * m.e - m.a * m.f) / det
        };
    }

    function validAlignLog(log) {
        return (Array.isArray(log) ? log : []).filter(function (e) {
            return e && e.id && e.T && isNum(e.T.a) && isNum(e.T.b) && isNum(e.T.e) && isNum(e.T.f);
        });
    }

    function makeAlignEntry(T, scope, at, id) {
        var s = scope || {};
        var out = {
            id: id || ('al_' + Number(at || Date.now()).toString(36) + '_' + Math.random().toString(36).slice(2, 8)),
            at: Number(at) || Date.now(),
            T: matrixOf(T),
            s: { d: s.d ? 1 : 0, n: s.n ? 1 : 0 }
        };
        if (s.m) out.s.m = 1; // 글자 메모·가이드·구조 부재도 같이 옮겼다
        return out;
    }

    function mapBySteps(x, y, steps, kind) {
        var p = { x: x, y: y };
        (steps || []).forEach(function (st) { if (st.s && st.s[kind]) p = applyPoint(st.T, p.x, p.y); });
        return p;
    }

    /**
     * 같은 마킹의 좌표로 확인: 이미 같은 도면 좌표인데 기록만 없는 경우(이 기능 전 버전이 올린 층 등)에 변환을 두 번 하지 않게 한다.
     * 반환: 'same' 이미 같은 좌표 · 'moved' 변환하면 맞음 · '' 알 수 없음
     */
    function alignEvidence(fromList, toList, steps, kind) {
        var to = new Map((toList || []).filter(function (r) { return r && r.id; }).map(function (r) { return [r.id, r]; }));
        var raw = 0, moved = 0;
        (fromList || []).forEach(function (r) {
            var o = r && to.get(r.id);
            if (!o) return;
            [['x', 'y'], ['targetX', 'targetY'], ['boxX', 'boxY']].forEach(function (k) {
                if (!isNum(r[k[0]]) || !isNum(r[k[1]]) || !isNum(o[k[0]]) || !isNum(o[k[1]])) return;
                if (Math.hypot(r[k[0]] - o[k[0]], r[k[1]] - o[k[1]]) < 0.06) raw++;
                var p = mapBySteps(r[k[0]], r[k[1]], steps, kind);
                if (Math.hypot(p.x - o[k[0]], p.y - o[k[1]]) < 0.06) moved++;
            });
        });
        if (raw > moved) return 'same';
        return moved > 0 ? 'moved' : '';
    }

    /**
     * 서버·기기 기록을 견줘 각 사본에 적용할 변환을 정한다.
     *  - 한쪽에만 더 있으면 다른 쪽에 그만큼 적용.
     *  - 두 기기가 같은 옛 도면에서 따로 맞췄으면 나중에 맞춘 쪽을 따르고, 진 쪽 좌표는 자기 변환을 되돌린 뒤 이긴 변환을 적용.
     * serverLog가 undefined면 이 기능 전 버전이 쓴 층 — 좌표로 확인될 때만 변환한다.
     * lists: { server:{d,n}, local:{d,n} }
     */
    function planAlignReconcile(serverLog, localLog, lists) {
        var sl = validAlignLog(serverLog), ll = validAlignLog(localLog);
        var k = 0;
        while (k < sl.length && k < ll.length && sl[k].id === ll[k].id) k++;
        var su = sl.slice(k), lu = ll.slice(k);
        var plan = { server: [], local: [], log: ll };
        if (!su.length && !lu.length) return plan;
        var undo = function (list) {
            return list.slice().reverse().map(function (e) { return { T: invertTransform(e.T), s: e.s }; });
        };
        var localWins;
        if (!su.length) localWins = true;
        else if (!lu.length) localWins = false;
        else {
            var sa = su[su.length - 1], la = lu[lu.length - 1];
            localWins = la.at > sa.at || (la.at === sa.at && la.id > sa.id);
        }
        var steps = localWins ? undo(su).concat(lu) : undo(lu).concat(su);
        if (steps.some(function (st) { return !st.T; })) return plan;
        plan.log = localWins ? ll : sl;
        var L = lists || {};
        var from = (localWins ? L.server : L.local) || {}, to = (localWins ? L.local : L.server) || {};
        var out = steps.map(function (st) {
            var s = { d: st.s && st.s.d, n: st.s && st.s.n };
            if (st.s && st.s.m) s.m = 1;
            return { T: st.T, s: s };
        });
        // 한 종류로 알 수 없으면 다른 종류의 판단을 따른다 — 결함이 이미 맞춰져 있으면 같이 옮긴 비파괴도 맞춰진 것이다(두 번 옮기지 않게)
        var evs = {};
        ['d', 'n', 'm'].forEach(function (kind) { evs[kind] = alignEvidence(from[kind], to[kind], steps, kind); });
        ['d', 'n', 'm'].forEach(function (kind) {
            var ev = evs[kind] || (kind === 'm' ? evs.d || evs.n : evs[kind === 'd' ? 'n' : 'd']);
            if (ev === 'same' || (ev === '' && localWins && serverLog === undefined)) {
                out.forEach(function (st) { if (kind === 'm') delete st.s.m; else st.s[kind] = 0; });
            }
        });
        out = out.filter(function (st) { return st.s.d || st.s.n || st.s.m; });
        if (localWins) plan.server = out; else plan.local = out;
        return plan;
    }

    function applyAlignSteps(steps, kind, fn) {
        (steps || []).forEach(function (st) { if (st.s && st.s[kind]) fn(st.T); });
    }

    /**
     * 되돌리기·다시 실행으로 마킹 전체가 마지막 맞추기 전 좌표로 돌아갔는지 — 맞으면 되돌린 변환 기록을 돌려준다.
     * (기록을 안 남기면 이 기기 좌표는 옛 도면인데 다른 기기 마킹만 변환돼 서로 어긋난다)
     */
    function detectAlignReversal(log, beforeList, afterList, at, scope) {
        var l = validAlignLog(log);
        if (!l.length) return null;
        var last = l[l.length - 1];
        var kind = scope === 'n' ? 'n' : 'd';
        var kx = kind === 'n' ? 'boxX' : 'x', ky = kind === 'n' ? 'boxY' : 'y';
        var inv = last.s && last.s[kind] ? invertTransform(last.T) : null;
        if (!inv) return null;
        var before = new Map((beforeList || []).filter(function (d) { return d && d.id; }).map(function (d) { return [d.id, d]; }));
        var hit = 0, total = 0;
        (afterList || []).forEach(function (d) {
            var b = d && before.get(d.id);
            if (!b || !isNum(b[kx]) || !isNum(b[ky]) || !isNum(d[kx]) || !isNum(d[ky])) return;
            total++;
            var p = applyPoint(inv, b[kx], b[ky]);
            if (Math.hypot(p.x - d[kx], p.y - d[ky]) < 0.1 && Math.hypot(b[kx] - d[kx], b[ky] - d[ky]) > 0.1) hit++;
        });
        if (!hit || hit < total * 0.8) return null;
        return makeAlignEntry(inv, { d: kind === 'd', n: kind === 'n' }, at);
    }

    var POS_KEYS = ['x', 'y', 'targetX', 'targetY', 'boxX', 'boxY', 'areaX1', 'areaY1', 'areaX2', 'areaY2', 'areaAngle'];
    var POS_LIST_KEYS = ['areaPoints', 'areaDrawings', 'points'];

    /** 위치 칸만 떠 둔다(취소·미리보기 다시 계산용). 내용·사진은 건드리지 않는다 */
    function snapshotPositions(obj) {
        var snap = { has: {} };
        if (!obj) return snap;
        POS_KEYS.forEach(function (k) {
            if (Object.prototype.hasOwnProperty.call(obj, k)) { snap.has[k] = true; snap[k] = obj[k]; }
        });
        POS_LIST_KEYS.forEach(function (k) {
            if (Object.prototype.hasOwnProperty.call(obj, k)) {
                snap.has[k] = true;
                snap[k] = obj[k] == null ? obj[k] : JSON.parse(JSON.stringify(obj[k]));
            }
        });
        return snap;
    }

    function restorePositions(obj, snap) {
        if (!obj || !snap) return;
        POS_KEYS.concat(POS_LIST_KEYS).forEach(function (k) {
            if (snap.has[k]) {
                var v = snap[k];
                obj[k] = (v != null && typeof v === 'object') ? JSON.parse(JSON.stringify(v)) : v;
            } else if (Object.prototype.hasOwnProperty.call(obj, k)) {
                delete obj[k];
            }
        });
    }

    /** 마킹이 하나라도 좌표를 가지고 있나 */
    function hasPosition(obj) {
        if (!obj) return false;
        return (isNum(obj.x) && isNum(obj.y)) || (isNum(obj.targetX) && isNum(obj.targetY))
            || (isNum(obj.boxX) && isNum(obj.boxY)) || (isNum(obj.areaX1) && isNum(obj.areaY1))
            || (Array.isArray(obj.points) && obj.points.length > 0);
    }

    /**
     * 옛 도면 그림 → 빨간 선만 남은 투명 그림 픽셀(제자리). 흰 바탕은 투명, 어두운 선일수록 진하게.
     * data: RGBA Uint8ClampedArray(ImageData.data)
     */
    function tintGhostPixels(data, rgb) {
        var r = rgb ? rgb[0] : 220, g = rgb ? rgb[1] : 38, b = rgb ? rgb[2] : 38;
        for (var i = 0; i < data.length; i += 4) {
            var lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            var alpha = Math.max(0, Math.min(255, (255 - lum) * 1.6)) * (data[i + 3] / 255);
            data[i] = r; data[i + 1] = g; data[i + 2] = b;
            data[i + 3] = alpha < 18 ? 0 : alpha;
        }
        return data;
    }

    /**
     * 그림의 바깥 테두리 상자(2026-11-16). lum: 밝기 0~255 배열(w×h). 어두운 점이 가로·세로로 길게 이어진
     * 줄(테두리 선) 중 가장 바깥 줄을 찾는다. 도면 안 글자·먼지는 짧아서 무시된다. 못 찾으면 null.
     * 반환 {x0,y0,x1,y1}(픽셀, x1·y1은 마지막 어두운 줄).
     */
    function findFrameBox(lum, w, h, opts) {
        opts = opts || {};
        var dark = isNum(opts.darkLum) ? opts.darkLum : 200;
        var ratio = isNum(opts.lineRatio) ? opts.lineRatio : 0.6;
        if (!lum || !(w > 8) || !(h > 8) || lum.length < w * h) return null;
        var rows = new Array(h), cols = new Array(w), i, x, y;
        for (i = 0; i < h; i++) rows[i] = 0;
        for (i = 0; i < w; i++) cols[i] = 0;
        for (y = 0; y < h; y++) {
            for (x = 0; x < w; x++) {
                if (lum[y * w + x] < dark) { rows[y]++; cols[x]++; }
            }
        }
        var maxR = Math.max.apply(null, rows), maxC = Math.max.apply(null, cols);
        if (!(maxR > 0) || !(maxC > 0)) return null;
        var y0 = -1, y1 = -1, x0 = -1, x1 = -1;
        for (y = 0; y < h; y++) if (rows[y] >= maxR * ratio) { if (y0 < 0) y0 = y; y1 = y; }
        for (x = 0; x < w; x++) if (cols[x] >= maxC * ratio) { if (x0 < 0) x0 = x; x1 = x; }
        if (x0 < 0 || y0 < 0) return null;
        if ((x1 - x0) < w * 0.3 || (y1 - y0) < h * 0.3) return null;
        return { x0: x0, y0: y0, x1: x1, y1: y1 };
    }

    /** 옛 테두리 상자 → 새 테두리 상자: 왼쪽 위·오른쪽 아래 모서리 두 쌍(solveSimilarity에 그대로 넣는다) */
    function frameCornerPairs(oldBox, newBox) {
        if (!oldBox || !newBox) return null;
        return {
            oldPts: [{ x: oldBox.x0, y: oldBox.y0 }, { x: oldBox.x1, y: oldBox.y1 }],
            newPts: [{ x: newBox.x0, y: newBox.y0 }, { x: newBox.x1, y: newBox.y1 }]
        };
    }

    // ---- 도면 선 구조 자동 정합 (2026-12-12) ----

    /** 밝기 배열에서 잉크 마스크(1=선, 0=바탕)와 전체·분위수(2~98%) 바운딩 박스를 추출한다 */
    function extractInkMask(lum, w, h) {
        var n = w * h;
        var mask = new Uint8Array(n);
        var thr = 210;
        var count = 0;
        var minCount = Math.max(20, Math.floor(n * 0.004));
        var i, x, y;
        for (i = 0; i < n; i++) {
            if (lum[i] < thr) { mask[i] = 1; count++; }
        }
        if (count < minCount) {
            thr = 235;
            count = 0;
            mask.fill(0);
            for (i = 0; i < n; i++) {
                if (lum[i] < thr) { mask[i] = 1; count++; }
            }
        }
        if (count < 20) return null;

        var rowCounts = new Int32Array(h);
        var colCounts = new Int32Array(w);
        var x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (y = 0; y < h; y++) {
            var rowOff = y * w;
            var rc = 0;
            for (x = 0; x < w; x++) {
                if (mask[rowOff + x]) {
                    rc++;
                    colCounts[x]++;
                    if (x < x0) x0 = x;
                    if (x > x1) x1 = x;
                    if (y < y0) y0 = y;
                    if (y > y1) y1 = y;
                }
            }
            rowCounts[y] = rc;
        }
        var loCut = Math.max(1, Math.floor(count * 0.02));
        var hiCut = Math.max(loCut, Math.ceil(count * 0.98));
        var qx0 = x0, qx1 = x1, qy0 = y0, qy1 = y1;
        var acc = 0;
        for (x = x0; x <= x1; x++) {
            acc += colCounts[x];
            if (acc >= loCut) { qx0 = x; break; }
        }
        acc = 0;
        for (x = x0; x <= x1; x++) {
            acc += colCounts[x];
            if (acc >= hiCut) { qx1 = x; break; }
        }
        acc = 0;
        for (y = y0; y <= y1; y++) {
            acc += rowCounts[y];
            if (acc >= loCut) { qy0 = y; break; }
        }
        acc = 0;
        for (y = y0; y <= y1; y++) {
            acc += rowCounts[y];
            if (acc >= hiCut) { qy1 = y; break; }
        }
        if (qx1 <= qx0) { qx0 = x0; qx1 = x1; }
        if (qy1 <= qy0) { qy0 = y0; qy1 = y1; }
        return {
            mask: mask,
            count: count,
            inkBox: { x0: x0, y0: y0, x1: x1, y1: y1 },
            qBox: { x0: qx0, y0: qy0, x1: qx1, y1: qy1 }
        };
    }

    /** 2x2 max-pooling으로 마스크를 절반으로 줄인다 — 얇은 CAD 선이 끊기지 않게 유지 */
    function downsampleMask2x(mask, w, h) {
        var nw = Math.max(1, Math.ceil(w / 2));
        var nh = Math.max(1, Math.ceil(h / 2));
        var out = new Uint8Array(nw * nh);
        for (var ny = 0; ny < nh; ny++) {
            var y0 = ny * 2;
            var y1 = y0 + 1 < h ? y0 + 1 : y0;
            var r0 = y0 * w, r1 = y1 * w, ro = ny * nw;
            for (var nx = 0; nx < nw; nx++) {
                var x0 = nx * 2;
                var x1 = x0 + 1 < w ? x0 + 1 : x0;
                if (mask[r0 + x0] || mask[r0 + x1] || mask[r1 + x0] || mask[r1 + x1]) {
                    out[ro + nx] = 1;
                }
            }
        }
        return { mask: out, w: nw, h: nh };
    }

    /** 2-pass Chamfer 거리변환 (1, sqrt(2)), maxDist=16 */
    function computeDistanceField(mask, w, h) {
        var n = w * h;
        var dt = new Float32Array(n);
        var MAX_D = 16;
        var SQ2 = 1.41421356;
        var i, x, y, off, d;
        for (i = 0; i < n; i++) dt[i] = mask[i] ? 0 : MAX_D;
        for (y = 0; y < h; y++) {
            off = y * w;
            for (x = 0; x < w; x++) {
                d = dt[off + x];
                if (d === 0) continue;
                if (x > 0) {
                    var dl = dt[off + x - 1] + 1;
                    if (dl < d) d = dl;
                }
                if (y > 0) {
                    var du = dt[off - w + x] + 1;
                    if (du < d) d = du;
                    if (x > 0) {
                        var dul = dt[off - w + x - 1] + SQ2;
                        if (dul < d) d = dul;
                    }
                    if (x + 1 < w) {
                        var dur = dt[off - w + x + 1] + SQ2;
                        if (dur < d) d = dur;
                    }
                }
                dt[off + x] = d;
            }
        }
        for (y = h - 1; y >= 0; y--) {
            off = y * w;
            for (x = w - 1; x >= 0; x--) {
                d = dt[off + x];
                if (d === 0) continue;
                if (x + 1 < w) {
                    var dr = dt[off + x + 1] + 1;
                    if (dr < d) d = dr;
                }
                if (y + 1 < h) {
                    var dd = dt[off + w + x] + 1;
                    if (dd < d) d = dd;
                    if (x + 1 < w) {
                        var ddr = dt[off + w + x + 1] + SQ2;
                        if (ddr < d) d = ddr;
                    }
                    if (x > 0) {
                        var ddl = dt[off + w + x - 1] + SQ2;
                        if (ddl < d) d = ddl;
                    }
                }
                dt[off + x] = d;
            }
        }
        return dt;
    }

    /** 잉크 영역을 격자 셀로 나누어 셀당 최대 2개씩 균등 샘플링(표제란·해칭 쏠림 방지) */
    function sampleStratifiedInkPoints(mask, w, h, targetMax) {
        var x0 = w, y0 = h, x1 = -1, y1 = -1, x, y;
        for (y = 0; y < h; y++) {
            var r = y * w;
            for (x = 0; x < w; x++) {
                if (mask[r + x]) {
                    if (x < x0) x0 = x;
                    if (x > x1) x1 = x;
                    if (y < y0) y0 = y;
                    if (y > y1) y1 = y;
                }
            }
        }
        if (x1 < x0 || y1 < y0) return new Float32Array(0);
        var iw = Math.max(1, x1 - x0 + 1);
        var ih = Math.max(1, y1 - y0 + 1);
        var cellsTarget = Math.max(16, Math.round(targetMax * 0.7));
        var gx = Math.max(4, Math.min(iw, Math.round(Math.sqrt(cellsTarget * iw / ih))));
        var gy = Math.max(4, Math.min(ih, Math.round(Math.sqrt(cellsTarget * ih / iw))));
        var cellCnt = new Uint8Array(gx * gy);
        var pts = [];
        for (y = y0; y <= y1; y++) {
            var cy = Math.min(gy - 1, Math.floor(((y - y0) * gy) / ih));
            var rowOff = y * w;
            for (x = x0; x <= x1; x++) {
                if (!mask[rowOff + x]) continue;
                var cx = Math.min(gx - 1, Math.floor(((x - x0) * gx) / iw));
                var ci = cy * gx + cx;
                if (cellCnt[ci] < 2) {
                    cellCnt[ci]++;
                    pts.push(x, y);
                }
            }
        }
        var total = pts.length / 2;
        if (total <= targetMax) return new Float32Array(pts);
        var out = new Float32Array(targetMax * 2);
        var stride = total / targetMax;
        for (var i = 0; i < targetMax; i++) {
            var idx = Math.min(total - 1, Math.floor(i * stride)) * 2;
            out[i * 2] = pts[idx];
            out[i * 2 + 1] = pts[idx + 1];
        }
        return out;
    }

    function buildAlignPyramid(lum, w, h) {
        var info = extractInkMask(lum, w, h);
        if (!info) return null;
        var levels = [{
            mask: info.mask,
            w: w,
            h: h,
            down: 1,
            inkBox: info.inkBox,
            qBox: info.qBox
        }];
        var cur = levels[0];
        while (levels.length < 3 && Math.max(cur.w, cur.h) >= 160 && Math.min(cur.w, cur.h) >= 90) {
            var ds = downsampleMask2x(cur.mask, cur.w, cur.h);
            cur = { mask: ds.mask, w: ds.w, h: ds.h, down: cur.down * 2 };
            levels.push(cur);
        }
        var targets = [1600, 1000, 500];
        for (var k = 0; k < levels.length; k++) {
            var lv = levels[k];
            lv.dt = computeDistanceField(lv.mask, lv.w, lv.h);
            var tIdx = k + (3 - levels.length);
            lv.pts = sampleStratifiedInkPoints(lv.mask, lv.w, lv.h, targets[Math.max(0, Math.min(2, tIdx))]);
        }
        return levels;
    }

    /** 한쪽 점배열을 아핀/닮음 변환해 상대 거리맵에서 평균 적합도 계산 */
    function evalOneWayDT(pts, a, c, tx, b, d, ty, dt, w, h, radius, bilinear) {
        var n = pts.length / 2;
        if (n === 0) return 0;
        var wm1 = w - 1, hm1 = h - 1;
        var invR = 1 / radius;
        var sum = 0;
        for (var i = 0; i < pts.length; i += 2) {
            var px = pts[i], py = pts[i + 1];
            var qx = a * px + c * py + tx;
            var qy = b * px + d * py + ty;
            var ox = 0, oy = 0, cx = qx, cy = qy;
            if (qx < 0) { ox = -qx; cx = 0; }
            else if (qx > wm1) { ox = qx - wm1; cx = wm1; }
            if (qy < 0) { oy = -qy; cy = 0; }
            else if (qy > hm1) { oy = qy - hm1; cy = hm1; }
            var outD = (ox || oy) ? Math.hypot(ox, oy) : 0;
            if (outD >= radius) continue;
            var dist;
            if (bilinear && outD === 0 && cx < wm1 && cy < hm1) {
                var x0 = Math.floor(cx), y0 = Math.floor(cy);
                var fx = cx - x0, fy = cy - y0;
                var idx = y0 * w + x0;
                var d00 = dt[idx], d10 = dt[idx + 1];
                var d01 = dt[idx + w], d11 = dt[idx + w + 1];
                dist = (d00 * (1 - fx) + d10 * fx) * (1 - fy) + (d01 * (1 - fx) + d11 * fx) * fy;
            } else {
                dist = dt[Math.round(cy) * w + Math.round(cx)] + outD;
            }
            if (dist < radius) {
                var u = 1 - dist * invR;
                sum += u * u;
            }
        }
        return sum / n;
    }

    /** 양방향 조화평균 F1 점수 — 한쪽 뭉침·도곽/표제란 쏠림 방지 */
    function scoreBidirectional(oldLv, newLv, s, rad, tx, ty, radius, bilinear) {
        var s0 = s * (newLv.down / oldLv.down);
        if (!(s0 >= 0.2 && s0 <= 5.0)) return { score: 0, fwd: 0, bwd: 0 };
        var cs = Math.cos(rad), sn = Math.sin(rad);
        var a = s * cs, c = -s * sn, b = s * sn, d = s * cs;
        var fwd = evalOneWayDT(oldLv.pts, a, c, tx, b, d, ty, newLv.dt, newLv.w, newLv.h, radius, bilinear);
        if (fwd <= 1e-6) return { score: 0, fwd: 0, bwd: 0 };
        var invS = 1 / s;
        var ia = invS * cs, ic = invS * sn, ib = -invS * sn, id = invS * cs;
        var itx = -(ia * tx + ic * ty);
        var ity = -(ib * tx + id * ty);
        var bwd = evalOneWayDT(newLv.pts, ia, ic, itx, ib, id, ity, oldLv.dt, oldLv.w, oldLv.h, radius, bilinear);
        var score = (fwd + bwd > 0) ? (2 * fwd * bwd) / (fwd + bwd) : 0;
        return { score: score, fwd: fwd, bwd: bwd };
    }

    /** 1D 마스크 투영(가로/세로 잉크 합) + 가벼운 3점 평활 */
    function compute1DProjections(mask, w, h) {
        var rows = new Float32Array(h);
        var cols = new Float32Array(w);
        for (var y = 0; y < h; y++) {
            var off = y * w, rs = 0;
            for (var x = 0; x < w; x++) {
                if (mask[off + x]) { rs++; cols[x]++; }
            }
            rows[y] = rs;
        }
        return { rows: rows, cols: cols };
    }

    function reverseArray(arr) {
        var n = arr.length;
        var out = new Float32Array(n);
        for (var i = 0; i < n; i++) out[i] = arr[n - 1 - i];
        return out;
    }

    /** 질량 보존형 1D 배율 리샘플링 + [0.25, 0.5, 0.25] 평활 */
    function resample1D(src, scale) {
        var lo = src.length;
        var lp = Math.max(4, Math.round(lo * scale));
        var dst = new Float32Array(lp);
        for (var i = 0; i < lo; i++) {
            var v = src[i];
            if (!v) continue;
            var p0 = i * scale, p1 = (i + 1) * scale;
            var k0 = Math.floor(p0), k1 = Math.floor(p1);
            if (k0 === k1) {
                if (k0 >= 0 && k0 < lp) dst[k0] += v;
            } else {
                var span = p1 - p0;
                for (var k = Math.max(0, k0); k <= Math.min(lp - 1, k1); k++) {
                    var a = Math.max(p0, k), b = Math.min(p1, k + 1);
                    if (b > a) dst[k] += v * ((b - a) / span);
                }
            }
        }
        var sm = new Float32Array(lp);
        for (var j = 0; j < lp; j++) {
            var l = j > 0 ? dst[j - 1] : dst[0];
            var r = j + 1 < lp ? dst[j + 1] : dst[lp - 1];
            sm[j] = 0.25 * l + 0.5 * dst[j] + 0.25 * r;
        }
        return sm;
    }

    function smooth1D(src) {
        var n = src.length;
        var sm = new Float32Array(n);
        for (var j = 0; j < n; j++) {
            var l = j > 0 ? src[j - 1] : src[0];
            var r = j + 1 < n ? src[j + 1] : src[n - 1];
            sm[j] = 0.25 * l + 0.5 * src[j] + 0.25 * r;
        }
        return sm;
    }

    /** 1D zero-mean 교차상관에서 서로 떨어진 상위 2개 shift를 구한다 */
    function top2Shifts1D(pRaw, qSm) {
        var lp = pRaw.length, lq = qSm.length;
        var meanP = 0, meanQ = 0, i;
        for (i = 0; i < lp; i++) meanP += pRaw[i];
        meanP /= lp;
        for (i = 0; i < lq; i++) meanQ += qSm[i];
        meanQ /= lq;
        var P = new Float32Array(lp), Q = new Float32Array(lq);
        for (i = 0; i < lp; i++) P[i] = pRaw[i] - meanP;
        for (i = 0; i < lq; i++) Q[i] = qSm[i] - meanQ;

        var minOv = Math.max(6, Math.floor(Math.min(lp, lq) * 0.35));
        var dMin = -(lp - minOv), dMax = lq - minOv;
        var best1 = { d: 0, v: -1 }, best2 = { d: 0, v: -1 };
        var normRef = Math.min(lp, lq);
        for (var d = dMin; d <= dMax; d++) {
            var kStart = Math.max(0, -d);
            var kEnd = Math.min(lp, lq - d);
            var ov = kEnd - kStart;
            if (ov < minOv) continue;
            var dot = 0, sp = 0, sq = 0;
            for (var k = kStart; k < kEnd; k++) {
                var pv = P[k], qv = Q[k + d];
                dot += pv * qv;
                sp += pv * pv;
                sq += qv * qv;
            }
            if (sp <= 1e-9 || sq <= 1e-9) continue;
            var covWeight = Math.min(1, ov / (normRef * 0.8));
            var v = (dot / Math.sqrt(sp * sq)) * covWeight;
            if (v > best1.v) {
                if (Math.abs(d - best1.d) >= 6) best2 = { d: best1.d, v: best1.v };
                best1 = { d: d, v: v };
            } else if (v > best2.v && Math.abs(d - best1.d) >= 6) {
                best2 = { d: d, v: v };
            }
        }
        var res = [best1.d];
        if (best2.v > 0.05 && Math.abs(best2.d - best1.d) >= 6) res.push(best2.d);
        return res;
    }

    /** Level 0 변환과 임의 레벨 변환 사이 환산 */
    function lvlToL0(oldLv, newLv, cand) {
        var do_ = oldLv.down, dn_ = newLv.down;
        var oOff = 0.5 * (do_ - 1), nOff = 0.5 * (dn_ - 1);
        var s0 = cand.s * (dn_ / do_);
        var cs = Math.cos(cand.rad), sn = Math.sin(cand.rad);
        var rx = s0 * (cs * oOff - sn * oOff);
        var ry = s0 * (sn * oOff + cs * oOff);
        return {
            s: s0,
            rad: cand.rad,
            tx: dn_ * cand.tx + nOff - rx,
            ty: dn_ * cand.ty + nOff - ry,
            score: cand.score || 0
        };
    }

    function l0ToLvl(oldLv, newLv, cand0) {
        var do_ = oldLv.down, dn_ = newLv.down;
        var oOff = 0.5 * (do_ - 1), nOff = 0.5 * (dn_ - 1);
        var s = cand0.s * (do_ / dn_);
        var cs = Math.cos(cand0.rad), sn = Math.sin(cand0.rad);
        var rx = cand0.s * (cs * oOff - sn * oOff);
        var ry = cand0.s * (sn * oOff + cs * oOff);
        return {
            s: s,
            rad: cand0.rad,
            tx: (rx + cand0.tx - nOff) / dn_,
            ty: (ry + cand0.ty - nOff) / dn_,
            score: cand0.score || 0
        };
    }

    /** 회전·배율 시 도면 중심(pivot)이 튀지 않게 묶어서 패턴 탐색 */
    function refineCandidate(oldLv, newLv, init, pivot, radius, bilinear, stepCfg) {
        var cur = {
            s: init.s,
            rad: init.rad,
            tx: init.tx,
            ty: init.ty
        };
        var evalC = function (c) {
            return scoreBidirectional(oldLv, newLv, c.s, c.rad, c.tx, c.ty, radius, bilinear);
        };
        var bestRes = evalC(cur);
        cur.score = bestRes.score;
        cur.fwd = bestRes.fwd;
        cur.bwd = bestRes.bwd;

        var ocx = pivot.x, ocy = pivot.y;
        var dxyList = stepCfg.dxy || [];
        var dsList = stepCfg.ds || [];
        var ddegList = stepCfg.ddeg || [];
        var maxPasses = Math.max(dxyList.length, dsList.length, ddegList.length);

        for (var pass = 0; pass < maxPasses; pass++) {
            var dxy = dxyList[Math.min(pass, dxyList.length - 1)] || 0;
            var ds = dsList[Math.min(pass, dsList.length - 1)] || 0;
            var drad = (ddegList.length && pass < ddegList.length) ? (ddegList[pass] * Math.PI / 180) : 0;

            for (var iter = 0; iter < 4; iter++) {
                var improved = false;
                if (dxy > 0) {
                    var xyDirs = [dxy, -dxy];
                    for (var xi = 0; xi < 2; xi++) {
                        var candX = { s: cur.s, rad: cur.rad, tx: cur.tx + xyDirs[xi], ty: cur.ty };
                        var rx = evalC(candX);
                        if (rx.score > cur.score + 1e-6) {
                            cur = Object.assign(candX, rx);
                            improved = true;
                            break;
                        }
                    }
                    for (var yi = 0; yi < 2; yi++) {
                        var candY = { s: cur.s, rad: cur.rad, tx: cur.tx, ty: cur.ty + xyDirs[yi] };
                        var ry = evalC(candY);
                        if (ry.score > cur.score + 1e-6) {
                            cur = Object.assign(candY, ry);
                            improved = true;
                            break;
                        }
                    }
                }
                if (ds > 0) {
                    var cs = Math.cos(cur.rad), sn = Math.sin(cur.rad);
                    var qx = cur.s * (cs * ocx - sn * ocy) + cur.tx;
                    var qy = cur.s * (sn * ocx + cs * ocy) + cur.ty;
                    var sMul = [1 + ds, 1 / (1 + ds)];
                    for (var si = 0; si < 2; si++) {
                        var ns = cur.s * sMul[si];
                        var candS = {
                            s: ns,
                            rad: cur.rad,
                            tx: qx - ns * (cs * ocx - sn * ocy),
                            ty: qy - ns * (sn * ocx + cs * ocy)
                        };
                        var rs = evalC(candS);
                        if (rs.score > cur.score + 1e-6) {
                            cur = Object.assign(candS, rs);
                            improved = true;
                            break;
                        }
                    }
                }
                if (drad > 0) {
                    var cs0 = Math.cos(cur.rad), sn0 = Math.sin(cur.rad);
                    var qx0 = cur.s * (cs0 * ocx - sn0 * ocy) + cur.tx;
                    var qy0 = cur.s * (sn0 * ocx + cs0 * ocy) + cur.ty;
                    var rDirs = [drad, -drad];
                    for (var ri = 0; ri < 2; ri++) {
                        var nr = cur.rad + rDirs[ri];
                        var ncs = Math.cos(nr), nsn = Math.sin(nr);
                        var candR = {
                            s: cur.s,
                            rad: nr,
                            tx: qx0 - cur.s * (ncs * ocx - nsn * ocy),
                            ty: qy0 - cur.s * (nsn * ocx + ncs * ocy)
                        };
                        var rr = evalC(candR);
                        if (rr.score > cur.score + 1e-6) {
                            cur = Object.assign(candR, rr);
                            improved = true;
                            break;
                        }
                    }
                }
                if (!improved) break;
            }
        }
        return cur;
    }

    function pickDiverseTop(list, maxN, wRef) {
        var sorted = list.slice().sort(function (a, b) { return b.score - a.score; });
        var picked = [];
        for (var i = 0; i < sorted.length && picked.length < maxN; i++) {
            var c = sorted[i];
            if (!(c.score > 0)) break;
            var dup = false;
            for (var j = 0; j < picked.length; j++) {
                var p = picked[j];
                var angDiff = Math.abs(c.rad - p.rad) * 180 / Math.PI;
                while (angDiff > 180) angDiff = 360 - angDiff;
                var dPos = Math.hypot(c.tx - p.tx, c.ty - p.ty);
                var dScale = Math.abs(Math.log(Math.max(1e-6, c.s) / Math.max(1e-6, p.s)));
                if (angDiff < 20 && dPos < wRef * 0.08 && dScale < 0.12) { dup = true; break; }
            }
            if (!dup) picked.push(c);
        }
        return picked;
    }

    /**
     * 옛 도면과 새 도면의 선 구조(벽·기둥·그리드)를 자동으로 맞춘다(2026-12-12).
     * oldImg / newImg: { lum: Uint8Array, w, h, refW?, refH? }
     * opts: { try90?: boolean, allowSmallRotation?: boolean }
     * 반환: { T, score, forwardScore, backwardScore, confidence, method, oldPts, newPts } 또는 null.
     */
    function autoAlignDrawings(oldImg, newImg, opts) {
        opts = opts || {};
        if (!oldImg || !newImg || !oldImg.lum || !newImg.lum) return null;
        if (!(oldImg.w > 8 && oldImg.h > 8 && newImg.w > 8 && newImg.h > 8)) return null;
        var try90 = opts.try90 !== false;
        var allowSmallRot = opts.allowSmallRotation !== false;

        var oldPyr = buildAlignPyramid(oldImg.lum, oldImg.w, oldImg.h);
        var newPyr = buildAlignPyramid(newImg.lum, newImg.w, newImg.h);
        if (!oldPyr || !newPyr) return null;

        var oldL0 = oldPyr[0], newL0 = newPyr[0];
        var oldTop = oldPyr[oldPyr.length - 1], newTop = newPyr[newPyr.length - 1];
        var rots = try90 ? [0, 90, 180, 270] : [0];

        // 1. 초기 후보 생성 (가장 낮은 해상도 레벨)
        var cands = [];
        var oProj = compute1DProjections(oldTop.mask, oldTop.w, oldTop.h);
        var nProj = compute1DProjections(newTop.mask, newTop.w, newTop.h);
        var oRowsRev = reverseArray(oProj.rows);
        var oColsRev = reverseArray(oProj.cols);
        var nRowsSm = smooth1D(nProj.rows);
        var nColsSm = smooth1D(nProj.cols);

        var oInkTop = {
            x0: oldL0.inkBox.x0 / oldTop.down,
            y0: oldL0.inkBox.y0 / oldTop.down,
            x1: oldL0.inkBox.x1 / oldTop.down,
            y1: oldL0.inkBox.y1 / oldTop.down
        };
        var nInkTop = {
            x0: newL0.inkBox.x0 / newTop.down,
            y0: newL0.inkBox.y0 / newTop.down,
            x1: newL0.inkBox.x1 / newTop.down,
            y1: newL0.inkBox.y1 / newTop.down
        };
        var oQTop = {
            x0: oldL0.qBox.x0 / oldTop.down,
            y0: oldL0.qBox.y0 / oldTop.down,
            x1: oldL0.qBox.x1 / oldTop.down,
            y1: oldL0.qBox.y1 / oldTop.down
        };
        var nQTop = {
            x0: newL0.qBox.x0 / newTop.down,
            y0: newL0.qBox.y0 / newTop.down,
            x1: newL0.qBox.x1 / newTop.down,
            y1: newL0.qBox.y1 / newTop.down
        };
        var oSpanW = Math.max(1, oInkTop.x1 - oInkTop.x0), oSpanH = Math.max(1, oInkTop.y1 - oInkTop.y0);
        var nSpanW = Math.max(1, nInkTop.x1 - nInkTop.x0), nSpanH = Math.max(1, nInkTop.y1 - nInkTop.y0);

        for (var ri = 0; ri < rots.length; ri++) {
            var deg = rots[ri];
            var rad = deg * Math.PI / 180;
            var swapped = (deg === 90 || deg === 270);
            var effOW = swapped ? oSpanH : oSpanW;
            var effOH = swapped ? oSpanW : oSpanH;
            var sBase = Math.sqrt((nSpanW / effOW) * (nSpanH / effOH));
            if (!(sBase > 0)) sBase = 1;

            // (a) 1D 투영 교차상관: 로그 등간격 15개 배율 × 상위2 X × 상위2 Y
            var pForX = deg === 0 ? oProj.cols : (deg === 90 ? oRowsRev : (deg === 180 ? oColsRev : oProj.rows));
            var pForY = deg === 0 ? oProj.rows : (deg === 90 ? oProj.cols : (deg === 180 ? oRowsRev : oColsRev));
            var nSteps = 15;
            for (var si = 0; si < nSteps; si++) {
                var frac = -1 + (2 * si) / (nSteps - 1);
                var sTry = sBase * Math.pow(2.0, frac);
                var s0Try = sTry * (newTop.down / oldTop.down);
                if (s0Try < 0.2 || s0Try > 5.0) continue;

                var xs = top2Shifts1D(resample1D(pForX, sTry), nColsSm);
                var ys = top2Shifts1D(resample1D(pForY, sTry), nRowsSm);
                for (var xi = 0; xi < xs.length; xi++) {
                    var tx = xs[xi];
                    if (deg === 90) tx += sTry * (oldTop.h - 1);
                    else if (deg === 180) tx += sTry * (oldTop.w - 1);
                    for (var yi = 0; yi < ys.length; yi++) {
                        var ty = ys[yi];
                        if (deg === 180) ty += sTry * (oldTop.h - 1);
                        else if (deg === 270) ty += sTry * (oldTop.w - 1);
                        cands.push({ s: sTry, rad: rad, tx: tx, ty: ty });
                    }
                }
            }

            // (b) 바운딩 박스 & 분위수 박스 후보
            var boxes = [[oInkTop, nInkTop], [oQTop, nQTop]];
            for (var bi = 0; bi < boxes.length; bi++) {
                var ob = boxes[bi][0], nb = boxes[bi][1];
                var bw = Math.max(1, ob.x1 - ob.x0), bh = Math.max(1, ob.y1 - ob.y0);
                var nw = Math.max(1, nb.x1 - nb.x0), nh = Math.max(1, nb.y1 - nb.y0);
                var r1 = nw / (swapped ? bh : bw), r2 = nh / (swapped ? bw : bh);
                var scales = [Math.min(r1, r2), Math.max(r1, r2), Math.sqrt(r1 * r2)];
                var ocx = (ob.x0 + ob.x1) / 2, ocy = (ob.y0 + ob.y1) / 2;
                var ncx = (nb.x0 + nb.x1) / 2, ncy = (nb.y0 + nb.y1) / 2;
                var cs = Math.cos(rad), sn = Math.sin(rad);
                for (var k = 0; k < scales.length; k++) {
                    var sc = scales[k];
                    cands.push({
                        s: sc,
                        rad: rad,
                        tx: ncx - sc * (cs * ocx - sn * ocy),
                        ty: ncy - sc * (sn * ocx + cs * ocy)
                    });
                }
            }
        }

        // (c) 바깥 테두리 후보(0° 및 180°)
        var oldFrame = findFrameBox(oldImg.lum, oldImg.w, oldImg.h);
        var newFrame = findFrameBox(newImg.lum, newImg.w, newImg.h);
        if (oldFrame && newFrame) {
            var pr0 = frameCornerPairs(oldFrame, newFrame);
            var fT0 = pr0 && solveSimilarity(pr0.oldPts, pr0.newPts, { allowRotation: false });
            if (fT0) cands.push(l0ToLvl(oldTop, newTop, { s: fT0.scale, rad: 0, tx: fT0.e, ty: fT0.f }));
            if (try90) {
                var fT180 = solveSimilarity(pr0.oldPts, [pr0.newPts[1], pr0.newPts[0]], { allowRotation: true, snapAngleDeg: 0 });
                if (fT180) cands.push(l0ToLvl(oldTop, newTop, { s: fT180.scale, rad: fT180.angleDeg * Math.PI / 180, tx: fT180.e, ty: fT180.f }));
            }
        }

        // (d) 항등/화면맞춤 기본 후보
        cands.push(l0ToLvl(oldTop, newTop, { s: 1, rad: 0, tx: 0, ty: 0 }));
        cands.push(l0ToLvl(oldTop, newTop, {
            s: Math.sqrt((newImg.w / oldImg.w) * (newImg.h / oldImg.h)),
            rad: 0,
            tx: 0,
            ty: 0
        }));

        // 2. Coarse 평가 + 상위 4개 다양한 후보 탐색
        for (var ci = 0; ci < cands.length; ci++) {
            var c = cands[ci];
            c.score = scoreBidirectional(oldTop, newTop, c.s, c.rad, c.tx, c.ty, 7.0, false).score;
        }
        var topCoarse = pickDiverseTop(cands, 4, newTop.w);
        if (!topCoarse.length) return null;

        var topPivot = { x: (oInkTop.x0 + oInkTop.x1) / 2, y: (oInkTop.y0 + oInkTop.y1) / 2 };
        var refinedTop = topCoarse.map(function (c) {
            return refineCandidate(oldTop, newTop, c, topPivot, 7.0, false, {
                dxy: [8, 4, 2, 1],
                ds: [0.05, 0.025, 0.012],
                ddeg: allowSmallRot ? [3.0, 1.5] : []
            });
        });

        // Level 0 좌표로 통일
        var l0Cands = refinedTop.map(function (c) { return lvlToL0(oldTop, newTop, c); });

        // 3. Mid 단계 (피라미드가 3단일 때 Level 1)
        var maxLvIdx = Math.min(oldPyr.length, newPyr.length) - 1;
        if (maxLvIdx >= 2) {
            var oldMid = oldPyr[1], newMid = newPyr[1];
            var midPicked = pickDiverseTop(l0Cands, 2, newL0.w);
            var midPivot = { x: (oldL0.inkBox.x0 + oldL0.inkBox.x1) / (2 * oldMid.down), y: (oldL0.inkBox.y0 + oldL0.inkBox.y1) / (2 * oldMid.down) };
            l0Cands = midPicked.map(function (c0) {
                var cm = refineCandidate(oldMid, newMid, l0ToLvl(oldMid, newMid, c0), midPivot, 4.5, false, {
                    dxy: [4, 2, 1, 0.5],
                    ds: [0.015, 0.007, 0.003],
                    ddeg: allowSmallRot ? [1.0, 0.4, 0.15] : []
                });
                return lvlToL0(oldMid, newMid, cm);
            });
        } else if (maxLvIdx === 1) {
            var midPivot1 = { x: (oldL0.inkBox.x0 + oldL0.inkBox.x1) / (2 * oldTop.down), y: (oldL0.inkBox.y0 + oldL0.inkBox.y1) / (2 * oldTop.down) };
            var midPicked1 = pickDiverseTop(l0Cands, 2, newL0.w);
            l0Cands = midPicked1.map(function (c0) {
                var cm = refineCandidate(oldTop, newTop, l0ToLvl(oldTop, newTop, c0), midPivot1, 4.5, false, {
                    dxy: [4, 2, 1, 0.5],
                    ds: [0.015, 0.007, 0.003],
                    ddeg: allowSmallRot ? [1.0, 0.4, 0.15] : []
                });
                return lvlToL0(oldTop, newTop, cm);
            });
        }

        // 4. Fine 단계 (Level 0, bilinear DT)
        l0Cands.sort(function (a, b) { return b.score - a.score; });
        var fineInputs = [l0Cands[0]];
        if (l0Cands.length > 1 && l0Cands[1].score >= l0Cands[0].score - 0.1) fineInputs.push(l0Cands[1]);
        var l0Pivot = { x: (oldL0.inkBox.x0 + oldL0.inkBox.x1) / 2, y: (oldL0.inkBox.y0 + oldL0.inkBox.y1) / 2 };
        var fineResults = fineInputs.map(function (c0) {
            return refineCandidate(oldL0, newL0, c0, l0Pivot, 2.8, true, {
                dxy: [2, 1, 0.5, 0.25],
                ds: [0.006, 0.0025, 0.001],
                ddeg: allowSmallRot ? [0.25, 0.1] : []
            });
        });
        fineResults.sort(function (a, b) { return b.score - a.score; });
        var best = fineResults[0];
        if (!best || !(best.score > 0)) return null;

        // 5. 직각(0°/90°/180°/270°) 스냅: 0.45° 이내이고 점수 하락 < 0.015면 깔끔하게 직각 고정
        var degFinal = (best.rad * 180 / Math.PI) % 360;
        if (degFinal > 180) degFinal -= 360;
        if (degFinal < -180) degFinal += 360;
        var snapDeg = Math.round(degFinal / 90) * 90;
        var diffSnap = Math.abs(degFinal - snapDeg);
        if (diffSnap > 1e-6 && diffSnap <= 0.45) {
            var snapRad = snapDeg * Math.PI / 180;
            var csB = Math.cos(best.rad), snB = Math.sin(best.rad);
            var qpx = best.s * (csB * l0Pivot.x - snB * l0Pivot.y) + best.tx;
            var qpy = best.s * (snB * l0Pivot.x + csB * l0Pivot.y) + best.ty;
            var csS = Math.cos(snapRad), snS = Math.sin(snapRad);
            var snappedInit = {
                s: best.s,
                rad: snapRad,
                tx: qpx - best.s * (csS * l0Pivot.x - snS * l0Pivot.y),
                ty: qpy - best.s * (snS * l0Pivot.x + csS * l0Pivot.y)
            };
            var snapped = refineCandidate(oldL0, newL0, snappedInit, l0Pivot, 2.8, true, {
                dxy: [0.5, 0.25],
                ds: [0.0025, 0.001],
                ddeg: []
            });
            if (snapped.score >= best.score - 0.015) best = snapped;
        }

        // 6. working 픽셀 좌표 -> refW x refH 좌표계 변환
        var oRefW = (isNum(oldImg.refW) && oldImg.refW > 0) ? oldImg.refW : oldImg.w;
        var oRefH = (isNum(oldImg.refH) && oldImg.refH > 0) ? oldImg.refH : oldImg.h;
        var nRefW = (isNum(newImg.refW) && newImg.refW > 0) ? newImg.refW : newImg.w;
        var nRefH = (isNum(newImg.refH) && newImg.refH > 0) ? newImg.refH : newImg.h;
        var kxOld = oldImg.w / oRefW, kyOld = oldImg.h / oRefH;
        var kxNew = nRefW / newImg.w, kyNew = nRefH / newImg.h;
        var csF = Math.cos(best.rad), snF = Math.sin(best.rad);
        var wa = best.s * csF, wb = best.s * snF, wc = -best.s * snF, wd = best.s * csF;
        var T = withInfo({
            a: kxNew * wa * kxOld,
            b: kyNew * wb * kxOld,
            c: kxNew * wc * kyOld,
            d: kyNew * wd * kyOld,
            e: kxNew * best.tx,
            f: kyNew * best.ty,
            mode: 2
        });

        var ib = oldL0.inkBox;
        var oldPts = [
            { x: (ib.x0 + (ib.x1 - ib.x0) * 0.25) / kxOld, y: (ib.y0 + (ib.y1 - ib.y0) * 0.25) / kyOld },
            { x: (ib.x0 + (ib.x1 - ib.x0) * 0.75) / kxOld, y: (ib.y0 + (ib.y1 - ib.y0) * 0.75) / kyOld }
        ];
        var newPts = [applyPoint(T, oldPts[0].x, oldPts[0].y), applyPoint(T, oldPts[1].x, oldPts[1].y)];
        var confidence = best.score >= 0.58 ? 'high' : (best.score >= 0.35 ? 'medium' : 'low');
        return {
            T: T,
            score: best.score,
            forwardScore: best.fwd,
            backwardScore: best.bwd,
            confidence: confidence,
            method: 'auto-content',
            oldPts: oldPts,
            newPts: newPts
        };
    }

    var api = {
        findFrameBox: findFrameBox,
        frameCornerPairs: frameCornerPairs,
        autoAlignDrawings: autoAlignDrawings,
        DEFAULT_SNAP_ANGLE_DEG: DEFAULT_SNAP_ANGLE_DEG,
        solveSimilarity: solveSimilarity,
        solveAffine3: solveAffine3,
        solveTransform: solveTransform,
        adjustTransform: adjustTransform,
        applyPoint: applyPoint,
        quarterTurnTransform: quarterTurnTransform,
        rotateDirGlyph: rotateDirGlyph,
        rotateStoredCrop: rotateStoredCrop,
        transformDefect: transformDefect,
        transformNdtItem: transformNdtItem,
        transformDispGroup: transformDispGroup,
        transformStructMember: transformStructMember,
        composeOverlayFit: composeOverlayFit,
        snapshotPositions: snapshotPositions,
        restorePositions: restorePositions,
        hasPosition: hasPosition,
        invertTransform: invertTransform,
        makeAlignEntry: makeAlignEntry,
        planAlignReconcile: planAlignReconcile,
        applyAlignSteps: applyAlignSteps,
        detectAlignReversal: detectAlignReversal,
        tintGhostPixels: tintGhostPixels
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.markingAlign = api; }
})(typeof window !== 'undefined' ? window : globalThis);
