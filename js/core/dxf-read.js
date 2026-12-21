/**
 * 캐드 DXF 읽기(2026-11-12) — 순수 모듈(화면 없음)
 * - decodeDxfBytes: 파일 바이트 → 글자(UTF-8 / $DWGCODEPAGE: 한글 cp949 등)
 * - parseDxf: 글자 → { header, layers, blocks, entities } (그룹 코드 짝 읽기)
 * - flattenDxf: 블록·호·곡선을 다 선분으로 펼친다(DXF 실좌표 그대로). PDF로 바꾸는 쪽(dxf-to-pdf.js)이 쓴다.
 * 설계: docs/cad-dxf-작업계획.md
 */
(function (root) {
    'use strict';

    // 솔리드 해치 채움 밝기(0 검정 ~ 1 흰색) — 연한 회색 (2026-12-02)
    var SOLID_HATCH_GRAY = 0.82;

    var SAVE_AS_ASCII = '캐드에서 「다른 이름으로 저장」→ 파일 형식 DXF(ASCII)로 저장한 뒤 다시 올려 주세요.';

    function userError(msg) {
        var e = new Error(msg);
        e.bsaUserMessage = msg;
        return e;
    }

    // ───────────────────────── 글자 풀기(인코딩) ─────────────────────────

    var CODEPAGE_TO_ENCODING = {
        ANSI_949: 'euc-kr', ANSI_1361: 'euc-kr',
        ANSI_1252: 'windows-1252', ANSI_1250: 'windows-1250', ANSI_1251: 'windows-1251',
        ANSI_1253: 'windows-1253', ANSI_1254: 'windows-1254', ANSI_1257: 'windows-1257',
        ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_950: 'big5', ANSI_874: 'windows-874'
    };

    function asciiPrefix(bytes, n) {
        var s = '';
        var len = Math.min(bytes.length, n);
        for (var i = 0; i < len; i++) s += String.fromCharCode(bytes[i]);
        return s;
    }

    function tryDecode(bytes, enc, fatal) {
        if (typeof TextDecoder === 'undefined') return null;
        try { return new TextDecoder(enc, { fatal: !!fatal }).decode(bytes); } catch (e) { return null; }
    }

    function latin1(bytes) {
        var out = [];
        for (var i = 0; i < bytes.length; i += 8192) {
            out.push(String.fromCharCode.apply(null, Array.prototype.slice.call(bytes.subarray(i, Math.min(bytes.length, i + 8192)))));
        }
        return out.join('');
    }

    /** 머리말(HEADER)에서 변수 하나 찾기(바이트를 latin1로 본 앞부분) */
    function sniffHeaderVar(head, name) {
        var re = new RegExp('\\$' + name + '\\s*\\r?\\n\\s*\\d+\\s*\\r?\\n([^\\r\\n]*)');
        var m = head.match(re);
        return m ? m[1].trim() : '';
    }

    /** 파일 바이트 → 글자. DWG·바이너리 DXF는 한국어 안내와 함께 오류 */
    function decodeDxfBytes(input) {
        var bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []);
        if (!bytes.length) throw userError('빈 파일입니다. ' + SAVE_AS_ASCII);
        var start = asciiPrefix(bytes, 32);
        if (/^AutoCAD Binary DXF/.test(start)) {
            throw userError('바이너리 DXF는 열 수 없습니다. ' + SAVE_AS_ASCII);
        }
        if (/^AC10\d\d/.test(start)) {
            var bin = false;
            for (var i = 6; i < Math.min(bytes.length, 128); i++) {
                var c = bytes[i];
                if (c === 0 || (c < 9) || (c > 13 && c < 32)) { bin = true; break; }
            }
            if (bin) throw userError('DWG 파일은 바로 열 수 없습니다. ' + SAVE_AS_ASCII);
        }
        // UTF-8 BOM
        if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
            return tryDecode(bytes.subarray(3), 'utf-8', false) || latin1(bytes.subarray(3));
        }
        var head = latin1(bytes.subarray(0, Math.min(bytes.length, 262144)));
        var ver = sniffHeaderVar(head, 'ACADVER');
        var cp = sniffHeaderVar(head, 'DWGCODEPAGE').toUpperCase();
        // AC1021(2007)부터는 UTF-8
        var vn = /^AC(\d{4})/.exec(ver);
        if (vn && parseInt(vn[1], 10) >= 1021) {
            return tryDecode(bytes, 'utf-8', false) || latin1(bytes);
        }
        var hasHigh = false;
        for (var j = 0; j < bytes.length; j++) { if (bytes[j] > 127) { hasHigh = true; break; } }
        if (!hasHigh) return latin1(bytes);
        var utf = tryDecode(bytes, 'utf-8', true);
        if (utf != null) return utf;
        var enc = CODEPAGE_TO_ENCODING[cp] || (cp ? null : 'euc-kr');
        if (!enc && /^ANSI_(\d+)$/.test(cp)) enc = 'windows-' + cp.slice(5);
        var out = (enc && tryDecode(bytes, enc, false)) || tryDecode(bytes, 'euc-kr', false) || tryDecode(bytes, 'windows-1252', false);
        return out != null ? out : latin1(bytes);
    }

    // ───────────────────────── 파싱 ─────────────────────────

    /** 글자 → [[코드, 값], …] */
    /**
     * 2026-12-03 보안 진단 C-2: 50~100MB DXF를 split으로 줄 배열(수백만 개 문자열)부터 만들면 메모리가 두 배로 들었다.
     * 줄을 앞에서부터 하나씩 잘라 읽는다. 결과는 예전 split(/\r\n|\r|\n/) 방식과 같다(test-dxf-read-pairs-stream.js).
     */
    function readPairs(text) {
        var s = String(text || '');
        var len = s.length;
        var pos = 0;
        var nextLf = -2, nextCr = -2;   // 다음 줄바꿈 위치 캐시(-2: 아직 안 찾음, -1: 없음)
        function nextLine() {
            if (pos > len) return null;
            if (nextLf !== -1 && nextLf < pos) nextLf = s.indexOf('\n', pos);
            if (nextCr !== -1 && nextCr < pos) nextCr = s.indexOf('\r', pos);
            var br = nextLf < 0 ? nextCr : (nextCr < 0 ? nextLf : Math.min(nextLf, nextCr));
            var line;
            if (br < 0) {
                line = s.slice(pos);
                pos = len + 1;
            } else {
                line = s.slice(pos, br);
                pos = br + ((s.charCodeAt(br) === 13 && s.charCodeAt(br + 1) === 10) ? 2 : 1);
            }
            return line;
        }
        var pairs = [];
        var cur = nextLine();
        while (cur !== null) {
            var v = nextLine();
            if (v === null) break;
            var codeStr = cur.trim();
            if (codeStr === '' && pos > len) break;   // 마지막 빈 줄
            var code = parseInt(codeStr, 10);
            if (!isFinite(code)) {
                // 줄이 하나 밀렸으면 한 줄 건너뛰어 다시 맞춘다
                cur = v;
                continue;
            }
            // 글자 값(1·2·3 등)은 앞 공백을 남기고 끝 공백만 뺀다
            v = (code >= 1 && code <= 9) || code === 100 || code === 102 || code === 999 ? v.replace(/\s+$/, '') : v.trim();
            pairs.push([code, v]);
            cur = nextLine();
        }
        return pairs;
    }

    function makeEntity(type) {
        return { type: type, pairs: [] };
    }

    /** 객체 목록 묶기: POLYLINE→VERTEX…SEQEND, INSERT→ATTRIB…SEQEND */
    function groupEntities(list) {
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var e = list[i];
            if (e.type === 'POLYLINE') {
                e.vertices = [];
                while (i + 1 < list.length && list[i + 1].type === 'VERTEX') e.vertices.push(list[++i]);
                if (i + 1 < list.length && list[i + 1].type === 'SEQEND') i++;
            } else if (e.type === 'INSERT') {
                e.attribs = [];
                if (i + 1 < list.length && list[i + 1].type === 'ATTRIB') {
                    while (i + 1 < list.length && list[i + 1].type === 'ATTRIB') e.attribs.push(list[++i]);
                    if (i + 1 < list.length && list[i + 1].type === 'SEQEND') i++;
                }
            } else if (e.type === 'VERTEX' || e.type === 'SEQEND' || e.type === 'ATTRIB') {
                continue;
            }
            out.push(e);
        }
        return out;
    }

    /** 글자 → { header, layers, blocks, entities } */
    function parseDxf(text) {
        var pairs = readPairs(text);
        var doc = { header: {}, layers: {}, ltypes: {}, blocks: {}, mlineStyles: {}, entities: [] };
        var i = 0;
        var n = pairs.length;
        while (i < n) {
            if (pairs[i][0] === 0 && pairs[i][1] === 'SECTION' && i + 1 < n && pairs[i + 1][0] === 2) {
                var name = String(pairs[i + 1][1]).toUpperCase();
                i += 2;
                var endIdx = i;
                while (endIdx < n && !(pairs[endIdx][0] === 0 && pairs[endIdx][1] === 'ENDSEC')) endIdx++;
                if (name === 'HEADER') parseHeader(pairs, i, endIdx, doc.header);
                else if (name === 'TABLES') parseTables(pairs, i, endIdx, doc.layers, doc.ltypes);
                else if (name === 'BLOCKS') parseBlocks(pairs, i, endIdx, doc.blocks);
                else if (name === 'ENTITIES') doc.entities = groupEntities(collectEntities(pairs, i, endIdx));
                else if (name === 'OBJECTS') parseMlineStyles(pairs, i, endIdx, doc.mlineStyles);
                i = endIdx + 1;
            } else {
                i++;
            }
        }
        return doc;
    }

    function parseHeader(pairs, a, b, header) {
        var cur = null;
        for (var i = a; i < b; i++) {
            var p = pairs[i];
            if (p[0] === 9) { cur = p[1]; header[cur] = null; continue; }
            if (!cur) continue;
            if (header[cur] == null) header[cur] = p[1];
            else if (!Array.isArray(header[cur])) header[cur] = [header[cur], p[1]];
            else header[cur].push(p[1]);
        }
    }

    /**
     * 표(TABLES): 레이어(색·꺼짐/동결·선 종류 6·선 가중치 370)와 선 종류(LTYPE: 점선 무늬 49)
     * 2026-12-02 선 가중치·점선을 도면에 넣으려고 레이어 6·370, LTYPE 표를 읽는다.
     */
    function parseTables(pairs, a, b, layers, ltypes) {
        var table = '';
        var cur = null, kind = '';
        function flush() {
            if (cur && cur.name != null) {
                if (kind === 'LAYER') layers[String(cur.name).toUpperCase()] = cur;
                else if (kind === 'LTYPE' && ltypes) ltypes[String(cur.name).toUpperCase()] = cur;
            }
            cur = null; kind = '';
        }
        for (var i = a; i < b; i++) {
            var p = pairs[i];
            if (p[0] === 0) {
                flush();
                if (p[1] === 'TABLE') {
                    table = (i + 1 < b && pairs[i + 1][0] === 2) ? String(pairs[i + 1][1]).toUpperCase() : '';
                } else if (p[1] === 'ENDTAB') {
                    table = '';
                } else if (p[1] === 'LAYER' && table === 'LAYER') {
                    cur = { name: null, color: 7, flags: 0, ltype: 'CONTINUOUS', lweight: -3 }; kind = 'LAYER';
                } else if (p[1] === 'LTYPE' && table === 'LTYPE') {
                    cur = { name: null, pattern: [] }; kind = 'LTYPE';
                }
                continue;
            }
            if (!cur) continue;
            if (p[0] === 2) cur.name = p[1];
            else if (kind === 'LAYER') {
                if (p[0] === 62) cur.color = parseInt(p[1], 10) || 0;
                else if (p[0] === 70) cur.flags = parseInt(p[1], 10) || 0;
                else if (p[0] === 6) cur.ltype = String(p[1] || 'CONTINUOUS').trim();
                else if (p[0] === 370) { var lw = parseInt(p[1], 10); if (isFinite(lw)) cur.lweight = lw; }
            } else if (kind === 'LTYPE') {
                if (p[0] === 49) { var d = parseFloat(p[1]); cur.pattern.push(isFinite(d) ? d : 0); }
            }
        }
        flush();
    }

    /**
     * 2026-12-14 여러 줄(MLINE) 스타일 — 끝 마감(70: 16·256 직선, 64·1024 둥글게)만 쓴다.
     * 핸들(5)과 이름(2) 둘 다로 찾을 수 있게 넣는다.
     */
    function parseMlineStyles(pairs, a, b, out) {
        collectEntities(pairs, a, b).forEach(function (o) {
            if (o.type !== 'MLINESTYLE') return;
            var st = { flags: 0 };
            var name = '', handle = '';
            for (var k = 0; k < o.pairs.length; k++) {
                var p = o.pairs[k];
                if (p[0] === 2 && !name) name = String(p[1]).trim();
                else if (p[0] === 5 && !handle) handle = String(p[1]).trim();
                else if (p[0] === 70) st.flags = parseInt(p[1], 10) || 0;
            }
            if (name) out['N:' + name.toUpperCase()] = st;
            if (handle) out['H:' + handle.toUpperCase()] = st;
        });
    }

    function collectEntities(pairs, a, b) {
        var list = [];
        var cur = null;
        for (var i = a; i < b; i++) {
            var p = pairs[i];
            if (p[0] === 0) {
                cur = makeEntity(String(p[1]).toUpperCase());
                list.push(cur);
            } else if (cur) {
                cur.pairs.push(p);
            }
        }
        return list;
    }

    function parseBlocks(pairs, a, b, blocks) {
        var i = a;
        while (i < b) {
            var p = pairs[i];
            if (p[0] === 0 && p[1] === 'BLOCK') {
                var head = makeEntity('BLOCK');
                i++;
                while (i < b && pairs[i][0] !== 0) { head.pairs.push(pairs[i]); i++; }
                var s = i;
                while (i < b && !(pairs[i][0] === 0 && pairs[i][1] === 'ENDBLK')) i++;
                var name = gs(head, 2, '') || gs(head, 3, '');
                var blk = {
                    name: name,
                    layer: gs(head, 8, '0'),
                    flags: gi(head, 70, 0),
                    baseX: gn(head, 10, 0),
                    baseY: gn(head, 20, 0),
                    // 블록 레코드 번호(330) — 다중 지시선(MULTILEADER)이 블록을 이 번호로 가리킨다(2026-11-24)
                    recordHandle: String(gs(head, 330, '') || '').toUpperCase(),
                    entities: groupEntities(collectEntities(pairs, s, i))
                };
                if (name) blocks[String(name).toUpperCase()] = blk;
                // ENDBLK 자기 짝 건너뛰기
                i++;
                while (i < b && pairs[i][0] !== 0) i++;
            } else {
                i++;
            }
        }
    }

    // 짝 값 꺼내기
    // 2026-12-10 101(Embedded Object) 뒤는 캐드 내부용 복사본 — 거기서는 찾지 않는다.
    // MTEXT는 그 안에 11=삽입점(실좌표)을 또 적는데, 이걸 「방향」으로 읽어 제목 글자가 1.6°쯤 기울었다(효정요양병원 본관 외부).
    function gs(e, code, def) {
        var ps = e.pairs;
        for (var i = 0; i < ps.length; i++) {
            if (ps[i][0] === 101) break;
            if (ps[i][0] === code) return ps[i][1];
        }
        return def;
    }
    function gn(e, code, def) {
        var v = gs(e, code, null);
        if (v == null) return def;
        var f = parseFloat(v);
        return isFinite(f) ? f : def;
    }
    function gi(e, code, def) {
        var v = gs(e, code, null);
        if (v == null) return def;
        var f = parseInt(v, 10);
        return isFinite(f) ? f : def;
    }
    function allN(e, code) {
        var out = [];
        var ps = e.pairs;
        for (var i = 0; i < ps.length; i++) if (ps[i][0] === code) out.push(parseFloat(ps[i][1]));
        return out;
    }

    // ───────────────────────── 글자 내용 풀기 ─────────────────────────

    var MBCS_CP = { 1: 'shift_jis', 2: 'big5', 3: 'euc-kr', 4: 'euc-kr', 5: 'gbk' };

    function decodeMbcs(n, hex) {
        var enc = MBCS_CP[n];
        if (!enc || typeof TextDecoder === 'undefined') return '';
        var bytes = new Uint8Array(hex.length / 2);
        for (var i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
        return tryDecode(bytes, enc, false) || '';
    }

    /** \U+XXXX, \M+nXXXX */
    function decodeUnicodeEscapes(s) {
        return String(s || '')
            .replace(/\\U\+([0-9A-Fa-f]{4,5})/g, function (_, h) {
                var cp = parseInt(h, 16);
                try { return String.fromCodePoint(cp); } catch (e) { return ''; }
            })
            .replace(/\\M\+(\d)([0-9A-Fa-f]{4})/g, function (_, n, h) { return decodeMbcs(parseInt(n, 10), h); });
    }

    /** %%d %%c %%p %%u %%o %%% %%nnn */
    function decodeSpecialCodes(s) {
        return String(s || '').replace(/%%(\d{3}|[dDcCpPuUoOkK%])/g, function (_, k) {
            if (/^\d{3}$/.test(k)) return String.fromCharCode(parseInt(k, 10));
            switch (k.toLowerCase()) {
                case 'd': return '°';
                case 'c': return '\u00D8'; // 지름 표시(O 빗금) — WinAnsi라 Helvetica 글자로 남는다
                case 'p': return '±';
                case '%': return '%';
                default: return '';
            }
        });
    }

    function decodeTextValue(s) {
        return decodeSpecialCodes(decodeUnicodeEscapes(s)).replace(/[\u0000-\u001f]/g, '');
    }

    /** MTEXT 서식 빼기 → 줄 배열 */
    function mtextToLines(raw) {
        var s = decodeUnicodeEscapes(String(raw || ''));
        var out = '';
        var i = 0;
        var n = s.length;
        while (i < n) {
            var ch = s[i];
            if (ch === '{' || ch === '}') { i++; continue; }
            if (ch !== '\\') { out += ch; i++; continue; }
            var k = s[i + 1];
            if (k === undefined) { i++; continue; }
            if (k === 'P' || k === 'N' || k === 'X') { out += '\n'; i += 2; continue; }
            if (k === '~') { out += ' '; i += 2; continue; }
            if (k === '\\' || k === '{' || k === '}') { out += k; i += 2; continue; }
            if ('LlOoKk'.indexOf(k) >= 0) { i += 2; continue; }
            if (k === 'S') {
                var end = s.indexOf(';', i + 2);
                if (end < 0) end = n;
                var body = s.slice(i + 2, end).replace(/[#^]/, '/').replace(/\^/g, '');
                out += body;
                i = end + 1;
                continue;
            }
            if ('fFHCcTQWApa'.indexOf(k) >= 0) {
                var e2 = s.indexOf(';', i + 2);
                i = e2 < 0 ? n : e2 + 1;
                continue;
            }
            // 모르는 코드는 그 글자만 남긴다
            out += k;
            i += 2;
        }
        return decodeSpecialCodes(out).split('\n').map(function (l) { return l.replace(/[\u0000-\u001f]/g, ''); });
    }

    // ───────────────────────── 행렬(2D 아핀) ─────────────────────────
    // m = [a, b, c, d, e, f] : x' = a*x + c*y + e, y' = b*x + d*y + f

    var IDENT = [1, 0, 0, 1, 0, 0];
    function mul(m1, m2) { // m1 · m2 (m2 먼저)
        return [
            m1[0] * m2[0] + m1[2] * m2[1],
            m1[1] * m2[0] + m1[3] * m2[1],
            m1[0] * m2[2] + m1[2] * m2[3],
            m1[1] * m2[2] + m1[3] * m2[3],
            m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
            m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
        ];
    }
    function tr(x, y) { return [1, 0, 0, 1, x, y]; }
    function rot(rad) { var c = Math.cos(rad), s = Math.sin(rad); return [c, s, -s, c, 0, 0]; }
    function scl(x, y) { return [x, 0, 0, y, 0, 0]; }
    var MIRROR_X = [-1, 0, 0, 1, 0, 0];

    /** 돌출 방향이 (0,0,-1)이면 X가 뒤집힌다 */
    function isMirroredExtrusion(e) {
        var z = gn(e, 230, 1);
        return z < 0 && Math.abs(gn(e, 210, 0)) < 1e-9 && Math.abs(gn(e, 220, 0)) < 1e-9;
    }
    function ocsMatrix(e, m) { return isMirroredExtrusion(e) ? mul(m, MIRROR_X) : m; }

    // ───────────────────────── 곡선 → 점 ─────────────────────────

    function arcSegCount(r, sweep, tol) {
        var a = Math.abs(sweep);
        var minN = Math.max(2, Math.ceil(a / (2 * Math.PI) * 16));
        var maxN = Math.max(minN, Math.ceil(a / (2 * Math.PI) * 720));
        var n;
        if (tol > 0) {
            if (!(r > tol)) return minN;
            var step = 2 * Math.acos(Math.max(-1, 1 - tol / r));
            n = Math.ceil(a / Math.max(step, 1e-6));
        } else {
            n = Math.ceil(a / (2 * Math.PI) * 96);
        }
        return Math.max(minN, Math.min(maxN, n || minN));
    }

    /** 원호 점: 중심(cx,cy), 반지름 r, 시작각 a0, 쓸린 각 sweep(라디안, 음수면 시계) */
    function arcPoints(cx, cy, r, a0, sweep, tol, out, skipFirst) {
        var n = arcSegCount(r, sweep, tol);
        for (var i = skipFirst ? 1 : 0; i <= n; i++) {
            var a = a0 + sweep * i / n;
            out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
        }
        return out;
    }

    /** bulge 구간 p1→p2 (p1은 이미 out에 있음) */
    function bulgePoints(x1, y1, x2, y2, bulge, tol, out) {
        if (!bulge || Math.abs(bulge) < 1e-9) { out.push(x2, y2); return; }
        var theta = 4 * Math.atan(bulge);
        var dx = x2 - x1, dy = y2 - y1;
        var chord = Math.hypot(dx, dy);
        if (chord < 1e-12) { out.push(x2, y2); return; }
        var r = chord / (2 * Math.sin(Math.abs(theta) / 2));
        var mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        // 중심: 현의 가운데에서 수직으로
        var h = r * Math.cos(Math.abs(theta) / 2);
        var nx = -dy / chord, ny = dx / chord;
        // 반원보다 크면 cos가 음수라 중심이 저절로 반대쪽
        var sgn = bulge > 0 ? 1 : -1;
        var cx = mx + nx * h * sgn, cy = my + ny * h * sgn;
        var a0 = Math.atan2(y1 - cy, x1 - cx);
        arcPoints(cx, cy, r, a0, theta, tol, out, true);
        // 끝점은 정확히
        out[out.length - 2] = x2; out[out.length - 1] = y2;
    }

    function ellipsePoints(cx, cy, mx, my, ratio, t0, t1, flip, tol, out) {
        var mnx = flip ? my * ratio : -my * ratio;
        var mny = flip ? -mx * ratio : mx * ratio;
        var sweep = t1 - t0;
        while (sweep <= 0) sweep += Math.PI * 2;
        if (sweep > Math.PI * 2 + 1e-9) sweep = Math.PI * 2;
        var r = Math.hypot(mx, my);
        var n = arcSegCount(r, sweep, tol);
        for (var i = 0; i <= n; i++) {
            var t = t0 + sweep * i / n;
            var c = Math.cos(t), s = Math.sin(t);
            out.push(cx + c * mx + s * mnx, cy + c * my + s * mny);
        }
        return out;
    }

    function evalBSplineAt(degree, ctrl, knots, w, u) {
        var nCtrl = ctrl.length / 2;
        var p = degree;
        var k = p;
        while (k < nCtrl - 1 && !(u >= knots[k] && u < knots[k + 1])) k++;
        var dx = [], dy = [], dw = [];
        for (var j = 0; j <= p; j++) {
            var idx = k - p + j;
            var ww = w ? w[idx] : 1;
            dx[j] = ctrl[idx * 2] * ww; dy[j] = ctrl[idx * 2 + 1] * ww; dw[j] = ww;
        }
        for (var r = 1; r <= p; r++) {
            for (var jj = p; jj >= r; jj--) {
                var i2 = k - p + jj;
                var den = knots[i2 + p - r + 1] - knots[i2];
                var alpha = den === 0 ? 0 : (u - knots[i2]) / den;
                dx[jj] = (1 - alpha) * dx[jj - 1] + alpha * dx[jj];
                dy[jj] = (1 - alpha) * dy[jj - 1] + alpha * dy[jj];
                dw[jj] = (1 - alpha) * dw[jj - 1] + alpha * dw[jj];
            }
        }
        var W = dw[p] || 1;
        return [dx[p] / W, dy[p] / W];
    }

    /** de Boor로 B-스플라인(유리 포함) 점 계산 */
    function evalBSpline(degree, ctrl, knots, weights, samples) {
        var nCtrl = ctrl.length / 2;
        var p = degree;
        if (nCtrl < p + 1 || knots.length !== nCtrl + p + 1) return null;
        var lo = knots[p], hi = knots[nCtrl];
        if (!(hi > lo)) return null;
        var out = [];
        var w = weights && weights.length === nCtrl ? weights : null;
        for (var si = 0; si <= samples; si++) {
            var u = lo + (hi - lo) * si / samples;
            if (si === samples) u = hi - 1e-12 * (hi - lo);
            var pt = evalBSplineAt(p, ctrl, knots, w, u);
            out.push(pt[0], pt[1]);
        }
        return out;
    }

    function pointToSegDist(px, py, ax, ay, bx, by) {
        var dx = bx - ax, dy = by - ay;
        var len2 = dx * dx + dy * dy;
        if (!(len2 > 1e-24)) return Math.hypot(px - ax, py - ay);
        var t = ((px - ax) * dx + (py - ay) * dy) / len2;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
    }

    /** 허용 오차(tol) 기준으로 곡률이 큰 구간만 촘촘히 나누는 적응형 B-스플라인 계산 */
    function evalBSplineAdaptive(degree, ctrl, knots, weights, tol, maxPts) {
        var nCtrl = ctrl.length / 2;
        var p = degree;
        if (nCtrl < p + 1 || knots.length !== nCtrl + p + 1) return null;
        var lo = knots[p], hi = knots[nCtrl];
        if (!(hi > lo)) return null;
        var limit = Math.max(16, maxPts || 2000);
        var initSegs = Math.min(limit - 1, Math.max(16, (nCtrl - p) * 6));
        var w = weights && weights.length === nCtrl ? weights : null;
        var hiEval = hi - 1e-12 * (hi - lo);
        function sample(u) {
            return evalBSplineAt(p, ctrl, knots, w, u >= hi ? hiEval : u);
        }
        var us = new Array(initSegs + 1);
        var ps = new Array(initSegs + 1);
        for (var si = 0; si <= initSegs; si++) {
            var u = lo + (hi - lo) * si / initSegs;
            us[si] = u;
            ps[si] = sample(u);
        }
        var out = [ps[0][0], ps[0][1]];
        var ptsCount = 1;
        var useTol = tol > 0;
        for (var i = 0; i < initSegs; i++) {
            if (!useTol || ptsCount >= limit) {
                out.push(ps[i + 1][0], ps[i + 1][1]);
                ptsCount++;
                continue;
            }
            // 반복 스택으로 [u0, u1] 구간을 필요할 때만 이등분(최대 깊이 10)
            var stack = [[us[i], ps[i], us[i + 1], ps[i + 1], 0]];
            while (stack.length) {
                var seg = stack.pop();
                var u0 = seg[0], p0 = seg[1], u1 = seg[2], p1 = seg[3], depth = seg[4];
                if (depth < 10 && ptsCount + stack.length < limit) {
                    var um = (u0 + u1) * 0.5;
                    var pm = sample(um);
                    if (pointToSegDist(pm[0], pm[1], p0[0], p0[1], p1[0], p1[1]) > tol) {
                        stack.push([um, pm, u1, p1, depth + 1]);
                        stack.push([u0, p0, um, pm, depth + 1]);
                        continue;
                    }
                }
                out.push(p1[0], p1[1]);
                ptsCount++;
            }
        }
        return out;
    }

    /** 맞춤점 사이를 캣멀-롬으로 이어 그리기 (tol이 있으면 큰 곡선만 적응형 분할) */
    function catmullRom(fit, closed, perSeg, tol, maxPts) {
        var n = fit.length / 2;
        if (n < 2) return fit.slice();
        var out = [];
        function P(i) {
            if (closed) i = (i + n) % n; else i = Math.max(0, Math.min(n - 1, i));
            return [fit[i * 2], fit[i * 2 + 1]];
        }
        function evalSpan(p0, p1, p2, p3, u) {
            var u2 = u * u, u3 = u2 * u;
            return [
                0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u3),
                0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * u + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3)
            ];
        }
        var segs = closed ? n : n - 1;
        var limit = Math.max(16, maxPts || 2000);
        var useTol = tol > 0;
        var ptsCount = 0;
        for (var i = 0; i < segs; i++) {
            var p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
            if (!useTol) {
                for (var t = (i === 0 ? 0 : 1); t <= perSeg; t++) {
                    var pt = evalSpan(p0, p1, p2, p3, t / perSeg);
                    out.push(pt[0], pt[1]);
                }
                continue;
            }
            if (i === 0) { out.push(p1[0], p1[1]); ptsCount++; }
            var stack = [[0, p1, 1, p2, 0]];
            while (stack.length) {
                var s = stack.pop();
                var u0 = s[0], q0 = s[1], u1 = s[2], q1 = s[3], depth = s[4];
                if (depth < 8 && ptsCount + stack.length < limit) {
                    var um = (u0 + u1) * 0.5;
                    var qm = evalSpan(p0, p1, p2, p3, um);
                    if (pointToSegDist(qm[0], qm[1], q0[0], q0[1], q1[0], q1[1]) > tol) {
                        stack.push([um, qm, u1, q1, depth + 1]);
                        stack.push([u0, q0, um, qm, depth + 1]);
                        continue;
                    }
                }
                out.push(q1[0], q1[1]);
                ptsCount++;
            }
        }
        return out;
    }

    // ───────────────────────── 펼치기 ─────────────────────────

    function headerNum(header, name, def) {
        var v = header && header[name];
        if (Array.isArray(v)) v = v[0];
        var f = parseFloat(v);
        return isFinite(f) ? f : def;
    }

    function headerSpan(header) {
        var x0 = headerNum(header, '$EXTMIN', NaN), x1 = headerNum(header, '$EXTMAX', NaN);
        var ymin = header && Array.isArray(header.$EXTMIN) ? parseFloat(header.$EXTMIN[1]) : NaN;
        var ymax = header && Array.isArray(header.$EXTMAX) ? parseFloat(header.$EXTMAX[1]) : NaN;
        var span = Math.max(Math.abs(x1 - x0) || 0, Math.abs(ymax - ymin) || 0);
        return (isFinite(span) && span > 0 && span < 1e12) ? span : 0;
    }

    function defaultTolerance(header) {
        var span = headerSpan(header);
        if (span > 0) return span / 100000;
        return 0;
    }

    /**
     * 도면 크기 어림(2026-12-02): 모형 공간 객체 좌표(10·20) 2~98% 범위의 큰 변. 블록 안은 보지 않는다.
     */
    function roughSpan(doc) {
        var xs = [], ys = [];
        var list = (doc && doc.entities) || [];
        var stride = Math.max(1, Math.floor(list.length / 20000));
        for (var i = 0; i < list.length; i += stride) {
            var ps = list[i].pairs;
            if (gi(list[i], 67, 0) === 1) continue;
            for (var k = 0; k < ps.length; k++) {
                if (ps[k][0] === 10) { var x = parseFloat(ps[k][1]); if (isFinite(x)) xs.push(x); }
                else if (ps[k][0] === 20) { var y = parseFloat(ps[k][1]); if (isFinite(y)) ys.push(y); }
            }
        }
        if (xs.length < 2 || ys.length < 2) return 0;
        xs.sort(function (a, b) { return a - b; });
        ys.sort(function (a, b) { return a - b; });
        function q(a, f) { return a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * f)))]; }
        var lo = xs.length >= 50 ? 0.02 : 0, hi = 1 - lo;
        var span = Math.max(q(xs, hi) - q(xs, lo), q(ys, hi) - q(ys, lo));
        return isFinite(span) && span > 0 ? span : 0;
    }

    /**
     * 펼치기 → { polylines, texts, bounds, layers, stats } (DXF 실좌표)
     * opts: { maxVertices, maxDepth, tol(호 허용 오차, 도면 단위), trimOutliers(기본 true) }
     */
    function flattenDxf(doc, opts) {
        opts = opts || {};
        var maxVertices = opts.maxVertices || 4000000;
        var maxDepth = opts.maxDepth || 16;
        var maxVisits = opts.maxEntityVisits || 4000000;
        var rSpan = roughSpan(doc);
        var extSpan = headerSpan(doc.header);
        var refSpan = (rSpan > 0 && extSpan > 0) ? Math.min(rSpan, extSpan) : (rSpan || extSpan || 0);
        var tol = opts.tol > 0 ? opts.tol : (refSpan > 0 ? refSpan / 100000 : 0);
        function localTol(m) {
            if (!(tol > 0)) return 0;
            var sc = Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]));
            return (isFinite(sc) && sc > 1e-12) ? tol / sc : tol;
        }
        var header = doc.header || {};
        var layerTable = doc.layers || {};
        var blocks = doc.blocks || {};
        var mlineStyles = doc.mlineStyles || {};

        var polylines = [];
        var texts = [];
        var layerCount = {};
        var stats = {
            entities: {},
            skipped: { paperSpace: 0, hiddenLayer: 0, invisible: 0, attdef: 0, patternHatch: 0, unsupported: {} },
            vertices: 0,
            trimmed: false,
            droppedPolylines: 0,
            droppedTexts: 0,
            recursionStops: 0
        };
        var vertexTotal = 0;
        var visits = 0;
        var fillSeq = 0;

        // ---- 선 가중치·선 종류(점선) (2026-12-02) ----
        // cur = 지금 그리는 객체의 모양 { lw(1/100mm), pat(점선 무늬, 블록 안 좌표), ltName, ltScale }
        // byBlock = 「블록 따라」(BYBLOCK)가 물려받을 모양(지금 펼치는 INSERT의 모양)
        var ltypeTable = doc.ltypes || {};
        var LTSCALE = headerNum(header, '$LTSCALE', 1) || 1;
        var LWDEFAULT = headerNum(header, '$LWDEFAULT', 25);
        if (!(LWDEFAULT > 0)) LWDEFAULT = 25;
        var cur = null, byBlock = null;
        // 점선 조각·해치 무늬 선으로 새로 만드는 점 수 상한 — 넘으면 남은 점선은 실선, 무늬 해치는 생략
        var GEN_BUDGET = Math.min(1500000, Math.floor(maxVertices * 0.4));
        var genVerts = 0;
        // 너무 촘촘한 무늬 기준 길이: 도면 크기 / 4000(A1에 펼치면 0.2mm 남짓 — 보이지 않음).
        // 머리말 $EXTMIN·$EXTMAX는 낡은 값인 경우가 많아(1천만 등) 실제 객체 좌표로 어림한다.
        var denseLen = rSpan / 4000;
        stats.dashedLines = 0;
        stats.patternHatches = 0;
        stats.solidHatches = 0;
        stats.lineweights = 0;

        function resolveStyle(e, layer) {
            var L = layerTable[String(layer || '0').toUpperCase()];
            var lw = gi(e, 370, -1);
            if (lw === -1) lw = L && L.lweight != null ? L.lweight : -3;
            else if (lw === -2) lw = byBlock ? byBlock.lw : -3;
            if (lw === -1 || lw === -2) lw = -3; // 레이어 값이 이상하면 기본값
            if (lw === -3) lw = LWDEFAULT;
            var ltName = String(gs(e, 6, 'BYLAYER') || 'BYLAYER').trim().toUpperCase();
            var ltScale = LTSCALE;
            if (ltName === 'BYLAYER') ltName = String((L && L.ltype) || 'CONTINUOUS').toUpperCase();
            else if (ltName === 'BYBLOCK') {
                ltName = byBlock ? byBlock.ltName : 'CONTINUOUS';
                if (byBlock) ltScale = byBlock.ltScale;
            }
            ltScale *= (gn(e, 48, 1) || 1);
            var pat = null;
            var lt = ltypeTable[ltName];
            if (lt && lt.pattern && lt.pattern.length >= 2 && lt.pattern.some(function (v) { return v < 0; })) {
                pat = lt.pattern.map(function (v) { return v * ltScale; });
            }
            return { lw: lw, pat: pat, ltName: ltName, ltScale: ltScale };
        }

        /**
         * 1차원 길이 len 위에 점선 무늬를 깐다(무늬는 phase 위치에서 시작). emit(t0, t1) — 점(0)은 t0 = t1.
         * 반환: 조각 수, 너무 많으면(limit 넘음) -1
         */
        function dashRun(len, pat, phase, limit, out) {
            var P = 0;
            for (var k = 0; k < pat.length; k++) P += Math.abs(pat[k]);
            if (!(P > 0)) { out.push(0, len); return 1; }
            var pos = phase % P;
            if (pos < 0) pos += P;
            var t = -pos, i = 0, n = 0, nPat = pat.length;
            var eps = P * 1e-9;
            while (t < len - eps) {
                var el = pat[i], L = Math.abs(el);
                if (el > 0) {
                    var a = t, b = t + L;
                    if (b > eps && a < len - eps) { out.push(Math.max(a, 0), Math.min(b, len)); n++; }
                } else if (el === 0) {
                    if (t >= -eps && t <= len + eps) { out.push(t, t); n++; }
                }
                if (n > limit) return -1;
                t += L;
                i = (i + 1) % nPat;
            }
            return n;
        }

        /** 폴리선(점 배열)을 점선 무늬로 자른 조각 배열 | null(실선으로) */
        function dashPolyline(pts, closed, pat, m) {
            var n = pts.length;
            var path = closed && n >= 4 ? pts.concat([pts[0], pts[1]]) : pts;
            var cum = [0];
            var total = 0;
            for (var i = 2; i < path.length; i += 2) {
                total += Math.hypot(path[i] - path[i - 2], path[i + 1] - path[i - 1]);
                cum.push(total);
            }
            if (!(total > 0)) return null;
            var P = 0;
            for (var k = 0; k < pat.length; k++) P += Math.abs(pat[k]);
            if (!(P > 0)) return null;
            // 출력에서 못 볼 만큼 촘촘하면 실선(캐드도 멀리서는 실선처럼 보인다)
            var sc = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
            if (denseLen > 0 && P * sc < denseLen) return null;
            var limit = Math.min(20000, Math.floor((GEN_BUDGET - genVerts) / 2));
            if (limit <= 0 || total / P > limit) return null;
            var iv = [];
            if (dashRun(total, pat, 0, limit, iv) < 0) return null;
            var pieces = [];
            var seg = 0; // cum[seg] <= t
            function pointAt(t) {
                while (seg < cum.length - 2 && cum[seg + 1] < t) seg++;
                var L = cum[seg + 1] - cum[seg];
                var f = L > 0 ? (t - cum[seg]) / L : 0;
                if (f < 0) f = 0; else if (f > 1) f = 1;
                var x0 = path[seg * 2], y0 = path[seg * 2 + 1];
                return [x0 + (path[seg * 2 + 2] - x0) * f, y0 + (path[seg * 2 + 3] - y0) * f];
            }
            for (var j = 0; j < iv.length; j += 2) {
                var t0 = iv[j], t1 = iv[j + 1];
                var p0 = pointAt(t0);
                var piece = [p0[0], p0[1]];
                if (t1 <= t0) { piece.push(p0[0], p0[1]); pieces.push(piece); continue; }
                // 사이 꼭짓점
                var s2 = seg;
                while (s2 + 1 < cum.length && cum[s2 + 1] < t1) {
                    if (cum[s2 + 1] > t0) piece.push(path[s2 * 2 + 2], path[s2 * 2 + 3]);
                    s2++;
                }
                var p1 = pointAt(t1);
                piece.push(p1[0], p1[1]);
                pieces.push(piece);
            }
            return pieces;
        }

        function layerHidden(name) {
            var key = String(name || '0').toUpperCase();
            if (key === 'DEFPOINTS') return true;
            var L = layerTable[key];
            if (!L) return false;
            if (L.color < 0) return true; // 꺼짐
            if (L.flags & 1) return true; // 동결
            return false;
        }
        function layerFrozen(name) {
            var L = layerTable[String(name || '0').toUpperCase()];
            return !!(L && (L.flags & 1));
        }

        function count(layer) { layerCount[layer] = (layerCount[layer] || 0) + 1; }

        function addPoly(localPts, m, closed, layer, extra) {
            var n = localPts.length;
            if (n < 4 && !(n === 2 && extra && extra.dot)) return;
            var isFill = !!(extra && extra.fill);
            // 점선: 블록 안 좌표에서 무늬로 잘라(블록 배율만큼 무늬도 커진다 — 캐드와 같음) 조각마다 넣는다
            if (!isFill && cur && cur.pat && !(extra && extra.noLt)) {
                var pieces = dashPolyline(localPts, closed, cur.pat, m);
                if (pieces) {
                    stats.dashedLines++;
                    var ex2 = { noLt: true };
                    if (extra && extra.width > 0) ex2.width = extra.width;
                    for (var pi = 0; pi < pieces.length; pi++) {
                        genVerts += pieces[pi].length / 2;
                        addPoly(pieces[pi], m, false, layer, ex2);
                    }
                    return;
                }
            }
            vertexTotal += n / 2;
            if (vertexTotal > maxVertices) {
                throw userError('도면이 너무 큽니다(선 점 ' + Number(maxVertices).toLocaleString('ko-KR') + '개 넘음). 캐드에서 필요 없는 레이어·객체를 지우고 다시 저장해 주세요.');
            }
            var pts = new Array(n);
            var a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5];
            for (var i = 0; i < n; i += 2) {
                var x = localPts[i], y = localPts[i + 1];
                pts[i] = a * x + c * y + e;
                pts[i + 1] = b * x + d * y + f;
            }
            var item = { pts: pts, closed: !!closed, layer: layer };
            if (extra) {
                if (extra.width > 0) {
                    // 폭도 행렬 배율만큼
                    item.width = extra.width * Math.sqrt(Math.abs(a * d - b * c));
                }
                if (extra.fill) {
                    item.fill = true; item.fillId = extra.fillId;
                    // 솔리드 해치는 연한 회색(선·글자를 가리지 않게), 그 밖의 채움(SOLID·화살촉)은 예전 회색
                    if (extra.fillGray != null) item.fillGray = extra.fillGray;
                }
            }
            // 선 가중치: 기본(0.25mm) 이하는 기본 굵기 그대로 — 굵은 것만 표시(1/100mm)
            if (!isFill && cur && cur.lw > 25) { item.lwt = cur.lw; stats.lineweights++; }
            polylines.push(item);
            count(layer);
        }

        function addText(str, x, y, h, rotDeg, hAlign, vAlign, widthFactor, m, layer) {
            if (str == null) return;
            str = String(str);
            if (!str.trim()) return;
            if (!(h > 0)) h = headerNum(header, '$TEXTSIZE', 2.5);
            var r = rotDeg * Math.PI / 180;
            var X = m[0] * x + m[2] * y + m[4];
            var Y = m[1] * x + m[3] * y + m[5];
            // 글자 방향·높이 벡터를 행렬로
            var ux = m[0] * Math.cos(r) + m[2] * Math.sin(r);
            var uy = m[1] * Math.cos(r) + m[3] * Math.sin(r);
            var vx = -m[0] * Math.sin(r) + m[2] * Math.cos(r);
            var vy = -m[1] * Math.sin(r) + m[3] * Math.cos(r);
            var ang = Math.atan2(uy, ux) * 180 / Math.PI;
            var hh = h * Math.hypot(vx, vy);
            vertexTotal += 1;
            texts.push({ x: X, y: Y, h: hh, rot: ang, text: str, hAlign: hAlign | 0, vAlign: vAlign | 0, widthFactor: widthFactor || 1, layer: layer });
            count(layer);
        }

        function tally(type) { stats.entities[type] = (stats.entities[type] || 0) + 1; }

        // TEXT·ATTRIB
        function doText(e, m, layer, vCode) {
            var raw = gs(e, 1, '');
            var str = decodeTextValue(raw);
            var h = gn(e, 40, 0);
            var r = gn(e, 50, 0);
            var wf = gn(e, 41, 1);
            var ha = gi(e, 72, 0);
            var va = gi(e, vCode, 0);
            var x = gn(e, 10, 0), y = gn(e, 20, 0);
            var mm = ocsMatrix(e, m);
            var hAlign = 0, vAlign = 0;
            if (ha === 3 || ha === 5) {
                // 맞춤·채움: 두 점 사이 — 왼쪽 기준선에 두고 방향은 두 점으로
                var x2 = gn(e, 11, x), y2 = gn(e, 21, y);
                if (Math.hypot(x2 - x, y2 - y) > 1e-9) r = Math.atan2(y2 - y, x2 - x) * 180 / Math.PI;
            } else if (ha !== 0 || va !== 0) {
                x = gn(e, 11, x); y = gn(e, 21, y);
                if (ha === 4) { hAlign = 1; vAlign = 2; } else { hAlign = Math.max(0, Math.min(2, ha)); vAlign = Math.max(0, Math.min(3, va)); }
            }
            addText(str, x, y, h, r, hAlign, vAlign, wf, mm, layer);
        }

        function doMText(e, m, layer) {
            var raw = '';
            var ps = e.pairs;
            for (var i = 0; i < ps.length; i++) if (ps[i][0] === 3) raw += ps[i][1];
            raw += gs(e, 1, '');
            var lines = mtextToLines(raw);
            var h = gn(e, 40, 0) || headerNum(header, '$TEXTSIZE', 2.5);
            var att = gi(e, 71, 1);
            var x = gn(e, 10, 0), y = gn(e, 20, 0);
            var dx = gn(e, 11, NaN), dy = gn(e, 21, NaN);
            var rDeg = (isFinite(dx) && isFinite(dy) && Math.hypot(dx, dy) > 1e-12)
                ? Math.atan2(dy, dx) * 180 / Math.PI
                : gn(e, 50, 0);
            var spacing = gn(e, 44, 1) || 1;
            var ls = h * 5 / 3 * spacing;
            var row = Math.floor((att - 1) / 3); // 0 위, 1 가운데, 2 아래
            var col = (att - 1) % 3; // 0 왼쪽, 1 가운데, 2 오른쪽
            if (!(row >= 0 && row <= 2)) row = 0;
            if (!(col >= 0 && col <= 2)) col = 0;
            var total = h + (lines.length - 1) * ls;
            var topOff = row === 0 ? 0 : (row === 1 ? total / 2 : total);
            var r = rDeg * Math.PI / 180;
            var cs = Math.cos(r), sn = Math.sin(r);
            for (var li = 0; li < lines.length; li++) {
                var t = lines[li];
                if (!t || !t.trim()) continue;
                var off = topOff - h - li * ls; // 글자 쪽 y(기준선)
                var px = x - sn * off, py = y + cs * off;
                addText(t, px, py, h, rDeg, col, 0, 1, m, layer);
            }
        }

        /**
         * 2026-12-14 여러 줄(MLINE, 한글 캐드 「여러 줄」) — 벽을 이걸로 그린 도면은 벽이 통째로 빠졌다.
         * 꼭짓점(11/21)마다 꺾임 방향(13/23)이 있고, 요소(선)마다 74개 값(41) 중 첫 값이 꺾임 방향으로 떨어진 거리.
         * 요소별로 꼭짓점의 그 점들을 이어 한 선으로 그린다(요소 안 끊김·채움은 무시).
         */
        function doMLine(e, m, layer) {
            var ps = e.pairs;
            var flags = gi(e, 71, 0);
            var closed = !!(flags & 2);
            var nEl = gi(e, 73, 0);
            var verts = []; // { x, y, mx, my, d: [요소별 거리] }
            var v = null, mode = '';
            for (var i = 0; i < ps.length; i++) {
                var c = ps[i][0], val = parseFloat(ps[i][1]);
                if (c === 11) { v = { x: val, y: 0, mx: 0, my: 0, d: [] }; verts.push(v); mode = ''; }
                else if (!v) continue;
                else if (c === 21) v.y = val;
                else if (c === 13) v.mx = val;
                else if (c === 23) v.my = val;
                else if (c === 74) { v.d.push(null); mode = 'p'; }
                else if (c === 41 && mode === 'p' && v.d.length && v.d[v.d.length - 1] === null) v.d[v.d.length - 1] = isFinite(val) ? val : 0;
                else if (c === 75) mode = '';
            }
            verts = verts.filter(function (q) { return isFinite(q.x) && isFinite(q.y); });
            if (verts.length < 2) return;
            if (!nEl) nEl = verts[0].d.length;
            if (!nEl) {
                // 요소 정보가 없으면 가운데 한 줄이라도
                var pc = [];
                verts.forEach(function (q) { pc.push(q.x, q.y); });
                addPoly(pc, m, closed, layer);
                return;
            }
            var lines = [];
            for (var j = 0; j < nEl; j++) {
                var pts = [];
                for (var k = 0; k < verts.length; k++) {
                    var q = verts[k];
                    var dd = q.d[j];
                    if (dd == null || !isFinite(dd)) dd = 0;
                    pts.push(q.x + q.mx * dd, q.y + q.my * dd);
                }
                lines.push(pts);
                addPoly(pts, m, closed, layer);
            }
            if (closed || lines.length < 2) return;
            var st = mlineStyles['H:' + String(gs(e, 340, '')).trim().toUpperCase()] ||
                mlineStyles['N:' + String(gs(e, 2, 'STANDARD')).trim().toUpperCase()];
            var sf = st ? st.flags : 0;
            // 바깥 두 요소(거리 최소·최대)
            var lo = 0, hi = 0;
            for (var a = 1; a < lines.length; a++) {
                var da = verts[0].d[a] || 0;
                if (da < (verts[0].d[lo] || 0)) lo = a;
                if (da > (verts[0].d[hi] || 0)) hi = a;
            }
            if (lo === hi) return;
            function cap(idx, round, sx, sy) {
                var A = lines[lo], B = lines[hi];
                var ax = A[idx], ay = A[idx + 1], bx = B[idx], by = B[idx + 1];
                if (!round) { addPoly([ax, ay, bx, by], m, false, layer); return; }
                var cx = (ax + bx) / 2, cy = (ay + by) / 2, r = Math.hypot(bx - ax, by - ay) / 2;
                if (!(r > 0)) return;
                var a0 = Math.atan2(ay - cy, ax - cx);
                // 바깥쪽(선이 이어지지 않는 쪽)으로 볼록하게
                var mx = Math.cos(a0 + Math.PI / 2), my = Math.sin(a0 + Math.PI / 2);
                var sweep = (mx * sx + my * sy) >= 0 ? Math.PI : -Math.PI;
                addPoly(arcPoints(cx, cy, r, a0, sweep, localTol(m), []), m, false, layer);
            }
            var n2 = verts.length;
            var sdx = verts[0].x - verts[1].x, sdy = verts[0].y - verts[1].y;
            var edx = verts[n2 - 1].x - verts[n2 - 2].x, edy = verts[n2 - 1].y - verts[n2 - 2].y;
            if (!(flags & 4) && (sf & (16 | 64))) cap(0, !!(sf & 64), sdx, sdy);
            if (!(flags & 8) && (sf & (256 | 1024))) cap((n2 - 1) * 2, !!(sf & 1024), edx, edy);
        }

        function lwPolylinePoints(e) {
            var ps = e.pairs;
            var verts = [];
            var cur = null;
            for (var i = 0; i < ps.length; i++) {
                var c = ps[i][0];
                if (c === 10) { cur = { x: parseFloat(ps[i][1]), y: 0, b: 0 }; verts.push(cur); }
                else if (c === 20 && cur) cur.y = parseFloat(ps[i][1]);
                else if (c === 42 && cur) cur.b = parseFloat(ps[i][1]) || 0;
            }
            return verts;
        }

        function bulgePath(verts, closed, segTol) {
            var useTol = segTol != null ? segTol : tol;
            var out = [];
            if (!verts.length) return out;
            out.push(verts[0].x, verts[0].y);
            for (var i = 0; i < verts.length - 1; i++) {
                bulgePoints(verts[i].x, verts[i].y, verts[i + 1].x, verts[i + 1].y, verts[i].b, useTol, out);
            }
            if (closed && verts.length > 1) {
                var last = verts[verts.length - 1];
                if (Math.abs(last.b) > 1e-9) bulgePoints(last.x, last.y, verts[0].x, verts[0].y, last.b, useTol, out);
            }
            return out;
        }

        function hatchLoops(e, segTol) {
            var useTol = segTol != null ? segTol : tol;
            // 경계 경로 → 점 고리 배열
            var ps = e.pairs;
            var i = 0;
            while (i < ps.length && ps[i][0] !== 91) i++;
            if (i >= ps.length) return [];
            var nPaths = parseInt(ps[i][1], 10) || 0;
            i++;
            var loops = [];
            function num() { return parseFloat(ps[i++][1]); }
            function next(code) { // 그 코드가 나올 때까지 건너뛰기(같은 경로 안)
                while (i < ps.length && ps[i][0] !== code) i++;
                return i < ps.length;
            }
            for (var p = 0; p < nPaths; p++) {
                if (!next(92)) break;
                var flags = parseInt(ps[i][1], 10) || 0;
                i++;
                var pts = [];
                if (flags & 2) {
                    var hasBulge = false, n = 0;
                    while (i < ps.length && ps[i][0] !== 93) {
                        if (ps[i][0] === 72) hasBulge = parseInt(ps[i][1], 10) !== 0;
                        i++;
                    }
                    if (i >= ps.length) break;
                    n = parseInt(ps[i][1], 10) || 0; i++;
                    var verts = [];
                    for (var v = 0; v < n && i < ps.length; v++) {
                        while (i < ps.length && ps[i][0] !== 10) i++;
                        if (i >= ps.length) break;
                        var vx = num();
                        var vy = ps[i] && ps[i][0] === 20 ? num() : 0;
                        var b = 0;
                        if (hasBulge && ps[i] && ps[i][0] === 42) b = num();
                        verts.push({ x: vx, y: vy, b: b });
                    }
                    pts = bulgePath(verts, true, useTol);
                } else {
                    if (!next(93)) break;
                    var nEdges = parseInt(ps[i][1], 10) || 0; i++;
                    for (var ed = 0; ed < nEdges; ed++) {
                        if (!next(72)) break;
                        var et = parseInt(ps[i][1], 10); i++;
                        var seg = [];
                        if (et === 1) {
                            var x1 = gnAt(ps, i, 10), y1 = gnAt(ps, i, 20), x2 = gnAt(ps, i, 11), y2 = gnAt(ps, i, 21);
                            seg.push(x1, y1, x2, y2);
                        } else if (et === 2) {
                            var cx = gnAt(ps, i, 10), cy = gnAt(ps, i, 20), r = gnAt(ps, i, 40);
                            var sa = gnAt(ps, i, 50), ea = gnAt(ps, i, 51), ccw = gnAt(ps, i, 73);
                            var a0, sw;
                            if (ccw) { a0 = sa; sw = ea - sa; while (sw <= 0) sw += 360; }
                            else { a0 = -sa; sw = -(ea - sa); while (sw >= 0) sw -= 360; }
                            if (Math.abs(sw) > 360) sw = sw > 0 ? 360 : -360;
                            arcPoints(cx, cy, r, a0 * Math.PI / 180, sw * Math.PI / 180, useTol, seg);
                        } else if (et === 3) {
                            var ecx = gnAt(ps, i, 10), ecy = gnAt(ps, i, 20), emx = gnAt(ps, i, 11), emy = gnAt(ps, i, 21);
                            var ratio = gnAt(ps, i, 40) || 1;
                            var es = gnAt(ps, i, 50) * Math.PI / 180, ee = gnAt(ps, i, 51) * Math.PI / 180;
                            var eccw = gnAt(ps, i, 73);
                            ellipsePoints(ecx, ecy, emx, emy, ratio, eccw ? es : -ee, eccw ? ee : -es, false, useTol, seg);
                            if (!eccw) seg = reversePts(seg);
                        } else if (et === 4) {
                            var sp = hatchSplineEdge(ps, i, useTol);
                            if (sp) seg = sp;
                        }
                        // 다음 72(경계 끝)까지 이동은 next가 한다
                        if (!appendSeg(pts, seg)) {
                            // 끊긴 지점 — 지금까지 모은 고리를 닫고 이 조각부터 새 고리로
                            if (pts.length >= 6) loops.push(pts);
                            pts = Array.prototype.slice.call(seg);
                        }
                    }
                }
                if (pts.length >= 6) loops.push(pts);
            }
            return loops;
        }

        /** 무늬 해치의 무늬 선 정의(78 뒤 53·43·44·45·46·79·49…). DXF에 이미 배율·각도가 적용돼 있다 */
        function hatchPatternDefs(e) {
            var ps = e.pairs;
            var i = 0;
            while (i < ps.length && ps[i][0] !== 78) i++;
            if (i >= ps.length) return [];
            var nDefs = parseInt(ps[i][1], 10) || 0;
            i++;
            var defs = [];
            for (var d = 0; d < nDefs && i < ps.length; d++) {
                while (i < ps.length && ps[i][0] !== 53) i++;
                if (i >= ps.length) break;
                var def = { ang: parseFloat(ps[i][1]) || 0, bx: 0, by: 0, ox: 0, oy: 0, dashes: [] };
                i++;
                var nDash = -1;
                for (; i < ps.length; i++) {
                    var c = ps[i][0];
                    if (c === 53) break;
                    var v = parseFloat(ps[i][1]);
                    if (c === 43) def.bx = v || 0;
                    else if (c === 44) def.by = v || 0;
                    else if (c === 45) def.ox = v || 0;
                    else if (c === 46) def.oy = v || 0;
                    else if (c === 79) { nDash = parseInt(ps[i][1], 10) || 0; if (!nDash) { i++; break; } }
                    else if (c === 49) { def.dashes.push(isFinite(v) ? v : 0); if (def.dashes.length >= nDash) { i++; break; } }
                    else break; // 무늬 정의가 끝남(씨앗점 98 등)
                }
                defs.push(def);
            }
            return defs;
        }

        /**
         * 무늬 해치: 무늬 선 줄들을 경계 고리(짝홀 규칙) 안쪽만 잘라 선으로 넣는다(2026-12-02).
         * 반환: 무엇이든 그렸으면 true
         */
        function patternHatch(e, loops, mm, layer) {
            if (!loops.length) return false;
            var defs = hatchPatternDefs(e);
            if (!defs.length) return false;
            var sc = Math.sqrt(Math.abs(mm[0] * mm[3] - mm[1] * mm[2])) || 1;
            var drew = false, dense = false;
            var ex = { noLt: true };
            for (var di = 0; di < defs.length; di++) {
                var D = defs[di];
                var a = D.ang * Math.PI / 180;
                var ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
                var offX = D.ox, offY = D.oy;
                var sp = offX * nx + offY * ny; // 줄 간격(수직)
                if (sp < 0) { sp = -sp; offX = -offX; offY = -offY; } // 같은 줄 무리 — 번호 방향만 뒤집기
                var sh = offX * ux + offY * uy; // 줄마다 무늬 밀림
                if (!(sp > 0)) continue;
                if (denseLen > 0 && sp * sc < denseLen * 0.25) { dense = true; continue; }
                // 줄 번호 k → 교차 t 목록
                var lo = Infinity, hi = -Infinity;
                var rings = loops.map(function (lp) {
                    var r = new Float64Array(lp.length);
                    for (var q = 0; q < lp.length; q += 2) {
                        var dx = lp[q] - D.bx, dy = lp[q + 1] - D.by;
                        r[q] = dx * nx + dy * ny; // 수직 거리
                        r[q + 1] = dx * ux + dy * uy; // 줄 방향 위치
                        if (r[q] < lo) lo = r[q]; if (r[q] > hi) hi = r[q];
                    }
                    return r;
                });
                var k0 = Math.floor(lo / sp) + 1, k1 = Math.floor(hi / sp);
                if (k1 < k0) continue;
                if (k1 - k0 > 20000) { dense = true; continue; }
                var buckets = new Array(k1 - k0 + 1);
                rings.forEach(function (r) {
                    var cnt = r.length / 2;
                    for (var q = 0; q < cnt; q++) {
                        var q2 = (q + 1) % cnt;
                        var n1 = r[q * 2], n2 = r[q2 * 2];
                        if (n1 === n2) continue;
                        var u1 = r[q * 2 + 1], u2 = r[q2 * 2 + 1];
                        var eLo = Math.min(n1, n2), eHi = Math.max(n1, n2);
                        var ka = Math.max(k0, Math.floor(eLo / sp) + 1), kb = Math.min(k1, Math.floor(eHi / sp));
                        for (var k = ka; k <= kb; k++) {
                            var f = (n1 - k * sp) / (n1 - n2);
                            var t = u1 + (u2 - u1) * f - k * sh;
                            var bk = buckets[k - k0] || (buckets[k - k0] = []);
                            bk.push(t);
                        }
                    }
                });
                for (var k2 = k0; k2 <= k1; k2++) {
                    var ts = buckets[k2 - k0];
                    if (!ts || ts.length < 2) continue;
                    ts.sort(function (x, y) { return x - y; });
                    // 줄 원점 = 기준점 + k·간격
                    var Ox = D.bx + k2 * offX, Oy = D.by + k2 * offY;
                    for (var j = 0; j + 1 < ts.length; j += 2) {
                        var ta = ts[j], tb = ts[j + 1];
                        if (!(tb > ta)) continue;
                        var iv = [];
                        if (D.dashes.length) {
                            var left = Math.floor((GEN_BUDGET - genVerts) / 2);
                            if (left <= 0 || dashRun(tb - ta, D.dashes, ta, Math.min(left, 200000), iv) < 0) { stats.skipped.patternBudget = (stats.skipped.patternBudget || 0) + 1; return drew; }
                        } else iv.push(0, tb - ta);
                        for (var v = 0; v < iv.length; v += 2) {
                            var s0 = ta + iv[v], s1 = ta + iv[v + 1];
                            if (genVerts + 2 > GEN_BUDGET) { stats.skipped.patternBudget = (stats.skipped.patternBudget || 0) + 1; return drew; }
                            genVerts += 2;
                            addPoly([Ox + ux * s0, Oy + uy * s0, Ox + ux * s1, Oy + uy * s1], mm, false, layer, ex);
                            drew = true;
                        }
                    }
                }
            }
            if (drew) stats.patternHatches++;
            else if (dense) {
                // 줄이 너무 촘촘해 선으로는 못 보임 → 연한 회색 채움으로 대신
                stats.skipped.patternDense = (stats.skipped.patternDense || 0) + 1;
                var fid = ++fillSeq;
                loops.forEach(function (lp) { addPoly(lp, mm, true, layer, { fill: true, fillId: fid, fillGray: SOLID_HATCH_GRAY }); });
                return true;
            }
            return drew;
        }

        function gnAt(ps, from, code) {
            for (var k = from; k < ps.length && k < from + 40; k++) {
                if (ps[k][0] === code) return parseFloat(ps[k][1]) || 0;
                if (ps[k][0] === 72 || ps[k][0] === 92 || ps[k][0] === 97) break;
            }
            return 0;
        }

        function hatchSplineEdge(ps, from, segTol) {
            var deg = 3, knots = [], ctrl = [], w = [];
            for (var k = from; k < ps.length; k++) {
                var c = ps[k][0];
                if (c === 72 || c === 92 || c === 97 || c === 75) break;
                if (c === 94) deg = parseInt(ps[k][1], 10) || 3;
                else if (c === 40) knots.push(parseFloat(ps[k][1]));
                else if (c === 10) ctrl.push(parseFloat(ps[k][1]), 0);
                else if (c === 20 && ctrl.length) ctrl[ctrl.length - 1] = parseFloat(ps[k][1]);
                else if (c === 42) w.push(parseFloat(ps[k][1]));
            }
            // 2026-12-03 보안 진단 C-2: 조절점이 아주 많은 해치 곡선도 점 2000개까지(splinePoints 와 같은 상한)
            return evalBSplineAdaptive(deg, ctrl, knots, w.length ? w : null, segTol != null ? segTol : tol, 2000);
        }

        // 경계 조각(선·호·곡선)을 현재 고리에 잇는다.
        // 반환: 이어 붙였으면 true. 다음 조각의 시작점이 현재 고리 끝과 멀면(끊긴 경계)
        // 아무것도 붙이지 않고 false — 호출부가 고리를 끊어, 흩어진 조각을 한 고리로
        // 이어붙여 도면을 가로지르는 채움 선(부채꼴)이 생기는 것을 막는다.
        function appendSeg(pts, seg) {
            if (!seg || seg.length < 2) return true;
            if (pts.length < 2) { for (var k0 = 0; k0 < seg.length; k0++) pts.push(seg[k0]); return true; }
            var gap = Math.abs(pts[pts.length - 2] - seg[0]) + Math.abs(pts[pts.length - 1] - seg[1]);
            // 조각 길이에 상대적인 허용오차(도면 축척과 무관). 제대로 이어지는 경계는 끝점이
            // 정확히 같아 gap≈0 이고, 끊긴 경계는 gap 이 조각 길이보다 훨씬 크다.
            var segLen = Math.abs(seg[0] - seg[seg.length - 2]) + Math.abs(seg[1] - seg[seg.length - 1]);
            var tol = Math.max(1e-6, segLen * 1e-3);
            if (gap > tol) return false;
            for (var k = 2; k < seg.length; k++) pts.push(seg[k]);
            return true;
        }

        function reversePts(a) {
            var out = [];
            for (var k = a.length - 2; k >= 0; k -= 2) out.push(a[k], a[k + 1]);
            return out;
        }

        function splinePoints(e, segTol) {
            var deg = gi(e, 71, 3);
            var flags = gi(e, 70, 0);
            var knots = allN(e, 40);
            var w = allN(e, 41);
            var ctrl = [], fit = [];
            var ps = e.pairs;
            for (var k = 0; k < ps.length; k++) {
                var c = ps[k][0];
                if (c === 10) ctrl.push(parseFloat(ps[k][1]), 0);
                else if (c === 20 && ctrl.length) ctrl[ctrl.length - 1] = parseFloat(ps[k][1]);
                else if (c === 11) fit.push(parseFloat(ps[k][1]), 0);
                else if (c === 21 && fit.length) fit[fit.length - 1] = parseFloat(ps[k][1]);
            }
            var useTol = segTol != null ? segTol : tol;
            var nCtrl = ctrl.length / 2;
            if (nCtrl >= 2 && knots.length) {
                var res = evalBSplineAdaptive(deg, ctrl, knots, (flags & 4) && w.length ? w : null, useTol, 2000);
                if (res) return res;
            }
            if (fit.length >= 4) return catmullRom(fit, !!(flags & 1), 8, useTol, 2000);
            return ctrl.length >= 4 ? ctrl : null;
        }

        function polylineEntity(e, m, layer) {
            var flags = gi(e, 70, 0);
            if (flags & (16 | 64)) { // 3D 망·다면 망은 건너뜀
                stats.skipped.unsupported['POLYLINE-MESH'] = (stats.skipped.unsupported['POLYLINE-MESH'] || 0) + 1;
                return;
            }
            var is3d = !!(flags & 8);
            var verts = [];
            (e.vertices || []).forEach(function (v) {
                var vf = gi(v, 70, 0);
                if (vf & 16) return; // 스플라인 뼈대 점
                verts.push({ x: gn(v, 10, 0), y: gn(v, 20, 0), b: is3d ? 0 : gn(v, 42, 0) });
            });
            var closed = !!(flags & 1);
            var w0 = gn(e, 40, 0), w1 = gn(e, 41, 0);
            var mm = is3d ? m : ocsMatrix(e, m);
            addPoly(bulgePath(verts, closed, localTol(mm)), mm, closed, layer, { width: Math.min(w0, w1) > 0 ? (w0 + w1) / 2 : 0 });
        }

        function emit(e, m, parentLayer, depth) {
            if (++visits > maxVisits) {
                throw userError('도면이 너무 큽니다(객체가 너무 많음). 캐드에서 필요 없는 객체를 지우고 다시 저장해 주세요.');
            }
            var type = e.type;
            if (gi(e, 67, 0) === 1) { stats.skipped.paperSpace++; return; }
            if (gi(e, 60, 0) === 1) { stats.skipped.invisible++; return; }
            var own = gs(e, 8, '0');
            var layer = (String(own) === '0' && parentLayer) ? parentLayer : own;
            if (type === 'INSERT') {
                // 블록 참조는 동결이면 통째로, 꺼짐이면 0 레이어 자식만 숨는다(자식 검사에서)
                if (layerFrozen(layer) || String(layer).toUpperCase() === 'DEFPOINTS') { stats.skipped.hiddenLayer++; return; }
            } else if (layerHidden(layer)) {
                stats.skipped.hiddenLayer++;
                return;
            }
            tally(type);
            var pts, mm;
            var prevCur = cur, prevBy = byBlock;
            cur = resolveStyle(e, layer);
            byBlock = cur; // 이 객체가 블록을 펼치면 그 안의 BYBLOCK이 이 모양을 받는다
            try {
            switch (type) {
                case 'LINE':
                    addPoly([gn(e, 10, 0), gn(e, 20, 0), gn(e, 11, 0), gn(e, 21, 0)], m, false, layer);
                    break;
                case 'LWPOLYLINE': {
                    var closed = !!(gi(e, 70, 0) & 1);
                    var cw = gn(e, 43, 0);
                    if (!(cw > 0)) {
                        // 꼭짓점별 폭이 모두 같으면 그 폭
                        var ws = allN(e, 40).concat(allN(e, 41));
                        if (ws.length && ws.every(function (v) { return Math.abs(v - ws[0]) < 1e-9; })) cw = ws[0];
                    }
                    mm = ocsMatrix(e, m);
                    addPoly(bulgePath(lwPolylinePoints(e), closed, localTol(mm)), mm, closed, layer, { width: cw > 0 ? cw : 0 });
                    break;
                }
                case 'POLYLINE':
                    polylineEntity(e, m, layer);
                    break;
                case 'CIRCLE':
                    mm = ocsMatrix(e, m);
                    pts = arcPoints(gn(e, 10, 0), gn(e, 20, 0), gn(e, 40, 0), 0, Math.PI * 2, localTol(mm), []);
                    addPoly(pts, mm, true, layer);
                    break;
                case 'ARC': {
                    var sa = gn(e, 50, 0), ea = gn(e, 51, 360);
                    var sw = ea - sa;
                    // 2026-11-12 시작각 = 끝각이면 길이 0인 호 — 캐드는 아무것도 안 그린다. 예전엔 360°를 더해
                    // 반지름 그대로 온 원이 생겼다(농협광주 지상2층 주차 레이어 R=25000 → 도면 위 큰 원).
                    if (Math.abs(sw) < 1e-9) {
                        stats.skipped.zeroArc = (stats.skipped.zeroArc || 0) + 1;
                        break;
                    }
                    while (sw <= 0) sw += 360;
                    mm = ocsMatrix(e, m);
                    pts = arcPoints(gn(e, 10, 0), gn(e, 20, 0), gn(e, 40, 0), sa * Math.PI / 180, sw * Math.PI / 180, localTol(mm), []);
                    addPoly(pts, mm, false, layer);
                    break;
                }
                case 'ELLIPSE': {
                    var t0 = gn(e, 41, 0), t1 = gn(e, 42, Math.PI * 2);
                    pts = ellipsePoints(gn(e, 10, 0), gn(e, 20, 0), gn(e, 11, 1), gn(e, 21, 0), gn(e, 40, 1), t0, t1, isMirroredExtrusion(e), localTol(m), []);
                    var full = Math.abs((t1 - t0) - Math.PI * 2) < 1e-6;
                    addPoly(pts, m, full, layer);
                    break;
                }
                case 'SPLINE':
                    pts = splinePoints(e, localTol(m));
                    if (pts) addPoly(pts, m, !!(gi(e, 70, 0) & 1), layer);
                    break;
                case 'LEADER': {
                    var xs = allN(e, 10), ys = allN(e, 20);
                    pts = [];
                    for (var k = 0; k < Math.min(xs.length, ys.length); k++) pts.push(xs[k], ys[k]);
                    addPoly(pts, m, false, layer);
                    // 화살촉(71=1): 첫 점에 작은 세모
                    if (gi(e, 71, 1) !== 0 && pts.length >= 4) {
                        var asz = headerNum(header, '$DIMASZ', 2.5) * (headerNum(header, '$DIMSCALE', 1) || 1);
                        var ax = pts[0], ay = pts[1], bx = pts[2] - ax, by = pts[3] - ay;
                        var L = Math.hypot(bx, by);
                        if (L > 1e-9 && asz > 0) {
                            bx /= L; by /= L;
                            var hw = asz / 6;
                            addPoly([ax, ay, ax + bx * asz - by * hw, ay + by * asz + bx * hw, ax + bx * asz + by * hw, ay + by * asz - bx * hw],
                                m, true, layer, { fill: true, fillId: ++fillSeq });
                        }
                    }
                    break;
                }
                case 'SOLID':
                case 'TRACE': {
                    var x0 = gn(e, 10, 0), y0 = gn(e, 20, 0), x1 = gn(e, 11, 0), y1 = gn(e, 21, 0);
                    var x2 = gn(e, 12, 0), y2 = gn(e, 22, 0), x3 = gn(e, 13, x2), y3 = gn(e, 23, y2);
                    // 넷째 점이 셋째와 순서가 바뀐다(DXF SOLID 규칙)
                    addPoly([x0, y0, x1, y1, x3, y3, x2, y2], ocsMatrix(e, m), true, layer, { fill: true, fillId: ++fillSeq });
                    break;
                }
                case 'HATCH': {
                    // 2026-12-02 솔리드 해치 = 연한 회색 채움, 무늬(선) 해치 = 무늬 선을 경계 안에 잘라 그대로 선으로
                    var solid = gi(e, 70, 0) === 1 || String(gs(e, 2, '')).toUpperCase() === 'SOLID';
                    mm = ocsMatrix(e, m);
                    var loops = hatchLoops(e, localTol(mm));
                    if (solid) {
                        var id = ++fillSeq;
                        stats.solidHatches++;
                        loops.forEach(function (lp) { addPoly(lp, mm, true, layer, { fill: true, fillId: id, fillGray: SOLID_HATCH_GRAY }); });
                    } else if (!patternHatch(e, loops, mm, layer)) {
                        stats.skipped.patternHatch++;
                    }
                    break;
                }
                case 'TEXT':
                    doText(e, m, layer, 73);
                    break;
                case 'MTEXT':
                    doMText(e, m, layer);
                    break;
                case 'ATTDEF':
                    // 2026-11-24 블록 안 「고정 속성」(70&2)은 블록에 박힌 글자라 캐드에 그대로 보인다(행·열 풍선 번호 등).
                    // 고정이 아닌 속성은 블록을 넣을 때 ATTRIB로 따로 들어오므로 정의는 그리지 않는다.
                    if (depth > 0 && (gi(e, 70, 0) & 2) && !(gi(e, 70, 0) & 1)) doText(e, m, layer, 74);
                    else if (depth === 0 && !(gi(e, 70, 0) & 1) && String(gs(e, 2, '')).trim()) {
                        // 2026-11-24 모형 공간에 혼자 있는 속성 정의 = 블록을 분해하고 남은 것. 캐드는 「태그」(2)를 글자로 보여 준다
                        // (영광스포티움 지하1층: 행·열 풍선을 분해해 「A」「3」 태그가 남음 → 예전엔 46개 전부 빠졌다)
                        var tagPairs = e.pairs.filter(function (p) { return p[0] !== 1; }).concat([[1, gs(e, 2, '')]]);
                        doText({ type: 'ATTDEF', pairs: tagPairs }, m, layer, 74);
                    } else stats.skipped.attdef++;
                    break;
                case 'INSERT':
                    doInsert(e, m, layer, depth);
                    break;
                case 'ACAD_TABLE': {
                    // 2026-11-24 표: 그려진 모양이 익명 블록(*T…)에 들어 있다 — 블록처럼 넣는다
                    var tb = gs(e, 2, '');
                    var tblk = tb && blocks[String(tb).toUpperCase()];
                    if (tblk) drawBlock(tblk, mul(ocsMatrix(e, m), tr(gn(e, 10, 0), gn(e, 20, 0))), layer, depth + 1);
                    else stats.skipped.unsupported[type] = (stats.skipped.unsupported[type] || 0) + 1;
                    break;
                }
                case 'MLINE':
                    doMLine(e, ocsMatrix(e, m), layer);
                    break;
                case 'MULTILEADER':
                case 'MLEADER':
                    doMultiLeader(e, m, layer, depth);
                    break;
                case 'DIMENSION': {
                    var bn = gs(e, 2, '');
                    var blk = bn && blocks[String(bn).toUpperCase()];
                    if (blk) drawBlock(blk, m, layer, depth + 1);
                    break;
                }
                case 'POINT':
                case 'VIEWPORT':
                case 'XLINE':
                case 'RAY':
                    break;
                default:
                    stats.skipped.unsupported[type] = (stats.skipped.unsupported[type] || 0) + 1;
            }
            } finally {
                cur = prevCur; byBlock = prevBy;
            }
        }

        function drawBlock(blk, m, layer, depth) {
            if (depth > maxDepth) { stats.recursionStops++; return; }
            if (blk._busy) { stats.recursionStops++; return; }
            blk._busy = true;
            try {
                var bm = mul(m, tr(-blk.baseX, -blk.baseY));
                for (var i = 0; i < blk.entities.length; i++) emit(blk.entities[i], bm, layer, depth);
            } finally {
                blk._busy = false;
            }
        }

        // ---- 다중 지시선(MULTILEADER) — 풍선(블록+속성 글자)·글자·지시선 (2026-11-24) ----
        var blocksByRecord = null, attdefByHandle = null;
        function indexBlocks() {
            if (blocksByRecord) return;
            blocksByRecord = {}; attdefByHandle = {};
            Object.keys(blocks).forEach(function (k) {
                var b = blocks[k];
                if (b.recordHandle) blocksByRecord[b.recordHandle] = b;
                (b.entities || []).forEach(function (be) {
                    if (be.type === 'ATTDEF') { var h = String(gs(be, 5, '') || '').toUpperCase(); if (h) attdefByHandle[h] = { e: be, blk: b }; }
                });
            });
        }

        /** 다중 지시선 짝들을 구역별로 나눠 읽는다(CONTEXT_DATA{ / LEADER{ / LEADER_LINE{ 의 같은 번호가 뜻이 다르다) */
        function readMultiLeader(e) {
            var ps = e.pairs;
            var ctx = { leaders: [] }, top = { attrs: [] };
            var where = 'top', leader = null, line = null, curAttr = null;
            for (var i = 0; i < ps.length; i++) {
                var c = ps[i][0], v = ps[i][1];
                var vs = String(v);
                if (c === 300 && /CONTEXT_DATA\{/i.test(vs)) { where = 'ctx'; continue; }
                if (where === 'ctx' && c === 301) { where = 'top'; continue; }
                if ((where === 'ctx') && c === 302 && /LEADER\{/i.test(vs)) { where = 'leader'; leader = { lines: [], last: null, dog: null, dogLen: 0 }; ctx.leaders.push(leader); continue; }
                if (where === 'leader' && c === 303) { where = 'ctx'; leader = null; continue; }
                if (where === 'leader' && c === 304 && /LEADER_LINE\{/i.test(vs)) { where = 'line'; line = []; leader.lines.push(line); continue; }
                if (where === 'line' && c === 305) { where = 'leader'; line = null; continue; }
                var f = parseFloat(v);
                if (where === 'line') {
                    if (c === 10) line.push([f, 0]);
                    else if (c === 20 && line.length) line[line.length - 1][1] = f;
                } else if (where === 'leader') {
                    if (c === 10) leader.last = [f, 0];
                    else if (c === 20 && leader.last) leader.last[1] = f;
                    else if (c === 11) leader.dog = [f, 0];
                    else if (c === 21 && leader.dog) leader.dog[1] = f;
                    else if (c === 40) leader.dogLen = f;
                    else if (c === 291) leader.hasDog = parseInt(v, 10) === 1;
                } else if (where === 'ctx') {
                    if (!(c in ctx)) ctx[c] = (c === 304 || c === 341) ? vs : f;
                    else if (c === 304) ctx[c] += vs; // 긴 글자가 나뉜 경우
                } else {
                    if (c === 330) { curAttr = { handle: vs.toUpperCase(), text: '' }; top.attrs.push(curAttr); }
                    else if (c === 302 && curAttr) { curAttr.text = vs; curAttr = null; }
                    else if (!(c in top)) top[c] = (c === 344 || c === 342) ? vs : f;
                }
            }
            return { ctx: ctx, top: top };
        }

        function doMultiLeader(e, m, layer, depth) {
            indexBlocks();
            var ml = readMultiLeader(e);
            var C = ml.ctx, T = ml.top;
            var drew = false;
            // 지시선(170=0이면 안 보이는 선)
            if (T[170] !== 0) {
                var arrow = C[140] > 0 ? C[140] : 0;
                C.leaders.forEach(function (ld) {
                    ld.lines.forEach(function (ln) {
                        if (!ln.length) return;
                        var pts = [];
                        ln.forEach(function (p) { pts.push(p[0], p[1]); });
                        if (ld.last) pts.push(ld.last[0], ld.last[1]);
                        if (ld.last && ld.dog && (ld.hasDog !== false) && ld.dogLen > 0 && T[291] !== 0) {
                            pts.push(ld.last[0] + ld.dog[0] * ld.dogLen, ld.last[1] + ld.dog[1] * ld.dogLen);
                        }
                        if (pts.length >= 4) { addPoly(pts, m, false, layer); drew = true; }
                        // 화살촉: 첫 점에 작은 세모
                        if (arrow > 0 && pts.length >= 4) {
                            var ax = pts[0], ay = pts[1], bx = pts[2] - ax, by = pts[3] - ay;
                            var L = Math.hypot(bx, by);
                            if (L > 1e-9) {
                                bx /= L; by /= L;
                                var hw = arrow / 6;
                                addPoly([ax, ay, ax + bx * arrow - by * hw, ay + by * arrow + bx * hw, ax + bx * arrow + by * hw, ay + by * arrow - bx * hw],
                                    m, true, layer, { fill: true, fillId: ++fillSeq });
                            }
                        }
                    });
                });
            }
            // 글자 내용
            if (C[290] === 1 && C[304]) {
                var rotRad = C[42] || 0;
                var att = (C[171] >= 1 && C[171] <= 9) ? C[171] : 1;
                doMText({ type: 'MTEXT', pairs: [[1, C[304]], [10, C[12] || 0], [20, C[22] || 0], [40, C[41] || 0], [71, att], [50, rotRad * 180 / Math.PI]] }, m, layer);
                drew = true;
            }
            // 블록 내용(풍선) + 속성 값
            var rec = String(C[341] || T[344] || '').toUpperCase();
            var blk = (C[296] === 1 || T[344]) && rec ? blocksByRecord[rec] : null;
            if (blk && depth + 1 <= maxDepth) {
                var sx = C[16] || 1, sy = C[26] || sx;
                var bm = mul(m, mul(tr(C[15] || 0, C[25] || 0), mul(rot(C[46] || 0), scl(sx, sy))));
                drawBlock(blk, bm, layer, depth + 1);
                var inBlk = mul(bm, tr(-blk.baseX, -blk.baseY));
                T.attrs.forEach(function (a) {
                    var def = attdefByHandle[a.handle];
                    if (!def || !a.text) return;
                    if (gi(def.e, 70, 0) & 1) return; // 숨김
                    var pairs = def.e.pairs.filter(function (p) { return p[0] !== 1; }).concat([[1, a.text]]);
                    var own = gs(def.e, 8, '0');
                    doText({ type: 'ATTRIB', pairs: pairs }, inBlk, String(own) === '0' ? layer : own, 74);
                });
                drew = true;
            }
            if (!drew) stats.skipped.unsupported[e.type] = (stats.skipped.unsupported[e.type] || 0) + 1;
        }

        function doInsert(e, m, layer, depth) {
            var name = gs(e, 2, '');
            var blk = name && blocks[String(name).toUpperCase()];
            if (blk && !(blk.flags & 4)) { // 4 = 외부 참조(xref)는 내용이 없음
                var sx = gn(e, 41, 1) || 1, sy = gn(e, 42, 1) || 1;
                var r = gn(e, 50, 0) * Math.PI / 180;
                var cols = Math.max(1, gi(e, 70, 1)), rows = Math.max(1, gi(e, 71, 1));
                var cs = gn(e, 44, 0), rs = gn(e, 45, 0);
                if (cols * rows > 10000) { cols = Math.min(cols, 100); rows = Math.min(rows, 100); }
                var base = mul(ocsMatrix(e, m), mul(tr(gn(e, 10, 0), gn(e, 20, 0)), rot(r)));
                for (var ci = 0; ci < cols; ci++) {
                    for (var ri = 0; ri < rows; ri++) {
                        var im = mul(base, mul(tr(ci * cs, ri * rs), scl(sx, sy)));
                        drawBlock(blk, im, layer, depth + 1);
                    }
                }
            }
            // 속성(ATTRIB)은 이미 실좌표 — 블록 행렬이 아니라 바깥 행렬만
            (e.attribs || []).forEach(function (a) {
                if (gi(a, 70, 0) & 1) return; // 숨김 속성
                if (gi(a, 67, 0) === 1) return;
                var own = gs(a, 8, '0');
                var al = (String(own) === '0') ? layer : own;
                if (layerHidden(al)) return;
                tally('ATTRIB');
                doText(a, m, al, 74);
            });
        }

        for (var i = 0; i < (doc.entities || []).length; i++) emit(doc.entities[i], IDENT, null, 0);

        stats.vertices = vertexTotal;
        // 올리기 화면이 「못 그린 객체」를 알려 줄 수 있게 마지막 결과를 남긴다(2026-11-24)
        if (typeof api !== 'undefined' && api) api.lastStats = stats;
        var bounds = computeBounds(polylines, texts, stats, opts.trimOutliers !== false);
        var keptP = bounds.keep ? polylines.filter(function (p, idx) { return bounds.keep.p[idx]; }) : polylines;
        var keptT = bounds.keep ? texts.filter(function (t, idx) { return bounds.keep.t[idx]; }) : texts;
        var layers = Object.keys(layerCount).sort().map(function (k) { return { name: k, count: layerCount[k] }; });
        return {
            polylines: keptP,
            texts: keptT,
            bounds: bounds.box,
            layers: layers,
            unit: headerNum(header, '$INSUNITS', 0) | 0,
            stats: stats
        };
    }

    // ───────────────────────── 범위(멀리 떨어진 쓰레기 거르기) ─────────────────────────

    function percentile(sorted, q) {
        if (!sorted.length) return NaN;
        var idx = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)));
        return sorted[idx];
    }

    /**
     * 꼭짓점 1~99% 범위보다 전체 범위가 훨씬(TRIM_RATIO배) 크면 1~99% 범위 + 여유를 쓰고
     * 그 밖에 통째로 있는 객체는 뺀다.
     */
    var TRIM_RATIO = 4;

    /** 글자 대강의 상자 네 모서리(글자 폭 ≈ 높이 × 0.8 × 글자 수) */
    function textCorners(t) {
        var w = t.h * 0.8 * String(t.text || '').length * (t.widthFactor || 1);
        var x0 = t.hAlign === 1 ? -w / 2 : (t.hAlign === 2 ? -w : 0);
        var y0 = t.vAlign === 2 ? -t.h / 2 : (t.vAlign === 3 ? -t.h : (t.vAlign === 1 ? 0 : -t.h * 0.3));
        var y1 = y0 + t.h * (t.vAlign === 0 ? 1.3 : 1);
        var r = (t.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
        return [[x0, y0], [x0 + w, y0], [x0 + w, y1], [x0, y1]].map(function (q) {
            return [t.x + q[0] * c - q[1] * s, t.y + q[0] * s + q[1] * c];
        });
    }
    /**
     * 도곽(테두리 사각형) 밖 부스러기 걸러내기(2026-11-18, 광주 굿모닝병원 지하1층).
     * 도곽 바깥 멀리 작은 원·짧은 선 몇 개가 있으면 범위가 세로로 늘어나 도면이 작게 한쪽으로 쏠렸다.
     * TRIM_RATIO(4배)에 못 미치는 거리라 기존 걸러내기로는 안 잡힘.
     * - 도곽: 본 도면(꼭짓점 1~99%) 폭·높이보다 긴 수평선 위·아래 + 수직선 왼·오른쪽이 사각형을 이루고
     *   꼭짓점 99% 이상이 그 안에 있을 때만
     * - 도곽과 아예 안 겹치는 객체(글자는 기준점이 밖)만 빼고, 빼는 꼭짓점이 전체 2% 이하일 때만
     */
    function trimOutsideFrame(polylines, texts, stats, full, core, xs, ys) {
        var cw = core.maxX - core.minX, ch = core.maxY - core.minY;
        if (!(cw > 0) || !(ch > 0)) return null;
        var hs = [], vs = [];
        function seg(x1, y1, x2, y2) {
            var dx = Math.abs(x2 - x1), dy = Math.abs(y2 - y1);
            if (dx >= cw && dy <= dx * 1e-6) hs.push({ y: (y1 + y2) / 2, a: Math.min(x1, x2), b: Math.max(x1, x2) });
            else if (dy >= ch && dx <= dy * 1e-6) vs.push({ x: (x1 + x2) / 2, a: Math.min(y1, y2), b: Math.max(y1, y2) });
        }
        polylines.forEach(function (p) {
            var n = p.pts.length;
            for (var i = 0; i + 3 < n; i += 2) seg(p.pts[i], p.pts[i + 1], p.pts[i + 2], p.pts[i + 3]);
            // 닫힌 폴리선(도곽을 꼭짓점 4개 사각형으로 그린 경우)은 마지막→첫 점 변이 점 목록에 없다(2026-12-02).
            // 이 변이 빠지면 도곽 왼쪽 세로선을 못 찾아 우하단 부스러기 때문에 도면이 작게 쏠렸다.
            if (p.closed && n >= 6) seg(p.pts[n - 2], p.pts[n - 1], p.pts[0], p.pts[1]);
        });
        if (hs.length < 2 || vs.length < 2) return null;
        function pick(arr, key, low) {
            var best = arr[0];
            arr.forEach(function (s) { if (low ? s[key] < best[key] : s[key] > best[key]) best = s; });
            return best;
        }
        var bot = pick(hs, 'y', true), top = pick(hs, 'y', false), lef = pick(vs, 'x', true), rig = pick(vs, 'x', false);
        var fr = { minX: lef.x, maxX: rig.x, minY: bot.y, maxY: top.y };
        var fw = fr.maxX - fr.minX, fh = fr.maxY - fr.minY;
        if (!(fw > 0) || !(fh > 0)) return null;
        var tol = Math.max(fw, fh) * 0.01;
        function spans(s, lo, hi) { return s.a <= lo + tol && s.b >= hi - tol; }
        if (!spans(bot, fr.minX, fr.maxX) || !spans(top, fr.minX, fr.maxX) ||
            !spans(lef, fr.minY, fr.maxY) || !spans(rig, fr.minY, fr.maxY)) return null;
        // 도곽이 곧 전체 범위면 버릴 것이 없다 — 4배 거르기도 하지 않게 알린다(2026-12-17, 장성병원 옥탑층:
        // 계단에 점이 몰려 도곽이 5.6배로 보여서 치수·통심·글자가 빠지고 도곽이 종이 밖으로 나갔다)
        if (full.minX >= fr.minX - tol && full.maxX <= fr.maxX + tol &&
            full.minY >= fr.minY - tol && full.maxY <= fr.maxY + tol) return { whole: true };
        var inCnt = 0;
        for (var k = 0; k < xs.length; k++) {
            if (xs[k] >= fr.minX - tol && xs[k] <= fr.maxX + tol && ys[k] >= fr.minY - tol && ys[k] <= fr.maxY + tol) inCnt++;
        }
        if (inCnt < xs.length * 0.99) return null;
        // 도곽 바로 바깥 작은 원도 빼도록 겹침 판정 여유는 작게(0.1%)
        var et = Math.max(fw, fh) * 0.001;
        var box = { minX: fr.minX - et, minY: fr.minY - et, maxX: fr.maxX + et, maxY: fr.maxY + et };
        var keep = { p: new Array(polylines.length), t: new Array(texts.length) };
        var nb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        function grow(x, y) {
            if (x < nb.minX) nb.minX = x; if (x > nb.maxX) nb.maxX = x;
            if (y < nb.minY) nb.minY = y; if (y > nb.maxY) nb.maxY = y;
        }
        var dropP = 0, dropT = 0, dropV = 0, totalV = texts.length;
        polylines.forEach(function (p, idx) {
            totalV += p.pts.length / 2;
            var a = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
            for (var i = 0; i < p.pts.length; i += 2) {
                var x = p.pts[i], y = p.pts[i + 1];
                if (x < a.minX) a.minX = x; if (x > a.maxX) a.maxX = x;
                if (y < a.minY) a.minY = y; if (y > a.maxY) a.maxY = y;
            }
            var inside = !(a.maxX < box.minX || a.minX > box.maxX || a.maxY < box.minY || a.minY > box.maxY);
            keep.p[idx] = inside;
            if (!inside) { dropP++; dropV += p.pts.length / 2; return; }
            for (var j = 0; j < p.pts.length; j += 2) grow(p.pts[j], p.pts[j + 1]);
        });
        texts.forEach(function (tx, idx) {
            var inside = tx.x >= box.minX && tx.x <= box.maxX && tx.y >= box.minY && tx.y <= box.maxY;
            keep.t[idx] = inside;
            if (!inside) { dropT++; dropV++; return; }
            textCorners(tx).forEach(function (c) { grow(c[0], c[1]); });
        });
        if (!(dropP + dropT) || dropV > totalV * 0.02 || !isFinite(nb.minX)) return null;
        stats.droppedPolylines += dropP;
        stats.droppedTexts += dropT;
        stats.trimmed = true;
        stats.trimmedByFrame = true;
        stats.fullBounds = full;
        return { box: nb, keep: keep };
    }

    function computeBounds(polylines, texts, stats, allowTrim) {
        var full = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        var total = 0;
        polylines.forEach(function (p) { total += p.pts.length / 2; });
        total += texts.length;
        if (!total) return { box: null, keep: null };
        var stride = Math.max(1, Math.floor(total / 400000));
        var xs = [], ys = [];
        var counter = 0;
        function take(x, y) {
            if (!isFinite(x) || !isFinite(y)) return;
            if (x < full.minX) full.minX = x; if (x > full.maxX) full.maxX = x;
            if (y < full.minY) full.minY = y; if (y > full.maxY) full.maxY = y;
            if ((counter++ % stride) === 0) { xs.push(x); ys.push(y); }
        }
        polylines.forEach(function (p) { for (var i = 0; i < p.pts.length; i += 2) take(p.pts[i], p.pts[i + 1]); });
        texts.forEach(function (t) { take(t.x, t.y); });
        if (!isFinite(full.minX)) return { box: null, keep: null };
        // 글자는 기준점만이 아니라 대강의 글자 상자까지 범위에 넣는다(가장자리 글자가 잘리지 않게)
        function growFullByText(t) {
            textCorners(t).forEach(function (c) {
                if (c[0] < full.minX) full.minX = c[0]; if (c[0] > full.maxX) full.maxX = c[0];
                if (c[1] < full.minY) full.minY = c[1]; if (c[1] > full.maxY) full.maxY = c[1];
            });
        }
        function untrimmed() { texts.forEach(growFullByText); return { box: full, keep: null }; }
        if (!allowTrim || xs.length < 20) return untrimmed();
        var sx = Float64Array.from(xs).sort(), sy = Float64Array.from(ys).sort();
        var t = { minX: percentile(sx, 0.01), maxX: percentile(sx, 0.99), minY: percentile(sy, 0.01), maxY: percentile(sy, 0.99) };
        var tw = t.maxX - t.minX, th = t.maxY - t.minY;
        var size = Math.max(tw, th);
        if (!(size > 0)) return untrimmed();
        var framed = trimOutsideFrame(polylines, texts, stats, full, t, xs, ys);
        if (framed) return framed.whole ? untrimmed() : framed;
        var fw = full.maxX - full.minX, fh = full.maxY - full.minY;
        if (Math.max(fw, fh) <= size * TRIM_RATIO) return untrimmed();
        // 여유: 걸러낸 범위 크기의 절반씩
        var mg = size * 0.5;
        var box = { minX: t.minX - mg, minY: t.minY - mg, maxX: t.maxX + mg, maxY: t.maxY + mg };
        var keep = { p: new Array(polylines.length), t: new Array(texts.length) };
        var nb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        function grow(x, y) {
            x = Math.max(box.minX, Math.min(box.maxX, x));
            y = Math.max(box.minY, Math.min(box.maxY, y));
            if (x < nb.minX) nb.minX = x; if (x > nb.maxX) nb.maxX = x;
            if (y < nb.minY) nb.minY = y; if (y > nb.maxY) nb.maxY = y;
        }
        polylines.forEach(function (p, idx) {
            var a = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
            for (var i = 0; i < p.pts.length; i += 2) {
                var x = p.pts[i], y = p.pts[i + 1];
                if (x < a.minX) a.minX = x; if (x > a.maxX) a.maxX = x;
                if (y < a.minY) a.minY = y; if (y > a.maxY) a.maxY = y;
            }
            var inside = !(a.maxX < box.minX || a.minX > box.maxX || a.maxY < box.minY || a.minY > box.maxY);
            keep.p[idx] = inside;
            if (!inside) { stats.droppedPolylines++; return; }
            for (var j = 0; j < p.pts.length; j += 2) grow(p.pts[j], p.pts[j + 1]);
        });
        texts.forEach(function (tx, idx) {
            var inside = tx.x >= box.minX && tx.x <= box.maxX && tx.y >= box.minY && tx.y <= box.maxY;
            keep.t[idx] = inside;
            if (!inside) { stats.droppedTexts++; return; }
            textCorners(tx).forEach(function (c) { grow(c[0], c[1]); });
        });
        stats.trimmed = true;
        stats.fullBounds = full;
        return { box: isFinite(nb.minX) ? nb : box, keep: keep };
    }

    var api = {
        decodeDxfBytes: decodeDxfBytes,
        parseDxf: parseDxf,
        flattenDxf: flattenDxf,
        // 시험·다른 모듈용
        mtextToLines: mtextToLines,
        decodeTextValue: decodeTextValue,
        readPairs: readPairs,
        evalBSpline: evalBSpline,
        userError: userError,
        SAVE_AS_ASCII: SAVE_AS_ASCII,
        SOLID_HATCH_GRAY: SOLID_HATCH_GRAY
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) { root.BSA = root.BSA || {}; root.BSA.dxfRead = api; }
})(typeof window !== 'undefined' ? window : globalThis);
