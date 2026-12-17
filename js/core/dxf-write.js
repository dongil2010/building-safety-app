/**
 * 마킹 DXF 쓰기 (2026-11-12) — 순수 모듈(화면·DOM 없음)
 * 벡터 PDF 내보내기와 같은 「그리기 계획」(plans, legendPlan)을 AutoCAD 2018(AC1032) ASCII DXF 글자로 바꾼다.
 * - 쓰는 객체: LINE, LWPOLYLINE, CIRCLE, HATCH, TEXT, SOLID, WIPEOUT(글자 뒤 객체 가리기 — 테두리 숨김)
 * - 한글은 \U+XXXX 로 적어 파일 전체가 ASCII → 어느 캐드에서나 안 깨짐
 * - 좌표: 호출쪽이 toWorld(ix, iy)로 「그림 픽셀 → DXF 좌표(y 위로)」를 준다. unitPerPx = 픽셀 1칸의 DXF 길이.
 */
(function (root) {
    'use strict';

    var LAYERS = [
        { name: 'BSA_PIN_BOX', aci: 1 },
        { name: 'BSA_PIN_TEXT', aci: 1 },
        { name: 'BSA_LEADER', aci: 1 },
        { name: 'BSA_AREA', aci: 1 },
        { name: 'BSA_LEGEND', aci: 8 },
        { name: 'BSA_NDT', aci: 5 },
        { name: 'BSA_REF', aci: 8 },
        { name: 'BSA_DRAWING', aci: 7 },
        { name: 'BSA_TITLE', aci: 7 },
        { name: 'BSA_WIPEOUT', aci: 7 }
    ];
    var FONT_FILE = 'malgun.ttf';
    var TEXT_STYLE = 'BSA_KR';
    var CAP_RATIO = 0.72; // 화면 글꼴 크기(em) → 캐드 글자 높이(대문자 높이)

    // AutoCAD 2018(AC1032) 뼈대 고정 핸들
    var MODEL_SPACE_HANDLE = '17';
    var PLOTSTYLE_NORMAL_HANDLE = '13';
    var MATERIAL_BYLAYER_HANDLE = '20';
    var MATERIAL_GLOBAL_HANDLE = '21';
    var FIRST_DYNAMIC_HANDLE = 0x100;

    /* ---------- 색: 16진수 → 가장 가까운 AutoCAD 색 번호(ACI) ---------- */

    var _aciTable = null;

    function hsvToRgb(h, s, v) {
        var c = v * s;
        var hp = (h % 360) / 60;
        var x = c * (1 - Math.abs((hp % 2) - 1));
        var r = 0, g = 0, b = 0;
        if (hp < 1) { r = c; g = x; } else if (hp < 2) { r = x; g = c; } else if (hp < 3) { g = c; b = x; }
        else if (hp < 4) { g = x; b = c; } else if (hp < 5) { r = x; b = c; } else { r = c; b = x; }
        var m = v - c;
        return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
    }

    /** ACI 표 만들기: 1~9 표준색 + 10~249 색상환(24색 × 10단계) + 250~255 회색 */
    function buildAciTable() {
        if (_aciTable) return _aciTable;
        var t = [
            [1, 255, 0, 0], [2, 255, 255, 0], [3, 0, 255, 0], [4, 0, 255, 255],
            [5, 0, 0, 255], [6, 255, 0, 255], [7, 255, 255, 255], [8, 128, 128, 128], [9, 192, 192, 192]
        ];
        var sat = [1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5];
        var val = [1, 1, 0.65, 0.65, 0.5, 0.5, 0.3, 0.3, 0.15, 0.15];
        for (var i = 10; i <= 249; i++) {
            var g = Math.floor((i - 10) / 10);
            var k = (i - 10) % 10;
            var c = hsvToRgb(g * 15, sat[k], val[k]);
            t.push([i, c[0], c[1], c[2]]);
        }
        [51, 91, 132, 173, 214, 255].forEach(function (gv, j) { t.push([250 + j, gv, gv, gv]); });
        _aciTable = t;
        return t;
    }

    function parseHex(hex) {
        var s = String(hex == null ? '' : hex).trim().replace(/^#/, '');
        if (s.length === 3) s = s.split('').map(function (c) { return c + c; }).join('');
        if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
        var n = parseInt(s, 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    /** 가장 가까운 ACI (1~255). 읽을 수 없는 색은 7. 0·256은 절대 안 돌려준다 */
    function hexToAci(hex) {
        var rgb = parseHex(hex);
        if (!rgb) return 7;
        if (rgb[0] < 20 && rgb[1] < 20 && rgb[2] < 20) return 7; // 검정은 캐드 기본색(7)
        var table = buildAciTable();
        var best = 7, bestD = Infinity;
        for (var i = 0; i < table.length; i++) {
            var e = table[i];
            var dr = rgb[0] - e[1], dg = rgb[1] - e[2], db = rgb[2] - e[3];
            // 사람 눈에 가깝게 초록에 가중치를 조금 더
            var d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
            if (d < bestD) { bestD = d; best = e[0]; }
        }
        return best;
    }

    /* ---------- 글자·숫자 ---------- */

    /** ASCII 이외는 \U+XXXX 로. 서로게이트 쌍(이모지 등)은 ? 로 */
    function encodeText(s) {
        var str = String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ');
        var out = '';
        // 2026-12-02 C-2: 250자 한도는 글자 단위로 — 예전엔 다 만든 뒤 잘라서 한글 \U+XXXX(7자)가 중간에 잘려 깨졌다
        for (var i = 0; i < str.length; i++) {
            var cc = str.charCodeAt(i);
            var piece;
            if (cc >= 0xD800 && cc <= 0xDFFF) { // 서로게이트
                if (cc <= 0xDBFF) i++;
                piece = '?';
            } else if (cc < 32 || cc === 127) {
                piece = ' ';
            } else if (cc > 126) {
                piece = '\\U+' + ('0000' + cc.toString(16).toUpperCase()).slice(-4);
            } else {
                piece = str.charAt(i);
            }
            if (out.length + piece.length > 250) break;
            out += piece;
        }
        return out;
    }

    function num(n) {
        var v = Number(n);
        if (!isFinite(v)) return null;
        var s = v.toFixed(6);
        if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
        if (s === '-0' || s === '') s = '0';
        return s;
    }

    function finite() {
        for (var i = 0; i < arguments.length; i++) if (!isFinite(Number(arguments[i])) || arguments[i] === null || arguments[i] === '') return false;
        return true;
    }

    /* ---------- 작은 도형 도우미 ---------- */

    function ellipsePoly(cx, cy, rx, ry, angleDeg, segments) {
        var n = Math.max(16, segments || 48);
        var rad = ((Number(angleDeg) || 0) * Math.PI) / 180;
        var c = Math.cos(rad), s = Math.sin(rad);
        var pts = [];
        for (var i = 0; i < n; i++) {
            var t = (i / n) * Math.PI * 2;
            var lx = Math.cos(t) * rx, ly = Math.sin(t) * ry;
            pts.push({ x: cx + lx * c - ly * s, y: cy + lx * s + ly * c });
        }
        return pts;
    }

    /** 영역 마킹 바깥선(그림 픽셀) — pdf-vector-bridge 의 areaOutlineImgPoints 와 같은 규칙 */
    function areaOutlinePoints(area) {
        var shape = area.shape === 'ellipse' || area.shape === 'polygon' || area.shape === 'polyline' ? area.shape : 'rect';
        var ix1 = Math.min(area.x1, area.x2), iy1 = Math.min(area.y1, area.y2);
        var ix2 = Math.max(area.x1, area.x2), iy2 = Math.max(area.y1, area.y2);
        var cx = (ix1 + ix2) / 2, cy = (iy1 + iy2) / 2;
        var hw = (ix2 - ix1) / 2, hh = (iy2 - iy1) / 2;
        var ang = Number(area.angle) || 0;
        if (shape === 'ellipse') return ellipsePoly(cx, cy, Math.max(hw, 0.5), Math.max(hh, 0.5), ang, 56);
        if (Array.isArray(area.points) && area.points.length >= (shape === 'polyline' ? 2 : 3)) {
            return area.points.map(function (p) { return { x: Number(p.x), y: Number(p.y) }; });
        }
        var rad = (ang * Math.PI) / 180;
        var c = Math.cos(rad), s = Math.sin(rad);
        return [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }].map(function (p) {
            return { x: cx + p.x * c - p.y * s, y: cy + p.x * s + p.y * c };
        });
    }

    /** 선분을 사각형 안으로 자르기(Liang-Barsky). 밖이면 null */
    function clipLineToRect(x1, y1, x2, y2, minX, minY, maxX, maxY) {
        var dx = x2 - x1, dy = y2 - y1;
        var t0 = 0, t1 = 1;
        var p = [-dx, dx, -dy, dy];
        var q = [x1 - minX, maxX - x1, y1 - minY, maxY - y1];
        for (var i = 0; i < 4; i++) {
            if (p[i] === 0) { if (q[i] < 0) return null; continue; }
            var r = q[i] / p[i];
            if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
            else { if (r < t0) return null; if (r < t1) t1 = r; }
        }
        return { x1: x1 + t0 * dx, y1: y1 + t0 * dy, x2: x1 + t1 * dx, y2: y1 + t1 * dy };
    }

    /** 선분을 닫힌 다각형 안쪽 조각들로 자르기(짝홀 규칙). 오목 다각형도 여러 조각으로 나옴 */
    function clipLineToPolygon(x1, y1, x2, y2, poly) {
        var dx = x2 - x1, dy = y2 - y1;
        var ts = [];
        var n = poly.length;
        for (var i = 0; i < n; i++) {
            var a = poly[i], b = poly[(i + 1) % n];
            // 2026-12-13 [B37] 변의 두 끝이 빗금선의 반대편에 있을 때만 교점으로 센다(직선 부호 기준 반열린 규칙).
            //   예전 u ∈ [0,1) 규칙은 빗금선이 볼록 꼭짓점을 스치면 교점이 1개(홀수)만 잡혀 그 줄의 안팎 짝이 뒤집혔다.
            //   부호 규칙이면 꼭짓점에서 만나는 두 변이 같은 쪽일 때 0개, 건너갈 때 정확히 1개라 늘 짝수다.
            var sA = dx * (a.y - y1) - dy * (a.x - x1);
            var sB = dx * (b.y - y1) - dy * (b.x - x1);
            if ((sA < 0) === (sB < 0)) continue;
            var ex = b.x - a.x, ey = b.y - a.y;
            var den = dx * ey - dy * ex;
            if (Math.abs(den) < 1e-12) continue; // 평행(부호가 갈리면 생기지 않지만 안전하게)
            var wx = a.x - x1, wy = a.y - y1;
            var t = (wx * ey - wy * ex) / den;
            ts.push(t);
        }
        ts.sort(function (p, q) { return p - q; });
        var out = [];
        for (var k = 0; k + 1 < ts.length; k += 2) {
            var t0 = Math.max(0, ts[k]), t1 = Math.min(1, ts[k + 1]);
            if (t1 - t0 <= 1e-9) continue;
            out.push({ x1: x1 + t0 * dx, y1: y1 + t0 * dy, x2: x1 + t1 * dx, y2: y1 + t1 * dy });
        }
        return out;
    }

    /* ---------- 본체 ---------- */

    function newSink() {
        return {
            ents: [],
            ext: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
            nextHandle: FIRST_DYNAMIC_HANDLE,
            hasWipeout: false
        };
    }

    /** 한 장(층·항목)의 엔티티를 sink 에 쓴다. dx·dy = 그 장 전체를 옮길 거리(여러 장 나란히). 반환: unitPerPx */
    function emitSheetInto(sink, opts, dx, dy) {
        opts = opts || {};
        dx = Number(dx) || 0;
        dy = Number(dy) || 0;
        var plans = Array.isArray(opts.plans) ? opts.plans.filter(Boolean) : [];
        var legendPlan = opts.legendPlan || null;
        var refSegments = Array.isArray(opts.refSegments) ? opts.refSegments : [];
        var toWorldFn = typeof opts.toWorld === 'function' ? opts.toWorld : function (x, y) { return { x: x, y: -y }; };
        var upp = Number(opts.unitPerPx);
        if (!(upp > 0) || !isFinite(upp)) upp = 1;
        // 2026-12-17 도면을 돌려 저장한 층(meta.rot): toWorld가 원래 캐드 좌표로 되돌리므로 글자도 그만큼 돌린다(반시계 +)
        var textRot = Number(opts.textRot) || 0;

        var ents = sink.ents; // 엔티티 줄(문자열 배열)
        var ext = sink.ext;

        function allocHandle() {
            var h = sink.nextHandle.toString(16).toUpperCase();
            sink.nextHandle += 1;
            return h;
        }

        function grow(x, y) {
            if (x < ext.minX) ext.minX = x;
            if (x > ext.maxX) ext.maxX = x;
            if (y < ext.minY) ext.minY = y;
            if (y > ext.maxY) ext.maxY = y;
        }

        function W(ix, iy) {
            if (!finite(ix, iy)) return null;
            var w = toWorldFn(Number(ix), Number(iy));
            if (!w || !finite(w.x, w.y)) return null;
            return { x: Number(w.x) + dx, y: Number(w.y) + dy };
        }

        function g(code, value) { ents.push(String(code)); ents.push(String(value)); }

        function head(type, layer, aci, ltype, subclass) {
            g(0, type);
            g(5, allocHandle());
            g(330, MODEL_SPACE_HANDLE);
            g(100, 'AcDbEntity');
            g(8, layer);
            if (ltype) g(6, ltype);
            if (aci) g(62, aci);
            if (curLweight > 0) g(370, curLweight); // 원본 도면 선의 선 가중치(1/100mm) — 2026-12-02
            if (subclass) g(100, subclass);
        }
        var curLweight = 0;

        function pt(code0, p) { // 10/20/30 형태
            g(code0, num(p.x)); g(code0 + 10, num(p.y)); g(code0 + 20, '0');
            grow(p.x, p.y);
        }

        function addLine(layer, aci, a, b, ltype) {
            if (!a || !b) return;
            head('LINE', layer, aci, ltype, 'AcDbLine');
            pt(10, a); pt(11, b);
        }

        function addPoly(layer, aci, pts, closed, ltype) {
            if (!pts || pts.length < 2) return;
            for (var i = 0; i < pts.length; i++) if (!pts[i]) return;
            head('LWPOLYLINE', layer, aci, ltype, 'AcDbPolyline');
            g(90, pts.length);
            g(70, closed ? 1 : 0);
            pts.forEach(function (p) {
                g(10, num(p.x)); g(20, num(p.y));
                grow(p.x, p.y);
            });
        }

        function addCircle(layer, aci, c, r) {
            if (!c || !(r > 0)) return;
            head('CIRCLE', layer, aci, null, 'AcDbCircle');
            pt(10, c);
            g(40, num(r));
            grow(c.x - r, c.y - r); grow(c.x + r, c.y + r);
        }

        function addTriangle(layer, aci, a, b, c) {
            if (!a || !b || !c) return;
            head('SOLID', layer, aci, null, 'AcDbTrace');
            pt(10, a); pt(11, b); pt(12, c); pt(13, c);
        }

        function addSolidQuad(layer, aci, a, b, c, d) {
            if (!a || !b || !c || !d) return;
            head('SOLID', layer, aci, null, 'AcDbTrace');
            pt(10, a); pt(11, b); pt(12, d); pt(13, c);
        }

        /**
         * 객체 가리기(WIPEOUT) — 마킹·범례·비파괴 글자 뒤 도면 선을 가린다(2026-12-02 사용자 요청).
         * pts = 캐드 좌표 다각형(3점 이상). 그리기 순서대로 덮으므로 가릴 글자·틀보다 먼저 쓴다.
         * 테두리는 WIPEOUTVARIABLES(70=0)로 숨긴다 — assembleDxf 가 OBJECTS 에 넣는다.
         */
        function addWipeout(pts) {
            if (!pts || pts.length < 3) return;
            var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (var i = 0; i < pts.length; i++) {
                var q = pts[i];
                if (!q || !finite(q.x, q.y)) return;
                if (q.x < minX) minX = q.x; if (q.x > maxX) maxX = q.x;
                if (q.y < minY) minY = q.y; if (q.y > maxY) maxY = q.y;
            }
            var sx = maxX - minX, sy = maxY - minY;
            if (!(sx > 0) || !(sy > 0) || !isFinite(sx) || !isFinite(sy)) return;
            sink.hasWipeout = true;
            // 가리기 단위는 정사각(가로·세로 벡터 길이 같음)이어야 한다 — 폭×높이로 쓰면 AutoCAD 스트레치·이동 때
            // 세로로는 (높이/폭)² 만큼만 따라온다(2026-12-07 실제 AutoCAD 2021 확인).
            var side = Math.max(sx, sy), cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
            head('WIPEOUT', 'BSA_WIPEOUT', 0, null, 'AcDbWipeout');
            g(90, 0);
            pt(10, { x: cx - side / 2, y: cy - side / 2 });
            g(11, num(side)); g(21, '0'); g(31, '0');
            g(12, '0'); g(22, num(side)); g(32, '0');
            g(13, '1'); g(23, '1');
            g(340, '0');
            g(70, 7);
            g(280, 1);
            g(281, 50); g(282, 50); g(283, 0);
            g(290, 0);
            g(360, '0');
            g(71, 2);
            // 경계 점: 그림 단위 공간(가운데 0, -0.5~0.5, v 는 아래로 +) — 닫힌 다각형이라 첫 점을 끝에 한 번 더
            g(91, pts.length + 1);
            pts.concat([pts[0]]).forEach(function (p) {
                g(14, num((p.x - cx) / side));
                g(24, num((cy - p.y) / side));
            });
            grow(maxX, maxY);
        }

        /** 글자(기준점 c, 높이 h, 폭 w, 각 angDeg, 가로 맞춤 ha 0 왼·1 가운데·2 오른, 세로 va 0 기준선·2 가운데) 뒤 가리개 */
        function addTextWipeout(c, h, w, angDeg, ha, va) {
            if (!c || !(h > 0) || !(w > 0)) return;
            var pad = h * 0.3;
            var x0 = ha === 1 ? -w / 2 : (ha === 2 ? -w : 0);
            // 한글 글자 높이는 대문자 높이보다 크다 — 위 1.25h, 아래 0.3h(기준선 아래 획)
            var y0 = va === 2 ? -h * 0.7 : -h * 0.3, y1 = va === 2 ? h * 0.75 : h * 1.25;
            var a = (Number(angDeg) || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
            addWipeout([[x0 - pad, y0 - pad], [x0 + w + pad, y0 - pad], [x0 + w + pad, y1 + pad], [x0 - pad, y1 + pad]].map(function (v) {
                return { x: c.x + v[0] * ca - v[1] * sa, y: c.y + v[0] * sa + v[1] * ca };
            }));
        }

        /**
         * 채운 원(원 + 연관 SOLID 해치) — AutoCAD 2018(AC1032) 기준 원 경계와 솔리드 해치 채움을 짝으로 넣는다.
         */
        function addDisk(layer, aci, c, r) {
            if (!c || !(r > 0)) return;
            var cx = num(c.x), cy = num(c.y), rr = num(r);
            if (cx === null || cy === null || rr === null) return;
            var circleH = allocHandle();
            var hatchH = allocHandle();

            g(0, 'CIRCLE');
            g(5, circleH);
            g(102, '{ACAD_REACTORS');
            g(330, hatchH);
            g(102, '}');
            g(330, MODEL_SPACE_HANDLE);
            g(100, 'AcDbEntity');
            g(8, layer);
            if (aci) g(62, aci);
            g(100, 'AcDbCircle');
            g(10, cx); g(20, cy); g(30, '0');
            g(40, rr);

            g(0, 'HATCH');
            g(5, hatchH);
            g(330, MODEL_SPACE_HANDLE);
            g(100, 'AcDbEntity');
            g(8, layer);
            if (aci) g(62, aci);
            g(100, 'AcDbHatch');
            g(10, '0'); g(20, '0'); g(30, '0');
            g(210, '0'); g(220, '0'); g(230, '1');
            g(2, 'SOLID');
            g(70, 1);
            g(71, 1);
            g(91, 1);
            g(92, 1);
            g(93, 1);
            g(72, 2);
            g(10, cx); g(20, cy);
            g(40, rr);
            g(50, '0'); g(51, '360');
            g(73, 1);
            g(97, 1);
            g(330, circleH);
            g(75, 0);
            g(76, 1);
            g(98, 1);
            g(10, cx); g(20, cy);

            grow(c.x - r, c.y - r); grow(c.x + r, c.y + r);
        }

        /** 글자 폭 어림(캐드 글자 높이 h 기준, 맑은 고딕): 한글·한자 1.3h, 영문·숫자 0.78h, 좁은 글자 0.4h */
        function estTextWidth(text, h) {
            var str = String(text == null ? '' : text), w = 0;
            for (var i = 0; i < str.length; i++) {
                var cc = str.charCodeAt(i);
                if (cc > 0x2E7F) w += 1.3;
                else if (cc === 32 || cc === 46 || cc === 44 || cc === 58 || cc === 73 || cc === 105 || cc === 108 || cc === 49 || cc === 39) w += 0.42;
                else if (cc > 126) w += 1.0;
                else w += 0.78;
            }
            return w * h;
        }

        /**
         * 가운데 맞춤 글자 (72=1 가운데, 73=2 가운데줄 → 위치는 11/21 점).
         * emSize = 화면 글꼴 크기(em). 캐드 글자 높이는 대문자 높이라 0.72배로 적는다(그대로 쓰면 1.4배 크게 나와 박스를 넘쳤다).
         * maxW = 들어가야 하는 칸 폭 — 어림 폭이 넘치면 글자 폭 비율(41)을 줄인다.
         */
        function addText(layer, aci, text, c, emSize, maxW) {
            if (!c) return;
            var s = encodeText(text);
            if (!s) return;
            var h = Number(emSize) * CAP_RATIO;
            if (!(h > 0) || !isFinite(h)) return;
            var wf = 1;
            if (maxW > 0 && isFinite(maxW)) {
                var est = estTextWidth(text, h);
                var room = maxW * 0.9;
                if (est > room) {
                    wf = room / est;
                    if (wf < 0.6) { h = h * (wf / 0.6); wf = 0.6; } // 너무 납작해지면 높이도 줄인다
                }
            }
            head('TEXT', layer, aci, null, 'AcDbText');
            pt(10, c);
            g(40, num(h));
            g(1, s);
            if (wf < 0.999) g(41, num(wf));
            if (textRot) g(50, num(textRot));
            g(7, TEXT_STYLE);
            g(72, 1);
            pt(11, c);
            g(100, 'AcDbText');
            g(73, 2);
        }

        /* ----- 원본 도면(DXF로 올린 층) — 선·글자를 BSA_DRAWING 레이어에 같이 넣는다(2026-11-12) -----
         * 마킹만 든 파일은 캐드에서 열면 빈 화면처럼 보였다. 도면까지 넣어 파일 하나로 결함위치도가 되게 한다.
         * drawing = { model(js/core/dxf-view.js 모델, PDF 점 좌표), toWorld(px, py) → {x,y}, unitPerPt } */
        var drawing = opts.drawing;
        if (drawing && drawing.model && typeof drawing.toWorld === 'function') {
            var dm = drawing.model, dW0 = drawing.toWorld;
            var dW = function (px, py) {
                var w0 = dW0(px, py);
                return w0 ? { x: w0.x + dx, y: w0.y + dy } : w0;
            };
            var upt = Number(drawing.unitPerPt);
            if (!(upt > 0) || !isFinite(upt)) upt = 1;
            var DL = 'BSA_DRAWING';
            var dLwt = dm.lwt || null;
            // AutoCAD 선 가중치는 정해진 값만 쓴다 — 가장 가까운 값으로
            var LW_STD = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
            var stdLw = function (v) {
                var best = 0;
                for (var li = 0; li < LW_STD.length; li++) if (Math.abs(LW_STD[li] - v) < Math.abs(best - v)) best = LW_STD[li];
                return best;
            };
            for (var di = 0; di < dm.n; di++) {
                var dc = dm.count[di], ds = dm.start[di] * 2;
                if (dc < 2) continue;
                curLweight = dLwt && dLwt[di] > 25 && !(dm.flags[di] & 2) ? stdLw(dLwt[di]) : 0;
                var dclosed = !!(dm.flags[di] & 1) || !!(dm.flags[di] & 2);
                if (dc === 2 && !dclosed) {
                    var la = dW(dm.coords[ds], dm.coords[ds + 1]), lb = dW(dm.coords[ds + 2], dm.coords[ds + 3]);
                    if (!la || !lb || !finite(la.x, la.y, lb.x, lb.y)) continue;
                    addLine(DL, 0, la, lb);
                    continue;
                }
                var dpts = [];
                for (var dq = 0; dq < dc; dq++) {
                    var dv = dW(dm.coords[ds + dq * 2], dm.coords[ds + dq * 2 + 1]);
                    if (dv && finite(dv.x, dv.y)) dpts.push(dv);
                }
                if (dpts.length >= 2) addPoly(DL, 0, dpts, dclosed);
            }
            curLweight = 0;
            (dm.texts || []).forEach(function (t) {
                var tp = dW(t[0], t[1]);
                var th = Number(t[2]) * upt;
                var ts = encodeText(t[6]);
                if (!tp || !finite(tp.x, tp.y) || !(th > 0) || !ts) return;
                var ha = t[4] === 1 || t[4] === 2 ? t[4] : 0;
                var va = t[5] >= 1 && t[5] <= 3 ? t[5] : 0;
                head('TEXT', DL, 0, null, 'AcDbText');
                pt(10, tp);
                g(40, num(th));
                g(1, ts);
                var tang = (((Number(t[3]) || 0) + textRot) % 360 + 360) % 360;
                if (tang) g(50, num(tang));
                g(7, TEXT_STYLE);
                if (ha) g(72, ha);
                if (ha || va) pt(11, tp);
                g(100, 'AcDbText');
                if (va) g(73, va);
            });
        }

        /* ----- 참고선(원본 도면 선) ----- */
        refSegments.forEach(function (s) {
            if (!s) return;
            var a = W(s.x1 != null ? s.x1 : s[0], s.y1 != null ? s.y1 : s[1]);
            var b = W(s.x2 != null ? s.x2 : s[2], s.y2 != null ? s.y2 : s[3]);
            addLine('BSA_REF', 8, a, b);
        });

        /* ----- 영역 마킹 한 개 ----- */
        function addArea(area, aci) {
            if (!area) return;
            var isLine = area.shape === 'polyline';
            var outline = areaOutlinePoints(area);
            if (outline.length < (isLine ? 2 : 3)) return;
            var fillStyle = area.fillStyle === 'hatch' || area.fillStyle === 'none' ? area.fillStyle : 'solid';
            var dashed = area.borderStyle === 'dashed';

            // 빗금: 45도 선을 영역 바깥선(다각형) 안쪽으로만 자름 — 사각형으로만 자르면 오목한 다각형 밖으로 삐져나옴.
            // 솔리드 채우기는 바깥선만
            if (!isLine && fillStyle === 'hatch') {
                var clipPoly = outline.filter(function (p) { return finite(p.x, p.y); });
                var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                outline.forEach(function (p) {
                    if (!finite(p.x, p.y)) return;
                    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
                    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
                });
                var rw = maxX - minX, rh = maxY - minY;
                if (isFinite(rw) && isFinite(rh) && rw >= 0 && rh >= 0) {
                    var step = 9;
                    while ((rw + 2 * rh) / step > 1500) step *= 2; // 선이 너무 많아지지 않게
                    for (var i = -rh; i <= rw + rh; i += step) {
                        var segs = clipPoly.length >= 3
                            ? clipLineToPolygon(minX + i, minY, minX + i + rh, maxY, clipPoly)
                            : [clipLineToRect(minX + i, minY, minX + i + rh, maxY, minX, minY, maxX, maxY)];
                        segs.forEach(function (seg) {
                            if (seg) addLine('BSA_AREA', aci, W(seg.x1, seg.y1), W(seg.x2, seg.y2));
                        });
                    }
                }
            }

            addPoly('BSA_AREA', aci, outline.map(function (p) { return W(p.x, p.y); }), !isLine, dashed ? 'DASHED' : null);

            // 손그림(자유 선·사각형·타원)
            (Array.isArray(area.drawings) ? area.drawings : []).forEach(function (st) {
                var pts = (st && st.points) || [];
                if (pts.length < 1) return;
                var type = st.type || 'path';
                if ((type === 'rect' || type === 'ellipse') && pts.length >= 2) {
                    var x1 = Math.min(pts[0].x, pts[1].x), y1 = Math.min(pts[0].y, pts[1].y);
                    var x2 = Math.max(pts[0].x, pts[1].x), y2 = Math.max(pts[0].y, pts[1].y);
                    var poly = type === 'rect'
                        ? [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }]
                        : ellipsePoly((x1 + x2) / 2, (y1 + y2) / 2, Math.max((x2 - x1) / 2, 0.5), Math.max((y2 - y1) / 2, 0.5), 0, 40);
                    addPoly('BSA_AREA', aci, poly.map(function (p) { return W(p.x, p.y); }), true);
                } else {
                    var wp = pts.map(function (p) { return W(p.x, p.y); });
                    addPoly('BSA_AREA', aci, wp, type === 'polygon' && wp.length >= 3);
                }
            });
        }

        /* ----- 핀 박스·지시선 ----- */
        plans.forEach(function (p) {
            var aci = hexToAci(p.color);
            var fontH = Math.max(0.1, Number(p.fontSize) || 12) * upp;

            var areaList = (Array.isArray(p.areas) && p.areas.length) ? p.areas : (p.area ? [p.area] : []);
            areaList.forEach(function (a) { addArea(a, aci); });

            (p.leaders || []).forEach(function (L) {
                if (!L) return;
                var route = (L.route || []).map(function (q) { return W(q.x, q.y); });
                addPoly('BSA_LEADER', aci, route, false);
                if (L.skipArrowHead) return;
                var tip = W(L.tipX, L.tipY);
                if (!tip) return;
                var headLenPx = Number(L.headLen) || 11;
                if (L.useCircleTip) {
                    addDisk('BSA_LEADER', aci, tip, Math.max(0.6 * upp, 4.5 * upp * (headLenPx / 11)));
                    return;
                }
                var stemEnd = route.length && route[route.length - 1] ? route[route.length - 1] : tip;
                var ang = Math.atan2(tip.y - stemEnd.y, tip.x - stemEnd.x);
                if (!isFinite(ang) || (Math.abs(tip.x - stemEnd.x) < 1e-9 && Math.abs(tip.y - stemEnd.y) < 1e-9)) {
                    var d = W(Number(L.tipX) + (L.ux || 1), Number(L.tipY) + (L.uy || 0));
                    ang = d ? Math.atan2(d.y - tip.y, d.x - tip.x) : 0;
                }
                var hl = Math.max(2.5 * upp, headLenPx * upp);
                addTriangle('BSA_LEADER', aci, tip,
                    { x: tip.x - hl * Math.cos(ang - Math.PI / 6), y: tip.y - hl * Math.sin(ang - Math.PI / 6) },
                    { x: tip.x - hl * Math.cos(ang + Math.PI / 6), y: tip.y - hl * Math.sin(ang + Math.PI / 6) });
            });

            if (!finite(p.boxX, p.boxY, p.boxW, p.boxH)) return;
            var bx = Number(p.boxX), by = Number(p.boxY), bw = Number(p.boxW), bh = Number(p.boxH);
            var l = bx - bw / 2, r = bx + bw / 2, t = by - bh / 2, b = by + bh / 2;
            addWipeout([W(l, t), W(r, t), W(r, b), W(l, b)]); // 박스 안 도면 선 가리기
            addPoly('BSA_PIN_BOX', aci, [W(l, t), W(r, t), W(r, b), W(l, b)], true);
            var textAci = p.fill ? 7 : aci;
            if (p.typeCallout && p.typeLabel) {
                var c1 = p.col1W != null ? Number(p.col1W) : bw * 0.28;
                addLine('BSA_PIN_BOX', aci, W(l + c1, t), W(l + c1, b));
                addText('BSA_PIN_TEXT', textAci, String(p.label || 'NO.01'), W(l + c1 / 2, by), fontH, c1 * upp);
                addText('BSA_PIN_TEXT', textAci, String(p.typeLabel), W(l + c1 + (bw - c1) / 2, by), fontH, (bw - c1) * upp);
            } else {
                addText('BSA_PIN_TEXT', textAci, String(p.label || 'NO.01'), W(bx, by), fontH, bw * upp);
            }
        });

        /* ----- 비파괴 마킹(벡터 기록 캔버스 ops, 그림 픽셀 좌표) — 2026-11-19 「비파괴도 dxf 출력」 -----
         * js/core/vector-canvas.js 가 화면 그리기 코드를 그대로 돌려 받은 도형. 흰색(글자 테두리·흰 바탕)은 캐드에서 쓸모가 없어 뺀다. */
        (Array.isArray(opts.vectorOps) ? opts.vectorOps : []).forEach(function (op) {
            if (!op) return;
            var NL = 'BSA_NDT';
            var isWhite = function (c) { return /^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/i.test(String(c || '')); };
            if (op.t === 'path') {
                (op.subs || []).forEach(function (s) {
                    var n = Math.floor((s.pts || []).length / 2);
                    if (n < 2) return;
                    var pts = [];
                    for (var i = 0; i < n; i++) pts.push({ x: s.pts[i * 2], y: s.pts[i * 2 + 1] });
                    if (op.stroke && !isWhite(op.stroke.color) && op.stroke.alpha > 0.05) {
                        addPoly(NL, hexToAci(op.stroke.color), pts.map(function (p) { return W(p.x, p.y); }), !!s.closed,
                            op.stroke.dash && op.stroke.dash.length ? 'DASHED' : null);
                    }
                    if (!op.stroke && op.fill && !isWhite(op.fill.color) && op.fill.alpha > 0.05) {
                        var aci = hexToAci(op.fill.color);
                        // 마지막 점이 첫 점과 같으면 뺀다
                        if (n > 3 && Math.abs(pts[n - 1].x - pts[0].x) < 1e-6 && Math.abs(pts[n - 1].y - pts[0].y) < 1e-6) { pts.pop(); n--; }
                        if (n === 3) { addTriangle(NL, aci, W(pts[0].x, pts[0].y), W(pts[1].x, pts[1].y), W(pts[2].x, pts[2].y)); return; }
                        if (n === 4) { // SOLID 꼭짓점 순서 1·2·4·3
                            addSolidQuad(NL, aci, W(pts[0].x, pts[0].y), W(pts[1].x, pts[1].y), W(pts[2].x, pts[2].y), W(pts[3].x, pts[3].y));
                            return;
                        }
                        // 둥근 점(원) → 채운 원
                        var cx = 0, cy = 0;
                        pts.forEach(function (p) { cx += p.x; cy += p.y; });
                        cx /= n; cy /= n;
                        var rs = pts.map(function (p) { return Math.hypot(p.x - cx, p.y - cy); });
                        var rm = rs.reduce(function (x, y) { return x + y; }, 0) / n;
                        if (n >= 10 && rm > 0 && rs.every(function (r) { return Math.abs(r - rm) <= rm * 0.08; })) {
                            addDisk(NL, aci, W(cx, cy), rm * upp);
                            return;
                        }
                        addPoly(NL, aci, pts.map(function (p) { return W(p.x, p.y); }), true);
                    }
                });
            } else if (op.t === 'text') {
                var col = op.fill ? op.fill.color : (op.stroke && op.stroke.color);
                if (!op.fill || isWhite(col) || !(op.fill.alpha > 0.05)) return; // 테두리 글자(흰 후광)는 뺀다
                var tp = W(op.x, op.y);
                var ts = encodeText(op.str);
                var th = Number(op.size) * CAP_RATIO * upp;
                if (!tp || !ts || !(th > 0) || !isFinite(th)) return;
                // 그림 좌표는 아래로 +y — 화면 각 a 는 캐드에서 -a
                var dirPt = W(op.x + Math.cos(op.angle * Math.PI / 180), op.y + Math.sin(op.angle * Math.PI / 180));
                var ang = dirPt ? Math.atan2(dirPt.y - tp.y, dirPt.x - tp.x) * 180 / Math.PI : 0;
                var ha = op.anchor === 'middle' ? 1 : (op.anchor === 'end' ? 2 : 0);
                addTextWipeout(tp, th, estTextWidth(op.str, th), ang, ha, 0);
                head('TEXT', NL, hexToAci(col), null, 'AcDbText');
                pt(10, tp);
                g(40, num(th));
                g(1, ts);
                if (Math.abs(ang) > 0.01) g(50, num(ang));
                g(7, TEXT_STYLE);
                if (ha) { g(72, ha); pt(11, tp); }
                g(100, 'AcDbText');
            }
        });

        /* ----- 범례 표 ----- */
        if (legendPlan && legendPlan.items && legendPlan.items.length && finite(legendPlan.boxX, legendPlan.boxY, legendPlan.boxW, legendPlan.boxH)) {
            var lx = Number(legendPlan.boxX), ly = Number(legendPlan.boxY);
            var lw = Number(legendPlan.boxW), lh = Number(legendPlan.boxH);
            var col1W = Number(legendPlan.col1W) || lw * 0.4;
            var col2W = Number(legendPlan.col2W) || (lw - col1W);
            var headerH = Number(legendPlan.headerRowH) || 0;
            var rowH = Number(legendPlan.rowH) || 0;
            var grayAci = 7; // 범례 테두리·칸: 흰색(캐드 검정 바탕에서 잘 보이게, 출력 시 검정) — 2026-11-17 사용자 요청
            var headerAci = 7; // 「구분·내 용」 머리글도 흰색
            var legFont = Math.max(4, Number(legendPlan.fontSize) || 12) * upp;

            addWipeout([W(lx, ly), W(lx + lw, ly), W(lx + lw, ly + lh), W(lx, ly + lh)]); // 범례 표 뒤 도면 선 가리기
            addPoly('BSA_LEGEND', grayAci, [W(lx, ly), W(lx + lw, ly), W(lx + lw, ly + lh), W(lx, ly + lh)], true);
            addLine('BSA_LEGEND', grayAci, W(lx + col1W, ly), W(lx + col1W, ly + lh));
            addLine('BSA_LEGEND', grayAci, W(lx, ly + headerH), W(lx + lw, ly + headerH));
            for (var i = 1; i < legendPlan.items.length; i++) {
                var yy = ly + headerH + i * rowH;
                addLine('BSA_LEGEND', grayAci, W(lx, yy), W(lx + lw, yy));
            }
            addText('BSA_LEGEND', headerAci, '구분', W(lx + col1W / 2, ly + headerH / 2), legFont, col1W * upp);
            addText('BSA_LEGEND', headerAci, '내 용', W(lx + col1W + col2W / 2, ly + headerH / 2), legFont, col2W * upp);
            legendPlan.items.forEach(function (item, k) {
                var cy = ly + headerH + k * rowH + rowH / 2;
                var ia = hexToAci(item.color);
                addText('BSA_LEGEND', ia, item.colorName, W(lx + col1W / 2, cy), legFont, col1W * upp);
                addText('BSA_LEGEND', ia, item.label, W(lx + col1W + col2W / 2, cy), legFont, col2W * upp);
            });
        }

        /* ----- 장 제목(여러 장 나란히일 때) ----- */
        if (opts.sheetTitle && opts.sheetTitleAt && finite(opts.sheetTitleAt.x, opts.sheetTitleAt.y, opts.sheetTitleH)) {
            var stS = encodeText(opts.sheetTitle);
            if (stS && opts.sheetTitleH > 0) {
                head('TEXT', 'BSA_TITLE', 7, null, 'AcDbText');
                pt(10, { x: opts.sheetTitleAt.x, y: opts.sheetTitleAt.y });
                g(40, num(opts.sheetTitleH));
                g(1, stS);
                g(7, TEXT_STYLE);
                g(100, 'AcDbText');
            }
        }
        return upp;
    }

    /** 엔티티를 AutoCAD 2018(AC1032) DXF 파일 글자로 조립 */
    function assembleDxf(sink, upp) {
        var ents = sink.ents;
        var ext = sink.ext;
        if (!(upp > 0) || !isFinite(upp)) upp = 1;
        var hasGeom = isFinite(ext.minX);
        var eMin = hasGeom ? { x: ext.minX, y: ext.minY } : { x: 0, y: 0 };
        var eMax = hasGeom ? { x: ext.maxX, y: ext.maxY } : { x: 1, y: 1 };

        var nextHandle = sink.nextHandle || FIRST_DYNAMIC_HANDLE;
        var layerHandles = LAYERS.map(function () {
            var h = nextHandle.toString(16).toUpperCase();
            nextHandle += 1;
            return h;
        });
        var wipeVarsHandle = null, varDictHandle = null, wipeFrameHandle = null;
        if (sink.hasWipeout) {
            wipeVarsHandle = nextHandle.toString(16).toUpperCase(); nextHandle += 1;
            varDictHandle = nextHandle.toString(16).toUpperCase(); nextHandle += 1;
            wipeFrameHandle = nextHandle.toString(16).toUpperCase(); nextHandle += 1;
        }
        var handseed = nextHandle.toString(16).toUpperCase();

        var out = [];
        function o(code, value) { out.push(String(code)); out.push(String(value)); }
        // 점선: 한 칸 길이를 그림 픽셀 기준으로(PDF 점선과 비슷하게)
        var dash = 8 * upp, gap = 5 * upp;

        o(0, 'SECTION'); o(2, 'HEADER');
        o(9, '$ACADVER'); o(1, 'AC1032');
        o(9, '$ACADMAINTVER'); o(90, 4);
        o(9, '$DWGCODEPAGE'); o(3, 'ANSI_1252');
        o(9, '$INSBASE'); o(10, '0'); o(20, '0'); o(30, '0');
        o(9, '$EXTMIN'); o(10, num(eMin.x)); o(20, num(eMin.y)); o(30, '0');
        o(9, '$EXTMAX'); o(10, num(eMax.x)); o(20, num(eMax.y)); o(30, '0');
        o(9, '$LIMMIN'); o(10, num(eMin.x)); o(20, num(eMin.y));
        o(9, '$LIMMAX'); o(10, num(eMax.x)); o(20, num(eMax.y));
        o(9, '$FILLMODE'); o(70, 1);
        o(9, '$LTSCALE'); o(40, '1');
        o(9, '$TEXTSIZE'); o(40, '2.5');
        o(9, '$TEXTSTYLE'); o(7, TEXT_STYLE);
        o(9, '$CLAYER'); o(8, '0');
        o(9, '$CELTYPE'); o(6, 'ByLayer');
        o(9, '$CECOLOR'); o(62, 256);
        o(9, '$CELTSCALE'); o(40, '1');
        o(9, '$DIMSTYLE'); o(2, 'Standard');
        o(9, '$DIMTXSTY'); o(7, 'Standard');
        o(9, '$CMLSTYLE'); o(2, 'Standard');
        o(9, '$HANDSEED'); o(5, handseed);
        o(9, '$TILEMODE'); o(70, 1);
        o(9, '$MEASUREMENT'); o(70, 1);
        o(9, '$INSUNITS'); o(70, 0);
        o(9, '$PSTYLEMODE'); o(290, 1);
        o(9, '$EXTNAMES'); o(290, 1);
        o(9, '$CMATERIAL'); o(347, MATERIAL_BYLAYER_HANDLE);
        o(0, 'ENDSEC');

        o(0, 'SECTION'); o(2, 'CLASSES');
        [
            ['ACDBDICTIONARYWDFLT', 'AcDbDictionaryWithDefault', 'ObjectDBX Classes', 0],
            ['MATERIAL', 'AcDbMaterial', 'ObjectDBX Classes', 1153],
            ['MLEADERSTYLE', 'AcDbMLeaderStyle', 'ACDB_MLEADERSTYLE_CLASS', 4095],
            ['ACDBPLACEHOLDER', 'AcDbPlaceHolder', 'ObjectDBX Classes', 0],
            ['LAYOUT', 'AcDbLayout', 'ObjectDBX Classes', 0]
        ].concat(sink.hasWipeout ? [ // AutoCAD 2021 이 DXFOUT 으로 쓴 값 그대로
            ['DICTIONARYVAR', 'AcDbDictionaryVar', 'ObjectDBX Classes', 0, 0],
            ['WIPEOUT', 'AcDbWipeout', 'WipeOut|Product Desc: Object Enabler for WipeOut entity | Company: Autodesk, Inc. | WEB Address: www.autodesk.com', 2175, 1],
            ['WIPEOUTVARIABLES', 'AcDbWipeoutVariables', '"WipeOut|Product Desc:     WipeOut Dbx Application|Company:          Autodesk, Inc.|WEB Address:      www.autodesk.com"', 0, 0]
        ] : []).forEach(function (c) {
            o(0, 'CLASS'); o(1, c[0]); o(2, c[1]); o(3, c[2]); o(90, c[3]); o(91, 0); o(280, 0); o(281, c[4] || 0);
        });
        o(0, 'ENDSEC');

        o(0, 'SECTION'); o(2, 'TABLES');
        // 처음 열었을 때 화면: 내용 전체가 보이게(이 표가 없으면 캐드가 원점 근처 빈 곳을 보여 줘 「아무것도 없는」 것처럼 보인다)
        var vW = Math.max(eMax.x - eMin.x, 1e-6), vH = Math.max(eMax.y - eMin.y, 1e-6);
        var vAspect = 1.6;
        var vHeight = Math.max(vH, vW / vAspect) * 1.08;
        o(0, 'TABLE'); o(2, 'VPORT'); o(5, '8'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, 1);
        o(0, 'VPORT'); o(5, '23'); o(330, '8'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbViewportTableRecord');
        o(2, '*ACTIVE'); o(70, 0);
        o(10, '0'); o(20, '0'); o(11, '1'); o(21, '1');
        o(12, num((eMin.x + eMax.x) / 2)); o(22, num((eMin.y + eMax.y) / 2));
        o(13, '0'); o(23, '0'); o(14, '1'); o(24, '1'); o(15, '0'); o(25, '0');
        o(16, '0'); o(26, '0'); o(36, '1'); o(17, '0'); o(27, '0'); o(37, '0');
        o(40, num(vHeight)); o(41, num(vAspect)); o(42, '50'); o(43, '0'); o(44, '0');
        o(50, '0'); o(51, '0'); o(71, 0); o(72, 1000); o(73, 1); o(74, 3); o(75, 0); o(76, 0); o(77, 0); o(78, 0);
        o(281, 0); o(65, 0); o(146, '0');
        o(0, 'ENDTAB');

        o(0, 'TABLE'); o(2, 'LTYPE'); o(5, '2'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, 4);
        [['24', 'ByBlock', ''], ['25', 'ByLayer', ''], ['26', 'CONTINUOUS', 'Solid line']].forEach(function (lt) {
            o(0, 'LTYPE'); o(5, lt[0]); o(330, '2'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbLinetypeTableRecord');
            o(2, lt[1]); o(70, 0); o(3, lt[2]); o(72, 65); o(73, 0); o(40, '0');
        });
        o(0, 'LTYPE'); o(5, '2D'); o(330, '2'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbLinetypeTableRecord');
        o(2, 'DASHED'); o(70, 0); o(3, 'Dashed __ __ __'); o(72, 65); o(73, 2);
        o(40, num(dash + gap)); o(49, num(dash)); o(74, 0); o(49, num(-gap)); o(74, 0);
        o(0, 'ENDTAB');

        o(0, 'TABLE'); o(2, 'LAYER'); o(5, '1'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, LAYERS.length + 2);
        o(0, 'LAYER'); o(5, '27'); o(330, '1'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbLayerTableRecord');
        o(2, '0'); o(70, 0); o(62, 7); o(6, 'CONTINUOUS'); o(370, -3); o(390, PLOTSTYLE_NORMAL_HANDLE); o(347, MATERIAL_GLOBAL_HANDLE);
        o(0, 'LAYER'); o(5, '28'); o(330, '1'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbLayerTableRecord');
        o(2, 'Defpoints'); o(70, 0); o(62, 7); o(6, 'CONTINUOUS'); o(290, 0); o(370, -3); o(390, PLOTSTYLE_NORMAL_HANDLE); o(347, MATERIAL_GLOBAL_HANDLE);
        LAYERS.forEach(function (ly2, idx) {
            o(0, 'LAYER'); o(5, layerHandles[idx]); o(330, '1'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbLayerTableRecord');
            o(2, ly2.name); o(70, 0); o(62, ly2.aci); o(6, 'CONTINUOUS'); o(370, -3); o(390, PLOTSTYLE_NORMAL_HANDLE); o(347, MATERIAL_GLOBAL_HANDLE);
        });
        o(0, 'ENDTAB');

        o(0, 'TABLE'); o(2, 'STYLE'); o(5, '5'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, 2);
        o(0, 'STYLE'); o(5, '29'); o(330, '5'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbTextStyleTableRecord');
        o(2, 'Standard'); o(70, 0); o(40, '0'); o(41, '1'); o(50, '0'); o(71, 0); o(42, '2.5'); o(3, 'txt'); o(4, '');
        o(0, 'STYLE'); o(5, '2E'); o(330, '5'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbTextStyleTableRecord');
        o(2, TEXT_STYLE); o(70, 0); o(40, '0'); o(41, '1'); o(50, '0'); o(71, 0); o(42, '2.5'); o(3, FONT_FILE); o(4, '');
        o(0, 'ENDTAB');

        o(0, 'TABLE'); o(2, 'VIEW'); o(5, '7'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, 0); o(0, 'ENDTAB');
        o(0, 'TABLE'); o(2, 'UCS'); o(5, '6'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, 0); o(0, 'ENDTAB');

        o(0, 'TABLE'); o(2, 'APPID'); o(5, '3'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, 1);
        o(0, 'APPID'); o(5, '2A'); o(330, '3'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbRegAppTableRecord'); o(2, 'ACAD'); o(70, 0);
        o(0, 'ENDTAB');

        o(0, 'TABLE'); o(2, 'DIMSTYLE'); o(5, '4'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, 1); o(100, 'AcDbDimStyleTable');
        o(0, 'DIMSTYLE'); o(105, '2B'); o(330, '4'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbDimStyleTableRecord');
        o(2, 'Standard'); o(70, 0); o(40, '1'); o(41, '2.5'); o(42, '0.625'); o(43, '3.75'); o(44, '1.25'); o(140, '2.5'); o(147, '0.625'); o(340, '29');
        o(0, 'ENDTAB');

        o(0, 'TABLE'); o(2, 'BLOCK_RECORD'); o(5, '9'); o(330, '0'); o(100, 'AcDbSymbolTable'); o(70, 2);
        o(0, 'BLOCK_RECORD'); o(5, MODEL_SPACE_HANDLE); o(330, '9'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbBlockTableRecord');
        o(2, '*Model_Space'); o(340, '1A'); o(70, 0); o(280, 1); o(281, 0);
        o(0, 'BLOCK_RECORD'); o(5, '1B'); o(330, '9'); o(100, 'AcDbSymbolTableRecord'); o(100, 'AcDbBlockTableRecord');
        o(2, '*Paper_Space'); o(340, '1E'); o(70, 0); o(280, 1); o(281, 0);
        o(0, 'ENDTAB');
        o(0, 'ENDSEC');

        o(0, 'SECTION'); o(2, 'BLOCKS');
        [['18', '19', MODEL_SPACE_HANDLE, '*Model_Space'], ['1C', '1D', '1B', '*Paper_Space']].forEach(function (blk) {
            o(0, 'BLOCK'); o(5, blk[0]); o(330, blk[2]); o(100, 'AcDbEntity'); o(8, '0'); o(100, 'AcDbBlockBegin');
            o(2, blk[3]); o(70, 0); o(10, '0'); o(20, '0'); o(30, '0'); o(3, blk[3]); o(1, '');
            o(0, 'ENDBLK'); o(5, blk[1]); o(330, blk[2]); o(100, 'AcDbEntity'); o(8, '0'); o(100, 'AcDbBlockEnd');
        });
        o(0, 'ENDSEC');

        o(0, 'SECTION'); o(2, 'ENTITIES');
        var body = ents.length ? ents.join('\r\n') + '\r\n' : '';
        var obj = [];
        function ob(code, value) { obj.push(String(code)); obj.push(String(value)); }
        ob(0, 'ENDSEC');

        ob(0, 'SECTION'); ob(2, 'OBJECTS');
        ob(0, 'DICTIONARY'); ob(5, 'A'); ob(330, '0'); ob(100, 'AcDbDictionary'); ob(281, 1);
        [
            ['ACAD_COLOR', 'B'], ['ACAD_GROUP', 'C'], ['ACAD_LAYOUT', 'D'], ['ACAD_MATERIAL', 'E'],
            ['ACAD_MLEADERSTYLE', 'F'], ['ACAD_MLINESTYLE', '10'], ['ACAD_PLOTSETTINGS', '11'],
            ['ACAD_PLOTSTYLENAME', '12'], ['ACAD_SCALELIST', '14'], ['ACAD_TABLESTYLE', '15'], ['ACAD_VISUALSTYLE', '16']
        ].concat(wipeVarsHandle ? [['ACAD_WIPEOUT_VARS', wipeVarsHandle], ['AcDbVariableDictionary', varDictHandle]] : []).forEach(function (kv) { ob(3, kv[0]); ob(350, kv[1]); });
        if (wipeVarsHandle) {
            // 객체 가리기 테두리: 0 = 안 보이고 출력도 안 함(WIPEOUTFRAME)
            ob(0, 'WIPEOUTVARIABLES'); ob(5, wipeVarsHandle); ob(102, '{ACAD_REACTORS'); ob(330, 'A'); ob(102, '}'); ob(330, 'A');
            ob(100, 'AcDbWipeoutVariables'); ob(70, 0);
            // AutoCAD 2021+ 는 테두리 설정을 변수 사전의 WIPEOUTFRAME 에서 읽는다
            ob(0, 'DICTIONARY'); ob(5, varDictHandle); ob(102, '{ACAD_REACTORS'); ob(330, 'A'); ob(102, '}'); ob(330, 'A');
            ob(100, 'AcDbDictionary'); ob(281, 1); ob(3, 'WIPEOUTFRAME'); ob(350, wipeFrameHandle);
            ob(0, 'DICTIONARYVAR'); ob(5, wipeFrameHandle); ob(102, '{ACAD_REACTORS'); ob(330, varDictHandle); ob(102, '}'); ob(330, varDictHandle);
            ob(100, 'DictionaryVariables'); ob(280, 0); ob(1, '0');
        }
        ['B', 'C', '11', '14', '15', '16'].forEach(function (dh) {
            ob(0, 'DICTIONARY'); ob(5, dh); ob(330, 'A'); ob(100, 'AcDbDictionary'); ob(281, 1);
        });
        ob(0, 'DICTIONARY'); ob(5, 'D'); ob(330, 'A'); ob(100, 'AcDbDictionary'); ob(281, 1);
        ob(3, 'Model'); ob(350, '1A'); ob(3, 'Layout1'); ob(350, '1E');
        ob(0, 'DICTIONARY'); ob(5, 'E'); ob(330, 'A'); ob(100, 'AcDbDictionary'); ob(281, 1);
        ob(3, 'ByBlock'); ob(350, '1F'); ob(3, 'ByLayer'); ob(350, MATERIAL_BYLAYER_HANDLE); ob(3, 'Global'); ob(350, MATERIAL_GLOBAL_HANDLE);
        ob(0, 'DICTIONARY'); ob(5, 'F'); ob(330, 'A'); ob(100, 'AcDbDictionary'); ob(281, 1);
        ob(3, 'Standard'); ob(350, '2C');
        ob(0, 'DICTIONARY'); ob(5, '10'); ob(330, 'A'); ob(100, 'AcDbDictionary'); ob(281, 1);
        ob(3, 'Standard'); ob(350, '22');
        ob(0, 'ACDBDICTIONARYWDFLT'); ob(5, '12'); ob(330, 'A'); ob(100, 'AcDbDictionary'); ob(281, 1);
        ob(3, 'Normal'); ob(350, PLOTSTYLE_NORMAL_HANDLE); ob(100, 'AcDbDictionaryWithDefault'); ob(340, PLOTSTYLE_NORMAL_HANDLE);
        ob(0, 'ACDBPLACEHOLDER'); ob(5, PLOTSTYLE_NORMAL_HANDLE); ob(330, '12');

        [
            ['1A', 'Model', 0, 1024, MODEL_SPACE_HANDLE, num(eMin.x), num(eMin.y), num(eMax.x), num(eMax.y)],
            ['1E', 'Layout1', 1, 0, '1B', '0', '0', '420', '297']
        ].forEach(function (ly) {
            ob(0, 'LAYOUT'); ob(5, ly[0]); ob(330, 'D'); ob(100, 'AcDbPlotSettings');
            ob(1, ''); ob(4, 'A3'); ob(6, ''); ob(40, '7.5'); ob(41, '20'); ob(42, '7.5'); ob(43, '20'); ob(44, '420'); ob(45, '297');
            ob(46, '0'); ob(47, '0'); ob(48, '0'); ob(49, '0'); ob(140, '0'); ob(141, '0'); ob(142, '1'); ob(143, '1');
            ob(70, ly[3]); ob(72, 1); ob(73, 0); ob(74, 5); ob(7, ''); ob(75, 16); ob(76, 0); ob(77, 2); ob(78, 300);
            ob(147, '1'); ob(148, '0'); ob(149, '0');
            ob(100, 'AcDbLayout'); ob(1, ly[1]); ob(70, 1); ob(71, ly[2]);
            ob(10, '0'); ob(20, '0'); ob(11, '420'); ob(21, '297'); ob(12, '0'); ob(22, '0'); ob(32, '0');
            ob(14, ly[5]); ob(24, ly[6]); ob(34, '0'); ob(15, ly[7]); ob(25, ly[8]); ob(35, '0');
            ob(146, '0'); ob(13, '0'); ob(23, '0'); ob(33, '0'); ob(16, '1'); ob(26, '0'); ob(36, '0');
            ob(17, '0'); ob(27, '1'); ob(37, '0'); ob(76, 1); ob(330, ly[4]);
        });

        [['1F', 'ByBlock'], [MATERIAL_BYLAYER_HANDLE, 'ByLayer'], [MATERIAL_GLOBAL_HANDLE, 'Global']].forEach(function (m) {
            ob(0, 'MATERIAL'); ob(5, m[0]); ob(102, '{ACAD_REACTORS'); ob(330, 'E'); ob(102, '}'); ob(330, 'E');
            ob(100, 'AcDbMaterial'); ob(1, m[1]); ob(2, ''); ob(70, 0); ob(40, '1'); ob(71, 1); ob(41, '1');
            ob(91, -1023410177); ob(42, '1'); ob(72, 1); ob(3, ''); ob(73, 1); ob(74, 1); ob(75, 1);
            ob(44, '0.5'); ob(73, 0); ob(45, '1'); ob(46, '1'); ob(77, 1); ob(4, ''); ob(78, 1); ob(79, 1);
            ob(170, 1); ob(48, '1'); ob(171, 1); ob(6, ''); ob(172, 1); ob(173, 1); ob(174, 1); ob(140, '1'); ob(141, '1'); ob(175, 1);
            ob(7, ''); ob(176, 1); ob(177, 1); ob(178, 1); ob(143, '1'); ob(179, 1); ob(8, ''); ob(270, 1); ob(271, 1); ob(272, 1);
            ob(145, '1'); ob(146, '1'); ob(273, 1); ob(9, ''); ob(274, 1); ob(275, 1); ob(276, 1); ob(42, '1'); ob(72, 1); ob(3, '');
            ob(73, 1); ob(74, 1); ob(75, 1); ob(94, 63);
        });

        ob(0, 'MLINESTYLE'); ob(5, '22'); ob(102, '{ACAD_REACTORS'); ob(330, '10'); ob(102, '}'); ob(330, '10');
        ob(100, 'AcDbMlineStyle'); ob(2, 'Standard'); ob(70, 0); ob(3, ''); ob(62, 256); ob(51, '90'); ob(52, '90'); ob(71, 2);
        ob(49, '0.5'); ob(62, 256); ob(6, 'BYLAYER'); ob(49, '-0.5'); ob(62, 256); ob(6, 'BYLAYER');

        ob(0, 'MLEADERSTYLE'); ob(5, '2C'); ob(102, '{ACAD_REACTORS'); ob(330, 'F'); ob(102, '}'); ob(330, 'F');
        ob(100, 'AcDbMLeaderStyle'); ob(179, 2); ob(170, 2); ob(171, 1); ob(172, 0); ob(90, 2); ob(40, '0'); ob(41, '0');
        ob(173, 1); ob(91, -1056964608); ob(92, -2); ob(290, 1); ob(42, '2'); ob(291, 1); ob(43, '8'); ob(3, 'Standard');
        ob(44, '4'); ob(300, ''); ob(342, '29'); ob(174, 1); ob(175, 1); ob(176, 0); ob(178, 1); ob(93, -1056964608);
        ob(45, '4'); ob(292, 0); ob(297, 0); ob(46, '4'); ob(94, -1056964608); ob(47, '1'); ob(49, '1'); ob(140, '1');
        ob(294, 1); ob(141, '0'); ob(177, 0); ob(142, '1'); ob(295, 0); ob(296, 0); ob(143, '3.75'); ob(271, 0); ob(272, 9); ob(273, 9);

        ob(0, 'ENDSEC');
        ob(0, 'EOF');
        return out.join('\r\n') + '\r\n' + body + obj.join('\r\n') + '\r\n'; // 마지막 줄도 줄바꿈으로 끝낸다(일부 캐드가 요구)
    }

    function buildMarkingDxf(opts) {
        var sink = newSink();
        var upp = emitSheetInto(sink, opts, 0, 0);
        return assembleDxf(sink, upp);
    }

    /**
     * 여러 장(층·항목)을 한 DXF 에 왼쪽부터 나란히(2026-11-28).
     * sheets = [buildMarkingDxf 와 같은 opts + title] — 첫 장은 제자리, 나머지는 그 오른쪽으로 아래를 맞춰 옮기고, 장 사이는 가장 넓은 장 폭의 gapRatio(기본 0.08).
     * 제목은 각 장 위 왼쪽에 BSA_TITLE 레이어 글자로. 반환: DXF 글자(내용 없는 장은 건너뜀)
     */
    function buildSheetsDxf(sheets, layout) {
        layout = layout || {};
        var list = (Array.isArray(sheets) ? sheets : []).filter(Boolean);
        // 1차: 각 장 범위만 잰다
        var boxes = list.map(function (s) {
            var tmp = newSink();
            emitSheetInto(tmp, s, 0, 0);
            if (!isFinite(tmp.ext.minX)) return null;
            // 도면 틀(그림 크기 frameW×frameH) — 바탕 선이 없는 장도 도면 크기로 자리를 잡는다(마킹만으로 재면 장마다 어긋남)
            var fw = Number(s.frameW), fh = Number(s.frameH);
            if (fw > 0 && fh > 0 && typeof s.toWorld === 'function') {
                [[0, 0], [fw, 0], [0, fh], [fw, fh]].forEach(function (c) {
                    var w = s.toWorld(c[0], c[1]);
                    if (!w || !finite(w.x, w.y)) return;
                    var e = tmp.ext;
                    if (w.x < e.minX) e.minX = w.x;
                    if (w.x > e.maxX) e.maxX = w.x;
                    if (w.y < e.minY) e.minY = w.y;
                    if (w.y > e.maxY) e.maxY = w.y;
                });
            }
            return tmp.ext;
        });
        var maxW = 0, maxH = 0;
        boxes.forEach(function (b) {
            if (!b) return;
            maxW = Math.max(maxW, b.maxX - b.minX);
            maxH = Math.max(maxH, b.maxY - b.minY);
        });
        var gapRatio = Number(layout.gapRatio);
        if (!(gapRatio >= 0)) gapRatio = 0.08;
        var gap = Math.max(maxW, 1e-6) * gapRatio;
        var titleH = Math.max(maxH, 1e-6) * 0.025;
        var sink = newSink();
        var upp0 = 0;
        // 첫 장은 제자리(원래 캐드 좌표 그대로), 다음 장들은 그 오른쪽에 아래를 맞춰
        var base = boxes.filter(Boolean)[0] || { minX: 0, minY: 0 };
        var cursor = base.minX;
        list.forEach(function (s, i) {
            var b = boxes[i];
            if (!b) return;
            var ddx = cursor - b.minX;
            var ddy = base.minY - b.minY;
            var opts = {};
            Object.keys(s).forEach(function (k) { opts[k] = s[k]; });
            if (s.title) {
                opts.sheetTitle = String(s.title);
                opts.sheetTitleAt = { x: cursor, y: base.minY + (b.maxY - b.minY) + titleH * 0.8 };
                opts.sheetTitleH = titleH;
            }
            var u = emitSheetInto(sink, opts, ddx, ddy);
            if (!upp0) upp0 = u;
            cursor += (b.maxX - b.minX) + gap;
        });
        return assembleDxf(sink, upp0 || 1);
    }

    var api = {
        buildMarkingDxf: buildMarkingDxf,
        buildSheetsDxf: buildSheetsDxf,
        hexToAci: hexToAci,
        encodeText: encodeText,
        areaOutlinePoints: areaOutlinePoints,
        LAYERS: LAYERS.map(function (l) { return l.name; })
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.dxfWrite = api; }
})(typeof window !== 'undefined' ? window : globalThis);
