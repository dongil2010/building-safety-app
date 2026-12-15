/**
 * 보고서 본문 요약 — 새 방식 「사진 골라 3장 만들기」 (report-summary.html 전용, 시험 단계)
 *
 * 2026-12-08 사용자 요청: 구조체·비구조체·내장재 등 분류마다 대표 결함종류별로 사진을 띄우고,
 * 사람이 보고서 3장 「주요 외관조사 결과」 양식에 맞게 사진을 고른다. 사진을 고르면 그 결함의
 * 조사결과 한 줄과 의견 한 줄이 같이 들어가고, 그 자리에서 고칠 수 있다. 「한글 파일 생성」을 누르면
 * 3장 표(templates/hwpx_report_summary.hwpx 의 외관조사 표 8개)만 채운 한글 파일을 만든다.
 *
 * 첫 버전에서 정한 것(사용자 확인 전):
 *  - 대표 결함종류 = summary-core 의 결함 유형(typeKey: 균열·누수·들뜸·백태 …). 사진이 있는 결함만 보인다.
 *    종류 순서는 그 종류에서 점수(scoreOf: 균열폭·누수·진행·사진)가 가장 높은 결함 순, 같으면 건수 순.
 *    「양호」 사진은 맨 끝에 따로 보인다(공중이용부위·외장재처럼 양호 사진을 싣는 표가 있어서).
 *  - 사진 자리 = 템플릿 표의 사진 칸 수(대부분 4장, 외장재·부착물 2장). 자리보다 많이 고르지 않는다.
 *  - 조사결과·사진 설명·의견 줄의 첫 문구는 기존 방식(작성안 A)과 같은 규칙으로 만든다.
 *
 * 계산(묶기·한글 출력용 내용 만들기)은 node 에서도 돌고, 화면은 mount()가 맡는다.
 */
