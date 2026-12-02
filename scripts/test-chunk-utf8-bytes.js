'use strict';
// 2026-12-02 진단 B-2·B-3 — 큰 층 JSON(한글)·PDF 조각 나누기와 실패 처리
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
    const end = src.indexOf(close, at);
    return src.slice(at, end + close.length);
}
const ctx = {};
vm.createContext(ctx);
vm.runInContext(sliceFn(app, 'function utf8ByteLength(') + sliceFn(app, 'function splitStringByUtf8Bytes('), ctx);
const enc = (s) => Buffer.byteLength(s, 'utf8');

// 바이트 수 = Node 계산과 같다 (특수문자는 이스케이프로 — 소스 인코딩 검사)
const E_ACUTE = String.fromCharCode(0xE9);
const SMILE = String.fromCodePoint(0x1F600);
['abc', '가나다', E_ACUTE, SMILE, 'a가' + SMILE + E_ACUTE + '\u0000', ''].forEach((s) => assert.strictEqual(ctx.utf8ByteLength(s), enc(s), s));

const LIMIT = 850000;
// 한글 100만 자(약 3MB) → 조각마다 85만 바이트 이하, 이어 붙이면 그대로
const ko = '가나다라마바사아자차카타파하'.repeat(Math.ceil(1000000 / 14)).slice(0, 1000000);
const koParts = ctx.splitStringByUtf8Bytes(ko, LIMIT);
assert.ok(koParts.length >= 4, '한글 3MB는 4조각 이상: ' + koParts.length);
koParts.forEach((p, i) => assert.ok(enc(p) <= LIMIT, '조각 ' + i + ' = ' + enc(p) + '바이트'));
assert.strictEqual(koParts.join(''), ko);

// 이모지(서로게이트 쌍)는 경계에서 쪼개지 않는다
const emoji = (SMILE + 'a').repeat(300000);
const emParts = ctx.splitStringByUtf8Bytes(emoji, LIMIT);
emParts.forEach((p) => {
    assert.ok(enc(p) <= LIMIT);
    assert.ok(!/[\uD800-\uDBFF]$/.test(p) && !/^[\uDC00-\uDFFF]/.test(p), '서로게이트 쌍이 갈라짐');
});
assert.strictEqual(emParts.join(''), emoji);

// base64(ASCII)는 예전 글자 수 자르기와 똑같다 — PDF 조각이 바뀌지 않음
const b64 = 'QUJD'.repeat(600000);
const oldParts = [];
for (let i = 0; i < b64.length; i += LIMIT) oldParts.push(b64.slice(i, i + LIMIT));
assert.deepStrictEqual(Array.from(ctx.splitStringByUtf8Bytes(b64, LIMIT)), oldParts);
assert.deepStrictEqual(Array.from(ctx.splitStringByUtf8Bytes('', LIMIT)), ['']);

// 쓰기 본체: 바이트로 판단·자르기, 멀쩡한 본은 failed로 덮지 않음
const writer = sliceFn(app, 'async function writeChunkedPdfToDocRef(');
assert.ok(writer.includes('utf8ByteLength(payload) <= PDF_CLOUD_CHUNK_BYTES'));
assert.ok(writer.includes('splitStringByUtf8Bytes(payload, PDF_CLOUD_CHUNK_BYTES)'));
assert.ok(!/payload\.length\s*<=/.test(writer), '글자 수로 판단하지 않음');
const iReady = writer.indexOf('if (hadReady) {', writer.indexOf('catch (e)'));
const iFailed = writer.indexOf("chunkStatus: 'failed'");
assert.ok(iReady > 0 && iReady < iFailed, '멀쩡한 본이 있으면 failed 표시 전에 빠져나감');

// 조각 지우기 16개 상한 없음
assert.ok(!/Math\.min\([^;]*chunkCount[^;]*,\s*16\)/.test(app), '조각 16개 상한 없음');
assert.ok(sliceFn(app, 'async function deleteCloudAssetDoc(').includes('deleteAllChunkParts(docRef)'));
assert.ok(sliceFn(app, 'async function deleteSiteVaultCompletely(').includes('deleteAllChunkParts(d.ref)'), '보관함 층 조각도 지움');

console.log('test-chunk-utf8-bytes: ok');
