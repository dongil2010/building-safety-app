/**
 * 결함 입력창의 부재 명칭·결함 종류·발생 원인 직접 입력칸 자동완성.
 * 타이핑을 시작하면 그 칸의 목록(부재·결함 종류·원인 select 의 항목)에서 맞는 것을 아래에 보여 주고,
 * 누르거나 ↑↓ + Enter 로 고르면 그 값으로 확정한다(기존 Enter 확정 흐름을 그대로 탄다).
 * 한글 초성(ㄱㅅㄱㅇ → 경사균열)으로도 찾는다. 새 목록을 따로 저장하지 않는다 — 화면에 있는 목록만 쓴다.
 */
(function (root) {
    'use strict';

    var MAX_ITEMS = 8;
    var CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

    function str(v) { return String(v == null ? '' : v).trim(); }

    /** 한글 글자 → 초성, 그 밖의 글자는 그대로(소문자) */
    function choseong(text) {
        var out = '';
        var s = String(text || '');
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if (c >= 0xAC00 && c <= 0xD7A3) out += CHO[Math.floor((c - 0xAC00) / 588)];
            else out += s.charAt(i).toLowerCase();
        }
        return out;
    }

    function isChoseongQuery(q) {
        if (!q) return false;
        for (var i = 0; i < q.length; i++) if (CHO.indexOf(q.charAt(i)) < 0) return false;
        return true;
    }

    /**
     * 후보 목록에서 q 에 맞는 것을 고른다. 순서: 앞부분 일치 → 중간 일치 → (초성만 쓴 경우) 초성 일치.
     * 같은 단계 안에서는 받은 순서(= 화면 목록 순서)를 지킨다.
     */
    function suggest(items, query, max) {
        var q = str(query).replace(/\s+/g, '').toLowerCase();
        if (!q) return [];
        var limit = max || MAX_ITEMS;
        var seen = {};
        var list = [];
        (items || []).forEach(function (it) {
            var value = str(it && typeof it === 'object' ? it.value : it);
            var label = str(it && typeof it === 'object' ? (it.label || it.value) : it);
            if (!value || seen[value]) return;
            seen[value] = true;
            list.push({ value: value, label: label });
        });
        var tier = { 0: [], 1: [], 2: [] };
        var cho = isChoseongQuery(q);
        list.forEach(function (it) {
            var t = it.label.replace(/\s+/g, '').toLowerCase();
            var v = it.value.replace(/\s+/g, '').toLowerCase();
            var at = Math.min(t.indexOf(q) < 0 ? 1e9 : t.indexOf(q), v.indexOf(q) < 0 ? 1e9 : v.indexOf(q));
            if (at === 0) tier[0].push(it);
            else if (at < 1e9) tier[1].push(it);
            else if (cho && choseong(t).indexOf(q) >= 0) tier[2].push(it);
        });
        var out = tier[0].concat(tier[1], tier[2]);
        // 입력한 것과 똑같은 항목 하나뿐이면 보여 줄 필요 없음
        if (out.length === 1 && out[0].value.replace(/\s+/g, '').toLowerCase() === q) return [];
        return out.slice(0, limit);
    }

    // ── 화면 ──────────────────────────────────────────────────────────
    var FIELDS = [
        { inputId: 'defectComponentInput', selectId: 'defectComponent' },
        { inputId: 'defectTypeInput', selectId: 'defectType' },
        { inputId: 'defectCauseInput', selectId: 'defectCause', checksId: 'defectCauseChecks' }
    ];

    var listEl = null;
    var current = null; // { input, items, index }

    function readItems(field) {
        var out = [];
        var select = document.getElementById(field.selectId);
        var typedOnly = {};
        if (select) {
            Array.prototype.forEach.call(select.options, function (o) {
                var v = str(o.value);
                if (!v || v.indexOf('__') === 0) return;
                if (o.dataset && o.dataset.typed) { typedOnly[v] = true; return; } // 한 번 쳐서 확정만 된 값은 프리셋이 아님
                out.push({ value: v, label: str(o.textContent) || v });
            });
        }
        if (field.checksId) {
            var box = document.getElementById(field.checksId);
            if (box) {
                Array.prototype.forEach.call(box.querySelectorAll('input[type="checkbox"]'), function (c) {
                    var v = str(c.value);
                    if (v && !typedOnly[v]) out.push({ value: v, label: v });
                });
            }
        }
        return out;
    }

    function ensureList() {
        if (listEl && listEl.parentNode) return listEl;
        listEl = document.createElement('div');
        listEl.className = 'bsa-ac-list';
        listEl.setAttribute('role', 'listbox');
        listEl.style.display = 'none';
        // 목록을 누르는 동안 입력칸의 포커스(blur 확정)가 빠지지 않게
        listEl.addEventListener('mousedown', function (e) { e.preventDefault(); });
        listEl.addEventListener('pointerdown', function (e) { e.preventDefault(); });
        document.body.appendChild(listEl);
        return listEl;
    }

    function hide() {
        if (listEl) listEl.style.display = 'none';
        current = null;
    }

    function place(input) {
        var r = input.getBoundingClientRect();
        listEl.style.left = r.left + 'px';
        // 「프리셋에 저장/이번만 사용」 버튼이 입력칸 바로 아래에 떠 있으면 그 아래로 내려 가리지 않게
        var bottom = r.bottom;
        var host = document.getElementById('defectTypedPresetMode');
        if (host && !host.hidden) {
            var anchor = (input.closest && input.closest('.defect-cause-custom-row')) || input;
            if (anchor.nextElementSibling === host) bottom = Math.max(bottom, host.getBoundingClientRect().bottom);
        }
        listEl.style.top = (bottom + 2) + 'px';
        listEl.style.width = r.width + 'px';
    }

    function highlight() {
        if (!listEl || !current) return;
        Array.prototype.forEach.call(listEl.children, function (el, i) {
            el.classList.toggle('is-active', i === current.index);
            el.setAttribute('aria-selected', i === current.index ? 'true' : 'false');
        });
    }

    function choose(value) {
        if (!current) return;
        var input = current.input;
        hide();
        input.value = value;
        var inEv = new Event('input', { bubbles: true });
        inEv.bsaAutocomplete = true; // 이 입력으로는 목록을 다시 띄우지 않음
        input.dispatchEvent(inEv);
        // 직접 입력 후 Enter 와 똑같이 확정
        var ev;
        try {
            ev = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true });
        } catch (_) {
            ev = document.createEvent('Event');
            ev.initEvent('keydown', true, true);
            ev.key = 'Enter';
        }
        ev.bsaAutocomplete = true;
        input.dispatchEvent(ev);
    }

    function show(input, items) {
        var el = ensureList();
        el.innerHTML = '';
        items.forEach(function (it, i) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'bsa-ac-item';
            b.setAttribute('role', 'option');
            b.setAttribute('tabindex', '-1');
            b.textContent = it.label;
            b.addEventListener('click', function (e) {
                if (e.preventDefault) e.preventDefault();
                current = { input: input, items: items, index: i };
                choose(it.value);
            });
            el.appendChild(b);
        });
        current = { input: input, items: items, index: -1 };
        place(input);
        el.style.display = 'block';
    }

    function bindField(field) {
        var input = document.getElementById(field.inputId);
        if (!input || input.dataset.acBound) return;
        input.dataset.acBound = '1';
        input.setAttribute('autocomplete', 'off');

        input.addEventListener('input', function (e) {
            if (e && e.bsaAutocomplete) return;
            if (document.getElementById('bsaTypingPopup')) return; // 터치 입력 팝업은 팝업 안에서 따로 제안
            var items = suggest(readItems(field), input.value);
            if (!items.length) { hide(); return; }
            show(input, items);
        });
        // 기존 Enter 확정보다 먼저: 목록에서 고른 항목이 있으면 그것으로 확정
        input.addEventListener('keydown', function (e) {
            if (e.bsaAutocomplete) return;
            if (!current || current.input !== input || !listEl || listEl.style.display === 'none') return;
            var k = e.key;
            if (k === 'ArrowDown' || k === 'ArrowUp') {
                e.preventDefault();
                var n = current.items.length;
                current.index = k === 'ArrowDown' ? (current.index + 1) % n : (current.index <= 0 ? n - 1 : current.index - 1);
                highlight();
            } else if (k === 'Enter' && current.index >= 0) {
                e.preventDefault();
                e.stopImmediatePropagation();
                choose(current.items[current.index].value);
            } else if (k === 'Escape' || k === 'Esc') {
                hide();
            }
        }, true);
        input.addEventListener('blur', function () { hide(); });
    }

    function init() {
        if (typeof document === 'undefined') return;
        FIELDS.forEach(bindField);
        window.addEventListener('resize', hide);
        window.addEventListener('scroll', hide, true);
    }

    /** 입력칸 id 로 후보 목록(터치 입력 팝업용). 이 세 칸이 아니면 null */
    function itemsForInput(inputId) {
        for (var i = 0; i < FIELDS.length; i++) {
            if (FIELDS[i].inputId === inputId) return readItems(FIELDS[i]);
        }
        return null;
    }

    var api = { itemsForInput: itemsForInput, suggest: suggest, choseong: choseong, init: init, FIELDS: FIELDS, MAX_ITEMS: MAX_ITEMS };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.BSA = root.BSA || {};
    root.BSA.defectAutocomplete = api;

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
        else init();
    }
})(typeof window !== 'undefined' ? window : globalThis);
