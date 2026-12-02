'use strict';
// 2026-12-02 진단 C-1·C-2 — 한글 출력 글자 치환($&)·XML 금지 제어문자, DXF 한글 글자 잘림
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const H = require('../js/report/summary-hwpx.js');
const D = require('../js/core/dxf-write.js');

// ---- C-1 HWPX ----
const ctrl = String.fromCharCode(1) + String.fromCharCode(8) + String.fromCharCode(0x1F);
assert.strictEqual(H.escXml('A' + ctrl + 'B<&>'), 'AB&lt;&amp;&gt;', '금지 제어문자 제거 + 이스케이프');
assert.strictEqual(H.escXml('줄\n바꿈\t탭'), '줄\n바꿈\t탭', '줄바꿈·탭은 남김');

const src = fs.readFileSync(path.join(root, 'js', 'report', 'summary-hwpx.js'), 'utf8');
assert.ok(!/\.replace\([^;]*,\s*'<hp:t>'\s*\+\s*escXml\(/.test(src), '사용자 글을 replace 문자열로 넘기지 않음');
// 함수 치환이면 $& 가 글자 그대로 남는다(문자열 치환이면 일치한 XML 조각으로 바뀜)
const para = '<hp:p><hp:run><hp:t>OLD</hp:t></hp:run></hp:p>';
const text = '건물 $& 와 $` 그리고 $\'';
const tXml = '<hp:t>' + H.escXml(text) + '</hp:t>';
assert.strictEqual(para.replace(/<hp:t>[^<]*<\/hp:t>/, function () { return tXml; }), '<hp:p><hp:run>' + tXml + '</hp:run></hp:p>');

const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
assert.ok(!app.includes(".replace('CAPTION', escapeXmlText(item.caption))"), '사진 캡션도 함수 치환');
assert.strictEqual((app.match(/\.replace\('CAPTION', \(\) => escapeXmlText\(item\.caption\)\)/g) || []).length, 2);

// ---- C-2 DXF ----
const ko = '가'.repeat(60); // 60자 × 7(\U+AC00) = 420 > 250
const e = D.encodeText(ko);
assert.ok(e.length <= 250, 'DXF 글자 250 이하');
const BS = String.fromCharCode(92);
assert.strictEqual(e, (BS + 'U+AC00').repeat(35), '한글 이스케이프가 중간에 잘리지 않음: ' + e.slice(-12));
assert.strictEqual(e.length, 35 * 7, '7자 단위로 35글자');
assert.strictEqual(D.encodeText('ABC가'), 'ABC' + String.fromCharCode(92) + 'U+AC00');
assert.strictEqual(D.encodeText('x'.repeat(300)).length, 250, '영문은 250자 그대로');

console.log('test-hwpx-dxf-text-escape: ok');
