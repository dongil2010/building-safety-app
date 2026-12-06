#!/usr/bin/env node
'use strict';
/**
 * 2026-12-06 회차 보관 — 끝난 회차의 층 데이터를 기기 저장본에서 내리고 서버에만 둔다(js/core/round-archive.js).
 * 지키는 것:
 *  ① 내린 층이 서버로 「삭제」 올라가지 않는다 — 병합은 합집합(기기에 없음 ≠ 지움), 묘비는 안 생김, 회사 설정 칸은 안 건드림
 *    (12-03 「저장본에 없는 설정 = 지운 것」 사고).
 *  ② 안 올라간 층(dirty)·일지·지금 연 건물·서버에 없는 결함이 있는 건물은 내리지 않는다.
 *  ③ 다시 열면(전 층 받기) 서버에서 받아오고 보관이 풀린다. 보관할 때 내린 층(층 목록 밖)도 받는다.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const RA = require(path.join(root, 'js', 'core', 'round-archive.js'));
const guard = require(path.join(root, 'js', 'core', 'cache-purge-guard.js'));
const SM = require(path.join(root, 'js', 'core', 'sync-merge.js'));
const CSM = require(path.join(root, 'js', 'core', 'company-settings-merge.js'));
const { extractFunction } = require('./lib-extract-fn');

const DAY = 24 * 3600 * 1000;
const clone = (v) => JSON.parse(JSON.stringify(v));

function sampleState() {
    return {
        buildings: [{ id: 'A' }, { id: 'A_2' }, { id: 'B' }],
        defects: {
            A_1F: [{ id: 'd1', no: 1, x: 1, y: 1, updatedAt: 10 }, { id: 'd2', no: 2, x: 2, y: 2, updatedAt: 10 }],
            A_2F: [{ id: 'd3', no: 1, x: 3, y: 3, updatedAt: 10 }],
            A_2_1F: [{ id: 'e1', no: 1, x: 1, y: 1 }],         // 다른 건물(A_2) — 접두어만 같다
            B_1F: [{ id: 'b1', no: 1, x: 1, y: 1 }]
        },
        deletedDefectIds: { A_1F: ['old1'], B_1F: [] },
        deletedDefectAt: { A_1F: { old1: 5 } },
        ndtData: { A_1F: [{ id: 'n1', no: 1 }] },
        ndtDisplacementGroups: { A_2F: [{ id: 'g1', groupNo: 1 }] },
        drawingMemos: { A_1F: [{ id: 'm1', text: '메모' }] },
        sketchMemos: { A_ROUND_SKETCH_MEMO: [{ id: 's1' }] },
        // 회사 설정(층별 칸) — 절대 건드리면 안 된다
        floorGridLines: { A_1F: { rows: [1, 2] }, B_1F: { rows: [3] } },
        floorMapStyleSettings: { A_1F: { size: 3 } },
        floorDrawingRotations: { A_1F: 90 },
        floorPrintCrops: { A_2F: { x: 1 } },
        customDefectTypes: { 기둥: ['균열'] }
    };
}

// ---------- 모듈: 키 판정·대상 고르기 ----------
assert.strictEqual(RA.keyBelongsTo('A_1F', 'A', ['A', 'A_2', 'B']), true);
assert.strictEqual(RA.keyBelongsTo('A_2_1F', 'A', ['A', 'A_2', 'B']), false, '더 긴 건물 id의 키는 남의 것');
assert.strictEqual(RA.keyBelongsTo('A_2_1F', 'A_2', ['A', 'A_2', 'B']), true);
assert.strictEqual(RA.keyBelongsTo('B_1F', 'A', []), false);

// 회사 설정 칸은 보관 대상 필드에 절대 없다
CSM.KEYS.forEach((k) => assert.ok(RA.FLOOR_MAP_FIELDS.indexOf(k) < 0, '회사 설정 칸이 보관 대상에 섞임: ' + k));

{
    const now = Date.UTC(2026, 11, 6);
    const deps = {
        roundKeyOf: (b) => b.rk,
        roundRank: (rk) => ({ '2025년_상반기': 20250, '2025년_하반기': 20251, '2026년_상반기': 20260 })[rk],
        siteKeyOf: (b) => b.site,
        isReportDone: (b) => !!b.done
    };
    const bs = [
        { id: 'old', site: 'S', rk: '2025년_상반기' },                       // 옛 회차(더 새 회차 있음)
        { id: 'done', site: 'T', rk: '2026년_상반기', done: true },           // 작성완료
        { id: 'live', site: 'S', rk: '2026년_상반기' },                      // 최신·미완료 → 안 내림
        { id: 'recent', site: 'U', rk: '2025년_상반기', done: true },         // 최근에 염
        { id: 'cur', site: 'V', rk: '2025년_상반기', done: true },            // 지금 연 건물
        { id: 'trash', site: 'W', rk: '2025년_상반기', done: true, trashed: true },
        { id: 'dongB', site: 'S', rk: '2026년_상반기' },                     // 같은 회차 다른 동 — 「더 새 회차」 아님
        { id: 'already', site: 'T', rk: '2025년_하반기' }                    // 이미 보관
    ];
    const store = { opened: { old: now - 20 * DAY, done: now - 15 * DAY, recent: now - 3 * DAY, cur: now - 99 * DAY, live: now - 99 * DAY, dongB: now - 99 * DAY },
        archived: { already: now - DAY } };
    const sel = RA.selectCandidates(bs, {
        now, store, currentId: 'cur', deps,
        isTrashed: (b) => !!b.trashed,
        hasFloorData: () => true,
        fallbackOpenedAt: () => 0
    });
    assert.deepStrictEqual(sel.archive.map((c) => c.id + ':' + c.why).sort(), ['done:report-done', 'old:older-round']);
    assert.deepStrictEqual(Object.keys(sel.seed), [], '연 기록이 있으면 새로 시각을 심지 않음');

    // 연 기록이 없으면: 점검일(fallback)로, 그것도 없으면 지금(→ 14일 뒤부터)
    const sel2 = RA.selectCandidates([{ id: 'x', site: 'S', rk: '2025년_상반기', done: true }, { id: 'y', site: 'S', rk: '2025년_상반기', done: true }], {
        now, store: {}, deps, hasFloorData: () => true,
        fallbackOpenedAt: (b) => (b.id === 'x' ? now - 60 * DAY : 0)
    });
    assert.deepStrictEqual(sel2.archive.map((c) => c.id), ['x']);
    assert.strictEqual(sel2.seed.y, now);
    // 내릴 게 없는 건물은 고르지 않음
    const sel3 = RA.selectCandidates([{ id: 'x', site: 'S', rk: '2025년_상반기', done: true }], {
        now, store: { opened: { x: now - 60 * DAY } }, deps, hasFloorData: () => false
    });
    assert.deepStrictEqual(sel3.archive, []);

    // 2026-12-08 사용자: 작성완료는 7일, 옛 회차는 14일
    assert.strictEqual(RA.IDLE_REPORT_DONE_MS, 7 * DAY);
    assert.strictEqual(RA.IDLE_MS, 14 * DAY);
    const pick = (opened) => RA.selectCandidates([
        { id: 'd', site: 'T', rk: '2026년_상반기', done: true },
        { id: 'o', site: 'S', rk: '2025년_상반기' }, { id: 'n', site: 'S', rk: '2026년_상반기' }
    ], { now, store: { opened: { d: now - opened, o: now - opened, n: now } }, deps, hasFloorData: () => true }).archive.map((c) => c.id + ':' + c.why).sort();
    assert.deepStrictEqual(pick(6 * DAY), [], '6일: 둘 다 아직');
    assert.deepStrictEqual(pick(8 * DAY), ['d:report-done'], '8일: 작성완료만');
    assert.deepStrictEqual(pick(15 * DAY), ['d:report-done', 'o:older-round'], '15일: 옛 회차도');
    // idleMs를 주면 두 이유 모두 그 값
    const fixed = RA.selectCandidates([{ id: 'd', site: 'T', rk: '2026년_상반기', done: true }], { now, idleMs: 10 * DAY, store: { opened: { d: now - 8 * DAY } }, deps, hasFloorData: () => true });
    assert.deepStrictEqual(fixed.archive, []);
}

// ---------- ① 내린 층은 서버로 삭제가 올라가지 않는다 ----------
{
    const st = sampleState();
    const before = clone(st);
    const settingsBefore = CSM.flatten(st);
    const res = RA.evictBuilding(st, 'A', ['A', 'A_2', 'B']);
    assert.deepStrictEqual(res.keys.sort(), ['A_1F', 'A_2F', 'A_ROUND_SKETCH_MEMO']);
    assert.ok(!st.defects.A_1F && !st.defects.A_2F && !st.ndtData.A_1F && !st.drawingMemos.A_1F && !st.sketchMemos.A_ROUND_SKETCH_MEMO);
    assert.ok(!st.deletedDefectIds.A_1F && !st.deletedDefectAt.A_1F, '이 건물 묘비도 같이 내림(서버 층 묶음에 있다)');
    // 남의 건물·회사 설정은 그대로
    assert.deepStrictEqual(st.defects.A_2_1F, before.defects.A_2_1F);
    assert.deepStrictEqual(st.defects.B_1F, before.defects.B_1F);
    assert.deepStrictEqual(CSM.flatten(st), settingsBefore, '회사 설정 칸이 하나라도 바뀌면 「지운 것」으로 올라간다');
    const store = CSM.initStore(settingsBefore);
    assert.strictEqual(CSM.trackLocal(store, CSM.flatten(st), Date.now()), false, '설정 올릴 칸 없음');
    assert.deepStrictEqual(Object.keys(store.dirty), []);

    // 서버 층 묶음(이 기기가 올렸던 것)과 다시 합치면: 서버 결함이 그대로 살아남고 묘비가 새로 생기지 않는다
    const server = { A_1F: before.defects.A_1F };
    const merged = SM.mergeDefectsMaps(server, st.defects,
        { A_1F: before.deletedDefectIds.A_1F }, st.deletedDefectIds,
        { A_1F: before.deletedDefectAt.A_1F }, st.deletedDefectAt);
    assert.deepStrictEqual(merged.defects.A_1F.map((d) => d.id).sort(), ['d1', 'd2']);
    assert.deepStrictEqual((merged.deletedDefectIds.A_1F || []).slice().sort(), ['old1'], '새 묘비 없음(서버 것만)');
    const ndt = SM.mergeNdtDataMaps({ A_1F: before.ndtData.A_1F }, st.ndtData, { A_1F: [] }, st.deletedNdtIds || {}, {}, {});
    assert.deepStrictEqual(ndt.ndtData.A_1F.map((r) => r.id), ['n1']);
}

// ---------- 서버 대조 ----------
{
    const st = sampleState();
    const fullBundle = {
        markings: { items: clone(st.defects.A_1F), deletedIds: [] },
        ndt: { items: clone(st.ndtData.A_1F), displacementGroups: [], deletedIds: [] },
        memos: { items: clone(st.drawingMemos.A_1F) }
    };
    assert.deepStrictEqual(RA.missingOnServer(st, 'A_1F', fullBundle), []);
    const lacking = clone(fullBundle);
    lacking.markings.items = lacking.markings.items.filter((d) => d.id !== 'd2');
    assert.deepStrictEqual(RA.missingOnServer(st, 'A_1F', lacking), [{ kind: 'defects', id: 'd2' }]);
    // 서버에 묘비가 있으면 「다른 기기가 지운 것」 — 없는 게 아님
    lacking.markings.deletedIds = ['d2'];
    assert.deepStrictEqual(RA.missingOnServer(st, 'A_1F', lacking), []);
    // 서버 문서 없음 → 전부 없음
    assert.strictEqual(RA.missingOnServer(st, 'A_1F', null).length, 4);
}

// ---------- app.js 실제 함수 ----------
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const code = [
    extractFunction(app, 'function roundArchiveApi('),
    extractFunction(app, 'function roundArchiveCompanyId('),
    extractFunction(app, 'function readRoundArchiveStore('),
    extractFunction(app, 'function writeRoundArchiveStore('),
    extractFunction(app, 'function isBuildingArchived('),
    extractFunction(app, 'function archivedFloorCodesOf('),
    extractFunction(app, 'function unmarkBuildingArchived('),
    extractFunction(app, 'async function ensureBuildingUnarchived('),
    extractFunction(app, 'async function archiveOneBuilding('),
    extractFunction(app, 'async function refreshBuildingFloorsFromServer(')
].join('\n');

function makeEnv(opts) {
    const o = opts || {};
    const ls = new Map();
    const st = Object.assign(sampleState(), { companyId: 'C1', currentBuildingId: o.currentId || 'B' });
    const server = clone(o.server || {
        A_1F: { markings: { items: sampleState().defects.A_1F, deletedIds: ['old1'], deletedAt: { old1: 5 } },
            ndt: { items: sampleState().ndtData.A_1F, displacementGroups: [], deletedIds: [] },
            memos: { items: sampleState().drawingMemos.A_1F } },
        A_2F: { markings: { items: sampleState().defects.A_2F, deletedIds: [] },
            ndt: { items: [], displacementGroups: sampleState().ndtDisplacementGroups.A_2F, deletedIds: [] } },
        A_ROUND_SKETCH_MEMO: { markings: { items: [] }, sketches: { items: sampleState().sketchMemos.A_ROUND_SKETCH_MEMO } }
    });
    const reads = [];
    const dirty = new Set(o.dirty || []);
    const journal = o.journal || [];
    const saves = { n: 0 };
    const env = {
        window: { BSA: { roundArchive: RA }, state: st },
        localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
        navigator: { onLine: o.offline ? false : true },
        db: {},
        console: { info() {}, warn() {}, log() {} },
        _activeLocalStateCompanyId: 'C1',
        _companySwitchInProgress: false,
        isLocalDataContextCurrent: () => true,
        _dirtyFloorKeys: dirty,
        syncJournal: () => ({ pendingEntries: () => journal }),
        FLOOR_READ_CONCURRENCY: 2,
        runPool: async (items, _n, fn) => { for (const it of items) await fn(it); },
        readFloorBundleStrict: async (bldg, code) => {
            reads.push(code);
            if (o.readFail && o.readFail === code) throw new Error('read fail');
            return server[`${bldg.id}_${code}`] ? clone(server[`${bldg.id}_${code}`]) : null;
        },
        // refreshBuildingFloorsFromServer가 쓰는 것
        _buildingFloorsFreshAt: new Map(),
        BUILDING_FLOORS_FRESH_MS: 120000,
        _syncInFlight: false,
        isRemoteSyncing: false,
        buildingFloorCodesForBackup: (bldg) => {
            const codes = new Set(((bldg && bldg.floorsList) || []).map((f) => f.floorCode));
            Object.keys(st.defects).forEach((k) => { if (RA.keyBelongsTo(k, bldg.id, ['A', 'A_2', 'B'])) codes.add(k.slice(bldg.id.length + 1)); });
            codes.delete('ROUND_SKETCH_MEMO');
            return Array.from(codes);
        },
        pullRoundSketchMemos: async (bldg) => {
            const b = server[`${bldg.id}_ROUND_SKETCH_MEMO`];
            if (b && b.sketches) st.sketchMemos[`${bldg.id}_ROUND_SKETCH_MEMO`] = clone(b.sketches.items);
        },
        mergeFloorBundleIntoState: (bldg, code, bundle) => {
            const fk = `${bldg.id}_${code}`;
            const m = SM.mergeDefectsMaps({ [fk]: (bundle.markings && bundle.markings.items) || [] }, st.defects,
                { [fk]: (bundle.markings && bundle.markings.deletedIds) || [] }, st.deletedDefectIds,
                { [fk]: (bundle.markings && bundle.markings.deletedAt) || {} }, st.deletedDefectAt);
            st.defects = m.defects; st.deletedDefectIds = m.deletedDefectIds; st.deletedDefectAt = m.deletedDefectAt || {};
            if (bundle.ndt) {
                const n = SM.mergeNdtDataMaps({ [fk]: bundle.ndt.items || [] }, st.ndtData, { [fk]: bundle.ndt.deletedIds || [] }, st.deletedNdtIds || {}, {}, {});
                st.ndtData = n.ndtData;
                const g = SM.mergeNdtDataMaps({ [fk]: bundle.ndt.displacementGroups || [] }, st.ndtDisplacementGroups, {}, {}, {}, {});
                st.ndtDisplacementGroups = g.ndtData;
            }
            if (bundle.memos) st.drawingMemos[fk] = clone(bundle.memos.items);
        },
        saveStateToLocalStorage: () => { saves.n++; }
    };
    const names = Object.keys(env);
    const fns = new Function(...names, code + '\nreturn { readRoundArchiveStore, writeRoundArchiveStore, isBuildingArchived, archivedFloorCodesOf, unmarkBuildingArchived, ensureBuildingUnarchived, archiveOneBuilding, refreshBuildingFloorsFromServer };')(...names.map((k) => env[k]));
    return { env, st, fns, reads, ls, saves, dirty, server };
}
const ALL = ['A', 'A_2', 'B'];

(async () => {
    // ② dirty 층이 있으면 안 내림(읽는 사이 생겨도)
    {
        const t = makeEnv({ dirty: ['A_2F'] });
        const before = clone(t.st.defects);
        const r = await t.fns.archiveOneBuilding({ id: 'A' }, ALL);
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.why, 'dirty-floors');
        assert.deepStrictEqual(t.st.defects, before, 'dirty 건물은 하나도 안 내림');
        // 후보 단계에서도 cache-purge-guard가 뺀다
        assert.deepStrictEqual(guard.selectPurgeable(['A', 'B'], { dirtyFloorKeys: ['A_2F'] }).purge, ['B']);
    }
    // 일지에 서버 확인 안 된 변경 → 안 내림
    {
        const t = makeEnv({ journal: [{ fk: 'A_1F' }] });
        const r = await t.fns.archiveOneBuilding({ id: 'A' }, ALL);
        assert.strictEqual(r.ok, false);
        assert.strictEqual(r.why, 'unconfirmed-changes');
    }
    // 읽는 사이 그 건물을 열었다 → 안 내림
    {
        const t = makeEnv({ currentId: 'A' });
        const r = await t.fns.archiveOneBuilding({ id: 'A' }, ALL);
        assert.strictEqual(r.why, 'opened');
        assert.ok(t.st.defects.A_1F);
    }
    // 서버에 없는 결함이 있음 → 안 내림
    {
        const t = makeEnv();
        t.server.A_2F.markings.items = [];
        const r = await t.fns.archiveOneBuilding({ id: 'A' }, ALL);
        assert.strictEqual(r.ok, false);
        assert.ok(/^missing-on-server:2F:1$/.test(r.why), r.why);
        assert.ok(t.st.defects.A_2F && t.st.defects.A_1F);
    }
    // 서버 읽기 실패 → 안 내림
    {
        const t = makeEnv({ readFail: '1F' });
        const r = await t.fns.archiveOneBuilding({ id: 'A' }, ALL);
        assert.strictEqual(r.why, 'read-failed:1F');
        assert.ok(t.st.defects.A_1F);
    }

    // ③ 정상: 내림 → 표시 → 다시 열면(전 층 받기) 받아오고 보관이 풀림
    {
        const t = makeEnv();
        const original = clone(t.st);
        const r = await t.fns.archiveOneBuilding({ id: 'A' }, ALL);
        assert.strictEqual(r.ok, true, r.why);
        assert.deepStrictEqual(r.codes.slice().sort(), ['1F', '2F', 'ROUND_SKETCH_MEMO']);
        assert.ok(!t.st.defects.A_1F && !t.st.defects.A_2F && !t.st.ndtDisplacementGroups.A_2F);
        assert.deepStrictEqual(t.st.defects.B_1F, original.defects.B_1F);
        assert.deepStrictEqual(t.st.floorGridLines, original.floorGridLines);
        assert.strictEqual(t.dirty.size, 0, '보관은 아무 층도 「올릴 것」으로 표시하지 않는다');
        // 보관 표시(앱 runRoundArchive가 하는 것)
        const s = t.fns.readRoundArchiveStore();
        s.archived.A = Date.now(); s.codes.A = r.codes;
        t.fns.writeRoundArchiveStore(s);
        assert.strictEqual(t.fns.isBuildingArchived('A'), true);
        assert.deepStrictEqual(t.fns.archivedFloorCodesOf('A').sort(), ['1F', '2F'], '메모 자리는 층 목록에서 빼고 따로 받음');

        // 오프라인이면 받지 못하고 보관 그대로
        t.env.navigator.onLine = false;
        assert.strictEqual(await t.fns.ensureBuildingUnarchived({ id: 'A' }), false);
        assert.strictEqual(t.fns.isBuildingArchived('A'), true);
        t.env.navigator.onLine = true;

        // 층 목록(floorsList)이 비어 있어도 보관 때 내린 층을 받아온다
        t.reads.length = 0;
        const ok = await t.fns.ensureBuildingUnarchived({ id: 'A', floorsList: [] });
        assert.strictEqual(ok, true);
        assert.deepStrictEqual(t.reads.slice().sort(), ['1F', '2F']);
        assert.strictEqual(t.fns.isBuildingArchived('A'), false, '다 받으면 보관 풀림');
        assert.deepStrictEqual(t.st.defects.A_1F.map((d) => d.id).sort(), ['d1', 'd2']);
        assert.deepStrictEqual(t.st.defects.A_2F.map((d) => d.id), ['d3']);
        assert.deepStrictEqual(t.st.ndtData.A_1F.map((d) => d.id), ['n1']);
        assert.deepStrictEqual(t.st.ndtDisplacementGroups.A_2F.map((d) => d.id), ['g1']);
        assert.deepStrictEqual(t.st.drawingMemos.A_1F.map((d) => d.id), ['m1']);
        assert.deepStrictEqual(t.st.sketchMemos.A_ROUND_SKETCH_MEMO.map((d) => d.id), ['s1']);
        assert.deepStrictEqual(t.st.deletedDefectIds.A_1F, ['old1']);
        assert.strictEqual(t.dirty.size, 0);
        assert.ok(t.saves.n >= 1);
    }
    // 한 층이라도 못 받으면 보관을 풀지 않는다
    {
        const t2 = makeEnv({ readFail: '2F' });
        await t2.fns.archiveOneBuilding({ id: 'A' }, ALL).catch(() => {});
        const s2 = t2.fns.readRoundArchiveStore();
        s2.archived.A = Date.now(); s2.codes.A = ['1F', '2F'];
        t2.fns.writeRoundArchiveStore(s2);
        assert.strictEqual(await t2.fns.ensureBuildingUnarchived({ id: 'A' }), false);
        assert.strictEqual(t2.fns.isBuildingArchived('A'), true);
    }

    // 진입·복사·영구 삭제 앞에서 보관을 푸는지(코드 연결 확인)
    const sel = extractFunction(app, 'window.selectBuildingAndInspect = async function(');
    assert.ok(/isBuildingArchived\(bldg\.id\)[\s\S]*ensureBuildingUnarchived\(bldg\)/.test(sel), '건물 열 때 서버에서 받기');
    assert.ok(sel.indexOf('noteBuildingOpenedForArchive') > 0, '연 시각 기록');
    const cloneFn = extractFunction(app, 'async function cloneBuildingDataFromSource(');
    assert.ok(cloneFn.indexOf('ensureBuildingUnarchived(sourceBldg)') > 0 && cloneFn.indexOf('throw new Error') > 0, '복사 원본 받기, 못 받으면 멈춤');
    const perm = extractFunction(app, 'window.permanentlyDeleteBuilding = async function(');
    assert.ok(perm.indexOf('ensureBuildingUnarchived(bldg)') > 0);
    ['window.startNextInspectionRoundFromEdit = async function(', 'window.confirmAddSurveyRoundFromHome = async function(',
        'async function createSurveyRoundBuildingFromSource('].forEach((h) => {
        assert.ok(extractFunction(app, h).indexOf('ensureArchivedReady(') > 0, h);
    });
    // 보관 저장은 올리기 예약 없이(_suppressSyncOnSave)
    const run = extractFunction(app, 'async function runRoundArchive(');
    assert.ok(/_suppressSyncOnSave = true;[\s\S]*saveStateToLocalStorage\(\)/.test(run));
    assert.ok(run.indexOf('pruneBlockReason') > 0 && run.indexOf('selectPurgeable') > 0, '캐시 정리와 같은 보호 규칙');
    assert.ok(run.indexOf('_companySwitchInProgress') > 0, '회사 전환 중엔 안 함');
    // index.html이 모듈을 부른다
    assert.ok(/js\/core\/round-archive\.js/.test(fs.readFileSync(path.join(root, 'index.html'), 'utf8')));

    console.log('test-round-archive: ok');
})().catch((e) => { console.error(e); process.exit(1); });
