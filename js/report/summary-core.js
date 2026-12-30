/**
 * 보고서 본문 요약 (report-summary.html 전용)
 *
 * 앱이 내보낸 상태조사표(부록)에서 보고서 본문에 반복해서 들어가는 요약을 뽑는다.
 *  - 주요 점검결과(8개 분류, 분류마다 대표 결함)
 *  - 실시결과 요약표 / 부분별 점검결과 / 주요 결함사항 원인 및 보수방안
 *  - 분류별 결함원인 및 책임기술자 의견 초안
 *
 * 화면·파일 입출력은 summary-page.js가 맡고, 여기는 계산만 한다(node 테스트 대상).
 * 본 앱(index.html)은 이 파일을 부르지 않는다.
 *
 * 2026-10-08: 1·2종 10열 조사표만 다룬다.
 */
(function (root) {
    'use strict';

    const CATEGORIES = [
        { key: 'structure', label: '구조체', short: '구조체' },
        { key: 'nonStructure', label: '비구조체', short: '비구조체' },
        { key: 'public', label: '공중이용부위', short: '공중이용부위' },
        { key: 'interior', label: '기타시설(내장재 및 천장재)', short: '내부마감재' },
        { key: 'exterior', label: '기타시설(외장재)', short: '외벽마감재' },
        { key: 'attachment', label: '기타시설(부착물)', short: '기타시설(부착물)' },
        { key: 'aux', label: '부대시설', short: '부대시설' },
        { key: 'load', label: '하중조사', short: '구조변경 및 하중조사' }
    ];

    /** 분류마다 주요 점검결과에 싣는 최대 개수 */
    const MAX_ITEMS = 4;
    const MAX_ITEMS_DEFAULT = MAX_ITEMS;
    /** 큰 균열을 묶음으로 쓰는 건물(앰코 부평)은 안마다 차이가 보이게 구조체를 이만큼까지 낸다(2026-10-28 사용자) */
    const DRAFT_MAX_ITEMS = 10;

    /** 구조체 균열은 이 폭(mm) 이상이면 주요 점검결과에 반드시 넣는다 */
    const STRUCT_CRACK_FORCE_MM = 0.5;

    /** 이 폭(mm) 이상은 입력 실수일 수 있어 자동 규칙에 쓰지 않고 확인 목록에 올린다 */
    const WIDTH_SUSPICIOUS_MM = 5;

    function isMarkOn(v) {
        const t = String(v || '').trim();
        return t === '○' || t === 'O' || t === 'o';
    }

    function isFlagOn(v, word) {
        if (isMarkOn(v)) return true;
        const t = String(v || '').replace(/\s+/g, '');
        return t === word + '中' || t === word + '중';
    }

    function isGoodContent(text) {
        const G = root.BsaGoodType || (typeof require === 'function' ? (function () { try { return require('../core/good-type.js'); } catch (_e) { return null; } })() : null);
        if (G) return G.isGoodDefectText(text);
        return /상태\s*양호/.test(String(text || ''));
    }

    function fmtNum(n) {
        return String(Math.round(n * 100) / 100);
    }

    /**
     * 크기 칸에서 균열폭(mm)을 읽는다.
     *  - "0.3/1.6", "0.3~0.45/6.0" : 폭/길이 → 폭(범위면 큰 값)
     *  - "Cw:0.2~0.32"             : 폭
     *  - "0.2x0.5", "1.0*0.4"      : 면적 → 폭 아님
     * 폭을 「Cw:」로 따로 적은 칸에서는 그것만 폭으로 본다. 망상균열은 "Cw:0.2, 2.0/2.0"처럼 범위(가로/세로)를
     * 함께 적는데, 그 앞 숫자를 폭으로 읽으면 2mm 균열이 된다.
     */
    function parseSize(raw) {
        const text = String(raw == null ? '' : raw).trim();
        const cw = [];
        const slash = [];
        if (!text || text === '-') return { maxWidth: null, widths: [] };
        text.split(',').forEach(function (tok) {
            const t = tok.replace(/\(.*?\)/g, '').trim();
            let into = cw;
            let m = t.match(/^Cw\s*[:：]\s*(\d+(?:\.\d+)?)(?:\s*~\s*(\d+(?:\.\d+)?))?/i);
            if (!m) {
                into = slash;
                m = t.match(/^(\d+(?:\.\d+)?)(?:\s*~\s*(\d+(?:\.\d+)?))?\s*\/\s*\d/);
            }
            if (!m) return;
            into.push(parseFloat(m[1]));
            if (m[2] != null) into.push(parseFloat(m[2]));
        });
        const widths = cw.length ? cw : slash;
        return { maxWidth: widths.length ? Math.max.apply(null, widths) : null, widths: widths };
    }

    const TYPE_RULES = [
        [/철근\s*노출/, '철근노출'],
        [/재료분리|공극/, '재료분리'],
        [/단면\s*(?:결손|감소|손실)/, '단면결손'],
        [/배부름/, '배부름'],
        [/변형|처짐|뒤틀림|좌굴/, '변형'],
        [/녹|부식/, '녹 발생'],
        [/(뿜칠|내화).*(박락|들뜸)/, '내화피복 박락'],
        [/누수(?!\s*흔적)/, '누수'],
        [/백태/, '백태'],
        [/균열|이격/, '균열'],
        [/누수\s*흔적/, '누수흔적'],
        [/오염/, '오염'],
        [/파손/, '파손'],
        [/들뜸|박락|어긋남/, '들뜸'],
        [/열화/, '열화'],
        [/미시공|미흡|누락|불량/, '시공 미흡']
    ];

    function typeKeyOf(content) {
        const t = String(content || '');
        if (isGoodContent(t)) return '양호';
        for (let i = 0; i < TYPE_RULES.length; i++) {
            if (TYPE_RULES[i][0].test(t)) return TYPE_RULES[i][1];
        }
        return '기타';
    }

    function isOutsideFloor(floor) {
        return /외부/.test(String(floor || ''));
    }

    // 「기둥-벽체」「보-조적벽체」「벽체-기둥」「기둥과 벽체」 같은 접합부 표기
    function isMemberWallJoint(t) {
        return /(기둥|보)\s*(?:[-–~·/]|와|과)\s*\S*벽/.test(t) ||
            /벽체?\s*(?:[-–~·/]|와|과)\s*(기둥|보)(?![가-힣])/.test(t);
    }

    // 미장 들뜸·박락은 마감재 결함이다(2026-10-31 사용자). 「벽체 수직균열 및 미장들뜸」처럼 바탕 균열이 함께면 그 균열을 따른다.
    function isPlasterLoose(t) {
        return /미장[^,]*(들뜸|박락|탈락|파손)/.test(t) && !/균열/.test(t.replace(/미장\s*\S*균열/g, ''));
    }

    /**
     * 조사내용 낱말로 8개 분류를 추정한다. 조사표에는 구조/비구조 표시만 있어서 나머지는
     * 낱말로 가른다. 틀릴 수 있으므로 화면에서 항목마다 고칠 수 있게 한다.
     */
    // 부대시설 = 사면·옹벽·담장·울타리(2026-12-08 사용자). 어느 층(위치도)에 있든 위치나 조사내용에
    // 이 낱말이 있으면 부대시설이고, 「부대시설」 층에 있어도 이 낱말이 없으면 다른 분류로 간다.
    const AUX_RE = /사면|옹벽|축대|석축|비탈|담장|담벼락|울타리|펜스|휀스/;

    function classify(d) {
        return classifyBase(d);
    }

    // 기타시설(부착물) = 건물 밖에 붙은 것: 외부 간판, 외벽에 부착된 구조물, 루버, 캐노피 등(2026-12-08 사용자).
    // 실외기 같은 하중 시설물, 기둥 주각부 앵커볼트는 부착물이 아니다(스피커·스크린은 12-09부터 부착물).
    const ATTACH_RE = /간판|광고판|전광판|앵커|비가림|캐노피|볼트\s*누락|나사산|안테나|루버|부착/;

    // 이 낱말은 건물 밖 부착물이 거의 분명하다 — 층이 「지상1층」이어도 부착물로 본다(2026-12-09 사용자: 부착물 칸이 비던 것).
    // 「내부·실내」라고 적힌 것만 뺀다.
    // 2026-12-09 사용자: 내부 간판·매달아 놓은 대형 스크린·전광판·스피커도 부착물(내부·실내 예외 없앰)
    const ATTACH_STRONG_RE = /간판|광고판|광고물|전광판|사인물|현수막|루버|캐노피|비가림|안테나|스크린|스피커|모니터(?!링)|TV|티비/i;

    function isOutsideAttachment(d, t, outside) {
        if (ATTACH_STRONG_RE.test(t)) return true;
        if (!ATTACH_RE.test(t)) return false;
        if (/주각|기둥|베이스\s*플레이트|실외기|물탱크|냉각탑|냉각타워/.test(t)) return false;
        return outside || /외벽|외부|옥외/.test(t + ' ' + String(d.location || ''));
    }

    // 하중조사 = 건물에 무게를 더하는 설치·적치 항목(2026-12-09 사용자: 동신학교 목포한방병원의 모빌렉 설치·
    // 옥상 조경 설치·가시설물 설치가 비구조체에 나오던 것). 결함 말(균열·파손·미흡 …)이 같이 있으면 결함으로 둔다.
    const LOAD_ITEM_RE = /모빌\s*[렉랙]|이동식\s*서가|조경|화단|식재|가시설|실외기|물탱크|저수조|냉각\s*(?:탑|타워)|태양광|발전기|중량물|컨테이너|큐비클|통신\s*설비|냉동\s*창고|저온\s*창고|증축|증설/;
    const LOAD_ACT_RE = /설치|적치|증축|증설|거치/;
    const LOAD_DEFECT_RE = /균열|누수|파손|미흡|부식|녹|들뜸|박락|박리|변형|탈락|오염|백태|이격|처짐|불량|누락/;
    // 원인 칸에 「하중시설물」「하중 시설물 설치」라고 적은 설치 항목도 하중조사(동신대 목포한방병원 12-09)
    function isLoadItem(t, cause) {
        t = String(t || '');
        if (!LOAD_ACT_RE.test(t) || LOAD_DEFECT_RE.test(t)) return false;
        return LOAD_ITEM_RE.test(t) || /하중/.test(String(cause || ''));
    }

    function classifyBase(d) {
        const t = String(d.content || '');
        if (isLoadItem(t, d.cause)) return 'load';
        const outside = isOutsideFloor(d.floor) || /옥상/.test(String(d.floor || ''));
        // 기둥-벽체·보-벽체 접합부 균열·이격은 구조 체크와 상관없이 비구조체로 본다(사용자 규칙).
        if (isMemberWallJoint(t) && /균열|이격/.test(t)) return 'nonStructure';
        if (AUX_RE.test(t) || AUX_RE.test(String(d.location || ''))) return 'aux';
        if (isOutsideAttachment(d, t, outside)) return 'attachment';
        // 공중이용부위 = 난간, 도로·바닥 포장(보도블럭), 환기구·집수정·배수로 덮개 등(2026-12-08 사용자)
        // 2026-12-09 환기창·갤러리창(갤러리)도 공중이용부위
        if (/점검로|난간|환기구|환기창|갤러리|겔러리|덮개|포장|보도\s*블[럭록]|아스팔트|그레이팅|맨홀|집수정|D\.A|신축이음|추락/.test(t)) return 'public';
        // 기타시설(외장재)는 외벽 마감재가 주 내용이다. 옥상 결함(지붕 패널, 바닥 마감재 등)은 빼고,
        // 옥상이라도 외벽·파라펫에 관한 것은 남긴다(2026-12-08 사용자).
        if (/옥상|지붕/.test(String(d.floor || '')) && !/외벽|파라펫/.test(t + ' ' + String(d.location || ''))) {
            return d.structural ? 'structure' : 'nonStructure';
        }
        if (/외벽|패널|실링|파라펫/.test(t)) return 'exterior';
        // 2026-12-09 사용자: 외부 치장벽체·치장벽돌 균열은 비구조체가 아니라 외벽 마감(외장재)
        if (/치장/.test(t) && (outside || /외부|옥외/.test(t + ' ' + String(d.location || '')))) return 'exterior';
        if (outside && (/마감재|석재|도장|타일/.test(t) || isPlasterLoose(t))) return 'exterior';
        if (/타일|천장\s*마감|마감재|도배|몰딩/.test(t) || isPlasterLoose(t)) return 'interior';
        // 2026-12-09 사용자: 내부 창문·유리 파손 등은 내장재. 「창호 하부 벽체 균열」처럼 벽 결함은 그대로 벽으로
        if (!outside && /창문|창호|창틀|유리|문틀/.test(t) && !/벽/.test(t)) return 'interior';
        return d.structural ? 'structure' : 'nonStructure';
    }

    /**
     * @param {Array<{floorLabel: string, rows: string[][], photos?: Object}>} floors
     *   rows: 조사표 데이터 행(머리글 제외), 칸 순서는 번호/위치/조사내용/크기/구조/비구조/진행/누수/원인/비고
     *   photos: { 사진번호: 그림 식별자 }
     */
    function buildDefects(floors) {
        const out = [];
        (floors || []).forEach(function (fl, floorIdx) {
            (fl.rows || []).forEach(function (cells) {
                const no = String(cells[0] || '').trim();
                if (!/^\d/.test(no)) return;
                const content = String(cells[2] || '').replace(/\s+/g, ' ').replace(/\s*·\s*/g, '·').trim();
                if (!content || content === '-') return;
                const good = isGoodContent(content);
                const size = String(cells[3] || '').trim();
                const remark = String(cells[9] || '').trim();
                const photoNos = [];
                remark.replace(/사진\s*(\d+)/g, function (m, n) { photoNos.push(parseInt(n, 10)); return m; });
                const d = {
                    id: floorIdx + ':' + no,
                    floor: String(fl.floorLabel || '').trim(),
                    floorIdx: floorIdx,
                    no: no,
                    location: String(cells[1] || '').replace(/\s+/g, ' ').trim(),
                    content: content,
                    size: size === '-' ? '' : size,
                    structural: isMarkOn(cells[4]) || !isMarkOn(cells[5]),
                    progress: !good && isFlagOn(cells[6], '진행'),
                    leak: !good && isFlagOn(cells[7], '누수'),
                    cause: (function (c) { c = String(c || '').trim(); return c === '-' ? '' : c; })(cells[8]),
                    remark: remark,
                    photoNos: photoNos,
                    photoIds: photoNos.map(function (n) { return fl.photos ? fl.photos[n] : null; }).filter(Boolean),
                    good: good,
                    width: null,
                    widthSuspicious: false
                };
                d.typeKey = typeKeyOf(content);
                if (!good && /균열|이격/.test(content)) {
                    const w = parseSize(size).maxWidth;
                    if (w != null) {
                        d.width = w;
                        d.widthSuspicious = w >= WIDTH_SUSPICIOUS_MM;
                    }
                }
                d.category = classify(d);
                out.push(d);
            });
        });
        return out;
    }

    function isForced(d) {
        return d.category === 'structure' && !d.good && d.width != null && !d.widthSuspicious
            && d.width >= STRUCT_CRACK_FORCE_MM;
    }

    function scoreOf(d) {
        let s = 0;
        if (d.photoNos.length) s += 3;
        if (d.leak) s += 3;
        if (d.progress) s += 3;
        if (d.category === 'structure' && d.width != null && !d.widthSuspicious) s += Math.min(d.width, 2) * 4;
        // 비구조체는 샘플 보고서가 균열 위주라 균열을 조금 앞세운다
        if (d.category === 'nonStructure' && d.typeKey === '균열') s += 1;
        if (isForced(d)) s += 100;
        return s;
    }

    function byScore(list) {
        return list.map(function (d, i) { return { d: d, i: i, s: scoreOf(d) }; })
            .sort(function (a, b) { return b.s - a.s || a.i - b.i; })
            .map(function (x) { return x.d; });
    }

    /**
     * 분류별 추천 항목. 결함 유형이 겹치지 않게 먼저 고르고 남는 자리는 점수순으로 채운다.
     * 유형을 넓히는 단계는 사진·누수·진행처럼 내세울 근거가 있는 것만 본다(근거 없는 유형이
     * 사진 있는 균열을 밀어내지 않게).
     */
    function pickDefaults(defects, max) {
        const MAX_ITEMS = max || MAX_ITEMS_DEFAULT;
        const sel = {};
        CATEGORIES.forEach(function (cat) {
            if (cat.key === 'load') { sel[cat.key] = []; return; }
            const inCat = defects.filter(function (d) { return d.category === cat.key; });
            const bad = byScore(inCat.filter(function (d) { return !d.good; }));
            const good = byScore(inCat.filter(function (d) { return d.good; }));
            const picked = bad.filter(isForced);
            const seenType = {};
            picked.forEach(function (d) { seenType[d.typeKey] = true; });
            bad.forEach(function (d) {
                if (picked.length >= MAX_ITEMS || picked.indexOf(d) >= 0 || seenType[d.typeKey]) return;
                if (scoreOf(d) <= 0) return;
                seenType[d.typeKey] = true;
                picked.push(d);
            });
            // 남는 자리: 이미 고른 것과 문구가 똑같은 결함(같은 층 같은 균열폭)은 건너뛴다
            const seenLine = {};
            picked.forEach(function (d) { seenLine[itemText(d)] = true; });
            bad.forEach(function (d) {
                if (picked.length >= MAX_ITEMS || picked.indexOf(d) >= 0 || seenLine[itemText(d)]) return;
                seenLine[itemText(d)] = true;
                picked.push(d);
            });
            // 결함이 적은 분류는 샘플 보고서처럼 '상태양호' 항목으로 채운다
            let goodQuota = 0;
            if (cat.key === 'public') goodQuota = MAX_ITEMS - picked.length;
            else if (cat.key === 'exterior' || cat.key === 'attachment') goodQuota = picked.length < MAX_ITEMS ? 1 : 0;
            else if (!picked.length) goodQuota = 1;
            const seenText = {};
            good.forEach(function (d) {
                if (goodQuota <= 0 || seenText[d.content]) return;
                if (cat.key === 'public' && !d.photoNos.length && picked.length) return;
                seenText[d.content] = true;
                picked.push(d);
                goodQuota--;
            });
            sel[cat.key] = picked.map(function (d) { return d.id; });
        });
        return sel;
    }

    function floorText(floor) {
        const f = String(floor || '').trim();
        return /외부/.test(f) ? '외부' : f;
    }

    /**
     * 조사결과 줄 앞에 붙이는 층 이름. 「외부」「부대시설」은 층이 아니라 붙이지 않는다
     * (「외부 외벽 마감재 변형」「부대시설 맨홀 주위 침하」 → 층 이름 없이, 2026-12-08 사용자).
     */
    function linePrefixOf(floor) {
        const f = floorText(floor);
        return f === '외부' || /부대/.test(f) ? '' : f;
    }

    /** 주요 점검결과 한 줄. 구조체 균열은 균열폭을 붙인다. */
    function itemText(d) {
        const f = linePrefixOf(d.floor);
        let t = d.content;
        if (f && t.indexOf(f) !== 0) t = f + ' ' + t;
        if (d.category === 'structure' && !d.good && d.width != null && !d.widthSuspicious) {
            t += ' (균열폭:' + fmtNum(d.width) + 'mm)';
        }
        return t;
    }

    /** 보수방안 문구(샘플 보고서의 짝). 짝이 없는 유형은 빈칸으로 두어 사람이 적게 한다. */
    function repairOf(category, typeKey) {
        const R = function (s, l) { return { short: s, long: l || s }; };
        if (typeKey === '철근노출' || typeKey === '재료분리') return R('철근 녹 제거 후 방청처리 / 단면복구');
        if (typeKey === '녹 발생') {
            if (category === 'attachment') return R('결함부위 녹 제거 후 방청처리 / 볼트 재시공');
            return R('철골 녹 제거 후 방청페인트 도포 / 내화피복 재시공');
        }
        if (typeKey === '내화피복 박락') return R('내화피복 재시공');
        if (category === 'structure') {
            if (typeKey === '균열') return R('표면처리 및 주입공법', '균열폭에 따라 표면처리공법 또는 주입공법에 의한 균열보수');
            if (typeKey === '변형') return R('구조검토 후 교정·보강', '변형량 계측 및 구조검토 후 부재 교정·보강, 접합부 볼트 재체결');
            if (typeKey === '누수' || typeKey === '백태' || typeKey === '누수흔적') {
                return R('주입공법 또는 방수층 재시공', '발포 우레탄 주입보수 또는 습식 에폭시 주입보수');
            }
            return R('');
        }
        if (category === 'nonStructure') {
            if (typeKey === '균열') return R('표면처리 외', '균열폭에 따라 표면처리 및 컷팅 후 우레탄 코킹 충진 및 탄성아크릴 실런트 표면처리');
            return R('');
        }
        if (category === 'interior') return R('철거 후 재시공', '결함부위 철거 후 재시공');
        if (category === 'exterior') return typeKey === '열화' ? R('실링재 재시공') : R('철거 후 재시공', '결함부위 철거 후 재시공');
        if (category === 'attachment' && typeKey === '시공 미흡') return R('볼트 재시공');
        return R('');
    }

    function partLabelOf(category, typeKey) {
        if (category === 'structure') return (typeKey === '녹 발생' || typeKey === '내화피복 박락') ? '철골 구조체' : '구조체';
        if (category === 'nonStructure') return '비구조체';
        if (category === 'interior' || category === 'exterior') return '마감재';
        if (category === 'attachment') return '부착물';
        if (category === 'public') return '공중이용부위';
        return '부대시설';
    }

    function mostCommon(list) {
        const cnt = {};
        let best = '';
        list.forEach(function (v) {
            if (!v) return;
            cnt[v] = (cnt[v] || 0) + 1;
            if (!best || cnt[v] > cnt[best]) best = v;
        });
        return best;
    }

    /** 이 비율 이상의 층에서 나오면 「각 층」으로 적는다 (2026-10-13 사용자 기준: 4/5 이상) */
    const EVERY_FLOOR_RATIO = 0.8;

    /** 겹치지 않는 층 이름. 「외부」는 층이 아니므로 뺀다. */
    function floorsOf(list) {
        const floors = [];
        (list || []).forEach(function (d) {
            const f = floorText(d.floor);
            if (f && f !== '외부' && floors.indexOf(f) < 0) floors.push(f);
        });
        return floors;
    }

    /** 조사표 전체 층 가운데 4/5 이상(두 층 이상)에서 나왔는가 */
    function isEveryFloor(items, totalFloors) {
        const n = floorsOf(items).length;
        return n >= 2 && totalFloors > 0 && n / totalFloors >= EVERY_FLOOR_RATIO;
    }

    /** totalFloors: 조사표 전체 층 수. 주지 않으면 예전 기준(5개 층 이상이면 각 층)으로 본다. */
    function locationLabel(group, totalFloors) {
        const floors = [];
        group.forEach(function (d) {
            const f = floorText(d.floor);
            if (floors.indexOf(f) < 0) floors.push(f);
        });
        if (totalFloors ? isEveryFloor(group, totalFloors) : floors.length >= 5) return '각 층';
        return floors.length > 1 ? floors[0] + ' 외' : (floors[0] || '');
    }

    const MEMBER_RULES = [
        [/슬래브|스라브|슬라브/, '슬래브'],
        [/기둥/, '기둥'],
        [/(^|[\s\-])보(\(|\s|-|$)|테두리보|철골보|거더|빔/, '보'],
        [/계단/, '계단'],
        [/옹벽/, '옹벽'],
        [/조적|블록|벽돌|ALC/, '조적벽체'],
        [/벽체|내력벽|전단벽/, '벽체']
    ];

    /** 조사내용이 가리키는 부재(「보수부위」의 '보'는 뺀다). 모르면 '' */
    function memberOf(content) {
        const t = String(content || '').replace(/보수/g, '');
        for (let i = 0; i < MEMBER_RULES.length; i++) {
            if (MEMBER_RULES[i][0].test(t)) return MEMBER_RULES[i][1];
        }
        return '';
    }

    /**
     * 묶어 쓰기 후보: 같은 분류·부재·유형의 결함을 한 줄로 합친 문구.
     *   「각 층 슬래브 균열 (최대 균열폭:0.45mm/지하1층)」「일부 슬래브 백태」「지상1층 보 균열 (최대 균열폭:0.3mm)」
     * 같은 결함이 현저하게 많을 때 사람이 골라 쓰는 것이라 두 건 이상인 묶음만 내놓는다.
     * 범위 말: 전체 층의 4/5 이상 → 각 층 / 두 층 이상 → 일부 / 한 층 → 층 이름.
     * @returns {Array<{key, category, text, rep, count, floorCount, floorTotal}>} 건수 많은 순
     */
    function buildAggregates(defects) {
        const total = floorsOf(defects).length;
        const groups = [];
        const index = {};
        (defects || []).forEach(function (d) {
            if (d.good) return;
            const member = memberOf(d.content);
            const phrase = member && d.typeKey !== '기타' ? member + ' ' + d.typeKey : d.content;
            const key = d.category + '|' + phrase;
            if (index[key] == null) {
                index[key] = groups.length;
                groups.push({ key: key, category: d.category, phrase: phrase, items: [] });
            }
            groups[index[key]].items.push(d);
        });
        return groups.filter(function (g) { return g.items.length >= 2; }).map(function (g) {
            const floors = floorsOf(g.items);
            const scope = isEveryFloor(g.items, total) ? '각 층' : (floors.length >= 2 ? '일부' : floorText(g.items[0].floor));
            const measured = g.items.filter(function (d) { return d.width != null && !d.widthSuspicious; });
            const widest = measured.slice().sort(function (a, b) { return b.width - a.width; })[0];
            let text = (scope === '각 층' || scope === '일부' ? scope : linePrefixOf(g.items[0].floor));
            text = (text ? text + ' ' : '') + g.phrase;
            if (widest && g.category === 'structure') {
                text += ' (최대 균열폭:' + fmtNum(widest.width) + 'mm' + (floors.length >= 2 ? '/' + floorText(widest.floor) : '') + ')';
            }
            return {
                key: g.key, category: g.category, text: text, rep: widest || byScore(g.items)[0],
                count: g.items.length, floorCount: floors.length, floorTotal: total
            };
        }).sort(function (a, b) { return b.count - a.count; });
    }

    /** 「A동지상3층」「A동 지상3층」 → { dong: 'A동', floor: '지상3층' } */
    function splitDong(floor) {
        const f = floorText(floor);
        const m = f.match(/^(.*?동)\s*((?:지하|지상|PIT|옥상|지붕|옥탑).*)$/);
        return m ? { dong: m[1].trim(), floor: m[2].trim() } : { dong: '', floor: f };
    }

    /** 층 순서: 지하 깊은 층 → 지상 → 옥상·지붕 */
    function floorRank(f) {
        let m = f.match(/지하\s*(\d+)/);
        if (m) return -Number(m[1]);
        if (/PIT/i.test(f)) return -50;
        m = f.match(/지상\s*(\d+)/);
        if (m) return Number(m[1]);
        return /옥상|지붕|옥탑/.test(f) ? 900 : 500;
    }

    function floorRange(floors) {
        const list = floors.slice().sort(function (a, b) { return floorRank(a) - floorRank(b); });
        if (list.length <= 1) return list[0] || '';
        return list[0] + '~' + list[list.length - 1];
    }

    /** 층 순서로 늘어놓기: 동 → 지하 깊은 층 → 지상 → 옥상, 같은 층은 조사표 번호순 */
    function sortByFloor(list) {
        return (list || []).map(function (d, i) { const s = splitDong(d.floor); return { d: d, i: i, dong: s.dong, r: floorRank(s.floor), n: parseFloat(d.no) }; })
            .sort(function (a, b) {
                return (a.dong < b.dong ? -1 : (a.dong > b.dong ? 1 : 0)) || a.r - b.r
                    || (isNaN(a.n) || isNaN(b.n) ? 0 : a.n - b.n) || a.i - b.i;
            })
            .map(function (x) { return x.d; });
    }

    /** 「기둥」「기둥 및 보」「기둥 및 보, 슬래브」 */
    function joinMembers(list) {
        return list.length >= 2 ? list[0] + ' 및 ' + list.slice(1).join(', ') : (list[0] || '');
    }

    const CONCRETE_DAMAGE_RE = /들뜸|박락|박리|층분리|철근\s*노출|철근\s*부식/;
    /** 한 층에 이만큼 이상 모여 있어야 콘크리트 손상을 한 줄로 묶는다 */
    const DAMAGE_DIGEST_MIN = 3;

    /**
     * 구조체 0.5mm 이상 균열이 MAX_ITEMS를 넘을 때(앰코 부평처럼 큰 균열이 수십 개) 낱개 대신 쓰는 묶음 문구.
     *   「A동 지하1층~지상4층 상부 보 수직, U자형, 경사균열 발생 (0.5mm 이상 63개소, 관통균열 포함, 최대 균열폭:2.0mm)」
     *   「A동 슬래브 균열 (0.5mm 이상 10개소, 최대 균열폭:1.0mm)」
     *   「A동 지상5층 기둥 및 보, 슬래브 콘크리트 들뜸 및 박락, 철근노출」
     * 개소 수와 최대폭은 0.5mm 이상 균열만 센다(2026-10-28 사용자 형식). 해당 없으면 빈 배열.
     * ids는 층 순서(동 → 지하 깊은 층 → 지상 → 옥상, 같은 층은 번호순)로 늘어놓는다.
     * @returns {Array<{key: string, text: string, ids: string[]}>}
     */
    /**
     * 「2.0mm/지상3층」: 소수 한 자리는 남기고, 여러 층에 걸친 묶음이면 최대폭이 나온 층을 붙인다(같은 폭이 여러 층이면 모두).
     * 폭을 잰 결함이 없으면 ''.
     */
    function maxWidthLabel(list) {
        const measured = list.filter(function (d) { return d.width != null && !d.widthSuspicious; });
        if (!measured.length) return '';
        const w = Math.max.apply(null, measured.map(function (d) { return d.width; }));
        const floors = [];
        list.forEach(function (d) { const fl = splitDong(d.floor).floor; if (floors.indexOf(fl) < 0) floors.push(fl); });
        const at = [];
        sortByFloor(measured.filter(function (d) { return d.width === w; })).forEach(function (d) {
            const fl = splitDong(d.floor).floor;
            if (at.indexOf(fl) < 0) at.push(fl);
        });
        return (w % 1 === 0 ? w.toFixed(1) : fmtNum(w)) + 'mm' + (floors.length >= 2 && at.length ? '/' + at.join('·') : '');
    }

    function buildStructureDigest(defects) {
        const bad = (defects || []).filter(function (d) { return d.category === 'structure' && !d.good; });
        const forced = bad.filter(isForced);
        if (forced.length <= MAX_ITEMS) return [];
        const out = [];
        const dongs = [];
        bad.forEach(function (d) { const k = splitDong(d.floor).dong; if (dongs.indexOf(k) < 0) dongs.push(k); });
        dongs.sort();
        const pre = function (dong) { return dong ? dong + ' ' : ''; };
        const ids = function (list) { return sortByFloor(list).map(function (d) { return d.id; }); };
        const maxW = maxWidthLabel;
        dongs.forEach(function (dong) {
            const inDong = function (d) { return splitDong(d.floor).dong === dong; };
            const f = forced.filter(inDong);
            const beams = f.filter(function (d) { return memberOf(d.content) === '보'; });
            const others = f.filter(function (d) { return beams.indexOf(d) < 0; });
            if (beams.length) {
                const forms = [[/수직/, '수직'], [/U자/i, 'U자형'], [/경사/, '경사'], [/수평/, '수평']]
                    .filter(function (r) { return beams.some(function (d) { return r[0].test(d.content); }); })
                    .map(function (r) { return r[1]; });
                const floors = [];
                beams.forEach(function (d) { const fl = splitDong(d.floor).floor; if (floors.indexOf(fl) < 0) floors.push(fl); });
                out.push({
                    text: pre(dong) + floorRange(floors) + ' 상부 보 ' + (forms.length ? forms.join(', ') : '') + '균열 발생 (0.5mm 이상 '
                        + beams.length + '개소' + (beams.some(function (d) { return /관통/.test(d.content); }) ? ', 관통균열 포함' : '')
                        + ', 최대 균열폭:' + maxW(beams) + ')',
                    key: 'beam|' + dong,
                    ids: ids(beams)
                });
            }
            // 보 밖의 부재는 부재마다 따로 한 줄(슬래브와 벽체는 성격이 다른 부재라 묶지 않는다, 2026-10-28 사용자)
            const ORDER = ['슬래브', '기둥', '벽체', '조적벽체', '계단', '옹벽'];
            const byMember = {};
            others.forEach(function (d) { const m = memberOf(d.content) || '부재'; (byMember[m] = byMember[m] || []).push(d); });
            Object.keys(byMember).sort(function (a, b) {
                const ia = ORDER.indexOf(a) < 0 ? 99 : ORDER.indexOf(a);
                const ib = ORDER.indexOf(b) < 0 ? 99 : ORDER.indexOf(b);
                return ia - ib;
            }).forEach(function (m) {
                const list = byMember[m];
                // 한 건뿐이면 「1개소」로 묶지 않고 낱개처럼 층·내용·균열폭을 적는다
                const one = list.length === 1 ? list[0] : null;
                out.push({
                    text: one
                        ? pre(dong) + splitDong(one.floor).floor + ' ' + one.content + ' (균열폭:' + maxW(list) + ')'
                        : pre(dong) + m + ' 균열 (0.5mm 이상 ' + list.length + '개소, 최대 균열폭:' + maxW(list) + ')',
                    key: 'crack|' + dong + '|' + m,
                    ids: ids(list)
                });
            });
            // 콘크리트 들뜸·박락·철근노출이 가장 많이 모인 층 하나
            const dmg = bad.filter(function (d) { return inDong(d) && CONCRETE_DAMAGE_RE.test(d.content) && d.typeKey !== '내화피복 박락'; });
            const byFloor = {};
            dmg.forEach(function (d) { const fl = splitDong(d.floor).floor; (byFloor[fl] = byFloor[fl] || []).push(d); });
            const top = Object.keys(byFloor).sort(function (a, b) { return byFloor[b].length - byFloor[a].length; })[0];
            if (top && byFloor[top].length >= DAMAGE_DIGEST_MIN) {
                const list = byFloor[top];
                const members = ['기둥', '보', '슬래브', '벽체'].filter(function (m) {
                    return list.some(function (d) { return memberOf(d.content) === m; });
                });
                const has = function (re) { return list.some(function (d) { return re.test(d.content); }); };
                const conc = [[/들뜸|층분리/, '들뜸'], [/박락/, '박락'], [/박리/, '박리']]
                    .filter(function (r) { return has(r[0]); }).map(function (r) { return r[1]; });
                const steel = has(/철근\s*노출/) ? '철근노출' : (has(/철근\s*부식/) ? '철근부식' : '');
                const what = (conc.length ? '콘크리트 ' + (conc.length > 1 ? conc.slice(0, -1).join(', ') + ' 및 ' + conc[conc.length - 1] : conc[0]) : '') + (conc.length && steel ? ', ' : '') + steel;
                out.push({ text: pre(dong) + top + ' ' + joinMembers(members) + (members.length ? ' ' : '') + what, key: 'damage|' + dong, ids: ids(list) });
            }
        });
        return out;
    }

    /** 비구조체·마감재 묶음에서 쓰는 부재 이름(마감재 먼저 본다) */
    const FINISH_MEMBER_RULES = [
        [/천장|천정/, '천장 마감재'],
        [/바닥/, '바닥 마감재'],
        [/조적|블록|벽돌|ALC/i, '조적벽체'],
        [/타일/, '타일'],
        [/판넬|패널/, '패널'],
        [/실링|코킹/, '실링재'],
        [/석재/, '석재'],
        [/창호|창틀|유리/, '창호'],
        [/계단/, '계단'],
        [/난간/, '난간'],
        [/도장|페인트/, '도장'],
        [/벽/, '벽체']
    ];

    function finishMemberOf(content) {
        const t = String(content || '');
        for (let i = 0; i < FINISH_MEMBER_RULES.length; i++) {
            if (FINISH_MEMBER_RULES[i][0].test(t)) return FINISH_MEMBER_RULES[i][1];
        }
        return memberOf(t);
    }

    /** 유형 이름: 묶인 결함에 실제로 나온 말로 적는다(균열 및 이격, 들뜸 및 박락) */
    const TYPE_WORDS = {
        '균열': [[/균열/, '균열'], [/이격/, '이격']],
        '들뜸': [[/들뜸/, '들뜸'], [/박락/, '박락'], [/탈락/, '탈락'], [/어긋남/, '어긋남']],
        '누수흔적': [[/누수\s*흔적/, '누수흔적']],
        '시공 미흡': [[/미시공/, '미시공'], [/미흡|불량|누락/, '시공 미흡']]
    };

    function typeLabelOf(typeKey, list) {
        const words = (TYPE_WORDS[typeKey] || [])
            .filter(function (r) { return list.some(function (d) { return r[0].test(d.content); }); })
            .map(function (r) { return r[1]; });
        return words.length ? words.join(' 및 ') : typeKey;
    }

    /** 묶음을 쓰는 분류 */
    const DIGEST_CATEGORIES = ['structure', 'nonStructure', 'interior', 'exterior'];
    /** 비구조체·마감재는 결함이 이보다 많을 때만 묶는다(다 실을 수 없을 때) */
    const GROUP_DIGEST_MIN_DEFECTS = DRAFT_MAX_ITEMS;
    /** 같은 동·부재·유형이 이만큼 이상이어야 한 줄로 묶는다 */
    const GROUP_DIGEST_MIN_ITEMS = 3;
    /** 분류마다 묶음 줄은 이만큼까지(건수 많은 순) */
    const GROUP_DIGEST_MAX_LINES = 4;

    /**
     * 비구조체·내장재·외장재 묶음 문구(2026-10-28 사용자). 같은 동·부재·유형을 한 줄로:
     *   「A동 지하1층~지상5층 조적벽체 균열 및 이격 (12개소, 최대 균열폭:4.0mm/지하1층)」
     *   「A동 지상1층~지상3층 천장 마감재 오염 (5개소)」
     */
    function buildGroupDigest(defects, catKey) {
        const bad = (defects || []).filter(function (d) { return d.category === catKey && !d.good; });
        if (bad.length <= GROUP_DIGEST_MIN_DEFECTS) return [];
        const groups = [];
        const index = {};
        bad.forEach(function (d) {
            if (d.typeKey === '기타') return;
            const member = finishMemberOf(d.content);
            if (!member) return;
            const dong = splitDong(d.floor).dong;
            const key = catKey + '|' + dong + '|' + member + '|' + d.typeKey;
            if (index[key] == null) {
                index[key] = groups.length;
                groups.push({ key: key, dong: dong, member: member, typeKey: d.typeKey, items: [] });
            }
            groups[index[key]].items.push(d);
        });
        return groups.filter(function (g) { return g.items.length >= GROUP_DIGEST_MIN_ITEMS; })
            .sort(function (a, b) { return b.items.length - a.items.length; })
            .slice(0, GROUP_DIGEST_MAX_LINES)
            .map(function (g) {
                const floors = [];
                g.items.forEach(function (d) { const fl = splitDong(d.floor).floor; if (floors.indexOf(fl) < 0) floors.push(fl); });
                const w = g.typeKey === '균열' ? maxWidthLabel(g.items) : '';
                return {
                    key: g.key,
                    text: (g.dong ? g.dong + ' ' : '') + floorRange(floors) + ' ' + g.member + ' ' + typeLabelOf(g.typeKey, g.items)
                        + ' (' + g.items.length + '개소' + (w ? ', 최대 균열폭:' + w : '') + ')',
                    ids: sortByFloor(g.items).map(function (d) { return d.id; })
                };
            });
    }

    /** 분류별 묶음 문구: 구조체는 큰 균열 기준, 비구조체·마감재는 결함 수 기준. 묶지 않는 분류는 [] */
    function buildDigest(defects, catKey) {
        if (catKey === 'structure') return buildStructureDigest(defects);
        if (DIGEST_CATEGORIES.indexOf(catKey) >= 0) return buildGroupDigest(defects, catKey);
        return [];
    }

    /**
     * 분류 + 결함유형으로 묶는다. 대표 항목은 고른 것 우선, 없으면 점수 높은 것.
     * typeOf를 주면 묶는 기준을 바꿀 수 있다(작성안 B는 구조체 균열을 부재별로 나눈다).
     */
    function buildGroups(defects, selectedIds, typeOf) {
        const picked = {};
        (selectedIds || []).forEach(function (id) { picked[id] = true; });
        const groups = [];
        const index = {};
        defects.forEach(function (d) {
            if (d.good) return;
            if (d.category === 'load') return; // 설치 항목(모빌렉 설치 …)은 결함이 아니다 — 보수·원인 표에 안 넣는다
            const type = typeOf ? typeOf(d) : d.typeKey;
            const key = d.category + '|' + type;
            if (index[key] == null) {
                index[key] = groups.length;
                groups.push({ key: key, category: d.category, typeKey: type, baseType: d.typeKey, items: [] });
            }
            groups[index[key]].items.push(d);
        });
        const floorTotal = floorsOf(defects).length;
        groups.forEach(function (g) {
            g.floorTotal = floorTotal;
            const chosen = g.items.filter(function (d) { return picked[d.id]; });
            g.rep = chosen[0] || byScore(g.items)[0];
            g.selected = chosen.length > 0;
            g.location = locationLabel(g.items, floorTotal);
            g.cause = mostCommon(g.items.map(function (d) { return d.cause; }));
            g.repair = repairOf(g.category, g.baseType);
            g.part = partLabelOf(g.category, g.baseType);
        });
        const order = CATEGORIES.map(function (c) { return c.key; });
        return groups.sort(function (a, b) { return order.indexOf(a.category) - order.indexOf(b.category); });
    }

    /** 실시결과 요약표: 같은 분류·같은 조치끼리 한 줄로 합친다. */
    function buildSummaryRows(groups) {
        const rows = [];
        const index = {};
        groups.forEach(function (g) {
            if (!g.repair.long) return;
            const key = g.part + '|' + g.repair.long;
            if (index[key] == null) {
                index[key] = rows.length;
                rows.push({ key: 'sum|' + key, items: [], part: g.part, types: [], repair: g.repair.long, floorTotal: g.floorTotal });
            }
            const r = rows[index[key]];
            r.items = r.items.concat(g.items);
            if (r.types.indexOf(g.typeKey) < 0) r.types.push(g.typeKey);
        });
        return rows.map(function (r) {
            return {
                key: r.key,
                cells: [locationLabel(r.items, r.floorTotal), r.part, r.types.join(', '), '․ 보수실시\n(' + r.repair + ')']
            };
        });
    }

    function categoryLabel(key) {
        for (let i = 0; i < CATEGORIES.length; i++) if (CATEGORIES[i].key === key) return CATEGORIES[i].label;
        return key;
    }

    /** 부분별 점검결과: 구분 / 손상유형 / 점검부위 / 점검결과 / 발생원인 / 비고 */
    /**
     * 원인 통합(2026-12-09 사용자): 「같은 분류 + 같은 부재 + 같은 손상유형」 결함들의 원인추정을 모은다.
     *  예) 비구조체 벽체 균열 → 건조수축 및 재료적 특성, 개구부 주위 응력집중, 주변부재의 구속
     *  부재가 다르면 따로(바닥 타일 균열 ≠ 벽체 타일 균열). 많이 나온 순으로 최대 3개.
     *  내장재·외장재·공중이용부위는 마감 부위(천장·바닥·타일 …)를 먼저 본다. 창·문·개구부 주위는 벽체.
     */
    const CAUSE_MERGE_MAX = 3;
    function causeMemberOf(d) {
        const t = String((d && d.content) || '');
        const finishFirst = d && (d.category === 'interior' || d.category === 'exterior' || d.category === 'public');
        const m = finishFirst ? finishMemberOf(t) : (memberOf(t) || finishMemberOf(t));
        if (m) return m;
        if (/개구부|창|문/.test(t)) return '벽체';
        return '';
    }

    /**
     * 누수가 없는 균열에는 다른 결함에서 모은 물 관련 원인(상부 방수층 파손 등)을 넣지 않는다(2026-12-30 사용자).
     *  「슬래브 균열 및 누수흔적」도 손상유형은 균열이라, 그 원인이 마른 슬래브 균열의 의견에 섞이던 것.
     *  누수 있음 = 조사표 누수 표시, 또는 조사내용에 누수·백태 같은 말이 있는 것. 그 결함 자신에게 적힌 원인은 그대로 둔다.
     *  「배관 관통」「수분 증발에 따른 건조수축」은 물이 샌 원인이 아니라서 빼지 않는다.
     */
    const WATER_CAUSE_RE = /방수|누수|수분(?!\s*(?:증발|손실|부족))|습기|결로|지하수|배수|투수|빗물|우수\s*(?:유입|침투)|창호\s*(?:실링|주변\s*밀봉)/;
    const WET_CONTENT_RE = /누수|백태|결로|침수|물\s*고임|젖음/;
    function isDryCrack(d) {
        return !!d && d.typeKey === '균열' && !d.leak && !WET_CONTENT_RE.test(String(d.content || ''));
    }
    /**
     * 원인 끝의 「추정」「(추정)」「으로 추정」「에 의한 것으로 추정됨」을 뗀다(2026-12-30 사용자).
     *  「상부 배관 누수 추정」과 「상부 배관 누수」가 다른 원인으로 세어져 의견에 두 번 나오던 것. 문장이 「… 결함으로 판단됨」으로
     *  끝나므로 하나뿐일 때도 뗀다. 조사표에 적힌 글자는 바꾸지 않는다.
     */
    const ESTIMATE_TAIL_RE = /(?:(?:에\s*의한|에\s*따른|인|된)?\s*것으로|으로|로)?\s*(?:[(（\[]\s*추정(?:됨|함)?\s*[)）\]]|추정(?:됨|함|된다|된\s*것)?)\s*\.?$/;
    function stripEstimate(p) {
        return p.replace(ESTIMATE_TAIL_RE, '').trim();
    }
    function causeParts(c) {
        return String(c || '').split(/\s*[,，]\s*/)
            .map(function (p) { return stripEstimate(p.replace(/\s+등$/, '').trim()).replace(/\s+등$/, ''); })
            .filter(function (p) { return p && p !== '-'; });
    }
    const causeKey = function (p) { return p.replace(/\s+/g, ''); };
    /** 결함 d의 글에 다른 결함의 원인 하나(part)를 가져와도 되는가 */
    function canBorrowCause(d, part) {
        if (!isDryCrack(d) || !WATER_CAUSE_RE.test(part)) return true;
        return causeParts(d.cause).some(function (p) { return causeKey(p) === causeKey(part); });
    }

    function mergedCauseOf(d, pool) {
        if (!d) return '';
        const key = d.category + '|' + d.typeKey + '|' + causeMemberOf(d);
        const cnt = {};
        const order = [];
        const add = function (c, w) {
            causeParts(c).forEach(function (p) {
                if (!canBorrowCause(d, p)) return;
                const k = causeKey(p);
                if (cnt[k] == null) { cnt[k] = { text: p, n: 0, first: order.length }; order.push(k); }
                cnt[k].n += w;
            });
        };
        add(d.cause, 0.5); // 고른 결함 원인은 같은 수면 앞에
        (pool || []).forEach(function (x) {
            if (!x || x.good || x === d) return;
            if (x.category + '|' + x.typeKey + '|' + causeMemberOf(x) !== key) return;
            add(x.cause, 1);
        });
        add(d.cause, 1);
        return order.map(function (k) { return cnt[k]; })
            .sort(function (a, b) { return b.n - a.n || a.first - b.first; })
            .slice(0, CAUSE_MERGE_MAX).map(function (c) { return c.text; }).join(', ');
    }

    /** 묶음의 대표 결함에 쓸 원인. 모은 원인이 없으면 묶음에서 가장 많은 원인(대표가 마른 균열이면 물 관련 원인은 빼고) */
    function groupCauseOf(g) {
        return mergedCauseOf(g.rep, g.items)
            || causeParts(g.cause).filter(function (p) { return canBorrowCause(g.rep, p); }).join(', ');
    }

    function buildPartRows(groups) {
        return groups.map(function (g) {
            return {
                key: 'part|' + g.key,
                // 발생원인은 점검결과 칸에 적힌 그 결함(대표)의 원인추정을 쓴다. 묶음에서 가장 많은 원인을 쓰면
                // 「바닥 타일 균열」에 벽체 타일의 원인이 붙는 일이 있었다(2026-12-08 사용자). 대표에 원인이 없을 때만 묶음 것.
                // 2026-12-09: 대표와 같은 부재·손상유형 결함들의 원인을 모아 쓴다(groupCauseOf → mergedCauseOf)
                cells: [categoryLabel(g.category), g.typeKey, g.location, g.rep.content, groupCauseOf(g) || '-', '-']
            };
        });
    }

    /** 주요 결함사항 원인 및 보수방안: 구분 / 조사내용 / 원인 / 보수방안 / 비고 */
    function buildCauseRows(groups) {
        return groups.map(function (g) {
            return {
                key: 'cause|' + g.key,
                cells: [categoryLabel(g.category), g.rep.content, groupCauseOf(g) || '-', g.repair.short, '-']
            };
        });
    }

    function hasFinalConsonant(word) {
        const m = String(word || '').match(/[가-힣](?=[^가-힣]*$)/);
        if (!m) return false;
        return (m[0].charCodeAt(0) - 0xac00) % 28 !== 0;
    }

    function josaEunNeun(word) {
        return hasFinalConsonant(word) ? '은' : '는';
    }

    /** 분류별 결함원인 및 책임기술자 의견 초안(고른 결함의 원인추정을 문장으로 잇는다) */
    function buildOpinion(catKey, groups, meta) {
        const cat = CATEGORIES.filter(function (c) { return c.key === catKey; })[0];
        const name = (meta && meta.buildingName) || '대상 건축물';
        const round = (meta && meta.roundLabel) ? meta.roundLabel + ' ' : '';
        const lines = ['․ ' + name + '에 대하여 실시한 ' + round + '점검 중 ' + cat.short + '에 대한 점검 결과는 다음과 같다.'];
        const mine = groups.filter(function (g) { return g.category === catKey && g.selected; });
        if (!mine.length) {
            lines.push('- ' + cat.short + ' 상태는 전반적으로 양호한 것으로 조사됨.');
            return lines.join('\n');
        }
        mine.forEach(function (g) { lines.push(opinionLine(g.rep.content, groupCauseOf(g))); });
        return lines.join('\n');
    }

    /** 의견 한 줄. 원인추정이 없으면 뒷말을 비워 사람이 적게 한다. */
    function opinionLine(subject, cause) {
        if (cause) return '- ' + subject + josaEunNeun(subject) + ' ' + cause + ' 등에 의한 결함으로 판단됨.';
        return '- ' + subject + josaEunNeun(subject) + ' ';
    }

    /** 구조체 균열·이격 가운데 폭 값이 이상해 자동 규칙에서 뺀 것 */
    function listWidthChecks(defects) {
        return defects.filter(function (d) { return d.structural && d.widthSuspicious; });
    }

    /* ───────── 전회차 보고서와 견주기 ───────── */

    /** 전회차 보고서 표의 구분 칸 글자 → 분류. 'repair'는 「기존 결함발생 부위 보수상태」 줄. */
    function prevCategoryOf(label) {
        const t = String(label || '').replace(/\s+/g, '');
        if (/보수상태/.test(t)) return 'repair';
        if (/비구조/.test(t)) return 'nonStructure';
        if (/하중/.test(t)) return 'load';
        if (/구조체/.test(t)) return 'structure';
        if (/공중/.test(t)) return 'public';
        if (/내장|천장/.test(t)) return 'interior';
        if (/외장|외벽/.test(t)) return 'exterior';
        if (/부착/.test(t)) return 'attachment';
        if (/부대/.test(t)) return 'aux';
        return null;
    }

    function stripItemNo(line) {
        return String(line || '').replace(/^\s*\d+\s*[.)]\s*/, '').trim();
    }

    /**
     * 전회차 보고서의 표에서 분류별 주요 점검결과와 책임기술자 의견을 꺼낸다.
     *  - 「구분 | 주요 점검결과」 표(결과표)            → 항목
     *  - 「구분 | 주요 상태조사 결과 | 의견」 표(3.3)  → 의견 (항목은 결과표에 없을 때만)
     * 같은 표가 보고서에 여러 번 실려 있으므로 분류마다 처음 나온 것을 쓴다.
     * @param {Array<{cells: Array<{row: number, col: number, lines: string[]}>}>} tables
     */
    function extractPrev(tables) {
        const out = { items: {}, opinion: {}, repairNote: '' };
        const analysisItems = {};
        const squash = function (lines) { return (lines || []).join('').replace(/\s+/g, ''); };
        (tables || []).forEach(function (tb) {
            const at = function (r, c) {
                for (let i = 0; i < tb.cells.length; i++) if (tb.cells[i].row === r && tb.cells[i].col === c) return tb.cells[i];
                return null;
            };
            const h0 = at(0, 0);
            const h1 = at(0, 1);
            if (!h0 || !h1 || squash(h0.lines) !== '구분') return;
            const kind = squash(h1.lines) === '주요점검결과' ? 'result' : (squash(h1.lines) === '주요상태조사결과' ? 'analysis' : null);
            if (!kind) return;
            tb.cells.forEach(function (c) {
                if (c.row === 0 || c.col !== 0) return;
                const cat = prevCategoryOf(c.lines.join(''));
                if (!cat) return;
                const body = at(c.row, 1);
                const lines = ((body && body.lines) || []).map(stripItemNo).filter(function (l) { return l && l !== '-'; });
                if (cat === 'repair') {
                    if (kind === 'result' && !out.repairNote) out.repairNote = lines.join('\n');
                    return;
                }
                if (kind === 'result') {
                    if (!out.items[cat]) out.items[cat] = lines;
                } else {
                    if (!analysisItems[cat]) analysisItems[cat] = lines;
                    const op = at(c.row, 2);
                    if (op && !out.opinion[cat]) out.opinion[cat] = op.lines.join('\n');
                }
            });
        });
        Object.keys(analysisItems).forEach(function (cat) {
            if (!out.items[cat]) out.items[cat] = analysisItems[cat];
        });
        return out;
    }

    function normExact(s) {
        return String(s || '').replace(/\s+/g, '');
    }

    /** 표기 차이(괄호 안 덧말, 「상부」, 띄어쓰기, 가운뎃점)를 걷어 낸 견주기용 글자 */
    function normLoose(s) {
        return String(s || '').replace(/\([^)]*\)/g, '').replace(/상부|하부/g, '').replace(/및/g, '')
            .replace(/[\s·.,:~\-]/g, '');
    }

    /** 문구 앞의 층(지상3층 → F3, 지하1층 → B1). 「지하층 식당」처럼 번호가 없으면 null. */
    function floorKeyOf(s) {
        const m = String(s || '').match(/^\s*(지상|지하)\s*(\d+)\s*층/);
        return m ? (m[1] === '지하' ? 'B' : 'F') + m[2] : null;
    }

    /**
     * 두 문구가 얼마나 비슷한가 (0~1, 글자 두 개씩 묶어 겹치는 비율).
     * 둘 다 층이 적혀 있는데 층이 다르면 다른 결함이다(「지상1층 슬래브 균열」≠「지상3층 슬래브 균열」).
     */
    function similarity(a, b) {
        const fa = floorKeyOf(a);
        const fb = floorKeyOf(b);
        if (fa && fb && fa !== fb) return 0;
        const x = normLoose(a);
        const y = normLoose(b);
        if (!x || !y) return 0;
        if (x === y) return 1;
        const grams = function (t) {
            const m = {};
            for (let i = 0; i + 2 <= t.length; i++) { const g = t.substr(i, 2); m[g] = (m[g] || 0) + 1; }
            return m;
        };
        const gx = grams(x);
        const gy = grams(y);
        let common = 0;
        Object.keys(gx).forEach(function (g) { if (gy[g]) common += Math.min(gx[g], gy[g]); });
        const total = Math.max(0, x.length - 1) + Math.max(0, y.length - 1);
        return total ? (2 * common) / total : 0;
    }

    /** 이 값 이상이면 같은 결함을 가리키는 문구로 본다 */
    const SAME_ITEM_SIMILARITY = 0.55;

    /**
     * 전회 항목과 금회 항목을 짝짓는다.
     *  cur[i].kind : 'same'(글자까지 같음) | 'changed'(같은 결함인데 문구가 다름) | 'new'(전회에 없음)
     *  prev[i].kind: 'same' | 'changed' | 'missing'(금회에 없음)
     */
    function compareLines(prevLines, curLines) {
        const prev = (prevLines || []).map(function () { return { kind: 'missing', curIdx: -1 }; });
        const cur = (curLines || []).map(function () { return { kind: 'new', prevIdx: -1 }; });
        (curLines || []).forEach(function (c, i) {
            for (let j = 0; j < prev.length; j++) {
                if (prev[j].curIdx < 0 && normExact(prevLines[j]) === normExact(c)) {
                    prev[j] = { kind: 'same', curIdx: i };
                    cur[i] = { kind: 'same', prevIdx: j };
                    return;
                }
            }
        });
        (curLines || []).forEach(function (c, i) {
            if (cur[i].prevIdx >= 0) return;
            let best = -1;
            let bestSim = SAME_ITEM_SIMILARITY;
            for (let j = 0; j < prev.length; j++) {
                if (prev[j].curIdx >= 0) continue;
                const sim = similarity(prevLines[j], c);
                if (sim >= bestSim) { bestSim = sim; best = j; }
            }
            if (best >= 0) {
                prev[best] = { kind: 'changed', curIdx: i };
                cur[i] = { kind: 'changed', prevIdx: best };
            }
        });
        return { prev: prev, cur: cur };
    }

    /** 전회 항목과 같은 결함으로 보이는 금회 조사 항목(없으면 null). 같은 분류·점수 높은 것을 앞세운다. */
    function findDefectForPrev(prevText, defects, catKey, excludeIds) {
        const skip = {};
        (excludeIds || []).forEach(function (id) { skip[id] = true; });
        let best = null;
        let bestVal = -1;
        (defects || []).forEach(function (d) {
            if (skip[d.id]) return;
            const sim = similarity(prevText, itemText(d));
            if (sim < SAME_ITEM_SIMILARITY) return;
            const val = sim + (d.category === catKey ? 0.05 : 0) + scoreOf(d) / 1000;
            if (val > bestVal) { bestVal = val; best = d; }
        });
        return best;
    }

    const api = {
        prevCategoryOf: prevCategoryOf,
        extractPrev: extractPrev,
        similarity: similarity,
        compareLines: compareLines,
        findDefectForPrev: findDefectForPrev,
        CATEGORIES: CATEGORIES,
        MAX_ITEMS: MAX_ITEMS,
        DRAFT_MAX_ITEMS: DRAFT_MAX_ITEMS,
        STRUCT_CRACK_FORCE_MM: STRUCT_CRACK_FORCE_MM,
        parseSize: parseSize,
        typeKeyOf: typeKeyOf,
        classify: classify,
        buildDefects: buildDefects,
        isForced: isForced,
        scoreOf: scoreOf,
        byScore: byScore,
        pickDefaults: pickDefaults,
        itemText: itemText,
        repairOf: repairOf,
        buildGroups: buildGroups,
        memberOf: memberOf,
        isLoadItem: isLoadItem,
        mergedCauseOf: mergedCauseOf,
        causeMemberOf: causeMemberOf,
        buildAggregates: buildAggregates,
        buildStructureDigest: buildStructureDigest,
        buildDigest: buildDigest,
        DIGEST_CATEGORIES: DIGEST_CATEGORIES,
        sortByFloor: sortByFloor,
        buildSummaryRows: buildSummaryRows,
        buildPartRows: buildPartRows,
        buildCauseRows: buildCauseRows,
        buildOpinion: buildOpinion,
        opinionLine: opinionLine,
        listWidthChecks: listWidthChecks,
        categoryLabel: categoryLabel
    };

    root.BSA = root.BSA || {};
    root.BSA.reportSummary = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
