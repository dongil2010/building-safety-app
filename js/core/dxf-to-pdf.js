/**
 * 캐드 DXF → 벡터 PDF(2026-11-12)
 * - 펼친 DXF(dxf-read.js flattenDxf) → pdf-lib 한 쪽 PDF. 선은 검정, 채움은 회색(솔리드 해치는 연한 회색).
 * - 선 가중치(0.25mm 넘는 것)는 굵게, 점선·무늬 해치는 읽을 때 이미 선 조각으로 잘려 온다(2026-12-02).
 * - 영문·숫자 글자는 Helvetica 글자로(축 번호 자동 잡기가 읽는다), 한글 등은 캔버스로 그려 투명 PNG.
 * - 좌표 변환값(meta)을 PDF 문서 정보 Keywords에 'BSA-DXF:{json}'으로 적는다 → 마킹 DXF 내보내기가 읽어 원래 캐드 좌표로 쓴다.
 *   PDF 점 (px, py) → DXF 실좌표 (px / s + ox, py / s + oy)
 * 설계: docs/cad-dxf-작업계획.md
 */
(function (root) {
    'use strict';

    var META_PREFIX = 'BSA-DXF:';
    var LONG_SIDE_PT = 2384; // A1 긴 변
    var A4_LONG_MM = 297, A4_SHORT_MM = 210;
    var PAGE_MARGIN_MM = 5; // A4 기준 장변 5mm 여백 + A4 비율 단변 여백 (단변 넘침 시 최소 5mm 보장)
    var FRAME_MARGIN_MM = 1; // 테두리가 있는 도면은 테두리가 여백 역할
    var LINE_W_PT = 0.6; // buildPathContent 기본값(4000px 그림에서 약 1px). 실제 변환은 pickLineWidth
    var MIN_LINE_W_PT = 0.02;
    var MAX_LINE_W_PT = 0.35;
    // 화면 벡터 엔진(js/core/dxf-view.js)이 PDF 안에서 선·글자 자료를 찾는 표시(스트림 사전의 /BSADxf 값)
    var VIEW_KEY = 'BSADxf';
    var VIEW_PATHS = 'Paths';
    var VIEW_TEXTS = 'Texts';
    var MIN_TEXT_PT = 0.5;
    var CAP_RATIO = 0.72; // 캐드 글자 높이 ≈ 대문자 높이 → 글꼴 크기 = 높이 / 0.72
    var MAX_RASTER_TEXTS = 4000;

    function userError(msg) {
        var e = new Error(msg);
        e.bsaUserMessage = msg;
        return e;
    }

    // ───────────────────────── 순수 계산 ─────────────────────────

    /**
     * 도면 범위 → 쪽 크기·배율(2026-12-07). 쪽은 A4 비율(가로로 긴 도면은 가로, 세로로 긴 도면은 세로), 도면은 가운데.
     * 여백(A4 mm): opts.marginMm — 보통 PAGE_MARGIN_MM, 테두리를 그려 넣은 도면(hasFrame)은 FRAME_MARGIN_MM.
     * 이미 올린 층·편집기 저장은 옛 좌표(opts.fit)를 그대로 쓰므로 바뀌지 않는다.
     */
    function computeFit(bounds, opts) {
        opts = opts || {};
        if (!bounds || !isFinite(bounds.minX) || !isFinite(bounds.maxX) || !isFinite(bounds.minY) || !isFinite(bounds.maxY)) return null;
        var long = opts.longSide || LONG_SIDE_PT;
        var bw = bounds.maxX - bounds.minX, bh = bounds.maxY - bounds.minY;
        if (!(Math.max(bw, bh) > 0)) return null;
        var m = opts.marginMm != null ? opts.marginMm : PAGE_MARGIN_MM;
        var landscape = bw >= bh;
        var paperW = landscape ? A4_LONG_MM : A4_SHORT_MM;
        var paperH = landscape ? A4_SHORT_MM : A4_LONG_MM;
        // 종이 1mm에 들어가는 도면 길이 — 가로·세로 중 빠듯한 쪽에 맞춘다
        var perMm = Math.max(bw / (paperW - m * 2), bh / (paperH - m * 2));
        var W = paperW * perMm, H = paperH * perMm;
        var s = long / Math.max(W, H);
        var ox = (bounds.minX + bounds.maxX) / 2 - W / 2;
        var oy = (bounds.minY + bounds.maxY) / 2 - H / 2;
        return { s: s, ox: ox, oy: oy, pageW: W * s, pageH: H * s };
    }

    /**
     * 도면 바깥에 테두리가 그려져 있나: 도면 범위의 네 변 모두, 그 변 위에 놓인 가로·세로 선이
     * 변 길이의 90% 이상을 덮으면 테두리로 본다(닫힌 폴리선·선 4개·블록 도곽 모두).
     * 테두리 밖에 다른 객체가 있으면 범위가 넓어져 false(보통 여백).
     */
    function hasFrame(flat) {
        var bd = flat && flat.bounds;
        if (!bd) return false;
        var bw = bd.maxX - bd.minX, bh = bd.maxY - bd.minY;
        if (!(bw > 0) || !(bh > 0)) return false;
        var tol = Math.max(bw, bh) * 0.003;
        // 아래·위(가로 선), 왼쪽·오른쪽(세로 선)
        var sides = [
            { axis: 1, at: bd.minY, len: bw, spans: [] },
            { axis: 1, at: bd.maxY, len: bw, spans: [] },
            { axis: 0, at: bd.minX, len: bh, spans: [] },
            { axis: 0, at: bd.maxX, len: bh, spans: [] }
        ];
        var polys = flat.polylines || [];
        for (var i = 0; i < polys.length; i++) {
            var p = polys[i];
            if (p.fill) continue;
            var pts = p.pts, n = pts.length >> 1;
            var segs = p.closed && n > 2 ? n : n - 1;
            for (var j = 0; j < segs; j++) {
                var k = (j + 1) % n;
                for (var q = 0; q < 4; q++) {
                    var sd = sides[q], ax = sd.axis, along = 1 - ax;
                    if (Math.abs(pts[j * 2 + ax] - sd.at) > tol || Math.abs(pts[k * 2 + ax] - sd.at) > tol) continue;
                    var u = pts[j * 2 + along], v = pts[k * 2 + along];
                    sd.spans.push(u < v ? [u, v] : [v, u]);
                }
            }
        }
        return sides.every(function (sd) {
            sd.spans.sort(function (x, y) { return x[0] - y[0]; });
            var total = 0, end = -Infinity;
            for (var i = 0; i < sd.spans.length; i++) {
                var from = Math.max(sd.spans[i][0], end), to = sd.spans[i][1];
                if (to > from) { total += to - from; end = to; }
            }
            return total >= sd.len * 0.9;
        });
    }

    function worldToPdf(fit, x, y) { return [(x - fit.ox) * fit.s, (y - fit.oy) * fit.s]; }
    function pdfToWorld(meta, px, py) { return [px / meta.s + meta.ox, py / meta.s + meta.oy]; }

    // ---- 2026-12-17 「지금 방향을 0도로」 — 도면을 90° 단위로 돌려 다시 저장 ----
    // 쪽·선·글자는 「돌린 캐드 좌표」(원래 좌표를 원점 기준 시계 방향 rot°)로 들고, meta.rot에 각도를 남긴다.
    // 마킹을 DXF로 내보낼 때 unrotateWorld로 원래 캐드 좌표에 되돌린다.
    function quarterOf(deg) { return ((Math.round((Number(deg) || 0) / 90) % 4) + 4) % 4; }
    /** y가 위인 좌표를 시계 방향으로 q×90° */
    function turnCw(x, y, q) {
        return q === 1 ? [y, -x] : (q === 2 ? [-x, -y] : (q === 3 ? [-y, x] : [x, y]));
    }
    /** (돌린) 캐드 좌표 → 원래 캐드 좌표 */
    function unrotateWorld(meta, x, y) { return turnCw(x, y, (4 - quarterOf(meta && meta.rot)) % 4); }
    /** { flat, fit }을 시계 방향 deg(90·180·270)로 돌린 새 { flat, fit }. fit = meta 모양(s·ox·oy·pageW·pageH·rot) */
    function rotateFlat(flat, fit, deg) {
        var q = quarterOf(deg);
        var ww = fit.pageW / fit.s, hh = fit.pageH / fit.s;
        var c1 = turnCw(fit.ox, fit.oy, q), c2 = turnCw(fit.ox + ww, fit.oy + hh, q);
        var out = { s: fit.s, ox: Math.min(c1[0], c2[0]), oy: Math.min(c1[1], c2[1]),
            pageW: q % 2 ? fit.pageH : fit.pageW, pageH: q % 2 ? fit.pageW : fit.pageH, rot: quarterOf((fit.rot || 0) + q * 90) * 90 };
        var polylines = (flat.polylines || []).map(function (p) {
            var pts = new Array(p.pts.length);
            for (var i = 0; i < p.pts.length; i += 2) {
                var v = turnCw(p.pts[i], p.pts[i + 1], q);
                pts[i] = v[0]; pts[i + 1] = v[1];
            }
            return Object.assign({}, p, { pts: pts });
        });
        var texts = (flat.texts || []).map(function (t) {
            var v = turnCw(t.x, t.y, q);
            var r = (((Number(t.rot) || 0) - q * 90) % 360 + 360) % 360;
            return Object.assign({}, t, { x: v[0], y: v[1], rot: r });
        });
        var bounds = { minX: out.ox, minY: out.oy, maxX: out.ox + out.pageW / out.s, maxY: out.oy + out.pageH / out.s };
        return { flat: Object.assign({}, flat, { polylines: polylines, texts: texts, bounds: bounds }), fit: out };
    }

    function buildMeta(fit, unit, src) {
        var rot = quarterOf(fit.rot) * 90;
        var m = { v: 1, s: fit.s, ox: fit.ox, oy: fit.oy, pageW: fit.pageW, pageH: fit.pageH, unit: unit | 0, src: String(src || '') };
        if (rot) m.rot = rot;
        return m;
    }

    function encodeMeta(meta) { return META_PREFIX + JSON.stringify(meta); }

    /** Keywords 글자에서 meta 꺼내기. 없거나 이상하면 null */
    function parseMetaFromKeywords(str) {
        if (!str) return null;
        str = String(str);
        var at = str.indexOf(META_PREFIX);
        if (at < 0) return null;
        var i = at + META_PREFIX.length;
        if (str[i] !== '{') return null;
        // 괄호 짝 맞춰 JSON 끝 찾기(문자열 안 괄호는 건너뜀)
        var depth = 0, inStr = false, esc = false, end = -1;
        for (var k = i; k < str.length; k++) {
            var c = str[k];
            if (inStr) {
                if (esc) esc = false;
                else if (c === '\\') esc = true;
                else if (c === '"') inStr = false;
                continue;
            }
            if (c === '"') inStr = true;
            else if (c === '{') depth++;
            else if (c === '}') { depth--; if (depth === 0) { end = k; break; } }
        }
        if (end < 0) return null;
        var meta;
        try { meta = JSON.parse(str.slice(i, end + 1)); } catch (e) { return null; }
        if (!meta || meta.v !== 1) return null;
        var nums = ['s', 'ox', 'oy', 'pageW', 'pageH'];
        for (var n = 0; n < nums.length; n++) if (typeof meta[nums[n]] !== 'number' || !isFinite(meta[nums[n]])) return null;
        if (!(meta.s > 0)) return null;
        return meta;
    }

    function fmt(n) {
        var r = Math.round(n * 100) / 100;
        if (r === 0) return '0';
        return String(r);
    }

    /**
     * 선·채움 내용 흐름 글자 만들기(한 덩어리). 채움 먼저, 선은 그 위.
     * 같은 fillId끼리 한 경로로 모아 짝홀 규칙(f*) — 해치 구멍.
     */
    function buildPathContent(flat, fit, opts) {
        opts = opts || {};
        var lw = opts.lineWidth || LINE_W_PT;
        var s = fit.s, ox = fit.ox, oy = fit.oy;
        var parts = ['q\n0 G 0 g 1 J 1 j\n'];
        var polys = flat.polylines || [];
        function path(p, close) {
            var pts = p.pts;
            var out = fmt((pts[0] - ox) * s) + ' ' + fmt((pts[1] - oy) * s) + ' m\n';
            var buf = [out];
            for (var i = 2; i < pts.length; i += 2) {
                buf.push(fmt((pts[i] - ox) * s) + ' ' + fmt((pts[i + 1] - oy) * s) + ' l\n');
            }
            if (close) buf.push('h\n');
            return buf.join('');
        }
        // 채움 — 묶음마다 밝기(fillGray: 솔리드 해치는 연한 회색, 없으면 예전 0.5 회색)
        var fills = polys.filter(function (p) { return p.fill && p.pts.length >= 6; });
        if (fills.length) {
            var curGray = -1, groupStart = true;
            for (var i = 0; i < fills.length; i++) {
                if (groupStart) {
                    var gv = fills[i].fillGray >= 0 && fills[i].fillGray <= 1 ? fills[i].fillGray : 0.5;
                    if (gv !== curGray) { parts.push(fmt(gv) + ' g\n'); curGray = gv; }
                    groupStart = false;
                }
                parts.push(path(fills[i], true));
                var nxt = fills[i + 1];
                if (!nxt || nxt.fillId == null || nxt.fillId !== fills[i].fillId) { parts.push('f*\n'); groupStart = true; }
            }
            parts.push('0 g\n');
        }
        // 선 — 선 가중치(lwt, 1/100mm, 0.25 넘는 것)는 기본 굵기 × lwt/25.
        // 화면 엔진(dxf-view.js)이 「캐드 선 가중치」를 폴리선 폭과 구별하도록 앞에 주석 표시 %BSA lwt N 을 둔다.
        parts.push(fmt(lw) + ' w\n');
        var curW = lw, curLwt = 0;
        for (var j = 0; j < polys.length; j++) {
            var p = polys[j];
            if (p.fill || p.pts.length < 4) continue;
            var lwt = p.lwt > 25 ? Math.round(p.lwt) : 0;
            var w = lwt ? lw * lwt / 25 : lw;
            if (p.width > 0) w = Math.max(w, p.width * s);
            if (lwt !== curLwt) { parts.push('%BSA lwt ' + lwt + '\n'); curLwt = lwt; }
            if (Math.abs(w - curW) > 1e-3) { parts.push(fmt(w) + ' w\n'); curW = w; }
            parts.push(path(p, p.closed));
            parts.push('S\n');
        }
        parts.push('Q\n');
        return parts.join('');
    }

    /**
     * 선 굵기(점) 고르기(2026-11-12). 캐드 출력처럼 글자 높이의 5%쯤(글자 2.5mm에 선 0.13mm).
     * 고정 0.6점이면 범위가 넓은 도면(여러 장이 한 파일에 나란히)에서 글자 높이의 절반이 넘는 뚱뚱한 선이 됐다.
     * 글자가 없으면 0.15점.
     */
    function pickLineWidth(flat, fit) {
        var texts = (flat && flat.texts) || [];
        var hs = [];
        var stride = Math.max(1, Math.floor(texts.length / 5000));
        for (var i = 0; i < texts.length; i += stride) {
            var h = texts[i] && texts[i].h;
            if (h > 0 && isFinite(h)) hs.push(h);
        }
        if (hs.length < 3 || !fit || !(fit.s > 0)) return 0.15;
        hs.sort(function (x, y) { return x - y; });
        var med = hs[hs.length >> 1] * fit.s;
        return Math.max(MIN_LINE_W_PT, Math.min(MAX_LINE_W_PT, med * 0.05));
    }

    /**
     * 화면 벡터 엔진용 글자 목록(PDF 점 좌표). 너무 작아 PDF에는 안 쓴 글자도 넣는다(확대하면 보이게).
     * 한 글자 = [x, y, 대문자 높이(점), 회전(도), 가로 맞춤, 세로 맞춤, 내용]
     */
    function buildViewTexts(flat, fit, lineW) {
        var out = [];
        var texts = (flat && flat.texts) || [];
        function r2(n) { return Math.round(n * 100) / 100; }
        for (var i = 0; i < texts.length; i++) {
            var t = texts[i];
            var str = String(t.text || '').replace(/[ -]/g, '');
            if (!str.trim() || !(t.h > 0)) continue;
            var p = worldToPdf(fit, t.x, t.y);
            if (!isFinite(p[0]) || !isFinite(p[1])) continue;
            out.push([r2(p[0]), r2(p[1]), Math.round(t.h * fit.s * 1000) / 1000, r2(t.rot || 0), t.hAlign | 0, t.vAlign | 0, str]);
        }
        return { v: 1, lw: lineW, texts: out };
    }

    /** Helvetica(WinAnsi)로 쓸 수 있는 글자만인가 */
    function isWinAnsiText(text) {
        var str = String(text || '');
        for (var i = 0; i < str.length; i++) {
            var c = str.charCodeAt(i);
            if (c >= 0x20 && c <= 0x7E) continue;
            if (c >= 0xA0 && c <= 0xFF) continue;
            return false;
        }
        return true;
    }

    /**
     * 글자 놓을 자리(PDF 점). widthPt = 글자 폭(점), size = 글꼴 크기(점).
     * 반환 { x, y, rotate(도) } — 기준선 왼쪽 점(회전 중심).
     */
    function placeText(t, fit, widthPt, size, hb) {
        var p = worldToPdf(fit, t.x, t.y);
        var hPt = t.h * fit.s;
        var dx = 0, dy = 0;
        if (t.hAlign === 1) dx = -widthPt / 2;
        else if (t.hAlign === 2) dx = -widthPt;
        if (hb) dy = (t.vAlign === 2 ? -hPt / 2 : (t.vAlign === 3 ? -hPt : 0)) + hb.desc * size; // 한글: 글자 아래 = 기준선
        else if (t.vAlign === 1) dy = size * 0.21; // 아래: 내림 글자 만큼 위로
        else if (t.vAlign === 2) dy = -hPt / 2;
        else if (t.vAlign === 3) dy = -hPt;
        var r = (t.rot || 0) * Math.PI / 180;
        var c = Math.cos(r), sn = Math.sin(r);
        return { x: p[0] + dx * c - dy * sn, y: p[1] + dx * sn + dy * c, rotate: t.rot || 0 };
    }

    // ───────────────────────── PDF 바이트에서 meta 읽기 ─────────────────────────

    function bytesIndexOf(bytes, pat, from) {
        var n = bytes.length, m = pat.length;
        outer: for (var i = from || 0; i <= n - m; i++) {
            if (bytes[i] !== pat[0]) continue;
            for (var j = 1; j < m; j++) if (bytes[i + j] !== pat[j]) continue outer;
            return i;
        }
        return -1;
    }
    function asciiBytes(s) { var a = []; for (var i = 0; i < s.length; i++) a.push(s.charCodeAt(i)); return a; }

    /** PDF 글자열 값 풀기: <hex> 또는 (literal). UTF-16BE(FEFF)면 그걸로 */
    function decodePdfStringToken(src) {
        var bytes = [];
        src = String(src || '').replace(/^\s+/, '');
        if (src[0] === '<') {
            var end = src.indexOf('>');
            if (end < 0) return null;
            var hex = src.slice(1, end).replace(/\s+/g, '');
            if (hex.length % 2) hex += '0';
            for (var i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.substr(i, 2), 16));
        } else if (src[0] === '(') {
            var depth = 0;
            for (var k = 0; k < src.length; k++) {
                var c = src[k];
                if (c === '\\') {
                    var nx = src[k + 1];
                    var map = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
                    if (map[nx] != null) { bytes.push(map[nx]); k++; }
                    else if (/[0-7]/.test(nx)) {
                        var oct = src.substr(k + 1, 3).match(/^[0-7]{1,3}/)[0];
                        bytes.push(parseInt(oct, 8) & 255); k += oct.length;
                    } else if (nx === '\r' || nx === '\n') { k++; }
                    continue;
                }
                if (c === '(') { depth++; if (depth === 1) continue; }
                if (c === ')') { depth--; if (depth === 0) break; }
                bytes.push(c.charCodeAt(0) & 255);
            }
        } else {
            return null;
        }
        if (bytes[0] === 0xFE && bytes[1] === 0xFF) {
            var out = '';
            for (var b = 2; b + 1 < bytes.length; b += 2) out += String.fromCharCode((bytes[b] << 8) | bytes[b + 1]);
            return out;
        }
        if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF && typeof TextDecoder !== 'undefined') {
            try { return new TextDecoder('utf-8').decode(new Uint8Array(bytes.slice(3))); } catch (e) { /* 아래로 */ }
        }
        return String.fromCharCode.apply(null, bytes);
    }

    /**
     * 날 바이트에서 /Keywords 찾아 풀기(뒤쪽 것 우선 — 덧붙여 저장한 PDF).
     * 찾으면 글자, 없으면 null. 객체 흐름(ObjStm) 안에 숨은 경우는 못 찾는다.
     */
    function scanKeywordsFromBytes(bytes) {
        if (!bytes || !bytes.length) return null;
        var pat = asciiBytes('/Keywords');
        var found = [];
        var at = bytesIndexOf(bytes, pat, 0);
        while (at >= 0 && found.length < 50) {
            found.push(at);
            at = bytesIndexOf(bytes, pat, at + pat.length);
        }
        for (var f = found.length - 1; f >= 0; f--) {
            var st = found[f] + pat.length;
            var chunk = bytes.subarray(st, Math.min(bytes.length, st + 131072));
            var s = '';
            for (var i = 0; i < chunk.length; i += 8192) {
                s += String.fromCharCode.apply(null, Array.prototype.slice.call(chunk.subarray(i, Math.min(chunk.length, i + 8192))));
            }
            var v = decodePdfStringToken(s);
            if (v != null) return v;
        }
        return null;
    }

    function hasObjectStreams(bytes) { return bytesIndexOf(bytes, asciiBytes('/ObjStm'), 0) >= 0; }

    /** PDF 바이트 → meta|null (절대 던지지 않음) */
    async function readMetaFromPdfBytes(bytes) {
        try {
            if (!bytes) return null;
            if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
            if (bytes.length < 8) return null;
            var kw = scanKeywordsFromBytes(bytes);
            var meta = parseMetaFromKeywords(kw);
            if (meta) return meta;
            // 객체 흐름 안에 정보가 들었을 수 있는 PDF만 pdf-lib로 열어 본다
            var PL = root && root.PDFLib;
            if (!kw && PL && PL.PDFDocument && hasObjectStreams(bytes)) {
                var doc = await PL.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
                return parseMetaFromKeywords(doc.getKeywords && doc.getKeywords());
            }
            return null;
        } catch (e) {
            return null;
        }
    }

    function dataUrlToBytes(dataUrl) {
        var s = String(dataUrl || '');
        var comma = s.indexOf(',');
        if (comma < 0 || !/;base64/i.test(s.slice(0, comma))) return null;
        var b64 = s.slice(comma + 1);
        if (typeof atob === 'function') {
            var bin = atob(b64);
            var out = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }
        if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
        return null;
    }

    /** PDF dataURL → meta|null (절대 던지지 않음). 마킹 DXF 내보내기가 쓴다 */
    async function readMetaFromPdfDataUrl(pdfDataUrl) {
        try {
            if (typeof pdfDataUrl !== 'string' || pdfDataUrl.indexOf('data:') !== 0) return null;
            return await readMetaFromPdfBytes(dataUrlToBytes(pdfDataUrl));
        } catch (e) {
            return null;
        }
    }

    // ───────────────────────── 브라우저: PDF 만들기 ─────────────────────────

    function makeCanvas(w, h) {
        if (typeof document !== 'undefined' && document.createElement) {
            var c = document.createElement('canvas');
            c.width = w; c.height = h;
            return c;
        }
        return null;
    }

    var RASTER_PX = 56; // 글꼴 em 크기(픽셀)
    var RASTER_FONT = '"Malgun Gothic", "Noto Sans KR", "Apple SD Gothic Neo", sans-serif';

    // 2026-12-10 한글은 캐드(SHX 큰글꼴)에서 높이 h 안에 기준선 위로 꽉 찬다 — 대문자 비율(÷0.72)로 그리면
    // 1.2배쯤 크고 기준선 아래로 내려가 밑줄을 뚫었다. 실제 한글 글자 상자를 재서 맞춘다(dxf-view.js와 같음).
    var HANGUL_RE = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/;
    var hangulBox = null;
    function getHangulBox() {
        if (hangulBox) return hangulBox;
        var asc = 0.86, desc = 0.1;
        try {
            var c = makeCanvas(4, 4);
            var g = c && c.getContext('2d');
            if (g) {
                g.font = '100px ' + RASTER_FONT;
                var m = g.measureText('한글각뷁');
                var a = m.actualBoundingBoxAscent / 100, d = m.actualBoundingBoxDescent / 100;
                if (a > 0.4 && a < 1.4 && d > -0.3 && d < 0.5) { asc = a; desc = d; }
            }
        } catch (e) { /* 못 재면 맑은 고딕 어림값 */ }
        hangulBox = { asc: asc, desc: desc };
        return hangulBox;
    }

    /** 한글 등 글자 → 투명 PNG dataURL + 크기 정보 */
    function rasterizeText(text) {
        var probe = makeCanvas(4, 4);
        if (!probe) return null;
        var ctx = probe.getContext('2d');
        if (!ctx) return null;
        var font = RASTER_PX + 'px ' + RASTER_FONT;
        ctx.font = font;
        var w = Math.ceil(ctx.measureText(text).width);
        if (!(w > 0)) return null;
        var pad = Math.ceil(RASTER_PX * 0.08);
        var base = Math.ceil(RASTER_PX * 1.0); // 위에서 기준선까지
        var H = Math.ceil(RASTER_PX * 1.3);
        var W = Math.min(16000, w + pad * 2);
        var c = makeCanvas(W, H);
        var g = c.getContext('2d');
        g.font = font;
        g.fillStyle = '#000';
        g.textBaseline = 'alphabetic';
        g.fillText(text, pad, base);
        return { dataUrl: c.toDataURL('image/png'), w: W, h: H, pad: pad, base: base, textW: w };
    }

    /**
     * 펼친 결과 → { bytes, meta }. 브라우저 전용(PDFLib·canvas 필요).
     * opts: { src, unit }
     */
    async function convertFlatToPdf(flat, opts) {
        opts = opts || {};
        var PL = root && root.PDFLib;
        if (!PL || !PL.PDFDocument) throw userError('PDF 모듈(pdf-lib)이 로드되지 않았습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.');
        // 2026-11-24 drawing editor: keep the old page fit (opts.fit) so marking and CAD coordinates stay put
        var fit = (opts.fit && opts.fit.s > 0 && opts.fit.pageW > 0 && opts.fit.pageH > 0)
            ? { s: opts.fit.s, ox: opts.fit.ox, oy: opts.fit.oy, pageW: opts.fit.pageW, pageH: opts.fit.pageH, rot: opts.fit.rot || 0 }
            : computeFit(flat && flat.bounds, { marginMm: hasFrame(flat) ? FRAME_MARGIN_MM : PAGE_MARGIN_MM });
        if (!fit) throw userError('DXF 안에 그릴 선이 없습니다(모형 공간이 비었거나 모든 레이어가 꺼짐). 캐드에서 도면을 확인해 주세요.');
        var unit = opts.unit != null ? opts.unit : (flat.unit | 0);
        var meta = buildMeta(fit, unit, opts.src);

        var pdfDoc = await PL.PDFDocument.create();
        var page = pdfDoc.addPage([fit.pageW, fit.pageH]);
        pdfDoc.setTitle(String(opts.src || 'DXF'));
        pdfDoc.setCreator('BSA DXF');
        pdfDoc.setKeywords([encodeMeta(meta)]);

        // 선·채움: 내용 흐름 하나로(선분 10만 개 넘어도 빠르게)
        var lineW = (opts.lineWidth > 0) ? opts.lineWidth : pickLineWidth(flat, fit);
        var content = buildPathContent(flat, fit, { lineWidth: lineW });
        var ctx = pdfDoc.context;
        // 스트림 사전에 /BSADxf /Paths 표시 — 화면 벡터 엔진이 이 선 자료를 그대로 읽어 그린다(dxf-view.js)
        var pathDict = {}; pathDict[VIEW_KEY] = VIEW_PATHS;
        var stream = (typeof ctx.flateStream === 'function') ? ctx.flateStream(content, pathDict) : ctx.stream(content, pathDict);
        var ref = ctx.register(stream);
        page.node.addContentStream(ref);
        // 글자 목록(JSON, UTF-8)도 따로 실어 둔다 — 화면에서는 진짜 글꼴로 그린다(한글도 선명)
        try {
            if (typeof ctx.flateStream === 'function' && typeof TextEncoder !== 'undefined') {
                var textDict = {}; textDict[VIEW_KEY] = VIEW_TEXTS;
                var tBytes = new TextEncoder().encode(JSON.stringify(buildViewTexts(flat, fit, lineW)));
                var tRef = ctx.register(ctx.flateStream(tBytes, textDict));
                pdfDoc.catalog.set(PL.PDFName.of('BSADxfTexts'), tRef);
            }
        } catch (eView) { /* 글자 자료가 없어도 PDF는 그대로 쓴다 */ }

        // 글자
        var font = await pdfDoc.embedFont(PL.StandardFonts.Helvetica);
        var black = PL.rgb(0, 0, 0);
        var imgCache = new Map();
        var rasterCount = 0;
        var texts = flat.texts || [];
        var skippedSmall = 0, skippedRaster = 0;
        for (var i = 0; i < texts.length; i++) {
            var t = texts[i];
            var hPt = t.h * fit.s;
            if (!(hPt >= MIN_TEXT_PT)) { skippedSmall++; continue; }
            var str = String(t.text || '').replace(/[\u0000-\u001f]/g, '');
            if (!str.trim()) continue;
            var hb = HANGUL_RE.test(str) ? getHangulBox() : null;
            var size = hb ? hPt / (hb.asc + hb.desc) : hPt / CAP_RATIO;
            var drawn = false;
            if (isWinAnsiText(str)) {
                try {
                    var wPt = font.widthOfTextAtSize(str, size);
                    var pl = placeText(t, fit, wPt, size);
                    page.drawText(str, { x: pl.x, y: pl.y, size: size, font: font, color: black, rotate: PL.degrees(pl.rotate) });
                    drawn = true;
                } catch (e) { drawn = false; }
            }
            if (drawn) continue;
            var entry = imgCache.get(str);
            if (entry === undefined) {
                if (rasterCount >= MAX_RASTER_TEXTS) { skippedRaster++; continue; }
                var ras = rasterizeText(str);
                entry = null;
                if (ras) {
                    try {
                        entry = { img: await pdfDoc.embedPng(ras.dataUrl), ras: ras };
                        rasterCount++;
                    } catch (e2) { entry = null; }
                }
                imgCache.set(str, entry);
            }
            if (!entry) { skippedRaster++; continue; }
            var k = size / RASTER_PX; // 캔버스 1px = k 점
            var r = entry.ras;
            var pl2 = placeText(t, fit, r.textW * k, size, hb);
            // 그림 왼쪽 아래 = 기준선 왼쪽에서 (-pad, -(H-base)) 만큼(글자 방향 기준)
            var ox = -r.pad * k, oy = -(r.h - r.base) * k;
            var rr = pl2.rotate * Math.PI / 180;
            var cs = Math.cos(rr), sn = Math.sin(rr);
            page.drawImage(entry.img, {
                x: pl2.x + ox * cs - oy * sn,
                y: pl2.y + ox * sn + oy * cs,
                width: r.w * k,
                height: r.h * k,
                rotate: PL.degrees(pl2.rotate)
            });
        }

        // 객체 흐름을 쓰지 않아야 Keywords를 날 바이트에서 바로 읽는다(readMetaFromPdfBytes)
        var bytes = await pdfDoc.save({ useObjectStreams: false });
        return {
            bytes: bytes,
            meta: meta,
            info: { skippedSmallText: skippedSmall, skippedRasterText: skippedRaster, rasterTexts: rasterCount, lineWidthPt: lineW }
        };
    }

    function readFileArrayBuffer(file) {
        if (file && typeof file.arrayBuffer === 'function') return file.arrayBuffer();
        return new Promise(function (resolve, reject) {
            var fr = new FileReader();
            fr.onload = function () { resolve(fr.result); };
            fr.onerror = function () { reject(userError('DXF 파일을 읽지 못했습니다.')); };
            fr.readAsArrayBuffer(file);
        });
    }

    /** DXF File → PDF File (이름 .dxf → .pdf). 실패하면 한국어 안내가 든 Error(bsaUserMessage) */
    async function dxfFileToPdfFile(file) {
        var R = root && root.BSA && root.BSA.dxfRead;
        if (!R) throw userError('DXF 읽기 모듈이 로드되지 않았습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.');
        var name = String((file && file.name) || 'drawing.dxf');
        var buf = await readFileArrayBuffer(file);
        var text = R.decodeDxfBytes(new Uint8Array(buf));
        var doc = R.parseDxf(text);
        if (!doc.entities.length && !Object.keys(doc.blocks).length) {
            throw userError('DXF 내용을 읽지 못했습니다(객체 없음). ' + R.SAVE_AS_ASCII);
        }
        var flat;
        try {
            flat = R.flattenDxf(doc);
        } catch (e) {
            if (e && e.bsaUserMessage) throw e;
            throw userError('DXF를 펼치다 오류가 났습니다: ' + ((e && e.message) || e));
        }
        if (!flat.bounds || (!flat.polylines.length && !flat.texts.length)) {
            throw userError('DXF 안에 그릴 선이 없습니다(모형 공간이 비었거나 모든 레이어가 꺼짐). 캐드에서 도면을 확인해 주세요.');
        }
        var res = await convertFlatToPdf(flat, { src: name, unit: flat.unit });
        if (typeof console !== 'undefined' && console.info) {
            console.info('[DXF→PDF]', name, { polylines: flat.polylines.length, texts: flat.texts.length, stats: flat.stats, info: res.info, meta: res.meta });
        }
        var pdfName = name.replace(/\.dxf$/i, '') + '.pdf';
        return new File([res.bytes], pdfName, { type: 'application/pdf', lastModified: (file && file.lastModified) || Date.now() });
    }

    var api = {
        META_PREFIX: META_PREFIX,
        LONG_SIDE_PT: LONG_SIDE_PT,
        computeFit: computeFit,
        hasFrame: hasFrame,
        worldToPdf: worldToPdf,
        pdfToWorld: pdfToWorld,
        unrotateWorld: unrotateWorld,
        rotateFlat: rotateFlat,
        buildMeta: buildMeta,
        encodeMeta: encodeMeta,
        parseMetaFromKeywords: parseMetaFromKeywords,
        buildPathContent: buildPathContent,
        pickLineWidth: pickLineWidth,
        buildViewTexts: buildViewTexts,
        VIEW_KEY: VIEW_KEY,
        bytesIndexOf: bytesIndexOf,
        dataUrlToBytes: dataUrlToBytes,
        isWinAnsiText: isWinAnsiText,
        placeText: placeText,
        decodePdfStringToken: decodePdfStringToken,
        scanKeywordsFromBytes: scanKeywordsFromBytes,
        readMetaFromPdfBytes: readMetaFromPdfBytes,
        readMetaFromPdfDataUrl: readMetaFromPdfDataUrl,
        convertFlatToPdf: convertFlatToPdf,
        dxfFileToPdfFile: dxfFileToPdfFile
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.dxfToPdf = api; }
})(typeof window !== 'undefined' ? window : globalThis);
