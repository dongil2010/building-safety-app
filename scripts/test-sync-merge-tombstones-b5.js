'use strict';
// 2026-12-02 진단 B-5 2단계 — 지운 내용 칸·지운 전경사진·층별 PDF 뺀 표시가 다른 기기와 합칠 때 되살아나지 않게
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
const json = (v) => JSON.stringify(v);

// ---- (6) 지운 내용 칸 ----
const M = require('../js/core/sync-merge.js');
const base = { id: 'd1', defectType: '균열', positionUpdatedAt: 0 };
const server = Object.assign({}, base, {
    repairPhotoId: 'p_old', gridLoc: 'A-1',
    contentUpdatedAt: 1000, updatedAt: 1000, fieldAt: { repairPhotoId: 1000 }, contentBaseAt: 900, fieldAtThrough: 1000
});
// 이 기기에서 보수 사진 연결을 지움(칸 기록 2000)
const localDeleted = Object.assign({}, base, {
    gridLoc: 'A-1',
    contentUpdatedAt: 2000, updatedAt: 2000, fieldAt: { repairPhotoId: 2000 }, contentBaseAt: 900, fieldAtThrough: 2000
});
let m = M.mergeDefectRecord(server, localDeleted, null);
assert.ok(!('repairPhotoId' in m), '지운 칸이 되살아남: ' + m.repairPhotoId);
assert.strictEqual(m.gridLoc, 'A-1', '안 건드린 칸은 그대로');
m = M.mergeDefectRecord(localDeleted, server, null);   // 서버가 지운 쪽
assert.ok(!('repairPhotoId' in m), '서버에서 지운 칸을 옛 로컬이 되살림');

// 반대쪽이 더 나중에 다시 넣었으면 그 값
const reAdded = Object.assign({}, server, { repairPhotoId: 'p_new', contentUpdatedAt: 3000, updatedAt: 3000, fieldAt: { repairPhotoId: 3000 }, fieldAtThrough: 3000 });
m = M.mergeDefectRecord(reAdded, localDeleted, null);
assert.strictEqual(m.repairPhotoId, 'p_new', '지운 뒤 다른 기기가 다시 넣으면 다시 넣은 값');

// 칸 기록이 없는 옛 기기(그 칸을 모름) — 예전처럼 반대쪽 값을 둔다
const oldDevice = Object.assign({}, base, { gridLoc: 'A-1', contentUpdatedAt: 2500, updatedAt: 2500, fieldAt: {}, contentBaseAt: 900, fieldAtThrough: 2500 });
m = M.mergeDefectRecord(server, oldDevice, null);
assert.strictEqual(m.repairPhotoId, 'p_old', '칸 기록 없이 빠진 칸은 지운 것으로 보지 않음');

// ---- (7) 지운 전경사진 ----
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(sliceFn(app, 'function mergeOverviewPhotoTombs(') + sliceFn(app, 'function mergeOverviewPhotoLists(') + sliceFn(app, 'function mergeFloorPdfRemovedMaps('), ctx);
const tombs = ctx.mergeOverviewPhotoTombs({ p2: 2000 }, { p9: 1500, p2: 1000 });
assert.strictEqual(json(tombs), json({ p2: 2000, p9: 1500 }), '지운 표시는 합집합(나중 시각)');
const localList = [{ id: 'p1', caption: '정면' }, { id: 'p3', caption: '' }];           // 이 기기에서 p2 지움
const remoteList = [{ id: 'p1', caption: '정면' }, { id: 'p2', caption: '측면' }];     // 옛 목록
const merged = ctx.mergeOverviewPhotoLists(localList, remoteList, tombs);
assert.strictEqual(json(merged.map((p) => p.id)), json(['p1', 'p3']), '지운 전경사진이 되살아남');
assert.strictEqual(json(ctx.mergeOverviewPhotoLists(localList, remoteList).map((p) => p.id)), json(['p1', 'p3', 'p2']), '표시 없으면 예전처럼 합집합');
assert.ok(app.includes("merged.overviewPhotosDeleted = mergeOverviewPhotoTombs(localMatch?.overviewPhotosDeleted, b.overviewPhotosDeleted);"));
assert.ok(app.includes("liveBldg.overviewPhotosDeleted = Object.assign({}, liveBldg.overviewPhotosDeleted, { [id]: bsaSyncNow() });"), '지울 때 표시를 남김');

// ---- (8) 층별 PDF 뺀 표시 ----
const R = ctx.mergeFloorPdfRemovedMaps;
// 두 기기가 서로 다른 층을 뺌 → 둘 다 남음(예전엔 칸 통째로 하나만)
assert.strictEqual(json(R({ '1F': 1000 }, { '2F': 1100 })), json({ '1F': 1000, '2F': 1100 }));
// 뺀 뒤 다시 넣음(-시각)이 더 나중이면 다시 넣음
assert.strictEqual(json(R({ '1F': 1000 }, { '1F': -2000 })), json({ '1F': -2000 }));
// 다시 넣은 뒤 또 뺌
assert.strictEqual(json(R({ '1F': 3000 }, { '1F': -2000 })), json({ '1F': 3000 }));
// 시각 모르는 옛 「다시 넣음」(0)은 시각 있는 쪽에 진다
assert.strictEqual(json(R({ '1F': 0 }, { '1F': 1500 })), json({ '1F': 1500 }));
assert.strictEqual(json(R({ '1F': 0 }, {})), json({ '1F': 0 }));
// 옛 앱 판정(> 0이면 뺀 것)과 맞는다
const isRemoved = (v) => Number(v) > 0;
assert.strictEqual(isRemoved(R({ '1F': 1000 }, { '1F': -2000 })['1F']), false, '옛 앱도 다시 넣은 것으로 읽음');
assert.ok(/\[floorCode\]: -bsaSyncNow\(\)/.test(app), '다시 넣을 때 음수 시각');
assert.ok(/\[floorCode\]: bsaSyncNow\(\) \}\);\n\s*markBuildingMetaDirty\(bldg\);/.test(app), '뺄 때 서버 보정 시각');
assert.ok(app.includes('merged.floorPdfRemovedAt = mergeFloorPdfRemovedMaps(localMatch && localMatch.floorPdfRemovedAt, b.floorPdfRemovedAt);'));

console.log('test-sync-merge-tombstones-b5: ok');
