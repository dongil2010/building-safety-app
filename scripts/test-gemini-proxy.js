'use strict';
// 2026-12-02 보안 진단 A-3 — Gemini 키는 서버에만, 서버 중계는 로그인·회사 소속·호출 수를 확인한다.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const P = require('../functions/gemini-proxy');

const root = path.join(__dirname, '..');

// ---- 가짜 Admin SDK / Firestore ----
function makeDeps(opts) {
    const o = opts || {};
    const store = new Map(Object.entries(o.docs || {}));
    const doc = (p) => ({
        _p: p,
        get: async () => ({ exists: store.has(p), data: () => store.get(p) }),
        collection: (c) => ({ doc: (id) => doc(p + '/' + c + '/' + id) })
    });
    const db = {
        collection: (c) => ({ doc: (id) => doc(c + '/' + id) }),
        runTransaction: async (fn) => fn({
            get: (ref) => ref.get(),
            set: (ref, v) => store.set(ref._p, Object.assign({}, store.get(ref._p) || {}, v))
        })
    };
    const tokens = o.tokens || {};
    const admin = { auth: () => ({ verifyIdToken: async (t) => { if (!tokens[t]) throw new Error('bad'); return tokens[t]; } }) };
    const calls = [];
    const fetchMock = async (url, init) => { calls.push({ url, init }); return { status: 200, text: async () => '{"candidates":[]}' }; };
    return { deps: { admin, db, apiKey: 'SERVER_KEY', fetch: fetchMock, now: () => o.now || 1_700_000_000_000 }, calls, store };
}
function makeRes() {
    const r = { statusCode: 0, headers: {}, body: undefined };
    r.status = (c) => { r.statusCode = c; return r; };
    r.set = (k, v) => { r.headers[k.toLowerCase()] = v; return r; };
    r.send = (b) => { r.body = b; return r; };
    r.json = (b) => { r.body = b; return r; };
    return r;
}
const goodBody = { model: 'gemini-3.5-flash-lite', request: { contents: [{ parts: [{ text: 'hi' }] }], generationConfig: { maxOutputTokens: 999999 } } };
const req = (over) => Object.assign({ method: 'POST', headers: { origin: 'https://dongil2010.github.io', authorization: 'Bearer good' }, body: goodBody }, over || {});
const memberDocs = { 'users/u1': { companyId: 'c1' }, 'companies/c1/members/u1': { role: 'member' } };
const tokens = { good: { uid: 'u1', firebase: { sign_in_provider: 'password' } }, anon: { uid: 'a1', firebase: { sign_in_provider: 'anonymous' } }, outsider: { uid: 'x9', firebase: { sign_in_provider: 'password' } } };

