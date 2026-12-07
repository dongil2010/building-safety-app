'use strict';
// 2026-12-07 DXF로 올린 현장은 한글 출력 위치도 형식이 EMF로 먼저 선택된다.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const askSrc = extractFunction(app, 'async function askHwpxMapImageMode(');
const hasSrc = extractFunction(app, 'function hwpxDongsHaveDxfFloor(');

function makeAsk(saved, pick) {
    const store = { v: saved };
    const seen = {};
    const localStorage = { getItem: () => store.v, setItem: (_k, v) => { store.v = v; } };
    const window = {
        appChoose: async (_m, _items, opts) => { seen.def = opts.defaultIndex; return pick === undefined ? opts.defaultIndex : pick; }
    };
    const ask = new Function('window', 'localStorage', 'HWPX_MAP_MODE_KEY', `${askSrc}; return askHwpxMapImageMode;`)(window, localStorage, 'k');
    return { ask, store, seen };
}

(async () => {
    // DXF 현장: 지난번 PNG를 골랐어도 EMF가 기본, 저장값은 안 바뀐다
    let t = makeAsk('png');
    assert.strictEqual(await t.ask(true), 'emf');
    assert.strictEqual(t.seen.def, 1);
    assert.strictEqual(t.store.v, 'png');
    // DXF 현장에서 PNG를 직접 고를 수 있다
    t = makeAsk('emf', 0);
    assert.strictEqual(await t.ask(true), 'png');
    assert.strictEqual(t.store.v, 'emf');
    // 취소
    t = makeAsk(null, null);
    assert.strictEqual(await t.ask(true), null);
    // 그 밖의 현장: 예전 그대로(지난번 것, 없으면 PNG)
    t = makeAsk(null);
    assert.strictEqual(await t.ask(false), 'png');
    t = makeAsk('emf');
    assert.strictEqual(await t.ask(false), 'emf');
    t = makeAsk('png', 1);
    assert.strictEqual(await t.ask(false), 'emf');
    assert.strictEqual(t.store.v, 'emf');

    // 고른 동 가운데 한 층이라도 DXF면 DXF 현장
    const has = new Function('listNdtFloorCodesForBuilding', 'isFloorDxfView', `${hasSrc}; return hwpxDongsHaveDxfFloor;`)(
        () => ['B1', '1F'],
        (b, fc) => b.id === 'dxf' && fc === '1F'
    );
    assert.strictEqual(has([{ id: 'pdf' }]), false);
    assert.strictEqual(has([{ id: 'pdf' }, { id: 'dxf' }]), true);

    assert.ok(app.includes('askHwpxMapImageMode(hwpxDongsHaveDxfFloor(dongBuildings))'), '한글 출력에 연결');
    console.log('test-hwpx-map-mode-dxf-default: ok');
})().catch((e) => { console.error(e); process.exit(1); });
