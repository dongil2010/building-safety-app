'use strict';
// 2026-12-03 다음 회차 복제 사진이 옛 회차 Storage 파일을 가리키는 문제
// - 다른 사진 파일 주소를 「이미 올라감」으로 보지 않고 새 위치로 복사해 올린다(옛 파일은 지우지 않음)
// - 예전 코드가 이미 「올라감」으로 표시한 사진도 다시 복사한다
// - 층 문서 photoUrls는 이 사진 자신의 주소를 먼저 쓴다
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
function sliceFn(src, header) {
    const at = src.indexOf(header);
    assert.ok(at >= 0, header + ' 없음');
    const lineStart = src.lastIndexOf('\n', at) + 1;
    const indent = src.slice(lineStart, at);
    const close = '\n' + indent + '}\n';
    return src.slice(at, src.indexOf(close, at) + close.length);
}
const M = require('../js/core/sync-merge.js');
const SA = require('../js/core/firebase-storage-assets.js');

const url = (p) => 'https://firebasestorage.googleapis.com/v0/b/app.appspot.com/o/' + encodeURIComponent(p) + '?alt=media&token=t';
const OLD = url('companies/c1/현장/2025_상반기/photos/d_old_p1.jpg');
const NEW_ID = 'd_new_p1';
const OWN = url('companies/c1/현장/2026_하반기/photos/' + NEW_ID + '.jpg');

// ---- 판별 ----
assert.strictEqual(M.isForeignPhotoStorageRef(OLD, NEW_ID), true, '다른 사진 파일');
assert.strictEqual(M.isForeignPhotoStorageRef(OLD, 'd_old_p1'), false, '제 파일');
assert.strictEqual(M.isForeignPhotoStorageRef(OWN, NEW_ID), false);
assert.strictEqual(M.isForeignPhotoStorageRef('data:image/jpeg;base64,AAAA', NEW_ID), false, '그림 데이터는 판단 안 함');
assert.strictEqual(M.isForeignPhotoStorageRef(url('companies/c1/a/b/floorDrawings/x.jpg'), NEW_ID), false, '사진 폴더 아니면 판단 안 함');
assert.strictEqual(M.isForeignPhotoStorageRef('https://example.com/a.jpg', NEW_ID), false);
// 파일 이름 규칙(sanitize)이 앱 저장 경로와 같다
const odd = 'd 1#x_p1';
assert.strictEqual(M.isForeignPhotoStorageRef(url(SA.storagePathPhoto('c1', odd, 'image/jpeg', { site: 's', round: 'r' })), odd), false);

// ---- 층 문서 photoUrls: 제 주소가 있으면 그걸, 없을 때만 옛 주소 ----
assert.strictEqual(M.collectPackedPhotoUrlMap([NEW_ID], [OLD], null, {})[NEW_ID], OLD, '복사 전엔 옛 주소라도 보이게');
assert.strictEqual(M.collectPackedPhotoUrlMap([NEW_ID], [OLD], null, { [NEW_ID]: OWN })[NEW_ID], OWN, '복사 뒤엔 제 주소');

