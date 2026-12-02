'use strict';
// 2026-12-03 보안 진단 C-2 — DXF 짝 읽기를 줄 배열 없이(앞에서부터) 바꿈. 결과는 예전 split 방식과 같아야 한다.
const assert = require('assert');
const R = require('../js/core/dxf-read.js');

// 예전 구현(비교 기준)
function oldReadPairs(text) {
    const lines = String(text || '').split(/\r\n|\r|\n/);
    const pairs = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
        const codeStr = lines[i].trim();
        if (codeStr === '' && i + 2 >= lines.length) break;
        const code = parseInt(codeStr, 10);
        if (!isFinite(code)) { i -= 1; continue; }
        let v = lines[i + 1];
        v = (code >= 1 && code <= 9) || code === 100 || code === 102 || code === 999 ? v.replace(/\s+$/, '') : v.trim();
        pairs.push([code, v]);
    }
    return pairs;
}

const same = (t, why) => assert.deepStrictEqual(R.readPairs(t), oldReadPairs(t), why + ': ' + JSON.stringify(t).slice(0, 80));

same('', '빈 글');
same('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n', 'LF');
same('0\r\nSECTION\r\n2\r\nENTITIES\r\n0\r\nEOF\r\n', 'CRLF');
same('0\rSECTION\r2\rENTITIES\r0\rEOF', 'CR만');
same('0\nSECTION\n\n', '끝 빈 줄');
same('  0\nLINE\n  1\n  글자 앞 공백  \n 10\n1.5\n', '글자 값 앞 공백 유지');
same('x\n0\nLINE\n8\n0\n', '한 줄 밀림');
same('0\nLINE\nabc\n8\nL1\n', '중간 깨진 코드');
same('0\r\nA\n1\rB\r\n', '섞인 줄바꿈');
same('0', '한 줄');
same('0\n', '줄바꿈 하나');
same('\n\n\n', '빈 줄만');

// 무작위 비교
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const parts = ['0', '1', '10', ' 20 ', 'LINE', 'x', '', '  텍스트 ', '999', '3.25'];
const brs = ['\n', '\r\n', '\r'];
for (let n = 0; n < 2000; n++) {
    let t = '';
    const k = Math.floor(rnd() * 14);
    for (let i = 0; i < k; i++) t += parts[Math.floor(rnd() * parts.length)] + (rnd() < 0.9 ? brs[Math.floor(rnd() * brs.length)] : '');
    same(t, '무작위 ' + n);
}

// 큰 파일: 줄 수가 많아도 빨리(예전처럼 \r 찾기를 매 줄 끝까지 다시 하지 않음)
const big = '0\nLINE\n8\nL\n10\n1.0\n20\n2.0\n'.repeat(200000);
const t0 = Date.now();
const p = R.readPairs(big);
assert.strictEqual(p.length, 800000);
assert.ok(Date.now() - t0 < 5000, '큰 DXF 읽기 ' + (Date.now() - t0) + 'ms');

// 해치 곡선 점 상한
const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'core', 'dxf-read.js'), 'utf8');
assert.ok(/Math\.max\(8, Math\.min\(2000, ctrl\.length \* 8\)\)/.test(src), '해치 곡선 점 2000개 상한');

console.log('test-dxf-read-pairs-stream: ok');
