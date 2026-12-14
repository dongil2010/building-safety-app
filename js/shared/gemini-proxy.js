/**
 * Gemini 부르기 — 서버 중계(2026-12-02, 보안 진단 A-3).
 *
 * 예전엔 배포 때 Gemini 키를 공개 HTML에 넣고(window.GEMINI_DIRECT_API_KEY) 브라우저가 직접 불렀다.
 * 사이트를 연 누구나 키를 가져가거나, 로그인 없는 페이지(report-summary.html·struct-plan.html)에서
 * 바로 유료 AI를 쓸 수 있었다. 이제 키는 서버(functions/gemini-proxy.js)에만 있고, 여기서는
 * Firebase 로그인 토큰을 붙여 그 함수를 부른다. 함수가 회사 소속·호출 수를 확인한다.
 *
 * 쓰는 곳: app/05-ndt-strength.js(R값 OCR), js/core/struct-ai.js·js/struct-plan-page.js(구조도),
 *          js/report/summary-ai.js·summary-page.js(보고서 의견 초안)
 *
 * BSA.gemini.generate(model, request) → fetch Response 와 같은 모양(ok·status·text()·json())
 *   request = Gemini generateContent 본문({ contents, generationConfig })
 * BSA.gemini.ensureSignedIn() → 로그인 안 돼 있으면 작은 로그인 창(이 탭에서만 유지)
 * BSA.gemini.errorFromResponse(res) → 한글 원인 Error(err.bsaGemini.kind = relogin|retry|none) — 2026-12-12
 * BSA.gemini.showError(err, { onRetry }) → 원인 + 「다시 시도」·「다시 로그인」 단추 창
 */
