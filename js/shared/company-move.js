/**
 * 회사 서버로 이전 안내 (2026-12-19)
 *
 * 기존 주소(GitHub Pages)로 연 화면에서만 뜬다 — 휴대폰 앱·PC 프로그램·브라우저가 모두 이 주소의 화면을 쓴다.
 *   휴대폰 앱   → 회사 서버용 APK 를 기존 업데이트 도구로 받아 이 앱 위에 덮어 설치
 *                 (기존 앱은 Firebase Storage releases/ 의 파일만 받으므로 같은 파일을 거기에도 올려 둔다: scripts/upload-company-apk.js)
 *   PC 프로그램 → 새 설치 파일 받기
 *   브라우저    → 새 주소로 이동(안 올라간 수정이 없으면 잠시 뒤 자동으로)
 *
 * - 회사 서버에 닿을 때만 띄운다. 오프라인 현장이나 서버가 꺼져 있을 때는 지금처럼 쓸 수 있다.
 * - 아직 안 올라간 수정이 있으면 옮기기 전에 먼저 올리라고 알린다(새 앱은 이 기기의 저장분을 볼 수 없다).
 * - 같은 파일이 회사 서버에도 복사되지만 주소가 달라 거기서는 뜨지 않는다.
 */
(function (root) {
    'use strict';

    var OLD_HOST = 'dongil2010.github.io';
    var NEW_URL = 'https://building-safety-app.duckdns.org/';
    var OVERLAY_ID = 'bsaCompanyMove';
    var FIRST_CHECK_MS = 3000;
    var AGAIN_MS = 10 * 60 * 1000;
    var AUTO_MOVE_SEC = 8;

    /** 'app'(휴대폰 앱) | 'pc'(PC 프로그램) | 'android'(휴대폰 브라우저) | 'web' */
    function platformOf(w) {
        var ua = String((w.navigator && w.navigator.userAgent) || '');
        try {
            if (w.Capacitor && typeof w.Capacitor.isNativePlatform === 'function' && w.Capacitor.isNativePlatform()) return 'app';
        } catch (_e) { /* 아래 */ }
        if ((w.bsaDesktop && w.bsaDesktop.isDesktopApp) || /\bElectron\//.test(ua)) return 'pc';
        return /Android/i.test(ua) ? 'android' : 'web';
    }

    function shouldRun(w) {
        return !!(w.location && w.location.hostname === OLD_HOST) && !w.BSA_ISOLATED_COMPANY_SERVER;
    }

    /** 안 올라간 층 수 — 로그인 전이면 앱이 아직 모르므로 기기에 적힌 목록도 본다 */
    function pendingCount(w) {
        var n = 0;
        try {
            var h = w.BSA_appUpdateHooks;
            if (h && typeof h.pendingCount === 'function') n = Number(h.pendingCount()) || 0;
        } catch (_e) { /* 기기 목록으로 */ }
        var stored = 0;
        try {
            for (var i = 0; i < w.localStorage.length; i += 1) {
                var k = w.localStorage.key(i);
                if (!k || k.indexOf('bsa_dirty_floors_v1') !== 0) continue;
                var arr = JSON.parse(w.localStorage.getItem(k) || '[]');
                if (Array.isArray(arr)) stored += arr.length;
            }
        } catch (_e2) { /* 읽을 수 없으면 앱이 준 수만 */ }
        return Math.max(n, stored);
    }

    /** 회사 서버가 준 설치 파일 주소 — 그 서버의 releases/ 아래만 받아들인다 */
    function installerUrl(platform, manifest) {
        var m = manifest || {};
        var url = platform === 'pc' ? (m.file ? NEW_URL + 'releases/' + m.file : '') : String(m.apkUrl || '');
        var ext = platform === 'pc' ? 'exe' : 'apk';
        return new RegExp('^' + NEW_URL.replace(/[.]/g, '\\.') + 'releases/[A-Za-z0-9._-]+\\.' + ext + '$').test(url) ? url : '';
    }

    /** 기존 앱의 업데이트 도구에 넘길 값 — 주소는 Firebase Storage, 검증값은 회사 서버가 알려 준 것 */
    function appPackage(manifest, storageMediaUrl) {
        var m = manifest || {};
        var url = installerUrl('app', m);
        if (!url || !/^[0-9a-f]{64}$/.test(String(m.sha256 || ''))) return null;
        return { apkUrl: storageMediaUrl('releases/' + url.split('/').pop()), sha256: m.sha256 };
    }

    function textFor(platform, pending) {
        var t = { title: '회사 서버로 이전했습니다', lines: [], ok: '', auto: false };
        if (pending > 0) {
            t.title = '옮기기 전에 먼저 올려 주세요';
            t.lines = ['회사 서버로 이전했습니다. 그런데 이 기기에 아직 올라가지 않은 수정이 ' + pending + '곳 있습니다.',
                '창을 닫고 올리기가 끝날 때까지 기다린 뒤, 관리자에게 알려 주세요. 새 앱에서는 이 기기에만 있는 수정이 보이지 않습니다.'];
            return t;
        }
        if (platform === 'app') {
            t.lines = ['아래 단추를 눌러 앱을 업데이트해 주세요. 지금 앱 위에 설치되고, 이름이 「안전점검 (회사)」로 바뀝니다.'];
            t.ok = '업데이트 받기';
        } else if (platform === 'pc') {
            t.lines = ['앞으로는 새 PC 프로그램 「안전점검 (회사)」을 써 주세요. 아래 단추를 누르면 설치 파일을 받습니다.'];
            t.ok = '설치 파일 받기';
        } else {
            t.lines = ['접속 주소가 바뀌었습니다. 새 주소를 즐겨찾기에 저장해 주세요.', NEW_URL];
            t.ok = '새 주소로 이동';
            t.auto = platform === 'web';
        }
        t.lines.push('아이디는 그대로이고, 비밀번호는 관리자가 알려 준 것으로 처음 로그인합니다.');
        t.lines.push('지금 이 화면에서 새로 입력한 내용은 회사 서버로 옮겨지지 않습니다.');
        return t;
    }

    function getJson(url) {
        var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 8000);
        return root.fetch(url + '?t=' + Date.now(), { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; })
            .then(function (v) { clearTimeout(timer); return v; });
    }

    /** 바깥 브라우저로 연다(휴대폰 앱·PC 프로그램은 이 주소를 앱 안에서 열지 않는다) */
    function openOutside(url) {
        var w = null;
        try { w = root.open(url, '_system'); } catch (_e) { w = null; }
        // PC 프로그램은 바깥 브라우저로 열고도 null 을 준다 — 다시 열면 두 번 받는다
        if (!w && platformOf(root) !== 'pc') root.location.href = url;
    }

    /** 휴대폰 앱: 기존 「업데이트 받기」와 같은 길로 받는다(권한 안내·파일 확인·서명 확인 포함) */
    function installApp(pkg, btn) {
        var api = root.BSA.mobileAppUpdate;
        btn.disabled = true;
        btn.textContent = '받는 중…';
        return api.downloadApk(pkg).then(function (r) {
            if (r.ok) return '';
            return r.needPermission ? '설정에서 이 앱의 「알 수 없는 앱 설치」를 허용한 뒤 다시 눌러 주세요.' : api.failureMessage(r.error);
        }).catch(function (e) { return api.failureMessage(e && e.message); }).then(function (problem) {
            btn.disabled = false;
            btn.textContent = '다시 받기';
            return problem;
        });
    }

    function button(label, primary) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.style.cssText = 'padding:11px 16px;border-radius:8px;font-size:15px;font-family:inherit;cursor:pointer;border:1px solid '
            + (primary ? '#2563eb;background:#2563eb;color:#fff;font-weight:700;' : '#cbd5e1;background:#fff;color:#334155;');
        return b;
    }

    function show(platform, url, pending) {
        if (document.getElementById(OVERLAY_ID)) return;
        var t = textFor(platform, pending);
        var wrap = document.createElement('div');
        wrap.id = OVERLAY_ID;
        wrap.setAttribute('role', 'alertdialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.setAttribute('aria-label', t.title);
        wrap.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:16px;z-index:2147483000;';
        var box = document.createElement('div');
        box.style.cssText = 'background:#fff;color:#0f172a;width:min(420px,100%);max-height:100%;overflow:auto;box-sizing:border-box;padding:22px;border-radius:12px;box-shadow:0 12px 36px rgba(0,0,0,.3);';
        var h = document.createElement('div');
        h.textContent = t.title;
        h.style.cssText = 'font-size:18px;font-weight:700;margin-bottom:10px;';
        box.appendChild(h);
        t.lines.forEach(function (line) {
            var p = document.createElement('p');
            p.textContent = line;
            p.style.cssText = 'margin:0 0 10px;font-size:14px;line-height:1.6;color:#334155;word-break:keep-all;overflow-wrap:anywhere;';
            box.appendChild(p);
        });
        var note = document.createElement('p');
        note.setAttribute('role', 'alert');
        note.style.cssText = 'margin:0;font-size:14px;line-height:1.6;color:#dc2626;word-break:keep-all;';
        box.appendChild(note);
        var row = document.createElement('div');
        row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-top:14px;';
        var later = button(t.ok ? '나중에' : '닫기', !t.ok);
        row.appendChild(later);
        var timer = null;
        function stop() { if (timer) { clearInterval(timer); timer = null; if (ok) ok.textContent = t.ok; } }
        function close() {
            stop();
            document.removeEventListener('keydown', onKey, true);
            wrap.remove();
            setTimeout(check, AGAIN_MS);
        }
        // 뒤에 있는 앱의 단축키로 흘러가지 않게
        function onKey(e) {
            e.stopPropagation();
            if (e.key === 'Escape') { e.preventDefault(); close(); }
        }
        later.onclick = close;
        var ok = null;
        if (t.ok) {
            ok = button(t.ok, true);
            ok.onclick = function () {
                stop();
                if (platform === 'app') {
                    // 받기 직전에 한 번 더 — 덮어 설치하면 이 기기에만 있던 수정은 새 앱에서 안 보인다
                    if (pendingCount(root) > 0) { close(); show(platform, url, pendingCount(root)); return; }
                    note.textContent = '';
                    installApp(url, ok).then(function (problem) { note.textContent = problem; });
                } else if (platform === 'pc') {
                    openOutside(url);
                    ok.textContent = '다시 받기';
                } else root.location.href = url;
            };
            row.appendChild(ok);
        }
        box.appendChild(row);
        wrap.appendChild(box);
        document.body.appendChild(wrap);
        document.addEventListener('keydown', onKey, true);
        (ok || later).focus();
        if (t.auto) {
            var left = AUTO_MOVE_SEC;
            ok.textContent = t.ok + ' (' + left + ')';
            timer = setInterval(function () {
                left -= 1;
                // 기다리는 사이 입력한 것이 생겼으면 자동으로 옮기지 않는다
                if (pendingCount(root) > 0) { stop(); return; }
                if (left <= 0) { stop(); root.location.href = url; return; }
                ok.textContent = t.ok + ' (' + left + ')';
            }, 1000);
        }
    }

    async function check() {
        var again = function () { setTimeout(check, AGAIN_MS); };
        if (root.navigator && root.navigator.onLine === false) return again();
        var platform = platformOf(root);
        var health = await getJson(NEW_URL + 'api/health');
        if (!health || health.code !== 200) return again();
        var url = NEW_URL;
        if (platform === 'app' || platform === 'pc') {
            var manifest = await getJson(NEW_URL + 'releases/' + (platform === 'pc' ? 'desktop-latest.json' : 'latest.json'));
            url = platform === 'pc' ? installerUrl(platform, manifest) : appPackage(manifest, root.BSA.mobileAppUpdate.storageMediaUrl);
            if (!url) return again();
        }
        show(platform, url, pendingCount(root));
    }

    var api = { NEW_URL: NEW_URL, OLD_HOST: OLD_HOST, platformOf: platformOf, shouldRun: shouldRun, pendingCount: pendingCount, installerUrl: installerUrl, appPackage: appPackage, textFor: textFor };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof document !== 'undefined' && shouldRun(root)) setTimeout(check, FIRST_CHECK_MS);
})(typeof window !== 'undefined' ? window : globalThis);