(async () => {
    // 정상: 회사 직원 → Gemini로 넘김, 키는 머리글로(주소에 없음), 출력 토큰 상한
    {
        const { deps, calls } = makeDeps({ docs: memberDocs, tokens });
        const res = makeRes();
        await P.handleGeminiRequest(req(), res, deps);
        assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
        assert.strictEqual(calls.length, 1);
        assert.ok(!/key=/.test(calls[0].url), '키를 주소에 넣지 않음');
        assert.strictEqual(calls[0].init.headers['x-goog-api-key'], 'SERVER_KEY');
        assert.strictEqual(JSON.parse(calls[0].init.body).generationConfig.maxOutputTokens, 32768, '출력 토큰 상한');
        assert.strictEqual(res.headers['access-control-allow-origin'], 'https://dongil2010.github.io');
    }
    const expectStatus = async (name, r, status, depsOpts) => {
        const { deps, calls } = makeDeps(Object.assign({ docs: memberDocs, tokens }, depsOpts || {}));
        const res = makeRes();
        await P.handleGeminiRequest(r, res, deps);
        assert.strictEqual(res.statusCode, status, name + ' → ' + res.statusCode + ' ' + JSON.stringify(res.body));
        assert.strictEqual(calls.length, 0, name + ': Gemini를 부르지 않음');
    };
    await expectStatus('토큰 없음', req({ headers: { origin: 'https://dongil2010.github.io' } }), 401);
    await expectStatus('가짜 토큰', req({ headers: { origin: 'https://dongil2010.github.io', authorization: 'Bearer nope' } }), 401);
    await expectStatus('익명 로그인', req({ headers: { origin: 'https://dongil2010.github.io', authorization: 'Bearer anon' } }), 403);
    await expectStatus('회사 없는 계정', req({ headers: { origin: 'https://dongil2010.github.io', authorization: 'Bearer outsider' } }), 403);
    await expectStatus('users엔 회사가 있지만 members에 없음(내보낸 직원)', req(), 403, { docs: { 'users/u1': { companyId: 'c1' } } });
    await expectStatus('다른 모델', req({ body: { model: 'gemini-ultra-expensive', request: goodBody.request } }), 400);
    await expectStatus('contents 없음', req({ body: { model: 'gemini-3.5-flash-lite', request: {} } }), 400);
    await expectStatus('남의 사이트에서 부름', req({ headers: { origin: 'https://evil.example', authorization: 'Bearer good' } }), 403);
    await expectStatus('GET', req({ method: 'GET' }), 405);
    await expectStatus('너무 큼', req({ rawBody: Buffer.alloc(P.MAX_BODY_BYTES + 1) }), 413);

    {
        const { deps, calls } = makeDeps({ docs: memberDocs, tokens });
        deps.apiKey = '';
        const res = makeRes();
        await P.handleGeminiRequest(req(), res, deps);
        assert.strictEqual(res.statusCode, 503);
        assert.strictEqual(calls.length, 0);
    }
    // 사전 요청(OPTIONS)
    {
        const { deps } = makeDeps({ docs: memberDocs, tokens });
        const res = makeRes();
        await P.handleGeminiRequest(req({ method: 'OPTIONS' }), res, deps);
        assert.strictEqual(res.statusCode, 204);
        const res2 = makeRes();
        await P.handleGeminiRequest(req({ method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), res2, deps);
        assert.strictEqual(res2.statusCode, 403);
    }
    // 호출 수 제한: 1분에 PER_MINUTE번, 다음 분엔 다시
    {
        const { deps, calls } = makeDeps({ docs: memberDocs, tokens });
        for (let i = 0; i < P.PER_MINUTE; i++) {
            const res = makeRes();
            await P.handleGeminiRequest(req(), res, deps);
            assert.strictEqual(res.statusCode, 200);
        }
        const over = makeRes();
        await P.handleGeminiRequest(req(), over, deps);
        assert.strictEqual(over.statusCode, 429, '1분 한도');
        assert.strictEqual(calls.length, P.PER_MINUTE);
        deps.now = () => 1_700_000_000_000 + 61_000;
        const next = makeRes();
        await P.handleGeminiRequest(req(), next, deps);
        assert.strictEqual(next.statusCode, 200, '다음 분엔 다시');
    }
    // 허용 주소
    ['https://dongil2010.github.io', 'https://localhost', 'http://localhost:8000', 'http://127.0.0.1:53211', 'capacitor://localhost'].forEach((o) => assert.strictEqual(P.corsOrigin(o), o));
    ['https://dongil2010.github.io.evil.com', 'https://attacker.github.io', 'http://localhost.evil.com'].forEach((o) => assert.strictEqual(P.corsOrigin(o), ''));

    // ---- 브라우저 쪽: 키를 어디에도 두지 않는다 ----
    const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    const files = ['app.js', 'js/core/struct-ai.js', 'js/report/summary-ai.js', 'js/report/summary-page.js', 'js/struct-plan-page.js', 'js/shared/gemini-proxy.js'];
    files.forEach((f) => {
        const t = fs.readFileSync(path.join(root, f), 'utf8');
        assert.ok(!/generativelanguage\.googleapis\.com/.test(t), f + ': 브라우저에서 Gemini를 직접 부르지 않음');
        assert.ok(!/window\.GEMINI_DIRECT_API_KEY\s*\|\|/.test(t) && !/GEMINI_DIRECT_API_KEY\s*=/.test(t), f + ': 키 변수 안 씀');
    });
    assert.ok(/window\.BSA\.gemini\.generate\('gemini-3\.5-flash-lite'/.test(app), 'R값 OCR은 서버 중계로');
    const prep = fs.readFileSync(path.join(root, 'scripts', 'prepare-pages.py'), 'utf8');
    assert.ok(!/os\.environ\.get\("GEMINI_API_KEY"/.test(prep), '배포 스크립트가 키를 읽지 않음');
    const wf = fs.readFileSync(path.join(root, '.github', 'workflows', 'deploy-web.yml'), 'utf8');
    assert.ok(!/secrets\.GEMINI_API_KEY/.test(wf), '배포 워크플로가 키를 넘기지 않음');
    ['index.html', 'report-summary.html', 'struct-plan.html'].forEach((f) => {
        assert.ok(fs.readFileSync(path.join(root, f), 'utf8').includes('js/shared/gemini-proxy.js'), f + ' 에 서버 중계 모듈');
    });

    // ---- 브라우저 쪽 모듈: 로그인 토큰을 붙여 서버로 ----
    global.window = {
        firebase: {
            apps: [1],
            auth: () => ({ currentUser: { isAnonymous: false, getIdToken: async () => 'TOKEN123' } })
        }
    };
    delete require.cache[require.resolve('../js/shared/gemini-proxy.js')];
    const G = require('../js/shared/gemini-proxy.js');
    let sent = null;
    const r = await G.generate('gemini-3.5-flash-lite', { contents: [] }, { fetch: async (u, init) => { sent = { u, init }; return { ok: true, status: 200 }; } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(sent.u, 'https://asia-northeast3-building-safety-app-46821.cloudfunctions.net/gemini');
    assert.strictEqual(sent.init.headers.Authorization, 'Bearer TOKEN123');
    assert.deepStrictEqual(JSON.parse(sent.init.body), { model: 'gemini-3.5-flash-lite', request: { contents: [] } });
    assert.deepStrictEqual(G._toEmail('Hong1234'), { email: 'hong1234@bsa-id.local' });
    assert.ok(G._toEmail('1abc').error);
    // 익명 로그인이면 서버를 부르지 않는다(로그인 창 없이)
    global.window.firebase.auth = () => ({ currentUser: { isAnonymous: true }, onAuthStateChanged: (cb) => { cb({ isAnonymous: true }); return () => {}; } });
    let called = false;
    const r2 = await G.generate('gemini-3.5-flash-lite', { contents: [] }, { noPrompt: true, fetch: async () => { called = true; } });
    assert.strictEqual(r2.status, 401);
    assert.strictEqual(called, false);

    // 2026-12-12 오류 → 한글 원인 + 할 일(다시 로그인·다시 시도)
    assert.strictEqual(G.describeError(401, '{}').kind, 'relogin');
    assert.strictEqual(G.describeError(0, '').kind, 'retry');
    assert.strictEqual(G.describeError(429, '{"error":{"message":"Resource exhausted"}}').kind, 'retry');
    assert.ok(/1~2분/.test(G.describeError(429, '{"error":{"message":"Resource exhausted"}}').message), '영어 원문 대신 한글');
    assert.strictEqual(G.describeError(403, '{"error":{"code":403,"message":"회사 승인 전입니다."}}').message, '회사 승인 전입니다.', '서버 한글 문구는 그대로');
    assert.strictEqual(G.describeError(403, '').kind, 'none');
    assert.strictEqual(G.describeError(503, 'oops').kind, 'retry');
    const e401 = await G.errorFromResponse({ status: 401, text: async () => '{"error":{"message":"토큰이 만료되었습니다."}}' });
    assert.ok(e401 instanceof Error && e401.message === '토큰이 만료되었습니다.' && e401.bsaGemini.kind === 'relogin');

    console.log('test-gemini-proxy: ok');
})().catch((e) => { console.error(e); process.exit(1); });
