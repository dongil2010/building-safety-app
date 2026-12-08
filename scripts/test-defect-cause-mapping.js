#!/usr/bin/env node
'use strict';

/**
 * 2026-09-28 결함 종류 → 발생 원인 매핑(과거 보고서 14건 집계 기준) 회귀 테스트
 *  1) 모든 분류·부재·결함 종류 조합에 원인이 1개 이상, 목록 안 중복 없음
 *  2) 부재·종류별 자동 체크(맨 위) 원인이 집계 결과와 같음
 *  3) 계정 순서에 기본 원인이 하나도 없으면 무시(직접 추가 원인만 맨 위로 가던 문제)
 *  4) '앱 기본 세팅으로' 는 순서를 비워 둠(기본 목록을 복사해 얼려 두지 않음)
 *  5) 원인 문자열 파싱: 목록에 있는 가운뎃점·빗금 이름은 한 개로 유지
 *  6) 부재 명칭을 바꿔도 직접 고른 원인은 유지, 자동 원인만 새 부재 기준으로 다시 체크
 *  7) 비구조체 '중량물'(중량물 적치·중량물 설치) — 목록·키워드·원인·예전 계정 저장 순서에서도 보임
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const q = require(path.join(__dirname, '..', 'js', 'shared', 'defect-quick-presets.js'));

function blockFrom(startIdx, bodyIdx) {
    let i = bodyIdx != null ? bodyIdx : src.indexOf('{', startIdx);
    let depth = 0;
    for (; i < src.length; i++) {
        const ch = src[i];
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return src.slice(startIdx, i + 1);
        }
    }
    throw new Error('unterminated block');
}

function extractFunction(name) {
    const re = new RegExp('\\n\\s*(async\\s+)?function ' + name + '\\s*\\(');
    const m = re.exec(src);
    assert.ok(m, 'missing function ' + name);
    const body = src.indexOf(') {', m.index) + 2;
    return blockFrom(m.index + 1, body);
}

function extractConst(name) {
    const re = new RegExp('\\n\\s*const ' + name + ' = ([\\[{])');
    const m = re.exec(src);
    assert.ok(m, 'missing const ' + name);
    const at = m.index + 1;
    const openIdx = src.indexOf(m[1], at + ('const ' + name).length);
    const close = m[1] === '[' ? ']' : '}';
    let depth = 0;
    for (let i = openIdx; i < src.length; i++) {
        const ch = src[i];
        if (ch === m[1]) depth++;
        else if (ch === close) {
            depth--;
            if (depth === 0) return src.slice(at, i + 1) + ';';
        }
    }
    throw new Error('unterminated const ' + name);
}

const PRESET_CONSTS = ['DEFECT_JOINT_LEFT', 'DEFECT_JOINT_RIGHT', 'DEFECT_JOINT_COMPONENT_PRESET', 'DEFECT_COMPONENT_PRESET',
    'STEEL_MEMBER_DEFECTS', 'DECK_SLAB_DEFECTS', 'WALL_CRACK_KINDS', 'COLUMN_CRACK_KINDS', 'BEAM_CRACK_KINDS',
    'RC_COMMON_OTHER_DEFECTS', 'RC_WALL_DEFECTS', 'RC_COLUMN_DEFECTS', 'RC_BEAM_DEFECTS', 'RC_SLAB_DEFECTS', 'JOINT_DEFECTS',
    'MASONRY_WALL_DEFECTS', 'PARTITION_WALL_DEFECTS', 'ALC_WALL_DEFECTS', 'WINDOW_DEFECTS', 'DOOR_DEFECTS', 'SHUTTER_DEFECTS',
    'ROOF_PANEL_DEFECTS', 'PANEL_DEFECTS', 'RAILING_DEFECTS', 'NONSTRUCT_WALL_JOINT_DEFECTS', 'HEAVY_LOAD_DEFECTS', 'EXT_TILE_DEFECTS',
    'EXT_STONE_DEFECTS', 'EXT_PAINT_DEFECTS', 'METAL_PANEL_FINISH_DEFECTS', 'INT_TILE_DEFECTS', 'INTERIOR_FINISH_DEFECTS',
    'INT_PAINT_DEFECTS', 'CEILING_FINISH_DEFECTS', 'FLOOR_TILE_DEFECTS', 'FLOOR_FINISH_DEFECTS',
    'COMPANY_TILE_DEFECTS', 'SPRAY_FINISH_DEFECTS', 'COMPANY_FINISH_DEFECTS', 'NONSTRUCT_SITE_DEFECTS', 'componentDefectPreset',
    'categoryDefectPreset', 'DEFECT_TYPE_ALLOW'];

function buildEnv() {
    const a = src.indexOf('// @@DEFECT_CAUSE_MAP_START');
    const b = src.indexOf('// @@DEFECT_CAUSE_MAP_END');
    assert.ok(a >= 0 && b > a, 'missing cause map markers');
    const kn = src.indexOf('    let _knownDefaultCauseSet');
    assert.ok(kn > b, 'missing known cause set');
    let code = 'const window = env.window; const document = env.document;\nlet _defectTypeAllowSet = null;\n';
    code += PRESET_CONSTS.map(extractConst).join('\n') + '\n';
    code += src.slice(a, b) + '\n';
    code += src.slice(kn, src.indexOf('function isKnownCauseLabel', kn)) + '\n' + extractFunction('isKnownCauseLabel') + '\n';
    ['normalizeComponentKey', 'isRcStructuralCrackKind', 'parseDefectTypeList', 'getDefectTypePresetFor', 'getDefectTypePresetForRaw', 'getCauseKey',
        'getCauseDisplayGroups', 'parseCauseList', 'getCurrentDefectCauseContext', 'seedCauseSettingsFromLegacyKey', 'settingsComponentName', 'findOwnedSettingsBucket', 'causeTreeContext', 'causeTreeBucketKey', 'findOwnedCauseBucket', 'causeSettingsTypeName', 'causeSettingsBucket', 'getCauseOptionsForKey',
        'getDefaultFirstCauseFor', 'resetOptionManagerCurrent', 'refreshDefectTypeAfterComponentChange',
        'applyCauseAutoPickForType', 'applySavedOptionOrder'].forEach((f) => { code += extractFunction(f) + '\n'; });
    code += 'return { DEFECT_COMPONENT_PRESET, DEFECT_JOINT_COMPONENT_PRESET, defectCausePreset, getDefectTypePresetFor, getCauseDisplayGroups, ' +
        'getDefaultCausePresetList, getAllDefaultCausesForKey, getEffectiveCauseOrder, parseCauseList, ' +
        'getCauseOptionsForKey, getDefaultFirstCauseFor, resetOptionManagerCurrent, refreshDefectTypeAfterComponentChange, ' +
        'getCauseMemberGroup, applySavedOptionOrder, categoryDefectPreset };';
    const env = { window: { state: {}, showToast: () => {}, appConfirm: async () => true }, document: null, fields: {} };
    const stubNames = ['getDefectComboValue', 'ensureOptionOrderEntry', 'getOptionManagerContext',
        'confirm', 'saveStateToLocalStorage', 'scheduleSyncUserDefectPinPresets', 'populateDefectComponentDropdown',
        'updateDefectTypeDropdown', 'updateDefectCauseDropdown', 'renderOptionManagerList', 'getSelectedCausesFromUi',
        'hasActionableDefectType', 'isDefectBulkEditMode', 'joinCauseList', 'getDefectQuickPresetsApi',
        'getDefectFavoriteList'];
    const stubs = {};
    stubNames.forEach((n) => { stubs[n] = (...args) => env.stubs[n](...args); });
    const header = stubNames.map((n) => 'const ' + n + ' = stubs.' + n + ';').join('\n') +
        '\nlet _lastSyncedUserDefectPinJson = "";\n';
    env.document = {
        getElementById: (id) => (Object.prototype.hasOwnProperty.call(env.fields, id) ? { id, value: env.fields[id] } : null)
    };
    const api = new Function('env', 'stubs', header + code)(env, stubs);
    env.stubs = {
        getDefectComboValue: (sel, inp) => (sel && sel.value) || (inp && inp.value) || '',
        ensureOptionOrderEntry: (field, key) => {
            const st = env.window.state;
            if (!st[field]) st[field] = {};
            if (!Array.isArray(st[field][key])) st[field][key] = [];
            return st[field][key];
        },
        getOptionManagerContext: () => env.ctx,
        confirm: () => true,
        saveStateToLocalStorage: () => {},
        scheduleSyncUserDefectPinPresets: () => {},
        populateDefectComponentDropdown: () => {},
        updateDefectTypeDropdown: () => {},
        updateDefectCauseDropdown: (type, joined) => { env.lastCause = { type, joined: joined == null ? null : joined }; },
        renderOptionManagerList: () => {},
        getSelectedCausesFromUi: () => env.selected.slice(),
        hasActionableDefectType: (t) => !!t && t !== '상태양호',
        isDefectBulkEditMode: () => !!env.bulk,
        joinCauseList: (list) => list.join(', '),
        getDefectQuickPresetsApi: () => q,
        getDefectFavoriteList: () => []
    };
    return { api, env };
}

const { api, env } = buildEnv();

function setContext(category, component, type) {
    env.fields = { defectCategory: category, defectComponent: component || '', defectComponentInput: '', defectType: type || '', defectTypeInput: '' };
}

function firstFor(category, component, type) {
    setContext(category, component, type);
    return api.getDefaultFirstCauseFor(type);
}

// ---------- 1) 모든 조합에 원인 ----------
function testEveryTypeHasCause() {
    let n = 0;
    ['구조체', '비구조체', '마감재'].forEach((cat) => {
        // 접합부 이름은 부재 칩 목록에서 빠졌지만(접합부 단추로만 입력) 결함·원인은 계속 나와야 함
        const joints = cat === '구조체' ? api.DEFECT_JOINT_COMPONENT_PRESET : [];
        const comps = api.DEFECT_COMPONENT_PRESET[cat].concat(joints, ['']);
        comps.forEach((comp) => {
            const compArg = comp === '기타' ? '' : comp;
            (api.getDefectTypePresetFor(cat, comp) || []).forEach((t) => {
                if (t === '상태양호') return;
                api.getCauseDisplayGroups(t).forEach((g) => {
                    const list = api.getDefaultCausePresetList(g.key, g.types, cat, compArg);
                    assert.ok(list.length >= 1, `no cause: ${cat}/${comp}/${t}`);
                    assert.strictEqual(new Set(list).size, list.length, `duplicate cause: ${cat}/${comp}/${t}`);
                    if (g.key !== '기타') {
                        assert.ok(list.some((c) => c !== '기타'), `only 기타: ${cat}/${comp}/${t}`);
                    }
                    n++;
                });
            });
        });
    });
    // 2026-11-06 맨몸 기둥·보·슬래브·RC벽체는 구조체 칩만이라 비구조·마감 조합이 줄었다
    assert.ok(n > 350, 'checked combos ' + n);
    // 원인 이름에는 쉼표가 들어가면 안 됨(저장할 때 쉼표로 이어 붙임)
    Object.keys(api.defectCausePreset).forEach((k) => {
        api.getAllDefaultCausesForKey(k).forEach((c) => {
            assert.ok(!/[,，]/.test(c), 'comma in cause ' + c);
            assert.strictEqual(c, c.trim());
        });
    });
}

// ---------- 2) 자동 체크 원인 ----------
function testAutoCheckedCause() {
    env.window.state = {};
    const cases = [
        // [분류, 부재, 종류, 기대 원인]
        ['구조체', '기둥', '수직균열', '건조수축 및 재료적 특성'],
        ['구조체', '보', '경사균열', '건조수축 및 재료적 특성'],
        ['구조체', '보', '수평균열', '건조수축 및 재료적 특성'],
        ['구조체', '슬래브', '균열', '건조수축 및 재료적 특성'],
        ['구조체', '벽체', '수직균열', '건조수축 및 재료적 특성'],
        ['구조체', 'SRC기둥', '수직균열', '건조수축 및 재료적 특성'],
        ['구조체', '슬래브', '누수', '상부 방수층 파손'],
        ['구조체', '기둥', '백태', '결함부위 수분유입'],
        ['구조체', '기둥', '철근노출', '피복두께 부족'],
        ['구조체', '기둥', '콘크리트 박락', '시공미흡'],
        ['비구조체', '벽체 접합부', '이격', '이질재료 접합부 거동차이'],
        ['비구조체', '창호', '누수', '상부 방수층 파손'],
        ['마감재', '천장 마감재', '오염/변색', '시공미흡'],
        ['마감재', '천장 마감재', '처짐', '시공미흡'],
        ['마감재', '천장 마감재', '누수 흔적', '상부 방수층 파손'],
        ['비구조체', '', '변형', '시공미흡'],
        // 2026-11-13 공극·재료분리(회사 결함표·직접 입력)는 「기타」가 아니라 다짐 시공미흡
        ['구조체', '', '공극', '다짐 시공미흡'],
        ['구조체', '', '재료분리', '다짐 시공미흡'],
        ['구조체', '', '재료분리/공극', '다짐 시공미흡']
    ];
    // 2026-10-30 회사 빈도순: 균열류 맨 위 3개 고정
    ['기둥', '보', '슬래브', '벽체', 'SRC기둥'].forEach((comp) => {
        api.getCauseDisplayGroups('수직균열').forEach((g) => {
            assert.deepStrictEqual(api.getDefaultCausePresetList(g.key, g.types, '구조체', comp).slice(0, 3), ['건조수축 및 재료적 특성', '이질재료 거동차이', '내력부족'], 'crack top3 ' + comp);
        });
    });
    // 2026-10-30 마감재: 맨 위 4개 고정(미장균열만 균열 3개 우선)
    const FIN4 = ['시공미흡', '경과년수 증대에 따른 노후화', '상부 배관 누수', '상부 누수'];
    ['벽체 타일', '바닥 타일', '도장', '천장 마감재', '외벽 마감재'].forEach((comp) => {
        (api.getDefectTypePresetFor('마감재', comp) || []).forEach((t) => {
            if (t === '상태양호' || t === '미장균열') return;
            api.getCauseDisplayGroups(t).forEach((g) => {
                if (g.key === '미장균열' || /^누수( ?흔적)?$/.test(g.key) || /^(백태|백태\/유출|백화)$/.test(g.key)) return;
                const got = api.getDefaultCausePresetList(g.key, g.types, '마감재', comp);
                if (/균열/.test(g.key)) {
                    // 2026-11-16 균열은 누수 원인 없이 시공미흡·노후화만 맨 위
                    assert.deepStrictEqual(got.slice(0, 2), FIN4.slice(0, 2), 'finish crack top2 ' + comp + '/' + t);
                    assert.ok(!got.some((c) => /누수/.test(c)), 'finish crack no leak ' + comp + '/' + t);
                    return;
                }
                // 2026-11-16 파손·이격·철근노출 등 누수와 안 맞는 종류(지붕은 전부)는 배관 누수 원인 없이 시공미흡·노후화만 맨 위
                if (/^(파손|파손\/결손|이격|철근노출)$/.test(g.key) || (/^처짐$/.test(g.key) && !/천장/.test(comp))) {
                    assert.deepStrictEqual(got.slice(0, 2), FIN4.slice(0, 2), 'finish nonleak top2 ' + comp + '/' + t);
                    assert.ok(!got.some((c) => /^상부( 배관)? 누수$/.test(c)), 'finish nonleak no pipe ' + comp + '/' + t);
                    return;
                }
                assert.deepStrictEqual(got.slice(0, 4), FIN4, 'finish top4 ' + comp + '/' + t);
            });
        });
    });
    api.getCauseDisplayGroups('미장균열').forEach((g) => {
        assert.deepStrictEqual(api.getDefaultCausePresetList(g.key, g.types, '마감재', '벽체 미장').slice(0, 3), ['건조수축 및 재료적 특성', '이질재료 거동차이', '내력부족'], 'finish 미장균열');
    });
    // 2026-10-30 누수류: 모든 분류에서 맨 위 3개 고정, 결함부위 수분유입은 그 아래
    // 사용자는 두 원인을 함께 고름: 누수 = 방수층 파손 → 결함부위 수분유입 → 창호 실링 → 배관
    const LEAK3 = ['상부 방수층 파손', '결함부위 수분유입', '창호 실링 열화', '상부 배관 누수'];
    [['구조체', '슬래브'], ['구조체', '기둥'], ['구조체', '옹벽'], ['비구조체', '창호'], ['마감재', '천장 마감재'], ['마감재', '외벽 마감재'], ['마감재', '벽체 미장']].forEach(([cat, comp]) => {
        (api.getDefectTypePresetFor(cat, comp) || []).filter((t) => /^누수( ?흔적)?$/.test(t)).forEach((t) => {
            api.getCauseDisplayGroups(t).forEach((g) => {
                const list = api.getDefaultCausePresetList(g.key, g.types, cat, comp);
                // 2026-11-16 창호 실링 열화는 벽·창·문 계열 부재에만(기둥·슬래브·천장 등에는 어울리지 않아 뺌)
                const want = /벽|창|문|ALC|조적|치장|커튼|외벽/.test(comp) ? LEAK3 : LEAK3.filter((c) => c !== '창호 실링 열화');
                assert.deepStrictEqual(list.slice(0, want.length), want, 'leak top3 ' + cat + '/' + comp + '/' + t);
                if (want !== LEAK3) assert.ok(!list.includes('창호 실링 열화'), 'no window sealing ' + comp);
            });
        });
    });
    // 2026-10-30 백태류: 모든 분류에서 결함부위 수분유입 맨 위
    [['구조체', '기둥'], ['구조체', '슬래브'], ['마감재', '벽체 타일']].forEach(([cat, comp]) => {
        (api.getDefectTypePresetFor(cat, comp) || []).filter((t) => /^(백태|백태\/유출|백화)$/.test(t)).forEach((t) => {
            assert.strictEqual(firstFor(cat, comp, t), '결함부위 수분유입', 'efflo ' + cat + '/' + comp + '/' + t);
            api.getCauseDisplayGroups(t).forEach((g) => {
                assert.deepStrictEqual(api.getDefaultCausePresetList(g.key, g.types, cat, comp).slice(0, 2), ['결함부위 수분유입', '상부 방수층 파손'], 'efflo top2 ' + comp + '/' + t);
            });
        });
    });
    cases.forEach(([cat, comp, type, want]) => {
        const types = api.getDefectTypePresetFor(cat, comp) || [];
        if (comp) assert.ok(types.includes(type), `type ${type} not in preset of ${cat}/${comp}`);
        assert.strictEqual(firstFor(cat, comp, type), want, `${cat}/${comp}/${type}`);
    });
    // 비구조 변형 목록에 부식이 맨 위로 오지 않음(이전: 부식 계열로 묶임)
    setContext('비구조체', '', '변형');
    assert.notStrictEqual(api.getCauseOptionsForKey('변형', ['변형'])[0], '부식');
    // 미장균열은 구조 균열과 다른 목록
    const g = api.getCauseDisplayGroups('미장균열')[0];
    assert.strictEqual(g.key, '미장균열');
    setContext('구조체', '벽체', '미장균열');
    assert.ok(api.getCauseOptionsForKey(g.key, g.types).includes('시공미흡')); // 「미장 시공미흡」은 엑셀에 없어 기본에서 빠짐(2026-11-03)
    // 벽체 접합부 누수는 이질재료 원인을 억지로 끼워 넣지 않음
    setContext('비구조체', '벽체 접합부', '누수');
    assert.ok(!/^이질재료/.test(api.getCauseOptionsForKey('누수', ['누수'])[0]));
    // 조적 벽체 균열에는 개구부 원인이 있음
    setContext('비구조체', '조적 벽체', '수직균열');
    const cg = api.getCauseDisplayGroups('수직균열')[0];
    assert.ok(api.getCauseOptionsForKey(cg.key, cg.types).includes('개구부 주위 응력집중'));
}

// ---------- 3) 계정 순서 ----------
function testCustomOrderRules() {
    setContext('구조체', '기둥', '수직균열');
    const g = api.getCauseDisplayGroups('수직균열')[0];
    // 직접 추가 원인만 들어 있는 순서 → 무시, 기본 원인이 먼저, 직접 추가는 뒤
    env.window.state = { customDefectCauses: { [g.key]: ['내가 넣은 원인'] }, defectCauseOrder: { [g.key]: ['내가 넣은 원인'] } };
    let list = api.getCauseOptionsForKey(g.key, g.types);
    assert.strictEqual(list[0], '건조수축 및 재료적 특성');
    assert.strictEqual(list[list.length - 1], '내가 넣은 원인');
    assert.deepStrictEqual(api.getEffectiveCauseOrder(g.key, ['내가 넣은 원인']), []);
    // 기본 원인이 들어 있는 순서는 그대로 따름
    env.window.state = { customDefectCauses: { [g.key]: ['내가 넣은 원인'] }, defectCauseOrder: { [g.key]: ['과하중', '내가 넣은 원인'] } };
    list = api.getCauseOptionsForKey(g.key, g.types);
    assert.deepStrictEqual(list.slice(0, 2), ['과하중', '내가 넣은 원인']);
    // 숨긴 원인은 빠짐
    env.window.state = { hiddenDefectCauses: { [g.key]: ['건조수축 및 재료적 특성'] } };
    assert.ok(!api.getCauseOptionsForKey(g.key, g.types).includes('건조수축 및 재료적 특성'));
    env.window.state = {};
}

// ---------- 4) 앱 기본 세팅으로 ----------
async function testResetKeepsOrderEmpty() {
    const order = ['과하중', '부등침하'];
    const hidden = ['철근 부식 팽창'];
    const custom = ['내가 넣은 원인'];
    env.window.state = { favoriteDefectCauses: { 균열: ['과하중'] } };
    env.window._optionManagerField = 'cause';
    env.ctx = { orderList: order, hiddenList: hidden, customList: custom, favField: 'cause', favBucket: '균열' };
    setContext('구조체', '기둥', '수직균열');
    await api.resetOptionManagerCurrent(); // 2026-09-29: 앱 확인 창(await)
    assert.deepStrictEqual(order, []);
    assert.deepStrictEqual(hidden, []);
    assert.deepStrictEqual(custom, []);
    assert.ok(!('균열' in env.window.state.favoriteDefectCauses));
    assert.strictEqual(env.lastCause.joined, '건조수축 및 재료적 특성');
    env.window._optionManagerField = null;
    env.window.state = {};
}

// ---------- 5) 원인 문자열 파싱 ----------
function testParseCauseList() {
    env.window.state = {};
    assert.deepStrictEqual(api.parseCauseList('건조수축 및 재료적 특성, 개구부 주위 응력집중'),
        ['건조수축 및 재료적 특성', '개구부 주위 응력집중']);
    // 예전 목록 이름(기존 결함 기록)도 한 개로
    assert.deepStrictEqual(api.parseCauseList('수화열·온도균열, 배관 파손/연결부 누수'), ['수화열·온도균열', '배관 파손', '연결부 누수'] /* 2026-11-16 「/」는 항상 나눔 */);
    assert.deepStrictEqual(api.parseCauseList('외력·충격'), ['외력·충격']);
    // 모르는 옛 표기는 예전처럼 나눔
    assert.deepStrictEqual(api.parseCauseList('건조수축/과하중'), ['건조수축', '과하중']);
    // 직접 추가한 원인 이름은 유지
    env.window.state = { customDefectCauses: { 균열: ['A·B 원인'] } };
    assert.deepStrictEqual(api.parseCauseList('A·B 원인'), ['A·B 원인']);
    env.window.state = {};
    // 2026-12-08 띄어 쓴 문장 속 가운뎃점은 나누지 않음(대영전자 「… 및 수축·팽창률 차이」), 띄어쓰기 없는 옛 표기는 그대로 나눔
    assert.deepStrictEqual(api.parseCauseList('이질재료 접합부 재료간 거동 차이 및 수축·팽창률 차이, 시공미흡'),
        ['이질재료 접합부 재료간 거동 차이 및 수축·팽창률 차이', '시공미흡']);
    assert.deepStrictEqual(api.parseCauseList('가나·다라'), ['가나', '다라']);
    // 2026-12-08 쉼표 든 직접 추가 원인은 한 개로(쉼표 앞뒤 띄어쓰기 무시), 나머지는 쉼표로 나눔
    env.window.state = { customDefectCauses: { 균열: ['방수층 노후,배수 불량'] } };
    assert.deepStrictEqual(api.parseCauseList('시공미흡, 방수층 노후, 배수 불량, 건조수축'), ['시공미흡', '방수층 노후, 배수 불량', '건조수축']);
    env.window.state = {};
}

