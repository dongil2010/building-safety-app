#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const m = require('../js/shared/company-move.js');

const win = (o) => Object.assign({ navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }, location: { hostname: m.OLD_HOST } }, o);
const store = (o) => ({ length: Object.keys(o).length, key: (i) => Object.keys(o)[i], getItem: (k) => o[k] });

// 어디서 뜨는가 — 기존 주소에서만, 회사 서버에서는 절대 안 뜬다(뜨면 자기 자신으로 끝없이 이동)
assert.strictEqual(m.shouldRun(win()), true);
assert.strictEqual(m.shouldRun(win({ location: { hostname: new URL(m.NEW_URL).hostname } })), false);
assert.strictEqual(m.shouldRun(win({ location: { hostname: '127.0.0.1' } })), false);
assert.strictEqual(m.shouldRun(win({ BSA_ISOLATED_COMPANY_SERVER: true })), false);

// 기기 구분
assert.strictEqual(m.platformOf(win()), 'web');
assert.strictEqual(m.platformOf(win({ bsaDesktop: { isDesktopApp: true } })), 'pc');
assert.strictEqual(m.platformOf(win({ navigator: { userAgent: 'x Electron/33.4.11 y' } })), 'pc');
assert.strictEqual(m.platformOf(win({ navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' } })), 'android');
assert.strictEqual(m.platformOf(win({ navigator: { userAgent: 'Android' }, Capacitor: { isNativePlatform: () => true } })), 'app');

// 안 올라간 수정 — 로그인 전이라 앱이 0이라 해도 기기에 적힌 것을 센다
assert.strictEqual(m.pendingCount(win({ localStorage: store({}) })), 0);
assert.strictEqual(m.pendingCount(win({ BSA_appUpdateHooks: { pendingCount: () => 0 }, localStorage: store({ bsa_dirty_floors_v1_c1: '["a","b"]', other: '["x"]' }) })), 2);
assert.strictEqual(m.pendingCount(win({ BSA_appUpdateHooks: { pendingCount: () => 3 }, localStorage: store({}) })), 3);
['app', 'pc', 'android', 'web'].forEach((p) => {
    assert.strictEqual(m.textFor(p, 2).ok, '', '안 올라간 수정이 있으면 옮기는 단추가 없다');
    assert.strictEqual(m.textFor(p, 2).auto, false);
    assert.ok(m.textFor(p, 0).ok);
});
assert.strictEqual(m.textFor('web', 0).auto, true);
assert.strictEqual(m.textFor('app', 0).auto, false);

// 설치 파일 주소 — 회사 서버 releases/ 아래만
assert.strictEqual(m.installerUrl('pc', { file: 'company-safety-setup-1.1.0.exe' }), m.NEW_URL + 'releases/company-safety-setup-1.1.0.exe');
assert.strictEqual(m.installerUrl('app', { apkUrl: m.NEW_URL + 'releases/a-1.apk' }), m.NEW_URL + 'releases/a-1.apk');
assert.strictEqual(m.installerUrl('app', { apkUrl: 'https://example.com/releases/a.apk' }), '');
assert.strictEqual(m.installerUrl('pc', { file: '../x.exe' }), '');
assert.strictEqual(m.installerUrl('pc', null), '');
// 휴대폰 앱 — 기존 앱이 받아들이는 Firebase 주소로, 검증값이 없으면 안 준다
const mob = require('../js/core/mobile-app-update.js');
const sha = 'a'.repeat(64);
assert.deepStrictEqual(m.appPackage({ apkUrl: m.NEW_URL + 'releases/company-safety-1.apk', sha256: sha }, mob.storageMediaUrl),
    { apkUrl: mob.storageMediaUrl('releases/company-safety-1.apk'), sha256: sha });
assert.strictEqual(m.appPackage({ apkUrl: m.NEW_URL + 'releases/a.apk' }, mob.storageMediaUrl), null);
assert.strictEqual(m.appPackage(null, mob.storageMediaUrl), null);

assert.ok(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').includes('js/shared/company-move.js?v='));
console.log('test-company-move: ok');