// ---- 업로드: 실제 앱 함수로 ----
function makeCtx(opts) {
    const o = opts || {};
    const calls = { uploaded: [], deleted: [], meta: [] };
    const marked = new Set(o.marked || []);
    // 가짜 사진 문서 모음(photos/{id})
    const store = Object.assign({}, o.store || {});
    const docRef = (id) => ({
        id,
        get: async () => ({ exists: !!store[id], data: () => store[id] }),
        set: async (v, opt) => { store[id] = (opt && opt.merge) ? Object.assign({}, store[id], v) : Object.assign({}, v); },
        delete: async () => { delete store[id]; }
    });
    const photos = {
        doc: docRef,
        where: (f, _op, v) => ({ limit: () => ({ get: async () => ({ empty: !Object.values(store).some((d) => d && d[f] === v) }) }) })
    };
    const ctx = {
        console: { warn() {}, info() {} },
        window: { BSA: { syncMerge: M }, _photoCache: Object.assign({}, o.cache || {}), state: { companyId: 'c1' } },
        SA,
        USE_FIREBASE_STORAGE_FOR_PHOTOS: true,
        _photoPersistInflight: {},
        getFirebaseStorage: () => ({}),
        getCompanyPhotosCollection: () => photos,
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 'TS' } } },
        isPhotoKeptByBuildingBackup: async () => false,
        storagePathFromSnapData: (d) => (d && d.storagePath) || null,
        deleteCloudAssetDoc: async (ref, fallback) => {
            const d = store[ref.id];
            calls.deleted.push((d && d.storagePath) || fallback);
            delete store[ref.id];
        },
        getCompanyDocId: () => 'c1',
        isCloudPhotoWriteBlocked: async () => false,
        isPhotoMarkedOnStorage: (id) => marked.has(id),
        markPhotoOnStorage: (id) => marked.add(id),
        unmarkPhotoOnStorage: (id) => marked.delete(id),
        hasFirebaseStorageMeta: (d) => !!(d && d.storagePath),
        snapNeedsSiteRoundMove: () => false,
        storagePathFromDownloadURL: SA.storagePathFromDownloadURL,
        isFirebaseStorageHttpUrl: SA.isFirebaseStorageHttpUrl,
        parseDataUrl: SA.parseDataUrl,
        storageScopeForPhotoId: () => ({ site: '현장', round: '2026_하반기' }),
        storagePathPhoto: SA.storagePathPhoto,
        runPhotoStorageUpload: (task) => task(),
        assetUrlToUploadBlob: async (src) => {
            if (o.downloadFails && /^https/.test(src)) throw new Error('download failed');
            return { blob: { size: 3 }, contentType: 'image/jpeg' };
        },
        uploadBlobToFirebaseStorage: async (p) => { calls.uploaded.push(p); return { storagePath: p, downloadURL: url(p) }; },
        withUploadVersionSuffix: (p) => p,
        writeFirestoreStorageMeta: async (ref, up, extra) => {
            const meta = Object.assign({}, extra, { storagePath: up.storagePath, downloadURL: up.downloadURL });
            calls.meta.push(meta);
            await ref.set(meta);   // 앱처럼 통째로 새로 씀
        },
        deleteFirebaseStoragePath: async (p) => { calls.deleted.push(p); },
        enqueueFirestoreWrite: (fn) => fn(),
        fetchPhotosDocIfAllowed: async (id) => (o.serverDoc ? { exists: true, data: () => o.serverDoc } : docRef(id).get()),
        resolveCloudAssetUrlFromSnapData: async (d) => (d && d.downloadURL) || null,
        idbGet: async () => o.idb || null,
        idbSetPhotoPreferDataUrl: () => true,
        resolveLocalPhotoUrl: async (id) => ctx.window._photoCache[id] || o.idb || null,
        persistPhotoToCloud: null
    };
    vm.createContext(ctx);
    vm.runInContext([
        sliceFn(app, 'function isForeignPhotoStorageRef('),
        sliceFn(app, 'async function uploadAssetToFirebaseStorageAndMeta('),
        sliceFn(app, 'async function persistPhotoToCloud('),
        sliceFn(app, 'async function copyForeignStoragePhoto('),
        sliceFn(app, 'function findForeignClonedPhotos('),
        sliceFn(app, 'async function ensurePhotoPersistedToStorage('),
        sliceFn(app, 'async function deleteCloudPhoto('),
        sliceFn(app, 'async function cloudPhotoStoragePaths('),
        sliceFn(app, 'async function isPhotoFileStillBorrowed('),
        sliceFn(app, 'async function finishDeferredSourceDelete(')
    ].join('\n'), ctx);
    return { ctx, calls, marked, store };
}