// ---------- 6) 부재 명칭 변경 ----------
function testComponentChangeKeepsManualCauses() {
    env.window.state = {};
    env.bulk = false;
    // 직접 고른 원인만 있으면 그대로
    setContext('구조체', '보', '수직균열');
    env.selected = ['과하중'];
    env.window._defectAutoCauses = [];
    api.refreshDefectTypeAfterComponentChange('구조체');
    assert.strictEqual(env.lastCause.joined, '과하중');
    // 자동 원인만 있으면 새 부재 기준으로 다시 체크
    setContext('구조체', 'SRC기둥', '수직균열');
    env.selected = ['건조수축 및 재료적 특성'];
    env.window._defectAutoCauses = ['건조수축 및 재료적 특성'];
    api.refreshDefectTypeAfterComponentChange('구조체');
    // 2026-10-30 균열류 자동 원인은 부재와 관계없이 '건조수축 및 재료적 특성'
    assert.strictEqual(env.lastCause.joined, '건조수축 및 재료적 특성');
    // 자동 + 직접: 직접 고른 것만 남김
    setContext('구조체', '보', '수직균열');
    env.selected = ['SRC기둥 이질재료 간 인장변형률 상이', '과하중'];
    env.window._defectAutoCauses = ['SRC기둥 이질재료 간 인장변형률 상이'];
    api.refreshDefectTypeAfterComponentChange('구조체');
    assert.strictEqual(env.lastCause.joined, '과하중');
    // 일괄 수정 모드는 원인 그대로
    env.bulk = true;
    env.selected = ['과하중', '부등침하'];
    env.window._defectAutoCauses = [];
    api.refreshDefectTypeAfterComponentChange('구조체');
    assert.strictEqual(env.lastCause.joined, '과하중, 부등침하');
    env.bulk = false;
}

