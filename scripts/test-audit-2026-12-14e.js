'use strict';
/** 2026-12-14 점검 목록 12차 [B82~B88·T39·T40·I37~I39·U45·U46] + 마킹 다른 층 복사 속도 — 고친 자리 확인 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { extractFunction } = require('./lib-extract-fn');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

// ---- 층 복사 속도 ----
const p10 = read('app/10-marking.js');
const tr = extractFunction(p10, 'async function transferSelectedDefectsToFloor(');
assert.ok(!/refreshBuildingFloorsFromServer/.test(tr), '건물 모든 층을 다시 받지 않음');
assert.ok(/readFloorBundleStrict\(bldg, code\)/.test(tr) && /setTimeout\(r, 5000\)/.test(tr), '받는 층만, 최대 5초');
assert.ok(/await runPool\(photoJobs, 6,/.test(tr) && !/await cloneDefectPhotosForNewId\(d, c\.id\)/.test(tr), '사진 복사 병렬');
assert.ok(!/await uploadInlineDefectPhotosForSync/.test(tr), '사진 올리기를 기다리지 않음(동기화가 올림)');

// ---- [B82]·[T40] 구조 부재 ----
const sl = read('js/tabs/struct-layer.js');
assert.ok(/function commit\(fk\) \{\n        B\.commit\(fk \|\| B\.floorKey\(\)\);/.test(sl));
const fi = extractFunction(sl, 'async function finishImport(');
assert.strictEqual((fi.match(/commit\(floorKey\)/g) || []).length, 3, '가져오기 세 군데 모두 원래 층');
assert.ok(/B\.floorKey\(\) !== floorKey/.test(fi));
assert.ok(/if \(B\.floorKey\(\) !== from\)/.test(extractFunction(sl, 'function copyToFloors(')));
const cp = extractFunction(sl, 'function copyPanelHtml(');
assert.ok(/escHtml\(f\.code\)/.test(cp) && /escHtml\(f\.label\)/.test(cp));
assert.ok(!/'\(으\)로'/.test(sl) && /josaRo\(t\)/.test(sl));

// ---- [B83] Gemini 중계 ----
const gp = read('js/shared/gemini-proxy.js');
assert.ok(/_signInNoPrompt && wantPrompt/.test(gp) && /token = await user\.getIdToken\(\);\n        \} catch/.test(gp));
// ---- [I38] 함수 ----
const fn = read('functions/gemini-proxy.js');
assert.ok(fn.indexOf("if (!deps.apiKey)") < fn.indexOf('await checkQuota('), '키 확인을 쿼터보다 먼저');
assert.ok(/text = await upstream\.text\(\);\n        \} catch/.test(fn), '본문 받기도 시간 제한 안');
// ---- [B84] 워커 ----
const tok = read('cloudflare-worker/firebase-id-token.js');
assert.ok(/if \(!jwk\) jwk = \(await getKeys\(true\)\)/.test(tok) && /JWK_FORCE_COOLDOWN_MS/.test(tok));
assert.ok(/catch \(_e\) \{\n        return json\(\{\n          error: '파일이 커서 dataUrl/.test(read('cloudflare-worker/ocr-proxy.js')));

// ---- [B85]·[I37] 도면 편집기 ----
const de = read('js/shared/drawing-editor.js');
assert.ok(/if \(S\.saving\) \{ window\.showToast/.test(de) && /if \(!S\) \{\n                window\.showToast && window\.showToast\('편집한 도면을 저장했습니다\.'/.test(de));
['KeyZ', 'KeyY', 'KeyD', 'KeyS', 'KeyR', 'KeyF'].forEach((c) => assert.ok(de.indexOf("e.code === '" + c + "'") >= 0, c));

// ---- [B86] 사진 보기 ----
const pv = read('js/shared/photo-zoom-viewer.js');
assert.ok(/st\.img\.complete && st\.img\.naturalWidth > 0\) onImgLoaded\(\)/.test(pv) && /st\.moved = false; st\.wasPinch = false; \}/.test(pv));
// ---- [B87] ----
assert.ok(/if \(onToggle\) \{ onToggle\.click\(\); return; \}/.test(read('js/shared/app-dialog.js')));
// ---- [B88] ----
const pc = read('js/shared/photo-crop.js');
assert.ok(/if \(exporting \|\| finished\) return;/.test(pc) && /releaseCanvas\(out\)/.test(pc) && /releaseCanvas\(work\)/.test(pc));

// ---- [T39] ----
const sa = read('js/report/summary-ai.js');
assert.ok(!/'AI 답을 읽지 못했습니다: ' \+ e\.message/.test(sa) && /FINISH_KO/.test(sa));
assert.ok(/describeErrorKo/.test(read('js/report/repair-phrases.js')) && /js\/core\/error-ko\.js/.test(read('report-summary.html')));
const ev = read('js/core/error-log-view.js');
assert.ok(/describeErrorKo\(e\)/.test(ev));
// ---- [U45] ----
assert.ok(/data-errlog-copy="' \+ i \+ '"/.test(ev) && /function groupCopyText\(/.test(ev));
// ---- [U46] ----
const sp = read('js/report/summary-page.js');
assert.ok(/ok = !!document\.execCommand\('copy'\)/.test(sp) && /done\(!ok\)/.test(sp));
// ---- [I39] ----
assert.ok(/File\.createTempFile\("SNAP_" \+ stamp \+ "_", "\.jpg", dir\)/.test(read('android/app/src/main/java/kr/buildingsafety/inspection/PhotoRelayPlugin.java')));

console.log('test-audit-2026-12-14e: ok');
