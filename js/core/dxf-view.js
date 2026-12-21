/**
 * 캐드 DXF 화면 벡터 엔진(2026-11-12)
 * - DXF로 올린 층은 화면에 그림(4000/8000/16000 JPEG)을 늘려 보여 주지 않고, 선·글자를 지금 확대 배율에 맞춰 캔버스에 직접 그린다.
 *   확대해도 선은 늘 가늘고 또렷하고, 글자는 진짜 글꼴로 그려 한글도 선명하다.
 * - 자료는 따로 저장하지 않는다. 올릴 때 만든 벡터 PDF 안에 표시해 둔 스트림을 읽는다(dxf-to-pdf.js).
 *     /BSADxf /Paths  선·채움(내용 흐름 그대로: m l h S f* w)
 *     /BSADxf /Texts  글자 목록(JSON)
 *   그래서 서버 동기화·백업·다른 기기는 지금 PDF 길 그대로다. 표시가 없는 PDF(일반 캐드 PDF, 예전에 올린 DXF)는 그림으로 본다.
 * - 좌표: PDF 점(왼쪽 아래 원점, y 위쪽). 화면 그림 좌표로는 x*imgW/pageW, imgH - y*imgH/pageH.
 * 설계: docs/cad-dxf-작업계획.md
 */
