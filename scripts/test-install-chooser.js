'use strict';
// 비구조체 「설치」 칩 + 설치물 선택 창(추가 가능) — 모듈 규칙과 연결 확인
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const api = require(path.join(root, 'js/shared/install-chooser.js'));
const good = require(path.join(root, 'js/core/good-type.js'));

assert.strictEqual(api.toLabel('실외기'), '실외기 설치');
assert.strictEqual(api.toLabel('옥상조경 설치'), '옥상조경 설치');
assert.strictEqual(api.toLabel(''), '');
assert.strictEqual(api.itemOf('실외기 설치'), '실외기');
assert.strictEqual(api.itemOf('설치'), '');
assert.ok(api.isInstallLabel('물탱크 설치'));
assert.ok(!api.isInstallLabel('균열'));

// 목록: 기본 + 회사 추가, 중복·숨김 제외, 이름 끝 「설치」는 떼고 저장
const st = { customDefectTypes: {}, hiddenDefectTypes: {} };
assert.deepStrictEqual(api.listItems(st).slice(0, 3), ['실외기', '조경', '옥상조경']);
assert.strictEqual(api.addItem(st, '안테나 설치'), '안테나');
assert.strictEqual(api.addItem(st, '안테나'), '안테나');
assert.strictEqual(api.addItem(st, '실외기'), '실외기'); // 기본에 있으면 새로 저장하지 않음
assert.deepStrictEqual(st.customDefectTypes['설치물'], ['안테나']);
assert.ok(api.listItems(st).includes('안테나'));
st.hiddenDefectTypes['설치물'] = ['조경'];
assert.ok(!api.listItems(st).includes('조경'));
assert.strictEqual(api.addItem(st, ''), '');

// 설치는 결함(양호 아님) → 핀 색 규칙(1·2종 빨강, 3종 기존 빨강·신규 파랑)이 그대로 적용된다
['설치', '실외기 설치', '안테나 설치'].forEach((t) => assert.strictEqual(good.isGoodDefectText(t), false, t));
assert.strictEqual(api.CAUSE, '추가하중');

// 연결: 비구조체 칩 목록에 「설치」, 스크립트는 app.js 앞에 로드
const part = fs.readFileSync(path.join(root, 'app/07-defect-component.js'), 'utf8');
assert.ok(part.includes("installOn && value === installApi.CHIP"));
assert.ok(part.includes("currentCategory === '비구조체' && !jointMode"));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert.ok(html.includes('js/shared/install-chooser.js?v='));
assert.ok(html.indexOf('js/shared/install-chooser.js') < html.indexOf('src="app.js'));
console.log('test-install-chooser: ok');