(function () {
    'use strict';

    var ENDPOINT = 'https://asia-northeast3-building-safety-app-46821.cloudfunctions.net/gemini';
    // 본 앱(app/15-firebase-sync.js)과 같은 공개 설정 — report-summary.html·struct-plan.html처럼
    // Firebase를 안 띄우는 페이지에서만 여기서 띄운다.
    var FIREBASE_CONFIG = {
        apiKey: 'AIzaSyACD8js2jI40ypk_2y7Ewm9G7a0KKOQ1uQ',
        authDomain: 'building-safety-app-46821.firebaseapp.com',
        projectId: 'building-safety-app-46821',
        storageBucket: 'building-safety-app-46821.firebasestorage.app',
        messagingSenderId: '552684445343',
        appId: '1:552684445343:web:ee6d32378296996f200caa'
    };
    var ID_EMAIL_DOMAIN = 'bsa-id.local';
    var LOGIN_ID_RE = /^[a-z][a-z0-9]{3,19}$/;

    function fb() { return (typeof window !== 'undefined' && window.firebase) || null; }

    function authOrNull() {
        var f = fb();
        if (!f || typeof f.auth !== 'function') return null;
        try {
            if (!f.apps || !f.apps.length) f.initializeApp(FIREBASE_CONFIG);
            return f.auth();
        } catch (_e) {
            return null;
        }
    }

    /**
     * AI 미니 로그인 전용 Firebase 앱('geminiAuth'). 기본([DEFAULT]) 앱에 SESSION 유지를 걸면
     * 같은 출처의 본 앱(index.html) 자동 로그인 기록까지 옮겨 지워질 수 있어 따로 둔다.
     */
    var GEMINI_AUTH_APP = 'geminiAuth';
    function geminiAuthOrNull() {
        var f = fb();
        if (!f || typeof f.auth !== 'function' || typeof f.initializeApp !== 'function') return null;
        try {
            var app = null;
            try { app = typeof f.app === 'function' ? f.app(GEMINI_AUTH_APP) : null; } catch (_e) { app = null; }
            if (!app) app = f.initializeApp(FIREBASE_CONFIG, GEMINI_AUTH_APP);
            return typeof app.auth === 'function' ? app.auth() : f.auth(app);
        } catch (_e) {
            return null;
        }
    }

    /** 첫 로그인 상태 확인이 끝날 때까지(최대 ms) 기다린다 */
    function waitForAuthReady(auth, ms) {
        return new Promise(function (resolve) {
            var done = false;
            var unsub = null;
            var t = setTimeout(function () { finish(auth.currentUser); }, ms || 4000);
            function finish(u) {
                if (done) return;
                done = true;
                clearTimeout(t);
                try { if (unsub) unsub(); } catch (_e) { /* ignore */ }
                resolve(u || null);
            }
            try { unsub = auth.onAuthStateChanged(function (u) { finish(u); }); } catch (_e) { finish(auth.currentUser); }
        });
    }

    function usable(u) { return !!(u && !u.isAnonymous); }

    function toEmail(raw) {
        var v = String(raw || '').trim();
        if (!v) return { error: '아이디(또는 이메일)를 입력해 주세요.' };
        if (v.indexOf('@') >= 0) return { email: v };
        var id = v.toLowerCase();
        if (!LOGIN_ID_RE.test(id)) return { error: '아이디는 영문으로 시작하는 영문·숫자 4~20자입니다.' };
        return { email: id + '@' + ID_EMAIL_DOMAIN };
    }

    /** 작은 로그인 창(DOM만, innerHTML에 사용자 값 안 넣음) */
    function promptLogin(auth) {
        return new Promise(function (resolve) {
            var wrap = document.createElement('div');
            wrap.setAttribute('role', 'dialog');
            wrap.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;z-index:99999;';
            var box = document.createElement('form');
            box.style.cssText = 'background:#fff;color:#0f172a;padding:20px;border-radius:10px;width:min(340px,92vw);box-shadow:0 10px 30px rgba(0,0,0,.25);font-family:inherit;display:flex;flex-direction:column;gap:10px;';
            var h = document.createElement('div');
            h.textContent = 'AI를 쓰려면 로그인해 주세요';
            h.style.cssText = 'font-weight:700;font-size:15px;';
            var p = document.createElement('div');
            p.textContent = '본 앱과 같은 아이디·비밀번호입니다. 이 창(탭)에서만 로그인이 유지되고, 본 앱 로그인에는 영향을 주지 않습니다.';
            p.style.cssText = 'font-size:12px;color:#475569;';
            var id = document.createElement('input');
            id.type = 'text'; id.autocomplete = 'username'; id.placeholder = '아이디 또는 이메일';
            var pw = document.createElement('input');
            pw.type = 'password'; pw.autocomplete = 'current-password'; pw.placeholder = '비밀번호';
            [id, pw].forEach(function (el) { el.style.cssText = 'padding:9px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px;'; });
            // 2026-12-13 [U21] 비밀번호 보기 단추(눈) — 오타 확인용
            pw.style.paddingRight = '44px';
            pw.style.width = '100%';
            pw.style.boxSizing = 'border-box';
            var pwWrap = document.createElement('div');
            pwWrap.style.cssText = 'position:relative;display:flex;';
            var eye = document.createElement('button');
            eye.type = 'button';
            eye.textContent = '👁';
            eye.title = '비밀번호 보기';
            eye.setAttribute('aria-label', '비밀번호 보기');
            eye.setAttribute('aria-pressed', 'false');
            eye.style.cssText = 'position:absolute;right:4px;top:50%;transform:translateY(-50%);width:36px;height:32px;border:0;background:transparent;cursor:pointer;font-size:16px;opacity:.6;';
            eye.onclick = function () {
                var show = pw.type === 'password';
                pw.type = show ? 'text' : 'password';
                eye.style.opacity = show ? '1' : '.6';
                eye.title = show ? '비밀번호 숨기기' : '비밀번호 보기';
                eye.setAttribute('aria-label', eye.title);
                eye.setAttribute('aria-pressed', show ? 'true' : 'false');
                try { pw.focus(); } catch (_e) { /* ignore */ }
            };
            pwWrap.appendChild(pw);
            pwWrap.appendChild(eye);
            var err = document.createElement('div');
            err.style.cssText = 'color:#dc2626;font-size:12px;min-height:16px;';
            var row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';
            var cancel = document.createElement('button');
            cancel.type = 'button'; cancel.textContent = '취소';
            var ok = document.createElement('button');
            ok.type = 'submit'; ok.textContent = '로그인';
            [cancel, ok].forEach(function (b) { b.style.cssText = 'padding:8px 14px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;font-size:14px;'; });
            ok.style.background = '#2563eb'; ok.style.color = '#fff'; ok.style.borderColor = '#2563eb';
            row.appendChild(cancel); row.appendChild(ok);
            [h, p, id, pwWrap, err, row].forEach(function (el) { box.appendChild(el); });
            wrap.appendChild(box);
            document.body.appendChild(wrap);
            setTimeout(function () { try { id.focus(); } catch (_e) { /* ignore */ } }, 0);

            // 2026-12-13 [U21] Esc 로 닫기(= 취소)
            function onKey(ev) {
                if (ev.key === 'Escape' || ev.key === 'Esc') { ev.preventDefault(); ev.stopPropagation(); close(null); }
            }
            document.addEventListener('keydown', onKey, true);
            function close(u) {
                document.removeEventListener('keydown', onKey, true);
                try { wrap.remove(); } catch (_e) { /* ignore */ }
                resolve(u || null);
            }
            cancel.onclick = function () { close(null); };
            box.onsubmit = function (ev) {
                ev.preventDefault();
                var parsed = toEmail(id.value);
                if (parsed.error) { err.textContent = parsed.error; return; }
                ok.disabled = true;
                err.textContent = '';
                var f = fb();
                Promise.resolve()
                    .then(function () { return auth.setPersistence(f.auth.Auth.Persistence.SESSION); })
                    .then(function () { return auth.signInWithEmailAndPassword(parsed.email, pw.value); })
                    .then(function (cred) { close(cred && cred.user); })
                    .catch(function (e) {
                        ok.disabled = false;
                        var code = e && e.code;
                        err.textContent = (code === 'auth/wrong-password' || code === 'auth/user-not-found' || code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials')
                            ? '아이디 또는 비밀번호가 맞지 않습니다.'
                            : (code === 'auth/too-many-requests' ? '잠시 뒤 다시 시도해 주세요.' : '로그인하지 못했습니다. 인터넷 연결을 확인해 주세요.');
                    });
            };
        });
    }

    var _signInPromise = null;
    var _signInNoPrompt = false;
    /** 로그인된(익명 아닌) 사용자. 없으면 로그인 창. 끝내 없으면 null */
    function ensureSignedIn(opts) {
        var auth = authOrNull();
        if (!auth) return Promise.resolve(null);
        if (usable(auth.currentUser)) return Promise.resolve(auth.currentUser);
        var wantPrompt = !(opts && opts.noPrompt);
        if (_signInPromise) {
            // 2026-12-14 [B83] 창 없이 확인하는 중(noPrompt — 보수방안 문구 미리 읽기 등)에 AI 버튼을 누르면 같은 확인을
            // 받아 로그인 창 없이 「401 로그인이 필요합니다」로 끝났다 — 확인이 끝나도 사용자가 없으면 이어서 로그인 창
            if (_signInNoPrompt && wantPrompt) {
                return _signInPromise.then(function (u) {
                    if (usable(u)) return u;
                    var side2 = geminiAuthOrNull();
                    return side2 ? promptLogin(side2) : null;
                });
            }
            return _signInPromise;
        }
        _signInNoPrompt = !wantPrompt;
        // 1) 본 앱 로그인(기본 앱)을 그대로 쓰고, 2) 없으면 AI 전용 앱의 이 탭 로그인, 3) 그래도 없으면 AI 전용 앱으로 로그인 창
        _signInPromise = waitForAuthReady(auth, 4000).then(function (u) {
            if (usable(u)) return u;
            var side = geminiAuthOrNull();
            if (!side) return null;
            var sideReady = usable(side.currentUser) ? Promise.resolve(side.currentUser) : waitForAuthReady(side, 1500);
            return sideReady.then(function (su) {
                if (usable(su)) return su;
                if (opts && opts.noPrompt) return null;
                return promptLogin(side);
            });
        }).finally(function () { _signInPromise = null; });
        return _signInPromise;
    }

    /**
     * 2026-12-13 [B28] 이 사용자가 로그인한 Firebase 앱의 Firestore — 본 앱 로그인이면 기본 앱, AI 미니 로그인이면 'geminiAuth' 앱.
     * 기본 앱 firestore() 로 부르면 미니 로그인 사용자는 로그인 안 된 것으로 보여 권한 오류가 난다.
     */
    function firestoreFor(user) {
        var f = fb();
        if (!f || typeof f.firestore !== 'function') return null;
        var uid = user && user.uid;
        try {
            var main = authOrNull();
            if (uid && main && main.currentUser && main.currentUser.uid === uid) return f.firestore();
        } catch (_e) { /* 아래 */ }
        try {
            var sideApp = typeof f.app === 'function' ? f.app(GEMINI_AUTH_APP) : null;
            var sideAuth = sideApp && (typeof sideApp.auth === 'function' ? sideApp.auth() : f.auth(sideApp));
            if (uid && sideAuth && sideAuth.currentUser && sideAuth.currentUser.uid === uid) {
                return typeof sideApp.firestore === 'function' ? sideApp.firestore() : f.firestore(sideApp);
            }
        } catch (_e) { /* 미니 로그인 앱 없음 */ }
        if (user && user.app) { try { return f.firestore(user.app); } catch (_e) { /* ignore */ } }
        return f.firestore();
    }

    function errorResponse(status, message) {
        var body = JSON.stringify({ error: { code: status, message: message } });
        return {
            ok: false, status: status,
            text: function () { return Promise.resolve(body); },
            json: function () { return Promise.resolve(JSON.parse(body)); }
        };
    }

    /** 서버 중계로 Gemini generateContent. 반환은 fetch Response 모양 */
    async function generate(model, request, opts) {
        var o = opts || {};
        var user = await ensureSignedIn({ noPrompt: !!o.noPrompt });
        if (!user) return errorResponse(401, '로그인이 필요합니다 — 로그인한 뒤 다시 눌러 주세요.');
        var token;
        try {
            token = await user.getIdToken();
        } catch (e) {
            // 2026-12-14 [B83] 오프라인·토큰 갱신 실패도 Response 모양으로 — 원시 FirebaseError가 그대로 던져져 안내가 깨졌다
            var offline = typeof navigator !== 'undefined' && navigator.onLine === false;
            return errorResponse(offline ? 0 : 401, offline
                ? '인터넷에 연결되어 있지 않아 AI를 부를 수 없습니다. 연결한 뒤 다시 눌러 주세요.'
                : '로그인 정보를 새로 받지 못했습니다 — 다시 로그인한 뒤 눌러 주세요.');
        }
        try {
            return await (o.fetch || fetch)(ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                body: JSON.stringify({ model: model, request: request }),
                signal: o.signal
            });
        } catch (e) {
            return errorResponse(0, '서버에 연결하지 못했습니다(인터넷 확인): ' + (e && e.message ? e.message : e));
        }
    }

    /**
     * 2026-12-12 AI 오류를 한글 원인 + 할 일로 — { kind: 'relogin'|'retry'|'none', message }
     * status 0 = 연결 실패(errorResponse). 서버 함수(functions/gemini-proxy.js)가 준 한글 문구는 그대로 쓰고,
     * Gemini 원본 오류(영어)는 상태 번호로 풀어 쓴다.
     */
    function describeError(status, bodyText) {
        var serverMsg = '';
        try {
            var j = JSON.parse(String(bodyText || ''));
            serverMsg = String((j && j.error && j.error.message) || '');
        } catch (_e) { /* 글이 JSON이 아님 */ }
        var korean = /[가-힣]/.test(serverMsg) ? serverMsg : '';
        var st = Number(status) || 0;
        if (st === 0) return { kind: 'retry', message: '서버에 연결하지 못했습니다. 인터넷(와이파이·데이터) 연결을 확인한 뒤 다시 시도해 주세요.' };
        if (st === 401) return { kind: 'relogin', message: korean || '로그인이 풀렸거나 오래되었습니다. 다시 로그인한 뒤 시도해 주세요.' };
        if (st === 403) return { kind: 'none', message: korean || 'AI를 쓸 권한이 없습니다(회사 가입 승인 전이거나 허용되지 않은 주소). 관리자에게 확인해 주세요.' };
        if (st === 413) return { kind: 'none', message: korean || '보내는 내용이 너무 큽니다. 사진을 줄이거나 범위를 나눠 다시 해 주세요.' };
        if (st === 429) return { kind: 'retry', message: korean || 'AI 호출이 잠깐 많았습니다(1인 분당 20회·하루 600회). 1~2분 뒤 다시 시도해 주세요.' };
        if (st === 400) return { kind: 'none', message: korean || 'AI가 요청을 받지 못했습니다(요청 형식 오류). 오류 기록을 관리자에게 알려 주세요.' };
        if (st === 504) return { kind: 'retry', message: korean || 'AI 응답이 늦어 중단했습니다. 잠시 뒤 다시 시도해 주세요.' };
        if (st >= 500) return { kind: 'retry', message: korean || 'AI 서버가 잠깐 응답하지 않습니다(' + st + '). 잠시 뒤 다시 시도해 주세요.' };
        return { kind: 'none', message: korean || ('AI 오류(' + st + ')') };
    }

    /** 실패한 응답 → Error(한글 문구). err.bsaGemini = { status, kind, detail } */
    async function errorFromResponse(res) {
        var text = '';
        try { text = await res.text(); } catch (_e) { /* ignore */ }
        var d = describeError(res && res.status, text);
        var err = new Error(d.message);
        err.bsaGemini = { status: (res && res.status) || 0, kind: d.kind, detail: String(text || '').slice(0, 300) };
        return err;
    }

    /** 다시 로그인: 본 앱 로그인이면 토큰만 새로 받고, AI 전용 로그인이면 로그아웃 후 로그인 창 */
    async function relogin() {
        var auth = authOrNull();
        if (auth && usable(auth.currentUser)) {
            try { await auth.currentUser.getIdToken(true); return auth.currentUser; } catch (_e) { /* 아래 로그인 창 */ }
        }
        var side = geminiAuthOrNull();
        if (!side) return null;
        try { if (side.currentUser) await side.signOut(); } catch (_e) { /* ignore */ }
        return promptLogin(side);
    }

    /**
     * 오류 안내 창(DOM만·inline 스타일 — 앱 CSS가 없는 보고서 요약·구조도 화면에서도 같게).
     * opts.onRetry: 「다시 시도」 누르면 부를 함수. 돌려주는 값: 'retry' | 'relogin' | 'close'
     */
    function showError(err, opts) {
        var o = opts || {};
        var info = (err && err.bsaGemini) || { kind: 'none' };
        var message = (err && err.message) || String(err || 'AI 오류');
        if (typeof document === 'undefined' || !document.body) return Promise.resolve('close');
        return new Promise(function (resolve) {
            var wrap = document.createElement('div');
            wrap.setAttribute('role', 'alertdialog');
            wrap.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;z-index:99999;';
            var box = document.createElement('div');
            box.style.cssText = 'background:#fff;color:#0f172a;padding:20px;border-radius:10px;width:min(380px,92vw);box-shadow:0 10px 30px rgba(0,0,0,.25);font-family:inherit;display:flex;flex-direction:column;gap:10px;';
            var h = document.createElement('div');
            h.textContent = o.title || 'AI를 부르지 못했습니다';
            h.style.cssText = 'font-weight:700;font-size:15px;';
            var p = document.createElement('div');
            p.textContent = message;
            p.style.cssText = 'font-size:13px;color:#334155;line-height:1.55;white-space:pre-line;';
            var row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;';
            function button(label, primary, value) {
                var b = document.createElement('button');
                b.type = 'button';
                b.textContent = label;
                b.style.cssText = 'padding:8px 14px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;font-size:14px;';
                if (primary) { b.style.background = '#2563eb'; b.style.color = '#fff'; b.style.borderColor = '#2563eb'; }
                b.onclick = function () { close(value); };
                row.appendChild(b);
                return b;
            }
            var first = null;
            if (info.kind === 'relogin') first = button('다시 로그인', true, 'relogin');
            if (typeof o.onRetry === 'function' && info.kind !== 'none') {
                var r = button('다시 시도', !first, 'retry');
                first = first || r;
            }
            var c = button('닫기', !first, 'close');
            first = first || c;
            [h, p, row].forEach(function (el) { box.appendChild(el); });
            wrap.appendChild(box);
            document.body.appendChild(wrap);
            setTimeout(function () { try { first.focus(); } catch (_e) { /* ignore */ } }, 0);
            // 2026-12-13 [U21] Esc 로 닫기
            function onKey(ev) {
                if (ev.key === 'Escape' || ev.key === 'Esc') { ev.preventDefault(); ev.stopPropagation(); close('close'); }
            }
            document.addEventListener('keydown', onKey, true);
            function close(v) {
                document.removeEventListener('keydown', onKey, true);
                try { wrap.remove(); } catch (_e) { /* ignore */ }
                resolve(v);
                if (v === 'relogin') {
                    relogin().then(function (u) {
                        if (u && typeof o.onRetry === 'function') o.onRetry();
                    });
                } else if (v === 'retry' && typeof o.onRetry === 'function') {
                    o.onRetry();
                }
            }
        });
    }

    var api = {
        ENDPOINT: ENDPOINT, generate: generate, ensureSignedIn: ensureSignedIn, firestoreFor: firestoreFor, _toEmail: toEmail,
        describeError: describeError, errorFromResponse: errorFromResponse, showError: showError, relogin: relogin
    };
    if (typeof window !== 'undefined') {
        window.BSA = window.BSA || {};
        window.BSA.gemini = api;
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
