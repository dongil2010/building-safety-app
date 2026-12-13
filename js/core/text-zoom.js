/**
 * 2026-12-13 [U16] 현장 앱 「글자 크기」: 기본(85%) → 크게(100%) → 아주 크게(115%) 순환.
 *
 * 앱(APK)은 레이아웃을 맞추려고 WebView 글자 배율을 85%로 고정한다(MainActivity). 햇빛 아래·시력이 약한
 * 점검자에게 표·버튼 글씨가 작아서, 설정 패널에서 키울 수 있게 한다. 값은 네이티브(BsaDisplay)가 기기에
 * 기억하고 앱을 켤 때마다 다시 건다. 웹 브라우저(PC)는 브라우저 확대(Ctrl +)가 있으니 단추를 숨긴다.
 */
(function (root) {
    'use strict';

    var ORDER = [85, 100, 115];
    var LABELS = { 85: '기본', 100: '크게', 115: '아주 크게' };

    function plugin() {
        try {
            var cap = root.Capacitor;
            if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
            var p = cap.Plugins && cap.Plugins.BsaDisplay;
            return p && typeof p.setTextZoom === 'function' ? p : null;
        } catch (_e) {
            return null;
        }
    }

    function nextZoom(cur) {
        var i = ORDER.indexOf(Number(cur));
        return ORDER[(i < 0 ? 0 : i + 1) % ORDER.length];
    }

    function labelOf(zoom) {
        return LABELS[zoom] || LABELS[85];
    }

    function sync(btn, zoom) {
        var label = btn.querySelector('.text-zoom-label');
        if (label) label.textContent = labelOf(zoom);
        btn.setAttribute('aria-label', '글자 크기: ' + labelOf(zoom) + ' (' + zoom + '%)');
    }

    function wire() {
        var doc = root.document;
        var btn = doc && doc.getElementById('btnToggleTextZoom');
        if (!btn || btn.__bsaWired) return;
        var p = plugin();
        if (!p) { btn.hidden = true; return; } // 예전 APK(플러그인 없음)·웹 브라우저
        btn.__bsaWired = true;
        btn.hidden = false;
        var cur = 85;
        Promise.resolve(typeof p.getTextZoom === 'function' ? p.getTextZoom() : { zoom: 85 })
            .then(function (r) { cur = Number(r && r.zoom) || 85; sync(btn, cur); })
            .catch(function () { sync(btn, cur); });
        btn.addEventListener('click', function () {
            var want = nextZoom(cur);
            Promise.resolve(p.setTextZoom({ zoom: want })).then(function (r) {
                cur = Number(r && r.zoom) || want;
                sync(btn, cur);
                if (typeof root.showToast === 'function') {
                    root.showToast('글자 크기를 「' + labelOf(cur) + '」(' + cur + '%)로 바꿨습니다.', 'success', 1800);
                }
            }).catch(function () {
                if (typeof root.showToast === 'function') root.showToast('글자 크기를 바꾸지 못했습니다.', 'error');
            });
        });
    }

    var api = { ORDER: ORDER, nextZoom: nextZoom, labelOf: labelOf };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root && root.document) {
        root.BSA = root.BSA || {};
        root.BSA.textZoom = api;
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', wire);
        else wire();
    }
})(typeof window !== 'undefined' ? window : globalThis);
