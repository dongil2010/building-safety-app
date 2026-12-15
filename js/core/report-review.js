/**
 * 한글(상태조사표) 출력 전 규칙 검토(2026-10-20) — 순수 계산 모듈(DOM 없음).
 * 보고서 미리보기 「검토」 단추가 층마다 조사표 행을 넘겨 주면, 이상해 보이는 칸을 목록으로 돌려준다.
 * 고치지는 않는다(사람이 보고 판단). 상태양호·보수완료 같은 양호 행은 원인·균열폭 같은 「빠진 것」 검사에서 뺀다.
 *
 * 행 하나 = { id, floorCode, floorLabel, no, good, location, component, defectType, cause,
 *            widths:[균열폭 글자…], crackLength, itemCount, sizeText }
 * 결과 하나 = { level:'error'|'warn'|'info', rule, floorCode, floorLabel, no, id, msg }
 * 브라우저(window.BsaReportReview)·node(require) 둘 다.
 */
(function (root) {
    'use strict';

    function s(v) { return v == null ? '' : String(v); }
    function trim(v) { return s(v).trim(); }
    function squash(v) { return s(v).replace(/\s+/g, ''); }
    /** "0.3mm" "0.3㎜" "0,3" → 0.3 (숫자가 아니면 NaN) */
    function num(v) {
        var t = trim(v).replace(/mm|㎜|m|ｍ/gi, '').replace(/,/g, '.').trim();
        if (!t) return NaN;
        return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : NaN;
    }
    /** 범위로 적은 값도 받는다(2026-10-20 사용자: 「0.1~0.2」): "0.1~0.2" "0.1～0.2mm" "0.1-0.2" → [0.1, 0.2], 숫자 아니면 null */
    function nums(v) {
        var t = trim(v);
        if (!t) return null;
        var parts = t.split(/\s*[~～∼〜]\s*|(?:(?<=\d)\s*-\s*(?=[\d.]))/);
        var out = parts.map(num);
        return out.length && out.every(Number.isFinite) ? out : null;
    }
    function isCrackType(t) { return /균열/.test(squash(t)); }

    // 균열폭(mm): 이보다 크면 단위(cm·m)나 소수점 실수를 의심
    var CRACK_WIDTH_MAX_MM = 5;
    // 이보다 작으면 m 단위로 적은 것 같다(0.0003 등)
    var CRACK_WIDTH_MIN_MM = 0.01;
    // 균열 길이(m): 이보다 길면 확인
    var CRACK_LENGTH_MAX_M = 30;

    /** 같은 말이 붙어서 두 번: "균열 균열", "기둥기둥", "mm mm", ",," */
    function findRepeat(text) {
        var t = s(text);
        if (!t) return '';
        var toks = t.split(/\s+/).filter(Boolean);
        for (var i = 1; i < toks.length; i++) {
            if (toks[i] === toks[i - 1] && toks[i].length >= 1 && /[가-힣A-Za-z㎜㎡]/.test(toks[i])) return toks[i] + ' ' + toks[i];
        }
        var m = t.match(/([가-힣]{2,})\1/);
        if (m) return m[0];
        m = t.match(/(mm|㎜|㎡|m2|EA|개소)\s*\1/i);
        if (m) return m[0];
        m = t.match(/([,.\/·])\s*\1/);
        if (m) return m[0];
        return '';
    }

    /**
     * 비구조체로 체크된 행이 구조 부재(슬래브·보·기둥·거더·옹벽)의 결함이면 그 부재 이름, 아니면 ''.
     * 원래 비구조체인 것은 뺀다: 기둥-벽체 같은 부재-벽 접합부(사용자 규칙), 미장·뿜칠·내화·단열·도장·텍스·마감·타일·조적.
     * 결함 종류가 「균열, 미장균열」처럼 섞여 있으면 미장 쪽을 빼고도 결함 낱말이 남을 때만 잡는다.
     */
    function structuralMemberOf(r) {
        if (!r || trim(r.category) !== '비구조체') return '';
        var comp = squash(r.component);
        var m = comp.match(/슬래브|기둥|거더|옹벽|보(?=\(|[GB]|-|$|보수|접합)/);
        if (!m) return '';
        if (/벽/.test(comp) && /접합|-|·|와|과/.test(comp)) return '';      // 기둥-벽체·보-벽체 접합부
        if (/미장|뿜칠|내화|단열|도장|텍스|마감|타일|조적|블록|ALC|벽돌|천장/i.test(comp)) return '';
        if (r.good && /미장|뿜칠|내화|단열|도장/.test(squash(r.defectType))) return '';   // 「뿜칠 상태양호」
        var dt = squash(r.defectType).replace(/미장\S*?(?=[,·및]|$)|뿜칠\S*?(?=[,·및]|$)|도장\S*?(?=[,·및]|$)|단열\S*?(?=[,·및]|$)|내화\S*?(?=[,·및]|$)/g, '');
        if (!r.good && !/균열|누수|백태|박락|박리|철근|들뜸|파손|처짐|이격|부식|탈락|파취|변형|재료분리|곰보|녹/.test(dt)) return '';
        return m[0];
    }

    /**
     * 2026-11-08 미장 결함인데 구조체(사용자: 미장 강제를 풀고 검토에서 잡기). 미장은 대부분 비구조체라 다시 보게 한다.
     * 「균열, 미장균열」처럼 미장 아닌 결함이 같이 적혀 있으면 구조체가 맞을 수 있어 잡지 않는다.
     */
    function isPlasterOnlyStructural(r) {
        if (!r || trim(r.category) !== '구조체') return false;
        var t = squash(r.defectType);
        if (!/미장/.test(t)) return false;
        var rest = t.replace(/미장\S*?(?=[,·및]|$)/g, '');
        return !/균열|누수|백태|박락|박리|철근|들뜸|파손|처짐|이격|부식|탈락|파취|변형|재료분리|곰보/.test(rest);
    }

    /**
     * 2026-11-10 조적·블록·ALC·벽돌 벽체인데 구조체(사용자: 검토에서 조적벽체가 구조체로 된 것을 잡기).
     * 통계 탭 「입력 확인」(js/core/defect-lint.js isMasonryName)과 같은 판정 — 보도블록·점자블록·경계석·포장·바닥은 뺀다.
     */
    function isMasonryStructural(r) {
        if (!r || trim(r.category) !== '구조체') return false;
        var comp = squash(r.component);
        return /조적|ALC|블록|블럭|벽돌/i.test(comp) && !/보도|점자|경계|포장|바닥/.test(comp);
    }

    /**
     * 2026-12-04 기둥·보-벽체 접합부(사용자 규칙: 비구조체, 10-31). 보고서 요약 summary-core isMemberWallJoint와 같은 판정에
     * 「보(G)-벽체」처럼 괄호 붙은 보도 받는다.
     */
    function isMemberWallJoint(t) {
        var v = s(t);
        return /(기둥|보)(?:\([^)]*\))?\s*(?:[-–~·/]|와|과)\s*\S*벽/.test(v) ||
            /벽체?\s*(?:[-–~·/]|와|과)\s*(기둥|보)(?![가-힣])/.test(v);
    }
    function isJointStructural(r) {
        if (!r || r.good || trim(r.category) !== '구조체') return false;
        var dt = squash(r.defectType);
        if (!/이격|균열|들뜸|벌어짐|틈/.test(dt)) return false;
        return isMemberWallJoint(r.component) || isMemberWallJoint(r.defectType);
    }

    /**
     * 2026-12-04 중량물 설치(물탱크·냉각탑·공조설비·실외기 …) — 결함이 아니라 하중 기록이다.
     * 사용자 규칙(12-02): 부재 「바닥」, 조사내용 「물탱크 설치」(용량은 괄호), 원인 빈칸. 「난간 미설치」「설치 불량」은 결함이라 뺀다.
     */
    var HEAVY_LOAD_RE = /(?:^|[\s,])(?:물탱크|냉각탑|공조\S*|실외기|중량물|저수조|고가수조|태양광\S*|발전기|변압기|큐비클|설비|장비|기계\S*|에어컨|송풍기|배기팬|환기팬)\s*설치\s*(?:\([^)]*\))?$/;
    function isHeavyLoad(r) {
        var dt = trim(r && r.defectType);
        return !!dt && HEAVY_LOAD_RE.test(dt) && !/미설치|설치\s*(?:불량|미흡|상태)/.test(dt);
    }
    /**
     * 2026-12-16 「~~ 설치」 기록 전체(조경·모빌렉·가시설물·안테나 …, 사용자: 중량물처럼 원인 「-」 인정).
     * 결함 종류가 「조경 설치」이거나, 부재 「실외기 설치」 + 결함 종류 「설치」(비구조체 「설치」 칩이 저장하는 꼴).
     * 「난간 미설치」「부적정 설치」「균열 …」처럼 결함을 적은 글은 뺀다(원인이 있어야 한다).
     */
    function isInstallRecord(r) {
        if (isHeavyLoad(r)) return true;
        var dt = trim(r && r.defectType);
        if (!/설치\s*(?:\([^)]*\))?$/.test(dt)) return false;
        return !/미\s*설치|오\s*설치|잘못|부적|불량|미흡|누락|부족|균열|누수|백태|파손|파취|손상|탈락|박리|박락|들뜸|이격|부식|녹\s*발생|변형|처짐/.test(dt);
    }

    /**
     * 2026-12-04 원인이 결함과 안 맞아 보이는 것 — 사용자 원인 표(feedback-defect-cause-wording)에서 확실한 짝만.
     * 현장 판단으로 다르게 쓸 수 있어 「참고」로만 띄운다. [결함 판정, 원인 판정, 메시지]
     */
    var CAUSE_MISMATCH = [
        [function (r, dt) { return /이격/.test(dt); },
            function (c) { return /건조수축/.test(c) && !/이격|거동|접합/.test(c); },
            '이격인데 원인이 「건조수축」입니다 — 회사 문구는 「이질재료 접합부 거동차이」입니다.'],
        [function (r, dt) { return /누수|백태/.test(dt) && !/균열/.test(dt); },
            function (c) { return /건조수축/.test(c) && !/누수|방수|배관|우수|수분|침투/.test(c); },
            '누수·백태인데 원인이 「건조수축」입니다 — 회사 문구는 「상부 방수층 파손」 등입니다.'],
        [function (r, dt) { return /타일/.test(dt + squash(r.component)); },
            function (c) { return /건조수축/.test(c) && !/타일|시공|이격/.test(c); },
            '타일 결함인데 원인이 「건조수축」입니다 — 회사 문구는 「타일 시공 미흡」입니다.'],
        [function (r, dt) { return /녹|부식/.test(dt) && /철골|강재|철제|철물|강관|H형강|앵글/.test(squash(r.component) + dt); },
            function (c) { return /철근/.test(c); },
            '철골·철물의 녹인데 원인에 「철근」이 있습니다 — 철근 부식이 아닙니다.'],
        [function (r, dt) { return /철근노출/.test(dt); },
            function (c) { return /건조수축/.test(c) && !/피복|부식|시공|공극/.test(c); },
            '철근노출인데 원인이 「건조수축」입니다 — 회사 문구는 「시공 미흡」·「철근 부식 팽창」 등입니다.']
    ];

    function push(out, r, level, rule, msg, extra) {
        var it = { level: level, rule: rule, floorCode: r.floorCode || '', floorLabel: r.floorLabel || r.floorCode || '', no: s(r.no), id: r.id || '', msg: msg };
        if (extra) it.fix = extra;   // 2026-11-08 표기 통일 단추용 { field, from, to, fromCount, toCount }
        out.push(it);
    }

    // 자주 틀리는 표기 [찾을 말, 바꿀 말, 설명] — 2026-10-20 성광교회 검토에서 나온 것
    var TYPOS = [
        [/천정/, '천장', '표준어'],
        [/([가-힣]+)또는/, '$1 또는', '띄어쓰기'],
        [/경과\s+년\s*수/, '경과년수', '붙여 씀'],
        // 2026-12-04 회사 표기(사용자 원인 표 12-02): 노후는 「증대」, 「시공 미흡」은 띄어 씀, 「보수부위」는 「기존 보수부위」
        [/경과년수\s*증가/, '경과년수 증대', '회사 표기'],
        [/시공미흡/, '시공 미흡', '회사 표기'],
        [/(?<!기존\s?)보수\s?부위/, '기존 보수부위', '회사 표기'],
        // 2026-12-10 대영전자 하반기 보고서 검토에서 나온 것(사용자: 보도블럭은 보도블록으로)
        [/보도\s*블럭/, '보도블록', '표준어'],
        [/채결/, '체결', '오타'],
        [/콘크리크/, '콘크리트', '오타'],
        [/지\s+반(교란|침하)/, '지반$1', '붙여 씀'],
        [/(배수구|배수로|맨홀|집수정|기둥|배관|창호|문틀)\s*주의/, '$1 주위', '오타'],
        // 2026-12-14 [I42] 현장 조사표에 자주 섞여 들어오는 외래어 표기
        [/스라브|슬라브/, '슬래브', '표준어'],
        [/파라팻/, '파라펫', '표준어']
    ];
    function hasTypo(v) { return TYPOS.some(function (t) { return t[0].test(s(v)); }); }
    /**
     * 2026-12-13 [T25] 한 칸의 표기 오타를 모두 고친 글자. 예전엔 한 가지만 고친 뒤 남은 오타가 있으면
     * 「바로 고치기」 단추를 아예 숨겼다(「설계또는 시공미흡」·「시공미흡, 경과 년 수 증대」).
     */
    function fixAllTypos(v) {
        var x = s(v);
        for (var round = 0; round < 4; round++) {
            var before = x;
            TYPOS.forEach(function (t) {
                for (var i = 0; i < 8 && t[0].test(x); i++) {
                    var next = x.replace(t[0], t[1]);
                    if (next === x) break;
                    x = next;
                }
            });
            if (x === before) break;
        }
        return x;
    }

    // 2026-12-08 바로 고치기 단추: 칸 전체 글자 vt → fixTo 를 건물 전체에서(결함 종류·원인·부재 칸만)
    var FIX_FIELDS = ['defectType', 'cause', 'component'];
    function cellFix(rows, f, vt, fixTo) {
        if (FIX_FIELDS.indexOf(f[0]) < 0 || !fixTo || fixTo === vt) return null;
        // toCount — 띄어쓰기만 다른 다른 표기 수(「이것으로 통일」이 바꿀 곳)
        return { kind: 'typo', field: f[0], label: f[1], from: vt, to: fixTo,
            fromCount: rows.filter(function (x) { return x && trim(x[f[0]]) === vt; }).length,
            toCount: rows.filter(function (x) { var w = trim(x && x[f[0]]); return w && w !== vt && squash(w) === squash(vt); }).length };
    }

    var TEXT_FIELDS = [['location', '위치'], ['component', '부재'], ['defectType', '결함 종류'], ['cause', '원인'], ['sizeText', '규모']];

    function reviewRows(rows) {
        rows = Array.isArray(rows) ? rows : [];
        var out = [];

        rows.forEach(function (r) {
            if (!r) return;
            var dt = trim(r.defectType);
            var crack = isCrackType(dt);

            // ---- 빈칸 ----
            // 행·열을 설정해 둔 층(gridSet)은 위치를 안 적어도 된다(2026-10-28 사용자)
            var noLoc = !trim(r.location) && !r.gridSet, noComp = !trim(r.component);
            // 위치·부재가 다 비면 마킹만 하고 내용을 안 채운 것 — 칸마다 따로 띄우지 않고 한 줄로(2026-10-20 성광교회 외부 19곳)
            var emptyPin = noLoc && noComp;
            if (!dt) push(out, r, 'error', 'empty-type', '결함 종류가 비어 있습니다.');
            if (emptyPin) push(out, r, 'warn', 'empty-pin', '위치·부재가 비어 있습니다 — 마킹만 하고 내용을 안 채운 것 같습니다.');
            else {
                if (noLoc) push(out, r, 'warn', 'empty-location', '위치가 비어 있습니다.');
                if (noComp) push(out, r, 'warn', 'empty-component', '부재가 비어 있습니다.');
            }
            var heavy = isHeavyLoad(r);
            if (heavy) {
                // 2026-12-04 중량물 설치는 원인 빈칸이 회사 규칙(12-02), 부재는 「바닥」. 2026-12-16 원인 「-」도 정상으로 인정(사용자)
                if (!noComp && squash(r.component) !== '바닥') push(out, r, 'info', 'heavy-load', '중량물 설치는 부재를 「바닥」으로 적습니다(회사 규칙) — 지금 「' + trim(r.component) + '」.');
            }
            // 2026-12-16 다른 「~~ 설치」도 중량물처럼 원인 빈칸·「-」가 정상(부재 「바닥」 안내는 중량물만)
            else if (isInstallRecord(r)) { /* 원인 검사 없음 */ }
            else if (!r.good && dt && !trim(r.cause)) push(out, r, 'error', 'empty-cause', '원인이 비어 있습니다.');
            // 결함인데 원인이 「-」(결함이 아닌 글이거나 원인을 안 적은 것)
            else if (!r.good && dt && /^[-–—]+$/.test(trim(r.cause))) push(out, r, 'error', 'dash-cause', '원인이 「-」입니다 — 결함이면 원인을, 결함이 아니면 결함 종류를 「상태양호」로.');
            // 2026-12-04 원인이 결함과 안 맞아 보임(확실한 짝만, 참고)
            if (!r.good && !heavy && trim(r.cause)) {
                var dtS = squash(dt), cS = squash(r.cause);
                for (var ci = 0; ci < CAUSE_MISMATCH.length; ci++) {
                    if (CAUSE_MISMATCH[ci][0](r, dtS) && CAUSE_MISMATCH[ci][1](cS)) { push(out, r, 'info', 'cause-mismatch', CAUSE_MISMATCH[ci][2] + ' (지금: 「' + trim(r.cause) + '」)'); break; }
                }
            }

            // ---- 균열폭·길이·개수 ----
            var widths = (Array.isArray(r.widths) ? r.widths : []).map(trim).filter(Boolean);
            if (!r.good && crack && !emptyPin && !widths.length && !trim(r.sizeText).replace(/^-$/, '')) push(out, r, 'warn', 'empty-width', '균열인데 균열폭(규모)이 비어 있습니다.');
            // 균열이 아닌 것(이격 등)도 폭을 균열폭 칸에 적는다(2026-10-20 사용자) — 「균열 아닌데 폭」은 안 띄우고,
            // 크기 범위(>5mm·<0.01mm)도 균열만 본다(이격폭 20mm는 정상). 숫자 아님·0 이하는 다 본다.
            // 「이격균열」은 균열이라도 이격이라 큰 폭이 정상 — 너무 크다는 안 띄운다(성광교회 6.0mm)
            var gap = /이격/.test(squash(dt));
            var wName = crack ? '균열폭' : '폭';
            widths.forEach(function (w) {
                var ns = nums(w);   // 0.1~0.2 같은 범위는 양끝을 본다
                if (!ns) { push(out, r, 'error', 'width-nan', wName + ' 「' + w + '」이 숫자가 아닙니다.'); return; }
                var lo = Math.min.apply(null, ns), n = Math.max.apply(null, ns);
                if (lo <= 0) push(out, r, 'error', 'width-range', wName + '이 0 이하입니다(' + w + ').');
                else if (crack && !gap && n > CRACK_WIDTH_MAX_MM) push(out, r, 'warn', 'width-range', '균열폭 ' + w + ' — mm로 보기엔 너무 큽니다(cm·소수점 확인).');
                else if (crack && lo < CRACK_WIDTH_MIN_MM) push(out, r, 'warn', 'width-range', '균열폭 ' + w + ' — mm로 보기엔 너무 작습니다(m로 적었는지 확인).');
            });
            // 개수를 폭 칸에도 적음: 규모 「7EA」인데 폭 7.0(타일 파손·볼트 누락 등) — 한글 규모에 폭 숫자로 같이 나간다
            var eaM = s(r.sizeText).match(/(\d+(?:\.\d+)?)\s*(?:EA|개소|개)(?![A-Za-z가-힣])/i);
            if (eaM && !crack && widths.length === 1) {
                var wn = num(widths[0]);
                if (Number.isFinite(wn) && wn === parseFloat(eaM[1])) push(out, r, 'warn', 'count-in-width', '개수(' + trim(eaM[0]) + ')가 폭 칸에도 들어 있습니다(폭 ' + widths[0] + ') — 폭 칸은 비우세요.');
            }
            // 폭·길이가 바뀐 듯: 균열폭 2mm 이상인데 길이 0.3m 이하
            var lens = String(trim(r.crackLength)).split(/\s*[\/,]\s*/).filter(Boolean);
            if (crack && !gap && widths.length === 1 && lens.length === 1) {
                var wv = nums(widths[0]), lv = nums(lens[0]);
                if (wv && lv && Math.max.apply(null, wv) >= 2 && Math.max.apply(null, lv) <= 0.3) push(out, r, 'info', 'swap', '균열폭 ' + widths[0] + 'mm·길이 ' + lens[0] + 'm — 폭과 길이가 바뀌었는지 확인.');
            }
            String(trim(r.crackLength)).split(/\s*[\/,]\s*/).filter(Boolean).forEach(function (l) {
                var ns = nums(l);
                if (!ns) { push(out, r, 'error', 'length-nan', '균열 길이 「' + l + '」이 숫자가 아닙니다.'); return; }
                var n = Math.max.apply(null, ns);
                if (Math.min.apply(null, ns) <= 0) push(out, r, 'error', 'length-range', '균열 길이가 0 이하입니다(' + l + ').');
                else if (n > CRACK_LENGTH_MAX_M) push(out, r, 'warn', 'length-range', '균열 길이 ' + l + 'm — 너무 깁니다(mm·cm로 적었는지 확인).');
            });
            String(trim(r.itemCount)).split(/\s*[\/,]\s*/).filter(Boolean).forEach(function (c) {
                var n = num(c);
                if (!Number.isFinite(n) || n <= 0 || Math.floor(n) !== n) push(out, r, 'warn', 'count', '개수 「' + c + '」이 1 이상의 정수가 아닙니다.');
            });

            // ---- 같은 말 두 번·띄어쓰기·메모 문구·오타·가운뎃점 ----
            TEXT_FIELDS.forEach(function (f) {
                var v = s(r[f[0]]);
                var rep = findRepeat(v);
                if (rep) push(out, r, 'warn', 'repeat', f[1] + '에 같은 말이 두 번 들어갔습니다: 「' + rep + '」');
                else if (/\S {2,}\S/.test(v)) push(out, r, 'info', 'space', f[1] + '에 띄어쓰기가 두 칸 이상입니다: 「' + v.trim() + '」', cellFix(rows, f, v.trim(), v.trim().replace(/ {2,}/g, ' ')));
                // 현장 메모가 남은 것: 「(추후 기재)」「(확인요)」
                // 「(균열폭 표시)」는 현장에 균열폭을 표시해 둔 결함이라 그대로 쓰는 표기다(2026-10-28 사용자) — 빼고 본다
                var memo = v.match(/\([^()]*(?:표시|기재|입력|작성|확인요|추후)[^()]*\)/);
                if (memo && /^\(\s*균열\s*폭\s*표시\s*\)$/.test(memo[0])) memo = null;
                if (memo) push(out, r, 'warn', 'memo-text', f[1] + '에 메모 문구가 남아 있습니다: 「' + memo[0] + '」');
                TYPOS.forEach(function (t) {
                    var m = v.match(t[0]);
                    if (!m) return;
                    // 2026-12-08 오타·회사 표기도 바로 고치기 단추(「회사 표기로 바꾸기」) — 칸 전체 글자가 같은 결함을 건물 전체에서 바꾼다
                    var vt = v.trim(), fixTo = fixAllTypos(vt).trim();
                    push(out, r, 'info', 'typo', f[1] + ' 「' + m[0] + '」 → 「' + m[0].replace(t[0], t[1]) + '」' + (t[2] ? '(' + t[2] + ')' : '') + '.',
                        hasTypo(fixTo) ? null : cellFix(rows, f, vt, fixTo));
                });
                var dot = v.match(/[․•∙]/);
                if (dot) push(out, r, 'info', 'dot', f[1] + '에 가운뎃점이 「' + dot[0] + '」입니다 — 「·」로 맞추세요.', cellFix(rows, f, v.trim(), v.trim().replace(/[․•∙]/g, '·')));
            });
            // 구조 부재인데 비구조체(2026-11-08 사용자: 해양교육원 슬래브 균열·누수가 보고서 요약 비구조체에 잡힘).
            // 한글 조사표 「비구조부재」 ○와 보고서 요약 분류가 이 체크를 그대로 따른다.
            var structMember = structuralMemberOf(r);
            if (structMember) push(out, r, 'warn', 'struct-member-nonstructural', '구조 부재(' + structMember + ')인데 비구조체로 체크되어 있습니다 — 한글 조사표·보고서 요약에 비구조체로 나갑니다.');
            // 2026-12-04 기둥·보-벽체 접합부 이격·균열이 구조체(사용자 규칙 10-31: 비구조체)
            if (isJointStructural(r)) push(out, r, 'warn', 'joint-structural', '기둥·보-벽체 접합부 결함인데 구조체로 체크되어 있습니다 — 회사 규칙상 비구조체입니다(한글 조사표 「구조부재」 칸에 ○로 나갑니다).');
            if (isMasonryStructural(r)) push(out, r, 'warn', 'masonry-structural', '조적·블록·ALC 벽체(「' + trim(r.component) + '」)인데 구조체로 체크되어 있습니다 — 한글 조사표·보고서 요약에 구조체로 나갑니다. 비구조체로 바꿔 주세요.');
            else if (isPlasterOnlyStructural(r)) push(out, r, 'warn', 'plaster-structural', '미장 결함인데 구조체로 체크되어 있습니다 — 미장은 대부분 비구조체입니다. 맞는지 확인하세요.');
            var comp = trim(r.component);
            // 2026-11-12 부재 이름에 「부재」라고 적힌 것(사용자: 검토에서 잡기) — 기둥·보·벽체 같은 실제 부재 이름으로 바꾸게
            if (/부재/.test(squash(comp))) push(out, r, 'warn', 'component-placeholder', '부재 이름에 「부재」라고 적혀 있습니다: 「' + comp + '」 — 기둥·보·벽체 같은 실제 부재 이름으로 바꾸세요.');
            // 칸 섞임: 부재 칸에 결함 글(「슬래브 콘크리트 파취 및…」「철골보 이음부 상태양호」)
            var cm = comp.match(/상태양호|보수완료|균열|파취|박락|박리|탈락|누수|들뜸|파손|녹\s?발생/);
            if (cm) push(out, r, 'warn', 'mixed-field', '부재 칸에 결함 내용(「' + cm[0] + '」)이 들어 있습니다: 「' + comp + '」 — 결함 종류 칸으로.');
            // 결함 종류 칸에 치수(「높이 부족 H:630mm」)
            var dm = dt.match(/[HhLlWw]\s*[:：=]\s*\d+(?:\.\d+)?\s*(?:mm|cm|m)?|\d+(?:\.\d+)?\s*(?:mm|cm)(?![A-Za-z])/);
            if (dm) push(out, r, 'info', 'mixed-field', '결함 종류에 치수(「' + dm[0] + '」)가 들어 있습니다 — 규모 칸으로.');
        });

        // ---- 같은 층에 똑같은 행(복사 실수) ----
        var seen = {};
        rows.forEach(function (r) {
            // 상태양호·보수완료는 같은 자리·같은 글이 여러 번 나오는 게 정상(2026-10-20 사용자) — 빼고 본다
            if (!r || r.good || !trim(r.location)) return;
            var k = [r.floorCode, squash(r.location), squash(r.component), squash(r.defectType), squash(r.sizeText), (r.widths || []).join('/')].join('|');
            if (seen[k]) push(out, r, 'warn', 'dup-row', seen[k].no + '번과 위치·부재·결함·규모가 모두 같습니다(복사 실수인지 확인).');
            else seen[k] = r;
        });

        // ---- 위치만 다르고 부재·결함·폭·길이가 같은 행(복사 후 위치만 고친 듯, 성광교회 정원 옹벽/썬큰 옹벽) ----
        var seenM = {};
        rows.forEach(function (r) {
            if (!r || r.good || !trim(r.location)) return;
            var ws = (r.widths || []).map(trim).filter(Boolean).join('/'), ln = trim(r.crackLength);
            if (!ws || !ln) return;
            var k = [r.floorCode, squash(r.component), squash(r.defectType), ws, ln].join('|');
            var prev = seenM[k];
            if (prev && squash(prev.location) !== squash(r.location)) push(out, r, 'info', 'same-measure', prev.no + '번(' + trim(prev.location) + ')과 위치만 다르고 부재·결함·폭·길이가 같습니다 — 복사 후 안 고쳤는지 확인.');
            else if (!prev) seenM[k] = r;
        });

        // ---- 2026-12-04 같은 부재·결함인데 원인이 다름(같은 층 종류 안에서) — 적게 쓴 쪽을 알린다 ----
        // 지하·지상·외부는 원인이 갈리는 게 정상(사용자 원인 표)이라 따로 비교하고, 문·창·개구부 쪽은 위치로 원인이 바뀌므로 뺀다.
        var floorClass = function (r) {
            var c = s(r.floorCode), l = s(r.floorLabel);
            if (/^EXT/i.test(c) || /외부/.test(l)) return 'ext';
            if (/^B\d/i.test(c) || /지하/.test(l)) return 'under';
            return 'above';
        };
        var causeGroups = {};
        rows.forEach(function (r) {
            if (!r || r.good || isHeavyLoad(r)) return;
            var c = squash(r.cause), comp = squash(r.component), d = squash(r.defectType);
            if (!c || /^[-–—]+$/.test(c) || !comp || !d) return;
            if (/개구부|응력/.test(c) || /문|창|개구부|인방/.test(comp + d + squash(r.location))) return;
            var k = floorClass(r) + '|' + comp + '|' + d;
            var g = causeGroups[k] = causeGroups[k] || { rows: [], count: {}, text: {} };
            g.rows.push(r);
            g.count[c] = (g.count[c] || 0) + 1;
            if (!g.text[c]) g.text[c] = trim(r.cause);
        });
        Object.keys(causeGroups).forEach(function (k) {
            var g = causeGroups[k], cs = Object.keys(g.count);
            if (cs.length < 2) return;
            cs.sort(function (a, b) { return g.count[b] - g.count[a]; });
            var main = cs[0];
            if (g.count[main] < 2 || g.count[main] === g.count[cs[1]]) return;   // 어느 쪽이 맞는지 모를 때는 안 띄움
            var idsOf = function (x) { return Array.isArray(x.memberIds) && x.memberIds.length ? x.memberIds : (x.id ? [x.id] : []); };
            g.rows.forEach(function (r) {
                var c = squash(r.cause);
                if (c === main) return;
                // 「이것으로 통일」 — 같은 묶음(부재·결함)에서 원인이 이것과 다른 결함들
                var others = g.rows.filter(function (x) { return squash(x.cause) !== c; });
                var otherIds = [];
                others.forEach(function (x) { otherIds = otherIds.concat(idsOf(x)); });
                // 2026-12-08 원인은 곳마다 다를 수 있어 이 결함 하나만 바꾸는 단추(kind: 'row')
                push(out, r, 'info', 'cause-mixed', '같은 「' + trim(r.component) + ' ' + trim(r.defectType) + '」인데 원인이 다릅니다: 「' + trim(r.cause) + '」 — 다른 ' + g.count[main] + '곳은 「' + g.text[main] + '」.',
                    r.id ? { kind: 'row', field: 'cause', label: '원인', from: trim(r.cause), to: g.text[main], ids: idsOf(r), otherIds: otherIds, fromCount: 1, toCount: others.length } : null);
            });
        });

        // ---- 높이 단위 섞임: H:800mm / H:80cm ----
        var hUnits = {};
        rows.forEach(function (r) {
            if (!r) return;
            var m = (s(r.sizeText) + ' ' + s(r.defectType)).match(/[Hh]\s*[:：=]\s*\d+(?:\.\d+)?\s*(mm|cm|m)(?![A-Za-z])/);
            if (m) (hUnits[m[1].toLowerCase()] = hUnits[m[1].toLowerCase()] || []).push(r);
        });
        var hu = Object.keys(hUnits).sort(function (a, b) { return hUnits[b].length - hUnits[a].length; });
        hu.slice(1).forEach(function (u) {
            hUnits[u].forEach(function (r) { push(out, r, 'info', 'unit-mix', '높이 단위를 「' + u + '」로 썼습니다 — 다른 곳은 「' + hu[0] + '」(' + hUnits[hu[0]].length + '곳).'); });
        });

        // ---- 표기 통일: 띄어쓰기만 다른 같은 말(철근노출 / 철근 노출) — 건물 전체에서 적게 쓴 쪽을 알린다 ----
        [['defectType', '결함 종류'], ['cause', '원인'], ['component', '부재'], ['location', '위치']].forEach(function (f) {
            var groups = {};
            rows.forEach(function (r) {
                var v = trim(r && r[f[0]]);
                if (!v) return;
                var k = squash(v);
                (groups[k] = groups[k] || {})[v] = ((groups[k] || {})[v] || 0) + 1;
            });
            Object.keys(groups).forEach(function (k) {
                var g = groups[k], vars = Object.keys(g);
                if (vars.length < 2) return;
                vars.sort(function (a, b) { return g[b] - g[a]; });
                // 2026-12-04 회사 표기에 어긋나는 쪽(「시공미흡」)이 더 많아도 그쪽으로 맞추라고 권하지 않는다
                var good = vars.filter(function (v) { return !hasTypo(v); });
                var main = good.length ? good[0] : vars[0];
                rows.forEach(function (r) {
                    var v = trim(r && r[f[0]]);
                    // 2026-11-08 위치는 한글 칸 글자(행·열 포함)라 결함 값과 달라 바로 고치기 단추를 달지 않는다
                    if (v && v !== main && squash(v) === k) push(out, r, 'info', 'variant', f[1] + ' 「' + v + '」 — 다른 곳은 「' + main + '」(' + g[main] + '곳)로 썼습니다.',
                        f[0] === 'location' ? null : { field: f[0], label: f[1], from: v, to: main, fromCount: g[v], toCount: vars.reduce(function (a, x) { return x === v ? a : a + g[x]; }, 0) });
                });
            });
        });

        // ---- 단위 표기 섞임(규모 칸): ㎡와 m2, ㎜와 mm ----
        [[/㎡/, /m2|m\^2/i, '㎡', 'm2'], [/㎜/, /mm/i, '㎜', 'mm']].forEach(function (u) {
            var a = rows.filter(function (r) { return r && u[0].test(s(r.sizeText)); });
            var b = rows.filter(function (r) { return r && u[1].test(s(r.sizeText)); });
            if (!a.length || !b.length) return;
            var minor = a.length < b.length ? a : b, label = a.length < b.length ? u[2] : u[3], other = a.length < b.length ? u[3] : u[2];
            minor.forEach(function (r) { push(out, r, 'info', 'unit-mix', '규모 단위를 「' + label + '」로 썼습니다 — 다른 곳은 「' + other + '」.'); });
        });

        var order = { error: 0, warn: 1, info: 2 };
        return out.sort(function (x, y) { return (order[x.level] - order[y.level]); });
    }

    var api = { reviewRows: reviewRows, fixAllTypos: fixAllTypos, findRepeat: findRepeat, num: num, nums: nums, isMemberWallJoint: isMemberWallJoint, isHeavyLoad: isHeavyLoad, isInstallRecord: isInstallRecord, CRACK_WIDTH_MAX_MM: CRACK_WIDTH_MAX_MM, CRACK_LENGTH_MAX_M: CRACK_LENGTH_MAX_M };
    root.BsaReportReview = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