(async () => {
    const newPath = SA.storagePathPhoto('c1', NEW_ID, 'image/jpeg', { site: '현장', round: '2026_하반기' });
    const oldPath = SA.storagePathFromDownloadURL(OLD);

    // (1) 복제 직후: 새 사진 ID에 옛 회차 주소만 있음 → 새 위치로 복사, 옛 파일은 그대로
    let t = makeCtx({ cache: { [NEW_ID]: OLD } });
    assert.strictEqual(await t.ctx.ensurePhotoPersistedToStorage(NEW_ID, OLD), true);
    assert.deepStrictEqual(t.calls.uploaded, [newPath], '새 위치로 올려야 함(예전엔 아무것도 안 올림)');
    assert.deepStrictEqual(t.calls.deleted, [], '옛 회차 파일을 지우면 안 됨');
    assert.strictEqual(t.calls.meta[0].copiedFrom, oldPath, '어디서 복사했는지 남김');
    assert.ok(!('keepSourceObject' in t.calls.meta[0]), '내부 표시는 문서에 안 씀');
    assert.strictEqual(t.ctx.window._photoCache[NEW_ID], url(newPath), '이후엔 제 주소');
    assert.ok(t.marked.has(NEW_ID));

    // (2) 예전 코드가 이미 「올라감」으로 표시한 사진 → 다시 확인해 복사
    t = makeCtx({ cache: { [NEW_ID]: OLD }, marked: [NEW_ID] });
    assert.strictEqual(t.ctx.findForeignClonedPhotos().length, 0, '결함 없으면 빈 목록');
    t.ctx.window.state.defects = { b_1F: [{ id: 'd_new', photoIds: [NEW_ID], photoUrls: [OLD] }] };
    assert.strictEqual(t.ctx.findForeignClonedPhotos().length, 1, '점검 목록에 나옴');
    assert.strictEqual(await t.ctx.ensurePhotoPersistedToStorage(NEW_ID, OLD), true);
    assert.deepStrictEqual(t.calls.uploaded, [newPath]);
    assert.strictEqual(t.ctx.findForeignClonedPhotos().length, 0, '복사 뒤엔 목록에서 빠짐');

    // (3) 다른 기기가 이미 복사해 올림 → 다시 올리지 않고 그 주소를 씀
    t = makeCtx({ cache: { [NEW_ID]: OLD }, serverDoc: { storagePath: newPath, downloadURL: url(newPath) } });
    assert.strictEqual(await t.ctx.ensurePhotoPersistedToStorage(NEW_ID, OLD), true);
    assert.deepStrictEqual(t.calls.uploaded, []);
    assert.strictEqual(t.ctx.window._photoCache[NEW_ID], url(newPath));

    // (4) 옛 파일을 못 받음 → 실패로 돌려 다음에 다시(「올라감」 표시 안 함)
    t = makeCtx({ cache: { [NEW_ID]: OLD }, downloadFails: true });
    assert.strictEqual(await t.ctx.ensurePhotoPersistedToStorage(NEW_ID, OLD), false);
    assert.ok(!t.marked.has(NEW_ID), '못 올렸는데 올라감으로 표시하면 안 됨');
    assert.deepStrictEqual(t.calls.deleted, []);

    // (5) 이 기기에 그림이 있으면 그걸 올린다
    t = makeCtx({ cache: { [NEW_ID]: OLD }, idb: 'data:image/jpeg;base64,' + 'A'.repeat(64) });
    assert.strictEqual(await t.ctx.ensurePhotoPersistedToStorage(NEW_ID, OLD), true);
    assert.deepStrictEqual(t.calls.uploaded, [newPath]);
    assert.ok(!t.calls.meta[0].copiedFrom);

    // (6) 결함 저장 경로(persistPhotoToCloud 직접)도 옛 파일을 지우지 않는다
    t = makeCtx({});
    assert.strictEqual(await t.ctx.persistPhotoToCloud(NEW_ID, OLD), true);
    assert.deepStrictEqual(t.calls.deleted, [], '옛 회차 파일 삭제 금지');

    // (7) 제 주소는 예전처럼 「올라감」만 표시
    t = makeCtx({});
    assert.strictEqual(await t.ctx.ensurePhotoPersistedToStorage(NEW_ID, OWN), true);
    assert.deepStrictEqual(t.calls.uploaded, []);
    assert.ok(t.marked.has(NEW_ID));

    // ---- 삭제 전 참조 확인 ----
    const OLD_ID = 'd_old_p1';
    const oldDoc = () => ({ storagePath: oldPath, downloadURL: OLD });
    // (8) 이 기기에 빌려 쓰는 사진이 열려 있음 → 옛 회차 사진을 지우지 않고 미룸, 서버에 「빌려 씀」 표시
    t = makeCtx({ cache: { [NEW_ID]: OLD }, store: { [OLD_ID]: oldDoc() } });
    t.ctx.window.state.defects = { b2_1F: [{ id: 'd_new', photoIds: [NEW_ID], photoUrls: [OLD] }] };
    await t.ctx.deleteCloudPhoto(OLD_ID);
    assert.deepStrictEqual(t.calls.deleted, [], '빌려 쓰는 파일을 지우면 안 됨(예전엔 지웠다)');
    assert.strictEqual(t.store[NEW_ID].copyPendingFrom, oldPath, '다른 기기도 알 수 있게 서버에 남김');
    assert.ok(t.store[OLD_ID].deleteDeferredAt, '원본에 「지우려 했음」');
    // 복사를 마치면 표시가 사라지고 미뤘던 원본 삭제가 이어진다
    assert.strictEqual(await t.ctx.ensurePhotoPersistedToStorage(NEW_ID, OLD), true);
    assert.ok(!t.store[NEW_ID].copyPendingFrom, '복사 뒤엔 「빌려 씀」 없음');
    assert.strictEqual(t.store[NEW_ID].copiedFrom, oldPath);
    assert.deepStrictEqual(t.calls.deleted, [oldPath], '복사 끝난 뒤 원본 정리');
    assert.ok(!t.store[OLD_ID]);

    // (9) 이 기기엔 없고 서버에만 「빌려 씀」(다른 기기가 복사 중) → 미룸
    t = makeCtx({ store: { [OLD_ID]: oldDoc(), [NEW_ID]: { copyPendingFrom: oldPath } } });
    await t.ctx.deleteCloudPhoto(OLD_ID);
    assert.deepStrictEqual(t.calls.deleted, []);
    // (10) 빌려 쓰는 사진이 없으면 예전처럼 지움
    t = makeCtx({ store: { [OLD_ID]: oldDoc() } });
    await t.ctx.deleteCloudPhoto(OLD_ID);
    assert.deepStrictEqual(t.calls.deleted, [oldPath]);
    // (11) 확인 실패(네트워크) → 지우지 않음
    t = makeCtx({ store: { [OLD_ID]: oldDoc() } });
    t.ctx.getCompanyPhotosCollection = () => ({ doc: (id) => ({ id, get: async () => { throw new Error('offline'); } }) });
    await t.ctx.deleteCloudPhoto(OLD_ID);
    assert.deepStrictEqual(t.calls.deleted, []);
    // (12) 원본 복사 대기 표시 쓰기가 실패하면 복사하지 않고 다음에 다시
    t = makeCtx({ cache: { [NEW_ID]: OLD } });
    t.ctx.enqueueFirestoreWrite = () => { throw new Error('offline'); };
    assert.strictEqual(await t.ctx.ensurePhotoPersistedToStorage(NEW_ID, OLD), false);
    assert.deepStrictEqual(t.calls.uploaded, []);

    // 복제할 때 주소만 받았으면 그림으로 한 번 더 받아 본다
    const clone = sliceFn(app, 'async function loadPhotoBlobForClone(');
    assert.ok(/SA\.assetUrlToUploadBlob\(url\)/.test(clone) && /SA\.blobToDataUrl\(parsed\.blob\)/.test(clone));

    console.log('test-clone-photo-foreign-storage: ok');
})().catch((e) => { console.error(e); process.exit(1); });
