#!/usr/bin/env node
'use strict';

const path = require('path');
const assert = require('assert');
const api = require(path.join(__dirname, '..', 'js', 'core', 'firebase-storage-assets.js'));

function testParseDataUrlJpeg() {
    const payload = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
    const parsed = api.parseDataUrl('data:image/jpeg;base64,' + payload);
    assert.ok(parsed, 'jpeg dataUrl should parse');
    assert.strictEqual(parsed.contentType, 'image/jpeg');
    assert.strictEqual(parsed.size, 4);
    assert.ok(parsed.blob instanceof Blob);
}

function testParseDataUrlPdf() {
    const payload = Buffer.from('%PDF-1.4 test').toString('base64');
    const parsed = api.parseDataUrl('data:application/pdf;base64,' + payload);
    assert.ok(parsed);
    assert.strictEqual(parsed.contentType, 'application/pdf');
    assert.ok(parsed.size > 0);
}

function testParseDataUrlRejectsHttp() {
    assert.strictEqual(api.parseDataUrl('https://example.com/a.jpg'), null);
    assert.strictEqual(api.parseDataUrl('not-a-data-url'), null);
    assert.strictEqual(api.parseDataUrl(''), null);
}

function testStoragePaths() {
    const company = 'co-1';
    const bldg = 'bldgA';
    const floor = '3F/옥상';
    const scope = { site: '신가 병원', round: '2026년_하반기' };
    const drawing = api.storagePathFloorDrawing(company, bldg, floor, 'image/jpeg', scope);
    assert.strictEqual(drawing, 'companies/co-1/신가_병원/2026년_하반기/floorDrawings/bldgA_3F_옥상.jpg');

    const pdf = api.storagePathFloorDrawingPdf(company, bldg, floor, scope);
    assert.strictEqual(pdf, 'companies/co-1/신가_병원/2026년_하반기/floorDrawingPdfs/bldgA_3F_옥상.pdf');

    const tier = api.storagePathFloorDrawingTier(company, bldg, floor, 8000, 'image/jpeg', scope);
    assert.strictEqual(tier, 'companies/co-1/신가_병원/2026년_하반기/floorDrawingTiers/bldgA_3F_옥상_8000.jpg');

    const photo = api.storagePathPhoto(company, 'def1_0', 'image/jpeg', scope);
    assert.strictEqual(photo, 'companies/co-1/신가_병원/2026년_하반기/photos/def1_0.jpg');

    const fallback = api.storagePathPhoto(company, 'def1_0', 'image/jpeg');
    assert.strictEqual(fallback, 'companies/co-1/unnamed-site/unnamed-round/photos/def1_0.jpg');
}

function testMetaFields() {
    const fields = api.firestoreStorageMetaFields({
        storagePath: 'companies/c/floorDrawings/a.jpg',
        downloadURL: 'https://firebasestorage.googleapis.com/v0/b/x/o/y',
        contentType: 'image/jpeg',
        size: 1234
    });
    assert.strictEqual(fields.backend, 'storage');
    assert.strictEqual(fields.chunked, false);
    assert.strictEqual(fields.chunkStatus, 'ready');
    assert.strictEqual(fields.chunkCount, 0);
    assert.strictEqual(fields.writeId, null);
    assert.ok(!('dataUrl' in fields));
    assert.strictEqual(fields.size, 1234);
}

function testHasStorageMeta() {
    assert.strictEqual(api.hasFirebaseStorageMeta({ backend: 'storage' }), true);
    assert.strictEqual(api.hasFirebaseStorageMeta({ storagePath: 'a/b' }), true);
    assert.strictEqual(api.hasFirebaseStorageMeta({ downloadURL: 'https://x.example/y' }), true);
    assert.strictEqual(api.hasFirebaseStorageMeta({ dataUrl: 'data:image/jpeg;base64,aaa' }), false);
    assert.strictEqual(api.hasFirebaseStorageMeta(null), false);
}

