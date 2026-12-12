#!/usr/bin/env node
'use strict';

/**
 * 2026-12-12 index.html의 비밀번호 칸(type="password")은 모두 <form> 안에 있어야 한다.
 * form 밖 비밀번호 칸이 하나라도 있으면 크롬이 화면의 form 밖 입력칸(비파괴 입력창 등)을 한 로그인 양식으로 묶어,
 * 자동 채운 비밀번호 + 「잔존수명 5년 (깊이…/피복…)」 같은 결과 글을 아이디로 「비밀번호를 저장하시겠습니까?」를 띄웠다
 * (계정 삭제 창의 deleteAccountPassword가 form 밖에 있었다).
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));

const lineOf = (i) => html.slice(0, i).split('\n').length;
const re = /<input\b[^>]*\btype\s*=\s*["']password["'][^>]*>/gi;
const outside = [];
let m;
let count = 0;
while ((m = re.exec(html))) {
    count++;
    const before = html.slice(0, m.index);
    const opens = (before.match(/<form\b/gi) || []).length;
    const closes = (before.match(/<\/form\s*>/gi) || []).length;
    if (opens <= closes) outside.push(`${lineOf(m.index)}행: ${m[0].slice(0, 90)}`);
}

assert.ok(count >= 3, 'index.html에서 비밀번호 칸을 찾지 못했다(검사 정규식 확인)');
assert.deepStrictEqual(outside, [], 'form 밖 비밀번호 칸:\n' + outside.join('\n'));
assert.ok(/<form id="formDeleteAccount"[^>]*onsubmit="return false;"/.test(html), '계정 삭제 비밀번호 form은 제출(페이지 이동)을 막아야 한다');
console.log(`ok — 비밀번호 칸 ${count}개 모두 <form> 안`);