(function (root) {
    'use strict';

    const core = (root.BSA && root.BSA.reportSummary) || (typeof require === 'function' ? require('./summary-core.js') : null);

    /** 템플릿 외관조사 표의 사진 칸 수 */
    const PHOTO_SLOTS = { exterior: 2, attachment: 2 };
    const DEFAULT_SLOTS = 4;
    /** 결함종류마다 처음에 보이는 사진 수(「더 보기」로 전부) */
    const THUMBS_FIRST = 8;
    const STORE_PREFIX = 'bsaReportSummaryPhoto3.v1:';

    function slotsOf(catKey) {
        return PHOTO_SLOTS[catKey] || DEFAULT_SLOTS;
    }

    /** 사진 설명: 조사결과 줄에서 균열폭 꼬리를 뗀 것(기존 방식과 같음) */
    function captionOf(line) {
        return String(line || '').replace(/\s*\((?:최대 )?균열폭:[^)]*\)\s*$/, '');
    }

    /** 사진 한 장을 골랐을 때 들어가는 첫 내용 */
    function newPick(d, photoKey, pool) {
        if (d.overview) return { id: d.id, photo: photoKey || d.photoIds[0], line: d.content, caption: d.content, op: '' };
        const line = core.itemText(d);
        const photo = photoKey || (d.photoIds && d.photoIds[0]) || '';
        return {
            id: d.id,
            // 다시 불러올 때 찾아가는 표시(2026-12-09): 층·번호·그 결함의 몇 번째 사진인지
            floor: d.floor, no: d.no, pi: Math.max(0, (d.photoIds || []).indexOf(photo)),
            photo: photo,
            line: line,
            caption: captionOf(line),
            // 원인은 같은 분류·부재·손상유형 결함들의 원인을 모아서(2026-12-09 사용자: 개구부 균열이라도 벽체 균열 원인 전체)
            op: (d.good || d.category === 'load') ? '' : core.opinionLine(d.content, (pool && core.mergedCauseOf(d, pool)) || d.cause).trim()
        };
    }

    /** 사진 없이 적는 줄(하중조사처럼 조사표에서 안 나오는 내용) */
    function newCustomPick() {
        return { id: '', photo: '', line: '', caption: '', op: '' };
    }

    /** 균열 후보를 부재별로 나눌 때 쓰는 부재 이름(마감재는 마감 부위로) */
    const FINISH_MEMBERS = [
        [/천장|천정/, '천장'], [/바닥/, '바닥'], [/타일/, '타일'], [/판넬|패널/, '패널'], [/실링|코킹/, '실링재'],
        [/석재/, '석재'], [/창호|창틀|유리/, '창호'], [/도장|페인트/, '도장']
    ];
    /** 기둥-벽체·보-벽체 이격(접합부) */
    const JOINT_RE = /(기둥|보)\s*(?:[-–~·/]|와|과)\s*\S*벽|벽체?\s*(?:[-–~·/]|와|과)\s*(기둥|보)(?![가-힣])/;

    function crackMemberOf(d) {
        const t = String(d.content || '');
        if (JOINT_RE.test(t)) return /이격/.test(t) ? '기둥·보-벽체 이격' : '기둥·보-벽체 균열';
        if (/바닥/.test(t) && !/슬래브|스라브|슬라브/.test(t)) return '바닥 균열';
        const m = core.memberOf(t);
        if (m) return m + ' 균열';
        for (let i = 0; i < FINISH_MEMBERS.length; i++) if (FINISH_MEMBERS[i][0].test(t)) return FINISH_MEMBERS[i][1] + ' 균열';
        return '기타 균열';
    }

    /** 묶음 이름: 실제로 나온 말로(「보 이격」「슬래브 균열 및 이격」) */
    function crackLabel(k, items) {
        if (!/ 균열$/.test(k)) return k;
        const crack = items.some(function (d) { return /균열/.test(d.content); });
        const gap = items.some(function (d) { return /이격/.test(d.content); });
        return k.replace(/ 균열$/, ' ' + (gap && !crack ? '이격' : (gap ? '균열 및 이격' : '균열')));
    }

    /** 후보 순서: 균열폭 큰 것 → 누수·진행·사진 점수 */
    function bySize(list) {
        return list.map(function (d, i) { return { d: d, i: i, w: d.widthSuspicious ? -1 : (d.width == null ? -1 : d.width), s: core.scoreOf(d) }; })
            .sort(function (a, b) { return b.w - a.w || b.s - a.s || a.i - b.i; })
            .map(function (x) { return x.d; });
    }

    /** 결함종류마다 처음에 보이는 후보 수: 균열은 부재별 2장, 나머지 3장 */
    const SHOW_CRACK = 2;
    const SHOW_OTHER = 3;

    /**
     * 분류 안의 사진 있는 결함을 후보 묶음으로 나눈다(2026-12-08 사용자 설명).
     *  - 균열·이격: 부재별(슬래브·보·기둥·조적벽체·기둥-벽체 이격·바닥 …)로 나누고 균열폭 큰 순 2장씩
     *  - 누수: 누수 결함 + 누수 표시가 된 결함 중에서
     *  - 그 밖의 종류(백태·녹·들뜸 …): 종류별로 큰 것(점수) 위주 3장씩
     *  - 상태 양호: 맨 끝
     * 각 묶음은 「더 보기」로 전부 볼 수 있다.
     * @returns {Array<{type: string, label: string, items: object[], count: number, good: boolean, show: number}>}
     */
    /** 전경사진(앱 상태조사표 출력 끝에 붙은 것)을 하중조사 후보로 쓰는 모양으로 */
    function overviewItems(overview) {
        return (overview || []).map(function (ov, i) {
            return { id: 'ov:' + i, overview: true, floor: '', content: ov.caption || '전경사진', photoIds: [ov.key], photoNos: [], category: 'load', good: true, typeKey: '전경' };
        });
    }

    function typeGroups(defects, catKey, overview) {
        if (catKey === 'load') {
            // 하중조사: 앱의 전경사진에서 고른다(2026-12-08 사용자). 조사표 결함은 이 분류로 오지 않는다.
            const ov = overviewItems(overview);
            const out = ov.length ? [{ type: '전경사진', label: '전경사진 (앱 전경사진 칸)', items: ov, count: ov.length, good: false, show: 12, best: 0 }] : [];
            // 조사표의 설치 항목(모빌렉·옥상 조경·가시설물·실외기 설치 …)도 여기서 고른다(2026-12-09 사용자)
            const items = (defects || []).filter(function (d) { return d.category === 'load' && d.photoIds && d.photoIds.length; });
            if (items.length) out.unshift({ type: '추가하중', label: '추가하중 (설치 항목)', items: items, count: items.length, good: false, show: 6, best: 0 });
            return out;
        }
        const inCat = (defects || []).filter(function (d) {
            return d.category === catKey && d.photoIds && d.photoIds.length;
        });
        const byKey = {};
        const order = [];
        const put = function (k, d) {
            if (!byKey[k]) { byKey[k] = []; order.push(k); }
            if (byKey[k].indexOf(d) < 0) byKey[k].push(d);
        };
        inCat.forEach(function (d) {
            if (d.good) { put('양호', d); return; }
            const t = d.typeKey || '기타';
            put(t === '균열' ? crackMemberOf(d) : t, d);
            if (d.leak && t !== '누수') put('누수', d);
        });
        const groups = order.map(function (k) {
            const items = bySize(byKey[k]);
            const crack = /균열$|이격$/.test(k);
            const top = items[0];
            return {
                type: k,
                label: k === '양호' ? '상태 양호' : crackLabel(k, items),
                items: items,
                count: items.length,
                good: k === '양호',
                show: crack ? SHOW_CRACK : SHOW_OTHER,
                best: top ? core.scoreOf(top) + (top.width != null && !top.widthSuspicious ? top.width * 4 : 0) : 0
            };
        });
        // 순서: 균열(부재별) → 누수 → 그 밖의 종류 → 상태 양호. 같은 단계 안에서는 큰 것·많은 것이 위.
        const rank = function (g) { return g.good ? 3 : (/균열$|이격$/.test(g.type) ? 0 : (g.type === '누수' ? 1 : 2)); };
        groups.sort(function (a, b) {
            return rank(a) - rank(b) || b.best - a.best || b.count - a.count;
        });
        return groups;
    }

    function introLine(cat, meta) {
        const name = (meta && meta.buildingName) || '대상 건축물';
        // 2026-12-08 사용자: 건물명(「○○에 대하여 실시한」)은 빼고 「2026년 하반기 점검 중 …」으로 시작
        void name;
        const round = (meta && meta.roundLabel) ? meta.roundLabel + ' ' : '';
        return '․ ' + round + '점검 중 ' + cat.short + '에 대한 점검 결과는 다음과 같다.';
    }

    /** 분류의 결함원인 및 책임기술자 의견: 머리 줄 + 고른 사진마다 의견 한 줄 */
    function opinionOf(catKey, picks, meta) {
        const cat = core.CATEGORIES.filter(function (c) { return c.key === catKey; })[0];
        const ops = (picks || []).map(function (p) { return String(p.op || '').trim(); }).filter(Boolean);
        const seen = {};
        const uniq = ops.filter(function (l) { if (seen[l]) return false; seen[l] = true; return true; });
        if (!uniq.length) uniq.push('- ' + cat.short + ' 상태는 전반적으로 양호한 것으로 조사됨.');
        return [introLine(cat, meta)].concat(uniq).join('\n');
    }

    /** 조사결과 줄: 같은 문구를 여러 장 골라도 한 줄만(사진은 그대로 다 들어간다, 2026-12-08 사용자) */
    function uniqueLines(list) {
        const seen = {};
        const out = [];
        (list || []).forEach(function (p) {
            const t = String(p.line || '').trim();
            const k = t.replace(/\s+/g, '');
            if (!t || seen[k]) return;
            seen[k] = true;
            out.push({ text: t });
        });
        return out;
    }

    /**
     * 한글 출력(summary-hwpx.js buildFiles)에 넘길 내용. 외관조사 표만 채운다.
     * @param {Object<string, object[]>} picks 분류 → 고른 것
     * @param {Object<string, string>} majors 분류 → 중대결함 발생 유무 칸
     * @param {Object<string, string>} opEdits 분류 → 사람이 통째로 고친 의견(없으면 자동)
     */
    /** ④ 부분별 점검결과 자동 줄: 분류·손상유형마다 한 줄(조사표 결함 전체), 고른 결함이 있으면 그것이 대표 */
    function partRowsAuto(picks, defects) {
        const pickedIds = [];
        Object.keys(picks || {}).forEach(function (k) { (picks[k] || []).forEach(function (p) { if (p.id && !/^ov:/.test(p.id)) pickedIds.push(p.id); }); });
        const groups = core.buildGroups(defects || [], pickedIds);
        const base = core.buildPartRows(groups).map(function (r, i) { return { key: r.key, cat: groups[i].category, cells: r.cells }; })
            .filter(function (r) { return r.cat !== 'load'; });
        // 결함이 없는 분류도 빼지 않는다(2026-12-08 사용자): 양호 항목이 있으면 「철재난간 양호」처럼 한 줄씩(최대 3줄),
        // 하중조사는 보고서 표처럼 「추가하중 | 옥상층·지상층 | 추가하중 없음」
        const out = [];
        core.CATEGORIES.forEach(function (cat) {
            const mine = base.filter(function (r) { return r.cat === cat.key; });
            if (mine.length) { mine.forEach(function (r) { out.push(r); }); return; }
            if (cat.key === 'load') {
                // 조사표에 설치 항목(모빌렉 설치 …)이 있으면 그 항목을 한 줄씩, 없으면 「추가하중 없음」(2026-12-09 사용자)
                const items = (defects || []).filter(function (d) { return d.category === 'load'; });
                if (items.length) {
                    const byText = {};
                    const order = [];
                    items.forEach(function (d) {
                        const k = d.content.replace(/\s*상태\s*양호$/, '');
                        if (!byText[k]) { byText[k] = []; order.push(k); }
                        byText[k].push(d);
                    });
                    order.forEach(function (text) {
                        const floors = [];
                        byText[text].forEach(function (d) { const f = /외부/.test(d.floor) ? '외부' : d.floor; if (f && floors.indexOf(f) < 0) floors.push(f); });
                        const where = floors.length > 1 ? floors[0] + ' 외' : (floors[0] || '-');
                        out.push({ key: 'part|load|item|' + text, cat: 'load', cells: [cat.label, '추가하중', where, text, '-', '-'] });
                    });
                    return;
                }
                ['옥상층', '지상층'].forEach(function (f) {
                    out.push({ key: 'part|load|' + f, cat: 'load', cells: [cat.label, '추가하중', f, '추가하중 없음', '-', '-'] });
                });
                return;
            }
            const goods = (defects || []).filter(function (d) { return d.category === cat.key && d.good; });
            const byText = {};
            const order = [];
            goods.forEach(function (d) {
                if (!byText[d.content]) { byText[d.content] = []; order.push(d.content); }
                byText[d.content].push(d);
            });
            // 사진으로 고른 양호 항목을 앞에
            order.sort(function (a, b) {
                const pa = byText[a].some(function (d) { return pickedIds.indexOf(d.id) >= 0; }) ? 0 : 1;
                const pb = byText[b].some(function (d) { return pickedIds.indexOf(d.id) >= 0; }) ? 0 : 1;
                return pa - pb;
            });
            order.slice(0, 3).forEach(function (text) {
                const floors = [];
                byText[text].forEach(function (d) { const f = /외부/.test(d.floor) ? '외부' : d.floor; if (f && floors.indexOf(f) < 0) floors.push(f); });
                const where = floors.length > 1 ? floors[0] + ' 외' : (floors[0] || '-');
                out.push({ key: 'part|' + cat.key + '|good|' + text, cat: cat.key, cells: [cat.label, '-', where, text, '-', '-'] });
            });
        });
        return out;
    }

    /** 사람이 뺀 줄·고친 칸을 반영한 ④ 줄 */
    function partRowsFinal(picks, defects, extra) {
        const off = (extra && extra.partOff) || {};
        const ed = (extra && extra.partEdits) || {};
        return partRowsAuto(picks, defects).filter(function (r) { return !off[r.key]; }).map(function (r) {
            return { key: r.key, cat: r.cat, cells: r.cells.map(function (c, i) { return ed[r.key] && ed[r.key][i] != null ? ed[r.key][i] : c; }) };
        });
    }

    /**
     * 5장 「주요 결함사항 원인 및 보수방안」 줄(2026-12-09 사용자): 3. 부분별 점검결과에서 남긴(빼지 않은) 결함 줄만.
     * 양호 줄·하중조사 줄은 결함이 아니라 뺀다. 칸: 구분 / 조사내용(=점검결과) / 원인(=발생원인) / 보수방안 / 비고.
     * 보수방안은 기존 방식과 같은 문구(core.repairOf, 짧은 것).
     */
    function causeRowsAuto(picks, defects, extra) {
        return partRowsFinal(picks, defects, extra).filter(function (r) {
            return r.cat !== 'load' && !/\|good\|/.test(r.key);
        }).map(function (r) {
            const type = String(r.key).split('|')[2] || '';
            const rep = core.repairOf(r.cat, type);
            // 회사 공용 보수방안 문구(js/report/repair-phrases.js): 2개 이상 보고서에서 쓴 문구가 있으면 그것이 기본값
            const sug = extra && typeof extra.phraseFor === 'function' ? extra.phraseFor(r.cat, type, r.cells[3]) : null;
            const repair = (sug && sug.best) || rep.short;
            return {
                key: 'cause|' + String(r.key).replace(/^part\|/, ''), cat: r.cat, type: type, base: rep.short, sug: sug, shared: !!(sug && sug.best),
                cells: [r.cells[0], r.cells[3], r.cells[4], repair, '-']
            };
        });
    }
    function causeRowsFinal(picks, defects, extra) {
        const ed = (extra && extra.causeEdits) || {};
        return causeRowsAuto(picks, defects, extra).map(function (r) {
            return { key: r.key, cat: r.cat, type: r.type, base: r.base, cells: r.cells.map(function (c, i) { return ed[r.key] && ed[r.key][i] != null ? ed[r.key][i] : c; }) };
        });
    }

    /**
     * ⑤ 종합결과 표의 분류 줄 자동값: 주요 상태조사 결과 = 고른 조사결과 줄, 의견 = 의견에서 머리 줄을 뺀 것.
     * extra.anaEdits[분류] = {result, opinion} 로 고친 것이 있으면 그것.
     */
    function analysisOf(catKey, cats, extra) {
        const c = cats[catKey] || {};
        const ed = (extra && extra.anaEdits && extra.anaEdits[catKey]) || {};
        const autoResult = (c.lines || []).map(function (l) { return l.text; }).join('\n');
        const result = ed.result != null ? ed.result : autoResult;
        const opinion = ed.opinion != null ? ed.opinion : (c.body || '');
        return {
            result: result,
            opinion: opinion,
            autoResult: autoResult,
            autoOpinion: c.body || '',
            lines: result.split('\n').map(function (t) { return t.trim(); }).filter(Boolean).map(function (t) { return { text: t }; }),
            body: opinion
        };
    }

    function buildModel(picks, meta, majors, opEdits, defects, repairNote, extra) {
        const cats = {};
        core.CATEGORIES.forEach(function (cat) {
            const list = (picks && picks[cat.key]) || [];
            const op = opEdits && opEdits[cat.key] != null ? opEdits[cat.key] : opinionOf(cat.key, list, meta);
            cats[cat.key] = {
                lines: uniqueLines(list),
                opinion: op,
                // ⑤ 종합결과 표의 의견 칸에는 머리 줄(․ …점검 결과는 다음과 같다)을 뺀다(기존 방식과 같음)
                body: String(op || '').split('\n').filter(function (l) { return !/^․/.test(l.trim()); }).join('\n'),
                major: (majors && majors[cat.key]) || '해당사항 없음',
                photos: list.filter(function (p) { return p.photo; }).slice(0, slotsOf(cat.key)).map(function (p) {
                    return { key: p.photo, caption: String(p.caption || '').trim() || '-' };
                })
            };
        });
        // ④ 부분별 점검결과: 기존 방식과 같이 분류·손상유형마다 한 줄(조사표의 결함 전체). 고른 사진의 결함이 있으면 그것을 대표로.
        const partRows = partRowsFinal(picks, defects, extra);
        const analysis = {};
        core.CATEGORIES.forEach(function (cat) { analysis[cat.key] = analysisOf(cat.key, cats, extra); });
        return {
            analysis: analysis,
            opinionLineSpacing: 180,
            partRows: partRows,
            causeRows: causeRowsFinal(picks, defects, extra),
            causeDocTitle: '5장 주요 결함사항 원인 및 보수방안',
            repair: { text: repairNote || '' },
            docTitle: '3장 외관조사 결과 · 부분별 점검결과 · 종합결과',
            title: [meta && meta.buildingName, meta && meta.roundLabel].filter(Boolean).join(' ') || '-',
            cats: cats
        };
    }

    /**
     * 사진을 가운데 기준으로 잘랐을 때 그림 XML의 크기 값을 맞춘다(잘린 그림을 원래부터 그 크기인 그림처럼).
     * fracW·fracH: 남기는 비율(0~1). 사진 파일 자체는 화면(canvas)에서 같은 비율로 잘라 바꿔 넣는다.
     */
    function cropPicXml(picXml, fracW, fracH) {
        const sc = function (v, f) { return String(Math.max(1, Math.round(parseInt(v, 10) * f))); };
        let x = String(picXml);
        const both = function (tag) {
            x = x.replace(new RegExp('(<' + tag + '\\b[^>]*\\bwidth=")(\\d+)("[^>]*\\bheight=")(\\d+)(")'), function (m, a, w, b, h, c) {
                return a + sc(w, fracW) + b + sc(h, fracH) + c;
            });
        };
        ['hp:orgSz', 'hp:curSz', 'hp:sz'].forEach(both);
        x = x.replace(/(<hp:imgDim\b[^>]*\bdimwidth=")(\d+)("[^>]*\bdimheight=")(\d+)(")/, function (m, a, w, b, h, c) {
            return a + sc(w, fracW) + b + sc(h, fracH) + c;
        });
        x = x.replace(/<hp:imgClip\b([^>]*)\/>/, function (m) {
            const g = function (k) { const r = new RegExp('\\b' + k + '="(\\d+)"').exec(m); return r ? parseInt(r[1], 10) : 0; };
            return '<hp:imgClip left="0" right="' + sc(g('right') - g('left'), fracW) + '" top="0" bottom="' + sc(g('bottom') - g('top'), fracH) + '"/>';
        });
        x = x.replace(/<hc:pt([0-3]) x="(\d+)" y="(\d+)"\/>/g, function (m, i, px, py) {
            return '<hc:pt' + i + ' x="' + (px === '0' ? '0' : sc(px, fracW)) + '" y="' + (py === '0' ? '0' : sc(py, fracH)) + '"/>';
        });
        return x;
    }

    /** 칸 비율(boxW/boxH)에 맞추려면 사진에서 남길 비율. 거의 같으면 null(자르지 않음). */
    function cropFractions(imgW, imgH, boxW, boxH) {
        if (!imgW || !imgH || !boxW || !boxH) return null;
        const ia = imgW / imgH;
        const ba = boxW / boxH;
        if (Math.abs(ia - ba) / ba < 0.03) return null;
        return ba > ia ? { w: 1, h: ia / ba } : { w: ba / ia, h: 1 };
    }

    /* ───────── 화면 ───────── */

    const esc = function (s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    };

    /**
     * @param {object} host
     *   host.el          : 그릴 자리(div)
     *   host.data()      : { defects, photoUrl, meta, fileName }
     *   host.buildHwpx(model) : Promise<Blob> (③ 표만 채운 한글 파일)
     */
    function mount(host) {
        const st = { picks: {}, majors: {}, opEdits: {}, more: {}, key: '', partEdits: {}, partOff: {}, anaEdits: {}, causeEdits: {}, aiOp: {}, aiBusy: {}, session: { key: '' } };
        const phraseFor = function (cat, type, content) {
            const rp = root.BSA && root.BSA.repairPhrases;
            return rp ? rp.suggest(cat, type, content) : null;
        };
        const extraOf = function () { return { partEdits: st.partEdits, partOff: st.partOff, anaEdits: st.anaEdits, causeEdits: st.causeEdits, phraseFor: phraseFor }; };
        const el = host.el;

        function storeKey() {
            const d = host.data();
            // 2026-12-09 회차별 저장: 화면이 준 저장 이름(점검 번호 또는 건물명|회차)
            return STORE_PREFIX + (d.storeBase || (d.meta && d.meta.buildingName) || d.fileName || 'unknown');
        }
        function save() {
            if (!st.key) return;
            try {
                localStorage.setItem(st.key, JSON.stringify({
                    picks: st.picks, majors: st.majors, opEdits: st.opEdits,
                    partEdits: st.partEdits, partOff: st.partOff, anaEdits: st.anaEdits, causeEdits: st.causeEdits, aiOp: st.aiOp
                }));
            } catch (e) { /* 저장 실패는 화면 동작과 무관 */ }
        }
        /**
         * 다시 불러온 상태조사표에 고른 것을 맞춘다(2026-12-09 사용자: 불러올 때마다 다시 골라야 함).
         * 앱이 한글을 새로 만들면 그림 번호(image12 …)가 바뀌고, 층이 늘면 결함 번호(층순번:번호)도 바뀐다.
         * → 층 이름+번호로 결함을 다시 찾고, 그림은 그 결함의 몇 번째 사진인지로 다시 잡는다. 전경사진은 순번으로.
         */
        function reconcilePicks() {
            const data = host.data();
            const byId = {};
            const byFloorNo = {};
            (data.defects || []).forEach(function (d) { byId[d.id] = d; byFloorNo[d.floor + '#' + d.no] = d; });
            const ov = data.overview || [];
            Object.keys(st.picks).forEach(function (k) {
                (st.picks[k] || []).forEach(function (p) {
                    if (!p.id) return;
                    if (/^ov:/.test(p.id)) {
                        const o = ov[parseInt(p.id.slice(3), 10)];
                        if (o && p.photo) p.photo = o.key;
                        return;
                    }
                    let d = byId[p.id];
                    if (p.floor != null && p.no != null && (!d || d.floor !== p.floor || d.no !== p.no)) d = byFloorNo[p.floor + '#' + p.no] || d;
                    if (!d) return;
                    p.id = d.id;
                    if (p.floor == null) { p.floor = d.floor; p.no = d.no; }
                    const ids = d.photoIds || [];
                    if (p.photo && ids.indexOf(p.photo) < 0) p.photo = ids[p.pi || 0] || ids[0] || '';
                    if (p.photo) p.pi = ids.indexOf(p.photo);
                });
            });
        }

        function load() {
            st.key = storeKey();
            // [B99] 지금 연 건물의 표시. AI 응답이 늦게 와도 물어본 건물에만 넣는다(건물명만 고치면 rekey가 key를 따라 바꾼다)
            st.session = { key: st.key };
            st.aiBusy = {};
            st.picks = {}; st.majors = {}; st.opEdits = {}; st.more = {};
            st.partEdits = {}; st.partOff = {}; st.anaEdits = {}; st.causeEdits = {}; st.aiOp = {};
            try {
                let raw = localStorage.getItem(st.key);
                // 회차별 저장 전(건물명만) 작업 — 화면이 같은 회차라고 판단했을 때만 이어 쓴다
                const legacy = host.data().legacyName;
                if (!raw && legacy) raw = localStorage.getItem(STORE_PREFIX + legacy);
                const s = raw ? JSON.parse(raw) : null;
                if (s) {
                    st.picks = s.picks || {}; st.majors = s.majors || {}; st.opEdits = s.opEdits || {};
                    st.partEdits = s.partEdits || {}; st.partOff = s.partOff || {}; st.anaEdits = s.anaEdits || {}; st.aiOp = s.aiOp || {};
                    st.causeEdits = s.causeEdits || {};
                }
                // 2026-12-15 [B99] 결함을 먼저 다시 찾은 뒤에 앞말을 정리한다 — 번호가 밀린 채로 하면 다른 결함의 조사내용과 비교했다
                reconcilePicks();
                // 2026-12-08 「외부」「부대시설」은 줄 앞에 붙이지 않게 바뀜 — 그 전에 고른 줄에서도 뗀다
                // 2026-12-13 [B48] 단, 결함 조사내용 자체가 「외부 …」「부대시설 …」이면 그 말은 남긴다
                //   (예전엔 매 로드마다 떼서 「외부 창호 실링 열화」가 「창호 실링 열화」로 잘렸다)
                const contentById = {};
                ((host.data() || {}).defects || []).forEach(function (d) { if (d && d.id) contentById[d.id] = String(d.content || '').trim(); });
                Object.keys(st.picks).forEach(function (k) {
                    (st.picks[k] || []).forEach(function (p) {
                        if (!p.id || /^ov:/.test(p.id)) return;
                        const own = contentById[p.id] || '';
                        ['line', 'caption'].forEach(function (f) {
                            const v = String(p[f] || '');
                            const m = v.match(/^(외부|부대시설)\s+/);
                            if (!m) return;
                            if (own && own.indexOf(m[1]) === 0) return;   // 원래 조사내용의 말
                            if (!own && p.id && !contentById.hasOwnProperty(p.id)) return;   // 결함을 못 찾으면 건드리지 않음
                            p[f] = v.slice(m[0].length);
                        });
                    });
                });
            } catch (e) { /* 무시 */ }
        }

        function thumbHtml(d, photoKey, url, pickedNo, full) {
            const title = d.overview ? d.content : core.itemText(d) + (d.cause ? ' / 원인: ' + d.cause : '');
            return '<button type="button" class="p3thumb' + (pickedNo ? ' on' : '') + (full && !pickedNo ? ' full' : '') + '"'
                + ' data-act="toggle" data-id="' + esc(d.id) + '" data-photo="' + esc(photoKey) + '" title="' + esc(title) + '">'
                + (url ? '<img src="' + esc(url) + '" alt="">' : '<span class="nophoto">사진 없음</span>')
                + (pickedNo ? '<b class="no">' + pickedNo + '</b>' : '')
                // 2026-12-13 [U28] 크게 보기(고르기와 따로) — 버튼 안이라 span 으로
                + (url ? '<span class="p3zoom" role="button" tabindex="0" data-act="zoom" data-src="' + esc(url) + '" title="크게 보기">🔍</span>' : '')
                + '<span class="cap">' + (d.width != null && !d.widthSuspicious ? '<b class="w">' + d.width + 'mm</b> ' : '')
                + (d.floor ? esc(d.floor) + ' · ' : '') + esc(d.content) + '</span></button>';
        }

        function catHtml(cat, data) {
            const list = st.picks[cat.key] || [];
            const slots = slotsOf(cat.key);
            const usedPhotos = list.filter(function (p) { return p.photo; }).length;
            const full = false;
            const pickNo = {};
            list.forEach(function (p, i) { if (p.photo) pickNo[p.id + '|' + p.photo] = i + 1; });
            const groups = typeGroups(data.defects, cat.key, data.overview);

            let left = '';
            if (!groups.length) {
                left = '<p class="muted">이 분류에는 사진이 붙은 조사 항목이 없습니다.'
                    + (cat.key === 'load' ? ' 하중조사 사진은 앱 「전경사진」 칸의 사진에서 고릅니다. 상태조사표 파일에 전경사진이 없으면(앱에 전경사진을 올린 뒤 다시 출력) 오른쪽 「사진 없이 줄 추가」로 적어 주세요.' : '') + '</p>';
            }
            groups.forEach(function (g) {
                const gk = cat.key + '|' + g.type;
                const photos = [];
                g.items.forEach(function (d) { d.photoIds.forEach(function (pk) { photos.push({ d: d, pk: pk }); }); });
                const shown = st.more[gk] ? photos : photos.slice(0, g.show || THUMBS_FIRST);
                left += '<div class="p3grp"><div class="p3grphead"><b>' + esc(g.label) + '</b> <span class="muted">' + g.count + '건 · 사진 ' + photos.length + '장</span></div>'
                    + '<div class="p3thumbs">' + shown.map(function (x) {
                        return thumbHtml(x.d, x.pk, data.photoUrl[x.pk], pickNo[x.d.id + '|' + x.pk], full);
                    }).join('')
                    + (photos.length > shown.length ? '<button type="button" class="btn ghost small" data-act="more" data-g="' + esc(gk) + '">더 보기 (' + (photos.length - shown.length) + '장)</button>' : '')
                    + '</div></div>';
            });

            let right = '<div class="p3field"><label>중대결함 발생 유무</label><input type="text" data-act="major" value="' + esc(st.majors[cat.key] || '해당사항 없음') + '"></div>';
            right += '<div class="p3picks">';
            if (!list.length) right += '<p class="muted">왼쪽 사진을 누르면 여기에 들어갑니다. 보고서 표에는 고른 순서대로 들어갑니다. 사진 자리(' + slots + '장)보다 많이 고르면 넘친 것은 조사결과·의견 글에만 들어갑니다.</p>';
            let photoSeen = 0;
            list.forEach(function (p, i) {
                const url = p.photo ? data.photoUrl[p.photo] : '';
                const textOnly = p.photo && ++photoSeen > slots;
                right += '<div class="p3pick' + (textOnly ? ' textonly' : '') + '" data-i="' + i + '">'
                    + '<div class="p3pickimg">' + (url ? '<img src="' + esc(url) + '" alt="">' : '<span class="nophoto">사진 없이</span>') + '<b>' + (i + 1) + '</b>'
                    + (textOnly ? '<span class="over">사진 자리 넘침<br>조사결과·의견 글만 들어감</span>' : '') + '</div>'
                    + '<div class="p3pickbody">'
                    + '<label>조사결과</label><input type="text" data-act="edit" data-f="line" value="' + esc(p.line) + '">'
                    + (p.photo && !textOnly ? '<label>사진 설명</label><input type="text" data-act="edit" data-f="caption" value="' + esc(p.caption) + '">' : '')
                    + '<label>의견</label><textarea rows="2" data-act="edit" data-f="op">' + esc(p.op) + '</textarea>'
                    + '</div><div class="p3pickops">'
                    + '<button type="button" class="btn ghost small" data-act="up" title="위로">▲</button>'
                    + '<button type="button" class="btn ghost small" data-act="down" title="아래로">▼</button>'
                    + '<button type="button" class="btn ghost small" data-act="remove" title="빼기">✕</button>'
                    + '</div></div>';
            });
            right += '</div><button type="button" class="btn ghost small" data-act="custom">+ 사진 없이 줄 추가</button>';

            const auto = opinionOf(cat.key, list, data.meta);
            const edited = st.opEdits[cat.key] != null;
            right += '<div class="p3field" style="margin-top:0.6rem;"><label>결함원인 및 책임기술자 의견 (보고서에 들어갈 글 · 직접 고쳐도 됩니다)'
                + (edited ? ' <button type="button" class="btn ghost small" data-act="opreset">자동 문구로 되돌리기</button>' : '') + '</label>'
                + '<textarea rows="' + Math.min(10, auto.split('\n').length + 1) + '" data-act="opall">' + esc(edited ? st.opEdits[cat.key] : auto) + '</textarea></div>';

            return '<div class="p3cat" data-cat="' + cat.key + '">'
                + '<h3>' + esc(cat.label) + ' <small class="' + (usedPhotos > slots ? 'over' : '') + '">사진 자리 ' + slots + '장 · 고른 사진 ' + usedPhotos + '장'
                + (usedPhotos > slots ? ' (넘친 ' + (usedPhotos - slots) + '장은 글만)' : '') + '</small></h3>'
                + '<div class="p3grid"><div class="p3left">' + left + '</div><div class="p3right">' + right + '</div></div></div>';
        }

        function render() {
            const data = host.data();
            if (!data.defects.length) { el.innerHTML = '<p class="muted">위에서 상태조사표 파일을 먼저 골라 주세요.</p>'; return; }
            if (storeKey() !== st.key) load();
            el.innerHTML = core.CATEGORIES.map(function (cat) { return catHtml(cat, data); }).join('')
                // 2026-12-13 [U28] 3장을 다 고르면 바로 5장으로
                + (host.causeEl ? '<div class="p3next"><button type="button" class="btn small" data-act="gocause">5장 원인·보수방안 확인 →</button></div>' : '');
            renderPart();
            renderAna();
            renderCause();
        }

        /* ── 5장 주요 결함사항 원인 및 보수방안(3. 부분별 점검결과에서 남긴 결함 줄) ── */
        const CAUSE_HEAD = ['구분', '조사내용', '원 인', '보수방안', '비 고'];
        function renderCause() {
            const ce = host.causeEl;
            if (!ce) return;
            const data = host.data();
            if (!data.defects.length) { ce.innerHTML = '<p class="muted">위에서 상태조사표를 먼저 불러와 주세요.</p>'; return; }
            if (storeKey() !== st.key) load();
            const rows = causeRowsAuto(st.picks, data.defects, extraOf());
            let h = '<table class="rep p3edit" style="table-layout:fixed;"><colgroup><col style="width:12%"><col style="width:26%">'
                + '<col style="width:26%"><col style="width:28%"><col style="width:8%"></colgroup><tr>'
                + CAUSE_HEAD.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr>';
            let lists = '';
            rows.forEach(function (r, ri) {
                const ed = st.causeEdits[r.key] || {};
                // 보수방안 칸: 회사에서 쓴 문구 후보(많이 쓴 순)와 기본 문구를 목록으로
                const opts = [];
                ((r.sug && r.sug.list) || []).forEach(function (x) { if (opts.indexOf(x.text) < 0) opts.push(x.text); });
                if (r.base && r.base !== '-' && opts.indexOf(r.base) < 0) opts.push(r.base);
                if (opts.length) lists += '<datalist id="p3rp' + ri + '">' + opts.map(function (t) { return '<option value="' + esc(t) + '">'; }).join('') + '</datalist>';
                h += '<tr data-k="' + esc(r.key) + '">' + r.cells.map(function (c, i) {
                    const v = ed[i] != null ? ed[i] : c;
                    const cls = ed[i] != null ? 'edited' : (i === 3 && r.shared ? 'shared' : '');
                    const tip = i === 3 && r.sug && r.sug.list.length
                        ? ' title="회사 문구 후보 ' + r.sug.list.length + '개 — 칸을 눌러 목록에서 고르세요' + (r.shared ? ' (지금 문구: ' + r.sug.list[0].n + '개 보고서에서 씀)' : '') + '"' : '';
                    // 2026-12-13 [U28] 긴 보수방안(50~100자)이 한 줄에 잘리지 않게 — 저절로 높아지는 여러 줄 칸.
                    //   회사 문구 후보는 칸 아래 「후보」 목록에서 고른다(여러 줄 칸에는 datalist 가 안 붙는다).
                    return '<td' + (cls ? ' class="' + cls + '"' : '') + tip + '><textarea class="p3auto" rows="1" data-act="cedit" data-c="' + i + '">' + esc(v) + '</textarea>'
                        + (i === 3 && opts.length ? '<select class="p3sug" data-act="cpick" data-c="3" title="회사 문구 후보"><option value="">후보 ' + opts.length + '개…</option>'
                            + opts.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t.length > 40 ? t.slice(0, 40) + '…' : t) + '</option>'; }).join('') + '</select>' : '')
                        + '</td>';
                }).join('') + '</tr>';
            });
            if (!rows.length) h += '<tr><td colspan="5" class="c">3. 부분별 점검결과에 남긴 결함 줄이 없습니다.</td></tr>';
            ce.innerHTML = h + '</table>' + lists;
            ce.querySelectorAll('textarea.p3auto').forEach(autoGrow);
        }
        function autoGrow(t) {
            t.style.height = 'auto';
            t.style.height = Math.max(t.scrollHeight + 2, 24) + 'px';
        }
        /** [U28] 후보 사진 크게 보기 — 화면 전체, 누르거나 Esc 로 닫기 */
        function openZoom(src) {
            if (!src) return;
            const ov = document.createElement('div');
            ov.className = 'p3zoomview';
            ov.setAttribute('role', 'dialog');
            ov.innerHTML = '<img alt="크게 보기"><button type="button" class="btn small" aria-label="닫기">✕ 닫기</button>';
            ov.querySelector('img').src = src;
            const back = document.activeElement;
            const close = function () {
                ov.remove();
                document.removeEventListener('keydown', onKey, true);
                if (back && back.isConnected && back.focus) back.focus();
            };
            const onKey = function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
            ov.addEventListener('click', close);
            document.addEventListener('keydown', onKey, true);
            document.body.appendChild(ov);
            ov.querySelector('button').focus();
        }

        /* ── 3. 부분별 점검결과 ── */
        const PART_HEAD = ['구분', '손상유형', '점검부위', '점검결과', '발생원인', '비고'];
        function renderPart() {
            const pe = host.partEl;
            if (!pe) return;
            const data = host.data();
            if (!data.defects.length) { pe.innerHTML = ''; return; }
            const rows = partRowsAuto(st.picks, data.defects);
            // 칸 너비: 한글 파일과 같은 비율(구분·손상유형·점검부위·비고는 좁게, 점검결과·발생원인은 넓게)
            let h = '<table class="rep p3edit" style="table-layout:fixed;"><colgroup><col style="width:9%"><col style="width:8%"><col style="width:11%">'
                + '<col style="width:29%"><col style="width:29%"><col style="width:6%"><col style="width:8%"></colgroup><tr>'
                + PART_HEAD.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '<th></th></tr>';
            rows.forEach(function (r) {
                const off = !!st.partOff[r.key];
                const ed = st.partEdits[r.key] || {};
                h += '<tr data-k="' + esc(r.key) + '"' + (off ? ' class="off"' : '') + '>' + r.cells.map(function (c, i) {
                    const v = ed[i] != null ? ed[i] : c;
                    return '<td' + (ed[i] != null ? ' class="edited"' : '') + '><input type="text" data-act="pedit" data-c="' + i + '" value="' + esc(v) + '"' + (off ? ' disabled' : '') + '></td>';
                }).join('') + '<td class="c">' + (off
                    ? '<button type="button" class="btn ghost small" data-act="pon">되살리기</button>'
                    : '<button type="button" class="btn ghost small" data-act="poff" title="이 줄 빼기">✕ 빼기</button>') + '</td></tr>';
            });
            if (!rows.length) h += '<tr><td colspan="7" class="c">조사표에 결함이 없습니다.</td></tr>';
            pe.innerHTML = h + '</table>';
        }

        /* ── 4. 시설물 정밀육안조사에 대한 종합결과 ── */
        const ANA_LABEL = {
            structure: '구조체 상태', nonStructure: '비구조체 상태', public: '공중 이용 부위', interior: '기타시설 (내장재 및 천장재)',
            exterior: '기타시설 (외장재)', attachment: '기타시설 (부착물)', aux: '부대시설', load: '구조변경 및 하중조사'
        };
        function currentCats() {
            return buildModel(st.picks, host.data().meta, st.majors, st.opEdits, [], '', {}).cats;
        }
        function renderAna() {
            const ae = host.anaEl;
            if (!ae) return;
            const data = host.data();
            if (!data.defects.length) { ae.innerHTML = ''; return; }
            const cats = currentCats();
            let h = '<table class="rep p3edit"><tr><th style="width:15%">구 분</th><th style="width:30%">주요 상태조사 결과</th><th>책임기술자 의견, 분석 및 평가</th></tr>';
            core.CATEGORIES.forEach(function (cat) {
                const a = analysisOf(cat.key, cats, extraOf());
                const ed = st.anaEdits[cat.key] || {};
                const rows = function (t) { return Math.min(12, Math.max(2, String(t).split('\n').length + 1)); };
                h += '<tr data-cat="' + cat.key + '"><td class="c">' + esc(ANA_LABEL[cat.key]) + '</td>'
                    + '<td><textarea data-act="aedit" data-f="result" rows="' + rows(a.result) + '"' + (ed.result != null ? ' class="edited"' : '') + '>' + esc(a.result) + '</textarea>'
                    + '<span class="muted">줄마다 1. 2. 번호가 붙습니다.</span>'
                    + (ed.result != null ? ' <button type="button" class="btn ghost small" data-act="areset" data-f="result">자동으로 되돌리기</button>' : '') + '</td>'
                    + '<td><textarea data-act="aedit" data-f="opinion" rows="' + rows(a.opinion) + '"' + (ed.opinion != null ? ' class="edited"' : '') + '>' + esc(a.opinion) + '</textarea>'
                    + '<div class="row" style="gap:0.4rem;margin-top:0.2rem;">'
                    + '<button type="button" class="btn ghost small" data-act="ai"' + (st.aiBusy[cat.key] ? ' disabled' : '') + '>' + (st.aiBusy[cat.key] ? 'AI 작성 중…' : 'AI 의견·분석') + '</button>'
                    // 2026-12-09 사용자: 누를 때마다 Gemini 요금(3.5 Flash-Lite, 한 번 약 5원)
                    + '<span class="muted small" style="margin-left:4px">건당 약 5원 발생</span>'
                    + (ed.opinion != null ? '<button type="button" class="btn ghost small" data-act="areset" data-f="opinion">자동으로 되돌리기</button>' : '')
                    + '</div>'
                    + (st.aiOp[cat.key] ? '<div class="p3ai"><div class="p3aihead">AI 의견 (참고용 · 조사표 원인추정을 보지 않고 결함 내용만으로 판단)</div>'
                        + '<div class="p3aitext">' + esc(st.aiOp[cat.key]) + '</div>'
                        + '<button type="button" class="btn ghost small" data-act="aiuse">이 내용으로 의견 칸 바꾸기</button></div>' : '')
                    + '</td></tr>';
            });
            ae.innerHTML = h + '</table>';
        }

        /** AI에 넘길 내용: 고른 항목의 결함 내용(원인추정 제외)과 분류 전체의 종류별 건수 */
        function aiInputOf(catKey) {
            const data = host.data();
            const cat = core.CATEGORIES.filter(function (c) { return c.key === catKey; })[0];
            const byId = {};
            data.defects.forEach(function (d) { byId[d.id] = d; });
            const seen = {};
            const items = [];
            (st.picks[catKey] || []).forEach(function (p) {
                const d = byId[p.id];
                const text = String(p.line || '').trim();
                if (!text || seen[text]) return;
                seen[text] = true;
                items.push(d ? {
                    text: text, type: d.typeKey, member: core.memberOf(d.content) || '', size: d.size || '',
                    width: d.width != null && !d.widthSuspicious ? d.width : null, progress: d.progress, leak: d.leak, good: d.good
                } : { text: text });
            });
            const typeCounts = {};
            data.defects.forEach(function (d) { if (d.category === catKey && !d.good) typeCounts[d.typeKey] = (typeCounts[d.typeKey] || 0) + 1; });
            return { catLabel: cat.label, roundLabel: (data.meta && data.meta.roundLabel) || '', items: items, typeCounts: typeCounts };
        }

        async function runAi(catKey) {
            const ai = root.BSA && root.BSA.reportSummaryAi;
            if (!ai || !ai.requestPureOpinion) { host.note('AI 모듈을 불러오지 못했습니다.', 'err'); return; }
            const session = st.session;
            const busy = st.aiBusy;
            // [B99] 기다리는 사이 다른 건물·파일로 바꿨으면 이 응답은 버린다
            const stale = function () { return st.key !== session.key || storeKey() !== session.key; };
            busy[catKey] = true;
            renderAna();
            host.note('AI 의견을 받는 중… (고른 항목의 결함 글자만 Google로 보냅니다. 사진·원인추정은 보내지 않습니다)', 'muted');
            try {
                const text = await ai.requestPureOpinion(aiInputOf(catKey));
                if (stale()) {
                    host.note('AI 의견을 기다리는 사이 다른 건물로 바뀌어 받은 의견을 넣지 않았습니다.', 'muted');
                    return;
                }
                st.aiOp[catKey] = text;
                host.note('AI 의견을 받았습니다. 참고용이니 확인 후 「이 내용으로 의견 칸 바꾸기」를 눌러 쓰세요.', 'ok');
                save();
            } catch (e) {
                if (!stale()) host.note('AI 의견을 받지 못했습니다: ' + (e.message || e), 'err');
            } finally {
                delete busy[catKey];
                if (!stale()) renderAna();
            }
        }

        if (host.partEl) {
            host.partEl.addEventListener('input', function (ev) {
                const t = ev.target;
                if (t.getAttribute('data-act') !== 'pedit') return;
                const k = t.closest('tr').getAttribute('data-k');
                const i = parseInt(t.getAttribute('data-c'), 10);
                (st.partEdits[k] = st.partEdits[k] || {})[i] = t.value;
                t.parentNode.classList.add('edited');
                save();
                renderCause();
            });
            host.partEl.addEventListener('click', function (ev) {
                const b = ev.target.closest('button[data-act]');
                if (!b) return;
                const k = b.closest('tr').getAttribute('data-k');
                if (b.getAttribute('data-act') === 'poff') st.partOff[k] = true;
                else delete st.partOff[k];
                save();
                renderPart();
                renderCause();
            });
        }
        if (host.causeEl) {
            host.causeEl.addEventListener('input', function (ev) {
                const t = ev.target;
                if (t.getAttribute('data-act') !== 'cedit') return;
                const k = t.closest('tr').getAttribute('data-k');
                const i = parseInt(t.getAttribute('data-c'), 10);
                (st.causeEdits[k] = st.causeEdits[k] || {})[i] = t.value;
                t.parentNode.classList.add('edited');
                if (t.tagName === 'TEXTAREA') autoGrow(t);
                save();
            });
            host.causeEl.addEventListener('change', function (ev) {
                const sel = ev.target;
                if (sel.getAttribute('data-act') !== 'cpick' || !sel.value) return;
                const box = sel.parentNode.querySelector('textarea[data-act="cedit"]');
                if (box) {
                    box.value = sel.value;
                    box.dispatchEvent(new Event('input', { bubbles: true }));
                }
                sel.value = '';
            });
        }
        if (host.anaEl) {
            host.anaEl.addEventListener('input', function (ev) {
                const t = ev.target;
                if (t.getAttribute('data-act') !== 'aedit') return;
                const c = t.closest('tr').getAttribute('data-cat');
                (st.anaEdits[c] = st.anaEdits[c] || {})[t.getAttribute('data-f')] = t.value;
                t.classList.add('edited');
                save();
            });
            host.anaEl.addEventListener('click', function (ev) {
                const b = ev.target.closest('button[data-act]');
                if (!b) return;
                const c = b.closest('tr').getAttribute('data-cat');
                const act = b.getAttribute('data-act');
                if (act === 'ai') { runAi(c); return; }
                if (act === 'aiuse') (st.anaEdits[c] = st.anaEdits[c] || {}).opinion = st.aiOp[c];
                else if (act === 'areset' && st.anaEdits[c]) delete st.anaEdits[c][b.getAttribute('data-f')];
                save();
                renderAna();
            });
        }

        function catOf(node) {
            const c = node.closest('.p3cat');
            return c ? c.getAttribute('data-cat') : null;
        }
        function idxOf(node) {
            const p = node.closest('.p3pick');
            return p ? parseInt(p.getAttribute('data-i'), 10) : -1;
        }
        // 의견 자동 문구가 바뀌는 고침이면 의견 칸만 새로 쓴다(입력 중인 칸의 커서를 잃지 않게)
        function refreshOpinion(catKey) {
            if (st.opEdits[catKey] != null) return;
            const box = el.querySelector('.p3cat[data-cat="' + catKey + '"] textarea[data-act="opall"]');
            if (box) box.value = opinionOf(catKey, st.picks[catKey] || [], host.data().meta);
        }

        el.addEventListener('click', function (ev) {
            const b = ev.target.closest('[data-act]');
            if (!b || b.tagName === 'INPUT' || b.tagName === 'TEXTAREA') return;
            const catKey = catOf(b);
            const act = b.getAttribute('data-act');
            if (act === 'zoom') { ev.preventDefault(); ev.stopPropagation(); openZoom(b.getAttribute('data-src')); return; }
            if (act === 'gocause') { if (host.causeEl) host.causeEl.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
            if (act === 'more') { st.more[b.getAttribute('data-g')] = true; render(); return; }
            if (!catKey) return;
            const list = st.picks[catKey] = st.picks[catKey] || [];
            const i = idxOf(b);
            if (act === 'toggle') {
                const id = b.getAttribute('data-id');
                const pk = b.getAttribute('data-photo');
                const at = list.findIndex(function (p) { return p.id === id && p.photo === pk; });
                if (at >= 0) list.splice(at, 1);
                else {
                    // 사진 자리를 넘겨 고르면 사진 칸에는 안 들어가고 조사결과·의견 글에만 들어간다(2026-12-08 사용자)
                    const all = host.data().defects.concat(overviewItems(host.data().overview));
                    const d = all.filter(function (x) { return x.id === id; })[0];
                    if (d) list.push(newPick(d, pk, host.data().defects));
                }
            } else if (act === 'remove' && i >= 0) list.splice(i, 1);
            else if (act === 'up' && i > 0) list.splice(i - 1, 0, list.splice(i, 1)[0]);
            else if (act === 'down' && i >= 0 && i < list.length - 1) list.splice(i + 1, 0, list.splice(i, 1)[0]);
            else if (act === 'custom') list.push(newCustomPick());
            else if (act === 'opreset') delete st.opEdits[catKey];
            else return;
            host.note('', '');
            save();
            render();
        });

        // 2026-12-15 [U51] 키보드로 크게 보기: 🔍에서 Enter·Space를 누르면 사진 고르기 대신 확대
        el.addEventListener('keydown', function (ev) {
            if (ev.key !== 'Enter' && ev.key !== ' ') return;
            const z = ev.target.closest && ev.target.closest('.p3zoom');
            if (!z) return;
            ev.preventDefault();
            ev.stopPropagation();
            if (!ev.repeat) openZoom(z.getAttribute('data-src'));
        });

        el.addEventListener('input', function (ev) {
            const t = ev.target;
            const act = t.getAttribute('data-act');
            const catKey = catOf(t);
            if (!catKey) return;
            if (act === 'major') st.majors[catKey] = t.value;
            else if (act === 'opall') st.opEdits[catKey] = t.value;
            else if (act === 'edit') {
                const p = (st.picks[catKey] || [])[idxOf(t)];
                if (!p) return;
                const f = t.getAttribute('data-f');
                // 조사결과를 고치면 사진 설명도 따라간다(설명을 따로 고치지 않았을 때)
                if (f === 'line' && p.photo && p.caption === captionOf(p.line)) {
                    p.caption = captionOf(t.value);
                    const cap = t.closest('.p3pick').querySelector('[data-f="caption"]');
                    if (cap) cap.value = p.caption;
                }
                p[f] = t.value;
                if (f === 'op') refreshOpinion(catKey);
            } else return;
            save();
            renderAna();
        });

        return {
            render: render,
            reload: function () { st.key = ''; render(); },
            // 건물명을 고치면 고른 내용을 새 이름으로 옮겨 저장한다(이름이 바뀌어도 잃지 않게)
            rekey: function () {
                if (!st.key) return;
                const oldKey = st.key;
                st.key = storeKey();
                st.session.key = st.key;
                save();
                // 2026-12-15 [U51] 이름을 바꿀 때마다 옛 이름으로 저장한 것이 남지 않게 — 새 이름으로 저장된 것을 확인한 뒤에만 지운다
                try {
                    if (oldKey !== st.key && localStorage.getItem(st.key) != null) localStorage.removeItem(oldKey);
                } catch (e) { /* 저장소를 못 쓰면 그대로 둔다 */ }
                if (!el.closest('.hidden')) render();
            },
            model: function () { return buildModel(st.picks, host.data().meta, st.majors, st.opEdits, host.data().defects, host.data().repairNote, extraOf()); },
            renderCause: function () { renderCause(); },
            causeCount: function () { return causeRowsAuto(st.picks, host.data().defects, extraOf()).length; },
            /** 회사 문구 모음에 보낼 보수방안: 기본 문구(core.repairOf)와 다르고 비어 있지 않은 칸 */
            causeEntries: function () {
                const data = host.data();
                const autoRows = causeRowsAuto(st.picks, data.defects, extraOf());
                return causeRowsFinal(st.picks, data.defects, extraOf()).map(function (r, i) {
                    return { cat: r.cat, type: r.type, content: (autoRows[i] && autoRows[i].cells[1]) || r.cells[1], text: r.cells[3], base: r.base };
                }).filter(function (e) {
                    const t = String(e.text || '').trim();
                    return t && t !== '-' && t !== String(e.base || '').trim();
                });
            },
            pickedCount: function () {
                return Object.keys(st.picks).reduce(function (n, k) { return n + st.picks[k].length; }, 0);
            }
        };
    }

    const api = {
        PHOTO_SLOTS: PHOTO_SLOTS,
        slotsOf: slotsOf,
        captionOf: captionOf,
        newPick: newPick,
        causeRowsAuto: causeRowsAuto,
        causeRowsFinal: causeRowsFinal,
        typeGroups: typeGroups,
        partRowsAuto: partRowsAuto,
        partRowsFinal: partRowsFinal,
        analysisOf: analysisOf,
        cropPicXml: cropPicXml,
        cropFractions: cropFractions,
        overviewItems: overviewItems,
        crackMemberOf: crackMemberOf,
        opinionOf: opinionOf,
        buildModel: buildModel,
        mount: mount
    };

    root.BSA = root.BSA || {};
    root.BSA.reportSummaryPhoto3 = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
