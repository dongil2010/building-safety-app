#!/usr/bin/env node
'use strict';
/**
 * 2026-12-03 Cloudflare 대시보드 「Quick edit」에 붙여 넣을 한 파일짜리 Worker를 모듈 파일에서 만든다.
 * 예전엔 손으로 복사해 두어 ocr-proxy.js 의 재시도·토큰 검사가 빠진 채 어긋나 있었다(보안 진단 E).
 *   node scripts/build-worker-single-file.js          → 다시 만듦
 *   node scripts/build-worker-single-file.js --check  → 어긋났으면 실패(npm test)
 */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'cloudflare-worker');
const OUT = path.join(dir, 'ocr-proxy-dashboard-single-file.js');
const MODULES = ['storage-url-allowlist.js', 'firebase-id-token.js'];

function stripModule(src) {
    return src.replace(/\r\n/g, '\n')
        .split('\n')
        .filter((line) => !/^import\s.+from\s+'\.\/[^']+';\s*$/.test(line))
        .map((line) => line.replace(/^export (const|function|async function|let) /, '$1 '))
        .join('\n');
}

function build() {
    const head = [
        '// ⚠ 자동 생성 파일 — 고치지 말 것. 원본: cloudflare-worker/ocr-proxy.js + ' + MODULES.join(' + '),
        '// 다시 만들기: node scripts/build-worker-single-file.js',
        '// Cloudflare 대시보드 Quick edit 에 이 파일 내용을 그대로 붙여 넣는다(wrangler 배포면 ocr-proxy.js 사용).',
        ''
    ].join('\n');
    const parts = MODULES.map((f) => '// ---- ' + f + ' ----\n' + stripModule(fs.readFileSync(path.join(dir, f), 'utf8')));
    // export default 는 stripModule 이 건드리지 않는다(Worker 진입점)
    const main = stripModule(fs.readFileSync(path.join(dir, 'ocr-proxy.js'), 'utf8'));
    return head + parts.join('\n') + '\n// ---- ocr-proxy.js ----\n' + main;
}

const out = build();
if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
    if (cur !== out) {
        console.error('ocr-proxy-dashboard-single-file.js 가 원본과 다릅니다 — node scripts/build-worker-single-file.js');
        process.exit(1);
    }
    console.log('build-worker-single-file: ok');
} else {
    fs.writeFileSync(OUT, out);
    console.log('wrote', path.relative(process.cwd(), OUT));
}
