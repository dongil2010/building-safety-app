// Cloudflare Worker 보안(2026-12-03 보안 진단 A-3)
// - Storage 프록시는 이 앱 버킷만, 리다이렉트 안 따라감, 크기 상한
// - 유료 OCR은 Firebase 로그인 토큰(익명 거부) 필수
// - CORS는 허용 출처만
// - 대시보드용 한 파일 사본은 원본에서 만든 것과 같아야 함
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { isAllowedStorageUrl } from '../cloudflare-worker/storage-url-allowlist.js';
import { verifyFirebaseIdToken, FIREBASE_PROJECT_ID } from '../cloudflare-worker/firebase-id-token.js';
import worker, { pickAllowedOrigin } from '../cloudflare-worker/ocr-proxy.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const workerSrc = readFileSync(path.join(here, '..', 'cloudflare-worker', 'ocr-proxy.js'), 'utf8');
const B = 'building-safety-app-46821.firebasestorage.app';

// ---- 버킷 고정 ----
assert.strictEqual(isAllowedStorageUrl(`https://firebasestorage.googleapis.com/v0/b/${B}/o/companies%2Fx.jpg?alt=media&token=abc`), true);
assert.strictEqual(isAllowedStorageUrl(`https://${B}/v0/b/${B}/o/companies%2Fx.jpg`), true);
assert.strictEqual(isAllowedStorageUrl(`https://${B}/o/companies%2Fx.jpg`), true);
assert.strictEqual(isAllowedStorageUrl('https://storage.googleapis.com/building-safety-app-46821.appspot.com/releases/latest.json'), true);
assert.strictEqual(isAllowedStorageUrl(`https://${B}/v0/b/x/o/companies%2Fx.jpg`), false, '경로 속 다른 버킷');
assert.strictEqual(isAllowedStorageUrl('https://firebasestorage.googleapis.com/v0/b/evil.appspot.com/o/a.jpg'), false, '남의 버킷');
assert.strictEqual(isAllowedStorageUrl('https://storage.googleapis.com/evil-bucket/a.jpg'), false);
assert.strictEqual(isAllowedStorageUrl('https://storage.googleapis.com/download/storage/v1/b/evil/o/a'), false);
assert.strictEqual(isAllowedStorageUrl('https://evil.firebasestorage.app/o/a.jpg'), false);
assert.strictEqual(isAllowedStorageUrl(`http://firebasestorage.googleapis.com/v0/b/${B}/o/a.jpg`), false, 'https만');
assert.strictEqual(isAllowedStorageUrl(`https://u:p@firebasestorage.googleapis.com/v0/b/${B}/o/a.jpg`), false);
assert.strictEqual(isAllowedStorageUrl('https://vision.googleapis.com/v1/images:annotate'), false);
assert.strictEqual(isAllowedStorageUrl('https://example.com/secret'), false);

// ---- 출처 ----
assert.strictEqual(pickAllowedOrigin('https://dongil2010.github.io', {}), 'https://dongil2010.github.io');
assert.strictEqual(pickAllowedOrigin('http://127.0.0.1:37645', {}), 'http://127.0.0.1:37645', 'PC 프로그램 내장 서버');
assert.strictEqual(pickAllowedOrigin('capacitor://localhost', {}), 'capacitor://localhost');
assert.strictEqual(pickAllowedOrigin('https://evil.example', {}), 'https://dongil2010.github.io', '남의 출처엔 * 대신 앱 주소');
assert.strictEqual(pickAllowedOrigin('http://127.0.0.1.evil.example', {}), 'https://dongil2010.github.io');
assert.strictEqual(pickAllowedOrigin('https://a.example', { ALLOWED_ORIGIN: 'https://a.example, https://b.example' }), 'https://a.example');