// ---------- 7) 중량물 ----------
// 2026-11-03 기본 프리셋을 엑셀에 쓰인 것으로 정리: 「중량물」 부재 칩과 「중량물 설치」 종류는 엑셀에 없어 기본에서 빠졌다.
// 그래도 직접 입력한 중량물류 부재명(물탱크·실외기 …)은 중량물 목록(엑셀에 나온 「중량물 적치」)이 나오고 원인 연결도 유지.
function testHeavyLoadItems() {
    env.window.state = {};
    // 2026-11-14 기본 목록에서 「기타」는 뺌(원본 상수에는 남아 있음)
    const HEAVY = ['상태양호', '중량물 적치'];
    const comps = api.DEFECT_COMPONENT_PRESET['비구조체'];
    assert.ok(!comps.includes('중량물'), '비구조체 기본 부재에서 중량물은 빠짐');
    assert.strictEqual(comps[comps.length - 1], '기타');
    assert.deepStrictEqual(api.getDefectTypePresetFor('비구조체', '중량물'), HEAVY);
    ['옥상 물탱크', '실외기', '태양광 패널', '냉각탑', '쿨링타워', '중량물(창고)'].forEach((c) => {
        assert.deepStrictEqual(api.getDefectTypePresetFor('비구조체', c), HEAVY, c);
    });
    assert.notDeepStrictEqual(api.getDefectTypePresetFor('비구조체', '패널'), HEAVY);
    // 부재를 안 고른 비구조체에도 「중량물 적치」는 보임(엑셀에 나온 종류)
    const cat = api.getDefectTypePresetFor('비구조체', '');
    assert.ok(cat.includes('중량물 적치') && !cat.includes('중량물 설치'));
    assert.ok(!cat.includes('기타'), '기본 결함 종류 목록에 기타 없음');
    // 원인 자동 체크 = 회사 결함원인추정 표현
    assert.strictEqual(firstFor('비구조체', '중량물', '중량물 적치'), '추가하중 적치'); // 엑셀에 쓰인 원인 중 맨 위(원래 맨 위 「중량물 적치」 원인은 엑셀에 없어 기본에서 빠짐)
    assert.strictEqual(firstFor('비구조체', '', '중량물 적치'), '추가하중 적치');
    setContext('비구조체', '중량물', '중량물 적치');
    const list = api.getCauseOptionsForKey('중량물 적치', ['중량물 적치']);
    ['추가하중 적치', '실 변경으로 인한 하중증가', '사용자 부주의'].forEach((c) => assert.ok(list.includes(c), c));
    // 직접 입력한 「중량물 설치」(예전 저장분)도 원인 그룹·원인은 그대로 나온다
    assert.strictEqual(api.getCauseDisplayGroups('중량물 설치')[0].key, '중량물 설치');
    assert.ok(api.getCauseOptionsForKey('중량물 설치', ['중량물 설치']).includes('추가하중 설치'));
    // 순서 저장 규칙: 새 항목이 '기타' 앞에 들어가 보임(숨지 않음)
    const savedOld = ['조적벽체', '칸막이벽', 'ALC벽', '벽체 접합부', '창호', '문', '셔터', '난간', '지붕 패널', '패널', '기타'];
    const merged = api.applySavedOptionOrder(comps, savedOld);
    assert.strictEqual(merged[merged.length - 1], '기타');
    assert.strictEqual(merged.length, comps.length);
    // 사용자가 '기타'를 중간에 둔 순서는 건드리지 않고 새 항목은 끝에
    assert.deepStrictEqual(api.applySavedOptionOrder(['a', '기타', 'b', 'new'], ['기타', 'a', 'b']), ['기타', 'a', 'b', 'new']);
    assert.deepStrictEqual(api.applySavedOptionOrder(['a', 'b', 'new', '기타'], ['b', 'a', '기타']), ['b', 'a', 'new', '기타']);
    assert.deepStrictEqual(api.applySavedOptionOrder(['a', 'b'], []), ['a', 'b']);
    const frozen = api.categoryDefectPreset['비구조체'].slice();
    assert.deepStrictEqual(api.applySavedOptionOrder(HEAVY, frozen), HEAVY);
    // 기본 ★는 부재 목록 안에 있는 것만, 한 줄(VISIBLE_LIMIT) 안
    q.DEFAULT_FAVORITES.component['비구조체'].forEach((n) => assert.ok(comps.includes(n), '기본 ★ ' + n));
    assert.ok(q.DEFAULT_FAVORITES.component['비구조체'].length <= q.VISIBLE_LIMIT.component);
}

