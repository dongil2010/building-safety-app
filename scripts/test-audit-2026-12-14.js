'use strict';
/** 2026-12-14 점검 목록 5차 [B56~B62·T29~T31·I25~I27·U33~U35] — 고친 자리 확인 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

// ---- [B56] 전차 사진 지움 기록 ----
const sm = require(path.join(root, 'js', 'core', 'sync-merge.js'));
{
    const server = { id: 'd1', no: 'NO.01', updatedAt: 100, prevRoundPhotoIds: ['d1_prev_a', 'd1_prev_b'] };
    const local = { id: 'd1', no: 'NO.01', updatedAt: 200, prevRoundPhotoIds: ['d1_prev_a'], prevPhotoState: { d1_prev_b: 200 } };
    const m = sm.mergeDefectRecord(server, local, {});
    assert.deepStrictEqual(m.prevRoundPhotoIds, ['d1_prev_a'], '지운 전차 사진은 서버 목록에 있어도 안 살아남');
    assert.strictEqual(m.prevPhotoState.d1_prev_b, 200);
    // 지운 뒤 다시 넣음(-시각이 더 나중)
    const back = sm.mergeDefectRecord(
        { id: 'd1', updatedAt: 100, prevRoundPhotoIds: ['d1_prev_a'], prevPhotoState: { d1_prev_b: 200 } },
        { id: 'd1', updatedAt: 300, prevRoundPhotoIds: ['d1_prev_a', 'd1_prev_b'], prevPhotoState: { d1_prev_b: -300 } }, {});
    assert.deepStrictEqual(back.prevRoundPhotoIds, ['d1_prev_a', 'd1_prev_b'], '다시 넣은 사진은 남음');
    // 기록이 없으면 예전처럼 합집합
    const legacy = sm.mergeDefectRecord({ id: 'd1', updatedAt: 1, prevRoundPhotoIds: ['x'] }, { id: 'd1', updatedAt: 2, prevRoundPhotoIds: ['y'] }, {});
    assert.deepStrictEqual(legacy.prevRoundPhotoIds.slice().sort(), ['x', 'y']);
}
const cam = read('app/09-settings-input-camera.js');
assert.ok(/function recordDefectPrevPhotoState\(/.test(cam) && /recordDefectPrevPhotoState\(defect, before && before\.prev/.test(cam), '수정 창 저장 때 전차 지움 기록');

// ---- [B57] 미리보기·인쇄 중복 ----
const html = read('index.html');
['btnPreviewReport', 'btnOpenReportPreview', 'btnPrintReport', 'btnModalPrint'].forEach((id) => {
    const m = html.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>'));
    assert.ok(m && !/onclick=/.test(m[0]), id + ': HTML onclick 없음(JS 한 곳만)');
});
const rx = read('app/13-report-export.js');
assert.ok(/locked\.__bsaInner = inner;\s*window\.openReportPreviewModalFunc = locked;/.test(rx), '미리보기 실행 중 잠금');
assert.ok(/const ok = await window\.openReportPreviewModalFunc\(\);\s*if \(ok === true\) setTimeout\(\(\) => window\.print\(\)/.test(rx), '인쇄는 다 만든 뒤에만');
assert.ok(!/setTimeout\(\(\) => window\.print\(\), 300\)/.test(rx + html), '300ms 조기 인쇄 없음');

// ---- [B58] 안드로이드 옛 net-cache ----
const java = read('android/app/src/main/java/kr/buildingsafety/inspection/OfflineAwareWebViewClient.java');
assert.ok(/static boolean preferBundledCopy\(/.test(java) && /lastUpdateTime/.test(java), 'APK 업데이트·?v= 불일치면 내장본 먼저');

// ---- [B59] 수동 하위번호가 있는 본번호로 옮기기 ----
const sub = require(path.join(root, 'js', 'shared', 'defect-sub-no.js'));
{
    const s1 = { id: 'a', no: 'NO.74-1', noManual: true };
    const s2 = { id: 'b', no: 'NO.74-2', noManual: true };
    const solo = { id: 'c', no: 'NO.10' };
    const g1 = { id: 'g1', no: 'NO.20', groupId: 'G', groupNo: 'NO.20' };
    const g2 = { id: 'g2', no: 'NO.20', groupId: 'G', groupNo: 'NO.20' };
    const pool = [s1, s2, solo, g1, g2];
    assert.strictEqual(sub.planRenumber(pool, solo, '74').ok, false, '단독 → 74 막힘');
    assert.strictEqual(sub.planRenumber(pool, g1, '74').ok, false, '묶음 → 74 막힘');
    assert.strictEqual(sub.planRenumber(pool, solo, '74-3').ok, true, '하위번호로는 됨');
    assert.strictEqual(sub.planRenumber(pool, solo, '75').ok, true);
}

// ---- [I26] 오프라인 번호 충돌: 수동 하위번호 본번호 ----
const nc = require(path.join(root, 'js', 'core', 'no-conflict.js'));
{
    const floor = [
        { id: 's1', no: 'NO.03-1', noManual: true },
        { id: 's2', no: 'NO.03-2', noManual: true },
        { id: 'new', no: 'NO.03' }
    ];
    const ch = nc.resolveDefectNoConflicts(floor, [], new Set(['s1', 's2']), 1000);
    assert.strictEqual(floor[2].no, 'NO.04', '오프라인 NO.03 → 다음 번호');
    assert.strictEqual(ch.length, 1);
    // 표시 없는 옛 꼬리는 예전처럼 무시
    const legacy = [{ id: 'p', no: 'NO.05' }, { id: 't', no: 'NO.05-1' }];
    assert.strictEqual(nc.resolveDefectNoConflicts(legacy, [], new Set(['p', 't']), 1).length, 0);
}

// ---- [B60] 통계 탭 탄산화 다시 계산 ----
{
    global.window = {
        refreshCarbItemResults: (item) => (item.category === '탄산화' ? Object.assign({}, item, { carbRemainingLifeYears: 77 }) : item),
        state: { buildings: [{ id: 'B' }] }
    };
    delete require.cache[require.resolve(path.join(root, 'js', 'tabs', 'stats.js'))];
    const st = require(path.join(root, 'js', 'tabs', 'stats.js'));
    let seen = null;
    const orig = global.window.refreshCarbItemResults;
    global.window.refreshCarbItemResults = (item, b) => { seen = b; return orig(item); };
    st.buildNdtStatsPayload({ B_1F: [{ category: '탄산화', carbDepth: 5, carbCover: 30, carbRemainingLifeYears: 1 }] }, { buildingId: 'B', floorCodes: ['1F'] });
    assert.ok(seen && seen.id === 'B', '탄산화 다시 계산(그 건물 준공일)');
    delete global.window;
}
const stSrc = read('js/tabs/stats.js');
// ---- [I27] 건물 없을 때 비우기 ----
assert.ok(/function clearDefectStatsPanels\(/.test(stSrc) && /\['tilt', '외벽 기울기'\]/.test(stSrc), '건물 없으면 카드·표·기울기 패널 비움');
// ---- [U34] 평가단위 이름 복사 ----
assert.ok(/fl\.unitName \? fl\.unitName \+ \(fl\.label \? ' \(' \+ fl\.label \+ '\)'/.test(stSrc), '표 복사에 평가단위명');

// ---- [B61] 테마 복원 ----
assert.ok(/localStorage\.getItem\('building_theme'\)/.test(rx) && /현재: ' \+ \(dark \? '다크 톤' : '화이트 톤'\)/.test(rx), '테마 복원·툴팁');

// ---- [B62]·[U35] 사진 중계 ----
const pc = read('photo-capture.html');
assert.ok(/if \(!connected \|\| pending\.size > 0\) connect\(\)\.then\(retryAll\)/.test(pc), '연결 전에도 주기 재연결');
assert.ok(/id="btnReconnect"/.test(pc) && /btnReconnect\.hidden = false/.test(pc), '다시 연결 버튼');
assert.ok(/canvas\.width = 0;\s*canvas\.height = 0;/.test(pc), '캔버스 해제');
assert.ok(/id="albumInput"[^>]*multiple/.test(pc) && /id="btnAlbum"/.test(pc), '앨범에서 선택');

// ---- [T29]·[T31] 문구 ----
assert.ok(!/'플렌지'/.test(rx), '한글 내화피복 표 플랜지');
assert.ok(!/`hwpx 파일을 생성/.test(rx), '한글(HWPX) 표기');

// ---- [T30] AI 순수 의견 파싱 ----
const ai = require(path.join(root, 'js', 'report', 'summary-ai.js'));
assert.throws(() => ai.parsePureOpinion('{"opinion": "- 균열'), /AI 답을 읽지 못했습니다/);
assert.throws(() => ai.parsePureOpinion('{"opinion": "- 상태등급 B\\n- 종합 평가: C등급"}'), /등급 판정만/);
assert.strictEqual(ai.parsePureOpinion('{"opinion": "균열은 건조수축으로 판단됨."}'), '- 균열은 건조수축으로 판단됨.');

// ---- [I25] photoRelay 목록 조회 차단 ----
const rules = read('firestore.rules');
const relay = rules.slice(rules.indexOf('match /photoRelay/{sessionId}'));
assert.ok(/^\s*allow get, create: if request\.auth != null;/m.test(relay.split('match /photos/')[0]), '세션 문서는 get만');

// ---- [U33] 체크 목록 전체 선택/해제 ----
const dlg = read('js/shared/app-dialog.js');
assert.ok(/data-bsa-many-toggle/.test(dlg) && /' 선택됨'/.test(dlg), '전체 선택/해제 + 선택 수');

console.log('test-audit-2026-12-14: ok');
