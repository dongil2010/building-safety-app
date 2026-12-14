// 2026-12-03 보안 진단 A-3 — Firebase 로그인 토큰(ID token, RS256 JWT) 확인.
// 유료 OCR(Gemini·Cloud Vision)을 로그인한 직원만 쓰게 한다(익명 로그인 거부).
// Google 공개키(JWK)는 1시간 캐시. 외부 라이브러리 없이 WebCrypto만 쓴다(Workers·Node 22 공통).

export const FIREBASE_PROJECT_ID = 'building-safety-app-46821';
const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const JWK_TTL_MS = 60 * 60 * 1000;
let jwkCache = { at: 0, keys: null };
// 2026-12-14 [B84] 토큰의 kid가 캐시에 없으면(Google 키 교체) 캐시를 무시하고 한 번 다시 받는다 — 너무 잦지 않게 1분 간격
const JWK_FORCE_COOLDOWN_MS = 60 * 1000;
let jwkForcedAt = 0;

async function fetchGoogleJwks(force) {
  if (force) {
    if (Date.now() - jwkForcedAt < JWK_FORCE_COOLDOWN_MS && jwkCache.keys) return jwkCache.keys;
    jwkForcedAt = Date.now();
  } else if (jwkCache.keys && Date.now() - jwkCache.at < JWK_TTL_MS) return jwkCache.keys;
  const res = await fetch(JWK_URL);
  if (!res.ok) throw new Error('공개키 조회 실패 HTTP ' + res.status);
  const data = await res.json();
  const keys = Array.isArray(data && data.keys) ? data.keys : [];
  jwkCache = { at: Date.now(), keys };
  return keys;
}

function b64urlToBytes(s) {
  const b64 = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlJson(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

/**
 * 확인되면 토큰 내용(payload), 아니면 throw.
 * opts: { projectId, nowSec, getKeys, allowAnonymous }
 */
export async function verifyFirebaseIdToken(token, opts) {
  const o = opts || {};
  const projectId = o.projectId || FIREBASE_PROJECT_ID;
  const nowSec = o.nowSec != null ? o.nowSec : Math.floor(Date.now() / 1000);
  const getKeys = o.getKeys || fetchGoogleJwks;
  if (typeof token !== 'string' || token.length < 20 || token.length > 8000) throw new Error('토큰 없음');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('토큰 형식 오류');
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  if (header.alg !== 'RS256' || !header.kid) throw new Error('토큰 알고리즘 오류');
  let jwk = (await getKeys()).find((k) => k && k.kid === header.kid);
  if (!jwk) jwk = (await getKeys(true)).find((k) => k && k.kid === header.kid);   // [B84] 키 교체 직후
  if (!jwk) throw new Error('토큰 서명키 없음');
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  if (!ok) throw new Error('토큰 서명 불일치');
  if (payload.aud !== projectId) throw new Error('토큰 프로젝트 불일치');
  if (payload.iss !== 'https://securetoken.google.com/' + projectId) throw new Error('토큰 발급자 불일치');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('토큰 사용자 없음');
  if (!(Number(payload.exp) > nowSec)) throw new Error('토큰 만료');
  if (Number(payload.iat) > nowSec + 300) throw new Error('토큰 발급 시각 오류');
  const provider = payload.firebase && payload.firebase.sign_in_provider;
  if (!o.allowAnonymous && provider === 'anonymous') throw new Error('익명 로그인은 쓸 수 없음');
  return payload;
}
