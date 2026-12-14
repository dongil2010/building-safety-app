'use strict';
// ============================================================================
// Gemini 서버 중계(2026-12-02, 보안 진단 A-3)
//
// 왜: 예전엔 배포 때 Gemini 키를 공개 HTML(index.html·report-summary.html·struct-plan.html)에 그대로
//     넣고 브라우저가 Gemini를 직접 불렀다. 사이트를 연 누구나(로그인 없이도) F12로 키를 가져가거나,
//     report-summary.html·struct-plan.html은 로그인 없이 화면에서 바로 유료 AI를 쓸 수 있었다.
// 이제: 키는 서버(Secret Manager: GEMINI_API_KEY)에만 있다. 브라우저는 Firebase 로그인 토큰을 붙여
//     이 함수를 부르고, 함수가 ① 토큰 확인 ② 익명 로그인 거부 ③ 회사 소속 확인 ④ 사람당 호출 수 제한
//     ⑤ 모델·크기 제한을 거친 뒤 Gemini를 부른다.
// 지역: asia-northeast3(서울). Cloudflare Worker는 엣지 위치 때문에 Gemini 지역 제한에 걸렸다(2026-09-16).
// ============================================================================

const ALLOWED_MODELS = new Set(['gemini-3.5-flash-lite']);
const MAX_BODY_BYTES = 12 * 1024 * 1024;       // 사진 1장(base64) + 프롬프트
const MAX_OUTPUT_TOKENS = 32768;               // 구조도 읽기가 가장 큼(js/core/struct-ai.js)
const PER_MINUTE = 20;
const PER_DAY = 600;
const UPSTREAM_TIMEOUT_MS = 90 * 1000;

const ALLOWED_ORIGIN_RE = [
    /^https:\/\/dongil2010\.github\.io$/,          // GitHub Pages(브라우저·Android 앱이 바로 여는 주소)
    /^https?:\/\/localhost(:\d+)?$/,               // Android 앱 오프라인 www, 로컬 개발
    /^https?:\/\/127\.0\.0\.1(:\d+)?$/,            // Electron 오프라인·로컬 개발
    /^capacitor:\/\/localhost$/
];

function corsOrigin(origin) {
    if (!origin) return '';
    return ALLOWED_ORIGIN_RE.some((re) => re.test(origin)) ? origin : '';
}

class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

/** 요청 본문 검사 — Gemini generateContent 모양만, 출력 토큰 상한 */
function sanitizeRequest(body) {
    if (!body || typeof body !== 'object') throw new HttpError(400, '요청 본문이 없습니다.');
    const model = String(body.model || '');
    if (!ALLOWED_MODELS.has(model)) throw new HttpError(400, '허용되지 않은 모델입니다: ' + model);
    const req = body.request;
    if (!req || typeof req !== 'object' || !Array.isArray(req.contents) || !req.contents.length) {
        throw new HttpError(400, 'contents가 없습니다.');
    }
    const out = { contents: req.contents };
    if (req.generationConfig && typeof req.generationConfig === 'object') {
        const g = Object.assign({}, req.generationConfig);
        const n = Number(g.maxOutputTokens);
        g.maxOutputTokens = Number.isFinite(n) && n > 0 ? Math.min(n, MAX_OUTPUT_TOKENS) : 4096;
        out.generationConfig = g;
    }
    return { model, request: out };
}

/** 사람당 분·일 호출 수(Firestore aiQuota/{uid}, Admin SDK만 씀 — 클라이언트는 규칙 기본 차단) */
async function checkQuota(db, uid, now) {
    const ref = db.collection('aiQuota').doc(uid);
    const minute = Math.floor(now / 60000);
    const day = new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10); // 한국 날짜
    await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const d = snap.exists ? snap.data() : {};
        const m = d.minute === minute ? (d.minuteCount || 0) : 0;
        const dc = d.day === day ? (d.dayCount || 0) : 0;
        if (m >= PER_MINUTE) throw new HttpError(429, '잠시(1분) 뒤 다시 시도해 주세요 — 1분에 ' + PER_MINUTE + '번까지입니다.');
        if (dc >= PER_DAY) throw new HttpError(429, '오늘 AI 사용 한도(' + PER_DAY + '번)를 넘었습니다. 내일 다시 쓸 수 있습니다.');
        tx.set(ref, { minute, minuteCount: m + 1, day, dayCount: dc + 1, at: now }, { merge: true });
    });
}

