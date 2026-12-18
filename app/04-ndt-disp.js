// @@app-part 04-ndt-disp.js — app.js의 일부(단독 실행 안 됨). 고친 뒤 `node scripts/app-parts.js join`
    // --- 바닥 수직변위: 그룹(NO.박스) + 다중 레벨 포인트 데이터 ---
    const NDT_DISPLACEMENT_COLORS = ['#ef4444', '#525252', '#f97316', '#22c55e', '#a855f7', '#eab308', '#06b6d4', '#ec4899'];
    // 등급 배지 — 색은 styles.css의 .ndt-grade-badge.g-a~e(라이트·다크 테마별)로 칠한다.
    // 기울기·부동침하([표 6.33] 750/500/250/150)와 부재처짐([표 6.34] 480/240/150)은 기준이 달라
    // 괄호 안 문구를 따로 둔다 — 처짐 1/500인데 「a등급 (1/750이상)」처럼 모순되게 나오던 것(B12).
    const NDT_GRADE_RANGE_TEXT = {
        tilt: { a: '1/750이상', b: '1/500이상', c: '1/250이상', d: '1/150이상', e: '1/150미만' },
        member: { a: '1/480이상', b: '1/480이상·경미손상', c: '1/240이상', d: '1/150이상', e: '1/150미만' }
    };
    function ndtGradeBadgeHtml(grade, kind) {
        const letter = String(grade || '').replace('등급', '').trim().toLowerCase();
        if (!/^[a-e]$/.test(letter)) return '';
        const table = NDT_GRADE_RANGE_TEXT[kind];
        const label = table ? `${letter}등급 (${table[letter]})` : letter;
        return `<span class="badge ndt-grade-badge g-${letter}">${label}</span>`;
    }

    function getCurrentFloorDisplacementGroups(cat = null) {
        if (!state.currentBuildingId) return [];
        const key = `${state.currentBuildingId}_${state.currentFloor}`;
        if (!state.ndtDisplacementGroups) state.ndtDisplacementGroups = {};
        if (!state.ndtDisplacementGroups[key]) state.ndtDisplacementGroups[key] = [];
        const groups = state.ndtDisplacementGroups[key];
        const targetCat = cat || currentNdtCategory || '변위';
        if (targetCat === '부재변위') {
            return groups.filter(g => g.category === '부재변위');
        } else if (targetCat === '변위') {
            return groups.filter(g => !g.category || g.category === '변위');
        }
        return groups;
    }

    // 부동침하/부재변위 그룹 번호도 결함위치도·비파괴조사 NO.와 같은 이유로 건물 전체(층 무관,
    // 카테고리별)로 센다 — 1층에서 NO.03까지 썼으면 5층은 NO.04부터 시작해야 한다.
    function getAllFloorsDisplacementGroups(buildingId, cat = null) {
        if (!buildingId || !state.ndtDisplacementGroups) return [];
        const floorCodes = listNdtFloorCodesForBuilding(buildingId);
        const targetCat = cat || currentNdtCategory || '변위';
        const seen = new Set();
        const out = [];
        floorCodes.forEach(fc => {
            if (seen.has(fc)) return;
            seen.add(fc);
            const groups = state.ndtDisplacementGroups[`${buildingId}_${fc}`] || [];
            const filtered = targetCat === '부재변위'
                ? groups.filter(g => g.category === '부재변위')
                : targetCat === '변위'
                    ? groups.filter(g => !g.category || g.category === '변위')
                    : groups;
            out.push(...filtered);
        });
        return out;
    }

    function nextDisplacementGroupNo(cat = null) {
        const groups = getAllFloorsDisplacementGroups(state.currentBuildingId, cat);
        return `NO.${String(groups.length + 1).padStart(2, '0')}`;
    }

    /** 부동침하/부재변위: 지정한 측정 구역에 이어서 지점 번호를 늘리기 위한 활성 구역 */
    function getActiveNdtDispGroup() {
        const id = window._activeNdtDispGroupId;
        if (!id) return null;
        return getCurrentFloorDisplacementGroups(currentNdtCategory).find(g => g.id === id) || null;
    }

    function setActiveNdtDispGroup(groupOrId) {
        if (!groupOrId) {
            window._activeNdtDispGroupId = null;
            window._ndtDisplacementTemplate = null;
            return null;
        }
        const id = typeof groupOrId === 'string' ? groupOrId : groupOrId.id;
        window._activeNdtDispGroupId = id;
        const g = getActiveNdtDispGroup();
        if (!g) {
            window._activeNdtDispGroupId = null;
            window._ndtDisplacementTemplate = null;
            return null;
        }
        window._ndtDisplacementTemplate = {
            groupId: g.id,
            groupNo: g.groupNo,
            locationType: g.locationType,
            nextPointNo: (g.points || []).length + 1
        };
        return g;
    }

    /** 상단 「새 측정점 마킹」: 이어 찍던 구역을 끝내고 다음 클릭부터 새 구역 (01) */
    window.startNewNdtDispGroupMarking = function() {
        if (currentNdtCategory !== '변위' && currentNdtCategory !== '부재변위') return;
        setActiveNdtDispGroup(null);
        if (typeof window.setNdtMode === 'function') window.setNdtMode('MARK');
        if (typeof drawNdtCanvas === 'function') drawNdtCanvas();
        const label = currentNdtCategory === '부재변위' ? '부재변위' : '부동침하';
        window.showToast(`새 ${label} 구역(${nextDisplacementGroupNo(currentNdtCategory)}) — 도면을 누르면 (01) 지점부터 찍힙니다.`, 'info', 2600);
    };

    function refreshNdtDispActiveTemplate() {
        const g = getActiveNdtDispGroup();
        if (g) setActiveNdtDispGroup(g);
        else window._ndtDisplacementTemplate = null;
    }

    // 외벽 기울기: 높이 H(mm) 대비 변위량(mm)으로 1/H 기울기 비율과 기울기 안전등급 산정
    // H·변위가 없으면 비율/등급을 채우지 않음 (기본 H=3000 등 가정값 사용 안 함)
    // 등급 계산식은 js/core/ndt-grade.js에 있다 — 통계 탭도 같은 식을 써야 해서 옮겼다.
    // 두 벌로 두면 기준이 어긋나도 알아채기 어렵다.
    function calcTiltGrade(lengthMm, deltaMm) {
        return window.BSA.ndtGrade.calcTiltGrade(lengthMm, deltaMm);
    }

    function calcMemberDispGrade(lengthMm, deltaMm, hasMinorDamage = false) {
        return window.BSA.ndtGrade.calcMemberDispGrade(lengthMm, deltaMm, hasMinorDamage);
    }

    // 설계/실측 치수 입력칸 하나에 "400*400"처럼 폭*춤을 한번에 적어도 되고, 폭/춤 칸을
    // 따로 나눠 적어도 되게 한다. 폭 칸에 구분자(×,x,X,*)가 있으면 그걸 폭/춤으로 쪼개고,
    // 없으면 폭 칸은 숫자만 뽑아 폭으로, 춤 칸은 따로 파싱한다.
    function parseNdtDimensionPair(rawWidth, rawDepth) {
        const wStr = (rawWidth || '').toString().trim();
        const parts = wStr.split(/[×xX*]/).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 2) {
            const w = parseFloat(parts[0]);
            const d = parseFloat(parts[1]);
            return { w: isNaN(w) ? null : w, d: isNaN(d) ? null : d };
        }
        const w = parseFloat(wStr.replace(/[^0-9.]/g, ''));
        const d = parseFloat((rawDepth || '').toString().replace(/[^0-9.]/g, ''));
        return { w: isNaN(w) ? null : w, d: isNaN(d) ? null : d };
    }

    function parseNdtDimNumber(raw) {
        const n = parseFloat(String(raw ?? '').replace(/[^0-9.]/g, ''));
        return Number.isFinite(n) ? n : null;
    }

    // 철골 H형 단면: 웨브(두께)·플렌지(두께)·웨브폭(H)·플렌지폭(B)
    function isNdtSteelComponent(name) {
        const t = String(name || '');
        return t.includes('철골');
    }

    // 부재 실측 치수 입력 방식: steel | beam(폭×춤) | column(정면·측면) | circle(지름) | thickness(두께만)
    function getNdtMeasureDimKind(name) {
        const t = String(name || '').trim();
        if (isNdtSteelComponent(t)) return 'steel';
        if (/슬래브|벽체/.test(t)) return 'thickness';
        if (/원형/.test(t)) return 'circle';
        if (/기둥/.test(t)) return 'column';
        if (/보|거더|빔/.test(t)) return 'beam';
        return 'beam';
    }

    // 2026-10-21 「기둥」도 단면 모양 사각/원형을 고를 수 있게 — 원형이면 지름 하나(Φ), 저장은 measureDimMode 'circle'
    let ndtColumnShapeCircle = false;
    function resolveNdtFormDimKind(componentName, circleOn) {
        const k = getNdtMeasureDimKind(componentName);
        return (k === 'column' && circleOn) ? 'circle' : k;
    }
    function getNdtFormDimKind() {
        return resolveNdtFormDimKind(getNdtCurrentComponentName(), ndtColumnShapeCircle);
    }
    window.resolveNdtFormDimKind = resolveNdtFormDimKind;

    function ensureNdtColumnShapeRow() {
        let row = document.getElementById('ndtColumnShapeRow');
        if (row) return row;
        const anchor = document.getElementById('ndtMeasureRcDesignBlock');
        if (!anchor || !anchor.parentNode) return null;
        row = document.createElement('div');
        row.id = 'ndtColumnShapeRow';
        row.className = 'ndt-column-shape-row';
        row.innerHTML = '<span class="ndt-column-shape-label">기둥 단면</span>'
            + '<button type="button" class="ndt-column-shape-btn" data-shape="rect">▭ 사각 (정면×측면)</button>'
            + '<button type="button" class="ndt-column-shape-btn" data-shape="circle">◯ 원형 (지름 Φ)</button>';
        anchor.parentNode.insertBefore(row, anchor);
        row.addEventListener('click', (e) => {
            const btn = e.target.closest('.ndt-column-shape-btn');
            if (!btn) return;
            const on = btn.getAttribute('data-shape') === 'circle';
            if (on === ndtColumnShapeCircle) return;
            ndtColumnShapeCircle = on;
            const dd = document.getElementById('ndtDesignDepth');
            const md = document.getElementById('ndtMeasuredDepth');
            if (on) { if (dd) dd.value = ''; if (md) md.value = ''; }
            toggleNdtMeasureDimMode();
            const dw = document.getElementById('ndtDesignWidth');
            if (dw) dw.dispatchEvent(new Event('input', { bubbles: true }));
        });
        return row;
    }

    function syncNdtColumnShapeRow() {
        const row = ensureNdtColumnShapeRow();
        if (!row) return;
        const base = getNdtMeasureDimKind(getNdtCurrentComponentName());
        row.hidden = base !== 'column';
        row.style.display = base === 'column' ? '' : 'none';
        row.querySelectorAll('.ndt-column-shape-btn').forEach((b) => {
            const isC = b.getAttribute('data-shape') === 'circle';
            b.classList.toggle('active', isC === ndtColumnShapeCircle);
        });
    }

    const NDT_DIM_LABELS = {
        beam: {
            designPrimary: '설계 폭 (mm)',
            designSecondary: '설계 춤 (mm)',
            measuredPrimary: '실측 폭 (mm)',
            measuredSecondary: '실측 춤 (mm)',
            designPrimaryPh: '예: 400',
            designSecondaryPh: '예: 600',
            measuredPrimaryPh: '예: 396',
            measuredSecondaryPh: '예: 598'
        },
        column: {
            designPrimary: '설계 정면폭 (mm)',
            designSecondary: '설계 측면폭 (mm)',
            measuredPrimary: '실측 정면폭 (mm)',
            measuredSecondary: '실측 측면폭 (mm)',
            designPrimaryPh: '예: 600',
            designSecondaryPh: '예: 600',
            measuredPrimaryPh: '예: 595',
            measuredSecondaryPh: '예: 595'
        },
        thickness: {
            designPrimary: '설계 두께 (mm)',
            designSecondary: '',
            measuredPrimary: '실측 두께 (mm)',
            measuredSecondary: '',
            designPrimaryPh: '예: 200',
            designSecondaryPh: '',
            measuredPrimaryPh: '예: 198',
            measuredSecondaryPh: ''
        },
        circle: {
            designPrimary: '설계 지름 (mm)',
            designSecondary: '',
            measuredPrimary: '실측 지름 (mm)',
            measuredSecondary: '',
            designPrimaryPh: '예: 500',
            designSecondaryPh: '',
            measuredPrimaryPh: '예: 497',
            measuredSecondaryPh: ''
        }
    };

    function applyNdtDimLabels(kind) {
        const labels = NDT_DIM_LABELS[kind] || NDT_DIM_LABELS.beam;
        const set = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text || '';
        };
        set('lblNdtDesignPrimary', labels.designPrimary);
        set('lblNdtDesignSecondary', labels.designSecondary);
        set('lblNdtMeasuredPrimary', labels.measuredPrimary);
        set('lblNdtMeasuredSecondary', labels.measuredSecondary);
        const dw = document.getElementById('ndtDesignWidth');
        const dd = document.getElementById('ndtDesignDepth');
        const mw = document.getElementById('ndtMeasuredWidth');
        const md = document.getElementById('ndtMeasuredDepth');
        if (dw) dw.placeholder = labels.designPrimaryPh || '';
        if (dd) dd.placeholder = labels.designSecondaryPh || '';
        if (mw) mw.placeholder = labels.measuredPrimaryPh || '';
        if (md) md.placeholder = labels.measuredSecondaryPh || '';
    }

    function getNdtCurrentComponentName() {
        return getDefectComboValue(
            document.getElementById('ndtComponent'),
            document.getElementById('ndtComponentInput')
        ) || '';
    }

    function toggleNdtMeasureDimMode() {
        try { syncNdtColumnShapeRow(); } catch (_e) { /* ignore */ }
        const kind = getNdtFormDimKind();
        const rcDesign = document.getElementById('ndtMeasureRcDesignBlock');
        const steelDesign = document.getElementById('ndtMeasureSteelDesignBlock');
        const rcMeasured = document.getElementById('ndtMeasureRcMeasuredBlock');
        const steelMeasured = document.getElementById('ndtMeasureSteelMeasuredBlock');
        const measuredRoot = document.getElementById('groupNdtMeasuredDepth');
        const isSteel = kind === 'steel';
        if (rcDesign) rcDesign.style.display = isSteel ? 'none' : '';
        if (steelDesign) steelDesign.style.display = isSteel ? 'flex' : 'none';
        if (rcMeasured) rcMeasured.style.display = isSteel ? 'none' : '';
        if (steelMeasured) steelMeasured.style.display = isSteel ? 'flex' : 'none';
        [rcDesign, rcMeasured, measuredRoot].forEach(root => {
            if (!root) return;
            root.classList.remove('ndt-dim-beam', 'ndt-dim-column', 'ndt-dim-thickness', 'ndt-dim-circle');
            if (!isSteel) root.classList.add(`ndt-dim-${kind}`);
        });
        const secDesign = document.getElementById('ndtDesignSecondaryGroup');
        const secMeasured = document.getElementById('ndtMeasuredSecondaryGroup');
        const showSecondary = !isSteel && kind !== 'thickness' && kind !== 'circle';
        // display:none 대신 숨김 유지해 2열 그리드(50%) 폭을 설계/실측 동일하게 맞춤
        [secDesign, secMeasured].forEach(el => {
            if (!el) return;
            if (showSecondary) {
                el.style.display = '';
                el.style.visibility = '';
                el.style.pointerEvents = '';
            } else {
                el.style.display = '';
                el.style.visibility = 'hidden';
                el.style.pointerEvents = 'none';
            }
        });
        if (!isSteel) applyNdtDimLabels(kind);
        refreshNdtMeasureOptsUi(kind);
    }

    // --- 2026-10-19 부재실측 「이쪽만 측정」(보·기둥)·「슬래브 두께 합산」(보) ---
    // 계산은 js/core/ndt-measure-opts.js. 입력창 안 상태는 #ndtMeasureOptsRow의 data-oneside / data-slab.
    function ndtMeasureOptsApi() {
        return (window.BSA && window.BSA.ndtMeasureOpts) || null;
    }

    function ensureNdtMeasureOptsRow() {
        let row = document.getElementById('ndtMeasureOptsRow');
        if (row) return row;
        const anchor = document.getElementById('ndtMeasureRcMeasuredRow');
        if (!anchor || !anchor.parentNode) return null;
        row = document.createElement('div');
        row.id = 'ndtMeasureOptsRow';
        row.className = 'ndt-measure-opts';
        row.innerHTML = '<div class="ndt-mo-group" data-role="oneside">'
            + '<span class="ndt-mo-label">이쪽만 측정</span>'
            + '<button type="button" class="ndt-mo-chip" data-oneside="primary" aria-pressed="false">폭만</button>'
            + '<button type="button" class="ndt-mo-chip" data-oneside="secondary" aria-pressed="false">춤만</button>'
            + '</div>'
            + '<div class="ndt-mo-group" data-role="slab">'
            + '<button type="button" class="ndt-mo-chip" data-role="slab-toggle" aria-pressed="false">슬래브 두께 합산</button>'
            + '<input type="text" inputmode="decimal" id="ndtSlabThickness" class="form-control ndt-mo-slab-input" placeholder="슬래브 두께 (mm)" autocomplete="off" hidden>'
            + '</div>'
            + '<div class="ndt-mo-group" data-role="ex-slab">'
            + '<label class="ndt-mo-check"><input type="checkbox" data-role="ex-slab-on"> 슬래브 두께 제외</label>'
            + '<input type="text" inputmode="decimal" id="ndtExcludeSlabMm" class="form-control ndt-mo-slab-input" placeholder="mm (선택)" autocomplete="off" hidden>'
            + '</div>'
            + '<div class="ndt-mo-group" data-role="ex-ins">'
            + '<label class="ndt-mo-check"><input type="checkbox" data-role="ex-ins-on"> 단열 두께 제외</label>'
            + '<input type="text" inputmode="decimal" id="ndtExcludeInsulationMm" class="form-control ndt-mo-slab-input" placeholder="mm (선택)" autocomplete="off" hidden>'
            + '</div>'
            + '<div class="ndt-mo-group" data-role="ex-wall">'
            + '<label class="ndt-mo-check"><input type="checkbox" data-role="ex-wall-on"> <span data-role="ex-wall-label">벽체 두께 제외</span></label>'
            + '<input type="text" inputmode="decimal" id="ndtExcludeWallMm" class="form-control ndt-mo-slab-input" placeholder="mm (선택)" autocomplete="off" hidden>'
            + '</div>'
            // 2026-12-10 사각기둥은 정면/측면 벽체 두께를 따로 — 어느 쪽에서 뺐는지 알 수 있게
            + '<div class="ndt-mo-group" data-role="ex-wall-side">'
            + '<label class="ndt-mo-check"><input type="checkbox" data-role="ex-wall-side-on"> 측면 벽체 두께 제외</label>'
            + '<input type="text" inputmode="decimal" id="ndtExcludeWallSideMm" class="form-control ndt-mo-slab-input" placeholder="mm (선택)" autocomplete="off" hidden>'
            + '</div>'
            + '<div class="ndt-mo-hint" data-role="hint" hidden></div>';
        anchor.parentNode.insertBefore(row, anchor.nextSibling);
        row.addEventListener('click', (e) => {
            const chip = e.target.closest('.ndt-mo-chip');
            if (!chip || !row.contains(chip)) return;
            e.preventDefault();
            if (chip.dataset.oneside) {
                row.dataset.oneside = row.dataset.oneside === chip.dataset.oneside ? '' : chip.dataset.oneside;
            } else if (chip.dataset.role === 'slab-toggle') {
                row.dataset.slab = row.dataset.slab === '1' ? '' : '1';
                if (row.dataset.slab === '1') {
                    const ex = row.querySelector('[data-role="ex-slab-on"]');
                    if (ex) ex.checked = false;
                }
            }
            refreshNdtMeasureOptsUi();
            if (typeof window.recalcNdtSectionAuto === 'function') window.recalcNdtSectionAuto();
            if (typeof scheduleNdtAutoApply === 'function') scheduleNdtAutoApply();
            if (chip.dataset.role === 'slab-toggle' && row.dataset.slab === '1') {
                const inp = document.getElementById('ndtSlabThickness');
                if (inp) { try { inp.focus(); } catch (_e) { /* ignore */ } }
            }
        });
        row.addEventListener('change', (e) => {
            const t = e.target;
            if (!t || t.type !== 'checkbox') return;
            if (t.getAttribute('data-role') === 'ex-slab-on' && t.checked) row.dataset.slab = '';
            refreshNdtMeasureOptsUi();
            if (typeof window.recalcNdtSectionAuto === 'function') window.recalcNdtSectionAuto();
            if (typeof scheduleNdtAutoApply === 'function') scheduleNdtAutoApply();
        });
        ['#ndtSlabThickness', '#ndtExcludeSlabMm', '#ndtExcludeInsulationMm', '#ndtExcludeWallMm', '#ndtExcludeWallSideMm'].forEach((sel) => {
            const el = row.querySelector(sel);
            if (el) el.addEventListener('input', () => {
                if (typeof window.recalcNdtSectionAuto === 'function') window.recalcNdtSectionAuto();
            });
        });
        return row;
    }

    function setNdtMeasureOptsUi(o) {
        const row = ensureNdtMeasureOptsRow();
        if (!row) return;
        row.dataset.oneside = (o && (o.oneSide === 'primary' || o.oneSide === 'secondary')) ? o.oneSide : '';
        row.dataset.slab = (o && o.slabOn) ? '1' : '';
        const inp = row.querySelector('#ndtSlabThickness');
        if (inp) inp.value = (o && o.slab != null && o.slab !== '') ? String(o.slab) : '';
        const setChk = (role, on, inpId, mm) => {
            const c = row.querySelector(`[data-role="${role}"]`);
            if (c) c.checked = !!on;
            const i = row.querySelector(inpId);
            if (i) i.value = (mm != null && mm !== '') ? String(mm) : '';
        };
        setChk('ex-slab-on', o && o.excludeSlabOn, '#ndtExcludeSlabMm', o && o.excludeSlabMm);
        setChk('ex-ins-on', o && o.excludeInsulationOn, '#ndtExcludeInsulationMm', o && o.excludeInsulationMm);
        setChk('ex-wall-on', o && o.excludeWallOn, '#ndtExcludeWallMm', o && o.excludeWallMm);
        setChk('ex-wall-side-on', o && o.excludeWallSideOn, '#ndtExcludeWallSideMm', o && o.excludeWallSideMm);
        refreshNdtMeasureOptsUi();
    }

    function readNdtMeasureOptsUi() {
        const row = document.getElementById('ndtMeasureOptsRow');
        if (!row) {
            return {
                oneSide: null, slabOn: false, slab: null,
                excludeSlabOn: false, excludeSlabMm: null,
                excludeInsulationOn: false, excludeInsulationMm: null,
                excludeWallOn: false, excludeWallMm: null,
                excludeWallSideOn: false, excludeWallSideMm: null
            };
        }
        const val = (sel) => { const el = row.querySelector(sel); return el ? el.value : null; };
        const on = (role) => !!(row.querySelector(`[data-role="${role}"]`) || {}).checked;
        return {
            oneSide: row.dataset.oneside || null,
            slabOn: row.dataset.slab === '1',
            slab: val('#ndtSlabThickness'),
            excludeSlabOn: on('ex-slab-on'),
            excludeSlabMm: val('#ndtExcludeSlabMm'),
            excludeInsulationOn: on('ex-ins-on'),
            excludeInsulationMm: val('#ndtExcludeInsulationMm'),
            excludeWallOn: on('ex-wall-on'),
            excludeWallMm: val('#ndtExcludeWallMm'),
            excludeWallSideOn: on('ex-wall-side-on'),
            excludeWallSideMm: val('#ndtExcludeWallSideMm')
        };
    }

    function resolveNdtMeasureOptsFromForm(kind, designW, designD, rawW, rawD) {
        const api = ndtMeasureOptsApi();
        if (!api) return null;
        const ui = readNdtMeasureOptsUi();
        return api.resolveRc({
            kind, designW, designD, rawW, rawD,
            oneSide: ui.oneSide, slabOn: ui.slabOn, slab: ui.slab,
            excludeSlabOn: ui.excludeSlabOn, excludeSlabMm: ui.excludeSlabMm,
            excludeInsulationOn: ui.excludeInsulationOn, excludeInsulationMm: ui.excludeInsulationMm,
            excludeWallOn: ui.excludeWallOn, excludeWallMm: ui.excludeWallMm,
            excludeWallSideOn: ui.excludeWallSideOn, excludeWallSideMm: ui.excludeWallSideMm
        });
    }

    function refreshNdtMeasureOptsUi(kindArg) {
        const row = ensureNdtMeasureOptsRow();
        const api = ndtMeasureOptsApi();
        if (!row || !api) return;
        const kind = kindArg || getNdtFormDimKind();
        const showOne = api.supportsOneSide(kind);
        const showSlab = api.supportsSlab(kind);
        const showExWallKind = typeof api.supportsExcludeWall === 'function' && api.supportsExcludeWall(kind);
        row.hidden = !(showOne || showSlab || showExWallKind);
        if (kind !== 'steel') applyNdtDimLabels(kind);   // 칸 이름·안내를 기본으로 되돌린 뒤 아래에서 고친다
        const names = api.sideNames(kind);
        const os = showOne ? (row.dataset.oneside || '') : '';
        row.querySelectorAll('[data-oneside]').forEach((b) => {
            b.textContent = `${names[b.dataset.oneside]}만`;
            const on = os === b.dataset.oneside;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        const oneGroup = row.querySelector('[data-role="oneside"]');
        if (oneGroup) oneGroup.hidden = !showOne;
        const slabOn = showSlab && row.dataset.slab === '1' && os !== 'primary';
        const slabGroup = row.querySelector('[data-role="slab"]');
        if (slabGroup) slabGroup.hidden = !showSlab || os === 'primary';
        const slabBtn = row.querySelector('[data-role="slab-toggle"]');
        if (slabBtn) {
            slabBtn.classList.toggle('active', slabOn);
            slabBtn.setAttribute('aria-pressed', slabOn ? 'true' : 'false');
        }
        const slabInput = row.querySelector('#ndtSlabThickness');
        if (slabInput) slabInput.hidden = !slabOn;
        const showExSlab = showSlab && os !== 'primary' && typeof api.supportsExcludeSlab === 'function' && api.supportsExcludeSlab(kind);
        const showExIns = showSlab && os !== 'primary' && typeof api.supportsExcludeInsulation === 'function' && api.supportsExcludeInsulation(kind);
        const showExWall = typeof api.supportsExcludeWall === 'function' && api.supportsExcludeWall(kind) && os !== 'secondary';
        const visCheck = (groupRole, chkRole, inpSel, show) => {
            const g = row.querySelector(`[data-role="${groupRole}"]`);
            if (g) g.hidden = !show;
            const chk = row.querySelector(`[data-role="${chkRole}"]`);
            const on = show && !!(chk && chk.checked);
            const inp = row.querySelector(inpSel);
            if (inp) inp.hidden = !on;
            if (slabOn && chkRole === 'ex-slab-on' && chk) chk.checked = false;
        };
        visCheck('ex-slab', 'ex-slab-on', '#ndtExcludeSlabMm', showExSlab);
        visCheck('ex-ins', 'ex-ins-on', '#ndtExcludeInsulationMm', showExIns);
        visCheck('ex-wall', 'ex-wall-on', '#ndtExcludeWallMm', showExWall);
        const showExWallSide = typeof api.supportsExcludeWallSide === 'function' && api.supportsExcludeWallSide(kind) && os !== 'primary';
        visCheck('ex-wall-side', 'ex-wall-side-on', '#ndtExcludeWallSideMm', showExWallSide);
        const wallLbl = row.querySelector('[data-role="ex-wall-label"]');
        if (wallLbl) wallLbl.textContent = kind === 'column' ? '정면 벽체 두께 제외' : '벽체 두께 제외';
        // 안 잰 쪽 칸은 잠근다(값은 지우지 않음 — 다시 끄면 그대로)
        const lock = (el, locked) => {
            if (!el) return;
            el.disabled = !!locked;
            el.classList.toggle('ndt-mo-locked', !!locked);
            if (locked) el.placeholder = '미측정(설계치)';
        };
        lock(document.getElementById('ndtMeasuredWidth'), os === 'secondary');
        lock(document.getElementById('ndtMeasuredDepth'), os === 'primary');
        const lbl = document.getElementById('lblNdtMeasuredSecondary');
        if (lbl && kind === 'beam' && slabOn) lbl.textContent = '📐 실측 춤 — 슬래브 아래 (mm)';
    }

    function updateNdtMeasureOptsHint(mo, rawD) {
        const hint = document.querySelector('#ndtMeasureOptsRow [data-role="hint"]');
        if (!hint) return;
        const parts = [];
        if (mo && mo.slab != null && rawD > 0) parts.push(`실측 춤 = ${rawD} + 슬래브 ${mo.slab} = ${Math.round((rawD + mo.slab) * 100) / 100} mm`);
        if (mo && (mo.excludeSlabMm || mo.excludeInsulationMm) && rawD > 0 && mo.storeD != null) {
            parts.push(`실측 춤 = ${rawD}${mo.excludeSlabMm ? ` + 슬래브 ${mo.excludeSlabMm}` : ''}${mo.excludeInsulationMm ? ` + 단열 ${mo.excludeInsulationMm}` : ''} = ${mo.storeD} mm`);
        }
        if (mo && mo.excludeWallMm && mo.rawW > 0 && mo.storeW != null) {
            parts.push(getNdtFormDimKind() === 'column'
                ? `실측 정면 = ${mo.rawW} − 벽체 ${mo.excludeWallMm} = ${mo.storeW} mm`
                : `실측 폭/지름 = ${mo.rawW} − 벽체 ${mo.excludeWallMm} = ${mo.storeW} mm`);
        }
        if (mo && mo.excludeWallSideMm && mo.rawD > 0 && mo.storeD != null) {
            parts.push(`실측 측면 = ${mo.rawD} − 벽체 ${mo.excludeWallSideMm} = ${mo.storeD} mm`);
        }
        if (mo && ((mo.excludeSlabOn && !mo.excludeSlabMm) || (mo.excludeInsulationOn && !mo.excludeInsulationMm) || (mo.excludeWallOn && !mo.excludeWallMm) || (mo.excludeWallSideOn && !mo.excludeWallSideMm))) {
            parts.push('두께를 비워 두면 실측값은 그대로 두고 제외 표시만 남깁니다');
        }
        if (mo && mo.oneSide) parts.push('안 잰 쪽은 설계치수로 보고 단면적 비율을 냅니다');
        hint.textContent = parts.join(' · ');
        hint.hidden = parts.length === 0;
    }

    // H형강 단면적 ≈ 2·B·tf + tw·(H − 2·tf)
    // 표기 순서: 높이(H) × 폭(B) × 웨브두께(tw) × 플랜지두께(tf)
    function calcSteelSectionArea(web, flange, webWidth, flangeWidth) {
        if (!(web > 0) || !(flange > 0) || !(webWidth > 0) || !(flangeWidth > 0)) return null;
        const clearWeb = Math.max(webWidth - 2 * flange, 0);
        return (2 * flangeWidth * flange) + (web * clearWeb);
    }

    function readNdtSteelDims(prefix) {
        // prefix: 'ndtDesign' | 'ndtMeasured'
        // WebWidth=높이(H), FlangeWidth=폭(B), Web=웨브두께, Flange=플랜지두께
        return {
            web: parseNdtDimNumber(document.getElementById(`${prefix}Web`)?.value),
            flange: parseNdtDimNumber(document.getElementById(`${prefix}Flange`)?.value),
            webWidth: parseNdtDimNumber(document.getElementById(`${prefix}WebWidth`)?.value),
            flangeWidth: parseNdtDimNumber(document.getElementById(`${prefix}FlangeWidth`)?.value)
        };
    }

    /** 철골 실측 칸이 비어 있으면 설계치수 값으로 보정 (칸별 fallback) */
    function resolveNdtSteelMeasuredDims(design, measured) {
        const pick = (m, d) => (m !== null && Number.isFinite(m) ? m : d);
        return {
            web: pick(measured.web, design.web),
            flange: pick(measured.flange, design.flange),
            webWidth: pick(measured.webWidth, design.webWidth),
            flangeWidth: pick(measured.flangeWidth, design.flangeWidth)
        };
    }

    function resolveNdtSteelMeasuredFromItem(item) {
        if (!item) return { web: null, flange: null, webWidth: null, flangeWidth: null };
        return resolveNdtSteelMeasuredDims(
            {
                web: item.designWeb,
                flange: item.designFlange,
                webWidth: item.designWebWidth,
                flangeWidth: item.designFlangeWidth
            },
            {
                web: item.measuredWeb,
                flange: item.measuredFlange,
                webWidth: item.measuredWebWidth,
                flangeWidth: item.measuredFlangeWidth
            }
        );
    }

    function formatNdtSteelDimText(web, flange, webWidth, flangeWidth, joiner = ' × ') {
        // 높이 × 폭 × 웨브 두께 × 플랜지 두께
        const parts = [webWidth, flangeWidth, web, flange];
        if (parts.every(v => v === undefined || v === null || v === '')) return '';
        return parts.map(v => (v === undefined || v === null || v === '') ? '-' : v).join(joiner);
    }

    function formatNdtMeasureDimText(item, kind = 'design', joiner = ' × ') {
        if (!item) return '-';
        const dimMode = (item.measureDimMode === 'rc' || !item.measureDimMode)
            ? getNdtMeasureDimKind(item.component)
            : item.measureDimMode;
        if (dimMode === 'steel') {
            if (kind === 'design') {
                const t = formatNdtSteelDimText(item.designWeb, item.designFlange, item.designWebWidth, item.designFlangeWidth, joiner);
                return t || '-';
            }
            const resolved = resolveNdtSteelMeasuredFromItem(item);
            const t = formatNdtSteelDimText(resolved.web, resolved.flange, resolved.webWidth, resolved.flangeWidth, joiner);
            return t || '-';
        }
        if (dimMode === 'thickness') {
            if (kind === 'design') return item.designWidth != null && item.designWidth !== '' ? String(item.designWidth) : '-';
            const measuredW = (item.measuredWidth !== undefined && item.measuredWidth !== null) ? item.measuredWidth : item.avgValue;
            return measuredW != null && measuredW !== '' ? String(measuredW) : '-';
        }
        if (dimMode === 'circle') {
            // 원형기둥은 폭×춤이 아니라 지름 하나 — 표/보고서에서 폭과 헷갈리지 않게 Φ(지름 기호) 접두
            if (kind === 'design') return item.designWidth != null && item.designWidth !== '' ? `Φ${item.designWidth}` : '-';
            const measuredW = (item.measuredWidth !== undefined && item.measuredWidth !== null) ? item.measuredWidth : item.avgValue;
            return measuredW != null && measuredW !== '' ? `Φ${measuredW}` : '-';
        }
        // 2026-11-26 보 「슬래브/단열 두께 제외」에 mm를 적었으면 표에는 더하기 전 잰 춤(주석: 「…mm 미포함」)
        const moApi = (typeof window !== 'undefined' && window.BSA && window.BSA.ndtMeasureOpts) || null;
        const rawShown = moApi && typeof moApi.displayDepth === 'function' ? moApi.displayDepth(item, dimMode) : null;
        const shownDepth = rawShown != null ? rawShown : item.measuredDepth;
        // 2026-10-19 「이쪽만 측정」 — 안 잰 쪽은 '-'
        const oneSide = (dimMode === 'beam' || dimMode === 'column')
            && (item.measureOneSide === 'primary' || item.measureOneSide === 'secondary') ? item.measureOneSide : null;
        if (kind !== 'design' && oneSide) {
            const has = (v) => v !== undefined && v !== null && v !== '';
            if (oneSide === 'primary') return has(item.measuredWidth) ? `${item.measuredWidth}${joiner}-` : '-';
            return has(item.measuredDepth) ? `-${joiner}${shownDepth}` : '-';
        }
        if (kind === 'design') {
            return item.designWidth ? `${item.designWidth}${item.designDepth ? joiner + item.designDepth : ''}` : '-';
        }
        const measuredW = (item.measuredWidth !== undefined && item.measuredWidth !== null) ? item.measuredWidth : item.avgValue;
        return measuredW ? `${measuredW}${item.measuredDepth ? joiner + shownDepth : ''}` : '-';
    }

    /**
     * 부재실측 단면적(mm²) — 결과표에서 규격 아래 괄호로 보여 준다(2026-09-28 요청).
     * 등급 계산(calcSectionGrade 등)과 같은 식: 사각=폭×춤, 원형=π(d/2)², 철골=H형 단면적.
     * 두께 하나뿐인 부재(슬래브·벽체)나 치수가 모자라면 null — 면적이 아니라서 표시하지 않는다.
     */
    function calcNdtMeasureSectionArea(item, kind = 'design') {
        if (!item) return null;
        const num = (v) => {
            const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.]/g, ''));
            return Number.isFinite(n) && n > 0 ? n : null;
        };
        const dimMode = (item.measureDimMode === 'rc' || !item.measureDimMode)
            ? getNdtMeasureDimKind(item.component)
            : item.measureDimMode;
        if (dimMode === 'thickness') return null;
        if (dimMode === 'steel') {
            const d = kind === 'design'
                ? { web: item.designWeb, flange: item.designFlange, webWidth: item.designWebWidth, flangeWidth: item.designFlangeWidth }
                : resolveNdtSteelMeasuredFromItem(item);
            const a = calcSteelSectionArea(num(d.web), num(d.flange), num(d.webWidth), num(d.flangeWidth));
            return a > 0 ? a : null;
        }
        // 「이쪽만 측정」이면 안 잰 쪽은 설계치수(단면적 비율 계산과 같은 식)
        const oneSide = kind !== 'design' && (dimMode === 'beam' || dimMode === 'column')
            && (item.measureOneSide === 'primary' || item.measureOneSide === 'secondary') ? item.measureOneSide : null;
        const w = (kind === 'design' || oneSide === 'secondary')
            ? num(item.designWidth)
            : num((item.measuredWidth !== undefined && item.measuredWidth !== null) ? item.measuredWidth : item.avgValue);
        if (!w) return null;
        if (dimMode === 'circle') return Math.PI * (w / 2) ** 2;
        const dep = num((kind === 'design' || oneSide === 'primary') ? item.designDepth : item.measuredDepth);
        return dep ? w * dep : null;
    }

    /** "(560,000mm²)" — 면적을 못 구하면 빈 글자 */
    function formatNdtMeasureAreaText(item, kind = 'design') {
        const a = calcNdtMeasureSectionArea(item, kind);
        return a ? `(${Math.round(a).toLocaleString('ko-KR')}mm²)` : '';
    }

    /** 규격 글자 + 줄바꿈 + 단면적 괄호 (면적이 없으면 규격만) */
    function formatNdtMeasureDimWithArea(item, kind, joiner, lineBreak = '\n') {
        const dim = formatNdtMeasureDimText(item, kind, joiner);
        const area = dim && dim !== '-' ? formatNdtMeasureAreaText(item, kind) : '';
        const note = kind === 'design' ? '' : formatNdtMeasureNotes(item, true);
        const out = area ? `${dim}${lineBreak}${area}` : dim;
        return note && dim !== '-' ? `${out}${lineBreak}(${note})` : out;
    }

    /** 실측치 옆 표시 — 「폭만 측정」, 화면이면 「슬래브 150 포함」까지 (2026-10-19) */
    function formatNdtMeasureNotes(item, withSlab) {
        const api = (typeof window !== 'undefined' && window.BSA && window.BSA.ndtMeasureOpts) || null;
        if (!api || !item) return '';
        const dimMode = (item.measureDimMode === 'rc' || !item.measureDimMode)
            ? getNdtMeasureDimKind(item.component)
            : item.measureDimMode;
        return [api.oneSideNote(item, dimMode), withSlab ? api.slabNote(item, dimMode) : '',
            typeof api.excludeNote === 'function' ? api.excludeNote(item, dimMode) : ''].filter(Boolean).join(' · ');
    }

    /**
     * 한글·보고서용 규격 — 단면적(mm²) 괄호는 앱 화면에서만 보이고 출력하지 않는다(2026-10-19 요청).
     * 「이쪽만 측정」 표시는 출력에도 남긴다(안 잰 쪽이 '-'인 이유).
     */
    function formatNdtMeasureDimForOutput(item, kind, joiner, lineBreak = '\n') {
        const dim = formatNdtMeasureDimText(item, kind, joiner);
        const note = kind === 'design' ? '' : formatNdtMeasureNotes(item, false);
        return note && dim !== '-' ? `${dim}${lineBreak}(${note})` : dim;
    }

    // 콘크리트 부재단면의 규격: 시설물의 안전 및 유지관리 실시 세부지침(건축물편) [표 6.24]
    // c(%) = (측정단면적 ÷ 설계단면적) × 100. a: 100%이상, b: 95%이상, c: 90%이상, d: 75%이상, e: 75%미만.
    // 춤(depth)이 없는 단일치수 부재(슬래브 두께 등)는 면적 대신 그 치수 자체의 비율로 계산한다.
    // 철골은 H형 단면적으로 동일 표 기준을 적용한다.
    function calcSectionGrade(designW, designD, measuredW, measuredD) {
        if (!(designW > 0) || !(measuredW > 0)) return null;
        // 한쪽만 춤을 적으면 면적(mm²)과 길이(mm)를 나누게 된다(0.16%·59,000% 같은 값) — 둘의 차원이 같을 때만 계산
        if ((designD > 0) !== (measuredD > 0)) return null;
        const designArea = designD > 0 ? designW * designD : designW;
        const measuredArea = measuredD > 0 ? measuredW * measuredD : measuredW;
        return gradeFromSectionRatio((measuredArea / designArea) * 100);
    }

    // 원형기둥: 단면적은 지름의 제곱에 비례(π(d/2)²) — 정사각형처럼 폭×춤이 아니라
    // 지름 하나만 입력받고, 여기서 면적으로 환산해 동일한 등급 기준(a~e)을 적용한다.
    function calcCircleSectionGrade(designDiameter, measuredDiameter) {
        if (!(designDiameter > 0) || !(measuredDiameter > 0)) return null;
        const designArea = Math.PI * (designDiameter / 2) ** 2;
        const measuredArea = Math.PI * (measuredDiameter / 2) ** 2;
        return gradeFromSectionRatio((measuredArea / designArea) * 100);
    }

    function calcSteelSectionGrade(design, measured) {
        const designArea = calcSteelSectionArea(design.web, design.flange, design.webWidth, design.flangeWidth);
        const measuredArea = calcSteelSectionArea(measured.web, measured.flange, measured.webWidth, measured.flangeWidth);
        if (!(designArea > 0) || !(measuredArea > 0)) return null;
        return gradeFromSectionRatio((measuredArea / designArea) * 100);
    }

    // 등급 기준은 통계와 같이 쓰려고 js/core/ndt-grade.js 한 곳에 둔다
    function gradeFromSectionRatio(ratio) {
        return window.BSA.ndtGrade.sectionRatioGrade(ratio) || { ratio, code: 'e' };
    }

    // 레벨 미입력(null/빈값) 허용 — 마크 우선 UX에서 먼저 지점만 찍고 나중에 일괄 입력
    function isNdtDispLevelFilled(level) {
        return window.BSA.ndtGrade.isLevelFilled(level);
    }

    function ndtDispGroupLevelsComplete(group) {
        return window.BSA.ndtGrade.groupLevelsComplete(group);
    }

    function calcGroupDisplacement(group) {
        return window.BSA.ndtGrade.calcGroupDisplacement(group);
    }

    /** 구역 레벨값 단위: 'mm'(새 구역) 또는 'cm'(levelUnit 없는 옛 구역) */
    function ndtDispLevelUnit(group) {
        return window.BSA.ndtGrade.levelUnitOf(group);
    }

    // ---- 측기 이동 보정(2026-10-12 재설계, js/core/ndt-disp-transfer.js) ----
    // 적은 레벨은 그대로 두고, 계산·그래프·보고서 값만 보정한다.
    function ndtDispTransferApi() { return window.BSA && window.BSA.ndtDispTransfer; }
    /** 계산에 쓰는(보정한) 레벨 배열 */
    function ndtDispCalcLevels(group) {
        return window.BSA.ndtGrade.calcLevels(group);
    }
    /**
     * 표시(그래프·요약칸·측정값 목록): 이동 보정이 들어갔으면 보정 이후 값만 보인다
     * (2026-11-28 사용자 요청 — 「1583mm → 1654mm」처럼 이전값까지 늘어놓지 않음).
     */
    function formatNdtDispLevelText(group, idx, unit) {
        const u = unit == null ? ndtDispLevelUnit(group) : unit;
        const p = (group.points || [])[idx];
        const c = ndtDispCalcLevels(group)[idx];
        const raw = p && isNdtDispLevelFilled(p.level) ? Number(p.level) : null;
        const fmt = (v) => `${Math.round(v * 1000) / 1000}`;
        const v = c != null ? c : raw;
        return v == null ? '-' : `${fmt(v)}${u}`;
    }
    /** 이 지점 계산값이 적은 값과 다른가(이동 보정으로 바뀜) — 입력 목록의 「계산 ○○」 안내용 */
    function isNdtDispLevelCorrected(group, idx) {
        const p = (group.points || [])[idx];
        const c = ndtDispCalcLevels(group)[idx];
        if (c == null) return false;
        const raw = p && isNdtDispLevelFilled(p.level) ? Number(p.level) : null;
        return raw == null || Math.abs(c - raw) >= 1e-9;
    }
    /** 옛 「적용」이 고쳐 둔 값을 원래 적은 값으로 되돌리고 보정 기록(Va/Vb)만 남긴다. 바꾼 구역 수 */
    function migrateNdtDispTransfersForFloor(key) {
        const api = ndtDispTransferApi();
        const groups = ((state.ndtDisplacementGroups || {})[key]) || [];
        if (!api || !groups.length) return 0;
        let n = 0;
        groups.forEach((g) => {
            if (api.migrateLegacyGroup(g)) {
                n += 1;
                if (typeof touchNdtDispGroup === 'function') touchNdtDispGroup(g);
            }
        });
        if (n) {
            console.info('[부동침하] 옛 이동 보정 기록을 계산 방식으로 옮김:', key, n + '구역');
            saveStateToLocalStorage();
            if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(key);
        }
        return n;
    }

    function formatDispCalcForExport(calc) {
        if (!calc || calc.incomplete) {
            return { delta: '-', deltaCm: '-', tiltRatio: '-', grade: '미입력' };
        }
        // delta: mm 값(표 머리글 "(mm)"과 일치). deltaCm: 이름은 옛 그대로지만 구역 단위(mm/cm)를 붙인 값.
        const unit = calc.unit || 'cm';
        const deltaMm = (calc.deltaMm != null) ? calc.deltaMm : calc.delta * 10;
        return {
            delta: deltaMm.toFixed(1),
            deltaCm: `${calc.delta.toFixed(1)}${unit}`,
            tiltRatio: calc.tiltRatio || '-',
            grade: calc.grade || '-'
        };
    }

    /** MARK 모드: 모달 없이 측정 지점을 즉시 배치 (레벨은 나중에 구역 편집에서 일괄 입력) */
    function placeNdtDisplacementMarkAt(imgX, imgY) {
        if (!state.currentBuildingId) {
            window.showToast('건물을 먼저 선택해 주세요.', 'warning');
            return null;
        }
        const key = `${state.currentBuildingId}_${state.currentFloor}`;
        if (!state.ndtDisplacementGroups) state.ndtDisplacementGroups = {};
        if (!state.ndtDisplacementGroups[key]) state.ndtDisplacementGroups[key] = [];
        const groups = state.ndtDisplacementGroups[key];
        const cat = currentNdtCategory === '부재변위' ? '부재변위' : '변위';

        let group = getActiveNdtDispGroup();
        if (group) {
            const gCat = group.category || '변위';
            if (gCat !== cat) {
                group = null;
                setActiveNdtDispGroup(null);
            }
        }

        const point = { id: `ndtp_${Date.now()}`, x: imgX, y: imgY, level: null };

        if (group) {
            group.points.push(point);
            group.updatedAt = Date.now();
            setActiveNdtDispGroup(group);
            recordNdtDispMarkUndo({
                key, groupId: group.id, pointId: point.id, createdGroup: false
            });
            saveStateToLocalStorage();
            if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(key);
            drawNdtCanvas();
            renderNdtSummaryTable();
            return { group, point };
        }

        const color = NDT_DISPLACEMENT_COLORS[groups.length % NDT_DISPLACEMENT_COLORS.length];
        group = {
            id: `ndtg_${Date.now()}`,
            category: cat,
            groupNo: nextDisplacementGroupNo(cat),
            locationType: '보',
            measureLength: null,
            levelUnit: 'mm',
            hasMinorDamage: false,
            color,
            boxX: imgX - 40,
            boxY: imgY - 50,
            points: [point],
            updatedAt: Date.now()
        };
        groups.push(group);
        setActiveNdtDispGroup(group);
        recordNdtDispMarkUndo({
            key, groupId: group.id, pointId: point.id, createdGroup: true
        });
        saveStateToLocalStorage();
        if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(key);
        drawNdtCanvas();
        renderNdtSummaryTable();
        window.showToast(`${group.groupNo} 구역 시작 · 위치·길이는 NO.박스를 눌러 입력`, 'info', 3600);
        return { group, point };
    }
    window.placeNdtDisplacementMarkAt = placeNdtDisplacementMarkAt;

    /** 마킹을 찍자마자 그 지점의 레벨 입력창을 연다 */
    function placeNdtDisplacementMarkAndEdit(imgX, imgY, ev) {
        // 가이드선이 있으면 선 위로 붙여서 찍는다
        const s = snapNdtDispCoords(imgX, imgY, ev);
        imgX = s.x;
        imgY = s.y;
        const placed = placeNdtDisplacementMarkAt(imgX, imgY);
        if (placed) openNdtDisplacementModal(imgX, imgY, placed.group, placed.point);
    }

    /* --------------------------------------------------------------------------
     * 2026-11-28 부동침하·부재변위 「가이드선」 — 도면에 가상의 직선을 긋고, 지점을 찍거나 끌면
     * 가까운 선 위(교차점·끝점 우선)로 붙어서 한 줄로 깔끔하게 찍힌다.
     * 선은 이 기기에만 남는 작도 보조선이다(보고서·동기화에 안 들어감). 층마다 따로.
     * -------------------------------------------------------------------------- */
    const NDT_GUIDE_STORE_KEY = 'bsa_ndt_disp_guides_v1';
    const NDT_GUIDE_SNAP_PX = 28;      // 화면에서 이 거리 안이면 선에 붙음
    const NDT_GUIDE_CORNER_PX = 16;    // 교차점·끝점은 이 거리 안이면 그 점으로
    const NDT_GUIDE_ORTHO_DEG = 4;     // 선 그을 때 가로·세로에서 이만큼 안쪽이면 딱 맞춤
    let ndtGuideDrawMode = false;      // 「가이드선」 그리기 모드
    let ndtGuideSnapOn = true;         // 「선에 붙이기」
    let ndtGuideDraft = null;          // 긋는 중 { x1, y1, x2, y2, sx, sy } (sx·sy = 누른 화면 좌표)
    let ndtGuideHover = null;          // PC 마킹 모드에서 붙을 자리 미리보기 { x, y }
    let _ndtGuideCache = null;

    function ndtGuideStoreAll() {
        if (_ndtGuideCache) return _ndtGuideCache;
        let all = {};
        try {
            const raw = localStorage.getItem(NDT_GUIDE_STORE_KEY);
            if (raw) all = JSON.parse(raw) || {};
        } catch (_e) { all = {}; }
        _ndtGuideCache = (all && typeof all === 'object') ? all : {};
        return _ndtGuideCache;
    }
    function ndtGuideFloorKey() {
        return `${state.currentBuildingId}_${state.currentFloor}`;
    }
    function getNdtGuides() {
        const list = ndtGuideStoreAll()[ndtGuideFloorKey()];
        return Array.isArray(list) ? list : [];
    }
    function saveNdtGuides(list) {
        const all = ndtGuideStoreAll();
        const key = ndtGuideFloorKey();
        if (list && list.length) all[key] = list;
        else delete all[key];
        try { localStorage.setItem(NDT_GUIDE_STORE_KEY, JSON.stringify(all)); } catch (_e) { /* 저장 못 해도 이번 화면에서는 씀 */ }
        syncNdtGuideButtons();
    }
    function isNdtDispCategory() {
        return currentNdtCategory === '변위' || currentNdtCategory === '부재변위';
    }
    function ndtGuidePxToImg(px) {
        return px / Math.max(ndtView.scale || 1, 0.0001);
    }

    /** 점 (x,y)에서 선분에 내린 수선의 발(선분 안으로 묶음) */
    function ndtGuideProject(g, x, y) {
        const dx = g.x2 - g.x1;
        const dy = g.y2 - g.y1;
        const len2 = dx * dx + dy * dy;
        if (len2 < 1e-9) return { x: g.x1, y: g.y1, d: Math.hypot(x - g.x1, y - g.y1) };
        let t = ((x - g.x1) * dx + (y - g.y1) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        const px = g.x1 + t * dx;
        const py = g.y1 + t * dy;
        return { x: px, y: py, d: Math.hypot(x - px, y - py) };
    }
    function ndtGuideIntersect(a, b) {
        const d1x = a.x2 - a.x1, d1y = a.y2 - a.y1;
        const d2x = b.x2 - b.x1, d2y = b.y2 - b.y1;
        const den = d1x * d2y - d1y * d2x;
        if (Math.abs(den) < 1e-9) return null;
        const t = ((b.x1 - a.x1) * d2y - (b.y1 - a.y1) * d2x) / den;
        const u = ((b.x1 - a.x1) * d1y - (b.y1 - a.y1) * d1x) / den;
        if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
        return { x: a.x1 + t * d1x, y: a.y1 + t * d1y };
    }

    /** 가까운 가이드선 위 자리. 붙을 선이 없으면 null */
    function findNdtGuideSnap(x, y) {
        const guides = getNdtGuides();
        if (!guides.length) return null;
        const cornerR = ndtGuidePxToImg(NDT_GUIDE_CORNER_PX);
        const snapR = ndtGuidePxToImg(NDT_GUIDE_SNAP_PX);
        // 1) 교차점·끝점
        let best = null;
        const consider = (p, kind) => {
            const d = Math.hypot(x - p.x, y - p.y);
            if (d <= cornerR && (!best || d < best.d)) best = { x: p.x, y: p.y, d, kind };
        };
        for (let i = 0; i < guides.length; i++) {
            consider({ x: guides[i].x1, y: guides[i].y1 }, 'end');
            consider({ x: guides[i].x2, y: guides[i].y2 }, 'end');
            for (let j = i + 1; j < guides.length; j++) {
                const ip = ndtGuideIntersect(guides[i], guides[j]);
                if (ip) consider(ip, 'cross');
            }
        }
        if (best) return best;
        // 2) 선 위 수선의 발
        guides.forEach((g) => {
            const p = ndtGuideProject(g, x, y);
            if (p.d <= snapR && (!best || p.d < best.d)) best = { x: p.x, y: p.y, d: p.d, kind: 'line' };
        });
        return best;
    }

    /** 지점 좌표를 가이드선에 붙인다(끄기·Alt·선 없음이면 그대로) */
    function snapNdtDispCoords(x, y, ev) {
        if (!ndtGuideSnapOn || !isNdtDispCategory()) return { x, y, snapped: false };
        if (ev && ev.altKey) return { x, y, snapped: false };
        const s = findNdtGuideSnap(x, y);
        return s ? { x: s.x, y: s.y, snapped: true } : { x, y, snapped: false };
    }

    /** 선 긋는 중: 가로·세로 가까우면 딱 맞추고, 끝을 다른 선의 끝점·교차점에 붙인다 */
    function updateNdtGuideDraft(x, y, ev) {
        if (!ndtGuideDraft) return;
        let ex = x, ey = y;
        const s = findNdtGuideSnap(ex, ey);
        const onCorner = !!(s && s.kind !== 'line');
        if (onCorner) { ex = s.x; ey = s.y; }
        const dx = ex - ndtGuideDraft.x1;
        const dy = ey - ndtGuideDraft.y1;
        const len = Math.hypot(dx, dy);
        if (len > 0 && !onCorner) {
            const ang = Math.atan2(dy, dx) * 180 / Math.PI;
            const step = (ev && ev.shiftKey) ? 15 : 90;
            const near = Math.round(ang / step) * step;
            if (step === 15 || Math.abs(ang - near) <= NDT_GUIDE_ORTHO_DEG) {
                const rad = near * Math.PI / 180;
                ex = ndtGuideDraft.x1 + Math.cos(rad) * len;
                ey = ndtGuideDraft.y1 + Math.sin(rad) * len;
            }
        }
        ndtGuideDraft.x2 = ex;
        ndtGuideDraft.y2 = ey;
        drawNdtCanvas();
    }

    function beginNdtGuideDraft(x, y, clientX, clientY) {
        const s = findNdtGuideSnap(x, y);
        const sx = s ? s.x : x;
        const sy = s ? s.y : y;
        ndtGuideDraft = { x1: sx, y1: sy, x2: sx, y2: sy, sx: clientX, sy: clientY, rawX: x, rawY: y };
        drawNdtCanvas();
    }

    function cancelNdtGuideDraft() {
        if (!ndtGuideDraft) return;
        ndtGuideDraft = null;
        drawNdtCanvas();
    }

    /** 손을 뗐다: 끌었으면 선 추가, 그냥 눌렀으면 그 자리 선 지우기 */
    function finishNdtGuideDraft(clientX, clientY) {
        const d = ndtGuideDraft;
        ndtGuideDraft = null;
        if (!d) return;
        const moved = Math.hypot((clientX || 0) - d.sx, (clientY || 0) - d.sy);
        const lenPx = Math.hypot(d.x2 - d.x1, d.y2 - d.y1) * (ndtView.scale || 1);
        if (moved < 8 || lenPx < 10) {
            const guides = getNdtGuides().slice();
            const r = ndtGuidePxToImg(14);
            let hitIdx = -1, hitD = Infinity;
            guides.forEach((g, i) => {
                const p = ndtGuideProject(g, d.rawX, d.rawY);
                if (p.d <= r && p.d < hitD) { hitD = p.d; hitIdx = i; }
            });
            if (hitIdx >= 0) {
                guides.splice(hitIdx, 1);
                saveNdtGuides(guides);
                window.showToast('가이드선을 지웠습니다.', 'info', 1600);
            } else {
                window.showToast('도면을 누른 채 끌어서 가이드선을 그으세요 (선을 한 번 누르면 지워짐)', 'info', 2400);
            }
            drawNdtCanvas();
            return;
        }
        const guides = getNdtGuides().slice();
        guides.push({ x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2 });
        saveNdtGuides(guides);
        drawNdtCanvas();
        if (guides.length === 1) {
            window.showToast('가이드선을 그렸습니다. 「가이드선」을 다시 눌러 끄고 마킹하면 지점이 선 위로 붙습니다.', 'success', 3200);
        }
    }

    function syncNdtGuideButtons() {
        const isDisp = isNdtDispCategory();
        const has = isDisp && getNdtGuides().length > 0;
        document.querySelectorAll('.ndt-guide-draw-btn').forEach((el) => {
            el.hidden = !isDisp;
            el.disabled = !isDisp;
            el.classList.toggle('active', isDisp && ndtGuideDrawMode);
            el.setAttribute('aria-pressed', isDisp && ndtGuideDrawMode ? 'true' : 'false');
        });
        document.querySelectorAll('.ndt-guide-snap-btn').forEach((el) => {
            el.hidden = !has;
            el.disabled = !has;
            el.classList.toggle('active', ndtGuideSnapOn);
            el.setAttribute('aria-pressed', ndtGuideSnapOn ? 'true' : 'false');
            const st = el.querySelector('.toolbar-toggle-state');
            if (st) st.textContent = ndtGuideSnapOn ? 'ON' : 'OFF';
        });
        document.querySelectorAll('.ndt-guide-clear-btn').forEach((el) => {
            el.hidden = !has;
            el.disabled = !has;
        });
    }

    window.toggleNdtGuideDrawMode = function(force) {
        if (!isNdtDispCategory()) return;
        const next = typeof force === 'boolean' ? force : !ndtGuideDrawMode;
        ndtGuideDrawMode = next;
        ndtGuideDraft = null;
        ndtGuideHover = null;
        if (next) {
            if (typeof window.setNdtMode === 'function') window.setNdtMode('MARK');
            window.showToast('가이드선: 도면을 누른 채 끌어 직선을 그으세요 (가로·세로 자동 맞춤, Shift=15°). 선을 한 번 누르면 지웁니다.', 'info', 3600);
        } else if (getNdtGuides().length) {
            window.showToast('마킹 모드 — 지점이 가이드선 위로 붙어 찍힙니다 (Alt 누르면 안 붙음)', 'info', 2600);
        }
        const canvas = document.getElementById('ndtCanvas');
        if (canvas) canvas.style.cursor = 'crosshair';
        syncNdtGuideButtons();
        drawNdtCanvas();
    };

    window.toggleNdtGuideSnap = function() {
        ndtGuideSnapOn = !ndtGuideSnapOn;
        ndtGuideHover = null;
        syncNdtGuideButtons();
        drawNdtCanvas();
        window.showToast(ndtGuideSnapOn ? '선에 붙이기 켬' : '선에 붙이기 끔 — 누른 자리 그대로 찍힙니다', 'info', 1800);
    };

    window.clearNdtGuides = async function() {
        const n = getNdtGuides().length;
        if (!n) return;
        if (!await window.confirmDelete(`이 층의 가이드선 ${n}개를 모두 지울까요? (찍은 지점은 그대로)`)) return;
        saveNdtGuides([]);
        ndtGuideHover = null;
        drawNdtCanvas();
    };

    /** 다른 항목으로 바꿀 때·Esc: 그리기 모드를 끈다 */
    function resetNdtGuideDrawMode() {
        ndtGuideDrawMode = false;
        ndtGuideDraft = null;
        ndtGuideHover = null;
        syncNdtGuideButtons();
    }

    /** 도면 위(그림 좌표계 ctx)에 가이드선 그리기 */
    function drawNdtGuides(ctx) {
        if (!isNdtDispCategory()) return;
        const guides = getNdtGuides();
        const sc = Math.max(ndtView.scale || 1, 0.0001);
        const px = (v) => v / sc;
        let ghost = ndtGuideHover;
        if (!ghost && isNdtDisplacementMarking && window._ndtDispMarkCoords && !ndtGuideDrawMode) {
            const s = snapNdtDispCoords(window._ndtDispMarkCoords.x, window._ndtDispMarkCoords.y);
            if (s.snapped) ghost = s;
        }
        if (!guides.length && !ndtGuideDraft && !ghost) return;
        ctx.save();
        ctx.lineCap = 'round';
        const strokeGuide = (g, draft) => {
            const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
            const len = Math.hypot(dx, dy) || 1;
            const ext = px(14);   // 양끝 살짝 연장(보기 좋게)
            const ux = dx / len, uy = dy / len;
            const col = draft ? 'rgba(0, 140, 255, 0.95)' : 'rgba(0, 160, 210, 0.85)';
            ctx.strokeStyle = col;
            ctx.lineWidth = px(draft ? 2 : 1.5);
            ctx.setLineDash([px(8), px(5)]);
            ctx.beginPath();
            ctx.moveTo(g.x1 - ux * ext, g.y1 - uy * ext);
            ctx.lineTo(g.x2 + ux * ext, g.y2 + uy * ext);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = col;
            [[g.x1, g.y1], [g.x2, g.y2]].forEach(([x, y]) => {
                ctx.beginPath();
                ctx.arc(x, y, px(3), 0, Math.PI * 2);
                ctx.fill();
            });
        };
        guides.forEach(g => strokeGuide(g, false));
        if (ndtGuideDraft) strokeGuide(ndtGuideDraft, true);
        if (ghost) {
            ctx.strokeStyle = 'rgba(0, 140, 255, 1)';
            ctx.fillStyle = 'rgba(0, 140, 255, 0.18)';
            ctx.lineWidth = px(2);
            ctx.beginPath();
            ctx.arc(ghost.x, ghost.y, px(9), 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(ghost.x - px(4), ghost.y); ctx.lineTo(ghost.x + px(4), ghost.y);
            ctx.moveTo(ghost.x, ghost.y - px(4)); ctx.lineTo(ghost.x, ghost.y + px(4));
            ctx.stroke();
        }
        ctx.restore();
    }

    /** PC 마우스 오버: 마킹 모드면 붙을 자리를 미리 보여 준다 */
    function updateNdtGuideHover(x, y, ev) {
        let next = null;
        if (isNdtDispCategory() && ndtMode === 'MARK' && !ndtGuideDrawMode) {
            const s = snapNdtDispCoords(x, y, ev);
            if (s.snapped) next = { x: s.x, y: s.y };
        }
        const same = (!next && !ndtGuideHover)
            || (next && ndtGuideHover && Math.abs(next.x - ndtGuideHover.x) < 0.01 && Math.abs(next.y - ndtGuideHover.y) < 0.01);
        if (same) return;
        ndtGuideHover = next;
        drawNdtCanvas();
    }

    // 수직변위/부재변위 그룹의 라벨 박스/포인트 원 히트테스트
    function findNdtDisplacementHit(vx, vy, opts) {
        const boxOnly = !!(opts && opts.boxOnly);
        const groups = getCurrentFloorDisplacementGroups(currentNdtCategory);
        const viewScale = getMapCanvasViewScale();
        const minMouseRadiusImg = 18 / viewScale; // 화면상 최소 18px 반경 (지름 36px 클릭 영역 확보)
        const counterAngle = ndtRotationAngle === 90 ? -90 : (ndtRotationAngle === 180 ? -180 : (ndtRotationAngle === 270 ? -270 : 0));
        const rotRad = (counterAngle * Math.PI) / 180;

        const dispCands = []; // 2026-10-21 박스 먼저(고른 구역 먼저) — pickNdtBoxFirst
        for (let i = groups.length - 1; i >= 0; i--) {
            const group = groups[i];
            const dispCand = { key: group.id ? ndtDispSelKey(group.id) : '', group, box: false, tipDist: Infinity, point: null };
            const groupSize = getStyleSize(group.category === '부재변위' ? 'ndtMemberDisp' : 'ndtSettlement');
            const pinScale = groupSize.pin || 1;
            const ptHitRadius = Math.max(16 * pinScale, minMouseRadiusImg);

            // 포인트 원과 (01) 번호 라벨 히트테스트 (포인트 우선) — boxOnly(터치 박스 먼저)면 건너뜀
            for (let j = boxOnly ? -1 : group.points.length - 1; j >= 0; j--) {
                const p = group.points[j];
                const distDot = Math.hypot(vx - p.x, vy - p.y);
                
                // (01) 라벨 위치: drawNdtDisplacementGroup에서 r + 2*pinScale 아래에 baseline 'top'으로 그려짐
                const labelDist = (5 + 8) * pinScale;
                const labelX = p.x - labelDist * Math.sin(rotRad);
                const labelY = p.y + labelDist * Math.cos(rotRad);
                const distLabel = Math.hypot(vx - labelX, vy - labelY);

                if (distDot <= ptHitRadius || distLabel <= ptHitRadius) {
                    const dd = Math.min(distDot, distLabel);
                    if (dd < dispCand.tipDist) { dispCand.tipDist = dd; dispCand.point = p; }
                }
            }

            const bx = group.boxX !== undefined ? group.boxX : (group.points[0] ? group.points[0].x : 100);
            const by = group.boxY !== undefined ? group.boxY : (group.points[0] ? group.points[0].y : 100);
            const groupStyleKey = group.category === '부재변위' ? 'ndtMemberDisp' : 'ndtSettlement';
            let groupNoStr = formatPinNumberLabel(group.groupNo || 'NO.01', groupStyleKey);
            const groupDim = measurePinBoxDimensions(state.ctx || null, groupNoStr, groupSize.pin, 1);
            dispCand.box = isPointInsideMarkBox(vx, vy, bx, by, groupDim.w, groupDim.h, ndtRotationAngle || 0);
            if (dispCand.box || dispCand.point) dispCands.push(dispCand);
        }
        const pick = pickNdtBoxFirst(dispCands);
        if (!pick) return null;
        const dc = dispCands[pick.index];
        return pick.part === 'box' ? { type: 'box', group: dc.group } : { type: 'point', group: dc.group, point: dc.point };
    }

    function setupNdtCanvas() {
        const canvas = document.getElementById('ndtCanvas');
        if (!canvas) return;
        resizeNdtCanvas();
        loadFloorNdtDrawing();
        initNdtEvents();
    }

    function resizeNdtCanvas() {
        const container = document.getElementById('ndtCanvasContainer');
        const canvas = document.getElementById('ndtCanvas');
        if (!canvas || !container) return;

        const prevFit = getNdtFitScale();
        const prevScale = ndtView.scale || 1;
        const prevZoomVsFit = prevFit > 0 ? prevScale / prevFit : 1;
        const preserveZoom = !!(ndtBgImage && prevZoomVsFit > 1.05);
        const oldScale = prevScale;
        const oldOffX = ndtView.offsetX;
        const oldOffY = ndtView.offsetY;
        const oldCw = window._ndtCanvasCssW || canvas.clientWidth || 800;
        const oldCh = window._ndtCanvasCssH || canvas.clientHeight || 600;
        const focalX = oldCw / 2;
        const focalY = oldCh / 2;
        const imgX = (focalX - oldOffX) / Math.max(oldScale, 0.001);
        const imgY = (focalY - oldOffY) / Math.max(oldScale, 0.001);

        let cssW = container.clientWidth || container.offsetWidth || (window.innerWidth - 40);
        let cssH = container.clientHeight || container.offsetHeight;
        const isMobile = layoutIsMobileWidth();
        if (cssH <= 50) cssH = isMobile ? 360 : 420;

        cssW = Math.max(1, Math.floor(cssW));
        cssH = Math.max(1, Math.floor(cssH));
        const dpr = getSafeCanvasDpr(cssW, cssH);
        const bw = Math.max(1, Math.round(cssW * dpr));
        const bh = Math.max(1, Math.round(cssH * dpr));

        canvas.style.width = cssW + 'px';
        canvas.style.height = cssH + 'px';
        if (canvas.width !== bw || canvas.height !== bh) {
            canvas.width = bw;
            canvas.height = bh;
        }
        window._ndtCanvasDpr = dpr;
        window._ndtCanvasCssW = cssW;
        window._ndtCanvasCssH = cssH;

        if (preserveZoom) {
            const lim = getNdtViewScaleLimits();
            const fit = getNdtFitScale();
            const newScale = Math.min(Math.max(fit * prevZoomVsFit, lim.min), lim.max);
            const newFocalX = cssW / 2;
            const newFocalY = cssH / 2;
            ndtView.scale = newScale;
            ndtView.offsetX = newFocalX - imgX * newScale;
            ndtView.offsetY = newFocalY - imgY * newScale;
            const zoomTxt = document.getElementById('ndtZoomScaleText');
            if (zoomTxt) zoomTxt.textContent = formatNdtZoomLabel();
        }

        drawNdtCanvas();
    }

    /**
     * 비파괴 도면 그림을 바꾼다. 맞춤은 층이나 도면 크기가 바뀔 때만 — 같은 도면의 화질 교체·진하게·
     * 탭 복귀에 쓰던 확대·위치를 맞춤으로 되돌리지 않는다.
     */
    let _ndtFitDrawingSig = '';
    // 도면 회전은 층(도면 키)마다 따로 — 세로 도면에서 자동으로 돌린 90°가 다른 층·건물로 따라가지 않게
    const _ndtRotationByKey = new Map();
    let _ndtRotationKey = '';
    /** 「지금 방향을 0도로」로 세로를 기본으로 정한 층 — 비파괴에서도 저절로 눕히지 않는다(전용 도면은 따로) */
    function isNdtFloorUprightFixed(key) {
        if (!key || currentNdtCustomDrawingSrc(key)) return false;
        const log = (state.floorAlignLog || {})[key] || [];
        return log.some((e) => e && e.rot0);
    }
    /** 이 층 비파괴 화면이 지금 몇 도로 돌아가 있나(안 열어 봤으면 열 때 저절로 정해질 각도) */
    function ndtRotationForFloor(key, w, h) {
        const rotKey = `${key}|${h > w * 1.15 ? 'P' : 'L'}`;
        if (_ndtRotationByKey.has(rotKey)) return _ndtRotationByKey.get(rotKey) || 0;
        return h > w * 1.15 && !isNdtFloorUprightFixed(key) ? 90 : 0;
    }
    function resetNdtRotationForFloor(key) {
        ['P', 'L'].forEach((k) => _ndtRotationByKey.set(`${key}|${k}`, 0));
        if (_ndtRotationKey.indexOf(`${key}|`) === 0) { _ndtRotationKey = ''; _ndtFitDrawingSig = ''; }
    }
    function applyNdtBackgroundImage(img, key) {
        ndtBgImage = img;
        let autoRotated = false;
        const isPortrait = img.naturalHeight > img.naturalWidth * 1.15;
        // 같은 층이라도 비파괴 전용 도면과 층 도면의 방향이 다를 수 있어 방향까지 키에 넣는다(화질 티어가 바뀌어도 방향은 같음)
        const rotKey = key ? `${key}|${isPortrait ? 'P' : 'L'}` : '';
        if (rotKey && rotKey !== _ndtRotationKey) {
            _ndtRotationKey = rotKey;
            ndtRotationAngle = _ndtRotationByKey.has(rotKey) ? _ndtRotationByKey.get(rotKey) : 0;
        }
        // 이 층에서 아직 회전을 정한 적이 없을 때만 세로 도면을 자동으로 눕힌다(사용자가 0°로 되돌린 층은 그대로)
        if (!(rotKey && _ndtRotationByKey.has(rotKey))
            && !isNdtFloorUprightFixed(key)
            && isPortrait && (ndtRotationAngle === undefined || ndtRotationAngle === 0)) {
            ndtRotationAngle = 90;
            autoRotated = true;
        }
        if (rotKey) _ndtRotationByKey.set(rotKey, ndtRotationAngle || 0);
        const dims = getNdtDrawingDims();
        const sig = `${key}|${dims.w}x${dims.h}`;
        if (autoRotated || sig !== _ndtFitDrawingSig) {
            _ndtFitDrawingSig = sig;
            fitNdtCanvas();
        }
        drawNdtCanvas();
    }

    function loadFloorNdtDrawing() {
        const key = `${state.currentBuildingId}_${state.currentFloor}`;
        const ref = ndtDrawingRefFor(key);
        if (ref && ref.id && _ndtImageLoadedId[key] !== ref.id) {
            // 다른 기기가 넣었거나 새로고침 뒤 — 받아 오면 다시 그린다(그 사이엔 층 도면)
            ensureNdtCustomDrawingLoaded(key).then((url) => {
                if (url && `${state.currentBuildingId}_${state.currentFloor}` === key) loadFloorNdtDrawing();
            });
        }
        const customImg = currentNdtCustomDrawingSrc(key);
        const src = customImg || state.bgImage?.src;

        if (src) {
            const img = new Image();
            img.onload = () => applyNdtBackgroundImage(img, key);
            img.src = src;
        } else if (state.bgImage) {
            applyNdtBackgroundImage(state.bgImage, key);
        } else {
            ndtBgImage = null;
            drawNdtCanvas();
        }
    }

    /**
     * 비파괴 도면의 좌표 기준 크기. 층 도면은 결함위치도와 같은 기준(floorPlanRef)을 쓴다 —
     * 받은 그림(티어)의 픽셀 크기를 쓰면 새로고침 뒤 다른 크기 그림이 오는 순간 마킹이 어긋난다.
     * 비파괴 전용 도면은 층 도면과 별개의 그림이라 그 그림 크기가 기준이다.
     */
    function getNdtDrawingDims() {
        const key = `${state.currentBuildingId}_${state.currentFloor}`;
        if (ndtBgImage && currentNdtCustomDrawingSrc(key)) {
            return { w: ndtBgImage.naturalWidth || ndtBgImage.width || 1200, h: ndtBgImage.naturalHeight || ndtBgImage.height || 700 };
        }
        if (ndtBgImage) return getFloorPlanDisplayDims();
        return { w: 1200, h: 700 };
    }

    window.fitNdtCanvas = function() {
        const canvas = document.getElementById('ndtCanvas');
        if (!canvas) return;
        const cw = window._ndtCanvasCssW || canvas.clientWidth || canvas.width;
        const ch = window._ndtCanvasCssH || canvas.clientHeight || canvas.height;
        const { w: imgW, h: imgH } = getNdtDrawingDims();

        const isRotated = (ndtRotationAngle === 90 || ndtRotationAngle === 270);
        const drawW = isRotated ? imgH : imgW;
        const drawH = isRotated ? imgW : imgH;

        ndtView.scale = getNdtFitScale();
        ndtView.offsetX = Math.max(20, (cw - drawW * ndtView.scale) / 2);
        ndtView.offsetY = Math.max(20, (ch - drawH * ndtView.scale) / 2);

        const zoomTxt = document.getElementById('ndtZoomScaleText');
        if (zoomTxt) zoomTxt.textContent = formatNdtZoomLabel();
        drawNdtCanvas();
    };

    function getNdtFitScale() {
        const canvas = document.getElementById('ndtCanvas');
        const cw = window._ndtCanvasCssW || canvas?.clientWidth || canvas?.width || 800;
        const ch = window._ndtCanvasCssH || canvas?.clientHeight || canvas?.height || 600;
        const { w: imgW, h: imgH } = getNdtDrawingDims();
        const isRotated = (ndtRotationAngle === 90 || ndtRotationAngle === 270);
        const drawW = isRotated ? imgH : imgW;
        const drawH = isRotated ? imgW : imgH;
        if (drawW <= 0 || drawH <= 0) return 1;
        return Math.min((cw - 40) / drawW, (ch - 40) / drawH, 1.2);
    }

    function getNdtZoomVsFitPercent() {
        const fit = getNdtFitScale();
        const scale = Math.max(ndtView.scale || 1, 0.001);
        return Math.round((scale / Math.max(fit, 0.001)) * 100);
    }

    function formatNdtZoomLabel() {
        return `${getNdtZoomVsFitPercent()}%`;
    }

    function getNdtViewScaleLimits() {
        const lim = getViewScaleLimits(getNdtFitScale);
        // 벡터로 그리는 DXF 도면은 확대해도 안 깨지므로 결함위치도처럼 깊이 확대
        if (ndtBgImage && getNdtDxfViewModel()) lim.max = Math.max(lim.max, Math.max(getNdtFitScale() || 0.05, 0.05) * VIEW_MAX_ZOOM_VS_FIT_DXF);
        return lim;
    }

    /**
     * 2026-11-26 비파괴 탭도 DXF 도면은 그림 대신 선·글자를 지금 배율로 직접 그린다(결함위치도와 같은 js/core/dxf-view.js).
     * 층 도면 = 결함위치도가 읽어 둔 층 모델 / DXF로 올린 비파괴 전용 도면 = 그 원본에서 읽은 모델(뒤에서 읽고 다 되면 다시 그림)
     */
    const _ndtDxfModelReq = {};
    const _ndtDxfModelReady = {};
    function getNdtDxfViewModel() {
        const V = window.BSA && window.BSA.dxfView;
        if (!V || typeof V.getModel !== 'function' || (window.BSA_PDF_VECTOR && window.BSA_PDF_VECTOR.dxfLiveView === false)) return null;
        const key = `${state.currentBuildingId}_${state.currentFloor}`;
        if (!currentNdtCustomDrawingSrc(key)) return getDxfViewModelForCurrentFloor();
        const ref = ndtDrawingRefFor(key);
        if (!ref || !ref.id || !ref.pdfId) return null;
        if (_ndtDxfModelReady[key] === ref.pdfId) return V.getModel(`ndt_${key}`);
        if (_ndtDxfModelReq[key] !== ref.pdfId && typeof window.getNdtCustomDxfModel === 'function') {
            const pdfId = ref.pdfId;
            _ndtDxfModelReq[key] = pdfId;
            window.getNdtCustomDxfModel(key).then((m) => {
                const now = ndtDrawingRefFor(key);
                if (!m || !now || now.pdfId !== pdfId) return;
                _ndtDxfModelReady[key] = pdfId;
                if (`${state.currentBuildingId}_${state.currentFloor}` === key) drawNdtCanvas();
            }).catch(() => {});
        }
        return null;
    }

    function shouldAutoFitNdtView() {
        const fit = getNdtFitScale();
        return (ndtView.scale || 1) <= fit * 1.08;
    }
    /** 지금 도면을 확대해 둔 상태인가 — 탭에 다시 들어올 때 맞춤으로 되돌릴지 정한다 */
    window.isNdtViewZoomedIn = function() {
        const dims = getNdtDrawingDims();
        const sig = `${state.currentBuildingId}_${state.currentFloor}|${dims.w}x${dims.h}`;
        return sig === _ndtFitDrawingSig && !shouldAutoFitNdtView();
    };

    window.zoomNdtCanvas = function(factor, focalX, focalY) {
        const canvas = document.getElementById('ndtCanvas');
        let fx = focalX;
        let fy = focalY;
        if (fx == null && canvas) {
            fx = (window._ndtCanvasCssW || canvas.clientWidth || canvas.width) / 2;
            fy = (window._ndtCanvasCssH || canvas.clientHeight || canvas.height) / 2;
        }
        if (fx != null && fy != null) {
            applyFocalZoom(ndtView, fx, fy, factor, undefined, undefined, getNdtFitScale);
        } else {
            const lim = getNdtViewScaleLimits();
            ndtView.scale = Math.min(Math.max(lim.min, ndtView.scale * factor), lim.max);
        }
        const zoomTxt = document.getElementById('ndtZoomScaleText');
        if (zoomTxt) zoomTxt.textContent = formatNdtZoomLabel();
        drawNdtCanvas();
    };

    window.rotateNdtDrawing = function() {
        ndtRotationAngle = (ndtRotationAngle + 90) % 360;
        if (_ndtRotationKey) _ndtRotationByKey.set(_ndtRotationKey, ndtRotationAngle);
        fitNdtCanvas();
        drawNdtCanvas();
    };

    window.setNdtMode = function(mode) {
        ndtMode = mode;
        if (mode !== 'MARK' && (ndtGuideDrawMode || ndtGuideHover)) resetNdtGuideDrawMode();
        const btnPan = document.getElementById('btnNdtModePan');
        const btnMark = document.getElementById('btnNdtModeMark');
        if (btnPan) btnPan.classList.toggle('active', mode === 'PAN');
        if (btnMark) btnMark.classList.toggle('active', mode === 'MARK');
        document.querySelectorAll('#mobileNdtSideRail .mobile-rail-btn[data-ndt-mode]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.ndtMode === mode);
        });
        const canvas = document.getElementById('ndtCanvas');
        if (canvas) canvas.style.cursor = mode === 'MARK' ? 'crosshair' : 'default';
    };

    window.getNdtCategory = function() { return currentNdtCategory; };
    window.setNdtCategory = function(cat) {
        if (cat !== '균열모니터' && typeof closeNdtCrackMonitorModal === 'function') {
            closeNdtCrackMonitorModal();
        }
        currentNdtCategory = cat;
        setActiveNdtDispGroup(null);
        resetNdtGuideDrawMode();
        selectedNdtIds.clear();
        updateNdtSelectionBar();
        const catMap = { '실측': 'Dim', '강도': 'Strength', '탄산화': 'Carb', '기울기': 'Tilt', '변위': 'Vert', '부재변위': 'MemberDisp', '내화피복': 'Fireproof', '균열모니터': 'CrackMonitor' };
        Object.values(catMap).forEach(id => {
            const btn = document.getElementById(`btnNdtCat${id}`);
            if (btn) btn.classList.remove('active');
        });
        const activeBtn = document.getElementById(`btnNdtCat${catMap[cat]}`);
        if (activeBtn) activeBtn.classList.add('active');
        document.querySelectorAll('#tab-ndt .ndt-cat-rail-btn[data-ndt-cat], #tab-ndt .ndt-touch-cat-btn[data-ndt-cat]').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-ndt-cat') === cat);
        });
        if (typeof renderNdtSummaryTable === 'function') renderNdtSummaryTable();
        if (typeof drawNdtCanvas === 'function') drawNdtCanvas();
        if (typeof window.syncBulkStyleSlidersUi === 'function') window.syncBulkStyleSlidersUi();
        if (typeof syncNdtTiltRotateButtons === 'function') syncNdtTiltRotateButtons();
        if (typeof syncNdtDispUndoButton === 'function') syncNdtDispUndoButton();
        const hintSpan = document.querySelector('#ndtCanvasHintText span');
        if (hintSpan) {
            if (cat === '균열모니터') {
                hintSpan.textContent = '[📍 마킹] 모드에서 게이지 설치 위치를 도면에 찍으면 새 균열 게이지가 만들어지고 측정 팝업이 열립니다 (드래그하면 지시선)';
            } else {
                hintSpan.textContent = '[📍 NDT 위치 마킹] 비파괴 조사 측정 위치를 도면에 표시하세요';
            }
        }
    };

    let _ndtDrawRafId = 0;
    // ---- 2026-12-17 데이터를 다 안 넣은 비파괴 마킹 = 무지개색 ----
    // 비파괴 도면 화면에서만(paintNdtCanvas) 마킹 밑에 깐다 — 보고서·한글·PDF·출력용 그림은 drawNdtPin만 쓰므로 원래 색 그대로.
    const NDT_RAINBOW = ['#ff0033', '#ff8a00', '#ffe600', '#00d84a', '#00c8ff', '#2b4dff', '#c800ff'];

    /** 2 = 부재 종류·치수(측정값)가 빔(1순위), 1 = 위치·설계값 등만 빔(2순위), 0 = 다 넣음 */
    function ndtItemMissingLevel(item) {
        if (!item) return 0;
        const blank = (v) => v === undefined || v === null || String(v).trim() === '' || String(v).trim() === '-';
        const pos = (v) => Number.isFinite(parseFloat(v)) && parseFloat(v) > 0;
        const num = (v) => !blank(v) && Number.isFinite(parseFloat(String(v).replace(/[^0-9.-]/g, '')));
        const cat = item.category || '강도';
        const noMember = blank(item.component);
        const noLocation = blank(item.location);
        if (cat === '실측') {
            if (noMember) return 2;
            const kind = (item.measureDimMode === 'rc' || !item.measureDimMode) ? getNdtMeasureDimKind(item.component) : item.measureDimMode;
            let measured; let design;
            if (kind === 'steel') {
                const m = resolveNdtSteelMeasuredFromItem(item);
                measured = [m.web, m.flange, m.webWidth, m.flangeWidth].every(pos);
                design = [item.designWeb, item.designFlange, item.designWebWidth, item.designFlangeWidth].every(pos);
            } else {
                const single = kind === 'thickness' || kind === 'circle';
                const w = blank(item.measuredWidth) && item.measureOneSide !== 'secondary' ? item.avgValue : item.measuredWidth;
                // 「이쪽만 측정」이면 안 잰 쪽은 빈 게 맞다
                measured = (item.measureOneSide === 'secondary' || pos(w)) && (single || item.measureOneSide === 'primary' || pos(item.measuredDepth));
                design = pos(item.designWidth) && (single || pos(item.designDepth));
            }
            if (!measured) return 2;
            return (!design || noLocation) ? 1 : 0;
        }
        if (cat === '강도') {
            const slots = Array.isArray(item.strengthSlots) && item.strengthSlots.length
                ? item.strengthSlots : [{ location: item.location, readings: item.strengthReadings }];
            if (noMember || slots.some((sl) => !((sl && sl.readings) || []).some(num))) return 2;
            return (!pos(item.designStrength) || slots.some((sl) => blank(sl.location) && noLocation)) ? 1 : 0;
        }
        if (cat === '탄산화') {
            if (noMember || !num(item.carbDepth) || !num(item.carbCover)) return 2; // 깊이 0mm는 정상 값
            return noLocation ? 1 : 0;
        }
        if (cat === '내화피복') {
            const parts = [item.fpFlange, item.fpWeb];
            const done = parts.some((p) => p && (p.readings || []).some(num)) || parts.every((p) => p && p.unavailable);
            if (noMember || !done) return 2;
            return (blank(item.fireproofDesign) || noLocation) ? 1 : 0;
        }
        if (cat === '기울기') {
            if (!num(item.height) || !num(item.avgValue)) return 2;
            return noLocation ? 1 : 0;
        }
        if (cat === '균열모니터') {
            return crackMonitorHasMeasurements(item) ? 0 : 2; // 창만 열어도 생기는 빈 줄은 측정이 아님
        }
        return 0;
    }

    /** 부동침하·부재처짐 구역: 레벨이나 길이가 비면 1순위 */
    function ndtDispGroupMissingLevel(group) {
        if (!group) return 0;
        if ((group.points || []).length < 2 || !ndtDispGroupLevelsComplete(group)) return 2;
        return parseFloat(group.measureLength) > 0 ? 0 : 2;
    }

    /** 무지개 깔개: box = { x, y, w, h, rot(도), k(핀 크기) }, tips = 측정점들 */
    function drawNdtRainbowUnderlay(ctx, box, tips, level, withLeader) {
        if (!level) return;
        const strong = level >= 2;
        const k = box.k;
        const rainbow = (x1, y1, x2, y2) => {
            const g = ctx.createLinearGradient(x1, y1, x2, y2);
            NDT_RAINBOW.forEach((c, i) => g.addColorStop(i / (NDT_RAINBOW.length - 1), c));
            return g;
        };
        ctx.save();
        ctx.setLineDash([]);
        ctx.lineCap = 'round';
        if (strong) {
            (tips || []).forEach((p) => {
                const from = p.from || box; // 실제 지시선이 시작하는 자리
                if (withLeader && Math.hypot(p.x - from.x, p.y - from.y) > 1) {
                    ctx.strokeStyle = rainbow(from.x, from.y, p.x, p.y);
                    ctx.lineWidth = 4 * k;
                    ctx.beginPath();
                    ctx.moveTo(from.x, from.y);
                    ctx.lineTo(p.x, p.y);
                    ctx.stroke();
                }
                const r = p.r || 7.5 * k;
                ctx.fillStyle = rainbow(p.x - r, p.y - r, p.x + r, p.y + r);
                ctx.beginPath();
                ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
                ctx.fill();
            });
        }
        ctx.translate(box.x, box.y);
        if (box.rot) ctx.rotate((box.rot * Math.PI) / 180);
        const pad = (strong ? 4 : 2) * k;
        const hw = box.w / 2;
        const hh = box.h / 2;
        ctx.fillStyle = rainbow(-hw - pad, -hh - pad, hw + pad, hh + pad);
        ctx.fillRect(-hw - pad, -hh - pad, box.w + pad * 2, box.h + pad * 2);
        // 안쪽은 희게 — 번호 글자가 잘 보이게
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-hw, -hh, box.w, box.h);
        ctx.restore();
    }

    function drawNdtItemRainbow(ctx, item) {
        const level = ndtItemMissingLevel(item);
        if (!level) return;
        const f = getNdtPinBoxFrame(ctx, item);
        let tip = {
            x: item.targetX !== undefined ? item.targetX : (item.x !== undefined ? item.x : f.x),
            y: item.targetY !== undefined ? item.targetY : (item.y !== undefined ? item.y : f.y)
        };
        if (item.category === '기울기') {
            const g = getNdtTiltArrowGeometry(item, item.category);
            if (g && g.tip) tip = { x: g.tip.x, y: g.tip.y, from: g.anchor };
        } else {
            // 무지개 선이 마킹의 지시선과 겹치게 — drawNdtPin과 같은 시작점
            const shapeOpts = (item.category === '강도' || item.category === '탄산화')
                ? undefined : { shape: getStyleShape(getNdtStyleKey(item.category || '강도')).shape, scale: f.pinScale };
            tip.from = getPinLeaderBoxAnchor(f.x, f.y, tip.x, tip.y, f.w, f.h, ndtRotationAngle || 0, shapeOpts);
        }
        // 측정점(점·화살촉)보다 살짝만 크게
        tip.r = 5 * getStyleSize(getNdtStyleKey(item.category || '강도')).arrow + 2.5 * f.pinScale;
        drawNdtRainbowUnderlay(ctx, { x: f.x, y: f.y, w: f.w, h: f.h, rot: f.rot, k: f.pinScale }, [tip], level, true);
    }

    function drawNdtDispGroupRainbow(ctx, group) {
        const level = ndtDispGroupMissingLevel(group);
        if (!level) return;
        const styleKey = group.category === '부재변위' ? 'ndtMemberDisp' : 'ndtSettlement';
        const k = getStyleSize(styleKey).pin;
        const pts = group.points || [];
        const first = pts[0] || { x: 100, y: 100 };
        const d = measurePinBoxDimensions(ctx, formatPinNumberLabel(ndtOutputNo(group, group.groupNo || 'NO.01'), styleKey), k, 1);
        // 레벨이 빈 지점만(길이만 빠졌으면 박스만)
        const empty = pts.filter((p) => p && !isNdtDispLevelFilled(p.level));
        drawNdtRainbowUnderlay(ctx, {
            x: group.boxX !== undefined ? group.boxX : first.x,
            y: group.boxY !== undefined ? group.boxY : first.y,
            w: d.w, h: d.h, rot: -(ndtRotationAngle || 0), k
        }, empty, level, false);
    }

    function drawNdtCanvas() {
        requestDrawingCrosshairUpdate();
        if (_ndtDrawRafId) return;
        _ndtDrawRafId = requestAnimationFrame(() => {
            _ndtDrawRafId = 0;
            paintNdtCanvas();
        });
    }

    function paintNdtCanvas() {
        const canvas = document.getElementById('ndtCanvas');
        if (!canvas) return;
        try { updateNdtPrintCropButtons(); } catch (_e) { /* 초기화 전 */ }
        const ctx = canvas.getContext('2d');
        const dpr = window._ndtCanvasDpr || 1;
        const cw = window._ndtCanvasCssW || Math.round(canvas.width / dpr);
        const ch = window._ndtCanvasCssH || Math.round(canvas.height / dpr);

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cw, ch);
        ctx.fillStyle = '#d0d0d0';
        ctx.fillRect(0, 0, cw, ch);

        ctx.save();
        ctx.translate(ndtView.offsetX, ndtView.offsetY);
        ctx.scale(ndtView.scale, ndtView.scale);

        const { w: imgW, h: imgH } = getNdtDrawingDims();

        ctx.save();
        if (ndtRotationAngle === 90) {
            ctx.translate(imgH, 0);
            ctx.rotate((90 * Math.PI) / 180);
        } else if (ndtRotationAngle === 180) {
            ctx.translate(imgW, imgH);
            ctx.rotate((180 * Math.PI) / 180);
        } else if (ndtRotationAngle === 270) {
            ctx.translate(0, imgW);
            ctx.rotate((270 * Math.PI) / 180);
        }

        if (ndtBgImage) {
            const ndtKey = `${state.currentBuildingId}_${state.currentFloor}`;
            const isCustom = !!currentNdtCustomDrawingSrc(ndtKey);
            const darken = isCustom ? null : getFloorDrawingDarken(state.currentBuildingId, state.currentFloor);
            const blitImg = () => ctx.drawImage(ndtBgImage, 0, 0, imgW, imgH);
            const dxfModel = getNdtDxfViewModel();
            let drew = false;
            if (dxfModel) {
                try {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, imgW, imgH);
                    drew = window.BSA.dxfView.drawOnCanvas(ctx, dxfModel, imgW, imgH, {
                        fallback: blitImg,
                        darken: isCustom ? undefined : (blit) => applyFloorDrawingDarken(ctx, darken, blit),
                        requestRedraw: () => drawNdtCanvas()
                    });
                } catch (dxfErr) {
                    console.warn('[DXF 화면] 비파괴 벡터 그리기 실패 — 그림으로 표시', dxfErr);
                    drew = false;
                }
            }
            if (!drew) {
                blitImg();
                if (!isCustom) applyFloorDrawingDarken(ctx, darken, blitImg);
            }
        }

        // Filter NDT pins by current active category tab
        let ndtItems = getCurrentFloorNdtData();
        const currentCat = currentNdtCategory || '실측';
        if (currentCat === '기울기') {
            ndtItems = ndtItems.filter(item => item.category === currentCat);
        } else if (currentCat === '변위' || currentCat === '부재변위') {
            ndtItems = [];
        } else if (currentCat === '균열모니터') {
            // 결함에 연결된 게이지는 그 결함 자리에 게이지 마킹 모양으로(박스 글자 = 게이지 번호 G-01).
            // 2026-12-14 [B72] 결함위치도 핀(drawPin)으로 그리면 결함위치도의 회전각·NO.xx 크기를 써서 비파괴 도면과 어긋났다
            const gaugeProxies = getCurrentFloorDefectGaugeProxies();
            gaugeProxies.forEach((p) => drawNdtItemRainbow(ctx, p));
            gaugeProxies.forEach((p) => drawNdtPin(ctx, p, gaugeProxies));
            // 새 방식: 도면에 직접 찍은 게이지 마킹
            ndtItems = ndtItems.filter(isCrackGaugeNdtItem);
        } else if (currentCat === '실측') {
            ndtItems = ndtItems.filter(item => item.category === '실측');
        } else if (currentCat === '내화피복') {
            ndtItems = ndtItems.filter(item => item.category === '내화피복');
        } else {
            // 강도 / 탄산화 탭: 같은 도면에 함께 표시 (부재 실측은 별도 도면)
            ndtItems = ndtItems.filter(item => ['강도', '탄산화'].includes(item.category));
        }
        ndtItems.forEach((item) => drawNdtItemRainbow(ctx, item)); // 깔개는 모두 먼저 — 옆 마킹을 안 가리게
        ndtItems.forEach(item => {
            drawNdtPin(ctx, item, ndtItems);
            if (item && item.id && selectedNdtIds.has(item.id)) {
                drawNdtSelectionHalo(ctx, item);
            }
        });
        if (currentCat === '변위' || currentCat === '부재변위') {
            drawNdtGuides(ctx);
            getCurrentFloorDisplacementGroups(currentCat).forEach((g) => drawNdtDispGroupRainbow(ctx, g));
            getCurrentFloorDisplacementGroups(currentCat).forEach(g => {
                drawNdtDisplacementGroup(ctx, g);
                if (g && g.id && selectedNdtIds.has(ndtDispSelKey(g.id))) {
                    drawNdtDispSelectionHalo(ctx, g);
                }
            });
        }

        if (isNdtMarqueeSelecting) {
            const x1 = Math.min(ndtMarqueeStartX, ndtMarqueeCurX);
            const y1 = Math.min(ndtMarqueeStartY, ndtMarqueeCurY);
            const x2 = Math.max(ndtMarqueeStartX, ndtMarqueeCurX);
            const y2 = Math.max(ndtMarqueeStartY, ndtMarqueeCurY);
            // 2026-11-17 더함 = 초록, 뺌 = 빨강 (새로 고름은 예전 회색)
            const mqColors = ndtMarqueeMode === 'replace'
                ? { fill: 'rgba(40, 40, 40, 0.12)', stroke: '#2a2a2a' }
                : cadMarqueeColors(ndtMarqueeMode);
            ctx.save();
            ctx.fillStyle = mqColors.fill;
            ctx.strokeStyle = mqColors.stroke;
            ctx.lineWidth = 1.5 / Math.max(ndtView.scale || 1, 0.01);
            ctx.setLineDash([6 / Math.max(ndtView.scale || 1, 0.01), 4 / Math.max(ndtView.scale || 1, 0.01)]);
            ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
            ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
            ctx.restore();
        }
        if (window.measureState && typeof drawMeasureMarks === 'function') drawMeasureMarks(ctx, 'ndt');

        ctx.restore();
        ctx.restore();

        const flTitleEl = document.getElementById('ndtFloorTitle');
        const tblTitleEl = document.getElementById('lblNdtTableTitle');
        const flLabel = window.getFloorLabelFromCode(state.currentFloor);
        if (flTitleEl) flTitleEl.textContent = flLabel;
        if (tblTitleEl) tblTitleEl.textContent = flLabel;
    }

    function getNdtStrengthCarbTypeLabel(cat) {
        if (cat === '강도') return '콘크리트 강도측정';
        if (cat === '탄산화') return '콘크리트 탄산화';
        return cat || '';
    }

    // 외벽 기울기 콜아웃 — 박스 회전(calloutRotation) + 면 수직 화살표(calloutEdge/T/Len)
    function getNdtTiltItemRotation(item, cat) {
        return (cat === '기울기') ? (((item && item.calloutRotation) || 0) % 360 + 360) % 360 : 0;
    }

    function getNdtTiltCalloutLayout(item, cat) {
        const pinScale = getStyleSize(getNdtStyleKey(cat || '기울기')).pin;
        const boxW = 168 * pinScale;
        const boxH = 44 * pinScale;
        const boxX = item.boxX !== undefined ? item.boxX : (item.x || 0);
        const boxY = item.boxY !== undefined ? item.boxY : (item.y || 0);
        const netRotDeg = normalizeDrawingRotation(getNdtTiltItemRotation(item, cat) - (ndtRotationAngle || 0));
        return { boxX, boxY, boxW, boxH, hw: boxW / 2, hh: boxH / 2, pinScale, netRotDeg };
    }

    function ndtTiltWorldToLocal(boxX, boxY, wx, wy, netRotDeg) {
        const dx = wx - boxX;
        const dy = wy - boxY;
        const rad = (-(netRotDeg || 0) * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
    }

    function ndtTiltLocalToWorld(boxX, boxY, lx, ly, netRotDeg) {
        const r = rotateVec2Deg(lx, ly, netRotDeg || 0);
        return { x: boxX + r.x, y: boxY + r.y };
    }

    function getNdtTiltEdgeDefs(hw, hh) {
        return [
            { edge: 0, nx: 0, ny: -1, tOf: (lx) => lx / hw, lenOf: (lx, ly) => -(ly + hh) },
            { edge: 1, nx: 1, ny: 0, tOf: (_lx, ly) => ly / hh, lenOf: (lx) => lx - hw },
            { edge: 2, nx: 0, ny: 1, tOf: (lx) => lx / hw, lenOf: (_lx, ly) => ly - hh },
            { edge: 3, nx: -1, ny: 0, tOf: (_lx, ly) => ly / hh, lenOf: (lx) => -(lx + hw) }
        ];
    }

    /** 로컬 좌표 기준: 가장 바깥쪽 면 + 그 면을 따라 t · 수직 len */
    function resolveNdtTiltArrowLocal(local, hw, hh) {
        const lx = local.x;
        const ly = local.y;
        const edges = getNdtTiltEdgeDefs(hw, hh);
        let best = edges[2];
        let bestScore = -Infinity;
        edges.forEach((e) => {
            const score = lx * e.nx + ly * e.ny;
            if (score > bestScore) { bestScore = score; best = e; }
        });
        const t = Math.max(-1, Math.min(1, best.tOf(lx, ly)));
        const len = Math.max(12, best.lenOf(lx, ly));
        return { edge: best.edge, t, len, nx: best.nx, ny: best.ny };
    }

    function ensureNdtTiltArrowModel(item, cat) {
        if (!item || cat !== '기울기') return;
        if (item.calloutEdge != null && Number.isFinite(item.calloutEdgeT) && Number.isFinite(item.calloutArrowLen)) return;
        const layout = getNdtTiltCalloutLayout(item, cat);
        const tx = item.targetX !== undefined ? item.targetX : layout.boxX;
        const ty = item.targetY !== undefined ? item.targetY : layout.boxY + layout.hh + 40;
        const local = ndtTiltWorldToLocal(layout.boxX, layout.boxY, tx, ty, layout.netRotDeg);
        const resolved = resolveNdtTiltArrowLocal(local, layout.hw, layout.hh);
        item.calloutEdge = resolved.edge;
        item.calloutEdgeT = resolved.t;
        item.calloutArrowLen = resolved.len;
    }

    function syncNdtTiltArrowModelFromTarget(item, cat) {
        if (!item || cat !== '기울기') return;
        const layout = getNdtTiltCalloutLayout(item, cat);
        const tx = item.targetX !== undefined ? item.targetX : layout.boxX;
        const ty = item.targetY !== undefined ? item.targetY : layout.boxY + layout.hh + 40;
        const local = ndtTiltWorldToLocal(layout.boxX, layout.boxY, tx, ty, layout.netRotDeg);
        const resolved = resolveNdtTiltArrowLocal(local, layout.hw, layout.hh);
        item.calloutEdge = resolved.edge;
        item.calloutEdgeT = resolved.t;
        item.calloutArrowLen = resolved.len;
    }

    function getNdtTiltArrowGeometry(item, cat) {
        const draggingTip = typeof activeDragNdtPin !== 'undefined'
            && activeDragNdtPin === item
            && dragNdtPart === 'target';
        if (draggingTip) ensureNdtTiltArrowModel(item, cat);
        else syncNdtTiltArrowModelFromTarget(item, cat);
        const layout = getNdtTiltCalloutLayout(item, cat);
        const edge = item.calloutEdge ?? 2;
        const t = Math.max(-1, Math.min(1, Number(item.calloutEdgeT) || 0));
        const len = Math.max(12, Number(item.calloutArrowLen) || 40);
        const { boxX, boxY, hw, hh, netRotDeg } = layout;
        let ax; let ay; let nx; let ny;
        if (edge === 0) { ax = t * hw; ay = -hh; nx = 0; ny = -1; }
        else if (edge === 1) { ax = hw; ay = t * hh; nx = 1; ny = 0; }
        else if (edge === 2) { ax = t * hw; ay = hh; nx = 0; ny = 1; }
        else { ax = -hw; ay = t * hh; nx = -1; ny = 0; }
        const anchor = ndtTiltLocalToWorld(boxX, boxY, ax, ay, netRotDeg);
        const normal = rotateVec2Deg(nx, ny, netRotDeg);
        const tip = { x: anchor.x + normal.x * len, y: anchor.y + normal.y * len };
        return { anchor, tip, normal, edge, t, len, layout };
    }

    function updateNdtTiltArrowFromDrag(item, cat, mx, my) {
        if (!item || cat !== '기울기') return;
        ensureNdtTiltArrowModel(item, cat);
        const layout = getNdtTiltCalloutLayout(item, cat);
        const local = ndtTiltWorldToLocal(layout.boxX, layout.boxY, mx, my, layout.netRotDeg);
        const resolved = resolveNdtTiltArrowLocal(local, layout.hw, layout.hh);
        item.calloutEdge = resolved.edge;
        item.calloutEdgeT = resolved.t;
        item.calloutArrowLen = resolved.len;
        const geom = getNdtTiltArrowGeometry(item, cat);
        item.targetX = geom.tip.x;
        item.targetY = geom.tip.y;
    }

    function getNdtTiltRotateHandle(item, cat) {
        const layout = getNdtTiltCalloutLayout(item, cat);
        return ndtTiltLocalToWorld(layout.boxX, layout.boxY, 0, -layout.hh - 28, layout.netRotDeg);
    }

    function isNearNdtTiltRotateHandle(item, cat, vx, vy) {
        const handle = getNdtTiltRotateHandle(item, cat);
        const pinScale = getNdtTiltCalloutLayout(item, cat).pinScale;
        const viewScale = getMapCanvasViewScale();
        const minR = ndtActivePointerIsTouch
            ? Math.max(14 / viewScale, 12 * pinScale)
            : Math.max(10 / viewScale, 9 * pinScale);
        return Math.hypot(vx - handle.x, vy - handle.y) <= minR;
    }

    function beginNdtTiltRotateSession(item, imgX, imgY, cat) {
        if (!item) return;
        const layout = getNdtTiltCalloutLayout(item, cat);
        ndtTiltRotatePivot = { x: layout.boxX, y: layout.boxY };
        ndtTiltRotateStartMouse = Math.atan2(imgY - layout.boxY, imgX - layout.boxX);
        ndtTiltRotateBaseAngle = getNdtTiltItemRotation(item, cat);
        ensureNdtTiltArrowModel(item, cat);
    }

    function applyNdtTiltRotateSession(item, cat, imgX, imgY) {
        if (!item || !ndtTiltRotatePivot) return;
        const mouse = Math.atan2(imgY - ndtTiltRotatePivot.y, imgX - ndtTiltRotatePivot.x);
        let deltaDeg = ((mouse - ndtTiltRotateStartMouse) * 180) / Math.PI;
        while (deltaDeg > 180) deltaDeg -= 360;
        while (deltaDeg < -180) deltaDeg += 360;
        item.calloutRotation = ndtTiltRotateBaseAngle + deltaDeg;
        const geom = getNdtTiltArrowGeometry(item, cat);
        item.targetX = geom.tip.x;
        item.targetY = geom.tip.y;
    }

    function endNdtTiltRotateSession() {
        ndtTiltRotatePivot = null;
        ndtTiltRotateStartMouse = 0;
        ndtTiltRotateBaseAngle = 0;
    }

    function drawNdtTiltRotateHandle(ctx, item, cat) {
        const layout = getNdtTiltCalloutLayout(item, cat);
        const handle = getNdtTiltRotateHandle(item, cat);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(layout.boxX, layout.boxY);
        ctx.lineTo(handle.x, handle.y);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(handle.x, handle.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b';
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
    }

    window.rotateSelectedNdtTiltBoxes = function () {
        if (typeof window.showToast === 'function') {
            window.showToast('외벽 기울기 박스는 선택 후 주황 회전 핸들을 드래그해 각도를 조절하세요.', 'info', 2800);
        }
    };

    /** 마킹 번호 박스의 자리·크기·화면에서의 회전(도) */
    function getNdtPinBoxFrame(ctx, item) {
        const bx = item.boxX !== undefined ? item.boxX : (item.x || 0);
        const by = item.boxY !== undefined ? item.boxY : (item.y || 0);
        const cat = item.category || '';
        const ndtStyleKey = getNdtStyleKey(cat);
        const pinScale = getStyleSize(ndtStyleKey).pin;
        let noStr = item.no || 'NO.01';
        if (noStr.startsWith('기울기-') || noStr.startsWith('NDT-') || noStr.startsWith('변위-')) {
            const numPart = noStr.replace(/^[^\d]+/, '');
            noStr = `NO.${numPart.length === 1 ? '0' + numPart : numPart}`;
        }
        noStr = formatPinNumberLabel(noStr, ndtStyleKey);
        let w;
        let h;
        let itemRot = 0;
        if (cat === '기울기' || cat === '변위' || cat === '부재변위') {
            w = 168 * pinScale;
            h = 44 * pinScale;
            itemRot = getNdtTiltItemRotation(item, cat);
        } else if (cat === '강도' || cat === '탄산화') {
            const dims = measureNdtTypeCalloutDimensions(ctx, noStr, getNdtStrengthCarbTypeLabel(cat), pinScale);
            w = dims.boxW;
            h = dims.boxH;
        } else {
            const dims = measurePinBoxDimensions(ctx, noStr, pinScale, 1, getStyleSize(ndtStyleKey).font);
            w = dims.w;
            h = dims.h;
        }
        return { x: bx, y: by, w, h, rot: itemRot - (ndtRotationAngle || 0), pinScale, cat };
    }

    function drawNdtSelectionHalo(ctx, item) {
        const { x: bx, y: by, w, h, rot, pinScale, cat } = getNdtPinBoxFrame(ctx, item);
        const pad = 2 * pinScale;
        ctx.save();
        ctx.translate(bx, by);
        if (rot) ctx.rotate((rot * Math.PI) / 180);
        ctx.strokeStyle = '#6b6b6b';
        ctx.lineWidth = Math.max(2, 2.4 * pinScale);
        ctx.setLineDash([]);
        ctx.strokeRect(-w / 2 - pad, -h / 2 - pad, w + pad * 2, h + pad * 2);
        ctx.restore();
        if (cat === '기울기') drawNdtTiltRotateHandle(ctx, item, cat);
    }

    function drawNdtDispSelectionHalo(ctx, group) {
        const pinScale = getStyleSize(group.category === '부재변위' ? 'ndtMemberDisp' : 'ndtSettlement').pin;
        const bx = group.boxX !== undefined ? group.boxX : (group.points?.[0]?.x || 0);
        const by = group.boxY !== undefined ? group.boxY : (group.points?.[0]?.y || 0);
        const label = group.groupNo || 'NO.01';
        const dim = measurePinBoxDimensions(ctx, label, pinScale, 1);
        ctx.save();
        ctx.translate(bx, by);
        ctx.strokeStyle = '#6b6b6b';
        ctx.lineWidth = Math.max(2, 2.4 * pinScale);
        ctx.strokeRect(-dim.w / 2 - 3 * pinScale, -dim.h / 2 - 3 * pinScale, dim.w + 6 * pinScale, dim.h + 6 * pinScale);
        ctx.restore();
    }

    // 강도·탄산화 자석/자동스택 제거 — 박스는 저장된 좌표 그대로 사용

    function measureNdtTypeCalloutDimensions(ctx, noStr, typeLabel, pinScale) {
        const fontNo = Math.max(10, Math.round(12 * pinScale));
        const fontType = Math.max(10, Math.round(11 * pinScale));
        const padX = 8 * pinScale;
        const padY = 5 * pinScale;
        const gap = 6 * pinScale;
        let noW = String(noStr || 'NO.01').length * fontNo * 0.62;
        let typeW = String(typeLabel || '').length * fontType * 0.62;
        if (ctx) {
            ctx.save();
            ctx.font = `bold ${fontNo}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`;
            noW = ctx.measureText(noStr || 'NO.01').width;
            ctx.font = `bold ${fontType}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`;
            typeW = ctx.measureText(typeLabel || '').width;
            ctx.restore();
        }
        const col1W = Math.max(44 * pinScale, noW + padX * 2);
        const col2W = Math.max(110 * pinScale, typeW + padX * 2);
        const boxH = Math.max(22 * pinScale, fontType + padY * 2);
        return {
            boxW: col1W + col2W,
            boxH,
            col1W,
            col2W,
            fontNo,
            fontType,
            gap
        };
    }

    function formatNdtTiltValue(item) {
        const raw = item && (item.avgValue != null && item.avgValue !== ''
            ? item.avgValue
            : (item.v1 != null && item.v1 !== '' ? item.v1 : null));
        if (raw == null) return '—';
        const s = String(raw).trim();
        if (!s) return '—';
        if (/mm/i.test(s)) return s;
        const n = parseFloat(s);
        if (Number.isFinite(n)) return `${n}mm`;
        return s;
    }

    function normalizeNdtDispDirSymbol(dir) {
        const d = String(dir || '').trim();
        // 변위 0mm — 방향 없음
        if (d === '-' || d === '−' || d === '–' || d === '—' || d === '0' || d === '없음' || d.toLowerCase() === 'none') {
            return '-';
        }
        const map = {
            '→': '→', '←': '←', '↑': '↑', '↓': '↓',
            '↗': '↗', '↖': '↖', '↘': '↘', '↙': '↙',
            '➡': '→', '⬅': '←', '⬆': '↑', '⬇': '↓',
            '⇒': '→', '⇐': '←', '⇑': '↑', '⇓': '↓',
            '>': '→', '<': '←', '^': '↑', 'v': '↓', 'V': '↓'
        };
        return map[d] || d || '→';
    }

    /** 마킹 화살표(ux,uy)를 바라본 기준 왼쪽·오른쪽 = 화살표에서 90도 꺾은 방향. 화면 y는 아래가 + */
    function ndtTiltSideVector(side, ux, uy) {
        const len = Math.hypot(ux, uy);
        if ((side !== 'left' && side !== 'right') || !(len > 0)) return null;
        const x = ux / len;
        const y = uy / len;
        return side === 'left' ? { x: y, y: -x } : { x: -y, y: x };
    }

    /** 왼쪽·오른쪽을 8방향 글자로 — dispSide를 모르는 예전 앱에도 방향이 보이도록 함께 저장 */
    function ndtTiltSideGlyph(side, ux, uy) {
        if (side === 'none') return '-';
        const v = ndtTiltSideVector(side, ux, uy);
        if (!v) return null;
        const glyphs = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
        const i = Math.round(Math.atan2(v.y, v.x) / (Math.PI / 4));
        return glyphs[(i + 8) % 8];
    }

    /** 표의 변위방향 칸에 방향 화살표를 그린다(박스 회전을 뺀 좌표계) */
    function drawNdtTiltSideArrow(ctx, cx, cy, worldDir, netRotDeg, pinScale, color) {
        const d = rotateVec2Deg(worldDir.x, worldDir.y, -(netRotDeg || 0));
        const half = 8 * pinScale;
        const head = 5 * pinScale;
        const tipX = cx + d.x * half;
        const tipY = cy + d.y * half;
        const angle = Math.atan2(d.y, d.x);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1.8 * pinScale;
        ctx.beginPath();
        ctx.moveTo(cx - d.x * half, cy - d.y * half);
        ctx.lineTo(tipX - d.x * head * 0.7, tipY - d.y * head * 0.7);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - head * Math.cos(angle - Math.PI / 6), tipY - head * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(tipX - head * Math.cos(angle + Math.PI / 6), tipY - head * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    /**
     * 외벽 기울기 콜아웃 — 흰 배경 표(NO | 변위량/값 · 변위방향/화살표) + 측정점 지시 화살표
     */
    function drawNdtTiltCallout(ctx, opts) {
        const {
            item, noStr, cat, boxX, boxY, targetX, targetY,
            pinScale, arrowScale, color, isBeingDragged, rotationAngle
        } = opts;
        const tiltVal = formatNdtTiltValue(item);
        const dispDir = normalizeNdtDispDirSymbol(item.dispDirection);
        const amountLabel = (cat === '부재변위') ? '처 짐 량' : '변 위 량';

        // 표 치수 (참고 이미지 비율). 박스 자체의 회전(글씨 포함)은 itemRot으로 별도 적용한다.
        const boxW = 168 * pinScale;
        const boxH = 44 * pinScale;
        const col1W = 52 * pinScale;
        const col2W = 58 * pinScale;
        const col3W = boxW - col1W - col2W;
        const lineW = Math.max(1.1, getNdtLeaderLineWidth(pinScale, false, getNdtStyleKey(cat || '기울기')) * 0.85);
        const headLen = 15 * arrowScale;
        const itemRot = getNdtTiltItemRotation(item, cat);

        const arrowGeom = (cat === '기울기') ? getNdtTiltArrowGeometry(item, cat) : null;
        const tipX = arrowGeom ? arrowGeom.tip.x : targetX;
        const tipY = arrowGeom ? arrowGeom.tip.y : targetY;
        const anchor = arrowGeom
            ? arrowGeom.anchor
            : getPinLeaderBoxEdgeCenterAnchor(boxX, boxY, tipX, tipY, boxW, boxH, (rotationAngle || 0) - itemRot);
        const ux = tipX - anchor.x;
        const uy = tipY - anchor.y;
        const dist = Math.hypot(ux, uy);

        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = Math.max(1.8, lineW * 1.35) * (arrowScale / Math.max(pinScale, 0.01));
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        if (dist > 4) {
            const stemEnd = getArrowStemEndPoint(tipX, tipY, ux, uy, headLen * 0.85);
            ctx.beginPath();
            ctx.moveTo(anchor.x, anchor.y);
            ctx.lineTo(stemEnd.x, stemEnd.y);
            if (isBeingDragged) ctx.setLineDash([5, 3]);
            ctx.stroke();
            ctx.setLineDash([]);

            const angle = Math.atan2(uy, ux);
            ctx.beginPath();
            ctx.moveTo(tipX, tipY);
            ctx.lineTo(
                tipX - headLen * Math.cos(angle - Math.PI / 7),
                tipY - headLen * Math.sin(angle - Math.PI / 7)
            );
            ctx.lineTo(
                tipX - headLen * Math.cos(angle + Math.PI / 7),
                tipY - headLen * Math.sin(angle + Math.PI / 7)
            );
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();

        // 표 — 도면 전체 회전(counter-rotate)에 이어 박스 자체 회전(itemRot)을 추가로 적용한다.
        // 글씨도 박스와 같이 돌아간다(전치/반전 없이 그대로 회전).
        ctx.save();
        ctx.translate(boxX, boxY);
        if (rotationAngle === 90) {
            ctx.rotate((-90 * Math.PI) / 180);
        } else if (rotationAngle === 180) {
            ctx.rotate((-180 * Math.PI) / 180);
        } else if (rotationAngle === 270) {
            ctx.rotate((-270 * Math.PI) / 180);
        }
        if (itemRot) ctx.rotate((itemRot * Math.PI) / 180);

        // 흰 배경으로 도면 위 글자·숫자·화살표 가독성 확보
        ctx.beginPath();
        ctx.rect(-boxW / 2, -boxH / 2, boxW, boxH);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = lineW;
        ctx.stroke();

        // 격자: 세로 2줄 + 가로 1줄(오른쪽만)
        ctx.beginPath();
        ctx.moveTo(-boxW / 2 + col1W, -boxH / 2);
        ctx.lineTo(-boxW / 2 + col1W, boxH / 2);
        ctx.moveTo(-boxW / 2 + col1W + col2W, -boxH / 2);
        ctx.lineTo(-boxW / 2 + col1W + col2W, boxH / 2);
        ctx.moveTo(-boxW / 2 + col1W, 0);
        ctx.lineTo(boxW / 2, 0);
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // 흰 배경 위에서는 외곽선 없이 본문색만 써도 잘 읽힘
        const textOpts = { outlineWidth: 0 };
        drawOutlinedPinText(ctx, noStr, -boxW / 2 + col1W / 2, 0, color, `bold ${Math.round(15 * pinScale)}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`, '#ffffff', textOpts);

        const midX = -boxW / 2 + col1W + col2W / 2;
        const rightX = -boxW / 2 + col1W + col2W + col3W / 2;
        drawOutlinedPinText(ctx, amountLabel, midX, -boxH / 4, color, `bold ${Math.round(10.5 * pinScale)}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`, '#ffffff', textOpts);
        drawOutlinedPinText(ctx, '변위방향', midX, boxH / 4, color, `bold ${Math.round(10.5 * pinScale)}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`, '#ffffff', textOpts);
        drawOutlinedPinText(ctx, tiltVal, rightX, -boxH / 4, color, `bold ${Math.round(12.5 * pinScale)}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`, '#ffffff', textOpts);
        // 왼쪽·오른쪽으로 입력한 값은 마킹 화살표에서 90도 꺾은 방향으로 그린다. 예전 8방향 값은 글자 그대로
        const sideDir = (cat === '기울기') ? ndtTiltSideVector(item.dispSide, ux, uy) : null;
        if (sideDir) {
            drawNdtTiltSideArrow(ctx, rightX, boxH / 4, sideDir, itemRot - (rotationAngle || 0), pinScale, color);
        } else {
            const dirText = (cat === '기울기' && item.dispSide !== undefined) ? '-' : dispDir;
            drawOutlinedPinText(ctx, dirText, rightX, boxH / 4, color, `bold ${Math.round(18 * pinScale)}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`, '#ffffff', textOpts);
        }

        ctx.restore();
    }

    function drawNdtPin(ctx, item, allItems) {
        const baseBoxX = item.boxX !== undefined ? item.boxX : (item.x || 100);
        const baseBoxY = item.boxY !== undefined ? item.boxY : (item.y || 100);
        const targetX = item.targetX !== undefined ? item.targetX : (item.x || baseBoxX);
        const targetY = item.targetY !== undefined ? item.targetY : (item.y || baseBoxY);
        const isBeingDragged = (typeof activeDragNdtPin !== 'undefined' && activeDragNdtPin && activeDragNdtPin === item);
        const cat = item.category || '강도';
        const ndtStyleKey = getNdtStyleKey(cat);
        const ndtSize = getStyleSize(ndtStyleKey);
        const ndtShapeCfg = getStyleShape(ndtStyleKey);
        const pinScale = ndtSize.pin;
        const arrowScale = ndtSize.arrow;
        const useCircleTip = state.tipShape === 'circle';

        let noStr = ndtOutputNo(item, item.no || 'NO.01');
        if (noStr.startsWith('기울기-') || noStr.startsWith('NDT-') || noStr.startsWith('변위-')) {
            const numPart = noStr.replace(/^[^\d]+/, '');
            noStr = `NO.${numPart.length === 1 ? '0' + numPart : numPart}`;
        }
        noStr = formatPinNumberLabel(noStr, ndtStyleKey);

        // 외벽 기울기: 참고 디자인 — NO | 변위량/값 · 변위방향/화살표 표 + 지시 화살표
        if (cat === '기울기' || cat === '변위' || cat === '부재변위') {
            drawNdtTiltCallout(ctx, {
                item,
                noStr,
                cat,
                boxX: baseBoxX,
                boxY: baseBoxY,
                targetX,
                targetY,
                pinScale,
                arrowScale,
                color: isBeingDragged ? '#facc15' : getStyleColor(ndtStyleKey),
                isBeingDragged,
                rotationAngle: ndtRotationAngle || 0
            });
            return;
        }

        // 강도·탄산화: 2열 콜아웃 (NO | 콘크리트 강도측정/탄산화) + 측정점 원
        if (cat === '강도' || cat === '탄산화') {
            const typeLabel = getNdtStrengthCarbTypeLabel(cat);
            const color = isBeingDragged ? '#facc15' : getStyleColor(ndtStyleKey);
            const dims = measureNdtTypeCalloutDimensions(ctx, noStr, typeLabel, pinScale);
            const boxX = baseBoxX;
            const boxY = baseBoxY;

            // 지시선: 콜아웃 박스 모서리 → 측정점 (항상 원 끝)
            const anchor = getPinLeaderBoxAnchor(boxX, boxY, targetX, targetY, dims.boxW, dims.boxH, ndtRotationAngle || 0);
            const tipR = 4 * arrowScale;
            ctx.save();
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = getNdtLeaderLineWidth(pinScale, false, ndtStyleKey);
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            if (Math.hypot(targetX - anchor.x, targetY - anchor.y) > 3) {
                const ux = targetX - anchor.x;
                const uy = targetY - anchor.y;
                const stemEnd = getArrowStemEndPoint(targetX, targetY, ux, uy, tipR);
                ctx.beginPath();
                ctx.moveTo(anchor.x, anchor.y);
                ctx.lineTo(stemEnd.x, stemEnd.y);
                if (isBeingDragged) ctx.setLineDash([5, 3]);
                ctx.stroke();
                ctx.setLineDash([]);
            }
            ctx.beginPath();
            ctx.arc(targetX, targetY, tipR, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            ctx.save();
            ctx.translate(boxX, boxY);
            if (ndtRotationAngle === 90) {
                ctx.rotate((-90 * Math.PI) / 180);
            } else if (ndtRotationAngle === 180) {
                ctx.rotate((-180 * Math.PI) / 180);
            } else if (ndtRotationAngle === 270) {
                ctx.rotate((-270 * Math.PI) / 180);
            }

            const { boxW, boxH, col1W, fontNo, fontType } = dims;
            const fontNoCss = `bold ${fontNo}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`;
            const fontTypeCss = `bold ${fontType}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`;

            // 흰 halo 를 박스 내부로 잘라 그린 뒤 테두리·본 글자 순서로 그려 테두리 훼손 방지
            ctx.save();
            ctx.beginPath();
            ctx.rect(-boxW / 2, -boxH / 2, boxW, boxH);
            ctx.clip();
            drawOutlinedPinText(ctx, noStr, -boxW / 2 + col1W / 2, 0, color, fontNoCss, '#ffffff', { haloOnly: true });
            drawOutlinedPinText(ctx, typeLabel, -boxW / 2 + col1W + (boxW - col1W) / 2, 0, color, fontTypeCss, '#ffffff', { haloOnly: true });
            ctx.restore();

            ctx.strokeStyle = color;
            ctx.lineWidth = getNdtLeaderLineWidth(pinScale, false, ndtStyleKey);
            ctx.beginPath();
            ctx.rect(-boxW / 2, -boxH / 2, boxW, boxH);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(-boxW / 2 + col1W, -boxH / 2);
            ctx.lineTo(-boxW / 2 + col1W, boxH / 2);
            ctx.stroke();

            ctx.fillStyle = color;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            drawOutlinedPinText(ctx, noStr, -boxW / 2 + col1W / 2, 0, color, fontNoCss, '#ffffff', { outlineWidth: 0 });
            drawOutlinedPinText(ctx, typeLabel, -boxW / 2 + col1W + (boxW - col1W) / 2, 0, color, fontTypeCss, '#ffffff', { outlineWidth: 0 });
            ctx.restore();
            return;
        }

        // 실측: 결함위치도와 동일 핀 스타일 (NDT 전용 크기·굵기)
        const boxX = baseBoxX;
        const boxY = baseBoxY;
        const color = isBeingDragged ? '#facc15' : getStyleColor(ndtStyleKey);
        const { w, h } = measurePinBoxDimensions(ctx, noStr, pinScale, 1, ndtSize.font);

        const anchor = getPinLeaderBoxAnchor(boxX, boxY, targetX, targetY, w, h, ndtRotationAngle || 0, { shape: ndtShapeCfg.shape, scale: pinScale });
        const headLen = 10 * arrowScale;
        const stemInset = useCircleTip
            ? 4.5 * arrowScale
            : headLen * Math.cos(Math.PI / 6);
        const ux = targetX - anchor.x;
        const uy = targetY - anchor.y;
        const stemEnd = stemInset > 0
            ? getArrowStemEndPoint(targetX, targetY, ux, uy, stemInset)
            : { x: targetX, y: targetY };

        if (Math.hypot(ux, uy) > 3) {
            ctx.save();
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = getNdtLeaderLineWidth(pinScale, false, ndtStyleKey);
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(anchor.x, anchor.y);
            ctx.lineTo(stemEnd.x, stemEnd.y);
            if (isBeingDragged) ctx.setLineDash([5, 3]);
            ctx.stroke();
            ctx.setLineDash([]);

            if (useCircleTip) {
                ctx.beginPath();
                ctx.arc(targetX, targetY, 4.5 * arrowScale, 0, Math.PI * 2);
                ctx.fill();
            } else {
                const angle = Math.atan2(uy, ux);
                ctx.beginPath();
                ctx.moveTo(targetX, targetY);
                ctx.lineTo(targetX - headLen * Math.cos(angle - Math.PI / 6), targetY - headLen * Math.sin(angle - Math.PI / 6));
                ctx.lineTo(targetX - headLen * Math.cos(angle + Math.PI / 6), targetY - headLen * Math.sin(angle + Math.PI / 6));
                ctx.closePath();
                ctx.fill();
            }
            ctx.restore();
        }

        ctx.save();
        ctx.translate(boxX, boxY);
        if (ndtRotationAngle === 90) {
            ctx.rotate((-90 * Math.PI) / 180);
        } else if (ndtRotationAngle === 180) {
            ctx.rotate((-180 * Math.PI) / 180);
        } else if (ndtRotationAngle === 270) {
            ctx.rotate((-270 * Math.PI) / 180);
        }

        // 비파괴 실측: 속빈 핀은 흰 halo 를 핀 모양 안으로 자른 뒤 테두리·본 글자 순서로 그린다
        const pinTextColor = getPinBoxTextColor(color, ndtShapeCfg, isBeingDragged);
        if (!ndtShapeCfg.fill) {
            ctx.save();
            traceStyledBoxPath(ctx, w, h, ndtShapeCfg.shape, getPinBoxCornerRadius(w, h, pinScale));
            ctx.clip();
            drawPinBoxLabel(ctx, noStr, pinTextColor, pinScale, ndtShapeCfg, ndtSize.font, { haloOnly: true });
            ctx.restore();
            paintPinBox(ctx, w, h, ndtShapeCfg, color, pinScale, 1, isBeingDragged, getNdtLeaderLineScale(ndtStyleKey));
            drawPinBoxLabel(ctx, noStr, pinTextColor, pinScale, ndtShapeCfg, ndtSize.font, { outlineWidth: 0 });
        } else {
            paintPinBox(ctx, w, h, ndtShapeCfg, color, pinScale, 1, isBeingDragged, getNdtLeaderLineScale(ndtStyleKey));
            drawPinBoxLabel(ctx, noStr, pinTextColor, pinScale, ndtShapeCfg, ndtSize.font);
        }
        ctx.restore();
    }

    // 바닥 수직변위: 그룹 NO.박스 + 측정점(작은 원 + 아래 (01)(02)… 순번)
    function formatNdtDisplacementPointLabel(seq) {
        const n = Math.max(1, parseInt(seq, 10) || 1);
        return `(${String(n).padStart(2, '0')})`;
    }

    function drawNdtDisplacementGroup(ctx, group) {
        const groupStyleKey = group.category === '부재변위' ? 'ndtMemberDisp' : 'ndtSettlement';
        const groupSize = getStyleSize(groupStyleKey);
        const pinScale = groupSize.pin;
        const color = group.color || getStyleColor(groupStyleKey);
        const boxX = group.boxX !== undefined ? group.boxX : (group.points[0] ? group.points[0].x : 100);
        const boxY = group.boxY !== undefined ? group.boxY : (group.points[0] ? group.points[0].y : 100);
        const isGroupDragged = activeDragNdtDisplacementGroup === group && !activeDragNdtDisplacementPoint;
        const groupCounterRotate = ndtRotationAngle === 90 ? -90 : (ndtRotationAngle === 180 ? -180 : (ndtRotationAngle === 270 ? -270 : 0));

        // 측정점: 작은 원 + 바로 아래 (01)(02)… (그룹 내 1부터 1씩 증가)
        group.points.forEach((p, idx) => {
            const isPtDragged = activeDragNdtDisplacementGroup === group && activeDragNdtDisplacementPoint === p;
            const r = 5 * pinScale;
            const seqLabel = formatNdtDisplacementPointLabel(idx + 1);
            const fontSize = Math.max(9, Math.round(11 * pinScale));

            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.fillStyle = isPtDragged ? '#facc15' : color;
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, Math.PI * 2);
            ctx.fill();

            if (groupCounterRotate) ctx.rotate((groupCounterRotate * Math.PI) / 180);
            // 지금 레벨을 입력 중인 지점 표시
            if (window._ndtDispEditingPointId && window._ndtDispEditingPointId === p.id) {
                ctx.strokeStyle = '#f97316';
                ctx.lineWidth = 3 * pinScale;
                ctx.beginPath();
                ctx.arc(0, 0, r + 5 * pinScale, 0, Math.PI * 2);
                ctx.stroke();
            }
            const ptColor = isPtDragged ? '#d97706' : color;
            drawOutlinedPinText(
                ctx,
                seqLabel,
                0,
                r + 2 * pinScale,
                ptColor,
                `bold ${fontSize}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`,
                '#ffffff',
                { textBaseline: 'top' }
            );
            ctx.restore();
        });

        // 그룹 라벨 박스 (NO.xx) — 구역 식별
        const groupShapeCfg = getStyleShape(groupStyleKey);
        let groupNoStr = ndtOutputNo(group, group.groupNo || 'NO.01');
        groupNoStr = formatPinNumberLabel(groupNoStr, groupStyleKey);
        const groupDim = measurePinBoxDimensions(ctx, groupNoStr, pinScale, 1);
        const isActiveZone = window._activeNdtDispGroupId && group.id === window._activeNdtDispGroupId;
        ctx.save();
        ctx.translate(boxX, boxY);
        if (groupCounterRotate) ctx.rotate((groupCounterRotate * Math.PI) / 180);
        const boxColor = isGroupDragged ? '#facc15' : (isActiveZone ? '#ea580c' : color);
        // 투명 배경 + 색 테두리/글자: 흰 halo 를 박스 내부로 자른 뒤 테두리·본 글자 순으로 그림
        const groupTextColor = getPinBoxTextColor(boxColor, groupShapeCfg, isGroupDragged || isActiveZone);
        ctx.save();
        ctx.beginPath();
        ctx.rect(-groupDim.w / 2, -groupDim.h / 2, groupDim.w, groupDim.h);
        ctx.clip();
        drawPinBoxLabel(ctx, groupNoStr, groupTextColor, pinScale, groupShapeCfg, undefined, { haloOnly: true });
        ctx.restore();

        ctx.strokeStyle = boxColor;
        ctx.lineWidth = getNdtLeaderLineWidth(pinScale, !!isActiveZone, groupStyleKey);
        ctx.beginPath();
        ctx.rect(-groupDim.w / 2, -groupDim.h / 2, groupDim.w, groupDim.h);
        ctx.stroke();
        if (isActiveZone && !isGroupDragged) {
            ctx.strokeStyle = 'rgba(234,88,12,0.45)';
            ctx.lineWidth = Math.max(1, 2 * pinScale);
            ctx.setLineDash([4 * pinScale, 3 * pinScale]);
            ctx.strokeRect(-groupDim.w / 2 - 3 * pinScale, -groupDim.h / 2 - 3 * pinScale, groupDim.w + 6 * pinScale, groupDim.h + 6 * pinScale);
            ctx.setLineDash([]);
        }
        drawPinBoxLabel(
            ctx,
            groupNoStr,
            groupTextColor,
            pinScale,
            groupShapeCfg,
            undefined,
            { outlineWidth: 0 }
        );
        ctx.restore();
    }

    // 긴 한 줄 텍스트를 지정된 폭에 맞춰 여러 줄로 나눠 그림 (공백 기준)
    // 둥근 사각형 path만 구성(칠하기/선긋기는 호출부에서) — 배지·값 라벨 칩·플롯 배경 패널 등에 공용.
    function roundRectPath(ctx, x, y, w, h, r) {
        const rr = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rr, y);
        ctx.arcTo(x + w, y, x + w, y + h, rr);
        ctx.arcTo(x + w, y + h, x, y + h, rr);
        ctx.arcTo(x, y + h, x, y, rr);
        ctx.arcTo(x, y, x + w, y, rr);
        ctx.closePath();
    }

    function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
        const words = text.split(' ');
        let line = '';
        let curY = y;
        words.forEach(word => {
            const testLine = line ? `${line} ${word}` : word;
            if (ctx.measureText(testLine).width > maxWidth && line) {
                ctx.fillText(line, x, curY);
                line = word;
                curY += lineHeight;
            } else {
                line = testLine;
            }
        });
        if (line) ctx.fillText(line, x, curY);
    }

    // 바닥 수직변위 그룹 하나의 꺾은선 그래프를 캔버스로 그려 PNG dataURL로 반환
    // 꺾은선 그래프 본체를 ctx에 그린다 — 캔버스 폭은 항상 900을 가정하고, y좌표는 전부 yOffset만큼
    // 밀어서 그린다. renderNdtDisplacementChartDataUrl(그래프 단독, PDF에서도 씀)과
    // renderNdtDisplacementCombinedCanvas(요약박스+그래프를 한 장으로, HWPX용) 둘 다 이 함수를 공유해서
    // 그래프를 그리는 코드가 두 군데로 갈라지지 않게 한다.
    // 16진 색상 문자열에 알파를 입혀 rgba()로 반환 — 영역 채우기 그라데이션/은은한 배경 등에 사용.
    function hexColorWithAlpha(hex, alpha) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
        if (!m) return `rgba(100,116,139,${alpha})`;
        const n = parseInt(m[1], 16);
        return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
    }

    function drawNdtDisplacementChartBody(ctx, group, floorCode, yOffset, cw = 900, ch = 620) {
        // 여러 동 한글 출력은 동 이름을 붙인 층 이름을 미리 넣어 둔다(group._hwpxFloorTitle)
        const floorLabel = group._hwpxFloorTitle
            || ((typeof window.getFloorLabelFromCode === 'function') ? window.getFloorLabelFromCode(floorCode) : (floorCode || ''));
        const chartColor = group.color || getStyleColor(group.category === '부재변위' ? 'ndtMemberDisp' : 'ndtSettlement');
        const catLabel = group.category === '부재변위' ? '부재변위(처짐)' : '부동침하 기울기';
        const calc = calcGroupDisplacement(group);
        const gradeColors = { a등급: '#16a34a', b등급: '#2563eb', c등급: '#ca8a04', d등급: '#ea580c', e등급: '#dc2626' };
        const gradeColor = gradeColors[calc.grade] || '#64748b';

        // 상단 타이틀 바 — 왼쪽 색 액센트 + 제목, 오른쪽에 등급 배지(다른 조사표와 동일한 느낌).
        ctx.textAlign = 'left';
        ctx.fillStyle = chartColor;
        ctx.fillRect(0, yOffset + 18, 6, 30);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 22px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
        ctx.fillText(`${floorLabel} ${group.locationType} ${catLabel} (${group.groupNo})`, 18, yOffset + 40);

        if (calc.grade) {
            ctx.font = 'bold 15px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
            const badgeText = `${calc.grade}  ${calc.tiltRatio || ''}`.trim();
            const badgeW = ctx.measureText(badgeText).width + 26;
            const badgeX = cw - 20 - badgeW, badgeY = yOffset + 14;
            ctx.fillStyle = hexColorWithAlpha(gradeColor, 0.12);
            roundRectPath(ctx, badgeX, badgeY, badgeW, 30, 15);
            ctx.fill();
            ctx.strokeStyle = hexColorWithAlpha(gradeColor, 0.5);
            ctx.lineWidth = 1.2;
            roundRectPath(ctx, badgeX, badgeY, badgeW, 30, 15);
            ctx.stroke();
            ctx.fillStyle = gradeColor;
            ctx.textAlign = 'center';
            ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + 21);
        }

        const points = group.points || [];
        const marginL = 84, marginR = 60, marginT = 90, marginB = 140;
        const plotW = cw - marginL - marginR;
        const plotH = ch - marginT - marginB;

        if (points.length === 0) {
            ctx.textAlign = 'center';
            ctx.font = '16px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
            ctx.fillStyle = '#a3a3a3';
            ctx.fillText('측정 지점이 없습니다.', cw / 2, yOffset + ch / 2);
            return;
        }

        if (!ndtDispGroupLevelsComplete(group)) {
            ctx.textAlign = 'center';
            ctx.font = '16px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
            ctx.fillStyle = '#a3a3a3';
            ctx.fillText('레벨이 미입력된 지점이 있습니다.', cw / 2, yOffset + ch / 2);
            return;
        }

        const calcLv = ndtDispCalcLevels(group);
        // 축 범위(사용자 요청 2026-11-28): 중위값을 정중앙에 두고, 중위값~최대·중위값~최소 차이 중 큰 쪽의
        // 12배씩 위아래 똑같이(2026-12-10 6배→12배, 더 완만하게). 예) 중위 100·최대 110·최소 92 → 큰 차이 10 → 축 220 ~ -20.
        // 선이 축 가운데쯤만 차지해 덜 요동쳐 보이고, 점은 늘 축 안에 든다.
        const levels = calcLv.map(Number).filter(Number.isFinite);
        const sortedL = levels.slice().sort((a, b) => a - b);
        const n = sortedL.length;
        const medianL = n ? (n % 2 ? sortedL[(n - 1) / 2] : (sortedL[n / 2 - 1] + sortedL[n / 2]) / 2) : 0;
        const farL = n ? Math.max(sortedL[n - 1] - medianL, medianL - sortedL[0]) : 0;
        const halfSpan = farL > 0 ? farL * 12 : 5; // 값이 전부 같으면 ±5로 납작한 선이 가운데
        const minL = medianL - halfSpan;
        const maxL = medianL + halfSpan;

        // 바닥 측정과 보/슬래브(상부) 측정은 침하 방향이 반대로 읽힌다(천장·보 밑면은 레벨 막대를
        // 거꾸로 대고 측정하므로) — 값·등급판정은 그대로 두고, 그래프 선의 위아래 모양만 뒤집는다.
        // 바닥: 값이 작을수록 위로 / 보·슬래브(기본값): 값이 작을수록 아래로.
        const flipY = (group.locationType === '바닥');
        const xFor = (idx) => marginL + (points.length === 1 ? plotW / 2 : (idx / (points.length - 1)) * plotW);
        const yFor = (level) => {
            const frac = (level - minL) / (maxL - minL);
            return yOffset + marginT + (flipY ? frac : (1 - frac)) * plotH;
        };

        // 플롯 영역 배경 패널(은은한 카드 느낌) + 가로 그리드라인 4단.
        roundRectPath(ctx, marginL, yOffset + marginT, plotW, plotH, 8);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        roundRectPath(ctx, marginL, yOffset + marginT, plotW, plotH, 8);
        ctx.stroke();

        const gridSteps = 4;
        ctx.font = '12px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
        ctx.textAlign = 'right';
        for (let i = 0; i <= gridSteps; i++) {
            const gy = yOffset + marginT + (plotH * i) / gridSteps;
            ctx.strokeStyle = '#e8edf3';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(marginL, gy);
            ctx.lineTo(marginL + plotW, gy);
            ctx.stroke();
            const gLevel = flipY ? (minL + ((maxL - minL) * i) / gridSteps) : (maxL - ((maxL - minL) * i) / gridSteps);
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(gLevel.toFixed(1), marginL - 10, gy + 4);
        }

        if (minL < 0 && maxL > 0) {
            const zeroY = yFor(0);
            ctx.strokeStyle = '#cbd5e1';
            ctx.setLineDash([4, 4]);
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(marginL, zeroY);
            ctx.lineTo(marginL + plotW, zeroY);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        // 선을 기준으로 그라데이션 영역을 채운다 — 바닥은 선 아래(바닥에 깔린 느낌), 보/슬래브는
        // 선 위(천장·보 밑면에 매달린 느낌)로 채워야 실제 측정 방향과 시각적으로 맞는다(사용자 요청).
        const plotTop = yOffset + marginT;
        const plotBottom = yOffset + marginT + plotH;
        const fillEdge = flipY ? plotBottom : plotTop;
        const areaGrad = flipY
            ? ctx.createLinearGradient(0, plotTop, 0, plotBottom)
            : ctx.createLinearGradient(0, plotBottom, 0, plotTop);
        areaGrad.addColorStop(0, hexColorWithAlpha(chartColor, 0.28));
        areaGrad.addColorStop(1, hexColorWithAlpha(chartColor, 0.02));
        ctx.beginPath();
        points.forEach((p, idx) => {
            const x = xFor(idx), y = yFor(calcLv[idx]);
            if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.lineTo(xFor(points.length - 1), fillEdge);
        ctx.lineTo(xFor(0), fillEdge);
        ctx.closePath();
        ctx.fillStyle = areaGrad;
        ctx.fill();

        // 꺾은선 — 은은한 그림자로 입체감.
        ctx.save();
        ctx.shadowColor = hexColorWithAlpha(chartColor, 0.35);
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 2;
        ctx.strokeStyle = chartColor;
        ctx.lineWidth = 3.5;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        points.forEach((p, idx) => {
            const x = xFor(idx);
            const y = yFor(calcLv[idx]);
            if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();

        points.forEach((p, idx) => {
            const x = xFor(idx);
            const y = yFor(calcLv[idx]);

            ctx.save();
            ctx.shadowColor = 'rgba(15,23,42,0.25)';
            ctx.shadowBlur = 4;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(x, y, 7.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            ctx.fillStyle = chartColor;
            ctx.beginPath();
            ctx.arc(x, y, 5.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();

            // 값 라벨은 흰 배경 칩 위에 올려 그래프 선과 겹쳐도 읽기 쉽게 한다.
            const labelText = formatNdtDispLevelText(group, idx);
            ctx.font = 'bold 13px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
            ctx.textAlign = 'center';
            const labelW = ctx.measureText(labelText).width + 12;
            const labelY = y - 15;
            ctx.fillStyle = 'rgba(255,255,255,0.92)';
            roundRectPath(ctx, x - labelW / 2, labelY - 15, labelW, 19, 5);
            ctx.fill();
            ctx.fillStyle = '#0f172a';
            ctx.fillText(labelText, x, labelY);

            ctx.fillStyle = '#64748b';
            ctx.font = '12px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
            ctx.fillText(`${idx + 1}`, x, yOffset + marginT + plotH + 20);
        });

        ctx.textAlign = 'left';
        ctx.fillStyle = '#334155';
        ctx.font = 'bold 14px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
        ctx.fillText('측정값', marginL, yOffset + marginT + plotH + 55);
        ctx.font = '13px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
        ctx.fillStyle = '#475569';
        const listText = points.map((p, idx) => `${formatNdtDisplacementPointLabel(idx + 1)}: ${formatNdtDispLevelText(group, idx)}`).join('    ');
        wrapCanvasText(ctx, listText, marginL, yOffset + marginT + plotH + 78, plotW + marginR - 10, 20);
    }

    function renderNdtDisplacementChartDataUrl(group, floorCode) {
        try {
            const canvas = document.createElement('canvas');
            const cw = 900, ch = 620;
            canvas.width = cw;
            canvas.height = ch;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cw, ch);
            ctx.strokeStyle = '#333333';
            ctx.lineWidth = 2;
            ctx.strokeRect(1, 1, cw - 2, ch - 2);

            drawNdtDisplacementChartBody(ctx, group, floorCode, 0);

            return canvas.toDataURL('image/png');
        } catch (e) {
            console.warn('renderNdtDisplacementChartDataUrl error:', e);
            return null;
        }
    }

    // 숫자 n(1부터 시작)을 동그라미 숫자(①②③…)로 변환. 부동침하/부재변위 요약박스의 "마지막 지점"
    // 라벨은 그룹마다 실제 측정 지점 개수가 다르므로 고정된 ⑨가 아니라 매번 다시 계산해야 한다 —
    // 20개를 넘어가는 드문 경우에는 괄호숫자로 대체한다.
    const CIRCLED_DIGITS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳'];
    function formatCircledNumber(n) {
        return (n >= 1 && n <= CIRCLED_DIGITS.length) ? CIRCLED_DIGITS[n - 1] : `(${n})`;
    }

    // 부동침하/부재변위 그룹 하나의 요약 박스 + 꺾은선 그래프를 캔버스 한 장에 같이 그려 PNG dataURL로
    // 반환(테두리도 한 번만 둘러서 박스/그래프 선이 서로 어긋나지 않게 함). HWPX 내보내기에서 결과표
    // 밑에 그룹마다 이 그림 하나씩 이어붙이는 데 쓴다(다른 점검업체 보고서의 "요약 박스 + 그래프" 구성).
    function renderNdtDisplacementCombinedCanvas(group, floorCode, seqNo) {
        try {
            const isMemberDisp = group.category === '부재변위';
            const points = group.points || [];
            const first = points[0];
            const last = points[points.length - 1];
            const midIdx = Math.floor(points.length / 2);
            const mid = points[midIdx];
            const calc = calcGroupDisplacement(group);
            const deltaAbs = Math.abs(calc.delta);
            const arrow = calc.delta > 0 ? '↑' : (calc.delta < 0 ? '↓' : '');
            const lengthMmText = group.measureLength ? `${(group.measureLength * 1000).toLocaleString()}mm` : '-';

            const firstLabel = formatCircledNumber(1);
            const lastLabel = formatCircledNumber(points.length);
            const midLabel = formatCircledNumber(midIdx + 1);

            // 라벨은 동그라미 숫자만(값부/중앙부 같은 수식어 없이) — 사용자 요청.
            const cols = [{ label: `NO.${seqNo}`, value: group.locationType || '-', wide: true }];
            if (isMemberDisp) {
                cols.push({ label: firstLabel, value: first ? formatNdtDispLevelText(group, 0) : '-' });
                cols.push({ label: midLabel, value: mid ? formatNdtDispLevelText(group, midIdx) : '-' });
                cols.push({ label: lastLabel, value: last ? formatNdtDispLevelText(group, points.length - 1) : '-' });
                cols.push({ label: `처짐량총합\n((${firstLabel}+${lastLabel})/2-${midLabel})`, value: `${arrow}${deltaAbs.toFixed(1)}${calc.unit || 'cm'}` });
            } else {
                cols.push({ label: firstLabel, value: first ? formatNdtDispLevelText(group, 0) : '-' });
                cols.push({ label: lastLabel, value: last ? formatNdtDispLevelText(group, points.length - 1) : '-' });
                cols.push({ label: '변위량총합', value: `${arrow}${deltaAbs.toFixed(1)}${calc.unit || 'cm'}` });
            }
            cols.push({ label: `변위평가\n(L=${lengthMmText})`, value: calc.tiltRatio || '-' });

            // W:H가 보고서에 삽입될 때 쓰는 박스(42520 x 27000, insertGroupResultImages의 maxW/maxH)와
            // 같은 비율이어야 높이 제한에 걸려 폭이 줄어들지 않고 보고서 폭에 꽉 차게 나온다(사용자 요청).
            const W = 1150, BOX_H = 110, CHART_H = 620;
            const H = BOX_H + CHART_H;
            const canvas = document.createElement('canvas');
            canvas.width = W;
            canvas.height = H;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, W, H);

            // 요약 박스 (위쪽 BOX_H)
            const wideW = 220;
            const restW = (W - wideW) / (cols.length - 1);
            ctx.textAlign = 'center';
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#94a3b8';
            let x = 0;
            cols.forEach((col, i) => {
                const w = col.wide ? wideW : restW;
                if (i > 0) {
                    ctx.beginPath();
                    ctx.moveTo(x, 0);
                    ctx.lineTo(x, BOX_H);
                    ctx.stroke();
                }
                const cx = x + w / 2;
                ctx.fillStyle = '#555555';
                ctx.font = '15px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
                String(col.label).split('\n').forEach((line, li) => {
                    ctx.fillText(line, cx, 22 + li * 18);
                });
                ctx.fillStyle = '#111111';
                ctx.font = 'bold 24px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif';
                ctx.fillText(col.value, cx, BOX_H - 26);
                x += w;
            });

            // 박스/그래프 경계선 + 그래프 본체 (아래쪽 CHART_H, 같은 함수로 그래프 단독 이미지와 공유)
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(0, BOX_H);
            ctx.lineTo(W, BOX_H);
            ctx.stroke();
            drawNdtDisplacementChartBody(ctx, group, floorCode, BOX_H, W, CHART_H);

            // 박스+그래프 전체를 한 번에 둘러싸는 테두리 — 박스 따로/그래프 따로 선이 어긋나 보이지
            // 않도록 맨 마지막에 통째로 한 번만 그린다.
            ctx.strokeStyle = '#333333';
            ctx.lineWidth = 2;
            ctx.strokeRect(1, 1, W - 2, H - 2);

            return canvas.toDataURL('image/png');
        } catch (e) {
            console.warn('renderNdtDisplacementCombinedCanvas error:', e);
            return null;
        }
    }

    window.showNdtDisplacementChart = function(groupId) {
        const group = getCurrentFloorDisplacementGroups().find(g => g.id === groupId);
        if (!group) return;
        if (!ndtDispGroupLevelsComplete(group) || !(Number(group.measureLength) > 0)) {
            window.showToast('위치·측정길이·모든 지점 레벨을 입력한 뒤 그래프를 확인하세요. NO.박스를 눌러 일괄 입력할 수 있습니다.', 'warning', 3800);
            openNdtDisplacementGroupEditModal(group);
            return;
        }
        const dataUrl = renderNdtDisplacementChartDataUrl(group, state.currentFloor);
        if (!dataUrl) {
            window.showToast('그래프를 생성할 수 없습니다.', 'error');
            return;
        }
        const img = document.getElementById('ndtDispChartImage');
        if (img) img.src = dataUrl;
        const modal = document.getElementById('ndtDisplacementChartModal');
        if (modal) {
            modal.style.display = 'flex';
            modal.classList.add('open');
        }
    };

    function viewToNdtImgCoords(vx, vy) {
        const angle = ndtRotationAngle || 0;
        const { w: imgW, h: imgH } = getNdtDrawingDims();

        if (angle === 90) {
            return { x: vy, y: imgH - vx };
        } else if (angle === 180) {
            return { x: imgW - vx, y: imgH - vy };
        } else if (angle === 270) {
            return { x: imgW - vy, y: vx };
        }
        return { x: vx, y: vy };
    }

    /** 2026-11-17 비파괴 고르기 네모 시작 — mode: 'replace' | 'add' | 'remove' */
    function beginNdtMarquee(vx, vy, clientX, clientY, mode) {
        isNdtMarqueeSelecting = true;
        ndtMarqueeMode = mode || 'replace';
        ndtMarqueeStartX = vx;
        ndtMarqueeStartY = vy;
        ndtMarqueeCurX = vx;
        ndtMarqueeCurY = vy;
        ndtMarqueeStartClientX = clientX;
        ndtMarqueeStartClientY = clientY;
        const cv = document.getElementById('ndtCanvas');
        if (cv) cv.style.cursor = 'crosshair';
        drawNdtCanvas();
    }

    /** 누른 자리의 비파괴 마킹 선택 키(핀 id 또는 disp_구역) — 없으면 '' */
    function ndtSelKeyAt(vx, vy) {
        if (currentNdtCategory === '변위' || currentNdtCategory === '부재변위') {
            const hd = findNdtDisplacementHit(vx, vy, { boxOnly: true }) || findNdtDisplacementHit(vx, vy);
            if (hd && hd.group && hd.group.id) return ndtDispSelKey(hd.group.id);
        }
        const hp = findNdtPinAt(vx, vy);
        return (hp && hp.item && hp.item.id) || '';
    }

    /**
     * 비파괴 고르기 네모 끝(마우스·터치 공통). screenDist = 누른 곳에서 뗀 곳까지 화면 거리.
     * 새로 고름: 비우고 네모 안 것만(끌지 않은 클릭이면 해제) / 더함·뺌: 끌었으면 네모 안 것, 안 끌었으면 누른 자리 하나.
     */
    function finishNdtMarqueeSelection(screenDist) {
        isNdtMarqueeSelecting = false;
        const mode = ndtMarqueeMode || 'replace';
        ndtMarqueeMode = 'replace';
        const x1 = Math.min(ndtMarqueeStartX, ndtMarqueeCurX);
        const y1 = Math.min(ndtMarqueeStartY, ndtMarqueeCurY);
        const x2 = Math.max(ndtMarqueeStartX, ndtMarqueeCurX);
        const y2 = Math.max(ndtMarqueeStartY, ndtMarqueeCurY);
        // 화면 픽셀 기준으로 탭/드래그 구분 (이미지 좌표 임계값은 줌아웃 시 오선택 유발)
        const tiny = screenDist < 10;
        let ids = [];
        if (tiny) {
            if (mode !== 'replace') ids = [ndtSelKeyAt(ndtMarqueeStartX, ndtMarqueeStartY)];
        } else {
            ids = collectNdtMarqueeHits(x1, y1, x2, y2);
        }
        applyCadSelection(selectedNdtIds, ids, mode);
        updateNdtSelectionBar();
        const cv = document.getElementById('ndtCanvas');
        if (cv) cv.style.cursor = ndtMode === 'MARK' ? 'crosshair' : 'default';
        drawNdtCanvas();
    }

    function initNdtEvents() {
        const canvas = document.getElementById('ndtCanvas');
        if (!canvas || canvas._ndtBound) return;
        canvas._ndtBound = true;

        canvas.addEventListener('mousedown', (e) => {
            // 터치 직후 합성 마우스 → 빈 곳 마퀴/오선택 방지
            if (ndtActivePointerIsTouch || Date.now() < ndtSuppressMouseUntil) return;
            // 2026-11-28 거리 재기: 끌면 화면 이동, 누르면 점(마킹·선택은 막음)
            if (window.measureState && window.measureState.target === 'ndt' && e.button === 0) {
                e.preventDefault();
                e.stopPropagation();
                if (typeof measurePointerDown === 'function') measurePointerDown(e.clientX, e.clientY, false, e.shiftKey);
                return;
            }
            if (e.button === 1) {
                e.preventDefault();
                ndtStartMouseX = e.clientX;
                ndtStartMouseY = e.clientY;
                ndtInitialOffsetX = ndtView.offsetX;
                ndtInitialOffsetY = ndtView.offsetY;
                isNdtDragging = true;
                isNdtMarkingDrag = false;
                isNdtDisplacementMarking = false;
                isNdtMarqueeSelecting = false;
                isDraggingNdtPinGroup = false;
                pendingNdtDispHit = null;
                pendingNdtPinHit = null;
                canvas.style.cursor = 'grabbing';
                return;
            }
            if (e.button !== 0) return;
            // 2026-11-17 CAD식 선택: 그냥 = 새로 고름 / Ctrl(⌘) = 더함 / Shift = 뺌 (결함위치도와 같음)
            const selMode = resolveCadSelectMode(e, ndtSelectAddMode);
            const additive = selMode !== 'replace';
            const rect = canvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            const rawVx = (mouseX - ndtView.offsetX) / ndtView.scale;
            const rawVy = (mouseY - ndtView.offsetY) / ndtView.scale;
            const pt = viewToNdtImgCoords(rawVx, rawVy);
            const vx = pt.x;
            const vy = pt.y;

            ndtStartMouseX = e.clientX;
            ndtStartMouseY = e.clientY;
            ndtInitialOffsetX = ndtView.offsetX;
            ndtInitialOffsetY = ndtView.offsetY;

            // 2026-11-17 Ctrl·Shift를 누른 채 누르면 마킹 위든 빈 곳이든 고르기 네모(더함·뺌).
            // 끌지 않고 떼면 누른 자리의 마킹 하나만 더하거나 뺀다(mouseup). 끌어 옮기기는 수정키 없이.
            if (additive && ndtMode === 'PAN') {
                beginNdtMarquee(vx, vy, e.clientX, e.clientY, selMode);
                return;
            }
            // 2026-11-28 「가이드선」 그리기 모드: 누른 채 끌면 직선, 그냥 누르면 그 자리 선 지우기
            if (ndtGuideDrawMode && isNdtDispCategory()) {
                beginNdtGuideDraft(vx, vy, e.clientX, e.clientY);
                return;
            }

            // 균열모니터: 도면에 찍은 게이지 마킹(아래 일반 핀 처리)이 우선, 없으면 예전 방식의
            // 균열 결함 연결 게이지 핀. 빈 곳은 MARK면 새 게이지 마킹, PAN이면 열린 팝업 닫기.
            if (currentNdtCategory === '균열모니터' && !findNdtPinAt(vx, vy)) {
                // 2026-12-14 [B72] 결함 연결 게이지만 고른다(다른 결함·결함위치도 필터에 가리지 않게).
                // 누른 채 끌면 도면 이동 — 떼었을 때 거의 안 움직였으면 측정 팝업
                const crackHit = findNdtPinAt(vx, vy, getCurrentFloorDefectGaugeProxies());
                if (crackHit && crackHit.item && crackHit.item._gaugeDefect) {
                    pendingNdtCrackDefectHit = { defect: crackHit.item._gaugeDefect, grabX: vx, grabY: vy };
                    isNdtDragging = true;
                    return;
                }
                if (ndtMode === 'PAN' && isNdtCrackMonitorModalOpen()) {
                    closeNdtCrackMonitorModal();
                    return;
                }
            }
            // 바닥 수직변위 및 부재변위: 전용 그룹/포인트 히트
            if (currentNdtCategory === '변위' || currentNdtCategory === '부재변위') {
                const hitDisp = findNdtDisplacementHit(vx, vy);
                if (hitDisp) {
                    const gid = hitDisp.group && hitDisp.group.id;
                    const selKey = gid ? ndtDispSelKey(gid) : null;
                    if (selKey) {
                        if (additive) {
                            applyCadSelection(selectedNdtIds, [selKey], selMode);
                        } else if (!selectedNdtIds.has(selKey) || selectedNdtIds.size <= 1) {
                            selectedNdtIds = new Set([selKey]);
                        }
                        updateNdtSelectionBar();
                        drawNdtCanvas();
                    }
                    pendingNdtDispHit = { hit: hitDisp, grabX: vx, grabY: vy, additive };
                    pendingNdtDispIsTouch = false;
                    if (pendingNdtLongPressTimer) {
                        clearTimeout(pendingNdtLongPressTimer);
                        pendingNdtLongPressTimer = null;
                    }
                    pendingNdtDispArmed = true; // 마우스: 홀딩 없이 바로 드래그
                    return;
                }
            } else {
                // Check hit test on existing NDT pin (Box or Target point)
                // 클릭=수정창 / 드래그=이동 — 임계값 넘기기 전에는 pending만 보관
                const hitPin = findNdtPinAt(vx, vy);
                if (hitPin) {
                    const id = hitPin.item && hitPin.item.id;
                    if (id) {
                        if (additive) {
                            applyCadSelection(selectedNdtIds, [id], selMode);
                        } else if (!selectedNdtIds.has(id) || selectedNdtIds.size <= 1) {
                            selectedNdtIds = new Set([id]);
                        }
                        updateNdtSelectionBar();
                        drawNdtCanvas();
                    }
                    pendingNdtPinHit = {
                        item: hitPin.item,
                        part: hitPin.part,
                        grabX: vx,
                        grabY: vy,
                        additive
                    };
                    pendingNdtPinIsTouch = false;
                    pendingNdtPinArmed = true;
                    ndtActivePointerIsTouch = false;
                    clearPendingNdtLongPress();
                    return;
                }
            }

            // 빈 곳 클릭 + 등록창 열려 있으면 닫기 (결함위치도와 동일)
            if (ndtMode === 'PAN' && currentNdtCategory === '균열모니터' && isNdtCrackMonitorModalOpen()) {
                closeNdtCrackMonitorModal();
                return;
            }
            if (ndtMode === 'PAN' && isNdtModalOpen()) {
                if (window.BsaTypingPopup && typeof window.BsaTypingPopup.isOpen === 'function' && window.BsaTypingPopup.isOpen()) return;
                if (window.BsaFinishMemberChooser && typeof window.BsaFinishMemberChooser.isOpen === 'function' && window.BsaFinishMemberChooser.isOpen()) return;
                closeNdtModal();
                if (!additive) {
                    selectedNdtIds.clear();
                    updateNdtSelectionBar();
                    drawNdtCanvas();
                }
                return;
            }

            // 바닥 수직변위 및 부재변위: 빈 곳 클릭 시 새 지점 등록
            if (currentNdtCategory === '변위' || currentNdtCategory === '부재변위') {
                if (ndtMode === 'MARK') {
                    isNdtDisplacementMarking = true;
                    window._ndtDispMarkCoords = { x: vx, y: vy };
                    return;
                }
            } else if (ndtMode === 'MARK') {
                // 균열모니터도 일반 마킹과 같이 찍기/끌기 → 놓을 때 게이지 마킹 생성
                isNdtMarkingDrag = true;
                window._ndtMarkStartCoords = { x: vx, y: vy };
                window._ndtMarkCurrentCoords = { x: vx, y: vy };
            } else {
                // 좌클릭 빈 곳 = 마퀴 선택 (화면 이동은 휠클릭)
                beginNdtMarquee(vx, vy, e.clientX, e.clientY, selMode);
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (ndtActivePointerIsTouch) return;
            const canvas = document.getElementById('ndtCanvas');
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            const rawVx = (mouseX - ndtView.offsetX) / ndtView.scale;
            const rawVy = (mouseY - ndtView.offsetY) / ndtView.scale;
            const pt = viewToNdtImgCoords(rawVx, rawVy);
            const vx = pt.x;
            const vy = pt.y;

            if (ndtGuideDraft) {
                updateNdtGuideDraft(vx, vy, e);
                return;
            }
            if (window.state && window.state.currentTab === 'tab-ndt' && !isNdtDragging) {
                const onCanvas = mouseX >= 0 && mouseY >= 0 && mouseX <= rect.width && mouseY <= rect.height;
                if (onCanvas) updateNdtGuideHover(vx, vy, e);
                else if (ndtGuideHover) { ndtGuideHover = null; drawNdtCanvas(); }
            }

            if (pendingNdtPinHit && !isDraggingNdtPin && !isDraggingNdtPinGroup) {
                const dx = e.clientX - ndtStartMouseX;
                const dy = e.clientY - ndtStartMouseY;
                if (Math.hypot(dx, dy) > 6 && (pendingNdtPinArmed || !pendingNdtPinIsTouch)) {
                    const item = pendingNdtPinHit.item;
                    const grabX = pendingNdtPinHit.grabX;
                    const grabY = pendingNdtPinHit.grabY;
                    const multiGroup = item && item.id
                        && selectedNdtIds.size > 1
                        && selectedNdtIds.has(item.id)
                        && pendingNdtPinHit.part === 'box';
                    clearPendingNdtLongPress();
                    if (multiGroup) {
                        isDraggingNdtPinGroup = true;
                        ndtGroupDragLastX = grabX;
                        ndtGroupDragLastY = grabY;
                        pendingNdtPinHit = null;
                        canvas.style.cursor = 'move';
                    } else {
                        isDraggingNdtPin = true;
                        activeDragNdtPin = item;
                        dragNdtPart = pendingNdtPinHit.part;
                        if (dragNdtPart === 'rotate') {
                            beginNdtTiltRotateSession(item, grabX, grabY, item.category || '기울기');
                        } else if (dragNdtPart === 'target') {
                            ndtPinDragOffsetX = grabX - (item.targetX !== undefined ? item.targetX : (item.x || 0));
                            ndtPinDragOffsetY = grabY - (item.targetY !== undefined ? item.targetY : (item.y || 0));
                        } else if (dragNdtPart === 'box') {
                            ndtPinDragOffsetX = grabX - (item.boxX !== undefined ? item.boxX : (item.x || 0));
                            ndtPinDragOffsetY = grabY - (item.boxY !== undefined ? item.boxY : (item.y || 0));
                        } else {
                            ndtPinDragOffsetX = grabX - (item.x || 0);
                            ndtPinDragOffsetY = grabY - (item.y || 0);
                        }
                        pendingNdtPinHit = null;
                        canvas.style.cursor = 'move';
                    }
                } else {
                    return;
                }
            }

            if (pendingNdtDispHit && !isDraggingNdtDisplacement) {
                const dx = e.clientX - ndtStartMouseX;
                const dy = e.clientY - ndtStartMouseY;
                if (Math.hypot(dx, dy) > 6) {
                    isDraggingNdtDisplacement = true;
                    activeDragNdtDisplacementGroup = pendingNdtDispHit.hit.group;
                    activeDragNdtDisplacementPoint = pendingNdtDispHit.hit.type === 'point' ? pendingNdtDispHit.hit.point : null;
                    const grabX = pendingNdtDispHit.grabX;
                    const grabY = pendingNdtDispHit.grabY;
                    if (activeDragNdtDisplacementPoint) {
                        ndtDispDragOffsetX = grabX - activeDragNdtDisplacementPoint.x;
                        ndtDispDragOffsetY = grabY - activeDragNdtDisplacementPoint.y;
                    } else {
                        const g = activeDragNdtDisplacementGroup;
                        const bx = g.boxX !== undefined ? g.boxX : (g.points[0] ? g.points[0].x : 0);
                        const by = g.boxY !== undefined ? g.boxY : (g.points[0] ? g.points[0].y : 0);
                        ndtDispDragOffsetX = grabX - bx;
                        ndtDispDragOffsetY = grabY - by;
                    }
                    pendingNdtDispHit = null;
                    canvas.style.cursor = 'move';
                } else {
                    return;
                }
            }

            if (isDraggingNdtDisplacement && activeDragNdtDisplacementGroup) {
                if (activeDragNdtDisplacementPoint) {
                    const sp = snapNdtDispCoords(vx - ndtDispDragOffsetX, vy - ndtDispDragOffsetY, e);
                    activeDragNdtDisplacementPoint.x = sp.x;
                    activeDragNdtDisplacementPoint.y = sp.y;
                } else {
                    activeDragNdtDisplacementGroup.boxX = vx - ndtDispDragOffsetX;
                    activeDragNdtDisplacementGroup.boxY = vy - ndtDispDragOffsetY;
                }
                drawNdtCanvas();
            } else if (isDraggingNdtPinGroup) {
                const dx = vx - ndtGroupDragLastX;
                const dy = vy - ndtGroupDragLastY;
                if (dx || dy) {
                    const floorPins = getCurrentFloorNdtData();
                    selectedNdtIds.forEach((id) => {
                        if (String(id).startsWith('disp_')) {
                            const gid = id.slice(5);
                            const g = getCurrentFloorDisplacementGroups(currentNdtCategory).find(x => x.id === gid);
                            if (g) translateNdtDispGroupBy(g, dx, dy);
                        } else {
                            const pin = floorPins.find(x => x.id === id);
                            if (pin) translateNdtPinBy(pin, dx, dy);
                        }
                    });
                    ndtGroupDragLastX = vx;
                    ndtGroupDragLastY = vy;
                    drawNdtCanvas();
                }
            } else if (isDraggingNdtPin && activeDragNdtPin) {
                if (dragNdtPart === 'rotate') {
                    applyNdtTiltRotateSession(activeDragNdtPin, activeDragNdtPin.category || '기울기', vx, vy);
                } else if (dragNdtPart === 'target') {
                    if (activeDragNdtPin.category === '기울기') {
                        updateNdtTiltArrowFromDrag(activeDragNdtPin, '기울기', vx, vy);
                    } else {
                        activeDragNdtPin.targetX = vx - ndtPinDragOffsetX;
                        activeDragNdtPin.targetY = vy - ndtPinDragOffsetY;
                    }
                } else if (dragNdtPart === 'box') {
                    activeDragNdtPin.boxX = vx - ndtPinDragOffsetX;
                    activeDragNdtPin.boxY = vy - ndtPinDragOffsetY;
                } else {
                    const newX = vx - ndtPinDragOffsetX;
                    const newY = vy - ndtPinDragOffsetY;
                    const dx = newX - (activeDragNdtPin.x || newX);
                    const dy = newY - (activeDragNdtPin.y || newY);
                    activeDragNdtPin.x = newX;
                    activeDragNdtPin.y = newY;
                    activeDragNdtPin.boxX = (activeDragNdtPin.boxX !== undefined ? activeDragNdtPin.boxX : newX) + dx;
                    activeDragNdtPin.boxY = (activeDragNdtPin.boxY !== undefined ? activeDragNdtPin.boxY : newY) + dy;
                    activeDragNdtPin.targetX = (activeDragNdtPin.targetX !== undefined ? activeDragNdtPin.targetX : newX) + dx;
                    activeDragNdtPin.targetY = (activeDragNdtPin.targetY !== undefined ? activeDragNdtPin.targetY : newY) + dy;
                }
                drawNdtCanvas();
            } else if (isNdtMarqueeSelecting) {
                ndtMarqueeCurX = vx;
                ndtMarqueeCurY = vy;
                drawNdtCanvas();
            } else if (isNdtMarkingDrag) {
                window._ndtMarkCurrentCoords = { x: vx, y: vy };
                drawNdtCanvas();
            } else if (isNdtDragging) {
                const dx = e.clientX - ndtStartMouseX;
                const dy = e.clientY - ndtStartMouseY;
                ndtView.offsetX = ndtInitialOffsetX + dx;
                ndtView.offsetY = ndtInitialOffsetY + dy;
                drawNdtCanvas();
            } else if (mouseX >= 0 && mouseX <= rect.width && mouseY >= 0 && mouseY <= rect.height) {
                if (ndtMode === 'MARK') {
                    canvas.style.cursor = 'crosshair';
                } else if (currentNdtCategory === '변위' || currentNdtCategory === '부재변위') {
                    const hitDisp = findNdtDisplacementHit(vx, vy);
                    if (hitDisp) {
                        canvas.style.cursor = hitDisp.type === 'point' ? 'pointer' : 'move';
                    } else {
                        canvas.style.cursor = 'default';
                    }
                } else if (currentNdtCategory === '균열모니터') {
                    const gaugeHit = findNdtPinAt(vx, vy);
                    const crackHit = gaugeHit ? null : findNdtPinAt(vx, vy, getCurrentFloorDefectGaugeProxies());
                    if (gaugeHit) {
                        canvas.style.cursor = gaugeHit.part === 'target' ? 'pointer' : 'move';
                    } else if (crackHit && crackHit.item && crackHit.item._gaugeDefect) {
                        canvas.style.cursor = 'pointer';
                    } else {
                        canvas.style.cursor = 'default';
                    }
                } else {
                    const hit = findNdtPinAt(vx, vy);
                    if (hit) {
                        canvas.style.cursor = hit.part === 'target' ? 'pointer' : (hit.part === 'rotate' ? 'grab' : 'move');
                    } else {
                        canvas.style.cursor = 'default';
                    }
                }
            }
        });

        window.addEventListener('mouseup', (e) => {
            if (ndtActivePointerIsTouch) return;
            if (ndtGuideDraft) {
                finishNdtGuideDraft(e.clientX, e.clientY);
                return;
            }
            try {
            if (pendingNdtCrackDefectHit && !isDraggingNdtPin && !isDraggingNdtPinGroup) {
                const defect = pendingNdtCrackDefectHit.defect;
                pendingNdtCrackDefectHit = null;
                const moved = Math.hypot(e.clientX - ndtStartMouseX, e.clientY - ndtStartMouseY);
                if (isNdtDragging) {
                    isNdtDragging = false;
                    const cv = document.getElementById('ndtCanvas');
                    if (cv) cv.style.cursor = ndtMode === 'MARK' ? 'crosshair' : 'default';
                }
                if (moved < 6 && defect && defect.id) openNdtCrackMonitorModal(defect.id, state.currentFloor);
                return;
            }
            if (pendingNdtPinHit && !isDraggingNdtPin && !isDraggingNdtPinGroup) {
                const item = pendingNdtPinHit.item;
                const wasAdditive = !!pendingNdtPinHit.additive;
                const part = pendingNdtPinHit.part;
                pendingNdtPinHit = null;
                if (part === 'rotate') return;
                if (item && !wasAdditive) openNdtItemEditor(item);
                return;
            }
            if (pendingNdtDispHit && !isDraggingNdtDisplacement) {
                const hit = pendingNdtDispHit.hit;
                const wasAdditive = !!pendingNdtDispHit.additive;
                pendingNdtDispHit = null;
                if (wasAdditive) return;
                if (hit.type === 'point') {
                    setActiveNdtDispGroup(hit.group);
                    openNdtDisplacementModal(hit.point.x, hit.point.y, hit.group, hit.point);
                } else {
                    setActiveNdtDispGroup(hit.group);
                    openNdtDisplacementGroupEditModal(hit.group);
                    window.showToast(`${hit.group.groupNo} 구역 · 레벨·길이를 입력하세요 (마킹 시 지점 번호 이어짐)`, 'info', 2800);
                }
                return;
            }
            pendingNdtDispHit = null;
            if (isDraggingNdtDisplacement) {
                // 지점을 끌어 옮긴 것도 구역 수정이다 — 시각을 올려야 다른 기기의 옛 위치가 이기지 않는다
                touchNdtDispGroup(activeDragNdtDisplacementGroup);
                isDraggingNdtDisplacement = false;
                activeDragNdtDisplacementGroup = null;
                activeDragNdtDisplacementPoint = null;
                saveStateToLocalStorage();
                const canvas = document.getElementById('ndtCanvas');
                if (canvas) canvas.style.cursor = ndtMode === 'MARK' ? 'crosshair' : 'default';
                drawNdtCanvas();
            }
            if (isNdtDisplacementMarking) {
                isNdtDisplacementMarking = false;
                const coords = window._ndtDispMarkCoords || { x: 100, y: 100 };
                placeNdtDisplacementMarkAndEdit(coords.x, coords.y, e);
            }
            if (isDraggingNdtPinGroup) {
                touchMovedNdtItems(null);   // 함께 옮긴 핀·구역의 시각을 올린다
                isDraggingNdtPinGroup = false;
                saveStateToLocalStorage();
                const canvas = document.getElementById('ndtCanvas');
                if (canvas) canvas.style.cursor = ndtMode === 'MARK' ? 'crosshair' : 'default';
                drawNdtCanvas();
            }
            if (isDraggingNdtPin) {
                if (activeDragNdtPin) {
                    window._pendingNdtExtra = {
                        targetX: activeDragNdtPin.targetX !== undefined ? activeDragNdtPin.targetX : (activeDragNdtPin.x || 0),
                        targetY: activeDragNdtPin.targetY !== undefined ? activeDragNdtPin.targetY : (activeDragNdtPin.y || 0),
                        boxX: activeDragNdtPin.boxX !== undefined ? activeDragNdtPin.boxX : (activeDragNdtPin.x || 0),
                        boxY: activeDragNdtPin.boxY !== undefined ? activeDragNdtPin.boxY : (activeDragNdtPin.y || 0)
                    };
                }
                endNdtTiltRotateSession();
                if (activeDragNdtPin) touchMovedNdtItems(activeDragNdtPin);   // 끌어 옮긴 위치가 다른 기기의 옛 위치에 지지 않게
                isDraggingNdtPin = false;
                activeDragNdtPin = null;
                dragNdtPart = 'box';
                saveStateToLocalStorage();
                const canvas = document.getElementById('ndtCanvas');
                if (canvas) canvas.style.cursor = ndtMode === 'MARK' ? 'crosshair' : 'default';
                drawNdtCanvas();
            }
            if (isNdtMarqueeSelecting) {
                finishNdtMarqueeSelection(Math.hypot(
                    (e.clientX || 0) - ndtMarqueeStartClientX,
                    (e.clientY || 0) - ndtMarqueeStartClientY
                ));
            }
            if (isNdtMarkingDrag) {
                isNdtMarkingDrag = false;
                const start = window._ndtMarkStartCoords || { x: 100, y: 100 };
                const end = window._ndtMarkCurrentCoords || start;

                const dx = start.x - end.x;
                const dy = start.y - end.y;
                let autoDir = '←';
                if (Math.hypot(dx, dy) > 8) {
                    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                    if (angleDeg >= -22.5 && angleDeg < 22.5) autoDir = '→';
                    else if (angleDeg >= 22.5 && angleDeg < 67.5) autoDir = '↘';
                    else if (angleDeg >= 67.5 && angleDeg < 112.5) autoDir = '↓';
                    else if (angleDeg >= 112.5 && angleDeg < 157.5) autoDir = '↙';
                    else if (angleDeg >= 157.5 || angleDeg < -157.5) autoDir = '←';
                    else if (angleDeg >= -157.5 && angleDeg < -112.5) autoDir = '↖';
                    else if (angleDeg >= -112.5 && angleDeg < -67.5) autoDir = '↑';
                    else if (angleDeg >= -67.5 && angleDeg < -22.5) autoDir = '↗';
                }

                const distMoved = Math.hypot(start.x - end.x, start.y - end.y);
                // PC: 끌면 끈 자리에 박스(예전 그대로), 클릭만 하면 결함위치도처럼 박스를 점 위·빈 자리로
                const autoPos = distMoved > 10 ? null : placeNewNdtMarkBox(start.x, start.y, currentNdtCategory);
                const targetX = start.x;
                const targetY = start.y;
                const boxX = autoPos ? autoPos.boxX : end.x;
                const boxY = autoPos ? autoPos.boxY : end.y;

                if (currentNdtCategory === '균열모니터') {
                    createCrackGaugeMarkAt({ targetX, targetY, boxX, boxY });
                } else openNdtModal(start.x, start.y, null, {
                    targetX,
                    targetY,
                    boxX,
                    boxY,
                    dispDirection: autoDir
                });
            }
            if (isNdtDragging) {
                isNdtDragging = false;
                const canvas = document.getElementById('ndtCanvas');
                if (canvas) canvas.style.cursor = ndtMode === 'MARK' ? 'crosshair' : 'default';
            }
            } finally {
                if (typeof scheduleFlushPendingRemoteSync === 'function') scheduleFlushPendingRemoteSync();
            }
        });

        canvas.addEventListener('auxclick', (e) => {
            if (e.button === 1) e.preventDefault();
        });

        const btnDelNdtSel = document.getElementById('btnDeleteSelectedNdt');
        if (btnDelNdtSel && !btnDelNdtSel.dataset.ndtSelBound) {
            btnDelNdtSel.dataset.ndtSelBound = '1';
            btnDelNdtSel.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                deleteSelectedNdtMarks();
            });
        }

        const btnRotateNdtSel = document.getElementById('btnRotateSelectedNdtTilt');
        if (btnRotateNdtSel && !btnRotateNdtSel.dataset.ndtSelBound) {
            btnRotateNdtSel.dataset.ndtSelBound = '1';
            btnRotateNdtSel.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                window.rotateSelectedNdtTiltBoxes();
            });
        }
        // 우측 레일과 하단 바에 같은 버튼이 하나씩 있다(id가 서로 다름) — 둘 다 연결
        ['mobileNdtBtnRotateTilt', 'mobileNdtFabBtnRotateTilt'].forEach((id) => {
            const btnRotateNdtMobile = document.getElementById(id);
            if (!btnRotateNdtMobile || btnRotateNdtMobile.dataset.ndtSelBound) return;
            btnRotateNdtMobile.dataset.ndtSelBound = '1';
            btnRotateNdtMobile.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                window.rotateSelectedNdtTiltBoxes();
            });
        });
        syncNdtTiltRotateButtons();
        syncNdtDispUndoButton();

        const btnUndoDisp = document.getElementById('btnNdtUndoDispMark');
        if (btnUndoDisp && !btnUndoDisp.dataset.ndtUndoBound) {
            btnUndoDisp.dataset.ndtUndoBound = '1';
            btnUndoDisp.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                undoLastNdtDisplacementMark();
            });
        }
        ['mobileNdtBtnUndoDisp', 'mobileNdtFabBtnUndoDisp'].forEach((id) => {
            const btnUndoDispMobile = document.getElementById(id);
            if (!btnUndoDispMobile || btnUndoDispMobile.dataset.ndtUndoBound) return;
            btnUndoDispMobile.dataset.ndtUndoBound = '1';
            btnUndoDispMobile.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                undoLastNdtDisplacementMark();
            });
        });
        [['.ndt-guide-draw-btn', () => window.toggleNdtGuideDrawMode()],
            ['.ndt-guide-snap-btn', () => window.toggleNdtGuideSnap()],
            ['.ndt-guide-clear-btn', () => window.clearNdtGuides()]].forEach(([sel, fn]) => {
            document.querySelectorAll(sel).forEach((btn) => {
                if (btn.dataset.ndtGuideBound) return;
                btn.dataset.ndtGuideBound = '1';
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    fn();
                });
            });
        });
        document.querySelectorAll('.ndt-disp-new-group-btn').forEach((btn) => {
            if (btn.dataset.ndtNewGroupBound) return;
            btn.dataset.ndtNewGroupBound = '1';
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                window.startNewNdtDispGroupMarking();
            });
        });

        canvas.addEventListener('touchstart', (e) => {
            ndtTouchStartedOnCanvas = true;
            if (window.measureState && window.measureState.target === 'ndt' && e.touches.length === 1 && !isNdtPinching) {
                ndtSuppressMouseUntil = Date.now() + 700;
                if (e.cancelable) e.preventDefault();
                e.stopPropagation();
                if (typeof measurePointerDown === 'function') measurePointerDown(e.touches[0].clientX, e.touches[0].clientY, true, false);
                return;
            }
            if (e.touches.length === 1 && !isNdtPinching) {
                const touch = e.touches[0];
                const pt = ndtClientToImg(touch.clientX, touch.clientY);
                const vx = pt.x;
                const vy = pt.y;

                ndtStartMouseX = touch.clientX;
                ndtStartMouseY = touch.clientY;
                ndtInitialOffsetX = ndtView.offsetX;
                ndtInitialOffsetY = ndtView.offsetY;
                ndtActivePointerIsTouch = true;
                ndtTouchMayPageScroll = false;
                ndtSuppressMouseUntil = Date.now() + 700;
                isNdtMarqueeSelecting = false;
                clearPendingNdtLongPress();

                // 2026-11-28 「가이드선」 그리기 모드
                if (ndtGuideDrawMode && isNdtDispCategory()) {
                    if (e.cancelable) e.preventDefault();
                    beginNdtGuideDraft(vx, vy, touch.clientX, touch.clientY);
                    return;
                }

                if (currentNdtCategory === '균열모니터' && !findNdtPinAt(vx, vy)) {
                    const crackHit = findNdtPinAt(vx, vy, getCurrentFloorDefectGaugeProxies());   // [B72]
                    if (crackHit && crackHit.item && crackHit.item._gaugeDefect) {
                        if (e.cancelable) e.preventDefault();
                        pendingNdtCrackDefectHit = { defect: crackHit.item._gaugeDefect, grabX: vx, grabY: vy };
                        isNdtDragging = true;   // 끌면 도면 이동(핀 위에서도)
                        return;
                    }
                    if (ndtMode === 'PAN' && isNdtCrackMonitorModalOpen()) {
                        if (e.cancelable) e.preventDefault();
                        closeNdtCrackMonitorModal();
                        return;
                    }
                }

                const hitPin = findNdtPinAt(vx, vy);
                if (hitPin) {
                    if (e.cancelable) e.preventDefault();
                    const id = hitPin.item && hitPin.item.id;
                    // 2026-10-20 결함위치도와 같게: 누르는 순간엔 선택을 바꾸지 않는다(그대로 밀면 도면 팬, 선택 유지).
                    // 떼면(탭) 선택 → 이미 선택된 것을 다시 탭하면 수정창. 0.3초 꾹 누르면 선택하고 끌어 이동.
                    pendingNdtPinHit = {
                        item: hitPin.item,
                        part: hitPin.part,
                        grabX: vx,
                        grabY: vy,
                        wasSelected: !!(id && selectedNdtIds.has(id)),
                        startedAt: Date.now()
                    };
                    pendingNdtPinIsTouch = true;
                    pendingNdtPinArmed = false;
                    pendingNdtLongPressTimer = setTimeout(() => {
                        if (!pendingNdtPinHit || !pendingNdtPinIsTouch) return;
                        pendingNdtPinArmed = true;
                        const hid = pendingNdtPinHit.item && pendingNdtPinHit.item.id;
                        if (hid && !selectedNdtIds.has(hid)) {
                            if (ndtSelectAddMode) selectedNdtIds.add(hid);
                            else selectedNdtIds = new Set([hid]);
                            updateNdtSelectionBar();
                        }
                        try { if (navigator.vibrate) navigator.vibrate(12); } catch (_e) { /* ignore */ }
                        drawNdtCanvas();
                        refreshNdtLoupe(ndtStartMouseX, ndtStartMouseY);
                    }, NDT_TOUCH_LONG_PRESS_MS);
                    return;
                }

                if (currentNdtCategory === '변위' || currentNdtCategory === '부재변위') {
                    // 터치: 지점 원과 구역 박스가 겹치면 박스 먼저
                    const hitDisp = findNdtDisplacementHit(vx, vy, { boxOnly: true }) || findNdtDisplacementHit(vx, vy);
                    if (hitDisp) {
                        if (e.cancelable) e.preventDefault();
                        const dispKey = hitDisp.group && hitDisp.group.id ? ndtDispSelKey(hitDisp.group.id) : '';
                        pendingNdtDispHit = { hit: hitDisp, grabX: vx, grabY: vy, wasSelected: !!(dispKey && selectedNdtIds.has(dispKey)) };
                        pendingNdtDispIsTouch = true;
                        pendingNdtDispArmed = false;
                        // 0.3초 꾹 누른 뒤 끌면 이동 (바로 밀면 도면 팬)
                        pendingNdtLongPressTimer = setTimeout(() => {
                            if (!pendingNdtDispHit || !pendingNdtDispIsTouch) return;
                            pendingNdtDispArmed = true;
                            if (dispKey && !selectedNdtIds.has(dispKey)) {
                                if (ndtSelectAddMode) selectedNdtIds.add(dispKey);
                                else selectedNdtIds = new Set([dispKey]);
                                updateNdtSelectionBar();
                            }
                            try { if (navigator.vibrate) navigator.vibrate(12); } catch (_e) { /* ignore */ }
                            drawNdtCanvas();
                        }, NDT_TOUCH_LONG_PRESS_MS);
                        return;
                    }
                    if (ndtMode === 'MARK') {
                        if (e.cancelable) e.preventDefault();
                        ndtGestureCancelledByPinch = false;
                        isNdtDisplacementMarking = true;
                        window._ndtDispMarkCoords = { x: vx, y: vy };
                        return;
                    }
                }

                if (ndtMode === 'MARK') {
                    if (e.cancelable) e.preventDefault();
                    // 균열모니터도 일반 마킹과 같이 찍기/끌기 → 손을 떼면 게이지 마킹 생성
                    isNdtMarkingDrag = true;
                    window._ndtMarkStartCoords = { x: vx, y: vy };
                    window._ndtMarkCurrentCoords = { x: vx, y: vy };
                } else if (ndtMarqueeSelectEnabled && ndtMode === 'PAN') {
                    if (e.cancelable) e.preventDefault();
                    beginNdtMarquee(vx, vy, touch.clientX, touch.clientY, resolveCadSelectMode(null, ndtSelectAddMode));
                } else if (layoutIsCompactWidth()) {
                    // 모바일 PAN: 도면 위 한손가락 드래그는 페이지 스크롤이 아니라 도면 팬만
                    ndtTouchMayPageScroll = false;
                    isNdtDragging = true;
                    if (e.cancelable) e.preventDefault();
                } else {
                    ndtTouchMayPageScroll = false;
                    isNdtDragging = true;
                }
            } else if (e.touches.length >= 2) {
                cancelNdtGestureForPinch();
                isNdtPinching = true;
                hideTouchLoupe(NDT_LOUPE_ID);
                const rect = canvas.getBoundingClientRect();
                ndtPinchDist = getTouchDistance(e.touches[0], e.touches[1]);
                ndtPinchScale = ndtView.scale;
                const mid = getTouchMidpoint(e.touches[0], e.touches[1], rect);
                ndtPinchMidX = mid.x;
                ndtPinchMidY = mid.y;
                ndtPinchOffsetX = ndtView.offsetX;
                ndtPinchOffsetY = ndtView.offsetY;
            }
        }, { passive: false });

        window.addEventListener('touchmove', (e) => {
            // 조사표 등 다른 탭 / 도면 밖에서 시작한 터치 → 스크롤 잠금 금지
            if (window.state && window.state.currentTab !== 'tab-ndt') return;
            if (!ndtTouchStartedOnCanvas) return;
            if (ndtGuideDraft) {
                if (e.touches.length >= 2) {
                    cancelNdtGuideDraft();
                } else if (e.touches.length === 1) {
                    if (e.cancelable) e.preventDefault();
                    const tg = e.touches[0];
                    const gp = ndtClientToImg(tg.clientX, tg.clientY);
                    updateNdtGuideDraft(gp.x, gp.y);
                    refreshNdtLoupe(tg.clientX, tg.clientY);
                    return;
                }
            }
            if (isNdtPinching && e.touches.length >= 2) {
                if (e.cancelable) e.preventDefault();
                const canvas = document.getElementById('ndtCanvas');
                if (!canvas) return;
                const rect = canvas.getBoundingClientRect();
                const currentDist = getTouchDistance(e.touches[0], e.touches[1]);
                if (ndtPinchDist > 0) {
                    const scaleFactor = currentDist / ndtPinchDist;
                    const lim = getNdtViewScaleLimits();
                    const newScale = Math.min(Math.max(lim.min, ndtPinchScale * scaleFactor), lim.max);
                    const currentMid = getTouchMidpoint(e.touches[0], e.touches[1], rect);

                    const imgX = (ndtPinchMidX - ndtPinchOffsetX) / ndtPinchScale;
                    const imgY = (ndtPinchMidY - ndtPinchOffsetY) / ndtPinchScale;

                    ndtView.scale = newScale;
                    ndtView.offsetX = currentMid.x - imgX * newScale;
                    ndtView.offsetY = currentMid.y - imgY * newScale;

                    const zoomTxt = document.getElementById('ndtZoomScaleText');
                    if (zoomTxt) zoomTxt.textContent = formatNdtZoomLabel();
                    drawNdtCanvas();
                }
            } else if (!isNdtPinching && (pendingNdtPinHit || isDraggingNdtPin) && e.touches.length === 1) {
                if (e.cancelable) e.preventDefault();
                const canvas = document.getElementById('ndtCanvas');
                if (!canvas) return;
                const touch = e.touches[0];

                if (pendingNdtPinHit && !isDraggingNdtPin) {
                    const dx = touch.clientX - ndtStartMouseX;
                    const dy = touch.clientY - ndtStartMouseY;
                    const dist = Math.hypot(dx, dy);
                    if (!pendingNdtPinArmed) {
                        // 번호박스·화살표(target) 모두: 홀딩 전 이동이면 도면 팬
                        if (dist > 14) {
                            clearPendingNdtLongPress();
                            pendingNdtPinHit = null;
                            isNdtDragging = true;
                        }
                        return;
                    }
                    if (dist <= 8) {
                        refreshNdtLoupe(touch.clientX, touch.clientY);
                        return;
                    }
                    const item = pendingNdtPinHit.item;
                    const grabX = pendingNdtPinHit.grabX;
                    const grabY = pendingNdtPinHit.grabY;
                    const multiGroup = item && item.id
                        && selectedNdtIds.size > 1
                        && selectedNdtIds.has(item.id)
                        && pendingNdtPinHit.part === 'box';
                    if (pendingNdtLongPressTimer) {
                        clearTimeout(pendingNdtLongPressTimer);
                        pendingNdtLongPressTimer = null;
                    }
                    if (multiGroup) {
                        isDraggingNdtPinGroup = true;
                        ndtGroupDragLastX = grabX;
                        ndtGroupDragLastY = grabY;
                        pendingNdtPinHit = null;
                    } else {
                        isDraggingNdtPin = true;
                        activeDragNdtPin = item;
                        dragNdtPart = pendingNdtPinHit.part;
                        if (dragNdtPart === 'rotate') {
                            beginNdtTiltRotateSession(item, grabX, grabY, item.category || '기울기');
                        } else if (dragNdtPart === 'target') {
                            ndtPinDragOffsetX = grabX - (item.targetX !== undefined ? item.targetX : (item.x || 0));
                            ndtPinDragOffsetY = grabY - (item.targetY !== undefined ? item.targetY : (item.y || 0));
                        } else if (dragNdtPart === 'box') {
                            ndtPinDragOffsetX = grabX - (item.boxX !== undefined ? item.boxX : (item.x || 0));
                            ndtPinDragOffsetY = grabY - (item.boxY !== undefined ? item.boxY : (item.y || 0));
                        } else {
                            ndtPinDragOffsetX = grabX - (item.x || 0);
                            ndtPinDragOffsetY = grabY - (item.y || 0);
                        }
                        pendingNdtPinHit = null;
                    }
                }

                if (isDraggingNdtPinGroup) {
                    const pt = ndtClientToImg(touch.clientX, touch.clientY);
                    const dx = pt.x - ndtGroupDragLastX;
                    const dy = pt.y - ndtGroupDragLastY;
                    ndtGroupDragLastX = pt.x;
                    ndtGroupDragLastY = pt.y;
                    const items = getCurrentFloorNdtData();
                    selectedNdtIds.forEach((id) => {
                        if (String(id).startsWith('disp_')) return;
                        const it = items.find(x => x && x.id === id);
                        if (!it) return;
                        if (it.boxX !== undefined) it.boxX += dx;
                        if (it.boxY !== undefined) it.boxY += dy;
                        if (it.targetX !== undefined) it.targetX += dx;
                        if (it.targetY !== undefined) it.targetY += dy;
                        if (it.x !== undefined) it.x += dx;
                        if (it.y !== undefined) it.y += dy;
                    });
                    drawNdtCanvas();
                    refreshNdtLoupe(touch.clientX, touch.clientY);
                    return;
                }

                if (!isDraggingNdtPin || !activeDragNdtPin) return;

                const pt = ndtClientToImg(touch.clientX, touch.clientY);
                const vx = pt.x;
                const vy = pt.y;

                if (dragNdtPart === 'rotate') {
                    applyNdtTiltRotateSession(activeDragNdtPin, activeDragNdtPin.category || '기울기', vx, vy);
                } else if (dragNdtPart === 'target') {
                    if (activeDragNdtPin.category === '기울기') {
                        updateNdtTiltArrowFromDrag(activeDragNdtPin, '기울기', vx, vy);
                    } else {
                        activeDragNdtPin.targetX = vx - ndtPinDragOffsetX;
                        activeDragNdtPin.targetY = vy - ndtPinDragOffsetY;
                    }
                } else if (dragNdtPart === 'box') {
                    activeDragNdtPin.boxX = vx - ndtPinDragOffsetX;
                    activeDragNdtPin.boxY = vy - ndtPinDragOffsetY;
                } else {
                    const newX = vx - ndtPinDragOffsetX;
                    const newY = vy - ndtPinDragOffsetY;
                    const dx = newX - (activeDragNdtPin.x || newX);
                    const dy = newY - (activeDragNdtPin.y || newY);
                    activeDragNdtPin.x = newX;
                    activeDragNdtPin.y = newY;
                    activeDragNdtPin.boxX = (activeDragNdtPin.boxX !== undefined ? activeDragNdtPin.boxX : newX) + dx;
                    activeDragNdtPin.boxY = (activeDragNdtPin.boxY !== undefined ? activeDragNdtPin.boxY : newY) + dy;
                    activeDragNdtPin.targetX = (activeDragNdtPin.targetX !== undefined ? activeDragNdtPin.targetX : newX) + dx;
                    activeDragNdtPin.targetY = (activeDragNdtPin.targetY !== undefined ? activeDragNdtPin.targetY : newY) + dy;
                }
                drawNdtCanvas();
                refreshNdtLoupe(touch.clientX, touch.clientY);
            } else if (!isNdtPinching && (pendingNdtDispHit || isDraggingNdtDisplacement) && e.touches.length === 1) {
                const canvas = document.getElementById('ndtCanvas');
                if (!canvas) return;
                const touch = e.touches[0];

                if (pendingNdtDispHit && !isDraggingNdtDisplacement) {
                    const dx = touch.clientX - ndtStartMouseX;
                    const dy = touch.clientY - ndtStartMouseY;
                    const dist = Math.hypot(dx, dy);
                    if (pendingNdtDispIsTouch && !pendingNdtDispArmed) {
                        // 홀딩 전 이동 → 도면 팬 (마킹이 따라오지 않음)
                        if (dist > 14) {
                            clearPendingNdtLongPress();
                            pendingNdtDispHit = null;
                            pendingNdtDispIsTouch = false;
                            isNdtDragging = true;
                        }
                        return;
                    }
                    if (dist > 6) {
                        if (e.cancelable) e.preventDefault();
                        isDraggingNdtDisplacement = true;
                        activeDragNdtDisplacementGroup = pendingNdtDispHit.hit.group;
                        activeDragNdtDisplacementPoint = pendingNdtDispHit.hit.type === 'point' ? pendingNdtDispHit.hit.point : null;
                        const grabX = pendingNdtDispHit.grabX;
                        const grabY = pendingNdtDispHit.grabY;
                        if (activeDragNdtDisplacementPoint) {
                            ndtDispDragOffsetX = grabX - activeDragNdtDisplacementPoint.x;
                            ndtDispDragOffsetY = grabY - activeDragNdtDisplacementPoint.y;
                        } else {
                            const g = activeDragNdtDisplacementGroup;
                            const bx = g.boxX !== undefined ? g.boxX : (g.points[0] ? g.points[0].x : 0);
                            const by = g.boxY !== undefined ? g.boxY : (g.points[0] ? g.points[0].y : 0);
                            ndtDispDragOffsetX = grabX - bx;
                            ndtDispDragOffsetY = grabY - by;
                        }
                        pendingNdtDispHit = null;
                        pendingNdtDispIsTouch = false;
                        clearPendingNdtLongPress();
                    } else {
                        return;
                    }
                }

                if (e.cancelable) e.preventDefault();
                const rect = canvas.getBoundingClientRect();
                const mouseX = touch.clientX - rect.left;
                const mouseY = touch.clientY - rect.top;
                const rawVx = (mouseX - ndtView.offsetX) / ndtView.scale;
                const rawVy = (mouseY - ndtView.offsetY) / ndtView.scale;
                const pt = viewToNdtImgCoords(rawVx, rawVy);
                const vx = pt.x;
                const vy = pt.y;

                if (activeDragNdtDisplacementPoint) {
                    const sp = snapNdtDispCoords(vx - ndtDispDragOffsetX, vy - ndtDispDragOffsetY);
                    activeDragNdtDisplacementPoint.x = sp.x;
                    activeDragNdtDisplacementPoint.y = sp.y;
                } else if (activeDragNdtDisplacementGroup) {
                    activeDragNdtDisplacementGroup.boxX = vx - ndtDispDragOffsetX;
                    activeDragNdtDisplacementGroup.boxY = vy - ndtDispDragOffsetY;
                }
                drawNdtCanvas();
            } else if (!isNdtPinching && isNdtMarkingDrag && e.touches.length === 1) {
                if (e.cancelable) e.preventDefault();
                const touch = e.touches[0];
                const pt = ndtClientToImg(touch.clientX, touch.clientY);
                window._ndtMarkCurrentCoords = { x: pt.x, y: pt.y };
                drawNdtCanvas();
                refreshNdtLoupe(touch.clientX, touch.clientY);
            } else if (!isNdtPinching && isNdtDisplacementMarking && e.touches.length === 1) {
                if (e.cancelable) e.preventDefault();
                const touch = e.touches[0];
                const pt = ndtClientToImg(touch.clientX, touch.clientY);
                window._ndtDispMarkCoords = { x: pt.x, y: pt.y };
                drawNdtCanvas();
                refreshNdtLoupe(touch.clientX, touch.clientY);
            } else if (!isNdtPinching && isNdtMarqueeSelecting && e.touches.length === 1) {
                if (e.cancelable) e.preventDefault();
                const touch = e.touches[0];
                const pt = ndtClientToImg(touch.clientX, touch.clientY);
                ndtMarqueeCurX = pt.x;
                ndtMarqueeCurY = pt.y;
                drawNdtCanvas();
            } else if (!isNdtPinching && isNdtDragging && e.touches.length === 1) {
                const touch = e.touches[0];
                const dx = touch.clientX - ndtStartMouseX;
                const dy = touch.clientY - ndtStartMouseY;
                if (e.cancelable) e.preventDefault();
                ndtView.offsetX = ndtInitialOffsetX + dx;
                ndtView.offsetY = ndtInitialOffsetY + dy;
                drawNdtCanvas();
            } else if (!isNdtPinching && ndtTouchMayPageScroll && e.touches.length === 1) {
                // 하위호환: 예전 세로스크롤 분기 — 이제는 도면 팬으로 전환
                const touch = e.touches[0];
                const dx = touch.clientX - ndtStartMouseX;
                const dy = touch.clientY - ndtStartMouseY;
                if (Math.hypot(dx, dy) < 8) return;
                ndtTouchMayPageScroll = false;
                isNdtDragging = true;
                if (e.cancelable) e.preventDefault();
                ndtView.offsetX = ndtInitialOffsetX + dx;
                ndtView.offsetY = ndtInitialOffsetY + dy;
                drawNdtCanvas();
            }
        }, { passive: false });

        window.addEventListener('touchend', (e) => {
            try {
            if (isNdtPinching && e.touches.length < 2) isNdtPinching = false;
            clearPendingNdtLongPress();
            if (ndtGuideDraft) {
                ndtSuppressMouseUntil = Date.now() + 700;
                hideTouchLoupe(NDT_LOUPE_ID);
                const tu = e.changedTouches && e.changedTouches[0];
                if (e.touches.length === 0) ndtTouchStartedOnCanvas = false;
                ndtActivePointerIsTouch = false;
                finishNdtGuideDraft(tu ? tu.clientX : 0, tu ? tu.clientY : 0);
                return;
            }
            // 합성 mouse(down/up)가 마퀴 선택을 시작하지 않도록 잠시 차단
            ndtSuppressMouseUntil = Date.now() + 700;
            const t = e.changedTouches && e.changedTouches[0];
            const tapMoved = t
                ? Math.hypot(t.clientX - ndtStartMouseX, t.clientY - ndtStartMouseY)
                : 99;
            const wasEmptyTap = ndtTouchStartedOnCanvas
                && !pendingNdtPinHit && !pendingNdtDispHit && !pendingNdtCrackDefectHit
                && !isDraggingNdtPin && !isDraggingNdtDisplacement && !isDraggingNdtPinGroup
                && !isNdtMarkingDrag && !isNdtDisplacementMarking && !isNdtPinching
                && ndtMode === 'PAN' && tapMoved < 14
                && !ndtSelectAddMode; // 2026-11-17 「추가」 더하기·빼기 중엔 빈 곳 탭으로 선택을 지우지 않음(결함위치도와 같음)

            ndtActivePointerIsTouch = false;
            ndtTouchMayPageScroll = false;
            if (e.touches.length === 0) ndtTouchStartedOnCanvas = false;
            hideTouchLoupe(NDT_LOUPE_ID);
            if (pendingNdtCrackDefectHit && !isDraggingNdtPin && !isDraggingNdtPinGroup) {
                const defect = pendingNdtCrackDefectHit.defect;
                pendingNdtCrackDefectHit = null;
                isNdtDragging = false;
                if (tapMoved < 14 && !isNdtPinching && defect && defect.id) openNdtCrackMonitorModal(defect.id, state.currentFloor);
                return;
            }
            if (pendingNdtPinHit && !isDraggingNdtPin && !isDraggingNdtPinGroup) {
                const pend = pendingNdtPinHit;
                const armed = pendingNdtPinArmed;
                pendingNdtPinHit = null;
                pendingNdtPinArmed = false;
                if (pend.part === 'rotate') return;
                // 2026-12-10 하단 작성창이 열려 있으면 다른 마킹도 한 번 탭에 바로 그 작성창으로
                const drawerOpen = (typeof isNdtModalOpen === 'function' && isNdtModalOpen())
                    || (typeof isNdtCrackMonitorModalOpen === 'function' && isNdtCrackMonitorModalOpen());
                const act = ndtTouchTapAction(drawerOpen ? Object.assign({}, pend, { wasSelected: true }) : pend, armed, ndtSelectAddMode);
                applyNdtTouchTapSelection(act, pend.item && pend.item.id);
                if (act === 'open' && pend.item) openNdtItemEditor(pend.item);
                return;
            }
            if (pendingNdtDispHit && !isDraggingNdtDisplacement) {
                const pendD = pendingNdtDispHit;
                const hit = pendD.hit;
                const armedD = pendingNdtDispArmed;
                pendingNdtDispHit = null;
                pendingNdtDispArmed = false;
                // 부동침하·부재변위 마킹은 한 번 탭에 바로 입력창 (선택 단계 없음)
                const actD = ndtTouchTapAction(Object.assign({}, pendD, { wasSelected: true }), armedD, ndtSelectAddMode);
                applyNdtTouchTapSelection(actD, hit.group && hit.group.id ? ndtDispSelKey(hit.group.id) : '');
                if (actD !== 'open') {
                    if (hit.group) setActiveNdtDispGroup(hit.group);
                    return;
                }
                if (hit.type === 'point') {
                    setActiveNdtDispGroup(hit.group);
                    openNdtDisplacementModal(hit.point.x, hit.point.y, hit.group, hit.point);
                } else {
                    setActiveNdtDispGroup(hit.group);
                    openNdtDisplacementGroupEditModal(hit.group);
                    window.showToast(`${hit.group.groupNo} 구역 · 레벨·길이를 입력하세요 (마킹 시 지점 번호 이어짐)`, 'info', 2800);
                }
                return;
            }
            pendingNdtDispHit = null;
            if (isDraggingNdtDisplacement) {
                // 지점을 끌어 옮긴 것도 구역 수정이다 — 시각을 올려야 다른 기기의 옛 위치가 이기지 않는다
                touchNdtDispGroup(activeDragNdtDisplacementGroup);
                isDraggingNdtDisplacement = false;
                activeDragNdtDisplacementGroup = null;
                activeDragNdtDisplacementPoint = null;
                saveStateToLocalStorage();
                drawNdtCanvas();
            }
            if (isNdtDisplacementMarking) {
                isNdtDisplacementMarking = false;
                const cancelled = ndtGestureCancelledByPinch || isNdtPinching || (e.touches && e.touches.length > 0);
                ndtGestureCancelledByPinch = false;
                if (!cancelled) {
                    const coords = window._ndtDispMarkCoords || { x: 100, y: 100 };
                    placeNdtDisplacementMarkAndEdit(coords.x, coords.y);
                }
                window._ndtDispMarkCoords = null;
            }
            if (isNdtMarkingDrag && (ndtGestureCancelledByPinch || isNdtPinching || (e.touches && e.touches.length > 0))) {
                isNdtMarkingDrag = false;
                window._ndtMarkStartCoords = null;
                window._ndtMarkCurrentCoords = null;
                ndtGestureCancelledByPinch = false;
            }
            if (e.touches.length === 0) ndtGestureCancelledByPinch = false;
            if (isDraggingNdtPinGroup) {
                touchMovedNdtItems(null);   // 함께 옮긴 핀·구역의 시각을 올린다
                isDraggingNdtPinGroup = false;
                saveStateToLocalStorage();
                drawNdtCanvas();
            }
            if (isDraggingNdtPin) {
                if (activeDragNdtPin) {
                    window._pendingNdtExtra = {
                        targetX: activeDragNdtPin.targetX !== undefined ? activeDragNdtPin.targetX : (activeDragNdtPin.x || 0),
                        targetY: activeDragNdtPin.targetY !== undefined ? activeDragNdtPin.targetY : (activeDragNdtPin.y || 0),
                        boxX: activeDragNdtPin.boxX !== undefined ? activeDragNdtPin.boxX : (activeDragNdtPin.x || 0),
                        boxY: activeDragNdtPin.boxY !== undefined ? activeDragNdtPin.boxY : (activeDragNdtPin.y || 0)
                    };
                }
                endNdtTiltRotateSession();
                if (activeDragNdtPin) touchMovedNdtItems(activeDragNdtPin);   // 끌어 옮긴 위치가 다른 기기의 옛 위치에 지지 않게
                isDraggingNdtPin = false;
                activeDragNdtPin = null;
                dragNdtPart = 'box';
                saveStateToLocalStorage();
                drawNdtCanvas();
            }
            if (isNdtMarkingDrag) {
                isNdtMarkingDrag = false;
                const start = window._ndtMarkStartCoords || { x: 100, y: 100 };
                const end = window._ndtMarkCurrentCoords || start;

                const dx = start.x - end.x;
                const dy = start.y - end.y;
                let autoDir = '←';
                if (Math.hypot(dx, dy) > 8) {
                    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                    if (angleDeg >= -22.5 && angleDeg < 22.5) autoDir = '→';
                    else if (angleDeg >= 22.5 && angleDeg < 67.5) autoDir = '↘';
                    else if (angleDeg >= 67.5 && angleDeg < 112.5) autoDir = '↓';
                    else if (angleDeg >= 112.5 && angleDeg < 157.5) autoDir = '↙';
                    else if (angleDeg >= 157.5 || angleDeg < -157.5) autoDir = '←';
                    else if (angleDeg >= -157.5 && angleDeg < -112.5) autoDir = '↖';
                    else if (angleDeg >= -112.5 && angleDeg < -67.5) autoDir = '↑';
                    else if (angleDeg >= -67.5 && angleDeg < -22.5) autoDir = '↗';
                }

                // 2026-12-10 터치: 결함위치도처럼 손가락을 뗀 자리(돋보기 십자)가 점, 박스는 점 위·다른 마킹과 안 겹치는 자리
                //  기울기는 끈 방향이 기울기 방향이라 예전 그대로(누른 자리 점, 뗀 자리 박스)
                const isTiltMark = currentNdtCategory === '기울기';
                const autoPos = isTiltMark
                    ? { targetX: start.x, targetY: start.y,
                        boxX: Math.hypot(dx, dy) > 10 ? end.x : start.x, boxY: Math.hypot(dx, dy) > 10 ? end.y : start.y + 60 }
                    : placeNewNdtMarkBox(end.x, end.y, currentNdtCategory);
                const targetX = autoPos.targetX;
                const targetY = autoPos.targetY;
                const boxX = autoPos.boxX;
                const boxY = autoPos.boxY;

                if (currentNdtCategory === '균열모니터') {
                    createCrackGaugeMarkAt({ targetX, targetY, boxX, boxY });
                } else openNdtModal(targetX, targetY, null, {
                    targetX,
                    targetY,
                    boxX,
                    boxY,
                    dispDirection: autoDir
                });
            }
            if (isNdtMarqueeSelecting) {
                finishNdtMarqueeSelection(t
                    ? Math.hypot(t.clientX - ndtMarqueeStartClientX, t.clientY - ndtMarqueeStartClientY)
                    : 99);
            }
            isNdtDragging = false;

            // 선택 모드에서 빈 곳 탭 → 선택 해제 (삭제 바 숨김)
            if (wasEmptyTap) {
                if (selectedNdtIds.size) {
                    selectedNdtIds.clear();
                    updateNdtSelectionBar();
                    drawNdtCanvas();
                } else {
                    updateNdtSelectionBar();
                }
            }
            } finally {
                if (typeof scheduleFlushPendingRemoteSync === 'function') scheduleFlushPendingRemoteSync();
            }
        });

        // 도면 밖 터치 시작 → 스크롤 잠금 즉시 해제
        if (!document._ndtOutsideScrollUnlockBound) {
            document._ndtOutsideScrollUnlockBound = true;
            document.addEventListener('touchstart', (e) => {
                if (window.state && window.state.currentTab !== 'tab-ndt') return;
                if (isNdtDrawingTouchTarget(e.target)) return;
                releaseNdtScrollLockFromOutsideTouch();
            }, { capture: true, passive: true });
        }

        canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            const rect = canvas.getBoundingClientRect();
            const factor = e.deltaY < 0 ? 1.1 : 0.9;
            window.zoomNdtCanvas(factor, e.clientX - rect.left, e.clientY - rect.top);
        }, { passive: false });
    }

    /** 2026-12-10 결과표 관리 칸 「📷 n」 — 첨부 사진이 있을 때만 */
    function ndtRowPhotoBtnHtml(item) {
        const ids = (typeof window.ndtItemAllPhotoIds === 'function') ? window.ndtItemAllPhotoIds(item) : [];
        if (!ids.length || !item || !item.id) return '';
        return `<button type="button" class="btn btn-sm btn-outline ndt-btn-photo" title="첨부 사진 보기" onclick="window.viewNdtItemPhotos(${jsArgAttr(item.id)})"><i class="fa-solid fa-image"></i> ${ids.length}</button>`;
    }

    /** 2026-12-10 결과표 위치 칸 아래 마킹 메모(앱 화면만, 한글 출력엔 안 넣음) */
    function ndtMemoCellHtml(item) {
        const m = item && typeof item.memo === 'string' ? item.memo.trim() : '';
        return m ? `<div class="ndt-row-memo" title="메모">📝 ${escapeHtml(m).replace(/\n/g, '<br>')}</div>` : '';
    }

    function renderNdtSummaryTable() {
        if (state.currentBuildingId) migrateNdtDispTransfersForFloor(`${state.currentBuildingId}_${state.currentFloor}`);
        const tbody = document.getElementById('ndtTableBody');
        const thead = document.querySelector('#ndtSummaryTable thead tr');
        if (!tbody) return;

        const currentCat = currentNdtCategory || '실측';
        let items = getCurrentFloorNdtData();
        try { renderGaugeFloorNav(); } catch (e) { console.warn('게이지 층 칩 갱신 실패:', e); }

        if (currentCat === '균열모니터') {
            const crackDefects = getCurrentFloorCrackMonitorDefects();
            const gaugeMarks = getCurrentFloorCrackGaugeMarks();
            if (thead) {
                thead.innerHTML = `
                    <th>게이지</th>
                    <th>결함 번호</th>
                    <th>부재·조사내용</th>
                    <th>최근 X/Y (Δ)</th>
                    <th>팁 길이 (누적)</th>
                    <th>관리</th>
                `;
            }
            if (!crackDefects.length && !gaugeMarks.length) {
                const others = buildGaugeFloorCounts(state.currentBuildingId).filter((r) => r.floorCode !== state.currentFloor);
                const otherHtml = others.length
                    ? `<br>게이지가 있는 층: ${others.map((r) => `<button type="button" class="btn btn-sm btn-outline" onclick="window.goToGaugeFloor(${jsArgAttr(r.floorCode)})">${escapeNdtFloorSurveyHtml(r.label)} (${r.count})</button>`).join(' ')}`
                    : '';
                tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#a3a3a3;padding:1.5rem;line-height:2;">이 층에 균열 게이지가 없습니다. [📍 마킹] 모드에서 게이지 위치를 도면에 찍으면 새 게이지가 만들어집니다.${otherHtml}</td></tr>`;
                return;
            }
            tbody.innerHTML = renderCrackGaugeSummaryRows(crackDefects, gaugeMarks, 'ndt-crack-monitor-open');
            return;
        }

        if (currentCat === '변위' || currentCat === '부재변위') {
            renderNdtDisplacementSummaryTable(tbody, thead);
            return;
        }

        if (currentCat === '기울기') {
            items = items.filter(x => x.category === currentCat);
            if (thead) {
                thead.innerHTML = `
                    <th>조사번호</th>
                    <th>측정위치</th>
                    <th>측정높이(H)</th>
                    <th>변위량(mm)</th>
                    <th>기울기(1/H)</th>
                    <th>안전 등급</th>
                    <th>관리</th>
                `;
            }
        } else if (currentCat === '실측') {
            items = items.filter(x => x.category === '실측');
            if (thead) {
                thead.innerHTML = `
                    <th>조사번호</th>
                    <th>측정위치</th>
                    <th>부재명</th>
                    <th>설계치수(mm)</th>
                    <th>실측치수(mm)</th>
                    <th>마감상태</th>
                    <th>평가(c%)</th>
                    <th>비고(등급)</th>
                    <th>관리</th>
                `;
            }
        } else if (currentCat === '강도') {
            items = sortNdtItemsByNo(items.filter(x => x.category === '강도'));
            if (thead) {
                thead.innerHTML = `
                    <th>조사번호</th>
                    <th>측정위치</th>
                    <th>부재명</th>
                    <th>설계기준강도(Fck)</th>
                    <th>측정강도(Fck)</th>
                    <th>강도비(%)</th>
                    <th>등급</th>
                    <th>관리</th>
                `;
            }
        } else if (currentCat === '탄산화') {
            items = items.filter(x => x.category === '탄산화');
            if (thead) {
                thead.innerHTML = `
                    <th>조사번호</th>
                    <th>측정위치</th>
                    <th>부재명</th>
                    <th>탄산화깊이(mm)</th>
                    <th>피복두께(mm)</th>
                    <th>잔존피복(mm)</th>
                    <th>잔존수명(년)</th>
                    <th>관리</th>
                `;
            }
        } else if (currentCat === '내화피복') {
            items = items.filter(x => x.category === '내화피복');
            if (thead) {
                thead.innerHTML = `
                    <th>조사번호</th>
                    <th>측정위치</th>
                    <th>부재명</th>
                    <th>설계치</th>
                    <th>평균(mm)</th>
                    <th>비고</th>
                    <th>관리</th>
                `;
            }
        } else {
            items = items.filter(x => ['강도', '탄산화'].includes(x.category));
            if (thead) {
                thead.innerHTML = `
                    <th>조사번호</th>
                    <th>조사항목</th>
                    <th>측정위치</th>
                    <th>부재명</th>
                    <th>측정수치</th>
                    <th>평균결과</th>
                    <th>상태판정</th>
                    <th>관리</th>
                `;
            }
        }

        if (items.length === 0) {
            const colSpan = (currentCat === '기울기' || currentCat === '변위' || currentCat === '부재변위') ? 7 : (currentCat === '실측' ? 9 : 8);
            tbody.innerHTML = `<tr><td colspan="${colSpan}" style="text-align: center; color: #a3a3a3; padding: 1.5rem;">등록된 ${currentCat} 측정 데이터가 없습니다. 도면 상에 [📍 NDT 위치 마킹]을 클릭해 주세요.</td></tr>`;
            return;
        }

        // 부재단면·강도 등급(a~e)은 문자 하나로 간결하게(B15: 색은 CSS 클래스로 테마별)
        const sectionGradeBadges = { a: ndtGradeBadgeHtml('a'), b: ndtGradeBadgeHtml('b'), c: ndtGradeBadgeHtml('c'), d: ndtGradeBadgeHtml('d'), e: ndtGradeBadgeHtml('e') };

        if (currentCat === '기울기' || currentCat === '부재변위') {
            const badgeKind = currentCat === '부재변위' ? 'member' : 'tilt';
            tbody.innerHTML = items.map((item, idx) => `
                <tr>
                    <td style="font-weight:700; color:#6b6b6b;">${item.no || (idx + 1)}</td>
                    <td style="font-weight:700;">${escapeHtml(item.location || '-')}${ndtMemoCellHtml(item)}</td>
                    <td style="font-weight:700; color:#6b6b6b;">${formatHeightValue(item.height) || '-'}</td>
                    <td class="ndt-col-disp-value">${escapeHtml(item.avgValue || '-')}</td>
                    <td class="ndt-col-disp-ratio">${escapeHtml(item.tiltRatio || '-')}</td>
                    <td>${ndtGradeBadgeHtml(item.grade, badgeKind) || '-'}</td>
                    <td class="ndt-row-actions">
                        ${ndtRowPhotoBtnHtml(item)}<button type="button" class="btn btn-sm btn-outline ndt-btn-edit" onclick="window.editNdtItem(${jsArgAttr(item.id)})">수정</button>
                        <button type="button" class="btn btn-sm btn-danger-outline ndt-btn-delete" onclick="window.deleteNdtItem(${jsArgAttr(item.id)})">삭제</button>
                    </td>
                </tr>
            `).join('');
        } else if (currentCat === '실측') {
            tbody.innerHTML = items.map((item, idx) => {
                const designText = escapeHtml(formatNdtMeasureDimWithArea(item, 'design', ' × ', '\n')).replace(/\n/g, '<br>');
                const measuredText = escapeHtml(formatNdtMeasureDimWithArea(item, 'measured', ' × ', '\n')).replace(/\n/g, '<br>');
                const ratioText = (item.sectionRatio !== undefined && item.sectionRatio !== null) ? `${item.sectionRatio.toFixed(1)}%` : '-';
                return `
                <tr>
                    <td class="ndt-col-no">${item.no || (idx + 1)}</td>
                    <td class="ndt-col-location">${escapeHtml(item.location || '-')}${ndtMemoCellHtml(item)}</td>
                    <td>${escapeHtml(memberNameOut(item.component) || '-')}</td>
                    <td class="ndt-col-dim">${designText}</td>
                    <td class="ndt-col-dim">${measuredText}</td>
                    <td>${escapeHtml(item.finishState || '-')}</td>
                    <td class="ndt-col-ratio">${ratioText}</td>
                    <td>${item.sectionGrade ? (sectionGradeBadges[item.sectionGrade] || item.sectionGrade) : '-'}</td>
                    <td class="ndt-row-actions">
                        ${ndtRowPhotoBtnHtml(item)}<button type="button" class="btn btn-sm btn-outline ndt-btn-edit" onclick="window.editNdtItem(${jsArgAttr(item.id)})">수정</button>
                        <button type="button" class="btn btn-sm btn-danger-outline ndt-btn-delete" onclick="window.deleteNdtItem(${jsArgAttr(item.id)})">삭제</button>
                    </td>
                </tr>
            `;
            }).join('');
        } else if (currentCat === '강도') {
            tbody.innerHTML = items.map((rawItem, idx) => {
                // 저장값이 아니라 지금 계산식으로 다시 계산해 보여 준다(계산식 변경 후 옛 값 방지)
                const item = refreshStrengthItemResults(rawItem);
                const locText = Array.isArray(item.strengthSlots) && item.strengthSlots.length > 1
                    ? item.strengthSlots.map(s => s.location || item.location || '-').join(', ')
                    : (item.location || '-');
                const measuredText = typeof item.strengthFinal === 'number' ? item.strengthFinal.toFixed(1) : escapeHtml(item.strengthFinal || '-');
                const ratioText = item.strengthRatio != null ? `${Math.round(item.strengthRatio)}%` : '-';
                const gradeText = item.strengthGrade === 'a_or_b' ? 'a/b' : (item.strengthGrade || '-');
                return `
                <tr>
                    <td style="font-weight:700; color:#6b6b6b;">${item.no || (idx + 1)}</td>
                    <td style="font-weight:700;">${escapeHtml(locText)}${ndtMemoCellHtml(item)}</td>
                    <td>${escapeHtml(memberNameOut(item.component) || '-')}</td>
                    <td style="font-family:monospace; font-size:0.88rem;">${escapeHtml(item.designStrength != null ? item.designStrength : '-')}</td>
                    <td style="font-family:monospace; font-size:0.88rem;">${measuredText}</td>
                    <td class="ndt-val-emph">${ratioText}</td>
                    <td>${sectionGradeBadges[item.strengthGrade] || gradeText}</td>
                    <td class="ndt-row-actions">
                        ${ndtRowPhotoBtnHtml(item)}<button type="button" class="btn btn-sm btn-outline ndt-btn-edit" onclick="window.editNdtItem(${jsArgAttr(item.id)})">수정</button>
                        <button type="button" class="btn btn-sm btn-danger-outline ndt-btn-delete" onclick="window.deleteNdtItem(${jsArgAttr(item.id)})">삭제</button>
                    </td>
                </tr>
            `;
            }).join('');
        } else if (currentCat === '탄산화') {
            // 2026-10-19 저장값이 아니라 지금 준공일로 다시 계산해 보여 준다
            tbody.innerHTML = items.map((rawCarb) => refreshCarbItemResults(rawCarb)).map((item, idx) => `
                <tr>
                    <td style="font-weight:700; color:#6b6b6b;">${item.no || (idx + 1)}</td>
                    <td style="font-weight:700;">${escapeHtml(item.location || '-')}${ndtMemoCellHtml(item)}</td>
                    <td>${escapeHtml(memberNameOut(item.component) || '-')}</td>
                    <td style="font-family:monospace; font-size:0.88rem;">${escapeHtml(item.carbDepth != null ? item.carbDepth : '-')}</td>
                    <td style="font-family:monospace; font-size:0.88rem;">${escapeHtml(item.carbCover != null ? item.carbCover : '-')}</td>
                    <td style="font-family:monospace; font-size:0.88rem;">${typeof item.carbRemainMm === 'number' ? item.carbRemainMm.toFixed(2) : '-'}</td>
                    <td class="ndt-val-emph">${typeof item.carbRemainingLifeYears === 'number' ? Math.round(item.carbRemainingLifeYears) : '-'}</td>
                    <td class="ndt-row-actions">
                        ${ndtRowPhotoBtnHtml(item)}<button type="button" class="btn btn-sm btn-outline ndt-btn-edit" onclick="window.editNdtItem(${jsArgAttr(item.id)})">수정</button>
                        <button type="button" class="btn btn-sm btn-danger-outline ndt-btn-delete" onclick="window.deleteNdtItem(${jsArgAttr(item.id)})">삭제</button>
                    </td>
                </tr>
            `).join('');
        } else if (currentCat === '내화피복') {
            tbody.innerHTML = items.map((item, idx) => {
                const memberAvg = (window.BSA && window.BSA.ndtStats && typeof window.BSA.ndtStats.fireproofMemberAvg === 'function')
                    ? window.BSA.ndtStats.fireproofMemberAvg(item)
                    : (item.fpAvg != null ? item.fpAvg : null);
                const avgText = (memberAvg == null || !Number.isFinite(Number(memberAvg))) ? '-' : Number(memberAvg).toFixed(2);
                const note = ((item.fpFlange && item.fpFlange.unavailable) || (item.fpWeb && item.fpWeb.unavailable)) ? '측정불가 있음' : '-';
                return `
                <tr>
                    <td style="font-weight:700; color:#6b6b6b;">${item.no || (idx + 1)}</td>
                    <td style="font-weight:700;">${escapeHtml(item.location || '-')}${ndtMemoCellHtml(item)}</td>
                    <td>${escapeHtml(memberNameOut(item.component) || '-')}</td>
                    <td style="font-family:monospace; font-size:0.88rem;">${escapeHtml(item.fireproofDesign || '-')}</td>
                    <td class="ndt-val-emph">${avgText}</td>
                    <td>${note}</td>
                    <td class="ndt-row-actions">
                        ${ndtRowPhotoBtnHtml(item)}<button type="button" class="btn btn-sm btn-outline ndt-btn-edit" onclick="window.editNdtItem(${jsArgAttr(item.id)})">수정</button>
                        <button type="button" class="btn btn-sm btn-danger-outline ndt-btn-delete" onclick="window.deleteNdtItem(${jsArgAttr(item.id)})">삭제</button>
                    </td>
                </tr>
            `;
            }).join('');
        }
    }

    // 수직변위/부재변위: 그룹 단위(측정 구역 하나 = 행 하나) 결과표
    function renderNdtDisplacementSummaryTable(tbody, thead) {
        const groups = sortNdtDispGroupsByNo(getCurrentFloorDisplacementGroups());
        const isMemberDisp = currentNdtCategory === '부재변위';

        if (thead) {
            const col4Name = isMemberDisp ? '처짐량(mm)' : '변위량(mm)';
            const col5Name = isMemberDisp ? '처짐비(1/L)' : '기울기(1/L)';
            const col6Name = isMemberDisp ? '처짐 등급' : '안전 등급';
            thead.innerHTML = `
                <th>조사번호</th>
                <th>측정위치</th>
                <th>측정길이(m)</th>
                <th>${col4Name}</th>
                <th>${col5Name}</th>
                <th>${col6Name}</th>
                <th>관리</th>
            `;
        }

        if (groups.length === 0) {
            const labelStr = isMemberDisp ? '부재변위(부재처짐)' : '부동침하 기울기';
            tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: #a3a3a3; padding: 1.5rem;">등록된 ${labelStr} 측정 데이터가 없습니다. 도면 상에 [📍 NDT 위치 마킹]을 클릭해 주세요.</td></tr>`;
            return;
        }

        tbody.innerHTML = groups.map(group => {
            const calc = calcGroupDisplacement(group);
            const lenText = (Number(group.measureLength) > 0) ? group.measureLength : '—';
            const deltaText = calc.incomplete ? '미입력' : calc.deltaMm.toFixed(1);
            const ratioText = calc.incomplete ? '—' : calc.tiltRatio;
            const gradeHtml = calc.incomplete
                ? '<span style="color:#a3a3a3; font-weight:700;">미입력</span>'
                : (ndtGradeBadgeHtml(calc.grade, isMemberDisp ? 'member' : 'tilt') || '—');
            return `
                <tr>
                    <td style="font-weight:800; color:${group.color || getStyleColor(isMemberDisp ? 'ndtMemberDisp' : 'ndtSettlement')};">${escapeHtml(group.groupNo)}</td>
                    <td style="font-weight:700;">${escapeHtml(group.locationType || '보')} (${group.points.length}개 지점)</td>
                    <td style="font-weight:700; color:#6b6b6b;">${escapeHtml(lenText)}</td>
                    <td class="ndt-col-disp-value">${deltaText}</td>
                    <td class="ndt-col-disp-ratio">${ratioText}</td>
                    <td>${gradeHtml}</td>
                    <td class="ndt-row-actions ndt-row-actions-wide">
                        <button type="button" class="btn btn-sm btn-outline" onclick="window.showNdtDisplacementChart(${jsArgAttr(group.id)})">그래프</button>
                        <button type="button" class="btn btn-sm btn-outline ndt-btn-edit" onclick="window.editNdtDisplacementGroup(${jsArgAttr(group.id)})">수정</button>
                        <button type="button" class="btn btn-sm btn-danger-outline ndt-btn-delete" onclick="window.deleteNdtDisplacementGroup(${jsArgAttr(group.id)})">삭제</button>
                    </td>
                </tr>
            `;
        }).join('');
    }

    window.editNdtDisplacementGroup = function(groupId) {
        const group = getCurrentFloorDisplacementGroups().find(g => g.id === groupId);
        if (group) openNdtDisplacementGroupEditModal(group);
    };

    window.editNdtItem = function(id) {
        const items = getCurrentFloorNdtData();
        const item = items.find(x => x.id === id);
        if (item) {
            openNdtModal(item.x, item.y, item);
        }
    };

    window.deleteNdtItem = async function(id, options) {
        // 2026-12-14 [I33] options.floorCode: 다른 층 항목도 지운다(게이지 표에서 연 다른 층 게이지 등).
        // 지금 층에 없는 id면 예전엔 아무 일 없이 「지웠음」으로 돌아갔다 — 없으면 알리고 false
        const floorCode = (options && options.floorCode) || state.currentFloor;
        const key = `${state.currentBuildingId}_${floorCode}`;
        if (!(state.ndtData && (state.ndtData[key] || []).some((x) => x && x.id === id))) {
            if (typeof window.showToast === 'function') window.showToast('지울 항목을 이 층에서 찾지 못했습니다. 화면을 새로 고친 뒤 다시 해 주세요.', 'warning', 4000);
            return false;
        }
        if (!options?.skipConfirm && !await window.confirmDelete('해당 비파괴 조사 측정 항목을 삭제하시겠습니까?')) return false;
        trackNdtDeletion(key, id);
        const removedNdt = (state.ndtData[key] || []).filter(x => x.id === id);
        state.ndtData[key] = (state.ndtData[key] || []).filter(x => x.id !== id);
        // 측정지 사진 클라우드 사본 정리 — 되돌리기·일괄 복원 대비로 이 기기 사본은 남긴다
        releaseStrengthPhotosOfItems(state.currentBuildingId, removedNdt, { keepLocal: true, deferCloudFloorKey: key });
        if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(key);
        if (floorCode === state.currentFloor) window.pullNdtNumbersAfterDelete?.(removedNdt);
        saveStateToLocalStorage();
        drawNdtCanvas();
        renderNdtSummaryTable();
        return true;
    };

    // --- 비파괴 결과 엑셀 (2026-12-13 B11·I6) ---
    // 예전 CSV는 강도·탄산화에 더 안 쓰는 옛 속성(valuesText·avgValue·status)을 내보내서 실제 측정값이
    // 전부 빈칸이고 상태판정 열에 "undefined"가 찍혔다. 화면·한글 보고서와 같게 강도(위치 슬롯마다 한 줄)·
    // 탄산화 전용 열로 나눈다. 셀 안 큰따옴표("2" 배관")는 ""로 이스케이프, 파일명은 건물 이름.
    function ndtExportText(v) {
        if (v === null || v === undefined) return '';
        if (typeof v === 'number' && !Number.isFinite(v)) return '';
        return String(v);
    }
    function ndtCsvCell(v) {
        return '"' + ndtExportText(v).replace(/"/g, '""') + '"';
    }
    function ndtExportFileSafe(s) {
        return String(s || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
    }
    function ndtExportFmt(n, digits) {
        const v = Number(n);
        return (n === null || n === undefined || n === '' || !Number.isFinite(v)) ? '' : v.toFixed(digits);
    }
    function ndtExportBuildingOf(buildingId) {
        return (state.buildings || []).find((b) => b && b.id === buildingId)
            || (state.currentBuilding && state.currentBuilding.id === buildingId ? state.currentBuilding : null);
    }

    /**
     * 강도·탄산화 결과표 { header, rows } — 엑셀(층별)과 PDF 보고서(여러 층 합침)가 같이 쓴다.
     * 2026-12-13 [B50] PDF가 옛 칸(평균결과=R값 목록, 상태판정=늘 「양호」, 탄산화 전부 -)을 찍던 것을 엑셀[B11]과 맞춤.
     */
    function ndtStrengthCarbTable(cat, items, bldg) {
        if (cat === '강도') {
            const rows = [];
            (items || []).forEach((raw) => {
                const item = refreshStrengthItemResults(raw, bldg || undefined);
                const slots = Array.isArray(item.strengthSlots) && item.strengthSlots.length > 0
                    ? item.strengthSlots
                    : [{ location: item.location, finalStrength: item.strengthFinal, ratio: item.strengthRatio, grade: item.strengthGrade }];
                slots.forEach((slot, si) => {
                    const fin = typeof slot.finalStrength === 'number' ? slot.finalStrength : item.strengthFinal;
                    const ratio = slot.ratio != null ? slot.ratio : item.strengthRatio;
                    const grade = slot.grade != null ? slot.grade : item.strengthGrade;
                    const no = ndtExportText(item.no);
                    rows.push([slots.length > 1 && no ? `${no}-${si + 1}` : no,
                        slot.location || item.location, memberNameOut(item.component),
                        item.designStrength,
                        typeof fin === 'number' ? fin.toFixed(1) : fin,
                        ratio != null && Number.isFinite(Number(ratio)) ? `${Math.round(ratio)}%` : '',
                        grade === 'a_or_b' ? 'a/b' : grade,
                        item.damageStatus === '균열발생' ? '균열발생' : '']);
                });
            });
            return { header: ['조사번호', '측정위치', '부재명', '설계기준강도(MPa)', '추정강도(MPa)', '강도비(%)', '등급', '손상상태'], rows };
        }
        const g = window.BSA && window.BSA.ndtGrade;
        return {
            header: ['조사번호', '측정위치', '부재명', '탄산화깊이(mm)', '피복두께(mm)', '깊이/피복비', '잔존피복(mm)', '잔존수명(년)'],
            rows: (items || []).map((raw) => {
                const item = refreshCarbItemResults(raw, bldg || undefined);
                const ratio = g && typeof g.carbCoverRatio === 'function' ? g.carbCoverRatio(parseFloat(item.carbDepth), parseFloat(item.carbCover)) : null;
                return [item.no, item.location, memberNameOut(item.component), item.carbDepth, item.carbCover,
                    ratio != null && g ? g.formatCoverRatio(ratio) : '',
                    ndtExportFmt(item.carbRemainMm, 2),
                    typeof item.carbRemainingLifeYears === 'number' ? Math.round(item.carbRemainingLifeYears) : ''];
            })
        };
    }
    window.ndtStrengthCarbTable = ndtStrengthCarbTable;

    /** 한 층의 비파괴 결과를 조사 종류별 표로 — [{ key, label, header, rows: [[문자열]] }] */
    function buildNdtExportSections(buildingId, floorCode) {
        const key = `${buildingId}_${floorCode}`;
        const bldg = ndtExportBuildingOf(buildingId);
        const items = ((state.ndtData && state.ndtData[key]) || []).filter((item) => item && !isCrackGaugeNdtItem(item));
        const dispGroups = sortNdtDispGroupsByNo(((state.ndtDisplacementGroups && state.ndtDisplacementGroups[key]) || []).filter(Boolean));
        const sections = [];
        const ofCat = (cats) => sortNdtItemsByNo(items.filter((x) => cats.includes(x.category)));

        const measureItems = ofCat(['실측']);
        if (measureItems.length) {
            sections.push({
                key: '실측', label: '부재 실측',
                header: ['조사번호', '측정위치', '부재명', '설계치수(mm)', '실측치수(mm)', '마감상태', '평가(c%)', '비고(등급)'],
                rows: measureItems.map((item) => {
                    const designText = formatNdtMeasureDimText(item, 'design', ' x ');
                    const measuredText = formatNdtMeasureDimText(item, 'measured', ' x ');
                    return [item.no, item.location, memberNameOut(item.component),
                        designText === '-' ? '' : designText, measuredText === '-' ? '' : measuredText,
                        item.finishState, item.sectionRatio != null ? ndtExportFmt(item.sectionRatio, 1) + '%' : '', item.sectionGrade];
                })
            });
        }

        const strengthItems = ofCat(['강도']);
        if (strengthItems.length) {
            sections.push(Object.assign({ key: '강도', label: '콘크리트 강도' }, ndtStrengthCarbTable('강도', strengthItems, bldg)));
        }

        const carbItems = ofCat(['탄산화']);
        if (carbItems.length) {
            sections.push(Object.assign({ key: '탄산화', label: '콘크리트 탄산화' }, ndtStrengthCarbTable('탄산화', carbItems, bldg)));
        }

        const fireproofItems = ofCat(['내화피복']);
        if (fireproofItems.length) {
            sections.push({
                key: '내화피복', label: '내화피복',
                header: ['조사번호', '측정위치', '부재명', '설계치', '플랜지1', '플랜지2', '플랜지3', '웨브1', '웨브2', '웨브3', '부재평균'],
                rows: fireproofItems.map((item) => {
                    const fl = item.fpFlange || {}; const web = item.fpWeb || {};
                    const memberAvg = (window.BSA && window.BSA.ndtStats && typeof window.BSA.ndtStats.fireproofMemberAvg === 'function')
                        ? window.BSA.ndtStats.fireproofMemberAvg(item)
                        : (item.fpAvg != null ? item.fpAvg : null);
                    const flVals = fl.unavailable ? ['측정불가', '', ''] : [fl.readings?.[0], fl.readings?.[1], fl.readings?.[2]];
                    const webVals = web.unavailable ? ['측정불가', '', ''] : [web.readings?.[0], web.readings?.[1], web.readings?.[2]];
                    return [item.no, item.location, memberNameOut(item.component), item.fireproofDesign]
                        .concat(flVals, webVals, [ndtExportFmt(memberAvg, 2)]);
                })
            });
        }

        const tiltItems = ofCat(['기울기', '부재변위']);
        if (tiltItems.length) {
            sections.push({
                key: '기울기', label: '기울기',
                header: ['조사번호', '조사항목', '측정위치', '높이/길이(H/L)', '변위/처짐량(mm)', '비율(1/N)', '안전등급'],
                rows: tiltItems.map((item) => {
                    const fmtH = formatHeightValue(item.height) || '';
                    const isMemberDisp = item.category === '부재변위';
                    const h = parseFloat(String(fmtH).replace(/[^0-9.]/g, ''));
                    const delta = Math.abs(parseFloat(String(item.avgValue || '').replace(/[^0-9.-]/g, '')) || 0);
                    const calc = (Number.isFinite(h) && h > 0 && delta > 0)
                        ? (isMemberDisp ? calcMemberDispGrade(h, delta) : calcTiltGrade(h, delta))
                        : { tiltRatio: '', grade: '' };
                    return [item.no, item.category, item.location, fmtH, item.avgValue,
                        item.tiltRatio || calc.tiltRatio, item.grade || calc.grade];
                })
            });
        }

        [['변위', '부동침하 기울기'], ['부재변위', '부재처짐']].forEach(([cat, label]) => {
            const groups = dispGroups.filter((gr) => (cat === '부재변위' ? gr.category === '부재변위' : (!gr.category || gr.category === '변위')));
            if (!groups.length) return;
            sections.push({
                key: cat === '부재변위' ? '부재처짐' : '부동침하', label,
                header: ['조사번호', '측정위치', '측정지점수', '측정길이(m)', cat === '부재변위' ? '처짐량(mm)' : '변위량(mm)', '비율(1/L)', '안전등급'],
                rows: groups.map((group) => {
                    const fmt = formatDispCalcForExport(calcGroupDisplacement(group));
                    return [group.groupNo, group.locationType, (group.points || []).length, group.measureLength, fmt.delta, fmt.tiltRatio, fmt.grade];
                })
            });
        });
        return sections;
    }

    function ndtExportDownloadBlob(blob, fileName) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        // 바로 해제하면 큰 파일·모바일 WebView에서 내려받기가 시작되기 전에 끊길 수 있다
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    function ndtExportFloorLabel(bldg, floorCode) {
        const fromList = ((bldg && bldg.floorsList) || []).find((f) => f.floorCode === floorCode);
        let raw = fromList ? fromList.floorLabel : floorCode;
        try {
            if (!fromList && typeof window.getFloorLabelFromCode === 'function') raw = window.getFloorLabelFromCode(floorCode, bldg);
        } catch (_e) { /* 코드 그대로 */ }
        return stripFloorCodeSuffix(raw || floorCode).replace(/\s+(?=\d)/g, '') || floorCode;
    }

    /** 현재 층 CSV */
    function exportNdtCurrentFloorCsv() {
        const sections = buildNdtExportSections(state.currentBuildingId, state.currentFloor);
        if (!sections.length) {
            window.showToast('엑셀로 출력할 비파괴 조사 측정 데이터가 없습니다.', 'warning');
            return;
        }
        let csv = '\ufeff';
        sections.forEach((sec, i) => {
            if (i > 0) csv += '\n';
            csv += ndtCsvCell(`■ ${sec.label}`) + '\n';
            csv += sec.header.map(ndtCsvCell).join(',') + '\n';
            sec.rows.forEach((r) => { csv += r.map(ndtCsvCell).join(',') + '\n'; });
        });
        const bldg = ndtExportBuildingOf(state.currentBuildingId) || state.currentBuilding || {};
        const bName = ndtExportFileSafe(bldg.name) || '건물';
        const fLabel = ndtExportFileSafe(ndtExportFloorLabel(bldg, state.currentFloor)) || state.currentFloor;
        ndtExportDownloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `비파괴조사결과_${bName}_${fLabel}.csv`);
    }

    /** 건물 전체 층 → 조사 종류마다 시트 하나(맨 앞 열이 층) */
    async function exportNdtAllFloorsXlsx() {
        const bldgId = state.currentBuildingId;
        const bldg = ndtExportBuildingOf(bldgId) || state.currentBuilding;
        if (!bldg || !bldgId) { window.showToast('선택된 건축물이 없습니다.', 'warning'); return; }
        const xl = window.BSA && window.BSA.surveyXlsx;
        if (!xl || !window.JSZip) { window.showToast('엑셀 만들기 도구를 불러오지 못했습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.', 'error'); return; }
        if (typeof window.showLoading === 'function') window.showLoading('전체 층 비파괴 결과 엑셀 만드는 중…');
        try {
            if (typeof ensureBuildingFloorsFreshForReport === 'function'
                && !(await ensureBuildingFloorsFreshForReport(bldg, '전체 층 비파괴 엑셀'))) return;
            const floors = listNdtFloorCodesForBuilding(bldgId) || [];
            const ordered = xl.orderFloorCodes(floors,
                (fc) => typeof isExteriorFloorCode === 'function' && isExteriorFloorCode(fc),
                (list) => (typeof window.sortFloorsLowToHigh === 'function' ? window.sortFloorsLowToHigh(list) : list));
            const byKey = new Map();
            ordered.inner.concat(ordered.exterior).forEach((fc) => {
                const label = ndtExportFloorLabel(bldg, fc);
                buildNdtExportSections(bldgId, fc).forEach((sec) => {
                    let sh = byKey.get(sec.key);
                    if (!sh) {
                        sh = { key: sec.key, label: sec.label, header: ['층'].concat(sec.header), rows: [] };
                        byKey.set(sec.key, sh);
                    }
                    sec.rows.forEach((r) => sh.rows.push([label].concat(r)));
                });
            });
            if (!byKey.size) { window.showToast('이 건물에 등록된 비파괴 조사 데이터가 없습니다.', 'warning'); return; }
            const used = new Set();
            const sheets = Array.from(byKey.values()).map((sh) => ({
                name: xl.sheetName(sh.label, used),
                title: `[스마트 건축물 안전점검] ${bldg.name || ''} 비파괴 조사 결과 — ${sh.label}`,
                header: sh.header,
                rows: sh.rows.map((r) => r.map((v) => ({ text: ndtExportText(v) })))
            }));
            const blob = await xl.buildXlsxBlob(sheets, window.JSZip);
            ndtExportDownloadBlob(blob, `${ndtExportFileSafe(bldg.name) || '건물'}_전체층_비파괴조사결과.xlsx`);
            window.showToast(`조사 항목 ${sheets.length}개를 한 파일(항목마다 탭)로 저장했습니다.`, 'success', 4000);
        } catch (e) {
            window.showToast('전체 층 비파괴 엑셀 저장 중 오류가 났습니다. ' + (typeof window.describeErrorKo === 'function' ? window.describeErrorKo(e) : ''), 'error', 5000);
        } finally {
            if (typeof window.hideLoading === 'function') window.hideLoading();
        }
    }

    window.exportNdtTableExcel = async function() {
        const pick = typeof window.appChoose === 'function'
            ? await window.appChoose('비파괴 조사 결과를 어떻게 내려받을까요?', [
                { label: '현재 층 CSV', detail: '지금 보고 있는 층의 조사 결과만(.csv)' },
                { label: '건물 전체 층 엑셀(.xlsx)', detail: '모든 층을 조사 항목별 시트로 묶은 파일 하나' }
            ], { title: '비파괴 결과 엑셀', okText: '내려받기' })
            : 0;
        if (pick === 0) exportNdtCurrentFloorCsv();
        else if (pick === 1) await exportNdtAllFloorsXlsx();
    };
    window.buildNdtExportSections = buildNdtExportSections;

    // --- 층별 비파괴 조사 현황 (2026-11-28) ---
    // 이 건물의 모든 층을 훑어 「몇 층에서 어떤 조사를 몇 건 했는지」를 한 표로 보여 준다.
    // 행=층, 열=조사 종류, 칸=건수(없으면 비움). 부동침하·부재변위는 측정 구역(NO.) 수.
    // 행을 누르면 그 층으로 이동한다.
    const NDT_FLOOR_SURVEY_COLS = [
        { cat: '실측', label: '📏 실측' },
        { cat: '강도', label: '🔨 강도' },
        { cat: '탄산화', label: '🧪 탄산화' },
        { cat: '기울기', label: '📐 기울기' },
        { cat: '내화피복', label: '🧯 내화피복' },
        { cat: '균열모니터', label: '📈 균열' },
        { cat: '변위', label: '📉 부동침하' },
        { cat: '부재변위', label: '🏗️ 부재변위' }
    ];

    function buildNdtFloorSurveySummary(buildingId) {
        const out = { rows: [], totals: {}, total: 0, otherCats: [] };
        if (!buildingId) return out;
        const bldg = (state.buildings || []).find((b) => b && b.id === buildingId) || state.currentBuilding || null;
        const known = new Set(NDT_FLOOR_SURVEY_COLS.map((c) => c.cat));
        const otherSeen = new Set();
        const floorCodes = listNdtFloorCodesForBuilding(buildingId) || [];
        const seen = new Set();
        floorCodes.forEach((fc) => {
            if (!fc || seen.has(fc)) return;
            seen.add(fc);
            const key = `${buildingId}_${fc}`;
            const counts = {};
            const items = (state.ndtData && Array.isArray(state.ndtData[key])) ? state.ndtData[key] : [];
            items.forEach((it) => {
                if (!it) return;
                const cat = String(it.category || '').trim() || '기타';
                if (!known.has(cat)) otherSeen.add(cat);
                counts[cat] = (counts[cat] || 0) + 1;
            });
            const groups = (state.ndtDisplacementGroups && Array.isArray(state.ndtDisplacementGroups[key]))
                ? state.ndtDisplacementGroups[key] : [];
            groups.forEach((g) => {
                if (!g) return;
                const cat = g.category === '부재변위' ? '부재변위' : '변위';
                counts[cat] = (counts[cat] || 0) + 1;
            });
            let label = fc;
            try {
                if (typeof window.getFloorLabelFromCode === 'function') {
                    label = stripFloorCodeSuffix(window.getFloorLabelFromCode(fc, bldg)) || fc;
                }
            } catch (_e) { /* 층 이름을 못 구하면 코드 그대로 */ }
            let total = 0;
            Object.keys(counts).forEach((c) => {
                total += counts[c];
                out.totals[c] = (out.totals[c] || 0) + counts[c];
            });
            out.total += total;
            out.rows.push({ floorCode: fc, label, counts, total });
        });
        out.otherCats = Array.from(otherSeen);
        return out;
    }
    window.buildNdtFloorSurveySummary = buildNdtFloorSurveySummary;

    function closeNdtFloorSurveyModal() {
        const wrap = document.getElementById('ndtFloorSurveyModal');
        if (wrap) wrap.classList.remove('open');
    }

    // 2026-12-13 U8: 숫자 칸을 누르면 그 층 + 그 조사 탭으로 같이 이동한다(행의 다른 곳은 층만)
    const NDT_SURVEY_SWITCHABLE_CATS = new Set(['실측', '강도', '탄산화', '기울기', '내화피복', '균열모니터', '변위', '부재변위']);
    function switchNdtCategoryFromSurvey(cat) {
        if (!cat || !NDT_SURVEY_SWITCHABLE_CATS.has(cat) || typeof window.setNdtCategory !== 'function') return;
        // 2026-12-14 [B74] 게이지 ↔ 비파괴는 탭(게이지 보기)까지 바꾼다 — 분류만 바꾸면 게이지 탭에 비파괴 항목이,
        // 비파괴 탭에 게이지가 떠서 탭 표시·최근 위치가 어긋났다
        const gaugeView = document.body.classList.contains('bsa-gauge-view');
        if (typeof window.switchTab === 'function') {
            if (cat === '균열모니터' && !gaugeView) { window.switchTab('tab-gauge'); return; }
            if (cat !== '균열모니터' && gaugeView) window.switchTab('tab-ndt');
        }
        if (cat !== currentNdtCategory) window.setNdtCategory(cat);
    }
    function goToNdtFloorFromSurvey(floorCode, cat) {
        if (!floorCode) return;
        closeNdtFloorSurveyModal();
        if (floorCode === state.currentFloor) { switchNdtCategoryFromSurvey(cat); return; }
        const sel = document.getElementById('floorSelect');
        const hasOpt = !!sel && Array.from(sel.options || []).some((o) => o.value === floorCode);
        if (!hasOpt) {
            if (typeof window.showToast === 'function') {
                window.showToast('이 층은 점검층 목록에 없어 바로 이동할 수 없습니다(도면을 지운 층 등).', 'warning');
            }
            return;
        }
        sel.value = floorCode;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        // 층 바꾸기는 도면을 비동기로 읽으므로 한 박자 뒤에 탭을 바꾼다
        if (cat) setTimeout(() => switchNdtCategoryFromSurvey(cat), 0);
    }

    /**
     * 2026-12-14 「게이지」 탭: 층마다 균열 게이지 수(도면에 찍은 게이지 + 결함 체크 게이지).
     * 게이지가 있는 층만 돌려준다 — 층 순서는 층별 현황 표와 같다.
     */
    function buildGaugeFloorCounts(buildingId) {
        const rows = [];
        if (!buildingId) return rows;
        const bldg = (state.buildings || []).find((b) => b && b.id === buildingId) || state.currentBuilding || null;
        const seen = new Set();
        (listNdtFloorCodesForBuilding(buildingId) || []).forEach((fc) => {
            if (!fc || seen.has(fc)) return;
            seen.add(fc);
            const key = `${buildingId}_${fc}`;
            const marks = (state.ndtData && Array.isArray(state.ndtData[key])) ? state.ndtData[key].filter(isCrackGaugeNdtItem) : [];
            const defs = (state.defects && Array.isArray(state.defects[key]))
                ? filterMapPlacedDefects(state.defects[key]).filter(isLegacyCrackMonitorDefect) : [];
            const count = marks.length + defs.length;
            if (!count) return;
            let label = fc;
            try {
                if (typeof window.getFloorLabelFromCode === 'function') {
                    label = stripFloorCodeSuffix(window.getFloorLabelFromCode(fc, bldg)) || fc;
                }
            } catch (_e) { /* 층 이름을 못 구하면 코드 그대로 */ }
            rows.push({ floorCode: fc, label, count });
        });
        return rows;
    }

    /** 게이지 탭 위(PC)·도면 위(태블릿·폰) 「게이지 있는 층」 칩 — 누르면 그 층으로 */
    function renderGaugeFloorNav() {
        const top = document.getElementById('gaugeFloorNav');
        const touch = document.getElementById('gaugeFloorNavTouch');
        if (!top && !touch) return;
        if (currentNdtCategory !== '균열모니터') {
            if (top) top.innerHTML = '';
            if (touch) touch.innerHTML = '';
            return;
        }
        const esc = escapeNdtFloorSurveyHtml;
        const rows = buildGaugeFloorCounts(state.currentBuildingId);
        const total = rows.reduce((s, r) => s + r.count, 0);
        const chip = (r, cls) => {
            const cur = r.floorCode === state.currentFloor;
            return `<button type="button" class="${cls}${cur ? ' active' : ''}" data-gauge-floor="${esc(r.floorCode)}"`
                + ` onclick="window.goToGaugeFloor(${jsArgAttr(r.floorCode)})"`
                + ` title="${esc(r.label)} — 게이지 ${r.count}개${cur ? ' (지금 보는 층)' : '로 이동'}"`
                + `${cur ? ' aria-current="true"' : ''}>${esc(r.label)} <span class="gauge-floor-count">${r.count}</span></button>`;
        };
        const curHas = rows.some((r) => r.floorCode === state.currentFloor);
        const head = `<span class="gauge-floor-nav-label">📈 게이지 있는 층${total ? ` (${total}개)` : ''}</span>`;
        const emptyText = '<span class="gauge-floor-nav-empty">아직 게이지가 있는 층이 없습니다</span>';
        const curNote = (!curHas && rows.length) ? '<span class="gauge-floor-nav-empty">· 이 층엔 없음</span>' : '';
        if (top) {
            top.innerHTML = `<div class="filter-group">${head}${rows.length ? rows.map((r) => chip(r, 'chip')).join('') : emptyText}${curNote}</div>`;
        }
        if (touch) {
            // 2026-12-14 [U40] 태블릿·폰도 「이 층엔 없음」 안내(PC 상단 줄과 같게) + 처음 쓰는 법
            const touchNote = (!curHas && rows.length) ? '<span class="gauge-floor-nav-empty">이 층엔 없음 — 층을 누르면 이동</span>' : '';
            touch.innerHTML = rows.length
                ? `<span class="gauge-floor-nav-label">📈 게이지 층</span>${rows.map((r) => chip(r, 'ndt-touch-cat-btn')).join('')}${touchNote}`
                : `<span class="gauge-floor-nav-label">📈 게이지 있는 층 없음</span><span class="gauge-floor-nav-empty">결함창 「균열 게이지」 체크나 도면 찍기로 만듭니다</span>`;
            const act = touch.querySelector('.active');
            if (act && typeof act.scrollIntoView === 'function') {
                try { act.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_e) { /* ignore */ }
            }
        }
    }
    window.renderGaugeFloorNav = renderGaugeFloorNav;

    window.goToGaugeFloor = function(floorCode) {
        if (!floorCode) return;
        if (floorCode === state.currentFloor) {
            if (typeof window.showToast === 'function') window.showToast('지금 보고 있는 층입니다.', 'info');
            return;
        }
        goToNdtFloorFromSurvey(floorCode, '균열모니터');
    };

    function ensureNdtFloorSurveyModal() {
        let wrap = document.getElementById('ndtFloorSurveyModal');
        if (wrap) return wrap;
        wrap = document.createElement('div');
        wrap.id = 'ndtFloorSurveyModal';
        wrap.className = 'modal-overlay ndt-floor-survey-modal';
        wrap.innerHTML = `
            <div class="modal-card ndt-floor-survey-card" role="dialog" aria-modal="true" aria-labelledby="ndtFloorSurveyTitle">
                <div class="modal-header">
                    <h3 id="ndtFloorSurveyTitle"><i class="fa-solid fa-layer-group"></i> 층별 비파괴 조사 현황</h3>
                    <button type="button" class="modal-close" id="btnCloseNdtFloorSurvey" title="닫기">&times;</button>
                </div>
                <div class="modal-body">
                    <p class="ndt-floor-survey-meta" id="ndtFloorSurveyMeta"></p>
                    <div class="ndt-floor-survey-table-wrap">
                        <table class="ndt-floor-survey-table" id="ndtFloorSurveyTable"></table>
                    </div>
                    <p class="ndt-floor-survey-note">칸의 숫자는 건수입니다(부동침하·부재변위는 측정 구역 수). 숫자 칸을 누르면 그 층의 그 조사 탭으로, 층 이름을 누르면 그 층으로 이동합니다.</p>
                </div>
            </div>`;
        document.body.appendChild(wrap);
        document.getElementById('btnCloseNdtFloorSurvey').addEventListener('click', closeNdtFloorSurveyModal);
        const rowOf = (el) => (el && el.closest ? el.closest('tr[data-floor-code]') : null);
        wrap.addEventListener('click', (e) => {
            if (e.target === wrap) { closeNdtFloorSurveyModal(); return; }
            const tr = rowOf(e.target);
            if (!tr || !wrap.contains(tr)) return;
            const td = e.target.closest ? e.target.closest('td[data-cat]') : null;
            goToNdtFloorFromSurvey(tr.getAttribute('data-floor-code'), td ? td.getAttribute('data-cat') : null);
        });
        wrap.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.stopPropagation(); closeNdtFloorSurveyModal(); return; }
            if (e.key === 'Enter' || e.key === ' ') {
                const tr = rowOf(e.target);
                if (tr) { e.preventDefault(); goToNdtFloorFromSurvey(tr.getAttribute('data-floor-code')); }
            }
        });
        return wrap;
    }

    function escapeNdtFloorSurveyHtml(s) {
        const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' };
        return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => map[ch]);
    }

    function renderNdtFloorSurveyModal() {
        const wrap = ensureNdtFloorSurveyModal();
        const table = document.getElementById('ndtFloorSurveyTable');
        const meta = document.getElementById('ndtFloorSurveyMeta');
        const bid = state.currentBuildingId;
        const bldg = (state.buildings || []).find((b) => b && b.id === bid) || state.currentBuilding || null;
        const summary = buildNdtFloorSurveySummary(bid);
        const cols = NDT_FLOOR_SURVEY_COLS.slice();
        summary.otherCats.forEach((c) => cols.push({ cat: c, label: c }));
        const esc = escapeNdtFloorSurveyHtml;
        const bname = bldg ? (bldg.name || bldg.buildingName || '') : '';
        const surveyed = summary.rows.filter((r) => r.total > 0).length;
        meta.textContent = bid
            ? `${bname ? bname + ' · ' : ''}${summary.rows.length}개 층 중 ${surveyed}개 층에서 조사 · 전체 ${summary.total}건`
            : '건물을 먼저 선택해 주세요.';
        const cell = (n) => (n ? String(n) : '');
        let html = '<thead><tr><th class="nfs-floor">층</th>'
            + cols.map((c) => `<th>${esc(c.label)}</th>`).join('')
            + '<th class="nfs-total">합계</th></tr></thead><tbody>';
        if (!summary.rows.length) {
            html += `<tr><td colspan="${cols.length + 2}" class="nfs-empty">층 정보가 없습니다.</td></tr>`;
        }
        summary.rows.forEach((r) => {
            const cur = r.floorCode === state.currentFloor;
            const cls = ['nfs-row', cur ? 'is-current' : '', r.total ? '' : 'is-empty'].filter(Boolean).join(' ');
            html += `<tr class="${cls}" data-floor-code="${esc(r.floorCode)}" tabindex="0" title="${esc(r.label)}${bsaJosaRo(r.label)} 이동">`
                + `<td class="nfs-floor">${esc(r.label)}${cur ? ' <span class="nfs-cur-badge">현재</span>' : ''}</td>`
                + cols.map((c) => (r.counts[c.cat]
                    ? `<td class="nfs-cell-link" data-cat="${esc(c.cat)}" title="${esc(r.label)} · ${esc(c.label)} 탭으로 이동">${cell(r.counts[c.cat])}</td>`
                    : '<td></td>')).join('')
                + `<td class="nfs-total">${cell(r.total)}</td></tr>`;
        });
        html += '</tbody>';
        if (summary.rows.length > 1) {
            html += '<tfoot><tr><td class="nfs-floor">합계</td>'
                + cols.map((c) => `<td>${cell(summary.totals[c.cat])}</td>`).join('')
                + `<td class="nfs-total">${cell(summary.total)}</td></tr></tfoot>`;
        }
        table.innerHTML = html;
        return wrap;
    }

    window.openNdtFloorSurveyModal = function() {
        if (!state.currentBuildingId) {
            if (typeof window.showToast === 'function') window.showToast('건물을 먼저 선택해 주세요.', 'warning');
            return;
        }
        const wrap = renderNdtFloorSurveyModal();
        wrap.classList.add('open');
        const btn = document.getElementById('btnCloseNdtFloorSurvey');
        if (btn) btn.focus();
    };
    window.closeNdtFloorSurveyModal = closeNdtFloorSurveyModal;
