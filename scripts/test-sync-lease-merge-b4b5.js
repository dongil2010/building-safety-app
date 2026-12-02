'use strict';
// 2026-12-02 진단 B-4·B-5 1단계 — 동기화 잠금(시계·같은 계정·해제), 위치 칸 되살아남, 미룬 사진 삭제 읽기
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
function sliceFn(src, header) {
    const at = src.indexOf(header);
    assert.ok(at >= 0, header + ' 없음');
    const lineStart = src.lastIndexOf('\n', at) + 1;
    const indent = src.slice(lineStart, at);
    const close = '\n' + indent + '}\n';
    return src.slice(at, src.indexOf(close, at) + close.length);
}

// ---- 잠금 판정(실제 코드) ----
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext([
    'var SYNC_LEASE_STALE_MS = 60000;',
    sliceFn(app, 'function bsaSyncNow('),
    sliceFn(app, 'function isSyncLeaseFresh('),
    sliceFn(app, 'function isForeignSyncLease(')
].join('\n'), ctx);
const T = 1_800_000_000_000; // 서버 시각
const lease = (o) => Object.assign({ token: 'tA', ownerId: 'u1', deviceId: 'dA', startedAt: T, heartbeatAt: T }, o);

// (2) 같은 계정이라도 다른 기기의 살아 있는 잠금은 「남의 것」
assert.strictEqual(ctx.isForeignSyncLease(lease(), 'tB', 'u1', 'dB', T + 5000), true, '같은 직원의 다른 기기(PC↔태블릿)');
assert.strictEqual(ctx.isForeignSyncLease(lease(), 'tB', 'u2', 'dB', T + 5000), true, '다른 직원');
assert.strictEqual(ctx.isForeignSyncLease(lease(), 'tA2', 'u1', 'dA', T + 5000), false, '이 기기 잠금은 회수');
assert.strictEqual(ctx.isForeignSyncLease(lease(), 'tA', 'u9', 'dZ', T + 5000), false, '내 토큰');
assert.strictEqual(ctx.isForeignSyncLease(lease({ deviceId: undefined }), 'tB', 'u1', 'dB', T + 5000), false, '기기 ID 없는 아주 옛 잠금은 계정으로');
assert.strictEqual(ctx.isForeignSyncLease(lease(), 'tB', 'u2', 'dB', T + 61000), false, '만료된 잠금은 회수');

// (1) 시계가 2분 빠른 기기: 예전(Date.now)엔 살아 있는 잠금을 만료로 봤다 → 서버 보정 시각으로는 살아 있음
const skew = 120000;
ctx.window.__bsaClockOffsetMs = -skew;              // 이 기기 시계 = 서버 + 2분, 보정값 -2분
// vm 안의 Date는 따로라 그 안에서 바꾼다
vm.runInContext('var __realNow = Date.now; Date.now = function () { return ' + (T + 5000 + skew) + '; };', ctx);
try {
    const deviceNow = vm.runInContext('Date.now()', ctx);
    assert.strictEqual(ctx.isForeignSyncLease(lease(), 'tB', 'u2', 'dB', deviceNow), false, '(옛 방식 재현) 기기 시각으로는 만료로 보임');
    assert.strictEqual(ctx.isForeignSyncLease(lease(), 'tB', 'u2', 'dB', ctx.bsaSyncNow()), true, '서버 보정 시각으로는 아직 남의 잠금');
} finally {
    vm.runInContext('Date.now = __realNow;', ctx);
}
const acquire = sliceFn(app, 'async function acquireCompanySyncLease(');
const tryAcq = sliceFn(app, 'async function tryAcquireSyncLease(');
const beat = sliceFn(app, 'async function heartbeatCompanySyncLease(');
assert.strictEqual((acquire.match(/const now = bsaSyncNow\(\)/g) || []).length, 2, '잠금 잡기 두 곳 모두 서버 보정 시각');
assert.ok(/const now = bsaSyncNow\(\)/.test(tryAcq) && !/isForeignSyncLease\([^)]*Date\.now\(\)\)/.test(tryAcq));
assert.ok(/heartbeatAt: bsaSyncNow\(\)/.test(beat), 'heartbeat도 서버 보정 시각');