// ---- 로그인 토큰 ----
const subtle = webcrypto.subtle;
const kp = await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const pubJwk = Object.assign(await subtle.exportKey('jwk', kp.publicKey), { kid: 'k1' });
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const now = 1_800_000_000;
async function makeToken(over, kid) {
    const header = { alg: 'RS256', kid: kid || 'k1', typ: 'JWT' };
    const payload = Object.assign({
        aud: FIREBASE_PROJECT_ID, iss: 'https://securetoken.google.com/' + FIREBASE_PROJECT_ID,
        sub: 'uid1', iat: now - 10, exp: now + 3000, firebase: { sign_in_provider: 'password' }
    }, over || {});
    const data = b64u(JSON.stringify(header)) + '.' + b64u(JSON.stringify(payload));
    const sig = await subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(data));
    return data + '.' + b64u(sig);
}
const opts = { nowSec: now, getKeys: async () => [pubJwk] };
assert.strictEqual((await verifyFirebaseIdToken(await makeToken(), opts)).sub, 'uid1');
const rejects = async (tok, why) => assert.rejects(() => verifyFirebaseIdToken(tok, opts), undefined, why);
await rejects(await makeToken({ firebase: { sign_in_provider: 'anonymous' } }), '익명 거부');
await rejects(await makeToken({ exp: now - 1 }), '만료');
await rejects(await makeToken({ aud: 'other-project' }), '다른 프로젝트');
await rejects(await makeToken({ iss: 'https://evil' }), '다른 발급자');
await rejects(await makeToken({}, 'unknown'), '모르는 키');
const good = await makeToken();
const forged = good.split('.').slice(0, 1).concat([b64u(JSON.stringify({ aud: FIREBASE_PROJECT_ID, iss: 'https://securetoken.google.com/' + FIREBASE_PROJECT_ID, sub: 'admin', iat: now, exp: now + 99 })), good.split('.')[2]]).join('.');
await rejects(forged, '내용 바꾼 토큰');
await rejects('', '토큰 없음');
await rejects('a.b', '형식 오류');

// ---- Worker 본체: 토큰 없는 OCR은 키를 쓰기 전에 401 ----
let upstreamCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
    upstreamCalls++;
    if (String(url).includes('googleapis.com/service_accounts')) return new Response(JSON.stringify({ keys: [] }));
    return new Response('{}');
};
try {
    const req = (body, origin) => new Request('https://w.example/', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin || 'https://evil.example' }, body: JSON.stringify(body)
    });
    let res = await worker.fetch(req({ image: 'data:image/jpeg;base64,AAAA' }), { GEMINI_API_KEY: 'k', GOOGLE_VISION_API_KEY: 'v' });
    assert.strictEqual(res.status, 401, '토큰 없는 OCR');
    assert.strictEqual(res.headers.get('Access-Control-Allow-Origin'), 'https://dongil2010.github.io', 'CORS * 아님');
    assert.strictEqual(upstreamCalls, 0, '토큰 없으면 유료 OCR을 부르지 않음');
    res = await worker.fetch(req({ image: 'data:image/jpeg;base64,AAAA', idToken: 'x'.repeat(40) }), { GEMINI_API_KEY: 'k' });
    assert.strictEqual(res.status, 401, '가짜 토큰');
    res = await worker.fetch(req({ action: 'proxyStorage', url: 'https://storage.googleapis.com/evil-bucket/a.jpg' }), {});
    assert.strictEqual(res.status, 400, '남의 버킷 중계 거부');
    res = await worker.fetch(req({ action: 'ping' }, 'https://dongil2010.github.io'), {});
    assert.strictEqual(res.status, 200);
} finally {
    globalThis.fetch = realFetch;
}

// ---- 소스 고정 검사 ----
assert.ok(workerSrc.includes("action === 'proxyStorage'"));
assert.ok(workerSrc.includes("Authorization = 'Firebase '"));
assert.ok(!/Authorization: 'Bearer /.test(workerSrc));
assert.ok(workerSrc.includes("redirect: 'manual'") && !workerSrc.includes("redirect: 'follow'"), '리다이렉트 안 따라감');
assert.ok(workerSrc.includes('limitStream(upstream.body, MAX_PROXY_BYTES)'), '스트리밍 크기 상한');
assert.ok(!/ALLOWED_ORIGIN \|\| '\*'/.test(workerSrc), 'CORS * 기본값 없음');

// 대시보드용 한 파일 사본이 원본과 같은가
execFileSync(process.execPath, [path.join(here, 'build-worker-single-file.js'), '--check'], { stdio: 'pipe' });

console.log('ok storage-url-allowlist + worker auth/origin/size checks');
