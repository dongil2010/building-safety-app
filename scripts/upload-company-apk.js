#!/usr/bin/env node
'use strict';
/**
 * 회사 서버용 APK 를 기존 앱이 받을 수 있게 Firebase Storage releases/ 에 올린다 (2026-12-19).
 * 기존 안내 파일(releases/latest.json)은 건드리지 않으므로, 올리는 것만으로는 직원에게 아무것도 안 뜬다.
 * 직원에게는 이전 안내(js/shared/company-move.js)가 배포된 뒤에 뜬다.
 *
 *   node scripts/upload-company-apk.js <APK 파일>          확인만
 *   node scripts/upload-company-apk.js <APK 파일> --go     올리기
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const up = require('./upload-mobile-release');
const { storageMediaUrl } = require('../js/core/mobile-app-update.js');
const { NEW_URL } = require('../js/shared/company-move.js');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function main() {
    const file = process.argv[2];
    if (!file || !/^company-safety-[0-9.]+\.apk$/.test(path.basename(file))) throw new Error('company-safety-<버전>.apk 파일을 지정하세요.');
    up.assertReleaseSigned(file);
    const bytes = fs.readFileSync(file);
    const object = 'releases/' + path.basename(file);
    const live = await (await fetch(NEW_URL + 'releases/latest.json?t=' + Date.now())).json();
    const matches = live.sha256 === sha256(bytes) && live.apkUrl === NEW_URL + object;
    console.log(`${object} · ${bytes.length}바이트 · 회사 서버의 최신 앱과 ${matches ? '같음' : '다름(회사 서버에 먼저 올리세요)'}`);
    if (process.argv[3] !== '--go') return;
    if (!matches) throw new Error('회사 서버의 최신 앱과 달라 올리지 않습니다.');
    await up.uploadObject(await up.accessToken(), object, bytes, 'application/vnd.android.package-archive');
    const got = Buffer.from(await (await fetch(storageMediaUrl(object))).arrayBuffer());
    if (sha256(got) !== live.sha256) throw new Error('올린 파일이 원본과 다릅니다.');
    console.log('올렸고, 다시 받아 원본과 같은지 확인했습니다.');
}

main().catch((e) => { console.error('[중단]', e.message); process.exit(1); });
