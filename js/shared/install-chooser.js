/**
 * 비구조체 결함 종류 「설치」 칩: 누르면 설치물(실외기·조경·물탱크·태양광 …)을 고르는 창이 뜨고,
 * 고른 이름으로 「실외기 설치」처럼 결함 종류를 채운다. 창 안에서 새 설치물을 바로 추가할 수 있다.
 * 설치물 목록은 회사 공통 설정(customDefectTypes['설치물'])에 저장되어 다른 기기와 동기화된다.
 * 결함 종류가 비어 있지 않으므로 핀 색은 기존 규칙 그대로(1·2종 빨강, 3종 기존 빨강·신규 파랑).
 */
(function (root) {
    'use strict';

    var CHIP = '설치';
    var BUCKET = '설치물';
    var DEFAULT_ITEMS = ['실외기', '조경', '옥상조경', '물탱크', '태양광', '냉각탑', '모빌렉', '가시설물'];
    var CAUSE = '-'; // 2026-12-16 기본 원인은 「-」(사용자) — 추가하중·하중설치·기존 하중은 원인 목록에서 직접 고른다
    var TYPE = '설치'; // 설치 부재의 결함 종류(고르는 칸은 건너뛰고 자동으로 채움)
    var OVERLAY_ID = 'bsaInstallChooser';
    var OVERLAY_CLASS = 'bsa-finish-chooser-overlay';
    var REMOVE_DELAY_MS = 450;

    var active = null;
    var removeTimer = null;

    function str(v) {
        return String(v == null ? '' : v).trim();
    }

    /** 「실외기」→「실외기 설치」, 이미 「설치」로 끝나면 그대로 */
    function toLabel(item) {
        var t = str(item).replace(/\s+/g, ' ');
        if (!t) return '';
        return /설치$/.test(t) ? t : t + ' ' + CHIP;
    }

    /** 「실외기 설치」→「실외기」, 「설치」만 있으면 '' */
    function itemOf(label) {
        var t = str(label);
        if (t === CHIP) return '';
        return /\s설치$/.test(t) ? t.replace(/\s설치$/, '') : '';
    }

    /** 이 결함 종류가 설치 칩에서 만들어진 값인지(「실외기 설치」 형태) */
    function isInstallLabel(label) {
        return !!itemOf(label);
    }

    /** 기본 목록 + 회사 추가분(중복 제거). state 는 window.state */
    function listItems(state) {
        var custom = (state && state.customDefectTypes && state.customDefectTypes[BUCKET]) || [];
        var hidden = (state && state.hiddenDefectTypes && state.hiddenDefectTypes[BUCKET]) || [];
        var out = [];
        var seen = {};
        DEFAULT_ITEMS.concat(Array.isArray(custom) ? custom : []).forEach(function (v) {
            var t = str(v);
            if (!t || seen[t] || hidden.indexOf(t) >= 0) return;
            seen[t] = true;
            out.push(t);
        });
        return out;
    }

    /** 새 설치물 저장(회사 공통). 이미 있으면 false. 이름 끝의 「설치」는 떼고 저장 */
    function addItem(state, name) {
        var t = str(name).replace(/\s*설치$/, '').replace(/\s+/g, ' ');
        if (!t || !state) return '';
        if (!state.customDefectTypes) state.customDefectTypes = {};
        if (!Array.isArray(state.customDefectTypes[BUCKET])) state.customDefectTypes[BUCKET] = [];
        if (state.hiddenDefectTypes && Array.isArray(state.hiddenDefectTypes[BUCKET])) {
            state.hiddenDefectTypes[BUCKET] = state.hiddenDefectTypes[BUCKET].filter(function (v) { return v !== t; });
        }
        if (listItems(state).indexOf(t) >= 0) return t;
        state.customDefectTypes[BUCKET].push(t);
        return t;
    }

    function stopFromParent(e) {
        if (!e) return;
        if (e.stopPropagation) e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    }

    function isolateOverlayEvent(e) {
        var onBackdrop = e.target === e.currentTarget;
        if (e.eventPhase === 1) {
            if (onBackdrop && e.cancelable
                && (e.type === 'touchstart' || e.type === 'pointerdown' || e.type === 'mousedown' || e.type === 'wheel')) {
                e.preventDefault();
            }
            return;
        }
        stopFromParent(e);
        if (onBackdrop && e.cancelable
            && (e.type === 'touchstart' || e.type === 'pointerdown' || e.type === 'mousedown' || e.type === 'wheel')) {
            e.preventDefault();
        }
    }

    function bindOverlayIsolation(overlay) {
        ['pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup',
            'touchstart', 'touchend', 'touchcancel', 'click', 'wheel'].forEach(function (t) {
            overlay.addEventListener(t, isolateOverlayEvent, { capture: true, passive: false });
            overlay.addEventListener(t, isolateOverlayEvent, { capture: false, passive: false });
        });
    }

    function onGlobalKeydown(e) {
        if (!active) return;
        var k = (e.key || '').toLowerCase();
        if (k === 'escape' || k === 'esc') {
            stopFromParent(e);
            if (e.preventDefault) e.preventDefault();
            finish('cancel');
        }
    }

    function finish(mode, label) {
        if (!active) return;
        var a = active;
        active = null;
        document.removeEventListener('keydown', onGlobalKeydown, true);
        if (mode === 'confirm' && label && typeof a.onConfirm === 'function') a.onConfirm(label);
        if (mode === 'cancel' && typeof a.onCancel === 'function') a.onCancel(a.previousValue);
        a.overlay.setAttribute('data-bsa-finish-chooser-closing', '1');
        if (removeTimer) clearTimeout(removeTimer);
        removeTimer = setTimeout(function () {
            removeTimer = null;
            if (a.overlay.parentNode) a.overlay.parentNode.removeChild(a.overlay);
        }, REMOVE_DELAY_MS);
    }

    function renderChoices(a) {
        var host = a.overlay.querySelector('.bsa-finish-chooser-choices');
        host.innerHTML = '';
        a.getItems().forEach(function (item) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bsa-finish-chooser-choice';
            btn.setAttribute('data-install-item', item);
            btn.textContent = toLabel(item);
            btn.addEventListener('click', function (e) {
                if (e.preventDefault) e.preventDefault();
                stopFromParent(e);
                finish('confirm', toLabel(item));
            });
            host.appendChild(btn);
        });
    }

    /**
     * opts: { getItems():string[], onAdd(name):string(저장된 이름·빈 값이면 실패), previousValue, onConfirm(label), onCancel }
     * 새 항목을 추가하면 곧바로 그 항목으로 확정한다(고르는 한 번 더 누름 없이).
     */
    function open(opts) {
        opts = opts || {};
        if (typeof document === 'undefined') return false;
        if (active) finish('cancel');
        var stale = document.getElementById(OVERLAY_ID);
        if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
        if (removeTimer) { clearTimeout(removeTimer); removeTimer = null; }

        var overlay = document.createElement('div');
        overlay.id = OVERLAY_ID;
        overlay.className = OVERLAY_CLASS;
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.innerHTML =
            '<div class="bsa-finish-chooser-card">' +
            '<div class="bsa-finish-chooser-title">설치물 선택</div>' +
            '<div class="bsa-finish-chooser-choices" role="group"></div>' +
            '<div style="display:flex; gap:6px; margin-top:10px;">' +
            '<input type="text" class="bsa-install-chooser-input" placeholder="새 설치물 (예: 안테나)" ' +
            'style="flex:1; min-width:0; padding:8px; border:1px solid #cbd5e1; border-radius:6px; font-size:0.95rem;">' +
            '<button type="button" class="bsa-finish-chooser-choice bsa-install-chooser-add">추가</button>' +
            '</div>' +
            '<div class="bsa-finish-chooser-actions"><button type="button" class="bsa-finish-chooser-cancel">취소</button></div>' +
            '</div>';
        document.body.appendChild(overlay);

        active = {
            overlay: overlay,
            getItems: typeof opts.getItems === 'function' ? opts.getItems : function () { return DEFAULT_ITEMS.slice(); },
            previousValue: opts.previousValue == null ? '' : String(opts.previousValue),
            onConfirm: opts.onConfirm,
            onCancel: opts.onCancel
        };
        var a = active;
        renderChoices(a);
        bindOverlayIsolation(overlay);

        overlay.addEventListener('pointerdown', function (e) {
            if (e.target === overlay) {
                if (e.preventDefault) e.preventDefault();
                stopFromParent(e);
                finish('cancel');
            }
        });
        var input = overlay.querySelector('.bsa-install-chooser-input');
        function submitNew() {
            var name = str(input.value);
            if (!name) return;
            var saved = typeof opts.onAdd === 'function' ? str(opts.onAdd(name)) : name;
            if (!saved) return;
            input.value = '';
            finish('confirm', toLabel(saved));
        }
        overlay.querySelector('.bsa-install-chooser-add').addEventListener('click', function (e) {
            if (e.preventDefault) e.preventDefault();
            stopFromParent(e);
            submitNew();
        });
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                if (e.preventDefault) e.preventDefault();
                submitNew();
            }
        });
        overlay.querySelector('.bsa-finish-chooser-cancel').addEventListener('click', function (e) {
            if (e.preventDefault) e.preventDefault();
            stopFromParent(e);
            finish('cancel');
        });
        document.addEventListener('keydown', onGlobalKeydown, true);
        return true;
    }

    function close(mode) {
        finish(mode === 'confirm' ? 'confirm' : 'cancel');
    }

    var api = {
        CHIP: CHIP,
        BUCKET: BUCKET,
        CAUSE: CAUSE,
        TYPE: TYPE,
        DEFAULT_ITEMS: DEFAULT_ITEMS.slice(),
        toLabel: toLabel,
        itemOf: itemOf,
        isInstallLabel: isInstallLabel,
        listItems: listItems,
        addItem: addItem,
        open: open,
        close: close,
        isOpen: function () { return !!active; }
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.BSA = root.BSA || {};
    root.BSA.installChooser = api;
})(typeof window !== 'undefined' ? window : globalThis);
