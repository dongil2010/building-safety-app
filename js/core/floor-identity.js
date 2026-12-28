/**
 * 층 코드/라벨/순서.
 * 사용자가 직접 입력한 이름(지하주차장-1 등)과 등록·드래그 순서는
 * 파일명 자동인식·저층→고층 정렬이 덮어쓰지 않는다.
 */
(function (root) {
    'use strict';

    function asText(value) {
        return value == null ? '' : String(value).trim();
    }

    /** 이름 비교용: 공백·붙임표·밑줄·가운뎃점·점·빗금 무시 (「외부-정면」·「외부 좌측면」·「외 부」 모두 같게) */
    function squashName(text) {
        return asText(text).replace(/[\s\-_\u00b7.\/]+/g, '');
    }

    /** 2026-12-07 부대시설은 외부가 아니다 — 이름에 외부·입면이 같이 있거나 코드가 EXT_… 여도 */
    function isFacilityName(text) {
        return squashName(text).indexOf('부대시설') >= 0;
    }

    /** 코드(키) 규칙: EXT · EXT_n · 이름에 외부/입면이 들어간 코드 */
    function isExteriorKey(code) {
        const raw = asText(code);
        if (!raw || isFacilityName(raw)) return false;
        const c = raw.toUpperCase();
        if (c === 'EXT' || c.indexOf('EXT_') === 0) return true;
        const q = squashName(raw);
        return q.indexOf('외부') >= 0 || q.indexOf('입면') >= 0;
    }

    /** 화면에 보이는 이름(바꾼 이름 포함)에 「외부」가 들어 있나 */
    function labelMarksExterior(label) {
        return !isFacilityName(label) && squashName(label).indexOf('외부') >= 0;
    }

    /**
     * 「외부 도면인가」 단 하나의 판정 — 코드 규칙 또는 표시 이름에 외부.
     * 층 코드는 이름을 바꿔도 그대로라서, 이름만 바꾼 층(2F → 「외부-정면」)도 이름으로 알아본다.
     */
    function isExteriorFloor(code, label) {
        if (isFacilityName(label)) return false;
        return isExteriorKey(code) || labelMarksExterior(label);
    }

    function isParkingZoneName(text) {
        return /주차/.test(asText(text));
    }

    function isStandardFloorCode(code) {
        const raw = asText(code);
        if (!raw || isFacilityName(raw)) return false;
        const c = raw.toUpperCase();
        if (c === 'EXT' || c.indexOf('EXT_') === 0 || raw.indexOf('외부') >= 0) return true;
        if (c === 'ROOF' || c === 'PH' || c === 'PH_ROOF' || /^PH\d+$/.test(c)) return true;
        if (/^B[\s_-]*\d+\s*F?$/.test(c)) return true;
        if (/^\d+\s*F$/.test(c)) return true;
        if (/^지하\s*\d+\s*층?$/.test(raw)) return true;
        if (/^지상\s*\d+\s*층?$/.test(raw)) return true;
        return false;
    }

    /** 지하 1층 / B1F 만. "지하주차장-1" 은 해당 없음 */
    function parseBasementNumber(text) {
        const raw = asText(text);
        if (!raw || isParkingZoneName(raw)) return null;
        const c = raw.toUpperCase();
        let m = c.match(/^B[\s_-]*([0-9]{1,2})\s*F?$/);
        if (m) return parseInt(m[1], 10);
        m = raw.match(/^지하\s*([0-9]{1,2})\s*층?$/);
        if (m) return parseInt(m[1], 10);
        m = c.match(/^B\s*([0-9]+)\s*F$/);
        if (m) return parseInt(m[1], 10);
        if (/B\s*\d+/.test(c) && /지하\s*([0-9]{1,2})\s*층/.test(raw)) {
            return parseInt(raw.match(/지하\s*([0-9]{1,2})\s*층/)[1], 10);
        }
        return null;
    }

    function parseGroundNumber(text) {
        const raw = asText(text);
        if (!raw || isParkingZoneName(raw)) return null;
        const c = raw.toUpperCase();
        let m = c.match(/^([0-9]{1,2})\s*F$/);
        if (m) return parseInt(m[1], 10);
        m = raw.match(/^지상\s*([0-9]{1,2})\s*층?$/);
        if (m) return parseInt(m[1], 10);
        return null;
    }

    function rankFromCode(code) {
        const raw = asText(code);
        if (!raw) return 0;
        const c = raw.toUpperCase();
        const extSerialRank = c.match(/^EXT_(\d+)$/) || raw.match(/^외부\s*(\d+)$/);
        if (extSerialRank) return 10000 + parseInt(extSerialRank[1], 10);
        if (c.indexOf('EXT') >= 0 || raw.indexOf('외부') >= 0) return 10000;
        // 2026-10-16 지붕층(옥상과 다른 층)은 옥상·옥탑·옥탑 지붕 위, 맨 위
        if (typeof root.isStandaloneRoofDeckText === 'function' && root.isStandaloneRoofDeckText(raw)) return 9993;
        // 옥상지붕층: 옥상(9990) 위, 옥탑(9991) 아래
        if (typeof root.isRoofTopDeckText === 'function' && root.isRoofTopDeckText(raw)) return 9990.5;
        if (typeof root.resolveRoofFloorFromText === 'function') {
            const roof = root.resolveRoofFloorFromText(raw);
            if (roof) {
                // 2026-10-16 옥탑1층 < 옥탑2층 (둘 다 옥탑층 순위였음). 옥탑 지붕층(9992)보다는 아래
                const idx = (roof.code === 'PH' && typeof root.parseRooftopIndex === 'function') ? root.parseRooftopIndex(raw) : null;
                return idx ? roof.rank + idx / 100 : roof.rank;
            }
        }
        const b = parseBasementNumber(raw);
        if (b != null) return -b;
        const bw = basementWordRank(raw);
        if (bw != null) return bw;
        const g = parseGroundNumber(raw);
        if (g != null) return g;
        const lg = looseGroundNumber(raw);
        if (lg != null) return lg;
        const fMatch = c.match(/^([0-9]+)\s*F/);
        if (fMatch && isStandardFloorCode(raw)) return parseInt(fMatch[1], 10);
        return 0;
    }

    /** 번호 없는 지하: 반지하(-0.5)·지하층(-1). 지하주차장 같은 이름은 해당 없음 */
    function basementWordRank(text) {
        const q = squashName(text);
        if (/^반지하(층)?$/.test(q)) return -0.5;
        if (/^지하(층)?$/.test(q)) return -1;
        return null;
    }

    /** 「3층」 「3 층」처럼 지상 표시 없는 층 — 순서에만 쓴다(이름·코드는 바꾸지 않음) */
    function looseGroundNumber(text) {
        const m = asText(text).match(/^([0-9]{1,2})\s*층$/);
        return m ? parseInt(m[1], 10) : null;
    }

    function isOrderableName(text) {
        return parseBasementNumber(text) != null || basementWordRank(text) != null
            || parseGroundNumber(text) != null || looseGroundNumber(text) != null;
    }

    function labelFromCode(code) {
        const raw = asText(code);
        if (!raw) return '1F';
        const c = raw.toUpperCase();
        const serial = c.match(/^EXT_(\d+)$/);
        if (serial) return '외부' + serial[1] + ' (EXT_' + serial[1] + ')';
        const extNum = raw.match(/^외부\s*(\d+)$/);
        if (extNum) return '외부' + extNum[1] + ' (EXT_' + extNum[1] + ')';
        const defs = root.EXT_DIRECTION_DEFS || [];
        for (let i = 0; i < defs.length; i++) {
            if (defs[i] && defs[i].code === c) return defs[i].label;
        }
        if (c === 'EXT' || raw === '외부') return '건축물 외부 (EXT)';
        if (raw.indexOf('외부') >= 0) return raw;
        if (typeof root.resolveRoofFloorFromText === 'function') {
            const roof = root.resolveRoofFloorFromText(raw);
            if (roof) {
                const ri = roof.code === 'PH' && typeof root.parseRooftopIndex === 'function' ? root.parseRooftopIndex(raw) : null;
                if (ri) return raw.indexOf('옥탑') >= 0 ? raw : '옥탑' + ri + '층 (' + raw + ')';
                return roof.label;
            }
        }
        const b = parseBasementNumber(raw);
        if (b != null) {
            const codeLabel = /^B/i.test(c) ? c : ('B' + b + 'F');
            return '지하 ' + b + '층 (' + codeLabel + ')';
        }
        const g = parseGroundNumber(raw);
        if (g != null) return '지상 ' + g + '층 (' + g + 'F)';
        if (/^B\s*([0-9]+)/.test(c) && isStandardFloorCode(raw)) {
            return '지하 ' + c.match(/([0-9]+)/)[1] + '층 (' + c + ')';
        }
        if (/([0-9]+)\s*F/.test(c) && isStandardFloorCode(raw)) {
            return '지상 ' + c.match(/([0-9]+)/)[1] + '층 (' + c + ')';
        }
        return raw;
    }

    function normalizeUserLabel(code, label) {
        const raw = asText(code);
        const given = asText(label);
        if (!raw) return given;
        if (!given) return labelFromCode(raw);
        const upper = raw.toUpperCase();
        const mangled = [
            raw + '층',
            raw + '층 (' + raw + ')',
            upper + '층',
            upper + '층 (' + upper + ')'
        ];
        if (mangled.indexOf(given) >= 0) return raw;
        return given;
    }

    function lookupFloorLabel(code, bldg) {
        const raw = asText(code);
        if (bldg && Array.isArray(bldg.floorsList)) {
            for (let i = 0; i < bldg.floorsList.length; i++) {
                const f = bldg.floorsList[i];
                if (f && String(f.floorCode) === raw && f.floorLabel) {
                    return normalizeUserLabel(raw, f.floorLabel);
                }
            }
        }
        return labelFromCode(raw);
    }

    /**
     * 표준 층(B2F·1F 등)끼리만 저층→고층. 직접 입력 이름은 원래 순서 유지.
     */
    function isRoofFamilyText(code) {
        if (typeof root.isStandaloneRoofDeckText === 'function' && root.isStandaloneRoofDeckText(asText(code))) return true;
        if (typeof root.isRoofTopDeckText === 'function' && root.isRoofTopDeckText(asText(code))) return true;
        return typeof root.resolveRoofFloorFromText === 'function' && !!root.resolveRoofFloorFromText(asText(code));
    }

    function entryCode(f) {
        return asText(f && typeof f === 'object' ? f.floorCode : f);
    }
    function entryLabel(f) {
        return f && typeof f === 'object' ? asText(f.floorLabel) : '';
    }
    function isExteriorEntry(f) {
        return isExteriorFloor(entryCode(f), entryLabel(f));
    }
    /** 순서값: 이름만 「외부…」로 바꾼 층은 코드와 상관없이 외부 자리(10000) */
    function rankForEntry(f) {
        const code = entryCode(f);
        if (!isExteriorKey(code) && labelMarksExterior(entryLabel(f))) return 10000;
        return rankFromCode(code);
    }

    function sortFloorsLowToHigh(floorsList) {
        if (!Array.isArray(floorsList)) return [];
        const items = floorsList.map(function (f, i) {
            return { f: f, i: i };
        });
        items.sort(function (a, b) {
            const aCode = entryCode(a.f);
            const bCode = entryCode(b.f);
            // 2026-10-16 직접 입력한 옥탑1층·옥탑2층·RF도 지하 < 지상 < 옥상·옥탑 순서에 끼운다
            // 2026-10-26 반지하·지하층·「3층」·지붕층·이름이 외부인 층도 같은 순서에 끼운다
            const aStd = isStandardFloorCode(aCode) || isRoofFamilyText(aCode) || isOrderableName(aCode) || isExteriorEntry(a.f);
            const bStd = isStandardFloorCode(bCode) || isRoofFamilyText(bCode) || isOrderableName(bCode) || isExteriorEntry(b.f);
            if (aStd && bStd) return rankForEntry(a.f) - rankForEntry(b.f);
            return a.i - b.i;
        });
        return items.map(function (x) { return x.f; });
    }

    /**
     * 화면 목록용(위→아래): 지붕층·옥상·옥탑 맨 위 → 지상 높은 층 → 낮은 층 → 지하 → (외부는 예전처럼 맨 끝).
     * 저장·출력 순서(저층→고층)는 그대로 두고, 보여 줄 때만 뒤집는다.
     * ascendingList: sortFloorsLowToHigh 결과(또는 같은 방향의 목록)
     */
    function displayOrderFromAscending(ascendingList) {
        const rest = [];
        const ext = [];
        (ascendingList || []).forEach(function (f) { (isExteriorEntry(f) ? ext : rest).push(f); });
        return rest.reverse().concat(ext);
    }
    function sortFloorsForDisplay(floorsList) {
        return displayOrderFromAscending(sortFloorsLowToHigh(floorsList));
    }

    /**
     * 비파괴조사 결과표·위치도에 넣을 층 코드.
     * floorsList만 보면 드롭다운에는 있는 캣워크 같은 추가 도면 층이 빠진다.
     */
    function listFloorCodesForNdtReport(bldg, extraKeyMaps) {
        const codes = [];
        const seen = {};
        const add = function (fc) {
            const c = asText(typeof fc === 'string' ? fc : (fc && fc.floorCode));
            if (!c || seen[c]) return;
            seen[c] = true;
            codes.push(c);
        };
        (bldg && bldg.floorsList || []).forEach(add);
        (bldg && bldg.drawingFloorCodes || []).forEach(add);
        Object.keys((bldg && bldg.floorDrawings) || {}).forEach(add);
        Object.keys((bldg && bldg.floorDrawingPdfs) || {}).forEach(add);
        Object.keys((bldg && bldg.floorDrawingTiers) || {}).forEach(add);
        Object.keys((bldg && bldg.floorDrawingSources) || {}).forEach(add);
        const prefix = (bldg && bldg.id) ? String(bldg.id) + '_' : '';
        (extraKeyMaps || []).forEach(function (map) {
            Object.keys(map || {}).forEach(function (k) {
                if (!prefix) return;
                if (String(k).indexOf(prefix) === 0) add(String(k).slice(prefix.length));
            });
        });
        return codes;
    }

    function mapEntryHasNdtPayload(val) {
        if (Array.isArray(val)) return val.length > 0;
        return !!val;
    }

    /**
     * ndtData/변위/ndtImages에 실제로 내용이 있는 층만.
     * 빈 배열 키는 빼고, 도면 톰스톤과 무관하게 보고서 합본에 넣어야 하는 잔여 키를 찾는다.
     */
    function listNdtPayloadFloorCodes(buildingId, extraKeyMaps) {
        const prefix = buildingId ? String(buildingId) + '_' : '';
        const out = [];
        const seen = {};
        if (!prefix) return out;
        (extraKeyMaps || []).forEach(function (map) {
            Object.keys(map || {}).forEach(function (k) {
                if (String(k).indexOf(prefix) !== 0) return;
                const c = String(k).slice(prefix.length);
                if (!c || seen[c]) return;
                if (!mapEntryHasNdtPayload(map[k])) return;
                seen[c] = true;
                out.push(c);
            });
        });
        return out;
    }

    /** 도면을 지워도 그 층 비파괴 데이터가 있으면 보고서에서 빼지 않는다. */
    function keepNdtFloorCode(code, isDeletedDrawing, hasNdtPayload) {
        if (!code) return false;
        if (hasNdtPayload) return true;
        return !isDeletedDrawing;
    }

    /**
     * preferred(사용자가 저장한 floorsList) 순서를 최우선.
     * 목록에 없는 새 표준 층만 뒤에 저층→고층으로 붙인다.
     */
    function assembleFloors(preferredList, extras) {
        const map = {};
        const add = function (code, label) {
            const c = asText(code);
            if (!c || c === 'ROUND_SKETCH_MEMO') return; // 회차 손글씨 메모 자리는 층이 아님
            if (!map[c]) {
                map[c] = {
                    floorCode: c,
                    floorLabel: normalizeUserLabel(c, label || labelFromCode(c))
                };
            } else if (label) {
                map[c].floorLabel = normalizeUserLabel(c, label);
            }
        };
        (preferredList || []).forEach(function (f) {
            if (!f) return;
            if (typeof f === 'string') add(f, '');
            else add(f.floorCode, f.floorLabel);
        });
        (extras || []).forEach(function (f) {
            if (!f) return;
            if (typeof f === 'string') add(f, '');
            else add(f.floorCode, f.floorLabel);
        });
        const ordered = [];
        const seen = {};
        (preferredList || []).forEach(function (f) {
            const c = asText(typeof f === 'string' ? f : (f && f.floorCode));
            if (!c || seen[c] || !map[c]) return;
            seen[c] = true;
            ordered.push(map[c]);
        });
        const rest = [];
        Object.keys(map).forEach(function (c) {
            if (!seen[c]) rest.push(map[c]);
        });
        const restStd = rest.every(function (f) { return isStandardFloorCode(f.floorCode); });
        const restOrdered = restStd ? sortFloorsLowToHigh(rest) : rest;
        return ordered.concat(restOrdered);
    }

    function stemFromFilename(fileName) {
        return asText(String(fileName || '').replace(/\.[^/.]+$/, '')) || '도면';
    }

    function parseCustomStemFromFilename(fileName) {
        const stem = stemFromFilename(fileName);
        if (!stem) return null;
        if (isParkingZoneName(stem) || !isStandardFloorCode(stem)) {
            if (isParkingZoneName(stem)) {
                return { rank: 0, floorCode: stem, floorLabel: stem, matched: true };
            }
        }
        return null;
    }

    /**
     * 파일명에서 층을 못 알아낸 경우 1F로 몰지 않고, 파일 이름(확장자 제외)을 층 코드로 쓴다.
     * IMG_001.jpg / 도면.jpg 가 기존 1F 도면을 덮어쓰던 문제 방지.
     */
    function unmatchedFloorFromFilename(fileName) {
        const stem = stemFromFilename(fileName);
        return { rank: 0, floorCode: stem, floorLabel: stem, matched: false };
    }

    /**
     * 직접 입력(커스텀) 층만 고유화. 1F·B1F 등 표준 코드는 같은 층 교체로 둔다.
     */
    function uniquifyCustomFloorCode(baseCode, usedCodes) {
        const base = asText(baseCode) || '도면';
        if (isStandardFloorCode(base)) return base;
        const used = new Set();
        (usedCodes || []).forEach(function (c) {
            if (c != null && String(c)) used.add(String(c));
        });
        if (!used.has(base)) return base;
        var n = 2;
        var next = base + '-' + n;
        while (used.has(next)) {
            n += 1;
            next = base + '-' + n;
        }
        return next;
    }

    function isExteriorLikeCode(code) {
        const raw = asText(code);
        if (!raw) return false;
        if (isExteriorKey(raw)) return true;
        return typeof root.isExteriorFloorCode === 'function' ? !!root.isExteriorFloorCode(raw) : false;
    }

    /**
     * 건축물 외부 결함위치도에 넣을 도면 코드들.
     *
     * 상태조사표는 외부 하나(EXT)로 합치지만 도면은 현장마다 다르게 쓴다.
     *  - 배치도 한 장에 몰아서 찍는 경우 → 핀이 EXT에 있다
     *  - 입면도(정면·배면·좌측·우측)에 나눠 찍는 경우 → 핀이 EXT_S·EXT_BACK… 에 있다
     * 예전에는 위치도가 EXT 코드 하나만 봐서, 입면도에 나눠 찍으면 외부 위치도가
     * 통째로 빠졌다. 두 방식 모두 되도록 결함이 있는 코드를 전부 돌려준다.
     *
     * hasDefects: (code) => boolean — 그 코드에 결함(핀)이 있는지
     * 결함이 있는 코드가 하나도 없으면 후보를 그대로 돌려준다(도면만 있어도 넣게).
     */
    var ELEVATION_DIR_WORDS = [
        '정배좌우면도', '정배좌우면', '정배좌우', '좌우측면도', '좌우측면', '정면배면',
        '정배면도', '좌우면도', '정배면', '좌우면',
        '정면도', '배면도', '후면도',
        '정면', '배면', '후면', '좌측면', '우측면', '좌측', '우측',
        '정배', '좌우',
        '북측면', '남측면', '동측면', '서측면',
        '북측', '남측', '동측', '서측', '북면', '남면', '동면', '서면',
        '입면도', '입면', '파사드', '외벽', '건축물외부', '건축물 외부', '외부'
    ];

    function textHasElevationDirection(text) {
        const raw = asText(text);
        if (!raw) return false;
        for (var i = 0; i < ELEVATION_DIR_WORDS.length; i++) {
            const w = ELEVATION_DIR_WORDS[i];
            if (w === '외부' || w === '건축물 외부' || w === '건축물외부' || w === '외벽' || w === '파사드' || w === '입면' || w === '입면도') continue;
            if (raw.indexOf(w) >= 0) return true;
        }
        return false;
    }

    /** 정·배·좌·우(4면) 또는 정배/좌우(2면)처럼 입면으로 나뉜 외부 도면인지 */
    function isElevationFamilyFloor(code, label) {
        const rawCode = asText(code);
        const rawLabel = asText(label);
        if (isFacilityName(rawCode) || isFacilityName(rawLabel)) return false;
        if (textHasElevationDirection(rawCode + ' ' + rawLabel)) return true;
        if (isExteriorLikeCode(rawCode) || isExteriorLikeCode(rawLabel)) return true;
        return false;
    }

    /**
     * 같은 외부 묶음 이름. 정면·배면·좌우 같은 방향 말은 빼고, 본관동/신관동 같은 이름만 남긴다.
     * 이름 없이 외부1·정면만 있으면 빈 문자열(그 동의 기본 외부 묶음).
     */
    function elevationGroupStem(code, label) {
        var text = asText(label) || asText(code);
        text = text.replace(/\([^)]*\)/g, ' ');
        text = text.replace(/EXT[_\s-]?(FRONT|BACK|LEFT|RIGHT|N|E|S|W|\d+)/gi, ' ');
        text = text.replace(/\bEXT\b/gi, ' ');
        const words = ELEVATION_DIR_WORDS.slice().sort(function (a, b) { return b.length - a.length; });
        words.forEach(function (w) {
            text = text.split(w).join(' ');
        });
        text = text.replace(/[_\-·./,]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (/^\d+$/.test(text)) return '';
        return text;
    }

    function isExteriorPlanFloor(code, label) {
        const c = asText(code).toUpperCase();
        if (c !== 'EXT') return false;
        return !textHasElevationDirection(asText(label) + ' ' + asText(code));
    }

    /**
     * 지금 도면과 같은 동의 같은 이름 외부 입면만 돌려준다.
     * 다른 동은 호출하는 쪽이 건물 id로 이미 갈라 둔다.
     * 평면도 한 장(EXT)은 정·배·좌·우 묶음에 넣지 않는다.
     */
    function groupElevationFloors(floors, floorCode) {
        const focus = asText(floorCode);
        const list = floors || [];
        var self = null;
        list.forEach(function (f) {
            if (f && asText(f.floorCode) === focus) self = f;
        });
        const selfLabel = self ? asText(self.floorLabel) : focus;
        if (!isElevationFamilyFloor(focus, selfLabel)) return focus ? [focus] : [];
        const stem = elevationGroupStem(focus, selfLabel);
        const focusIsPlan = isExteriorPlanFloor(focus, selfLabel);
        const out = [];
        list.forEach(function (f) {
            if (!f || !asText(f.floorCode)) return;
            const code = asText(f.floorCode);
            const label = asText(f.floorLabel) || code;
            if (!isElevationFamilyFloor(code, label)) return;
            if (isExteriorPlanFloor(code, label) !== focusIsPlan) return;
            if (elevationGroupStem(code, label) !== stem) return;
            if (out.indexOf(code) < 0) out.push(code);
        });
        if (!out.length && focus) out.push(focus);
        return out;
    }

    function exteriorLocationMapCodes(baseCode, exteriorCodes, hasDefects) {
        const codes = [];
        const push = function (c) {
            const code = asText(c);
            if (code && codes.indexOf(code) < 0) codes.push(code);
        };
        push(baseCode);
        (exteriorCodes || []).forEach(push);
        if (!codes.length) return [];
        if (typeof hasDefects !== 'function') return codes;
        const withDefects = codes.filter(function (code) {
            try { return !!hasDefects(code); } catch (_e) { return false; }
        });
        return withDefects.length ? withDefects : codes;
    }

    function usedCodeSet(usedCodes) {
        const used = new Set();
        (usedCodes || []).forEach(function (c) {
            if (c != null && String(c)) used.add(String(c));
        });
        return used;
    }

    /** 외부1·외부2… (코드 EXT_1·EXT_2). 정배좌우로 강제하지 않고 도면 장수대로 붙인다. */
    function allocateNextExteriorSerial(usedCodes) {
        const used = usedCodeSet(usedCodes);
        var n;
        for (n = 1; n <= 99; n++) {
            var code = 'EXT_' + n;
            var label = '외부' + n;
            if (!used.has(code) && !used.has(label) && !used.has('외부 ' + n)) {
                return { floorCode: code, floorLabel: label, rank: 10000 + n };
            }
        }
        code = 'EXT_' + Date.now();
        return { floorCode: code, floorLabel: code, rank: 10000 };
    }

    function parseExteriorSerialNumber(text) {
        const raw = asText(text);
        if (!raw) return null;
        var m = raw.match(/외부\s*[_\-]?\s*(\d{1,2})(?!\d)/);
        if (!m) m = raw.toUpperCase().match(/(?:^|[^A-Z0-9])EXT[_\s\-]*([0-9]{1,2})(?![A-Z0-9])/);
        if (!m) return null;
        var n = parseInt(m[1], 10);
        if (!(n >= 1 && n <= 99)) return null;
        return n;
    }

    /**
     * 업로드 한 장의 층 코드를 확정.
     * 인식 실패(matched:false)만 기존·같은 배치 코드와 겹치지 않게 고유화한다.
     * 외부는 정배좌우 강제 대신 EXT_1·EXT_2(표시: 외부1·2)로 붙이고, 같은 코드 충돌도 다음 번호로 넘긴다.
     */
    function assignParsedFloorForUpload(parsed, usedCodes) {
        const src = parsed || {};
        const matched = !!src.matched;
        var code = asText(src.floorCode) || '도면';
        var label = asText(src.floorLabel) || code;
        var rank = typeof src.rank === 'number' ? src.rank : 0;
        const used = usedCodeSet(usedCodes);

        if (src.exteriorSerial || code === 'EXT_SERIAL') {
            const alloc = allocateNextExteriorSerial(usedCodes);
            return { rank: alloc.rank, floorCode: alloc.floorCode, floorLabel: alloc.floorLabel, matched: true };
        }

        if (isExteriorLikeCode(code) && used.has(code)) {
            const alloc = allocateNextExteriorSerial(usedCodes);
            return { rank: alloc.rank, floorCode: alloc.floorCode, floorLabel: alloc.floorLabel, matched: true };
        }

        // 부대시설 파일은 이름 그대로 새 층(층을 다시 고를 필요 없음). 같은 이름이 있으면 덮어쓰지 않고 -2
        if (!matched || src.facility) {
            code = uniquifyCustomFloorCode(code, usedCodes);
            label = code;
        }
        return {
            rank: rank,
            floorCode: code,
            floorLabel: label,
            matched: matched || !!src.facility
        };
    }

    var api = {
        isParkingZoneName: isParkingZoneName,
        isStandardFloorCode: isStandardFloorCode,
        parseBasementNumber: parseBasementNumber,
        parseGroundNumber: parseGroundNumber,
        rankFromCode: rankFromCode,
        labelFromCode: labelFromCode,
        normalizeUserLabel: normalizeUserLabel,
        lookupFloorLabel: lookupFloorLabel,
        sortFloorsLowToHigh: sortFloorsLowToHigh,
        sortFloorsForDisplay: sortFloorsForDisplay,
        displayOrderFromAscending: displayOrderFromAscending,
        isFacilityName: isFacilityName,
        isExteriorKey: isExteriorKey,
        labelMarksExterior: labelMarksExterior,
        isExteriorFloor: isExteriorFloor,
        squashName: squashName,
        basementWordRank: basementWordRank,
        assembleFloors: assembleFloors,
        listFloorCodesForNdtReport: listFloorCodesForNdtReport,
        listNdtPayloadFloorCodes: listNdtPayloadFloorCodes,
        keepNdtFloorCode: keepNdtFloorCode,
        stemFromFilename: stemFromFilename,
        parseCustomStemFromFilename: parseCustomStemFromFilename,
        unmatchedFloorFromFilename: unmatchedFloorFromFilename,
        uniquifyCustomFloorCode: uniquifyCustomFloorCode,
        isExteriorLikeCode: isExteriorLikeCode,
        isElevationFamilyFloor: isElevationFamilyFloor,
        elevationGroupStem: elevationGroupStem,
        groupElevationFloors: groupElevationFloors,
        exteriorLocationMapCodes: exteriorLocationMapCodes,
        allocateNextExteriorSerial: allocateNextExteriorSerial,
        parseExteriorSerialNumber: parseExteriorSerialNumber,
        assignParsedFloorForUpload: assignParsedFloorForUpload
    };

    root.BSA = root.BSA || {};
    root.BSA.floorIdentity = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
