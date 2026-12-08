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
    function newPick(d, photoKey) {
        if (d.overview) return { id: d.id, photo: photoKey || d.photoIds[0], line: d.content, caption: d.content, op: '' };
        const line = core.itemText(d);
        return {
            id: d.id,
            photo: photoKey || (d.photoIds && d.photoIds[0]) || '',
            line: line,
            caption: captionOf(line),
            op: d.good ? '' : core.opinionLine(d.content, d.cause).trim()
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
            return ov.length ? [{ type: '전경사진', label: '전경사진 (앱 전경사진 칸)', items: ov, count: ov.length, good: false, show: 12, best: 0 }] : [];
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
    function buildModel(picks, meta, majors, opEdits, defects, repairNote) {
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
        const pickedIds = [];
        Object.keys(picks || {}).forEach(function (k) { (picks[k] || []).forEach(function (p) { if (p.id && !/^ov:/.test(p.id)) pickedIds.push(p.id); }); });
        const groups = core.buildGroups(defects || [], pickedIds);
        const partRows = core.buildPartRows(groups).map(function (r, i) { return { cat: groups[i].category, cells: r.cells }; });
        return {
            opinionLineSpacing: 180,
            partRows: partRows,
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
        const st = { picks: {}, majors: {}, opEdits: {}, more: {}, key: '' };
        const el = host.el;

        function storeKey() {
            const d = host.data();
            return STORE_PREFIX + ((d.meta && d.meta.buildingName) || d.fileName || 'unknown');
        }
        function save() {
            if (!st.key) return;
            try {
                localStorage.setItem(st.key, JSON.stringify({ picks: st.picks, majors: st.majors, opEdits: st.opEdits }));
            } catch (e) { /* 저장 실패는 화면 동작과 무관 */ }
        }
        function load() {
            st.key = storeKey();
            st.picks = {}; st.majors = {}; st.opEdits = {}; st.more = {};
            try {
                const raw = localStorage.getItem(st.key);
                const s = raw ? JSON.parse(raw) : null;
                if (s) { st.picks = s.picks || {}; st.majors = s.majors || {}; st.opEdits = s.opEdits || {}; }
                // 2026-12-08 「외부」「부대시설」은 줄 앞에 붙이지 않게 바뀜 — 그 전에 고른 줄에서도 뗀다
                Object.keys(st.picks).forEach(function (k) {
                    (st.picks[k] || []).forEach(function (p) {
                        if (!p.id) return;
                        ['line', 'caption'].forEach(function (f) { p[f] = String(p[f] || '').replace(/^(외부|부대시설)\s+/, ''); });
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
            el.innerHTML = core.CATEGORIES.map(function (cat) { return catHtml(cat, data); }).join('');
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
                    if (d) list.push(newPick(d, pk));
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
        });

        return {
            render: render,
            reload: function () { st.key = ''; render(); },
            // 건물명을 고치면 고른 내용을 새 이름으로 옮겨 저장한다(이름이 바뀌어도 잃지 않게)
            rekey: function () {
                if (!st.key) return;
                st.key = storeKey();
                save();
                if (!el.closest('.hidden')) render();
            },
            model: function () { return buildModel(st.picks, host.data().meta, st.majors, st.opEdits, host.data().defects, host.data().repairNote); },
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
        typeGroups: typeGroups,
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