// ---------- 8) 2026-11-02 회사 결함표(엑셀 180개) 대조: 부재 문맥에 맞는 원인 연결 ----------
function testMemberContextCauses() {
    env.window.state = {};
    const crack = (cat, comp, type) => {
        const g = api.getCauseDisplayGroups(type)[0];
        return api.getDefaultCausePresetList(g.key, g.types, cat, comp);
    };
    // 창 하부·문 상부 벽체는 창호(창)가 아니라 개구부 주변 벽체 → 건조수축 다음에 개구부 주위 응력집중
    ['창 하부 벽체', '창 상부 벽체', '문 상부 벽체', '문 측면 벽체', '창하부 벽체', '벽체 개구부'].forEach((comp) => {
        assert.strictEqual(api.getCauseMemberGroup('비구조체', comp), '개구부벽체', comp);
        assert.deepStrictEqual(crack('비구조체', comp, '수직균열').slice(0, 2), ['건조수축 및 재료적 특성', '개구부 주위 응력집중'], comp);
    });
    // 진짜 창호는 그대로 창호
    assert.strictEqual(api.getCauseMemberGroup('비구조체', '창호'), '창호');
    // 개구부와 상관없는 구조 벽체는 사용자 지정 순서(건조수축 → 이질재료 거동차이 → 내력부족)를 지킨다
    assert.deepStrictEqual(crack('구조체', '벽체', '수직균열').slice(0, 3), ['건조수축 및 재료적 특성', '이질재료 거동차이', '내력부족']);
    // 벽체와 만나는 비구조체 기둥·벽체 접합부 균열: 건조수축 다음이 이질재료 접합부 거동차이
    assert.deepStrictEqual(crack('비구조체', '기둥', '수직균열').slice(0, 2), ['건조수축 및 재료적 특성', '이질재료 접합부 거동차이']);
    assert.deepStrictEqual(crack('비구조체', '벽체 접합부', '수직균열').slice(0, 2), ['건조수축 및 재료적 특성', '이질재료 접합부 거동차이']);
    assert.deepStrictEqual(crack('구조체', '기둥', '수직균열').slice(0, 3), ['건조수축 및 재료적 특성', '이질재료 거동차이', '내력부족']);
    // 마감재 오염·들뜸: 같은 키를 두 번 써서 회사 결함표 원인이 사라지던 문제(상부 방수층 파손·건조수축이 목록에 있음)
    assert.ok(crack('마감재', '천장 마감재', '오염').includes('상부 방수층 파손'));
    assert.ok(crack('마감재', '벽체 타일', '들뜸').includes('건조수축 및 재료적 특성'));
    assert.ok(api.defectCausePreset['들뜸'].includes('바탕 균열 전달'));
    // 결함 종류: 엑셀에 많이 나오는 조합이 목록에 보임
    assert.ok(api.getDefectTypePresetFor('비구조체', '기둥').includes('이격'));
    assert.ok(api.getDefectTypePresetFor('구조체', '기둥').indexOf('이격') < 0);
    ['이격', '철근노출', '백태'].forEach((t) => assert.ok(api.getDefectTypePresetFor('마감재', '슬래브').includes(t), t));
    assert.ok(api.getDefectTypePresetFor('마감재', '벽체 타일').includes('이격'));
    assert.ok(api.getDefectTypePresetFor('비구조체', '난간').includes('균열'));
    assert.ok(api.getDefectTypePresetFor('비구조체', '벽체').includes('오염'));
}

