/* 탭: 통계 — 층별·전체·층묶음 결함 종류 집계 + 강도·탄산화·내화피복·기울기·부동침하·부재처짐 */
(function (root) {
    'use strict';

    root.BSA = root.BSA || { tabs: {}, shared: {} };

    // 등급 계산식은 app.js와 같은 것을 쓴다. 두 벌로 두면 화면마다 등급이 달라져도 모른다.
    var ndtGrade = (root.BSA && root.BSA.ndtGrade)
        || (typeof require === 'function' ? require('../core/ndt-grade.js') : null);

    /** "1F"·"지상5층"·"5층"처럼 표기가 달라도 같은 지상층으로 본다 —
     * 층묶음 평균이 표기 차이로 쪼개지면 지상1층 4개 + 지상5층 4개가 8개로 합쳐지지 않는다 */
    function parseGroundFloorNumber(floorCode) {
        var fi = root.BSA && root.BSA.floorIdentity;
        if (fi && typeof fi.parseGroundNumber === 'function') {
            var n = fi.parseGroundNumber(floorCode);
            if (n != null) return n;
        }
        var raw = String(floorCode || '').trim();
        var m = raw.toUpperCase().match(/^([0-9]{1,2})\s*F$/);
        if (m) return parseInt(m[1], 10);
        m = raw.match(/^지상\s*([0-9]{1,2})\s*층?$/);
        if (m) return parseInt(m[1], 10);
        m = raw.match(/^([0-9]{1,2})\s*층$/);
        if (m) return parseInt(m[1], 10);
        return null;
    }

    function classifyFloorGroup(floorCode) {
        var c = String(floorCode || '').toUpperCase().trim();
        var raw = String(floorCode || '');
        if (/^B\s*\d+\s*F?$/i.test(c) || raw.indexOf('지하') >= 0) {
            return { key: 'basement', label: '지하층', sort: 100 };
        }
        if (c === 'ROOF' || raw.indexOf('옥상') >= 0) {
            return { key: 'roof', label: '옥상층', sort: 9000 };
        }
        if (c === 'PH' || c === 'PH_ROOF' || raw.indexOf('옥탑') >= 0) {
            return { key: 'penthouse', label: '옥탑층', sort: 9100 };
        }
        if (c.indexOf('EXT') === 0 || raw.indexOf('외부') >= 0 || raw.indexOf('부대') >= 0) {
            return { key: 'external', label: '부대·외부', sort: 9200 };
        }
        var ground = parseGroundFloorNumber(raw);
        if (ground != null) {
            return { key: 'ground', label: '지상층', sort: 1000 + ground, sub: ground + 'F' };
        }
        return { key: 'other', label: '기타', sort: 8000 };
    }

    function getCoarseFloorGroup(floorCode) {
        var info = classifyFloorGroup(floorCode);
        if (info.key === 'ground') return { key: 'ground_all', label: '지상층', sort: 2000 };
        if (info.key === 'basement') return { key: 'basement_all', label: '지하층', sort: 100 };
        if (info.key === 'roof' || info.key === 'penthouse') return { key: 'roof_all', label: '옥상·옥탑', sort: 9000 };
        if (info.key === 'external') return { key: 'external_all', label: '부대·외부', sort: 9100 };
        return { key: 'other_all', label: '기타', sort: 8000 };
    }

    function toNum(v) {
        if (typeof v === 'number' && isFinite(v)) return v;
        if (v == null || v === '') return null;
        var n = parseFloat(v);
        return isFinite(n) ? n : null;
    }

    function cloneGrades(src) {
        return {
            a: (src && src.a) || 0,
            b: (src && src.b) || 0,
            a_or_b: (src && src.a_or_b) || 0,
            c: (src && src.c) || 0,
            d: (src && src.d) || 0,
            e: (src && src.e) || 0,
            unknown: (src && src.unknown) || 0
        };
    }

    function emptyStrengthSummary() {
        return {
            count: 0,
            min: null,
            max: null,
            avg: null,
            sum: 0,
            ratioCount: 0,
            ratioMin: null,
            ratioMax: null,
            ratioAvg: null,
            ratioSum: 0,
            grades: cloneGrades(null)
        };
    }

    function emptyCarbSummary() {
        return {
            count: 0,
            depthMin: null,
            depthMax: null,
            depthAvg: null,
            depthSum: 0,
            // 피복두께(D) 자체와, 탄산화깊이가 그 몇 배인지(0.75D 같은 표기의 근거)
            coverCount: 0,
            coverMin: null,
            coverMax: null,
            coverAvg: null,
            coverSum: 0,
            ratioCount: 0,
            ratioMin: null,
            ratioMax: null,
            ratioAvg: null,
            ratioSum: 0,
            remainCount: 0,
            remainMin: null,
            remainMax: null,
            remainAvg: null,
            remainSum: 0,
            lifeCount: 0,
            lifeMin: null,
            lifeMax: null,
            lifeAvg: null,
            lifeSum: 0,
            depleted: 0,
            remainLow: 0,
            lifeOver: 0,
            lifeShort: 0
        };
    }

    function emptyFireproofSummary() {
        return {
            count: 0,
            min: null,
            max: null,
            avg: null,
            sum: 0,
            readingCount: 0,
            // Cf(%) = 측정두께 ÷ 설계기준두께 × 100. 설계치를 안 적은 부재는 빠진다.
            cfCount: 0,
            cfMin: null,
            cfMax: null,
            cfAvg: null,
            cfSum: 0
        };
    }

    /**
     * 기울기·부동침하·부재처짐 집계.
     * 이 셋은 "얼마였나"보다 **등급이 몇 개소냐**가 보고서에 들어간다.
     */
    function emptyGradeSpotSummary() {
        return {
            count: 0,
            pending: 0, // 레벨 미입력 등으로 등급이 안 나온 구역
            grades: { a: 0, b: 0, a_or_b: 0, c: 0, d: 0, e: 0 },
            invMin: null, // 1/N 의 N — 작을수록 기울기가 크다(나쁘다)
            invMax: null,
            // 변위량·처짐량. 항목은 mm로, 구역은 cm로 저장돼 있어 **여기서는 mm로 통일**한다.
            deltaCount: 0,
            deltaMin: null,
            deltaMax: null,
            deltaAvg: null,
            deltaSum: 0
        };
    }

    /**
     * 부재실측(단면 규격) 집계 — s = 측정 단면적 ÷ 설계 단면적 × 100 의 범위·평균과 등급별 개소.
     * 등급 기준은 ndt-grade.js sectionRatioGrade 하나(부재실측 입력창과 같은 식).
     */
    function emptyMeasureSummary() {
        return {
            count: 0,
            pending: 0, // 설계치는 적었는데 실측치가 없어 s를 못 구한 부재
            grades: { a: 0, b: 0, a_or_b: 0, c: 0, d: 0, e: 0 },
            ratioCount: 0,
            ratioMin: null,
            ratioMax: null,
            ratioAvg: null,
            ratioSum: 0
        };
    }

    function looksLikeMeasure(item) {
        return !!item && item.category === '실측';
    }

    /** 설계치를 하나라도 적었는지 — 적었는데 s가 없으면 "미산출"로 센다 */
    function hasMeasureDesign(item) {
        return ['designWidth', 'designDepth', 'designWeb', 'designFlange', 'designWebWidth', 'designFlangeWidth']
            .some(function (k) { return toNum(item && item[k]) != null; });
    }

    function addMeasureSpot(out, item) {
        var ratio = toNum(item && item.sectionRatio);
        if (ratio == null) {
            if (hasMeasureDesign(item)) out.pending += 1;
            return out;
        }
        var g = ndtGrade && typeof ndtGrade.sectionRatioGrade === 'function' ? ndtGrade.sectionRatioGrade(ratio) : null;
        var letter = g ? g.code : normalizeGrade(item.sectionGrade);
        out.count += 1;
        if (letter) out.grades[letter] = (out.grades[letter] || 0) + 1;
        out.ratioCount += 1;
        out.ratioSum += ratio;
        out.ratioMin = minOf(out.ratioMin, ratio);
        out.ratioMax = maxOf(out.ratioMax, ratio);
        out.ratioAvg = out.ratioSum / out.ratioCount;
        return out;
    }

    function mergeMeasureSummary(a, b) {
        a = a || emptyMeasureSummary();
        b = b || emptyMeasureSummary();
        var grades = cloneGrades(a.grades);
        var bg = cloneGrades(b.grades);
        Object.keys(grades).forEach(function (k) { grades[k] += bg[k] || 0; });
        delete grades.unknown;
        var ratioCount = (a.ratioCount || 0) + (b.ratioCount || 0);
        var ratioSum = (a.ratioSum || 0) + (b.ratioSum || 0);
        return {
            count: a.count + b.count,
            pending: (a.pending || 0) + (b.pending || 0),
            grades: grades,
            ratioCount: ratioCount,
            ratioMin: minOf(a.ratioMin, b.ratioMin),
            ratioMax: maxOf(a.ratioMax, b.ratioMax),
            ratioSum: ratioSum,
            ratioAvg: ratioCount ? ratioSum / ratioCount : null
        };
    }

    /** "s=92.1~101.3%" */
    function formatSectionRatioRange(summary) {
        if (!summary || !summary.ratioCount || summary.ratioMin == null) return '-';
        var lo = Number(summary.ratioMin).toFixed(1);
        var hi = Number(summary.ratioMax).toFixed(1);
        return 's=' + (lo === hi ? lo : lo + '~' + hi) + '%';
    }

    function formatMeasureHeadline(label, summary) {
        if (!summary || (!summary.count && !summary.pending)) return '';
        var parts = [String(label || '') + eunNeun(label) + ' 부재실측 ' + summary.count + '개소'];
        var range = formatSectionRatioRange(summary);
        if (range !== '-') {
            parts.push(range);
            if (summary.ratioCount > 1) parts.push('평균 ' + Number(summary.ratioAvg).toFixed(1) + '%');
        }
        parts.push(formatGradeSpotCounts(summary));
        return parts.join(' ');
    }

    /** "1/250" → 250. 형식이 다르면 null. */
    function parseRatioInv(tiltRatio) {
        var m = String(tiltRatio == null ? '' : tiltRatio).match(/^1\s*\/\s*(\d+(?:\.\d+)?)$/);
        return m ? Number(m[1]) : null;
    }

    function gradeLetterOf(grade) {
        if (ndtGrade && typeof ndtGrade.gradeLetter === 'function') return ndtGrade.gradeLetter(grade);
        return normalizeGrade(grade);
    }

    /**
     * 등급도 비(比)도 없는 항목은 아직 잰 게 아니므로 아예 세지 않는다.
     * 비는 나왔는데 등급을 못 읽으면 "미산출"로 남긴다 — 그건 빠뜨리면 안 되는 측정이다.
     */
    function addGradeSpot(out, grade, tiltRatio, deltaMm) {
        var letter = gradeLetterOf(grade);
        if (!letter) {
            if (parseRatioInv(tiltRatio) != null) out.pending += 1;
            return out;
        }
        out.count += 1;
        out.grades[letter] = (out.grades[letter] || 0) + 1;
        var inv = parseRatioInv(tiltRatio);
        if (inv != null) {
            out.invMin = minOf(out.invMin, inv);
            out.invMax = maxOf(out.invMax, inv);
        }
        var d = toNum(deltaMm);
        if (d != null) {
            d = Math.abs(d);
            out.deltaCount += 1;
            out.deltaSum += d;
            out.deltaMin = minOf(out.deltaMin, d);
            out.deltaMax = maxOf(out.deltaMax, d);
            out.deltaAvg = out.deltaSum / out.deltaCount;
        }
        return out;
    }

    function mergeGradeSpotSummary(a, b) {
        a = a || emptyGradeSpotSummary();
        b = b || emptyGradeSpotSummary();
        var grades = cloneGrades(a.grades);
        var bg = cloneGrades(b.grades);
        Object.keys(grades).forEach(function (k) { grades[k] += bg[k] || 0; });
        var deltaCount = (a.deltaCount || 0) + (b.deltaCount || 0);
        var deltaSum = (a.deltaSum || 0) + (b.deltaSum || 0);
        return {
            count: a.count + b.count,
            pending: (a.pending || 0) + (b.pending || 0),
            grades: grades,
            invMin: minOf(a.invMin, b.invMin),
            invMax: maxOf(a.invMax, b.invMax),
            deltaCount: deltaCount,
            deltaMin: minOf(a.deltaMin, b.deltaMin),
            deltaMax: maxOf(a.deltaMax, b.deltaMax),
            deltaSum: deltaSum,
            deltaAvg: deltaCount ? deltaSum / deltaCount : null
        };
    }

    function minOf(a, b) {
        if (a == null) return b;
        if (b == null) return a;
        return a < b ? a : b;
    }

    function maxOf(a, b) {
        if (a == null) return b;
        if (b == null) return a;
        return a > b ? a : b;
    }

    function normalizeGrade(g) {
        var s = String(g == null ? '' : g).trim();
        if (s === 'a/b') return 'a_or_b';
        if (s === 'a_or_b' || s === 'a' || s === 'b' || s === 'c' || s === 'd' || s === 'e') return s;
        return '';
    }

    /** 위치 슬롯별 최종강도가 있으면 슬롯마다 한 건, 없으면 항목 strengthFinal 한 건 */
    function collectStrengthSamples(item) {
        var samples = [];
        var slots = Array.isArray(item && item.strengthSlots) ? item.strengthSlots : [];
        slots.forEach(function (slot) {
            if (!slot) return;
            var final = toNum(slot.finalStrength);
            if (final == null) return;
            samples.push({
                final: final,
                ratio: toNum(slot.ratio),
                grade: normalizeGrade(slot.grade)
            });
        });
        if (samples.length) return samples;
        var top = toNum(item && item.strengthFinal);
        if (top == null) return [];
        return [{
            final: top,
            ratio: toNum(item.strengthRatio),
            grade: normalizeGrade(item.strengthGrade)
        }];
    }

    function collectCarbSample(item) {
        var depth = toNum(item && item.carbDepth);
        if (depth == null) return null;
        var cover = toNum(item && item.carbCover);
        var remain = toNum(item && item.carbRemainMm);
        if (remain == null && cover != null) remain = cover - depth;
        return {
            depth: depth,
            cover: cover,
            remainMm: remain,
            remainingLifeYears: toNum(item && item.carbRemainingLifeYears)
        };
    }

    /** 측정불가 부위는 빼고, 한 부재의 플랜지+웨브 실측값(최대 6개소)을 모은다 */
    function collectFireproofReadings(item) {
        var out = [];
        function addPart(part) {
            if (!part || part.unavailable) return;
            var arr = Array.isArray(part.readings) ? part.readings : [];
            arr.forEach(function (v) {
                var n = toNum(v);
                if (n != null) out.push(n);
            });
        }
        addPart(item && item.fpFlange);
        addPart(item && item.fpWeb);
        return out;
    }

    /** 한 부재 평균: 플랜지/웨브 나눠 평균하지 않고 유효 개소 전체를 한 번 평균 */
    function fireproofMemberAvg(item) {
        var readings = collectFireproofReadings(item);
        if (readings.length) {
            var sum = 0;
            readings.forEach(function (n) { sum += n; });
            return sum / readings.length;
        }
        var stored = toNum(item && item.fpAvg);
        if (stored != null) return stored;
        var partAvgs = [];
        [item && item.fpFlange, item && item.fpWeb].forEach(function (part) {
            if (!part || part.unavailable) return;
            var a = toNum(part.avg);
            if (a != null) partAvgs.push(a);
        });
        if (!partAvgs.length) return null;
        var partSum = 0;
        partAvgs.forEach(function (n) { partSum += n; });
        return partSum / partAvgs.length;
    }

    function collectFireproofSample(item) {
        var avg = fireproofMemberAvg(item);
        if (avg == null) return null;
        var readings = collectFireproofReadings(item);
        // 설계치는 "THK 25 에스코트 뿜칠"처럼 자유 텍스트라 거기서 두께만 뽑는다
        var design = ndtGrade ? ndtGrade.parseFireproofDesignThickness(item && item.fireproofDesign) : null;
        var cf = (ndtGrade && design != null) ? ndtGrade.fireproofCf(avg, design) : null;
        return { avg: avg, readingCount: readings.length || 0, design: design, cf: cf };
    }

    function looksLikeStrength(item) {
        if (!item) return false;
        if (item.category === '강도') return true;
        if (item.category) return false;
        return collectStrengthSamples(item).length > 0;
    }

    function looksLikeCarb(item) {
        if (!item) return false;
        if (item.category === '탄산화') return true;
        if (item.category) return false;
        return collectCarbSample(item) != null;
    }

    /**
     * 기울기·부재변위 항목은 저장할 때 tiltRatio·grade를 같이 써 둔다(app.js 저장 경로).
     * 그래서 통계에서는 다시 계산하지 않고 저장된 값을 읽는다.
     */
    function looksLikeTilt(item) {
        return !!item && item.category === '기울기';
    }

    function looksLikeMemberDispItem(item) {
        return !!item && item.category === '부재변위';
    }

    /** 기울기·부재변위 항목의 실측 변위량(mm). "1.2mm"처럼 단위가 붙어 있을 수 있다. */
    function parseMeasuredDelta(item) {
        var raw = item && item.avgValue;
        if (raw == null || raw === '') return null;
        var digits = String(raw).replace(/[^0-9.-]/g, '');
        return toNum(digits);
    }

    function looksLikeFireproof(item) {
        if (!item) return false;
        if (item.category === '내화피복') return true;
        if (item.category) return false;
        return fireproofMemberAvg(item) != null;
    }

    function summarizeStrengthSamples(samples) {
        var out = emptyStrengthSummary();
        (samples || []).forEach(function (s) {
            if (!s || s.final == null) return;
            out.count += 1;
            out.sum += s.final;
            out.min = minOf(out.min, s.final);
            out.max = maxOf(out.max, s.final);
            if (s.ratio != null) {
                out.ratioCount += 1;
                out.ratioSum += s.ratio;
                out.ratioMin = minOf(out.ratioMin, s.ratio);
                out.ratioMax = maxOf(out.ratioMax, s.ratio);
            }
            var g = s.grade || '';
            if (g && Object.prototype.hasOwnProperty.call(out.grades, g)) out.grades[g] += 1;
            else out.grades.unknown += 1;
        });
        if (out.count) out.avg = out.sum / out.count;
        if (out.ratioCount) out.ratioAvg = out.ratioSum / out.ratioCount;
        return out;
    }

    function summarizeCarbSamples(samples) {
        var out = emptyCarbSummary();
        (samples || []).forEach(function (s) {
            if (!s || s.depth == null) return;
            out.count += 1;
            out.depthSum += s.depth;
            out.depthMin = minOf(out.depthMin, s.depth);
            out.depthMax = maxOf(out.depthMax, s.depth);
            if (s.cover != null && s.cover > 0) {
                out.coverCount += 1;
                out.coverSum += s.cover;
                out.coverMin = minOf(out.coverMin, s.cover);
                out.coverMax = maxOf(out.coverMax, s.cover);
                var ratio = s.depth / s.cover;
                out.ratioCount += 1;
                out.ratioSum += ratio;
                out.ratioMin = minOf(out.ratioMin, ratio);
                out.ratioMax = maxOf(out.ratioMax, ratio);
            }
            if (s.remainMm != null) {
                out.remainCount += 1;
                out.remainSum += s.remainMm;
                out.remainMin = minOf(out.remainMin, s.remainMm);
                out.remainMax = maxOf(out.remainMax, s.remainMm);
                if (s.remainMm <= 0) out.depleted += 1;
                else if (s.remainMm < 10) out.remainLow += 1;
            }
            if (s.remainingLifeYears != null) {
                out.lifeCount += 1;
                out.lifeSum += s.remainingLifeYears;
                out.lifeMin = minOf(out.lifeMin, s.remainingLifeYears);
                out.lifeMax = maxOf(out.lifeMax, s.remainingLifeYears);
                if (s.remainingLifeYears < 0) out.lifeOver += 1;
                else if (s.remainingLifeYears < 10) out.lifeShort += 1;
            }
        });
        if (out.count) out.depthAvg = out.depthSum / out.count;
        if (out.coverCount) out.coverAvg = out.coverSum / out.coverCount;
        if (out.ratioCount) out.ratioAvg = out.ratioSum / out.ratioCount;
        if (out.remainCount) out.remainAvg = out.remainSum / out.remainCount;
        if (out.lifeCount) out.lifeAvg = out.lifeSum / out.lifeCount;
        return out;
    }

    function summarizeFireproofSamples(samples) {
        var out = emptyFireproofSummary();
        (samples || []).forEach(function (s) {
            if (!s || s.avg == null) return;
            out.count += 1;
            out.sum += s.avg;
            out.min = minOf(out.min, s.avg);
            out.max = maxOf(out.max, s.avg);
            out.readingCount += s.readingCount || 0;
            if (s.cf != null) {
                out.cfCount += 1;
                out.cfSum += s.cf;
                out.cfMin = minOf(out.cfMin, s.cf);
                out.cfMax = maxOf(out.cfMax, s.cf);
            }
        });
        if (out.count) out.avg = out.sum / out.count;
        if (out.cfCount) out.cfAvg = out.cfSum / out.cfCount;
        return out;
    }

    function mergeStrengthSummary(a, b) {
        a = a || emptyStrengthSummary();
        b = b || emptyStrengthSummary();
        var grades = cloneGrades(a.grades);
        var bg = cloneGrades(b.grades);
        Object.keys(grades).forEach(function (k) { grades[k] += bg[k] || 0; });
        var count = a.count + b.count;
        var ratioCount = a.ratioCount + b.ratioCount;
        return {
            count: count,
            min: minOf(a.min, b.min),
            max: maxOf(a.max, b.max),
            sum: a.sum + b.sum,
            avg: count ? (a.sum + b.sum) / count : null,
            ratioCount: ratioCount,
            ratioMin: minOf(a.ratioMin, b.ratioMin),
            ratioMax: maxOf(a.ratioMax, b.ratioMax),
            ratioSum: a.ratioSum + b.ratioSum,
            ratioAvg: ratioCount ? (a.ratioSum + b.ratioSum) / ratioCount : null,
            grades: grades
        };
    }

    function mergeCarbSummary(a, b) {
        a = a || emptyCarbSummary();
        b = b || emptyCarbSummary();
        var count = a.count + b.count;
        var remainCount = a.remainCount + b.remainCount;
        var lifeCount = a.lifeCount + b.lifeCount;
        var coverCount = (a.coverCount || 0) + (b.coverCount || 0);
        var ratioCount = (a.ratioCount || 0) + (b.ratioCount || 0);
        var coverSum = (a.coverSum || 0) + (b.coverSum || 0);
        var ratioSum = (a.ratioSum || 0) + (b.ratioSum || 0);
        return {
            count: count,
            depthMin: minOf(a.depthMin, b.depthMin),
            depthMax: maxOf(a.depthMax, b.depthMax),
            depthSum: a.depthSum + b.depthSum,
            depthAvg: count ? (a.depthSum + b.depthSum) / count : null,
            coverCount: coverCount,
            coverMin: minOf(a.coverMin, b.coverMin),
            coverMax: maxOf(a.coverMax, b.coverMax),
            coverSum: coverSum,
            coverAvg: coverCount ? coverSum / coverCount : null,
            ratioCount: ratioCount,
            ratioMin: minOf(a.ratioMin, b.ratioMin),
            ratioMax: maxOf(a.ratioMax, b.ratioMax),
            ratioSum: ratioSum,
            ratioAvg: ratioCount ? ratioSum / ratioCount : null,
            remainCount: remainCount,
            remainMin: minOf(a.remainMin, b.remainMin),
            remainMax: maxOf(a.remainMax, b.remainMax),
            remainSum: a.remainSum + b.remainSum,
            remainAvg: remainCount ? (a.remainSum + b.remainSum) / remainCount : null,
            lifeCount: lifeCount,
            lifeMin: minOf(a.lifeMin, b.lifeMin),
            lifeMax: maxOf(a.lifeMax, b.lifeMax),
            lifeSum: a.lifeSum + b.lifeSum,
            lifeAvg: lifeCount ? (a.lifeSum + b.lifeSum) / lifeCount : null,
            depleted: a.depleted + b.depleted,
            remainLow: a.remainLow + b.remainLow,
            lifeOver: a.lifeOver + b.lifeOver,
            lifeShort: a.lifeShort + b.lifeShort
        };
    }

    function mergeFireproofSummary(a, b) {
        a = a || emptyFireproofSummary();
        b = b || emptyFireproofSummary();
        var count = a.count + b.count;
        var cfCount = (a.cfCount || 0) + (b.cfCount || 0);
        var cfSum = (a.cfSum || 0) + (b.cfSum || 0);
        return {
            count: count,
            min: minOf(a.min, b.min),
            max: maxOf(a.max, b.max),
            sum: a.sum + b.sum,
            avg: count ? (a.sum + b.sum) / count : null,
            readingCount: (a.readingCount || 0) + (b.readingCount || 0),
            cfCount: cfCount,
            cfMin: minOf(a.cfMin, b.cfMin),
            cfMax: maxOf(a.cfMax, b.cfMax),
            cfSum: cfSum,
            cfAvg: cfCount ? cfSum / cfCount : null
        };
    }

    function formatFixed(n, digits) {
        if (n == null || !isFinite(n)) return '-';
        return Number(n).toFixed(digits);
    }

    function formatRange(min, max, digits) {
        if (min == null) return '-';
        if (max == null || min === max) return formatFixed(min, digits);
        return formatFixed(min, digits) + '~' + formatFixed(max, digits);
    }

    /** "5~10 평균 7.5" — 값이 하나면 범위만, 여러 개면 범위와 평균을 같이 쓴다 */
    function formatRangeWithAvg(min, max, avg, digits, suffix) {
        suffix = suffix || '';
        if (min == null && avg == null) return '';
        if (min == null) return '평균 ' + formatFixed(avg, digits) + suffix;
        var range = formatRange(min, max, digits) + suffix;
        if (max == null || min === max) return range;
        if (avg == null || !isFinite(avg)) return range;
        return range + ' 평균 ' + formatFixed(avg, digits) + suffix;
    }

    function eunNeun(label) {
        var s = String(label || '');
        if (!s) return '은';
        var last = s.charCodeAt(s.length - 1);
        if (last >= 0xAC00 && last <= 0xD7A3) {
            return ((last - 0xAC00) % 28) ? '은' : '는';
        }
        return '은';
    }

    function formatStrengthHeadline(label, summary, avgWord) {
        if (!summary || !summary.count) return '';
        var word = avgWord || '층별 평균';
        var parts = [
            String(label || '') + eunNeun(label) + ' 강도가 ' + formatRange(summary.min, summary.max, 1),
            word + ' ' + formatFixed(summary.avg, 1)
        ];
        if (summary.ratioCount) {
            parts.push('측정강도/설계강도 평균 ' + Math.round(summary.ratioAvg) + '%');
        }
        return parts.join(' ');
    }

    function formatCarbHeadline(label, summary, avgWord) {
        if (!summary || !summary.count) return '';
        var word = avgWord || '층별 평균';
        var parts = [
            String(label || '') + eunNeun(label) + ' 탄산화깊이 ' + formatRange(summary.depthMin, summary.depthMax, 1),
            word + ' ' + formatFixed(summary.depthAvg, 1)
        ];
        var ratioText = formatCoverRatioRange(summary);
        if (ratioText) parts.push('(' + ratioText + ')');
        if (summary.coverCount) {
            parts.push('피복두께 ' + formatMmRange(summary.coverMin, summary.coverMax, 2));
        }
        if (summary.remainCount) {
            parts.push('잔여피복 ' + formatRangeWithAvg(summary.remainMin, summary.remainMax, summary.remainAvg, 2));
        }
        if (summary.lifeCount) {
            parts.push('잔존수명 ' + formatRangeWithAvg(summary.lifeMin, summary.lifeMax, summary.lifeAvg, 0, '년'));
        }
        return parts.join(' ');
    }

    function formatFireproofHeadline(label, summary, avgWord) {
        if (!summary || !summary.count) return '';
        var word = avgWord || '층별 평균';
        var text = String(label || '') + eunNeun(label) + ' 내화피복두께 '
            + formatMmRange(summary.min, summary.max, 2) + ' '
            + word + ' ' + formatFixed(summary.avg, 2);
        if (summary.cfCount) text += ' ' + formatCfRange(summary);
        return text;
    }

    /**
     * 등급별 개수. **0건인 등급도 찍는다** — 보고서에서 "c등급이 0개소"인 것과
     * "c등급을 아예 안 셌다"는 뜻이 다른데, 빼버리면 구분이 안 된다.
     * a/b는 강도에만 있는 애매등급이라 값이 있을 때만 끼워 넣는다.
     */
    function formatGradeSpotHeadline(label, kindLabel, summary, deltaLabel) {
        if (!summary || (!summary.count && !summary.pending)) return '';
        var parts = [String(label || '') + eunNeun(label) + ' ' + kindLabel + ' ' + summary.count + '개소'];
        var delta = formatDeltaRange(summary);
        if (delta !== '-') parts.push((deltaLabel || '변위량') + ' ' + delta);
        var range = formatTiltRatioRange(summary);
        if (range !== '-') parts.push(range);
        parts.push(formatGradeSpotCounts(summary));
        return parts.join(' ');
    }

    var GRADE_ORDER = ['a', 'b', 'a_or_b', 'c', 'd', 'e'];

    function gradeLabelOf(key) {
        return key === 'a_or_b' ? 'a/b' : key;
    }

    /**
     * 등급별 개수. **나온 등급만 적는다** — d·e가 0개소면 자리를 차지할 이유가 없고,
     * 빼야 실제로 나온 등급이 눈에 들어온다(2026-09-23 사용자 확정).
     */
    function formatGradeCounts(grades, unit) {
        grades = grades || {};
        var suffix = unit || '';
        var parts = [];
        GRADE_ORDER.forEach(function (key) {
            var n = grades[key] || 0;
            if (!n) return;
            parts.push(gradeLabelOf(key) + ' ' + n + suffix);
        });
        return parts.join(' · ') || '-';
    }

    /** 기울기·처짐용: "a등급 3개소 · c등급 1개소" — 0개소인 등급은 뺀다 */
    function formatGradeSpotCounts(summary) {
        if (!summary) return '-';
        var grades = summary.grades || {};
        var parts = [];
        GRADE_ORDER.forEach(function (k) {
            var n = grades[k] || 0;
            if (!n) return;
            parts.push(gradeLabelOf(k) + '등급 ' + n + '개소');
        });
        if (summary.pending) parts.push('미산출 ' + summary.pending + '개소');
        return parts.join(' · ') || '-';
    }

    /** "1/210~1/980" — N이 작을수록 나쁜 쪽이라 나쁜 것부터 적는다 */
    function formatTiltRatioRange(summary) {
        if (!summary || summary.invMin == null) return '-';
        if (summary.invMin === summary.invMax) return '1/' + Math.round(summary.invMin);
        return '1/' + Math.round(summary.invMin) + '~1/' + Math.round(summary.invMax);
    }

    /** "15.11mm~34.54mm" — 단위를 붙여야 현장에서 cm과 헷갈리지 않는다 */
    function formatMmRange(min, max, digits) {
        if (min == null) return '-';
        var d = digits == null ? 2 : digits;
        var lo = Number(min).toFixed(d);
        var hi = Number(max).toFixed(d);
        return lo === hi ? lo + 'mm' : lo + 'mm~' + hi + 'mm';
    }

    /** "Cf=68.5~91.5" */
    function formatCfRange(summary) {
        if (!summary || !summary.cfCount || summary.cfMin == null) return '-';
        var lo = Number(summary.cfMin).toFixed(1);
        var hi = Number(summary.cfMax).toFixed(1);
        return 'Cf=' + (lo === hi ? lo : lo + '~' + hi);
    }

    /** 변위량·처짐량 범위(mm) */
    function formatDeltaRange(summary) {
        if (!summary || !summary.deltaCount || summary.deltaMin == null) return '-';
        return formatMmRange(summary.deltaMin, summary.deltaMax, 2);
    }

    /** 탄산화깊이가 피복두께의 몇 배인지 — "0.31D~0.45D" */
    function formatCoverRatioRange(summary) {
        if (!summary || !summary.ratioCount || summary.ratioMin == null) return '';
        var lo = Number(summary.ratioMin).toFixed(2);
        var hi = Number(summary.ratioMax).toFixed(2);
        return lo === hi ? lo + 'D' : lo + 'D~' + hi + 'D';
    }

    function formatCarbCaution(summary) {
        if (!summary || !summary.count) return '-';
        var parts = [];
        if (summary.depleted) parts.push('피복소진 ' + summary.depleted);
        if (summary.remainLow) parts.push('잔여<10mm ' + summary.remainLow);
        if (summary.lifeOver) parts.push('수명초과 ' + summary.lifeOver);
        if (summary.lifeShort) parts.push('수명10년↓ ' + summary.lifeShort);
        return parts.join(' · ') || '이상 없음';
    }

    function buildNdtStatsPayload(ndtData, opts) {
        opts = opts || {};
        var buildingId = opts.buildingId || '';
        var prefix = buildingId + '_';
        var getFloorLabel = typeof opts.getFloorLabel === 'function'
            ? opts.getFloorLabel
            : function (code) { return code; };
        var floorCodes = (opts.floorCodes || []).slice();
        Object.keys(ndtData || {}).forEach(function (key) {
            if (key.indexOf(prefix) !== 0) return;
            var code = key.slice(prefix.length);
            if (code && floorCodes.indexOf(code) < 0) floorCodes.push(code);
        });

        // 강도는 저장값이 아니라 지금 계산식으로 다시 계산한다(2026-09-22 엑셀 방식으로 계산식 변경)
        var refreshStrength = (typeof window !== 'undefined' && typeof window.refreshStrengthItemResults === 'function')
            ? window.refreshStrengthItemResults
            : null;
        // 2026-12-14 [B60] 탄산화도 지금 준공일로 다시 계산(결과표·엑셀·한글과 같은 값)
        var refreshCarb = (typeof window !== 'undefined' && typeof window.refreshCarbItemResults === 'function')
            ? window.refreshCarbItemResults
            : null;
        var statsBldg = ((refreshStrength || refreshCarb) && window.state && Array.isArray(window.state.buildings))
            ? (window.state.buildings.find(function (b) { return b && b.id === buildingId; }) || null)
            : null;

        // 부동침하·부재처짐 구역. 층 코드가 구역에만 있는 경우도 있어 층 목록에 먼저 합친다.
        var dispGroups = opts.displacementGroups
            || (typeof window !== 'undefined' && window.state && window.state.ndtDisplacementGroups)
            || {};
        Object.keys(dispGroups).forEach(function (key) {
            if (key.indexOf(prefix) !== 0) return;
            var code = key.slice(prefix.length);
            if (code && floorCodes.indexOf(code) < 0) floorCodes.push(code);
        });
        var calcGroupDisp = (ndtGrade && typeof ndtGrade.calcGroupDisplacement === 'function')
            ? ndtGrade.calcGroupDisplacement
            : function () { return { incomplete: true }; };

        var floorRows = [];
        floorCodes.forEach(function (floorCode) {
            var items = (ndtData && ndtData[prefix + floorCode]) || [];
            if (!Array.isArray(items)) items = [];
            if (refreshStrength) {
                items = items.map(function (item) { return refreshStrength(item, statsBldg); });
            }
            if (refreshCarb) {
                items = items.map(function (item) { return refreshCarb(item, statsBldg); });
            }
            var strengthSamples = [];
            var carbSamples = [];
            var fireproofSamples = [];
            var measure = emptyMeasureSummary();
            var tilt = emptyGradeSpotSummary();
            var memberDisp = emptyGradeSpotSummary();
            var settlement = emptyGradeSpotSummary();
            items.forEach(function (item) {
                if (!item) return;
                if (looksLikeMeasure(item)) addMeasureSpot(measure, item);
                if (looksLikeStrength(item)) {
                    collectStrengthSamples(item).forEach(function (s) { strengthSamples.push(s); });
                }
                if (looksLikeCarb(item)) {
                    var carb = collectCarbSample(item);
                    if (carb) carbSamples.push(carb);
                }
                if (looksLikeFireproof(item)) {
                    var fp = collectFireproofSample(item);
                    if (fp) fireproofSamples.push(fp);
                }
                // 항목의 avgValue는 "1.2" 같은 문자열이고 단위는 mm다
                if (looksLikeTilt(item)) addGradeSpot(tilt, item.grade, item.tiltRatio, parseMeasuredDelta(item));
                if (looksLikeMemberDispItem(item)) addGradeSpot(memberDisp, item.grade, item.tiltRatio, parseMeasuredDelta(item));
            });

            // 부동침하·부재처짐은 구역(그룹)으로도 잰다. 등급이 저장돼 있지 않아 지금 계산한다.
            (dispGroups[prefix + floorCode] || []).forEach(function (group) {
                if (!group) return;
                var calc = calcGroupDisp(group);
                var bucket = group.category === '부재변위' ? memberDisp : settlement;
                if (!calc || calc.incomplete) bucket.pending += 1;
                // 구역 레벨 단위는 구역마다 다르다(새 구역 mm, 옛 구역 cm). absDeltaMm은 mm로 환산한 값이라
                // 항목(mm)과 단위가 섞이지 않는다
                else addGradeSpot(bucket, calc.grade, calc.tiltRatio, (calc.absDeltaMm != null) ? calc.absDeltaMm : calc.absDelta * 10);
            });

            var strength = summarizeStrengthSamples(strengthSamples);
            var carbonation = summarizeCarbSamples(carbSamples);
            var fireproof = summarizeFireproofSamples(fireproofSamples);
            var hasSpot = tilt.count || tilt.pending || memberDisp.count || memberDisp.pending
                || settlement.count || settlement.pending || measure.count || measure.pending;
            if (!strength.count && !carbonation.count && !fireproof.count && !hasSpot) return;
            floorRows.push({
                floorCode: floorCode,
                floorLabel: getFloorLabel(floorCode),
                coarseGroup: getCoarseFloorGroup(floorCode),
                measure: measure,
                strength: strength,
                carbonation: carbonation,
                fireproof: fireproof,
                tilt: tilt,
                memberDisp: memberDisp,
                settlement: settlement
            });
        });

        var groupMap = {};
        floorRows.forEach(function (fr) {
            var g = fr.coarseGroup;
            if (!groupMap[g.key]) {
                groupMap[g.key] = {
                    key: g.key,
                    label: g.label,
                    floorLabel: g.label,
                    sort: g.sort,
                    floors: [],
                    measure: emptyMeasureSummary(),
                    strength: emptyStrengthSummary(),
                    carbonation: emptyCarbSummary(),
                    fireproof: emptyFireproofSummary(),
                    tilt: emptyGradeSpotSummary(),
                    memberDisp: emptyGradeSpotSummary(),
                    settlement: emptyGradeSpotSummary()
                };
            }
            var bucket = groupMap[g.key];
            bucket.floors.push(fr.floorLabel);
            bucket.measure = mergeMeasureSummary(bucket.measure, fr.measure);
            bucket.strength = mergeStrengthSummary(bucket.strength, fr.strength);
            bucket.carbonation = mergeCarbSummary(bucket.carbonation, fr.carbonation);
            bucket.fireproof = mergeFireproofSummary(bucket.fireproof, fr.fireproof);
            bucket.tilt = mergeGradeSpotSummary(bucket.tilt, fr.tilt);
            bucket.memberDisp = mergeGradeSpotSummary(bucket.memberDisp, fr.memberDisp);
            bucket.settlement = mergeGradeSpotSummary(bucket.settlement, fr.settlement);
        });
        var groupRows = Object.keys(groupMap).map(function (k) { return groupMap[k]; });
        groupRows.sort(function (a, b) { return a.sort - b.sort; });

        var overall = {
            key: 'overall',
            label: '전체',
            floorLabel: '전체',
            floors: floorRows.map(function (fr) { return fr.floorLabel; }),
            measure: emptyMeasureSummary(),
            strength: emptyStrengthSummary(),
            carbonation: emptyCarbSummary(),
            fireproof: emptyFireproofSummary(),
            tilt: emptyGradeSpotSummary(),
            memberDisp: emptyGradeSpotSummary(),
            settlement: emptyGradeSpotSummary()
        };
        floorRows.forEach(function (fr) {
            overall.measure = mergeMeasureSummary(overall.measure, fr.measure);
            overall.strength = mergeStrengthSummary(overall.strength, fr.strength);
            overall.carbonation = mergeCarbSummary(overall.carbonation, fr.carbonation);
            overall.fireproof = mergeFireproofSummary(overall.fireproof, fr.fireproof);
            overall.tilt = mergeGradeSpotSummary(overall.tilt, fr.tilt);
            overall.memberDisp = mergeGradeSpotSummary(overall.memberDisp, fr.memberDisp);
            overall.settlement = mergeGradeSpotSummary(overall.settlement, fr.settlement);
        });

        return {
            floorRows: floorRows,
            groupRows: groupRows,
            overall: overall,
            currentFloor: opts.currentFloor || ''
        };
    }

    // 통계 대분류 — 상태조사(결함)와 비파괴조사를 섞어 보면 표가 길어져 현장에서 못 읽는다.
    var STATS_CATEGORIES = [
        { key: 'defect', label: '상태조사' },
        { key: 'ndt', label: '비파괴조사' },
        // 2026-11-03 보고서 평가용 층별·부재별 결함 현황표(균열폭 구간 + 박리·박락·누수·철근노출)
        { key: 'eval', label: '평가' }
    ];

    function normalizeStatsCategory(key) {
        return key === 'ndt' || key === 'eval' ? key : 'defect';
    }

    function getStatsSectionVisibility(category) {
        var cat = normalizeStatsCategory(category);
        var isNdt = cat === 'ndt';
        var isDefect = cat === 'defect';
        return {
            summaryCards: isDefect,
            componentCrack: isDefect,
            defectMatrix: isDefect,
            // 평가 표도 결함 데이터라 상태양호 제외·금회차만·개구부 제외 필터를 같이 쓴다
            defectFilters: !isNdt,
            viewChips: isDefect,
            evalTable: cat === 'eval',
            ndtMeasure: isNdt,
            ndtStrength: isNdt,
            ndtCarb: isNdt,
            ndtFireproof: isNdt,
            ndtTilt: isNdt,
            ndtSettlement: isNdt,
            ndtMemberDisp: isNdt
        };
    }

    var NDT_KINDS = ['measure', 'strength', 'carbonation', 'fireproof', 'tilt', 'memberDisp', 'settlement'];

    /** 미산출(레벨 미입력) 구역만 있는 층도 표에 남긴다 — 빼면 "잰 적 없음"과 구별이 안 된다 */
    function hasNdtValue(summary) {
        if (!summary) return false;
        return !!(summary.count || summary.pending);
    }

    /** 비파괴 한 페이지: 층 행 + 전체 행. 층묶음은 안 넣는다 */
    function ndtCombinedRows(payload, kind) {
        payload = payload || {};
        var field = NDT_KINDS.indexOf(kind) >= 0 ? kind : 'strength';
        var floors = (payload.floorRows || []).filter(function (row) {
            return hasNdtValue(row[field]);
        });
        var overall = payload.overall && hasNdtValue(payload.overall[field])
            ? payload.overall
            : null;
        return { floors: floors, overall: overall };
    }

    var api = {
        STATS_CATEGORIES: STATS_CATEGORIES,
        normalizeStatsCategory: normalizeStatsCategory,
        getStatsSectionVisibility: getStatsSectionVisibility,
        ndtCombinedRows: ndtCombinedRows,
        classifyFloorGroup: classifyFloorGroup,
        getCoarseFloorGroup: getCoarseFloorGroup,
        toNum: toNum,
        collectStrengthSamples: collectStrengthSamples,
        collectCarbSample: collectCarbSample,
        collectFireproofReadings: collectFireproofReadings,
        collectFireproofSample: collectFireproofSample,
        fireproofMemberAvg: fireproofMemberAvg,
        summarizeStrengthSamples: summarizeStrengthSamples,
        summarizeCarbSamples: summarizeCarbSamples,
        summarizeFireproofSamples: summarizeFireproofSamples,
        emptyGradeSpotSummary: emptyGradeSpotSummary,
        addGradeSpot: addGradeSpot,
        emptyMeasureSummary: emptyMeasureSummary,
        addMeasureSpot: addMeasureSpot,
        mergeMeasureSummary: mergeMeasureSummary,
        formatSectionRatioRange: formatSectionRatioRange,
        formatMeasureHeadline: formatMeasureHeadline,
        mergeGradeSpotSummary: mergeGradeSpotSummary,
        parseRatioInv: parseRatioInv,
        parseMeasuredDelta: parseMeasuredDelta,
        formatMmRange: formatMmRange,
        formatCfRange: formatCfRange,
        formatDeltaRange: formatDeltaRange,
        formatGradeSpotCounts: formatGradeSpotCounts,
        formatGradeSpotHeadline: formatGradeSpotHeadline,
        formatTiltRatioRange: formatTiltRatioRange,
        formatCoverRatioRange: formatCoverRatioRange,
        mergeStrengthSummary: mergeStrengthSummary,
        mergeCarbSummary: mergeCarbSummary,
        mergeFireproofSummary: mergeFireproofSummary,
        buildNdtStatsPayload: buildNdtStatsPayload,
        formatFixed: formatFixed,
        formatRange: formatRange,
        formatRangeWithAvg: formatRangeWithAvg,
        formatStrengthHeadline: formatStrengthHeadline,
        formatCarbHeadline: formatCarbHeadline,
        formatFireproofHeadline: formatFireproofHeadline,
        formatGradeCounts: formatGradeCounts,
        formatCarbCaution: formatCarbCaution,
        emptyStrengthSummary: emptyStrengthSummary,
        emptyCarbSummary: emptyCarbSummary,
        emptyFireproofSummary: emptyFireproofSummary
    };

    root.BSA.ndtStats = api;
    /** 팝업을 칸 아래(모자라면 위)에 두고 화면 안으로 밀어 넣는다 */
    function placeBinPopup(rect, pw, ph, vw, vh) {
        var m = 6;
        var left = rect.left + rect.width / 2 - pw / 2;
        left = Math.max(m, Math.min(left, vw - pw - m));
        var top = rect.bottom + m;
        if (top + ph > vh - m) top = rect.top - ph - m;
        if (top < m) top = Math.max(m, Math.min(vh - ph - m, rect.bottom + m));
        return { left: Math.round(left), top: Math.round(top) };
    }
    api.placeBinPopup = placeBinPopup;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);

(function () {
    if (typeof document === 'undefined') return;

    var statsView = 'floor';
    var statsCategory = 'defect';
    var statsBound = false;
    var selectedComponentGroup = null;
    /** 부재별 표에서 볼 것: 'crack'(최대 균열폭) | 'bins'(균열폭에 따른 분류) | 'kinds'(결함 종류별 건수) */
    var selectedComponentMode = 'crack';
    var ndtStats = (window.BSA && window.BSA.ndtStats) || {};
    var placeBinPopup = ndtStats.placeBinPopup || function (r) { return { left: r.left, top: r.bottom }; };

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function parseDefectTypeList(raw) {
        return String(raw == null ? '' : raw)
            .split(/[,，]+/)
            .map(function (s) { return s.trim(); })
            .filter(Boolean);
    }

    // 경사균열/수직균열/수평균열/망상균열/U자형균열은 통계에서 "균열"로 통합 집계
    var CRACK_KIND_SET = { '수직균열': true, '수평균열': true, '경사균열': true, '망상균열': true, 'U자형균열': true };
    function normalizeTypeLabel(t) {
        return CRACK_KIND_SET[t] ? '균열' : t;
    }

    var COMPONENT_GROUP_ORDER = [
        { key: 'column', label: '기둥', sort: 1 },
        // 2026-09-28 부재 명칭 변경: 큰보→보(G), 작은보→보(B), '상부' 접두어 삭제 → 예전 '상부 보'·그냥 '보'는 G/B 미지정
        { key: 'bigBeam', label: '보(G)', sort: 2 },
        { key: 'smallBeam', label: '보(B)', sort: 3 },
        { key: 'upperBeam', label: '보(G/B 미지정)', sort: 4 },
        { key: 'slab', label: '슬래브', sort: 5 },
        { key: 'rcWall', label: 'RC벽체', sort: 6 },
        { key: 'masonryWall', label: '조적벽체', sort: 7 },
        { key: 'other', label: '기타 부재', sort: 99 }
    ];
    /** 2026-10-31 슬래브·벽체를 마감재로 체크한 결함은 부재 균열이 아니라 마감재 균열이다 — 슬래브·벽체 칸과 균열 통계에서 뺀다 */
    function isFinishingSlabOrWall(component, category) {
        return category === '마감재' && /슬래브|벽체/.test(String(component || '').replace(/\s+/g, ''));
    }
    /**
     * 2026-11-03 기둥·보·슬래브·RC벽체인데 구분이 구조체가 아니면(비구조체·마감재) 부재 균열이 아니다 — 기둥 미장, 기둥-벽체 이격 등.
     * 그 부재 칸과 균열 통계에서 빼고 기타 부재로 센다. 구분 미기재는 구조체로 본다. 조적벽체·벽체 접합부는 원래 비구조체라 그대로.
     */
    function isNonStructuralMember(component, category) {
        if (isFinishingSlabOrWall(component, category)) return true;
        if ((category || '구조체') === '구조체') return false;
        return /^(column|bigBeam|smallBeam|upperBeam|slab|rcWall)$/.test(classifyMemberGroup(component, '구조체'));
    }
    function classifyComponentGroup(component, category) {
        return isNonStructuralMember(component, category) ? 'other' : classifyMemberGroup(component, category);
    }
    function classifyMemberGroup(component, category) {
        var key = String(component || '').replace(/\s+/g, '');
        if (!key) return 'other';
        // 2026-10-08: ALC·블록(블럭)·벽돌 벽체도 조적벽체로 묶는다. 바닥에 까는 블록(보도·점자·경계)은 벽체가 아니다.
        var isMasonry = /조적|ALC|블록|블럭|벽돌/i.test(key) && !/보도|점자|경계|포장|바닥/.test(key);
        if (key.indexOf('접합') >= 0) {
            // 골조와 벽체가 만나는 접합부(기둥-벽체, 보-벽체 접합부 이격 등)는 채움벽 쪽 결함이라 조적벽체로 센다.
            // RC벽체·내력벽·옹벽 접합부와 골조끼리의 접합부(기둥-보)는 그대로 기타 부재.
            var wallJoint = key.indexOf('벽체') >= 0 && !/RC벽체|내력벽|옹벽|전단벽/i.test(key);
            return isMasonry || wallJoint ? 'masonryWall' : 'other';
        }
        if (isMasonry) return 'masonryWall';
        // 철골보(G)/(B)는 예전 철골거더·철골빔처럼 기타 부재로 둔다
        var isSteel = key.indexOf('철골') >= 0;
        if (key.indexOf('큰보') >= 0 || (!isSteel && key.indexOf('보(G)') >= 0)) return 'bigBeam';
        if (key.indexOf('작은보') >= 0 || (!isSteel && key.indexOf('보(B)') >= 0)) return 'smallBeam';
        if (key.indexOf('상부보') >= 0 || /^(?:RC|SRC)?보$/.test(key)) return 'upperBeam';
        if (key.indexOf('슬래브') >= 0) return 'slab';
        // 2026-09-22: 'RC벽체'/'내력벽'은 항상 RC벽체로, 그냥 '벽체'는 카테고리가 구조체(미기재 포함)일 때만 RC벽체로 집계
        if (key === 'RC벽체' || key === '내력벽') return 'rcWall';
        if (key === '벽체' && (category || '구조체') === '구조체') return 'rcWall';
        // 2026-10-08: 이름에 '벽체'가 들어가고 구조체로 체크된 것(천장 상부 벽체, 내림벽체, 콘크리트 벽체 등)도 RC벽체.
        // 조적·ALC·블록과 벽체 접합부는 위에서 이미 조적벽체로 빠졌고, 벽체에 붙은 마감(타일·미장 등)은 벽체가 아니다.
        if (key.indexOf('벽체') >= 0 && (category || '구조체') === '구조체' && !/타일|마감|미장|도장|석재|몰탈|모르타르/.test(key)) return 'rcWall';
        if (key.indexOf('기둥') >= 0) return 'column';
        return 'other';
    }

    /** 균열폭/길이 자유텍스트 한 조각에서 "폭"에 해당하는 숫자만 뽑는다.
     * 지원 표기: "Cw:0.4"(폭 라벨), "0.4mm"(단위 명시), "1.0/4.5"(폭/길이, 앞이 폭) */
    function extractWidthFromSegment(seg) {
        if (!seg) return null;
        var cwMatch = seg.match(/cw\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
        if (cwMatch) return parseFloat(cwMatch[1]);
        var mmMatch = seg.match(/(\d+(?:\.\d+)?)\s*(?:mm|㎜)/i);
        if (mmMatch) return parseFloat(mmMatch[1]);
        var slashMatch = seg.match(/^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/);
        if (slashMatch) return parseFloat(slashMatch[1]);
        var bareMatch = seg.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
        if (bareMatch) return parseFloat(bareMatch[1]);
        return null;
    }

    /** 균열폭 값 추출. crackWidth("0.15 / 0.20"처럼 여러 측정점의 폭을 슬래시로 이어붙인 값)가
     * 있으면 그대로 쓰고, 비어 있으면 균열폭/길이 분리 입력 이전 구버전 데이터(자유텍스트 size:
     * "Cw:0.4", "0.4mm", "1.0/4.5"(앞이 폭·뒤가 길이) 등)에서 폭만 뽑아본다. */
    /**
     * 2026-10-08: 부재별 표에 균열폭 말고도 결함 종류별 건수를 싣는다(면적·크기는 세지 않고 건수만).
     *   leak  — 누수, 누수흔적, 백태
     *   spall — 콘크리트 박리, 박락, 들뜸, 층분리 (철골 뿜칠·내화피복이 떨어진 것은 콘크리트 결함이 아니라 뺀다)
     *   rebar — 철근노출
     * 한 결함이 여러 종류에 걸칠 수 있다("균열 및 백태", "박락 및 철근노출").
     */
    var DEFECT_KIND_COLUMNS = [
        { key: 'leak', label: '누수·백태' },
        { key: 'spall', label: '박리·박락·들뜸' },
        { key: 'rebar', label: '철근노출' }
    ];
    function classifyDefectKinds(d) {
        var type = String(d && d.defectType != null ? d.defectType : '').replace(/\s+/g, '');
        var comp = String(d && d.component != null ? d.component : '').replace(/\s+/g, '');
        var coating = /뿜칠|내화/.test(type + comp);
        return {
            leak: /누수|백태/.test(type),
            spall: !coating && /박리|박락|들뜸|층분리/.test(type),
            rebar: /철근노출/.test(type)
        };
    }

    /**
     * 2026-11-03 「평가」 표: 보고서 양식(층 × 기둥·벽·큰보·작은보·슬래브)에 맞춘 열.
     * 박리와 박락을 따로 센다(부재별 표의 「박리·박락·들뜸」과 다름). 들뜸·층분리는 박락 쪽(사용자, 2026-11-03).
     * 벽은 RC벽체만 — 조적벽체는 비구조체라 뺀다. 보(G/B 미지정)는 그런 결함이 있는 층에만 줄을 더한다.
     */
    var EVAL_MEMBERS = [
        { key: 'column', label: '기둥' },
        { key: 'rcWall', label: '벽' },
        { key: 'bigBeam', label: '큰보' },
        { key: 'smallBeam', label: '작은보' },
        { key: 'slab', label: '슬래브' },
        { key: 'upperBeam', label: '보(G/B 미지정)', optional: true }
    ];
    var EVAL_COLUMNS = [
        { key: 'lt02', label: '0.2mm 미만' },
        { key: 'lt03', label: '0.3mm 미만' },
        { key: 'lt05', label: '0.5mm 미만' },
        { key: 'ge05', label: '0.5mm 이상' },
        { key: 'peel', label: '콘크리트 박리' },
        { key: 'fall', label: '콘크리트 박락' },
        // 2026-11-04 누수를 셋으로(사용자): 누수중 = 누수여부 켬(isLeak)·「누수중」, 누수흔적 = 그 밖의 누수, 백태 따로
        { key: 'leakTrace', label: '누수흔적' },
        { key: 'efflo', label: '백태' },
        { key: 'leakNow', label: '누수중' },
        { key: 'rebar', label: '철근노출' }
    ];
    /**
     * 2026-11-04 부재 옆 괄호 = 구조 부재 탭(js/core/struct-members.js)에서 그린 층의 부재 개수.
     * 기둥=기둥, 큰보=거더, 작은보=빔, 벽=벽(옛 자료), 슬래브=거더·빔으로 사방이 막힌 칸 수(그리지 않아도 됨).
     * 구조 부재를 안 그린 층은 null(괄호 빈칸). 슬래브 세기는 격자 칠하기라 부재 목록이 그대로면 다시 안 센다.
     */
    var structCountCache = {};
    function structMemberTotals(floorKey) {
        var api = window.BSA && window.BSA.structMembers;
        if (!api || !window.state) return null;
        var list = api.listFor(window.state, floorKey).filter(function (d) { return d.type !== api.GRID_TYPE; });
        if (!list.length) return null;
        var sig = list.map(function (d) { return d.id + ':' + d.updatedAt; }).join('|');
        var hit = structCountCache[floorKey];
        if (hit && hit.sig === sig) return hit.totals;
        var c = api.countsByType(list);
        var slabs = typeof api.countSlabPanels === 'function' ? api.countSlabPanels(list) : 0;
        var totals = { column: c['기둥'] || 0, bigBeam: c['거더'] || 0, smallBeam: c['빔'] || 0, slab: slabs || c['슬래브'] || 0 };
        // 벽은 구조 부재 탭에서 지금 못 그린다 — 그린 게 없으면 0 대신 빈 괄호
        if (c['벽']) totals.rcWall = c['벽'];
        structCountCache[floorKey] = { sig: sig, totals: totals };
        return totals;
    }

    /**
     * 2026-11-04 평가 표에서 결함이 들어갈 부재 줄. 보통은 그 결함의 부재 하나(compGroup).
     * 접합부(「보(G)-슬래브 접합부」, 「RC벽체-슬래브 접합부」, 「기둥-보 접합부」…)는 맞닿은 부재마다 한 번씩(사용자) —
     * 이름을 「-·/,~」로 나눠 조각마다 부재를 찾는다. 같은 부재 두 번(보-보)은 한 번만.
     * 조적·ALC·블록이나 그냥 「벽체」(채움벽)가 낀 접합부(기둥-벽체 이격 등)는 채움벽 결함이라 어느 줄에도 안 넣는다.
     */
    var EVAL_GROUP_KEYS = ['column', 'rcWall', 'bigBeam', 'smallBeam', 'slab', 'upperBeam'];
    function evalGroupsFor(component, compGroup) {
        var key = String(component || '').replace(/\s+/g, '');
        if (key.indexOf('접합') < 0) return [compGroup];
        var out = [], infill = false;
        key.replace(/접합부?/g, '').split(/[-‐–—·/,~]/).forEach(function (p) {
            if (!p) return;
            if (/조적|ALC|블록|블럭|벽돌/i.test(p) || (p.indexOf('벽') >= 0 && !/RC벽|내력벽|옹벽|전단벽/i.test(p))) { infill = true; return; }
            var g = classifyMemberGroup(p, '구조체');
            if (EVAL_GROUP_KEYS.indexOf(g) >= 0 && out.indexOf(g) < 0) out.push(g);
        });
        return infill ? [] : out;
    }
    /**
     * 균열 줄(사용자 2026-11-04): 기둥-보 접합부는 보 줄만(보(G/B 미지정)는 큰보로), 보(G)-보(B) 접합부는 큰보(거더) 줄만.
     * 그 밖에는 evalGroupsFor 그대로(보(G)-슬래브 균열 = 큰보 + 슬래브).
     */
    function evalCrackGroupsFor(groups) {
        var out = groups;
        var beam = out.filter(function (g) { return g === 'bigBeam' || g === 'smallBeam' || g === 'upperBeam'; });
        if (out.indexOf('column') >= 0 && beam.length) {
            out = out.filter(function (g) { return g !== 'column'; }).map(function (g) { return g === 'upperBeam' ? 'bigBeam' : g; })
                .filter(function (g, i, a) { return a.indexOf(g) === i; });
        }
        if (out.indexOf('bigBeam') >= 0 && out.indexOf('smallBeam') >= 0) out = out.filter(function (g) { return g !== 'smallBeam'; });
        return out;
    }

    function classifyEvalKinds(d) {
        var type = String(d && d.defectType != null ? d.defectType : '').replace(/\s+/g, '');
        var comp = String(d && d.component != null ? d.component : '').replace(/\s+/g, '');
        var coating = /뿜칠|내화/.test(type + comp);
        return {
            peel: !coating && /박리/.test(type),
            fall: !coating && /박락|들뜸|층분리/.test(type),
            // 누수·백태는 한 결함이 한 칸만(사용자 2026-11-04): 누수중(누수여부 켬·「누수중·누수中」)이 무조건 이기고,
            // 아니면 백태가 있으면 백태(「누수흔적 및 백태」·「누수, 백태」), 둘 다 아니면 누수흔적
            leakNow: !!(d && d.isLeak) || /누수(중|中)/.test(type),
            leakTrace: !(d && d.isLeak) && !/누수(중|中)/.test(type) && !/백태/.test(type) && /누수/.test(type),
            efflo: !(d && d.isLeak) && !/누수(중|中)/.test(type) && /백태/.test(type),
            rebar: /철근노출/.test(type)
        };
    }

    /**
     * 2026-10-08: 균열·이격 결함을 균열폭으로 나눈 구간. 결함 한 건은 그 결함의 가장 큰 폭으로 한 구간에만 든다.
     * 폭을 적지 않았거나 면적으로만 적은 균열(망상균열 등)은 'none'.
     */
    var CRACK_WIDTH_BINS = [
        { key: 'lt02', label: '0.2mm 미만' },
        { key: 'lt03', label: '0.2 ~ 0.3mm 미만' },
        { key: 'lt05', label: '0.3 ~ 0.5mm 미만' },
        { key: 'ge05', label: '0.5mm 이상' },
        { key: 'none', label: '폭 없음' }
    ];
    function classifyCrackWidthBin(widths) {
        var list = (widths || []).filter(function (w) { return typeof w === 'number' && !isNaN(w); });
        if (!list.length) return 'none';
        var max = Math.max.apply(null, list);
        if (max < 0.2) return 'lt02';
        if (max < 0.3) return 'lt03';
        if (max < 0.5) return 'lt05';
        return 'ge05';
    }

    /** 규모 글자 한 조각이 면적(가로×세로)인가: "2.0x2.0", "2.0*2.0", "2.0×2.0" */
    function isAreaSizeSegment(seg) {
        return /\d\s*[x×*]\s*\d/i.test(String(seg || ''));
    }

    /**
     * 규모 글자 조각 수와 측정 행 수가 다를 때(손으로 고친 규모): 이 측정 행의 폭·길이 숫자로 된 면적 조각이 있는가.
     * 예전엔 규모 글자 전체에 x가 하나라도 있으면 모든 행을 면적으로 봐서 진짜 폭 행까지 빠질 수 있었다.
     */
    function measureMatchesAreaSegment(m, sizeSegs) {
        var w = parseFloat(String((m && m.width) || '').replace(/^\s*Cw\s*[:=]\s*/i, ''));
        var l = parseFloat(String((m && m.length) || ''));
        if (isNaN(w)) return false;
        return (sizeSegs || []).some(function (seg) {
            if (!isAreaSizeSegment(seg)) return false;
            var mm = String(seg).match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
            if (!mm) return false;
            return parseFloat(mm[1]) === w && (isNaN(l) || parseFloat(mm[2]) === l);
        });
    }

    /**
     * 2026-10-08: 면적으로 적은 측정값(가로×세로, m)은 균열폭이 아니다. 망상균열·박락을 "2.0×2.0"으로
     * 적으면 crackWidth에 앞 숫자(2.0)가 그대로 들어가 최대 균열폭이 2.0mm로 찍혔다.
     * 측정 행(crackMeasures)의 구분(join 'x')으로 가르고, 구분이 없는 옛 데이터는 규모 글자의
     * 같은 자리 조각을 본다.
     */
    function getCrackWidthNumbers(d) {
        // 2026-10-08: 균열·이격 결함만 균열폭으로 센다. 폭 칸은 결함 종류와 무관하게 채워지므로
        // 철근노출 "0.05/0.8"의 0.05나 재료분리 "2.5/2.0"의 2.5까지 그 부재의 균열폭으로 잡혔다.
        if (!/균열|이격/.test(String(d && d.defectType != null ? d.defectType : ''))) return [];
        // 폭을 범위로 적은 경우("0.3~0.45")는 큰 값을 쓴다. 예전에는 글자를 이어 붙여 읽어 앞 값(0.3)만 잡혔다.
        var toNum = function (part) {
            var nums = (String(part).match(/\d+(?:\.\d+)?/g) || []).map(Number).filter(function (n) { return !isNaN(n); });
            return nums.length ? Math.max.apply(null, nums) : null;
        };
        var sizeSegs = String(d && d.size != null ? d.size : '').split(/\s*,\s*/).filter(Boolean);
        // 2026-11-08 사용자: 망상균열은 범위(가로×세로, m)로 적을 때가 있는데 그걸 균열폭으로 잡지 말 것.
        // 2026-11-10 망상균열만이 아니다 — 「균열 및 백태」처럼 백태 범위를 면적(2.0x2.0)으로 적은 행도 최대 균열폭·
        // 균열폭 분류에 잡혔다(농협광주농산물종합유통센터 2층 NO.22). 규모 글자가 면적이면 결함 종류와 상관없이,
        // 측정 구분이 '/'로 남아 있어도 면적으로 본다. 「폭/길이」 행은 규모 글자에 x가 안 생기므로(-2EA는 붙임표) 그대로 센다.
        // 「폭/길이」로 적은 값(1.5/3.0 등)은 숫자가 커도 그대로 폭으로 센다(사용자: 면적으로 잡힌 것만 뺄 것).
        var measures = d && Array.isArray(d.crackMeasures) ? d.crackMeasures : null;
        if (measures && measures.length) {
            var aligned = sizeSegs.length === measures.length;
            return measures.map(function (m, i) {
                if (!m) return null;
                var area = m.join === 'x'
                    || (aligned ? isAreaSizeSegment(sizeSegs[i]) : measureMatchesAreaSegment(m, sizeSegs));
                if (area) return null;
                return toNum(m.width);
            }).filter(function (n) { return n != null; });
        }
        var raw = String(d && d.crackWidth != null ? d.crackWidth : '').trim();
        if (raw) {
            var parts = raw.split(/\s*[\/,]\s*/);
            return parts.map(function (part, i) {
                // 측정 행 없이 폭만 남은 옛 데이터: 규모 글자가 같은 개수로 나뉘면 면적 조각 자리는 뺀다
                if (sizeSegs.length === parts.length && isAreaSizeSegment(sizeSegs[i])) return null;
                if (parts.length === 1 && sizeSegs.length === 1 && isAreaSizeSegment(sizeSegs[0])) return null;
                return toNum(part);
            }).filter(function (n) { return n != null; });
        }
        var sizeRaw = String(d && d.size != null ? d.size : '').trim();
        if (!sizeRaw) return [];
        return sizeRaw.split(/\s*,\s*/).map(extractWidthFromSegment).filter(function (n) {
            return n != null && !isNaN(n);
        });
    }

    function getSurveyRows(defects) {
        if (typeof window.getSurveyRowsForReport === 'function') {
            return window.getSurveyRowsForReport(defects || []);
        }
        var seen = {};
        return (defects || []).filter(function (d) {
            if (!d) return false;
            var numApi = window.BSA && window.BSA.shared && window.BSA.shared.arrowSurveyNumber;
            if (numApi && numApi.shouldSkipOrphanUnnumberedInSurveyList(d)) return false;
            if (d.groupId) {
                if (seen[d.groupId]) return false;
                seen[d.groupId] = true;
            }
            return true;
        });
    }

    /** 개구부 결함 = 개구부 균열 체크(결함목록·조사표 개구부 결함유무, 가져오기 때 개구부 위치면 자동 체크) */
    function isOpeningDefect(d) {
        if (!d) return false;
        var v = d.isOpeningCrack;
        return v === true || v === 1 || v === '1' || v === '○' || v === '개구부';
    }

    /** 결함 번호 앞에 이미 붙은 NO. / No. / no / NO 등을 떼어 낸다(대소문자·점·띄어쓰기 무관). 외부1-3 같은 이름은 그대로 */
    function stripDefectNoPrefix(x) {
        var t = String(x == null ? '' : x).trim();
        var m = /^no\s*\.?\s*(?![a-z])/i.exec(t);
        if (m && m[0].length < t.length) t = t.slice(m[0].length).trim();
        return t;
    }

    /** 표시용: 번호 하나에 NO.를 한 번만 붙인다 */
    function formatDefectNo(x) {
        var t = stripDefectNoPrefix(x);
        return t ? 'NO.' + t : '';
    }

    /** NO.xx 목록을 숫자 순서로 정렬(중복 제거, NO 접두어는 떼고 비교) */
    function sortDefectNos(list) {
        var seen = {};
        var out = (list || []).map(stripDefectNoPrefix).filter(function (x) {
            if (!x || seen[x]) return false;
            seen[x] = true;
            return true;
        });
        out.sort(function (a, b) {
            // 숫자로 시작하는 번호만 숫자 순서, 외부1-3 같은 이름은 그 뒤에 이름 순서
            var ma = /^\d+(?:\.\d+)?/.exec(a), mb = /^\d+(?:\.\d+)?/.exec(b);
            var na = ma ? parseFloat(ma[0]) : NaN, nb = mb ? parseFloat(mb[0]) : NaN;
            var ha = !isNaN(na), hb = !isNaN(nb);
            if (ha && hb && na !== nb) return na - nb;
            if (ha !== hb) return ha ? -1 : 1;
            return String(a).localeCompare(String(b), 'ko', { numeric: true });
        });
        return out;
    }

    /** 균열과 한 낱말·한 구절로 붙여 쓴 다른 결함을 골라낼 때 쓰는 말 */
    var NON_CRACK_KIND_RE = /누수|백태|박리|박락|들뜸|층분리|철근노출|파손|탈락|부식|재료분리|오염|처짐|열화|결손|변형/;
    /** 결함 종류 글자에서 균열·이격만 뗀 나머지. 남는 종류가 없으면 '' */
    function nonCrackTypeText(raw) {
        return parseDefectTypeList(raw).map(function (part) {
            if (!/균열|이격/.test(part)) return part;
            return part.split(/\s*(?:및|[·ㆍ\/+&])\s*|\s+(?:와|과)\s+/).map(function (piece) {
                if (!/균열|이격/.test(piece)) return piece.trim();
                return piece.replace(/철근\s+노출/g, '철근노출').split(/\s+/).map(function (w) {
                    var rest = w.split(/(?:균열|이격)(?:부위|부)?/).filter(Boolean).join('');
                    return NON_CRACK_KIND_RE.test(rest) ? rest : '';
                }).filter(Boolean).join(' ');
            }).filter(Boolean).join(' 및 ');
        }).filter(Boolean).join(', ');
    }

    /**
     * 2026-10-22: 묶인 결함(같은 groupId의 X-1·X-2… 행)은 대부분 한 부재다. 그중 균열·이격 행은
     * 균열폭이 가장 큰 한 행만 통계에 남긴다(폭이 같거나 없으면 앞 행). 균열이 아닌 행은 그대로 센다.
     * 2026-12-15 [B101] 빠지는 균열 행에 누수흔적·백태 등이 같이 적혀 있으면(「균열 및 누수흔적, 백태」) 균열만 뗀 행으로
     * 남겨 그 종류는 센다. 글자에는 균열뿐이고 누수여부만 켠 행은 평가 표의 「누수중」만 센다(_statsLeakOnly).
     */
    function collapseGroupedCrackRows(rows) {
        var isCrack = function (d) { return /균열|이격/.test(String(d && d.defectType != null ? d.defectType : '')); };
        var maxWidth = function (d) {
            var ws = getCrackWidthNumbers(d);
            return ws.length ? Math.max.apply(null, ws) : -1;
        };
        // 2026-11-11 직접 준 하위번호(74, 74-1, 74-2 …, 묶음 없음)도 한 개소 — 같은 본번호끼리 가장 넓은 균열 하나만
        var subApi = (typeof window !== 'undefined' && window.BSA && window.BSA.shared && window.BSA.shared.defectSubNo) || null;
        var subMains = subApi ? subApi.subMainsOf(rows) : null;
        var unitKey = function (d) {
            if (!d) return null;
            if (subApi) return subApi.statsUnitKey(d, subMains);
            return d.groupId ? 'g:' + d.groupId : null;
        };
        var best = {};
        rows.forEach(function (d) {
            var k = unitKey(d);
            if (!k || !isCrack(d)) return;
            var w = maxWidth(d);
            if (!best[k] || w > best[k].w) best[k] = { row: d, w: w };
        });
        var out = [];
        rows.forEach(function (d) {
            var k = unitKey(d);
            if (!k || !isCrack(d) || best[k].row === d) { out.push(d); return; }
            var rest = nonCrackTypeText(d.defectType);
            if (rest) out.push(Object.assign({}, d, { defectType: rest }));
            else if (d.isLeak) out.push(Object.assign({}, d, { defectType: '', _statsLeakOnly: true }));
        });
        return out;
    }

    function shouldIncludeDefect(d, opts) {
        if (!d) return false;
        if (opts.excludeGood) {
            var types = parseDefectTypeList(d.defectType);
            // "접합부 상태양호"처럼 부재명과 붙여 쓴 경우도 상태양호로 인식해 제외한다
            // 2026-10-16 보수완료·보수됨 등도 상태양호와 같이 제외(core/good-type.js)
            if (!types.length || (types.length === 1 && (window.BsaGoodType ? window.BsaGoodType.isGoodDefectText(types[0]) : String(types[0] || '').indexOf('상태양호') !== -1))) return false;
        }
        // 2026-10-21 개구부 결함 제외: 개구부 균열 체크(isOpeningCrack)된 결함을 통계에서 뺀다
        if (opts.excludeOpening && isOpeningDefect(d)) return false;
        if (opts.currentRoundOnly && typeof window.isPreviousRoundDefect === 'function') {
            if (window.isPreviousRoundDefect(d)) return false;
        }
        return true;
    }

    function collectTypeCounts(rows) {
        var counts = {};
        rows.forEach(function (d) {
            var types = parseDefectTypeList(d.defectType);
            if (!types.length) {
                counts['(미입력)'] = (counts['(미입력)'] || 0) + 1;
                return;
            }
            types.forEach(function (t) {
                if (!t) return;
                var label = normalizeTypeLabel(t);
                counts[label] = (counts[label] || 0) + 1;
            });
        });
        return counts;
    }

    function sortedTypeKeys(allCounts) {
        var keys = Object.keys(allCounts);
        keys.sort(function (a, b) {
            var diff = (allCounts[b] || 0) - (allCounts[a] || 0);
            if (diff !== 0) return diff;
            return a.localeCompare(b, 'ko');
        });
        return keys;
    }

    // 층 구역 분류는 결함·비파괴가 같은 규칙을 써야 층묶음 집계가 갈라지지 않는다
    var classifyFloorGroup = ndtStats.classifyFloorGroup;
    var getCoarseFloorGroup = ndtStats.getCoarseFloorGroup;

    function getFloorLabel(floorCode, bldg) {
        if (typeof window.getFloorLabelFromCode === 'function') {
            var floors = typeof window.getBuildingAvailableFloors === 'function'
                ? window.getBuildingAvailableFloors(bldg) : [];
            var hit = floors.find(function (f) { return f.floorCode === floorCode; });
            if (hit && hit.floorLabel) return hit.floorLabel;
            return window.getFloorLabelFromCode(floorCode);
        }
        return floorCode;
    }

    function buildStatsPayload(bldg, opts) {
        opts = opts || {};
        if (!bldg || !bldg.id) return null;
        var prefix = bldg.id + '_';
        var floorRows = [];
        var overallCounts = {};
        var totalRows = 0;
        var categoryCounts = { structural: 0, nonStructural: 0, finishing: 0, other: 0 };
        var componentCounts = {};

        var floors = typeof window.getBuildingAvailableFloors === 'function'
            ? window.getBuildingAvailableFloors(bldg) : [];
        if (typeof window.sortFloorsLowToHigh === 'function') {
            floors = window.sortFloorsLowToHigh(floors);
        }

        var floorCodes = floors.map(function (f) { return f.floorCode; });
        Object.keys(window.state.defects || {}).forEach(function (key) {
            if (key.indexOf(prefix) !== 0) return;
            var code = key.slice(prefix.length);
            if (floorCodes.indexOf(code) < 0) floorCodes.push(code);
        });
        if (typeof window.sortFloorsLowToHigh === 'function') {
            floorCodes = window.sortFloorsLowToHigh(floorCodes.map(function (c) {
                return { floorCode: c, floorLabel: getFloorLabel(c, bldg) };
            })).map(function (f) { return f.floorCode; });
        }

        var componentCrackCounts = {};
        // 입력 확인 목록(core/defect-lint.js): 「상태양호 제외」와 무관하게 전부 본다
        var lintApi = (window.BSA && window.BSA.defectLint) || null;
        var lintRows = [];

        floorCodes.forEach(function (floorCode) {
            var raw = window.state.defects[prefix + floorCode] || [];
            var rows = collapseGroupedCrackRows(getSurveyRows(raw).filter(function (d) { return shouldIncludeDefect(d, opts); }));
            if (lintApi) {
                var lintTargets = getSurveyRows(raw).filter(function (d) {
                    return shouldIncludeDefect(d, { excludeGood: false, currentRoundOnly: opts.currentRoundOnly });
                });
                lintApi.lintDefects(lintTargets).forEach(function (hit) {
                    var d = hit.defect;
                    lintRows.push({
                        floorCode: floorCode,
                        floorLabel: getFloorLabel(floorCode, bldg),
                        id: d.id || '',
                        no: d.no || d.groupNo || '',
                        title: [d.component, d.defectType].filter(Boolean).join(' '),
                        size: d.size || '',
                        category: d.category || '구조체',
                        issues: hit.issues
                    });
                });
            }
            var countedRows = rows.filter(function (d) { return !d._statsLeakOnly; });
            var typeCounts = collectTypeCounts(countedRows);
            Object.keys(typeCounts).forEach(function (t) {
                overallCounts[t] = (overallCounts[t] || 0) + typeCounts[t];
            });
            var floorComponentCounts = {};
            var floorComponentCrackMax = {};
            var floorComponentCrackCounts = {};
            var floorComponentCrackBins = {};
            var floorComponentCrackBinNos = {};
            var floorComponentKinds = {};
            var floorComponentEval = {};
            var floorComponentEvalNos = {};
            rows.forEach(function (d) {
                var cat = d.category || '구조체';
                var compGroup = classifyComponentGroup(d.component, cat);
                if (!d._statsLeakOnly) {
                    if (cat === '비구조체') categoryCounts.nonStructural += 1;
                    else if (cat === '마감재') categoryCounts.finishing += 1;
                    else if (cat === '구조체') categoryCounts.structural += 1;
                    else categoryCounts.other += 1;
                    componentCounts[compGroup] = (componentCounts[compGroup] || 0) + 1;
                    floorComponentCounts[compGroup] = (floorComponentCounts[compGroup] || 0) + 1;
                }
                var nonStructuralMember = isNonStructuralMember(d.component, cat);
                // 접합부는 맞닿은 두 부재 줄에 같이 센다(보(G)-슬래브 접합부 누수 = 큰보 누수 + 슬래브 누수)
                var evalGroups = evalGroupsFor(d.component, compGroup);
                var addEval = function (key, groups) {
                    // 평가 표는 구조체로 체크한 결함만(마감재 누수흔적 등 제외, 구분 미기재는 구조체) — 2026-11-04 사용자
                    if (cat !== '구조체') return;
                    (groups || evalGroups).forEach(function (g) {
                        var evalBucket = floorComponentEval[g] || (floorComponentEval[g] = {});
                        var evalNoBucket = floorComponentEvalNos[g] || (floorComponentEvalNos[g] = {});
                        evalBucket[key] = (evalBucket[key] || 0) + 1;
                        (evalNoBucket[key] || (evalNoBucket[key] = [])).push(d.no || d.groupNo || '');
                    });
                };
                var evalKinds = classifyEvalKinds(d);
                ['peel', 'fall', 'leakTrace', 'efflo', 'leakNow', 'rebar'].forEach(function (k) { if (evalKinds[k]) addEval(k); });
                // 균열·이격 결함 수(최대 균열폭 보기의 건수). getCrackWidthNumbers와 같은 기준이다.
                if (!nonStructuralMember && /균열|이격/.test(String(d.defectType != null ? d.defectType : ''))) {
                    componentCrackCounts[compGroup] = (componentCrackCounts[compGroup] || 0) + 1;
                    floorComponentCrackCounts[compGroup] = (floorComponentCrackCounts[compGroup] || 0) + 1;
                    var bin = classifyCrackWidthBin(getCrackWidthNumbers(d));
                    var binBucket = floorComponentCrackBins[compGroup] || (floorComponentCrackBins[compGroup] = {});
                    binBucket[bin] = (binBucket[bin] || 0) + 1;
                    var noBucket = floorComponentCrackBinNos[compGroup] || (floorComponentCrackBinNos[compGroup] = {});
                    (noBucket[bin] || (noBucket[bin] = [])).push(d.no || d.groupNo || '');
                    addEval(bin, evalCrackGroupsFor(evalGroups));
                }
                var kinds = classifyDefectKinds(d);
                var kindBucket = floorComponentKinds[compGroup] || (floorComponentKinds[compGroup] = {});
                DEFECT_KIND_COLUMNS.forEach(function (k) {
                    if (kinds[k.key]) kindBucket[k.key] = (kindBucket[k.key] || 0) + 1;
                });
                (nonStructuralMember ? [] : getCrackWidthNumbers(d)).forEach(function (w) {
                    var cur = floorComponentCrackMax[compGroup];
                    if (!cur || w > cur.value) {
                        floorComponentCrackMax[compGroup] = { value: w, id: d.id || '', no: d.no || d.groupNo || '' };
                    }
                });
            });
            totalRows += countedRows.length;
            floorRows.push({
                floorCode: floorCode,
                floorLabel: getFloorLabel(floorCode, bldg),
                rowCount: countedRows.length,
                typeCounts: typeCounts,
                componentCounts: floorComponentCounts,
                componentCrackMax: floorComponentCrackMax,
                componentCrackCounts: floorComponentCrackCounts,
                componentCrackBins: floorComponentCrackBins,
                componentCrackBinNos: floorComponentCrackBinNos,
                componentKinds: floorComponentKinds,
                componentEval: floorComponentEval,
                memberTotals: structMemberTotals(prefix + floorCode),
                componentEvalNos: floorComponentEvalNos,
                coarseGroup: getCoarseFloorGroup(floorCode),
                zoneInfo: classifyFloorGroup(floorCode)
            });
        });

        var groupMap = {};
        floorRows.forEach(function (fr) {
            var g = fr.coarseGroup;
            if (!groupMap[g.key]) {
                groupMap[g.key] = {
                    key: g.key,
                    label: g.label,
                    sort: g.sort,
                    rowCount: 0,
                    typeCounts: {},
                    floors: []
                };
            }
            var bucket = groupMap[g.key];
            bucket.rowCount += fr.rowCount;
            bucket.floors.push(fr.floorLabel);
            Object.keys(fr.typeCounts).forEach(function (t) {
                bucket.typeCounts[t] = (bucket.typeCounts[t] || 0) + fr.typeCounts[t];
            });
        });

        var groupRows = Object.keys(groupMap).map(function (k) { return groupMap[k]; });
        groupRows.sort(function (a, b) { return a.sort - b.sort; });

        return {
            bldg: bldg,
            floorRows: floorRows,
            groupRows: groupRows,
            overallCounts: overallCounts,
            typeKeys: sortedTypeKeys(overallCounts),
            totalRows: totalRows,
            categoryCounts: categoryCounts,
            componentCounts: componentCounts,
            componentCrackCounts: componentCrackCounts,
            lintRows: lintRows,
            currentFloor: window.state.currentFloor
        };
    }

    /**
     * 입력 확인이 필요한 결함 목록. 체크 오류(블록벽체가 구조체)나 이상한 균열폭처럼, 값은 들어 있는데
     * 잘못 들어간 것으로 보이는 결함을 층·번호와 함께 보여준다. 번호를 누르면 그 결함으로 간다.
     */
    function renderLintPanel(payload, root) {
        if (!root) return;
        var rows = payload.lintRows || [];
        if (!rows.length) {
            root.innerHTML = '<h4 class="stats-bar-title">입력 확인이 필요한 결함</h4>'
                + '<p class="stats-empty">확인이 필요한 입력이 없습니다.</p>';
            return;
        }
        var body = rows.map(function (r) {
            var noLabel = r.no ? String(r.no) : '보기';
            var noCell = r.id
                ? '<button type="button" class="stats-defect-no-link" data-defect-id="' + esc(r.id) + '" data-floor-code="' + esc(r.floorCode) + '">' + esc(noLabel) + '</button>'
                : esc(noLabel);
            var why = r.issues.map(function (i) { return esc(i.message); }).join('<br>');
            return '<tr><th scope="row">' + esc(r.floorLabel) + '</th><td>' + noCell + '</td><td>' + esc(r.title) + '</td><td>'
                + esc(r.size || '-') + '</td><td>' + esc(r.category) + '</td><td class="stats-lint-why">' + why + '</td></tr>';
        }).join('');
        root.innerHTML = '<h4 class="stats-bar-title">입력 확인이 필요한 결함 <span class="stats-lint-count">' + rows.length + '건</span></h4>'
            + '<p class="stats-hint">값은 들어 있지만 잘못 들어간 것으로 보이는 결함입니다. 통계는 걸러서 세지만 조사표와 한글 출력에는 입력한 그대로 나갑니다. 번호를 누르면 그 결함으로 이동합니다.</p>'
            + '<div class="table-responsive stats-table-wrap"><table class="data-table stats-lint-table"><thead><tr>'
            + '<th>층</th><th>번호</th><th>부재·결함</th><th>규모</th><th>구분</th><th>확인할 내용</th></tr></thead><tbody>' + body + '</tbody></table></div>';
        root.querySelectorAll('[data-defect-id]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                // 2026-12-13 [U15] 위치로 가고 수정창까지 바로 연다(상단 검토 패널과 같게) — 마커를 한 번 더 누르지 않게
                goToDefectOnMap(btn.getAttribute('data-floor-code'), btn.getAttribute('data-defect-id'), { openEdit: true });
            });
        });
    }

    function renderSummaryCards(payload, root) {
        if (!root || !payload) return;
        var cc = payload.categoryCounts;
        root.innerHTML = [
            { label: '조사 행 합계', value: payload.totalRows, cls: 'stats-card-total' },
            { label: '결함 종류', value: payload.typeKeys.length, cls: 'stats-card-types' },
            { label: '구조체', value: cc.structural, cls: 'stats-card-struct' },
            { label: '비구조체', value: cc.nonStructural, cls: 'stats-card-nonstruct' },
            { label: '마감재', value: cc.finishing, cls: 'stats-card-finish' }
        ].map(function (card) {
            return '<div class="stats-summary-card ' + card.cls + '"><span class="stats-summary-value">' + esc(card.value) + '</span><span class="stats-summary-label">' + esc(card.label) + '</span></div>';
        }).join('');
    }

    /**
     * 2026-12-15 [I44·U50] 표를 탭 구분 글자로 복사(상태조사·비파괴조사·평가 공용).
     * navigator.clipboard가 없거나(비HTTPS·일부 WebView) 거절하면 textarea + execCommand로 다시 해 보고, 그래도 안 되면 알린다.
     */
    function copyTableText(text) {
        var toast = function (ok) {
            if (!window.showToast) return;
            if (ok) window.showToast('표를 복사했습니다. 한글·엑셀에 붙여 넣으세요.', 'success', 2000);
            else window.showToast('표를 복사하지 못했습니다. 표를 직접 끌어서 복사해 주세요.', 'error', 3000);
        };
        var legacy = function () {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
            document.body.appendChild(ta);
            var ok = false;
            try { ta.select(); ok = !!document.execCommand('copy'); } catch (_e) { ok = false; }
            ta.remove();
            toast(ok);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { toast(true); }, legacy);
        } else legacy();
    }

    /** 화면 표 → 탭 구분 글자. zeroDash: 0건을 '-'로 보여 주는 표는 빈칸으로(평가 표와 같게) */
    function tableToTsv(table, zeroDash) {
        return Array.prototype.map.call(table.rows, function (tr) {
            return Array.prototype.map.call(tr.cells, function (c) {
                var t = String(c.textContent || '').replace(/\s+/g, ' ').trim();
                return zeroDash && t === '-' ? '' : t;
            }).join('\t');
        }).join('\n');
    }

    /** 표 제목 줄에 「표 복사」 단추를 붙인다(한 번만). 표에 값이 없으면 숨긴다 */
    function syncTableCopyButton(head, table, zeroDash) {
        if (!head) return;
        var btn = head.querySelector('[data-table-copy]');
        var has = !!(table && table.tBodies[0] && table.tBodies[0].rows.length && !table.querySelector('td.stats-empty'));
        if (!btn) {
            if (!has) return;
            btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-secondary btn-sm';
            btn.setAttribute('data-table-copy', '');
            btn.textContent = '표 복사';
            var title = head.querySelector('.stats-panel-title');
            head.classList.add('has-copy');
            head.insertBefore(btn, title ? title.nextSibling : null);
        }
        btn.hidden = !has;
        btn.onclick = function () { copyTableText(tableToTsv(table, zeroDash)); };
    }

    function renderMatrixTable(payload, view) {
        var head = document.getElementById('statsMatrixHead');
        var body = document.getElementById('statsMatrixBody');
        var title = document.getElementById('statsPanelTitle');
        if (!head || !body || !payload) return;

        // 2026-12-13 [B22] 열은 상위 16종까지. 17번째부터는 버리지 않고 '기타(외 N종)' 한 열로 합쳐
        //   가로로 더한 값이 '합계'와 맞게 한다.
        var MAX_TYPE_COLS = 16;
        var typeKeys = payload.typeKeys.slice(0, MAX_TYPE_COLS);
        var restKeys = payload.typeKeys.slice(MAX_TYPE_COLS);
        var rowLabel = view === 'group' ? '층묶음' : (view === 'overall' ? '전체' : '층');
        if (title) {
            title.textContent = view === 'floor' ? '층별 결함 종류' : (view === 'group' ? '층묶음별 결함 종류' : '전체 결함 종류');
        }

        if (!typeKeys.length) {
            head.innerHTML = '<tr><th>' + esc(rowLabel) + '</th><th>건수</th></tr>';
            body.innerHTML = '<tr><td colspan="2" class="stats-empty">표시할 결함 데이터가 없습니다.</td></tr>';
            return;
        }

        head.innerHTML = '<tr><th>' + esc(rowLabel) + '</th><th>합계</th>' + typeKeys.map(function (t) {
            return '<th>' + esc(t) + '</th>';
        }).join('') + (restKeys.length
            ? '<th title="' + esc(restKeys.join(', ')) + '">기타(외 ' + restKeys.length + '종)</th>'
            : '') + '</tr>';

        var rows = [];
        if (view === 'floor') rows = payload.floorRows;
        else if (view === 'group') rows = payload.groupRows;
        else {
            rows = [{
                label: '전체',
                rowCount: payload.totalRows,
                typeCounts: payload.overallCounts
            }];
        }

        body.innerHTML = rows.map(function (row) {
            var label = row.floorLabel || row.label;
            if (view === 'group' && row.floors && row.floors.length) {
                label = row.label + ' (' + row.floors.join(', ') + ')';
            }
            var isCurrent = view === 'floor' && row.floorCode === payload.currentFloor;
            var trCls = isCurrent ? ' class="stats-row-current"' : '';
            var cells = typeKeys.map(function (t) {
                var n = row.typeCounts[t] || 0;
                return '<td class="' + (n ? 'stats-cell-hit' : 'stats-cell-zero') + '">' + (n || '-') + '</td>';
            }).join('');
            if (restKeys.length) {
                var rest = restKeys.reduce(function (sum, t) { return sum + (row.typeCounts[t] || 0); }, 0);
                cells += '<td class="' + (rest ? 'stats-cell-hit' : 'stats-cell-zero') + '">' + (rest || '-') + '</td>';
            }
            return '<tr' + trCls + '><th scope="row">' + esc(label) + '</th><td class="stats-cell-sum">' + esc(row.rowCount) + '</td>' + cells + '</tr>';
        }).join('');
    }

    /**
     * 구조 부재별 층별 표. 세 가지를 눌러서 따로 본다(2026-10-08).
     *  - 최대 균열폭: 균열·이격 결함만 대상. 건수도 균열·이격 건수만 센다.
     *  - 균열폭에 따른 분류: 균열·이격 결함을 폭 구간별로 센다(결함 한 건 = 가장 큰 폭의 구간 하나).
     *  - 결함 종류별 건수: 균열·이격 / 누수·백태 / 박리·박락·들뜸 / 철근노출 / 전체
     */
    function renderComponentCrackPanel(payload, root) {
        if (!root || !payload) return;
        var mode = selectedComponentMode === 'kinds' || selectedComponentMode === 'bins' ? selectedComponentMode : 'crack';
        // 최대 균열폭·균열폭 분류는 균열·이격 결함만 대상이다
        var crackMode = mode !== 'kinds';
        var counts = (crackMode ? payload.componentCrackCounts : payload.componentCounts) || {};
        var groups = COMPONENT_GROUP_ORDER;
        if (!selectedComponentGroup || !groups.some(function (g) { return g.key === selectedComponentGroup; })) {
            selectedComponentGroup = groups[0].key;
        }

        var modeDefs = [
            { key: 'crack', label: '최대 균열폭' },
            { key: 'bins', label: '균열폭에 따른 분류' },
            { key: 'kinds', label: '결함 종류별 건수' }
        ];
        var modeHtml = '<div class="chips-container stats-component-mode">' + modeDefs.map(function (m) {
            var on = m.key === mode;
            return '<button type="button" class="chip' + (on ? ' active' : '') + '" data-component-mode="' + m.key + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(m.label) + '</button>';
        }).join('') + '</div>';

        var chipsHtml = '<div class="chips-container stats-component-chips">' + groups.map(function (g) {
            var active = g.key === selectedComponentGroup ? ' active' : '';
            return '<button type="button" class="chip' + active + '" data-component-group="' + esc(g.key) + '">' + esc(g.label) + ' (' + (counts[g.key] || 0) + ')</button>';
        }).join('') + '</div>';

        var activeLabel = groups.filter(function (g) { return g.key === selectedComponentGroup; }).map(function (g) { return g.label; })[0] || '';
        var floorCount = function (fr) {
            var map = crackMode ? fr.componentCrackCounts : fr.componentCounts;
            return (map && map[selectedComponentGroup]) || 0;
        };
        var floorsWithData = payload.floorRows.filter(function (fr) { return floorCount(fr) > 0; });

        var tableHtml;
        if (!floorsWithData.length) {
            tableHtml = '<p class="stats-empty">' + esc(activeLabel) + (crackMode ? ' 균열·이격 결함이 없습니다.' : ' 결함 데이터가 없습니다.') + '</p>';
        } else if (mode === 'bins') {
            var binHead = CRACK_WIDTH_BINS.map(function (b) { return '<th class="stats-kind-col">' + esc(b.label) + '</th>'; }).join('');
            var binTotals = {};
            var binNoTotals = {};
            var noAttr = function (list, title) {
                var nos = sortDefectNos(list);
                if (!nos.length) return '';
                return ' data-bin-nos="' + esc(nos.join(',')) + '" data-bin-title="' + esc(title) + '" tabindex="0"';
            };
            var binBody = floorsWithData.map(function (fr) {
                var trCls = fr.floorCode === payload.currentFloor ? ' class="stats-row-current"' : '';
                var bucket = (fr.componentCrackBins && fr.componentCrackBins[selectedComponentGroup]) || {};
                var noBucket = (fr.componentCrackBinNos && fr.componentCrackBinNos[selectedComponentGroup]) || {};
                var cells = CRACK_WIDTH_BINS.map(function (b) {
                    var n = bucket[b.key] || 0;
                    binTotals[b.key] = (binTotals[b.key] || 0) + n;
                    var nos = noBucket[b.key] || [];
                    binNoTotals[b.key] = (binNoTotals[b.key] || []).concat(nos.map(function (x) { return x; }));
                    return '<td class="stats-kind-col ' + (n ? 'stats-cell-hit stats-bin-nos' : 'stats-cell-zero') + '"' + (n ? noAttr(nos, fr.floorLabel + ' · ' + b.label) : '') + '>' + n + '</td>';
                }).join('');
                return '<tr' + trCls + '><th scope="row">' + esc(fr.floorLabel) + '</th>' + cells + '<td class="stats-cell-hit">' + floorCount(fr) + '</td></tr>';
            }).join('');
            var totalCells = CRACK_WIDTH_BINS.map(function (b) {
                var n = binTotals[b.key] || 0;
                return '<td class="stats-kind-col stats-cell-sum' + (n ? ' stats-bin-nos' : '') + '"' + (n ? noAttr(binNoTotals[b.key], '합계 · ' + b.label) : '') + '>' + n + '</td>';
            }).join('');
            var grand = floorsWithData.reduce(function (a, fr) { return a + floorCount(fr); }, 0);
            tableHtml = '<div class="table-responsive stats-table-wrap"><table class="data-table stats-component-crack-table"><thead><tr><th>층</th>' + binHead + '<th>균열·이격 건수</th></tr></thead><tbody>'
                + binBody + '<tr><th scope="row">합계</th>' + totalCells + '<td class="stats-cell-sum">' + grand + '</td></tr></tbody></table></div>';
        } else if (crackMode) {
            tableHtml = '<div class="table-responsive stats-table-wrap"><table class="data-table stats-component-crack-table"><thead><tr><th>층</th><th>최대 균열폭(mm)</th><th>결함 번호</th><th>균열·이격 건수</th></tr></thead><tbody>' +
                floorsWithData.map(function (fr) {
                    var info = fr.componentCrackMax[selectedComponentGroup];
                    var trCls = fr.floorCode === payload.currentFloor ? ' class="stats-row-current"' : '';
                    // 균열은 있는데 폭이 없는 층: 폭을 적지 않았거나 면적으로만 적은 균열(망상균열 등)
                    var widthCell = (info && info.value != null) ? info.value : '<span class="stats-cell-zero">폭 없음</span>';
                    var noCell = '-';
                    if (info && info.id) {
                        var noLabel = info.no ? String(info.no) : '보기';
                        noCell = '<button type="button" class="stats-defect-no-link" data-defect-id="' + esc(info.id) + '" data-floor-code="' + esc(fr.floorCode) + '">' + esc(noLabel) + '</button>';
                    }
                    return '<tr' + trCls + '><th scope="row">' + esc(fr.floorLabel) + '</th><td class="stats-cell-sum">' + widthCell + '</td><td>' + noCell + '</td><td class="stats-cell-hit">' + floorCount(fr) + '</td></tr>';
                }).join('') + '</tbody></table></div>';
        } else {
            // 균열·이격은 건수만 함께 싣는다(폭과 구간은 앞의 두 보기에서 본다)
            var kindHead = '<th class="stats-kind-col">균열·이격</th>'
                + DEFECT_KIND_COLUMNS.map(function (k) { return '<th class="stats-kind-col">' + esc(k.label) + '</th>'; }).join('');
            tableHtml = '<div class="table-responsive stats-table-wrap"><table class="data-table stats-component-crack-table"><thead><tr><th>층</th>' + kindHead + '<th>전체 건수</th></tr></thead><tbody>' +
                floorsWithData.map(function (fr) {
                    var trCls = fr.floorCode === payload.currentFloor ? ' class="stats-row-current"' : '';
                    var kindBucket = (fr.componentKinds && fr.componentKinds[selectedComponentGroup]) || {};
                    var kindCell = function (n) {
                        return '<td class="stats-kind-col ' + (n ? 'stats-cell-hit' : 'stats-cell-zero') + '">' + n + '</td>';
                    };
                    var crackN = (fr.componentCrackCounts && fr.componentCrackCounts[selectedComponentGroup]) || 0;
                    var kindCells = kindCell(crackN) + DEFECT_KIND_COLUMNS.map(function (k) { return kindCell(kindBucket[k.key] || 0); }).join('');
                    return '<tr' + trCls + '><th scope="row">' + esc(fr.floorLabel) + '</th>' + kindCells + '<td class="stats-cell-hit">' + floorCount(fr) + '</td></tr>';
                }).join('') + '</tbody></table></div>';
        }

        var modeLabel = modeDefs.filter(function (m) { return m.key === mode; })[0].label;
        root.innerHTML = '<h4 class="stats-bar-title">구조 부재별 층별 ' + esc(modeLabel) + '</h4>' + modeHtml + chipsHtml + tableHtml;

        root.querySelectorAll('[data-component-mode]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                selectedComponentMode = btn.getAttribute('data-component-mode');
                if (typeof window.renderDefectStatsTab === 'function') window.renderDefectStatsTab();
            });
        });

        root.querySelectorAll('[data-component-group]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                selectedComponentGroup = btn.getAttribute('data-component-group');
                if (typeof window.renderDefectStatsTab === 'function') window.renderDefectStatsTab();
            });
        });
        root.querySelectorAll('[data-defect-id]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                goToDefectOnMap(btn.getAttribute('data-floor-code'), btn.getAttribute('data-defect-id'));
            });
        });
        bindBinNoPopup(root);
    }

    /** 「평가」 표를 붙일 자리 (index.html은 그대로) */
    function ensureEvalMount() {
        var page = document.querySelector('#tab-stats .stats-page');
        if (!page) return null;
        var el = document.getElementById('statsEvalSection');
        if (!el) {
            el = document.createElement('div');
            el.id = 'statsEvalSection';
            el.className = 'stats-panel stats-eval-panel';
            page.appendChild(el);
        }
        return el;
    }

    /** 층마다 보여 줄 부재 줄: 고정 5개 + 결함이 있을 때만 보(G/B 미지정) */
    function evalMembersFor(bucketMap) {
        return EVAL_MEMBERS.filter(function (m) {
            if (!m.optional) return true;
            var b = (bucketMap && bucketMap[m.key]) || {};
            return EVAL_COLUMNS.some(function (c) { return b[c.key]; });
        });
    }

    /**
     * 2026-11-03 평가단위: 사용자가 층을 골라 묶는다(1평가단위 = 지하2층~지상2층, 2평가단위 = 지상2층~지상4층 …).
     * 지하·지상을 넘어 묶어도 되고, 한 층이 두 평가단위에 들어가도 된다(합계는 층마다 한 번만 센다).
     * 평가단위에 안 든 층은 평가단위 뒤에 한 층씩 그대로 보인다.
     */
    function evalMergeFloors(chunk) {
        var map = {};
        var noMap = {};
        chunk.forEach(function (fr) {
            Object.keys(fr.componentEval || {}).forEach(function (mk) {
                var src = fr.componentEval[mk] || {};
                var srcNos = (fr.componentEvalNos && fr.componentEvalNos[mk]) || {};
                var b = map[mk] || (map[mk] = {});
                var nb = noMap[mk] || (noMap[mk] = {});
                Object.keys(src).forEach(function (ck) {
                    b[ck] = (b[ck] || 0) + src[ck];
                    nb[ck] = (nb[ck] || []).concat(srcNos[ck] || []);
                });
            });
        });
        return { map: map, noMap: noMap };
    }

    /** 층들의 구조 부재 개수 합. 한 층도 안 그렸으면 null */
    function evalSumTotals(chunk) {
        var out = null;
        chunk.forEach(function (fr) {
            if (!fr.memberTotals) return;
            out = out || {};
            Object.keys(fr.memberTotals).forEach(function (k) { out[k] = (out[k] || 0) + (fr.memberTotals[k] || 0); });
        });
        return out;
    }

    function evalRowFrom(merged, extra, totals) {
        var row = {
            members: evalMembersFor(merged.map).map(function (m) {
                var b = merged.map[m.key] || {};
                var nb = merged.noMap[m.key] || {};
                return {
                    key: m.key,
                    label: m.label,
                    total: totals && totals[m.key] != null ? totals[m.key] : null,
                    cells: EVAL_COLUMNS.map(function (c) { return { key: c.key, n: b[c.key] || 0, nos: nb[c.key] || [] }; })
                };
            })
        };
        Object.keys(extra).forEach(function (k) { row[k] = extra[k]; });
        return row;
    }

    /** 고른 층 이름을 건물 층 순서대로: 이어진 층은 「지하2층~지상2층」, 떨어진 층은 쉼표 */
    function evalFloorRangeLabel(codes, floorRows) {
        var idx = [];
        (floorRows || []).forEach(function (fr, i) { if (codes.indexOf(fr.floorCode) >= 0) idx.push(i); });
        var parts = [];
        for (var i = 0; i < idx.length; i++) {
            var j = i;
            while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
            var a = floorRows[idx[i]].floorLabel;
            var b = floorRows[idx[j]].floorLabel;
            parts.push(i === j ? a : a + '~' + b);
            i = j;
        }
        return parts.join(', ');
    }

    /**
     * 표 줄: units 없으면(null) 층마다 한 줄. units = [[층코드…], …]면 평가단위마다 한 줄 + 안 든 층 한 줄씩.
     * 맨 아래 합계는 묶기와 상관없이 결함 있는 층을 한 번씩만 더한다.
     */
    function buildEvalTableRows(payload, units) {
        var floorRows = payload.floorRows || [];
        var out = [];
        var used = {};
        (units || []).forEach(function (codes, i) {
            var chunk = floorRows.filter(function (fr) { return (codes || []).indexOf(fr.floorCode) >= 0; });
            if (!chunk.length) return;
            chunk.forEach(function (fr) { used[fr.floorCode] = true; });
            out.push(evalRowFrom(evalMergeFloors(chunk), {
                floorCode: chunk[0].floorCode,
                floorCodes: chunk.map(function (fr) { return fr.floorCode; }),
                unitName: (i + 1) + '평가단위',
                label: evalFloorRangeLabel(codes, floorRows)
            }, evalSumTotals(chunk)));
        });
        floorRows.forEach(function (fr) {
            if (used[fr.floorCode] || !(fr.rowCount > 0)) return;
            out.push(evalRowFrom(evalMergeFloors([fr]), {
                floorCode: fr.floorCode,
                floorCodes: [fr.floorCode],
                label: fr.floorLabel
            }, evalSumTotals([fr])));
        });
        var withData = floorRows.filter(function (fr) { return fr.rowCount > 0; });
        if (out.length && withData.length) {
            // 합계 부재 수는 결함 없는 층에 그린 부재도 센다
            out.push(evalRowFrom(evalMergeFloors(withData), { floorCode: '', floorCodes: [], label: '합계', isTotal: true }, evalSumTotals(floorRows)));
        }
        return out;
    }

    /** 한글·엑셀에 붙여 넣을 탭 구분 글자. 0은 빈칸(양식처럼) */
    function evalTableToTsv(rows) {
        var lines = [['위치', '부재(개소)'].concat(EVAL_COLUMNS.map(function (c) { return c.label; })).join('\t')];
        rows.forEach(function (fl) {
            fl.members.forEach(function (m, i) {
                // 2026-12-14 [U34] 평가단위별 보기는 「1평가단위 (지하2층~지상2층)」처럼 단위 이름도 같이
                var place = fl.unitName ? fl.unitName + (fl.label ? ' (' + fl.label + ')' : '') : fl.label;
                lines.push([i === 0 ? place : '', m.label + '(' + (m.total != null ? m.total : ' ') + ')'].concat(m.cells.map(function (c) { return c.n ? String(c.n) : ''; })).join('\t'));
            });
        });
        return lines.join('\n');
    }

    /** 평가단위는 건물마다 이 기기에 저장 { 건물id: [[층코드…], …] }, 보기(층별/평가단위별)도 기억 */
    var EVAL_UNITS_KEY = 'bsa_stats_eval_units';
    var EVAL_MODE_KEY = 'bsa_stats_eval_mode';
    var evalEditIndex = null;
    var evalEditBldgId = null;   // [U50] 편집창을 연 건물 — 건물이 바뀌면 닫는다
    function readEvalUnitsAll() {
        try {
            var v = JSON.parse(localStorage.getItem(EVAL_UNITS_KEY) || '{}');
            return v && typeof v === 'object' ? v : {};
        } catch (e) { return {}; }
    }
    function readEvalUnits(bldgId) {
        var list = readEvalUnitsAll()[String(bldgId)];
        return Array.isArray(list) ? list.map(function (x) { return Array.isArray(x) ? x : []; }) : [];
    }
    function saveEvalUnits(bldgId, units) {
        var all = readEvalUnitsAll();
        if (units.length) all[String(bldgId)] = units; else delete all[String(bldgId)];
        try { localStorage.setItem(EVAL_UNITS_KEY, JSON.stringify(all)); } catch (e) {}
    }
    function readEvalMode() {
        try { return localStorage.getItem(EVAL_MODE_KEY) === 'units' ? 'units' : 'floor'; } catch (e) { return 'floor'; }
    }

    function renderEvalUnitEditor(floorRows, codes, index) {
        var opts = floorRows.map(function (fr) {
            return '<option value="' + esc(fr.floorCode) + '">' + esc(fr.floorLabel) + '</option>';
        }).join('');
        var boxes = floorRows.map(function (fr) {
            var on = codes.indexOf(fr.floorCode) >= 0;
            return '<label class="stats-eval-floor-pick' + (on ? ' active' : '') + '"><input type="checkbox" data-eval-floor="' + esc(fr.floorCode) + '"'
                + (on ? ' checked' : '') + '>' + esc(fr.floorLabel) + (fr.rowCount > 0 ? '' : ' <small>(결함 없음)</small>') + '</label>';
        }).join('');
        return '<div class="stats-eval-editor">'
            + '<div class="stats-eval-editor-title">' + (index + 1) + '평가단위 — 묶을 층을 고르세요</div>'
            + '<div class="stats-eval-range">범위로 고르기: <select data-eval-from>' + opts + '</select> ~ <select data-eval-to>' + opts + '</select>'
            + ' <button type="button" class="btn btn-secondary btn-sm" data-eval-range>범위 적용</button></div>'
            + '<div class="stats-eval-floor-list">' + boxes + '</div>'
            + '<div class="stats-eval-editor-actions">'
            + '<button type="button" class="btn btn-danger btn-sm" data-eval-delete>이 평가단위 삭제</button>'
            + '<button type="button" class="btn btn-primary btn-sm" data-eval-close>완료</button></div>'
            + '</div>';
    }

    function renderEvalTable(payload, root, bldg) {
        if (!root) return;
        var bldgId = bldg && bldg.id;
        var mode = readEvalMode();
        var units = bldgId ? readEvalUnits(bldgId) : [];
        if (evalEditBldgId !== (bldgId || null)) { evalEditIndex = null; evalEditBldgId = bldgId || null; }
        if (evalEditIndex != null && (mode !== 'units' || evalEditIndex >= units.length)) evalEditIndex = null;
        var floorRows = (payload && payload.floorRows) || [];
        var rerender = function () { renderEvalTable(payload, root, bldg); };

        var head = '<div class="stats-panel-head"><h3 class="stats-panel-title">층별·부재별 결함 현황 (평가)</h3>'
            + '<button type="button" class="btn btn-secondary btn-sm" data-eval-copy>표 복사</button></div>';
        var modeBar = '<div class="chips-container stats-eval-units" role="group" aria-label="보기">'
            + [['floor', '층별'], ['units', '평가단위별']].map(function (m) {
                var on = m[0] === mode;
                return '<button type="button" class="chip' + (on ? ' active' : '') + '" data-eval-mode="' + m[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + m[1] + '</button>';
            }).join('') + '</div>';
        var unitBar = '';
        if (mode === 'units' && payload) {
            unitBar = '<div class="chips-container stats-eval-units">'
                + units.map(function (codes, i) {
                    var on = i === evalEditIndex;
                    var range = evalFloorRangeLabel(codes, floorRows) || '층 미선택';
                    return '<button type="button" class="chip' + (on ? ' active' : '') + '" data-eval-edit="' + i + '">' + (i + 1) + '평가단위 · ' + esc(range) + '</button>';
                }).join('')
                + '<button type="button" class="chip stats-eval-add" data-eval-add>＋ 평가단위 추가</button></div>';
            if (evalEditIndex != null) unitBar += renderEvalUnitEditor(floorRows, units[evalEditIndex] || [], evalEditIndex);
        }

        var rows = payload ? buildEvalTableRows(payload, mode === 'units' ? units : null) : [];
        var tableHtml;
        if (!rows.length) {
            tableHtml = '<p class="stats-empty">' + (payload ? '결함 데이터가 없습니다.' : '건물을 선택하면 평가 표를 볼 수 있습니다.') + '</p>';
        } else {
            var noWidth = 0;
            floorRows.forEach(function (fr) {
                EVAL_MEMBERS.forEach(function (m) {
                    var b = (fr.componentCrackBins && fr.componentCrackBins[m.key]) || {};
                    noWidth += b.none || 0;
                });
            });
            var noAttr = function (nos, title) {
                var list = sortDefectNos(nos);
                if (!list.length) return '';
                return ' data-bin-nos="' + esc(list.join(',')) + '" data-bin-title="' + esc(title) + '" tabindex="0"';
            };
            var body = rows.map(function (fl) {
                var current = !fl.isTotal && fl.floorCodes.indexOf(payload.currentFloor) >= 0;
                var place = (fl.unitName ? '<span class="stats-eval-unit-name">' + esc(fl.unitName) + '</span><br>' : '') + esc(fl.label);
                return fl.members.map(function (m, i) {
                    var cls = [];
                    if (current) cls.push('stats-row-current');
                    if (fl.isTotal) cls.push('stats-eval-total');
                    if (i === 0) cls.push('stats-eval-floor-start');
                    var floorCell = i === 0
                        ? '<th scope="rowgroup" rowspan="' + fl.members.length + '" class="stats-eval-floor">' + place + '</th>'
                        : '';
                    var cells = m.cells.map(function (c) {
                        var label = EVAL_COLUMNS.filter(function (x) { return x.key === c.key; })[0].label;
                        return '<td class="stats-kind-col ' + (c.n ? 'stats-cell-hit stats-bin-nos' : 'stats-cell-zero') + '"'
                            + (c.n ? noAttr(c.nos, (fl.unitName ? fl.unitName + ' ' : '') + fl.label + ' · ' + m.label + ' · ' + label) : '') + '>' + (c.n || '') + '</td>';
                    }).join('');
                    var cnt = '<span class="stats-eval-count">(' + (m.total != null ? m.total : '\u2003') + ')</span>';
                    return '<tr' + (cls.length ? ' class="' + cls.join(' ') + '"' : '') + '>' + floorCell + '<th scope="row">' + esc(m.label) + ' ' + cnt + '</th>' + cells + '</tr>';
                }).join('');
            }).join('');
            var note = '구조체로 체크한 기둥·RC벽체·보·슬래브만 셉니다(구분 미기재는 구조체). 균열은 결함마다 가장 넓은 폭으로 한 칸에 들어갑니다. 숫자를 누르면 결함 번호가 보입니다.'
                + ' 괄호는 구조 부재 탭에서 그린 부재 수(큰보=거더, 작은보=빔, 슬래브=거더·빔으로 막힌 칸 수 자동)이고, 안 그린 층은 비어 있습니다.';
            if (mode === 'units') note += ' 평가단위에 안 넣은 층은 아래에 한 층씩 나오고, 합계는 층마다 한 번만 더합니다. 평가단위는 이 기기에 건물별로 저장됩니다.';
            if (noWidth) note += ' 폭을 적지 않은 균열 ' + noWidth + '건은 표에 없습니다.';
            tableHtml = '<div class="table-responsive stats-table-wrap"><table class="data-table stats-matrix-table stats-eval-table">'
                + '<thead><tr><th>위치</th><th>부재(개소)</th>' + EVAL_COLUMNS.map(function (c) { return '<th class="stats-kind-col">' + esc(c.label) + '</th>'; }).join('') + '</tr></thead>'
                + '<tbody>' + body + '</tbody></table></div>'
                + '<p class="stats-hint">' + esc(note) + '</p>';
        }
        root.innerHTML = head + modeBar + unitBar + tableHtml;

        var on = function (sel, fn) { root.querySelectorAll(sel).forEach(function (el) { el.addEventListener(el.tagName === 'INPUT' ? 'change' : 'click', function () { fn(el); }); }); };
        on('[data-eval-mode]', function (el) {
            try { localStorage.setItem(EVAL_MODE_KEY, el.getAttribute('data-eval-mode')); } catch (e) {}
            evalEditIndex = null;
            rerender();
        });
        on('[data-eval-add]', function () {
            if (!bldgId) return;
            units.push([]);
            saveEvalUnits(bldgId, units);
            evalEditIndex = units.length - 1;
            rerender();
        });
        on('[data-eval-edit]', function (el) {
            var i = parseInt(el.getAttribute('data-eval-edit'), 10);
            evalEditIndex = evalEditIndex === i ? null : i;
            rerender();
        });
        on('[data-eval-floor]', function (el) {
            var codes = units[evalEditIndex] || [];
            var code = el.getAttribute('data-eval-floor');
            codes = codes.filter(function (c) { return c !== code; });
            if (el.checked) codes.push(code);
            units[evalEditIndex] = codes;
            saveEvalUnits(bldgId, units);
            rerender();
        });
        on('[data-eval-range]', function () {
            var from = root.querySelector('[data-eval-from]').value;
            var to = root.querySelector('[data-eval-to]').value;
            var codes = floorRows.map(function (fr) { return fr.floorCode; });
            var a = codes.indexOf(from), b = codes.indexOf(to);
            if (a < 0 || b < 0) return;
            units[evalEditIndex] = codes.slice(Math.min(a, b), Math.max(a, b) + 1);
            saveEvalUnits(bldgId, units);
            rerender();
        });
        on('[data-eval-delete]', function () {
            units.splice(evalEditIndex, 1);
            saveEvalUnits(bldgId, units);
            evalEditIndex = null;
            rerender();
        });
        on('[data-eval-close]', function () {
            evalEditIndex = null;
            rerender();
        });
        // 범위 고르기 기본값: 지금 고른 층의 처음·끝
        var sel = units[evalEditIndex] || [];
        if (evalEditIndex != null && sel.length) {
            var picked = floorRows.filter(function (fr) { return sel.indexOf(fr.floorCode) >= 0; });
            var fromEl = root.querySelector('[data-eval-from]');
            var toEl = root.querySelector('[data-eval-to]');
            if (fromEl && picked.length) fromEl.value = picked[0].floorCode;
            if (toEl && picked.length) toEl.value = picked[picked.length - 1].floorCode;
        }
        var copyBtn = root.querySelector('[data-eval-copy]');
        if (copyBtn) {
            copyBtn.addEventListener('click', function () {
                if (!rows.length) return;
                var text = evalTableToTsv(rows);
                copyTableText(text);
            });
        }
        bindBinNoPopup(root);
    }

    /** 2026-10-21 균열폭 분류 칸: 마우스를 올리거나(PC) 누르면(터치) 포함된 결함 번호를 띄운다 */
    var binPopupEl = null;
    var binPopupPinned = null;
    function getBinPopup() {
        if (binPopupEl && document.body.contains(binPopupEl)) return binPopupEl;
        binPopupEl = document.createElement('div');
        binPopupEl.id = 'statsBinNoPopup';
        binPopupEl.className = 'stats-bin-popup';
        binPopupEl.setAttribute('role', 'tooltip');
        binPopupEl.hidden = true;
        document.body.appendChild(binPopupEl);
        document.addEventListener('pointerdown', function (e) {
            if (!binPopupPinned) return;
            if (e.target && e.target.closest && (e.target.closest('.stats-bin-popup') || e.target.closest('[data-bin-nos]'))) return;
            hideBinPopup(true);
        }, true);
        window.addEventListener('scroll', function () { hideBinPopup(true); }, true);
        window.addEventListener('resize', function () { hideBinPopup(true); });
        return binPopupEl;
    }
    function hideBinPopup(force) {
        if (!binPopupEl) return;
        if (binPopupPinned && !force) return;
        binPopupPinned = null;
        binPopupEl.hidden = true;
    }
    function showBinPopup(cell, pin) {
        var pop = getBinPopup();
        var nos = String(cell.getAttribute('data-bin-nos') || '').split(',').filter(Boolean);
        if (!nos.length) return;
        pop.innerHTML = '<div class="stats-bin-popup-title">' + esc(cell.getAttribute('data-bin-title') || '') + ' (' + nos.length + '건)</div>'
            + '<div class="stats-bin-popup-list">' + nos.map(function (n) { return '<span>' + esc(formatDefectNo(n)) + '</span>'; }).join('') + '</div>';
        pop.hidden = false;
        pop.style.left = '0px';
        pop.style.top = '0px';
        var r = cell.getBoundingClientRect();
        var pw = pop.offsetWidth, ph = pop.offsetHeight;
        var vw = document.documentElement.clientWidth || window.innerWidth;
        var vh = document.documentElement.clientHeight || window.innerHeight;
        var pos = placeBinPopup(r, pw, ph, vw, vh);
        pop.style.left = pos.left + 'px';
        pop.style.top = pos.top + 'px';
        binPopupPinned = pin ? cell : null;
    }
    function bindBinNoPopup(root) {
        root.querySelectorAll('[data-bin-nos]').forEach(function (cell) {
            cell.addEventListener('pointerenter', function (e) {
                if (e.pointerType === 'touch' || binPopupPinned) return;
                showBinPopup(cell, false);
            });
            cell.addEventListener('pointerleave', function (e) {
                if (e.pointerType === 'touch') return;
                hideBinPopup(false);
            });
            cell.addEventListener('focus', function () { if (!binPopupPinned) showBinPopup(cell, false); });
            cell.addEventListener('blur', function () { hideBinPopup(false); });
            cell.addEventListener('click', function () {
                if (binPopupPinned === cell) { hideBinPopup(true); return; }
                showBinPopup(cell, true);
            });
        });
    }

    /** 통계탭의 특정 결함을 결함위치도 작성 화면으로 이동해 선택 표시한다 */
    function goToDefectOnMap(floorCode, defectId, opts) {
        if (!floorCode || !defectId || !window.state) return;
        if (window.state.currentFloor !== floorCode && typeof window.loadFloorDrawing === 'function') {
            window.loadFloorDrawing(floorCode);
        }
        if (typeof window.viewDefectOnMapFromSurvey === 'function') {
            window.viewDefectOnMapFromSurvey(defectId);
        } else if (typeof window.switchTab === 'function') {
            window.switchTab('tab-map');
        }
        if (opts && opts.openEdit && typeof window.openDefectEditFromReportReview === 'function') {
            try { window.openDefectEditFromReportReview(defectId); } catch (_e) { /* 위치 이동은 이미 됨 */ }
        }
    }

    function updateHint(view, bldg) {
        var hint = document.getElementById('statsViewHint');
        if (!hint) return;
        var isPrecise = bldg && bldg.inspectionType === '정밀안전점검';
        if (statsCategory === 'ndt') {
            hint.textContent = '층별과 건물 전체를 한 표에 보여 줍니다. 현재 선택 층은 강조됩니다.';
            return;
        }
        if (view === 'group') {
            hint.textContent = isPrecise
                ? '정밀안전점검: 지하·지상·옥상·부대 등 층 구역별로 결함 종류를 묶어 봅니다.'
                : '층을 구역(지하·지상·옥상·부대)별로 묶어 결함 종류를 집계합니다.';
        } else if (view === 'floor') {
            hint.textContent = '각 층별 결함 종류 건수입니다. 현재 선택 층은 강조 표시됩니다.';
        } else {
            hint.textContent = '건물 전체 결함 종류 합계입니다.';
        }
    }

    function getStatsOptions() {
        return {
            excludeGood: !!document.getElementById('statsExcludeGood')?.checked,
            currentRoundOnly: !!document.getElementById('statsCurrentRoundOnly')?.checked,
            excludeOpening: !!document.getElementById('statsExcludeOpening')?.checked
        };
    }

    /** 개구부 결함 제외는 건물마다 기억한다(localStorage) */
    var OPENING_PREF_KEY = 'bsa_stats_exclude_opening_v1';
    var openingPrefBldg = undefined;
    function readOpeningPrefs() {
        try { return JSON.parse(localStorage.getItem(OPENING_PREF_KEY) || '{}') || {}; } catch (e) { return {}; }
    }
    function syncExcludeOpeningCheck(bldg) {
        var el = document.getElementById('statsExcludeOpening');
        var id = bldg && bldg.id ? String(bldg.id) : '';
        if (!el || openingPrefBldg === id) return;
        openingPrefBldg = id;
        el.checked = !!(id && readOpeningPrefs()[id]);
    }
    function saveExcludeOpeningCheck() {
        var el = document.getElementById('statsExcludeOpening');
        var bldg = window.state && window.state.currentBuilding;
        if (!el || !bldg || !bldg.id) return;
        var prefs = readOpeningPrefs();
        if (el.checked) prefs[String(bldg.id)] = true; else delete prefs[String(bldg.id)];
        try { localStorage.setItem(OPENING_PREF_KEY, JSON.stringify(prefs)); } catch (e) {}
    }

    /** 대분류 칩(상태조사·비파괴조사)은 index.html을 건드리지 않고 여기서 만들어 붙인다 */
    function ensureCategoryChips() {
        var page = document.querySelector('#tab-stats .stats-page');
        if (!page) return null;
        var host = document.getElementById('statsCategoryChips');
        if (host) return host;
        host = document.createElement('div');
        host.id = 'statsCategoryChips';
        host.className = 'stats-category-chips';
        host.setAttribute('role', 'tablist');
        host.setAttribute('aria-label', '통계 대분류');
        var cats = (ndtStats.STATS_CATEGORIES || [
            { key: 'defect', label: '상태조사' },
            { key: 'ndt', label: '비파괴조사' }
        ]);
        host.innerHTML = cats.map(function (cat) {
            var on = cat.key === statsCategory;
            return '<button type="button" class="chip stats-category-chip' + (on ? ' active' : '')
                + '" data-stats-category="' + esc(cat.key) + '" aria-pressed="' + (on ? 'true' : 'false')
                + '">' + esc(cat.label) + '</button>';
        }).join('');
        var toolbar = page.querySelector('.stats-toolbar');
        if (toolbar) page.insertBefore(host, toolbar);
        else page.appendChild(host);
        host.querySelectorAll('[data-stats-category]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                statsCategory = (ndtStats.normalizeStatsCategory || function (k) { return k; })(
                    btn.getAttribute('data-stats-category')
                );
                if (typeof window.renderDefectStatsTab === 'function') window.renderDefectStatsTab();
            });
        });
        return host;
    }

    function syncCategoryChips() {
        var host = ensureCategoryChips();
        if (!host) return;
        host.querySelectorAll('[data-stats-category]').forEach(function (btn) {
            var on = btn.getAttribute('data-stats-category') === statsCategory;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }

    function applyCategoryVisibility() {
        var vis = (ndtStats.getStatsSectionVisibility || function () { return null; })(statsCategory);
        if (!vis) return;
        var matrixTable = document.getElementById('statsMatrixTable');
        var defectPanel = matrixTable ? matrixTable.closest('.stats-panel') : null;
        var viewChips = document.querySelector('#tab-stats .stats-view-chips');
        var toolbar = document.querySelector('#tab-stats .stats-toolbar');
        var toggles = [
            [document.getElementById('statsSummaryCards'), vis.summaryCards],
            [document.getElementById('statsEvalSection'), vis.evalTable],
            [document.getElementById('statsComponentSection'), vis.componentCrack],
            [document.getElementById('statsLintSection'), vis.summaryCards],
            [defectPanel, vis.defectMatrix],
            [document.querySelector('#tab-stats .stats-filter-row'), vis.defectFilters],
            [viewChips, vis.viewChips],
            [toolbar, vis.viewChips || vis.defectFilters],
            [document.getElementById('statsNdtMeasureSection'), vis.ndtMeasure],
            [document.getElementById('statsNdtStrengthSection'), vis.ndtStrength],
            [document.getElementById('statsNdtCarbSection'), vis.ndtCarb],
            [document.getElementById('statsNdtFireproofSection'), vis.ndtFireproof],
            // 기울기·부동침하·부재처짐도 비파괴 쪽에서만 — 빠져 있어서 상태조사 화면 아래에도 보였다
            [document.getElementById('statsNdtTiltSection'), vis.ndtTilt],
            [document.getElementById('statsNdtSettlementSection'), vis.ndtSettlement],
            [document.getElementById('statsNdtMemberDispSection'), vis.ndtMemberDisp]
        ];
        toggles.forEach(function (pair) {
            if (pair[0]) pair[0].hidden = !pair[1];
        });
    }

    function ensureNdtStatsMount() {
        var page = document.querySelector('#tab-stats .stats-page');
        if (!page) return null;
        var strength = document.getElementById('statsNdtStrengthSection');
        if (!strength) {
            strength = document.createElement('div');
            strength.id = 'statsNdtStrengthSection';
            strength.className = 'stats-panel stats-ndt-panel';
            page.appendChild(strength);
        }
        // 부재실측은 보고서 순서대로 강도보다 먼저
        var measure = document.getElementById('statsNdtMeasureSection');
        if (!measure) {
            measure = document.createElement('div');
            measure.id = 'statsNdtMeasureSection';
            measure.className = 'stats-panel stats-ndt-panel';
            page.insertBefore(measure, strength);
        }
        var carb = document.getElementById('statsNdtCarbSection');
        if (!carb) {
            carb = document.createElement('div');
            carb.id = 'statsNdtCarbSection';
            carb.className = 'stats-panel stats-ndt-panel';
            page.appendChild(carb);
        }
        var fireproof = document.getElementById('statsNdtFireproofSection');
        if (!fireproof) {
            fireproof = document.createElement('div');
            fireproof.id = 'statsNdtFireproofSection';
            fireproof.className = 'stats-panel stats-ndt-panel';
            page.appendChild(fireproof);
        }
        var spots = {};
        [
            { key: 'tilt', id: 'statsNdtTiltSection' },
            { key: 'settlement', id: 'statsNdtSettlementSection' },
            { key: 'memberDisp', id: 'statsNdtMemberDispSection' }
        ].forEach(function (s) {
            var el = document.getElementById(s.id);
            if (!el) {
                el = document.createElement('div');
                el.id = s.id;
                el.className = 'stats-panel stats-ndt-panel';
                page.appendChild(el);
            }
            spots[s.key] = el;
        });
        return {
            measure: measure,
            strength: strength,
            carb: carb,
            fireproof: fireproof,
            tilt: spots.tilt,
            settlement: spots.settlement,
            memberDisp: spots.memberDisp
        };
    }

    function listNdtFloorCodes(bldg) {
        if (!bldg || !bldg.id) return [];
        var prefix = bldg.id + '_';
        var floorCodes = [];
        var floors = typeof window.getBuildingAvailableFloors === 'function'
            ? window.getBuildingAvailableFloors(bldg) : [];
        floors.forEach(function (f) {
            if (f && f.floorCode && floorCodes.indexOf(f.floorCode) < 0) floorCodes.push(f.floorCode);
        });
        Object.keys((window.state && window.state.ndtData) || {}).forEach(function (key) {
            if (key.indexOf(prefix) !== 0) return;
            var code = key.slice(prefix.length);
            if (code && floorCodes.indexOf(code) < 0) floorCodes.push(code);
        });
        if (typeof window.listNdtFloorCodesForBuilding === 'function') {
            window.listNdtFloorCodesForBuilding(bldg.id).forEach(function (code) {
                if (code && floorCodes.indexOf(code) < 0) floorCodes.push(code);
            });
        }
        if (typeof window.sortFloorsLowToHigh === 'function') {
            floorCodes = window.sortFloorsLowToHigh(floorCodes.map(function (c) {
                return { floorCode: c, floorLabel: getFloorLabel(c, bldg) };
            })).map(function (f) { return f.floorCode; });
        }
        return floorCodes;
    }

    function ndtStrengthRatioCell(s) {
        if (!s || !s.ratioCount) return '-';
        return Math.round(s.ratioAvg) + '%' + (s.ratioMin != null && s.ratioMax != null && s.ratioMin !== s.ratioMax
            ? ' <span class="stats-ndt-sub">(' + Math.round(s.ratioMin) + '~' + Math.round(s.ratioMax) + '%)</span>'
            : '');
    }

    /** 부재실측: s(측정/설계 단면적) 범위·평균 + 등급별 개소, 아래에 평가 기준 */
    function renderNdtMeasureSection(root, payload) {
        if (!root) return;
        var combined = (ndtStats.ndtCombinedRows || function () { return { floors: [], overall: null }; })(payload, 'measure');
        var floors = combined.floors || [];
        var overall = combined.overall;
        var title = '부재실측';
        if (!floors.length && !overall) {
            root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3></div>'
                + '<p class="stats-empty">표시할 부재실측 측정값이 없습니다.</p>';
            return;
        }
        var lead = overall && ndtStats.formatMeasureHeadline ? ndtStats.formatMeasureHeadline('전체', overall.measure) : '';
        var rowHtml = function (label, s, trCls) {
            var countLabel = s.count + (s.pending ? ' <span class="stats-ndt-sub">(미산출 ' + s.pending + ')</span>' : '');
            var avg = s.ratioCount ? Number(s.ratioAvg).toFixed(1) + '%' : '-';
            return '<tr' + (trCls ? ' class="' + trCls + '"' : '') + '>'
                + '<th scope="row">' + esc(label) + '</th>'
                + '<td>' + countLabel + '</td>'
                + '<td class="stats-cell-hit">' + esc(ndtStats.formatSectionRatioRange(s)) + '</td>'
                + '<td class="stats-cell-sum">' + esc(avg) + '</td>'
                + '<td class="stats-cell-sum stats-ndt-grades">' + esc(ndtStats.formatGradeSpotCounts(s)) + '</td>'
                + '</tr>';
        };
        var body = floors.map(function (row) {
            var isCurrent = row.floorCode === payload.currentFloor;
            return rowHtml(row.floorLabel || row.label, row.measure, isCurrent ? 'stats-row-current' : '');
        }).join('');
        if (overall) body += rowHtml('전체', overall.measure, 'stats-ndt-total');
        root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3>'
            + (lead ? '<p class="stats-ndt-lead">' + esc(lead) + '</p>' : '')
            + '</div>'
            + '<div class="table-responsive stats-table-wrap"><table class="data-table stats-matrix-table stats-ndt-table">'
            + '<thead><tr><th>층</th><th>개소</th><th>s(측정/설계 단면적)</th><th>평균</th><th>등급별 개소</th></tr></thead>'
            + '<tbody>' + body + '</tbody></table></div>'
            + '<p class="stats-ndt-note">a: 100% ≤ s · b: 95% ≤ s &lt; 100% · c: 90% ≤ s &lt; 95% · d: 75% ≤ s &lt; 90% · e: s &lt; 75%'
            + '<br>* s = (측정 단면적 ÷ 설계 단면적) × 100%</p>';
    }

    function renderNdtStrengthSection(root, payload) {
        if (!root) return;
        var combined = (ndtStats.ndtCombinedRows || function () { return { floors: [], overall: null }; })(payload, 'strength');
        var floors = combined.floors || [];
        var overall = combined.overall;
        var title = '콘크리트 강도';
        var lead = '';
        if (overall && ndtStats.formatStrengthHeadline) {
            lead = ndtStats.formatStrengthHeadline('전체', overall.strength, '평균');
        }
        if (!floors.length && !overall) {
            root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3></div>'
                + '<p class="stats-empty">표시할 강도 측정값이 없습니다.</p>';
            return;
        }
        var formatRange = ndtStats.formatRange;
        var formatFixed = ndtStats.formatFixed;
        var formatGrade = ndtStats.formatGradeCounts;
        var rowHtml = function (label, s, trCls) {
            return '<tr' + (trCls ? ' class="' + trCls + '"' : '') + '>'
                + '<th scope="row">' + esc(label) + '</th>'
                + '<td>' + esc(s.count) + '</td>'
                + '<td class="stats-cell-hit">' + esc(formatRange(s.min, s.max, 1)) + '</td>'
                + '<td class="stats-cell-sum">' + esc(formatFixed(s.avg, 1)) + '</td>'
                + '<td>' + ndtStrengthRatioCell(s) + '</td>'
                + '<td>' + esc(formatGrade(s.grades)) + '</td>'
                + '</tr>';
        };
        var body = floors.map(function (row) {
            var isCurrent = row.floorCode === payload.currentFloor;
            return rowHtml(row.floorLabel || row.label, row.strength, isCurrent ? 'stats-row-current' : '');
        }).join('');
        if (overall) body += rowHtml('전체', overall.strength, 'stats-ndt-total');
        root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3>'
            + (lead ? '<p class="stats-ndt-lead">' + esc(lead) + '</p>' : '')
            + '</div>'
            + '<div class="table-responsive stats-table-wrap"><table class="data-table stats-matrix-table stats-ndt-table">'
            + '<thead><tr><th>층</th><th>건수</th><th>강도(MPa)</th><th>평균</th><th>측정/설계 평균</th><th>등급</th></tr></thead>'
            + '<tbody>' + body + '</tbody></table></div>';
    }

    function renderNdtCarbSection(root, payload) {
        if (!root) return;
        var combined = (ndtStats.ndtCombinedRows || function () { return { floors: [], overall: null }; })(payload, 'carbonation');
        var floors = combined.floors || [];
        var overall = combined.overall;
        var title = '탄산화';
        var lead = '';
        if (overall && ndtStats.formatCarbHeadline) {
            lead = ndtStats.formatCarbHeadline('전체', overall.carbonation, '평균');
        }
        if (!floors.length && !overall) {
            root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3></div>'
                + '<p class="stats-empty">표시할 탄산화 측정값이 없습니다.</p>';
            return;
        }
        var formatRange = ndtStats.formatRange;
        var formatFixed = ndtStats.formatFixed;
        var formatRangeWithAvg = ndtStats.formatRangeWithAvg;
        var rowHtml = function (label, c, trCls) {
            var remainCell = c.remainCount
                ? formatRangeWithAvg(c.remainMin, c.remainMax, c.remainAvg, 2)
                : '-';
            var lifeCell = c.lifeCount
                ? formatRangeWithAvg(c.lifeMin, c.lifeMax, c.lifeAvg, 0, '년')
                : '-';
            var coverCell = c.coverCount ? ndtStats.formatMmRange(c.coverMin, c.coverMax, 2) : '-';
            // 깊이가 피복의 몇 배인지 — 세부지침 등급표가 0.5D·0.75D·0.9D·1.0D로 나뉜다
            var ratioCell = ndtStats.formatCoverRatioRange(c) || '-';
            return '<tr' + (trCls ? ' class="' + trCls + '"' : '') + '>'
                + '<th scope="row">' + esc(label) + '</th>'
                + '<td>' + esc(c.count) + '</td>'
                + '<td class="stats-cell-hit">' + esc(formatRange(c.depthMin, c.depthMax, 1)) + '</td>'
                + '<td class="stats-cell-sum">' + esc(formatFixed(c.depthAvg, 1)) + '</td>'
                + '<td>' + esc(coverCell) + '</td>'
                + '<td class="stats-cell-hit">' + esc(ratioCell) + '</td>'
                + '<td>' + esc(remainCell) + '</td>'
                + '<td>' + esc(lifeCell) + '</td>'
                + '</tr>';
        };
        var body = floors.map(function (row) {
            var isCurrent = row.floorCode === payload.currentFloor;
            return rowHtml(row.floorLabel || row.label, row.carbonation, isCurrent ? 'stats-row-current' : '');
        }).join('');
        if (overall) body += rowHtml('전체', overall.carbonation, 'stats-ndt-total');
        root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3>'
            + (lead ? '<p class="stats-ndt-lead">' + esc(lead) + '</p>' : '')
            + '</div>'
            + '<div class="table-responsive stats-table-wrap"><table class="data-table stats-matrix-table stats-ndt-table">'
            + '<thead><tr><th>층</th><th>건수</th><th>깊이(mm)</th><th>평균</th><th>피복두께</th><th>깊이/피복</th><th>잔여피복(mm)</th><th>잔존수명</th></tr></thead>'
            + '<tbody>' + body + '</tbody></table></div>';
    }

    function renderNdtFireproofSection(root, payload) {
        if (!root) return;
        var combined = (ndtStats.ndtCombinedRows || function () { return { floors: [], overall: null }; })(payload, 'fireproof');
        var floors = combined.floors || [];
        var overall = combined.overall;
        var title = '내화피복두께';
        var lead = '';
        if (overall && ndtStats.formatFireproofHeadline) {
            lead = ndtStats.formatFireproofHeadline('전체', overall.fireproof, '평균');
        }
        if (!floors.length && !overall) {
            root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3></div>'
                + '<p class="stats-empty">표시할 내화피복 측정값이 없습니다.</p>';
            return;
        }
        var formatRange = ndtStats.formatRange;
        var formatFixed = ndtStats.formatFixed;
        var rowHtml = function (label, s, trCls) {
            var countLabel = s.count + (s.readingCount ? ' <span class="stats-ndt-sub">(' + s.readingCount + '개소)</span>' : '');
            return '<tr' + (trCls ? ' class="' + trCls + '"' : '') + '>'
                + '<th scope="row">' + esc(label) + '</th>'
                + '<td>' + countLabel + '</td>'
                + '<td class="stats-cell-hit">' + esc(ndtStats.formatMmRange(s.min, s.max, 2)) + '</td>'
                + '<td class="stats-cell-sum">' + esc(formatFixed(s.avg, 2)) + '</td>'
                + '<td class="stats-cell-hit">' + esc(ndtStats.formatCfRange(s)) + '</td>'
                + '</tr>';
        };
        var body = floors.map(function (row) {
            var isCurrent = row.floorCode === payload.currentFloor;
            return rowHtml(row.floorLabel || row.label, row.fireproof, isCurrent ? 'stats-row-current' : '');
        }).join('');
        if (overall) body += rowHtml('전체', overall.fireproof, 'stats-ndt-total');
        root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3>'
            + (lead ? '<p class="stats-ndt-lead">' + esc(lead) + '</p>' : '')
            + '</div>'
            + '<div class="table-responsive stats-table-wrap"><table class="data-table stats-matrix-table stats-ndt-table">'
            + '<thead><tr><th>층</th><th>건수</th><th>두께</th><th>평균</th><th>Cf(측정/설계·%)</th></tr></thead>'
            + '<tbody>' + body + '</tbody></table></div>';
    }

    /**
     * 기울기·부동침하·부재처짐 공통 표.
     * 이 셋은 값의 범위보다 **등급이 몇 개소냐**가 보고서에 들어가므로 등급 칸을 크게 잡는다.
     */
    function renderNdtGradeSpotSection(root, payload, kind, opts) {
        if (!root) return;
        opts = opts || {};
        var title = opts.title || '';
        var ratioHead = opts.ratioHead || '기울기(1/L)';
        var combined = (ndtStats.ndtCombinedRows || function () { return { floors: [], overall: null }; })(payload, kind);
        var floors = combined.floors || [];
        var overall = combined.overall;
        if (!floors.length && !overall) {
            root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3></div>'
                + '<p class="stats-empty">' + esc(opts.emptyText || ('표시할 ' + title + ' 측정값이 없습니다.')) + '</p>';
            return;
        }
        var lead = overall && ndtStats.formatGradeSpotHeadline
            ? ndtStats.formatGradeSpotHeadline('전체', opts.kindLabel || title, overall[kind], opts.deltaHead)
            : '';
        var rowHtml = function (label, s, trCls) {
            var countLabel = s.count + (s.pending ? ' <span class="stats-ndt-sub">(미산출 ' + s.pending + ')</span>' : '');
            return '<tr' + (trCls ? ' class="' + trCls + '"' : '') + '>'
                + '<th scope="row">' + esc(label) + '</th>'
                + '<td>' + countLabel + '</td>'
                + '<td class="stats-cell-hit">' + esc(ndtStats.formatDeltaRange(s)) + '</td>'
                + '<td class="stats-cell-hit">' + esc(ndtStats.formatTiltRatioRange(s)) + '</td>'
                + '<td class="stats-cell-sum stats-ndt-grades">' + esc(ndtStats.formatGradeSpotCounts(s)) + '</td>'
                + '</tr>';
        };
        var body = floors.map(function (row) {
            var isCurrent = row.floorCode === payload.currentFloor;
            return rowHtml(row.floorLabel || row.label, row[kind], isCurrent ? 'stats-row-current' : '');
        }).join('');
        if (overall) body += rowHtml('전체', overall[kind], 'stats-ndt-total');
        root.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(title) + '</h3>'
            + (lead ? '<p class="stats-ndt-lead">' + esc(lead) + '</p>' : '')
            + '</div>'
            + '<div class="table-responsive stats-table-wrap"><table class="data-table stats-matrix-table stats-ndt-table">'
            + '<thead><tr><th>층</th><th>개소</th><th>' + esc(opts.deltaHead || '변위량') + '</th><th>' + esc(ratioHead) + '</th><th>등급별 개소</th></tr></thead>'
            + '<tbody>' + body + '</tbody></table></div>';
    }

    function renderNdtStatsPanels(bldg) {
        var mount = ensureNdtStatsMount();
        if (!mount) return;
        if (!bldg || !ndtStats.buildNdtStatsPayload) {
            if (mount.measure) {
                mount.measure.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">부재실측</h3></div>'
                    + '<p class="stats-empty">건물을 선택하면 부재실측 통계를 볼 수 있습니다.</p>';
            }
            mount.strength.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">콘크리트 강도</h3></div>'
                + '<p class="stats-empty">건물을 선택하면 강도 통계를 볼 수 있습니다.</p>';
            mount.carb.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">탄산화</h3></div>'
                + '<p class="stats-empty">건물을 선택하면 탄산화 통계를 볼 수 있습니다.</p>';
            if (mount.fireproof) {
                mount.fireproof.innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">내화피복두께</h3></div>'
                    + '<p class="stats-empty">건물을 선택하면 내화피복 통계를 볼 수 있습니다.</p>';
            }
            // 2026-12-14 [I27] 기울기·부동침하·부재처짐도 비운다(예전엔 앞 건물 표가 남았다)
            [['tilt', '외벽 기울기'], ['settlement', '부동침하 기울기'], ['memberDisp', '부재처짐']].forEach(function (kv) {
                if (!mount[kv[0]]) return;
                mount[kv[0]].innerHTML = '<div class="stats-panel-head"><h3 class="stats-panel-title">' + esc(kv[1]) + '</h3></div>'
                    + '<p class="stats-empty">건물을 선택하면 ' + esc(kv[1]) + ' 통계를 볼 수 있습니다.</p>';
            });
            return;
        }
        var payload = ndtStats.buildNdtStatsPayload((window.state && window.state.ndtData) || {}, {
            buildingId: bldg.id,
            floorCodes: listNdtFloorCodes(bldg),
            getFloorLabel: function (code) { return getFloorLabel(code, bldg); },
            currentFloor: window.state && window.state.currentFloor
        });
        renderNdtMeasureSection(mount.measure, payload);
        renderNdtStrengthSection(mount.strength, payload);
        renderNdtCarbSection(mount.carb, payload);
        renderNdtFireproofSection(mount.fireproof, payload);
        renderNdtGradeSpotSection(mount.tilt, payload, 'tilt', {
            title: '외벽 기울기', kindLabel: '기울기', ratioHead: '기울기(1/L)', deltaHead: '변위량'
        });
        renderNdtGradeSpotSection(mount.settlement, payload, 'settlement', {
            title: '부동침하 기울기', kindLabel: '부동침하', ratioHead: '기울기(1/L)', deltaHead: '변위량'
        });
        renderNdtGradeSpotSection(mount.memberDisp, payload, 'memberDisp', {
            title: '부재처짐', kindLabel: '부재처짐', ratioHead: '처짐비(1/L)', deltaHead: '처짐량'
        });
    }

    /**
     * 통계는 이 기기에 있는 층 데이터로 센다. 동기화는 "지금 보는 층 + 고친 층"만 서버에서 받아서
     * 태블릿에서 안 열어 본 층은 빠지거나 옛 값이었다(2026-09-29 사용자 제보). 탭에 들어오면 먼저 있는
     * 값으로 그리고, 모든 층을 서버에서 받은 뒤 다시 그린다. 못 받으면 그 사실을 제목 아래에 적는다.
     */
    var statsFreshNote = '';
    var statsFreshBusy = false;

    function renderStatsFreshNote(metaEl) {
        var note = document.getElementById('statsFreshNote');
        if (!note && metaEl && metaEl.parentNode) {
            note = document.createElement('div');
            note.id = 'statsFreshNote';
            note.className = 'stats-fresh-note';
            metaEl.parentNode.insertBefore(note, metaEl.nextSibling);
        }
        if (!note) return;
        note.textContent = statsFreshNote;
        note.hidden = !statsFreshNote;
        note.classList.toggle('is-warning', statsFreshNote.indexOf('⚠') === 0);
    }

    function refreshStatsFloorsFromServer() {
        var bldg = window.state && window.state.currentBuilding;
        if (!bldg || !bldg.id || statsFreshBusy || typeof window.refreshBuildingFloorsFromServer !== 'function') return;
        var bldgId = bldg.id;
        statsFreshBusy = true;
        statsFreshNote = '모든 층 최신 데이터 받는 중…';
        renderStatsFreshNote(document.getElementById('statsBuildingMeta'));
        window.refreshBuildingFloorsFromServer(bldg).then(function (res) {
            if (res.ok || res.skipped === 'nologin' || res.skipped === 'nobuilding') statsFreshNote = '';
            else if (res.skipped === 'offline') statsFreshNote = '⚠ 오프라인이라 이 기기에 있는 층만 집계했습니다 — 안 열어 본 층은 빠지거나 예전 값일 수 있습니다.';
            else statsFreshNote = '⚠ 일부 층을 서버에서 받지 못했습니다(' + res.failed.map(function (c) { return getFloorLabel(c, bldg); }).join(', ') + ') — 그 층은 이 기기 값입니다.';
        }).catch(function (e) {
            console.warn('[통계] 전 층 받기 실패:', e);
            statsFreshNote = '⚠ 서버에서 층 데이터를 받지 못해 이 기기 값으로 집계했습니다.';
        }).then(function () {
            statsFreshBusy = false;
            var cur = window.state && window.state.currentBuilding;
            if (cur && cur.id === bldgId && window.state.currentTab === 'tab-stats') window.renderDefectStatsTab();
        });
    }

    /** 2026-12-14 [I27] 건물이 없을 때 — 앞 건물 카드·부재 패널·표가 남지 않게 빈 안내로 */
    function clearDefectStatsPanels() {
        var empty = '<p class="stats-empty">건물을 선택하면 결함 통계를 볼 수 있습니다.</p>';
        var cards = document.getElementById('statsSummaryCards');
        if (cards) cards.innerHTML = '';
        var comp = document.getElementById('statsComponentSection');
        if (comp) comp.innerHTML = empty;
        var lint = document.getElementById('statsLintSection');
        if (lint) lint.innerHTML = '';
        var head = document.getElementById('statsMatrixHead');
        var body = document.getElementById('statsMatrixBody');
        if (head) head.innerHTML = '';
        if (body) body.innerHTML = '<tr><td class="stats-empty">건물을 선택하면 결함 통계를 볼 수 있습니다.</td></tr>';
    }

    /** 2026-12-15 [U50] 상태조사 종류표·비파괴조사 표마다 「표 복사」 */
    function syncStatsCopyButtons() {
        var title = document.getElementById('statsPanelTitle');
        syncTableCopyButton(title && title.closest('.stats-panel-head'), document.getElementById('statsMatrixTable'), true);
        document.querySelectorAll('#tab-stats .stats-ndt-panel').forEach(function (panel) {
            syncTableCopyButton(panel.querySelector('.stats-panel-head'), panel.querySelector('table'), false);
        });
    }

    window.renderDefectStatsTab = function () {
        var bldg = window.state.currentBuilding;
        var titleEl = document.getElementById('statsBuildingTitle');
        var metaEl = document.getElementById('statsBuildingMeta');
        if (titleEl) titleEl.textContent = bldg ? (bldg.name || '결함 통계') : '결함 통계';
        if (metaEl) {
            if (!bldg) metaEl.textContent = '건물을 선택하면 층별·전체 결함 통계를 볼 수 있습니다.';
            else {
                var parts = [bldg.facilityGrade, bldg.inspectionType, bldg.inspectionYear, bldg.inspectionPeriod].filter(Boolean);
                metaEl.textContent = parts.join(' · ');
            }
        }

        renderStatsFreshNote(metaEl);
        syncCategoryChips();
        syncExcludeOpeningCheck(bldg);
        hideBinPopup(true);
        var payload = buildStatsPayload(bldg, getStatsOptions());
        if (payload) {
            renderSummaryCards(payload, document.getElementById('statsSummaryCards'));
            renderComponentCrackPanel(payload, document.getElementById('statsComponentSection'));
            renderLintPanel(payload, document.getElementById('statsLintSection'));
            renderMatrixTable(payload, statsView);
        } else {
            clearDefectStatsPanels();
        }
        renderNdtStatsPanels(bldg);
        syncStatsCopyButtons();
        renderEvalTable(bldg ? payload : null, ensureEvalMount(), bldg);
        updateHint(statsView, bldg);
        applyCategoryVisibility();
    };

    function bindStatsControlsOnce() {
        if (statsBound) return;
        statsBound = true;
        ensureCategoryChips();
        document.querySelectorAll('[data-stats-view]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                statsView = btn.getAttribute('data-stats-view') || 'floor';
                document.querySelectorAll('[data-stats-view]').forEach(function (b) {
                    var on = b === btn;
                    b.classList.toggle('active', on);
                    b.setAttribute('aria-pressed', on ? 'true' : 'false');
                });
                window.renderDefectStatsTab();
            });
        });
        ['statsExcludeGood', 'statsCurrentRoundOnly'].forEach(function (id) {
            var el = document.getElementById(id);
            if (el) el.addEventListener('change', function () { window.renderDefectStatsTab(); });
        });
        var openEl = document.getElementById('statsExcludeOpening');
        if (openEl) openEl.addEventListener('change', function () { saveExcludeOpeningCheck(); window.renderDefectStatsTab(); });
    }

    window.BSA.tabs['tab-stats'] = {
        id: 'tab-stats',
        title: '통계',
        features: [
            '대분류: 상태조사 / 비파괴조사 / 평가',
            '평가: 층 × 기둥·벽·큰보·작은보·슬래브, 균열폭 4구간 + 박리·박락·누수·철근노출 건수, 평가단위(층을 골라 묶기, 건물별 이 기기 저장), 표 복사',
            '건물 전체 결함 종류 집계',
            '층별 결함 종류 표 (현재 선택 층 강조)',
            '층묶음 보기: 지하·지상·옥상·부대 구역별 집계',
            '전체 보기: 건물 합산 결함 종류',
            '상태조사 종류표·비파괴조사 표: 표 복사(탭 구분, 한글·엑셀 붙여넣기)',
            '정밀안전점검 시 층 구역 묶음 분석',
            '상태양호 제외 · 금회차만 필터',
            '구조체/비구조체/마감재 요약 카드',
            '구조 부재(기둥·보(G)·보(B)·G/B 미지정 보·슬래브·RC벽체·조적벽체) 클릭 시 층별 최대 균열폭 표시',
            '경사·수직·수평균열은 "균열"로 통합 집계',
            '비파괴조사: 층별과 전체를 한 표에 (층묶음·보기 칩 없음)',
            '부재실측: s(측정/설계 단면적) 범위·평균, a~e 등급별 개소',
            '콘크리트 강도: 범위·평균·측정강도/설계강도 평균·등급',
            '탄산화: 깊이 범위·평균, 잔여피복·잔존수명은 범위와 평균',
            '내화피복두께: 부재당 최대 6개소 한 평균, 층별·전체 범위·평균'
        ],
        ownerHint: 'js/tabs/stats.js',
        enter: function () {
            bindStatsControlsOnce();
            function refreshStats() {
                if (typeof window.renderDefectStatsTab === 'function') window.renderDefectStatsTab();
            }
            if (window.BSA && window.BSA.performance && typeof window.BSA.performance.scheduleTabRefresh === 'function') {
                window.BSA.performance.scheduleTabRefresh(function () { refreshStats(); });
            } else {
                refreshStats();
                setTimeout(refreshStats, 120);
            }
            // 있는 값으로 먼저 그리고, 모든 층을 서버에서 받은 뒤 다시 그린다
            refreshStatsFloorsFromServer();
        }
    };

    document.addEventListener('DOMContentLoaded', bindStatsControlsOnce);
})();
