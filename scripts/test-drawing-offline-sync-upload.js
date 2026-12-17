#!/usr/bin/env node
'use strict';

/**
 * 2026-12-12 오프라인 도면 편집·교체 후 온라인 복귀 시 전체 도면 자산 업로드 회귀 테스트.
 * - 기본 도면(4000)뿐 아니라 고해상도 티어(4000/8000/16000), DXF 벡터 PDF, PDF 삭제,
 *   누락 티어 서버 정리, floorPdfUpdatedAt 도장, 오프라인 복귀/백그라운드 깨우기/캐시 보호를 검증한다.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const purgeGuard = require(path.join(root, 'js', 'core', 'cache-purge-guard.js'));

const OLD = 'data:image/jpeg;base64,' + 'O'.repeat(3000);
const NEW_4K = 'data:image/jpeg;base64,' + '4'.repeat(3000);
const NEW_8K = 'data:image/jpeg;base64,' + '8'.repeat(3000);
const OLD_PDF = 'data:application/pdf;base64,' + 'P'.repeat(200);
const NEW_PDF = 'data:application/pdf;base64,' + 'N'.repeat(200);

function createSyncSandbox(opts) {
    opts = opts || {};
    const ls = new Map();
    const calls = [];
    const cloud = {
        failTiers: false,
        failPdf: false,
        failRaster: false,
        serverClock: opts.serverClock || 5000,
        drawings: Object.assign({}, opts.drawings || {}),
        tiers: Object.assign({}, opts.tiers || {}),
        pdfs: Object.assign({}, opts.pdfs || {})
    };
    const idbData = Object.assign({ floorDrawings: {}, floorDrawingTiers: {}, floorDrawingPdfs: {} }, opts.idbData || {});
    let clock = opts.clock || 6000;
    const removedPdfFloors = new Set(opts.removedPdfFloors || []);

    const sources = [
        extractFunction(app, 'function getCloudSyncedStorageKey('),
        extractFunction(app, 'function initCloudSyncedKeySet('),
        extractFunction(app, 'function ensureCloudSyncedDrawingKeys('),
        extractFunction(app, 'function readPendingDrawingUploads('),
        extractFunction(app, 'function writePendingDrawingUploads('),
        extractFunction(app, 'function markPendingDrawingUpload('),
        extractFunction(app, 'function clearPendingDrawingUpload('),
        extractFunction(app, 'function pendingDrawingUploadKeys('),
        extractFunction(app, 'async function readCloudFloorDrawingState('),
        extractFunction(app, 'async function uploadFloorDrawing('),
        extractFunction(app, 'async function deleteMissingFloorDrawingTiersFromCloud('),
        extractFunction(app, 'async function uploadFloorDrawingsForSync('),
        extractFunction(app, 'async function ensureRasterTiersForSync('),
        extractFunction(app, 'async function uploadFloorDrawingPdfsForSync(')
    ].join('\n\n');

    const sandbox = {
        console: { warn() {}, log() {}, info() {} },
        Date: { now: () => clock },
        JSON, Number, Object, Array, Set, Map, String, Math, Promise,
        localStorage: {
            getItem: (k) => (ls.has(k) ? ls.get(k) : null),
            setItem: (k, v) => { ls.set(k, String(v)); },
            removeItem: (k) => { ls.delete(k); }
        },
        window: {
            state: { companyId: 'co1' },
            FLOOR_DRAWING_TIER_DIMS: [4000, 8000, 16000],
            _cloudSyncedDrawingKeys: null,
            _cloudSyncedTierKeys: new Set(Object.keys(cloud.tiers)),
            _cloudSyncedPdfKeys: new Set(Object.keys(cloud.pdfs))
        },
        getCompanyDocId: () => 'co1',
        bsaSyncNow: () => clock,
        floorDrawingDrawnAt: (k) => Number(sandbox.readPendingDrawingUploads()[k]) || 0,
        // 서버 도면으로 맞추기(받기 성공) — 표시만 지운다
        adoptNewerServerDrawing: async (id, fc) => { sandbox.clearPendingDrawingUpload(`${id}_${fc}`); return true; },
        scheduleSaveCloudSyncedKeys() {
            ls.set('bsa_cloud_synced_drawings_co1', JSON.stringify(Array.from(sandbox.window._cloudSyncedDrawingKeys || [])));
        },
        isPdfDrawingUrl: (u) => String(u).startsWith('data:application/pdf'),
        isUsableRasterDrawingUrl: (u) => typeof u === 'string' && u.startsWith('data:image/') && u.length >= 2000,
        hasFirebaseStorageMeta: (d) => !!(d && d.storagePath),
        snapNeedsSiteRoundMove: (d) => !!(d && d.legacyPath),
        isDeletedDrawingFloor: (b, fc) => !!(b.deleted && b.deleted[fc]),
        collectKnownFloorCodesForBuilding: (b) => Object.keys(Object.assign({}, b.floorDrawings, b.floorDrawingPdfs, b.floorDrawingTiers)),
        floorDrawingTierCloudDocId: (bid, fc, dim) => `${bid}_${fc}_${dim}`,
        storagePathFloorDrawingTier: (_c, bid, fc, dim) => `tiers/${bid}_${fc}_${dim}.jpg`,
        storageScopeForBuildingId: () => ({ site: 's', round: 'r' }),
        isNativeAndroidApp: () => false,
        layoutIsPcLike: () => true,
        _idbPersistedTierKeys: new Set(),
        _confirmedGoneCloudPdfKeys: new Set(),
        idbGet: async (store, key) => (idbData[store] && idbData[store][key]) || null,
        idbSet: async (store, key, val) => { idbData[store] = idbData[store] || {}; idbData[store][key] = val; return true; },
        idbGetFloorDrawingTier: async (bid, fc, dim) => (idbData.floorDrawingTiers && idbData.floorDrawingTiers[`${bid}_${fc}_${dim}`]) || null,
        getFloorDrawingTiersCollection: () => ({
            doc: (docId) => ({ id: docId })
        }),
        deleteCloudAssetDoc: async (docRef) => {
            calls.push(['deleteTier', docRef.id]);
            delete cloud.tiers[docRef.id];
        },
        db: {
            collection: () => ({
                doc: () => ({
                    collection: () => ({
                        doc: (id) => ({
                            get: async () => {
                                const d = cloud.drawings[id];
                                return {
                                    exists: !!d,
                                    data: () => d && Object.assign({}, d.data, { updatedAt: { toMillis: () => d.at } })
                                };
                            }
                        })
                    })
                })
            })
        },
        async uploadFloorDrawingTiers(bid, fc, tiers) {
            calls.push(['uploadTiers', `${bid}_${fc}`, Object.keys(tiers || {}).sort()]);
            if (cloud.failTiers) return false;
            Object.entries(tiers || {}).forEach(([dim, val]) => {
                cloud.tiers[`${bid}_${fc}_${dim}`] = val;
                sandbox.window._cloudSyncedTierKeys.add(`${bid}_${fc}_${dim}`);
            });
            return true;
        },
        dropRemovedFloorPdf: (b, fc) => removedPdfFloors.has(`${b.id}_${fc}`),
        cloudFloorDrawingPdfExists: async (bid, fc) => !!cloud.pdfs[`${bid}_${fc}`],
        cloudFloorDrawingTierExists: async (bid, fc, dim) => !!cloud.tiers[`${bid}_${fc}_${dim}`],
        cloudFloorDrawingExists: async (bid, fc) => !!cloud.drawings[`${bid}_${fc}`],
        async deleteFloorDrawingPdfFromCloud(bid, fc) {
            calls.push(['deletePdf', `${bid}_${fc}`]);
            delete cloud.pdfs[`${bid}_${fc}`];
            sandbox.window._cloudSyncedPdfKeys.delete(`${bid}_${fc}`);
        },
        async uploadFloorDrawingPdf(bid, fc, pdfUrl) {
            calls.push(['uploadPdf', `${bid}_${fc}`]);
            if (cloud.failPdf) return false;
            cloud.pdfs[`${bid}_${fc}`] = pdfUrl;
            sandbox.window._cloudSyncedPdfKeys.add(`${bid}_${fc}`);
            return true;
        },
        async uploadFloorDrawingNow(bid, fc, dataUrl) {
            calls.push(['uploadRaster', `${bid}_${fc}`]);
            if (cloud.failRaster) return false;
            const id = `${bid}_${fc}`;
            cloud.serverClock += 1;
            cloud.drawings[id] = { data: { storagePath: 'p/' + id, content: dataUrl }, at: cloud.serverClock };
            sandbox.api.ensureCloudSyncedDrawingKeys().add(id);
            return true;
        },
        stampFloorDrawingUpdated(b, fc) {
            calls.push(['stamp', `${b.id}_${fc}`]);
            b.floorPdfUpdatedAt = Object.assign({}, b.floorPdfUpdatedAt, { [fc]: clock });
        },
        invalidateCloudDrawingFloorCodesCache(b) {
            calls.push(['invalidateCache', b.id]);
        }
    };

    vm.createContext(sandbox);
    vm.runInContext(
        sources + '\nthis.api = { ensureCloudSyncedDrawingKeys, markPendingDrawingUpload, readPendingDrawingUploads, pendingDrawingUploadKeys, uploadFloorDrawingsForSync, ensureRasterTiersForSync, uploadFloorDrawingPdfsForSync, deleteMissingFloorDrawingTiersFromCloud };',
        sandbox
    );
    return { api: sandbox.api, cloud, calls, removedPdfFloors, setClock: (v) => { clock = v; } };
}

async function testOfflineEditUploadsAllAssetsInOrderAndDeletesMissingTier() {
    const env = createSyncSandbox({
        serverClock: 5000,
        clock: 6000,
        drawings: { b1_3F: { data: { storagePath: 'p/b1_3F', content: OLD }, at: 5000 } },
        tiers: { b1_3F_4000: OLD, b1_3F_8000: OLD, b1_3F_16000: OLD },
        pdfs: { b1_3F: OLD_PDF },
        idbData: {
            floorDrawingTiers: { b1_3F_4000: NEW_4K, b1_3F_8000: NEW_8K },
            floorDrawingPdfs: { b1_3F: NEW_PDF }
        }
    });
    env.api.markPendingDrawingUpload('b1_3F', 6000);
    const b = { id: 'b1', floorDrawings: { '3F': NEW_4K } };

    // pending 층은 ensureRasterTiersForSync / uploadFloorDrawingPdfsForSync가 건너뛰어야 함
    await env.api.ensureRasterTiersForSync([b]);
    await env.api.uploadFloorDrawingPdfsForSync([b]);
    assert.deepStrictEqual(env.calls, [], 'pending 층은 사전 티어/PDF 동기화가 건너뜀');

    // 복귀 동기화: 티어(4000/8000) -> PDF -> raster -> 누락 티어(16000) 삭제 -> stamp
    await env.api.uploadFloorDrawingsForSync([b]);
    assert.deepStrictEqual(env.calls, [
        ['uploadTiers', 'b1_3F', ['4000', '8000']],
        ['uploadPdf', 'b1_3F'],
        ['uploadRaster', 'b1_3F'],
        ['deleteTier', 'b1_3F_16000'],
        ['stamp', 'b1_3F'],
        ['invalidateCache', 'b1']
    ]);
    assert.strictEqual(env.cloud.tiers.b1_3F_4000, NEW_4K);
    assert.strictEqual(env.cloud.tiers.b1_3F_8000, NEW_8K);
    assert.strictEqual(env.cloud.tiers.b1_3F_16000, undefined, '새 도면에 없는 옛 16000 티어는 삭제');
    assert.strictEqual(env.cloud.pdfs.b1_3F, NEW_PDF);
    assert.strictEqual(env.cloud.drawings.b1_3F.data.content, NEW_4K);
    assert.strictEqual(b.floorPdfUpdatedAt['3F'], 6000, '도면 갱신 시각 기록');
    assert.deepStrictEqual(env.api.pendingDrawingUploadKeys(), [], '업로드 완료 후 pending 해제');
}

async function testTierOrPdfFailureKeepsPendingAndRetriesCleanly() {
    const env = createSyncSandbox({
        serverClock: 5000,
        clock: 6000,
        drawings: { b1_3F: { data: { storagePath: 'p/b1_3F', content: OLD }, at: 5000 } },
        tiers: { b1_3F_4000: OLD, b1_3F_8000: OLD },
        pdfs: { b1_3F: OLD_PDF },
        idbData: {
            floorDrawingTiers: { b1_3F_4000: NEW_4K, b1_3F_8000: NEW_8K },
            floorDrawingPdfs: { b1_3F: NEW_PDF }
        }
    });
    env.api.markPendingDrawingUpload('b1_3F', 6000);
    const b = { id: 'b1', floorDrawings: { '3F': NEW_4K } };

    // 1) 티어 실패 시 PDF·raster 안 올리고 pending 유지
    env.cloud.failTiers = true;
    await env.api.uploadFloorDrawingsForSync([b]);
    assert.deepStrictEqual(env.calls.map((c) => c[0]), ['uploadTiers']);
    assert.deepStrictEqual(env.api.pendingDrawingUploadKeys(), ['b1_3F']);
    assert.strictEqual(env.cloud.drawings.b1_3F.data.content, OLD);

    // 2) 티어 성공 후 PDF 실패 시 raster 안 올리고 pending 유지
    env.calls.length = 0;
    env.cloud.failTiers = false;
    env.cloud.failPdf = true;
    await env.api.uploadFloorDrawingsForSync([b]);
    assert.deepStrictEqual(env.calls.map((c) => c[0]), ['uploadTiers', 'uploadPdf']);
    assert.deepStrictEqual(env.api.pendingDrawingUploadKeys(), ['b1_3F']);
    assert.strictEqual(env.cloud.drawings.b1_3F.data.content, OLD);

    // 3) 재시도 성공 시 전체 올라가고 pending 해제
    env.calls.length = 0;
    env.cloud.failPdf = false;
    await env.api.uploadFloorDrawingsForSync([b]);
    assert.deepStrictEqual(env.calls.map((c) => c[0]), ['uploadTiers', 'uploadPdf', 'uploadRaster', 'deleteTier', 'stamp', 'invalidateCache']);
    assert.deepStrictEqual(env.api.pendingDrawingUploadKeys(), []);
    assert.strictEqual(env.cloud.drawings.b1_3F.data.content, NEW_4K);
    assert.strictEqual(env.cloud.pdfs.b1_3F, NEW_PDF);
}

async function testNewerCloudDrawingSkipsAllAssetUploadsAndClearsPending() {
    const env = createSyncSandbox({
        serverClock: 7000,
        clock: 6000,
        drawings: { b1_3F: { data: { storagePath: 'p/b1_3F', content: OLD }, at: 7000 } },
        tiers: { b1_3F_4000: OLD },
        pdfs: { b1_3F: OLD_PDF }
    });
    env.api.markPendingDrawingUpload('b1_3F', 6000);
    const b = {
        id: 'b1',
        floorDrawings: { '3F': NEW_4K },
        floorDrawingTiers: { '3F': { '4000': NEW_4K, '8000': NEW_8K } },
        floorDrawingPdfs: { '3F': NEW_PDF }
    };
    await env.api.uploadFloorDrawingsForSync([b]);
    assert.deepStrictEqual(env.calls, [], '서버가 더 최신이면 티어·PDF·raster 모두 올리지 않음');
    assert.deepStrictEqual(env.api.pendingDrawingUploadKeys(), [], '옛 pending 표시만 정리');
}

async function testRemovedPdfDeletesCloudPdfAndUploadsRasterAndTiers() {
    const env = createSyncSandbox({
        serverClock: 5000,
        clock: 6000,
        drawings: { b1_3F: { data: { storagePath: 'p/b1_3F', content: OLD }, at: 5000 } },
        tiers: { b1_3F_4000: OLD },
        pdfs: { b1_3F: OLD_PDF },
        removedPdfFloors: ['b1_3F']
    });
    env.api.markPendingDrawingUpload('b1_3F', 6000);
    const b = {
        id: 'b1',
        floorDrawings: { '3F': NEW_4K },
        floorDrawingTiers: { '3F': { '4000': NEW_4K } }
    };
    await env.api.uploadFloorDrawingsForSync([b]);
    assert.deepStrictEqual(env.calls, [
        ['uploadTiers', 'b1_3F', ['4000']],
        ['deletePdf', 'b1_3F'],
        ['uploadRaster', 'b1_3F'],
        ['deleteTier', 'b1_3F_8000'],
        ['deleteTier', 'b1_3F_16000'],
        ['stamp', 'b1_3F'],
        ['invalidateCache', 'b1']
    ]);
    assert.strictEqual(env.cloud.pdfs.b1_3F, undefined, '그림 도면으로 바뀐 층의 서버 옛 PDF는 삭제');
    assert.strictEqual(env.cloud.drawings.b1_3F.data.content, NEW_4K);
    assert.strictEqual(b.floorPdfUpdatedAt['3F'], 6000);
}

async function testEnsureTiersAndPdfsStillHandleNonPendingFloors() {
    const env = createSyncSandbox({
        serverClock: 5000,
        clock: 6000,
        drawings: {},
        tiers: {},
        pdfs: {}
    });
    env.api.markPendingDrawingUpload('b1_3F', 6000);
    const b = {
        id: 'b1',
        floorDrawings: { '3F': NEW_4K, '2F': OLD },
        floorDrawingTiers: { '3F': { '4000': NEW_4K }, '2F': { '4000': OLD } },
        floorDrawingPdfs: { '3F': NEW_PDF, '2F': OLD_PDF }
    };
    await env.api.ensureRasterTiersForSync([b]);
    await env.api.uploadFloorDrawingPdfsForSync([b]);
    assert.ok(env.calls.every((c) => c[1] === 'b1_2F'), 'pending이 아닌 2F만 처리되고 3F는 건너뜀');
    assert.strictEqual(env.cloud.pdfs.b1_2F, OLD_PDF);
    assert.strictEqual(env.cloud.pdfs.b1_3F, undefined);
}

function testCachePurgeGuardProtectsPendingDrawings() {
    assert.strictEqual(purgeGuard.pruneBlockReason({ pendingDrawingCount: 1 }), 'pending-drawings');
    assert.strictEqual(purgeGuard.pruneBlockReason({ pendingDrawingCount: 0 }), '');
    const sel = purgeGuard.selectPurgeable(['A', 'B'], { pendingDrawingKeys: ['A_3F'] });
    assert.deepStrictEqual(sel.purge, ['B']);
    assert.deepStrictEqual(sel.kept, [{ id: 'A', why: 'pending-drawings' }]);
    const collectSrc = extractFunction(app, 'async function collectPurgeProtection(');
    const pruneSrc = extractFunction(app, 'async function pruneStaleIndexedDbInspectionData(');
    assert.ok(collectSrc.includes('pendingDrawingKeys: typeof pendingDrawingUploadKeys'), '정리 보호 목록에 pending 도면 포함');
    assert.ok(pruneSrc.includes('pendingDrawingCount: typeof pendingDrawingUploadKeys'), '정리 차단 조건에 pending 도면 포함');
}

async function testReturnSyncKickBackgroundAndVerifyIntegration() {
    // 1) verifyBuildingOnServer: pending 도면 감지
    const verifySrc = extractFunction(app, 'async function verifyBuildingOnServer(');
    const verifyApi = new Function(
        '_dirtyFloorKeys', 'pendingDrawingUploadKeys', 'syncJournal', 'buildingFloorCodesForBackup',
        'runPool', 'FLOOR_READ_CONCURRENCY', 'offlinePrepPhotoKeysOfBuilding', 'window',
        `${verifySrc}\nreturn verifyBuildingOnServer;`
    )(new Set(), () => ['b1_3F'], () => null, () => [], async () => {}, 2, () => [], { state: { defects: {} } });
    const probs = await verifyApi({ id: 'b1', name: '테스트동' });
    assert.ok(probs.some((p) => p.includes('도면 1개 아직 안 올라감')), '서버 검증에 pending 도면 포함');

    // 2) bsaKickPendingUploads / countPendingUploadsForBackground
    const bgSrc = extractFunction(app, 'function countPendingUploadsForBackground(');
    const countPending = new Function(
        '_dirtyFloorKeys', 'pendingDrawingUploadKeys', 'syncJournal', 'photoRetryTracker', 'isSyncParked',
        `${bgSrc}\nreturn countPendingUploadsForBackground;`
    )(new Set(), () => ['b1_3F', 'b1_4F'], () => null, () => null, () => false);
    assert.strictEqual(countPending(), 2, '백그라운드 업로드 대기 수에 pending 도면 포함');

    const kickStart = app.indexOf('window.bsaKickPendingUploads = function (reason) {');
    const kickSrc = app.slice(kickStart, app.indexOf('};', kickStart) + 2);
    let scheduled = 0;
    const kickWindow = { state: { companyId: 'co1' }, bsaKickPendingUploads: null };
    new Function(
        'window', 'db', 'navigator', 'isSyncParked', 'syncGate', '_dirtyFloorKeys',
        'pendingDrawingUploadKeys', '_syncRetryTimer', '_syncInFlight', 'scheduleSyncToFirebase',
        'syncJournal', '_photoDrain',
        `let _kickPendingAt = 0;\n${kickSrc}`
    )(
        kickWindow, {}, { onLine: true }, () => false, () => ({ autoAllowed: () => true }),
        new Set(), () => ['b1_3F'], null, false, () => { scheduled++; }, () => null, false
    );
    kickWindow.bsaKickPendingUploads('online');
    assert.strictEqual(scheduled, 1, '_dirtyFloorKeys가 비어도 pending 도면이 있으면 동기화 예약');

    // 3) runOfflineReturnSync: _dirtyFloorKeys가 비어도 pending 도면만 있으면 동기화 실행 + 실패 시 재refresh 차단
    const retSrc = extractFunction(app, 'async function runOfflineReturnSync(');
    const makeReturnSync = (pendingList, failUpload) => {
        let syncCalls = 0;
        let recentCalls = 0;
        const toasts = [];
        const list = pendingList.slice();
        const fn = new Function(
            'db', 'window', 'navigator', 'syncGate', 'unparkFixedSyncErrors', 'localStorage',
            'runPhotoPhaseWithinBudget', 'uploadPendingJournalPhotos', '_dirtyFloorKeys',
            'pendingDrawingUploadKeys', 'syncProgressBegin', 'syncStateToFirebase',
            '_syncRetryTimer', 'isSyncParked', 'isRemoteSyncing', '_syncInFlight',
            'refreshRecentBuildingsAfterReturn', 'offlineVerifyGate', 'pruneStaleIndexedDbInspectionData',
            `let _offlineReturnRunning = false; let _floorBundleMemo = null;\n${retSrc}\nreturn runOfflineReturnSync;`
        )(
            {},
            { state: { companyId: 'co1', buildings: [] }, BSA: { offlinePrep: { listStatuses: async () => [] } }, showToast: (m, t) => toasts.push({ m, t }) },
            { onLine: true },
            () => ({ autoAllowed: () => true }),
            () => {},
            { getItem: () => null, removeItem: () => {} },
            async () => {},
            async () => {},
            new Set(),
            () => list,
            () => {},
            async () => { syncCalls++; if (!failUpload) list.length = 0; },
            null,
            () => false,
            false,
            false,
            async () => { recentCalls++; },
            () => ({ autoAllowed: () => true, fail() {}, ok() {} }),
            async () => {}
        );
        return { fn, stats: () => ({ syncCalls, recentCalls, toasts }) };
    };
    const okRun = makeReturnSync(['b1_3F'], false);
    await okRun.fn('online');
    assert.strictEqual(okRun.stats().syncCalls, 1, 'pending 도면만 있어도 복귀 동기화 실행');
    assert.strictEqual(okRun.stats().recentCalls, 1, '성공 후 최근 건물 새로고침 실행');
    assert.ok(okRun.stats().toasts.some((t) => t.t === 'success'), '성공 토스트 표시');

    const failRun = makeReturnSync(['b1_3F'], true);
    await failRun.fn('online');
    assert.strictEqual(failRun.stats().syncCalls, 1);
    assert.strictEqual(failRun.stats().recentCalls, 0, '도면이 남았으면 완료 처리하지 않음');
    assert.ok(failRun.stats().toasts.some((t) => t.t === 'warning'), '미완료 경고 토스트 표시');
}

(async () => {
    const tests = [
        testOfflineEditUploadsAllAssetsInOrderAndDeletesMissingTier,
        testTierOrPdfFailureKeepsPendingAndRetriesCleanly,
        testNewerCloudDrawingSkipsAllAssetUploadsAndClearsPending,
        testRemovedPdfDeletesCloudPdfAndUploadsRasterAndTiers,
        testEnsureTiersAndPdfsStillHandleNonPendingFloors,
        testCachePurgeGuardProtectsPendingDrawings,
        testReturnSyncKickBackgroundAndVerifyIntegration
    ];
    for (const t of tests) {
        await t();
        console.log('ok -', t.name);
    }
    console.log('test-drawing-offline-sync-upload: ' + tests.length + ' ok');
})().catch((e) => {
    console.error(e);
    process.exit(1);
});
