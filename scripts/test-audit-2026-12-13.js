'use strict';
/** 2026-12-13 점검 목록 4차 [B27~B34·T16~T18·I13~I15·U18~U21] — 고친 자리 확인 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

// ---- [B29] 시트 이름·문자열 색인 ----
const xl = require(path.join(root, 'js', 'core', 'survey-xlsx.js'));
const longName = 'a'.repeat(30) + "'b";
assert.ok(!/'$/.test(xl.sheetName(longName, new Set())), '31자 자른 뒤 끝 작은따옴표 없음');
const parts = xl.buildXlsxParts([{ name: 's', title: 't', header: ['toString', 'constructor'], rows: [[{ text: '__proto__' }, { text: 'hasOwnProperty' }]] }]);
const sst = parts['xl/sharedStrings.xml'];
['toString', 'constructor', '__proto__', 'hasOwnProperty'].forEach((w) => assert.ok(sst.includes('<t xml:space="preserve">' + w + '</t>'), w + ' 문자열 표에 들어감'));
assert.ok(!/function/.test(sst), '함수가 문자열 자리에 들어가지 않음');
const ex = read('app/14-extras.js');
assert.ok(/buildSurveyExcelSheetForFloor[\s\S]{0,900}sortDefectsByMarkNoForPhotos\(rawDefects\)/.test(ex), '전체층 엑셀 사진번호도 마킹 번호순');
assert.ok(/buildCombinedExteriorPhotoEntries\(bldgId, ordered\.exterior/.test(ex), '외부 면은 한 탭·사진번호 이어 매김');

// ---- [B33] 한글 가져오기 줄바꿈·부재 사전 ----
const hw = read('js/shared/hwpx-import.js');
const a = hw.indexOf('    function splitInspectionContent(');
const b = hw.indexOf('    function parseGrade3Row(');
const sb = { window: {} };
vm.createContext(sb);
vm.runInContext(hw.slice(a, b) + ';this.f = splitInspectionContent;', sb);
assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.f('철골 보 뿜칠 박락'))), { component: '철골 보', defectType: '뿜칠 박락', size: '' });
['계단', '난간', '창호', '파라펫', '옹벽', '거더', '두겁석', '배수로'].forEach((m) => assert.strictEqual(sb.f(m + ' 균열 0.3').component, m, m));
assert.deepStrictEqual(JSON.parse(JSON.stringify(sb.f('슬래브 균열 0.3/1.2'))), { component: '슬래브', defectType: '균열', size: '0.3/1.2' });
assert.ok(/localName === 'lineBreak'/.test(hw) && /\.join\(' '\)/.test(hw), '문단·줄바꿈은 빈칸으로');

// ---- [B34] HWP 인라인 제어문자 ----
const hwp = require(path.join(root, 'js', 'report', 'hwp-read.js'));
function rec(tag, level, data) {
    const h = Buffer.alloc(4);
    h.writeUInt32LE(((tag & 0x3ff) | ((level & 0x3ff) << 10) | (data.length << 20)) >>> 0);
    return Buffer.concat([h, data]);
}
const u16s = (arr) => { const bf = Buffer.alloc(arr.length * 2); arr.forEach((c, i) => bf.writeUInt16LE(c, i * 2)); return bf; };
const chars = (s) => Array.from(s).map((c) => c.charCodeAt(0));
const tbl = Buffer.alloc(8); tbl.writeUInt16LE(1, 4); tbl.writeUInt16LE(1, 6);
const lh = Buffer.alloc(16);
const text = u16s([].concat(chars('슬래브'), [0x1e], chars('균열'), [0x1f], chars('0.2'), [0x18], chars('0.3mm'), [0x0d]));
const sec = Buffer.concat([rec(77, 1, tbl), rec(72, 1, lh), rec(67, 2, text)]);
const t = hwp.tablesFromSection(new Uint8Array(sec));
assert.strictEqual(t[0].cells[0].lines[0], '슬래브 균열 0.2-0.3mm');
// 길이 칸이 잘린 손상 파일: 멈추고 예외 없음
const broken = Buffer.alloc(4); broken.writeUInt32LE((67 | (0xfff << 20)) >>> 0);
assert.doesNotThrow(() => hwp.tablesFromSection(new Uint8Array(broken)));

// ---- [I13]·[T16] 앱 업데이트 ----
const mu = require(path.join(root, 'js', 'core', 'mobile-app-update.js'));
const upper = 'A'.repeat(64);
const man = mu.parseManifest(JSON.stringify({ versionCode: 2, apkUrl: 'https://x/a.apk', sha256: ' ' + upper + ' ' }));
assert.strictEqual(man.sha256, 'a'.repeat(64), '대문자·빈칸 정리');
assert.strictEqual(mu.installArgs(man).sha256, 'a'.repeat(64));
const badMan = mu.parseManifest(JSON.stringify({ versionCode: 2, apkUrl: 'https://x/a.apk', sha256: 'zz' }));
assert.strictEqual(mu.installArgs(badMan).sha256, 'zz', '틀린 값은 그대로 넘겨 앱이 거부');
const mus = read('js/core/mobile-app-update.js');
assert.ok(/설정 화면을 열까요\?', '설정 열기'\)/.test(mus), '설정 질문은 「설정 열기」 단추');
assert.ok(!/' 이 있습니다\.'/.test(mus), '「1.0.18 이」 띄어쓰기');
assert.ok(/MISSING_SHA256/.test(read('android/app/src/main/java/kr/buildingsafety/inspection/AppUpdatePlugin.java')), '검증값 없으면 앱이 거부');

// ---- [T17] 조사 띄어쓰기 ----
assert.ok(!/누르면 x 로 전환|Del 로 개체|checkDataHealth\(\) 를/.test(read('app.js') + read('js/shared/drawing-editor.js')));

// ---- [T18] offline.html ----
const off = read('offline.html');
assert.ok(!/location\.hostname==='localhost'\)\?/.test(off), 'localhost 만으로 바깥 주소로 보내지 않음');
assert.ok(/isNativePlatform/.test(off) && /'\.\/'/.test(off));

// ---- [I14] 보조 화면도 외부 라이브러리 묶기 ----
const bundle = require(path.join(root, 'scripts', 'bundle-cdn-assets.js'));
const urls = bundle.listCdnUrls(bundle.readAllHtml(root));
assert.ok(urls.some((u) => /pdf\.js\/3\.11\.174\/pdf\.min\.js$/.test(u)) && urls.some((u) => /jszip/.test(u)), '보조 화면 라이브러리 포함');

// ---- [I15]·[U19] 구조도 화면 ----
const sp = read('js/struct-plan-page.js');
assert.ok(/releasePrevious\(\);\s*\n\s*st\.fileName = file\.name;/.test(sp) && /old\.destroy\(\)/.test(sp), '새 파일 전에 앞 PDF 문서 해제');
assert.ok(/addEventListener\('touchmove'/.test(sp) && /zoomAt\(d \/ pinch\.d/.test(sp), '두 손가락 확대');
['struct-plan.html', 'report-summary.html'].forEach((p) => assert.ok(read(p).includes('js/shared/back-to-app.js'), p + ' 돌아가기 단추'));

// ---- [U18] 의심 층 배너 ----
assert.ok(/showDataHealthBanner\(bldg, bad(, ndtDupFloors)?\)/.test(read('app.js'))); // [U31] 비파괴 중복 층도 같이

// ---- [U20] 입력 팝업 ----
global.window = undefined;
const tp = read('js/shared/typing-popup.js');
assert.ok(/bsa-typing-clear/.test(tp) && /bsa-typing-recent/.test(tp));
const tsb = { state: { currentBuildingId: 'b', currentFloor: '1F', defects: { b_1F: [{ location: 'A' }, { location: 'B' }, { location: 'A' }, { location: '' }, { location: 'C' }] } } };
tsb.window = tsb;
vm.createContext(tsb);
vm.runInContext(tp.replace(/\(typeof window !== 'undefined' \? window : this\)/, '(window)'), tsb);
assert.deepStrictEqual(Array.from(tsb.BsaTypingPopup.recentFloorLocations('B', 5)), ['C', 'A'], '최근 것부터·겹침·지금 값 제외');

// ---- [U21] 미니 로그인 ----
const gp = read('js/shared/gemini-proxy.js');
assert.ok(/비밀번호 보기/.test(gp) && (gp.match(/key === 'Escape'/g) || []).length >= 2, '비밀번호 보기·Esc 닫기');

// ---- [B28] 로그인한 앱의 Firestore ----
assert.ok(/firestoreFor: firestoreFor/.test(gp));
assert.ok(!/fb\(\)\.firestore\(\)\.collection/.test(read('js/report/repair-phrases.js')), '기본 앱 Firestore 직접 쓰지 않음');

console.log('test-audit-2026-12-13: ok');
