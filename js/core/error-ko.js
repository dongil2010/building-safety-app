/**
 * 2026-12-13 I9 — 영문 예외 메시지를 현장 사용자가 읽을 수 있는 한글 원인 안내로 바꾼다.
 * 도면·사진·벡터 PDF가 실패할 때 「QuotaExceededError」「Failed to fetch」 같은 영문 대신
 * 「기기 저장공간 부족」「네트워크 연결 확인」 등을 보여 준다. 모르는 오류는 원문을 괄호로 덧붙인다.
 * 브라우저(window.describeErrorKo)·node(테스트) 공용.
 */
(function (root) {
    'use strict';

    var RULES = [
        { re: /quota|QuotaExceeded|storage.*full|NS_ERROR_DOM_QUOTA|disk.*full|no space/i,
            msg: '기기 저장공간이 부족합니다. 안 쓰는 사진·파일을 지우거나 오래된 현장을 정리한 뒤 다시 시도해 주세요.' },
        { re: /Failed to fetch|NetworkError|network ?error|ERR_INTERNET|ERR_NETWORK|net::|Load failed|offline|unavailable|ECONN|ETIMEDOUT|timed? ?out|timeout|deadline-exceeded/i,
            msg: '네트워크 연결이 불안정합니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.' },
        { re: /PasswordException|password|encrypt/i,
            msg: '암호가 걸린 PDF는 열 수 없습니다. 암호를 푼 PDF로 다시 올려 주세요.' },
        { re: /InvalidPDF|Invalid PDF|corrupt|damaged|bad XRef|MissingPDF|FormatError|Unexpected end|unknown format/i,
            msg: '파일이 손상되었거나 지원하지 않는 형식입니다. 원본 파일을 다시 저장해 올려 주세요.' },
        { re: /permission[- ]denied|insufficient permissions|unauthorized|unauthenticated|403/i,
            msg: '권한이 없습니다. 다시 로그인하거나 관리자에게 권한을 확인해 주세요.' },
        { re: /out of memory|allocation failed|RangeError: Invalid array length|Maximum call stack|canvas.*(too large|exceed)/i,
            msg: '파일이 너무 커서 기기 메모리가 부족합니다. 다른 앱을 닫거나 크기를 줄인 파일로 다시 시도해 주세요.' },
        { re: /decode|EncodingError|image.*(load|corrupt)|onerror/i,
            msg: '이미지를 읽지 못했습니다. 다른 사진으로 다시 시도해 주세요.' },
        { re: /abort|AbortError|cancel/i,
            msg: '작업이 취소되었습니다.' }
    ];

    function rawText(err) {
        if (err == null) return '';
        if (typeof err === 'string') return err;
        var parts = [];
        if (err.name) parts.push(String(err.name));
        if (err.code) parts.push(String(err.code));
        if (err.message) parts.push(String(err.message));
        if (!parts.length) { try { parts.push(String(err)); } catch (_e) { /* ignore */ } }
        return parts.join(' ');
    }

    /** 한글 원인 안내. 모르는 오류면 「알 수 없는 오류(원문)」 */
    function describeErrorKo(err) {
        var t = rawText(err);
        for (var i = 0; i < RULES.length; i++) {
            if (RULES[i].re.test(t)) return RULES[i].msg;
        }
        var msg = (err && err.message) ? String(err.message) : t;
        // 이미 한글로 적힌 오류(앱이 직접 만든 Error)는 그대로
        if (/[가-힣]/.test(msg)) return msg;
        return '알 수 없는 오류가 발생했습니다.' + (msg ? ' (' + msg.slice(0, 120) + ')' : '');
    }

    root.BSA = root.BSA || {};
    root.BSA.errorKo = { describe: describeErrorKo };
    root.describeErrorKo = describeErrorKo;
    if (typeof module !== 'undefined' && module.exports) module.exports = { describeErrorKo: describeErrorKo };
})(typeof window !== 'undefined' ? window : globalThis);
