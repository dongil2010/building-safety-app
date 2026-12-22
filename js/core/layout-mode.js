/* 레이아웃 모드
 * - 태블릿·현장 터치기기: 모바일 터치 UI (device-width)
 * - 폰에서 "데스크톱 사이트" 요청: PC 레이아웃(viewport 1280)
 * - 일반 PC: 기본 레이아웃
 * - 2026-12-12 「화면 모드」 수동 선택(설정 패널): 자동 / PC / 태블릿 — 기기에 기억(localStorage),
 *   자동 판별이 틀린 기기(터치 노트북·큰 폰·작은 태블릿)에서 직접 고른다. index.html 머리 스크립트도 같은 값을 본다.
 */
(function () {
    window.BSA = window.BSA || {};
    if (!window.BSA.tabs) window.BSA.tabs = {};
    if (!window.BSA.shared) window.BSA.shared = {};

    var DESKTOP_LAYOUT_WIDTH = 1280;
    // 2026-12-22: 모바일·태블릿에서 상단 탭/헤더 핀치 시 앱 화면 전체가 확대되어 툴바가 사라지는 문제 방지
    // (도면·사진 캔버스는 자체 JS 핀치 줌을 쓰므로 페이지 전체 줌을 꺼도 그대로 동작한다)
    var MOBILE_VIEWPORT = 'width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';
    var PREF_KEY = 'bsa_layout_mode_pref';
    var PREF_LABELS = { auto: '자동', pc: 'PC', tablet: '태블릿' };

    /** 'auto' | 'pc' | 'tablet' */
    function getLayoutPref() {
        try {
            var v = window.localStorage.getItem(PREF_KEY);
            return (v === 'pc' || v === 'tablet') ? v : 'auto';
        } catch (_) {
            return 'auto';
        }
    }

    function setLayoutPref(v) {
        try {
            if (v === 'pc' || v === 'tablet') window.localStorage.setItem(PREF_KEY, v);
            else window.localStorage.removeItem(PREF_KEY);
        } catch (_) { /* 저장 불가 기기 */ }
    }

    /** PC 강제일 때 뷰포트 1280 이 필요한 기기(터치 기기) — 마우스 PC는 기본 와이드 CSS 그대로 */
    function needsDesktopViewportForPc() {
        var ua = navigator.userAgent || '';
        if (/Android|iPhone|iPad|Mobile/i.test(ua)) return true;
        if (navigator.maxTouchPoints > 0 && !(/Windows/i.test(ua) && isFinePrimaryPointer())) return true;
        return false;
    }

    function detectTabletEnvironment() {
        var pref = getLayoutPref();
        if (pref === 'tablet') return true;
        if (pref === 'pc') return false;
        if (document.documentElement.classList.contains('layout-tablet')) return true;
        var ua = navigator.userAgent || '';
        if (/iPad/i.test(ua)) return true;
        if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return true;
        if (/Tablet|PlayBook|Silk/i.test(ua)) return true;
        // iPadOS 13+ desktop UA (Macintosh + touch)
        if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return true;
        try {
            if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function'
                && window.Capacitor.isNativePlatform()
                && String(window.Capacitor.getPlatform && window.Capacitor.getPlatform() || '').toLowerCase() === 'android') {
                var sw = window.screen.width || 0;
                var sh = window.screen.height || 0;
                if (Math.min(sw, sh) >= 600) return true;
            }
        } catch (_) {}
        var w = window.innerWidth || document.documentElement.clientWidth || 0;
        var h = window.innerHeight || document.documentElement.clientHeight || 0;
        if (navigator.maxTouchPoints > 0 && Math.min(w, h) >= 600 && Math.max(w, h) >= 900) {
            // 터치스크린 Windows 노트북(마우스·트랙패드가 주 입력)은 PC 화면 유지 — 태블릿으로 보면 PC 메뉴가 숨는다.
            // 키보드를 뗀 Surface처럼 주 입력이 손가락이면 (pointer: fine)이 false라 태블릿으로 본다.
            if (/Windows/i.test(ua) && isFinePrimaryPointer()) return false;
            return true;
        }
        return false;
    }

    function isFinePrimaryPointer() {
        try {
            return !!(window.matchMedia && window.matchMedia('(pointer: fine)').matches);
        } catch (_) {
            return false;
        }
    }

    /** 폰 브라우저의 "데스크톱 사이트" 요청 (태블릿 제외) */
    function detectDesktopSiteMode() {
        if (getLayoutPref() === 'pc') return needsDesktopViewportForPc();
        if (detectTabletEnvironment()) return false;
        if (document.documentElement.classList.contains('layout-desktop')
            && !document.documentElement.classList.contains('layout-tablet')) {
            return true;
        }
        var ua = navigator.userAgent || '';
        // Android Chrome — Desktop site (폰만; 태블릿은 위에서 제외)
        if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return true;
        if (/Linux x86_64|CrOS/i.test(ua) && navigator.maxTouchPoints > 0) return true;
        return false;
    }

    /** PC형 레이아웃 — 태블릿은 터치 모바일 UI를 쓰므로 false */
    function detectPcLikeLayout() {
        if (detectTabletEnvironment()) return false;
        return detectDesktopSiteMode();
    }

    function setViewportContent(content) {
        var vp = document.getElementById('viewportMeta') || document.querySelector('meta[name="viewport"]');
        if (vp) vp.setAttribute('content', content);
    }

    function applyLayoutMode() {
        var root = document.documentElement;
        if (detectTabletEnvironment()) {
            root.classList.add('layout-tablet');
            root.classList.remove('layout-desktop');
            setViewportContent(MOBILE_VIEWPORT);
            return 'tablet';
        }
        if (detectDesktopSiteMode()) {
            root.classList.add('layout-desktop');
            root.classList.remove('layout-tablet');
            setViewportContent(
                'width=' + DESKTOP_LAYOUT_WIDTH + ', initial-scale=1.0, minimum-scale=0.25, maximum-scale=5.0, user-scalable=yes'
            );
            return 'desktop-site';
        }
        root.classList.remove('layout-tablet');
        // PC 브라우저는 layout-desktop 없이 기본 와이드 CSS 사용
        return 'default';
    }

    function syncLayoutPrefButton() {
        var btn = document.getElementById('btnToggleLayoutMode');
        if (!btn) return;
        var pref = getLayoutPref();
        var label = btn.querySelector('.layout-mode-label');
        if (label) label.textContent = PREF_LABELS[pref] || '자동';
        btn.setAttribute('aria-label', '화면 모드: ' + (PREF_LABELS[pref] || '자동'));
    }

    /** 설정 패널 「화면 모드」: 자동 → PC → 태블릿 순환. 화면 구성이 시작 때 정해지므로 새로 불러온다 */
    async function cycleLayoutPref() {
        var order = ['auto', 'pc', 'tablet'];
        var next = order[(order.indexOf(getLayoutPref()) + 1) % order.length];
        var msg = '화면 모드를 「' + PREF_LABELS[next] + '」(으)로 바꿀까요?\n'
            + (next === 'auto' ? '기기에 맞춰 자동으로 고릅니다.' : (next === 'pc' ? 'PC 메뉴·넓은 화면으로 봅니다.' : '터치용 큰 버튼 화면으로 봅니다.'))
            + '\n\n바꾸면 화면을 새로 불러옵니다(저장된 작업은 그대로).';
        var ok = typeof window.appConfirm === 'function' ? await window.appConfirm(msg, { title: '화면 모드', okText: '바꾸기' }) : true;
        if (!ok) return;
        setLayoutPref(next);
        syncLayoutPrefButton();
        try {
            if (typeof window.saveStateToLocalStorage === 'function') window.saveStateToLocalStorage();
        } catch (_) { /* 그래도 새로 불러온다 */ }
        window.location.reload();
    }

    function wireLayoutPrefButton() {
        var btn = document.getElementById('btnToggleLayoutMode');
        if (!btn || btn.__bsaWired) return;
        btn.__bsaWired = true;
        btn.addEventListener('click', function () { cycleLayoutPref(); });
        syncLayoutPrefButton();
    }

    window.BSA.isDesktopSiteMode = detectDesktopSiteMode;
    window.BSA.isTabletEnvironment = detectTabletEnvironment;
    window.BSA.isPcLikeLayout = detectPcLikeLayout;
    window.BSA.DESKTOP_LAYOUT_WIDTH = DESKTOP_LAYOUT_WIDTH;
    window.BSA.applyLayoutMode = applyLayoutMode;
    window.BSA.getLayoutPref = getLayoutPref;
    window.BSA.setLayoutPref = setLayoutPref;

    window.BSA.prefersMobileLayout = function () {
        if (detectTabletEnvironment()) return true;
        if (detectPcLikeLayout()) return false;
        var w = window.innerWidth || document.documentElement.clientWidth || 0;
        return w <= 768;
    };

    window.BSA.prefersCompactLayout = function () {
        if (detectTabletEnvironment()) return true;
        if (detectPcLikeLayout()) return false;
        var w = window.innerWidth || document.documentElement.clientWidth || 0;
        return w <= 1024;
    };

    applyLayoutMode();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireLayoutPrefButton);
    else wireLayoutPrefButton();

    window.addEventListener('orientationchange', function () {
        setTimeout(applyLayoutMode, 120);
    });
    window.addEventListener('resize', function () {
        if (getLayoutPref() !== 'auto') return; // 직접 고른 모드는 창 크기로 바꾸지 않는다
        if (!detectTabletEnvironment() && !document.documentElement.classList.contains('layout-tablet')) return;
        applyLayoutMode();
    });

    // 2026-12-22: 접근성 「강제 확대」 등으로 user-scalable=no 가 무시되는 기기에서도
    // 도면·사진 뷰어 바깥(상단 탭·헤더·목록 등)의 두 손가락 페이지 핀치 줌을 차단한다.
    var ALLOW_PINCH_SELECTOR = '#canvasContainer, #ndtCanvasContainer, #structCanvasWrap, .canvas-viewport, .photo-zoom-stage, .drawing-editor-stage, .prev-summary-viewer-scroll, canvas';
    document.addEventListener('touchmove', function (e) {
        if (!e.touches || e.touches.length < 2) return;
        if (document.documentElement.classList.contains('layout-desktop')) return;
        var t = e.target;
        if (t && typeof t.closest === 'function' && t.closest(ALLOW_PINCH_SELECTOR)) return;
        if (e.cancelable) e.preventDefault();
    }, { passive: false });
    document.addEventListener('gesturestart', function (e) {
        if (document.documentElement.classList.contains('layout-desktop')) return;
        var t = e.target;
        if (t && typeof t.closest === 'function' && t.closest(ALLOW_PINCH_SELECTOR)) return;
        if (e.cancelable) e.preventDefault();
    }, { passive: false });
})();