(function (root) {
    'use strict';

    var VIEW_KEY = 'BSADxf';
    var CAP_RATIO = 0.72; // dxf-to-pdf.js와 같다: 글꼴 크기 = 대문자 높이 / 0.72
    var FONT_FAMILY = 'Arial, "Malgun Gothic", "Noto Sans KR", "Apple SD Gothic Neo", sans-serif';
    var FILL_COLOR = '#808080';
    var MIN_TEXT_PX = 2.5; // 이보다 작은 글자는 안 그린다(어차피 못 읽음)
    var STROKE_CHUNK = 40000; // 한 번에 긋는 선분 수(너무 긴 경로는 느리다)
    // 2026-11-25 화면에서는 폭을 준 폴리선도 1픽셀(확대해도 안 굵어짐). PDF·출력 쪽 굵기는 그대로.
    var ALL_LINES_HAIRLINE = true;

    // ───────────────────────── PDF 바이트에서 표시된 스트림 꺼내기 ─────────────────────────

    function asciiBytes(s) { var a = []; for (var i = 0; i < s.length; i++) a.push(s.charCodeAt(i)); return a; }

    function bytesIndexOf(bytes, pat, from) {
        var n = bytes.length, m = pat.length;
        outer: for (var i = from || 0; i <= n - m; i++) {
            if (bytes[i] !== pat[0]) continue;
            for (var j = 1; j < m; j++) if (bytes[i + j] !== pat[j]) continue outer;
            return i;
        }
        return -1;
    }

    function bytesLastIndexOf(bytes, pat, from) {
        var m = pat.length;
        outer: for (var i = Math.min(from, bytes.length - m); i >= 0; i--) {
            if (bytes[i] !== pat[0]) continue;
            for (var j = 1; j < m; j++) if (bytes[i + j] !== pat[j]) continue outer;
            return i;
        }
        return -1;
    }

    /**
     * 스트림 사전에 `/BSADxf /<tag>`가 있는 스트림 찾기 → { data(Uint8Array), flate } | null
     * (pdf-lib가 객체 흐름 없이 쓴 PDF 기준 — 사전에 /Length 숫자가 바로 적혀 있다)
     */
    function findTaggedStream(bytes, tag) {
        if (!bytes || !bytes.length) return null;
        var pat = asciiBytes('/' + VIEW_KEY + ' /' + tag);
        var from = 0;
        for (var tries = 0; tries < 8; tries++) {
            var at = bytesIndexOf(bytes, pat, from);
            if (at < 0) return null;
            from = at + pat.length;
            var dictStart = bytesLastIndexOf(bytes, [0x3c, 0x3c], at);
            if (dictStart < 0 || at - dictStart > 4096) continue;
            var kw = bytesIndexOf(bytes, asciiBytes('stream'), at);
            if (kw < 0 || kw - at > 4096) continue;
            var dict = '';
            for (var i = dictStart; i < kw; i++) dict += String.fromCharCode(bytes[i]);
            var m = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
            if (!m) continue;
            var len = parseInt(m[1], 10);
            var st = kw + 6;
            if (bytes[st] === 0x0d) st++;
            if (bytes[st] === 0x0a) st++;
            if (!(len > 0) || st + len > bytes.length) continue;
            return { data: bytes.subarray(st, st + len), flate: /FlateDecode/.test(dict) };
        }
        return null;
    }

    /** zlib(Flate) 풀기 — 브라우저는 DecompressionStream, 시험(node)은 zlib */
    async function inflate(data) {
        if (typeof DecompressionStream !== 'undefined' && typeof Response !== 'undefined' && typeof Blob !== 'undefined') {
            var ds = new DecompressionStream('deflate');
            var buf = await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer();
            return new Uint8Array(buf);
        }
        if (typeof require === 'function') {
            return new Uint8Array(require('zlib').inflateSync(Buffer.from(data)));
        }
        throw new Error('이 브라우저는 압축 풀기(DecompressionStream)를 지원하지 않습니다.');
    }

    async function readTaggedStream(bytes, tag) {
        var found = findTaggedStream(bytes, tag);
        if (!found) return null;
        return found.flate ? await inflate(found.data) : found.data;
    }

    // ───────────────────────── 선 자료 읽기 ─────────────────────────

    /**
     * 내용 흐름(m l h S f* w …) → 선 자료.
     * coords: [x0,y0,x1,y1,…] (PDF 점), 폴리선 i는 start[i]번째 점부터 count[i]개.
     * flags: 1=닫힘, 2=채움. group: 채움 묶음 번호(같은 번호끼리 짝홀 규칙). width: 선 굵기(점).
     */
    function parsePaths(u8) {
        var cap = 1 << 16, coords = new Float32Array(cap), nc = 0;
        var pcap = 1 << 12, n = 0;
        var start = new Uint32Array(pcap), count = new Uint32Array(pcap), flags = new Uint8Array(pcap);
        var width = new Float32Array(pcap), group = new Uint32Array(pcap);
        // 2026-12-02 채움 밝기(0~255, g 연산자)와 캐드 선 가중치(1/100mm, %BSA lwt 주석)
        var shade = new Uint8Array(pcap), lwt = new Uint16Array(pcap);
        function growPolys() {
            pcap *= 2;
            var s2 = new Uint32Array(pcap); s2.set(start); start = s2;
            var c2 = new Uint32Array(pcap); c2.set(count); count = c2;
            var f2 = new Uint8Array(pcap); f2.set(flags); flags = f2;
            var w2 = new Float32Array(pcap); w2.set(width); width = w2;
            var g2 = new Uint32Array(pcap); g2.set(group); group = g2;
            var h2 = new Uint8Array(pcap); h2.set(shade); shade = h2;
            var l2 = new Uint16Array(pcap); l2.set(lwt); lwt = l2;
        }
        var nums = [0, 0, 0, 0, 0, 0], nn = 0;
        var curW = 0, baseW = -1, groupId = 0;
        var curGray = 128, curLwt = 0, anyLwt = false;
        var pendFrom = 0; // 아직 S/f*로 끝나지 않은 폴리선의 첫 번호
        var open = false; // 지금 이어 그리는 폴리선이 있는가
        var len = u8.length, i = 0;
        while (i < len) {
            var c = u8[i];
            if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) { i++; continue; }
            if (c === 0x25) { // % 주석(줄 끝까지) — "%BSA lwt N" 이면 선 가중치
                var ce = i;
                while (ce < len && u8[ce] !== 0x0a && u8[ce] !== 0x0d) ce++;
                if (ce - i >= 9 && u8[i + 1] === 0x42 && u8[i + 2] === 0x53 && u8[i + 3] === 0x41 && u8[i + 5] === 0x6c && u8[i + 6] === 0x77 && u8[i + 7] === 0x74) {
                    var lv = 0;
                    for (var cj = i + 9; cj < ce; cj++) { var cc = u8[cj]; if (cc >= 0x30 && cc <= 0x39) lv = lv * 10 + (cc - 0x30); }
                    curLwt = Math.min(65535, lv);
                }
                i = ce;
                continue;
            }
            if ((c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x2e || c === 0x2b) {
                var neg = false;
                if (c === 0x2d) { neg = true; i++; } else if (c === 0x2b) { i++; }
                var v = 0;
                while (i < len && (c = u8[i]) >= 0x30 && c <= 0x39) { v = v * 10 + (c - 0x30); i++; }
                if (i < len && u8[i] === 0x2e) {
                    i++;
                    var f = 0.1;
                    while (i < len && (c = u8[i]) >= 0x30 && c <= 0x39) { v += (c - 0x30) * f; f *= 0.1; i++; }
                }
                if (nn < 6) nums[nn++] = neg ? -v : v;
                continue;
            }
            // 연산자
            var o0 = c, o1 = 0;
            i++;
            if (i < len) { var c1 = u8[i]; if (c1 > 0x20) { o1 = c1; i++; while (i < len && u8[i] > 0x20) i++; } }
            if (o0 === 0x6d && !o1) { // m
                if (n >= pcap) growPolys();
                start[n] = nc >> 1; count[n] = 0; flags[n] = 0; width[n] = curW; group[n] = 0;
                n++; open = true;
                if (nc + 2 > cap) { cap *= 2; var a2 = new Float32Array(cap); a2.set(coords); coords = a2; }
                coords[nc++] = nums[0]; coords[nc++] = nums[1]; count[n - 1] = 1;
            } else if (o0 === 0x6c && !o1) { // l
                if (open) {
                    if (nc + 2 > cap) { cap *= 2; var a3 = new Float32Array(cap); a3.set(coords); coords = a3; }
                    coords[nc++] = nums[0]; coords[nc++] = nums[1]; count[n - 1]++;
                }
            } else if (o0 === 0x68 && !o1) { // h
                if (open) flags[n - 1] |= 1;
            } else if (o0 === 0x53 && !o1) { // S
                for (var k = pendFrom; k < n; k++) { width[k] = curW; lwt[k] = curLwt; }
                if (curLwt && n > pendFrom) anyLwt = true;
                pendFrom = n; open = false;
            } else if (o0 === 0x66) { // f, f*
                groupId++;
                for (var k2 = pendFrom; k2 < n; k2++) { flags[k2] |= 2; group[k2] = groupId; shade[k2] = curGray; }
                pendFrom = n; open = false;
            } else if (o0 === 0x67 && !o1) { // g (채움 밝기)
                curGray = Math.max(0, Math.min(255, Math.round(nums[0] * 255)));
            } else if (o0 === 0x77 && !o1) { // w
                curW = nums[0];
                if (baseW < 0) baseW = curW;
            } else if (o0 === 0x6e && !o1) { // n (경로 버림)
                n = pendFrom; open = false;
            }
            nn = 0;
        }
        n = pendFrom; // 끝맺지 않은 경로는 버린다
        var bbox = new Float32Array(n * 4);
        for (var p = 0; p < n; p++) {
            var s = start[p] * 2, e = s + count[p] * 2;
            var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (var q = s; q < e; q += 2) {
                var x = coords[q], y = coords[q + 1];
                if (x < x0) x0 = x; if (x > x1) x1 = x;
                if (y < y0) y0 = y; if (y > y1) y1 = y;
            }
            bbox[p * 4] = x0; bbox[p * 4 + 1] = y0; bbox[p * 4 + 2] = x1; bbox[p * 4 + 3] = y1;
        }
        return {
            n: n, coords: coords.subarray(0, nc), start: start.subarray(0, n), count: count.subarray(0, n),
            flags: flags.subarray(0, n), width: width.subarray(0, n), group: group.subarray(0, n), bbox: bbox,
            shade: shade.subarray(0, n), lwt: anyLwt ? lwt.subarray(0, n) : null,
            lw: baseW > 0 ? baseW : 0.15
        };
    }

    function parseTexts(u8) {
        try {
            var str = (typeof TextDecoder !== 'undefined') ? new TextDecoder('utf-8').decode(u8) : Buffer.from(u8).toString('utf8');
            var obj = JSON.parse(str);
            if (!obj || obj.v !== 1 || !Array.isArray(obj.texts)) return null;
            return obj;
        } catch (e) { return null; }
    }

    /**
     * PDF 바이트 → 화면용 모델 | null(표시 없는 PDF). meta = BSA.dxfToPdf.readMetaFromPdfBytes 결과(pageW·pageH 필요).
     */
    async function buildModelFromPdfBytes(bytes, meta) {
        if (!bytes || !meta || !(meta.pageW > 0) || !(meta.pageH > 0)) return null;
        var raw = await readTaggedStream(bytes, 'Paths');
        if (!raw) return null;
        var model = parsePaths(raw);
        model.pageW = meta.pageW;
        model.pageH = meta.pageH;
        model.texts = [];
        try {
            var traw = await readTaggedStream(bytes, 'Texts');
            var tobj = traw ? parseTexts(traw) : null;
            if (tobj) {
                model.texts = tobj.texts;
                if (tobj.lw > 0) model.lw = tobj.lw;
            }
        } catch (e) { /* 글자 없이 선만 */ }
        return model;
    }

    // ───────────────────────── 그리기 ─────────────────────────

    /** 채움 밝기(0~255) → 색 글자 */
    function shadeColor(v) {
        var h = (v | 0).toString(16);
        if (h.length < 2) h = '0' + h;
        return '#' + h + h + h;
    }

    /** 캐드 선 가중치(1/100mm) → 화면 픽셀 굵기. 0.25 이하 1, 0.35 2, 0.5 3, 0.7 4, 1.0 5 … 최대 8 */
    function lwtToPx(lwt, basePx) {
        if (!(lwt > 25)) return basePx;
        return Math.max(basePx, Math.min(8, Math.round(lwt / 20)) * basePx);
    }

    /**
     * 모델을 캔버스에 그린다. M = [a,b,c,d,e,f]: PDF 점 → 캔버스 픽셀 (X = a*x + c*y + e, Y = b*x + d*y + f).
     * ctx의 변환은 건드리고 되돌린다. 반환 { ms, segs, texts }
     */
    function render(ctx, model, M, W, H, opts) {
        opts = opts || {};
        var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        var a = M[0], b = M[1], c = M[2], d = M[3], e = M[4], f = M[5];
        var det = a * d - b * c;
        var k = Math.sqrt(Math.abs(det)) || 1; // 점 → 픽셀 배율
        var minPx = opts.minLinePx > 0 ? opts.minLinePx : 1;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        // 쪽(종이) 흰 바탕
        var pw = model.pageW, ph = model.pageH;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(e, f);
        ctx.lineTo(a * pw + e, b * pw + f);
        ctx.lineTo(a * pw + c * ph + e, b * pw + d * ph + f);
        ctx.lineTo(c * ph + e, d * ph + f);
        ctx.closePath();
        ctx.fill();

        // 화면에 보이는 범위(PDF 점)
        var ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
        var ie = -(ia * e + ic * f), iff = -(ib * e + id * f);
        var vx0 = Infinity, vy0 = Infinity, vx1 = -Infinity, vy1 = -Infinity;
        var corners = [0, 0, W, 0, 0, H, W, H];
        for (var ci = 0; ci < 8; ci += 2) {
            var ux = ia * corners[ci] + ic * corners[ci + 1] + ie;
            var uy = ib * corners[ci] + id * corners[ci + 1] + iff;
            if (ux < vx0) vx0 = ux; if (ux > vx1) vx1 = ux;
            if (uy < vy0) vy0 = uy; if (uy > vy1) vy1 = uy;
        }
        var padPt = 4 / k;
        vx0 -= padPt; vy0 -= padPt; vx1 += padPt; vy1 += padPt;

        var n = model.n, coords = model.coords, start = model.start, count = model.count;
        var flags = model.flags, bbox = model.bbox, widths = model.width, groups = model.group;
        var segs = 0;
        var tinyPt = 0.6 / k; // 화면에서 0.6픽셀보다 작은 것
        var p, s, cnt, q, x, y, X, Y, LX, LY, last;

        // 1) 채움(회색 — 묶음마다 밝기, 솔리드 해치는 연한 회색) — 같은 묶음끼리 짝홀 규칙
        var hidden = model.hiddenMask;
        var shades = model.shade;
        ctx.fillStyle = FILL_COLOR;
        var curGroup = -1, groupOpen = false, curShade = -1;
        for (p = 0; p < n; p++) {
            if (!(flags[p] & 2)) continue;
            if (hidden && hidden[p]) continue;
            if (groups[p] !== curGroup) {
                if (groupOpen) { ctx.fill('evenodd'); groupOpen = false; }
                curGroup = groups[p];
                var sh = shades ? shades[p] : 128;
                if (sh !== curShade) { ctx.fillStyle = shadeColor(sh); curShade = sh; }
            }
            if (bbox[p * 4 + 2] < vx0 || bbox[p * 4] > vx1 || bbox[p * 4 + 3] < vy0 || bbox[p * 4 + 1] > vy1) continue;
            if (bbox[p * 4 + 2] - bbox[p * 4] < tinyPt && bbox[p * 4 + 3] - bbox[p * 4 + 1] < tinyPt) continue;
            if (!groupOpen) { ctx.beginPath(); groupOpen = true; }
            s = start[p] * 2; cnt = count[p];
            for (q = 0; q < cnt; q++) {
                x = coords[s + q * 2]; y = coords[s + q * 2 + 1];
                X = a * x + c * y + e; Y = b * x + d * y + f;
                if (q === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
            }
            ctx.closePath();
            segs += cnt;
        }
        if (groupOpen) ctx.fill('evenodd');

        // 2) 선 — 기본 굵기는 한 묶음으로, 굵은 폴리선은 굵기별로
        var baseLw = model.lw;
        // 기본 선은 캐드 화면처럼 확대해도 늘 1픽셀(2026-11-12 사용자: 선이 두껍다).
        // 폭을 준 폴리선도 1픽셀(ALL_LINES_HAIRLINE, 2026-11-25 사용자: 폴리선도 1픽셀로).
        var basePx = minPx;
        var lwts = model.lwt;
        var wide = null; // 굵기(픽셀, 0.5 단위) → 폴리선 번호 목록
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = basePx;
        ctx.lineCap = basePx >= 2.5 ? 'round' : 'butt';
        ctx.lineJoin = basePx >= 2.5 ? 'round' : 'bevel';
        function tracePoly(pi) {
            var s0 = start[pi] * 2, c0 = count[pi];
            x = coords[s0]; y = coords[s0 + 1];
            X = a * x + c * y + e; Y = b * x + d * y + f;
            ctx.moveTo(X, Y);
            LX = X; LY = Y; last = c0 - 1;
            var made = 0;
            for (var qi = 1; qi < c0; qi++) {
                x = coords[s0 + qi * 2]; y = coords[s0 + qi * 2 + 1];
                X = a * x + c * y + e; Y = b * x + d * y + f;
                // 화면에서 반 픽셀도 안 움직이는 꼭짓점은 건너뛴다(호·곡선을 잘게 나눈 점들)
                if (qi !== last && Math.abs(X - LX) + Math.abs(Y - LY) < 0.5) continue;
                ctx.lineTo(X, Y); LX = X; LY = Y; made++;
            }
            if (flags[pi] & 1) { ctx.closePath(); made++; }
            return made;
        }
        var inPath = 0;
        var dots = new Float32Array(4096), nd = 0;
        ctx.beginPath();
        for (p = 0; p < n; p++) {
            if (flags[p] & 2) continue;
            if (hidden && hidden[p]) continue;
            if (count[p] < 2) continue;
            if (bbox[p * 4 + 2] < vx0 || bbox[p * 4] > vx1 || bbox[p * 4 + 3] < vy0 || bbox[p * 4 + 1] > vy1) continue;
            // 화면에서 점처럼 작은 것은 선으로 긋지 않고 모아서 1픽셀 점으로 찍는다(전체 보기에서 훨씬 빠르다)
            if (bbox[p * 4 + 2] - bbox[p * 4] < tinyPt && bbox[p * 4 + 3] - bbox[p * 4 + 1] < tinyPt) {
                if (nd + 2 > dots.length) { var d2 = new Float32Array(dots.length * 2); d2.set(dots); dots = d2; }
                x = coords[start[p] * 2]; y = coords[start[p] * 2 + 1];
                dots[nd++] = a * x + c * y + e; dots[nd++] = b * x + d * y + f;
                continue;
            }
            var wPt = widths[p];
            // 캐드 선 가중치는 확대와 상관없이 픽셀 굵기로(캐드 화면 LWDISPLAY처럼)
            var lwPx = lwts && lwts[p] ? lwtToPx(lwts[p], basePx) : 0;
            if (lwPx > basePx || (!ALL_LINES_HAIRLINE && wPt > baseLw + 1e-3 && wPt * k > basePx + 0.25)) {
                var key = lwPx > basePx ? lwPx : Math.round(wPt * k * 2) / 2;
                if (!wide) wide = new Map();
                var arr = wide.get(key);
                if (!arr) { arr = []; wide.set(key, arr); }
                arr.push(p);
                continue;
            }
            inPath += tracePoly(p);
            if (inPath >= STROKE_CHUNK) { ctx.stroke(); ctx.beginPath(); segs += inPath; inPath = 0; }
        }
        if (inPath) { ctx.stroke(); segs += inPath; }
        if (nd) {
            ctx.fillStyle = '#000000';
            var dotPx = Math.max(1, Math.min(basePx, 2));
            // 같은 픽셀에 겹치는 점은 한 번만
            var seen = (W * H <= 40000000) ? new Uint8Array(W * H) : null;
            ctx.beginPath();
            var made2 = 0;
            for (var di = 0; di < nd; di += 2) {
                var px = Math.floor(dots[di]), py = Math.floor(dots[di + 1]);
                if (px < 0 || py < 0 || px >= W || py >= H) continue;
                if (seen) { var si = py * W + px; if (seen[si]) continue; seen[si] = 1; }
                ctx.rect(px, py, dotPx, dotPx);
                if (++made2 >= STROKE_CHUNK) { ctx.fill(); ctx.beginPath(); made2 = 0; }
            }
            if (made2) ctx.fill();
            segs += nd >> 1;
        }
        if (wide) {
            ctx.lineCap = 'round'; ctx.lineJoin = 'round';
            wide.forEach(function (list, wpx) {
                ctx.lineWidth = wpx;
                ctx.beginPath();
                var m2 = 0;
                for (var wi = 0; wi < list.length; wi++) {
                    m2 += tracePoly(list[wi]);
                    if (m2 >= STROKE_CHUNK) { ctx.stroke(); ctx.beginPath(); segs += m2; m2 = 0; }
                }
                if (m2) { ctx.stroke(); segs += m2; }
            });
        }

        // 3) 글자 — 진짜 글꼴로
        var drawn = drawTexts(ctx, model, M, vx0, vy0, vx1, vy1);
        ctx.restore();
        var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        return { ms: t1 - t0, segs: segs, texts: drawn };
    }

    /** 화면에 보이는 범위(PDF 점, 여유 4픽셀)와 점 → 픽셀 배율 */
    function viewBounds(M, W, H) {
        var a = M[0], b = M[1], c = M[2], d = M[3], e = M[4], f = M[5];
        var det = a * d - b * c;
        var k = Math.sqrt(Math.abs(det)) || 1;
        var ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
        var ie = -(ia * e + ic * f), iff = -(ib * e + id * f);
        var vx0 = Infinity, vy0 = Infinity, vx1 = -Infinity, vy1 = -Infinity;
        var corners = [0, 0, W, 0, 0, H, W, H];
        for (var ci = 0; ci < 8; ci += 2) {
            var ux = ia * corners[ci] + ic * corners[ci + 1] + ie;
            var uy = ib * corners[ci] + id * corners[ci + 1] + iff;
            if (ux < vx0) vx0 = ux; if (ux > vx1) vx1 = ux;
            if (uy < vy0) vy0 = uy; if (uy > vy1) vy1 = uy;
        }
        var padPt = 4 / k;
        return { k: k, vx0: vx0 - padPt, vy0: vy0 - padPt, vx1: vx1 + padPt, vy1: vy1 + padPt };
    }

    // 2026-12-10 한글은 캐드(SHX 큰글꼴)에서 글자 높이 h 안에 기준선 위로 꽉 찬다.
    // 대문자 높이 비율(÷0.72)로 그리면 맑은 고딕 한글은 1.2배쯤 크고 기준선 아래로 내려가 제목 밑줄을 뚫었다.
    // → 한글이 든 글자는 실제 한글 글자 상자(위·아래)를 재서 높이 h에 맞추고 아래를 기준선에 올린다.
    var HANGUL_RE = /[ᄀ-ᇿ㄰-㆏가-힯]/;
    var hangulBox = null;
    function getHangulBox(ctx) {
        if (hangulBox) return hangulBox;
        var asc = 0.86, desc = 0.1;
        try {
            ctx.save();
            ctx.font = '100px ' + FONT_FAMILY;
            var m = ctx.measureText('한글각뷁');
            ctx.restore();
            var a = m.actualBoundingBoxAscent / 100, d = m.actualBoundingBoxDescent / 100;
            if (a > 0.4 && a < 1.4 && d > -0.3 && d < 0.5) { asc = a; desc = d; }
        } catch (e) { /* 못 재면 맑은 고딕 어림값 */ }
        hangulBox = { asc: asc, desc: desc };
        return hangulBox;
    }

    /** 글자만 그린다(ctx 변환은 이 안에서 정하고 되돌린다). 그린 글자 수 */
    function drawTexts(ctx, model, M, vx0, vy0, vx1, vy1) {
        var a = M[0], b = M[1], c = M[2], d = M[3], e = M[4], f = M[5];
        var k = Math.sqrt(Math.abs(a * d - b * c)) || 1;
        var texts = model.texts || [];
        var hiddenT = model.hiddenTexts;
        var drawn = 0;
        if (!texts.length) return 0;
        ctx.save();
        {
            ctx.fillStyle = '#000000';
            ctx.textBaseline = 'alphabetic';
            var lastFont = '';
            for (var ti = 0; ti < texts.length; ti++) {
                if (hiddenT && hiddenT[ti]) continue;
                var t = texts[ti];
                var hPx = t[2] * k;
                var hb = HANGUL_RE.test(t[6]) ? getHangulBox(ctx) : null;
                var size = hb ? hPx / (hb.asc + hb.desc) : hPx / CAP_RATIO;
                if (size < MIN_TEXT_PX) continue;
                var tx = t[0], ty = t[1];
                var reach = t[2] * (String(t[6]).length + 2);
                if (tx + reach < vx0 || tx - reach > vx1 || ty + reach < vy0 || ty - reach > vy1) continue;
                var r = (t[3] || 0) * Math.PI / 180;
                var cr = Math.cos(r), sr = Math.sin(r);
                var dx = a * cr + c * sr, dy = b * cr + d * sr;
                var dl = Math.sqrt(dx * dx + dy * dy) || 1;
                dx /= dl; dy /= dl;
                ctx.setTransform(dx, dy, -dy, dx, a * tx + c * ty + e, b * tx + d * ty + f);
                var fs = Math.round(size * 4) / 4;
                var font = fs + 'px ' + FONT_FAMILY;
                if (font !== lastFont) { ctx.font = font; lastFont = font; }
                ctx.textAlign = t[4] === 1 ? 'center' : (t[4] === 2 ? 'right' : 'left');
                var off = 0;
                if (hb) {
                    // 한글 글자 아래 = 기준선(기준선·아래 맞춤 같음)
                    off = (t[5] === 2 ? hPx / 2 : (t[5] === 3 ? hPx : 0)) - hb.desc * size;
                }
                else if (t[5] === 1) off = -size * 0.21;
                else if (t[5] === 2) off = hPx / 2;
                else if (t[5] === 3) off = hPx;
                ctx.fillText(t[6], 0, off);
                drawn++;
            }
        }
        ctx.restore();
        return drawn;
    }

    // ───────────────────────── GPU(WebGL)로 그리기 (2026-11-20) ─────────────────────────
    // 선·채움·점 좌표를 그래픽카드에 한 번 올려 두고, 확대·이동 때는 배율 행렬만 바꿔 매 프레임 다시 그린다.
    // CPU 한 코어로 선 수십만 개를 하나씩 긋던 것(큰 도면은 수백 ms)을 GPU가 몇 ms에 끝낸다. 글자는 캔버스(2D)로.
    // WebGL을 못 쓰거나 잃으면(드라이버 문제 등) 위의 render()(CPU) 길로 그대로 그린다.

    var GL = { canvas: null, gl: null, broken: false, progs: null, data: null, quad: null, onLost: null, lastMs: 0 };

    var VS_COMMON =
        'uniform vec4 u_m; uniform vec2 u_t; uniform vec2 u_o; uniform vec2 u_res;\n' +
        'vec2 toPx(vec2 p) { vec2 q = p - u_o; return vec2(u_m.x * q.x + u_m.z * q.y + u_t.x, u_m.y * q.x + u_m.w * q.y + u_t.y); }\n' +
        'vec4 toClip(vec2 s) { return vec4(s.x / u_res.x * 2.0 - 1.0, 1.0 - s.y / u_res.y * 2.0, 0.0, 1.0); }\n';
    var VS_PLAIN = 'attribute vec2 a_p;\n' + VS_COMMON +
        'void main() { gl_Position = toClip(toPx(a_p)); }';
    var VS_POINT = 'attribute vec2 a_p; attribute float a_s; uniform float u_k; uniform float u_tiny; uniform float u_ps;\n' + VS_COMMON +
        'void main() { gl_PointSize = u_ps; if (a_s * u_k >= u_tiny) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); return; }\n' +
        '  vec2 s = floor(toPx(a_p)) + 0.5 * u_ps; gl_Position = toClip(s); }';
    var VS_WIDE = 'attribute vec4 a_seg; attribute vec3 a_x; uniform float u_k; uniform float u_minpx;\n' + VS_COMMON +
        'void main() { vec2 p0 = toPx(a_seg.xy); vec2 p1 = toPx(a_seg.zw); vec2 dv = p1 - p0; float l = length(dv);\n' +
        '  vec2 dir = l > 1e-6 ? dv / l : vec2(1.0, 0.0); vec2 n = vec2(-dir.y, dir.x); float w = (a_x.z < 0.0 ? -a_x.z : max(u_minpx, a_x.z * u_k)) * 0.5;\n' +
        '  vec2 s = mix(p0, p1, a_x.y) + n * a_x.x * w + dir * (a_x.y * 2.0 - 1.0) * w; gl_Position = toClip(s); }';
    var FS_COLOR = 'precision mediump float; uniform vec4 u_c; void main() { gl_FragColor = u_c; }';

    function glCompile(gl, vs, fs) {
        function sh(type, src) {
            var s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('셰이더: ' + gl.getShaderInfoLog(s));
            return s;
        }
        var p = gl.createProgram();
        gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
        gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('프로그램: ' + gl.getProgramInfoLog(p));
        var u = {}, names = ['u_m', 'u_t', 'u_o', 'u_res', 'u_c', 'u_k', 'u_tiny', 'u_ps', 'u_minpx'];
        for (var i = 0; i < names.length; i++) u[names[i]] = gl.getUniformLocation(p, names[i]);
        return { p: p, u: u, a_p: gl.getAttribLocation(p, 'a_p'), a_s: gl.getAttribLocation(p, 'a_s'),
            a_seg: gl.getAttribLocation(p, 'a_seg'), a_x: gl.getAttribLocation(p, 'a_x') };
    }

    function glInit() {
        if (GL.gl) return GL.gl;
        if (GL.broken) return null;
        try {
            if (typeof document === 'undefined' || !document.createElement || (root && root.BSA_DXF_VIEW_NO_GL)) { GL.broken = true; return null; }
            var cv = document.createElement('canvas');
            var gl = cv.getContext('webgl', { antialias: true, stencil: true, alpha: true, premultipliedAlpha: true,
                preserveDrawingBuffer: true, depth: false, failIfMajorPerformanceCaveat: true });
            if (!gl) { GL.broken = true; return null; }
            cv.addEventListener('webglcontextlost', function (ev) {
                try { ev.preventDefault(); } catch (e) { /* ignore */ }
                GL.broken = true; GL.gl = null; GL.data = null;
                if (typeof console !== 'undefined' && console.warn) console.warn('[DXF 화면] GPU 그리기를 잃음 — CPU로 그림');
                if (typeof GL.onLost === 'function') GL.onLost();
            });
            GL.progs = {
                plain: glCompile(gl, VS_PLAIN, FS_COLOR),
                point: glCompile(gl, VS_POINT, FS_COLOR),
                wide: glCompile(gl, VS_WIDE, FS_COLOR)
            };
            GL.quad = gl.createBuffer();
            GL.canvas = cv; GL.gl = gl;
            return gl;
        } catch (e) {
            if (typeof console !== 'undefined' && console.warn) console.warn('[DXF 화면] GPU 그리기 준비 실패 — CPU로 그림', e);
            GL.broken = true; GL.gl = null;
            return null;
        }
    }

    function isConvexRing(coords, s, cnt) {
        var sign = 0;
        for (var i = 0; i < cnt; i++) {
            var i1 = (i + 1) % cnt, i2 = (i + 2) % cnt;
            var ax = coords[s + i1 * 2] - coords[s + i * 2], ay = coords[s + i1 * 2 + 1] - coords[s + i * 2 + 1];
            var bx = coords[s + i2 * 2] - coords[s + i1 * 2], by = coords[s + i2 * 2 + 1] - coords[s + i1 * 2 + 1];
            var cr = ax * by - ay * bx;
            if (Math.abs(cr) < 1e-9) continue;
            var sg = cr > 0 ? 1 : -1;
            if (!sign) sign = sg; else if (sg !== sign) return false;
        }
        return true;
    }

    /** 모델 → GPU 버퍼(한 번만). 채움: 볼록한 단일 다각형은 바로, 나머지 묶음은 스텐실(짝홀 규칙) */
    function glBuildData(gl, model) {
        var n = model.n, coords = model.coords, start = model.start, count = model.count, flags = model.flags;
        var widths = model.width, groups = model.group, bbox = model.bbox, baseLw = model.lw;
        var lwts = model.lwt, shades = model.shade;
        var hidden = model.hiddenMask;
        var p, cnt, s, q;
        // 굵게 그릴 선: 캐드 선 가중치(픽셀 굵기 → 음수로 표시) 또는 폴리선 폭(점)
        function wideOf(pp) {
            if (lwts && lwts[pp] > 25) { var px = lwtToPx(lwts[pp], 1); if (px > 1) return -px; }
            if (!ALL_LINES_HAIRLINE && widths[pp] > baseLw + 1e-3) return widths[pp];
            return 0;
        }
        // 1) 크기 세기
        var nLineV = 0, nWideSeg = 0, nPts = 0, nFillV = 0;
        for (p = 0; p < n; p++) {
            if (hidden && hidden[p]) continue;
            cnt = count[p];
            if (flags[p] & 2) { if (cnt >= 3) nFillV += (cnt - 2) * 3; continue; }
            if (cnt < 1) continue;
            nPts++;
            if (cnt < 2) continue;
            var segs0 = cnt - 1 + ((flags[p] & 1) ? 1 : 0);
            if (wideOf(p)) nWideSeg += segs0; else nLineV += segs0 * 2;
        }
        var lines = new Float32Array(nLineV * 2), pts = new Float32Array(nPts * 3);
        var wide = new Float32Array(nWideSeg * 6 * 7), fill = new Float32Array(nFillV * 2);
        var li = 0, pi = 0, wi = 0, fi = 0;
        var WV = [[0, -1], [0, 1], [1, 1], [0, -1], [1, 1], [1, -1]];
        var convexEnd = 0; // 채움 버퍼 앞쪽 = 볼록 단일 다각형(스텐실 없이 한 번에)
        // 묶음별로 모은다: 볼록 단일 다각형은 앞으로, 나머지는 묶음 범위로
        var stencilRanges = [];
        var fillTmp = [];
        // 2) 선·점
        for (p = 0; p < n; p++) {
            if (hidden && hidden[p]) continue;
            cnt = count[p];
            if (flags[p] & 2) continue;
            if (cnt < 1) continue;
            s = start[p] * 2;
            var bw = bbox[p * 4 + 2] - bbox[p * 4], bh = bbox[p * 4 + 3] - bbox[p * 4 + 1];
            pts[pi++] = coords[s]; pts[pi++] = coords[s + 1]; pts[pi++] = Math.max(bw, bh);
            if (cnt < 2) continue;
            var wv = wideOf(p), isWide = wv !== 0;
            var last = cnt - 1 + ((flags[p] & 1) ? 1 : 0);
            for (q = 0; q < last; q++) {
                var q1 = (q + 1) % cnt;
                var x0 = coords[s + q * 2], y0 = coords[s + q * 2 + 1], x1 = coords[s + q1 * 2], y1 = coords[s + q1 * 2 + 1];
                if (!isWide) { lines[li++] = x0; lines[li++] = y0; lines[li++] = x1; lines[li++] = y1; continue; }
                for (var v = 0; v < 6; v++) {
                    wide[wi++] = x0; wide[wi++] = y0; wide[wi++] = x1; wide[wi++] = y1;
                    wide[wi++] = WV[v][1]; wide[wi++] = WV[v][0]; wide[wi++] = wv;
                }
            }
        }
        // 3) 채움 — 묶음(group)별
        p = 0;
        while (p < n) {
            if (!(flags[p] & 2)) { p++; continue; }
            var g = groups[p];
            var vis = [];
            while (p < n && (flags[p] & 2) && groups[p] === g) {
                if (!(hidden && hidden[p])) vis.push(p);
                p++;
            }
            if (!vis.length) continue;
            var single = (vis.length === 1) && count[vis[0]] >= 3 && isConvexRing(coords, start[vis[0]] * 2, count[vis[0]]);
            fillTmp.push({ list: vis, convex: single, shade: shades ? shades[vis[0]] : 128 });
        }
        var emitFan = function (pp) {
            var c0 = count[pp], s0 = start[pp] * 2;
            for (var k2 = 1; k2 < c0 - 1; k2++) {
                fill[fi++] = coords[s0]; fill[fi++] = coords[s0 + 1];
                fill[fi++] = coords[s0 + k2 * 2]; fill[fi++] = coords[s0 + k2 * 2 + 1];
                fill[fi++] = coords[s0 + k2 * 2 + 2]; fill[fi++] = coords[s0 + k2 * 2 + 3];
            }
        };
        // 밝기별로 나눠 담는다(밝은 것 먼저 = 연한 해치 위에 진한 채움). 밝기마다 { 밝기, 볼록 범위, 스텐실 범위 }
        var shadeList = [];
        fillTmp.forEach(function (r0) { if (shadeList.indexOf(r0.shade) < 0) shadeList.push(r0.shade); });
        shadeList.sort(function (x, y) { return y - x; });
        var fillParts = [];
        shadeList.forEach(function (shv) {
            var part = { shade: shv, convexFrom: fi / 2, convexCount: 0, stencil: [] };
            for (var a1 = 0; a1 < fillTmp.length; a1++) if (fillTmp[a1].convex && fillTmp[a1].shade === shv) emitFan(fillTmp[a1].list[0]);
            part.convexCount = fi / 2 - part.convexFrom;
            for (var a2 = 0; a2 < fillTmp.length; a2++) {
                var r = fillTmp[a2];
                if (r.convex || r.shade !== shv) continue;
                var first = fi / 2;
                for (var li2 = 0; li2 < r.list.length; li2++) {
                    var pp2 = r.list[li2];
                    if (count[pp2] >= 3) emitFan(pp2);
                }
                if (fi / 2 > first) part.stencil.push(first, fi / 2 - first);
            }
            fillParts.push(part);
        });
        convexEnd = 0;
        var mk = function (arr) {
            if (!arr.length) return null;
            var b = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
            return b;
        };
        return {
            model: model,
            rev: model._rev || 0,
            lines: mk(lines), nLines: li / 2,
            pts: mk(pts), nPts: pi / 3,
            wide: mk(wide), nWide: wi / 7,
            fill: mk(fill.subarray(0, fi)), nConvex: convexEnd, stencil: stencilRanges, fillParts: fillParts
        };
    }

    function glSetCommon(gl, pr, M, W, H, ox, oy) {
        gl.useProgram(pr.p);
        gl.uniform4f(pr.u.u_m, M[0], M[1], M[2], M[3]);
        gl.uniform2f(pr.u.u_t, M[0] * ox + M[2] * oy + M[4], M[1] * ox + M[3] * oy + M[5]);
        gl.uniform2f(pr.u.u_o, ox, oy);
        gl.uniform2f(pr.u.u_res, W, H);
    }

    function glAttrib(gl, loc, size, stride, offset) {
        if (loc < 0) return;
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
    }

    function glOffAttribs(gl) {
        var max = gl.getParameter(gl.MAX_VERTEX_ATTRIBS);
        for (var i = 0; i < Math.min(max, 4); i++) gl.disableVertexAttribArray(i);
    }

    /** 선·채움·점을 GL 캔버스(W×H)에 그린다. 성공하면 GL 캔버스, 아니면 null */
    function glDraw(model, M, W, H) {
        var gl = glInit();
        if (!gl) return null;
        try {
            var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            if (!GL.data || GL.data.model !== model || GL.data.rev !== (model._rev || 0)) {
                if (GL.data) {
                    ['lines', 'pts', 'wide', 'fill'].forEach(function (key) { if (GL.data[key]) gl.deleteBuffer(GL.data[key]); });
                }
                GL.data = null;
                GL.data = glBuildData(gl, model);
            }
            var D = GL.data;
            if (GL.canvas.width !== W) GL.canvas.width = W;
            if (GL.canvas.height !== H) GL.canvas.height = H;
            gl.viewport(0, 0, W, H);
            gl.disable(gl.BLEND);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.STENCIL_TEST);
            gl.colorMask(true, true, true, true);
            gl.clearColor(0, 0, 0, 0);
            gl.clearStencil(0);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
            // 정밀도: 화면 가운데의 쪽 좌표를 원점으로 빼고 그린다(크게 확대해도 선이 흔들리지 않게)
            var det = M[0] * M[3] - M[1] * M[2];
            var cx = W / 2 - M[4], cy = H / 2 - M[5];
            var ox = (M[3] * cx - M[2] * cy) / det, oy = (-M[1] * cx + M[0] * cy) / det;
            var k = Math.sqrt(Math.abs(det)) || 1;
            var P = GL.progs;
            glOffAttribs(gl);

            // 쪽(종이) 흰 바탕
            var pw = model.pageW, ph = model.pageH;
            gl.bindBuffer(gl.ARRAY_BUFFER, GL.quad);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, pw, 0, 0, ph, pw, ph]), gl.DYNAMIC_DRAW);
            glSetCommon(gl, P.plain, M, W, H, ox, oy);
            glAttrib(gl, P.plain.a_p, 2, 0, 0);
            gl.uniform4f(P.plain.u.u_c, 1, 1, 1, 1);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

            // 1) 채움(회색)
            if (D.fill) {
                gl.bindBuffer(gl.ARRAY_BUFFER, D.fill);
                glAttrib(gl, P.plain.a_p, 2, 0, 0);
                D.fillParts.forEach(function (FP) {
                    var cv = FP.shade / 255;
                    gl.uniform4f(P.plain.u.u_c, cv, cv, cv, 1);
                    if (FP.convexCount) gl.drawArrays(gl.TRIANGLES, FP.convexFrom, FP.convexCount);
                    var SR = FP.stencil;
                    if (SR.length) {
                        gl.enable(gl.STENCIL_TEST);
                        for (var si = 0; si < SR.length; si += 2) {
                            gl.colorMask(false, false, false, false);
                            gl.stencilFunc(gl.ALWAYS, 0, 1);
                            gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
                            gl.drawArrays(gl.TRIANGLES, SR[si], SR[si + 1]);
                            gl.colorMask(true, true, true, true);
                            gl.stencilFunc(gl.NOTEQUAL, 0, 1);
                            gl.stencilOp(gl.KEEP, gl.KEEP, gl.ZERO);
                            gl.drawArrays(gl.TRIANGLES, SR[si], SR[si + 1]);
                        }
                        gl.disable(gl.STENCIL_TEST);
                    }
                });
            }
            // 2) 기본 선 — 1픽셀
            if (D.lines) {
                gl.bindBuffer(gl.ARRAY_BUFFER, D.lines);
                glAttrib(gl, P.plain.a_p, 2, 0, 0);
                gl.uniform4f(P.plain.u.u_c, 0, 0, 0, 1);
                gl.drawArrays(gl.LINES, 0, D.nLines);
            }
            glOffAttribs(gl);
            // 굵은 폴리선 — 실제 폭(최소 1픽셀)
            if (D.wide) {
                glSetCommon(gl, P.wide, M, W, H, ox, oy);
                gl.bindBuffer(gl.ARRAY_BUFFER, D.wide);
                glAttrib(gl, P.wide.a_seg, 4, 28, 0);
                glAttrib(gl, P.wide.a_x, 3, 28, 16);
                gl.uniform1f(P.wide.u.u_k, k);
                gl.uniform1f(P.wide.u.u_minpx, 1);
                gl.uniform4f(P.wide.u.u_c, 0, 0, 0, 1);
                gl.drawArrays(gl.TRIANGLES, 0, D.nWide);
                glOffAttribs(gl);
            }
            // 화면에서 점처럼 작은 것 — 1픽셀 점(선으로는 안 보일 수 있어서)
            if (D.pts) {
                glSetCommon(gl, P.point, M, W, H, ox, oy);
                gl.bindBuffer(gl.ARRAY_BUFFER, D.pts);
                glAttrib(gl, P.point.a_p, 2, 12, 0);
                glAttrib(gl, P.point.a_s, 1, 12, 8);
                gl.uniform1f(P.point.u.u_k, k);
                gl.uniform1f(P.point.u.u_tiny, 0.6);
                gl.uniform1f(P.point.u.u_ps, 1);
                gl.uniform4f(P.point.u.u_c, 0, 0, 0, 1);
                gl.drawArrays(gl.POINTS, 0, D.nPts);
                glOffAttribs(gl);
            }
            var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
            GL.lastMs = t1 - t0;
            return GL.canvas;
        } catch (e) {
            if (typeof console !== 'undefined' && console.warn) console.warn('[DXF 화면] GPU 그리기 실패 — CPU로 그림', e);
            GL.broken = true; GL.gl = null; GL.data = null;
            return null;
        }
    }

    // ───────────────────────── 화면 연결: 모델 보관 + 그린 결과 재사용 ─────────────────────────

    // ───────── 일반 PDF 도면을 벡터 화면으로(2026-12-21) ─────────
    // 예전에 PDF로 올린 도면은 /BSADxf 표시가 없어 그림(JPEG)으로만 보였다. pdf.js 로 첫 쪽의 선·채움·글자를 읽어
    // DXF 와 같은 모델을 만들어 준다. 원본 PDF 는 건드리지 않는다. 색은 버리고(선은 검정, 채움은 밝기만) 이미지는 그리지 않는다.
    // 쪽의 큰 부분이 이미지(스캔 도면)이거나 선이 거의 없으면 null — 지금처럼 그림으로 본다.
    // 끄기: BSA_PDF_VECTOR.legacyPdfVector = false
    var LEGACY_MAX_VERTS = 3000000;
    var LEGACY_MIN_POLYS = 300; // 이보다 선이 적으면 도면이 아니라 문서(성적서·보고서)로 본다

    function mulM(m1, m2) { // m1 먼저, m2 나중: 점 p' = p · m1 · m2 (PDF 행렬 곱 순서)
        return [
            m1[0] * m2[0] + m1[1] * m2[2], m1[0] * m2[1] + m1[1] * m2[3],
            m1[2] * m2[0] + m1[3] * m2[2], m1[2] * m2[1] + m1[3] * m2[3],
            m1[4] * m2[0] + m1[5] * m2[2] + m2[4], m1[4] * m2[1] + m1[5] * m2[3] + m2[5]
        ];
    }

    function pdfBytesFromDataUrl(url) {
        var i = url.indexOf(',');
        if (i < 0) return null;
        var bin = atob(url.slice(i + 1));
        var out = new Uint8Array(bin.length);
        for (var k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
        return out;
    }

    function grayOfRgb(r, g, b) { // 0~255 입력 → 0~1
        return Math.max(0, Math.min(1, (0.299 * r + 0.587 * g + 0.114 * b) / 255));
    }

    async function extractLegacyPdfModel(pdfDataUrl) {
        var lib = root && root.pdfjsLib;
        if (!lib || typeof lib.getDocument !== 'function' || !lib.OPS) return null;
        if (root.BSA_PDF_VECTOR && root.BSA_PDF_VECTOR.legacyPdfVector === false) return null;
        if (typeof atob !== 'function') return null;
        var bytes = pdfBytesFromDataUrl(String(pdfDataUrl || ''));
        if (!bytes || bytes.length < 8) return null;
        var OPS = lib.OPS;
        var task = lib.getDocument({ data: bytes, isEvalSupported: false });
        var doc = null;
        try {
            doc = await task.promise;
            var page = await doc.getPage(1);
            var vp = page.getViewport({ scale: 1 });
            var pageW = vp.width, pageH = vp.height;
            if (!(pageW > 0) || !(pageH > 0)) return null;
            var pageArea = pageW * pageH;
            var opList = await page.getOperatorList();
            var fnArr = opList.fnArray, argArr = opList.argsArray;

            var cap = 1 << 16, coords = new Float32Array(cap), nc = 0;
            var pcap = 1 << 12, n = 0;
            var start = new Uint32Array(pcap), count = new Uint32Array(pcap), flags = new Uint8Array(pcap);
            var width = new Float32Array(pcap), group = new Uint32Array(pcap), shade = new Uint8Array(pcap);
            function growPolys() {
                pcap *= 2;
                var s2 = new Uint32Array(pcap); s2.set(start); start = s2;
                var c2 = new Uint32Array(pcap); c2.set(count); count = c2;
                var f2 = new Uint8Array(pcap); f2.set(flags); flags = f2;
                var w2 = new Float32Array(pcap); w2.set(width); width = w2;
                var g2 = new Uint32Array(pcap); g2.set(group); group = g2;
                var h2 = new Uint8Array(pcap); h2.set(shade); shade = h2;
            }

            var ctm = vp.transform.slice(), stack = [];
            var lineW = 1, fillGray = 0, groupId = 0, imageArea = 0, minW = Infinity;
            var subs = []; // 지금 만들고 있는 경로: [{ pts:[x,y,...], closed }]
            var cur = null, curX = 0, curY = 0;

            function tp(x, y) { // 사용자 좌표 → 쪽 좌표(왼쪽 아래 원점, y 위쪽)
                return [ctm[0] * x + ctm[2] * y + ctm[4], pageH - (ctm[1] * x + ctm[3] * y + ctm[5])];
            }
            function begin(x, y) {
                var p = tp(x, y);
                cur = { pts: [p[0], p[1]], closed: false };
                subs.push(cur);
                curX = x; curY = y;
            }
            function lineTo(x, y) {
                if (!cur) { begin(x, y); return; }
                var p = tp(x, y);
                cur.pts.push(p[0], p[1]);
                curX = x; curY = y;
            }
            function curveTo(x1, y1, x2, y2, x3, y3) {
                if (!cur) begin(x1, y1);
                var p0 = tp(curX, curY), p1 = tp(x1, y1), p2 = tp(x2, y2), p3 = tp(x3, y3);
                var poly = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
                var segs = Math.max(4, Math.min(48, Math.ceil(poly / Math.max(pageW, pageH) * 400)));
                for (var s = 1; s <= segs; s++) {
                    var t = s / segs, u = 1 - t;
                    var b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t;
                    cur.pts.push(b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0], b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1]);
                }
                curX = x3; curY = y3;
            }
            function closePath() {
                if (cur && cur.pts.length >= 4) { cur.closed = true; var sx = cur.pts[0], sy = cur.pts[1]; cur.sx = sx; cur.sy = sy; }
                cur = null;
            }
            function addPoly(pts, closed, isFill, w, g) {
                var cnt = pts.length >> 1;
                if (cnt < 2) return;
                if (n >= pcap) growPolys();
                if (nc + pts.length > cap) { while (nc + pts.length > cap) cap *= 2; var a2 = new Float32Array(cap); a2.set(coords.subarray(0, nc)); coords = a2; }
                start[n] = nc >> 1; count[n] = cnt;
                flags[n] = (closed ? 1 : 0) | (isFill ? 2 : 0);
                width[n] = w; group[n] = isFill ? groupId : 0; shade[n] = isFill ? Math.round(g * 255) : 0;
                for (var i = 0; i < pts.length; i++) coords[nc++] = pts[i];
                n++;
            }
            var detScale = function () { return Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) || 1; };
            function paint(doFill, doStroke, close) {
                if (close) subs.forEach(function (s) { if (s.pts.length >= 4) s.closed = true; });
                var drawFill = doFill && fillGray < 0.97; // 흰 채움(배경 가림)은 건너뛴다
                if (drawFill) {
                    groupId++;
                    subs.forEach(function (s) { if (s.pts.length >= 6) addPoly(s.pts, true, true, 0, fillGray); });
                }
                if (doStroke) {
                    var w = Math.max(0.05, lineW * detScale());
                    if (w < minW) minW = w;
                    subs.forEach(function (s) { addPoly(s.pts, s.closed, false, w, 0); });
                }
                subs = []; cur = null;
                if (nc >> 1 > LEGACY_MAX_VERTS) throw new Error('too-many-vertices');
            }

            for (var oi = 0; oi < fnArr.length; oi++) {
                var fn = fnArr[oi], a = argArr[oi];
                switch (fn) {
                    case OPS.save: stack.push([ctm.slice(), lineW, fillGray]); break;
                    case OPS.restore: if (stack.length) { var st = stack.pop(); ctm = st[0]; lineW = st[1]; fillGray = st[2]; } break;
                    case OPS.transform: ctm = mulM(a, ctm); break;
                    case OPS.setLineWidth: lineW = a[0]; break;
                    case OPS.setFillGray: fillGray = Math.max(0, Math.min(1, a[0] > 1 ? a[0] / 255 : a[0])); break;
                    case OPS.setFillRGBColor: fillGray = grayOfRgb(a[0], a[1], a[2]); break;
                    case OPS.setFillCMYKColor: { var kk = 1 - Math.min(1, a[3]); fillGray = kk * (1 - Math.min(1, a[0])) * 0.3 + kk * (1 - Math.min(1, a[1])) * 0.59 + kk * (1 - Math.min(1, a[2])) * 0.11; break; }
                    case OPS.constructPath: {
                        var sub = a[0], cs = a[1], ci = 0;
                        for (var si = 0; si < sub.length; si++) {
                            switch (sub[si]) {
                                case OPS.moveTo: begin(cs[ci], cs[ci + 1]); ci += 2; break;
                                case OPS.lineTo: lineTo(cs[ci], cs[ci + 1]); ci += 2; break;
                                case OPS.curveTo: curveTo(cs[ci], cs[ci + 1], cs[ci + 2], cs[ci + 3], cs[ci + 4], cs[ci + 5]); ci += 6; break;
                                case OPS.curveTo2: curveTo(curX, curY, cs[ci], cs[ci + 1], cs[ci + 2], cs[ci + 3]); ci += 4; break;
                                case OPS.curveTo3: curveTo(cs[ci], cs[ci + 1], cs[ci + 2], cs[ci + 3], cs[ci + 2], cs[ci + 3]); ci += 4; break;
                                case OPS.closePath: closePath(); break;
                                case OPS.rectangle: {
                                    var rx = cs[ci], ry = cs[ci + 1], rw = cs[ci + 2], rh = cs[ci + 3]; ci += 4;
                                    begin(rx, ry); lineTo(rx + rw, ry); lineTo(rx + rw, ry + rh); lineTo(rx, ry + rh); closePath();
                                    break;
                                }
                                default: break;
                            }
                        }
                        break;
                    }
                    case OPS.stroke: paint(false, true, false); break;
                    case OPS.closeStroke: paint(false, true, true); break;
                    case OPS.fill: case OPS.eoFill: paint(true, false, true); break;
                    case OPS.fillStroke: case OPS.eoFillStroke: paint(true, true, false); break;
                    case OPS.closeFillStroke: case OPS.closeEOFillStroke: paint(true, true, true); break;
                    case OPS.endPath: subs = []; cur = null; break;
                    case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintJpegXObject:
                    case OPS.paintImageMaskXObject: case OPS.paintImageXObjectRepeat: {
                        var ia = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]);
                        // 이미지 마스크는 도장·작은 표시가 많아 면적만 센다. 쪽 면적의 일정 비율 이상이면 스캔 도면으로 본다.
                        if (fn !== OPS.paintImageMaskXObject) imageArea += ia;
                        break;
                    }
                    default: break;
                }
            }
            if (imageArea > pageArea * 0.2) return null; // 스캔·사진 도면
            if (n < LEGACY_MIN_POLYS) return null;

            var bbox = new Float32Array(n * 4);
            for (var p = 0; p < n; p++) {
                var s0 = start[p] * 2, e0 = s0 + count[p] * 2;
                var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
                for (var q = s0; q < e0; q += 2) {
                    var x = coords[q], y = coords[q + 1];
                    if (x < x0) x0 = x; if (x > x1) x1 = x;
                    if (y < y0) y0 = y; if (y > y1) y1 = y;
                }
                bbox[p * 4] = x0; bbox[p * 4 + 1] = y0; bbox[p * 4 + 2] = x1; bbox[p * 4 + 3] = y1;
            }

            // 글자(진짜 글꼴 글자만 — 윤곽선으로 그려진 글자는 위 선 자료에 이미 들어 있다)
            var texts = [];
            try {
                var tc = await page.getTextContent();
                var items = tc.items || [];
                for (var ti = 0; ti < items.length && texts.length < 60000; ti++) {
                    var it = items[ti];
                    var str = String(it.str || '').replace(/[\u0000-\u001f]/g, '');
                    if (!str.trim() || !it.transform) continue;
                    var tm = mulM(it.transform, vp.transform);
                    var fsz = Math.hypot(tm[2], tm[3]);
                    if (!(fsz > 0) || !isFinite(fsz)) continue;
                    var ang = -Math.atan2(tm[1], tm[0]) * 180 / Math.PI;
                    texts.push([Math.round(tm[4] * 100) / 100, Math.round((pageH - tm[5]) * 100) / 100, Math.round(fsz * CAP_RATIO * 1000) / 1000, Math.round(ang * 100) / 100, 0, 0, str]);
                }
            } catch (te) { /* 글자 없이 선만 */ }

            return {
                n: n, coords: coords.subarray(0, nc), start: start.subarray(0, n), count: count.subarray(0, n),
                flags: flags.subarray(0, n), width: width.subarray(0, n), group: group.subarray(0, n), bbox: bbox,
                shade: shade.subarray(0, n), lwt: null, lw: isFinite(minW) ? minW : 0.25,
                pageW: pageW, pageH: pageH, texts: texts, _legacyPdf: true
            };
        } finally {
            try { if (doc && doc.destroy) doc.destroy(); else if (task && task.destroy) task.destroy(); } catch (_e) { /* ignore */ }
        }
    }

    var MAX_MODELS = 3;
    var models = new Map(); // key → { sig, model|null }
    var inflight = new Map();

    function sigOf(pdfDataUrl) {
        var s = String(pdfDataUrl || '');
        return s.length + ':' + s.slice(-48);
    }

    /** 이 층 모델(이미 읽어 둔 것만) | null */
    function getModel(key, pdfDataUrl) {
        var ent = models.get(key);
        if (!ent || !ent.model) return null;
        if (pdfDataUrl && ent.sig !== sigOf(pdfDataUrl)) return null;
        return ent.model;
    }

    // ───────── 작업 스레드(2026-11-16): PDF 풀기·선 읽기를 다른 코어에서(화면이 멈칫하지 않게). 안 되면 예전 길 ─────────
    var IS_PAGE = typeof document !== 'undefined';
    var SELF_SRC = (IS_PAGE && document.currentScript && document.currentScript.src) || '';
    var mWorker = null, mWorkerBroken = false, mSeq = 0;
    var mJobs = new Map();

    function failModelWorker(err) {
        mWorkerBroken = true;
        try { if (mWorker) mWorker.terminate(); } catch (e) { /* ignore */ }
        mWorker = null;
        mJobs.forEach(function (j) { clearTimeout(j.timer); j.reject(err || new Error('dxf worker 실패')); });
        mJobs.clear();
    }

    /** 모델 | null(DXF로 만든 PDF가 아님). 작업 스레드를 못 쓰면 undefined(→ 화면 스레드에서 읽는다) */
    function modelInWorker(pdfDataUrl) {
        if (mWorkerBroken || !IS_PAGE || !SELF_SRC || typeof Worker === 'undefined' || (root && root.BSA_DXF_VIEW_NO_WORKER)) return Promise.resolve(undefined);
        if (!mWorker) {
            try {
                var qi = SELF_SRC.indexOf('?');
                var q = qi >= 0 ? SELF_SRC.slice(qi) : '';
                mWorker = new Worker(new URL('dxf-view-worker.js' + q, SELF_SRC).href);
                mWorker.onmessage = function (ev) {
                    var m = ev.data || {};
                    var j = mJobs.get(m.id);
                    if (!j) return;
                    mJobs.delete(m.id);
                    clearTimeout(j.timer);
                    if (m.ok) j.resolve(m.model || null); else j.reject(new Error(m.error || 'dxf worker 오류'));
                };
                mWorker.onerror = function (e) { failModelWorker(new Error((e && e.message) || 'dxf worker 로드 실패')); };
                mWorker.postMessage({ type: 'init', urls: { toPdf: new URL('dxf-to-pdf.js' + q, SELF_SRC).href, view: SELF_SRC } });
            } catch (e) {
                mWorkerBroken = true; mWorker = null;
                return Promise.resolve(undefined);
            }
        }
        return new Promise(function (resolve, reject) {
            var id = ++mSeq;
            var timer = setTimeout(function () {
                if (!mJobs.has(id)) return;
                mJobs.delete(id);
                reject(new Error('dxf worker 시간 초과'));
            }, 60000);
            mJobs.set(id, { resolve: resolve, reject: reject, timer: timer });
            mWorker.postMessage({ type: 'model', id: id, pdfDataUrl: pdfDataUrl });
        });
    }

    /** dataURL → 모델 | null — 작업 스레드(dxf-view-worker.js)가 부른다 */
    async function modelFromDataUrl(pdfDataUrl) {
        var P = root && root.BSA && root.BSA.dxfToPdf;
        if (!P || typeof P.dataUrlToBytes !== 'function') throw new Error('dxfToPdf 없음');
        var bytes = P.dataUrlToBytes(pdfDataUrl);
        if (!bytes || !findTaggedStream(bytes, 'Paths')) return null;
        var meta = P.parseMetaFromKeywords(P.scanKeywordsFromBytes(bytes));
        return meta ? await buildModelFromPdfBytes(bytes, meta) : null;
    }

    /** PDF dataURL에서 모델을 읽어 보관한다. DXF로 만든 PDF가 아니면 null. 절대 던지지 않는다 */
    function ensureModel(key, pdfDataUrl) {
        if (!key || typeof pdfDataUrl !== 'string') return Promise.resolve(null);
        var sig = sigOf(pdfDataUrl);
        var ent = models.get(key);
        if (ent && ent.sig === sig) return Promise.resolve(ent.model);
        var jobKey = key + '|' + sig;
        if (inflight.has(jobKey)) return inflight.get(jobKey);
        var job = (async function () {
            var model = null;
            var viaWorker = false;
            try {
                var wm = await modelInWorker(pdfDataUrl);
                if (wm !== undefined) { model = wm; viaWorker = true; }
            } catch (we) {
                if (typeof console !== 'undefined' && console.warn) console.warn('[DXF 화면] 작업 스레드 실패 — 화면 스레드에서 다시', we);
            }
            if (!viaWorker) try {
                var P = root && root.BSA && root.BSA.dxfToPdf;
                if (P && typeof P.dataUrlToBytes === 'function') {
                    var bytes = P.dataUrlToBytes(pdfDataUrl);
                    // 일반 캐드 PDF는 여기서 바로 끝난다(표시 글자만 한 번 훑음). pdf-lib로 통째 여는 길
                    // (readMetaFromPdfBytes)은 쓰지 않는다 — 큰 PDF 층을 열 때마다 화면이 멈칫하면 안 된다.
                    if (bytes && findTaggedStream(bytes, 'Paths')) {
                        var meta = P.parseMetaFromKeywords(P.scanKeywordsFromBytes(bytes));
                        if (meta) model = await buildModelFromPdfBytes(bytes, meta);
                    }
                }
            } catch (e) {
                if (typeof console !== 'undefined' && console.warn) console.warn('[DXF 화면] 벡터 자료 읽기 실패 — 그림으로 표시', e);
                model = null;
            }
            // 표시가 없는 일반 PDF 도면: 화면 스레드에서 pdf.js 로 선·글자를 읽어 벡터로 보여 준다(2026-12-21)
            if (!model && IS_PAGE) {
                try { model = await extractLegacyPdfModel(pdfDataUrl); } catch (le) {
                    if (typeof console !== 'undefined' && console.warn) console.warn('[PDF 벡터] 읽기 실패 — 그림으로 표시', le);
                    model = null;
                }
            }
            models.delete(key);
            models.set(key, { sig: sig, model: model });
            while (models.size > MAX_MODELS) models.delete(models.keys().next().value);
            return model;
        })();
        inflight.set(jobKey, job);
        job.then(function () { inflight.delete(jobKey); }, function () { inflight.delete(jobKey); });
        return job;
    }

    function dropModel(key) { if (key) models.delete(key); else models.clear(); }

    var cache = { canvas: null, model: null, M: null, W: 0, H: 0, ms: 0 };
    var settleTimer = null;
    var forceNext = false;
    var FAST_MS = 28; // 이보다 빨리 그려지면 움직이는 동안에도 매번 새로 그린다

    // 쪽 전체 그림(화면맞춤 근처용). kReq = 그릴 때의 배율(점 → 화면 픽셀), M0 = 쪽 점 → 이 그림 픽셀
    var ov = { canvas: null, model: null, M0: null, kReq: 0, W: 0, H: 0, ms: 0 };
    var OV_NEAR_FIT = 1.35; // 화면맞춤 배율의 이 배까지는 쪽 전체 그림을 쓴다

    /** R = M × C⁻¹ (C로 그린 그림의 픽셀 → 지금 화면 픽셀) */
    function relMatrix(M, C) {
        var cdet = C[0] * C[3] - C[1] * C[2];
        var i0 = C[3] / cdet, i1 = -C[1] / cdet, i2 = -C[2] / cdet, i3 = C[0] / cdet;
        var i4 = -(i0 * C[4] + i2 * C[5]), i5 = -(i1 * C[4] + i3 * C[5]);
        return [
            M[0] * i0 + M[2] * i1, M[1] * i0 + M[3] * i1,
            M[0] * i2 + M[2] * i3, M[1] * i2 + M[3] * i3,
            M[0] * i4 + M[2] * i5 + M[4], M[1] * i4 + M[3] * i5 + M[5]
        ];
    }

    /** 배율이 1이고 90° 단위 회전이면 정수 픽셀에 맞춘다(번지지 않게 그대로 복사) */
    function snapToPixels(R) {
        var near = function (v, t) { return Math.abs(v - t) < 0.004; };
        var axis = (near(Math.abs(R[0]), 1) && near(R[1], 0) && near(R[2], 0) && near(Math.abs(R[3]), 1))
            || (near(R[0], 0) && near(Math.abs(R[1]), 1) && near(Math.abs(R[2]), 1) && near(R[3], 0));
        if (!axis) return R;
        return [Math.round(R[0]), Math.round(R[1]), Math.round(R[2]), Math.round(R[3]), Math.round(R[4]), Math.round(R[5])];
    }

    function blitWith(ctx, canvas, R) {
        ctx.save();
        ctx.setTransform(R[0], R[1], R[2], R[3], R[4], R[5]);
        ctx.drawImage(canvas, 0, 0);
        ctx.restore();
    }

    /** 쪽 전체를 배율 k로 한 장에 그린다(화면 회전과 무관하게 쪽 방향 그대로) */
    function buildOverview(model, k, W, H) {
        if (!ov.canvas) {
            ov.canvas = (typeof document !== 'undefined' && document.createElement) ? document.createElement('canvas') : null;
            if (!ov.canvas) return false;
        }
        var pw = model.pageW, ph = model.pageH;
        var kk = k;
        var maxArea = Math.min(Math.max(W * H * 2.2, 4e6), 48e6);
        if (pw * kk * ph * kk > maxArea) kk = Math.sqrt(maxArea / (pw * ph));
        kk = Math.min(kk, 16000 / pw, 16000 / ph);
        var ow = Math.max(1, Math.ceil(pw * kk)), oh = Math.max(1, Math.ceil(ph * kk));
        if (ov.canvas.width !== ow) ov.canvas.width = ow;
        if (ov.canvas.height !== oh) ov.canvas.height = oh;
        var octx = ov.canvas.getContext('2d');
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.clearRect(0, 0, ow, oh);
        var M0 = [kk, 0, 0, -kk, 0, ph * kk];
        var res = render(octx, model, M0, ow, oh, { minLinePx: 1 });
        ov.model = model; ov.rev = model._rev || 0; ov.M0 = M0; ov.kReq = k; ov.W = W; ov.H = H; ov.ms = res.ms;
        return true;
    }

    function sameMatrix(A, B) {
        if (!A || !B) return false;
        for (var i = 0; i < 6; i++) {
            var tol = i < 4 ? 1e-6 * (Math.abs(A[i]) + 1e-3) + 1e-9 : 0.01;
            if (Math.abs(A[i] - B[i]) > tol) return false;
        }
        return true;
    }

    /**
     * 도면 그림 좌표계로 변환이 걸려 있는 ctx에 모델을 그린다(app drawFloorPlanLayers가 부른다).
     * opts:
     *   fallback()       새로 그리기가 느린 도면에서, 움직이는 동안 밑에 깔 그림 그리기(래스터)
     *   darken(blit)     「도면 진하게」 — blit()을 몇 번 곱해 그리는 함수
     *   requestRedraw()  멈춘 뒤 선명하게 다시 그리도록 화면 갱신 요청
     * 반환: 그렸으면 true
     */
    function drawOnCanvas(ctx, model, imgW, imgH, opts) {
        opts = opts || {};
        if (!ctx || !model || !ctx.canvas || typeof ctx.getTransform !== 'function') return false;
        var W = ctx.canvas.width, H = ctx.canvas.height;
        if (!(W > 0) || !(H > 0) || !(imgW > 0) || !(imgH > 0)) return false;
        var T = ctx.getTransform();
        var kx = imgW / model.pageW, ky = imgH / model.pageH;
        var M = [T.a * kx, T.b * kx, -T.c * ky, -T.d * ky, T.e + T.c * imgH, T.f + T.d * imgH];
        if (!isFinite(M[0] + M[1] + M[2] + M[3] + M[4] + M[5]) || Math.abs(M[0] * M[3] - M[1] * M[2]) < 1e-12) return false;

        // 2026-11-20 GPU로 그릴 수 있으면 매 프레임 그대로 새로 그린다(옮겨 붙이기·멈춘 뒤 다시 그리기 없음)
        if (!GL.broken) {
            GL.onLost = opts.requestRedraw || null;
            var glCanvas = glDraw(model, M, W, H);
            if (glCanvas) {
                if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
                var vb = viewBounds(M, W, H);
                var blitGl = function () {
                    ctx.save();
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    ctx.drawImage(glCanvas, 0, 0);
                    ctx.restore();
                    drawTexts(ctx, model, M, vb.vx0, vb.vy0, vb.vx1, vb.vy1);
                };
                blitGl();
                if (typeof opts.darken === 'function') opts.darken(blitGl);
                return true;
            }
        }

        var rev = model._rev || 0;
        var fresh = cache.canvas && cache.model === model && cache.rev === rev && cache.W === W && cache.H === H && sameMatrix(cache.M, M);
        var stale = !fresh && cache.canvas && cache.model === model && cache.rev === rev && cache.M;

        // 2026-11-20 전체가 보이는 배율(화면맞춤 근처)은 쪽 전체를 한 장으로 그려 두고(ov) 옮겨 붙이기만 한다.
        // 예전엔 화면맞춤에서 움직이다 멈출 때마다 선 전부를 다시 그려(큰 도면은 수백 ms) 화면이 툭툭 멈췄고,
        // 확대하면(보이는 선이 적어) 빨라져서 「크게 확대했다 풀어야 렉이 줄어든다」고 느껴졌다.
        var k = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2]));
        var kFit = Math.min(W / model.pageW, H / model.pageH);
        var nearFit = k <= kFit * OV_NEAR_FIT;
        var ovModel = !!(ov.canvas && ov.model === model && ov.rev === rev);
        var ovExact = ovModel && ov.W === W && ov.H === H && Math.abs(k / ov.kReq - 1) <= 0.03;
        if (!fresh && !ovExact && nearFit && (!ovModel || forceNext || ov.ms <= FAST_MS)) {
            if (buildOverview(model, k, W, H)) { ovModel = true; ovExact = true; forceNext = false; }
        }
        if (!fresh && ovExact) {
            if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
            var RO = snapToPixels(relMatrix(M, ov.M0));
            var blitOv = function () { blitWith(ctx, ov.canvas, RO); };
            blitOv();
            if (typeof opts.darken === 'function') opts.darken(blitOv);
            return true;
        }

        if (!fresh && (!nearFit || !ovModel) && (!stale || forceNext || cache.ms <= FAST_MS)) {
            if (!cache.canvas) {
                cache.canvas = (typeof document !== 'undefined' && document.createElement) ? document.createElement('canvas') : null;
                if (!cache.canvas) return false;
            }
            if (cache.canvas.width !== W) cache.canvas.width = W;
            if (cache.canvas.height !== H) cache.canvas.height = H;
            var cctx = cache.canvas.getContext('2d');
            cctx.setTransform(1, 0, 0, 1, 0, 0);
            cctx.clearRect(0, 0, W, H);
            var res = render(cctx, model, M, W, H, { minLinePx: 1 });
            cache.model = model; cache.rev = rev; cache.M = M; cache.W = W; cache.H = H; cache.ms = res.ms;
            forceNext = false;
            fresh = true;
        }
        var blit;
        if (fresh) {
            if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
            blit = function () {
                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.drawImage(cache.canvas, 0, 0);
                ctx.restore();
            };
        } else {
            // 느린 도면: 움직이는 동안은 방금 그린 것을 옮겨·늘려 보여 주고, 멈추면 다시 그린다.
            // 밑에는 쪽 전체 그림(ov)을 깐다 — 없을 때만 래스터(큰 그림이면 매 프레임 무겁다)
            var Rov = ovModel ? relMatrix(M, ov.M0) : null;
            var R = stale ? relMatrix(M, cache.M) : null;
            if (!Rov && typeof opts.fallback === 'function') opts.fallback();
            blit = function () {
                if (Rov) blitWith(ctx, ov.canvas, Rov);
                if (R) blitWith(ctx, cache.canvas, R);
            };
            if (settleTimer) clearTimeout(settleTimer);
            settleTimer = setTimeout(function () {
                settleTimer = null;
                forceNext = true;
                if (typeof opts.requestRedraw === 'function') opts.requestRedraw();
            }, 90);
        }
        blit();
        if (typeof opts.darken === 'function') opts.darken(blit);
        return true;
    }

    function resetCache() {
        cache.model = null; cache.M = null; cache.ms = 0;
        ov.model = null; ov.M0 = null; ov.kReq = 0; ov.ms = 0;
        if (ov.canvas) { ov.canvas.width = 1; ov.canvas.height = 1; }
        if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
        forceNext = false;
    }

    var api = {
        findTaggedStream: findTaggedStream,
        inflate: inflate,
        parsePaths: parsePaths,
        parseTexts: parseTexts,
        buildModelFromPdfBytes: buildModelFromPdfBytes,
        extractLegacyPdfModel: extractLegacyPdfModel,
        modelFromDataUrl: modelFromDataUrl,
        render: render,
        getModel: getModel,
        ensureModel: ensureModel,
        dropModel: dropModel,
        drawOnCanvas: drawOnCanvas,
        resetCache: resetCache,
        lastRenderMs: function () { return cache.ms; },
        /** GPU로 그리는 중인가(true) / CPU(false) / 아직 모름(null) */
        usingGpu: function () { return GL.gl ? true : (GL.broken ? false : null); },
        lastGpuMs: function () { return GL.lastMs; }
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.dxfView = api; }
})(typeof window !== 'undefined' ? window : globalThis);
