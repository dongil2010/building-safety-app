// @@app-part 02-buildings.js — app.js의 일부(단독 실행 안 됨). 고친 뒤 `node scripts/app-parts.js join`
    // --- 5. TAB MANAGER (진입 로직은 js/tabs/*.js) ---
    // ---- 마지막 작업 위치 기억·복원 (js/core/last-location.js, 2026-10-28) ----
    // 로그인 직후 복원 시도가 끝나기 전에는 기록·삭제를 하지 않는다(부팅 중 switchTab('tab-home')이 기록을 지우지 않게).
    let _lastLocTracking = false;
    function lastLocApi() { return window.BSA && window.BSA.lastLocation; }
    // 2026-12-13 U9: 홈으로 나오면 마지막 위치 기록은 지워지지만(다음 로그인 때 홈에서 시작), 홈 화면의
    // 「최근 작업 이어서 열기」 배너용으로 따로 남겨 둔다. 계정·회사별.
    const RECENT_WORK_KEY = 'bsa_recent_work_v1';
    /** 게이지 보기는 화면이 tab-ndt라 기록엔 tab-gauge로(다시 열 때 게이지 탭으로) */
    function currentTabForRecord(s) {
        const t = (s && s.currentTab) || 'tab-map';
        return (t === 'tab-ndt' && document.body.classList.contains('bsa-gauge-view')) ? 'tab-gauge' : t;
    }
    function saveRecentWork(s) {
        if (!s || !s.uid || !s.companyId || !s.currentBuildingId) return;
        try {
            localStorage.setItem(RECENT_WORK_KEY, JSON.stringify({
                uid: s.uid, companyId: s.companyId, buildingId: s.currentBuildingId,
                floor: s.currentFloor || '', tab: currentTabForRecord(s), at: Date.now()
            }));
        } catch (_e) { /* 부가 기능 */ }
    }
    function loadRecentWork() {
        const s = window.state;
        if (!s || !s.uid || !s.companyId) return null;
        try {
            const r = JSON.parse(localStorage.getItem(RECENT_WORK_KEY) || 'null');
            if (!r || r.uid !== s.uid || r.companyId !== s.companyId || !r.buildingId) return null;
            return r;
        } catch (_e) { return null; }
    }
    function renderHomeResumeBanner() {
        const el = document.getElementById('homeResumeBanner');
        if (!el) return;
        const r = loadRecentWork();
        const bldg = r && (window.state.buildings || []).find((b) => b && b.id === r.buildingId);
        const trashed = bldg && typeof isBuildingTrashed === 'function' && isBuildingTrashed(bldg);
        if (!r || !bldg || trashed || window._homeResumeDismissed === r.at) { el.hidden = true; el.innerHTML = ''; return; }
        let floorLabel = r.floor || '';
        try {
            if (r.floor && typeof window.getFloorLabelFromCode === 'function') floorLabel = stripFloorCodeSuffix(window.getFloorLabelFromCode(r.floor, bldg)) || r.floor;
        } catch (_e) { /* 코드 그대로 */ }
        const tabName = { 'tab-map': '결함위치도', 'tab-ndt': '비파괴', 'tab-gauge': '게이지', 'tab-survey': '상태조사표' }[r.tab] || '';
        const name = String(bldg.name || '').replace(/^🏢\s*/, '');
        el.innerHTML = `<i class="fa-solid fa-clock-rotate-left"></i>`
            + `<span class="home-resume-text">최근 작업: <strong>${escapeHtml(name)}</strong>${floorLabel ? ' · ' + escapeHtml(floorLabel) : ''}${tabName ? ' · ' + tabName : ''}</span>`
            + `<button type="button" class="btn btn-sm btn-primary" data-resume="open">이어서 열기</button>`
            + `<button type="button" class="home-resume-close" data-resume="close" title="닫기" aria-label="닫기">&times;</button>`;
        el.hidden = false;
        el.onclick = async (e) => {
            const btn = e.target.closest ? e.target.closest('[data-resume]') : null;
            if (!btn) return;
            if (btn.getAttribute('data-resume') === 'close') {
                window._homeResumeDismissed = r.at;
                el.hidden = true;
                return;
            }
            const floors = ((typeof window.getBuildingAvailableFloors === 'function' ? window.getBuildingAvailableFloors(bldg) : (bldg.floorsList || [])) || [])
                .map((f) => f && f.floorCode).filter(Boolean);
            window.state.currentFloor = (r.floor && floors.includes(r.floor)) ? r.floor : (floors[0] || null);
            await window.selectBuildingAndInspect(r.buildingId);
            if (window.state.currentBuildingId === r.buildingId && r.tab && r.tab !== 'tab-map' && r.tab !== 'tab-home') window.switchTab(r.tab);
        };
    }
    window.renderHomeResumeBanner = renderHomeResumeBanner;

    function recordLastLocation() {
        const LL = lastLocApi();
        const s = window.state;
        if (s && s.currentTab !== 'tab-home') saveRecentWork(s);
        if (!LL || !_lastLocTracking || !s || !s.uid || !s.companyId) return;
        try {
            LL.save(localStorage, {
                uid: s.uid, companyId: s.companyId,
                buildingId: s.currentBuildingId, floor: s.currentFloor, tab: currentTabForRecord(s)
            });
        } catch (_e) { /* 기록 실패가 작업을 막으면 안 된다 */ }
    }
    function clearLastLocation(uid, companyId) {
        const LL = lastLocApi();
        if (!LL) return;
        try { LL.clear(localStorage, uid || (window.state && window.state.uid), companyId || (window.state && window.state.companyId)); } catch (_e) { /* ignore */ }
    }
    const SILENT_RESUME_KEY = 'bsa_silent_resume_view';
    function saveSilentResumeView() {
        try {
            const v = window.state && window.state.view;
            sessionStorage.setItem(SILENT_RESUME_KEY, JSON.stringify({
                buildingId: window.state.currentBuildingId || '',
                floor: window.state.currentFloor || '',
                view: v ? { scale: v.scale, offsetX: v.offsetX, offsetY: v.offsetY } : null
            }));
        } catch (_e) { /* 위치 복원은 부가 기능 */ }
    }
    /** 업데이트로 다시 열린 경우면 true. 도면이 뜨면 보던 확대·위치로 되돌린다 */
    function restoreSilentResumeView(buildingId) {
        let saved = null;
        try {
            saved = JSON.parse(sessionStorage.getItem(SILENT_RESUME_KEY) || 'null');
            sessionStorage.removeItem(SILENT_RESUME_KEY);
        } catch (_e) { saved = null; }
        if (!saved) return false;
        const v = saved.view;
        if (saved.buildingId === buildingId && v && Number(v.scale) > 0 && saved.floor === window.state.currentFloor) {
            let tries = 0;
            const timer = setInterval(() => {
                tries += 1;
                if (window.state.bgImage && window.state.view && window.state.currentFloor === saved.floor) {
                    clearInterval(timer);
                    // 도면이 뜬 직후 맞춤 계산이 끝난 뒤에 넣는다
                    setTimeout(() => {
                        Object.assign(window.state.view, { scale: v.scale, offsetX: v.offsetX, offsetY: v.offsetY });
                        if (typeof drawCanvas === 'function') drawCanvas();
                    }, 150);
                } else if (tries > 40) {
                    clearInterval(timer);
                }
            }, 250);
        }
        return true;
    }
    /** 로그인 직후 1회: 저장된 위치로 들어간다. 들어갔으면 true, 아니면 false(홈 유지) */
    async function tryRestoreLastLocation(profile) {
        const LL = lastLocApi();
        if (!LL || !profile || window._lastLocRestoreDone) return false;
        window._lastLocRestoreDone = true;
        try {
            const loc = LL.load(localStorage, profile.uid, profile.companyId);
            if (!loc) return false;
            const r = LL.resolve(loc, window.state.buildings, {
                isTrashed: isBuildingTrashed,
                getFloorCodes: (b) => ((typeof window.getBuildingAvailableFloors === 'function' ? window.getBuildingAvailableFloors(b) : (b.floorsList || [])) || [])
                    .map((f) => f && f.floorCode).filter(Boolean)
            });
            if (!r.ok) {
                // 건물이 사라졌거나 휴지통이면 기록을 비우고 홈. (층만 사라진 경우는 resolve가 건물 첫 층으로 안내)
                LL.clear(localStorage, profile.uid, profile.companyId);
                return false;
            }
            window.state.currentFloor = r.floor || null;
            await window.selectBuildingAndInspect(r.buildingId);
            if (window.state.currentBuildingId !== r.buildingId) return false;
            if (r.tab && r.tab !== 'tab-map') window.switchTab(r.tab);
            const bldg = (window.state.buildings || []).find((b) => b && b.id === r.buildingId);
            // 2026-11-06 스르륵 업데이트로 다시 열린 것이면 도면 위치까지 되돌리고 안내도 안 띄운다
            if (restoreSilentResumeView(r.buildingId)) return true;
            if (typeof window.showToast === 'function') {
                window.showToast('마지막 작업 위치로 이동했습니다' + (bldg && bldg.name ? ' · ' + String(bldg.name).replace(/^🏢\s*/, '') : '')
                    + (window.state.currentFloor ? ' · ' + window.state.currentFloor : ''), 'info', 2600);
            }
            return true;
        } catch (e) {
            console.warn('마지막 작업 위치 복원 실패(홈으로):', e);
            return false;
        }
    }
    window.BSA = window.BSA || {};
    window.BSA.lastLocUi = {
        record: recordLastLocation,
        clear: clearLastLocation,
        tryRestore: tryRestoreLastLocation,
        enableTracking: function () { _lastLocTracking = true; },
        disableTracking: function () { _lastLocTracking = false; }
    };

    window.switchTab = function(targetTabId = 'tab-home') {
        // 탭 전환 시 결함/NDT 드로어·관련 모달이 다른 도면 위에 남지 않도록 닫기
        // 2026-11-28 거리 재기도 끝낸다(막대가 다른 탭 위에 남지 않게)
        try {
            if (typeof window.closePcMapToolbarDropdowns === 'function') window.closePcMapToolbarDropdowns();
            if (typeof window.closePcNdtToolbarDropdowns === 'function') window.closePcNdtToolbarDropdowns();
            if (window.measureState && typeof window.endMeasure === 'function') window.endMeasure();
            // 2026-12-14 [B68] 마킹 위치 맞추기 막대·트랙패드도(다른 탭 위에 남지 않게)
            if (window.drawingAlignState && typeof window.endDrawingAlign === 'function') window.endDrawingAlign();
        } catch (_e) { /* ignore */ }
        try {
            if (typeof isDefectModalOpen === 'function' && isDefectModalOpen() && typeof closeDefectModal === 'function') {
                closeDefectModal();
            }
            if (typeof isOverviewPhotosModalOpen === 'function' && isOverviewPhotosModalOpen()
                && typeof closeOverviewPhotosModal === 'function') {
                closeOverviewPhotosModal();
            }
            if (window.bsaPrevSummary && window.bsaPrevSummary.isOpen()) window.bsaPrevSummary.close();
            if (typeof isNdtModalOpen === 'function' && isNdtModalOpen() && typeof closeNdtModal === 'function') {
                closeNdtModal();
            }
            if (typeof isNdtCrackMonitorModalOpen === 'function' && isNdtCrackMonitorModalOpen()
                && typeof closeNdtCrackMonitorModal === 'function') {
                closeNdtCrackMonitorModal();
            }
            const dispModal = document.getElementById('ndtDisplacementModal');
            if (dispModal && (dispModal.classList.contains('open') || dispModal.style.display === 'flex')
                && typeof closeNdtDisplacementModal === 'function') {
                closeNdtDisplacementModal();
            }
            const dispEditModal = document.getElementById('ndtDisplacementGroupEditModal');
            if (dispEditModal && (dispEditModal.classList.contains('open') || dispEditModal.style.display === 'flex')
                && typeof closeNdtDisplacementGroupEditModal === 'function') {
                closeNdtDisplacementGroupEditModal();
            }
            const dispChartModal = document.getElementById('ndtDisplacementChartModal');
            if (dispChartModal && (dispChartModal.classList.contains('open') || dispChartModal.style.display === 'flex')
                && typeof closeNdtDisplacementChartModal === 'function') {
                closeNdtDisplacementChartModal();
            }
            if (typeof window.closeAllMobileCanvasSheets === 'function') {
                window.closeAllMobileCanvasSheets();
            }
        } catch (_e) { /* ignore */ }

        // 2026-12-14 「게이지」 탭: 비파괴 탭의 도면·팝업을 그대로 쓰되 균열 게이지·팁만 보여 준다(비파괴 탭엔 균열 항목 없음).
        // 화면은 tab-ndt(state.currentTab도 tab-ndt) — 게이지 보기인지는 body.bsa-gauge-view로 구분.
        const gaugeView = targetTabId === 'tab-gauge';
        if (gaugeView) targetTabId = 'tab-ndt';
        window.state.currentTab = targetTabId;

        document.querySelectorAll('.tab-content').forEach(content => {
            if (content.id === targetTabId) {
                content.classList.add('active');
                content.style.display = 'flex';
            } else {
                content.classList.remove('active');
                content.style.display = 'none';
            }
        });

        const activeTabBtn = gaugeView ? 'tab-gauge' : targetTabId;
        document.querySelectorAll('.tab-btn').forEach(btn => {
            if (btn.dataset.tab === activeTabBtn) btn.classList.add('active');
            else btn.classList.remove('active');
        });
        document.body.classList.toggle('bsa-gauge-view', gaugeView);
        {
            const sub = document.querySelector('#tab-ndt .ndt-top-subtitle');
            if (sub) sub.textContent = gaugeView ? '균열 게이지·팁' : '비파괴 조사';
        }

        if (window.BSA && typeof window.BSA.applyTabChrome === 'function') {
            window.BSA.applyTabChrome(targetTabId);
        }
        // 탭 전환 시 도면 제스처 잔여값으로 전역 touchmove preventDefault가 스크롤을 막지 않게
        try {
            if (typeof window.resetCanvasTouchGestures === 'function') {
                window.resetCanvasTouchGestures();
            }
            document.body.classList.remove('dragging-pin');
            document.body.style.touchAction = '';
            document.body.style.overflow = '';
        } catch (_e) { /* ignore */ }
        if (window.BSA && typeof window.BSA.enterTab === 'function') {
            window.BSA.enterTab(targetTabId);
        } else if (targetTabId === 'tab-home' && typeof window.renderDashboard === 'function') {
            window.renderDashboard();
        }
        if (targetTabId === 'tab-ndt' && typeof window.setNdtCategory === 'function') {
            const curCat = typeof window.getNdtCategory === 'function' ? window.getNdtCategory() : null;
            if (gaugeView && curCat !== '균열모니터') window.setNdtCategory('균열모니터');
            else if (!gaugeView && curCat === '균열모니터') window.setNdtCategory('실측');
        }
        if (typeof subscribeCurrentFloorSync === 'function') {
            // 2026-12-17 예전엔 안 고쳐도 무조건 「올릴 것」으로 찍어, 층을 보고 나오기만 해도 통째로 다시 올렸다 — 서버와 다를 때만
            if (targetTabId === 'tab-home' && markCurrentFloorDirty() && typeof scheduleSyncToFirebase === 'function') {
                scheduleSyncToFirebase({ skipMarkCurrent: true });
            }
            subscribeCurrentFloorSync();
        }
        if (typeof syncMobileBackHistoryGuard === 'function') syncMobileBackHistoryGuard();
        // 홈으로 직접 나가면 위치 기록을 지운다(새로고침해도 홈 유지). 작업 탭이면 현재 위치를 기록
        if (_lastLocTracking) {
            if (targetTabId === 'tab-home') clearLastLocation();
            else recordLastLocation();
        }
    };

    /**
     * 2026-12-13 [U25] 서버 보관(기기 용량 정리로 내려 둔) 회차 배지 — 「☁️ 서버 보관」.
     * 누르면(행 열기와 따로) 온라인이면 지금 서버에서 미리 받아 두고(현장 오프라인 대비), 오프라인이면 왜 못 여는지 알려 준다.
     */
    function roundArchivedTagHtml(ids) {
        const list = (ids || []).filter(Boolean).map(String);
        const safe = escapeHtml(list.join(','));
        return `<button type="button" class="round-archived-tag" data-archived-ids="${safe}"`
            + ` title="끝난 회차라 이 기기 저장본에서 내려 두고 서버에만 보관 중입니다. 눌러서 미리 받아 두면 현장(인터넷 없음)에서도 열 수 있습니다.">☁️ 서버 보관</button>`;
    }
    async function onRoundArchivedTagClick(btn) {
        const ids = String(btn.getAttribute('data-archived-ids') || '').split(',').filter(Boolean);
        const bldgs = ids.map((id) => (window.state.buildings || []).find((b) => b && String(b.id) === id)).filter(Boolean);
        if (!bldgs.length) return;
        if (navigator.onLine === false) {
            await window.appAlert('이 회차는 기기 용량을 아끼려고 이 기기에서 내려 두고 서버에만 보관 중입니다.\n'
                + '인터넷에 연결된 곳에서 이 배지를 한 번 누르거나 회차를 열면 다시 받아 오고, 그 뒤에는 인터넷 없이도 열 수 있습니다.', { title: '☁️ 서버 보관 회차' });
            return;
        }
        const ok = await window.appConfirm('서버에 보관된 이 회차의 자료를 지금 이 기기로 받아 둘까요?\n현장(인터넷 없음)에서 열 일이 있으면 출발 전에 받아 두세요.', { title: '☁️ 서버 보관 회차', okText: '받아 두기' });
        if (!ok) return;
        const done = typeof window.ensureArchivedReady === 'function' ? await window.ensureArchivedReady(bldgs, '미리 받기') : false;
        if (done) {
            window.showToast('보관된 회차를 이 기기로 받아 두었습니다. 이제 인터넷 없이도 열 수 있습니다.', 'success', 3500);
            if (typeof window.renderDashboard === 'function') window.renderDashboard();
        }
    }
    document.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest && e.target.closest('.round-archived-tag[data-archived-ids]');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();   // 행(회차 열기) 클릭으로 새지 않게
        void onRoundArchivedTagClick(btn);
    }, true);

    /** 모바일·Android 앱 뒤로가기 인터셉트 대상 */
    function shouldHandleAppBack() {
        try {
            if (typeof isNativeAndroidApp === 'function' && isNativeAndroidApp()) return true;
        } catch (_) { /* ignore */ }
        if (typeof layoutIsCompactWidth === 'function' && layoutIsCompactWidth()) return true;
        if (typeof layoutIsMobileWidth === 'function' && layoutIsMobileWidth()) return true;
        // 2026-12-13 [B35] 가로 태블릿(폭 > 1024)·설치형 웹앱도 손가락이 주 입력이면 뒤로가기 = 열린 창 닫기
        //   (예전엔 폭만 봐서 브라우저 뒤로가기가 그대로 실행됐다). 마우스 PC는 그대로 브라우저 동작.
        try {
            if (window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches) return true;
            if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
                && (navigator.maxTouchPoints || 0) > 0) return true;
        } catch (_) { /* ignore */ }
        return false;
    }

    /** 화면에 실제로 보이는 창인가(hidden·display:none·visibility:hidden 이 아님) */
    function isElVisibleForBack(el) {
        if (!el || el.hidden || !el.isConnected) return false;
        try {
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        } catch (_) { return isModalElOpen(el); }
        return true;
    }

    /** 창의 닫기(✕/취소) 버튼을 눌러 각 창 고유의 정리 코드를 그대로 탄다. 버튼이 없으면 숨김만. */
    function closeModalElForBack(el) {
        const btn = el.querySelector('.modal-close, [data-role="cancel"], [data-close], [data-action="close"]');
        if (btn && !btn.disabled) {
            btn.click();
            // 닫기 버튼이 확인을 묻거나(비동기) 아무것도 안 했어도 뒤로가기는 처리된 것으로 본다
            return true;
        }
        el.classList.remove('open');
        el.style.display = 'none';
        el.hidden = true;
        return true;
    }

    /** 창의 쌓임 순서 값(z-index, 없으면 0) */
    function backZIndexOf(el) {
        try {
            const z = parseInt(window.getComputedStyle(el).zIndex, 10);
            return Number.isFinite(z) ? z : 0;
        } catch (_) { return 0; }
    }

    /**
     * 2026-12-13 [B35] 위 목록에 따로 적지 않은 모든 정적 모달(.modal-overlay) 중 가장 위에 보이는 창 하나를 닫는다.
     * 홈의 동 추가·점검회차 추가·직원 가입 승인·비밀번호 재설정·회원 탈퇴, 스타일·범례·조사표 열·엑셀 가져오기 등
     * 목록에서 빠져 있던 창 때문에 뒤로가기가 앱 종료(CapApp.exitApp)로 새던 것을 막는다. z-index가 같으면 DOM에서 뒤의 것.
     */
    // 로그인 화면은 닫는 창이 아니다(뒤로가기 = 앱 종료 그대로)
    const BACK_NEVER_CLOSE_IDS = new Set(['loginOverlay']);
    function closeTopGenericModalForBack(onlyIds) {
        const nodes = onlyIds
            ? onlyIds.map((id) => document.getElementById(id)).filter(Boolean)
            : Array.prototype.slice.call(document.querySelectorAll('.modal-overlay'));
        let top = null;
        let topZ = -Infinity;
        nodes.forEach((el) => {
            if (BACK_NEVER_CLOSE_IDS.has(el.id) || !isElVisibleForBack(el)) return;
            const z = backZIndexOf(el);
            if (z >= topZ) { top = el; topZ = z; }
        });
        if (!top) return false;
        return closeModalElForBack(top);
    }

    function isModalElOpen(el) {
        if (!el) return false;
        if (el.classList.contains('open')) return true;
        const d = el.style && el.style.display;
        return d === 'flex' || d === 'block';
    }

    /** 뒤로가기: 열린 창/시트만 닫고 홈으로 나가지 않음 */
    /**
     * 2026-12-13 [B35] 화면 가장 위에 뜨는 동적 창부터(z-index 큰 순): 사진 자르기(2147483000) → 도면 편집기(20000)
     *   → 손글씨 메모 → 출력 범위(10050). 예전엔 이 창들이 빠져 뒤의 수정창이 대신 닫히거나 확인창이 가려졌다.
     */
    function closeTopDynamicOverlayForBack() {
        const photoCropEl = document.getElementById('bsaPhotoCrop');
        if (photoCropEl && typeof photoCropEl._bsaCancel === 'function') {
            photoCropEl._bsaCancel();
            return true;
        }
        const drawingEditor = window.BSA && window.BSA.drawingEditor;
        if (drawingEditor && typeof drawingEditor.isOpen === 'function' && drawingEditor.isOpen()) {
            if (typeof drawingEditor.backPress === 'function') drawingEditor.backPress();
            else if (typeof drawingEditor.close === 'function') drawingEditor.close();
            return true;
        }
        const sketchEl = document.getElementById('sketchMemoOverlay');
        if (sketchEl && !sketchEl.hidden && typeof window.closeSketchMemo === 'function') {
            void window.closeSketchMemo();
            return true;
        }
        const printCropEl = document.getElementById('printCropModal');
        if (printCropEl && printCropEl.isConnected) {
            const cancelBtn = printCropEl.querySelector('[data-role="cancel"]');
            if (cancelBtn) cancelBtn.click(); else printCropEl.remove();
            return true;
        }
        return false;
    }

    function tryCloseTopOverlayForBack() {
        try {
            if (closeTopDynamicOverlayForBack()) return true;   // [B35] 사진 자르기·도면 편집기·손글씨·출력 범위
            // 직접 입력 자식 팝업이 떠 있으면 그것만 닫고 부모 수정창은 유지
            if (window.BsaTypingPopup && typeof window.BsaTypingPopup.isOpen === 'function' && window.BsaTypingPopup.isOpen()) {
                window.BsaTypingPopup.close('cancel');
                return true;
            }
            if (window.BsaFinishMemberChooser && typeof window.BsaFinishMemberChooser.isOpen === 'function'
                && window.BsaFinishMemberChooser.isOpen()) {
                window.BsaFinishMemberChooser.close('cancel');
                return true;
            }
            // 사진 크게 보기 창은 수정창 위에 뜬다 — 그것만 닫고 아래 수정창은 유지
            if (window.BSA && window.BSA.photoZoomViewer && window.BSA.photoZoomViewer.isOpen()) {
                window.BSA.photoZoomViewer.close();
                return true;
            }
            // 2026-11-10 사진 위에 그리기 창(화면 가득)도 수정창 위에 뜬다 — 뒤로가기 = 취소, 아래 수정창은 유지
            if (typeof window.isPhotoAnnotationModalOpen === 'function' && window.isPhotoAnnotationModalOpen()
                && typeof window.closePhotoAnnotationModal === 'function') {
                window.closePhotoAnnotationModal();
                return true;
            }
            // 선택 목록 시트·숫자 키패드·변위 그래프도 수정창(비파괴 포함) 위에 뜬다 — 그것만 닫고 아래 창은 유지
            const selectSheetEl = document.getElementById('bsaSelectSheet');
            if (selectSheetEl && selectSheetEl.classList.contains('open') && typeof closeBsaSelectSheet === 'function') {
                closeBsaSelectSheet();
                return true;
            }
            if (window.BsaMeasureKeypad && window.BsaMeasureKeypad.isOpen()) {
                window.BsaMeasureKeypad.close();
                return true;
            }
            const dispChartEl = document.getElementById('ndtDisplacementChartModal');
            if (isModalElOpen(dispChartEl)) {
                dispChartEl.classList.remove('open');
                dispChartEl.style.display = 'none';
                return true;
            }
            // 톱니바퀴 프리셋 세팅 창은 수정창 위에 뜬다 — 그것만 닫고 수정창은 유지
            const optionManagerEl = document.getElementById('optionManagerModal');
            if (isModalElOpen(optionManagerEl)) {
                optionManagerEl.classList.remove('open');
                optionManagerEl.style.display = 'none';
                return true;
            }
            // 2026-12-13 [B35] 수정창·건물 편집창 위에 겹쳐 뜨는 창(회차 옮기기·도면 미리보기)은 아래 창보다 먼저
            if (closeTopGenericModalForBack(['surveyRoundReassignModal', 'drawingPreviewLightbox'])) return true;
            if (typeof isDefectModalOpen === 'function' && isDefectModalOpen() && typeof closeDefectModal === 'function') {
                closeDefectModal();
                return true;
            }
            if (window.bsaPrevNdt && window.bsaPrevNdt.closeTop()) return true;
            if (window.bsaPrevSummary && window.bsaPrevSummary.closeTop()) return true;
            if (typeof isOverviewPhotosModalOpen === 'function' && isOverviewPhotosModalOpen()
                && typeof closeOverviewPhotosModal === 'function') {
                closeOverviewPhotosModal();
                return true;
            }
            if (typeof isNdtModalOpen === 'function' && isNdtModalOpen() && typeof closeNdtModal === 'function') {
                closeNdtModal();
                return true;
            }
            if (typeof isNdtCrackMonitorModalOpen === 'function' && isNdtCrackMonitorModalOpen()
                && typeof closeNdtCrackMonitorModal === 'function') {
                closeNdtCrackMonitorModal();
                return true;
            }
            const named = [
                ['ndtDisplacementModal', 'closeNdtDisplacementModal'],
                ['ndtDisplacementGroupEditModal', 'closeNdtDisplacementGroupEditModal']
            ];
            for (let i = 0; i < named.length; i++) {
                const el = document.getElementById(named[i][0]);
                if (isModalElOpen(el) && typeof window[named[i][1]] === 'function') {
                    window[named[i][1]]();
                    return true;
                }
            }
            if (typeof window.closeEditBuildingModalFunc === 'function' && isModalElOpen(document.getElementById('editBuildingModal'))) {
                window.closeEditBuildingModalFunc();
                return true;
            }
            if (typeof window.closeAddBuildingModalFunc === 'function' && isModalElOpen(document.getElementById('addBuildingModal'))) {
                window.closeAddBuildingModalFunc();
                return true;
            }
            if (isModalElOpen(document.getElementById('surveySizeModal')) && typeof window.closeSurveySizeEditor === 'function') {
                window.closeSurveySizeEditor();
                return true;
            }
            const plainIds = ['reportPreviewModal', 'mobileQrModal', 'buildingTrashModal', 'errorLogModal'];
            for (let j = 0; j < plainIds.length; j++) {
                const m = document.getElementById(plainIds[j]);
                if (isModalElOpen(m)) {
                    m.classList.remove('open');
                    m.style.display = 'none';
                    return true;
                }
            }
            // 2026-12-13 [B35] 나머지 정적 모달 전부 — 가장 위에 보이는 것 하나
            if (closeTopGenericModalForBack()) return true;
            if (typeof window.closeAllMobileCanvasSheets === 'function'
                && document.querySelector('.is-mobile-sheet-open, .is-pc-size-panel-open')) {
                window.closeAllMobileCanvasSheets();
                document.querySelectorAll('.is-pc-size-panel-open').forEach((n) => n.classList.remove('is-pc-size-panel-open'));
                return true;
            }
        } catch (_e) { /* ignore */ }
        return false;
    }

    /**
     * @returns {boolean} true면 시스템이 앱 종료/이전 페이지로 가지 않음
     */
    function handleAppBackPress() {
        // 앱 확인·알림 창이 떠 있으면 뒤로가기 = 취소
        if (window.appDialog && window.appDialog.isOpen()) {
            window.appDialog.cancel();
            return true;
        }
        if (!shouldHandleAppBack()) return false;
        if (tryCloseTopOverlayForBack()) return true;
        const tab = (window.state && window.state.currentTab) || 'tab-home';
        if (tab !== 'tab-home') {
            // 뒤로가기 처리는 바로 true(앱 종료 안 함), 홈 이동은 확인 뒤에
            window.appConfirm('홈으로 나가시겠습니까?', { title: '홈으로', okText: '나가기', danger: false }).then((ok) => {
                if (ok && typeof window.switchTab === 'function') window.switchTab('tab-home');
            });
            return true;
        }
        return false;
    }

    function syncMobileBackHistoryGuard() {
        if (!shouldHandleAppBack()) return;
        const onHome = ((window.state && window.state.currentTab) || 'tab-home') === 'tab-home';
        if (onHome) return;
        try {
            if (!history.state || !history.state.bsaBackGuard) {
                history.pushState({ bsaBackGuard: 1 }, '');
            }
        } catch (_e) { /* ignore */ }
    }

    function initMobileBackButton() {
        if (window._bsaBackButtonInited) return;
        window._bsaBackButtonInited = true;

        window.addEventListener('popstate', () => {
            if (!shouldHandleAppBack()) return;
            const tab = (window.state && window.state.currentTab) || 'tab-home';
            if (tab === 'tab-home') return;
            try { history.pushState({ bsaBackGuard: 1 }, ''); } catch (_e) { /* ignore */ }
            handleAppBackPress();
        });

        syncMobileBackHistoryGuard();

        try {
            const CapApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
            if (CapApp && typeof CapApp.addListener === 'function') {
                CapApp.addListener('backButton', () => {
                    if (handleAppBackPress()) return;
                    if (typeof CapApp.exitApp === 'function') CapApp.exitApp();
                });
            }
        } catch (_e) { /* ignore */ }
    }

    // --- 6. BUILDING MANAGEMENT ENGINE ---

    const INSPECTION_TYPE_OPTIONS = ['정밀안전점검', '정기안전점검', '정밀안전진단'];
    const INSPECTION_TYPE_SHORT_LABELS = {
        '정기안전점검': '정기',
        '정밀안전점검': '정밀',
        '정밀안전진단': '진단'
    };

    function formatInspectionTypeOptionLabel(type, preferShort) {
        if (preferShort && INSPECTION_TYPE_SHORT_LABELS[type]) return INSPECTION_TYPE_SHORT_LABELS[type];
        return type || '';
    }

    function shouldUseShortInspectionTypeLabels() {
        return window.matchMedia('(max-width: 1024px)').matches;
    }

    function buildInspectionTypeOptionsHtml(selectedType, options = {}) {
        const preferShort = options.short !== false;
        return INSPECTION_TYPE_OPTIONS.map((t) => {
            const label = formatInspectionTypeOptionLabel(t, preferShort);
            return `<option value="${escapeHtml(t)}"${t === selectedType ? ' selected' : ''}>${escapeHtml(label)}</option>`;
        }).join('');
    }

    /** 모바일 등 좁은 화면에서 점검 종류 셀렉트 글자 잘림 방지 */
    function syncInspectionTypeSelectOptionLabels(root) {
        const useShort = shouldUseShortInspectionTypeLabels();
        (root || document).querySelectorAll(
            '#selectInspectionType, #inputBuildingInspectionType, #inputEditBuildingInspectionType, select.round-type-select'
        ).forEach((sel) => {
            [...sel.options].forEach((opt) => {
                const val = opt.value;
                if (!INSPECTION_TYPE_OPTIONS.includes(val)) return;
                if (!opt.dataset.fullLabel) opt.dataset.fullLabel = val;
                opt.textContent = formatInspectionTypeOptionLabel(val, useShort);
            });
        });
    }

    /**
     * 현장의 특정 회차(연도_기간)에 속한 모든 동의 점검 종류를 한꺼번에 바꾼다.
     * 회차마다 정밀/정기가 달라질 수 있어 회차 목록에서 바로 조정할 수 있게 한 것.
     * 현재 열려 있는 건물이 그 회차에 속하면 상단 「점검 설정」 드롭다운도 맞춰 준다.
     */
    /** 2026-10-21 현장명 옆 「작성완료」 배지 HTML — 종류마다 체크된 최신 회차 하나만 */
    function buildRoundDoneBadgesHtml(buildings) {
        const rd = window.BSA && window.BSA.roundDone;
        if (!rd) return '';
        const list = rd.latestBadges(buildings || [], getBuildingSurveyRoundKey);
        return list.map((x) => {
            const when = x.doneAt ? new Date(x.doneAt).toLocaleString('ko-KR') : '';
            const isWip = x.kind === 'reportWip';
            const tip = `${formatSurveyRoundLabel(x.roundKey)} · ${x.kind === 'defectMap' ? '결함위치도' : '보고서'} ${isWip ? '작성 중' : '작성완료'}${when ? ' · ' + when : ''}${x.by ? ' · ' + x.by : ''}`;
            const cls = x.kind === 'report' ? 'report' : (isWip ? 'wip' : 'map');
            return `<span class="round-done-badge round-done-badge-${cls}" title="${escapeHtml(tip)}">${isWip ? '✎' : '✔'} ${escapeHtml(x.text)}</span>`;
        }).join('');
    }
    window.buildRoundDoneBadgesHtml = buildRoundDoneBadgesHtml;

    /** 현장 정보 수정 창 맨 아래 — 이 건물(현재 회차)의 보고서/결함위치도 작성완료 체크 */
    window.renderEditRoundDoneChecks = function(bldg) {
        const host = document.getElementById('editRoundDoneSection');
        const rd = window.BSA && window.BSA.roundDone;
        if (!host || !rd) return;
        const rk = bldg ? getBuildingSurveyRoundKey(bldg) : '';
        if (!bldg || !rk) { host.hidden = true; return; }
        host.hidden = false;
        const site = getBuildingSiteName(bldg);
        const row = (kind, label) => {
            const e = rd.getEntry(bldg, kind);
            const info = e && e.done ? `<small class="round-done-meta">${e.doneAt ? escapeHtml(new Date(e.doneAt).toLocaleString('ko-KR')) : ''}${e.by ? ' · ' + escapeHtml(e.by) : ''}</small>` : '';
            return `<label class="round-done-check round-done-check-edit">
                <input type="checkbox" data-kind="${kind}" ${e && e.done ? 'checked' : ''}>
                <span>${escapeHtml(label)}</span>${info}
            </label>`;
        };
        const list = host.querySelector('.round-done-edit-list');
        list.innerHTML = row('reportWip', rd.badgeText('reportWip', rk)) + row('report', rd.badgeText('report', rk)) + row('defectMap', '결함위치도 작성완료');
        list.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
            cb.addEventListener('change', () => {
                window.setSurveyRoundDone(site, rk, cb.getAttribute('data-kind'), cb.checked);
                window.renderEditRoundDoneChecks(bldg);
            });
        });
    };

    /** 회차(같은 회차의 모든 동) 작성완료 체크/해제 — 건물 칸(roundDone)으로 저장·동기화 */
    window.setSurveyRoundDone = function(siteKey, roundKey, kind, done) {
        const rd = window.BSA && window.BSA.roundDone;
        if (!rd || !siteKey || !roundKey) return 0;
        const all = filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds);
        const targets = all.filter((b) => getBuildingSiteName(b) === siteKey && getBuildingSurveyRoundKey(b) === roundKey);
        const user = window.state.userName || '';
        const now = Date.now();
        let changed = 0;
        // 보고서 「작성 중」과 「작성완료」는 동시에 체크되지 않는다 — 한쪽을 체크하면 다른 쪽은 해제
        const opposite = done ? ({ report: 'reportWip', reportWip: 'report' })[kind] : null;
        targets.forEach((b) => {
            let hit = false;
            if (rd.setDone(b, kind, done, user, now)) hit = true;
            if (opposite && rd.setDone(b, opposite, false, user, now)) hit = true;
            if (hit) { markBuildingMetaDirty(b); changed += 1; }
        });
        if (!changed) return 0;
        saveStateToLocalStorage();
        if (typeof syncStateToFirebase === 'function') syncStateToFirebase();
        if (typeof window.showToast === 'function') {
            window.showToast(`${formatSurveyRoundLabel(roundKey)} ${kind === 'defectMap' ? '결함위치도 작성완료' : (kind === 'reportWip' ? '보고서 작성 중' : '보고서 작성완료')} ${done ? '체크' : '해제'}`, 'success', 2500);
        }
        if (typeof window.renderDashboard === 'function') window.renderDashboard();
        if (typeof window.refreshNavRoundDoneBadges === 'function') window.refreshNavRoundDoneBadges();
        return changed;
    };

    /** 상단 건물명 옆 배지(현장 전체 기준 최신) */
    window.refreshNavRoundDoneBadges = function() {
        const el = document.getElementById('navBuildingName');
        const b = window.state && window.state.currentBuilding;
        if (!el || !b) return;
        let holder = document.getElementById('navRoundDoneBadges');
        if (!holder) {
            holder = document.createElement('span');
            holder.id = 'navRoundDoneBadges';
            holder.className = 'round-done-badges round-done-badges-nav';
            el.insertAdjacentElement('afterend', holder);
        }
        const site = getBuildingSiteName(b);
        const members = filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds)
            .filter((x) => getBuildingSiteName(x) === site);
        holder.innerHTML = buildRoundDoneBadgesHtml(members);
        holder.style.display = el.style.display === 'none' ? 'none' : '';
    };

    window.setSurveyRoundInspectionType = function(siteKey, roundKey, inspectionType) {
        if (!siteKey || !roundKey || !INSPECTION_TYPE_OPTIONS.includes(inspectionType)) return;
        const all = filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds);
        const targets = all.filter((b) => getBuildingSiteName(b) === siteKey && getBuildingSurveyRoundKey(b) === roundKey);
        if (!targets.length) return;
        let changed = 0;
        targets.forEach((b) => {
            if (b.inspectionType === inspectionType) return;
            b.inspectionType = inspectionType;
            markBuildingMetaDirty(b);
            changed += 1;
        });
        if (!changed) return;
        const cur = window.state.currentBuilding;
        if (cur && targets.some((b) => b.id === cur.id)) {
            cur.inspectionType = inspectionType;
            const sel = document.getElementById('selectInspectionType');
            if (sel) sel.value = inspectionType;
        }
        saveStateToLocalStorage();
        if (typeof syncStateToFirebase === 'function') syncStateToFirebase();
        window.showToast(
            `${formatSurveyRoundLabel(roundKey)} 회차 → ${inspectionType}` + (targets.length > 1 ? ` (동 ${targets.length}개)` : ''),
            'success',
            3500
        );
        if (typeof window.renderDashboard === 'function') window.renderDashboard();
    };

    /** 2026-10-20 회차 점검일 — 회차 목록·점검 설정에서 바로 정한다(같은 회차의 모든 동에 함께) */
    window.setSurveyRoundInspectionDate = function(siteKey, roundKey, date) {
        const mm = window.BSA && window.BSA.buildingMetaMerge;
        if (!siteKey || !roundKey || !mm || typeof mm.setRoundDate !== 'function') return 0;
        const all = filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds);
        const targets = all.filter((b) => getBuildingSiteName(b) === siteKey && getBuildingSurveyRoundKey(b) === roundKey);
        const cur = window.state.currentBuilding;
        if (cur && !targets.some((b) => b.id === cur.id) && getBuildingSiteName(cur) === siteKey && getBuildingSurveyRoundKey(cur) === roundKey) targets.push(cur);
        let changed = 0;
        targets.forEach((b) => { if (mm.setRoundDate(b, roundKey, date)) { markBuildingMetaDirty(b); changed += 1; } });
        if (cur && cur !== targets.find((b) => b.id === cur.id) && targets.some((b) => b.id === cur.id)) {
            const src = targets.find((b) => b.id === cur.id);
            cur.roundDates = JSON.parse(JSON.stringify(src.roundDates || {}));
            markBuildingMetaDirty(cur);
        }
        if (!changed) return 0;
        saveStateToLocalStorage();
        if (typeof syncStateToFirebase === 'function') syncStateToFirebase();
        window.showToast(`${formatSurveyRoundLabel(roundKey)} 점검일 → ${date || '건물 공통 점검일'}`, 'success', 3000);
        if (typeof window.syncInspectionRoundDateInput === 'function') window.syncInspectionRoundDateInput();
        // 2026-11-04 건축물 목록의 「📅 점검 날짜」 줄·회차 날짜 칸도 바로 새로 그린다 — 예전엔 서버 동기화가 돌려주는 스냅샷이
        // 목록을 다시 그려 줬는데, 건물마다 문서로 나눈 뒤로는 내 쓰기 스냅샷이 일찍 끝나 목록이 옛 날짜로 남았다
        if (typeof window.renderDashboard === 'function') window.renderDashboard();
        return changed;
    };

    /** 점검 설정(고급 필터)의 점검일 칸을 지금 회차 날짜로 맞춘다 */
    window.syncInspectionRoundDateInput = function() {
        const el = document.getElementById('inputInspectionRoundDate');
        const b = window.state && window.state.currentBuilding;
        if (!el) return;
        el.disabled = !b;
        el.value = b && typeof getBuildingInspectionDate === 'function' ? (getBuildingInspectionDate(b, getCurrentSurveyRoundKey()) || '') : '';
    };
    document.addEventListener('change', (e) => {
        const t = e.target;
        if (!t || !t.id) return;
        if (t.id === 'selectInspectionYear' || t.id === 'selectInspectionPeriod') {
            setTimeout(() => window.syncInspectionRoundDateInput(), 0);
        } else if (t.id === 'inputInspectionRoundDate') {
            const b = window.state && window.state.currentBuilding;
            if (b) window.setSurveyRoundInspectionDate(getBuildingSiteName(b), getCurrentSurveyRoundKey(), t.value || '');
        }
    });

    window.renderDashboard = function() {
        const grid = elements.buildingListGrid || document.getElementById('buildingListGrid');
        if (!grid) return;

        if (!window.state.buildings || !Array.isArray(window.state.buildings)) {
            window.state.buildings = [];
        }

        if (typeof window.updateBuildingTrashBadge === 'function') window.updateBuildingTrashBadge();
        try { renderHomeResumeBanner(); } catch (_e) { /* 배너는 부가 기능 */ }

        const allBldgs = filterActiveBuildings(window.state.buildings, window.state.deletedBuildingIds);
        allBldgs.forEach(ensureBuildingSiteFields);
        // 2026-12-02 같은 칸을 쓰는 건물(같은 이름 중복 등)의 서버 층 칸을 지우기 전에 고정 — 하나를 지워도 다른 쪽 결함이 안 사라지게
        if (typeof window.pinDuplicateFloorScopes === 'function') window.pinDuplicateFloorScopes();
        const term = (window.state.buildingSearchTerm || '').trim().toLowerCase();
        const siteNav = document.getElementById('dashboardSiteNav');
        const siteNavTitle = document.getElementById('dashboardSiteNavTitle');
        const heroTitle = document.querySelector('#tab-home .hero-title');

        const filterBldgByTerm = (b) => {
            if (!term) return true;
            const name = (b.name || '').toLowerCase();
            const addr = (b.address || '').toLowerCase();
            const site = getBuildingSiteName(b).toLowerCase();
            const dong = getBuildingDongLabel(b).toLowerCase();
            const round = formatSurveyRoundLabel(getBuildingSurveyRoundKey(b)).toLowerCase();
            const inspector = (b.inspector || '').toLowerCase();
            const phone = (b.contactPhone || '').toLowerCase();
            return name.includes(term) || addr.includes(term) || site.includes(term)
                || dong.includes(term) || round.includes(term)
                || inspector.includes(term) || phone.includes(term);
        };

        const filtered = term ? allBldgs.filter(filterBldgByTerm) : allBldgs;

        const groupBuildingsBySite = (list) => {
            const map = new Map();
            list.forEach((b) => {
                const key = getBuildingSiteName(b);
                if (!map.has(key)) map.set(key, []);
                map.get(key).push(b);
            });
            return map;
        };

        if (typeof window.followSiteRename === 'function') window.followSiteRename();
        const selectedSiteKey = window.state.dashboardSiteKey || null;
        const selectedRoundKey = window.state.dashboardRoundKey || null;
        if (selectedSiteKey && selectedRoundKey) {
            const stillExists = filtered.some((b) =>
                getBuildingSiteName(b) === selectedSiteKey
                && getBuildingSurveyRoundKey(b) === selectedRoundKey
            );
            if (!stillExists) window.state.dashboardRoundKey = null;
        }
        if (typeof window.updateHomeFabForDashboardMode === 'function') {
            window.updateHomeFabForDashboardMode();
        }

        const bindBuildingRowActions = () => {
            const blockGhostClick = () => window._postAuthClickGuardUntil && Date.now() < window._postAuthClickGuardUntil;
            grid.querySelectorAll('[data-action="open-site"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    if (blockGhostClick()) { e.preventDefault(); e.stopPropagation(); return; }
                    e.stopPropagation();
                    const key = el.getAttribute('data-site-key');
                    if (key) window.openDashboardSiteRounds(key);
                });
            });
            grid.querySelectorAll('[data-action="open-round"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const site = el.getAttribute('data-site-key');
                    const round = el.getAttribute('data-round-key');
                    if (site && round) window.openDashboardRoundDongs(site, round);
                });
            });
            grid.querySelectorAll('[data-action="round-date"]').forEach((el) => {
                ['click', 'pointerdown', 'touchstart'].forEach((ev) => el.addEventListener(ev, (e) => e.stopPropagation()));
                el.addEventListener('change', (e) => {
                    e.stopPropagation();
                    const site = el.getAttribute('data-site-key');
                    const round = el.getAttribute('data-round-key');
                    if (site && round) window.setSurveyRoundInspectionDate(site, round, el.value || '');
                });
            });
            grid.querySelectorAll('[data-action="round-done"]').forEach((el) => {
                ['click', 'pointerdown', 'touchstart'].forEach((ev) => el.addEventListener(ev, (e) => e.stopPropagation()));
                el.parentElement && el.parentElement.addEventListener('click', (e) => e.stopPropagation());
                el.addEventListener('change', (e) => {
                    e.stopPropagation();
                    window.setSurveyRoundDone(el.getAttribute('data-site-key'), el.getAttribute('data-round-key'), el.getAttribute('data-kind'), el.checked);
                });
            });
            grid.querySelectorAll('[data-action="round-type"]').forEach((el) => {
                // 셀렉트 클릭이 행 클릭(점검 시작/동 선택)으로 번지지 않게 막는다
                ['click', 'pointerdown', 'touchstart'].forEach((ev) => el.addEventListener(ev, (e) => e.stopPropagation()));
                el.addEventListener('change', (e) => {
                    e.stopPropagation();
                    const site = el.getAttribute('data-site-key');
                    const round = el.getAttribute('data-round-key');
                    if (site && round) window.setSurveyRoundInspectionType(site, round, el.value);
                });
            });
            grid.querySelectorAll('[data-action="inspect"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const id = el.getAttribute('data-bldg-id');
                    if (id) window.selectBuildingAndInspect(id);
                });
            });
            grid.querySelectorAll('[data-action="edit"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    if (blockGhostClick()) { e.preventDefault(); e.stopPropagation(); return; }
                    e.stopPropagation();
                    const id = el.getAttribute('data-bldg-id');
                    if (id) window.openEditBuildingModalFunc(id, 'info');
                });
            });
            grid.querySelectorAll('[data-action="drawing"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const id = el.getAttribute('data-bldg-id');
                    if (id) window.openEditBuildingModalFunc(id, 'drawing');
                });
            });
            grid.querySelectorAll('[data-action="overview"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const id = el.getAttribute('data-bldg-id');
                    if (id && typeof window.openOverviewPhotosModal === 'function') window.openOverviewPhotosModal(id);
                });
            });
            grid.querySelectorAll('[data-action="offline-prep"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const id = el.getAttribute('data-bldg-id');
                    const b = id && (window.state.buildings || []).find((x) => x && x.id === id);
                    if (b && typeof window.openOfflinePrepModal === 'function') window.openOfflinePrepModal(b);
                });
            });
            grid.querySelectorAll('[data-action="delete-round"]').forEach((el) => {
                ['click', 'pointerdown', 'touchstart'].forEach((ev) => el.addEventListener(ev, (e) => e.stopPropagation()));
                el.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const site = el.getAttribute('data-site-key');
                    const round = el.getAttribute('data-round-key');
                    if (site && round && typeof window.deleteSurveyRound === 'function') {
                        window.deleteSurveyRound(site, round);
                    }
                });
            });
            grid.querySelectorAll('[data-action="dong-move"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    if (blockGhostClick()) { e.preventDefault(); e.stopPropagation(); return; }
                    e.stopPropagation();
                    if (el.disabled) return;
                    window.moveSiteDong(el.getAttribute('data-site-key'), el.getAttribute('data-dong-label'), el.getAttribute('data-other-label'));
                });
            });
            grid.querySelectorAll('[data-action="dong-rename"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    if (blockGhostClick()) { e.preventDefault(); e.stopPropagation(); return; }
                    e.stopPropagation();
                    const id = el.getAttribute('data-bldg-id');
                    if (id) window.renameDongOfBuilding(id);
                });
            });
            grid.querySelectorAll('[data-action="dong-delete"]').forEach((el) => {
                el.addEventListener('click', (e) => {
                    if (blockGhostClick()) { e.preventDefault(); e.stopPropagation(); return; }
                    e.stopPropagation();
                    const id = el.getAttribute('data-bldg-id');
                    if (id) window.deleteDongOfBuilding(id);
                });
            });
            syncInspectionTypeSelectOptionLabels(grid);
        };

        const renderBuildingActionRow = (bldg, titleHtml, metaHtml, rowClass, extraBtnsHtml) => {
            const safeId = escapeHtml(bldg.id);
            return `
                <div class="building-row ${rowClass || ''}" data-id="${safeId}">
                    <div class="building-row-info" data-action="inspect" data-bldg-id="${safeId}">
                        <span class="building-row-name">${titleHtml}</span>
                        <span class="building-row-meta">${metaHtml}</span>
                    </div>
                    <div class="building-row-actions building-row-actions-compact">
                        <button type="button" class="icon-btn icon-btn-start" title="점검 시작" data-action="inspect" data-bldg-id="${safeId}" aria-label="점검">
                            <i class="fa-solid fa-map-location-dot"></i>
                            <span class="icon-btn-label">점검</span>
                        </button>
                        <button type="button" class="icon-btn icon-btn-drawing" title="도면 추가/교체" data-action="drawing" data-bldg-id="${safeId}" aria-label="도면">
                            <i class="fa-solid fa-images"></i>
                            <span class="icon-btn-label">도면</span>
                        </button>
                        <button type="button" class="icon-btn icon-btn-offline" title="오프라인 준비 — 모든 층·도면·사진을 이 기기에 받기" data-action="offline-prep" data-bldg-id="${safeId}" aria-label="오프라인 준비">
                            <i class="fa-solid fa-cloud-arrow-down"></i>
                            <span class="icon-btn-label">오프라인</span>
                        </button>${extraBtnsHtml || ''}
                    </div>
                </div>
            `;
        };

        // ── 3단: 현장 → 회차 → (여러 동만) 동 ──
        // 요약·탭은 현장 목록 첫 화면에서만 (현장 안으로 들어가면 숨김)
        // 회차선택(현장 진입)에는 기존 inspector/contactPhone 을 현장 목록과 같은 문구로 보여 준다.
        {
            const sumEl = document.getElementById('dashboardSummary');
            const tabEl = document.getElementById('dashboardTabs');
            const contactEl = document.getElementById('dashboardSiteContact');
            const notesEl = document.getElementById('dashboardSiteNotes');
            const HS = window.BSA && window.BSA.homeSites;
            if (selectedSiteKey) {
                if (sumEl) sumEl.hidden = true;
                if (tabEl) tabEl.hidden = true;
            }
            const onRoundSelect = !!(selectedSiteKey && !window.state.dashboardRoundKey);
            if (contactEl && onRoundSelect) {
                const siteMembers = allBldgs.filter((b) => getBuildingSiteName(b) === selectedSiteKey);
                const line = HS && typeof HS.formatSiteContactLine === 'function'
                    ? HS.formatSiteContactLine(siteMembers)
                    : '현장 담당자·연락처 미등록';
                contactEl.hidden = false;
                contactEl.textContent = line;
                contactEl.classList.toggle('is-empty', line === ((HS && HS.SITE_CONTACT_EMPTY) || '현장 담당자·연락처 미등록'));
                // 담당자 밑에 메모(비고/특이사항) — 있을 때만
                if (notesEl) {
                    const notes = HS && typeof HS.formatSiteNotes === 'function' ? HS.formatSiteNotes(siteMembers) : '';
                    notesEl.textContent = notes;
                    notesEl.hidden = !notes;
                }
            } else if (contactEl) {
                contactEl.hidden = true;
                contactEl.textContent = '';
                contactEl.classList.remove('is-empty');
                if (notesEl) { notesEl.hidden = true; notesEl.textContent = ''; }
            }
        }
        if (selectedSiteKey && window.state.dashboardRoundKey) {
            const roundKey = window.state.dashboardRoundKey;
            const dongs = filtered.filter((b) =>
                getBuildingSiteName(b) === selectedSiteKey
                && getBuildingSurveyRoundKey(b) === roundKey
            ).sort(makeDongComparator(selectedSiteKey));

            if (siteNav) siteNav.hidden = false;
            if (siteNavTitle) {
                siteNavTitle.innerHTML = `${escapeHtml(selectedSiteKey)} · ${escapeHtml(formatSurveyRoundLabel(roundKey))} <span class="round-done-badges">${buildRoundDoneBadgesHtml(filtered.filter((b) => getBuildingSiteName(b) === selectedSiteKey))}</span>`;
            }
            if (heroTitle) heroTitle.textContent = '🏢 동 선택';

            if (dongs.length === 0) {
                grid.innerHTML = `<div class="building-list-empty">${term ? '🔍 검색 결과가 없습니다.' : '이 회차에 등록된 동이 없습니다.'} <button type="button" class="btn btn-sm btn-outline dashboard-back-rounds-inline" style="margin-top:0.6rem;">회차 목록으로</button></div>`;
                grid.querySelector('.dashboard-back-rounds-inline')?.addEventListener('click', () => window.closeDashboardRoundDongs());
                return;
            }

            // 여러 동: 동별 점검·도면·전경 (동마다 도면이 다름)
            grid.innerHTML = dongs.map((bldg, i) => {
                const floorCount = (bldg.floorsList && bldg.floorsList.length > 0)
                    ? `도면 ${bldg.floorsList.length}개 층`
                    : '도면 미등록';
                const sid = escapeHtml(bldg.id);
                const myLabel = escapeHtml(formatDongRowLabel(bldg));
                const upLabel = i > 0 ? escapeHtml(formatDongRowLabel(dongs[i - 1])) : '';
                const downLabel = i < dongs.length - 1 ? escapeHtml(formatDongRowLabel(dongs[i + 1])) : '';
                const dongBtns = `
                        <button type="button" class="icon-btn" title="한글 출력·목록에서 이 동을 위로" data-action="dong-move" data-site-key="${escapeHtml(selectedSiteKey)}" data-dong-label="${myLabel}" data-other-label="${upLabel}" aria-label="동 위로" ${i === 0 ? 'disabled' : ''}>
                            <i class="fa-solid fa-arrow-up"></i>
                            <span class="icon-btn-label">위로</span>
                        </button>
                        <button type="button" class="icon-btn" title="한글 출력·목록에서 이 동을 아래로" data-action="dong-move" data-site-key="${escapeHtml(selectedSiteKey)}" data-dong-label="${myLabel}" data-other-label="${downLabel}" aria-label="동 아래로" ${i === dongs.length - 1 ? 'disabled' : ''}>
                            <i class="fa-solid fa-arrow-down"></i>
                            <span class="icon-btn-label">아래로</span>
                        </button>
                        <button type="button" class="icon-btn icon-btn-edit" title="동 이름 지정/변경" data-action="dong-rename" data-bldg-id="${sid}" aria-label="동 이름 변경">
                            <i class="fa-solid fa-pen"></i>
                            <span class="icon-btn-label">이름 수정</span>
                        </button>
                        <button type="button" class="icon-btn icon-btn-danger" title="이 동 삭제(휴지통)" data-action="dong-delete" data-bldg-id="${sid}" aria-label="동 삭제">
                            <i class="fa-solid fa-trash-can"></i>
                            <span class="icon-btn-label">삭제</span>
                        </button>`;
                return renderBuildingActionRow(
                    bldg,
                    `<i class="fa-solid fa-door-open flag-icon-muted"></i> ${escapeHtml(formatDongRowLabel(bldg))}`,
                    `${escapeHtml(bldg.inspectionType || '점검')} · ${escapeHtml(floorCount)}`,
                    'building-row-dong',
                    dongBtns
                );
            }).join('');
            bindBuildingRowActions();
            if (typeof window.updateHomeFabForDashboardMode === 'function') window.updateHomeFabForDashboardMode();
            return;
        }

        if (selectedSiteKey) {
            const siteBuildings = filtered.filter((b) => getBuildingSiteName(b) === selectedSiteKey);
            if (siteNav) siteNav.hidden = false;
            if (siteNavTitle) siteNavTitle.innerHTML = `${escapeHtml(selectedSiteKey)} <span class="round-done-badges">${buildRoundDoneBadgesHtml(siteBuildings)}</span>`;
            if (heroTitle) heroTitle.textContent = '📅 점검 회차 선택';

            if (siteBuildings.length === 0) {
                grid.innerHTML = `<div class="building-list-empty">${term ? '🔍 검색 결과가 없습니다.' : '이 현장에 등록된 회차가 없습니다.'} <button type="button" class="btn btn-sm btn-outline dashboard-back-sites-inline" style="margin-top:0.6rem;">현장 목록으로</button></div>`;
                grid.querySelector('.dashboard-back-sites-inline')?.addEventListener('click', () => window.closeDashboardSiteRounds());
                return;
            }

            const byRound = new Map();
            siteBuildings.forEach((b) => {
                const rk = getBuildingSurveyRoundKey(b) || '_none';
                if (!byRound.has(rk)) byRound.set(rk, []);
                byRound.get(rk).push(b);
            });
            const roundKeys = [...byRound.keys()].sort((a, b) => {
                const ra = getSurveyRoundOrderRank(a);
                const rb = getSurveyRoundOrderRank(b);
                if (ra != null && rb != null && ra !== rb) return rb - ra;
                if (ra != null && rb == null) return -1;
                if (ra == null && rb != null) return 1;
                return String(b).localeCompare(String(a), 'ko');
            });

            const multiDong = isSiteMultiDong(selectedSiteKey);
            // 2026-10-29 폰·태블릿 회차 화면: 점검 종류 고르기·회차 삭제는 숨기고(PC에서만),
            // 남는 자리에 점검/도면 수정/오프라인 버튼을 글자와 함께 크게. 저장된 점검 종류는 그대로.
            const roundMobile = !!(window.BSA && typeof window.BSA.prefersMobileLayout === 'function' && window.BSA.prefersMobileLayout());
            const roundRowMobileCls = roundMobile ? ' round-row-mobile' : ' round-row-pc';
            grid.innerHTML = roundKeys.map((rk) => {
                const members = byRound.get(rk) || [];
                const roundLabel = rk === '_none' ? '회차 미지정' : formatSurveyRoundLabel(rk);
                const typeLabel = members[0]?.inspectionType || '점검';
                let metaHint;
                if (multiDong) {
                    const dongNames = members.map(formatDongRowLabel);
                    metaHint = members.length > 1
                        ? `동 ${members.length}개 · ${dongNames.join(', ')}`
                        : formatDongRowLabel(members[0]);
                } else {
                    const b0 = members[0];
                    const floorCount = (b0?.floorsList && b0.floorsList.length)
                        ? `도면 ${b0.floorsList.length}개 층`
                        : '도면 미등록';
                    metaHint = `${b0?.address || '주소 미등록'} · ${floorCount}`;
                }
                const safeSite = escapeHtml(selectedSiteKey);
                const safeRound = escapeHtml(rk);
                // 회차별 점검 종류(정밀/정기/진단) 선택. 같은 회차의 모든 동에 함께 적용된다.
                const typeSelect = roundMobile ? '' : `
                    <select class="round-type-select" data-action="round-type" data-site-key="${safeSite}" data-round-key="${safeRound}"
                        title="이 회차의 점검 종류" aria-label="${escapeHtml(roundLabel)} 점검 종류">
                        ${buildInspectionTypeOptionsHtml(typeLabel, { short: true })}
                    </select>`;
                // 2026-10-20 회차 점검일(비우면 건물 공통 점검일)
                const roundDate = rk === '_none' ? '' : (getBuildingInspectionDate(members[0], rk) || '');
                const dateInput = rk === '_none' ? '' : `
                    <label class="round-date-wrap" title="이 회차 점검일 (재령일 계산·출력에 사용)" style="display:inline-flex;align-items:center;gap:0.2rem;font-size:0.75rem;">
                        <span>점검일</span>
                        <input type="date" class="round-date-input" data-action="round-date" data-site-key="${safeSite}" data-round-key="${safeRound}"
                            value="${escapeHtml(roundDate)}" aria-label="${escapeHtml(roundLabel)} 점검일" style="height:28px;font-size:0.78rem;padding:0 0.25rem;max-width:9.5rem;">
                    </label>`;
                if (roundDate) metaHint = `점검일 ${roundDate} · ${metaHint}`;
                // 2026-12-06 회차 보관: 이 기기에서 내려 둔 회차 표시(열 때 서버에서 받음)
                const archivedTag = (typeof window.isBuildingArchived === 'function' && members.length
                    && members.every((b) => b && window.isBuildingArchived(b.id)))
                    ? roundArchivedTagHtml(members.map((b) => b.id)) : '';
                // 단일: 회차 = 점검 시작 + 도면·전경. 여러 동: 회차 = 동 선택으로 진입
                if (multiDong) {
                    return `
                        <div class="building-row building-row-round${roundRowMobileCls}" data-round-key="${safeRound}">
                            <div class="building-row-info" data-action="open-round" data-site-key="${safeSite}" data-round-key="${safeRound}">
                                <span class="building-row-name">${escapeHtml(roundLabel)}${archivedTag}</span>
                                <span class="building-row-meta">${escapeHtml(metaHint)} · 동 선택</span>
                            </div>
                            <div class="building-row-actions building-row-actions-compact">
                                ${dateInput}
                                ${typeSelect}
${roundMobile ? '' : `<button type="button" class="icon-btn icon-btn-trash" title="이 회차 삭제(휴지통)" data-action="delete-round" data-site-key="${safeSite}" data-round-key="${safeRound}" aria-label="회차 삭제">
                                    <i class="fa-solid fa-trash"></i>
                                    <span class="icon-btn-label">삭제</span>
                                </button>`}
                            </div>
                        </div>
                    `;
                }
                if (!members[0]) return '';
                // 2026-12-02 한 동짜리 현장인데 같은 회차에 건물이 여럿(같은 이름으로 두 번 만든 경우 등) — 예전엔 첫 건물 하나만
                // 그려서, 먼저 만든 빈 건물만 열리고 실제 작업한 건물은 목록에서 보이지 않았다(광주학생교육문화회관). 전부 보여 준다.
                const dupCount = members.length;
                return members.map((b0, mi) => {
                const safeId = escapeHtml(b0.id);
                let rowLabel = roundLabel;
                let rowHint = metaHint;
                if (dupCount > 1) {
                    const fc = (b0.floorsList && b0.floorsList.length) ? `도면 ${b0.floorsList.length}개 층` : '도면 미등록';
                    const nDef = Object.keys(window.state.defects || {})
                        .filter((k) => k.indexOf(String(b0.id) + '_') === 0)
                        .reduce((s, k) => s + ((window.state.defects[k] || []).length), 0);
                    rowLabel = `${roundLabel} (${mi + 1}/${dupCount})`;
                    rowHint = `같은 회차 건물 ${dupCount}개 · ${b0.address || '주소 미등록'} · ${fc}${nDef ? ` · 이 기기 결함 ${nDef}건` : ''}`;
                    if (roundDate) rowHint = `점검일 ${roundDate} · ${rowHint}`;
                }
                return `
                    <div class="building-row building-row-round building-row-round-single${roundRowMobileCls}" data-round-key="${safeRound}" data-id="${safeId}">
                        <div class="building-row-info" data-action="inspect" data-bldg-id="${safeId}">
                            <span class="building-row-name">${escapeHtml(rowLabel)}${(dupCount > 1 && window.isBuildingArchived && window.isBuildingArchived(b0.id)) ? roundArchivedTagHtml([b0.id]) : (dupCount === 1 && archivedTag ? archivedTag : '')}</span>
                            <span class="building-row-meta">${escapeHtml(rowHint)}</span>
                        </div>
                        <div class="building-row-actions building-row-actions-compact">
                            ${dateInput}
                            ${typeSelect}
                            <button type="button" class="icon-btn icon-btn-start" title="점검 시작" data-action="inspect" data-bldg-id="${safeId}" aria-label="점검">
                                <i class="fa-solid fa-map-location-dot"></i>
                                <span class="icon-btn-label">점검</span>
                            </button>
                            <button type="button" class="icon-btn icon-btn-drawing" title="도면 추가/교체" data-action="drawing" data-bldg-id="${safeId}" aria-label="도면">
                                <i class="fa-solid fa-images"></i>
                                <span class="icon-btn-label">도면 수정</span>
                            </button>
                            <button type="button" class="icon-btn icon-btn-offline" title="오프라인 준비 — 모든 층·도면·사진을 이 기기에 받기" data-action="offline-prep" data-bldg-id="${safeId}" aria-label="오프라인 준비">
                                <i class="fa-solid fa-cloud-arrow-down"></i>
                                <span class="icon-btn-label">${roundMobile ? '오프라인' : '오프라인 저장'}</span>
                            </button>
                            ${roundMobile ? '' : (dupCount > 1
                                // 같은 회차 건물이 여럿이면 회차 통째 삭제 대신 이 건물만 휴지통으로
                                ? `<button type="button" class="icon-btn icon-btn-trash" title="이 건물만 삭제(휴지통) — 같은 회차의 다른 건물은 그대로" data-action="dong-delete" data-bldg-id="${safeId}" aria-label="이 건물 삭제">
                                <i class="fa-solid fa-trash"></i>
                                <span class="icon-btn-label">삭제</span>
                            </button>`
                                : `<button type="button" class="icon-btn icon-btn-trash" title="이 회차 삭제(휴지통)" data-action="delete-round" data-site-key="${safeSite}" data-round-key="${safeRound}" aria-label="회차 삭제">
                                <i class="fa-solid fa-trash"></i>
                                <span class="icon-btn-label">삭제</span>
                            </button>`)}
                        </div>
                    </div>
                `;
                }).join('');
            }).join('');
            bindBuildingRowActions();
            if (typeof window.updateHomeFabForDashboardMode === 'function') window.updateHomeFabForDashboardMode();
            return;
        }

        if (siteNav) siteNav.hidden = true;
        if (heroTitle) heroTitle.textContent = '🏢 점검 대상 건축물 목록';

        const siteMap = groupBuildingsBySite(filtered);

        // ── 요약·정렬·진행/완료 탭 (js/core/home-sites.js) — 이미 불러온 건물만 쓴다 ──
        const HS = window.BSA && window.BSA.homeSites;
        const RD = window.BSA && window.BSA.roundDone;
        const todayStr = HS ? HS.todayLocal() : '';
        const statusDeps = {
            roundKeyOf: getBuildingSurveyRoundKey,
            roundRank: getSurveyRoundOrderRank,
            inspectionDate: (b, rk) => getBuildingInspectionDate(b, rk),
            isReportDone: (b) => !!(RD && RD.isDone(b, 'report')),
            isMapDone: (b) => !!(RD && RD.isDone(b, 'defectMap'))
        };
        const statusBySite = new Map();
        groupBuildingsBySite(allBldgs).forEach((members, key) => {
            statusBySite.set(key, HS ? HS.siteStatus(members, statusDeps, todayStr) : null);
        });
        const summary = HS ? HS.summarize([...statusBySite.values()]) : null;
        const isSiteDone = (key) => !!(statusBySite.get(key) && statusBySite.get(key).done);
        const termKeys = [...siteMap.keys()];
        const termDoneCount = termKeys.filter(isSiteDone).length;
        const termActiveCount = termKeys.length - termDoneCount;
        const dashTab = window.state.dashboardTab === 'done' ? 'done' : 'active';
        {
            const sumEl = document.getElementById('dashboardSummary');
            const tabEl = document.getElementById('dashboardTabs');
            if (sumEl && summary) {
                sumEl.hidden = false;
                sumEl.innerHTML = `
                    <div class="dashboard-summary-stats">
                        <span class="ds-chip ds-chip-total" title="삭제·휴지통 제외 전체 현장">전체 현장 <b>${summary.total}</b></span>
                        <span class="ds-chip ds-chip-done" title="최종 회차 보고서가 작성완료로 체크된 현장">보고서 작성완료 <b>${summary.done}</b></span>
                        <span class="ds-chip ds-chip-unwritten ds-chip-map" title="다녀왔는데(점검일이 오늘 이전) 최종 회차 보고서가 아직 작성완료로 체크되지 않은 현장">보고서 작성 필요 <b>${summary.remaining}</b></span>
                    </div>
                    <div class="dashboard-summary-remain" title="다녀왔는데(점검일이 오늘 이전) 최종 회차 보고서가 아직 작성완료로 체크되지 않은 현장 수">남은 보고서 <b>${summary.remaining}</b></div>`;
            }
            if (tabEl) {
                tabEl.hidden = false;
                tabEl.innerHTML = `
                    <button type="button" role="tab" class="dashboard-tab${dashTab === 'active' ? ' active' : ''}" data-dash-tab="active" aria-selected="${dashTab === 'active'}">진행 중 <span class="dashboard-tab-count">${termActiveCount}</span></button>
                    <button type="button" role="tab" class="dashboard-tab${dashTab === 'done' ? ' active' : ''}" data-dash-tab="done" aria-selected="${dashTab === 'done'}">작성 완료 <span class="dashboard-tab-count">${termDoneCount}</span></button>`;
                if (!tabEl._bsaBound) {
                    tabEl._bsaBound = true;
                    tabEl.addEventListener('click', (e) => {
                        const btn = e.target.closest('[data-dash-tab]');
                        if (!btn) return;
                        window.state.dashboardTab = btn.getAttribute('data-dash-tab') === 'done' ? 'done' : 'active';
                        window.renderDashboard();
                    });
                }
            }
        }
        const siteKeys = termKeys
            .filter((k) => (dashTab === 'done') === isSiteDone(k))
            .sort((a, b) => {
                const sa = statusBySite.get(a);
                const sb = statusBySite.get(b);
                const cmp = HS
                    ? HS.compareSites({ name: a, date: sa && sa.date }, { name: b, date: sb && sb.date }, todayStr)
                    : a.localeCompare(b, 'ko');
                return cmp;
            });
        // 오늘·예정 점검 현장은 최상단에 유지하고, 그 아래(지난 점검일·미정)에서만 「보고서 작성 중」 배지 현장을 위로 올림
        {
            const rdApi = window.BSA && window.BSA.roundDone;
            const isUpcomingSite = (k) => {
                const d = statusBySite.get(k)?.date || '';
                return !!(todayStr && d && d >= todayStr);
            };
            const isWipSite = (k) => !!(rdApi && rdApi.latestBadges(siteMap.get(k) || [], getBuildingSurveyRoundKey)
                .some((x) => x.kind === 'reportWip'));
            const upcoming = siteKeys.filter(isUpcomingSite);
            const restAll = siteKeys.filter((k) => !isUpcomingSite(k));
            const wipRest = restAll.filter(isWipSite);
            if (wipRest.length && wipRest.length < restAll.length) {
                const nonWipRest = restAll.filter((k) => !isWipSite(k));
                siteKeys.length = 0;
                siteKeys.push(...upcoming, ...wipRest, ...nonWipRest);
            }
        }

        if (siteKeys.length === 0) {
            let emptyMsg;
            if (term) {
                const other = dashTab === 'done' ? termActiveCount : termDoneCount;
                emptyMsg = '🔍 검색 결과가 없습니다.' + (other ? ` (${dashTab === 'done' ? '진행 중' : '작성 완료'} 탭에 ${other}곳 있음)` : '');
            } else if (allBldgs.length === 0) {
                emptyMsg = '등록된 건축물이 없습니다. 하단 + 버튼으로 현장을 추가하세요.';
            } else if (dashTab === 'done') {
                emptyMsg = '최종 회차 보고서가 작성 완료된 현장이 아직 없습니다.';
            } else {
                emptyMsg = '진행 중인 현장이 없습니다. 모든 현장의 최종 회차 보고서가 작성 완료 상태입니다.';
            }
            grid.innerHTML = `<div class="building-list-empty">${emptyMsg}</div>`;
            return;
        }

        grid.innerHTML = siteKeys.map((siteKey) => {
            const members = siteMap.get(siteKey) || [];
            const roundSet = new Set(members.map((b) => formatSurveyRoundLabel(getBuildingSurveyRoundKey(b))).filter(Boolean));
            const roundHint = roundSet.size
                ? [...roundSet].join(' · ')
                : '등록된 회차 없음';
            let layoutHint = '';
            if (isSiteMultiDong(siteKey)) {
                const dongSet = new Set(members.map(formatDongRowLabel).filter((d) => d && d !== '동 미지정'));
                layoutHint = dongSet.size > 1 ? ` · 동 ${dongSet.size}개` : (dongSet.size === 1 ? ` · ${[...dongSet][0]}` : ' · 여러 동');
            } else {
                layoutHint = ' · 단일 건물';
            }
            const pickField = (fn) => {
                for (const b of members) {
                    const v = String(fn(b) || '').trim();
                    if (v) return v;
                }
                return '';
            };
            const addr = pickField((b) => b.address);
            const contactLine = HS && typeof HS.formatSiteContactLine === 'function'
                ? HS.formatSiteContactLine(members)
                : '현장 담당자·연락처 미등록';
            const addrLine = addr || '주소 미등록';
            const safeSite = escapeHtml(siteKey);
            // 점검(다녀온) 날짜 — 현장명을 고르는 이 줄에 보여 준다(모바일은 회차 줄의 별도 날짜 입력을 숨김)
            const st = statusBySite.get(siteKey);
            let visitLine = '';
            if (st) {
                const bits = [];
                if (st.date) bits.push(`📅 점검 ${st.date}`);
                else bits.push('📅 점검일 미정');
                if (st.latestRound) bits.push(formatSurveyRoundLabel(st.latestRound));
                if (!st.done && st.visited) bits.push('보고서 작성 필요');
                visitLine = `<span class="building-row-meta building-row-site-visit${(!st.done && st.visited) ? ' need-report' : ''}">${escapeHtml(bits.join(' · '))}</span>`;
            }
            // 최신 회차 건물(목록 정렬 기준) — 현장 목록에서 바로 수정 가능
            const editTarget = members.slice().sort((a, b) => {
                const ra = getSurveyRoundOrderRank(getBuildingSurveyRoundKey(a));
                const rb = getSurveyRoundOrderRank(getBuildingSurveyRoundKey(b));
                if (ra != null && rb != null && ra !== rb) return rb - ra;
                return 0;
            })[0];
            const editId = editTarget ? escapeHtml(editTarget.id) : '';
            const editBtn = editId
                ? `<div class="building-row-actions building-row-actions-compact">
                        <button type="button" class="icon-btn icon-btn-edit" title="현장 정보 수정" data-action="edit" data-bldg-id="${editId}" aria-label="현장 정보 수정">
                            <i class="fa-solid fa-pen-to-square"></i>
                        </button>
                   </div>`
                : '';
            return `
                <div class="building-row building-row-site" data-site-key="${safeSite}">
                    <div class="building-row-info" data-action="open-site" data-site-key="${safeSite}">
                        <span class="building-row-name"><i class="fa-solid fa-building flag-icon-muted"></i> ${safeSite}<span class="round-done-badges">${buildRoundDoneBadgesHtml(members)}</span></span>
                        ${visitLine}
                        <span class="building-row-meta building-row-rounds">${escapeHtml(roundHint)}${escapeHtml(layoutHint)}</span>
                        <span class="building-row-meta building-row-site-addr">${escapeHtml(addrLine)}</span>
                        <span class="building-row-meta building-row-site-contact">${escapeHtml(contactLine)}</span>
                    </div>
                    ${editBtn}
                </div>
            `;
        }).join('');
        bindBuildingRowActions();
        if (typeof window.updateHomeFabForDashboardMode === 'function') {
            window.updateHomeFabForDashboardMode();
        }
    };

    window.openDashboardSiteRounds = function(siteKey) {
        if (!siteKey) return;
        window.state.dashboardSiteKey = siteKey;
        window.state.dashboardRoundKey = null;
        window.renderDashboard();
    };

    window.closeDashboardSiteRounds = function() {
        window.state.dashboardSiteKey = null;
        window.state.dashboardRoundKey = null;
        window.renderDashboard();
    };

    window.openDashboardRoundDongs = function(siteKey, roundKey) {
        if (!siteKey || !roundKey) return;
        window.state.dashboardSiteKey = siteKey;
        // 단일 건물은 회차 행에서 바로 점검하므로 여기로 오지 않음.
        // 여러 동만 동 선택 화면으로 진입.
        if (!isSiteMultiDong(siteKey)) {
            window.state.dashboardRoundKey = null;
            const active = filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds);
            const bldg = active.find((b) =>
                getBuildingSiteName(b) === siteKey
                && getBuildingSurveyRoundKey(b) === roundKey
            );
            if (bldg) {
                window.selectBuildingAndInspect(bldg.id);
                return;
            }
        }
        window.state.dashboardRoundKey = roundKey;
        window.renderDashboard();
    };

    window.closeDashboardRoundDongs = function() {
        window.state.dashboardRoundKey = null;
        window.renderDashboard();
    };

    const buildingSearchInput = document.getElementById('buildingSearchInput');
    if (buildingSearchInput) {
        armBuildingSearchAntiAutofill(buildingSearchInput);
        buildingSearchInput.addEventListener('input', (e) => {
            if (isBuildingSearchAutofillSpam(e.target.value)) {
                e.target.value = '';
                window.state.buildingSearchTerm = '';
                return;
            }
            window.state.buildingSearchTerm = e.target.value;
            window.renderDashboard();
        });
        // 크롬이 input 이벤트 없이 value만 바꾸는 경우
        buildingSearchInput.addEventListener('change', () => clearBuildingSearchAutofill());
    }

    const btnDashboardBackSites = document.getElementById('btnDashboardBackSites');
    if (btnDashboardBackSites) {
        btnDashboardBackSites.addEventListener('click', () => {
            if (window.state.dashboardRoundKey) window.closeDashboardRoundDongs();
            else window.closeDashboardSiteRounds();
        });
    }

    (function bindHomeSettingsPanel() {
        const btn = document.getElementById('btnHomeSettings');
        const panel = document.getElementById('homeSettingsPanel');
        if (!btn || !panel) return;
        const setOpen = (open) => {
            panel.hidden = !open;
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            const icon = btn.querySelector('i');
            if (icon) icon.className = open ? 'fa-solid fa-xmark' : 'fa-solid fa-gear';
        };
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            setOpen(!!panel.hidden);
        });
        document.addEventListener('click', (e) => {
            if (panel.hidden) return;
            if (panel.contains(e.target) || btn.contains(e.target)) return;
            setOpen(false);
        });
    })();

    window.selectBuildingAndInspect = async function(bldgOrId) {
        if (!window.state.buildings) window.state.buildings = [];

        let bldg = null;
        if (typeof bldgOrId === 'string') {
            bldg = window.state.buildings.find(b => b.id === bldgOrId || b.name === bldgOrId || (b.name && b.name.includes(bldgOrId)));
        } else if (bldgOrId && typeof bldgOrId === 'object') {
            bldg = bldgOrId;
            if (bldg.id) {
                const fresh = window.state.buildings.find((b) => b && b.id === bldg.id);
                if (fresh) bldg = fresh;
            }
        }

        if (!bldg && window.state.buildings.length > 0) {
            bldg = window.state.buildings[0];
        }

        if (!bldg) return;

        if (isBuildingTrashed(bldg)) {
            window.showToast('휴지통에 있는 건물입니다. 설정 → 휴지통에서 복원한 뒤 열어 주세요.', 'warning', 5000);
            if (typeof window.openBuildingTrashModal === 'function') window.openBuildingTrashModal();
            return;
        }

        // 2026-12-06 회차 보관: 이 기기에서 내린 끝난 회차면 서버에서 전 층을 먼저 받는다.
        // 못 받으면 열지 않는다 — 빈 층에 다시 마킹하는 일을 막는다.
        if (typeof window.isBuildingArchived === 'function' && window.isBuildingArchived(bldg.id)) {
            if (navigator.onLine === false) {
                await window.appAlert('보관된 회차입니다(보고서를 다 낸 회차라 이 기기에서 내려 두었습니다).\n인터넷에 연결한 뒤 다시 열어 주세요 — 열 때 서버에서 받아 옵니다.', { title: '보관된 회차' });
                return;
            }
            window.showLoading('보관된 회차를 서버에서 받는 중…');
            let restored = false;
            try { restored = await window.ensureBuildingUnarchived(bldg); } finally { window.hideLoading(); }
            if (!restored) {
                await window.appAlert('보관된 회차를 서버에서 받지 못했습니다. 인터넷·로그인을 확인하고 다시 열어 주세요.', { title: '보관된 회차' });
                return;
            }
        }
        if (typeof window.noteBuildingOpenedForArchive === 'function') window.noteBuildingOpenedForArchive(bldg.id);

        if (window.state.currentBuildingId && window.state.currentFloor) {
            saveFloorMapStyleSettings(window.state.currentFloor, window.state.currentBuildingId);
        }
        const prevBldgId = window.state.currentBuildingId;
        if (prevBldgId && prevBldgId !== bldg.id) {
            const prevBldg = window.state.buildings.find((item) => item.id === prevBldgId);
            if (prevBldg) saveBuildingLocationMapLegend(prevBldg);
        }

        window.state.currentBuilding = bldg;
        window.state.currentBuildingId = bldg.id;
        applyBuildingLocationMapLegend(bldg);
        if (typeof touchBuildingAccess === 'function') touchBuildingAccess(bldg.id);

        // 홈 복귀 시: 단일은 회차 목록, 여러 동은 동 선택 화면 유지
        try {
            if (typeof ensureBuildingSiteFields === 'function') ensureBuildingSiteFields(bldg);
            const siteName = typeof getBuildingSiteName === 'function' ? getBuildingSiteName(bldg) : (bldg.siteName || bldg.name);
            if (siteName) window.state.dashboardSiteKey = siteName;
            if (typeof isSiteMultiDong === 'function' && isSiteMultiDong(siteName)) {
                const rk = typeof getBuildingSurveyRoundKey === 'function' ? getBuildingSurveyRoundKey(bldg) : null;
                window.state.dashboardRoundKey = rk || window.state.dashboardRoundKey || null;
            } else {
                window.state.dashboardRoundKey = null;
            }
        } catch (_e) { /* ignore */ }

        // Nav 건물명 표시 업데이트
        const cleanName = bldg.name ? bldg.name.replace(/^🏢\s*/, '') : '건축물';
        if (elements.appTitle) elements.appTitle.textContent = cleanName;
        try { window.refreshNavRoundDoneBadges(); } catch (_e) { /* ignore */ }

        applyInspectionSelectsFromBuilding(bldg);
        if (!bldg.latestSurveyRoundKey) {
            const maxDefectRoundKey = getMaxSurveyRoundKeyForBuilding(bldg);
            advanceLatestSurveyRound(bldg, maxDefectRoundKey || `${bldg.inspectionYear || '2026년'}_${bldg.inspectionPeriod || '하반기'}`);
        }

        // home→재진입 레이스: sync merge가 false tombstone을 다시 합치기 전에
        // IDB·서버 meta·클라우드 도면 증거로 tombstone을 먼저 해제한다. (의도 삭제는 IDB·클라우드도 비움)
        let enrichedOnEnter = false;
        try {
            if (typeof enrichFloorsListFromIndexedDb === 'function') {
                enrichedOnEnter = !!(await enrichFloorsListFromIndexedDb(bldg));
            }
            // 서버 floorsList에 있는데 로컬 tombstone만 남은 경우(폰 오프라인 캐시) 즉시 해제
            if (typeof _drawingFloorTombstone.forgetTombstonesClearedByRemoteMeta === 'function') {
                // 세 번째 인자가 bldg 자신이다 — 내 meta 시각은 "남이 다시 올렸다"는
                // 증거가 못 되므로 selfCheck로 명시한다. 이걸 빼면 내가 저장할 때마다
                // metaUpdatedAt이 삭제 시각을 넘어서서, 재진입할 때마다 지운 층이 되살아난다.
                const n = _drawingFloorTombstone.forgetTombstonesClearedByRemoteMeta(
                    bldg, _sessionDeletedDrawingKeys, bldg, { selfCheck: true }
                );
                // bldg 자신 meta만으로는 이미 strip된 floorsList가 증거 없음 → 클라우드 조회
                if (n > 0) {
                    enrichedOnEnter = true;
                    bldg._pendingCloudSync = true;
                }
            }
            const stillTombstoned = (typeof buildingHasDrawingFloorTombstones === 'function')
                ? buildingHasDrawingFloorTombstones(bldg)
                : ((bldg.deletedDrawingFloorCodes || []).length > 0);
            const canCloud = typeof navigator === 'undefined' || navigator.onLine !== false;
            if (stillTombstoned && canCloud && typeof discoverCloudDrawingFloorCodes === 'function') {
                const discovered = await discoverCloudDrawingFloorCodes(bldg);
                if (discovered && discovered.size) {
                    discovered.forEach((fc) => {
                        if (!fc) return;
                        if (isDeletedDrawingFloor(bldg, fc)) forgetDeletedDrawingFloor(bldg, fc);
                    });
                    mergeDiscoveredFloorsIntoBuilding(bldg, discovered);
                    if (!bldg.drawingFloorCodes) bldg.drawingFloorCodes = [];
                    const codeSet = new Set(bldg.drawingFloorCodes);
                    discovered.forEach((c) => { if (c) codeSet.add(c); });
                    bldg.drawingFloorCodes = Array.from(codeSet).filter((c) => !isDeletedDrawingFloor(bldg, c));
                    if (typeof window.getBuildingAvailableFloors === 'function') {
                        bldg.floorsList = window.getBuildingAvailableFloors(bldg);
                    }
                    stripDeletedDrawingFloorsFromBuilding(bldg);
                    enrichedOnEnter = true;
                    if (typeof saveStateToLocalStorage === 'function') saveStateToLocalStorage();
                }
            }
        } catch (e) {
            console.warn('진입 전 층·tombstone 보강 실패:', e);
        }

        // 도면 없는 층(다른 건물에서 새어 들어온 층 포함)은 기본 층으로 고르기 전에 뺀다
        // 2026-12-17 열 층의 도면이 이 기기에 있으면 서버 확인(최대 8초)을 기다리지 않고 바로 띄운다 — 정리는 뒤에서
        const openCode = window.state.currentFloor;
        const cleanFloors = autoRemoveDrawinglessFloors(bldg).catch((e) => { console.warn('도면 없는 층 정리 실패:', e); return []; });
        if (openCode && floorHasDrawingData(bldg, openCode) && !isDeletedDrawingFloor(bldg, openCode)) {
            cleanFloors.then((gone) => {
                if (gone && gone.length && window.state.currentBuildingId === bldg.id) populateFloorSelectDropdown(bldg);
            });
        } else {
            await cleanFloors;
        }

        populateFloorSelectDropdown(bldg);
        warnIfBuildingDataLooksHollow(bldg);

        const availableOnEnter = (typeof window.getBuildingAvailableFloors === 'function')
            ? window.getBuildingAvailableFloors(bldg)
            : (bldg.floorsList || []);
        const targetFloor = (window.state.currentFloor && availableOnEnter.some((f) => f && f.floorCode === window.state.currentFloor))
            ? window.state.currentFloor
            : ((availableOnEnter[0] && availableOnEnter[0].floorCode) || '');
        window.state.currentFloor = targetFloor;
        if (targetFloor) applyFloorMapStyleSettings(targetFloor, bldg.id);

        const canFetchDrawings = typeof navigator === 'undefined' || navigator.onLine !== false;
        const entryBuildingId = bldg.id;
        const prevBuildingIdForEntry = window.state.currentBuildingId;
        const enteringFromHome = window.state.currentTab === 'tab-home';
        const reentrySameBuilding = enteringFromHome && prevBuildingIdForEntry === entryBuildingId;

        // 맵 진입을 동기화보다 먼저 — reconnect 시 전체 업로드·사진 hydrate가 진입을 막지 않게
        if (targetFloor) loadFloorDrawing(targetFloor);
        else if (typeof showFloorDrawingEmptyState === 'function') showFloorDrawingEmptyState('', '이 건축물에 등록된 도면이 없습니다.');
        window.switchTab('tab-map');

        if (canFetchDrawings && window.state.companyId && enteringFromHome) {
            if (reentrySameBuilding) {
                window.showToast('최신 점검 데이터 받는 중…', 'info', 2200);
            }
            if (typeof listenToRealtimeUpdates === 'function') listenToRealtimeUpdates();
        }

        if (canFetchDrawings && typeof pruneStaleIndexedDbInspectionData === 'function') {
            pruneStaleIndexedDbInspectionData().catch(() => {});
        }
        if (canFetchDrawings && typeof window.runRoundArchive === 'function') {
            setTimeout(() => { window.runRoundArchive().catch(() => {}); }, 30 * 1000);
        }

        (async () => {
            try {
                // 진입 전 enrich가 실패했거나 추가 키가 생긴 경우를 대비해 한 번 더
                const enriched = enrichedOnEnter
                    || (typeof enrichFloorsListFromIndexedDb === 'function'
                        ? !!(await enrichFloorsListFromIndexedDb(bldg))
                        : false);
                // 반대로 로컬·클라우드 어디에도 실제 도면이 없는 유령 층은 정리
                const pruned = await pruneGhostFloorEntries(bldg);
                if (enriched || pruned) populateFloorSelectDropdown(bldg);

                // 도면(현재 층)과 사진(현재 층)을 동시에 불러온다 — 예전엔 도면을 다 기다린
                // 뒤에야 사진 로딩을 시작해서(그것도 건물 전체 층을 층마다 순서대로) 사진이
                // 뜨기까지 오래 걸렸다(사용자가 실제로 겪음: 최대 1분 가까이 빈 채로 있다가,
                // 결함을 새로 등록하는 등 다른 이유로 화면이 다시 그려질 때만 나타남). 지금 층
                // 사진만 도면과 나란히 기다리고, 나머지 층 사진은 백그라운드로 미룬다.
                if (typeof hydrateDefectPhotos === 'function') {
                    persistLocalImagesToIndexedDb(window.state.buildings, window.state.defects);
                    Object.entries(window.state.defects || {}).forEach(([key, arr]) => {
                        if (key.startsWith(bldg.id + '_')) return;
                        (arr || []).forEach((d) => {
                            if (d.photos) delete d.photos;
                            if (d.prevRoundPhotos) delete d.prevRoundPhotos;
                        });
                    });
                    // RAM의 인라인 photos만 비운다. _photoCache를 통째로 지우면
                    // IDB 미스 시 같은 사진을 Firestore에서 다시 읽게 된다.
                }
                const photoSubset = {};
                Object.entries(window.state.defects || {}).forEach(([key, arr]) => {
                    if (key.startsWith(bldg.id + '_')) photoSubset[key] = arr;
                });
                const currentFloorPhotoKey = `${bldg.id}_${targetFloor}`;
                const currentFloorPhotoSubset = {};
                const restPhotoSubset = {};
                Object.entries(photoSubset).forEach(([key, arr]) => {
                    if (key === currentFloorPhotoKey) currentFloorPhotoSubset[key] = arr;
                    else restPhotoSubset[key] = arr;
                });

                // 도면 로딩(hydrateSingleBuildingDrawings)은 클라우드 문제(예: Firestore 권한
                // 오류)가 있으면 자체 재시도·타임아웃(최대 35초)까지 기다린 뒤에야 끝난다 —
                // 사진 로딩을 여기 Promise.all로 묶어 "같이 기다리게" 했더니, 도면이 오래
                // 걸리는 상황에서 사진도 덩달아 그만큼 늦게(최대 35초~1분) 나타났다(사용자가
                // 실제로 겪음). 도면과 사진을 서로 기다리지 않는 완전히 독립된 작업으로
                // 분리한다 — 사진이 먼저 끝나면 도면과 무관하게 바로 화면에 반영한다.
                const drawingsPromise = (typeof hydrateSingleBuildingDrawings === 'function')
                    ? hydrateSingleBuildingDrawings(bldg, {
                        localOnly: !canFetchDrawings,
                        priorityFloor: targetFloor,
                        priorityOnly: true,
                        skipHiTiers: true,
                        needPdf: false
                    }).catch((e) => console.warn('현재 층 도면 로드 실패:', e))
                    : Promise.resolve();

                const photosPromise = (async () => {
                    if (typeof hydrateDefectPhotos !== 'function') return;
                    if (Object.keys(currentFloorPhotoSubset).length) {
                        // 현재 층만 클라우드 photos get 허용 — 전 층/전 현장 일괄 get은 하지 않음
                        const allowCloudPhotos = !!canFetchDrawings
                            && !(typeof isFirestoreReadPaused === 'function' && isFirestoreReadPaused());
                        const loaded = await hydrateDefectPhotos(currentFloorPhotoSubset, {
                            buildingId: bldg.id,
                            allowCloudPhotoFetch: allowCloudPhotos
                        });
                        if (window.state.currentBuildingId !== entryBuildingId) return;
                        Object.assign(window.state.defects, loaded);
                    }
                    if (window.state.currentBuildingId !== entryBuildingId) return;
                    if (typeof renderSurveyTable === 'function' && window.state.currentTab === 'tab-survey') renderSurveyTable();
                    if (typeof renderDefectListPanel === 'function') renderDefectListPanel();

                    // 나머지 층: IDB/캐시만 백그라운드 복원(클라우드 get 없음). 층 전환 때 클라우드 보강.
                    if (Object.keys(restPhotoSubset).length) {
                        hydrateDefectPhotos(restPhotoSubset, {
                            buildingId: bldg.id,
                            allowCloudPhotoFetch: false
                        }).then((loaded) => {
                            if (window.state.currentBuildingId !== entryBuildingId) return;
                            Object.assign(window.state.defects, loaded);
                            if (typeof renderSurveyTable === 'function' && window.state.currentTab === 'tab-survey') renderSurveyTable();
                            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
                        }).catch((e) => console.warn('나머지 층 사진 IDB 복원 실패:', e));
                    }
                })().catch((e) => console.warn('현재 층 사진 로드 실패:', e));

                await Promise.all([drawingsPromise, photosPromise]);
                if (window.state.currentBuildingId !== entryBuildingId) return;

                populateFloorSelectDropdown(bldg);
                const curFloor = window.state.currentFloor;
                // 2026-11-17 이미 꼬인 층 자동 정리: 기기에 남은 도면이 서버 도면과 다르면 뒤에서 서버 도면으로 바꾼다(지금 층 먼저)
                if (canFetchDrawings && typeof window.scheduleFloorDrawingIntegrityCheck === 'function') {
                    window.scheduleFloorDrawingIntegrityCheck(bldg, { firstFloor: curFloor });
                }
                const refMismatch = window.state.floorPlanRef
                    && window.state.floorPlanRef.floorCode !== curFloor;
                if (window.state.currentBuildingId === entryBuildingId
                    && curFloor
                    && (!window.state.bgImage || refMismatch)
                    && typeof loadFloorDrawing === 'function') {
                    loadFloorDrawing(curFloor);
                } else if (typeof renderDefectListPanel === 'function') {
                    renderDefectListPanel();
                }
            } catch (e) {
                console.warn('점검 진입 후 도면 동기화 실패:', e);
            }
        })();
    };

    window.getFloorLabelFromCode = function(code, bldg) {
        const building = bldg
            || (window.state && window.state.currentBuilding)
            || window.currentEditingBuilding
            || null;
        const fi = window.BSA && window.BSA.floorIdentity;
        if (fi && typeof fi.lookupFloorLabel === 'function') {
            return fi.lookupFloorLabel(code, building);
        }
        if (!code) return '1F';
        const c = String(code).toUpperCase().trim();
        const serial = c.match(/^EXT_(\d+)$/);
        if (serial) return '외부' + serial[1] + ' (EXT_' + serial[1] + ')';
        const extNum = String(code).trim().match(/^외부\s*(\d+)$/);
        if (extNum) return '외부' + extNum[1] + ' (EXT_' + extNum[1] + ')';
        const dirDef = (window.EXT_DIRECTION_DEFS || []).find(d => d.code === c);
        if (dirDef) return dirDef.label;
        if (c === 'EXT' || String(code).trim() === '외부') return '건축물 외부 (EXT)';
        if (String(code).includes('외부')) return String(code).trim();
        const roofInfo = typeof window.resolveRoofFloorFromText === 'function' ? window.resolveRoofFloorFromText(code) : null;
        if (roofInfo) {
            // 2026-10-16 옥탑1층·PH2처럼 번호가 있으면 번호를 살린 이름(둘 다 「옥탑층 (PH)」로 보이지 않게)
            const ri = roofInfo.code === 'PH' && typeof window.parseRooftopIndex === 'function' ? window.parseRooftopIndex(code) : null;
            if (ri) return String(code).includes('옥탑') ? String(code).trim() : `옥탑${ri}층 (${String(code).trim()})`;
            return roofInfo.label;
        }
        const bMatch = c.match(/^B\s*([0-9]+)\s*F?$/);
        if (bMatch) return `지하 ${bMatch[1]}층 (${c})`;
        const fMatch = c.match(/^([0-9]+)\s*F$/);
        if (fMatch) return `지상 ${fMatch[1]}층 (${c})`;
        return String(code).trim();
    };

    /**
     * 층 표시 이름 바꾸기 — floorCode(내부 키)는 그대로, floorsList 이름만 바꾼다.
     * 도면 삭제 묘비·다시 넣기 로직을 부르지 않는다. 동기화는 floorLabelAt 시각으로 병합.
     */
    window.renameFloorDisplayName = async function(bldgOrId, floorCode, newLabel) {
        const bldg = typeof bldgOrId === 'string'
            ? (window.state.buildings || []).find((b) => b && b.id === bldgOrId)
            : bldgOrId;
        const fr = window.BSA && window.BSA.floorRename;
        if (!bldg || !floorCode || !fr) return false;
        const codes = (window.getBuildingAvailableFloors(bldg) || []).map((f) => f.floorCode);
        const curLabel = window.getFloorLabelFromCode(floorCode, bldg);
        let label = newLabel;
        if (label == null) {
            label = await window.appPrompt(`새 층 이름을 입력하세요.\n(도면·결함·사진 등은 그대로 이 층에 남습니다)`, curLabel, { title: '층 이름 바꾸기' });
            if (label == null) return false;
        }
        const res = fr.rename(bldg, floorCode, label, { codes, lookup: (c, b) => window.getFloorLabelFromCode(c, b) });
        if (!res.ok) { window.showToast(res.reason, 'warning', 4000); return false; }
        if (!res.changed) return false;
        // 이름이 「외부…」로 바뀌었거나 외부가 아니게 되면(코드는 그대로) 자동 순서일 때 외부 자리로 다시 정렬 — 데이터는 그대로
        try {
            const wasExt = window.isExteriorFloorCode(floorCode, curLabel);
            const nowExt = window.isExteriorFloorCode(floorCode, res.label);
            if (wasExt !== nowExt && !bldg.floorsOrderManual && typeof window.sortFloorsLowToHigh === 'function') {
                bldg.floorsList = window.sortFloorsLowToHigh(bldg.floorsList || []);
            }
        } catch (_e) { /* 정렬은 보조 */ }
        // 같은 건물 객체가 여러 곳에 있으면 맞춘다(state.buildings / currentBuilding / currentEditingBuilding)
        [ (window.state.buildings || []).find((b) => b && b.id === bldg.id), window.state.currentBuilding, window.currentEditingBuilding ]
            .forEach((o) => {
                if (!o || o === bldg || o.id !== bldg.id) return;
                o.floorsList = bldg.floorsList;
                o.floorLabelAt = bldg.floorLabelAt;
            });
        bldg._pendingCloudSync = true;
        if (typeof markBuildingMetaDirty === 'function') markBuildingMetaDirty(bldg);
        saveStateToLocalStorage();
        if (typeof syncStateToFirebase === 'function') syncStateToFirebase();
        if (window.state.currentBuildingId === bldg.id) {
            populateFloorSelectDropdown(window.state.currentBuilding || bldg);
            if (typeof drawCanvas === 'function') drawCanvas();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
        }
        window.showToast(`층 이름을 "${res.label}"(으)로 바꿨습니다.`, 'success');
        return true;
    };
    (function wireFloorRenameButton() {
        if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
        const btn = document.getElementById('btnRenameFloor');
        if (!btn || typeof btn.addEventListener !== 'function') return;
        btn.addEventListener('click', () => {
            const b = window.state.currentBuilding;
            const code = window.state.currentFloor;
            if (!b || !code) { window.showToast('층을 먼저 선택해 주세요.', 'warning'); return; }
            window.renameFloorDisplayName(b, code);
        });
    })();

    /**
     * 층 순서(floorsList·drawingFloorCodes·직접 정한 순서 표시·시각)를 같은 id의 다른 건물 객체에도 맞춘다.
     * 수정 창(currentEditingBuilding)이 연 뒤 동기화가 state.buildings를 새 객체로 바꾸면 둘이 갈라진다.
     */
    function copyFloorOrderToLiveBuildings(src) {
        if (!src || !src.id) return;
        const targets = [
            (window.state.buildings || []).find((x) => x && x.id === src.id),
            window.state.currentBuilding,
            window.currentEditingBuilding
        ];
        targets.forEach((o) => {
            if (!o || o === src || o.id !== src.id) return;
            o.floorsList = (src.floorsList || []).map((f) => Object.assign({}, f));
            o.drawingFloorCodes = (src.drawingFloorCodes || []).slice();
            if (src.floorsOrderManual) o.floorsOrderManual = true;
            if (src.floorsOrderUpdatedAt) o.floorsOrderUpdatedAt = src.floorsOrderUpdatedAt;
            if (typeof markBuildingMetaDirty === 'function') markBuildingMetaDirty(o);
        });
    }

    window.getBuildingAvailableFloors = function(bldg, opts) {
        if (!bldg) return [];
        const includeHiddenDrawingless = !!(opts && opts.includeHiddenDrawingless);
        const extras = [];
        const addExtra = (code, label) => {
            if (!code) return;
            extras.push({ floorCode: String(code), floorLabel: label || '' });
        };

        (bldg.drawingFloorCodes || []).forEach((c) => addExtra(c));
        Object.keys(bldg.floorDrawings || {}).forEach((c) => addExtra(c));
        Object.keys(bldg.floorDrawingPdfs || {}).forEach((c) => addExtra(c));
        Object.keys(bldg.floorDrawingSources || {}).forEach((c) => addExtra(c));
        Object.keys(bldg.floorDrawingTiers || {}).forEach((c) => addExtra(c));

        if (bldg.id) {
            const prefix = `${bldg.id}_`;
            const addFromPersistedKey = (key) => {
                if (!key || !String(key).startsWith(prefix)) return;
                const rest = String(key).slice(prefix.length);
                if (!rest) return;
                const tierSuffix = rest.match(/^(.*)_(4000|8000|16000)$/);
                addExtra(tierSuffix ? tierSuffix[1] : rest);
            };
            if (_idbPersistedDrawingKeys) _idbPersistedDrawingKeys.forEach(addFromPersistedKey);
            if (_idbPersistedPdfKeys) _idbPersistedPdfKeys.forEach(addFromPersistedKey);
            if (_idbPersistedSourceKeys) _idbPersistedSourceKeys.forEach(addFromPersistedKey);
            if (_idbPersistedTierKeys) _idbPersistedTierKeys.forEach(addFromPersistedKey);
        }

        const fi = window.BSA && window.BSA.floorIdentity;
        let list;
        if (fi && typeof fi.assembleFloors === 'function') {
            list = fi.assembleFloors(bldg.floorsList || [], extras);
        } else {
            const floorMap = {};
            const addFloor = (code, label) => {
                if (!code) return;
                const c = String(code);
                if (!floorMap[c]) floorMap[c] = label || window.getFloorLabelFromCode(c);
            };
            (bldg.floorsList || []).forEach((f) => {
                if (f && f.floorCode) addFloor(f.floorCode, f.floorLabel);
            });
            extras.forEach((f) => addFloor(f.floorCode, f.floorLabel));
            list = Object.entries(floorMap).map(([code, label]) => ({ floorCode: code, floorLabel: label }));
        }

        return list.filter((f) => {
            if (!f || !f.floorCode || isDeletedDrawingFloor(bldg, f.floorCode)) return false;
            // 이 기기에서 자동으로 뺀 도면 없는 층은 서버 목록에서 다시 들어와도 거른다 — 도면이 생기면 다시 보인다
            if (!includeHiddenDrawingless && bldg.id
                && isDrawinglessFloorHiddenOnThisDevice(bldg.id, f.floorCode)
                && !floorHasDrawingData(bldg, f.floorCode)) {
                const mk = countFloorMarkings(bldg.id, f.floorCode);
                if (!mk.defects && !mk.ndt) return false;
            }
            return true;
        });
    };

    /** 도면 저장/메모리 해제 전에 층 코드를 meta에 고정 — 점검층 드롭다운이 비지 않게 */
    function syncBuildingDrawingFloorCodes(bldg) {
        if (!bldg || !bldg.id) return;
        const codes = collectKnownFloorCodesForBuilding(bldg);
        // floorsList에 이미 있는 코드도 포함
        (bldg.floorsList || []).forEach((f) => { if (f && f.floorCode) codes.add(f.floorCode); });
        (bldg.drawingFloorCodes || []).forEach((c) => { if (c) codes.add(c); });
        const orderedCodes = (bldg.floorsList || [])
            .map((f) => f && f.floorCode)
            .filter((c) => c && codes.has(c) && !isDeletedDrawingFloor(bldg, c));
        const extraCodes = Array.from(codes).filter((c) => c && !orderedCodes.includes(c) && !isDeletedDrawingFloor(bldg, c));
        bldg.drawingFloorCodes = orderedCodes.concat(extraCodes);
        mergeDiscoveredFloorsIntoBuilding(bldg, new Set(bldg.drawingFloorCodes));
        stripDeletedDrawingFloorsFromBuilding(bldg);
        // floorsList를 최신 집합으로 정렬 유지
        if (typeof window.getBuildingAvailableFloors === 'function') {
            bldg.floorsList = window.getBuildingAvailableFloors(bldg);
        }
        stripDeletedDrawingFloorsFromBuilding(bldg);
    }

    /** IDB에 남아 있는 이 건물 도면 키로 층 목록 보강 (새로고침 후 복구) */
    async function enrichFloorsListFromIndexedDb(bldg) {
        if (!bldg || !bldg.id || typeof idbGetAllKeys !== 'function') return false;
        const prefix = `${bldg.id}_`;
        const found = new Set();
        let healedTombstones = 0;
        const takeKeys = (keys) => {
            (keys || []).forEach((key) => {
                if (!key || !String(key).startsWith(prefix)) return;
                const rest = String(key).slice(prefix.length);
                if (!rest) return;
                const tierSuffix = rest.match(/^(.*)_(4000|8000|16000)$/);
                const fc = tierSuffix ? tierSuffix[1] : rest;
                if (!fc) return;
                // IDB에 도면이 남아 있으면 오탐 tombstone — 의도 삭제는 IDB도 지운다
                if (isDeletedDrawingFloor(bldg, fc)) {
                    forgetDeletedDrawingFloor(bldg, fc);
                    healedTombstones += 1;
                }
                found.add(fc);
            });
        };
        try {
            const [drawKeys, pdfKeys, srcKeys, tierKeys] = await Promise.all([
                idbGetAllKeys('floorDrawings'),
                idbGetAllKeys('floorDrawingPdfs'),
                idbGetAllKeys('floorDrawingSources'),
                idbGetAllKeys('floorDrawingTiers')
            ]);
            takeKeys(drawKeys);
            takeKeys(pdfKeys);
            takeKeys(srcKeys);
            takeKeys(tierKeys);
        } catch (e) {
            console.warn('IDB 층 목록 보강 실패:', bldg.id, e);
            return false;
        }
        if (found.size === 0) return false;
        const before = (bldg.floorsList || []).length;
        mergeDiscoveredFloorsIntoBuilding(bldg, found);
        if (!bldg.drawingFloorCodes) bldg.drawingFloorCodes = [];
        const codeSet = new Set(bldg.drawingFloorCodes);
        found.forEach((c) => codeSet.add(c));
        bldg.drawingFloorCodes = Array.from(codeSet).filter((c) => !isDeletedDrawingFloor(bldg, c));
        bldg.floorsList = window.getBuildingAvailableFloors(bldg);
        stripDeletedDrawingFloorsFromBuilding(bldg);
        if (healedTombstones > 0) {
            console.info('[tombstone] IDB 도면 증거로 false tombstone 해제:', bldg.id, healedTombstones);
            bldg._pendingCloudSync = true;
            if (typeof saveStateToLocalStorage === 'function') saveStateToLocalStorage();
        }
        return (bldg.floorsList || []).length > before || healedTombstones > 0;
    }

    /** 예전 삭제 버그 등으로 floorsList/drawingFloorCodes에만 남고 실제 도면은
     * 로컬(RAM·IDB)에도 클라우드에도 전혀 없는 "유령 층"을 목록에서 제거한다.
     * (점검층 드롭다운·도면 추가/교체 목록 둘 다 이 floorsList를 기준으로 그려짐) */
    async function pruneGhostFloorEntries(bldg) {
        if (!bldg || !bldg.id) return false;
        const beforeList = (bldg.floorsList || []).length;
        stripDeletedDrawingFloorsFromBuilding(bldg);
        const tombstoneRemoved = (bldg.floorsList || []).length !== beforeList;

        const candidates = new Set();
        (bldg.floorsList || []).forEach((f) => { if (f && f.floorCode) candidates.add(f.floorCode); });
        (bldg.drawingFloorCodes || []).forEach((c) => { if (c) candidates.add(c); });
        if (candidates.size === 0) return tombstoneRemoved;

        const hasRamTrace = (fc) =>
            !!((bldg.floorDrawings && bldg.floorDrawings[fc]) ||
               (bldg.floorDrawingPdfs && bldg.floorDrawingPdfs[fc]) ||
               (bldg.floorDrawingTiers && bldg.floorDrawingTiers[fc]) ||
               (bldg.floorDrawingSources && bldg.floorDrawingSources[fc]));

        // 방금 저장·업로드 중인 층은 RAM을 비운 직후에도 유령으로 보지 않는다.
        const hasSessionAssetTrace = (fc) => {
            if (!fc || !bldg.id) return false;
            const key = `${bldg.id}_${fc}`;
            if (_idbPersistedDrawingKeys && _idbPersistedDrawingKeys.has(key)) return true;
            if (_idbPendingDrawingKeys && _idbPendingDrawingKeys.has(key)) return true;
            if (_idbPersistedPdfKeys && _idbPersistedPdfKeys.has(key)) return true;
            if (_idbPendingPdfKeys && _idbPendingPdfKeys.has(key)) return true;
            if (_idbPersistedSourceKeys && _idbPersistedSourceKeys.has(key)) return true;
            if (_idbPendingSourceKeys && _idbPendingSourceKeys.has(key)) return true;
            if (window._cloudSyncedDrawingKeys && window._cloudSyncedDrawingKeys.has(key)) return true;
            if (window._cloudSyncedPdfKeys && window._cloudSyncedPdfKeys.has(key)) return true;
            const dims = window.FLOOR_DRAWING_TIER_DIMS || [4000, 8000, 16000];
            for (let i = 0; i < dims.length; i++) {
                const tierKey = (typeof floorDrawingTierIdbKey === 'function')
                    ? floorDrawingTierIdbKey(bldg.id, fc, dims[i])
                    : `${key}_${dims[i]}`;
                if (_idbPersistedTierKeys && _idbPersistedTierKeys.has(tierKey)) return true;
                if (_idbPendingTierKeys && _idbPendingTierKeys.has(tierKey)) return true;
                if (window._cloudSyncedTierKeys && window._cloudSyncedTierKeys.has(`${key}_${dims[i]}`)) return true;
            }
            return false;
        };

        const suspects = Array.from(candidates).filter((fc) => !hasRamTrace(fc) && !hasSessionAssetTrace(fc));
        if (suspects.length === 0) return tombstoneRemoved;

        let idbFound;
        try {
            const prefix = `${bldg.id}_`;
            idbFound = new Set();
            const takeKeys = (keys) => {
                (keys || []).forEach((key) => {
                    if (!key || !String(key).startsWith(prefix)) return;
                    const rest = String(key).slice(prefix.length);
                    if (!rest) return;
                    const tierSuffix = rest.match(/^(.*)_(4000|8000|16000)$/);
                    idbFound.add(tierSuffix ? tierSuffix[1] : rest);
                });
            };
            const [drawKeys, pdfKeys, srcKeys, tierKeys] = await Promise.all([
                idbGetAllKeys('floorDrawings'),
                idbGetAllKeys('floorDrawingPdfs'),
                idbGetAllKeys('floorDrawingSources'),
                idbGetAllKeys('floorDrawingTiers')
            ]);
            [drawKeys, pdfKeys, srcKeys, tierKeys].forEach(takeKeys);
        } catch (e) {
            return tombstoneRemoved; // IDB 조회 실패 시 안전하게 유령만 추가로 지우지 않음
        }

        const stillSuspect = suspects.filter((fc) => !idbFound.has(fc) && !hasSessionAssetTrace(fc));
        if (stillSuspect.length === 0) return tombstoneRemoved;

        // 오프라인이거나 클라우드 조회가 안 되면, 아직 이 기기에 안 내려받았을 뿐일 수 있으니 보류
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return tombstoneRemoved;

        const registeredCodes = new Set(
            (bldg.drawingFloorCodes || []).map((c) => String(c || '').trim()).filter(Boolean)
        );
        const ghosts = stillSuspect.filter((fc) => {
            if (isDeletedDrawingFloor(bldg, fc)) return true;
            if (registeredCodes.has(String(fc))) return false;
            if (hasSessionAssetTrace(fc)) return false;
            return true;
        });
        if (ghosts.length === 0) return tombstoneRemoved;

        bldg.floorsList = (bldg.floorsList || []).filter((f) => !ghosts.includes(f.floorCode));
        if (Array.isArray(bldg.drawingFloorCodes)) {
            bldg.drawingFloorCodes = bldg.drawingFloorCodes.filter((c) => !ghosts.includes(c));
        }
        stripDeletedDrawingFloorsFromBuilding(bldg);
        console.info('유령 층 정리:', bldg.id, ghosts);
        return true;
    }

    function populateFloorSelectDropdown(bldg) {
        if (!elements.floorSelect) return;
        
        let availableFloors = window.getBuildingAvailableFloors(bldg);
        let recoveredFromCodes = false;

        // available이 비어도 drawingFloorCodes에 등록된 층이 있으면 복구 (유령정리 레이스 대비)
        if ((!availableFloors || availableFloors.length === 0) && bldg && Array.isArray(bldg.drawingFloorCodes) && bldg.drawingFloorCodes.length) {
            recoveredFromCodes = true;
            const fi = window.BSA && window.BSA.floorIdentity;
            availableFloors = bldg.drawingFloorCodes
                .filter((c) => c && !isDeletedDrawingFloor(bldg, c))
                .map((c) => ({
                    floorCode: c,
                    floorLabel: (fi && typeof fi.labelFromCode === 'function')
                        ? fi.labelFromCode(c)
                        : (window.getFloorLabelFromCode ? window.getFloorLabelFromCode(c) : c)
                }));
        }
        
        if (bldg && availableFloors && availableFloors.length > 0) {
            // 복구 경로로 만든 목록은 사용자가 정한 순서가 아니므로,
            // 기존 floorsList가 살아 있으면 덮어쓰지 않는다
            if (!recoveredFromCodes || !(bldg.floorsList && bldg.floorsList.length)) {
                bldg.floorsList = availableFloors;
            }
        }

        if (availableFloors && availableFloors.length > 0) {
            elements.floorSelect.innerHTML = availableFloors.map(f =>
                `<option value="${escapeHtml(f.floorCode)}">${escapeHtml(f.floorLabel)}</option>`
            ).join('');

            const hasCurrent = availableFloors.some(f => f.floorCode === window.state.currentFloor);
            if (!hasCurrent) {
                window.state.currentFloor = availableFloors[0].floorCode;
            }
            elements.floorSelect.value = window.state.currentFloor;
        } else {
            elements.floorSelect.innerHTML = `<option value="">등록된 도면 층 없음</option>`;
            window.state.currentFloor = '';
        }
    }

    // --- 7. BUILDING REGISTRATION MODAL HANDLERS ---

    function initAddBuildingScrollHost() {
        const overlay = elements.addBuildingModal;
        const host = document.getElementById('addBuildingScrollHost');
        if (!overlay || !host || overlay._bsaAddBuildingScrollBound) return;
        overlay._bsaAddBuildingScrollBound = true;

        const syncAddBuildingScrollHint = () => {
            if (!overlay.classList.contains('open')) return;
            const maxScroll = host.scrollHeight - host.clientHeight;
            host.classList.toggle('has-scroll', maxScroll > 4);
            host.classList.toggle('at-scroll-end', maxScroll <= 4 || host.scrollTop >= maxScroll - 4);
        };

        host.addEventListener('scroll', syncAddBuildingScrollHint, { passive: true });
        window.addEventListener('resize', syncAddBuildingScrollHint, { passive: true });
        overlay._bsaSyncAddBuildingScrollHint = syncAddBuildingScrollHint;
    }

    window.openAddBuildingModalFunc = function() {
        if (elements.addBuildingModal) {
            window._addBuildingMode = 'new';
            setAddBuildingMode('new');

            const siteInput = document.getElementById('inputBuildingSiteName');
            const dongInput = document.getElementById('inputBuildingDong');
            const nameInput = document.getElementById('inputBuildingName');
            if (siteInput) siteInput.value = window.state.dashboardSiteKey || '';
            if (dongInput) dongInput.value = '';
            if (nameInput) nameInput.value = '';
            resetAddBuildingDongRows();
            const inheritMulti = window.state.dashboardSiteKey
                ? isSiteMultiDong(window.state.dashboardSiteKey)
                : false;
            setSiteLayoutRadio('addBuildingSiteLayout', inheritMulti);
            syncAddBuildingDongFieldVisibility();
            const addrInput = document.getElementById('inputBuildingAddress');
            if (addrInput) addrInput.value = '';
            const inspectorInput = document.getElementById('inputBuildingInspector');
            if (inspectorInput) inspectorInput.value = window.state.userName || '';
            const contactInput = document.getElementById('inputBuildingContactPhone');
            if (contactInput) contactInput.value = '';
            const floorsInput = document.getElementById('inputBuildingFloors');
            if (floorsInput) floorsInput.value = '';
            const structureInput = document.getElementById('inputBuildingStructureType');
            if (structureInput) structureInput.value = '';
            const facilityInput = document.getElementById('inputBuildingFacilityGrade');
            if (facilityInput) facilityInput.value = '';
            const completionInput = document.getElementById('inputBuildingCompletionDate');
            if (completionInput) completionInput.value = '';
            const notesInput = document.getElementById('inputBuildingNotes');
            if (notesInput) notesInput.value = '';
            const dateInput = document.getElementById('inputBuildingDate');
            if (dateInput) dateInput.value = bsaKoreaDateStr();
            const typeInput = document.getElementById('inputBuildingInspectionType');
            if (typeInput) typeInput.value = '정밀안전점검';
            const yearInput = document.getElementById('inputBuildingInspectionYear');
            if (yearInput) yearInput.value = '2026년';
            const periodInput = document.getElementById('inputBuildingInspectionPeriod');
            if (periodInput) periodInput.value = '하반기';
            // 회차 화면에서 현장 추가가 아니라, 현장 목록에서 열릴 때 회차 기본값
            if (window.state.dashboardRoundKey) {
                const parts = String(window.state.dashboardRoundKey).split('_');
                if (yearInput && parts[0]) yearInput.value = parts[0];
                if (periodInput && parts.length > 1) periodInput.value = parts.slice(1).join('_');
            }

            const preview = document.getElementById('drawingSortPreview');
            if (preview) preview.innerHTML = '';
            window.selectedUploadedDrawings = [];
            window.drawingPreviewManualOrder = false;

            populateAddBuildingImportSources();
            setImportSourcePickerValue('selectImportSourceBuilding', '', { silent: true });
            updateImportSourceSummary(null);

            elements.addBuildingModal.style.display = 'flex';
            elements.addBuildingModal.classList.add('open');
            document.body.classList.add('add-building-modal-open');
            initAddBuildingScrollHost();
            const addScrollHost = document.getElementById('addBuildingScrollHost');
            if (addScrollHost) addScrollHost.scrollTop = 0;
            if (elements.addBuildingModal?._bsaSyncAddBuildingScrollHint) {
                requestAnimationFrame(() => elements.addBuildingModal._bsaSyncAddBuildingScrollHint());
            }
            if (window.BSA && window.BSA.resetMobileKeyboard) window.BSA.resetMobileKeyboard();
            // 터치(모바일/태블릿): 자동 포커스로 키보드가 뜨면 기본정보가 가려지므로 PC만 포커스
            const isTouchUi = (navigator.maxTouchPoints > 0) || ('ontouchstart' in window);
            const focusEl = siteInput || nameInput;
            if (focusEl && !isTouchUi) setTimeout(() => focusEl.focus(), 80);
        }
    };

    window.closeAddBuildingModalFunc = function() {
        if (elements.addBuildingModal) {
            elements.addBuildingModal.style.display = 'none';
            elements.addBuildingModal.classList.remove('open');
        }
        document.body.classList.remove('add-building-modal-open');
        if (window.BSA && window.BSA.resetMobileKeyboard) window.BSA.resetMobileKeyboard();
    };

    function setAddBuildingMode(mode) {
        window._addBuildingMode = mode === 'import' ? 'import' : 'new';
        const isImport = window._addBuildingMode === 'import';
        const panel = document.getElementById('addBuildingImportPanel');
        if (panel) panel.hidden = !isImport;
        document.getElementById('btnAddModeNew')?.classList.toggle('active', !isImport);
        document.getElementById('btnAddModeImport')?.classList.toggle('active', isImport);
        document.getElementById('btnAddModeNew')?.setAttribute('aria-selected', !isImport ? 'true' : 'false');
        document.getElementById('btnAddModeImport')?.setAttribute('aria-selected', isImport ? 'true' : 'false');
        const basicDetails = document.getElementById('addBuildingBasicDetails');
        const inspectionDetails = document.getElementById('addBuildingInspectionDetails');
        if (isImport) {
            if (basicDetails) basicDetails.hidden = true;
            if (inspectionDetails) inspectionDetails.hidden = true;
            populateAddBuildingImportSources();
            setTimeout(() => document.getElementById('inputImportSourceBuildingSearch')?.focus(), 80);
        } else {
            if (basicDetails) basicDetails.hidden = false;
            if (inspectionDetails) inspectionDetails.hidden = false;
        }
    }

    function formatImportSourceBuildingLabel(b) {
        const meta = [b.inspectionYear, b.inspectionPeriod, b.inspectionType].filter(Boolean).join(' · ');
        return `${(b.name || '').replace(/^🏢\s*/, '')}${meta ? ` (${meta})` : ''}`;
    }

    function getImportSourceBuildingSearchText(b) {
        return [
            (b.name || '').replace(/^🏢\s*/, ''),
            b.address,
            b.inspectionYear,
            b.inspectionPeriod,
            b.inspectionType,
            b.notes
        ].filter(Boolean).join(' ').toLowerCase();
    }

    const _importSourcePickerCache = {};

    function getImportSourcePickerEls(hiddenId) {
        const hidden = document.getElementById(hiddenId);
        const wrap = hidden?.closest('.import-source-picker');
        if (!hidden || !wrap) return null;
        return {
            hidden,
            wrap,
            input: wrap.querySelector('.import-source-picker-input'),
            list: wrap.querySelector('.import-source-picker-list')
        };
    }

    function filterImportSourcePickerEntries(entries, query) {
        const q = String(query || '').trim().toLowerCase();
        if (!q) return entries;
        const tokens = q.split(/\s+/).filter(Boolean);
        return entries.filter(e => tokens.every(t => e.searchText.includes(t)));
    }

    function renderImportSourcePickerList(hiddenId, query) {
        const els = getImportSourcePickerEls(hiddenId);
        if (!els?.list) return;
        const cache = _importSourcePickerCache[hiddenId] || { entries: [] };
        const filtered = filterImportSourcePickerEntries(cache.entries, query);
        if (!filtered.length) {
            els.list.innerHTML = `<li class="import-source-picker-empty">${query.trim() ? '검색 결과 없음' : '가져올 점검이 없습니다'}</li>`;
            els.list.hidden = false;
            return;
        }
        els.list.innerHTML = filtered.map(e => (
            `<li><button type="button" class="import-source-picker-item" role="option" data-id="${escapeHtml(e.id)}">` +
            `<strong>${escapeHtml(e.label)}</strong>` +
            `<small>${escapeHtml(e.sub)}</small>` +
            `</button></li>`
        )).join('');
        els.list.hidden = false;
    }

    function closeImportSourcePickerList(hiddenId) {
        const els = getImportSourcePickerEls(hiddenId);
        if (els?.list) els.list.hidden = true;
    }

    function setImportSourcePickerValue(hiddenId, buildingId, options = {}) {
        const els = getImportSourcePickerEls(hiddenId);
        if (!els) return;
        const { silent = false } = options;
        const bldg = buildingId
            ? (window.state.buildings || []).find(b => b.id === buildingId)
            : null;
        els.hidden.value = bldg ? bldg.id : '';
        if (els.input) {
            els.input.value = bldg ? formatImportSourceBuildingLabel(bldg) : '';
        }
        closeImportSourcePickerList(hiddenId);
        if (!silent) {
            els.hidden.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    function refreshImportSourcePickerEntries(hiddenId, excludeId) {
        const entries = (window.state.buildings || [])
            .filter(b => b.id !== excludeId)
            .map(b => ({
                id: b.id,
                label: formatImportSourceBuildingLabel(b),
                sub: b.address || '주소 미등록',
                searchText: getImportSourceBuildingSearchText(b)
            }));
        _importSourcePickerCache[hiddenId] = { entries, excludeId };
        const els = getImportSourcePickerEls(hiddenId);
        if (els?.hidden?.value && els.hidden.value === excludeId) {
            setImportSourcePickerValue(hiddenId, '', { silent: true });
        }
    }

    function initImportSourceSearchPicker(hiddenId) {
        const els = getImportSourcePickerEls(hiddenId);
        if (!els?.input || els.input.dataset.pickerInit) return;
        els.input.dataset.pickerInit = '1';

        const pickById = (id) => setImportSourcePickerValue(hiddenId, id);

        els.input.addEventListener('focus', () => {
            renderImportSourcePickerList(hiddenId, els.input.value);
        });

        els.input.addEventListener('input', () => {
            const typed = els.input.value;
            if (els.hidden.value) {
                const selected = (window.state.buildings || []).find(b => b.id === els.hidden.value);
                const selectedLabel = selected ? formatImportSourceBuildingLabel(selected) : '';
                if (typed !== selectedLabel) {
                    els.hidden.value = '';
                }
            }
            renderImportSourcePickerList(hiddenId, typed);
        });

        els.input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                closeImportSourcePickerList(hiddenId);
                els.input.blur();
                return;
            }
            if (e.key === 'Enter') {
                e.preventDefault();
                const first = els.list?.querySelector('.import-source-picker-item[data-id]');
                if (first) pickById(first.getAttribute('data-id'));
            }
        });

        els.list?.addEventListener('mousedown', (e) => {
            const btn = e.target.closest('.import-source-picker-item[data-id]');
            if (!btn) return;
            e.preventDefault();
            pickById(btn.getAttribute('data-id'));
        });

        els.input.addEventListener('blur', () => {
            setTimeout(() => closeImportSourcePickerList(hiddenId), 140);
        });
    }

    function populateImportSourceSelect(selectId, excludeId) {
        initImportSourceSearchPicker(selectId);
        refreshImportSourcePickerEntries(selectId, excludeId);
    }

    function initAllImportSourceSearchPickers() {
        initImportSourceSearchPicker('selectImportSourceBuilding');
        initImportSourceSearchPicker('selectEditImportSource');
    }

    function populateAddBuildingImportSources() {
        populateImportSourceSelect('selectImportSourceBuilding');
    }

    function populateEditBuildingImportSources(excludeId) {
        populateImportSourceSelect('selectEditImportSource', excludeId);
    }

    function getAddBuildingImportOptions() {
        return {
            basicInfo: !!document.getElementById('chkImportBasicInfo')?.checked,
            floorsDrawings: !!document.getElementById('chkImportFloorsDrawings')?.checked,
            defects: !!document.getElementById('chkImportDefects')?.checked,
            ndt: !!document.getElementById('chkImportNdt')?.checked,
            mapStyles: !!document.getElementById('chkImportMapStyles')?.checked,
            defectRoundMode: getImportDefectRoundMode('importDefectRoundMode'),
            merge: false
        };
    }

    function getEditBuildingImportOptions() {
        const floorsDrawings = !!document.getElementById('chkEditImportFloorsDrawings')?.checked;
        const defects = !!document.getElementById('chkEditImportDefects')?.checked;
        const ndt = !!document.getElementById('chkEditImportNdt')?.checked;
        const mapStyles = !!document.getElementById('chkEditImportMapStyles')?.checked;
        return {
            basicInfo: false,
            floorsDrawings,
            defects,
            ndt,
            mapStyles,
            defectRoundMode: getImportDefectRoundMode('editImportDefectRoundMode'),
            merge: true,
            // 수정 화면에서 도면만 가져올 때는 같은 층의 기존 도면도 덮어쓴다
            overwriteDrawings: floorsDrawings && !defects && !ndt && !mapStyles
        };
    }

    function applyImportPresetDrawingsOnly(prefix) {
        const isEdit = prefix === 'edit';
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.checked = val; };
        if (isEdit) {
            set('chkEditImportFloorsDrawings', true);
            set('chkEditImportDefects', false);
            set('chkEditImportNdt', false);
            set('chkEditImportMapStyles', false);
        } else {
            set('chkImportBasicInfo', false);
            set('chkImportFloorsDrawings', true);
            set('chkImportDefects', false);
            set('chkImportNdt', false);
            set('chkImportMapStyles', false);
        }
    }

    function updateImportSourceSummary(sourceBldg, optsOverride) {
        const box = document.getElementById('importSourceSummary');
        const opts = optsOverride || getAddBuildingImportOptions();
        updateImportPreviewPanels(sourceBldg, sourceBldg ? opts : null, 'importPreviewDetail', 'importDefectRoundRow');
        if (!box) return;
        if (!sourceBldg) {
            box.hidden = true;
            box.innerHTML = '';
            return;
        }
        const floorCount = countImportSourceFloorCodes(sourceBldg);
        const defectCount = countBuildingDefects(sourceBldg);
        const ndtCount = countBuildingNdtFloors(sourceBldg);
        box.hidden = false;
        box.innerHTML =
            `<strong>${escapeHtml((sourceBldg.name || '').replace(/^🏢\s*/, ''))}</strong> · ` +
            `${escapeHtml(sourceBldg.address || '주소 미등록')}<br>` +
            `원본: 층 ${floorCount} · 결함 ${defectCount} · NDT ${ndtCount}`;
    }

    function updateEditImportPreview(sourceBldg) {
        const opts = sourceBldg ? getEditBuildingImportOptions() : null;
        updateImportPreviewPanels(sourceBldg, opts, 'editImportPreviewDetail', 'editImportDefectRoundRow');
    }

    function applyImportSourceToForm(sourceId) {
        const bldg = (window.state.buildings || []).find(b => b.id === sourceId);
        updateImportSourceSummary(bldg || null);
        if (!bldg) return;
        const opts = getAddBuildingImportOptions();
        if (!opts.basicInfo) return;

        const setVal = (id, val) => {
            const el = document.getElementById(id);
            if (el && val != null) el.value = val;
        };
        setVal('inputBuildingSiteName', getBuildingSiteName(bldg));
        setVal('inputBuildingDong', getBuildingDongLabel(bldg));
        setVal('inputBuildingName', composeBuildingDisplayName(getBuildingSiteName(bldg), getBuildingDongLabel(bldg)));
        setVal('inputBuildingAddress', bldg.address || '');
        setVal('inputBuildingInspector', bldg.inspector || window.state.userName || '');
        setVal('inputBuildingContactPhone', bldg.contactPhone || '');
        setVal('inputBuildingFloors', bldg.floors || '');
        setVal('inputBuildingStructureType', bldg.structureType || '');
        setVal('inputBuildingFacilityGrade', bldg.facilityGrade || '');
        setVal('inputBuildingCompletionDate', bldg.completionDate || '');
        setVal('inputBuildingNotes', bldg.notes || '');
        setVal('inputBuildingInspectionType', bldg.inspectionType || '정밀안전점검');
        setVal('inputBuildingInspectionYear', bldg.inspectionYear || '2026년');
        setVal('inputBuildingInspectionPeriod', bldg.inspectionPeriod || '하반기');
    }

    async function loadPhotoBlobForClone(pid) {
        if (!pid) return null;
        if (window._photoCache && window._photoCache[pid]) {
            maybeScheduleMigrateFromLocal(pid, window._photoCache[pid]);
            return window._photoCache[pid];
        }
        const fromIdb = await idbGet('photos', pid);
        if (fromIdb) {
            if (!window._photoCache) window._photoCache = {};
            window._photoCache[pid] = fromIdb;
            maybeScheduleMigrateFromLocal(pid, fromIdb);
            return fromIdb;
        }
        if (db && window.state.companyId) {
            try {
                const snap = await fetchPhotosDocIfAllowed(pid);
                if (!snap) return null;
                let url = await photoUrlFromCloudSnap(snap, pid);
                // 2026-12-03 주소만 받았으면 한 번 더 그림으로 받아 본다(직접 내려받기 포함).
                // 끝내 주소뿐이면 그대로 두되, 올릴 때 「다른 사진 주소」로 알아보고 새 위치로 복사해 올린다(ensurePhotoPersistedToStorage).
                if (url && String(url).indexOf('data:') !== 0) {
                    const SA = window.BSA && window.BSA.storageAssets;
                    try {
                        const parsed = SA && typeof SA.assetUrlToUploadBlob === 'function' ? await SA.assetUrlToUploadBlob(url) : null;
                        const dataUrl = parsed && parsed.blob && typeof SA.blobToDataUrl === 'function' ? await SA.blobToDataUrl(parsed.blob) : null;
                        if (typeof dataUrl === 'string' && dataUrl.indexOf('data:') === 0 && dataUrl.length > 32) url = dataUrl;
                    } catch (e) {
                        console.warn('[다음 회차] 원본 사진을 그림으로 못 받음 — 올릴 때 복사합니다:', pid, e);
                    }
                }
                if (url) {
                    if (!window._photoCache) window._photoCache = {};
                    window._photoCache[pid] = url;
                    idbSetPhotoPreferDataUrl(pid, url);
                }
                return url;
            } catch (_e) {
                return null;
            }
        }
        return null;
    }

    async function cloneDefectPhotosForNewId(defect, newDefectId, onPhotoProgress) {
        const cloned = {};
        const curPhotos = (defect.photos && defect.photos.length)
            ? defect.photos.slice()
            : await Promise.all((defect.photoIds || []).map(loadPhotoBlobForClone));
        const prevPhotos = (defect.prevRoundPhotos && defect.prevRoundPhotos.length)
            ? defect.prevRoundPhotos.slice()
            : await Promise.all((defect.prevRoundPhotoIds || []).map(loadPhotoBlobForClone));

        const validCur = curPhotos.filter(Boolean);
        const validPrev = prevPhotos.filter(Boolean);
        const totalPhotos = validCur.length + validPrev.length;
        let photoIdx = 0;

        if (validCur.length > 0) {
            cloned.photos = validCur;
            cloned.photoIds = assignDefectPhotoIds(newDefectId, validCur, null);
            validCur.forEach((url, i) => {
                photoIdx++;
                onPhotoProgress?.(photoIdx, totalPhotos);
                const pid = cloned.photoIds[i];
                if (!window._photoCache) window._photoCache = {};
                window._photoCache[pid] = url;
                idbSetPhotoPreferDataUrl(pid, url);
            });
        }
        if (validPrev.length > 0) {
            cloned.prevRoundPhotos = validPrev;
            cloned.prevRoundPhotoIds = assignDefectPhotoIds(newDefectId, validPrev, null, 'prev');
            validPrev.forEach((url, i) => {
                photoIdx++;
                onPhotoProgress?.(photoIdx, totalPhotos);
                const pid = cloned.prevRoundPhotoIds[i];
                if (!window._photoCache) window._photoCache = {};
                window._photoCache[pid] = url;
                idbSetPhotoPreferDataUrl(pid, url);
            });
        }
        return cloned;
    }

    function countImportSourceFloorCodes(bldg) {
        if (!bldg) return 0;
        const codes = collectKnownFloorCodesForBuilding(bldg);
        if (codes.size > 0) return codes.size;
        return (bldg.floorsList && bldg.floorsList.length) || 0;
    }

    /** 다른 점검 가져오기: 원본 층 도면을 IDB·클라우드·현장 보관함에서 먼저 채운다. */
    async function ensureSourceFloorDrawingHydratedForClone(sourceBldg, floorCode) {
        if (!sourceBldg?.id || !floorCode) return;
        await hydrateFloorDrawingFromCloud(sourceBldg, floorCode, { localOnly: true });
        if (!floorHasDrawingData(sourceBldg, floorCode) && !sourceBldg.floorDrawingPdfs?.[floorCode]) {
            await hydrateFloorDrawingFromCloud(sourceBldg, floorCode, {});
        }
        if (!sourceBldg.floorDrawingPdfs?.[floorCode] && typeof resolveBuildingFloorPdf === 'function') {
            let pdf = await resolveBuildingFloorPdf(sourceBldg, floorCode, { localOnly: true });
            if (!pdf && navigator.onLine !== false) {
                pdf = await resolveBuildingFloorPdf(sourceBldg, floorCode, { forceCloud: true });
            }
            if (pdf) await applyResolvedPdfToBuilding(sourceBldg, floorCode, pdf);
        }
        await hydrateFloorDrawingTiersForFloor(sourceBldg, floorCode, { localOnly: true });
        if (navigator.onLine !== false) {
            await hydrateFloorDrawingTiersForFloor(sourceBldg, floorCode, {});
        }
    }

    async function collectSourceFloorTiersForClone(sourceBldg, floorCode) {
        const dims = window.FLOOR_DRAWING_TIER_DIMS || [4000, 8000, 16000];
        const out = {};
        const mem = sourceBldg.floorDrawingTiers && sourceBldg.floorDrawingTiers[floorCode];
        if (mem && typeof mem === 'object') {
            Object.entries(mem).forEach(([dim, url]) => {
                if (isUsableRasterDrawingUrl(url)) out[String(dim)] = url;
            });
        }
        for (const dim of dims) {
            const dimKey = String(dim);
            if (isUsableRasterDrawingUrl(out[dimKey])) continue;
            let url = await idbGetFloorDrawingTier(sourceBldg.id, floorCode, dim);
            if (!isUsableRasterDrawingUrl(url) && navigator.onLine !== false
                && typeof fetchAndCacheCloudFloorDrawingTier === 'function') {
                url = await fetchAndCacheCloudFloorDrawingTier(sourceBldg, floorCode, dim);
            }
            if (isUsableRasterDrawingUrl(url)) out[dimKey] = url;
        }
        return Object.keys(out).length ? out : null;
    }

    async function copyFloorDrawingTierAssetsToTarget(targetBldg, newBuildingId, floorCode, tiers) {
        if (!tiers || !targetBldg || !newBuildingId || !floorCode) return;
        if (!targetBldg.floorDrawingTiers) targetBldg.floorDrawingTiers = {};
        targetBldg.floorDrawingTiers[floorCode] = { ...tiers };
        for (const [dim, url] of Object.entries(tiers)) {
            if (!isUsableRasterDrawingUrl(url)) continue;
            const tierKey = floorDrawingTierIdbKey(newBuildingId, floorCode, dim);
            await idbSet('floorDrawingTiers', tierKey, url);
            _idbPersistedTierKeys.add(tierKey, url);
        }
        await uploadFloorDrawingTiers(newBuildingId, floorCode, targetBldg.floorDrawingTiers[floorCode]);
        const base = tiers['4000'] || tiers[4000];
        if (!isUsableRasterDrawingUrl(base)) return;
        if (!targetBldg.floorDrawings) targetBldg.floorDrawings = {};
        targetBldg.floorDrawings[floorCode] = base;
        const newKey = `${newBuildingId}_${floorCode}`;
        await idbSet('floorDrawings', newKey, base);
        _idbPersistedDrawingKeys.add(newKey, base);
        await uploadFloorDrawing(newBuildingId, floorCode, base);
    }

    async function cloneFloorDrawingsFromSource(sourceBldg, newBuildingId, targetBldg, options, onProgress) {
        if (!sourceBldg || !newBuildingId || !targetBldg) return;
        options = options || {};
        const overwrite = !!options.overwriteDrawings;
        const merge = !!options.merge;

        const floorCodes = collectKnownFloorCodesForBuilding(sourceBldg);
        if (!floorCodes.size && sourceBldg.floorsList?.length) {
            sourceBldg.floorsList.forEach((f) => { if (f?.floorCode) floorCodes.add(f.floorCode); });
        }
        // 2026-10-20 층 옮기기: 고른 층만 복사(options.floorCodes)
        const onlyCodes = Array.isArray(options.floorCodes) ? new Set(options.floorCodes.map(String)) : null;

        if (!targetBldg.floorDrawings) targetBldg.floorDrawings = {};
        if (!targetBldg.floorDrawingPdfs) targetBldg.floorDrawingPdfs = {};
        if (!targetBldg.floorDrawingTiers) targetBldg.floorDrawingTiers = {};
        if (!targetBldg.floorDrawingSources) targetBldg.floorDrawingSources = {};

        const list = [...floorCodes].filter((fc) => !onlyCodes || onlyCodes.has(String(fc)));
        let done = 0;
        for (const fc of list) {
            done += 1;
            onProgress?.(`도면 복사 ${done}/${list.length || done} (${fc})…`);

            await ensureSourceFloorDrawingHydratedForClone(sourceBldg, fc);

            const hasTarget = floorHasDrawingData(targetBldg, fc)
                || !!(targetBldg.floorDrawingPdfs && targetBldg.floorDrawingPdfs[fc]);
            if (merge && hasTarget && !overwrite) continue;

            const oldKey = `${sourceBldg.id}_${fc}`;
            const newKey = `${newBuildingId}_${fc}`;

            const tiers = await collectSourceFloorTiersForClone(sourceBldg, fc);
            if (tiers) {
                await copyFloorDrawingTierAssetsToTarget(targetBldg, newBuildingId, fc, tiers);
            } else if (overwrite || !isUsableRasterDrawingUrl(targetBldg.floorDrawings?.[fc])) {
                let raster = sourceBldg.floorDrawings?.[fc];
                if (!isUsableRasterDrawingUrl(raster)) raster = await idbGet('floorDrawings', oldKey);
                if (!isUsableRasterDrawingUrl(raster)) {
                    raster = await idbGetFloorDrawingTier(sourceBldg.id, fc, 4000);
                }
                if (!isUsableRasterDrawingUrl(raster) && navigator.onLine !== false
                    && typeof fetchCloudFloorDrawingDataUrl === 'function') {
                    raster = await fetchCloudFloorDrawingDataUrl(sourceBldg.id, fc);
                }
                if (isUsableRasterDrawingUrl(raster)) {
                    targetBldg.floorDrawings[fc] = raster;
                    await idbSet('floorDrawings', newKey, raster);
                    _idbPersistedDrawingKeys.add(newKey, raster);
                    await uploadFloorDrawing(newBuildingId, fc, raster);
                }
            }

            if (overwrite || !targetBldg.floorDrawingPdfs?.[fc]) {
                let pdf = sourceBldg.floorDrawingPdfs?.[fc];
                if (!pdf) pdf = await idbGet('floorDrawingPdfs', oldKey);
                if (!pdf && typeof resolveBuildingFloorPdf === 'function') {
                    pdf = await resolveBuildingFloorPdf(sourceBldg, fc, { localOnly: true });
                    if (!pdf && navigator.onLine !== false) {
                        pdf = await resolveBuildingFloorPdf(sourceBldg, fc, { forceCloud: true });
                    }
                }
                if (pdf) {
                    await applyResolvedPdfToBuilding(targetBldg, fc, pdf);
                    await uploadFloorDrawingPdf(newBuildingId, fc, pdf);
                }
            }

            if (overwrite || !targetBldg.floorDrawingSources?.[fc]) {
                let srcUrl = sourceBldg.floorDrawingSources?.[fc];
                if (!srcUrl) srcUrl = await idbGet('floorDrawingSources', oldKey);
                if (srcUrl) {
                    targetBldg.floorDrawingSources[fc] = srcUrl;
                    await idbSet('floorDrawingSources', newKey, srcUrl);
                    _idbPersistedSourceKeys.add(newKey, srcUrl);
                }
            }
        }

        const srcFloorsList = (sourceBldg.floorsList || []).filter((f) => !onlyCodes || (f && onlyCodes.has(String(f.floorCode))));
        if (!targetBldg.floorsList?.length && srcFloorsList.length) {
            targetBldg.floorsList = JSON.parse(JSON.stringify(srcFloorsList));
        } else if (srcFloorsList.length) {
            const existing = new Set((targetBldg.floorsList || []).map((f) => f.floorCode));
            srcFloorsList.forEach((f) => {
                if (!f?.floorCode || existing.has(f.floorCode)) return;
                if (!targetBldg.floorsList) targetBldg.floorsList = [];
                targetBldg.floorsList.push(JSON.parse(JSON.stringify(f)));
                existing.add(f.floorCode);
            });
            if (typeof window.sortFloorsLowToHigh === 'function' && !targetBldg.floorsOrderManual) {
                targetBldg.floorsList = window.sortFloorsLowToHigh(targetBldg.floorsList);
            }
        }
        if (!targetBldg.floors && sourceBldg.floors) {
            targetBldg.floors = sourceBldg.floors;
        }
        if (typeof syncBuildingDrawingFloorCodes === 'function') {
            syncBuildingDrawingFloorCodes(targetBldg);
        }
    }

    async function cloneBuildingDataFromSource(sourceBldg, targetBldg, options, onProgress) {
        if (!sourceBldg || !targetBldg || !options) return;
        // 2026-12-06 회차 보관: 원본이 이 기기에서 내려 둔 회차면 서버에서 받는다. 못 받으면 멈춘다(결함 0건이 조용히 복사되지 않게)
        if (typeof window.isBuildingArchived === 'function' && window.isBuildingArchived(sourceBldg.id)) {
            onProgress?.('보관된 회차를 서버에서 받는 중…');
            if (!(await window.ensureBuildingUnarchived(sourceBldg))) {
                throw new Error('원본 회차가 이 기기에서 내려 둔(보관된) 회차인데 서버에서 받지 못했습니다. 인터넷 연결 후 다시 해 주세요.');
            }
        }
        // 이 기기에서 안 열어 본 층은 결함·비파괴가 비어 있거나 옛 값일 수 있다 — 복사 전에 원본 전 층을 서버에서 받는다
        if ((options.defects || options.ndt) && typeof refreshBuildingFloorsFromServer === 'function'
            && !(typeof navigator !== 'undefined' && navigator.onLine === false)) {
            onProgress?.('원본 전 층 최신 데이터 받는 중…');
            try {
                const fresh = await refreshBuildingFloorsFromServer(sourceBldg, { force: true });
                if (fresh && fresh.failed && fresh.failed.length) {
                    window.showToast?.(`원본 ${fresh.failed.length}개 층을 서버에서 받지 못해 이 기기에 있는 내용으로 복사합니다.`, 'warning', 5500);
                }
            } catch (e) {
                console.warn('[복사] 원본 전 층 받기 실패:', e);
            }
        }
        const srcPrefix = `${sourceBldg.id}_`;
        const newId = targetBldg.id;
        const merge = !!options.merge;
        const roundMode = options.defectRoundMode || 'keep';
        // 복사해 넣은 층 — 끝에서 동기화 대상(dirty)으로 표시해 다른 기기에도 올라가게 한다
        const touchedKeys = new Set();

        if (options.floorsDrawings) {
            onProgress?.('도면 복사 중…');
            await cloneFloorDrawingsFromSource(sourceBldg, newId, targetBldg, options, onProgress);
            if (merge && sourceBldg.floorsList?.length) {
                const existing = new Set((targetBldg.floorsList || []).map(f => f.floorCode));
                sourceBldg.floorsList.forEach((f) => {
                    if (!existing.has(f.floorCode)) {
                        if (!targetBldg.floorsList) targetBldg.floorsList = [];
                        targetBldg.floorsList.push(JSON.parse(JSON.stringify(f)));
                        existing.add(f.floorCode);
                    }
                });
                if (!targetBldg.floorsOrderManual && !sourceBldg.floorsOrderManual) {
                    targetBldg.floorsList = window.sortFloorsLowToHigh(targetBldg.floorsList);
                }
            }
        }

        if (options.defects) {
            if (!window.state.defects) window.state.defects = {};
            const srcKeys = Object.keys(window.state.defects).filter(k => k.startsWith(srcPrefix));
            let defectDone = 0;
            let defectTotal = 0;
            srcKeys.forEach((k) => {
                defectTotal += (window.state.defects[k] || []).length;
            });

            for (const srcKey of srcKeys) {
                const floorCode = srcKey.slice(srcPrefix.length);
                const newKey = `${newId}_${floorCode}`;
                const srcDefects = window.state.defects[srcKey] || [];
                const clonedList = [];
                for (const d of srcDefects) {
                    if (!d) continue;
                    defectDone++;
                    onProgress?.(`결함 복사 ${defectDone}/${defectTotal || defectDone}…`);
                    const copy = JSON.parse(JSON.stringify(d));
                    copy.id = generateDefectUniqueId(newKey);
                    delete copy.photos;
                    delete copy.prevRoundPhotos;
                    delete copy.photoIds;
                    delete copy.prevRoundPhotoIds;
                    if (roundMode === 'carryOver') {
                        const srcRound = getBuildingSurveyRoundKey(sourceBldg);
                        const dstRound = getBuildingSurveyRoundKey(targetBldg);
                        if (srcRound && (!copy.surveyRound || copy.surveyRound === dstRound)) {
                            copy.surveyRound = srcRound;
                        }
                    }
                    applyDefectRoundModeToClone(copy, roundMode, targetBldg);
                    const photoFields = await cloneDefectPhotosForNewId(d, copy.id, (pi, pt) => {
                        onProgress?.(`사진 ${pi}/${pt} (결함 ${defectDone}/${defectTotal})…`);
                    });
                    Object.assign(copy, photoFields);
                    if (roundMode === 'carryOver') applyImportedCarryOverPhotos(copy);
                    clonedList.push(copy);
                }
                if (clonedList.length > 0) {
                    touchedKeys.add(newKey);
                    if (merge && window.state.defects[newKey]?.length) {
                        window.state.defects[newKey] = window.state.defects[newKey].concat(clonedList);
                    } else {
                        window.state.defects[newKey] = clonedList;
                    }
                }
            }
            if (typeof uploadInlineDefectPhotosForSync === 'function') {
                onProgress?.('사진 동기화 준비…');
                const subset = {};
                Object.keys(window.state.defects).filter(k => k.startsWith(`${newId}_`)).forEach(k => {
                    subset[k] = window.state.defects[k];
                });
                await uploadInlineDefectPhotosForSync(subset);
            }
        }

        if (options.ndt) {
            if (!window.state.ndtData) window.state.ndtData = {};
            Object.keys(window.state.ndtData).forEach((k) => {
                if (!k.startsWith(srcPrefix)) return;
                const floorCode = k.slice(srcPrefix.length);
                const destKey = `${newId}_${floorCode}`;
                const cloned = JSON.parse(JSON.stringify(window.state.ndtData[k]));
                touchedKeys.add(destKey);
                if (merge && window.state.ndtData[destKey]) {
                    // 객체 스프레드를 쓰면 배열이 {0:…,1:…} 객체로 바뀌고 같은 인덱스가 덮어써진다
                    window.state.ndtData[destKey] =
                        (window.state.ndtData[destKey] || []).concat(cloned);
                } else {
                    window.state.ndtData[destKey] = cloned;
                }
            });
            if (!window.state.ndtDisplacementGroups) window.state.ndtDisplacementGroups = {};
            Object.keys(window.state.ndtDisplacementGroups).forEach((k) => {
                if (!k.startsWith(srcPrefix)) return;
                const floorCode = k.slice(srcPrefix.length);
                const destKey = `${newId}_${floorCode}`;
                const cloned = JSON.parse(JSON.stringify(window.state.ndtDisplacementGroups[k]));
                touchedKeys.add(destKey);
                if (merge && window.state.ndtDisplacementGroups[destKey]) {
                    window.state.ndtDisplacementGroups[destKey] =
                        (window.state.ndtDisplacementGroups[destKey] || []).concat(cloned);
                } else {
                    window.state.ndtDisplacementGroups[destKey] = cloned;
                }
            });
        }

        if (options.mapStyles && window.state.floorMapStyleSettings) {
            if (!window.state.floorMapStyleSettings) window.state.floorMapStyleSettings = {};
            Object.keys(window.state.floorMapStyleSettings).forEach((k) => {
                if (!k.startsWith(srcPrefix)) return;
                const floorCode = k.slice(srcPrefix.length);
                const destKey = `${newId}_${floorCode}`;
                if (merge && window.state.floorMapStyleSettings[destKey]) return;
                const saved = window.state.floorMapStyleSettings[k];
                if (!saved) return;
                window.state.floorMapStyleSettings[destKey] = {
                    styleSizes: cloneStyleSizesMap(saved.styleSizes)
                };
                touchedKeys.add(destKey);
            });
        }

        if (options.mapStyles && window.state.floorDrawingRotations) {
            if (!window.state.floorDrawingRotations) window.state.floorDrawingRotations = {};
            Object.keys(window.state.floorDrawingRotations).forEach((k) => {
                if (!k.startsWith(srcPrefix)) return;
                const floorCode = k.slice(srcPrefix.length);
                const destKey = `${newId}_${floorCode}`;
                if (merge && Object.prototype.hasOwnProperty.call(window.state.floorDrawingRotations, destKey)) return;
                const angle = window.state.floorDrawingRotations[k];
                if (angle === undefined || angle === null) return;
                window.state.floorDrawingRotations[destKey] = angle;
                touchedKeys.add(destKey);
            });
        }
        if (typeof markFloorKeyDirty === 'function') touchedKeys.forEach((k) => markFloorKeyDirty(k));
    }

    async function runBuildingImport(sourceBldg, targetBldg, importOpts, label) {
        window.showLoading(`${label || '데이터'} 복사 중…`);
        try {
            await cloneBuildingDataFromSource(sourceBldg, targetBldg, importOpts, (msg) => {
                if (typeof window.updateLoadingText === 'function') window.updateLoadingText(msg);
            });
            if (importOpts.floorsDrawings && typeof persistBuildingDrawingAssetsNow === 'function') {
                await persistBuildingDrawingAssetsNow(targetBldg);
            }
            saveStateToLocalStorage();
            await syncAfterImportWithRetry(label || '가져오기');
        } catch (err) {
            console.error('점검 데이터 복사 오류:', err);
            window.showToast('일부 데이터 복사에 실패했습니다. 내용을 확인해 주세요.', 'warning', 5500);
            throw err;
        } finally {
            window.hideLoading();
        }
    }

    // "지상 3층 (3F)" 같은 라벨에서 뒤에 붙은 층 코드 괄호만 떼어낸다.
    // "필로티층"처럼 사용자가 직접 입력해 괄호/공백이 없는 라벨도 그대로 안전하게 통과시키기 위함
    function stripFloorCodeSuffix(label) {
        const cleaned = (label || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
        return cleaned || label || '';
    }

    // Listening for Add Modal Multi-Drawing Uploads
    function updateNewBuildingFloorsSummary() {
        const floorsInput = document.getElementById('inputBuildingFloors');
        const items = window.selectedUploadedDrawings || [];
        if (floorsInput && items.length > 0) {
            const sorted = [...items].sort((a, b) => a.rank - b.rank);
            const lowest = sorted[0];
            const highest = sorted[sorted.length - 1];
            floorsInput.value = `${stripFloorCodeSuffix(highest.floorLabel)} ~ ${stripFloorCodeSuffix(lowest.floorLabel)}`;
        }
    }

    // 도면 파일에 지정할 층을 드롭다운에서 고를 때 호출. "➕ 직접 입력"을 고르면 사용자가 입력한
    // 이름을 그대로 floorCode/floorLabel로 써서, 필로티·기계실·중2층처럼 정해진 목록에 없는
    // 층 이름도 자유롭게 등록할 수 있게 한다. 취소/빈 입력이면 이전 값 그대로 둔다.
    async function applyFloorSelectValue(item, code) {
        if (code === '__CUSTOM_FLOOR__') {
            const typed = await window.appPrompt('층 이름을 직접 입력하세요 (예: 필로티층, 기계실, 중2층):', item.floorLabel || '');
            if (!typed || !typed.trim()) return false;
            const trimmed = typed.trim();
            item.floorCode = trimmed;
            item.floorLabel = trimmed;
            item.rank = window.getFloorRankFromCode(trimmed);
            item.matched = true;
            const editing = window.currentEditingBuilding;
            if (editing) markFloorOrderManual(editing, true);
            window.drawingPreviewManualOrder = true;
            window.editDrawingPreviewManualOrder = true;
            return true;
        }
        if (code === window.EXT_NEXT_OPTION) {
            // 「외부 (자동 번호)」: 이 건물에 이미 있는 외부·이번에 고른 외부와 겹치지 않는 다음 번호(외부1, 외부2…)
            const fi = window.BSA && window.BSA.floorIdentity;
            const used = [];
            (window.selectedUploadedDrawings || []).concat(window.selectedEditUploadedDrawings || [])
                .forEach((it) => { if (it && it !== item && it.floorCode) used.push(it.floorCode); });
            const editing = window.currentEditingBuilding;
            if (editing && typeof window.getBuildingAvailableFloors === 'function') {
                (window.getBuildingAvailableFloors(editing) || []).forEach((f) => { if (f && f.floorCode) used.push(f.floorCode); });
            }
            const next = (fi && typeof fi.allocateNextExteriorSerial === 'function')
                ? fi.allocateNextExteriorSerial(used)
                : { floorCode: 'EXT_' + Date.now(), floorLabel: '외부', rank: 10000 };
            item.floorCode = next.floorCode;
            item.floorLabel = next.floorLabel;
            item.rank = next.rank;
            item.matched = true;
            return true;
        }
        item.floorCode = code;
        item.floorLabel = window.getFloorLabelFromCode(code);
        item.rank = window.getFloorRankFromCode(code);
        item.matched = true; // 사용자가 직접 지정했으므로 신뢰 가능
        return true;
    }

    // 도면 불러오기 목록은 위→아래 지붕층·옥상 → 지상 높은 층 → 낮은 층 → 지하(외부는 맨 끝). 저장 순서(저층→고층)는 그대로.
    // 직접 끌어 바꾼 뒤(수동 순서)에는 목록을 그대로 뒤집어 보여 주고, 끌어 놓은 결과도 다시 뒤집어 저장한다.
    function drawingPreviewDisplayGroups(groups, manual) {
        const fi = window.BSA && window.BSA.floorIdentity;
        if (!manual && fi && typeof fi.displayOrderFromAscending === 'function') {
            const tagged = groups.map((g) => ({
                floorCode: g.floorCode,
                floorLabel: (g.entries[0] && g.entries[0].item && g.entries[0].item.floorLabel) || '',
                g
            }));
            return fi.displayOrderFromAscending(tagged).map((x) => x.g);
        }
        return groups.slice().reverse();
    }

    // 업로드된 파일들을 인식된 층(floorCode)별로 묶어서 [{floorCode, entries:[{item, idx}]}] 형태로 반환.
    // 같은 층으로 인식된 파일이 여러 개면 미리보기에서 "따로따로 놓인 층"이 아니라 "한 층 안에 묶인 후보 파일들"로 보이게 하기 위함
    function groupDrawingItemsByFloor(items) {
        const order = [];
        const map = {};
        items.forEach((item, idx) => {
            if (!map[item.floorCode]) {
                map[item.floorCode] = [];
                order.push(item.floorCode);
            }
            map[item.floorCode].push({ item, idx });
        });
        return order.map(code => ({ floorCode: code, entries: map[code] }));
    }

    function reorderDrawingItemsByFloorOrder(items, floorCodesInOrder) {
        const byFloor = {};
        items.forEach((item) => {
            if (!byFloor[item.floorCode]) byFloor[item.floorCode] = [];
            byFloor[item.floorCode].push(item);
        });
        const result = [];
        floorCodesInOrder.forEach((code) => {
            (byFloor[code] || []).forEach((item) => result.push(item));
        });
        Object.keys(byFloor).forEach((code) => {
            if (!floorCodesInOrder.includes(code)) {
                byFloor[code].forEach((item) => result.push(item));
            }
        });
        return result;
    }

    function bindDrawingPreviewListDrag(listEl, rowSelector, onCommitOrder) {
        if (!listEl || typeof onCommitOrder !== 'function') return;
        const handles = listEl.querySelectorAll('.add-drawing-drag-handle');
        handles.forEach((handle) => {
            handle.addEventListener('pointerdown', (e) => {
                if (e.button != null && e.button !== 0) return;
                const row = handle.closest(rowSelector);
                if (!row || !listEl.contains(row)) return;
                e.preventDefault();
                e.stopPropagation();

                const rowRect = row.getBoundingClientRect();
                let listRect = listEl.getBoundingClientRect();
                const offsetY = e.clientY - rowRect.top;
                // 2026-10-14 목록이 길어 창이 스크롤되면 위·아래 끝 근처에서 자동으로 스크롤
                const findScroller = (el) => {
                    for (let n = el; n && n !== document.body; n = n.parentElement) {
                        const oy = getComputedStyle(n).overflowY;
                        if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 2) return n;
                    }
                    return document.scrollingElement || document.documentElement;
                };
                const scroller = findScroller(listEl.parentElement);
                let lastY = e.clientY;
                let scrollRaf = 0;
                const placeholder = document.createElement('div');
                placeholder.className = 'add-drawing-preview-placeholder';
                placeholder.style.height = `${rowRect.height}px`;
                listEl.insertBefore(placeholder, row.nextSibling);

                row.classList.add('is-dragging');
                listEl.classList.add('is-reordering');
                row.style.width = `${rowRect.width}px`;
                row.style.left = `${rowRect.left}px`;
                row.style.top = `${rowRect.top}px`;
                row.style.position = 'fixed';
                row.style.zIndex = '10050';
                row.style.pointerEvents = 'none';
                row.style.margin = '0';
                document.body.appendChild(row);

                handle.setPointerCapture(e.pointerId);

                const moveRowToY = (clientY) => {
                    listRect = listEl.getBoundingClientRect();
                    const top = clientY - offsetY;
                    const minTop = listRect.top - rowRect.height * 0.35;
                    const maxTop = listRect.bottom - rowRect.height * 0.65;
                    row.style.top = `${Math.max(minTop, Math.min(maxTop, top))}px`;

                    const probeY = clientY;
                    const rows = Array.from(listEl.querySelectorAll(`${rowSelector}:not(.is-dragging)`));
                    rows.forEach((other) => other.classList.remove('is-drop-target'));
                    let inserted = false;
                    for (const other of rows) {
                        const r = other.getBoundingClientRect();
                        const mid = r.top + r.height / 2;
                        if (probeY < mid) {
                            listEl.insertBefore(placeholder, other);
                            other.classList.add('is-drop-target');
                            inserted = true;
                            break;
                        }
                    }
                    if (!inserted) listEl.appendChild(placeholder);
                };
                moveRowToY(e.clientY);

                const autoScrollTick = () => {
                    scrollRaf = 0;
                    const isDoc = scroller === document.scrollingElement || scroller === document.documentElement;
                    const r = isDoc ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
                    const edge = 56;
                    let dy = 0;
                    if (lastY < r.top + edge) dy = -Math.ceil((r.top + edge - lastY) / 4);
                    else if (lastY > r.bottom - edge) dy = Math.ceil((lastY - (r.bottom - edge)) / 4);
                    if (!dy) return;
                    const before = scroller.scrollTop;
                    scroller.scrollTop = before + dy;
                    if (scroller.scrollTop !== before) moveRowToY(lastY);
                    scrollRaf = requestAnimationFrame(autoScrollTick);
                };
                const onMove = (ev) => {
                    lastY = ev.clientY;
                    moveRowToY(ev.clientY);
                    if (!scrollRaf) scrollRaf = requestAnimationFrame(autoScrollTick);
                };
                const onUp = () => {
                    if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
                    try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
                    handle.removeEventListener('pointermove', onMove);
                    handle.removeEventListener('pointerup', onUp);
                    handle.removeEventListener('pointercancel', onUp);

                    listEl.insertBefore(row, placeholder);
                    placeholder.remove();
                    row.classList.remove('is-dragging');
                    listEl.classList.remove('is-reordering');
                    row.style.cssText = '';
                    listEl.querySelectorAll(`${rowSelector}.is-drop-target`).forEach((r) => r.classList.remove('is-drop-target'));

                    const floorCodes = Array.from(listEl.querySelectorAll(rowSelector))
                        .map((r) => r.dataset.floorCode)
                        .filter(Boolean);
                    onCommitOrder(floorCodes);
                };
                handle.addEventListener('pointermove', onMove);
                handle.addEventListener('pointerup', onUp);
                handle.addEventListener('pointercancel', onUp);
            });
        });
    }

    function drawingPreviewDragHandleHtml(floorCode, floorLabel) {
        const label = floorLabel
            || (typeof window.getFloorLabelFromCode === 'function'
                ? window.getFloorLabelFromCode(floorCode)
                : floorCode);
        return `<button type="button" class="add-drawing-drag-handle" aria-label="드래그하여 ${escapeHtml(label)} 순서 변경" title="드래그하여 순서 변경">
            <i class="fa-solid fa-grip-vertical"></i>
        </button>
        <span class="add-drawing-preview-floor">${escapeHtml(label)}</span>`;
    }

    function renderNewBuildingDrawingPreview() {
        const preview = document.getElementById('drawingSortPreview');
        if (!preview) return;
        const items = window.selectedUploadedDrawings || [];

        const hasUnmatched = items.some(it => it.matched === false);
        const groups = groupDrawingItemsByFloor(items);
        const hasDuplicate = groups.some(g => g.entries.length > 1);

        let warningHtml = '';
        if (hasUnmatched || hasDuplicate) {
            warningHtml = `<div class="add-drawing-preview-warning">
                ${hasUnmatched ? '⚠️ 파일명에서 층을 못 찾은 파일이 있습니다. 아래 목록에서 층을 고르기 전에는 저장되지 않습니다.' : ''}
                ${hasDuplicate ? '<br>같은 층으로 묶인 파일은 "이 파일 저장" 버튼으로 고른 파일 하나만 실제로 저장됩니다.' : ''}
            </div>`;
        }

        const singleRowHtml = (item, idx, floorCode) => `
            <div class="add-drawing-preview-row is-draggable${item.matched === false ? ' is-warning' : ''}" data-floor-code="${escapeHtml(floorCode)}">
                ${drawingPreviewDragHandleHtml(floorCode, item.floorLabel)}
                <span class="add-drawing-preview-name" title="${escapeHtml(item.fileName)}">${escapeHtml(item.fileName)}</span>
                <select class="form-control drawing-floor-select" data-idx="${idx}" style="width:auto; font-size:0.78rem; padding:0.2rem 0.4rem;">
                    ${window.buildFloorCodeOptionsHtml(item.floorCode, null, item.floorLabel)}
                </select>
            </div>`;

        const groupHtml = (g) => {
            if (g.entries.length === 1) return singleRowHtml(g.entries[0].item, g.entries[0].idx, g.floorCode);
            const floorLabel = (g.entries[0] && g.entries[0].item && g.entries[0].item.floorLabel)
                || window.getFloorLabelFromCode(g.floorCode);
            return `
                <div class="add-drawing-preview-row is-duplicate-group is-draggable" data-floor-code="${escapeHtml(g.floorCode)}">
                    ${drawingPreviewDragHandleHtml(g.floorCode, floorLabel)}
                    <div style="width:100%; min-width:0;">
                        <div class="add-drawing-preview-title">${floorLabel} — 파일 ${g.entries.length}개 · 저장할 파일 하나를 선택</div>
                        <div style="display:flex; flex-direction:column; gap:0.25rem;">
                        ${g.entries.map(({ item, idx }, i) => {
                            const isFinal = i === g.entries.length - 1;
                            return `
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.4rem; padding:0.2rem 0;">
                                <span class="add-drawing-preview-name" style="color:${isFinal ? '#16a34a' : '#64748b'};" title="${escapeHtml(item.fileName)}">
                                    ${isFinal ? '✅' : '⬜'} ${escapeHtml(item.fileName)}${isFinal ? ' (저장됨)' : ''}
                                </span>
                                ${!isFinal ? `<button type="button" class="btn btn-sm btn-outline pick-final-drawing" data-idx="${idx}" style="font-size:0.68rem; padding:0.1rem 0.5rem; flex-shrink:0;">이 파일 저장</button>` : ''}
                                <select class="form-control drawing-floor-select" data-idx="${idx}" style="width:auto; font-size:0.72rem; padding:0.15rem 0.3rem; flex-shrink:0;">
                                    ${window.buildFloorCodeOptionsHtml(item.floorCode, null, item.floorLabel)}
                                </select>
                            </div>`;
                        }).join('')}
                        </div>
                    </div>
                </div>`;
        };

        preview.innerHTML = `
            <div class="add-drawing-preview-title">총 ${items.length}개 도면 파일 · 층을 확인해 주세요${groups.length > 1 ? ' · <span class="add-drawing-preview-drag-hint">⠿ 드래그로 순서 변경</span>' : ''}</div>
            ${warningHtml}
            <div class="add-drawing-preview-list">
                ${drawingPreviewDisplayGroups(groups, !!window.drawingPreviewManualOrder).map(groupHtml).join('')}
            </div>
        `;

        if (groups.length > 1) {
            const listEl = preview.querySelector('.add-drawing-preview-list');
            bindDrawingPreviewListDrag(listEl, '.add-drawing-preview-row.is-draggable', (floorCodes) => {
                window.selectedUploadedDrawings = reorderDrawingItemsByFloorOrder(
                    window.selectedUploadedDrawings || [],
                    floorCodes.slice().reverse()
                );
                window.drawingPreviewManualOrder = true;
                updateNewBuildingFloorsSummary();
                renderNewBuildingDrawingPreview();
            });
        }

        preview.querySelectorAll('.drawing-floor-select').forEach(sel => {
            sel.addEventListener('change', async (ev) => {
                const idx = parseInt(ev.target.dataset.idx, 10);
                const item = (window.selectedUploadedDrawings || [])[idx];
                if (!item) return;
                await applyFloorSelectValue(item, ev.target.value);
                updateNewBuildingFloorsSummary();
                renderNewBuildingDrawingPreview();
            });
        });
        preview.querySelectorAll('.pick-final-drawing').forEach(btn => {
            btn.addEventListener('click', (ev) => {
                const idx = parseInt(ev.currentTarget.dataset.idx, 10);
                const arr = window.selectedUploadedDrawings || [];
                const item = arr[idx];
                if (!item) return;
                arr.splice(idx, 1);
                arr.push(item); // 배열 맨 뒤로 보내면 저장 루프에서 이 파일이 마지막으로 처리되어 실제로 저장됨
                renderNewBuildingDrawingPreview();
            });
        });
    }

    // 업로드 파일 → 층 코드. 인식 실패는 1F로 몰지 않고 파일 이름 그대로 새 층(중복이면 -2, -3).
    /**
     * 2026-11-02 도면 파일 이름에서 층을 못 찾은 파일(matched === false)은 파일 이름이 그대로 층 이름·코드가 되어
     * 상태조사표 번호가 「파일이름-1」로 나왔다. 층을 직접 고르기 전에는 저장하지 않는다.
     * 막았으면 true(저장 중단). 층을 고르면(applyFloorSelectValue가 matched = true) 풀린다.
     */
    async function blockSaveForUnassignedDrawingFloors(items) {
        const bad = (items || []).filter((it) => it && it.matched === false);
        if (!bad.length) return false;
        const lines = bad.slice(0, 6).map((it) => `· ${it.fileName}`).join('\n') + (bad.length > 6 ? `\n· 외 ${bad.length - 6}개` : '');
        const msg = `층을 못 찾은 도면이 ${bad.length}개 있습니다.\n\n${lines}\n\n`
            + `파일 이름은 층 이름·번호가 될 수 없습니다. 각 도면 오른쪽의 층 목록에서 층을 골라 주세요.\n`
            + `(목록에 없는 층은 「➕ 층 이름 직접 입력」)`;
        if (typeof window.appAlert === 'function') await window.appAlert(msg, { title: '층을 먼저 고르세요' });
        else window.showToast?.('층을 못 찾은 도면이 있습니다. 층을 골라 주세요.', 'warning', 5000);
        return true;
    }

    function assignDrawingUploadItems(files, usedCodes) {
        const used = (usedCodes || []).slice();
        const fi = window.BSA && window.BSA.floorIdentity;
        const items = Array.from(files || []).map((file) => {
            const info = window.parseFloorInfoFromFilename(file.name);
            const assigned = (fi && typeof fi.assignParsedFloorForUpload === 'function')
                ? fi.assignParsedFloorForUpload(info, used)
                : info;
            if (assigned && assigned.floorCode) used.push(assigned.floorCode);
            return {
                file: file,
                fileName: file.name,
                rank: assigned.rank,
                floorCode: assigned.floorCode,
                floorLabel: assigned.floorLabel,
                matched: assigned.matched
            };
        });
        applySoleExteriorFileLabel(items, usedCodes);
        return items;
    }

    /**
     * 외부 도면을 등록할 때 층 이름 정하기(코드는 EXT_1·EXT_2… 그대로, 이름만).
     *
     * 2026-11-08 파일 이름에 번호가 없는 외부 도면(「건축물 외부.pdf」「본관동 외부 입면도.pdf」)은
     * 파일 이름을 버리고 무조건 「외부1」로 잡혀, 한글 위치도 캡션도 「외부1 상태조사 위치도」로 나왔다.
     * 이제 파일 이름(확장자 뺀 것)을 층 이름으로 쓴다. 다만
     *  - 파일 이름에 번호가 있으면(외부2.pdf·EXT_3.pdf) 예전처럼 외부2·외부3
     *  - 이름이 다른 층·같이 넣은 도면과 겹치거나, 40자를 넘으면 외부N 그대로
     *  - 파일 이름이 딱 「외부」: 한 장만이면 「외부」(2026-11-06), 외부 도면이 여럿이면 외부1·외부2
     * 이미 등록된 층의 이름은 건드리지 않는다(바꾸려면 「층 이름 바꾸기」).
     */
    function applySoleExteriorFileLabel(items, usedCodes) {
        const fi = window.BSA && window.BSA.floorIdentity;
        const isExt = (c) => !!(fi && fi.isExteriorLikeCode && fi.isExteriorLikeCode(c));
        const isSerial = (it) => /^EXT_\d+$/i.test(String((it && it.floorCode) || ''));
        const newExt = (items || []).filter((it) => isExt(it.floorCode));
        if (!newExt.length) return;
        const stemOf = (it) => String((it && it.fileName) || '').replace(/\.[^.]+$/, '').replace(/\s+/g, ' ').trim();
        const squash = (t) => String(t || '').replace(/[\s\-_·.\/]/g, '').toLowerCase();
        const nameHasSerial = (s) => ((fi && typeof fi.parseExteriorSerialNumber === 'function')
            ? fi.parseExteriorSerialNumber(s) != null
            : /외부\s*[_\-]?\s*\d|EXT[_\s\-]*\d/i.test(s));
        const pending = [].concat(window.selectedUploadedDrawings || [], window.selectedEditUploadedDrawings || []);
        // 이미 쓰인 이름: 넘겨받은 층 코드, 그 코드의 건물 층 이름, 저장 전 목록, 이번에 넣은 다른 도면
        const usedSet = new Set((usedCodes || []).map(String));
        const taken = new Set();
        usedSet.forEach((c) => taken.add(squash(c)));
        const bldg = window.currentEditingBuilding;
        ((bldg && bldg.floorsList) || []).forEach((f) => {
            if (f && usedSet.has(String(f.floorCode)) && f.floorLabel) taken.add(squash(f.floorLabel));
        });
        pending.forEach((it) => { if (it && it.floorLabel) taken.add(squash(it.floorLabel)); });
        const named = newExt.filter((it) => {
            const s = stemOf(it);
            return isSerial(it) && s && s.length <= 40 && squash(s) !== '외부' && !nameHasSerial(s);
        });
        (items || []).forEach((it) => { if (it && named.indexOf(it) < 0 && it.floorLabel) taken.add(squash(it.floorLabel)); });
        named.forEach((it) => {
            const s = stemOf(it);
            if (taken.has(squash(s))) return;
            it.floorLabel = s;
            taken.add(squash(s));
        });
        const stem = stemOf(newExt[0]);
        if (newExt.length === 1 && !(usedCodes || []).some(isExt) && isSerial(newExt[0]) && stem === '외부') {
            newExt[0].floorLabel = '외부';
            return;
        }
        [].concat(window.selectedUploadedDrawings || [], window.selectedEditUploadedDrawings || []).forEach((it) => {
            if (it && isSerial(it) && it.floorLabel === '외부') it.floorLabel = `외부${parseInt(it.floorCode.split('_')[1], 10)}`;
        });
    }

    function usedFloorCodesFromItems(items) {
        return (items || []).map((it) => it && it.floorCode).filter(Boolean);
    }

    // 이미지 입력과 PDF 입력, 두 개의 <input type=file>에서 선택한 파일을 같은 목록에 누적
    function handleNewBuildingFilesSelected(files) {
        if (files.length === 0) return;

        const newItems = assignDrawingUploadItems(
            files,
            usedFloorCodesFromItems(window.selectedUploadedDrawings)
        );

        window.selectedUploadedDrawings = (window.selectedUploadedDrawings || [])
            .concat(newItems);
        const hasUnmatched = newItems.some((it) => it.matched === false);
        if (hasUnmatched) {
            window.drawingPreviewManualOrder = true;
        } else if (!window.drawingPreviewManualOrder) {
            window.selectedUploadedDrawings = window.sortFloorsLowToHigh(window.selectedUploadedDrawings);
        }

        renderNewBuildingDrawingPreview();
        updateNewBuildingFloorsSummary();

        const unmatchedCount = newItems.filter(it => it.matched === false).length;
        if (unmatchedCount > 0) {
            window.showToast(`${unmatchedCount}개 파일은 층을 파일명에서 못 찾았습니다. 목록에서 층을 고르기 전에는 저장되지 않습니다.`, 'warning', 5500);
        }
    }

    const inputDrawings = document.getElementById('inputBuildingDrawings');
    if (inputDrawings) {
        inputDrawings.addEventListener('change', (e) => {
            handleNewBuildingFilesSelected(Array.from(e.target.files || []));
            e.target.value = ''; // 같은 파일 재선택도 인식되도록 초기화
        });
    }

    const inputDrawingsPdf = document.getElementById('inputBuildingDrawingsPdf');
    if (inputDrawingsPdf) {
        inputDrawingsPdf.addEventListener('change', (e) => {
            handleNewBuildingFilesSelected(Array.from(e.target.files || []));
            e.target.value = '';
        });
    }

    const btnAddModeNew = document.getElementById('btnAddModeNew');
    const btnAddModeImport = document.getElementById('btnAddModeImport');
    if (btnAddModeNew) btnAddModeNew.addEventListener('click', () => setAddBuildingMode('new'));
    if (btnAddModeImport) btnAddModeImport.addEventListener('click', () => setAddBuildingMode('import'));

    document.getElementById('btnImportPresetDrawingsOnly')?.addEventListener('click', () => {
        applyImportPresetDrawingsOnly('add');
        const sourceId = document.getElementById('selectImportSourceBuilding')?.value;
        if (sourceId) {
            const bldg = (window.state.buildings || []).find(b => b.id === sourceId);
            updateImportSourceSummary(bldg || null);
        }
    });
    document.getElementById('btnEditImportPresetDrawingsOnly')?.addEventListener('click', () => {
        applyImportPresetDrawingsOnly('edit');
        const sourceId = document.getElementById('selectEditImportSource')?.value;
        if (sourceId) {
            const bldg = (window.state.buildings || []).find(b => b.id === sourceId);
            updateEditImportPreview(bldg || null);
        }
    });

    const btnMobileFabAddBuilding = document.getElementById('btnMobileFabAddBuilding');
    if (btnMobileFabAddBuilding) {
        btnMobileFabAddBuilding.addEventListener('click', () => {
            if (window.state.dashboardSiteKey && window.state.dashboardRoundKey
                && isSiteMultiDong(window.state.dashboardSiteKey)) {
                if (typeof window.openAddDongModal === 'function') window.openAddDongModal();
            } else if (window.state.dashboardSiteKey) {
                if (typeof window.openAddSurveyRoundModal === 'function') window.openAddSurveyRoundModal();
            } else if (typeof window.openAddBuildingModalFunc === 'function') {
                window.openAddBuildingModalFunc();
            }
        });
    }

    document.querySelectorAll('input[name="addBuildingSiteLayout"]').forEach((el) => {
        el.addEventListener('change', () => syncAddBuildingDongFieldVisibility());
    });
    document.querySelectorAll('input[name="editBuildingSiteLayout"]').forEach((el) => {
        el.addEventListener('change', () => syncEditBuildingDongFieldVisibility());
    });
    syncAddBuildingDongFieldVisibility();
    syncEditBuildingDongFieldVisibility();

    ['btnCloseAddSurveyRoundModal', 'btnCancelAddSurveyRound'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('click', () => window.closeAddSurveyRoundModal());
    });
    const btnConfirmAddSurveyRound = document.getElementById('btnConfirmAddSurveyRound');
    if (btnConfirmAddSurveyRound) {
        btnConfirmAddSurveyRound.addEventListener('click', () => window.confirmAddSurveyRoundFromHome());
    }
    const addSurveyRoundModal = document.getElementById('addSurveyRoundModal');
    if (addSurveyRoundModal) {
        addSurveyRoundModal.addEventListener('click', (e) => {
            if (e.target === addSurveyRoundModal) window.closeAddSurveyRoundModal();
        });
    }

    ['btnCloseAddDongModal', 'btnCancelAddDong'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('click', () => window.closeAddDongModal());
    });
    document.getElementById('btnConfirmAddDong')?.addEventListener('click', () => window.confirmAddDongFromHome());
    window.syncAddDongCloneSourceVisibility = function() {
        const on = !!document.getElementById('addDongCloneDrawings')?.checked;
        const wrap = document.getElementById('addDongCloneSourceWrap');
        if (wrap) wrap.hidden = !on;
    };
    document.getElementById('addDongCloneDrawings')?.addEventListener('change', () => {
        window.syncAddDongCloneSourceVisibility();
    });
    const addDongModal = document.getElementById('addDongModal');
    if (addDongModal) {
        addDongModal.addEventListener('click', (e) => {
            if (e.target === addDongModal) window.closeAddDongModal();
        });
    }

    initAllImportSourceSearchPickers();

    const selectImportSourceBuilding = document.getElementById('selectImportSourceBuilding');
    if (selectImportSourceBuilding) {
        selectImportSourceBuilding.addEventListener('change', (e) => {
            applyImportSourceToForm(e.target.value);
        });
    }
    const selectEditImportSource = document.getElementById('selectEditImportSource');
    if (selectEditImportSource) {
        selectEditImportSource.addEventListener('change', (e) => {
            const bldg = (window.state.buildings || []).find(b => b.id === e.target.value);
            updateEditImportPreview(bldg || null);
        });
    }
    ['chkImportBasicInfo', 'chkImportFloorsDrawings', 'chkImportDefects', 'chkImportNdt', 'chkImportMapStyles'].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
            const sourceId = document.getElementById('selectImportSourceBuilding')?.value;
            if (sourceId && id === 'chkImportBasicInfo' && el.checked) {
                applyImportSourceToForm(sourceId);
            } else if (sourceId) {
                const bldg = (window.state.buildings || []).find(b => b.id === sourceId);
                updateImportSourceSummary(bldg || null);
            }
        });
    });
    ['chkEditImportFloorsDrawings', 'chkEditImportDefects', 'chkEditImportNdt', 'chkEditImportMapStyles'].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
            const sourceId = document.getElementById('selectEditImportSource')?.value;
            if (sourceId) {
                const bldg = (window.state.buildings || []).find(b => b.id === sourceId);
                updateEditImportPreview(bldg || null);
            }
        });
    });
    document.querySelectorAll('input[name="importDefectRoundMode"], input[name="editImportDefectRoundMode"]').forEach((el) => {
        el.addEventListener('change', () => {
            const addId = document.getElementById('selectImportSourceBuilding')?.value;
            if (addId && el.name === 'importDefectRoundMode') {
                updateImportSourceSummary((window.state.buildings || []).find(b => b.id === addId));
            }
            const editId = document.getElementById('selectEditImportSource')?.value;
            if (editId && el.name === 'editImportDefectRoundMode') {
                updateEditImportPreview((window.state.buildings || []).find(b => b.id === editId));
            }
        });
    });

    const btnEditImportApply = document.getElementById('btnEditImportApply');
    if (btnEditImportApply) {
        btnEditImportApply.addEventListener('click', async () => {
            const targetBldg = window.currentEditingBuilding;
            if (!targetBldg) return;
            const sourceId = document.getElementById('selectEditImportSource')?.value || '';
            const sourceBldg = (window.state.buildings || []).find(b => b.id === sourceId);
            if (!sourceId || !sourceBldg) {
                window.showToast('가져올 점검을 선택해 주세요.', 'warning');
                return;
            }
            if (sourceId === targetBldg.id) {
                window.showToast('같은 점검은 가져올 수 없습니다.', 'warning');
                return;
            }
            const importOpts = getEditBuildingImportOptions();
            const anyCopy = importOpts.floorsDrawings || importOpts.defects || importOpts.ndt || importOpts.mapStyles;
            if (!anyCopy) {
                window.showToast('가져올 항목을 하나 이상 선택해 주세요.', 'warning');
                return;
            }
            if (!await window.appConfirm(`「${(sourceBldg.name || '').replace(/^🏢\s*/, '')}」에서 선택 항목을 이 건물에 병합할까요?`)) return;
            try {
                await runBuildingImport(sourceBldg, targetBldg, importOpts, '가져오기');
                targetBldg.floorsList = window.getBuildingAvailableFloors(targetBldg);
                renderEditDrawingPreview();
                if (window.state.currentBuildingId === targetBldg.id) {
                    populateFloorSelectDropdown(targetBldg);
                    if (typeof drawCanvas === 'function') drawCanvas();
                    if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
                }
                window.showToast('선택한 데이터를 가져왔습니다.', 'success');
            } catch (_e) { /* toast inside runBuildingImport */ }
        });
    }

    // Save New Building Action
    const btnSaveBuilding = document.getElementById('btnSaveBuilding');
    if (btnSaveBuilding) {
        // 2026-12-04 저장을 두 번 누르면(도면 변환 중) 건물이 두 개 생겼다(광주학생교육문화회관 12-01 19:22·19:26) — 저장 중엔 다시 받지 않는다
        let _saveBuildingBusy = false;
        btnSaveBuilding.addEventListener('click', async () => {
            if (_saveBuildingBusy) {
                window.showToast('건축물을 저장하는 중입니다 — 잠시 기다려 주세요.', 'info', 2500);
                return;
            }
            _saveBuildingBusy = true;
            try { await saveNewBuildingFromModal(); } finally { _saveBuildingBusy = false; }
        });
        const saveNewBuildingFromModal = async () => {
            if (await blockSaveForUnassignedDrawingFloors(window.selectedUploadedDrawings)) return;
            const siteNameInput = document.getElementById('inputBuildingSiteName');
            const dongInput = document.getElementById('inputBuildingDong');
            const siteName = (siteNameInput ? siteNameInput.value : '').trim();
            const multiDong = readSiteLayoutRadio('addBuildingSiteLayout', false)
                || (window.state.dashboardSiteKey ? isSiteMultiDong(window.state.dashboardSiteKey) : false);
            const isImportForDongs = window._addBuildingMode === 'import';
            let extraDongNames = [];
            if (multiDong && !isImportForDongs) {
                const collected = collectAddBuildingDongNames();
                if (!collected.ok) return;
                if (dongInput) dongInput.value = collected.names[0] || '';
                extraDongNames = collected.names.slice(1);
            }
            const dong = multiDong ? normalizeDongLabel(dongInput ? dongInput.value : '') : '';
            if (multiDong && siteName) {
                const roundKeyChk = `${document.getElementById('inputBuildingInspectionYear')?.value || '2026년'}_${document.getElementById('inputBuildingInspectionPeriod')?.value || '하반기'}`;
                const clash = [dong].concat(extraDongNames).filter((d) => d && siteRoundAlreadyHasDong(siteName, roundKeyChk, d));
                if (clash.length) {
                    window.showToast(`이 현장·회차에 이미 있는 동입니다: ${clash.join(', ')}`, 'warning', 4500);
                    return;
                }
            }
            if (!siteName) {
                window.showToast('현장명을 입력해 주세요.', 'warning');
                if (siteNameInput) siteNameInput.focus();
                return;
            }
            const name = composeBuildingDisplayName(siteName, dong);
            const nameInput = document.getElementById('inputBuildingName');
            if (nameInput) nameInput.value = name;

            const isImportMode = window._addBuildingMode === 'import';
            const sourceId = document.getElementById('selectImportSourceBuilding')?.value || '';
            const sourceBldg = isImportMode
                ? (window.state.buildings || []).find(b => b.id === sourceId)
                : null;
            const importOpts = isImportMode ? getAddBuildingImportOptions() : null;

            // 2026-12-13 [T27] 주소를 비우면 예시 주소(서울특별시 강남구 …)가 저장돼 보고서에 그대로 나갔다 → 빈칸으로 둔다
            const address = (document.getElementById('inputBuildingAddress')?.value || '').trim();
            const inspector = (document.getElementById('inputBuildingInspector')?.value || '').trim()
                || window.state.userName || '점검자';
            const contactPhone = (document.getElementById('inputBuildingContactPhone')?.value || '').trim();

            if (isImportMode) {
                if (!sourceId || !sourceBldg) {
                    window.showToast('가져올 점검을 선택해 주세요.', 'warning');
                    return;
                }
                const anyCopy = importOpts.basicInfo || importOpts.floorsDrawings || importOpts.defects || importOpts.ndt || importOpts.mapStyles;
                if (!anyCopy) {
                    window.showToast('가져올 항목을 하나 이상 선택해 주세요.', 'warning');
                    return;
                }
            }

            // 2026-12-04 한 동짜리 현장에 같은 회차 건물이 이미 있으면 따로 분명히 경고(같은 이름 건물 두 개 → 목록 두 줄·작업이 갈림)
            const sameRound = multiDong ? [] : findSameSiteRoundBuildings(siteName,
                `${document.getElementById('inputBuildingInspectionYear')?.value || '2026년'}_${document.getElementById('inputBuildingInspectionPeriod')?.value || '하반기'}`);
            if (sameRound.length) {
                const lines = sameRound.map((b) => {
                    const fl = (b.floorsList || []).length;
                    const t = Number(String(b.id).replace(/^bldg-/, ''));
                    const when = Number.isFinite(t) && t > 1e12 ? new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
                    return `· ${(b.name || '').replace(/^🏢\s*/, '')} — ${fl ? `도면 ${fl}개 층` : '도면 없음'}${when ? ` · ${when} 등록` : ''}`;
                }).join('\n');
                const ok = await window.appConfirm(
                    `같은 현장·같은 회차에 이미 건축물이 있습니다.\n${lines}\n\n새로 만들면 같은 이름 건물이 두 개가 되어 목록에 두 줄로 나오고, 한쪽에서 한 작업은 다른 쪽에서 안 보입니다.\n도면을 더 넣으려면 기존 건물의 「도면 수정」을, 다른 동이면 「여러 동」으로 등록하세요.\n\n그래도 새로 만들까요?`,
                    { title: '같은 건축물이 이미 있음', okText: '그래도 새로 만들기', cancelText: '취소', danger: true });
                if (!ok) return;
            }
            const similar = sameRound.length ? [] : findSimilarBuildings(name, address);
            if (similar.length > 0) {
                const names = similar.map(b => (b.name || '').replace(/^🏢\s*/, '')).join(', ');
                if (!await window.appConfirm(`비슷한 건축물이 이미 있습니다 (${names}).\n그래도 새로 등록하시겠습니까?`)) return;
            }

            const date = document.getElementById('inputBuildingDate')?.value || bsaKoreaDateStr();
            const floors = document.getElementById('inputBuildingFloors')?.value || '지상 10층 ~ 지하 2층';
            const inspectionType = document.getElementById('inputBuildingInspectionType')?.value || '정밀안전점검';
            const inspectionYear = document.getElementById('inputBuildingInspectionYear')?.value || '2026년';
            const inspectionPeriod = document.getElementById('inputBuildingInspectionPeriod')?.value || '하반기';
            const structureType = (document.getElementById('inputBuildingStructureType')?.value || '').trim();
            const facilityGrade = document.getElementById('inputBuildingFacilityGrade')?.value || '';
            const completionDate = document.getElementById('inputBuildingCompletionDate')?.value || '';
            const notes = document.getElementById('inputBuildingNotes')?.value || '';

            const newBuildingId = makeUniqueBuildingId();
            const safeUploadedDrawings = Array.isArray(window.selectedUploadedDrawings) ? window.selectedUploadedDrawings.slice() : [];

            // 같은 층으로 지정된 파일이 여러 개면 저장 시 마지막 파일만 남고 나머지는 사라지므로 사전 확인
            const dupCounts = {};
            safeUploadedDrawings.forEach(it => { dupCounts[it.floorCode] = (dupCounts[it.floorCode] || 0) + 1; });
            const dupCodes = Object.keys(dupCounts).filter(c => dupCounts[c] > 1);
            if (dupCodes.length > 0) {
                const proceed = await window.appConfirm(`⚠️ 같은 층으로 지정된 도면이 있습니다 (${dupCodes.join(', ')}).\n계속 저장하면 같은 층끼리는 마지막 파일만 남고 나머지는 사라집니다.\n계속하시겠습니까?`);
                if (!proceed) return;
            }

            const floorDrawingsMap = {};
            const floorDrawingPdfsMap = {};
            const floorDrawingDxfsMap = {};
            const floorDrawingTiersMap = {};
            const floorDrawingSourcesMap = {};
            const floorsList = [];

            if (safeUploadedDrawings.length > 0) {
                window.showLoading(`도면 ${safeUploadedDrawings.length}개 변환 중...`);
                try {
                    for (let i = 0; i < safeUploadedDrawings.length; i++) {
                        const item = safeUploadedDrawings[i];
                        if (!floorsList.some(f => f.floorCode === item.floorCode)) {
                            floorsList.push({
                                floorCode: item.floorCode,
                                floorLabel: item.floorLabel
                            });
                        }
                        if (item.file) {
                            try {
                                window.updateLoadingText(`도면 ${i + 1}/${safeUploadedDrawings.length} 변환 중... (${item.floorCode || ''})`);
                                const preparePromise = (typeof window.prepareFloorDrawingUpload === 'function')
                                    ? window.prepareFloorDrawingUpload(item.file)
                                    : window.compressDrawingImage(item.file).then((rasterDataUrl) => ({ rasterDataUrl, pdfDataUrl: null }));
                                const prepared = await withTimeout(preparePromise, 120000, 'prepare-drawing');
                                if (prepared && prepared.rasterDataUrl) {
                                    floorDrawingsMap[item.floorCode] = prepared.rasterDataUrl;
                                }
                                if (prepared && prepared.tiers) {
                                    floorDrawingTiersMap[item.floorCode] = prepared.tiers;
                                }
                                if (prepared && prepared.sourceDataUrl) {
                                    floorDrawingSourcesMap[item.floorCode] = prepared.sourceDataUrl;
                                }
                                if (prepared && prepared.pdfDataUrl) {
                                    floorDrawingPdfsMap[item.floorCode] = prepared.pdfDataUrl;
                                }
                                if (prepared && prepared.dxfFile) {
                                    floorDrawingDxfsMap[item.floorCode] = prepared.dxfFile;
                                }
                            } catch (err) {
                                console.error('Drawing compression error:', err);
                                // 2026-11-12 DXF 등 이유를 아는 실패는 그 안내를 같이 보여 준다(bsaUserMessage)
                                window.showToast(`도면 ${item.floorCode || (i + 1)} 변환 실패 — 다음 도면으로 진행합니다${(err && err.bsaUserMessage) ? ' — ' + err.bsaUserMessage : ''}`, 'warning', (err && err.bsaUserMessage) ? 9000 : undefined);
                            }
                        }
                    }
                } finally {
                    window.hideLoading();
                }
            }

            const fiAdd = window.BSA && window.BSA.floorIdentity;
            if (fiAdd && typeof fiAdd.normalizeUserLabel === 'function') {
                floorsList.forEach((f) => {
                    if (!f) return;
                    f.floorLabel = fiAdd.normalizeUserLabel(f.floorCode, f.floorLabel);
                });
            }
            const newBldgHasCustom = floorsList.some((f) =>
                f && f.floorCode && fiAdd && typeof fiAdd.isStandardFloorCode === 'function'
                    && !fiAdd.isStandardFloorCode(f.floorCode)
            );

            const newBldg = {
                id: newBuildingId,
                _pendingCloudSync: true,
                siteName,
                dong,
                multiDong: !!multiDong,
                name: composeBuildingStorageName(siteName, dong),
                address: address,
                inspector: inspector,
                contactPhone: contactPhone,
                date: date,
                floors: floors,
                inspectionType: inspectionType,
                inspectionYear: inspectionYear,
                inspectionPeriod: inspectionPeriod,
                structureType: structureType,
                facilityGrade: facilityGrade,
                completionDate: completionDate,
                floorsList: floorsList.length > 0 ? floorsList : null,
                drawingFloorCodes: floorsList.map((f) => f.floorCode).filter(Boolean),
                floorsOrderManual: !!(window.drawingPreviewManualOrder || newBldgHasCustom),
                floorsOrderUpdatedAt: Date.now(),
                floorDrawings: floorDrawingsMap,
                floorDrawingPdfs: floorDrawingPdfsMap,
                floorDrawingTiers: floorDrawingTiersMap,
                floorDrawingSources: floorDrawingSourcesMap,
                siteVaultKey: siteVaultDocId(siteName),
                notes: notes
            };

            // 2026-12-11 같은 현장에 동을 더하면 현장이 여러 동이 되어 기존 건물의 층 칸이 바뀐다 — 먼저 지금 칸으로 고정
            if (typeof window.pinSiteFloorScopesBeforeDongChange === 'function') {
                try { window.pinSiteFloorScopesBeforeDongChange({ id: '', siteName }); } catch (e) { console.warn('[층 칸] 현장 고정 실패:', e); }
            }
            window.state.buildings.unshift(newBldg);
            Object.keys(floorDrawingDxfsMap).forEach((fc) => {
                uploadFloorDrawingDxf(newBuildingId, fc, floorDrawingDxfsMap[fc]);
            });
            // 여러 동 동시 등록: 나머지 동은 홈 「동 추가」와 같은 구조(같은 회차·도면 없음)로 생성
            const extraDongBldgs = [];
            if (multiDong && extraDongNames.length) {
                const usedIds = new Set((window.state.buildings || []).map((b) => b.id));
                let seq = Date.now();
                extraDongNames.forEach((d) => {
                    let id;
                    do { seq += 1; id = 'bldg-' + seq; } while (usedIds.has(id));
                    usedIds.add(id);
                    extraDongBldgs.push({
                        id,
                        _pendingCloudSync: true,
                        siteName,
                        dong: d,
                        multiDong: true,
                        name: composeBuildingStorageName(siteName, d),
                        address,
                        inspector,
                        contactPhone,
                        date,
                        floors: '',
                        inspectionType,
                        inspectionYear,
                        inspectionPeriod,
                        latestSurveyRoundKey: `${inspectionYear}_${inspectionPeriod}`,
                        siteVaultKey: siteVaultDocId(siteName),
                        structureType,
                        facilityGrade,
                        completionDate,
                        notes,
                        floorsList: [],
                        floorDrawings: {},
                        floorDrawingPdfs: {},
                        floorDrawingTiers: {},
                        floorDrawingSources: {}
                    });
                });
                // 등록 순서대로 보이도록 첫 동 뒤에 끼움
                window.state.buildings.splice(1, 0, ...extraDongBldgs);
            }
            if (multiDong) setSiteMultiDongFlag(siteName, true);
            else setSiteMultiDongFlag(siteName, false);

            window.showLoading('도면 저장 중...');
            try {
                await persistBuildingDrawingAssetsNow(newBldg);
                // 신규 등록에서는 현장 보관함 PDF를 붙이지 않는다.
                // (같은 현장명의 다른 점검 1F 등이 새 건물에 섞이던 문제)
                // 다른 점검 가져오기·다음 회차 복제 경로에서만 hydrateBuildingPdfsFromSiteVault 사용.
                // 2026-12-17 기기에 저장했으면 끝 — 서버에는 동기화가 뒤에서 올린다(keepNewFloorDrawing과 같은 방식)
                Object.keys(floorDrawingsMap).forEach((fc) => markPendingDrawingUpload(`${newBuildingId}_${fc}`, bsaSyncNow()));
            } finally {
                window.resetLoadingOverlay();
            }

            if (isImportMode && sourceBldg && importOpts) {
                try {
                    await runBuildingImport(sourceBldg, newBldg, importOpts, '등록');
                } catch (_e) { /* handled in runBuildingImport */ }
            } else {
                saveStateToLocalStorage();
                if (typeof syncStateToFirebase === 'function') syncStateToFirebase();
            }

            window.closeAddBuildingModalFunc();

            renderDashboard();
            window.selectBuildingAndInspect(newBldg);

            const importNote = (isImportMode && sourceBldg)
                ? ' · 다른 점검 데이터 반영'
                : '';
            const extraNote = extraDongBldgs.length ? ` · 동 ${extraDongBldgs.length + 1}개 등록` : '';
            const notOnServer = floorsNotYetOnServer(newBldg, safeUploadedDrawings);
            showDrawingsSavedToast(name, notOnServer, `'${name}' 건축물이 등록되었습니다${importNote}${extraNote}.`);
        };
    }

    // --- 7-B. BUILDING EDIT & ADDITIONAL DRAWING INSERTION ENGINE (저층->고층 자동 정렬) ---

    // Low-to-High Floor Sort Helper (B3F -> B2F -> B1F -> 1F -> 2F -> 3F -> ROOF -> PH -> PH_ROOF)
    window.sortFloorsLowToHigh = function(floorsList) {
        const fi = window.BSA && window.BSA.floorIdentity;
        if (fi && typeof fi.sortFloorsLowToHigh === 'function') {
            return fi.sortFloorsLowToHigh(floorsList);
        }
        if (!Array.isArray(floorsList)) return [];
        const getRank = (code) => {
            if (typeof window.getFloorRankFromCode === 'function') return window.getFloorRankFromCode(code);
            return 0;
        };
        return [...floorsList].sort((a, b) => getRank(a.floorCode) - getRank(b.floorCode));
    };

    window.openEditBuildingModalFunc = function(bldgId, focusSection = 'info') {
        const modal = document.getElementById('editBuildingModal');
        if (!modal) return;
        if (typeof ensurePrevRoundPhotoImportSection === 'function') ensurePrevRoundPhotoImportSection();
        if (document.body?.classList.contains('auth-gate-active')) return;

        const bldgs = window.state.buildings || [];
        const bldg = bldgs.find(b => b.id === bldgId);
        if (!bldg) {
            window.showToast('해당 건축물 정보를 찾을 수 없습니다.', 'error');
            return;
        }

        const mode = focusSection === 'drawing' ? 'drawing' : 'info';
        window.currentEditingBuilding = bldg;
        window._editBldgFormBase = null;
        setTimeout(() => { if (window.currentEditingBuilding && window.currentEditingBuilding.id === bldg.id) rememberEditBuildingForm(bldg.id); }, 0);
        window.selectedEditUploadedDrawings = [];
        window._editDrawingTargetFloor = null;
        window.editDrawingPreviewManualOrder = false;
        window._editBuildingMode = mode;
        // 수정창 층 목록도 점검 층 목록과 같은 기준 — 도면 없는 층은 열 때 정리하고 다시 그린다
        autoRemoveDrawinglessFloors(bldg).then((removed) => {
            if (!removed.length) return;
            if (window.currentEditingBuilding === bldg) renderEditDrawingPreview();
            if (state.currentBuildingId === bldg.id) {
                populateFloorSelectDropdown(bldg);
                if (state.currentFloor && typeof loadFloorDrawing === 'function') loadFloorDrawing(state.currentFloor);
            }
        }).catch(() => {});

        try { window.renderEditRoundDoneChecks(bldg); } catch (_e) { /* ignore */ }
        modal.dataset.editMode = mode;
        modal.classList.remove('edit-mode-drawing', 'edit-mode-info');
        modal.classList.add(mode === 'drawing' ? 'edit-mode-drawing' : 'edit-mode-info');
        // CSS만으로 빠질 때 대비 — 섹션 자체를 숨김
        modal.querySelectorAll('.edit-only-info').forEach((el) => {
            el.hidden = mode === 'drawing';
            el.style.display = mode === 'drawing' ? 'none' : '';
        });
        modal.querySelectorAll('.edit-only-drawing').forEach((el) => {
            el.hidden = mode === 'info';
            el.style.display = mode === 'info' ? 'none' : '';
        });

        const titleText = document.getElementById('editBuildingModalTitleText');
        if (titleText) {
            titleText.textContent = mode === 'drawing' ? '층별 도면 추가/교체' : '현장 정보 수정';
        }
        const titleIcon = document.querySelector('#editBuildingModalTitle i');
        if (titleIcon) {
            titleIcon.className = mode === 'drawing' ? 'fa-solid fa-images' : 'fa-solid fa-pen-to-square';
        }
        const saveLabel = document.getElementById('btnSaveEditBuildingLabel');
        if (saveLabel) {
            saveLabel.textContent = mode === 'drawing' ? '도면 저장' : '수정사항 저장';
        }

        // Bind building info to edit modal form inputs
        document.getElementById('inputEditBuildingId').value = bldg.id;
        ensureBuildingSiteFields(bldg);
        const siteEl = document.getElementById('inputEditBuildingSiteName');
        const dongEl = document.getElementById('inputEditBuildingDong');
        const nameEl = document.getElementById('inputEditBuildingName');
        if (siteEl) siteEl.value = getBuildingSiteName(bldg);
        if (dongEl) dongEl.value = getBuildingDongLabel(bldg);
        if (nameEl) nameEl.value = composeBuildingDisplayName(getBuildingSiteName(bldg), getBuildingDongLabel(bldg));
        setSiteLayoutRadio('editBuildingSiteLayout', isSiteMultiDong(getBuildingSiteName(bldg)));
        syncEditBuildingDongFieldVisibility();
        document.getElementById('inputEditBuildingAddress').value = bldg.address || '';
        const editInspector = document.getElementById('inputEditBuildingInspector');
        if (editInspector) editInspector.value = bldg.inspector || window.state.userName || '';
        const editContact = document.getElementById('inputEditBuildingContactPhone');
        if (editContact) editContact.value = bldg.contactPhone || '';
        document.getElementById('inputEditBuildingFloors').value = bldg.floors || '';
        document.getElementById('inputEditBuildingDate').value = getBuildingInspectionDate(bldg) || bsaKoreaDateStr();
        
        if (document.getElementById('inputEditBuildingInspectionType')) document.getElementById('inputEditBuildingInspectionType').value = bldg.inspectionType || '정밀안전점검';
        if (document.getElementById('inputEditBuildingInspectionYear')) document.getElementById('inputEditBuildingInspectionYear').value = bldg.inspectionYear || '2026년';
        if (document.getElementById('inputEditBuildingInspectionPeriod')) document.getElementById('inputEditBuildingInspectionPeriod').value = bldg.inspectionPeriod || '하반기';
        if (document.getElementById('inputEditBuildingStructureType')) document.getElementById('inputEditBuildingStructureType').value = bldg.structureType || '';
        if (document.getElementById('inputEditBuildingFacilityGrade')) document.getElementById('inputEditBuildingFacilityGrade').value = bldg.facilityGrade || '';
        if (document.getElementById('inputEditBuildingCompletionDate')) document.getElementById('inputEditBuildingCompletionDate').value = bldg.completionDate || '';
        if (document.getElementById('inputEditBuildingNotes')) document.getElementById('inputEditBuildingNotes').value = bldg.notes || '';
        initEditRoundDates(bldg);
        initEditDongCompletionDates(bldg);
        initEditDongGrades(bldg);
        if (typeof window.syncInspectionRoundDateInput === 'function') window.syncInspectionRoundDateInput();

        populateEditBuildingImportSources(bldg.id);
        setImportSourcePickerValue('selectEditImportSource', '', { silent: true });
        updateEditImportPreview(null);

        const fileInput = document.getElementById('inputEditBuildingDrawings');
        if (fileInput) fileInput.value = '';
        const pdfInput = document.getElementById('inputEditBuildingDrawingsPdf');
        if (pdfInput) pdfInput.value = '';

        // 도면 모드일 때만 목록 렌더 (수정 모드는 도면 섹션 숨김)
        if (mode === 'drawing') {
            renderEditDrawingPreview();
        } else {
            const preview = document.getElementById('editDrawingSortPreview');
            if (preview) preview.innerHTML = '';
        }

        modal.style.display = 'flex';
        modal.classList.add('open');

        const modalBody = modal.querySelector('.modal-body');
        if (modalBody) modalBody.scrollTop = 0;
    };

    window.closeEditBuildingModalFunc = function() {
        const modal = document.getElementById('editBuildingModal');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('open', 'edit-mode-info', 'edit-mode-drawing');
            modal.dataset.editMode = 'info';
        }
        if (window.BSA?.mobileKeyboard?.reset) window.BSA.mobileKeyboard.reset();
        if (typeof window.closeDrawingPreviewLightbox === 'function') {
            window.closeDrawingPreviewLightbox();
        }
    };

    window.closeDrawingPreviewLightbox = function() {
        const box = document.getElementById('drawingPreviewLightbox');
        if (!box) return;
        box.hidden = true;
        box.classList.remove('open');
        box.setAttribute('aria-hidden', 'true');
        const img = document.getElementById('drawingPreviewLightboxImg');
        if (img) {
            img.removeAttribute('src');
            img.hidden = true;
        }
        const empty = document.getElementById('drawingPreviewLightboxEmpty');
        if (empty) empty.hidden = true;
    };

    window.openDrawingPreviewLightbox = function(src, title) {
        const box = document.getElementById('drawingPreviewLightbox');
        if (!box) return;
        const img = document.getElementById('drawingPreviewLightboxImg');
        const empty = document.getElementById('drawingPreviewLightboxEmpty');
        const titleEl = document.getElementById('drawingPreviewLightboxTitle');
        if (titleEl) titleEl.textContent = title || '도면 미리보기';
        const usable = typeof isUsableRasterDrawingUrl === 'function'
            ? isUsableRasterDrawingUrl(src)
            : !!(src && String(src).length > 8);
        if (usable && img) {
            img.hidden = false;
            img.src = src;
            if (empty) empty.hidden = true;
        } else {
            if (img) {
                img.hidden = true;
                img.removeAttribute('src');
            }
            if (empty) empty.hidden = false;
        }
        box.hidden = false;
        box.classList.add('open');
        box.setAttribute('aria-hidden', 'false');
        box.style.display = 'flex';
    };

    window.previewEditFloorDrawing = async function(floorCode) {
        const bldg = window.currentEditingBuilding;
        if (!bldg || !floorCode) return;
        const label = (typeof window.getFloorLabelFromCode === 'function')
            ? window.getFloorLabelFromCode(floorCode)
            : floorCode;
        window.showToast?.(`${label} 도면 불러오는 중…`, 'info', 1800);
        try {
            if (typeof hydrateFloorDrawingFromCloud === 'function') {
                await hydrateFloorDrawingFromCloud(bldg, floorCode, {});
            } else if (typeof ensureOfflineRasterForFloor === 'function') {
                await ensureOfflineRasterForFloor(bldg, floorCode);
            }
        } catch (_e) { /* ignore */ }
        let src = bldg.floorDrawings && bldg.floorDrawings[floorCode];
        if (!isUsableRasterDrawingUrl(src) && bldg.floorDrawingTiers && bldg.floorDrawingTiers[floorCode]) {
            const tiers = bldg.floorDrawingTiers[floorCode];
            src = tiers['4000'] || tiers['8000'] || tiers['16000'] || Object.values(tiers).find((u) => isUsableRasterDrawingUrl(u));
        }
        if (!isUsableRasterDrawingUrl(src)) {
            window.showToast?.('이 층에 표시할 도면 이미지가 없습니다.', 'warning', 2800);
            window.openDrawingPreviewLightbox(null, `${label} 도면`);
            return;
        }
        window.openDrawingPreviewLightbox(src, `${label} (${floorCode}) 도면`);
    };

    function renderEditDrawingPreview() {
        const preview = document.getElementById('editDrawingSortPreview');
        if (!preview) return;

        const bldg = window.currentEditingBuilding;
        if (!bldg) return;

        let existingFloors = [];
        if (typeof window.getBuildingAvailableFloors === 'function') {
            existingFloors = window.getBuildingAvailableFloors(bldg) || [];
        }
        if ((!existingFloors || existingFloors.length === 0) && bldg.floorsList && bldg.floorsList.length > 0) {
            existingFloors = bldg.floorsList.slice();
        }
        if ((!existingFloors || existingFloors.length === 0) && Array.isArray(bldg.drawingFloorCodes) && bldg.drawingFloorCodes.length) {
            const fi = window.BSA && window.BSA.floorIdentity;
            existingFloors = bldg.drawingFloorCodes.map((code) => ({
                floorCode: code,
                floorLabel: (fi && typeof fi.labelFromCode === 'function')
                    ? fi.labelFromCode(code)
                    : code
            }));
        }
        if ((!existingFloors || existingFloors.length === 0) && bldg.floorDrawings) {
            existingFloors = Object.keys(bldg.floorDrawings).map(code => ({ floorCode: code, floorLabel: code }));
        }

        existingFloors = existingFloors.filter((f) => f && f.floorCode && !isDeletedDrawingFloor(bldg, f.floorCode));

        const newFiles = Array.isArray(window.selectedEditUploadedDrawings) ? window.selectedEditUploadedDrawings : [];
        const editGroups = groupDrawingItemsByFloor(newFiles);
        const existingCodeSet = new Set(existingFloors.map((f) => f && f.floorCode).filter(Boolean));
        const replacingCodes = [...new Set(newFiles.map((it) => it && it.floorCode).filter((c) => c && existingCodeSet.has(c)))];

        let html = `
            <div style="font-size:0.85rem; font-weight:800; color:#2a2a2a; margin-bottom:0.4rem; display:flex; justify-content:space-between; align-items:center;">
                <span>🖼️ 층별 도면 목록 (저장한 이름·순서 유지, ⠿ 드래그로 변경):</span>
                <span style="font-size:0.78rem; color:#64748b;">(기존 ${existingFloors.length}개 + 신규추가 ${newFiles.length}개)</span>
            </div>
        `;

        if (existingFloors.length === 0 && newFiles.length === 0) {
            html += `<div style="font-size:0.8rem; color:#a3a3a3; padding:0.6rem; text-align:center; border:1px dashed #cbd5e1; border-radius:6px;">등록된 층별 도면이 없습니다. 아래에서 파일들을 선택하여 추가해 주세요.</div>`;
        } else {
            html += `<div style="display:flex; flex-direction:column; gap:0.4rem; padding-right:4px;">`;

            // 신규추가 파일 중 같은 층으로 지정된 파일 검사 (저장 시 나중 파일이 이전 파일을 덮어씀)
            const hasUnmatched = newFiles.some(it => it.matched === false);
            const hasDuplicate = editGroups.some(g => g.entries.length > 1);
            if (hasUnmatched || hasDuplicate || replacingCodes.length > 0) {
                const warnParts = [];
                if (hasUnmatched) {
                    warnParts.push('⚠️ 파일명에서 층을 못 찾은 파일이 있습니다. 아래 목록에서 <b>층을 고르기 전에는 저장되지 않습니다</b>(파일 이름은 층 이름·번호가 될 수 없음).');
                }
                if (hasDuplicate) {
                    warnParts.push('같은 층으로 묶인 파일은 "이 파일 저장" 버튼으로 고른 파일 하나만 실제로 저장됩니다.');
                }
                if (replacingCodes.length > 0) {
                    warnParts.push('⚠️ 저장하면 기존 도면이 교체됩니다: ' + replacingCodes.map((c) => escapeHtml(c)).join(', '));
                }
                html += `<div style="font-size:0.78rem; color:#d97706; background:rgba(217,119,6,0.12); border:1px solid #d97706; border-radius:6px; padding:0.5rem 0.7rem; margin-bottom:0.4rem;">${warnParts.join('<br>')}</div>`;
            }

            if (editGroups.length > 0) {
                html += `<div class="add-drawing-preview-title">신규 도면 ${newFiles.length}개 · 저장해야 반영됩니다${editGroups.length > 1 ? ' · <span class="add-drawing-preview-drag-hint">⠿ 드래그로 순서 변경</span>' : ''}</div>`;
                html += `<div class="add-drawing-preview-list edit-drawing-new-list">`;
            }

            // Render Newly Added Drawings — 같은 층으로 인식된 파일은 한 그룹으로 묶어서 표시
            editGroups.forEach(g => {
                const willReplace = existingCodeSet.has(g.floorCode);
                if (g.entries.length === 1) {
                    const { item, idx } = g.entries[0];
                    const flagged = item.matched === false;
                    html += `
                        <div class="add-drawing-preview-row is-draggable${flagged ? ' is-warning' : ''}" data-floor-code="${escapeHtml(g.floorCode)}" style="background:${flagged ? '#fffbeb' : '#e0f2fe'}; border-color:${flagged ? '#f59e0b' : '#2a2a2a'};">
                            ${drawingPreviewDragHandleHtml(g.floorCode, item.floorLabel)}
                            <span class="add-drawing-preview-name" title="${escapeHtml(item.fileName)}">
                                <strong style="color:#1f1f1f;">[신규]</strong> ${escapeHtml(item.fileName)}
                                ${willReplace ? '<span class="edit-floor-drawing-badge" style="color:#b45309;">기존 도면 교체</span>' : '<span class="edit-floor-drawing-badge">새 층</span>'}
                            </span>
                            <select class="form-control edit-drawing-floor-select" data-idx="${idx}" style="width:auto; max-width:11rem; font-size:0.78rem; padding:0.2rem 0.4rem; flex-shrink:0;">
                                ${window.buildFloorCodeOptionsHtml(item.floorCode, existingFloors, item.floorLabel)}
                            </select>
                        </div>
                    `;
                } else {
                    const floorLabel = (g.entries[0] && g.entries[0].item && g.entries[0].item.floorLabel)
                        || window.getFloorLabelFromCode(g.floorCode);
                    html += `
                        <div class="add-drawing-preview-row is-duplicate-group is-draggable" data-floor-code="${escapeHtml(g.floorCode)}">
                            ${drawingPreviewDragHandleHtml(g.floorCode, floorLabel)}
                            <div style="width:100%; min-width:0;">
                                <div class="add-drawing-preview-title">[신규] ${escapeHtml(floorLabel)} — 파일 ${g.entries.length}개 · 저장할 파일 하나를 선택</div>
                                <div style="display:flex; flex-direction:column; gap:0.25rem;">
                                ${g.entries.map(({ item, idx }, i) => {
                                    const isFinal = i === g.entries.length - 1;
                                    return `
                                    <div style="display:flex; justify-content:space-between; align-items:center; gap:0.4rem; padding:0.2rem 0;">
                                        <span class="add-drawing-preview-name" style="color:${isFinal ? '#16a34a' : '#64748b'};" title="${escapeHtml(item.fileName)}">
                                            ${isFinal ? '✅' : '⬜'} ${escapeHtml(item.fileName)}${isFinal ? ' (저장됨)' : ''}
                                        </span>
                                        ${!isFinal ? `<button type="button" class="btn btn-sm btn-outline pick-final-edit-drawing" data-idx="${idx}" style="font-size:0.68rem; padding:0.1rem 0.5rem; flex-shrink:0;">이 파일 저장</button>` : ''}
                                        <select class="form-control edit-drawing-floor-select" data-idx="${idx}" style="width:auto; max-width:11rem; font-size:0.72rem; padding:0.15rem 0.3rem; flex-shrink:0;">
                                            ${window.buildFloorCodeOptionsHtml(item.floorCode, existingFloors, item.floorLabel)}
                                        </select>
                                    </div>`;
                                }).join('')}
                                </div>
                            </div>
                        </div>`;
                }
            });

            if (editGroups.length > 0) {
                html += `</div>`;
            }

            if (existingFloors.length > 0) {
                html += `<div class="add-drawing-preview-title" style="margin-top:0.35rem;">기존 도면 ${existingFloors.length}개</div>`;
                html += `<div class="add-drawing-preview-list edit-drawing-existing-list">`;
                existingFloors.forEach((f, idx) => {
                    const hasImg = bldg.floorDrawings && bldg.floorDrawings[f.floorCode];
                    const safeCode = escapeHtml(f.floorCode);
                    html += `
                    <div class="edit-floor-drawing-row is-viewable is-draggable" data-floor-code="${safeCode}" role="button" tabindex="0" title="클릭하여 도면 보기">
                        ${drawingPreviewDragHandleHtml(f.floorCode, f.floorLabel)}
                        <span class="edit-floor-drawing-meta">
                            <strong style="color:#2a2a2a;">[기존 ${idx + 1}]</strong> 🏢 ${escapeHtml(f.floorLabel || f.floorCode)}
                            ${hasImg
                                ? '<span class="edit-floor-drawing-badge">✓ 도면 · 눌러서 보기</span>'
                                : '<span class="edit-floor-drawing-badge">눌러서 도면 불러오기</span>'}
                        </span>
                        <span class="edit-floor-drawing-actions">
                        <button type="button" class="btn btn-sm btn-outline edit-floor-drawing-replace" data-floor-code="${safeCode}" title="이 층 도면을 새 파일로 바꾸기 — 파일 이름은 상관없음, 층 이름·결함은 그대로 (도면 저장을 눌러야 반영)">
                            <i class="fa-solid fa-arrow-right-arrow-left"></i> 파일로 교체
                        </button>
                        <button type="button" class="btn btn-sm btn-outline edit-floor-drawing-rename" data-floor-code="${safeCode}" title="층 이름 바꾸기 (도면·결함은 그대로)">
                            <i class="fa-solid fa-pen"></i> 이름
                        </button>
                        <button type="button" class="btn btn-sm btn-outline edit-floor-drawing-delete" style="border-color:#ef4444; color:#ef4444;" data-floor-code="${safeCode}">
                            <i class="fa-solid fa-trash"></i> 도면 삭제
                        </button>
                        </span>
                    </div>
                `;
                });
                html += `</div>`;
            }

            html += `</div>`;
        }

        preview.innerHTML = html;

        preview.querySelectorAll('.edit-floor-drawing-row').forEach((row) => {
            const openView = () => {
                const code = row.getAttribute('data-floor-code');
                if (code && typeof window.previewEditFloorDrawing === 'function') {
                    window.previewEditFloorDrawing(code);
                }
            };
            row.addEventListener('click', (e) => {
                if (e.target.closest('.edit-floor-drawing-delete') || e.target.closest('.edit-floor-drawing-rename') || e.target.closest('.edit-floor-drawing-replace')) return;
                if (e.target.closest('.add-drawing-drag-handle')) return;
                openView();
            });
            row.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openView();
                }
            });
        });
        if (existingFloors.length) markDrawinglessFloorsInEditPreview(bldg, existingFloors);
        // 2026-11-02 기존 층 1:1 교체: 파일 이름과 상관없이 이 층에 새 파일을 짝지운다(같은 층의 대기 파일은 이것 하나로 바뀜)
        preview.querySelectorAll('.edit-floor-drawing-replace').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const code = btn.getAttribute('data-floor-code');
                const target = existingFloors.find((f) => f && f.floorCode === code);
                if (!code || !target) return;
                const picker = document.createElement('input');
                picker.type = 'file';
                picker.accept = 'image/*,application/pdf,.pdf,.dxf';
                picker.addEventListener('change', () => {
                    const file = (picker.files || [])[0];
                    if (!file) return;
                    const item = assignDrawingUploadItems([file], [])[0];
                    item.floorCode = code;
                    item.floorLabel = target.floorLabel || window.getFloorLabelFromCode(code);
                    item.rank = window.getFloorRankFromCode(code);
                    item.matched = true;
                    window.selectedEditUploadedDrawings = (window.selectedEditUploadedDrawings || [])
                        .filter((it) => !it || it.floorCode !== code).concat([item]);
                    window.editDrawingPreviewManualOrder = true;
                    renderEditDrawingPreview();
                    window.showToast?.(`${item.floorLabel}에 "${file.name}"을(를) 짝지었습니다. 아래 「도면 저장」을 눌러야 교체됩니다.`, 'info', 4200);
                });
                picker.click();
            });
        });
        preview.querySelectorAll('.edit-floor-drawing-rename').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const code = btn.getAttribute('data-floor-code');
                if (code && await window.renameFloorDisplayName(window.currentEditingBuilding, code)) renderEditDrawingPreview();
            });
        });
        preview.querySelectorAll('.edit-floor-drawing-delete').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const code = btn.getAttribute('data-floor-code');
                if (code && typeof window.deleteExistingFloorDrawing === 'function') {
                    window.deleteExistingFloorDrawing(code);
                }
            });
        });

        const editExistingList = preview.querySelector('.edit-drawing-existing-list');
        if (editExistingList && existingFloors.length > 1) {
            bindDrawingPreviewListDrag(editExistingList, '.edit-floor-drawing-row.is-draggable', (floorCodes) => {
                const b = window.currentEditingBuilding;
                if (!b || !Array.isArray(b.floorsList)) return;
                const byCode = {};
                b.floorsList.forEach((f) => { if (f && f.floorCode) byCode[f.floorCode] = f; });
                const next = [];
                floorCodes.forEach((code) => {
                    if (byCode[code]) next.push(byCode[code]);
                });
                b.floorsList.forEach((f) => {
                    if (f && f.floorCode && !floorCodes.includes(f.floorCode)) next.push(f);
                });
                b.floorsList = next;
                markFloorOrderManual(b, true);
                b.drawingFloorCodes = next.map((f) => f.floorCode).filter(Boolean);
                if (typeof markBuildingMetaDirty === 'function') markBuildingMetaDirty(b);
                // 2026-11-13 「도면 순서를 바꿔도 몇 번 해야 바뀐다」: 수정 창이 연 건물이 동기화로 새 사본으로 바뀌어 있으면
                // 순서가 옛 사본에만 적혀 저장·점검층 목록에 안 들어갔다 — 지금 쓰는 건물에도 같이 넣고 바로 저장한다
                copyFloorOrderToLiveBuildings(b);
                saveStateToLocalStorage();
                if (window.state.currentBuildingId === b.id) {
                    populateFloorSelectDropdown(window.state.currentBuilding || b);
                }
                renderEditDrawingPreview();
            });
        }

        const editNewList = preview.querySelector('.edit-drawing-new-list');
        if (editNewList && editGroups.length > 1) {
            bindDrawingPreviewListDrag(editNewList, '.add-drawing-preview-row.is-draggable', (floorCodes) => {
                window.selectedEditUploadedDrawings = reorderDrawingItemsByFloorOrder(
                    window.selectedEditUploadedDrawings || [],
                    floorCodes
                );
                window.editDrawingPreviewManualOrder = true;
                renderEditDrawingPreview();
            });
        }

        preview.querySelectorAll('.edit-drawing-floor-select').forEach(sel => {
            sel.addEventListener('change', async (ev) => {
                const idx = parseInt(ev.target.dataset.idx, 10);
                const item = (window.selectedEditUploadedDrawings || [])[idx];
                if (!item) return;
                const picked = ev.target.value;
                await applyFloorSelectValue(item, picked);
                // 2026-12-07 직접 입력한 이름이 「다른 이름으로 보이는 층」의 처음 등록 이름이면 그 층을 덮어쓰지 않고 새 층으로
                // (예전엔 「부대시설」을 입력해도 그 층의 지금 이름 「외부…」로 바뀌며 교체 대상이 됐다)
                if (picked === '__CUSTOM_FLOOR__') {
                    const clash = existingFloors.find((f) => f && f.floorCode === item.floorCode);
                    if (clash && clash.floorLabel && clash.floorLabel !== item.floorLabel) {
                        const used = existingFloors.map((f) => f && f.floorCode).concat(usedFloorCodesFromItems(
                            (window.selectedEditUploadedDrawings || []).filter((it) => it !== item)));
                        item.floorCode = window.BSA.floorIdentity.uniquifyCustomFloorCode(item.floorCode, used);
                    }
                }
                // 기존 층에 짝지었으면 그 층의 현재 이름(바꿔 둔 이름·외부 이름)을 그대로 쓴다
                const hit = existingFloors.find((f) => f && f.floorCode === item.floorCode);
                if (hit && hit.floorLabel) item.floorLabel = hit.floorLabel;
                renderEditDrawingPreview();
            });
        });
        preview.querySelectorAll('.pick-final-edit-drawing').forEach(btn => {
            btn.addEventListener('click', (ev) => {
                const idx = parseInt(ev.currentTarget.dataset.idx, 10);
                const arr = window.selectedEditUploadedDrawings || [];
                const item = arr[idx];
                if (!item) return;
                arr.splice(idx, 1);
                arr.push(item); // 배열 맨 뒤로 보내면 저장 루프에서 이 파일이 마지막으로 처리되어 실제로 저장됨
                renderEditDrawingPreview();
            });
        });
    }

    /** 도면도 마킹도 없는 층을 건물 층 목록에서 뺀다(묘비 남김 — 동기화로 되살아나지 않게) */
    function removeDrawinglessFloorFromBuilding(bldg, floorCode) {
        if (!bldg || !floorCode) return;
        rememberDeletedDrawingFloor(bldg, floorCode);
        if (bldg.floorsList) bldg.floorsList = bldg.floorsList.filter((f) => f && f.floorCode !== floorCode);
        if (Array.isArray(bldg.drawingFloorCodes)) bldg.drawingFloorCodes = bldg.drawingFloorCodes.filter((c) => c !== floorCode);
        const fk = `${bldg.id}_${floorCode}`;
        ['defects', 'ndtData', 'ndtDisplacementGroups'].forEach((m) => {
            const map = window.state[m];
            if (map && Array.isArray(map[fk]) && map[fk].length === 0) delete map[fk];
        });
        stripDeletedDrawingFloorsFromBuilding(bldg);
        bldg._pendingCloudSync = true;
        if (typeof markBuildingMetaDirty === 'function') markBuildingMetaDirty(bldg);
    }

    /**
     * 2026-11-09 자동 정리 전용: 이 기기의 층 목록에서만 뺀다. 묘비를 남기지 않고 서버에도 안 올린다.
     * 「지금 서버에 도면이 없다」는 건 다른 기기가 아직 올리는 중(약한 신호·업로드 실패 재시도)일 수도 있다.
     * 예전엔 여기서 묘비를 남겨 동기화로 퍼졌고, 도면을 넣은 기기까지 그 층을 지워 「저장했는데 다 사라짐」이 됐다.
     * 도면이 나중에 올라오면 서버 층 목록과 합쳐져 다시 보인다. 진짜로 지우는 건 사용자가 누르는 「빈 층 정리」뿐.
     */
    /** 2026-11-27 이 기기에서 자동으로 뺀 도면 없는 층 기억(localStorage). 「bldgId_floorCode」 집합 */
    function loadDrawinglessHiddenFloors() {
        if (window._bsaDrawinglessHidden) return window._bsaDrawinglessHidden;
        const set = new Set();
        try {
            const arr = JSON.parse(localStorage.getItem('bsa_drawingless_floors_hidden_v1') || '[]');
            if (Array.isArray(arr)) arr.forEach((k) => { if (typeof k === 'string') set.add(k); });
        } catch (_e) { /* 저장소 못 쓰면 이번 실행 동안만 기억 */ }
        window._bsaDrawinglessHidden = set;
        return set;
    }

    function isDrawinglessFloorHiddenOnThisDevice(bldgId, floorCode) {
        return loadDrawinglessHiddenFloors().has(`${bldgId}_${floorCode}`);
    }

    function setDrawinglessFloorsHiddenOnThisDevice(bldgId, floorCodes, hidden) {
        const set = loadDrawinglessHiddenFloors();
        let changed = false;
        (floorCodes || []).forEach((fc) => {
            const k = `${bldgId}_${fc}`;
            if (hidden && !set.has(k)) { set.add(k); changed = true; }
            if (!hidden && set.delete(k)) changed = true;
        });
        if (!changed) return;
        try { localStorage.setItem('bsa_drawingless_floors_hidden_v1', JSON.stringify(Array.from(set).slice(-2000))); } catch (_e) { /* ignore */ }
    }

    function hideDrawinglessFloorOnThisDevice(bldg, floorCode) {
        if (!bldg || !floorCode) return;
        if (bldg.floorsList) bldg.floorsList = bldg.floorsList.filter((f) => f && f.floorCode !== floorCode);
        if (Array.isArray(bldg.drawingFloorCodes)) bldg.drawingFloorCodes = bldg.drawingFloorCodes.filter((c) => c !== floorCode);
        const tiers = bldg.floorDrawingTiers && bldg.floorDrawingTiers[floorCode];
        if (tiers && !Object.values(tiers).some(Boolean)) delete bldg.floorDrawingTiers[floorCode]; // 빈 칸이 남으면 층 목록이 바로 다시 읽는다
    }

    /** 방금 넣은 도면 중 서버에 못 올라간 층 이름 목록 */
    function floorsNotYetOnServer(bldg, items) {
        const synced = ensureCloudSyncedDrawingKeys();
        const seen = new Set();
        const out = [];
        (items || []).forEach((it) => {
            if (!it || !it.file || !it.floorCode || seen.has(it.floorCode)) return;
            seen.add(it.floorCode);
            if (!synced.has(`${bldg.id}_${it.floorCode}`)) out.push(it.floorLabel || it.floorCode);
        });
        return out;
    }

    /** 도면 저장이 끝났다는 안내. floors: 아직 서버에 안 올라간 층 — 온라인이면 뒤에서 올리는 중이라 기다릴 필요가 없다 */
    function showDrawingsSavedToast(name, floors, okText) {
        if (!floors.length) { window.showToast(okText, 'success'); return; }
        if (navigator.onLine === false) { showDrawingsNotOnServerWarning(name, floors); return; }
        window.showToast(`${okText}\n도면 ${floors.length}개 층은 뒤에서 서버에 올리는 중입니다 — 바로 작업하셔도 됩니다.`, 'success', 5000);
    }
    function showDrawingsNotOnServerWarning(name, floors) {
        window.showToast(`'${name}' 도면 ${floors.length}개 층이 서버에 아직 안 올라갔습니다: ${floors.join(', ')}\n이 기기에 보관 중이며 인터넷이 되면 자동으로 다시 올립니다.`, 'warning', 9000);
    }

    /** 클라우드 도면 확인: true(있음) / false(확실히 없음) / null(모름 — 오프라인·오류). 모르면 지우지 않는다 */
    async function probeFloorDrawingOnCloud(bldg, floorCode) {
        if (!db || !window.state.companyId || !bldg || !bldg.id) return null;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
        const docId = `${bldg.id}_${floorCode}`;
        try {
            const company = db.collection('safety_app').doc(getCompanyDocId());
            const [r, p, t] = await Promise.all([
                company.collection('floorDrawings').doc(docId).get(),
                company.collection('floorDrawingPdfs').doc(docId).get(),
                company.collection('floorDrawingTiers').doc(floorDrawingTierCloudDocId(bldg.id, floorCode, 4000)).get()
            ]);
            return !!(r.exists || p.exists || t.exists);
        } catch (e) {
            console.warn('도면 없는 층 확인 실패:', docId, e);
            return null;
        }
    }

    /** 수정창 기존 층 중 도면이 확실히 없는 층 → [{floorCode, label, defects, ndt}] */
    async function findDrawinglessFloors(bldg, floors) {
        const out = [];
        for (const f of (floors || [])) {
            if (!f || !f.floorCode || floorHasDrawingData(bldg, f.floorCode)) continue;
            const idbKey = `${bldg.id}_${f.floorCode}`;
            let local = null;
            try {
                const [t4000, raster] = await Promise.all([
                    idbGetFloorDrawingTier(bldg.id, f.floorCode, 4000),
                    idbGet('floorDrawings', idbKey)
                ]);
                local = isUsableRasterDrawingUrl(t4000) || isUsableRasterDrawingUrl(raster);
            } catch (_e) { local = null; }
            if (local) continue;
            const cloud = await probeFloorDrawingOnCloud(bldg, f.floorCode);
            if (cloud !== false) continue;
            const mk = countFloorMarkings(bldg.id, f.floorCode);
            out.push({ floorCode: f.floorCode, label: f.floorLabel || f.floorCode, defects: mk.defects, ndt: mk.ndt });
        }
        return out;
    }
    window.findDrawinglessFloors = findDrawinglessFloors;

    /**
     * 2026-10-14 도면 없는 층 자동 정리(건물 진입·수정창 열 때). 「도면 없으면 층도 없다」.
     * 지우는 층 = 이 기기(메모리·IDB)에도 클라우드(그림·PDF·4000 티어)에도 도면이 확실히 없고 마킹·비파괴도 없는 층.
     * 오프라인·조회 실패·시간 초과면 아무것도 안 지운다. 마킹 있는 층은 수정창에 「도면 없음」으로만 보인다.
     */
    async function autoRemoveDrawinglessFloors(bldg, opts) {
        const o = opts || {};
        if (!bldg || !bldg.id) return [];
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return [];
        if (!db || !window.state.companyId) return [];
        // 이미 숨긴 층도 다시 본다 — 그사이 다른 기기가 도면을 올렸으면 숨김을 푼다
        const floors = window.getBuildingAvailableFloors(bldg, { includeHiddenDrawingless: true }) || [];
        if (!floors.length) return [];
        const stampOf = (fc) => Math.max(0, ...(window.state.buildings || []).concat(bldg).filter((b) => b && b.id === bldg.id)
            .map((b) => Number(b.floorPdfUpdatedAt && b.floorPdfUpdatedAt[fc]) || 0));
        const stampAtStart = new Map(floors.map((f) => [f.floorCode, stampOf(f.floorCode)]));
        let empty = null;
        try {
            empty = await Promise.race([
                findDrawinglessFloors(bldg, floors),
                new Promise((res) => setTimeout(() => res(null), o.timeoutMs || 8000))
            ]);
        } catch (_e) { empty = null; }
        if (!Array.isArray(empty)) return [];
        // 확인하는 사이 다른 기기의 새 도면이 올라온 층은 빼지 않는다
        const removable = empty.filter((e) => !e.defects && !e.ndt && stampOf(e.floorCode) === stampAtStart.get(e.floorCode));
        const removableSet = new Set(removable.map((e) => e.floorCode));
        const nowHasDrawing = floors.map((f) => f.floorCode)
            .filter((fc) => isDrawinglessFloorHiddenOnThisDevice(bldg.id, fc) && !removableSet.has(fc));
        if (nowHasDrawing.length) setDrawinglessFloorsHiddenOnThisDevice(bldg.id, nowHasDrawing, false);
        if (!removable.length) return [];
        removable.forEach((e) => hideDrawinglessFloorOnThisDevice(bldg, e.floorCode));
        if (state.currentBuildingId === bldg.id && removable.some((e) => e.floorCode === state.currentFloor)) {
            state.currentFloor = '';
        }
        console.info('[floor] 도면 없는 층 자동 정리:', bldg.id, removable.map((e) => e.floorCode));
        // 2026-11-27 이 기기에서만 빼고 기억은 안 해서, 서버 층 목록과 합쳐질 때마다 점검 층 목록에 다시 들어오고
        // 수정창을 열 때마다 같은 알림이 떴다 → 뺀 층을 이 기기에 기억해 층 목록에서 계속 거르고, 처음 뺄 때만 알린다
        const fresh = removable.filter((e) => !isDrawinglessFloorHiddenOnThisDevice(bldg.id, e.floorCode));
        setDrawinglessFloorsHiddenOnThisDevice(bldg.id, removable.map((e) => e.floorCode), true);
        if (!o.silent && fresh.length && typeof window.showToast === 'function') {
            window.showToast(`도면 없는 층을 목록에서 뺐습니다: ${fresh.map((e) => e.label).join(', ')}`, 'info', 4000);
        }
        return removable.map((e) => e.floorCode);
    }
    window.autoRemoveDrawinglessFloors = autoRemoveDrawinglessFloors;

    /**
     * 2026-12-17 「도면 없는 층」으로 이 기기에서 숨긴 층에 다른 기기의 도면이 올라왔다(서버 도면 시각이 커짐) — 바로 다시 보인다.
     * 도면은 건물 정보보다 늦게 올라가서, 그사이 건물에 들어간 기기는 새 층을 숨긴 채 나갔다 들어와야 보였다.
     */
    function showFloorsWithNewDrawing(localBldg, serverBldg) {
        const at = (b, fc) => Number(b && b.floorPdfUpdatedAt && b.floorPdfUpdatedAt[fc]) || 0;
        const id = serverBldg && serverBldg.id;
        const back = Object.keys((serverBldg && serverBldg.floorPdfUpdatedAt) || {})
            .filter((fc) => isDrawinglessFloorHiddenOnThisDevice(id, fc) && at(serverBldg, fc) > at(localBldg, fc));
        if (!back.length) return;
        setDrawinglessFloorsHiddenOnThisDevice(id, back, false);
        setTimeout(() => { // 합치기가 끝난 뒤 층 목록을 다시 그린다
            const live = (window.state.buildings || []).find((b) => b && b.id === id);
            if (live && window.state.currentBuildingId === id) populateFloorSelectDropdown(live);
        }, 0);
    }

    let _drawinglessCheckToken = 0;
    async function markDrawinglessFloorsInEditPreview(bldg, floors) {
        const token = ++_drawinglessCheckToken;
        const empty = await findDrawinglessFloors(bldg, floors);
        if (token !== _drawinglessCheckToken || window.currentEditingBuilding !== bldg) return;
        const preview = document.getElementById('editDrawingSortPreview');
        if (!preview) return;
        empty.forEach((e) => {
            const row = preview.querySelector(`.edit-floor-drawing-row[data-floor-code="${CSS.escape(e.floorCode)}"] .edit-floor-drawing-badge`);
            if (row) {
                row.textContent = (e.defects || e.ndt) ? `⚠️ 도면 없음 · 마킹 ${e.defects + e.ndt}건 — 도면을 다시 넣거나 삭제` : '⚠️ 도면 없음';
                row.style.color = '#dc2626';
            }
        });
        const removable = empty.filter((e) => !e.defects && !e.ndt);
        let bar = preview.querySelector('.edit-drawingless-floor-bar');
        if (!empty.length) { if (bar) bar.remove(); return; }
        if (!bar) {
            bar = document.createElement('div');
            bar.className = 'edit-drawingless-floor-bar';
            bar.style.cssText = 'font-size:0.78rem; color:#b91c1c; background:rgba(220,38,38,0.08); border:1px solid #ef4444; border-radius:6px; padding:0.45rem 0.6rem; margin:0.35rem 0; display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap;';
            const list = preview.querySelector('.edit-drawing-existing-list');
            if (list) list.parentElement.insertBefore(bar, list); else preview.appendChild(bar);
        }
        const withMarks = empty.length - removable.length;
        bar.innerHTML = `<span>도면 없는 층 ${empty.length}개${withMarks ? ` (마킹 있는 ${withMarks}개는 자동으로 안 지움)` : ''}</span>`
            + (removable.length ? `<button type="button" class="btn btn-sm btn-outline" style="border-color:#ef4444; color:#ef4444; font-size:0.72rem; padding:0.1rem 0.5rem;">빈 층 ${removable.length}개 정리</button>` : '');
        const btn = bar.querySelector('button');
        if (btn) btn.addEventListener('click', async () => {
            const names = removable.map((e) => e.label).join(', ');
            if (!await window.appConfirm(`도면도 마킹도 없는 층을 목록에서 뺄까요?\n${names}`)) return;
            removable.forEach((e) => removeDrawinglessFloorFromBuilding(bldg, e.floorCode));
            if (state.currentBuildingId === bldg.id && removable.some((e) => e.floorCode === state.currentFloor)) {
                const avail = window.getBuildingAvailableFloors(bldg);
                if (avail[0] && typeof loadFloorDrawing === 'function') loadFloorDrawing(avail[0].floorCode);
            }
            if (typeof populateFloorSelectDropdown === 'function') populateFloorSelectDropdown(bldg);
            saveStateToLocalStorage();
            if (typeof scheduleSyncToFirebase === 'function') scheduleSyncToFirebase();
            renderEditDrawingPreview();
            window.showToast?.(`빈 층 ${removable.length}개를 정리했습니다.`, 'success', 2600);
        });
    }

    /**
     * 2026-12-13 [B52] 층 도면 삭제 때 그 층 도면에 딸린 설정(그리드선·출력 자르기 결함/비파괴·도면 어둡게)을 「없음」으로.
     * 같은 층에 새 도면을 넣으면 옛 설정이 덮였다. 회사 설정은 칸별 병합(merge)이라 키를 지우면 서버 값이 되살아나므로
     * 키를 지우지 않고 「없음」 값(null·0)을 넣는다(setFloorPrintCrop·setFloorDrawingDarken과 같은 규칙).
     */
    function clearFloorDrawingSettingsForDelete(buildingId, floorCode) {
        if (!buildingId || !floorCode) return;
        const key = (typeof getFloorMapStyleKey === 'function') ? getFloorMapStyleKey(buildingId, floorCode) : `${buildingId}_${floorCode}`;
        const st = window.state;
        if (st.floorGridLines && typeof st.floorGridLines === 'object' && st.floorGridLines[key]) st.floorGridLines[key] = null;
        if (st.floorPrintCrops && typeof st.floorPrintCrops === 'object') {
            [key, key + '#ndt'].forEach((k) => { if (st.floorPrintCrops[k]) st.floorPrintCrops[k] = null; });
        }
        if (st.floorDrawingDarken && typeof st.floorDrawingDarken === 'object' && Number(st.floorDrawingDarken[key]) > 0) {
            st.floorDrawingDarken[key] = 0;
        }
    }
    window.clearFloorDrawingSettingsForDelete = clearFloorDrawingSettingsForDelete;

    window.deleteExistingFloorDrawing = async function(floorCode) {
        const bldg = window.currentEditingBuilding;
        if (!bldg || !floorCode) return;

        const floorKey = `${bldg.id}_${floorCode}`;
        const defectCount = ((window.state.defects && window.state.defects[floorKey]) || []).length;
        const ndtCount = ((window.state.ndtData && window.state.ndtData[floorKey]) || []).length;
        // 2026-12-13 [B52] 부동침하·부재처짐 측정 구역도 같이 지워지므로 경고에 센다(구역만 있는 층이 경고 없이 지워졌다)
        const dispGroupCount = ((window.state.ndtDisplacementGroups && window.state.ndtDisplacementGroups[floorKey]) || []).length;
        const label = (typeof window.getFloorLabelFromCode === 'function')
            ? window.getFloorLabelFromCode(floorCode)
            : floorCode;
        let msg = `정말 ${label} (${floorCode}) 도면을 삭제할까요?`;
        const lost = [];
        if (defectCount > 0) lost.push(`마킹 ${defectCount}건`);
        if (ndtCount > 0) lost.push(`비파괴 ${ndtCount}건`);
        if (dispGroupCount > 0) lost.push(`부동침하·부재처짐 구역 ${dispGroupCount}개`);
        if (lost.length) {
            msg += `\n\n이 층의 ${lost.join(', ')}도 함께 삭제됩니다.`;
            // 2026-12-13 [U32] 지워도 되살릴 길이 있다는 것을 미리 알린다
            msg += '\n\n지우기 직전 내용은 이 기기에 자동 백업됩니다. 실수로 지웠으면 같은 층에 도면을 다시 넣은 뒤 '
                + '상태조사표의 「층 도면 삭제 전으로 되살리기」로 마킹·비파괴를 되살릴 수 있습니다(이 기기에서만).';
        }
        if (!await window.confirmDelete(msg, { holdMs: 2000 })) return;

        // 마킹·비파괴를 지우기 전에 이 층을 기기에 남긴다. 실패해도 삭제는 막지 않는다.
        let drawingDeleteSnaps = [];
        if (typeof snapshotBeforeBulkOp === 'function') {
            drawingDeleteSnaps = await snapshotBeforeBulkOp('층 도면 삭제', [floorKey]);
        }

        // 동기화·hydrate가 클라우드/IDB에서 되살리기 전에 tombstone을 먼저 남긴다
        rememberDeletedDrawingFloor(bldg, floorCode);
        // 클라우드·IDB 정리가 끝날 때까지는 남아 있는 도면이 "증거"가 되면 안 된다.
        // (b924940이 이 가드를 만들었지만 넣는 곳이 없어 동작하지 않았다)
        _sessionDeletingDrawingFloors.add(floorKey);
        bldg._pendingCloudSync = true;

        if (bldg.floorDrawings && bldg.floorDrawings[floorCode]) {
            delete bldg.floorDrawings[floorCode];
        }
        if (bldg.floorDrawingPdfs && bldg.floorDrawingPdfs[floorCode]) {
            delete bldg.floorDrawingPdfs[floorCode];
        }
        if (bldg.floorDrawingTiers && bldg.floorDrawingTiers[floorCode]) {
            delete bldg.floorDrawingTiers[floorCode];
        }
        if (bldg.floorDrawingSources && bldg.floorDrawingSources[floorCode]) {
            delete bldg.floorDrawingSources[floorCode];
        }
        clearLocalDrawingPersistFlags(bldg.id, floorCode);
        await clearFloorDrawingTierCacheForFloor(bldg.id, floorCode, true);
        clearFloorDrawingRotation(bldg.id, floorCode);
        clearFloorDrawingSettingsForDelete(bldg.id, floorCode); // [B52] 그리드선·출력 자르기·어둡게
        if (typeof invalidateCloudDrawingFloorCodesCache === 'function') {
            invalidateCloudDrawingFloorCodesCache(bldg);
        }

        const defects = (window.state.defects && window.state.defects[floorKey]) || [];
        if (defects.length) {
            defects.slice().forEach((d) => {
                if (!d || !d.id) return;
                if (typeof trackDefectDeletion === 'function') trackDefectDeletion(floorKey, d.id, d, { wallClock: true });
                if (typeof deleteAllPhotosForDefect === 'function') {
                    try { deleteAllPhotosForDefect(d, { deferCloudFloorKey: floorKey }); } catch (_e) { /* ignore */ }
                }
            });
            delete window.state.defects[floorKey];
        }

        const ndtItems = (window.state.ndtData && window.state.ndtData[floorKey]) || [];
        if (ndtItems.length) {
            ndtItems.slice().forEach((item) => {
                if (!item || !item.id) return;
                if (typeof trackNdtDeletion === 'function') trackNdtDeletion(floorKey, item.id, item, { wallClock: true });
            });
            delete window.state.ndtData[floorKey];
            // 층 삭제 전 자동 백업으로 되살릴 수 있으니 이 기기 사본은 남기고 클라우드만 정리
            releaseStrengthPhotosOfItems(bldg.id, ndtItems.slice(), { keepLocal: true, deferCloudFloorKey: floorKey });
        }
        if (window.state.ndtDisplacementGroups && window.state.ndtDisplacementGroups[floorKey]) {
            // 부동침하·부재처짐 구역도 묘비를 남긴다 — 안 남기면 서버에 있던 구역이 다음 동기화에서
            // 되살아난다(2026-09-21 감사). 구역 묘비는 비파괴 핀과 같은 deletedNdtIds를 쓴다.
            const removedGroups = (window.state.ndtDisplacementGroups[floorKey] || []).slice();
            removedGroups.forEach((g) => {
                if (g && g.id && typeof trackNdtDeletion === 'function') trackNdtDeletion(floorKey, g.id, g, { wallClock: true });
            });
            delete window.state.ndtDisplacementGroups[floorKey];
            // 구역 현장 사진 — 비파괴 항목과 같이 이 기기 사본은 남기고 클라우드만 정리
            releaseStrengthPhotosOfItems(bldg.id, removedGroups, { keepLocal: true, deferCloudFloorKey: floorKey });
        }

        // 가이드·개수 점·메모·부재·평가 구역도 묘비와 함께 지운다 — 같은 층에 새 도면을 넣으면
        // 옛 표시가 새 도면 위에 엉뚱하게 되살아났다(2026-10-13)
        try {
            window.BSA?.drawingResize?.purgeFloorMarkings?.(window.state, floorKey, window.BSA, Date.now());
        } catch (e) { console.warn('층 표시 정리 실패:', floorKey, e); }

        if (bldg.floorsList) {
            bldg.floorsList = bldg.floorsList.filter((f) => f.floorCode !== floorCode);
        }
        if (Array.isArray(bldg.drawingFloorCodes)) {
            bldg.drawingFloorCodes = bldg.drawingFloorCodes.filter((c) => c !== floorCode);
        }
        stripDeletedDrawingFloorsFromBuilding(bldg);
        // 목록 쪽 건물 객체가 따로 있으면(동기화가 바꿔 끼움) 거기에도 삭제를 그대로 넣는다
        mirrorFloorTombstoneToLiveBuildings(bldg, floorCode);
        // 2026-12-17 마킹 삭제 기록도 서버 층에 올린다 — 안 올려서 지운 층의 마킹이 서버에 숨어 있다가 다시 나타났다
        markFloorKeyDirty(floorKey);
        const floorDeletedAt = Number(bldg.deletedDrawingFloorAt && bldg.deletedDrawingFloorAt[floorCode]) || 0;
        noteFloorDeletedHere(floorKey, floorDeletedAt);

        if (window.state.currentBuildingId === bldg.id && window.state.currentFloor === floorCode) {
            const avail = (typeof window.getBuildingAvailableFloors === 'function')
                ? window.getBuildingAvailableFloors(bldg) : (bldg.floorsList || []);
            const next = (avail[0] && avail[0].floorCode) || '1F';
            window.state.currentFloor = next;
            if (typeof loadFloorDrawing === 'function' && next !== floorCode) {
                try { loadFloorDrawing(next); } catch (_e) { /* ignore */ }
            }
        }

        if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') {
            discardStalePendingRemoteAfterLocalPinEdit();
        }
        if (typeof populateFloorSelectDropdown === 'function') populateFloorSelectDropdown(bldg);
        if (typeof saveStateToLocalStorage === 'function') saveStateToLocalStorage();
        // 작업 직후 상태 — 되살리기가 "이 삭제가 지운 것"만 골라내는 기준
        if (typeof recordAfterBulkOp === 'function') recordAfterBulkOp(drawingDeleteSnaps);
        if (typeof drawCanvas === 'function') drawCanvas();
        if (typeof renderSurveyTable === 'function') renderSurveyTable();
        renderEditDrawingPreview();

        window.showLoading?.(`${label} 도면 삭제 중...`);
        try {
            await Promise.all([
                idbDelete('floorDrawings', floorKey),
                idbDelete('floorDrawingPdfs', floorKey),
                idbDelete('floorDrawingSources', floorKey)
            ]);
        } catch (e) {
            console.warn('도면 삭제 정리 실패:', floorKey, e);
        } finally {
            // 2026-12-17 서버 도면은 여기서 지우지 않는다 — 이 기기가 모르던 작업이 서버 층에 있으면 층이 되살아나는데, 도면만 먼저
            // 지워져 마킹만 떠 있는 빈 층이 됐다. 다음 동기화가 서버 층을 합쳐 확인한 뒤 지운다(purgeDeletedFloorDrawings).
            queueDeletedFloorDrawingPurge(floorKey, floorDeletedAt);
            _sessionDeletingDrawingFloors.delete(floorKey);
            clearPendingDrawingUpload(floorKey);
            if (window._cloudSyncedPdfKeys) window._cloudSyncedPdfKeys.delete(floorKey);
            if (window._cloudSyncedDrawingKeys) window._cloudSyncedDrawingKeys.delete(floorKey);
            if (window._cloudSyncedTierKeys) {
                (window.FLOOR_DRAWING_TIER_DIMS || [4000, 8000, 16000]).forEach((d) => {
                    window._cloudSyncedTierKeys.delete(`${bldg.id}_${floorCode}_${d}`);
                });
            }
            if (typeof window.resetLoadingOverlay === 'function') window.resetLoadingOverlay();
            else if (typeof window.hideLoading === 'function') window.hideLoading();
        }
        // 클라우드 정리를 기다리는 사이 동기화가 목록 객체를 또 바꿨을 수 있다 — 한 번 더 맞추고 저장
        mirrorFloorTombstoneToLiveBuildings(bldg, floorCode);
        markFloorKeyDirty(floorKey); // 정리하는 사이 동기화가 지나갔어도 남은 작업이 있는지 한 번 더 본다
        if (typeof saveStateToLocalStorage === 'function') saveStateToLocalStorage();

        if (typeof scheduleSyncToFirebase === 'function') scheduleSyncToFirebase();
        else if (typeof syncStateToFirebase === 'function') syncStateToFirebase();
        window.showToast?.(`${label} 도면·마킹을 삭제했습니다.`, 'success', 3200);
    };

    // Handling Additional Drawing File Selection
    // 이미지 입력과 PDF 입력, 두 개의 <input type=file>에서 선택한 파일을 같은 목록에 누적
    function handleEditBuildingFilesSelected(files) {
        if (files.length === 0) return;

        const bldg = window.currentEditingBuilding;
        const used = [];
        ((bldg && bldg.floorsList) || []).forEach((f) => {
            if (f && f.floorCode && !isDeletedDrawingFloor(bldg, f.floorCode)) used.push(f.floorCode);
        });
        usedFloorCodesFromItems(window.selectedEditUploadedDrawings).forEach((c) => used.push(c));

        const parsedItems = assignDrawingUploadItems(files, used);
        // 2026-12-12 빈 층 화면의 「이 층 도면 바로 올리기」로 고른 파일 1개 = 그 층(파일 이름과 상관없이)
        const targetFloor = window._editDrawingTargetFloor;
        window._editDrawingTargetFloor = null;
        if (targetFloor && parsedItems.length === 1 && bldg) {
            const fl = (bldg.floorsList || []).find((f) => f && f.floorCode === targetFloor);
            parsedItems[0].floorCode = targetFloor;
            parsedItems[0].floorLabel = (fl && fl.floorLabel) || window.getFloorLabelFromCode(targetFloor, bldg) || targetFloor;
            parsedItems[0].matched = true;
        }

        window.selectedEditUploadedDrawings = (window.selectedEditUploadedDrawings || []).concat(parsedItems);
        const hasUnmatched = parsedItems.some((it) => it.matched === false);
        if (hasUnmatched) {
            window.editDrawingPreviewManualOrder = true;
            if (bldg) markFloorOrderManual(bldg, true);
        } else if (!window.editDrawingPreviewManualOrder) {
            window.selectedEditUploadedDrawings = window.sortFloorsLowToHigh(window.selectedEditUploadedDrawings);
        }
        renderEditDrawingPreview();

        const unmatchedCount = parsedItems.filter(it => it.matched === false).length;
        if (unmatchedCount > 0) {
            window.showToast(`${unmatchedCount}개 파일은 층을 파일명에서 못 찾았습니다. 목록에서 층을 고르기 전에는 저장되지 않습니다.`, 'warning', 5500);
        }
    }

    // 2026-12-12 도면 없는 층 빈 화면 → 도면 수정 창을 열고 파일 고르기를 바로 띄운다(고른 1개는 이 층으로)
    const btnUploadDrawingForThisFloor = document.getElementById('btnUploadDrawingForThisFloor');
    if (btnUploadDrawingForThisFloor) {
        btnUploadDrawingForThisFloor.addEventListener('click', () => {
            const bldgId = window.state.currentBuildingId;
            const floorCode = window.state.currentFloor;
            if (!bldgId || !floorCode) { window.showToast('건물과 층을 먼저 고르세요.', 'warning'); return; }
            window.openEditBuildingModalFunc(bldgId, 'drawing');
            if (!window.currentEditingBuilding || window.currentEditingBuilding.id !== bldgId) return;
            window._editDrawingTargetFloor = floorCode;
            // 같은 클릭 안에서 열어야 브라우저가 파일 창을 막지 않는다
            const pick = document.getElementById('inputEditBuildingDrawingsPdf');
            if (pick) {
                pick.setAttribute('accept', 'application/pdf,.pdf,.dxf,image/*');
                const restore = () => pick.setAttribute('accept', 'application/pdf,.pdf,.dxf');
                pick.addEventListener('change', restore, { once: true });
                // 파일 창을 그냥 닫으면 이 층 지정도 푼다(나중에 직접 고른 파일이 이 층으로 가지 않게)
                pick.addEventListener('cancel', () => { restore(); window._editDrawingTargetFloor = null; }, { once: true });
                try { pick.click(); } catch (_e) { restore(); }
            }
            window.showToast('고른 도면 파일 1개는 이 층(' + floorCode + ')으로 들어갑니다. 확인 후 「저장」을 누르세요.', 'info', 5000);
        });
    }

    const inputEditDrawings = document.getElementById('inputEditBuildingDrawings');
    if (inputEditDrawings) {
        inputEditDrawings.addEventListener('change', (e) => {
            handleEditBuildingFilesSelected(Array.from(e.target.files || []));
            e.target.value = '';
        });
    }

    const inputEditDrawingsPdf = document.getElementById('inputEditBuildingDrawingsPdf');
    if (inputEditDrawingsPdf) {
        inputEditDrawingsPdf.addEventListener('change', (e) => {
            handleEditBuildingFilesSelected(Array.from(e.target.files || []));
            e.target.value = '';
        });
    }

    /**
     * 2026-11-17 수정 창이 들고 있는 건물 객체와 목록(state.buildings)의 건물 객체가 갈라져 있으면
     * (도면을 차례로 올리는 사이 동기화가 목록을 새 객체로 바꿈) 새 도면을 목록 쪽 객체에도 넣는다.
     * 예전엔 목록 쪽 객체에 옛 도면이 남아 화면에 옛 도면이 보이고, 그 옛 도면이 기기 저장소에 다시 써졌다.
     */
    /**
     * 2026-12-09 「지워도 안 지워지고, 지운 층에 다시 넣어도 안 들어감」 — 수정 창 객체와 목록(state.buildings)
     * 객체가 갈라진 뒤(삭제·변환을 기다리는 사이 동기화가 목록을 새 객체로 바꿈) 이 층의 묘비(지운 기록·지운 시각)와
     * 다시 넣은 시각이 수정 창 객체에만 남았다. 저장·동기화는 목록 쪽을 쓰므로 지운 층은 되살아나고,
     * 다시 넣은 층은 목록 쪽 옛 묘비에 걸려 새 도면이 걸러졌다. 이 층의 묘비 상태를 목록 쪽 객체에도 똑같이 맞춘다.
     */
    function liveBuildingCopiesOf(bldg) {
        const live = new Set();
        if (!bldg || !bldg.id) return live;
        (window.state.buildings || []).forEach((b) => { if (b && b.id === bldg.id && b !== bldg) live.add(b); });
        [window.state.currentBuilding, window.currentEditingBuilding].forEach((b) => {
            if (b && b.id === bldg.id && b !== bldg) live.add(b);
        });
        return live;
    }

    function mirrorFloorTombstoneToLiveBuildings(bldg, floorCode) {
        const code = floorCode == null ? '' : String(floorCode).trim();
        if (!bldg || !bldg.id || !code) return;
        const deleted = (bldg.deletedDrawingFloorCodes || []).some((c) => String(c || '').trim() === code);
        const delAt = Number(bldg.deletedDrawingFloorAt && bldg.deletedDrawingFloorAt[code]) || 0;
        const revAt = Number(bldg.drawingFloorRevivedAt && bldg.drawingFloorRevivedAt[code]) || 0;
        liveBuildingCopiesOf(bldg).forEach((b) => {
            const theirRev = Number(b.drawingFloorRevivedAt && b.drawingFloorRevivedAt[code]) || 0;
            const rev = Math.max(revAt, theirRev);
            if (rev) b.drawingFloorRevivedAt = Object.assign({}, b.drawingFloorRevivedAt, { [code]: rev });
            if (deleted) {
                const list = (b.deletedDrawingFloorCodes || []).filter((c) => String(c || '').trim() !== code);
                list.push(code);
                b.deletedDrawingFloorCodes = list;
                if (delAt) {
                    // 지금 지운 것이 이긴다 — 목록 쪽에 더 나중 「다시 넣은 시각」이 있어도
                    b.deletedDrawingFloorAt = Object.assign({}, b.deletedDrawingFloorAt, { [code]: Math.max(delAt, rev + 1) });
                }
                ['floorDrawings', 'floorDrawingPdfs', 'floorDrawingTiers', 'floorDrawingSources'].forEach((field) => {
                    if (b[field] && b[field][code] != null) delete b[field][code];
                });
                if (typeof stripDeletedDrawingFloorsFromBuilding === 'function') stripDeletedDrawingFloorsFromBuilding(b);
            } else {
                b.deletedDrawingFloorCodes = (b.deletedDrawingFloorCodes || []).filter((c) => String(c || '').trim() !== code);
                if (b.deletedDrawingFloorAt && typeof b.deletedDrawingFloorAt === 'object' && b.deletedDrawingFloorAt[code] != null) {
                    b.deletedDrawingFloorAt = Object.assign({}, b.deletedDrawingFloorAt);
                    delete b.deletedDrawingFloorAt[code];
                }
            }
            b._pendingCloudSync = true;
            if (typeof markBuildingMetaDirty === 'function') {
                try { markBuildingMetaDirty(b); } catch (_e) { /* ignore */ }
            }
        });
    }

    function mirrorFloorDrawingToLiveBuildings(bldg, floorCode) {
        if (!bldg || !bldg.id || !floorCode) return;
        // 새 도면을 넣기 전에 묘비부터 푼다(안 그러면 목록 쪽 옛 묘비가 새 도면을 걸러냄)
        mirrorFloorTombstoneToLiveBuildings(bldg, floorCode);
        const live = new Set();
        (window.state.buildings || []).forEach((b) => { if (b && b.id === bldg.id && b !== bldg) live.add(b); });
        if (window.state.currentBuilding && window.state.currentBuilding.id === bldg.id && window.state.currentBuilding !== bldg) {
            live.add(window.state.currentBuilding);
        }
        live.forEach((b) => {
            ['floorDrawings', 'floorDrawingSources', 'floorDrawingPdfs'].forEach((field) => {
                const v = bldg[field] && bldg[field][floorCode];
                if (!b[field]) b[field] = {};
                if (v) b[field][floorCode] = v;
                else delete b[field][floorCode];
            });
            const tiers = bldg.floorDrawingTiers && bldg.floorDrawingTiers[floorCode];
            if (!b.floorDrawingTiers) b.floorDrawingTiers = {};
            if (tiers && typeof tiers === 'object') b.floorDrawingTiers[floorCode] = { ...tiers };
            else delete b.floorDrawingTiers[floorCode];
            // 이 층은 방금 사용자가 넣은 그대로(PDF 뺀 표시를 지웠으면 목록 쪽에서도 지운다)
            const stampMine = Number(bldg.floorPdfUpdatedAt && bldg.floorPdfUpdatedAt[floorCode]) || 0;
            const stampTheirs = Number(b.floorPdfUpdatedAt && b.floorPdfUpdatedAt[floorCode]) || 0;
            if (stampMine > stampTheirs) b.floorPdfUpdatedAt = Object.assign({}, b.floorPdfUpdatedAt, { [floorCode]: stampMine });
            const removedMine = Number(bldg.floorPdfRemovedAt && bldg.floorPdfRemovedAt[floorCode]) || 0;
            const removedNext = Object.assign({}, b.floorPdfRemovedAt);
            if (removedMine) removedNext[floorCode] = removedMine;
            else delete removedNext[floorCode];
            b.floorPdfRemovedAt = removedNext;
            if (bldg._drawingEpoch) b._drawingEpoch = Object.assign({}, b._drawingEpoch, bldg._drawingEpoch);
            if (bldg._drawingReplaceGuard) b._drawingReplaceGuard = Object.assign({}, b._drawingReplaceGuard, bldg._drawingReplaceGuard);
        });
    }

    // --- 도면 편집기 연결 (2026-11-24, js/shared/drawing-editor.js) ---
    // 편집기는 지금 층 도면 그림 위에 벽·문·창·기둥·집기를 그리고 기존 선을 흰색으로 지운 뒤, 같은 좌표 기준 크기
    // (마킹 좌표계 = floorPlanRef, 보통 긴 변 4000)의 정수배 그림으로 내보낸다. 저장은 「파일로 교체」와 같은 길을
    // 타되 크기·위치가 그대로라 마킹 맞추기 보관·회전 초기화는 하지 않는다 → 마킹은 그 자리에 그대로 남는다.
    function drawingEditorTargetBuilding() {
        const id = window.state.currentBuildingId;
        if (!id) return null;
        return (window.state.buildings || []).find((b) => b && b.id === id) || window.state.currentBuilding || null;
    }

    /** 편집할 바탕 그림: 가장 선명한 티어(8000 → 4000 → 지금 화면 그림)와 마킹 좌표 기준 크기 */
    async function loadFloorDrawingForEditor() {
        const bldg = drawingEditorTargetBuilding();
        const fc = window.state.currentFloor;
        if (!bldg || !fc) throw new Error('먼저 건물과 층을 열어 주세요.');
        const ref = (typeof getFloorPlanDisplayDims === 'function') ? getFloorPlanDisplayDims() : null;
        if (!ref || !(ref.w > 1) || !(ref.h > 1) || !window.state.bgImage) throw new Error('이 층 도면이 아직 열리지 않았습니다.');
        const candidates = [];
        const memTiers = bldg.floorDrawingTiers && bldg.floorDrawingTiers[fc];
        const tryTier = async (dim) => {
            let url = memTiers && (memTiers[String(dim)] || memTiers[dim]);
            if (!isUsableRasterDrawingUrl(url)) {
                try { url = await idbGetFloorDrawingTier(bldg.id, fc, dim); } catch (_e) { url = null; }
            }
            if (!isUsableRasterDrawingUrl(url) && navigator.onLine !== false
                && typeof fetchAndCacheCloudFloorDrawingTier === 'function') {
                try { url = await fetchAndCacheCloudFloorDrawingTier(bldg, fc, dim); } catch (_e) { url = null; }
            }
            if (isUsableRasterDrawingUrl(url)) candidates.push(url);
        };
        await tryTier(8000);
        await tryTier(4000);
        if (isUsableRasterDrawingUrl(bldg.floorDrawings && bldg.floorDrawings[fc])) candidates.push(bldg.floorDrawings[fc]);
        const bgSrc = window.state.bgImage && (window.state.bgImage.currentSrc || window.state.bgImage.src);
        if (bgSrc) candidates.push(bgSrc);
        const floorLabel = ((bldg.floorsList || []).find((f) => f && f.floorCode === fc) || {}).floorLabel
            || (typeof window.getFloorLabelFromCode === 'function' ? window.getFloorLabelFromCode(fc) : fc);
        // DXF로 올린 층: 캐드 선 자료(벡터 PDF 안)를 그대로 고쳐 벡터로 저장한다
        let dxf = null;
        try {
            let pdf = (typeof window.getFloorPdfDataUrl === 'function') ? window.getFloorPdfDataUrl(bldg, fc) : null;
            if (!pdf && typeof window.resolveFloorPdfDataUrlAsync === 'function') pdf = await window.resolveFloorPdfDataUrlAsync(bldg, fc);
            const P = window.BSA && window.BSA.dxfToPdf;
            const DV = window.BSA && window.BSA.dxfView;
            const meta = (pdf && P) ? await P.readMetaFromPdfDataUrl(pdf) : null;
            if (meta && DV && typeof DV.ensureModel === 'function') {
                const model = await DV.ensureModel(`${bldg.id}_${fc}`, pdf);
                if (model) dxf = { meta, model, pdfName: String(meta.src || `${fc}.dxf`).replace(/\.dxf$/i, '') + '.pdf' };
            }
        } catch (e) {
            console.warn('[도면 편집] DXF 자료 읽기 실패 — 그림으로 편집', e);
            dxf = null;
        }
        const floorDefects = (window.state.defects && window.state.defects[`${bldg.id}_${fc}`]) || [];
        const markings = floorDefects
            .filter((d) => d && ((isFinite(Number(d.targetX)) && isFinite(Number(d.targetY))) || (isFinite(Number(d.x)) && isFinite(Number(d.y)))))
            .map((d) => ({
                x: isFinite(Number(d.targetX)) ? Number(d.targetX) : Number(d.x),
                y: isFinite(Number(d.targetY)) ? Number(d.targetY) : Number(d.y),
                no: d.no != null ? String(d.no) : ''
            }));
        return {
            buildingId: bldg.id,
            buildingName: bldg.name || '',
            floorCode: fc,
            floorLabel,
            refW: Math.round(ref.w),
            refH: Math.round(ref.h),
            candidates,
            hasPdf: !!(typeof window.getFloorPdfDataUrl === 'function' && window.getFloorPdfDataUrl(bldg, fc)),
            dxf,
            markingCount: floorDefects.length,
            markings
        };
    }

    /** 저장된 출력 범위(비율 { nx, ny, nw, nh })를 자르기·이동 변환 T(옛 oldW×oldH → 새 newW×newH)에 맞춘다 */
    function remapStoredCropByTransform(c, T, oldW, oldH, newW, newH) {
        if (!c || typeof c !== 'object') return c;
        const x = Number(c.nx), y = Number(c.ny), w = Number(c.nw), h = Number(c.nh);
        if ([x, y, w, h].some((v) => !isFinite(v)) || !(oldW > 0) || !(oldH > 0) || !(newW > 0) || !(newH > 0)) return c;
        const MA = window.BSA && window.BSA.markingAlign;
        if (!MA) return null;
        const p1 = MA.applyPoint(T, x * oldW, y * oldH);
        const p2 = MA.applyPoint(T, (x + w) * oldW, (y + h) * oldH);
        const nx1 = Math.max(0, Math.min(1, Math.min(p1.x, p2.x) / newW));
        const ny1 = Math.max(0, Math.min(1, Math.min(p1.y, p2.y) / newH));
        const nx2 = Math.max(0, Math.min(1, Math.max(p1.x, p2.x) / newW));
        const ny2 = Math.max(0, Math.min(1, Math.max(p1.y, p2.y) / newH));
        const nw = nx2 - nx1, nh = ny2 - ny1;
        if (nw < 0.05 || nh < 0.05 || (nx1 <= 0.005 && ny1 <= 0.005 && nw >= 0.99 && nh >= 0.99)) return null;
        const r = (v) => Math.round(v * 1e5) / 1e5;
        return Object.assign({}, c, { nx: r(nx1), ny: r(ny1), nw: r(nw), nh: r(nh) });
    }

    /** 도면 A4 자르기·이동 변환 T에 맞춰 그 층의 모든 좌표(결함·비파괴·구조 부재·가이드·메모·행열 선·출력 범위·축척)를 옮긴다 */
    function cropFloorCoordinates(buildingId, floorCode, T, oldW, oldH, newW, newH) {
        const floorKey = `${buildingId}_${floorCode}`;
        const MA = window.BSA && window.BSA.markingAlign;
        const moveNdt = typeof floorNdtUsesOwnDrawing === 'function' ? !floorNdtUsesOwnDrawing(floorKey) : true;
        const n = { defects: 0, ndt: 0, struct: 0, grid: false };
        if (!MA) return n;
        ((state.defects && state.defects[floorKey]) || []).forEach((d) => {
            if (!d || !MA.hasPosition(d)) return;
            const posAt = Number(d.positionUpdatedAt) || 0;
            MA.transformDefect(d, T);
            if (typeof touchDefectPositionUpdatedAt === 'function') touchDefectPositionUpdatedAt(d);
            d.positionUpdatedAt = posAt + 1;
            n.defects++;
        });
        if (typeof moveFloorExtrasByTransform === 'function') {
            const extra = moveFloorExtrasByTransform(floorKey, T, { ndt: moveNdt, struct: true });
            n.ndt = extra.ndt;
            n.struct = extra.struct;
        }
        const GS = window.BSA.guideShapes;
        if (GS) {
            GS.listFor(state, floorKey).slice().forEach((g) => {
                const p1 = MA.applyPoint(T, Number(g.x1), Number(g.y1)), p2 = MA.applyPoint(T, Number(g.x2), Number(g.y2));
                GS.update(state, floorKey, g.id, { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }, 1);
            });
        }
        const DM = window.BSA.drawingMemo;
        if (DM) {
            DM.listFor(state, floorKey).forEach((m) => {
                const p = MA.applyPoint(T, Number(m.x) || 0, Number(m.y) || 0);
                DM.updateMemo(state, floorKey, m.id, { x: p.x, y: p.y }, 1);
            });
        }
        const GL = typeof gridLib === 'function' ? gridLib() : null;
        const rawGrid = state.floorGridLines && state.floorGridLines[floorKey];
        if (GL && rawGrid) {
            const grid = GL.normalizeGrid(JSON.parse(JSON.stringify(rawGrid)));
            if (grid.pendingScale && typeof GL.resolvePendingScale === 'function') {
                GL.resolvePendingScale(grid, oldW, oldH);
            }
            if (!grid.pendingScale && GL.transformGridInPlace(grid, T)) {
                grid.refW = newW;
                grid.refH = newH;
                state.floorGridLines[floorKey] = grid;
                n.grid = true;
                n.zones = (grid.zones || []).length;
            }
        }
        const crops = state.floorPrintCrops;
        if (crops && typeof crops === 'object') {
            if (crops[floorKey]) crops[floorKey] = remapStoredCropByTransform(crops[floorKey], T, oldW, oldH, newW, newH);
            if (moveNdt && crops[floorKey + '#ndt']) crops[floorKey + '#ndt'] = remapStoredCropByTransform(crops[floorKey + '#ndt'], T, oldW, oldH, newW, newH);
        }
        if (typeof turnEditorGuides === 'function') turnEditorGuides(buildingId, floorCode, T);
        // 도면 편집기 수동 축척(mm/px)도 자르기 배율에 맞춰 보정
        try {
            const scaleKey = `bsaDrawingEditorScale:${buildingId}_${floorCode}`;
            const oldMmPerPx = parseFloat(localStorage.getItem(scaleKey) || '');
            const sc = (Math.abs(T.a) + Math.abs(T.d)) / 2;
            if (isFinite(oldMmPerPx) && oldMmPerPx > 0 && isFinite(sc) && sc > 0) {
                localStorage.setItem(scaleKey, String(oldMmPerPx / sc));
            }
        } catch (_e) { /* 무시 */ }
        if (!state.floorAlignLog) state.floorAlignLog = {};
        const entry = MA.makeAlignEntry(T, { d: true, n: moveNdt, m: true }, typeof bsaSyncNow === 'function' ? bsaSyncNow() : Date.now());
        state.floorAlignLog[floorKey] = (state.floorAlignLog[floorKey] || []).concat([entry]);
        return n;
    }

    /**
     * 편집기 결과로 그 층 도면을 바꾼다 — 「파일로 교체」 저장과 같은 단계.
     * payload: 그림 dataURL(일반 층) | { pdfFile }(DXF 층: 옛 좌표계 그대로 다시 만든 벡터 PDF)
     */
    async function replaceFloorDrawingFromEditor(buildingId, floorCode, payload, opts) {
        const bldg = (window.state.buildings || []).find((b) => b && b.id === buildingId)
            || (window.state.currentBuilding && window.state.currentBuilding.id === buildingId ? window.state.currentBuilding : null);
        if (!bldg || !floorCode || !payload) throw new Error('저장할 건물·층을 찾지 못했습니다.');
        if (!bldg.floorDrawings) bldg.floorDrawings = {};
        let prepared;
        if (payload && payload.pdfFile) {
            prepared = await window.prepareFloorDrawingUpload(payload.pdfFile);
            if (!prepared || !prepared.pdfDataUrl || !prepared.rasterDataUrl) throw new Error('벡터 도면을 그리지 못했습니다.');
        } else {
            const sourceDataUrl = await window.resizeDataUrlToMaxDim(payload, 16000);
            const tiers = await window.buildFloorDrawingTiersFromDataUrl(sourceDataUrl);
            prepared = {
                rasterDataUrl: (tiers && tiers['4000']) || await window.resizeDataUrlToMaxDim(sourceDataUrl, 4000),
                sourceDataUrl,
                tiers,
                pdfDataUrl: null,
                isPdf: false
            };
        }
        // 자르기·이동이 포함됐으면 새 4000px 도면의 실제 픽셀 크기를 먼저 읽어 1px 오차 없이 변환 행렬을 만든다
        let cropTransform = null;
        let cropNewDims = null;
        let cropSnaps = [];
        const floorKey = `${buildingId}_${floorCode}`;
        if (opts && opts.crop && opts.crop.w > 0 && opts.crop.h > 0) {
            const probeImg = await loadImageForTurn(prepared.rasterDataUrl);
            const newW = probeImg.naturalWidth || probeImg.width;
            const newH = probeImg.naturalHeight || probeImg.height;
            if (newW > 0 && newH > 0) {
                const sx = newW / opts.crop.w;
                const sy = newH / opts.crop.h;
                cropTransform = { a: sx, b: 0, c: 0, d: sy, e: -opts.crop.x * sx, f: -opts.crop.y * sy };
                cropNewDims = { w: newW, h: newH };
                if (typeof snapshotBeforeBulkOp === 'function') {
                    cropSnaps = await snapshotBeforeBulkOp('도면 A4 자르기', [floorKey]);
                }
            }
        }
        await invalidateFloorDrawingBeforeReplace(bldg, floorCode, { skipAlignCapture: true, cloudLater: true });
        if (typeof window.unretireNewFloorDrawingContent === 'function') {
            window.unretireNewFloorDrawingContent(bldg.id, floorCode, prepared);
        }
        if (prepared.pdfDataUrl && bldg.floorDrawingPdfs) delete bldg.floorDrawingPdfs[floorCode];
        bldg.floorDrawings[floorCode] = prepared.rasterDataUrl;
        if (!bldg.floorDrawingTiers) bldg.floorDrawingTiers = {};
        bldg.floorDrawingTiers[floorCode] = (prepared.tiers && Object.keys(prepared.tiers).length) ? prepared.tiers : { '4000': prepared.rasterDataUrl };
        clearFloorTierPersistedFlags(bldg.id, floorCode);
        if (prepared.sourceDataUrl) cacheFloorDrawingSourceToDevice(bldg, floorCode, prepared.sourceDataUrl);
        if (prepared.pdfDataUrl) {
            // DXF 층: 다시 만든 벡터 PDF를 그대로 둔다(화면 벡터 그리기·마킹 DXF 캐드 좌표 출력이 이걸 읽는다)
            clearFloorPdfRemoved(bldg, floorCode);
            if (!bldg.floorDrawingPdfs) bldg.floorDrawingPdfs = {};
            bldg.floorDrawingPdfs[floorCode] = prepared.pdfDataUrl;
            _idbPersistedPdfKeys.delete(`${bldg.id}_${floorCode}`);
            if (window._cloudSyncedPdfKeys) window._cloudSyncedPdfKeys.delete(`${bldg.id}_${floorCode}`);
            if (window.BSA && window.BSA.dxfView && typeof window.BSA.dxfView.dropModel === 'function') {
                window.BSA.dxfView.dropModel(`${bldg.id}_${floorCode}`);
            }
        } else {
            // 그림 도면이 됐다 — 옛 PDF가 남으면 그 층 핀이 옛 PDF 기준으로 어긋난다
            await markFloorPdfRemoved(bldg, floorCode, { cloudLater: true });
        }
        bumpDrawingEpoch(bldg, floorCode);
        bldg._drawingReplaceGuard = bldg._drawingReplaceGuard || {};
        bldg._drawingReplaceGuard[floorCode] = Date.now() + 120000;
        // 2026-12-08 서버에 올리기 전에 먼저 이 기기에 저장하고 화면에 띄운다 — 오프라인·느린 통신에서 올리기가
        // 끝나지 않아도 새 도면이 남는다(예전엔 옛 도면을 지운 채 올리기에서 멈춰 도면이 사라졌다)
        await keepNewFloorDrawing(bldg, floorCode);
        let cropMoved = null;
        if (cropTransform && cropNewDims) {
            cropMoved = cropFloorCoordinates(
                buildingId,
                floorCode,
                cropTransform,
                opts.crop.oldW || cropNewDims.w,
                opts.crop.oldH || cropNewDims.h,
                cropNewDims.w,
                cropNewDims.h
            );
            delete defectHistory[floorKey];
            if (typeof updateUndoRedoButtons === 'function') updateUndoRedoButtons();
            state.floorPlanRef = null;
            if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(floorKey);
            if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') discardStalePendingRemoteAfterLocalPinEdit();
            saveStateToLocalStorage();
            if (typeof recordAfterBulkOp === 'function') recordAfterBulkOp(cropSnaps);
        }
        // 2026-12-17 도면을 돌려 저장할 때: 새 도면을 띄우고 동기화하기 직전에 마킹 좌표를 같이 바꾼다
        if (opts && typeof opts.beforeShow === 'function') opts.beforeShow(bldg);
        if (window.state.currentBuildingId === bldg.id && window.state.currentFloor === floorCode
            && typeof loadFloorDrawing === 'function') {
            loadFloorDrawing(floorCode, { forceClear: true });
        }
        if (cropMoved && typeof renderDefectListPanel === 'function') renderDefectListPanel();
        // 서버 올리기는 기다리지 않는다 — 「올려야 함」 표시를 보고 동기화가 올린다(오프라인이면 연결된 뒤)
        if (typeof invalidateCloudDrawingFloorCodesCache === 'function') invalidateCloudDrawingFloorCodesCache(bldg);
        if (typeof syncStateToFirebase === 'function') syncStateToFirebase();
        return { uploaded: false, queued: navigator.onLine !== false, cropMoved };
    }
    window.BSA = window.BSA || {};
    window.BSA.drawingEditorBridge = {
        load: loadFloorDrawingForEditor,
        save: replaceFloorDrawingFromEditor
    };

    // 2026-12-17 수정 창을 열어 둔 사이 다른 기기가 고친 이름·주소·점검일을, 창에 남은 옛 값으로 되돌리지 않게 한다.
    // 열었을 때 값(_editBldgFormBase)에서 안 바뀐 칸은 사람이 안 건드린 칸 → 새로 받은 값을 창에도 보여 주고 저장 때도 그 값을 쓴다.
    const EDIT_BLDG_INPUTS = {
        siteName: 'inputEditBuildingSiteName', dong: 'inputEditBuildingDong', address: 'inputEditBuildingAddress', inspector: 'inputEditBuildingInspector',
        contactPhone: 'inputEditBuildingContactPhone', floors: 'inputEditBuildingFloors', date: 'inputEditBuildingDate',
        structureType: 'inputEditBuildingStructureType', completionDate: 'inputEditBuildingCompletionDate', notes: 'inputEditBuildingNotes'
    };
    function rememberEditBuildingForm(id) {
        const v = {};
        Object.entries(EDIT_BLDG_INPUTS).forEach(([k, el]) => { const e = document.getElementById(el); if (e) v[k] = e.value; });
        window._editBldgFormBase = { id, v };
    }
    function liveEditBuildingValue(b, k) {
        if (k === 'siteName') return getBuildingSiteName(b);
        if (k === 'dong') return getBuildingDongLabel(b);
        if (k === 'date') return (typeof getBuildingInspectionDate === 'function' && getBuildingInspectionDate(b, getBuildingSurveyRoundKey(b))) || b.date || '';
        return b[k] == null ? '' : String(b[k]);
    }
    function followLiveBuildingInEditForm(live) {
        const base = window._editBldgFormBase;
        if (!base || !live || base.id !== live.id) return;
        Object.entries(EDIT_BLDG_INPUTS).forEach(([k, el]) => {
            const e = document.getElementById(el);
            if (!e || base.v[k] === undefined || e.value !== base.v[k] || document.activeElement === e) return;
            const now = liveEditBuildingValue(live, k);
            if (!now || now === e.value) return;
            e.value = now;
            base.v[k] = e.value;
        });
    }

    // Save Edit Building & Merge New Drawings Action
    const btnSaveEditBuilding = document.getElementById('btnSaveEditBuilding');
    if (btnSaveEditBuilding) {
        btnSaveEditBuilding.addEventListener('click', async () => {
            let bldg = window.currentEditingBuilding;
            if (!bldg) return;
            // 저장을 누른 순간의 기준값(기다리는 동안 창 값이 새로 받은 것으로 바뀔 수 있다)
            const formBase = (window._editBldgFormBase && window._editBldgFormBase.id === bldg.id) ? Object.assign({}, window._editBldgFormBase.v) : null;
            if (await blockSaveForUnassignedDrawingFloors(window.selectedEditUploadedDrawings)) return;

            const siteNameInput = document.getElementById('inputEditBuildingSiteName');
            const dongInput = document.getElementById('inputEditBuildingDong');
            const siteName = (siteNameInput ? siteNameInput.value : '').trim();
            const multiDong = readSiteLayoutRadio('editBuildingSiteLayout', false);
            const dong = multiDong ? normalizeDongLabel(dongInput ? dongInput.value : '') : '';
            if (!siteName) {
                window.showToast('현장명을 입력해 주세요.', 'warning');
                if (siteNameInput) siteNameInput.focus();
                return;
            }
            if (!multiDong && getBuildingDongLabel(bldg)
                && filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds)
                    .some((b) => b && b.id !== bldg.id && getBuildingSiteName(b) === getBuildingSiteName(bldg) && getBuildingDongLabel(b))) {
                window.showToast('이 현장에는 다른 동이 있어 단일 건물로 바꿀 수 없습니다.', 'warning', 5000);
                return;
            }
            if (multiDong && dong) {
                const rkChk = `${document.getElementById('inputEditBuildingInspectionYear')?.value || bldg.inspectionYear || '2026년'}_${document.getElementById('inputEditBuildingInspectionPeriod')?.value || bldg.inspectionPeriod || '하반기'}`;
                if (dongNameTakenInSiteRound(siteName, rkChk, dong, bldg.id)) {
                    window.showToast(`이 현장·회차에 "${dong}"이(가) 이미 있습니다.`, 'warning', 4000);
                    dongInput?.focus();
                    return;
                }
            }
            const name = composeBuildingDisplayName(siteName, dong);
            const nameInput = document.getElementById('inputEditBuildingName');
            if (nameInput) nameInput.value = name;

            const address = (document.getElementById('inputEditBuildingAddress')?.value || '').trim() || bldg.address;
            const inspector = (document.getElementById('inputEditBuildingInspector')?.value || '').trim()
                || bldg.inspector || window.state.userName || '';
            const contactPhone = (document.getElementById('inputEditBuildingContactPhone')?.value || '').trim();
            const floors = (document.getElementById('inputEditBuildingFloors')?.value || '').trim() || bldg.floors;
            const date = document.getElementById('inputEditBuildingDate')?.value || bldg.date;
            const prevRoundKey = (typeof getBuildingSurveyRoundKey === 'function')
                ? getBuildingSurveyRoundKey(bldg)
                : `${bldg.inspectionYear || '2026년'}_${bldg.inspectionPeriod || '하반기'}`;
            const inspectionType = document.getElementById('inputEditBuildingInspectionType')?.value || bldg.inspectionType || '정밀안전점검';
            const inspectionYear = document.getElementById('inputEditBuildingInspectionYear')?.value || bldg.inspectionYear || '2026년';
            const inspectionPeriod = document.getElementById('inputEditBuildingInspectionPeriod')?.value || bldg.inspectionPeriod || '하반기';
            const structureType = (document.getElementById('inputEditBuildingStructureType')?.value || '').trim();
            // 여러 동이면 동별 종별 칸 값을 쓴다
            const dongGrades = readEditDongGrades(bldg);
            const facilityGrade = dongGrades ? dongGrades.mine
                : (document.getElementById('inputEditBuildingFacilityGrade')?.value || '');
            const completionDate = document.getElementById('inputEditBuildingCompletionDate')?.value || '';
            const notes = document.getElementById('inputEditBuildingNotes')?.value || '';

            // Process newly added drawings and merge into existing bldg
            if (!bldg.floorDrawings) bldg.floorDrawings = {};
            if (!bldg.floorsList) bldg.floorsList = [];

            // 2026-12-12 시작 시점 목록을 복사해 고정 — 변환 도중 창 목록이 바뀌어도(다른 건물 편집 등) 섞이지 않게
            const newFiles = Array.isArray(window.selectedEditUploadedDrawings) ? window.selectedEditUploadedDrawings.slice() : [];

            // 신규추가 파일 중 같은 층으로 지정된 것이 있으면 저장 전 확인 (마지막 파일만 남고 나머지는 사라짐)
            if (newFiles.length > 0) {
                const dupCounts = {};
                newFiles.forEach(it => { dupCounts[it.floorCode] = (dupCounts[it.floorCode] || 0) + 1; });
                const dupCodes = Object.keys(dupCounts).filter(c => dupCounts[c] > 1);
                if (dupCodes.length > 0) {
                    const proceed = await window.appConfirm(`⚠️ 같은 층으로 지정된 도면이 있습니다 (${dupCodes.join(', ')}).\n계속 저장하면 같은 층끼리는 마지막 파일만 남고 나머지는 사라집니다.\n계속하시겠습니까?`);
                    if (!proceed) return;
                }
            }

            // 2026-12-07 종별을 바꿨는데 다른 동은 옛 종별이라 한글 출력 때 「종류가 다른 동이 있습니다」가 뜨던 것 —
            // 같은 현장·회차의 다른 동도 같이 바꿀지 묻는다(동마다 종별이 다른 현장이 있어 자동으로 바꾸지 않는다)
            // 동별 종별 칸이 보이면 거기서 고른 대로만 바꾸고 묻지 않는다
            let gradeSiblingChanges = dongGrades ? dongGrades.others : [];
            if (!dongGrades && facilityGrade !== (bldg.facilityGrade || '')) {
                const gradeSite = getBuildingSiteName(bldg);
                const gradeRounds = [prevRoundKey, `${inspectionYear}_${inspectionPeriod}`];
                const sibs = filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds).filter((sib) =>
                    sib && sib.id !== bldg.id
                    && getBuildingSiteName(sib) === gradeSite
                    && gradeRounds.includes(getBuildingSurveyRoundKey(sib))
                    && (sib.facilityGrade || '') !== facilityGrade);
                if (sibs.length) {
                    const ok = await window.appConfirm(`다른 동의 시설물 종별도 「${facilityGrade || '미지정'}」(으)로 바꿀까요?\n\n`
                        + sibs.map((sib) => `· ${formatDongRowLabel(sib)} (지금: ${sib.facilityGrade || '미지정'})`).join('\n')
                        + '\n\n취소하면 이 동만 바뀝니다.');
                    if (ok) gradeSiblingChanges = sibs.map((sib) => ({ id: sib.id, grade: facilityGrade }));
                }
            }

            if (newFiles.length > 0) {
                window.showLoading(`도면 ${newFiles.length}개 변환 중...`);
                try {
                    for (let i = 0; i < newFiles.length; i++) {
                        const item = newFiles[i];
                        // 사용자가 이 층 도면을 직접 다시 올렸다 — 확실한 재등록이므로 묘비를 푼다
                        forgetDeletedDrawingFloor(bldg, item.floorCode, { force: true });
                        mirrorFloorTombstoneToLiveBuildings(bldg, item.floorCode);
                        // Check if floor already exists in floorsList, if not add it
                        const existingIdx = bldg.floorsList.findIndex(f => f.floorCode === item.floorCode);
                        const floorAddedNow = existingIdx < 0 && !floorHasDrawingData(bldg, item.floorCode);
                        if (existingIdx < 0) {
                            bldg.floorsList.push({
                                floorCode: item.floorCode,
                                floorLabel: item.floorLabel || window.getFloorLabelFromCode(item.floorCode)
                            });
                        }
                        // 변환 전에 층 목록부터 고정·저장 — 중간에 새로고침해도 점검층이 안 사라지게
                        syncBuildingDrawingFloorCodes(bldg);
                        saveStateToLocalStorage();

                        if (item.file) {
                            try {
                                window.updateLoadingText(`도면 ${i + 1}/${newFiles.length} 변환 중... (${item.floorCode || ''})`);
                                const preparePromise = (typeof window.prepareFloorDrawingUpload === 'function')
                                    ? window.prepareFloorDrawingUpload(item.file)
                                    : window.compressDrawingImage(item.file).then((rasterDataUrl) => ({ rasterDataUrl, pdfDataUrl: null }));
                                const prepared = await withTimeout(preparePromise, 120000, 'prepare-drawing');
                                await invalidateFloorDrawingBeforeReplace(bldg, item.floorCode, { cloudLater: true });
                                // 같은 파일을 다시 넣었어도 새 도면은 막지 않는다(옛 도면 지문에서 뺌)
                                if (typeof window.unretireNewFloorDrawingContent === 'function') {
                                    window.unretireNewFloorDrawingContent(bldg.id, item.floorCode, prepared);
                                }
                                clearFloorDrawingRotation(bldg.id, item.floorCode);
                                if (prepared && prepared.pdfDataUrl && bldg.floorDrawingPdfs) {
                                    delete bldg.floorDrawingPdfs[item.floorCode];
                                }
                                if (prepared && prepared.rasterDataUrl) bldg.floorDrawings[item.floorCode] = prepared.rasterDataUrl;
                                if (prepared && prepared.tiers) {
                                    if (!bldg.floorDrawingTiers) bldg.floorDrawingTiers = {};
                                    bldg.floorDrawingTiers[item.floorCode] = prepared.tiers;
                                    clearFloorTierPersistedFlags(bldg.id, item.floorCode);
                                } else if (prepared && prepared.rasterDataUrl) {
                                    // 티어 없이 압축만 된 경우에도 옛 티어가 남지 않게 4000만 심는다
                                    if (!bldg.floorDrawingTiers) bldg.floorDrawingTiers = {};
                                    bldg.floorDrawingTiers[item.floorCode] = { '4000': prepared.rasterDataUrl };
                                    clearFloorTierPersistedFlags(bldg.id, item.floorCode);
                                }
                                if (prepared && prepared.sourceDataUrl) {
                                    cacheFloorDrawingSourceToDevice(bldg, item.floorCode, prepared.sourceDataUrl);
                                }
                                if (prepared && prepared.pdfDataUrl) {
                                    clearFloorPdfRemoved(bldg, item.floorCode);
                                    if (!bldg.floorDrawingPdfs) bldg.floorDrawingPdfs = {};
                                    bldg.floorDrawingPdfs[item.floorCode] = prepared.pdfDataUrl;
                                    _idbPersistedPdfKeys.delete(`${bldg.id}_${item.floorCode}`);
                                    if (window._cloudSyncedPdfKeys) window._cloudSyncedPdfKeys.delete(`${bldg.id}_${item.floorCode}`);
                                } else if (prepared && prepared.rasterDataUrl) {
                                    // PDF 없는 그림으로 바꿈 — 옛 PDF가 남으면 그 층 핀이 옛 PDF 비율로 어긋난다
                                    await markFloorPdfRemoved(bldg, item.floorCode, { cloudLater: true });
                                }
                                
                                bumpDrawingEpoch(bldg, item.floorCode);
                                bldg._drawingReplaceGuard = bldg._drawingReplaceGuard || {};
                                bldg._drawingReplaceGuard[item.floorCode] = Date.now() + 120000;
                                // 기기에 저장하고 다음 도면으로 — 서버 올리기와 「다시 넣은 시각」 찍기는 동기화가 뒤에서 한다
                                if (prepared && prepared.rasterDataUrl) await keepNewFloorDrawing(bldg, item.floorCode);
                                if (prepared && prepared.dxfFile) {
                                    uploadFloorDrawingDxf(bldg.id, item.floorCode, prepared.dxfFile);
                                }
                            } catch (err) {
                                console.error('Edit drawing compression error:', err);
                                // 2026-10-14 도면 없는 층을 남기지 않는다: 이번에 새로 만든 층이고 도면·마킹이 없으면 뺀다
                                const mk = countFloorMarkings(bldg.id, item.floorCode);
                                if (floorAddedNow && !floorHasDrawingData(bldg, item.floorCode) && !mk.defects && !mk.ndt) {
                                    removeDrawinglessFloorFromBuilding(bldg, item.floorCode);
                                    saveStateToLocalStorage();
                                }
                                // 2026-11-12 DXF 등 이유를 아는 실패는 그 안내를 같이 보여 준다(bsaUserMessage)
                                window.showToast(`도면 ${item.floorCode || (i + 1)} 변환 실패 — 다음 도면으로 진행합니다${(err && err.bsaUserMessage) ? ' — ' + err.bsaUserMessage : ''}`, 'warning', (err && err.bsaUserMessage) ? 9000 : undefined);
                            }
                        }
                    }
                } finally {
                    window.hideLoading();
                }
                if (typeof invalidateCloudDrawingFloorCodesCache === 'function') {
                    invalidateCloudDrawingFloorCodesCache(bldg);
                }
            }

            // 사용자가 지정한 층 이름·순서를 유지한 채 도면 층 목록을 고정
            syncBuildingDrawingFloorCodes(bldg);
            const fi = window.BSA && window.BSA.floorIdentity;
            if (fi && typeof fi.normalizeUserLabel === 'function') {
                bldg.floorsList = (bldg.floorsList || []).map((f) => ({
                    floorCode: f.floorCode,
                    floorLabel: fi.normalizeUserLabel(f.floorCode, f.floorLabel)
                }));
            }
            const hasCustomFloor = (bldg.floorsList || []).some((f) =>
                f && f.floorCode && fi && typeof fi.isStandardFloorCode === 'function'
                    ? !fi.isStandardFloorCode(f.floorCode)
                    : false
            );
            if (hasCustomFloor || window.editDrawingPreviewManualOrder) {
                // 순서를 실제로 만졌을 때만 시각을 갱신 — 점검자·현장명만 고친 저장이
                // 다른 기기의 새 순서를 이기지 않게 한다
                markFloorOrderManual(bldg, !!window.editDrawingPreviewManualOrder);
            }
            // 수정 창 사본과 목록의 건물이 갈라져 있으면 층 순서도 목록 쪽에 넣는다(저장은 목록 쪽을 쓴다)
            copyFloorOrderToLiveBuildings(bldg);

            // Update building metadata
            const prevSiteName = getBuildingSiteName(bldg);
            // 2026-12-16 현장 이름·점검 연도·반기도 층 칸 경로에 들어간다 — 바꾸기 전에 이 건물과 같이 바뀔 건물의 칸을 고정
            const siteRenamed = !!prevSiteName && prevSiteName !== siteName;
            const roundChanged = prevRoundKey !== `${inspectionYear}_${inspectionPeriod}`;
            let renameSiblings = [];
            if (siteRenamed) {
                const sibs = filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds)
                    .filter((b) => b && b.id !== bldg.id && getBuildingSiteName(b) === prevSiteName);
                // 이 건물만 바꾸면 같은 현장의 다른 동·지난 회차가 옛 이름으로 남아 현장이 둘로 갈라진다
                if (sibs.length && await window.appConfirm(
                    `현장 이름을 「${prevSiteName}」 → 「${siteName}」(으)로 바꿉니다.\n\n같은 현장의 다른 동·회차 ${sibs.length}개도 함께 바꿀까요?\n함께 바꾸지 않으면 현장이 둘로 나뉘어 보입니다.`,
                    { title: '현장 이름 변경', okText: '모두 바꾸기', cancelText: '이 건물만' }
                )) renameSiblings = sibs;
            }
            if ((siteRenamed || roundChanged) && typeof window.pinFloorScopesOf === 'function') {
                const roundSibs = roundChanged
                    ? filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds)
                        .filter((b) => b && b.id !== bldg.id && [prevSiteName, siteName].includes(getBuildingSiteName(b)) && getBuildingSurveyRoundKey(b) === prevRoundKey)
                    : [];
                await window.pinFloorScopesOf([bldg].concat(Array.from(new Set(renameSiblings.concat(roundSibs)))));
            }
            // 2026-12-11 동 이름·여러 동 설정이 바뀌면 층 칸(…/dongs/{동})이 바뀌어 마킹이 사라졌다 — 바꾸기 전 칸 고정
            if (prevSiteName === siteName && (getBuildingDongLabel(bldg) !== normalizeDongLabel(dong) || bldg.multiDong !== !!multiDong)) {
                if (typeof window.pinFloorScopeBeforeDongRename === 'function') {
                    try { await window.pinFloorScopeBeforeDongRename(bldg); } catch (e) { console.warn('[층 칸] 고정 실패:', e); }
                }
                if (typeof window.pinSiteFloorScopesBeforeDongChange === 'function') {
                    try { window.pinSiteFloorScopesBeforeDongChange(bldg); } catch (e) { console.warn('[층 칸] 현장 고정 실패:', e); }
                }
            }
            // 2026-12-17 위에서 서버 확인·도면 처리를 기다리는 동안 동기화가 목록의 건물을 새 객체로 바꿨으면 그 객체에 적는다 —
            // 옛 객체에 적으면 고친 이름·주소·점검일이 저장되지 않고 사라진다
            {
                const live = (window.state.buildings || []).find((b) => b && b.id === bldg.id);
                if (live && live !== bldg) {
                    ['floorDrawings', 'floorDrawingPdfs', 'floorDrawingTiers', 'floorDrawingSources', 'floorsList', 'drawingFloorCodes',
                        'floorsOrderManual', 'floorsOrderUpdatedAt', 'floorPdfUpdatedAt', 'floorPdfRemovedAt', 'floorDxfAt'].forEach((k) => { if (bldg[k] !== undefined) live[k] = bldg[k]; });
                    bldg = live;
                    window.currentEditingBuilding = live;
                }
            }
            // 저장을 누른 뒤 기다리는 동안 들어온 남의 수정: 이 창에서 안 바꾼 칸은 지금 값을 둔다
            const keepIfUntouched = (k, v) => (formBase && formBase[k] !== undefined && String(v == null ? '' : v) === formBase[k].trim() && bldg[k] != null && bldg[k] !== '') ? bldg[k] : v;
            bldg.siteName = siteName;
            bldg.dong = dong;
            bldg.multiDong = !!multiDong;
            bldg.name = composeBuildingStorageName(siteName, dong);
            bldg.siteVaultKey = siteVaultDocId(siteName);
            bldg.address = keepIfUntouched('address', address);
            bldg.inspector = keepIfUntouched('inspector', inspector);
            bldg.contactPhone = keepIfUntouched('contactPhone', contactPhone);
            bldg.floors = keepIfUntouched('floors', floors);
            // 2026-10-20 회차별 점검일 — 이 칸은 고른 회차의 점검일. 다른 회차 날짜는 아래 목록에서 따로 저장.
            const editRoundDateKey = `${inspectionYear}_${inspectionPeriod}`;
            const editRoundDatePrev = (typeof getBuildingInspectionDate === 'function') ? (getBuildingInspectionDate(bldg, editRoundDateKey) || '') : '';
            applyEditRoundDates(bldg, editRoundDateKey, date);
            bldg.date = keepIfUntouched('date', date);
            bldg.inspectionType = inspectionType;
            bldg.inspectionYear = inspectionYear;
            bldg.inspectionPeriod = inspectionPeriod;
            const inArr = (window.state.buildings || []).find((item) => item && item.id === bldg.id);
            if (inArr && inArr !== bldg) {
                inArr.inspectionType = inspectionType;
                inArr.inspectionYear = inspectionYear;
                inArr.inspectionPeriod = inspectionPeriod;
                markBuildingMetaDirty(inArr);
            }
            markBuildingMetaDirty(bldg);
            applyInspectionSelectsFromBuilding(bldg);
            const siteKey = getBuildingSiteName(bldg);
            const newRoundKey = (typeof getBuildingSurveyRoundKey === 'function')
                ? getBuildingSurveyRoundKey(bldg)
                : `${inspectionYear}_${inspectionPeriod}`;
            if (!bldg.latestSurveyRoundKey || bldg.latestSurveyRoundKey === prevRoundKey) {
                bldg.latestSurveyRoundKey = newRoundKey;
            }
            if (inArr && inArr !== bldg) {
                inArr.latestSurveyRoundKey = bldg.latestSurveyRoundKey;
                // 점검 날짜도 목록의 건물에 같이(수정 창 복사본이 따로일 때 목록이 옛 날짜로 남지 않게)
                inArr.date = bldg.date;
                inArr.roundDates = JSON.parse(JSON.stringify(bldg.roundDates || {}));
            }
            if (siteKey && prevRoundKey) {
                filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds).forEach((sib) => {
                    if (!sib || sib.id === bldg.id) return;
                    if (getBuildingSiteName(sib) !== siteKey) return;
                    if (getBuildingSurveyRoundKey(sib) !== prevRoundKey) return;
                    sib.inspectionType = inspectionType;
                    sib.inspectionYear = inspectionYear;
                    sib.inspectionPeriod = inspectionPeriod;
                    if (!sib.latestSurveyRoundKey || sib.latestSurveyRoundKey === prevRoundKey) {
                        sib.latestSurveyRoundKey = newRoundKey;
                    }
                    markBuildingMetaDirty(sib);
                });
            }
            // 2026-11-04 이 창에서 점검 날짜를 바꿨으면 같은 현장·같은 회차의 다른 동에도 같이 적용한다(회차 목록 점검일과 같은 규칙).
            // 건축물 목록의 「📅 점검 날짜」는 최종 회차 동들 중 가장 이른 날짜라, 이 동만 바꾸면 다른 동의 옛 날짜가 그대로 보였다.
            if (siteKey && date && date !== editRoundDatePrev && window.BSA && window.BSA.buildingMetaMerge) {
                const mmEdit = window.BSA.buildingMetaMerge;
                filterActiveBuildings(window.state.buildings || [], window.state.deletedBuildingIds).forEach((sib) => {
                    if (!sib || sib.id === bldg.id || (inArr && sib.id === inArr.id)) return;
                    if (getBuildingSiteName(sib) !== siteKey) return;
                    if (getBuildingSurveyRoundKey(sib) !== newRoundKey) return;
                    // 이 동에 원래 날짜가 없었으면(창이 오늘 날짜를 기본으로 채움) 이미 날짜가 있는 동은 건드리지 않는다
                    if (!editRoundDatePrev && (getBuildingInspectionDate(sib, newRoundKey) || '')) return;
                    if (mmEdit.setRoundDate(sib, newRoundKey, date)) markBuildingMetaDirty(sib);
                });
            }
            if (siteKey && window.state.dashboardSiteKey === siteKey) {
                window.state.dashboardRoundKey = newRoundKey;
            }
            bldg.structureType = keepIfUntouched('structureType', structureType);
            const prevFacilityGrade = bldg.facilityGrade || '';
            bldg.facilityGrade = facilityGrade;
            if (inArr && inArr !== bldg) inArr.facilityGrade = facilityGrade;
            if (gradeSiblingChanges.length) {
                // 범례 적용은 화면의 범례(state)도 바꾸므로 다른 동을 처리한 뒤 되돌린다
                const keepLegend = window.state.locationMapLegend;
                const keepLegendBox = window.state.locationMapLegendBox;
                (window.state.buildings || []).forEach((sib) => {
                    const change = sib && gradeSiblingChanges.find((c) => c.id === sib.id);
                    if (!change) return;
                    sib.facilityGrade = change.grade;
                    applyBuildingLocationMapLegend(sib, { forceDefault: true });
                    markBuildingMetaDirty(sib);
                });
                window.state.locationMapLegend = keepLegend;
                window.state.locationMapLegendBox = keepLegendBox;
            }
            if (facilityGrade !== prevFacilityGrade) {
                applyBuildingLocationMapLegend(bldg, { forceDefault: true });
            }
            // 2026-11-26 여러 동이면 동별 준공일 칸 값을 각 동에 넣는다(이 동 값도 그 칸에서)
            const dongCompletionMine = applyEditDongCompletionDates(bldg);
            bldg.completionDate = dongCompletionMine != null ? dongCompletionMine : completionDate;
            if (inArr && inArr !== bldg) inArr.completionDate = bldg.completionDate;
            bldg.notes = keepIfUntouched('notes', notes);
            setSiteMultiDongFlag(siteName, multiDong);
            // 기다리는 동안 동기화가 건물 객체를 바꿨을 수 있다 — id로 지금 객체를 찾아 바꾼다
            renameSiblings.forEach(({ id }) => {
                const sib = (window.state.buildings || []).find((b) => b && b.id === id);
                if (!sib) return;
                const sibDong = getBuildingDongLabel(sib);
                sib.siteName = siteName;
                sib.name = composeBuildingStorageName(siteName, sibDong);
                sib.siteVaultKey = siteVaultDocId(siteName);
                markBuildingMetaDirty(sib);
            });
            if (siteRenamed && typeof window.noteSiteRename === 'function') window.noteSiteRename({ siteName: prevSiteName }, { siteName });

            // Save state & sync
            syncBuildingDrawingFloorCodes(bldg);
            // 방금 저장한 층은 서버 tombstone에 남아 있어도 로컬에서 삭제목록을 비운다
            // (사용자가 직접 저장한 결과라 force)
            (bldg.drawingFloorCodes || []).forEach((code) => {
                if (code && typeof forgetDeletedDrawingFloor === 'function') {
                    forgetDeletedDrawingFloor(bldg, code, { force: true });
                }
            });
            (bldg.floorsList || []).forEach((f) => {
                if (f && f.floorCode && typeof forgetDeletedDrawingFloor === 'function') {
                    forgetDeletedDrawingFloor(bldg, f.floorCode, { force: true });
                }
            });
            // 다시 넣은 층의 묘비 해제·다시 넣은 시각을 목록 쪽 객체에도(저장·동기화는 목록 쪽을 쓴다)
            newFiles.forEach((it) => {
                if (it && it.floorCode) mirrorFloorTombstoneToLiveBuildings(bldg, it.floorCode);
            });
            const floorsForKeep = (bldg.floorsList && bldg.floorsList.length)
                ? bldg.floorsList
                : (bldg.drawingFloorCodes || []).map((c) => ({ floorCode: c }));
            if (floorsForKeep.length) {
                const preferNew = newFiles
                    .map((it) => it && it.floorCode)
                    .filter(Boolean)
                    .pop();
                const keepCode = (preferNew && floorsForKeep.some((f) => f.floorCode === preferNew))
                    ? preferNew
                    : floorsForKeep[0].floorCode;
                window.state.currentFloor = keepCode;
                window.state.currentBuildingId = bldg.id;
            }
            window.showLoading('도면 저장 중...');
            try {
                await persistBuildingDrawingAssetsNow(bldg);
            } finally {
                window.resetLoadingOverlay();
            }
            window.selectedEditUploadedDrawings = [];
            if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') {
                discardStalePendingRemoteAfterLocalPinEdit();
            }
            saveStateToLocalStorage();
            if (typeof refreshCurrentBuildingFromState === 'function') refreshCurrentBuildingFromState();
            // 2026-10-19 준공일을 고친 뒤 열려 있는 비파괴 입력창의 재령·α·수명 안내도 바로 다시 계산
            try {
                if (typeof recalcAllStrengthSlots === 'function') recalcAllStrengthSlots();
                if (typeof recalcNdtCarbonation === 'function') recalcNdtCarbonation();
            } catch (_e) { /* 입력창이 없으면 무시 */ }
            applyInspectionSelectsFromBuilding(
                (window.state.buildings || []).find((item) => item && item.id === bldg.id) || bldg
            );
            if (typeof syncStateToFirebase === 'function') syncStateToFirebase();

            window.closeEditBuildingModalFunc();

            renderDashboard();
            populateFloorSelectDropdown(bldg);

            if (window.state.currentBuildingId === bldg.id) {
                await window.selectBuildingAndInspect(bldg);
                const replacedCodes = (Array.isArray(newFiles) ? newFiles : [])
                    .map((it) => it && it.floorCode)
                    .filter(Boolean);
                const cur = window.state.currentFloor;
                if (cur && replacedCodes.includes(cur) && typeof loadFloorDrawing === 'function') {
                    loadFloorDrawing(cur, { forceClear: true });
                }
            }

            const floorCount = (bldg.floorsList && bldg.floorsList.length)
                || (bldg.drawingFloorCodes && bldg.drawingFloorCodes.length)
                || 0;
            const notOnServer = floorsNotYetOnServer(bldg, newFiles);
            showDrawingsSavedToast(bldg.name, notOnServer, `'${bldg.name}' 명칭 및 도면 저장이 완료되었습니다. (총 ${floorCount}개 층)`);
        });
    }

    // Delete Building Action → 휴지통(약 30일) 후 영구 삭제
    const btnDeleteBuilding = document.getElementById('btnDeleteBuilding');
    if (btnDeleteBuilding) {
        btnDeleteBuilding.addEventListener('click', async () => {
            const bldg = window.currentEditingBuilding;
            if (!bldg) return;

            if (!await window.confirmDelete(
                `건축물 '${bldg.name}'을(를) 휴지통으로 보낼까요?\n\n` +
                `· 약 30일간 보관되며 그 안에 복원할 수 있습니다.\n` +
                `· 30일이 지나면 도면·결함과 함께 영구 삭제됩니다.`,
                { holdMs: 2000 }
            )) return;

            if (window.moveBuildingToTrash(bldg)) {
                window.showToast(`'${bldg.name}'을(를) 휴지통으로 옮겼습니다. 30일 내 복원 가능`, 'success', 5000);
            }
        });
    }

    const btnOpenBuildingBackup = document.getElementById('btnOpenBuildingBackup');
    if (btnOpenBuildingBackup) {
        btnOpenBuildingBackup.addEventListener('click', () => {
            if (window.currentEditingBuilding) window.openBuildingBackupModal(window.currentEditingBuilding);
        });
    }

    const btnOpenOfflinePrep = document.getElementById('btnOpenOfflinePrep');
    if (btnOpenOfflinePrep) {
        btnOpenOfflinePrep.addEventListener('click', () => {
            if (window.currentEditingBuilding) window.openOfflinePrepModal(window.currentEditingBuilding);
        });
    }

    const btnStartNextInspectionRound = document.getElementById('btnStartNextInspectionRound');
    if (btnStartNextInspectionRound) {
        btnStartNextInspectionRound.addEventListener('click', () => {
            if (typeof window.startNextInspectionRoundFromEdit === 'function') {
                window.startNextInspectionRoundFromEdit();
            }
        });
    }

    const btnCloseEditBuildingModal = document.getElementById('btnCloseEditBuildingModal');
    if (btnCloseEditBuildingModal) {
        btnCloseEditBuildingModal.addEventListener('click', window.closeEditBuildingModalFunc);
    }

    const btnCancelEditBuilding = document.getElementById('btnCancelEditBuilding');
    if (btnCancelEditBuilding) {
        btnCancelEditBuilding.addEventListener('click', window.closeEditBuildingModalFunc);
    }

    const btnCloseDrawingPreviewLightbox = document.getElementById('btnCloseDrawingPreviewLightbox');
    if (btnCloseDrawingPreviewLightbox) {
        btnCloseDrawingPreviewLightbox.addEventListener('click', () => window.closeDrawingPreviewLightbox());
    }
    const drawingPreviewLightbox = document.getElementById('drawingPreviewLightbox');
    if (drawingPreviewLightbox) {
        drawingPreviewLightbox.addEventListener('click', (e) => {
            if (e.target === drawingPreviewLightbox) window.closeDrawingPreviewLightbox();
        });
    }

