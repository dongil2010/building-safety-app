/**
 * Worker Storage 프록시에 허용할 URL.
 * SSRF·남의 버킷 중계 방지: 이 앱의 Firebase Storage 버킷(building-safety-app-46821) 객체 다운로드만.
 * (2026-12-03 보안 진단 A-3: 예전엔 세상의 모든 GCS/Firebase 버킷을 허용했다)
 * app.js 의 클라이언트 검사와 규칙을 맞춰 둔다 (js/core/firebase-storage-assets.js).
 */
export const ALLOWED_STORAGE_BUCKETS = [
  'building-safety-app-46821.firebasestorage.app',
  'building-safety-app-46821.appspot.com',
];

function bucketAllowed(name) {
  let b = String(name || '');
  try { b = decodeURIComponent(b); } catch { return false; }
  return ALLOWED_STORAGE_BUCKETS.indexOf(b.toLowerCase()) >= 0;
}

export function isAllowedStorageUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password || (u.port && u.port !== '443')) return false;
    const h = u.hostname.toLowerCase();
    const path = u.pathname || '';
    if (h === 'firebasestorage.googleapis.com') {
      const m = /^\/v0\/b\/([^/]+)\/o\/./.exec(path);
      return !!(m && bucketAllowed(m[1]));
    }
    if (h === 'storage.googleapis.com') {
      let m = /^\/download\/storage\/v1\/b\/([^/]+)\/o\/./.exec(path)
        || /^\/storage\/v1\/b\/([^/]+)\/o\/./.exec(path);
      if (m) return bucketAllowed(m[1]);
      m = /^\/([^/]+)\/./.exec(path);
      return !!(m && bucketAllowed(m[1]));
    }
    // 신규 버킷 호스트: <버킷>.firebasestorage.app/o/... 또는 /v0/b/<버킷>/o/...
    if (bucketAllowed(h)) {
      const m = /^\/v0\/b\/([^/]+)\/o\/./.exec(path);
      if (m) return bucketAllowed(m[1]);
      return /^\/o\/./.test(path);
    }
    return false;
  } catch {
    return false;
  }
}
