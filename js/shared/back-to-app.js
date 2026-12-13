/**
 * 2026-12-13 [U19] 보조 화면(보고서 요약·구조도) 맨 위 「← 본 앱으로 돌아가기」.
 * 전체화면(PWA·Electron 창)에서 열면 주소창·뒤로 가기 단추가 없어 본 앱으로 못 돌아갔다.
 * 본 앱이 새 창으로 열었으면 이 창을 닫고(본 앱 창이 그대로 남아 있다), 아니면 같은 폴더의 본 앱(./)으로 간다.
 */
(function (root) {
    'use strict';
    function goBack() {
        var opener = null;
        try { opener = root.opener && !root.opener.closed ? root.opener : null; } catch (_e) { opener = null; }
        if (opener) {
            try { opener.focus(); } catch (_e) { /* 다른 출처면 무시 */ }
            root.close();
            // 창을 못 닫는 환경(직접 연 탭)이면 아래로
            setTimeout(function () { if (!root.closed) root.location.href = './'; }, 300);
            return;
        }
        root.location.href = './';
    }
    function mount() {
        var doc = root.document;
        var header = doc && doc.querySelector('header.top');
        if (!header || header.querySelector('.bsa-back-to-app')) return;
        var b = doc.createElement('button');
        b.type = 'button';
        b.className = 'bsa-back-to-app';
        b.textContent = '← 본 앱으로 돌아가기';
        b.title = '스마트 안전점검 본 화면으로';
        b.style.cssText = 'margin-right:10px;padding:6px 12px;border-radius:8px;border:1px solid rgba(148,163,184,.6);'
            + 'background:rgba(255,255,255,.08);color:inherit;font:inherit;font-size:.85rem;cursor:pointer;white-space:nowrap;min-height:36px;';
        b.addEventListener('click', goBack);
        header.insertBefore(b, header.firstChild);
    }
    if (root.document) {
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', mount);
        else mount();
    }
    root.BSA = root.BSA || {};
    root.BSA.backToApp = { goBack: goBack, mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