function testDownloadUrlPath() {
    const url = 'https://firebasestorage.googleapis.com/v0/b/building-safety-app-46821.firebasestorage.app/o/companies%2Fco%2FfloorDrawings%2Fa.jpg?alt=media&token=abc';
    assert.strictEqual(api.storagePathFromDownloadURL(url), 'companies/co/floorDrawings/a.jpg');
    assert.strictEqual(api.isFirebaseStorageHttpUrl(url), true);
    assert.strictEqual(api.isFirebaseStorageHttpUrl('https://example.com/x'), false);
    const appHost = 'https://building-safety-app-46821.firebasestorage.app/v0/b/building-safety-app-46821.firebasestorage.app/o/companies%2Fco%2Fa.jpg?alt=media';
    assert.strictEqual(api.isFirebaseStorageHttpUrl(appHost), true);
    assert.strictEqual(api.storagePathFromDownloadURL(appHost), 'companies/co/a.jpg');
}

function testFirebaseStorageAuthHeaders() {
    const h = api.firebaseStorageAuthHeaders('id-token-value');
    assert.strictEqual(h.Authorization, 'Firebase id-token-value');
    assert.ok(h.Authorization.indexOf('Bearer') === -1);
    assert.strictEqual(h['X-Firebase-Storage-Version'], 'webjs/9.22.0');
    const empty = api.firebaseStorageAuthHeaders('');
    assert.ok(!empty.Authorization);
}

function testFirebaseStorageRestMediaUrl() {
    const u = api.firebaseStorageRestMediaUrl(
        'building-safety-app-46821.firebasestorage.app',
        'companies/co/floorDrawings/a.jpg'
    );
    assert.ok(u.indexOf('https://firebasestorage.googleapis.com/v0/b/') === 0);
    assert.ok(u.indexOf('alt=media') !== -1);
    assert.ok(u.indexOf(encodeURIComponent('companies/co/floorDrawings/a.jpg')) !== -1);
}

function testProxyUrlAllowlist() {
    const allow = api.isAllowedFirebaseStorageProxyUrl;
    assert.strictEqual(allow(
        'https://firebasestorage.googleapis.com/v0/b/building-safety-app-46821.firebasestorage.app/o/companies%2Fx.jpg?alt=media&token=abc'
    ), true);
    assert.strictEqual(allow(
        'https://building-safety-app-46821.firebasestorage.app/v0/b/building-safety-app-46821.firebasestorage.app/o/companies%2Fx.jpg'
    ), true);
    // 2026-12-03 보안 진단 A-3: 이 앱 버킷만 — 남의 버킷·이상한 경로는 거부
    assert.strictEqual(allow(
        'https://building-safety-app-46821.firebasestorage.app/v0/b/x/o/companies%2Fx.jpg'
    ), false);
    assert.strictEqual(allow('https://firebasestorage.googleapis.com/v0/b/evil-bucket.appspot.com/o/a.jpg'), false);
    assert.strictEqual(allow('https://storage.googleapis.com/evil-bucket/a.jpg'), false);
    assert.strictEqual(allow('https://storage.googleapis.com/building-safety-app-46821.appspot.com/a.jpg'), true);
    assert.strictEqual(allow('https://evil.firebasestorage.app/o/a.jpg'), false);
    assert.strictEqual(allow('https://firebasestorage.googleapis.com:8443/v0/b/building-safety-app-46821.appspot.com/o/a.jpg'), false);
    assert.strictEqual(allow('https://vision.googleapis.com/v1/images:annotate'), false);
    assert.strictEqual(allow('https://example.com/o/x.jpg'), false);
    assert.strictEqual(allow('http://firebasestorage.googleapis.com/v0/b/x/o/y'), false);
}

function testSiteRoundPathDetection() {
    assert.strictEqual(
        api.isSiteRoundScopedStoragePath('companies/co-1/칠산타워/2026년_하반기/floorDrawings/bldgA_1F.jpg'),
        true
    );
    assert.strictEqual(
        api.isSiteRoundScopedStoragePath('companies/co-1/floorDrawings/bldgA_1F.jpg'),
        false
    );
    assert.strictEqual(
        api.snapNeedsSiteRoundMove({ storagePath: 'companies/co-1/floorDrawings/bldgA_1F.jpg' }),
        true
    );
    assert.strictEqual(
        api.snapNeedsSiteRoundMove({
            storagePath: 'companies/co-1/칠산타워/2026년_하반기/floorDrawings/bldgA_1F.jpg'
        }),
        false
    );
}

function testFlag() {
    assert.strictEqual(api.USE_FIREBASE_STORAGE_FOR_DRAWINGS, true);
    assert.strictEqual(api.USE_FIREBASE_STORAGE_FOR_PHOTOS, true);
}