/** 토큰 → 회사 소속 직원인지. 클레임이 있으면 그걸, 없으면 users/{uid}.companyId + members 문서 */
async function authorize(admin, db, authHeader) {
    const m = /^Bearer (.+)$/.exec(authHeader || '');
    if (!m) throw new HttpError(401, '로그인이 필요합니다.');
    let decoded;
    try {
        decoded = await admin.auth().verifyIdToken(m[1]);
    } catch (_e) {
        throw new HttpError(401, '로그인이 만료됐습니다. 다시 로그인해 주세요.');
    }
    const provider = decoded.firebase && decoded.firebase.sign_in_provider;
    if (provider === 'anonymous') throw new HttpError(403, '익명 로그인으로는 쓸 수 없습니다.');
    const uid = decoded.uid;
    let companyId = typeof decoded.companyId === 'string' ? decoded.companyId : '';
    if (!companyId) {
        const u = await db.collection('users').doc(uid).get();
        companyId = (u.exists && typeof u.data().companyId === 'string') ? u.data().companyId : '';
    }
    if (!companyId) throw new HttpError(403, '회사에 소속된 계정만 쓸 수 있습니다.');
    const member = await db.collection('companies').doc(companyId).collection('members').doc(uid).get();
    if (!member.exists) throw new HttpError(403, '회사에 소속된 계정만 쓸 수 있습니다.');
    return { uid, companyId };
}

/**
 * HTTP 처리 본체. deps = { admin, db, apiKey, fetch, now }
 * req/res 는 Express 모양(Cloud Functions onRequest).
 */
async function handleGeminiRequest(req, res, deps) {
    const origin = corsOrigin(req.headers.origin || '');
    if (origin) {
        res.set('Access-Control-Allow-Origin', origin);
        res.set('Vary', 'Origin');
        res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.set('Access-Control-Max-Age', '3600');
    }
    if (req.method === 'OPTIONS') { res.status(origin ? 204 : 403).send(''); return; }
    try {
        if (req.method !== 'POST') throw new HttpError(405, 'POST만 받습니다.');
        if (req.headers.origin && !origin) throw new HttpError(403, '허용되지 않은 주소에서 부른 요청입니다.');
        const size = req.rawBody ? req.rawBody.length : Buffer.byteLength(JSON.stringify(req.body || ''));
        if (size > MAX_BODY_BYTES) throw new HttpError(413, '요청이 너무 큽니다(사진을 줄여 주세요).');
        const { uid } = await authorize(deps.admin, deps.db, req.headers.authorization);
        const { model, request } = sanitizeRequest(req.body);
        // 2026-12-14 [I38] 키가 없으면 호출 수를 깎기 전에 멈춘다(예전엔 503이어도 분·일 횟수가 줄었다)
        if (!deps.apiKey) throw new HttpError(503, '서버에 AI 키가 설정되지 않았습니다.');
        await checkQuota(deps.db, uid, deps.now ? deps.now() : Date.now());

        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
        let upstream;
        let text;
        try {
            upstream = await (deps.fetch || fetch)(
                'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
                {
                    method: 'POST',
                    // 키는 주소가 아니라 머리글로(로그에 주소가 남아도 키는 안 남게)
                    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': deps.apiKey },
                    body: JSON.stringify(request),
                    signal: ctrl.signal
                }
            );
            // [I38] 본문 받기까지 시간 제한 안에서 — 머리글만 오고 본문이 멈추면 예전엔 제한이 풀려 끝없이 기다렸다
            text = await upstream.text();
        } catch (e) {
            throw new HttpError(504, 'AI 응답이 늦어 중단했습니다. 다시 시도해 주세요.');
        } finally {
            clearTimeout(timer);
        }
        res.status(upstream.status).set('Content-Type', 'application/json; charset=utf-8').send(text);
    } catch (e) {
        const status = e instanceof HttpError ? e.status : 500;
        if (status === 500) console.error('gemini proxy error:', e);
        res.status(status).json({ error: { code: status, message: e instanceof HttpError ? e.message : '서버 오류' } });
    }
}

module.exports = {
    handleGeminiRequest, sanitizeRequest, corsOrigin, checkQuota, authorize, HttpError,
    ALLOWED_MODELS, PER_MINUTE, PER_DAY, MAX_BODY_BYTES
};
