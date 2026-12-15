'use strict';
// 결함 입력창 자동완성 — 검색 규칙(앞부분 → 중간 → 초성)과 연결 확인
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const api = require(path.join(root, 'js/shared/defect-autocomplete.js'));

const types = ['상태양호', '경사균열', '망상균열', '수직균열', '수평균열', '누수', '철근노출', '백태'];
const v = (list) => list.map((x) => x.value);
assert.deepStrictEqual(v(api.suggest(types, '균열')), ['경사균열', '망상균열', '수직균열', '수평균열']);
assert.deepStrictEqual(v(api.suggest(types, '수')), ['수직균열', '수평균열', '누수']); // 앞부분 일치 → 중간 일치
assert.deepStrictEqual(v(api.suggest(types, 'ㄱㅅㄱㅇ')), ['경사균열']);   // 초성
assert.deepStrictEqual(v(api.suggest(types, 'ㅂㅌ')), ['백태']);
assert.deepStrictEqual(api.suggest(types, ''), []);
assert.deepStrictEqual(api.suggest(types, '없는말'), []);
assert.deepStrictEqual(api.suggest(types, '누수'), []);               // 똑같은 항목 하나뿐이면 안 띄움
assert.deepStrictEqual(v(api.suggest(['실외기 설치', '조경 설치'], '실외기설치')), []); // 띄어쓰기 무시 + 똑같음
assert.deepStrictEqual(v(api.suggest(['실외기 설치', '조경 설치'], '설')), ['실외기 설치', '조경 설치']);
assert.strictEqual(api.suggest(Array.from({ length: 30 }, (_, i) => '균열' + i), '균열').length, api.MAX_ITEMS);
// 객체 항목(값·표시 글자가 다른 경우: 기타 → 기타 부재)
assert.deepStrictEqual(api.suggest([{ value: '기타', label: '기타 부재' }], '기타 부'), [{ value: '기타', label: '기타 부재' }]);

// 연결: 세 입력칸 + select, 스크립트는 app.js 앞에 로드
assert.deepStrictEqual(api.FIELDS.map((f) => f.inputId), ['defectComponentInput', 'defectTypeInput', 'defectCauseInput']);
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
api.FIELDS.forEach((f) => {
    assert.ok(html.includes('id="' + f.inputId + '"'), f.inputId);
    assert.ok(html.includes('id="' + f.selectId + '"'), f.selectId);
});
assert.ok(html.includes('js/shared/defect-autocomplete.js?v='));
assert.ok(html.indexOf('js/shared/defect-autocomplete.js') < html.indexOf('src="app.js'));
assert.ok(fs.readFileSync(path.join(root, 'styles.css'), 'utf8').includes('.bsa-ac-list'));
assert.ok(fs.readFileSync(path.join(root, 'app/07-defect-component.js'), 'utf8').includes("customOpt.dataset.typed = '1'"));
assert.ok(fs.readFileSync(path.join(root, 'js/shared/defect-autocomplete.js'), 'utf8').includes('o.dataset.typed'));
assert.ok(fs.readFileSync(path.join(root, 'js/shared/defect-autocomplete.js'), 'utf8').includes('defectTypedPresetMode'));
const tp = fs.readFileSync(path.join(root, 'js/shared/typing-popup.js'), 'utf8');
assert.ok(tp.includes('bsa-typing-suggest') && tp.includes('itemsForInput'));
assert.strictEqual(typeof api.itemsForInput, 'function');
assert.ok(tp.includes(":not(.bsa-typing-suggest)")); // 최근 위치 칩이 자동완성 칸에 섞이지 않게
assert.ok(/defectLocation: \{[^}]*floorSuggest: true/.test(tp) && !/defectLocation: \{[^}]*recentLocations/.test(tp)); // 상세 위치: 최근 위치 대신 층 범위 제안
assert.ok(tp.includes('function floorSuggestions'));
assert.ok(tp.includes('function aroundCurrentFloor'));
assert.ok(fs.readFileSync(path.join(root, 'app/07-defect-component.js'), 'utf8').includes('memberOn && !installMemberP'));
console.log('test-defect-autocomplete: ok');
