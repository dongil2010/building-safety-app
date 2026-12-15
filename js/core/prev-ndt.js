/**
 * 전차 비파괴 장비조사(정밀점검 3년 주기) 간편 확인용 순수 모듈.
 * - 앱 내 과거 회차 후보 탐색 및 3년 주기(정밀안전점검·정밀안전진단) 우선순위 정렬
 * - 외부 첨부 자료(prevNdtImages) + 한글 표(prevNdtTables) 정리·병합·삭제·분류
 * - HWPX XML / HWP 표에서 비파괴 관련 표 추출·분류
 * - 회차별 비파괴 항목 요약 집계
 */
(function (root) {
    'use strict';

    var PREFIX = 'pndt_';
    var PRECISION_TYPES = ['정밀안전점검', '정밀안전진단'];
    var TAG_OPTIONS = ['전체', '위치도', '실측', '강도', '탄산화', '기울기', '부동침하', '부재변위', '내화피복', '균열', '사진', '기타'];
    var MAX_TABLES = 30;
    var MAX_TABLE_ROWS = 80;
    var MAX_TABLE_COLS = 20;
    var MAX_CELL_CHARS = 200;

    function docId(bldgId, imageId) {
        return PREFIX + String(bldgId || '') + '_' + String(imageId || '');
    }

    function createId() {
        return 'n' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    }

    function normText(s) {
        return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    }

    function normDong(b) {
        if (!b) return '';
        var d = b.dong != null ? String(b.dong) : '';
        return d.replace(/\s+/g, '').trim().toLowerCase();
    }

    function parseYear(b, rk) {
        var fromB = b && b.inspectionYear != null ? String(b.inspectionYear) : '';
        var m = fromB.match(/\d{4}/);
        if (m) return Number(m[0]);
        var fromRk = rk ? String(rk).match(/\d{4}/) : null;
        return fromRk ? Number(fromRk[0]) : null;
    }

    function defaultRoundRank(rk) {
        if (!rk) return null;
        var parts = String(rk).split('_');
        var y = parseInt(parts[0], 10);
        if (!Number.isFinite(y)) return null;
        var p = parts[1] === '상반기' ? 0 : (parts[1] === '하반기' ? 1 : null);
        return p === null ? null : (y * 10 + p);
    }

    function isPrecisionType(type) {
        return PRECISION_TYPES.indexOf(String(type || '').trim()) >= 0;
    }

    /**
     * 현재 건물과 같은 현장의 과거 회차 후보를 찾고, 3년 주기 정밀점검/진단을 최우선으로 정렬한다.
     * deps: { getSiteName(b), getRoundKey(b), getRoundRank(rk), isActive(b) }
     */
    function findPrevNdtRoundCandidates(buildings, currentBuilding, deps) {
        if (!currentBuilding || !currentBuilding.id) return [];
        var d = deps || {};
        var getSite = typeof d.getSiteName === 'function'
            ? d.getSiteName
            : function (b) { return normText((b && (b.siteName || b.name)) || '').replace(/^🏢\s*/, ''); };
        var getRoundKey = typeof d.getRoundKey === 'function'
            ? d.getRoundKey
            : function (b) {
                var y = b && b.inspectionYear ? String(b.inspectionYear).trim() : '';
                var p = b && b.inspectionPeriod ? String(b.inspectionPeriod).trim() : '';
                return (y && p) ? (y + '_' + p) : (y || '');
            };
        var getRoundRank = typeof d.getRoundRank === 'function' ? d.getRoundRank : defaultRoundRank;
        var isActive = typeof d.isActive === 'function'
            ? d.isActive
            : function (b) { return !!(b && b.id && !b.deleted && !b.trashedAt); };

        var curSite = normText(getSite(currentBuilding));
        if (!curSite) return [];
        var curRk = getRoundKey(currentBuilding) || '';
        var curRank = getRoundRank(curRk);
        var curYear = parseYear(currentBuilding, curRk);
        var curDong = normDong(currentBuilding);

        var candidates = [];
        (Array.isArray(buildings) ? buildings : []).forEach(function (b) {
            if (!isActive(b)) return;
            if (b.id === currentBuilding.id) return;
            if (normText(getSite(b)) !== curSite) return;

            var rk = getRoundKey(b) || '';
            var rank = getRoundRank(rk);
            var year = parseYear(b, rk);

            if (curRank != null && rank != null) {
                if (rank >= curRank) return;
            } else if (curYear != null && year != null) {
                if (year >= curYear) return;
            } else {
                return;
            }

            var yearDiff = (curYear != null && year != null) ? (curYear - year) : null;
            var isPrecision = isPrecisionType(b.inspectionType);
            var isThreeYearCycle = !!(isPrecision && yearDiff != null && yearDiff >= 2 && yearDiff <= 4);
            var dong = normDong(b);
            var sameDong = curDong ? (dong === curDong) : true;
            var dongLabel = b.dong ? (' · ' + normText(b.dong)) : '';
            var typeLabel = b.inspectionType ? (' · ' + normText(b.inspectionType)) : '';
            var roundLabel = rk ? rk.replace(/_/g, ' ') : (year ? (year + '년') : '과거 회차');
            var cycleBadge = isThreeYearCycle ? ' ★3년주기' : (isPrecision ? ' (정밀)' : '');
            var label = roundLabel + typeLabel + dongLabel + cycleBadge;

            candidates.push({
                building: b,
                roundKey: rk,
                rank: rank,
                year: year,
                yearDiff: yearDiff,
                isPrecision: isPrecision,
                isThreeYearCycle: isThreeYearCycle,
                sameDong: sameDong,
                label: label
            });
        });

        candidates.sort(function (a, b) {
            if (a.sameDong !== b.sameDong) return a.sameDong ? -1 : 1;
            if (a.isThreeYearCycle !== b.isThreeYearCycle) return a.isThreeYearCycle ? -1 : 1;
            if (a.isPrecision !== b.isPrecision) return a.isPrecision ? -1 : 1;
            var ra = a.rank != null ? a.rank : ((a.year || 0) * 10);
            var rb = b.rank != null ? b.rank : ((b.year || 0) * 10);
            if (rb !== ra) return rb - ra;
            return String(a.building.id).localeCompare(String(b.building.id));
        });

        return candidates;
    }

    /* ---------------- 외부 첨부 그림/PDF (prevNdtImages / prevNdtDeleted) ---------------- */

    function cleanTag(tag) {
        var t = normText(tag);
        if (!t || t === '전체') return '기타';
        return TAG_OPTIONS.indexOf(t) >= 0 ? t : t.slice(0, 20);
    }

    function cleanItem(p) {
        if (!p || !p.id) return null;
        var out = { id: String(p.id) };
        out.name = p.name != null ? String(p.name).slice(0, 120) : '';
        out.tag = cleanTag(p.tag || '기타');
        var at = Number(p.addedAt) || 0;
        if (at) out.addedAt = at;
        return out;
    }

    function list(bldg) {
        if (!bldg) return [];
        if (!Array.isArray(bldg.prevNdtImages)) bldg.prevNdtImages = [];
        return bldg.prevNdtImages;
    }

    function sanitize(arr) {
        if (!Array.isArray(arr)) return arr;
        return arr.map(cleanItem).filter(Boolean);
    }

    function cleanTombs(map) {
        var out = {};
        if (!map || typeof map !== 'object') return out;
        Object.keys(map).forEach(function (k) {
            var t = Number(map[k]) || 0;
            if (k && t > 0) out[k] = t;
        });
        return out;
    }

    function merge(localB, remoteB) {
        var tombs = cleanTombs(remoteB && remoteB.prevNdtDeleted);
        var lt = cleanTombs(localB && localB.prevNdtDeleted);
        Object.keys(lt).forEach(function (k) { tombs[k] = Math.max(tombs[k] || 0, lt[k]); });
        var byId = {};
        var order = [];
        function take(arr) {
            (Array.isArray(arr) ? arr : []).forEach(function (p) {
                var c = cleanItem(p);
                if (!c || tombs[c.id]) return;
                var prev = byId[c.id];
                if (!prev) {
                    byId[c.id] = c;
                    order.push(c.id);
                } else {
                    if (!prev.name && c.name) prev.name = c.name;
                    if ((!prev.tag || prev.tag === '기타') && c.tag && c.tag !== '기타') prev.tag = c.tag;
                }
                if (p.dataUrl && !byId[c.id].dataUrl) byId[c.id].dataUrl = p.dataUrl;
            });
        }
        take(localB && localB.prevNdtImages);
        take(remoteB && remoteB.prevNdtImages);
        return { images: order.map(function (id) { return byId[id]; }), deleted: tombs };
    }

    function remove(bldg, imageId, now) {
        if (!bldg || !imageId) return false;
        var arr = list(bldg);
        var before = arr.length;
        bldg.prevNdtImages = arr.filter(function (p) { return p && p.id !== imageId; });
        if (!bldg.prevNdtDeleted || typeof bldg.prevNdtDeleted !== 'object') bldg.prevNdtDeleted = {};
        bldg.prevNdtDeleted[imageId] = Number(now) || Date.now();
        return bldg.prevNdtImages.length !== before;
    }

    function move(bldg, imageId, dir) {
        var arr = list(bldg);
        var i = arr.findIndex(function (p) { return p && p.id === imageId; });
        var j = i + (dir < 0 ? -1 : 1);
        if (i < 0 || j < 0 || j >= arr.length) return false;
        var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        return true;
    }

    function setTag(bldg, imageId, tag) {
        var arr = list(bldg);
        var hit = arr.find(function (p) { return p && p.id === imageId; });
        if (!hit) return false;
        hit.tag = cleanTag(tag);
        return true;
    }

    /* ---------------- 외부 한글 표 (prevNdtTables / prevNdtTablesDeleted) ---------------- */

    function cleanRows(rows) {
        if (!Array.isArray(rows)) return [];
        return rows.slice(0, MAX_TABLE_ROWS).map(function (r) {
            if (!Array.isArray(r)) return [];
            return r.slice(0, MAX_TABLE_COLS).map(function (cell) {
                return normText(cell).slice(0, MAX_CELL_CHARS);
            });
        }).filter(function (r) {
            return r.some(function (c) { return c.length > 0; });
        });
    }

    function cleanTableItem(t) {
        if (!t || !t.id) return null;
        var rows = cleanRows(t.rows);
        if (!rows.length) return null;
        var out = {
            id: String(t.id),
            title: normText(t.title || '한글 비파괴 표').slice(0, 120),
            category: normText(t.category || '비파괴').slice(0, 30),
            sourceName: normText(t.sourceName || '').slice(0, 120),
            rows: rows
        };
        var at = Number(t.addedAt) || 0;
        if (at) out.addedAt = at;
        return out;
    }

    function listTables(bldg) {
        if (!bldg) return [];
        if (!Array.isArray(bldg.prevNdtTables)) bldg.prevNdtTables = [];
        return bldg.prevNdtTables;
    }

    function sanitizeTables(arr) {
        if (!Array.isArray(arr)) return arr;
        return arr.slice(0, MAX_TABLES).map(cleanTableItem).filter(Boolean);
    }

    function mergeTables(localB, remoteB) {
        var tombs = cleanTombs(remoteB && remoteB.prevNdtTablesDeleted);
        var lt = cleanTombs(localB && localB.prevNdtTablesDeleted);
        Object.keys(lt).forEach(function (k) { tombs[k] = Math.max(tombs[k] || 0, lt[k]); });
        var byId = {};
        var order = [];
        function take(arr) {
            (Array.isArray(arr) ? arr : []).forEach(function (t) {
                var c = cleanTableItem(t);
                if (!c || tombs[c.id]) return;
                if (!byId[c.id]) {
                    byId[c.id] = c;
                    order.push(c.id);
                }
            });
        }
        take(localB && localB.prevNdtTables);
        take(remoteB && remoteB.prevNdtTables);
        return {
            tables: order.slice(0, MAX_TABLES).map(function (id) { return byId[id]; }),
            deleted: tombs
        };
    }

    function removeTable(bldg, tableId, now) {
        if (!bldg || !tableId) return false;
        var arr = listTables(bldg);
        var before = arr.length;
        bldg.prevNdtTables = arr.filter(function (t) { return t && t.id !== tableId; });
        if (!bldg.prevNdtTablesDeleted || typeof bldg.prevNdtTablesDeleted !== 'object') bldg.prevNdtTablesDeleted = {};
        bldg.prevNdtTablesDeleted[tableId] = Number(now) || Date.now();
        return bldg.prevNdtTables.length !== before;
    }

    /* ---------------- 한글(HWPX / HWP) 비파괴 표 추출 및 분류 ---------------- */

    var CATEGORY_RULES = [
        { category: '내화피복', words: ['내화피복', '플랜지', '웨브'] },
        { category: '실측', words: ['부재실측', '단면치수', '설계치수', '실측치수', '부재 규격'] },
        { category: '강도', words: ['반발경도', '슈미트', 'schmidt', '압축강도', '설계기준강도', 'fck', '추정강도', '강도측정'] },
        { category: '탄산화', words: ['탄산화', '중성화', '피복두께', '잔존피복', '잔존수명'] },
        { category: '기울기', words: ['외벽기울기', '외벽 기울기', '기울기측정', '기울기 측정', '수직도', '경사측정'] },
        { category: '부동침하', words: ['부동침하', '기울기(1/l)', '수직변위'] },
        { category: '부재변위', words: ['부재변위', '부재처짐', '처짐측정', '처짐비'] },
        { category: '균열', words: ['균열게이지', '균열 게이지', '균열팁', '균열 팁', '균열모니터'] },
        { category: '비파괴', words: ['비파괴', '장비조사', '비파괴시험'] }
    ];

    function classifyNdtTable(title, rows) {
        var sampleRows = (Array.isArray(rows) ? rows : []).slice(0, 4).map(function (r) {
            return Array.isArray(r) ? r.join(' ') : '';
        }).join(' ');
        var hay = (String(title || '') + ' ' + sampleRows).toLowerCase();
        var compact = hay.replace(/\s+/g, '');
        for (var i = 0; i < CATEGORY_RULES.length; i++) {
            var rule = CATEGORY_RULES[i];
            for (var j = 0; j < rule.words.length; j++) {
                var w = rule.words[j].toLowerCase();
                if (hay.indexOf(w) >= 0 || compact.indexOf(w.replace(/\s+/g, '')) >= 0) {
                    return rule.category;
                }
            }
        }
        return '';
    }

    function decodeXmlEntities(s) {
        return String(s || '')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&#39;/g, "'")
            .replace(/&#(\d+);/g, function (_m, n) { return String.fromCharCode(Number(n) || 32); })
            .replace(/&#x([0-9a-f]+);/gi, function (_m, h) { return String.fromCharCode(parseInt(h, 16) || 32); })
            .replace(/&amp;/g, '&');
    }

    function stripXmlTags(xml) {
        return decodeXmlEntities(String(xml || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    }

    /**
     * 2026-12-15 [B96] 가장 바깥 <hp:tag> 요소들의 안쪽 XML. 칸 안에 또 표가 있으면 안쪽 </hp:tr>에서
     * 바깥 행이 끊기던 것을 깊이를 세어 막는다.
     */
    function topLevelInner(xml, tag) {
        var re = new RegExp('<(/?)hp:' + tag + '\\b[^>]*>', 'g');
        var out = [];
        var depth = 0;
        var start = -1;
        var m;
        while ((m = re.exec(xml)) !== null) {
            if (m[1]) {
                if (depth > 0 && --depth === 0) out.push(xml.slice(start, m.index));
            } else if (m[0].slice(-2) !== '/>') {
                if (depth++ === 0) start = m.index + m[0].length;
            }
        }
        return out;
    }

    /**
     * HWPX section*.xml에서 표와 직전 제목 문단을 뽑는다.
     * 중첩 표는 바깥 표를 깨뜨리지 않도록 깊이 추적으로 최상위 <hp:tbl>만 추출한다.
     */
    function extractTablesFromHwpxXml(xmlText) {
        var src = String(xmlText || '');
        if (!src) return [];
        var tokens = [];
        var tagRe = /<(\/?)(hp|hh|hc):([A-Za-z0-9_]+)\b[^>]*>/g;
        var tblDepth = 0;
        var tblStart = -1;
        var pDepth = 0;
        var pStart = -1;
        var lastTitle = '';
        var titleUsed = false;   // 이 제목을 앞 표가 이미 썼나
        var out = [];
        var m;

        while ((m = tagRe.exec(src)) !== null) {
            var closing = m[1] === '/';
            var local = m[3];
            var selfClose = m[0].slice(-2) === '/>';
            if (local === 'tbl') {
                if (!closing && !selfClose) {
                    if (tblDepth === 0) {
                        tblStart = m.index;
                        // 2026-12-15 [B96] 표는 문단(<hp:p>) 안에 들어 있다. 그 문단이 닫힐 때 표 글자 전체가 제목으로 잡혀
                        //   다음 표가 앞 표 내용으로 분류됐다 → 같은 문단에서 표 앞에 적힌 글만 제목으로 보고, 문단은 여기서 끝낸다.
                        if (pStart >= 0) {
                            var before = stripXmlTags(src.slice(pStart, m.index));
                            if (before) { lastTitle = before.slice(0, 120); titleUsed = false; }
                            pStart = -1;
                        }
                    }
                    tblDepth++;
                } else if (closing && tblDepth > 0) {
                    tblDepth--;
                    if (tblDepth === 0 && tblStart >= 0) {
                        tokens.push({ xml: src.slice(tblStart, m.index + m[0].length), title: lastTitle, inherited: titleUsed });
                        titleUsed = true;
                        tblStart = -1;
                    }
                }
            } else if (local === 'p' && tblDepth === 0) {
                if (!closing && !selfClose) {
                    if (pDepth === 0) pStart = m.index;
                    pDepth++;
                } else if (closing && pDepth > 0) {
                    pDepth--;
                    if (pDepth === 0 && pStart >= 0) {
                        var txt = stripXmlTags(src.slice(pStart, m.index + m[0].length));
                        if (txt) { lastTitle = txt.slice(0, 120); titleUsed = false; }
                        pStart = -1;
                    }
                }
            }
        }

        tokens.forEach(function (tok, idx) {
            var rows = [];
            var trs = topLevelInner(tok.xml, 'tr');
            for (var ti = 0; ti < trs.length; ti++) {
                var rowCells = topLevelInner(trs[ti], 'tc').map(function (tc) {
                    var tMatches = tc.match(/<hp:t\b[^>]*>[\s\S]*?<\/hp:t>/g) || [];
                    var cellText = tMatches.map(stripXmlTags).filter(Boolean).join(' ');
                    return normText(cellText).slice(0, MAX_CELL_CHARS);
                });
                if (rowCells.some(function (c) { return c.length > 0; })) {
                    rows.push(rowCells.slice(0, MAX_TABLE_COLS));
                }
                if (rows.length >= MAX_TABLE_ROWS) break;
            }
            if (!rows.length) return;
            var title = tok.title || ('표 ' + (idx + 1));
            out.push({
                title: title,
                rows: rows,
                // 제목 없이 이어진 표는 앞 제목을 물려받는다 — 종류는 표 내용을 먼저 보고, 모를 때만 그 제목으로
                category: (tok.inherited && classifyNdtTable('', rows)) || classifyNdtTable(title, rows)
            });
        });
        return out;
    }

    /** HwpRead.readHwpTables 의 { rows, cols, cells:[{row, col, lines}] } 를 2차원 배열로 변환 */
    function hwpTableToRows(tbl) {
        if (!tbl || !Array.isArray(tbl.cells)) return [];
        var rCount = Math.min(MAX_TABLE_ROWS, Math.max(0, Number(tbl.rows) || 0));
        var cCount = Math.min(MAX_TABLE_COLS, Math.max(0, Number(tbl.cols) || 0));
        tbl.cells.forEach(function (c) {
            if (!c) return;
            rCount = Math.min(MAX_TABLE_ROWS, Math.max(rCount, (Number(c.row) || 0) + 1));
            cCount = Math.min(MAX_TABLE_COLS, Math.max(cCount, (Number(c.col) || 0) + 1));
        });
        if (!rCount || !cCount) return [];
        var grid = [];
        for (var r = 0; r < rCount; r++) {
            var line = [];
            for (var c = 0; c < cCount; c++) line.push('');
            grid.push(line);
        }
        tbl.cells.forEach(function (c) {
            if (!c || c.row >= rCount || c.col >= cCount || c.row < 0 || c.col < 0) return;
            var txt = normText(Array.isArray(c.lines) ? c.lines.join(' ') : '');
            if (txt) {
                grid[c.row][c.col] = grid[c.row][c.col]
                    ? (grid[c.row][c.col] + ' ' + txt).slice(0, MAX_CELL_CHARS)
                    : txt.slice(0, MAX_CELL_CHARS);
            }
        });
        return cleanRows(grid);
    }

    function filterNdtTables(rawTables, sourceName) {
        var listIn = Array.isArray(rawTables) ? rawTables : [];
        var matched = [];
        var fallback = [];
        listIn.forEach(function (t, idx) {
            if (!t || !Array.isArray(t.rows) || !t.rows.length) return;
            var title = normText(t.title || ('표 ' + (idx + 1)));
            var cat = t.category || classifyNdtTable(title, t.rows);
            var rec = {
                id: createId(),
                title: title,
                category: cat || '기타',
                sourceName: normText(sourceName || ''),
                rows: cleanRows(t.rows),
                addedAt: Date.now()
            };
            if (cat) matched.push(rec);
            else if (rec.rows.length >= 2) fallback.push(rec);
        });
        if (matched.length) {
            return { matched: true, tables: matched.slice(0, MAX_TABLES) };
        }
        return { matched: false, tables: fallback.slice(0, 10) };
    }

    /* ---------------- 회차 비파괴 요약 집계 ---------------- */

    function summarizeNdtData(items, groups) {
        var counts = {
            실측: 0,
            강도: 0,
            탄산화: 0,
            기울기: 0,
            변위: 0,
            부재변위: 0,
            내화피복: 0,
            균열모니터: 0
        };
        var total = 0;
        (Array.isArray(items) ? items : []).forEach(function (it) {
            if (!it) return;
            var cat = (it.category === '균열모니터' || it.category === '균열게이지') ? '균열모니터' : String(it.category || '').trim();
            if (Object.prototype.hasOwnProperty.call(counts, cat)) counts[cat] += 1;
            else counts[cat] = (counts[cat] || 0) + 1;
            total += 1;
        });
        (Array.isArray(groups) ? groups : []).forEach(function (g) {
            if (!g) return;
            var cat = g.category === '부재변위' ? '부재변위' : '변위';
            counts[cat] = (counts[cat] || 0) + 1;
            total += 1;
        });
        return { counts: counts, total: total };
    }

    var api = {
        PREFIX: PREFIX,
        PRECISION_TYPES: PRECISION_TYPES,
        TAG_OPTIONS: TAG_OPTIONS,
        MAX_TABLES: MAX_TABLES,
        MAX_TABLE_ROWS: MAX_TABLE_ROWS,
        MAX_TABLE_COLS: MAX_TABLE_COLS,
        MAX_CELL_CHARS: MAX_CELL_CHARS,
        docId: docId,
        createId: createId,
        findPrevNdtRoundCandidates: findPrevNdtRoundCandidates,
        list: list,
        sanitize: sanitize,
        merge: merge,
        remove: remove,
        move: move,
        setTag: setTag,
        listTables: listTables,
        sanitizeTables: sanitizeTables,
        mergeTables: mergeTables,
        removeTable: removeTable,
        classifyNdtTable: classifyNdtTable,
        extractTablesFromHwpxXml: extractTablesFromHwpxXml,
        hwpTableToRows: hwpTableToRows,
        filterNdtTables: filterNdtTables,
        summarizeNdtData: summarizeNdtData
    };

    root.BSA = root.BSA || {};
    root.BSA.prevNdt = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
