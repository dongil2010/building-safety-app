/**
 * HWPX(한글) 상태조사표 → 결함 데이터 가져오기
 * - 1·2종: templates/hwpx_survey_template*.hwpx (신가병원 서식)
 * - 3종: templates/hwpx_survey_template_grade3*.hwpx (칠산타워 서식)
 */
(function () {
    const HP_NS = 'http://www.hancom.co.kr/hwpml/2011/paragraph';
    const HS_NS = 'http://www.hancom.co.kr/hwpml/2011/section';

    /**
     * 문단 자기 글자 — 문단 안에 든 표(<hp:tbl>)의 글자는 뺀다.
     * 2026-12-14 [B89] 앱 1·2종 HWPX는 층 제목(「1) 지하1층」)과 첫 상태조사표가 같은 문단에 있어, 표 글자까지 합치면
     * 층 이름에 표 전체 글자가 붙었다(js/report/summary-page.js ownText와 같은 규칙).
     */
    function paraText(p) {
        return Array.from(p.getElementsByTagNameNS(HP_NS, 't')).filter((t) => {
            for (let n = t.parentNode; n && n !== p; n = n.parentNode) {
                if (n.localName === 'tbl') return false;
            }
            return true;
        }).map((t) => t.textContent || '').join('').trim();
    }

    /** 2026-12-13 [B33] 줄바꿈(<hp:lineBreak/>)·탭 자리는 빈칸 */
    function nodeText(n) {
        if (n.nodeType === 3) return n.nodeValue || '';
        if (n.localName === 'lineBreak' || n.localName === 'tab') return ' ';
        return Array.from(n.childNodes || []).map(nodeText).join('');
    }

    /**
     * 칸 글자. 2026-12-13 [B33] 앱은 칸 너비에 맞춰 줄을 나눠 내보내는데(문단 나눔·줄바꿈), 나뉜 자리는 원래 띄어쓰기라
     * 빈칸으로 잇는다(js/report/summary-page.js 와 같은 규칙). 예전엔 그냥 붙여 「철골 보뿜칠박락」·「슬래브균열」이 됐다.
     */
    function cellText(tc) {
        const paras = Array.from(tc.getElementsByTagNameNS(HP_NS, 'p'));
        if (!paras.length) return Array.from(tc.getElementsByTagNameNS(HP_NS, 't')).map(nodeText).join('').replace(/\s+/g, ' ').trim();
        return paras.map((para) => Array.from(para.getElementsByTagNameNS(HP_NS, 't')).map(nodeText).join(''))
            .join(' ').replace(/\s+/g, ' ').trim();
    }

    function tableRows(tbl) {
        const trs = Array.from(tbl.getElementsByTagNameNS(HP_NS, 'tr')).filter((tr) => tr.parentNode === tbl);
        return trs.map((tr) => {
            const byCol = {};
            Array.from(tr.getElementsByTagNameNS(HP_NS, 'tc')).forEach((tc) => {
                const addr = tc.getElementsByTagNameNS(HP_NS, 'cellAddr')[0];
                const col = addr ? parseInt(addr.getAttribute('colAddr') || '0', 10) : 0;
                byCol[col] = cellText(tc);
            });
            const maxCol = Math.max(-1, ...Object.keys(byCol).map(Number));
            const arr = [];
            for (let c = 0; c <= maxCol; c++) arr.push(byCol[c] || '');
            return arr;
        });
    }

    function isMarkOn(v) {
        const t = (v || '').trim();
        return t === '○' || t === 'O' || t === 'o';
    }

    /**
     * 2026-09-28 진행여부·누수여부 칸: ○ 말고 이 앱이 2026-09-21부터 쓰는 표기(진행中 / 진행\n中 / 누수中)와
     * 진행중·누수중도 켜짐으로 읽는다. word: '진행' | '누수'
     */
    function isFlagCellOn(v, word) {
        if (isMarkOn(v)) return true;
        const t = String(v || '').replace(/\s+/g, '');
        return t === word + '中' || t === word + '중';
    }

    /**
     * 3종 점검내용 끝에 붙은 진행中·누수中 표기를 떼어 낸다(이 앱이 출력할 때 붙이는 표기).
     * '누수 흔적'·'백태' 같은 조사내용 글자만으로는 켜지 않는다 — 표기가 있을 때만 true.
     */
    function extractProgressLeakMarkers(content) {
        let progress = false;
        let leak = false;
        // 2026-11-05 점검내용이 「…누수」로 끝나면 출력은 「…누수 中」(中만 붙임) — 中만 떼고 「누수」 글자는 남긴다.
        //  (예전 표기 「…누수 누수中」·「…균열 누수中」은 아래에서 그대로 「누수中」을 뗀다)
        let src = String(content || '');
        src = src.replace(/(^|\s)누수 +中(?=\s|$)/g, (m, pre) => {
            leak = true;
            return pre + '누수';
        });
        const text = src.replace(/(^|\s)(진행|누수)\s*(?:中|중)(?=\s|$)/g, (m, pre, word) => {
            if (word === '진행') progress = true;
            else leak = true;
            return pre;
        }).replace(/\s{2,}/g, ' ').trim();
        return { text, progress, leak };
    }

    function isGrade3Header(row) {
        const joined = row.join('').replace(/\s+/g, '');
        return joined.includes('점검내용') && joined.includes('발생원인')
            && (joined.includes('No') || joined.includes('NO'));
    }

    function isGrade12Header(row) {
        const joined = row.join('').replace(/\s+/g, '');
        if (joined.includes('탄산화') || joined.includes('피복두께') || joined.includes('잔여깊이')) return false;
        return joined.includes('조사내용') && !joined.includes('점검내용')
            && (joined.includes('구분(NO') || joined.includes('위치') || joined.includes('부재종류'));
    }

    function tableFormat(rows, preferGrade3) {
        if (!rows.length) return null;
        const g3 = isGrade3Header(rows[0]);
        const g12 = isGrade12Header(rows[0]);
        if (g3 && !g12) return 'grade3';
        if (g12 && !g3) return 'grade12';
        if (g3 && g12) return preferGrade3 ? 'grade3' : 'grade12';
        return null;
    }

    function isSubHeaderRow(row) {
        const joined = row.join('');
        return joined.includes('구조부재') && joined.includes('비구조');
    }

    /** 2026-09-28 부재 명칭 정리: '상부' 접두어 삭제, 큰보→보(G) 등 (defect-quick-presets.normalizeMemberName) */
    function normalizeImportedMember(c) {
        const q = (typeof window !== 'undefined' && window.BSA && window.BSA.defectQuickPresets) || null;
        if (q && typeof q.normalizeMemberName === 'function') return q.normalizeMemberName(c);
        return String(c == null ? '' : c).replace(/^\s*상부\s*(?=\S)/, '');
    }

    /**
     * 점검내용(부재 + 결함 + 크기) 한 칸 → { component, defectType, size }.
     * 2026-12-13 [B33] 부재 사전을 넓혔다 — 예전엔 9개 낱말(보·벽체·슬래브·기둥·조적벽체·바닥·천장·외벽·콘크리트)만 알아
     * 계단·난간·창호·파라펫·옹벽·거더·철골·두겁석·배수로 … 가 모두 부재 「기타」로 빠졌다.
     * 앱 표준 부재 목록(BSA.defectQuickPresets.DEFAULT_FAVORITES.component)도 같이 쓴다(「벽체 타일」처럼 띄어 쓴 이름 포함).
     */
    function splitInspectionContent(content) {
        const text = String(content || '').replace(/\s+/g, ' ').trim();
        if (!text || text === '-') return { component: '기타', defectType: '기타', size: '' };
        if (text.includes('상태양호')) {
            const m = text.match(/^(.+?)\s*상태양호\s*$/);
            return { component: (m ? m[1] : '기타').trim() || '기타', defectType: '상태양호', size: '' };
        }
        let size = '';
        let body = text;
        const sizeM = text.match(/([\d.*×xX]+(?:\/[\d.*]+)?(?:\(.*?\))?)\s*$/);
        if (sizeM) {
            size = sizeM[1].replace(/×/g, '*');
            body = text.slice(0, text.length - sizeM[0].length).trim();
        }
        const BASE = ['조적벽체', 'RC벽체', '치장벽돌', '벽체', '슬래브', '기둥', '보', '거더', '바닥', '천장', '외벽', '내벽', '콘크리트',
            '계단', '난간', '창호', '창틀', '문틀', '파라펫', '옹벽', '철골', '두겁석', '배수로', '배수구', '지붕', '처마', '캐노피', '차양',
            '기초', '발코니', '램프', '경사로', '부대시설', '담장', '방수층', '외장재', '마감재', '타일', '석재', '징크', '샌드위치패널'];
        let words = BASE.slice();
        try {
            const q = typeof window !== 'undefined' && window.BSA && window.BSA.defectQuickPresets;
            const comp = q && q.DEFAULT_FAVORITES && q.DEFAULT_FAVORITES.component;
            if (comp) Object.keys(comp).forEach((k) => { (comp[k] || []).forEach((w) => { if (w) words.push(String(w).trim()); }); });
        } catch (_e) { /* 사전 없음 — 기본 목록만 */ }
        words = Array.from(new Set(words)).sort((a, b) => b.length - a.length);
        const escRe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const memberAlt = words.map(escRe).join('|');
        // (자리)(재료) 부재[붙은 말] 나머지 — 「철골 보 뿜칠 박락」→ 철골 보 / 뿜칠 박락, 「상부 슬래브 균열」→ 상부 슬래브 / 균열
        const re = new RegExp('^((?:(?:상부|하부|외부|내부|문)\\s*)?(?:(?:철골|철근콘크리트|RC|PC|조적|목재)\\s+(?=(?:' + memberAlt + ')))?(?:'
            + memberAlt + ')[^\\s,]*)\\s*,?\\s*(.+)$');
        const compM = body.match(re);
        if (compM && compM[2].trim()) {
            return { component: compM[1].trim(), defectType: compM[2].trim(), size };
        }
        return { component: '기타', defectType: body || '기타', size };
    }

    function parseGrade3Row(cells) {
        const no = (cells[0] || '').trim();
        if (!no || !/[\d]/.test(no)) return null;
        const floorLbl = (cells[1] || '').trim();
        const structMk = cells[2] || '';
        const nonStructMk = cells[3] || '';
        // 점검내용 끝의 진행中·누수中 표기는 떼어서 여부로 (글자는 조사내용에 남기지 않음)
        const markers = extractProgressLeakMarkers(cells[4] || '');
        const inspection = markers.text;
        const cause = (cells[5] || '').trim();
        const remark = (cells[6] || '').trim();
        let category = '구조체';
        if (isMarkOn(nonStructMk) && !isMarkOn(structMk)) category = '비구조체';
        const parsed = splitInspectionContent(inspection);
        const good = parsed.defectType === '상태양호' || !!(window.BsaGoodType && window.BsaGoodType.isGoodDefectText(parsed.defectType));
        return {
            no,
            location: floorLbl,
            component: normalizeImportedMember(parsed.component),
            category,
            defectType: parsed.defectType,
            size: good ? '' : parsed.size,
            cause: cause || (good ? '-' : ''),
            remark,
            // 2026-09-28: 예전에는 점검내용에 '누수' 글자만 있어도 누수여부를 켰다(누수 흔적·백태도) — 표기가 있을 때만
            isProgress: good ? false : markers.progress,
            isLeak: good ? false : markers.leak,
        };
    }

    function parseGrade12Row(cells) {
        const no = (cells[0] || '').trim();
        if (!no || !/^\d/.test(no)) return null;
        const location = (cells[1] || '').trim();
        const c2 = (cells[2] || '').trim();
        const c3 = (cells[3] || '').trim();
        const c4 = (cells[4] || '').trim();
        const c5 = cells[5] || '';
        const c6 = cells[6] || '';
        const c7 = cells[7] || '';
        const c8 = cells[8] || '';
        const c9 = (cells[9] || '').trim();

        let component = '기타';
        let defectType = '기타';
        let size = '';
        let category = '구조체';
        let progress = false;
        let leak = false;
        let cause = '';

        // 신규 10열: 번호/위치/조사내용(부재+결함)/크기/구조/비구조/진행/누수/원인/비고
        if (isMarkOn(c4) || isMarkOn(c5) || c4 === '-' || c5 === '-') {
            const parsed = splitInspectionContent(c2);
            component = parsed.component;
            defectType = parsed.defectType;
            size = (c3 || parsed.size || '').trim();
            if (isMarkOn(c5) && !isMarkOn(c4)) category = '비구조체';
            progress = isFlagCellOn(c6, '진행');
            leak = isFlagCellOn(c7, '누수');
            cause = (c8 || '').trim();
        } else {
            // 구형: 부재종류 + 조사내용 분리
            component = c2 || '기타';
            defectType = c3 || '기타';
            size = c4 || '';
            if (isMarkOn(c6) && !isMarkOn(c5)) category = '비구조체';
            progress = isFlagCellOn(c7, '진행');
            leak = isFlagCellOn(c8, '누수');
            cause = (cells[8] || '').trim();
        }

        const good = defectType === '상태양호' || !!(window.BsaGoodType && window.BsaGoodType.isGoodDefectText(defectType));
        return {
            no,
            location,
            component: normalizeImportedMember(component),
            category,
            defectType,
            size: good ? '' : size,
            cause: cause || (good ? '-' : ''),
            remark: c9,
            isProgress: good ? false : progress,
            isLeak: good ? false : leak,
        };
    }

    function detectGrade3FromBuilding(bldg) {
        return !!(bldg && bldg.facilityGrade === '제3종시설물');
    }

    function detectFileGrade3(ps) {
        for (let i = 0; i < ps.length; i++) {
            const tbls = Array.from(ps[i].getElementsByTagNameNS(HP_NS, 'tbl'));
            for (let t = 0; t < tbls.length; t++) {
                const fmt = tableFormat(tableRows(tbls[t]), true);
                if (fmt === 'grade3') return true;
                if (fmt === 'grade12') return false;
            }
        }
        return false;
    }

    function secTopParagraphs(xmlDoc) {
        const root = xmlDoc.documentElement;
        return Array.from(root.childNodes).filter((n) => n.nodeType === 1 && (n.localName === 'p' || n.namespaceURI === HP_NS));
    }

    function extractStatusTablesFromBlock(ps, startIdx, endIdx, preferGrade3) {
        const defects = [];
        let grade3 = !!preferGrade3;
        // [B89] 제목 문단 안에 첫 쪽 조사표가 들어 있다 — 제목 문단부터 본다(예전엔 다음 문단부터라 1~15번 행이 빠졌다)
        for (let i = Math.max(0, startIdx); i < endIdx; i++) {
            const txt = paraText(ps[i]);
            if (i !== startIdx && /^사진1/.test(txt)) break;
            const tbls = Array.from(ps[i].getElementsByTagNameNS(HP_NS, 'tbl'));
            tbls.forEach((tbl) => {
                const rows = tableRows(tbl);
                if (!rows.length) return;
                const fmt = tableFormat(rows, preferGrade3);
                if (!fmt) return;
                if (preferGrade3 && fmt !== 'grade3') return;
                if (!preferGrade3 && fmt !== 'grade12') return;
                grade3 = fmt === 'grade3';
                let start = 1;
                if (rows[1] && isSubHeaderRow(rows[1])) start = 2;
                for (let r = start; r < rows.length; r++) {
                    const d = grade3 ? parseGrade3Row(rows[r]) : parseGrade12Row(rows[r]);
                    if (d) defects.push(d);
                }
            });
        }
        return { grade3, defects };
    }

    /** 블록 안 「※ 범례 : B1-지하1층 / 1-지상1층 / …」 → { B1: '지하1층', 1: '지상1층' } */
    function readFloorLegend(texts) {
        const map = {};
        (texts || []).forEach((txt) => {
            const m = String(txt || '').match(/^※\s*범례\s*:\s*(.+)$/);
            if (!m) return;
            m[1].split(/\s+\/\s+/).forEach((item) => {
                const im = item.trim().match(/^([A-Za-z0-9]+)-(.+)$/);
                if (im && !map[im[1]]) map[im[1]] = im[2].trim();
            });
        });
        return map;
    }

    /** 범례가 없을 때 3종 번호 접두사 → 층 이름 */
    function grade3PrefixLabel(prefix) {
        const p = String(prefix || '');
        let m = p.match(/^B(\d+)$/);
        if (m) return `지하${m[1]}층`;
        m = p.match(/^(\d+)$/);
        if (m) return `지상${m[1]}층`;
        return ({ R: '옥상층', O: '외부', A: '부대시설' })[p] || p;
    }

    /**
     * 2026-12-01 3종은 층마다 「N) 층」 머리말이 없다(동 머리말만, 한 동이면 아예 없음) —
     * 한 블록에 여러 층이 있으면 번호 접두사(B1-6 → B1, O-2 → O)로 층을 나눈다. 순서는 표 순서.
     */
    function splitGrade3ByPrefix(defects, legendMap, dongLabel) {
        const groups = [];
        const byPrefix = {};
        (defects || []).forEach((d) => {
            const m = String(d.no || '').trim().match(/^([A-Za-z0-9]+)\s*-/);
            const prefix = m ? m[1] : '';
            if (!byPrefix[prefix]) {
                const label = prefix ? ((legendMap && legendMap[prefix]) || grade3PrefixLabel(prefix)) : '층 모름';
                byPrefix[prefix] = { floorLabel: [dongLabel, label].filter(Boolean).join(' '), defects: [], grade3: true };
                groups.push(byPrefix[prefix]);
            }
            byPrefix[prefix].defects.push(d);
        });
        return groups;
    }

    /**
     * @param {ArrayBuffer} buffer HWPX 파일
     * @param {{ facilityGrade?: string }} opts
     * @returns {Promise<{ grade3: boolean, floors: Array<{ floorLabel: string, defects: object[] }> }>}
     */
    window.parseHwpxSurveyImport = async function (buffer, opts) {
        if (typeof JSZip === 'undefined') throw new Error('JSZip 라이브러리가 없습니다.');
        const zip = await JSZip.loadAsync(buffer);
        // [B89] 모든 본문 구역(section0, section1, section2 …)을 번호순으로 — 예전엔 하나만 읽어 다른 구역의 층이 빠졌다
        const secPaths = Object.keys(zip.files)
            .map((name) => { const m = name.match(/^Contents\/section(\d+)\.xml$/); return m ? { name, n: parseInt(m[1], 10) } : null; })
            .filter(Boolean)
            .sort((a, b) => a.n - b.n)
            .map((x) => x.name);
        if (!secPaths.length) throw new Error('HWPX 본문(section0/1)을 찾지 못했습니다.');
        const ps = [];
        for (const secPath of secPaths) {
            const xmlStr = await zip.file(secPath).async('string');
            const xmlDoc = new DOMParser().parseFromString(xmlStr, 'text/xml');
            secTopParagraphs(xmlDoc).forEach((p) => ps.push(p));
        }
        const floorTitleRe = /^\d+\)\s*(.+)$/;
        const starts = [];
        ps.forEach((p, i) => {
            if (floorTitleRe.test(paraText(p))) starts.push(i);
        });
        let preferGrade3 = !!(opts && opts.facilityGrade === '제3종시설물');
        if (opts && opts.facilityGrade && opts.facilityGrade !== '제3종시설물') {
            preferGrade3 = false;
        } else if (!opts || !opts.facilityGrade) {
            preferGrade3 = detectFileGrade3(ps);
        }
        // 3종은 층 머리말이 없을 수 있다 — 첫 머리말 앞(없으면 문서 전체)도 한 블록으로 본다
        if (preferGrade3 && starts[0] !== 0) starts.unshift(-1);
        if (!starts.length) throw new Error('층 제목(예: 1) 지하1층)을 찾지 못했습니다. 신가병원/칠산타워 상태조사표 형식인지 확인해 주세요.');
        const floors = [];
        for (let idx = 0; idx < starts.length; idx++) {
            const s = starts[idx];
            const e = idx + 1 < starts.length ? starts[idx + 1] : ps.length;
            const floorLabel = s < 0 ? '' : paraText(ps[s]).replace(/^\d+\)\s*/, '').trim();
            const block = extractStatusTablesFromBlock(ps, s, e, preferGrade3);
            if (block.defects.length && block.grade3) {
                const split = splitGrade3ByPrefix(block.defects, readFloorLegend(ps.slice(Math.max(0, s), e).map(paraText)),
                    floorLabel.replace(/\s*상태조사표$/, ''));
                if (!floorLabel || split.length > 1) {
                    floors.push.apply(floors, split);
                    continue;
                }
            }
            if (block.defects.length) {
                floors.push({ floorLabel, defects: block.defects, grade3: block.grade3 });
            }
        }
        if (!floors.length) throw new Error('상태조사표 데이터 행을 찾지 못했습니다.');
        const grade3 = preferGrade3 || floors.every((f) => f.grade3);
        return { grade3, floors };
    };

    /** 결함 객체 → 엑셀 가져오기 호환 행 */
    window.hwpxDefectsToImportRows = function (defects) {
        return (defects || []).map((d) => [
            d.no || '',
            d.component || '',
            d.category || '',
            d.defectType || '',
            d.location || '',
            d.size || '',
            '',
            '',
            d.isProgress ? '○' : '-',
            d.isLeak ? '○' : '-',
            d.cause || '',
        ]);
    };

    window.HWPX_IMPORT_HEADERS = ['번호', '부재', '구분', '조사내용', '위치', '크기', '균열폭', '균열길이', '진행', '누수', '원인'];
    /** 2026-12-13 [B30] 엑셀 가져오기(3종 「점검내용」 칸)도 같은 규칙으로 부재·결함·크기를 나눈다 */
    window.hwpxSplitInspectionContent = splitInspectionContent;
    window.hwpxExtractProgressLeakMarkers = extractProgressLeakMarkers;

})();
