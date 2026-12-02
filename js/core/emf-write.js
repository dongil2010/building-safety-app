/**
 * 결함위치도 · 비파괴위치도 EMF(Enhanced Metafile) 쓰기 (2026-12-03) — 순수 모듈(화면·DOM 없음)
 *
 * 한글(HWPX) 위치도 및 PC 벡터 내보내기용 32-bit MS-EMF 바이너리(Uint8Array)를 직접 만든다.
 * - 글꼴: 굴림 (HANGEUL_CHARSET=129)
 * - 좌표계: 논리 단위 = 종이/그림 픽셀 × SCALE(10), 960 DPI (szlDevice=9600, szlMillimeters=254)
 *   → 물리 크기(rclFrame, 0.01mm)는 96 DPI와 같으면서 0.1px 정밀도로 선·글자를 그린다.
 * - DXF로 올린 층: 원본 도면(dxf-view 모델)의 채움·선·글자까지 100% 벡터로 기록
 * - PDF·그림 층: 바탕 그림은 24-bit DIB(EMR_STRETCHDIBITS), 위 마킹(영역·지시선·박스·범례)은 벡터
 */
(function (root) {
    'use strict';

    var FONT = "'Gulim','굴림','Noto Sans KR',sans-serif";
    var EMF_FACE = '굴림';
    var HANGEUL_CHARSET = 129;
    var SCALE = 10; // 논리 좌표 정밀도 배율 (960 DPI = 96 DPI × 10)

    // MS-EMF 레코드 상수
    var EMR_HEADER = 1;
    var EMR_POLYGON = 3;
    var EMR_POLYLINE = 4;
    var EMR_POLYPOLYLINE = 7;
    var EMR_POLYPOLYGON = 8;
    var EMR_SETWINDOWEXTEX = 9;
    var EMR_SETWINDOWORGEX = 10;
    var EMR_SETVIEWPORTEXTEX = 11;
    var EMR_SETVIEWPORTORGEX = 12;
    var EMR_EOF = 14;
    var EMR_SETMAPMODE = 17;
    var EMR_SETBKMODE = 18;
    var EMR_SETPOLYFILLMODE = 19;
    var EMR_SETSTRETCHBLTMODE = 21;
    var EMR_SETTEXTALIGN = 22;
    var EMR_SETTEXTCOLOR = 24;
    var EMR_SAVEDC = 33;
    var EMR_RESTOREDC = 34;
    var EMR_SELECTOBJECT = 37;
    var EMR_CREATEBRUSHINDIRECT = 39;
    var EMR_DELETEOBJECT = 40;
    var EMR_BEGINPATH = 59;
    var EMR_ENDPATH = 60;
    var EMR_CLOSEFIGURE = 61;
    var EMR_FILLPATH = 62;
    var EMR_STROKEPATH = 64;
    var EMR_SELECTCLIPPATH = 67;
    var EMR_STRETCHDIBITS = 81;
    var EMR_EXTCREATEFONTINDIRECTW = 82;
    var EMR_EXTTEXTOUTW = 84;
    var EMR_EXTCREATEPEN = 95;
    var EMR_ALPHABLEND = 114;

    var STOCK_NULL_BRUSH = 0x80000005;
    var STOCK_NULL_PEN = 0x80000008;

    var MM_TEXT = 1;
    var TRANSPARENT = 1;
    var ALTERNATE = 1;
    var WINDING = 2;
    var STRETCH_HALFTONE = 4;
    var RGN_AND = 1;

    var TA_LEFT = 0;
    var TA_RIGHT = 2;
    var TA_CENTER = 6;
    var TA_BASELINE = 24;

    var BS_SOLID = 0;
    var PS_SOLID = 0x00000000;
    var PS_USERSTYLE = 0x00000007;
    var PS_GEOMETRIC = 0x00010000;
    var PS_ENDCAP_ROUND = 0x00000000;
    var PS_ENDCAP_SQUARE = 0x00000100;
    var PS_ENDCAP_FLAT = 0x00000200;
    var PS_JOIN_ROUND = 0x00000000;
    var PS_JOIN_BEVEL = 0x00001000;
    var PS_JOIN_MITER = 0x00002000;

    function finite() {
        for (var i = 0; i < arguments.length; i++) {
            var v = arguments[i];
            if (v === null || v === '' || v === undefined || !isFinite(Number(v))) return false;
        }
        return true;
    }

    function clampByte(n) {
        var v = Math.round(Number(n) || 0);
        return v < 0 ? 0 : (v > 255 ? 255 : v);
    }

    /** CSS 색(#rgb, #rrggbb, #rrggbbaa, rgb(), rgba(), 몇몇 이름) → 0x00BBGGRR COLORREF */
    var NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', blue: '#0000ff', green: '#008000', yellow: '#ffff00', orange: '#ffa500', gray: '#808080', grey: '#808080' };
    function parseRgb(c) {
        var s = String(c == null ? '#000000' : c).trim().toLowerCase();
        if (NAMED[s]) s = NAMED[s];
        var h = s.match(/^#([0-9a-f]{3,8})$/);
        if (h) {
            var x = h[1];
            if (x.length === 3 || x.length === 4) {
                x = x[0] + x[0] + x[1] + x[1] + x[2] + x[2];
            }
            if (x.length >= 6) {
                return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)];
            }
        }
        var r = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
        if (r) return [clampByte(r[1]), clampByte(r[2]), clampByte(r[3])];
        return [0, 0, 0];
    }

    function colorRef(c) {
        var rgb = Array.isArray(c) ? c : parseRgb(c);
        return (rgb[0] & 0xff) | ((rgb[1] & 0xff) << 8) | ((rgb[2] & 0xff) << 16);
    }

    function toI32(v) {
        var n = Math.round(Number(v) || 0);
        if (n > 2147483647) return 2147483647;
        if (n < -2147483648) return -2147483648;
        return n | 0;
    }

    function cleanText(s) {
        return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    }

    /** 동적 바이너리 EMF 빌더 */
    function createEmfBuilder(pw, ph) {
        var PW = Math.max(1, Math.round(Number(pw) || 1));
        var PH = Math.max(1, Math.round(Number(ph) || 1));
        var LW = PW * SCALE;
        var LH = PH * SCALE;

        var records = [];
        var totalBytes = 0;

        // 핸들 풀: 인덱스 0 은 MS-EMF 규격상 예약됨(1부터 할당)
        var nextHandle = 1;
        var freeHandles = [];
        var maxHandle = 0;
        var objectCache = new Map(); // key -> ihObject
        var curPenKey = '';
        var curBrushKey = '';
        var curFontKey = '';
        var curTextColor = -1;
        var curTextAlign = -1;
        var curPolyFill = -1;

        function pushRec(buf) {
            records.push(buf);
            totalBytes += buf.length;
        }

        function allocRec(iType, byteLen) {
            var padded = (byteLen + 3) & ~3;
            var u8 = new Uint8Array(padded);
            var dv = new DataView(u8.buffer);
            dv.setUint32(0, iType, true);
            dv.setUint32(4, padded, true);
            return { u8: u8, dv: dv };
        }

        function recInts(iType, ints) {
            var r = allocRec(iType, 8 + ints.length * 4);
            for (var i = 0; i < ints.length; i++) r.dv.setInt32(8 + i * 4, toI32(ints[i]), true);
            pushRec(r.u8);
        }

        function recUints(iType, uints) {
            var r = allocRec(iType, 8 + uints.length * 4);
            for (var i = 0; i < uints.length; i++) r.dv.setUint32(8 + i * 4, uints[i] >>> 0, true);
            pushRec(r.u8);
        }

        function allocHandle() {
            var h = freeHandles.length ? freeHandles.pop() : nextHandle++;
            if (h > maxHandle) maxHandle = h;
            return h;
        }

        function selectObject(ih) {
            recUints(EMR_SELECTOBJECT, [ih]);
        }

        function setTextColor(cref) {
            var v = cref >>> 0;
            if (curTextColor === v) return;
            curTextColor = v;
            recUints(EMR_SETTEXTCOLOR, [v]);
        }

        function setTextAlign(mode) {
            var v = mode >>> 0;
            if (curTextAlign === v) return;
            curTextAlign = v;
            recUints(EMR_SETTEXTALIGN, [v]);
        }

        function setPolyFillMode(mode) {
            var v = mode >>> 0;
            if (curPolyFill === v) return;
            curPolyFill = v;
            recUints(EMR_SETPOLYFILLMODE, [v]);
        }

        function setNullPen() {
            if (curPenKey === 'NULL') return;
            curPenKey = 'NULL';
            selectObject(STOCK_NULL_PEN);
        }

        function setNullBrush() {
            if (curBrushKey === 'NULL') return;
            curBrushKey = 'NULL';
            selectObject(STOCK_NULL_BRUSH);
        }

        function setPen(colorCssOrRef, widthLog, dashArr, cap, join) {
            var cref = typeof colorCssOrRef === 'number' ? (colorCssOrRef >>> 0) : colorRef(colorCssOrRef);
            var w = Math.max(1, Math.round(Number(widthLog) || 1));
            var dashes = Array.isArray(dashArr) && dashArr.length
                ? dashArr.map(function (d) { return Math.max(1, Math.round(Number(d) || 1)); })
                : null;
            var capFlag = cap === 'square' ? PS_ENDCAP_SQUARE : (cap === 'butt' ? PS_ENDCAP_FLAT : PS_ENDCAP_ROUND);
            var joinFlag = join === 'bevel' ? PS_JOIN_BEVEL : (join === 'miter' ? PS_JOIN_MITER : PS_JOIN_ROUND);
            var key = 'P:' + cref + ':' + w + ':' + capFlag + ':' + joinFlag + ':' + (dashes ? dashes.join(',') : '');
            if (curPenKey === key) return;
            curPenKey = key;
            var ih = objectCache.get(key);
            if (!ih) {
                ih = allocHandle();
                objectCache.set(key, ih);
                var nDash = dashes ? dashes.length : 0;
                // MS-EMF EMR_EXTCREATEPEN: 최소 56바이트(elpStyleEntry 1슬롯 포함)
                var r = allocRec(EMR_EXTCREATEPEN, 52 + 4 * Math.max(1, nDash));
                var dv = r.dv;
                dv.setUint32(8, ih, true);
                dv.setUint32(12, 0, true); // offBmi
                dv.setUint32(16, 0, true); // cbBmi
                dv.setUint32(20, 0, true); // offBits
                dv.setUint32(24, 0, true); // cbBits
                var style = PS_GEOMETRIC | (dashes ? PS_USERSTYLE : PS_SOLID) | capFlag | joinFlag;
                dv.setUint32(28, style >>> 0, true);
                dv.setUint32(32, w >>> 0, true);
                dv.setUint32(36, BS_SOLID, true);
                dv.setUint32(40, cref >>> 0, true);
                dv.setUint32(44, 0, true); // elpHatch
                dv.setUint32(48, nDash >>> 0, true);
                if (dashes) {
                    for (var i = 0; i < nDash; i++) dv.setUint32(52 + i * 4, dashes[i] >>> 0, true);
                }
                pushRec(r.u8);
            }
            selectObject(ih);
        }

        function setBrush(colorCssOrRef) {
            var cref = typeof colorCssOrRef === 'number' ? (colorCssOrRef >>> 0) : colorRef(colorCssOrRef);
            var key = 'B:' + cref;
            if (curBrushKey === key) return;
            curBrushKey = key;
            var ih = objectCache.get(key);
            if (!ih) {
                ih = allocHandle();
                objectCache.set(key, ih);
                var r = allocRec(EMR_CREATEBRUSHINDIRECT, 24);
                r.dv.setUint32(8, ih, true);
                r.dv.setUint32(12, BS_SOLID, true);
                r.dv.setUint32(16, cref >>> 0, true);
                r.dv.setUint32(20, 0, true);
                pushRec(r.u8);
            }
            selectObject(ih);
        }

        function setFont(faceName, heightLog, weight, escapementTenths) {
            var face = String(faceName || EMF_FACE).slice(0, 31);
            var h = -Math.max(1, Math.round(Number(heightLog) || 10));
            var wt = Math.round(Number(weight) || 400);
            var escT = toI32(escapementTenths || 0);
            var key = 'F:' + face + ':' + h + ':' + wt + ':' + escT;
            if (curFontKey === key) return;
            curFontKey = key;
            var ih = objectCache.get(key);
            if (!ih) {
                ih = allocHandle();
                objectCache.set(key, ih);
                // MS-EMF EMR_EXTCREATEFONTINDIRECTW (8 + 4 + 320 = 332 bytes)
                var r = allocRec(EMR_EXTCREATEFONTINDIRECTW, 332);
                var dv = r.dv;
                dv.setUint32(8, ih, true);
                dv.setInt32(12, h, true);       // lfHeight
                dv.setInt32(16, 0, true);       // lfWidth
                dv.setInt32(20, escT, true);    // lfEscapement (0.1 deg CCW)
                dv.setInt32(24, escT, true);    // lfOrientation
                dv.setInt32(28, wt, true);      // lfWeight
                r.u8[32] = 0;                   // lfItalic
                r.u8[33] = 0;                   // lfUnderline
                r.u8[34] = 0;                   // lfStrikeOut
                r.u8[35] = HANGEUL_CHARSET;     // lfCharSet = 129
                r.u8[36] = 0;                   // lfOutPrecision
                r.u8[37] = 0;                   // lfClipPrecision
                r.u8[38] = 4;                   // lfQuality = ANTIALIASED_QUALITY
                r.u8[39] = 0;                   // lfPitchAndFamily
                for (var i = 0; i < face.length && i < 31; i++) {
                    dv.setUint16(40 + i * 2, face.charCodeAt(i), true);
                }
                pushRec(r.u8);
            }
            selectObject(ih);
        }

        function saveDC() {
            recInts(EMR_SAVEDC, []);
        }

        function restoreDC() {
            recInts(EMR_RESTOREDC, [-1]);
            // DC 복원 후 현재 선택 상태 캐시를 무효화해 다음 그리기에서 다시 선택하게 함
            curPenKey = '';
            curBrushKey = '';
            curFontKey = '';
            curTextColor = -1;
            curTextAlign = -1;
            curPolyFill = -1;
        }

        /** 평면 숫자 배열 [x0,y0, x1,y1, ...] → { minX, minY, maxX, maxY } */
        function calcBounds(pts) {
            var minX = 2147483647, minY = 2147483647, maxX = -2147483648, maxY = -2147483648;
            for (var i = 0; i < pts.length; i += 2) {
                var x = toI32(pts[i]), y = toI32(pts[i + 1]);
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
            if (minX > maxX) return [0, 0, 0, 0];
            return [minX, minY, maxX, maxY];
        }

        function polyline(pts) {
            var n = pts.length >> 1;
            if (n < 2) return;
            var b = calcBounds(pts);
            var r = allocRec(EMR_POLYLINE, 28 + n * 8);
            var dv = r.dv;
            dv.setInt32(8, b[0], true); dv.setInt32(12, b[1], true); dv.setInt32(16, b[2], true); dv.setInt32(20, b[3], true);
            dv.setUint32(24, n >>> 0, true);
            for (var i = 0; i < n; i++) {
                dv.setInt32(28 + i * 8, toI32(pts[i * 2]), true);
                dv.setInt32(32 + i * 8, toI32(pts[i * 2 + 1]), true);
            }
            pushRec(r.u8);
        }

        function polygon(pts) {
            var n = pts.length >> 1;
            if (n < 3) return;
            var b = calcBounds(pts);
            var r = allocRec(EMR_POLYGON, 28 + n * 8);
            var dv = r.dv;
            dv.setInt32(8, b[0], true); dv.setInt32(12, b[1], true); dv.setInt32(16, b[2], true); dv.setInt32(20, b[3], true);
            dv.setUint32(24, n >>> 0, true);
            for (var i = 0; i < n; i++) {
                dv.setInt32(28 + i * 8, toI32(pts[i * 2]), true);
                dv.setInt32(32 + i * 8, toI32(pts[i * 2 + 1]), true);
            }
            pushRec(r.u8);
        }

        function polyMulti(iType, polyList) {
            if (!polyList || !polyList.length) return;
            var totalPts = 0;
            var minX = 2147483647, minY = 2147483647, maxX = -2147483648, maxY = -2147483648;
            var valid = [];
            for (var i = 0; i < polyList.length; i++) {
                var pts = polyList[i];
                var c = pts ? (pts.length >> 1) : 0;
                if (c < 2) continue;
                valid.push(pts);
                totalPts += c;
                for (var j = 0; j < c; j++) {
                    var x = toI32(pts[j * 2]), y = toI32(pts[j * 2 + 1]);
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                }
            }
            if (!valid.length) return;
            if (minX > maxX) { minX = minY = maxX = maxY = 0; }
            var nPolys = valid.length;
            var r = allocRec(iType, 32 + nPolys * 4 + totalPts * 8);
            var dv = r.dv;
            dv.setInt32(8, minX, true); dv.setInt32(12, minY, true); dv.setInt32(16, maxX, true); dv.setInt32(20, maxY, true);
            dv.setUint32(24, nPolys >>> 0, true);
            dv.setUint32(28, totalPts >>> 0, true);
            var cntOff = 32;
            var ptOff = 32 + nPolys * 4;
            for (var k = 0; k < nPolys; k++) {
                var arr = valid[k];
                var cnt = arr.length >> 1;
                dv.setUint32(cntOff + k * 4, cnt >>> 0, true);
                for (var q = 0; q < cnt; q++) {
                    dv.setInt32(ptOff, toI32(arr[q * 2]), true);
                    dv.setInt32(ptOff + 4, toI32(arr[q * 2 + 1]), true);
                    ptOff += 8;
                }
            }
            pushRec(r.u8);
        }

        function polyPolyline(polyList) { polyMulti(EMR_POLYPOLYLINE, polyList); }
        function polyPolygon(polyList) { polyMulti(EMR_POLYPOLYGON, polyList); }

        function beginPath() { recInts(EMR_BEGINPATH, []); }
        function endPath() { recInts(EMR_ENDPATH, []); }
        function closeFigure() { recInts(EMR_CLOSEFIGURE, []); }

        function fillPath(bounds) {
            var b = bounds || [0, 0, LW, LH];
            recInts(EMR_FILLPATH, [b[0], b[1], b[2], b[3]]);
        }

        function strokePath(bounds) {
            var b = bounds || [0, 0, LW, LH];
            recInts(EMR_STROKEPATH, [b[0], b[1], b[2], b[3]]);
        }

        function selectClipPath(mode) {
            recUints(EMR_SELECTCLIPPATH, [mode == null ? RGN_AND : mode]);
        }

        /** 클리핑용 경로(subs: [{pts, closed}]) */
        function clipSubs(subs) {
            if (!subs || !subs.length) return;
            beginPath();
            for (var i = 0; i < subs.length; i++) {
                var s = subs[i];
                if (!s || !s.pts || s.pts.length < 4) continue;
                polyline(s.pts);
                if (s.closed) closeFigure();
            }
            endPath();
            selectClipPath(RGN_AND);
        }

        /** 다각형 클리핑 후 1×1 ARGB AlphaBlend 로 반투명 채우기 */
        function fillAlphaPolygons(polyList, colorCss, alpha, rule) {
            var a = Math.max(0, Math.min(1, Number(alpha)));
            if (!(a > 0.002)) return;
            if (a >= 0.998) {
                setNullPen();
                setBrush(colorCss);
                setPolyFillMode(rule === 'nonzero' ? WINDING : ALTERNATE);
                polyPolygon(polyList);
                return;
            }
            var rgb = parseRgb(colorCss);
            var alphaByte = Math.max(1, Math.min(254, Math.round(a * 255)));
            var minX = 2147483647, minY = 2147483647, maxX = -2147483648, maxY = -2147483648;
            var subs = [];
            for (var i = 0; i < polyList.length; i++) {
                var pts = polyList[i];
                if (!pts || pts.length < 6) continue;
                subs.push({ pts: pts, closed: true });
                for (var j = 0; j < pts.length; j += 2) {
                    var x = toI32(pts[j]), y = toI32(pts[j + 1]);
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                }
            }
            if (!subs.length) return;
            var dx = minX - 2, dy = minY - 2;
            var dw = Math.max(1, (maxX - minX) + 4);
            var dh = Math.max(1, (maxY - minY) + 4);

            saveDC();
            setPolyFillMode(rule === 'nonzero' ? WINDING : ALTERNATE);
            clipSubs(subs);
            alphaBlendRect(dx, dy, dw, dh, rgb, alphaByte);
            restoreDC();
        }

        function alphaBlendRect(x, y, w, h, rgb, alphaByte) {
            var r = allocRec(EMR_ALPHABLEND, 152);
            var dv = r.dv;
            dv.setInt32(8, toI32(x), true);
            dv.setInt32(12, toI32(y), true);
            dv.setInt32(16, toI32(x + w), true);
            dv.setInt32(20, toI32(y + h), true);
            dv.setInt32(24, toI32(x), true);
            dv.setInt32(28, toI32(y), true);
            dv.setInt32(32, toI32(w), true);
            dv.setInt32(36, toI32(h), true);
            // BLENDFUNCTION: BlendOp=0(AC_SRC_OVER), BlendFlags=0, SourceConstantAlpha=alphaByte, AlphaFormat=0
            dv.setUint32(40, (alphaByte & 0xff) << 16, true);
            dv.setInt32(44, 0, true); // xSrc
            dv.setInt32(48, 0, true); // ySrc
            // XFORM identity [1, 0, 0, 1, 0, 0]
            dv.setFloat32(52, 1, true);
            dv.setFloat32(56, 0, true);
            dv.setFloat32(60, 0, true);
            dv.setFloat32(64, 1, true);
            dv.setFloat32(68, 0, true);
            dv.setFloat32(72, 0, true);
            dv.setUint32(76, 0x00ffffff, true); // crBkColorSrc
            dv.setUint32(80, 0, true);          // DIB_RGB_COLORS
            dv.setUint32(84, 108, true);        // offBmiSrc
            dv.setUint32(88, 40, true);         // cbBmiSrc
            dv.setUint32(92, 148, true);        // offBitsSrc
            dv.setUint32(96, 4, true);          // cbBitsSrc
            dv.setInt32(100, 1, true);          // cxSrc
            dv.setInt32(104, 1, true);          // cySrc
            // BITMAPINFOHEADER (1×1 32bpp BI_RGB)
            dv.setUint32(108, 40, true);
            dv.setInt32(112, 1, true);
            dv.setInt32(116, 1, true);
            dv.setUint16(120, 1, true);
            dv.setUint16(122, 32, true);
            dv.setUint32(124, 0, true);
            dv.setUint32(128, 4, true);
            // BGRA 1px
            r.u8[148] = rgb[2] & 0xff;
            r.u8[149] = rgb[1] & 0xff;
            r.u8[150] = rgb[0] & 0xff;
            r.u8[151] = 255;
            pushRec(r.u8);
        }

        function stretchDib24(dib, dx, dy, dw, dh) {
            if (!dib || !dib.bgr || !(dib.width > 0) || !(dib.height > 0)) return;
            var sw = dib.width | 0;
            var sh = dib.height | 0;
            var bgr = dib.bgr;
            var x0 = toI32(dx), y0 = toI32(dy);
            var w0 = Math.max(1, toI32(dw)), h0 = Math.max(1, toI32(dh));
            var recSize = 80 + 40 + bgr.length;
            var r = allocRec(EMR_STRETCHDIBITS, recSize);
            var dv = r.dv;
            dv.setInt32(8, x0, true);
            dv.setInt32(12, y0, true);
            dv.setInt32(16, x0 + w0, true);
            dv.setInt32(20, y0 + h0, true);
            dv.setInt32(24, x0, true);       // xDest
            dv.setInt32(28, y0, true);       // yDest
            dv.setInt32(32, 0, true);        // xSrc
            dv.setInt32(36, 0, true);        // ySrc
            dv.setInt32(40, sw, true);       // cxSrc
            dv.setInt32(44, sh, true);       // cySrc
            dv.setUint32(48, 80, true);      // offBmiSrc
            dv.setUint32(52, 40, true);      // cbBmiSrc
            dv.setUint32(56, 120, true);     // offBitsSrc
            dv.setUint32(60, bgr.length, true); // cbBitsSrc
            dv.setUint32(64, 0, true);       // DIB_RGB_COLORS
            dv.setUint32(68, 0x00CC0020, true); // SRCCOPY
            dv.setInt32(72, w0, true);       // cxDest
            dv.setInt32(76, h0, true);       // cyDest
            // BITMAPINFOHEADER
            dv.setUint32(80, 40, true);
            dv.setInt32(84, sw, true);
            dv.setInt32(88, sh, true);       // 양수 = bottom-up DIB
            dv.setUint16(92, 1, true);
            dv.setUint16(94, 24, true);
            dv.setUint32(96, 0, true);       // BI_RGB
            dv.setUint32(100, bgr.length, true);
            r.u8.set(bgr, 120);
            pushRec(r.u8);
        }

        function extTextOutW(str, xLog, yLog, alignMode) {
            var s = cleanText(str);
            if (!s.length) return;
            setTextAlign(alignMode != null ? alignMode : (TA_LEFT | TA_BASELINE));
            var nChars = s.length;
            var strBytes = nChars * 2;
            var strPad = (strBytes + 3) & ~3;
            // MS-EMF EMR_EXTTEXTOUTW: 헤더 76B + 문자열(4B 정렬) + dx배열(nChars*4 — offDx=0 으로 생략 가능)
            var r = allocRec(EMR_EXTTEXTOUTW, 76 + strPad);
            var dv = r.dv;
            dv.setInt32(8, 0, true);
            dv.setInt32(12, 0, true);
            dv.setInt32(16, -1, true); // invalid rclBounds = 무시
            dv.setInt32(20, -1, true);
            dv.setUint32(24, 2, true); // GM_ADVANCED
            dv.setFloat32(28, 1, true);
            dv.setFloat32(32, 1, true);
            dv.setInt32(36, toI32(xLog), true);
            dv.setInt32(40, toI32(yLog), true);
            dv.setUint32(44, nChars >>> 0, true);
            dv.setUint32(48, 76, true); // offString
            dv.setUint32(52, 0, true);  // fOptions
            dv.setInt32(56, 0, true);
            dv.setInt32(60, 0, true);
            dv.setInt32(64, -1, true);
            dv.setInt32(68, -1, true);
            dv.setUint32(72, 0, true);  // offDx = 0
            for (var i = 0; i < nChars; i++) {
                dv.setUint16(76 + i * 2, s.charCodeAt(i), true);
            }
            pushRec(r.u8);
        }

        // 초기 헤더 자리 예약(88바이트)
        pushRec(new Uint8Array(88));
        // 초기 DC 설정: MM_TEXT (960 DPI), 배경 투명, 짝홀 채움, HALFTONE 이미지 축소
        recUints(EMR_SETMAPMODE, [MM_TEXT]);
        recUints(EMR_SETBKMODE, [TRANSPARENT]);
        recUints(EMR_SETPOLYFILLMODE, [ALTERNATE]);
        recUints(EMR_SETSTRETCHBLTMODE, [STRETCH_HALFTONE]);

        function finish() {
            // 사용한 핸들 정리 후 EOF
            objectCache.forEach(function (ih) {
                recUints(EMR_DELETEOBJECT, [ih]);
            });
            var eof = allocRec(EMR_EOF, 20);
            eof.dv.setUint32(8, 0, true);   // nPalEntries
            eof.dv.setUint32(12, 16, true); // offPalEntries
            eof.dv.setUint32(16, 20, true); // nSizeLast
            pushRec(eof.u8);

            // 헤더 패치 (88바이트)
            var hdr = new DataView(records[0].buffer);
            hdr.setUint32(0, EMR_HEADER, true);
            hdr.setUint32(4, 88, true);
            // rclBounds (inclusive device units = 960 DPI)
            hdr.setInt32(8, 0, true);
            hdr.setInt32(12, 0, true);
            hdr.setInt32(16, LW - 1, true);
            hdr.setInt32(20, LH - 1, true);
            // rclFrame (0.01 mm) = LW * 25400 / 9600
            hdr.setInt32(24, 0, true);
            hdr.setInt32(28, 0, true);
            hdr.setInt32(32, Math.round(LW * 25400 / 9600), true);
            hdr.setInt32(36, Math.round(LH * 25400 / 9600), true);
            hdr.setUint32(40, 0x464d4520, true); // " EMF"
            hdr.setUint32(44, 0x00010000, true); // version 1.0
            hdr.setUint32(48, totalBytes >>> 0, true);
            hdr.setUint32(52, records.length >>> 0, true);
            hdr.setUint16(56, Math.max(1, maxHandle + 1), true);
            hdr.setUint16(58, 0, true);
            hdr.setUint32(60, 0, true);
            hdr.setUint32(64, 0, true);
            hdr.setUint32(68, 0, true);
            // szlDevice = 9600x9600, szlMillimeters = 254x254 -> 정확히 960 DPI
            hdr.setInt32(72, 9600, true);
            hdr.setInt32(76, 9600, true);
            hdr.setInt32(80, 254, true);
            hdr.setInt32(84, 254, true);

            var out = new Uint8Array(totalBytes);
            var pos = 0;
            for (var i = 0; i < records.length; i++) {
                out.set(records[i], pos);
                pos += records[i].length;
            }
            return out;
        }

        return {
            LW: LW,
            LH: LH,
            saveDC: saveDC,
            restoreDC: restoreDC,
            setNullPen: setNullPen,
            setNullBrush: setNullBrush,
            setPen: setPen,
            setBrush: setBrush,
            setFont: setFont,
            setTextColor: setTextColor,
            setPolyFillMode: setPolyFillMode,
            polyline: polyline,
            polygon: polygon,
            polyPolyline: polyPolyline,
            polyPolygon: polyPolygon,
            clipSubs: clipSubs,
            fillAlphaPolygons: fillAlphaPolygons,
            stretchDib24: stretchDib24,
            extTextOutW: extTextOutW,
            beginPath: beginPath,
            endPath: endPath,
            strokePath: strokePath,
            finish: finish
        };
    }

    /* ───────────── 변환 · 도형 도우미 ───────────── */

    function transformPt(M, x, y) {
        if (!M) return [x * SCALE, y * SCALE];
        return [
            (M[0] * x + M[2] * y + M[4]) * SCALE,
            (M[1] * x + M[3] * y + M[5]) * SCALE
        ];
    }

    function matrixScale(M) {
        if (!M) return 1;
        return Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1;
    }

    function matrixScreenDeg(M) {
        if (!M) return 0;
        return Math.atan2(M[1], M[0]) * 180 / Math.PI;
    }

    function ptsToFlatLog(pts, M) {
        var out = [];
        for (var i = 0; i < pts.length; i++) {
            var p = pts[i];
            if (!p || !finite(p.x, p.y)) return null;
            var tp = transformPt(M, Number(p.x), Number(p.y));
            out.push(tp[0], tp[1]);
        }
        return out;
    }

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

    /**
     * DXF 로 올린 층의 원본 도면(dxf-view 모델, PDF 점 좌표·y 위로) → EMF 빌더에 기록
     * M: 그림 픽셀 → 종이 픽셀 변환 행렬(null 이면 항등)
     */
    function emitDrawingModel(b, model, W, H, M) {
        if (!model || !(model.pageW > 0) || !(model.pageH > 0)) return;
        var kx = W / model.pageW, ky = H / model.pageH;
        var mScale = matrixScale(M);
        var k = (Math.sqrt(kx * ky) || 1) * mScale;
        var coords = model.coords, start = model.start, count = model.count, flags = model.flags;
        var widths = model.width || [], groups = model.group || [];
        var shades = model.shade || null;

        function flatPoly(p, closeDup) {
            var s = start[p] * 2, c = count[p];
            var out = [];
            var lx = null, ly = null;
            for (var q = 0; q < c; q++) {
                var tp = transformPt(M, coords[s + q * 2] * kx, H - coords[s + q * 2 + 1] * ky);
                var rx = toI32(tp[0]), ry = toI32(tp[1]);
                if (rx === lx && ry === ly) continue;
                out.push(rx, ry);
                lx = rx; ly = ry;
            }
            if (closeDup && out.length >= 4 && (out[0] !== lx || out[1] !== ly)) {
                out.push(out[0], out[1]);
            }
            return out;
        }

        // 1) 채움 (묶음 + 밝기별 짝홀 다각형)
        var fillGroups = new Map();
        var fillShade = new Map();
        for (var p = 0; p < model.n; p++) {
            if (!(flags[p] & 2) || count[p] < 2) continue;
            var gk = groups[p] || 0;
            var fp = flatPoly(p, false);
            if (fp.length < 6) continue;
            var arr = fillGroups.get(gk);
            if (!arr) { arr = []; fillGroups.set(gk, arr); }
            arr.push(fp);
            if (!fillShade.has(gk)) fillShade.set(gk, shades ? shades[p] : -1);
        }
        if (fillGroups.size) {
            b.setNullPen();
            b.setPolyFillMode(ALTERNATE);
            fillGroups.forEach(function (polys, gk2) {
                var sv = fillShade.get(gk2);
                var gray = (sv >= 0 && sv !== 128) ? sv : 128;
                b.setBrush([gray, gray, gray]);
                b.polyPolygon(polys);
            });
        }

        // 2) 선 — 굵기별 모아서 일괄 POLYPOLYLINE
        var baseLw = Number(model.lw) > 0 ? Number(model.lw) : 0.15;
        var byW = new Map();
        for (var p2 = 0; p2 < model.n; p2++) {
            if ((flags[p2] & 2) || count[p2] < 2) continue;
            var lp = flatPoly(p2, !!(flags[p2] & 1));
            if (lp.length < 4) continue;
            var wPt = Number(widths[p2]) || 0;
            var wPx = Math.max(0.5, (wPt > baseLw + 1e-3 ? wPt : baseLw) * k);
            var wLog = Math.max(1, Math.round(wPx * SCALE));
            var list = byW.get(wLog);
            if (!list) { list = []; byW.set(wLog, list); }
            list.push(lp);
        }
        b.setNullBrush();
        byW.forEach(function (list, wLog) {
            var cap = wLog >= Math.round(2.5 * SCALE) ? 'round' : 'butt';
            var join = wLog >= Math.round(2.5 * SCALE) ? 'round' : 'bevel';
            b.setPen('#000000', wLog, null, cap, join);
            for (var i = 0; i < list.length; i += 4000) {
                b.polyPolyline(list.slice(i, i + 4000));
            }
        });

        // 3) 글자 (굴림)
        var texts = model.texts || [];
        if (texts.length) {
            b.setTextColor(colorRef('#000000'));
            for (var ti = 0; ti < texts.length; ti++) {
                var t = texts[ti];
                if (!t || !finite(t[0], t[1], t[2])) continue;
                var txt = cleanText(t[6]);
                if (!txt) continue;
                var hPx = Number(t[2]) * Math.sqrt(kx * ky);
                var sizePx = hPx / 0.72;
                if (!(sizePx > 0)) continue;
                var r = (Number(t[3]) || 0) * Math.PI / 180;
                var dxImg = kx * Math.cos(r), dyImg = -ky * Math.sin(r);
                var dxPage = M ? (M[0] * dxImg + M[2] * dyImg) : dxImg;
                var dyPage = M ? (M[1] * dxImg + M[3] * dyImg) : dyImg;
                var screenDeg = Math.atan2(dyPage, dxPage) * 180 / Math.PI;
                var escTenths = Math.round(-screenDeg * 10);

                // 기준선 오프셋(화면 y 아래로 off)
                var off = 0;
                if (t[5] === 1) off = -sizePx * 0.21;
                else if (t[5] === 2) off = hPx / 2;
                else if (t[5] === 3) off = hPx;
                // 회전 방향으로 local (0, off) 만큼 내려 기준점 계산
                var cosR = Math.cos(Math.atan2(dyImg, dxImg)), sinR = Math.sin(Math.atan2(dyImg, dxImg));
                var ix = Number(t[0]) * kx - off * sinR;
                var iy = (H - Number(t[1]) * ky) + off * cosR;
                var pt = transformPt(M, ix, iy);

                var hAlign = t[4] === 1 ? TA_CENTER : (t[4] === 2 ? TA_RIGHT : TA_LEFT);
                b.setFont(EMF_FACE, Math.max(1, sizePx * mScale * SCALE), 400, escTenths);
                b.extTextOutW(txt, pt[0], pt[1], hAlign | TA_BASELINE);
            }
        }
    }

    /** 한컴오피스 굴림(Bold) 기준 대략의 글자 폭 (em 단위) */
    function estHancomGulimUnits(str) {
        var s = cleanText(str);
        var u = 0;
        for (var i = 0; i < s.length; i++) {
            var ch = s.charAt(i);
            var code = s.charCodeAt(i);
            if (code >= 0x1100) u += 1.08;
            else if (/[.:'"`,!|iIl]/.test(ch)) u += 0.38;
            else if (/[A-Z0-9]/.test(ch)) u += 0.72;
            else if (/[a-z]/.test(ch)) u += 0.60;
            else u += 0.48;
        }
        return Math.max(0.5, u);
    }

    /** 한컴오피스 렌더링 시 박스 폭·높이를 넘지 않도록 굴림 폰트 크기 보정 */
    function fitTextSizeInBox(str, availW, availH, fontSize, borderW) {
        var fs = Math.max(0.5, Number(fontSize) || 12);
        var bw = Math.max(0, Number(borderW) || 0);
        if (!finite(availW, availH) || !(availW > 0) || !(availH > 0)) return fs;
        var innerW = Math.max(1, (Number(availW) - bw) * 0.84);
        var innerH = Math.max(1, (Number(availH) - bw) * 0.76);
        var units = estHancomGulimUnits(str);
        return Math.max(1, Math.min(fs, innerW / units, innerH));
    }

    /** 글자 단일 레이어 (haloOnly === true 면 흰 테두리만, 아니면 본 글자만) */
    function drawTextLayer(b, str, xImg, yImg, sizePx, col, weight, alignMode, M, haloOnly) {
        var s = cleanText(str);
        if (!s || !finite(xImg, yImg, sizePx) || !(sizePx > 0)) return;
        var mScale = matrixScale(M);
        var escTenths = Math.round(-matrixScreenDeg(M) * 10);
        // baseline 맞춤(한컴 굴림 기준 글자 가운데 ≈ baseline 위 0.37em)
        var pt = transformPt(M, Number(xImg), Number(yImg) + Number(sizePx) * 0.37);
        var hLog = Math.max(1, Number(sizePx) * mScale * SCALE);
        b.setFont(EMF_FACE, hLog, weight || 700, escTenths);

        var align = (alignMode != null ? alignMode : TA_CENTER) | TA_BASELINE;
        if (haloOnly) {
            var haloR = Math.max(0.35, Number(sizePx) * 0.085) * mScale * SCALE;
            b.setTextColor(colorRef('#ffffff'));
            var dirs = [[-1, 0], [1, 0], [0, -1], [0, 1], [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]];
            for (var i = 0; i < dirs.length; i++) {
                b.extTextOutW(s, pt[0] + dirs[i][0] * haloR, pt[1] + dirs[i][1] * haloR, align);
            }
            return;
        }
        b.setTextColor(colorRef(col));
        b.extTextOutW(s, pt[0], pt[1], align);
    }

    /** 흰 테두리(Halo) + 본 글자 (굴림) */
    function drawTextWithHalo(b, str, xImg, yImg, sizePx, col, halo, weight, alignMode, M) {
        if (halo) drawTextLayer(b, str, xImg, yImg, sizePx, col, weight, alignMode, M, true);
        drawTextLayer(b, str, xImg, yImg, sizePx, col, weight, alignMode, M, false);
    }

    /**
     * 결함위치도 EMF 생성 (svg-write.js:buildMarkingSvg 와 같은 옵션 규격)
     * opts:
     *  - width, height
     *  - plans, legendPlan
     *  - background: { dib:{width,height,bgr}, x, y, w, h, pageSpace?:boolean }
     *  - drawing: { model }
     *  - page: { w, h, matrix:[a,b,c,d,e,f], clip:{x,y,w,h} }
     * @returns {Uint8Array}
     */
    function buildMarkingEmf(opts) {
        opts = opts || {};
        var W = Math.max(1, Number(opts.width) || 1);
        var H = Math.max(1, Number(opts.height) || 1);
        var plans = Array.isArray(opts.plans) ? opts.plans.filter(Boolean) : [];
        var legendPlan = opts.legendPlan || null;
        var page = opts.page && Number(opts.page.w) > 0 && Number(opts.page.h) > 0 ? opts.page : null;
        var PW = page ? Number(page.w) : W;
        var PH = page ? Number(page.h) : H;
        var M = page && Array.isArray(page.matrix) && page.matrix.length === 6 && finite.apply(null, page.matrix) ? page.matrix : null;
        var clip = page && page.clip && finite(page.clip.x, page.clip.y, page.clip.w, page.clip.h) ? page.clip : null;
        var mScale = matrixScale(M);

        var b = createEmfBuilder(PW, PH);

        // 흰 종이 배경
        b.setNullPen();
        b.setBrush('#ffffff');
        b.polygon([0, 0, b.LW, 0, b.LW, b.LH, 0, b.LH]);

        // 출력 범위 자르기 시작 (범례는 자르기 밖)
        if (clip) {
            b.saveDC();
            var cp = ptsToFlatLog([
                { x: clip.x, y: clip.y },
                { x: clip.x + clip.w, y: clip.y },
                { x: clip.x + clip.w, y: clip.y + clip.h },
                { x: clip.x, y: clip.y + clip.h }
            ], M);
            if (cp) b.clipSubs([{ pts: cp, closed: true }]);
        }

        // 바탕 도면: 래스터 DIB 또는 DXF 벡터 모델
        var bg = opts.background;
        if (bg && bg.dib) {
            var bx0 = Number(bg.x) || 0, by0 = Number(bg.y) || 0;
            var bw0 = Number(bg.w) || W, bh0 = Number(bg.h) || H;
            if (bg.pageSpace || !M) {
                var p0 = bg.pageSpace ? [bx0 * SCALE, by0 * SCALE] : transformPt(null, bx0, by0);
                var p1 = bg.pageSpace ? [(bx0 + bw0) * SCALE, (by0 + bh0) * SCALE] : transformPt(null, bx0 + bw0, by0 + bh0);
                b.stretchDib24(bg.dib, Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), Math.abs(p1[0] - p0[0]), Math.abs(p1[1] - p0[1]));
            } else {
                var tl = transformPt(M, bx0, by0);
                var br = transformPt(M, bx0 + bw0, by0 + bh0);
                b.stretchDib24(bg.dib, Math.min(tl[0], br[0]), Math.min(tl[1], br[1]), Math.abs(br[0] - tl[0]), Math.abs(br[1] - tl[1]));
            }
        }
        var dr = opts.drawing;
        if (dr && dr.model && dr.model.pageW > 0 && dr.model.pageH > 0) {
            emitDrawingModel(b, dr.model, W, H, M);
        }

        // 1) 영역(solid 반투명 · hatch 빗금 · 테두리 · 손그림)
        plans.forEach(function (p) {
            var col = p.color || '#000000';
            var areaList = (Array.isArray(p.areas) && p.areas.length) ? p.areas : (p.area ? [p.area] : []);
            areaList.forEach(function (area) {
                if (!area) return;
                var isLine = area.shape === 'polyline';
                var outline = areaOutlinePoints(area);
                if (outline.length < (isLine ? 2 : 3)) return;
                var flat = ptsToFlatLog(outline, M);
                if (!flat) return;

                var fillStyle = area.fillStyle === 'hatch' || area.fillStyle === 'none' ? area.fillStyle : 'solid';
                var dashed = area.borderStyle === 'dashed';

                if (!isLine && fillStyle === 'solid') {
                    b.fillAlphaPolygons([flat], col, 0.28, 'evenodd');
                } else if (!isLine && fillStyle === 'hatch') {
                    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                    outline.forEach(function (pt) {
                        minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
                        minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
                    });
                    var rw = maxX - minX, rh = maxY - minY;
                    if (isFinite(rw) && isFinite(rh)) {
                        var step = 9;
                        while ((rw + 2 * rh) / step > 1500) step *= 2;
                        var hatchLines = [];
                        for (var hx = -rh; hx <= rw + rh; hx += step) {
                            var a = transformPt(M, minX + hx, minY);
                            var c = transformPt(M, minX + hx + rh, maxY);
                            hatchLines.push([a[0], a[1], c[0], c[1]]);
                        }
                        if (hatchLines.length) {
                            b.saveDC();
                            b.clipSubs([{ pts: flat, closed: true }]);
                            b.setNullBrush();
                            b.setPen(col, Math.max(1, 0.9 * mScale * SCALE), null, 'butt', 'miter');
                            b.polyPolyline(hatchLines);
                            b.restoreDC();
                        }
                    }
                }

                // 영역 테두리
                b.setNullBrush();
                var dashLog = dashed ? [5 * mScale * SCALE, 4 * mScale * SCALE] : null;
                b.setPen(col, Math.max(1, 1.1 * mScale * SCALE), dashLog, isLine ? 'round' : 'butt', 'round');
                if (isLine) {
                    b.polyline(flat);
                } else {
                    var closedFlat = flat.slice();
                    closedFlat.push(flat[0], flat[1]);
                    b.polyline(closedFlat);
                }

                // 손그림
                (Array.isArray(area.drawings) ? area.drawings : []).forEach(function (st) {
                    var dp = (st && st.points) || [];
                    if (dp.length < 1) return;
                    var type = st.type || 'path';
                    var poly;
                    var closed = false;
                    if ((type === 'rect' || type === 'ellipse') && dp.length >= 2) {
                        var x1 = Math.min(dp[0].x, dp[1].x), y1 = Math.min(dp[0].y, dp[1].y);
                        var x2 = Math.max(dp[0].x, dp[1].x), y2 = Math.max(dp[0].y, dp[1].y);
                        poly = type === 'rect'
                            ? [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }]
                            : ellipsePoly((x1 + x2) / 2, (y1 + y2) / 2, Math.max((x2 - x1) / 2, 0.5), Math.max((y2 - y1) / 2, 0.5), 0, 40);
                        closed = true;
                    } else {
                        poly = dp;
                        closed = type === 'polygon' && dp.length >= 3;
                    }
                    var sf = ptsToFlatLog(poly, M);
                    if (!sf || sf.length < 4) return;
                    b.setNullBrush();
                    b.setPen(col, Math.max(1, 1.5 * mScale * SCALE), null, 'round', 'round');
                    if (closed) sf.push(sf[0], sf[1]);
                    b.polyline(sf);
                });
            });
        });

        // 2) 지시선 · 화살촉 · 원형 끝
        plans.forEach(function (p) {
            var col = p.color || '#000000';
            var lineW = Math.max(0.2, Number(p.lineW) || 1);
            (p.leaders || []).forEach(function (L) {
                if (!L) return;
                var route = (L.route || []).filter(function (q) { return q && finite(q.x, q.y); });
                if (route.length >= 2) {
                    var rf = ptsToFlatLog(route, M);
                    if (rf) {
                        b.setNullBrush();
                        b.setPen(col, Math.max(1, lineW * mScale * SCALE), null, 'round', 'round');
                        b.polyline(rf);
                    }
                }
                if (L.skipArrowHead || !finite(L.tipX, L.tipY)) return;
                var tx = Number(L.tipX), ty = Number(L.tipY);
                var headLen = Number(L.headLen) || 11;
                if (L.useCircleTip) {
                    var rad = Math.max(0.6, 4.5 * (headLen / 11));
                    var cp = ptsToFlatLog(ellipsePoly(tx, ty, rad, rad, 0, 20), M);
                    if (cp) {
                        b.setNullPen();
                        b.setBrush(col);
                        b.polygon(cp);
                    }
                    return;
                }
                var stem = route.length ? route[route.length - 1] : { x: tx, y: ty };
                var ang = Math.atan2(ty - stem.y, tx - stem.x);
                if (!isFinite(ang) || (Math.abs(tx - stem.x) < 1e-6 && Math.abs(ty - stem.y) < 1e-6)) {
                    ang = Math.atan2(Number(L.uy) || 0, Number(L.ux) || 1);
                }
                var hl = Math.max(2.5, headLen);
                var a1 = { x: tx - hl * Math.cos(ang - Math.PI / 6), y: ty - hl * Math.sin(ang - Math.PI / 6) };
                var a2 = { x: tx - hl * Math.cos(ang + Math.PI / 6), y: ty - hl * Math.sin(ang + Math.PI / 6) };
                var tp = ptsToFlatLog([{ x: tx, y: ty }, a1, a2], M);
                if (tp) {
                    b.setNullPen();
                    b.setBrush(col);
                    b.polygon(tp);
                }
            });
        });

        // 3) 번호 박스 · 글자 (굴림)
        plans.forEach(function (p) {
            if (!finite(p.boxX, p.boxY, p.boxW, p.boxH)) return;
            var col = p.color || '#000000';
            var borderW = Math.max(0.2, Number(p.borderW) || 1);
            var fontSize = Math.max(0.5, Number(p.fontSize) || 12);
            var bx = Number(p.boxX), by = Number(p.boxY), bw = Number(p.boxW), bh = Number(p.boxH);
            var l = bx - bw / 2, t = by - bh / 2;
            var boxPoly = ptsToFlatLog([
                { x: l, y: t }, { x: l + bw, y: t }, { x: l + bw, y: t + bh }, { x: l, y: t + bh }
            ], M);
            if (!boxPoly) return;

            var labelStr = String(p.label || 'NO.01');
            var fitSize = (p.typeCallout && p.typeLabel) ? fontSize : fitTextSizeInBox(labelStr, bw, bh, fontSize, borderW);

            // 3-a) 채움 배경(채움 핀 · 타입 콜아웃만)
            if (p.fill || p.typeCallout) {
                b.setNullPen();
                b.setBrush(p.fill ? col : '#ffffff');
                b.polygon(boxPoly);
            }

            // 3-b) 속빈 박스는 흰 halo 를 박스 내부로 자른 뒤, 그 위에 테두리를 그려 테두리 훼손 방지
            if (!p.fill && !p.typeCallout) {
                b.saveDC();
                b.clipSubs([{ pts: boxPoly, closed: true }]);
                drawTextLayer(b, labelStr, bx, by, fitSize, col, 700, TA_CENTER, M, true);
                b.restoreDC();
            }

            // 3-c) 박스 테두리 · 구분선 (halo 위)
            var closedBox = boxPoly.slice();
            closedBox.push(boxPoly[0], boxPoly[1]);
            b.setNullBrush();
            b.setPen(col, Math.max(1, borderW * mScale * SCALE), null, 'butt', 'miter');
            b.polyline(closedBox);

            // 3-d) 본 글자 (박스 폭·높이에 맞춘 크기)
            if (p.typeCallout && p.typeLabel) {
                var c1 = p.col1W != null ? Number(p.col1W) : bw * 0.28;
                var sep = ptsToFlatLog([{ x: l + c1, y: t }, { x: l + c1, y: t + bh }], M);
                if (sep) b.polyline(sep);
                var t2Str = String(p.typeLabel);
                var t1 = fitTextSizeInBox(labelStr, c1, bh, fontSize, borderW);
                var t2 = fitTextSizeInBox(t2Str, Math.max(1, bw - c1), bh, fontSize, borderW);
                drawTextLayer(b, labelStr, l + c1 / 2, by, t1, col, 700, TA_CENTER, M, false);
                drawTextLayer(b, t2Str, l + c1 + (bw - c1) / 2, by, t2, col, 700, TA_CENTER, M, false);
            } else {
                drawTextLayer(b, labelStr, bx, by, fitSize, p.fill ? '#ffffff' : col, 700, TA_CENTER, M, false);
            }
        });

        if (clip) b.restoreDC();

        // 4) 범례 표 (자르기 밖)
        if (legendPlan && legendPlan.items && legendPlan.items.length && finite(legendPlan.boxX, legendPlan.boxY, legendPlan.boxW, legendPlan.boxH)) {
            var lx = Number(legendPlan.boxX), ly = Number(legendPlan.boxY);
            var lw = Number(legendPlan.boxW), lh = Number(legendPlan.boxH);
            var col1W = Number(legendPlan.col1W) || lw * 0.4;
            var col2W = Number(legendPlan.col2W) || (lw - col1W);
            var headerH = Number(legendPlan.headerRowH) || 0;
            var rowH = Number(legendPlan.rowH) || 0;
            var lineW2 = Math.max(0.3, Number(legendPlan.lineW) || 1);
            var gray = '#a3a3a3';
            var headGray = '#64748b';
            var fs = Math.max(4, Number(legendPlan.fontSize) || 12);

            var legBox = ptsToFlatLog([
                { x: lx, y: ly }, { x: lx + lw, y: ly }, { x: lx + lw, y: ly + lh }, { x: lx, y: ly + lh }
            ], M);
            if (legBox) {
                b.setPen(gray, Math.max(1, lineW2 * mScale * SCALE), null, 'butt', 'miter');
                b.setBrush('#ffffff');
                b.polygon(legBox);

                var gridLines = [];
                var v = ptsToFlatLog([{ x: lx + col1W, y: ly }, { x: lx + col1W, y: ly + lh }], M);
                if (v) gridLines.push(v);
                var h0 = ptsToFlatLog([{ x: lx, y: ly + headerH }, { x: lx + lw, y: ly + headerH }], M);
                if (h0) gridLines.push(h0);
                for (var li = 1; li < legendPlan.items.length; li++) {
                    var yy = ly + headerH + li * rowH;
                    var hr = ptsToFlatLog([{ x: lx, y: yy }, { x: lx + lw, y: yy }], M);
                    if (hr) gridLines.push(hr);
                }
                b.setNullBrush();
                b.polyPolyline(gridLines);

                var headCellH = headerH > 0 ? headerH : fs * 1.4;
                var bodyCellH = rowH > 0 ? rowH : fs * 1.4;
                drawTextLayer(b, '구분', lx + col1W / 2, ly + headerH / 2, fitTextSizeInBox('구분', col1W, headCellH, fs, lineW2), headGray, 700, TA_CENTER, M, false);
                drawTextLayer(b, '내 용', lx + col1W + col2W / 2, ly + headerH / 2, fitTextSizeInBox('내 용', col2W, headCellH, fs, lineW2), headGray, 700, TA_CENTER, M, false);
                legendPlan.items.forEach(function (item, k) {
                    var cy = ly + headerH + k * rowH + rowH / 2;
                    var ic = item.color || '#000000';
                    drawTextLayer(b, item.colorName, lx + col1W / 2, cy, fitTextSizeInBox(item.colorName, col1W, bodyCellH, fs, lineW2), ic, 700, TA_CENTER, M, false);
                    drawTextLayer(b, item.label, lx + col1W + col2W / 2, cy, fitTextSizeInBox(item.label, col2W, bodyCellH, fs, lineW2), ic, 700, TA_CENTER, M, false);
                });
            }
        }

        return b.finish();
    }

    /**
     * vector-canvas.js 의 ops 배열 → EMF 바이너리(Uint8Array)
     * opts: { width, height, imageToDib(op) → { dib, x, y, w, h } | null }
     */
    function opsToEmf(ops, opts) {
        opts = opts || {};
        var W = Math.max(1, Number(opts.width) || 1);
        var H = Math.max(1, Number(opts.height) || 1);
        var b = createEmfBuilder(W, H);

        b.setNullPen();
        b.setBrush('#ffffff');
        b.polygon([0, 0, b.LW, 0, b.LW, b.LH, 0, b.LH]);

        var openClips = 0;
        var dibCache = new Map();

        function scaleSubs(subs) {
            var out = [];
            (subs || []).forEach(function (s) {
                if (!s || !s.pts || s.pts.length < 4) return;
                var pts = [];
                for (var i = 0; i < s.pts.length; i += 2) {
                    pts.push(s.pts[i] * SCALE, s.pts[i + 1] * SCALE);
                }
                if (s.closed && pts.length >= 4) {
                    // polyline 용으로는 닫기 점, polygon 용으로는 그대로도 유효
                }
                out.push({ pts: pts, closed: !!s.closed });
            });
            return out;
        }

        (ops || []).forEach(function (op) {
            if (!op) return;
            if (op.t === 'path') {
                var subs = scaleSubs(op.subs);
                if (!subs.length) return;
                if (op.fill) {
                    var polys = subs.map(function (s) { return s.pts; }).filter(function (p) { return p.length >= 6; });
                    if (polys.length) {
                        if (op.fill.alpha < 0.999) {
                            b.fillAlphaPolygons(polys, op.fill.color, op.fill.alpha, op.fill.rule);
                        } else {
                            b.setNullPen();
                            b.setBrush(op.fill.color);
                            b.setPolyFillMode(op.fill.rule === 'evenodd' ? ALTERNATE : WINDING);
                            b.polyPolygon(polys);
                        }
                    }
                }
                if (op.stroke && op.stroke.alpha > 0.002) {
                    var dashLog = (op.stroke.dash && op.stroke.dash.length)
                        ? op.stroke.dash.map(function (v) { return Math.max(1, v * SCALE); })
                        : null;
                    b.setNullBrush();
                    b.setPen(op.stroke.color, Math.max(1, (op.stroke.width || 0.5) * SCALE), dashLog, op.stroke.cap, op.stroke.join);
                    var lines = subs.map(function (s) {
                        var arr = s.pts.slice();
                        if (s.closed && arr.length >= 4) arr.push(arr[0], arr[1]);
                        return arr;
                    });
                    b.polyPolyline(lines);
                }
            } else if (op.t === 'text') {
                var str = cleanText(op.str);
                if (!str || !finite(op.x, op.y, op.size) || !(op.size > 0)) return;
                var escTenths = Math.round(-(Number(op.angle) || 0) * 10);
                var align = (op.anchor === 'middle' ? TA_CENTER : (op.anchor === 'end' ? TA_RIGHT : TA_LEFT)) | TA_BASELINE;
                var fontSizePx = Math.max(1, Number(op.size) * 0.90);
                b.setFont(EMF_FACE, Math.max(1, fontSizePx * SCALE), op.weight >= 600 ? 700 : 400, escTenths);
                if (op.stroke && !op.fill) {
                    var strokeW = Math.max(1, (Number(op.stroke.width) || 1) * SCALE);
                    var haloR = Math.max(strokeW * 0.52, Math.max(0.55, fontSizePx * 0.12) * SCALE);
                    b.setTextColor(colorRef(op.stroke.color));
                    var dirs = [
                        [-0.55, 0], [0.55, 0], [0, -0.55], [0, 0.55],
                        [-1, 0], [1, 0], [0, -1], [0, 1],
                        [-0.71, -0.71], [0.71, -0.71], [-0.71, 0.71], [0.71, 0.71]
                    ];
                    for (var di = 0; di < dirs.length; di++) {
                        b.extTextOutW(str, op.x * SCALE + dirs[di][0] * haloR, op.y * SCALE + dirs[di][1] * haloR, align);
                    }
                } else if (op.fill) {
                    b.setTextColor(colorRef(op.fill.color));
                    b.extTextOutW(str, op.x * SCALE, op.y * SCALE, align);
                }
            } else if (op.t === 'image') {
                var pack = dibCache.get(op);
                if (pack === undefined) {
                    pack = opts.imageToDib ? opts.imageToDib(op) : null;
                    dibCache.set(op, pack || null);
                }
                if (pack && pack.dib) {
                    b.stretchDib24(pack.dib, (Number(pack.x) || 0) * SCALE, (Number(pack.y) || 0) * SCALE, (Number(pack.w) || 1) * SCALE, (Number(pack.h) || 1) * SCALE);
                }
            } else if (op.t === 'drawing') {
                emitDrawingModel(b, op.model, op.imgW, op.imgH, op.m);
            } else if (op.t === 'clip') {
                var cs = scaleSubs(op.subs);
                if (cs.length) {
                    b.saveDC();
                    b.clipSubs(cs);
                    openClips++;
                }
            } else if (op.t === 'unclip') {
                if (openClips > 0) {
                    b.restoreDC();
                    openClips--;
                }
            }
        });

        while (openClips-- > 0) b.restoreDC();
        return b.finish();
    }

    /** RGBA 픽셀 배열 → 24-bit bottom-up BGR DIB (흰 바탕 알파 합성, 행 4바이트 정렬) */
    function rgbaToDib24(rgba, width, height) {
        var w = Math.max(1, width | 0);
        var h = Math.max(1, height | 0);
        var stride = (w * 3 + 3) & ~3;
        var bgr = new Uint8Array(stride * h);
        for (var y = 0; y < h; y++) {
            var srcRow = (h - 1 - y) * w * 4;
            var dstRow = y * stride;
            for (var x = 0; x < w; x++) {
                var si = srcRow + x * 4;
                var di = dstRow + x * 3;
                var a = rgba[si + 3];
                if (a === 255) {
                    bgr[di] = rgba[si + 2];
                    bgr[di + 1] = rgba[si + 1];
                    bgr[di + 2] = rgba[si];
                } else if (a === 0) {
                    bgr[di] = 255; bgr[di + 1] = 255; bgr[di + 2] = 255;
                } else {
                    var k = a / 255, inv = 255 * (1 - k);
                    bgr[di] = Math.round(rgba[si + 2] * k + inv);
                    bgr[di + 1] = Math.round(rgba[si + 1] * k + inv);
                    bgr[di + 2] = Math.round(rgba[si] * k + inv);
                }
            }
        }
        return { width: w, height: h, bgr: bgr };
    }

    function canvasToDib24(canvas) {
        if (!canvas || !(canvas.width > 0) || !(canvas.height > 0)) return null;
        var ctx = canvas.getContext('2d');
        if (!ctx) return null;
        var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return rgbaToDib24(imgData.data, canvas.width, canvas.height);
    }

    function withFontFamily(spec, family) {
        var s = String(spec == null ? '' : spec);
        var m = s.match(/^(.*?(?:^|\s)\d*\.?\d+(?:px|pt|em|rem|%)(?:\s*\/\s*\S+)?)\s+\S/);
        return m ? m[1] + ' ' + (family || FONT) : s;
    }

    /** EMF 글꼴(굴림)로 글자 폭을 재는 측정 캔버스 */
    function emfMeasureCtx(ctx, family) {
        if (!ctx || typeof Proxy !== 'function') return ctx;
        var fam = family || FONT;
        return new Proxy(ctx, {
            get: function (t, k) { var v = t[k]; return typeof v === 'function' ? v.bind(t) : v; },
            set: function (t, k, v) { t[k] = k === 'font' ? withFontFamily(v, fam) : v; return true; }
        });
    }

    var api = {
        buildMarkingEmf: buildMarkingEmf,
        opsToEmf: opsToEmf,
        rgbaToDib24: rgbaToDib24,
        canvasToDib24: canvasToDib24,
        areaOutlinePoints: areaOutlinePoints,
        FONT: FONT,
        EMF_FACE: EMF_FACE,
        withFontFamily: withFontFamily,
        emfMeasureCtx: emfMeasureCtx,
        fitTextSizeInBox: fitTextSizeInBox
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.emfWrite = api; }
})(typeof window !== 'undefined' ? window : globalThis);