// (3) 해제 실패 시 확인 없이 지우지 않음
const release = sliceFn(app, 'async function releaseCompanySyncLease(');
assert.strictEqual((release.match(/FieldValue\.delete\(\)/g) || []).length, 1, '트랜잭션 안의 삭제 한 곳만');
assert.ok(!/catch \(e\) \{[\s\S]*docRef\.set\(/.test(release), '실패 후 대체 삭제 없음');

// ---- (5) 위치 칸: 나중에 고친 쪽에 없는 칸은 지움 ----
const M = require('../js/core/sync-merge.js');
const areaRec = {
    id: 'd1', shapeType: 'area', areaShape: 'polygon', areaPoints: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }],
    areaX1: 1, areaY1: 1, areaX2: 5, areaY2: 5, x: 3, y: 3,
    positionUpdatedAt: 1000, contentUpdatedAt: 1000, updatedAt: 1000, defectType: '균열'
};
// 이 기기에서 점 마킹으로 바꿈(영역 칸 삭제, 위치 시각 올림)
const pointRec = { id: 'd1', x: 3, y: 3, positionUpdatedAt: 2000, contentUpdatedAt: 1000, updatedAt: 2000, defectType: '균열' };
const m1 = M.mergeDefectRecord(areaRec, pointRec, null);   // 서버=옛 영역, 로컬=새 점
['shapeType', 'areaShape', 'areaPoints', 'areaX1', 'areaY2'].forEach((k) => assert.ok(!(k in m1), '점으로 바꾼 뒤 ' + k + ' 가 되살아남'));
const m2 = M.mergeDefectRecord(pointRec, areaRec, null);   // 반대 방향(서버가 새 점)
assert.ok(!('areaPoints' in m2) && !('shapeType' in m2), '서버가 새 점이면 옛 로컬 영역이 덮지 않음');
// 영역이 더 나중이면 영역 그대로
const newerArea = Object.assign({}, areaRec, { positionUpdatedAt: 3000 });
const m3 = M.mergeDefectRecord(pointRec, newerArea, null);
assert.strictEqual(m3.areaShape, 'polygon');
assert.strictEqual(m3.areaPoints.length, 3);
// 위치 시각이 둘 다 없으면 예전 규칙 그대로(지우지 않음)
const noTs = M.mergeDefectRecord(Object.assign({}, areaRec, { positionUpdatedAt: 0 }), Object.assign({}, pointRec, { positionUpdatedAt: 0 }), null);
assert.ok(noTs.areaPoints, '위치 시각 없는 옛 기록은 건드리지 않음');

// 결함 수정창에서 칠·테두리·각도를 바꾸면 위치 시각을 찍는다
assert.ok(/const areaBefore = JSON\.stringify\(\[areaD\.areaFillStyle/.test(app) && /touchDefectPositionUpdatedAt\(areaD\)/.test(app));

// ---- (9) 미룬 사진 삭제는 엄격 읽기 ----
const deferred = sliceFn(app, 'async function processDeferredPhotoDeletes(');
assert.ok(deferred.includes('await readFloorBundleForSync(bldg, floorKey.slice(bldg.id.length + 1), null)'), '엄격 읽기 사용');
assert.ok(!/await readFloorSyncBundle\(/.test(deferred), '실패를 삼키는 읽기 안 씀');
assert.ok(/catch \(e\) \{\s*console\.warn\('\[사진\] 미룬 삭제: 층 문서 조회 실패 — 다음에 다시:'[\s\S]{0,40}continue;/.test(deferred), '읽기 실패면 그 층은 건너뜀');

console.log('test-sync-lease-merge-b4b5: ok');