async function testMaterializeKeepsDataUrl() {
    const d = 'data:image/jpeg;base64,' + 'A'.repeat(40);
    const out = await api.materializeCloudAssetPayload(d, {});
    assert.strictEqual(out, d);
}

async function testMaterializeUsesProxyNotRawHttps() {
    const remote = 'https://firebasestorage.googleapis.com/v0/b/building-safety-app-46821.firebasestorage.app/o/companies%2Fx.jpg?alt=media';
    api.setAssetProxy(async function () {
        return 'data:image/jpeg;base64,' + 'C'.repeat(40);
    });
    const warn = console.warn;
    console.warn = function () {};
    try {
        const out = await api.materializeCloudAssetPayload(remote, { storagePath: 'companies/x.jpg' });
        assert.ok(out && out.indexOf('data:image/jpeg') === 0, 'proxy should yield data URL');
        assert.ok(out.indexOf('https:') === -1);
    } finally {
        console.warn = warn;
        api.setAssetProxy(null);
    }
}

// 2026-12-02 B-6: Worker 프록시가 고장(오류)이면 직접 내려받기로 넘어가고, 「없음」이면 거기서 끝
async function withFakeBrowser(fetchImpl, fn) {
    const saved = { fetch: global.fetch, FileReader: global.FileReader, warn: console.warn };
    global.fetch = fetchImpl;
    global.FileReader = class {
        readAsDataURL(blob) {
            blob.arrayBuffer().then((buf) => {
                this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(buf).toString('base64');
                this.onload();
            });
        }
    };
    console.warn = function () {};
    try { return await fn(); } finally {
        global.fetch = saved.fetch; global.FileReader = saved.FileReader; console.warn = saved.warn;
        api.setAssetProxy(null);
    }
}
async function testMaterializeFallsBackWhenProxyFails() {
    const remote = 'https://firebasestorage.googleapis.com/v0/b/building-safety-app-46821.firebasestorage.app/o/companies%2Fy.jpg?alt=media&token=t';
    let direct = 0;
    await withFakeBrowser(async () => { direct++; return { ok: true, status: 200, blob: async () => new Blob([Buffer.from('JPEGDATA-'.repeat(8))], { type: 'image/jpeg' }) }; }, async () => {
        api.setAssetProxy(async function () { throw new Error('Worker HTTP 502'); });
        const out = await api.materializeCloudAssetPayload(remote, { storagePath: 'companies/y.jpg', contentType: 'image/jpeg' });
        assert.ok(out && out.indexOf('data:image/jpeg;base64,') === 0, '프록시 고장이면 직접 받아야 함: ' + out);
        assert.strictEqual(direct, 1);
    });
}
async function testMaterializeStopsWhenProxySaysMissing() {
    const remote = 'https://firebasestorage.googleapis.com/v0/b/building-safety-app-46821.firebasestorage.app/o/companies%2Fz.jpg?alt=media&token=t';
    let direct = 0;
    await withFakeBrowser(async () => { direct++; return { ok: false, status: 500 }; }, async () => {
        api.setAssetProxy(async function () { return null; });
        const out = await api.materializeCloudAssetPayload(remote, { storagePath: 'companies/z.jpg' });
        assert.strictEqual(out, null);
        assert.strictEqual(direct, 0, '프록시가 정상 응답(없음)이면 직접 받기를 하지 않음');
    });
}

const tests = [
    testParseDataUrlJpeg,
    testParseDataUrlPdf,
    testParseDataUrlRejectsHttp,
    testStoragePaths,
    testMetaFields,
    testHasStorageMeta,
    testDownloadUrlPath,
    testFirebaseStorageAuthHeaders,
    testFirebaseStorageRestMediaUrl,
    testProxyUrlAllowlist,
    testSiteRoundPathDetection,
    testFlag,
    testMaterializeKeepsDataUrl,
    testMaterializeUsesProxyNotRawHttps,
    testMaterializeFallsBackWhenProxyFails,
    testMaterializeStopsWhenProxySaysMissing
];

async function run() {
    let failed = 0;
    for (const fn of tests) {
        try {
            await fn();
            console.log('ok', fn.name);
        } catch (e) {
            failed += 1;
            console.error('FAIL', fn.name, e && e.message);
        }
    }
    if (failed) {
        console.error(failed + ' failed');
        process.exit(1);
    }
    console.log('all ' + tests.length + ' tests passed');
}

run();