// ---------- 9) 2026-11-03 회사 결함표(엑셀 160건 보고서) 집계 반영 ----------
function testExcelStatsPresets() {
    env.window.state = {};
    const list = (cat, comp, type) => {
        const g = api.getCauseDisplayGroups(type)[0];
        return api.getDefaultCausePresetList(g.key, g.types, cat, comp);
    };
    // 구조체 탭의 보 이름 4개는 그대로 — 균열 맨 위 3개(사용자 지정) 뒤에 주변부재의 구속
    const beams = ['보(G)', '보(B)', '철골보(G)', '철골보(B)'];
    beams.forEach((b) => assert.ok(api.DEFECT_COMPONENT_PRESET['구조체'].includes(b), 'kept ' + b));
    ['보(G)', '보(B)'].forEach((b) => {
        ['수직균열', '수평균열', '경사균열'].forEach((t) => {
            const l = list('구조체', b, t);
            assert.deepStrictEqual(l.slice(0, 3), ['건조수축 및 재료적 특성', '이질재료 거동차이', '내력부족'], b + '/' + t);
            assert.ok(l.includes('주변부재의 구속'), b + '/' + t + ' 구속');
        });
    });
    // 2026-11-13 균열 원인에는 수분 원인이 없음(누수·백태 원인 칸에서 고름) — 모든 분류·부재
    const WET = ['결함부위 수분유입', '상부 방수층 파손', '방수층 파손'];
    [['구조체', '슬래브'], ['구조체', '데크 슬래브'], ['구조체', '벽체'], ['구조체', '보'], ['구조체', '기둥'], ['비구조체', '조적 벽체']].forEach(([cat, comp]) => {
        ['균열', '수직균열', '망상균열'].forEach((t) => {
            const l = list(cat, comp, t);
            WET.forEach((c) => assert.ok(!l.includes(c), cat + '/' + comp + '/' + t + ' ' + c));
        });
    });
    // 부식/녹: 철골은 시공미흡 → 노후화 → 방청 불량, 그 밖의 부재는 노후화 → 시공미흡
    assert.deepStrictEqual(list('구조체', '철골보(G)', '부식/녹').slice(0, 3), ['시공미흡', '경과년수 증대에 따른 노후화', '방청 불량']);
    assert.deepStrictEqual(list('구조체', '철골보(B)', '부식/녹').slice(0, 3), ['시공미흡', '경과년수 증대에 따른 노후화', '방청 불량']);
    assert.deepStrictEqual(list('비구조체', '난간', '부식/녹').slice(0, 2), ['경과년수 증대에 따른 노후화', '시공미흡']);
    // 구조체 박리/박락: 시공미흡 31% → 철근 부식 팽창 19%
    assert.deepStrictEqual(list('구조체', '보(G)', '박리/박락').slice(0, 2), ['시공미흡', '철근 부식 팽창']);
}

testHeavyLoadItems();
testExcelStatsPresets();
testEveryTypeHasCause();
testMemberContextCauses();
testAutoCheckedCause();
testCustomOrderRules();
(async () => {
    await testResetKeepsOrderEmpty();
    testParseCauseList();
    testComponentChangeKeepsManualCauses();
    console.log('test-defect-cause-mapping: ok');
})().catch((err) => { console.error(err); process.exit(1); });
