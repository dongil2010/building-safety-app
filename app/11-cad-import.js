// @@app-part 11-cad-import.js — app.js의 일부(단독 실행 안 됨). 고친 뒤 `node scripts/app-parts.js join`
    // --- 9-1. CAD Defect Pins 2-Point Calibration Engine (v2.0) ---
    window.cadCalibrationState = null;

    /**
     * 캐드 보정 안내 바. 예전엔 `#canvasHintText`에 썼는데 그 요소가 index.html에서 빠져
     * 안내문·「자동 인식」·「취소」가 전혀 안 보였다 — 다각형 배너와 같은 자리에 전용 바를 만든다.
     */
    function getCadCalibBanner() {
        let bar = document.getElementById('cadCalibBanner');
        if (bar) return bar;
        const anchor = document.getElementById('areaPolygonRedrawBanner');
        const host = (anchor && anchor.parentNode)
            || (elements.planCanvas && elements.planCanvas.parentNode);
        if (!host) return null;
        bar = document.createElement('div');
        bar.id = 'cadCalibBanner';
        bar.className = 'area-polygon-redraw-banner cad-calib-banner';
        bar.setAttribute('role', 'status');
        bar.hidden = true;
        bar.style.borderColor = 'rgba(56, 189, 248, 0.7)';
        host.insertBefore(bar, anchor || host.firstChild);
        return bar;
    }

    const CAD_CALIB_CANCEL_BTN = '<button type="button" class="area-polygon-redraw-btn area-polygon-redraw-btn-cancel" id="btnCancelCadCalib">취소</button>';

    function showCadCalibBanner(html) {
        const bar = getCadCalibBanner();
        if (!bar) return null;
        bar.innerHTML = html;
        bar.hidden = false;
        const btnCancel = document.getElementById('btnCancelCadCalib');
        if (btnCancel) {
            btnCancel.onclick = (e) => {
                e.stopPropagation();
                cancelCadCalibration();
            };
        }
        return bar;
    }

    function hideCadCalibBanner() {
        const bar = document.getElementById('cadCalibBanner');
        if (bar) {
            bar.hidden = true;
            bar.innerHTML = '';
        }
    }

    // Esc로 캐드 보정 취소 (입력칸에서 누른 Esc는 건드리지 않음)
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !window.cadCalibrationState) return;
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
        if (document.querySelector('.modal-overlay.open, .modal-drawer-overlay.open, dialog[open]')) return;
        e.preventDefault();
        cancelCadCalibration();
        window.showToast?.('캐드 보정을 취소했습니다.', 'info', 2000);
    });

    function handleCadCalibrationClick(clientX, clientY) {
        if (!window.cadCalibrationState || !elements.planCanvas) return;
        const rect = elements.planCanvas.getBoundingClientRect();
        const cx = clientX - rect.left;
        const cy = clientY - rect.top;
        const imgPt = canvasCssToImgCoords(cx, cy);

        if (window.cadCalibrationState.step === 1) {
            window.cadCalibrationState.pt1 = imgPt;
            window.cadCalibrationState.pt1Css = { x: cx, y: cy };
            window.cadCalibrationState.step = 2;

            showCadCalibBanner(`<span class="area-polygon-redraw-text"><i class="fa-solid fa-crosshairs"></i> <strong>[캐드 보정 2/2단계]</strong> 캐드에서 찍으셨던 <strong>두 번째 기준점(기둥 중심)</strong>을 도면에서 클릭하세요.</span> ${CAD_CALIB_CANCEL_BTN}`);
            window.showToast?.('📍 [1/2] 1번 기준점 등록 완료! 이어서 2번 기준점을 클릭해 주세요.', 'info', 3500);
            drawCanvas();
            return;
        }

        if (window.cadCalibrationState.step === 2) {
            // 2026-12-13 B14: 1번 점을 더블클릭하면 2번 점이 같은 자리에 찍혀 변환을 못 만들고(빈 후보 → 오류)
            // 보정 상태에 갇혔다. 너무 가까우면 2번 점을 다시 받는다.
            const p1 = window.cadCalibrationState.pt1;
            const p1Css = window.cadCalibrationState.pt1Css;
            const tooCloseCss = p1Css && Math.hypot(cx - p1Css.x, cy - p1Css.y) < 12;
            const tooCloseImg = p1 && Math.hypot(imgPt.x - p1.x, imgPt.y - p1.y) < 2;
            if (tooCloseCss || tooCloseImg) {
                window.showToast?.('첫 번째 기준점과 너무 가깝습니다. 멀리 떨어진 두 번째 기준점을 눌러 주세요.', 'warning', 4000);
                return;
            }
            window.cadCalibrationState.pt2 = imgPt;
            finishCad2PointCalibration();
        }
    }

    function cancelCadCalibration() {
        window.cadCalibrationState = null;
        hideCadCalibBanner();
        drawCanvas();
    }

    async function finishCad2PointCalibration() {
        const calib = window.cadCalibrationState;
        if (!calib) return;

        const cadP1 = calib.data.refPoint1;
        const cadP2 = calib.data.refPoint2;
        const appP1 = calib.pt1;
        const appP2 = calib.pt2;
        const floorKey = calib.floorKey;

        // 비결함 텍스트 필터링
        const NON_DEFECT_WORDS = ['관리실', '창고', '평면도', '결함발생', '상태양호', '구분', '내용', '적색', '청색', '주차장'];
        const cadPlaceApi = (window.BSA && window.BSA.shared && window.BSA.shared.cadUnmarkedPlace) || null;
        const unmarkedList = cadPlaceApi
            ? cadPlaceApi.collectUnmarkedDefects(state.defects[floorKey] || [])
            : (state.defects[floorKey] || []).filter((d) => d && d.mapUnregistered);
        const includeUnlabeledCad = unmarkedList.length > 0;
        const validDefects = (calib.data.defects || []).filter(item => {
            const no = String(item.no || '').trim();
            if (!Number.isFinite(Number(item.cadBoxX)) || !Number.isFinite(Number(item.cadBoxY))) return false;
            if (!no) return includeUnlabeledCad;
            return !NON_DEFECT_WORDS.some(w => no.includes(w));
        });

        if (validDefects.length === 0) {
            cancelCadCalibration();
            await window.appAlert('가져올 유효한 결함 데이터가 없습니다.');
            return;
        }

        const dims = (typeof getFloorPlanDisplayDims === 'function')
            ? getFloorPlanDisplayDims()
            : { w: 2000, h: 1500 };
        const imgW = dims.w || 2000;
        const imgH = dims.h || 1500;

        // 변환 엔진 생성기 (정방향, 180도 반전, 거울반사)
        function createSimilarityTransform(p1_cad, p2_cad, p1_app, p2_app, isMirror = false) {
            const dx_c = p2_cad.x - p1_cad.x;
            const dy_c = p2_cad.y - p1_cad.y;
            const dist_cad = Math.hypot(dx_c, dy_c);

            const du_a = p2_app.x - p1_app.x;
            const dv_a = p2_app.y - p1_app.y;
            const dist_app = Math.hypot(du_a, dv_a);

            if (dist_cad < 1.0 || dist_app < 1.0) return null;

            const S = dist_app / dist_cad;
            const phi_cad = Math.atan2(-dy_c, dx_c);
            const phi_app = Math.atan2(dv_a, du_a);
            // 거울 대칭(반사) 모드는 회전각 부호를 반대로 잡아야 기준점2도 appP2에 정확히 정합된다.
            // (그렇지 않으면 기준점1만 맞고 기준점2는 어긋난 채로 전체 결함이 잘못된 방향으로 퍼진다)
            const dphi = isMirror ? (phi_app + phi_cad) : (phi_app - phi_cad);
            const cosA = Math.cos(dphi);
            const sinA = Math.sin(dphi);

            return function (cx, cy) {
                const dx_prime = cx - p1_cad.x;
                let dy_prime = -(cy - p1_cad.y);
                if (isMirror) {
                    dy_prime = -dy_prime; // 반사(거울 대칭) 보정
                }
                const rx = S * (dx_prime * cosA - dy_prime * sinA);
                const ry = S * (dx_prime * sinA + dy_prime * cosA);
                return {
                    x: p1_app.x + rx,
                    y: p1_app.y + ry
                };
            };
        }

        // 자동 선택 후보군: 정상 정렬 / 두 기준점을 반대 순서로 클릭했을 때의 보정.
        // 거울(반사) 모드는 일부러 뺐다 — 캐드 PDF와 도면 좌표계는 원래 거울반사가 필요 없는
        // 관계라(둘 다 같은 원본에서 나와 방향이 보존됨), 후보에 넣으면 건물 형태에 따라
        // 정상 모드와 완전히 동점이 나오는 경우가 있어 자동선택이 불안정해진다.
        // 정말 거울반사가 필요한 예외 상황은 가져오기 직후 뜨는 "좌우/상하 반전" 툴바로 바로잡으면 된다.
        const candidateModes = [
            { name: '정상 정렬', fn: createSimilarityTransform(cadP1, cadP2, appP1, appP2, false) },
            { name: '180도 뒤집힘 자동교정', fn: createSimilarityTransform(cadP1, cadP2, appP2, appP1, false) }
        ].filter(m => m.fn !== null);
        if (candidateModes.length === 0) {
            // 도면에서 찍은 두 점이 겹치면 2단계를 다시 받는다. 캐드 쪽 두 기준점이 겹치면(파일 문제) 보정을 끝낸다.
            const cadDist = Math.hypot((cadP2?.x || 0) - (cadP1?.x || 0), (cadP2?.y || 0) - (cadP1?.y || 0));
            if (cadDist >= 1.0 && window.cadCalibrationState === calib) {
                calib.pt2 = null;
                calib.step = 2;
                window.showToast?.('첫 번째 기준점과 너무 가깝습니다. 멀리 떨어진 두 번째 기준점을 눌러 주세요.', 'warning', 4000);
                return;
            }
            cancelCadCalibration();
            await window.appAlert('캐드 파일의 두 기준점이 같은 자리에 있어 위치를 맞출 수 없습니다. 캐드에서 서로 멀리 떨어진 기준점 두 개를 다시 찍어 내보내 주세요.', { title: '캐드 보정 실패' });
            return;
        }

        // 캐드에서 기준점1/기준점2에 각각 가장 가까운 결함 검출 (방향 일치 검증용).
        // 두 기준점을 모두 확인해야 좌우/상하 대칭에 가까운 건물에서 거울 모드가
        // 우연히 동점으로 뽑히는 걸 막을 수 있다.
        function findNearestDefect(cadPt) {
            let best = validDefects[0];
            let bestDist = Infinity;
            validDefects.forEach(d => {
                const dist = Math.hypot(Number(d.cadBoxX) - cadPt.x, Number(d.cadBoxY) - cadPt.y);
                if (dist < bestDist) {
                    bestDist = dist;
                    best = d;
                }
            });
            return best;
        }
        const defectNearCadP1 = findNearestDefect(cadP1);
        const defectNearCadP2 = findNearestDefect(cadP2);

        // 최적 모드 자동 선별
        let bestMode = candidateModes[0];
        let maxScore = -Infinity;

        candidateModes.forEach(mode => {
            let score = 0;
            // 1. 결함들이 도면 경계 범위 내에 몇 개나 안착되는지 검사
            let inBounds = 0;
            validDefects.forEach(d => {
                const pt = mode.fn(Number(d.cadBoxX), Number(d.cadBoxY));
                if (pt.x >= -imgW * 0.15 && pt.x <= imgW * 1.15 && pt.y >= -imgH * 0.15 && pt.y <= imgH * 1.15) {
                    inBounds++;
                }
            });
            score += inBounds * 100;

            // 2. 기준점1 근처 결함은 appP1에, 기준점2 근처 결함은 appP2에 더 가까워야 한다.
            //    고정 보너스(+-5000) 대신 거리 차이를 그대로 점수로 써서, 두 모드가 우연히
            //    똑같은 점수로 동점 나는 상황 자체를 원천적으로 막는다.
            const p1Pt = mode.fn(Number(defectNearCadP1.cadBoxX), Number(defectNearCadP1.cadBoxY));
            const p2Pt = mode.fn(Number(defectNearCadP2.cadBoxX), Number(defectNearCadP2.cadBoxY));
            const d1to1 = Math.hypot(p1Pt.x - appP1.x, p1Pt.y - appP1.y);
            const d1to2 = Math.hypot(p1Pt.x - appP2.x, p1Pt.y - appP2.y);
            const d2to1 = Math.hypot(p2Pt.x - appP1.x, p2Pt.y - appP1.y);
            const d2to2 = Math.hypot(p2Pt.x - appP2.x, p2Pt.y - appP2.y);
            score += (d1to2 - d1to1) * 2;
            score += (d2to1 - d2to2) * 2;

            if (score > maxScore) {
                maxScore = score;
                bestMode = mode;
            }
        });

        const cadToApp = bestMode.fn;

        const existingCount = (state.defects[floorKey] || []).length;
        const placedOnlyCount = existingCount - unmarkedList.length;
        let replaceMode = false;
        let historyPushed = false;
        const ensureCadImportHistory = () => {
            if (historyPushed) return;
            if (typeof pushDefectHistory === 'function') pushDefectHistory();
            historyPushed = true;
        };

        // 미표기(전차 미등록)가 있으면 조사내용은 유지하고 캐드 위치만 붙인다.
        // 전체 교체 확인을 띄우면 미표기 데이터가 지워진다.
        if (unmarkedList.length === 0 && existingCount > 0) {
            replaceMode = await window.appConfirm(
                `현재 층(${state.currentFloor})에 이미 ${existingCount}개의 결함이 등록되어 있습니다.\n\n` +
                `[모두 교체] : 기존 결함을 모두 비우고 캐드 핀으로 새로 교체\n` +
                `[기존 유지] : 기존은 두고, 조사내용은 유지하고, 같은 번호는 캐드 위치로 옮김(엑셀 먼저 불러온 경우 포함). 새 번호만 추가`,
                { title: 'CAD 가져오기', okText: '모두 교체', cancelText: '기존 유지', danger: true }
            );
        } else if (unmarkedList.length > 0 && placedOnlyCount > 0) {
            window.showToast?.(
                `미표기 ${unmarkedList.length}건은 캐드 위치에 붙이고, 이미 그려진 마킹 ${placedOnlyCount}건은 유지합니다.`,
                'info',
                4000
            );
        }

        let cadImportSnaps = [];
        if (typeof snapshotBeforeBulkOp === 'function') {
            cadImportSnaps = await snapshotBeforeBulkOp('CAD 가져오기', [floorKey]);
        }

        if (replaceMode) {
            const toClear = (state.defects[floorKey] || []).slice();
            ensureCadImportHistory();
            toClear.forEach((d) => {
                if (!d || !d.id) return;
                if (typeof removeSingleDefectRecord === 'function') {
                    removeSingleDefectRecord(floorKey, d.id, { skipRenumber: true });
                }
            });
            if (!state.defects[floorKey]) state.defects[floorKey] = [];
            if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') {
                discardStalePendingRemoteAfterLocalPinEdit();
            }
        }

        const currentDefects = state.defects[floorKey];
        let addedCount = 0;
        let skippedDupCount = 0;
        let placedUnmarkedCount = 0;
        const newDefectsList = [];

        const normalizeCadNoKey = (cadPlaceApi && cadPlaceApi.normalizeCadNoKey)
            ? cadPlaceApi.normalizeCadNoKey
            : (no) => {
                const raw = String(no || '').replace(/^NO\.?\s*/i, '').trim();
                const m = raw.match(/(\d+)(?:-(\d+))?/);
                if (!m) return raw.toLowerCase();
                return m[2] ? (m[1] + '-' + m[2]) : m[1];
            };

        let cadItemsToCreate = validDefects;
        if (!replaceMode && unmarkedList.length > 0 && cadPlaceApi) {
            const match = cadPlaceApi.matchUnmarkedToCadItems(unmarkedList, validDefects);
            if (match.pairs.length) ensureCadImportHistory();
            match.pairs.forEach(({ defect, cad }) => {
                if (!defect || !cad) return;
                const box = cadToApp(Number(cad.cadBoxX), Number(cad.cadBoxY));
                const tip = cadToApp(Number(cad.cadTipX), Number(cad.cadTipY));
                defect.x = Math.round(box.x);
                defect.y = Math.round(box.y);
                defect.targetX = Math.round(tip.x);
                defect.targetY = Math.round(tip.y);
                defect.mapUnregistered = false;
                defect.mapMarkedAt = Date.now();
                defect.isCadImported = true;
                const rawCadNo = String(cad.no || '').trim();
                if (rawCadNo) defect.cadNo = rawCadNo;
                if (rawCadNo && !String(defect.no || '').trim()) {
                    defect.no = rawCadNo;
                    defect.groupNo = rawCadNo;
                }
                if (typeof touchDefectPositionUpdatedAt === 'function') {
                    touchDefectPositionUpdatedAt(defect);
                }
                defect.updatedAt = Date.now();
                newDefectsList.push(defect);
                placedUnmarkedCount++;
            });
            cadItemsToCreate = cadPlaceApi.leftoverNumberedCad(match.leftoverCad);
        }

        // 엑셀 먼저(임시 격자 배치·미표기 아님) → 캐드 나중: 같은 번호면 조사내용 유지하고 캐드 좌표만 덮어씀
        if (!replaceMode && cadPlaceApi && typeof cadPlaceApi.matchNumberedDefectsToCadItems === 'function' && cadItemsToCreate.length) {
            const alreadyPlacedIds = new Set(newDefectsList.map((d) => d && d.id).filter(Boolean));
            const relocatable = (currentDefects || []).filter((d) => {
                if (!d || !d.id || d.surveyExtra) return false;
                if (alreadyPlacedIds.has(d.id)) return false;
                return true;
            });
            if (relocatable.length) {
                const matchPlaced = cadPlaceApi.matchNumberedDefectsToCadItems(relocatable, cadItemsToCreate);
                if (matchPlaced.pairs.length) ensureCadImportHistory();
                matchPlaced.pairs.forEach(({ defect, cad }) => {
                    if (!defect || !cad) return;
                    const box = cadToApp(Number(cad.cadBoxX), Number(cad.cadBoxY));
                    const tip = cadToApp(Number(cad.cadTipX), Number(cad.cadTipY));
                    defect.x = Math.round(box.x);
                    defect.y = Math.round(box.y);
                    defect.targetX = Math.round(tip.x);
                    defect.targetY = Math.round(tip.y);
                    defect.mapUnregistered = false;
                    defect.mapMarkedAt = Date.now();
                    defect.isCadImported = true;
                    const rawCadNo = String(cad.no || '').trim();
                    if (rawCadNo) defect.cadNo = rawCadNo;
                    if (rawCadNo && !String(defect.no || '').trim()) {
                        defect.no = rawCadNo;
                        defect.groupNo = rawCadNo;
                    }
                    if (typeof touchDefectPositionUpdatedAt === 'function') {
                        touchDefectPositionUpdatedAt(defect);
                    }
                    defect.updatedAt = Date.now();
                    newDefectsList.push(defect);
                    placedUnmarkedCount++;
                });
                cadItemsToCreate = cadPlaceApi.leftoverNumberedCad(matchPlaced.leftoverCad);
            }
        }

        // 외부 도면끼리 번호가 겹치지 않도록, 외부면 전체 외부 번호 풀을 본다.
        const poolForCadNos = (typeof getFloorDefectsForNumbering === 'function')
            ? getFloorDefectsForNumbering(floorKey)
            : (currentDefects || []);
        const existingNoKeys = new Set(
            (poolForCadNos || []).map((d) => normalizeCadNoKey(d.cadNo || d.no || d.groupNo || ''))
                .filter(Boolean)
        );

        cadItemsToCreate.forEach((cadItem, idx) => {
            // 캐드에 적혀 있던 결함 번호 원본 100% 보존
            const rawNo = String(cadItem.no || '').trim() || String(currentDefects.length + 1);
            const noKey = normalizeCadNoKey(rawNo);
            // 같은 JSON 재가져오기 시 번호 중복 핀 방지 (병합 모드)
            if (!replaceMode && noKey && existingNoKeys.has(noKey)) {
                skippedDupCount++;
                return;
            }
            if (noKey) existingNoKeys.add(noKey);
            const box = cadToApp(Number(cadItem.cadBoxX), Number(cadItem.cadBoxY));
            const tip = cadToApp(Number(cadItem.cadTipX), Number(cadItem.cadTipY));

            const newId = (typeof generateDefectUniqueId === 'function')
                ? generateDefectUniqueId(floorKey)
                : ('cad_' + Date.now() + '_' + idx);

            const newDefect = {
                id: newId,
                no: rawNo,
                groupNo: rawNo,
                cadNo: rawNo,
                isCadImported: true,
                category: (window.bsaPlasterNonStructCategory ? window.bsaPlasterNonStructCategory((cadItem.category || '구조체'), (cadItem.defectType || '균열'), { force: true }) : (cadItem.category || '구조체')),
                component: memberNameOut(cadItem.component) || '',
                location: defectLocationUsesFloor() ? state.currentFloor : '',
                defectType: cadItem.defectType || '균열',
                cause: cadItem.cause || '', // 2026-10-30 안 적으면 빈칸(예전 「건조수축」)
                size: cadItem.size || '',
                crackWidth: cadItem.crackWidth || '',
                crackLength: cadItem.crackLength || '',
                crackMeasures: [],
                itemCount: '',
                isProgress: false,
                isLeak: false,
                isOpeningCrack: false,
                isCarriedOver: true,
                isBookmark: false,
                isPriorityManage: false,
                forceArrowDir: false,
                arrowOctant: 0,
                surveyRound: (typeof getCurrentSurveyRoundKey === 'function') ? getCurrentSurveyRoundKey() : '2026년_하반기',
                mapMarkedAt: Date.now(),
                mapUnregistered: false,
                updatedAt: Date.now(),
                photos: [],
                prevRoundPhotos: [],
                inspectorName: state.userName || '',
                x: Math.round(box.x),
                y: Math.round(box.y),
                targetX: Math.round(tip.x),
                targetY: Math.round(tip.y)
            };

            if (typeof touchDefectPositionUpdatedAt === 'function') {
                touchDefectPositionUpdatedAt(newDefect);
            }

            if (!historyPushed) ensureCadImportHistory();
            currentDefects.push(newDefect);
            newDefectsList.push(newDefect);
            addedCount++;
        });

        // 캐드 원본 번호 유지를 위해 번호 재정렬(normalize)은 호출하지 않음
        if (placedUnmarkedCount > 0 && typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') {
            discardStalePendingRemoteAfterLocalPinEdit();
        }

        saveStateToLocalStorage();
        if (typeof recordAfterBulkOp === 'function') recordAfterBulkOp(cadImportSnaps);
        cancelCadCalibration();
        drawCanvas();
        if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
        if (typeof renderSurveyTable === 'function' && state.currentTab === 'tab-survey') renderSurveyTable();

        if (addedCount === 0 && placedUnmarkedCount === 0 && skippedDupCount > 0) {
            window.showToast?.(`같은 번호 캐드 핀 ${skippedDupCount}개는 이미 있어 추가하지 않았습니다.`, 'info', 4500);
            return;
        }
        const parts = [];
        if (placedUnmarkedCount > 0) parts.push(`미표기 ${placedUnmarkedCount}건을 캐드 위치에 배치`);
        if (addedCount > 0) parts.push(`새 캐드 핀 ${addedCount}개`);
        const skipMsg = skippedDupCount > 0 ? ` (같은 번호 ${skippedDupCount}개 건너뜀)` : '';
        window.showToast?.(
            `🎉 ${parts.join(' · ') || '캐드 핀 배치 완료'}!${skipMsg} 상단 조정 바로 좌우 반전 및 위치를 맞춰보세요.`,
            'success',
            6000
        );
        if (newDefectsList.length) showCadPinAdjustToolbar(newDefectsList, floorKey);
    }

    function showCadPinAdjustToolbar(importedDefects, floorKey) {
        const oldBar = document.getElementById('cadPinAdjustBar');
        if (oldBar) oldBar.remove();

        const bar = document.createElement('div');
        bar.id = 'cadPinAdjustBar';
        bar.style.cssText = `
            position: fixed;
            top: 75px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 100000;
            background: rgba(15, 23, 42, 0.96);
            color: #ffffff;
            padding: 9px 16px;
            border-radius: 12px;
            box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
            display: flex;
            align-items: center;
            gap: 7px;
            font-size: 13px;
            font-weight: 700;
            backdrop-filter: blur(10px);
            border: 1px solid rgba(56, 189, 248, 0.4);
            flex-wrap: wrap;
            justify-content: center;
        `;

        const importedIds = new Set(importedDefects.map(d => d.id));
        const getTargets = () => (state.defects[floorKey] || []).filter(d => importedIds.has(d.id));

        function getCenter() {
            const targets = getTargets();
            if (!targets.length) return { cx: 0, cy: 0 };
            let sx = 0, sy = 0;
            targets.forEach(d => { sx += d.x; sy += d.y; });
            return { cx: sx / targets.length, cy: sy / targets.length };
        }

        bar.innerHTML = `
            <span style="color:#38bdf8;margin-right:2px;"><i class="fa-solid fa-arrows-to-dot"></i> [캐드 핀 위치 맞춤]</span>
            <button id="btnCadBarFlipH" title="좌우가 뒤집혔을 때 누르세요" style="background:#0284c7;color:#fff;border:none;padding:5px 10px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:700;">🔄 좌우 반전</button>
            <button id="btnCadBarFlipV" title="상하가 뒤집혔을 때 누르세요" style="background:#0284c7;color:#fff;border:none;padding:5px 10px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:700;">🔄 상하 반전</button>
            <button id="btnCadBarRot180" title="180도 회전" style="background:#6366f1;color:#fff;border:none;padding:5px 10px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:700;">🔄 180° 회전</button>
            <span style="color:#64748b;margin:0 2px;">|</span>
            <span style="font-size:12px;color:#cbd5e1;">위치이동:</span>
            <button id="btnCadBarUp" style="background:#334155;color:#fff;border:none;padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12px;">⬆️</button>
            <button id="btnCadBarDown" style="background:#334155;color:#fff;border:none;padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12px;">⬇️</button>
            <button id="btnCadBarLeft" style="background:#334155;color:#fff;border:none;padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12px;">⬅️</button>
            <button id="btnCadBarRight" style="background:#334155;color:#fff;border:none;padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12px;">➡️</button>
            <span style="color:#64748b;margin:0 2px;">|</span>
            <span style="font-size:12px;color:#cbd5e1;">간격:</span>
            <button id="btnCadBarScaleUp" style="background:#334155;color:#fff;border:none;padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12px;">➕</button>
            <button id="btnCadBarScaleDown" style="background:#334155;color:#fff;border:none;padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12px;">➖</button>
            <span style="color:#64748b;margin:0 4px;">|</span>
            <button id="btnCadBarConfirm" style="background:#10b981;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:800;">✅ 이 위치로 확정</button>
        `;

        document.body.appendChild(bar);

        const stepMove = 25;

        // 1. 좌우 반전
        document.getElementById('btnCadBarFlipH').onclick = () => {
            const { cx } = getCenter();
            getTargets().forEach(d => {
                d.x = Math.round(cx - (d.x - cx));
                if (d.targetX !== undefined) d.targetX = Math.round(cx - (d.targetX - cx));
            });
            drawCanvas();
        };

        // 2. 상하 반전
        document.getElementById('btnCadBarFlipV').onclick = () => {
            const { cy } = getCenter();
            getTargets().forEach(d => {
                d.y = Math.round(cy - (d.y - cy));
                if (d.targetY !== undefined) d.targetY = Math.round(cy - (d.targetY - cy));
            });
            drawCanvas();
        };

        // 3. 180도 회전
        document.getElementById('btnCadBarRot180').onclick = () => {
            const { cx, cy } = getCenter();
            getTargets().forEach(d => {
                d.x = Math.round(2 * cx - d.x);
                d.y = Math.round(2 * cy - d.y);
                if (d.targetX !== undefined) d.targetX = Math.round(2 * cx - d.targetX);
                if (d.targetY !== undefined) d.targetY = Math.round(2 * cy - d.targetY);
            });
            drawCanvas();
        };

        // 4. 상하좌우 이동
        document.getElementById('btnCadBarUp').onclick = () => {
            getTargets().forEach(d => { d.y -= stepMove; if (d.targetY !== undefined) d.targetY -= stepMove; });
            drawCanvas();
        };
        document.getElementById('btnCadBarDown').onclick = () => {
            getTargets().forEach(d => { d.y += stepMove; if (d.targetY !== undefined) d.targetY += stepMove; });
            drawCanvas();
        };
        document.getElementById('btnCadBarLeft').onclick = () => {
            getTargets().forEach(d => { d.x -= stepMove; if (d.targetX !== undefined) d.targetX -= stepMove; });
            drawCanvas();
        };
        document.getElementById('btnCadBarRight').onclick = () => {
            getTargets().forEach(d => { d.x += stepMove; if (d.targetX !== undefined) d.targetX += stepMove; });
            drawCanvas();
        };

        // 5. 간격 확대/축소
        document.getElementById('btnCadBarScaleUp').onclick = () => {
            const { cx, cy } = getCenter();
            const factor = 1.02;
            getTargets().forEach(d => {
                d.x = Math.round(cx + (d.x - cx) * factor);
                d.y = Math.round(cy + (d.y - cy) * factor);
                if (d.targetX !== undefined) d.targetX = Math.round(cx + (d.targetX - cx) * factor);
                if (d.targetY !== undefined) d.targetY = Math.round(cy + (d.targetY - cy) * factor);
            });
            drawCanvas();
        };
        document.getElementById('btnCadBarScaleDown').onclick = () => {
            const { cx, cy } = getCenter();
            const factor = 0.98;
            getTargets().forEach(d => {
                d.x = Math.round(cx + (d.x - cx) * factor);
                d.y = Math.round(cy + (d.y - cy) * factor);
                if (d.targetX !== undefined) d.targetX = Math.round(cx + (d.targetX - cx) * factor);
                if (d.targetY !== undefined) d.targetY = Math.round(cy + (d.targetY - cy) * factor);
            });
            drawCanvas();
        };

        // 6. 확정
        document.getElementById('btnCadBarConfirm').onclick = () => {
            saveStateToLocalStorage();
            bar.remove();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
            if (typeof renderSurveyTable === 'function' && state.currentTab === 'tab-survey') renderSurveyTable();
            window.showToast?.('🎉 캐드 핀 위치가 최종 확정되어 안전하게 저장되었습니다!', 'success', 3500);
        };
    }

    function startCad2PointCalibration(data, floorKey, bldg) {
        window.cadCalibrationState = {
            data: data,
            floorKey: floorKey,
            bldg: bldg,
            step: 1,
            pt1: null,
            pt2: null
        };

        const hintEl = showCadCalibBanner(`<span class="area-polygon-redraw-text"><i class="fa-solid fa-crosshairs"></i> <strong>[캐드 보정 1/2단계]</strong> 캐드에서 찍으셨던 <strong>첫 번째 기준점(예: 도면 좌상단 기둥)</strong>을 클릭하세요.</span> <label id="lblCadAutoDetect" title="도면 가장 바깥 테두리 모서리를 찾아 기준점으로 제안" style="cursor:pointer;font-size:0.75rem;font-weight:700;white-space:nowrap;"><input type="checkbox" id="chkCadAutoDetect" style="vertical-align:middle;margin-right:3px;cursor:pointer;"${isCadAutoDetectOn() ? ' checked' : ''}>자동 인식</label> ${CAD_CALIB_CANCEL_BTN}`);
        if (hintEl) {
            const chkAuto = document.getElementById('chkCadAutoDetect');
            if (chkAuto) {
                chkAuto.onclick = (e) => { e.stopPropagation(); };
                chkAuto.onchange = (e) => {
                    e.stopPropagation();
                    setCadAutoDetectOn(!!chkAuto.checked);
                    const cur = window.cadCalibrationState;
                    if (chkAuto.checked && cur && cur.step === 1 && !cur.pt1) {
                        proposeCadFrameCorners().catch((err) => console.warn('[CAD] 테두리 자동 찾기 실패', err));
                    }
                };
            }
            const lblAuto = document.getElementById('lblCadAutoDetect');
            if (lblAuto) lblAuto.onclick = (e) => { e.stopPropagation(); };
        }
        window.showToast?.('📍 [1/2] 캐드에서 찍은 첫 번째 기준점(예: 좌상단 기둥)을 도면에서 클릭해 주세요.', 'info', 5000);
        // 2026-10-31 기준점은 늘 도면 테두리(가장 바깥 사각형) 모서리 — 그림에서 찾아 제안(확인 후에만 적용)
        if (isCadAutoDetectOn()) setTimeout(() => { proposeCadFrameCorners().catch((e) => console.warn('[CAD] 테두리 자동 찾기 실패', e)); }, 0);
    }

    /** 캐드 보정 「자동 인식」 켜짐 여부(기본 켬, 이 기기에 기억) */
    function isCadAutoDetectOn() {
        try { return localStorage.getItem('bsa.cadAutoDetect') !== '0'; } catch (_) { return true; }
    }
    function setCadAutoDetectOn(on) {
        try { localStorage.setItem('bsa.cadAutoDetect', on ? '1' : '0'); } catch (_) { /* ignore */ }
    }

    /** 지금 층 도면 그림에서 테두리 사각형을 찾는다(그림 좌표). 못 찾으면 null */
    function detectCadFrameOnCurrentFloor() {
        const det = window.BSA && window.BSA.shared && window.BSA.shared.cadFrameDetect;
        const img = state.bgImage;
        if (!det || !img) return null;
        const nw = img.naturalWidth || img.width, nh = img.naturalHeight || img.height;
        if (!(nw > 0 && nh > 0)) return null;
        // 2026-11-03 테두리가 PDF의 아주 가는 선(두께 0)이라 1600px로 줄이면 선이 끊기거나 사라져 한쪽 모서리가 어긋났다 →
        // 원래 크기에 가깝게(긴 변 4600px까지) 그대로 읽는다. 검출은 한 번만 하므로 느려도 괜찮다.
        const k = Math.min(1, 4600 / Math.max(nw, nh));
        const w = Math.max(16, Math.round(nw * k)), h = Math.max(16, Math.round(nh * k));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h);
        cx.drawImage(img, 0, 0, w, h);
        let data;
        try { data = cx.getImageData(0, 0, w, h).data; } catch (_e) { return null; }
        const f = (det.detectOuterFrameRobust || det.detectOuterFrame)(det.toGray(data, w, h), w, h);
        if (!f) return null;
        const dims = getFloorPlanDisplayDims();
        const sx = (dims.w || nw) / w, sy = (dims.h || nh) / h;
        // 선 두께 바깥쪽 끝을 그림 좌표로
        return Object.assign({}, f, { left: f.left * sx, right: (f.right + 1) * sx, top: f.top * sy, bottom: (f.bottom + 1) * sy });
    }

    async function proposeCadFrameCorners() {
        const calib = window.cadCalibrationState;
        if (!calib || calib.step !== 1 || calib.pt1) return;
        const det = window.BSA && window.BSA.shared && window.BSA.shared.cadFrameDetect;
        const frame = detectCadFrameOnCurrentFloor();
        if (!frame || !det) {
            window.showToast?.('도면 테두리를 자동으로 찾지 못했습니다. 기준점 두 곳을 직접 클릭해 주세요.', 'info', 4000);
            return;
        }
        const pair = det.matchCadRefsToFrame(frame, calib.data && calib.data.refPoint1, calib.data && calib.data.refPoint2);
        if (!pair) return;
        calib.proposal = pair;
        drawCanvas();
        const pick = await window.appChoose(
            `도면 테두리(가장 바깥 사각형) 모서리를 찾았습니다(신뢰도 ${Math.round(frame.confidence * 100)}%).\n`
            + '화면의 주황 표시 두 곳이 캐드 기준점 1·2와 같은 자리면 「이 자리로」를 누르세요.\n'
            + '다르면 「직접 찍기」로 두 곳을 클릭하면 됩니다. 들인 뒤에도 아래 막대로 위치를 다듬을 수 있습니다.',
            [
                { label: '이 자리로', detail: '기준점 1 → 2 순서로 테두리 모서리 사용' },
                { label: '직접 찍기', detail: '도면에서 두 곳을 클릭' }
            ],
            { title: '캐드 기준점 자동 찾기', okText: '선택', defaultIndex: 0 }
        );
        const cur = window.cadCalibrationState;
        if (!cur || cur !== calib) return;
        cur.proposal = null;
        if (pick === 0 && cur.step === 1 && !cur.pt1) {
            cur.pt1 = pair[0];
            cur.pt2 = pair[1];
            cur.step = 2;
            finishCad2PointCalibration();
            return;
        }
        drawCanvas();
    }

    /** CAD JSON 글을 지금 층에 불러오기 — 파일 고르기·바탕화면 바로 읽기가 같은 검사·흐름을 쓴다 */
    async function processCadJsonText(text) {
        if (!state.currentBuildingId || !state.currentFloor) {
            window.showToast?.('먼저 점검할 대상 건축물과 층을 선택해 주세요.', 'warning', 3500);
            return false;
        }
        const bldg = state.currentBuilding || (state.buildings || []).find(b => b.id === state.currentBuildingId);
        const floorKey = `${state.currentBuildingId}_${state.currentFloor}`;
        if (!state.defects) state.defects = {};
        if (!state.defects[floorKey]) state.defects[floorKey] = [];
        const parsed = window.BSA.cadDesktopImport.parseCadJson(text);
        if (!parsed.ok) { await window.appAlert(parsed.error); return false; }
        try {
            startCad2PointCalibration(parsed.data, floorKey, bldg);
        } catch (err) {
            console.error('[importCadPinsJson Error]', err);
            await window.appAlert('캐드 JSON 파일을 불러오는 중 오류가 발생했습니다:\n' + (typeof window.describeErrorKo === 'function' ? window.describeErrorKo(err) : err.message));
            return false;
        }
        return true;
    }

    window.importCadPinsJson = function (event) {
        const file = event.target.files && event.target.files[0];
        if (!file) return;
        if (!state.currentBuildingId || !state.currentFloor) {
            window.showToast?.('먼저 점검할 대상 건축물과 층을 선택해 주세요.', 'warning', 3500);
            event.target.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = function (e) {
            try { processCadJsonText(e.target.result); } finally { event.target.value = ''; }
        };
        reader.readAsText(file);
    };

    // ── 바탕화면 cad_defects_import.json 바로 불러오기(2026-10-20) ──────────────
    // 2026-10-21 웹에서 쓰던 바탕화면 폴더 손잡이(File System Access)는 더 쓰지 않는다 — 남은 것을 지운다
    const CAD_DESKTOP_DIR_KEY = 'cadDesktopDirHandle';
    try { Promise.resolve(localBackupDelete(CAD_DESKTOP_DIR_KEY)).catch(() => {}); } catch (_e) { /* ignore */ }
    function cadPickFileFallback(msg) {
        if (msg) window.showToast?.(msg, 'info', 5000);
        const inp = document.getElementById('inputImportCadPins');
        if (inp) inp.click();
    }
    function cadTargetLabel() {
        const bldg = state.currentBuilding || (state.buildings || []).find(b => b.id === state.currentBuildingId);
        const name = String((bldg && bldg.name) || '').replace(/^🏢\s*/, '');
        const fl = (typeof window.getFloorLabelFromCode === 'function') ? window.getFloorLabelFromCode(state.currentFloor) : state.currentFloor;
        return `${name} · ${fl}`;
    }
    /** 읽은 파일을 바로 불러오고, 저장 시각·개수는 작은 알림으로만(2026-10-20 「더 번거로워졌어」 → 확인창 없앰) */
    async function cadLoadDesktopText(text, mtime, where) {
        const parsed = window.BSA.cadDesktopImport.parseCadJson(text);
        if (!parsed.ok) { await window.appAlert(parsed.error); return; }
        const when = mtime ? new Date(mtime).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
        window.showToast?.(`📐 ${where} cad_defects_import.json${when ? ` (${when})` : ''} · 결함 ${parsed.count}개`, 'info', 3500);
        processCadJsonText(text);
    }
    async function cadImportFromDesktop() {
        if (!state.currentBuildingId || !state.currentFloor) {
            window.showToast?.('먼저 점검할 대상 건축물과 층을 선택해 주세요.', 'warning', 3500);
            return;
        }
        const C = window.BSA && window.BSA.cadDesktopImport;
        // 1) PC 앱(Electron, preload 다리로 판별) — 바탕화면을 바로 읽는다(권한 묻기 없음)
        if (C && C.hasDesktopBridge(window)) {
            let res = null;
            try { res = await window.bsaDesktop.readCadImportJson(); } catch (e) { console.warn('[CAD] 바탕화면 읽기 실패', e); }
            if (!res || !res.found) { cadPickFileFallback('바탕화면에 cad_defects_import.json이 없어 파일 창을 엽니다.'); return; }
            cadLoadDesktopText(res.text, res.mtime, '바탕화면');
            return;
        }
        // 2) 웹·Chrome·모바일(2026-10-21): 바탕화면 바로 읽기는 PC 앱에서만 — 지금처럼 파일 창
        cadPickFileFallback();
    }
    window.cadImportFromDesktop = cadImportFromDesktop;

    const btnImportCadPins = document.getElementById('btnImportCadPins');
    const inputImportCadPins = document.getElementById('inputImportCadPins');
    
    /**
     * 「내용 비우기 (핀 위치 유지)」(2026-10-20): 지금 층(이 동·이번 회차) 마킹의 결함 내용만 비운다.
     * 핀·박스·지시선·번호·영역은 그대로. 이번 회차 사진은 떼기만(파일은 남김 — 되돌리기로 다시 붙음).
     * 칸 시각(fieldAt)·사진 기록(photoState)을 찍어 서버의 옛 내용이 동기화로 되돌아오지 않게 한다.
     */
    async function clearDefectContentsOnFloor() {
        if (!state.currentBuildingId || !state.currentFloor) {
            window.showToast?.('먼저 점검할 대상 건축물과 층을 선택해 주세요.', 'warning', 3500);
            return;
        }
        const C = window.BSA && window.BSA.defectContentClear;
        if (!C) return;
        const floorKey = `${state.currentBuildingId}_${state.currentFloor}`;
        const list = (state.defects && state.defects[floorKey]) || [];
        const clearOpts = { emptyLocation: composeDefectLocation('', state.currentFloor) };
        const targets = list.filter((d) => d && C.hasContent(d, clearOpts));
        if (!targets.length) { window.showToast?.('이 층에는 비울 결함 내용이 없습니다.', 'info', 3000); return; }
        const photoN = targets.reduce((s, d) => s + C.currentPhotoCount(d), 0);
        const bldg = state.currentBuilding || (state.buildings || []).find((b) => b.id === state.currentBuildingId);
        const fl = (typeof window.getFloorLabelFromCode === 'function') ? window.getFloorLabelFromCode(state.currentFloor) : state.currentFloor;
        const name = String((bldg && bldg.name) || '').replace(/^🏢\s*/, '');
        const ok = await window.appConfirm(
            `${name} · ${fl}\n마킹 ${targets.length}개의 결함 내용을 비웁니다.\n` +
            `(종류·부재·원인·크기·개수·비고·진행 표시·상세위치${photoN ? ` · 이번 회차 사진 ${photoN}장 떼기` : ''})\n\n` +
            '핀·박스·지시선·번호·행·열 위치는 그대로이고, 이전 회차 사진·다른 층·다른 동은 건드리지 않습니다.\n되돌리기(Ctrl+Z)로 돌아갈 수 있습니다.',
            { title: '내용 비우기 (핀 위치 유지)', okText: `${targets.length}개 비우기`, danger: true }
        );
        if (!ok) return;
        let snaps = [];
        if (typeof snapshotBeforeBulkOp === 'function') {
            try { snaps = await snapshotBeforeBulkOp('내용 비우기', [floorKey]); } catch (_e) { snaps = []; }
        }
        // 2026-12-14 [B79] 기다리는 사이 층·건물이 바뀌었으면 멈추고, 동기화가 목록을 새 배열로 바꿔 끼웠을 수 있으니
        // 지금 목록에서 다시 골라 비운다(전체 층 버전과 같게) — 예전엔 화면에 없는 옛 객체만 비워졌다
        if (`${state.currentBuildingId}_${state.currentFloor}` !== floorKey) {
            window.showToast?.('층이 바뀌어 내용 비우기를 취소했습니다. 다시 해 주세요.', 'warning', 3500);
            return;
        }
        const freshTargets = ((state.defects && state.defects[floorKey]) || []).filter((d) => d && C.hasContent(d, clearOpts));
        if (!freshTargets.length) { window.showToast?.('이 층에는 비울 결함 내용이 없습니다.', 'info', 3000); return; }
        pushDefectHistory();
        let n = 0;
        freshTargets.forEach((d) => {
            const photoCount = C.currentPhotoCount(d);
            const beforeIds = photoCount ? defectPhotoIdList(d, photoCount) : [];
            const changed = C.clearContentFields(d, clearOpts);
            if (changed) touchDefectUpdatedAt(d);
            if (photoCount) {
                C.unlinkCurrentPhotos(d, beforeIds);
                recordDefectPhotoState(d, beforeIds, []);
                stampDefectPhotosChangedIfSafe(d);
                if (!changed) d.updatedAt = bsaStampAfter(d.updatedAt);
            }
            n++;
        });
        if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(floorKey);
        saveStateToLocalStorage();
        if (typeof recordAfterBulkOp === 'function') recordAfterBulkOp(snaps);
        refreshAfterDefectNumberChange();
        window.showToast?.(`마킹 ${n}개의 내용을 비웠습니다(핀 위치 유지). 되돌리기: Ctrl+Z`, 'success', 5000);
    }
    window.clearDefectContentsOnFloor = clearDefectContentsOnFloor;

    // ---- 2026-10-28 「내용 비우기」 → 이 층만 / 전체 층 / 취소 선택 ----
    // 버튼은 먼저 범위를 묻는다(앱 모달 appChoose, 취소 = 아무것도 안 함). 이 층만 = 위 clearDefectContentsOnFloor 그대로.
    // 전체 층 = 이 건물(이번 회차·이 동)의 모든 층(층 목록은 「전체층 상세위치 지우기」와 같은 계획 함수를 재사용 —
    // 건물 층 목록 ∪ 기기 메모리의 이 건물 키). 서버를 따로 읽지 않는다. 확인창을 기다리는 사이 동기화가 목록을
    // 새 객체로 바꿔 끼울 수 있어 확인·백업 뒤에 목록을 다시 읽어 적용하고, 되돌리기는 한 번에 모든 층이 돌아간다.
    // 비우는 칸·보존하는 것은 「이 층만」과 같다(핀·박스·지시선·번호·이전 회차 사진·위치 칸은 그대로).
    const DEFECT_CONTENT_CLEAR_FIELDS_TEXT = '종류·부재·원인·크기·폭·길이·개수·비고·진행 표시·상세위치';

    /** 읽기만 하는 계획: 층마다 { fc, key, label, total, targets, photoN } + 합계 */
    function planClearContentsForAllFloors(bldgId) {
        const C = window.BSA && window.BSA.defectContentClear;
        const id = bldgId || state.currentBuildingId;
        const out = { bldgId: id, floors: [], floorCount: 0, targetFloors: 0, targetCount: 0, photoCount: 0 };
        if (!id || !C) return out;
        const base = planClearDetailForAllFloors(id); // 층 목록만 빌려 쓴다(대상 판정은 아래에서 내용 기준으로 다시)
        base.floors.forEach((f) => {
            const list = Array.isArray(state.defects && state.defects[f.key]) ? state.defects[f.key] : [];
            const targets = list.filter((d) => d && C.hasContent(d, { emptyLocation: composeDefectLocation('', f.fc) }));
            const photoN = targets.reduce((s, d) => s + C.currentPhotoCount(d), 0);
            out.floors.push({ fc: f.fc, key: f.key, label: f.label, total: list.length, targets, photoN });
            if (targets.length) { out.targetFloors += 1; out.targetCount += targets.length; out.photoCount += photoN; }
        });
        out.floorCount = out.floors.length;
        return out;
    }

    /** 한 마킹의 내용 비우기(이 층만과 같은 처리) */
    function applyDefectContentClearTo(d, C, fc) {
        const photoCount = C.currentPhotoCount(d);
        const beforeIds = photoCount ? defectPhotoIdList(d, photoCount) : [];
        const changed = C.clearContentFields(d, { emptyLocation: composeDefectLocation('', fc) });
        if (changed) touchDefectUpdatedAt(d);
        if (photoCount) {
            C.unlinkCurrentPhotos(d, beforeIds);
            recordDefectPhotoState(d, beforeIds, []);
            stampDefectPhotosChangedIfSafe(d);
            if (!changed) d.updatedAt = bsaStampAfter(d.updatedAt);
        }
    }

    function describeBuildingForClear(bldgId) {
        const bldg = (state.buildings || []).find((b) => b && b.id === bldgId) || state.currentBuilding;
        const dong = (bldg && typeof getBuildingDongLabel === 'function') ? String(getBuildingDongLabel(bldg) || '').trim() : '';
        const nm = String((bldg && bldg.name) || '이 건물').replace(/^🏢\s*/, '');
        return `${nm}${dong && nm.indexOf(dong) < 0 ? ` ${dong}` : ''}`;
    }

    async function clearDefectContentsForAllFloors(bId) {
        const C = window.BSA && window.BSA.defectContentClear;
        if (!C) return;
        const plan0 = planClearContentsForAllFloors(bId);
        if (!plan0.targetCount) { window.showToast?.(`비울 결함 내용이 없습니다. (${plan0.floorCount}개 층 확인)`, 'info', 3000); return; }
        const shown = plan0.floors.filter((f) => f.targets.length);
        const lines = shown.slice(0, 8).map((f) => `  · ${f.label}: ${f.targets.length}개`).join('\n') + (shown.length > 8 ? `\n  · 외 ${shown.length - 8}개 층` : '');
        const ok = await window.appConfirm(
            `「${describeBuildingForClear(bId)}」 건물의 모든 층(${plan0.floorCount}개 층 확인)에서\n` +
            `마킹 ${plan0.targetCount}개 · ${plan0.targetFloors}개 층의 결함 내용을 비웁니다.\n${lines}\n\n` +
            `(${DEFECT_CONTENT_CLEAR_FIELDS_TEXT}${plan0.photoCount ? ` · 이번 회차 사진 ${plan0.photoCount}장 떼기` : ''})\n\n` +
            '핀·박스·지시선·번호·행·열 위치는 그대로이고, 이전 회차 사진·다른 동은 건드리지 않습니다.\n' +
            '이 층 화면에서 되돌리기(Ctrl+Z) 한 번으로 전체 층을 취소할 수 있습니다.',
            { title: '내용 비우기 — 전체 층', okText: `전체 ${plan0.targetCount}개 비우기`, danger: true }
        );
        if (!ok) return;
        if (state.currentBuildingId !== bId) { window.showToast?.('건물이 바뀌어 비우지 않았습니다. 다시 시도하세요.', 'warning', 3000); return; }
        // 작업 전 자동 백업(층마다) — 확인 뒤 목록을 다시 읽어 그 층들로
        const keys0 = planClearContentsForAllFloors(bId).floors.filter((f) => f.targets.length).map((f) => f.key);
        let snaps = [];
        if (typeof snapshotBeforeBulkOp === 'function' && keys0.length) {
            try { snaps = await snapshotBeforeBulkOp('내용 비우기(전체 층)', keys0); } catch (_e) { snaps = []; }
        }
        if (state.currentBuildingId !== bId) { window.showToast?.('건물이 바뀌어 비우지 않았습니다. 다시 시도하세요.', 'warning', 3000); return; }
        // 확인창·백업을 기다리는 사이 동기화가 층 결함을 새 객체로 바꿔 끼울 수 있다 — 적용 직전에 다시 읽는다
        const plan = planClearContentsForAllFloors(bId);
        if (!plan.targetCount) { window.showToast?.('비울 결함 내용이 이미 없습니다.', 'info', 2500); return; }
        const curKey = `${bId}_${state.currentFloor}`;
        const hit = plan.floors.filter((f) => f.targets.length);
        pushDefectHistory(hit.filter((f) => f.key !== curKey).map((f) => f.key)); // 한 번에 모든 층 되돌리기
        let n = 0;
        hit.forEach((f) => { f.targets.forEach((d) => { applyDefectContentClearTo(d, C, f.fc); n++; }); });
        if (typeof markFloorKeyDirty === 'function') hit.forEach((f) => markFloorKeyDirty(f.key));
        saveStateToLocalStorage();
        if (typeof recordAfterBulkOp === 'function') recordAfterBulkOp(snaps);
        refreshAfterDefectNumberChange();
        window.showToast?.(`전체 ${hit.length}개 층 마킹 ${n}개의 내용을 비웠습니다(핀 위치 유지). 되돌리기: Ctrl+Z`, 'success', 5000);
    }
    window.clearDefectContentsForAllFloors = clearDefectContentsForAllFloors;

    /** 「내용 비우기」 버튼: 범위(이 층만 / 전체 층 / 취소)를 묻고 그 동작을 한다 */
    async function clearDefectContentsChooseScope() {
        if (!state.currentBuildingId || !state.currentFloor) {
            window.showToast?.('먼저 점검할 대상 건축물과 층을 선택해 주세요.', 'warning', 3500);
            return;
        }
        const C = window.BSA && window.BSA.defectContentClear;
        if (!C) return;
        const bId = state.currentBuildingId;
        const floorKey = `${bId}_${state.currentFloor}`;
        const here = ((state.defects && state.defects[floorKey]) || []).filter((d) => d && C.hasContent(d, { emptyLocation: composeDefectLocation('', state.currentFloor) }));
        const all = planClearContentsForAllFloors(bId);
        if (!here.length && !all.targetCount) { window.showToast?.(`비울 결함 내용이 없습니다. (${all.floorCount || 1}개 층 확인)`, 'info', 3000); return; }
        // 다른 층에는 비울 것이 없으면 물을 필요가 없다 → 이 층만 (기존 흐름)
        if (here.length && all.targetCount === here.length) { await clearDefectContentsOnFloor(); return; }
        const fl = String((typeof window.getFloorLabelFromCode === 'function') ? window.getFloorLabelFromCode(state.currentFloor) : state.currentFloor).replace(/\s*\([^)]*\)\s*$/, '');
        const choices = [];
        if (here.length) choices.push({ key: 'floor', label: `이 층만 (${fl})`, detail: `마킹 ${here.length}개` });
        choices.push({ key: 'all', label: `전체 층 (${all.floorCount}개 층 확인)`, detail: `마킹 ${all.targetCount}개 · ${all.targetFloors}개 층` });
        const idx = await window.appChoose(
            `「${describeBuildingForClear(bId)}」\n내용을 비울 범위를 고르세요.\n` +
            `비우는 칸: ${DEFECT_CONTENT_CLEAR_FIELDS_TEXT} (이번 회차 사진은 떼기만)\n` +
            '핀·박스·지시선·번호·위치 칸은 그대로입니다.' + (here.length ? '' : `\n(이 층 ${fl}에는 비울 내용이 없습니다)`),
            choices.map((c) => ({ label: c.label, detail: c.detail })),
            { title: '내용 비우기 (핀 위치 유지)', okText: '다음', defaultIndex: 0 }
        );
        if (idx == null || !choices[idx]) return;
        if (choices[idx].key === 'floor') await clearDefectContentsOnFloor();
        else await clearDefectContentsForAllFloors(bId);
    }
    window.clearDefectContentsChooseScope = clearDefectContentsChooseScope;
    document.getElementById('btnClearDefectContents')?.addEventListener('click', () => {
        clearDefectContentsChooseScope().catch((e) => { console.warn('[내용 비우기] 실패', e); window.showToast?.('내용 비우기에 실패했습니다: ' + bsaErrKo(e), 'error', 5000); });
    });

    // 2026-10-23 당긴 직후 진행 중이던 동기화가 옛 번호를 다시 얹으면 빈 칸이 되살아나 여러 번 눌러야 했다 —
    // 잠시 뒤 같은 층에 빈 칸이 다시 보이면 조용히 한 번 더 당긴다(최대 3번).
    function scheduleCompactGapsRecheck(key) {
        [1200, 3500, 8000].forEach((ms) => setTimeout(() => {
            try {
                if (key !== `${state.currentBuildingId}_${state.currentFloor}`) return;
                const list = getFloorDefectsForNumbering(key);
                if (!list.length || !findDefectMarkingNumberGaps(list).length) return;
                const poolKeys = Object.keys(state.defects || {}).filter((k) => {
                    const arr = state.defects[k];
                    return Array.isArray(arr) && arr.some((d) => list.indexOf(d) >= 0);
                });
                const r = compactDefectMarkingNumberGaps(list);
                if (!r || (!r.moved && !r.healed)) return;
                poolKeys.concat([key]).forEach((k) => {
                    const arr = state.defects[k] || [];
                    if (arr.some((d) => d && d._numberChanged) && typeof markFloorKeyDirty === 'function') markFloorKeyDirty(k);
                    arr.forEach((d) => {
                        if (d && d._numberChanged) {
                            delete d._numberChanged;
                            if (typeof journalDefectChange === 'function') journalDefectChange('edit', d, k);
                        }
                    });
                });
                saveStateToLocalStorage();
                refreshAfterDefectNumberChange();
            } catch (e) { console.warn('[빈칸 당기기] 재확인 실패', e); }
        }, ms));
    }

    /** 번호가 바뀐 결함(_numberChanged)을 저장·동기화 대상으로 표시 */
    function commitCompactedNumberKeys(keys) {
        Array.from(new Set(keys)).forEach((k) => {
            const arr = state.defects[k] || [];
            if (arr.some((d) => d && d._numberChanged) && typeof markFloorKeyDirty === 'function') markFloorKeyDirty(k);
            arr.forEach((d) => {
                if (d && d._numberChanged) {
                    delete d._numberChanged;
                    if (typeof journalDefectChange === 'function') journalDefectChange('edit', d, k);
                }
            });
        });
    }

    /** 이 번호 목록(층 하나, 외부면 외부 전체)이 들어 있는 층 키들 */
    function numberingPoolKeys(list) {
        return Object.keys(state.defects || {}).filter((k) => {
            const arr = state.defects[k];
            return Array.isArray(arr) && arr.some((d) => list.indexOf(d) >= 0);
        });
    }

    /**
     * 2026-11-18 「빈칸 당기기 하면 전체층 일괄로 당기는 옵션」 — 이 건물(동)의 층마다 빈 번호를 센다.
     * 층마다 번호가 따로라 층별로 당기고, 외부 입면(외부1·2·…)은 한 번호 공간이라 한 번만.
     * 반환 [{ key, fc, label, list, gaps }] (마킹이 있는 층만)
     */
    function planCompactGapsForAllFloors(bId) {
        const base = (typeof planClearDetailForAllFloors === 'function') ? planClearDetailForAllFloors(bId, () => false) : { floors: [] };
        const seenPool = new Set();
        const out = [];
        base.floors.forEach((f) => {
            const list = getFloorDefectsForNumbering(f.key);
            if (!list.length) return;
            if (list.some((d) => seenPool.has(d))) return; // 외부: 같은 번호 공간은 한 번
            list.forEach((d) => seenPool.add(d));
            let gaps = [];
            try { gaps = findDefectMarkingNumberGaps(list); } catch (_e) { gaps = []; }
            out.push({ key: f.key, fc: f.fc, label: String(f.label || f.fc).replace(/\s*\([^)]*\)\s*$/, ''), list, gaps });
        });
        return out;
    }

    async function compactGapsAllFloors(bId) {
        // 고르는 사이 동기화가 결함을 새 객체로 바꿨을 수 있다 — 다시 읽는다
        const plan = planCompactGapsForAllFloors(bId);
        if (!plan.length) return;
        const allKeys = Array.from(new Set(plan.reduce((a, f) => a.concat(numberingPoolKeys(f.list), [f.key]), [])));
        if (typeof pushDefectHistory === 'function') pushDefectHistory(allKeys);
        let moved = 0;
        let healed = 0;
        const done = [];
        plan.forEach((f) => {
            const r = compactDefectMarkingNumberGaps(f.list);
            if (!r || (!r.moved && !r.healed)) return;
            moved += r.moved || 0;
            healed += r.healed || 0;
            done.push(f.label + (r.moved ? ` ${r.moved}개` : ''));
        });
        if (!moved && !healed) {
            window.showToast?.('채울 빈 번호가 없습니다.', 'info');
            return;
        }
        commitCompactedNumberKeys(allKeys);
        if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') discardStalePendingRemoteAfterLocalPinEdit();
        saveStateToLocalStorage();
        refreshAfterDefectNumberChange();
        scheduleCompactGapsRecheck(`${state.currentBuildingId}_${state.currentFloor}`);
        const shown = done.slice(0, 6).join(', ') + (done.length > 6 ? ` 외 ${done.length - 6}개 층` : '');
        window.showToast?.(moved
            ? `전체 층 빈 번호 당기기: ${done.length}개 층 · 번호 ${moved}개 이동 (${shown})`
            : `도면 번호 ${healed}개를 표 번호에 맞췄습니다.`, 'success', 5500);
    }

    async function compactGapsCurrentFloor(key, exteriorPool, askConfirm) {
        const confirmMsg = exteriorPool
            ? '외부 도면(외부1·2·…) 전체를 한 번호로 보고 빈 칸을 뒤에서부터 앞으로 당길까요?\n(한 도면의 빈 번호는 다른 외부 도면에 있을 수 있습니다.)'
            : '현재 층의 마킹번호 빈 칸을 뒤에서부터 앞으로 당길까요?\n(예: 1번 삭제 후 2,3,4 → 1,2,3 / 14,15,17,18 → 14,15,16,17)';
        if (askConfirm && !await window.appConfirm(confirmMsg)) return;
        // 2026-10-23 확인창을 기다리는 사이 동기화가 층 결함을 새 객체로 바꿔 끼우면, 확인 전에 잡아 둔 목록을 고쳐도
        // 화면·저장에 안 남아 두세 번 눌러야 됐다 — 확인 뒤 목록을 다시 읽는다.
        const list = getFloorDefectsForNumbering(key);
        // 외부 입면처럼 여러 도면이 한 번호 공간이면 그 층들을 모두 한 되돌리기 기록에 담는다
        const poolKeys = numberingPoolKeys(list);
        if (typeof pushDefectHistory === 'function') pushDefectHistory(poolKeys);
        const result = compactDefectMarkingNumberGaps(list);
        if (!result || (!result.moved && !result.healed)) {
            if (typeof window.showToast === 'function') window.showToast('채울 빈 번호가 없습니다.', 'info');
            return;
        }
        commitCompactedNumberKeys(poolKeys.concat([key]));
        if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') {
            discardStalePendingRemoteAfterLocalPinEdit();
        }
        saveStateToLocalStorage();
        refreshAfterDefectNumberChange();
        scheduleCompactGapsRecheck(key);
        if (typeof window.showToast === 'function') {
            window.showToast(result.moved
                ? `마킹번호 ${result.moved}개 이동: ${result.before} → ${result.after}`
                : `도면 번호 ${result.healed}개를 표 번호에 맞췄습니다.`, 'success', 4500);
        }
    }

    const btnCompactMarkingGaps = document.getElementById('btnCompactMarkingGaps');
    if (btnCompactMarkingGaps) {
        btnCompactMarkingGaps.addEventListener('click', async () => {
            const bId = state.currentBuildingId;
            const key = `${bId}_${state.currentFloor}`;
            const list = getFloorDefectsForNumbering(key);
            const exteriorPool = (typeof isExteriorFloorCode === 'function')
                ? isExteriorFloorCode(state.currentFloor)
                : (typeof window.isExteriorFloorCode === 'function' && window.isExteriorFloorCode(state.currentFloor));
            // 2026-11-18 다른 층에도 빈 번호가 있으면 범위를 묻는다(이 층만 / 전체 층 일괄)
            let plan = [];
            try { plan = bId ? planCompactGapsForAllFloors(bId) : []; } catch (e) { console.warn('[빈칸 당기기] 전체 층 확인 실패', e); plan = []; }
            const gapFloors = plan.filter((f) => f.gaps.length);
            const here = plan.find((f) => f.list.some((d) => list.indexOf(d) >= 0));
            const otherGapFloors = gapFloors.filter((f) => f !== here);
            if (!otherGapFloors.length) {
                if (!list.length) {
                    if (typeof window.showToast === 'function') window.showToast(exteriorPool ? '외부 입면에 마킹이 없습니다.' : '현재 층에 마킹이 없습니다.', 'warning');
                    return;
                }
                await compactGapsCurrentFloor(key, exteriorPool, true);
                return;
            }
            const gapCount = gapFloors.reduce((s, f) => s + f.gaps.length, 0);
            const herePart = here && here.gaps.length ? `빈 번호 ${here.gaps.slice(0, 6).join(', ')}${here.gaps.length > 6 ? ' …' : ''}` : '빈 번호 없음';
            const hereLabel = exteriorPool ? '외부 도면 전체' : (here ? here.label : '이 층');
            const choices = [];
            if (list.length) choices.push({ key: 'floor', label: `이 층만 (${hereLabel})`, detail: herePart });
            choices.push({
                key: 'all',
                label: `전체 층 일괄 (${gapFloors.length}개 층)`,
                detail: `빈 번호 ${gapCount}개 · ${gapFloors.slice(0, 5).map((f) => f.label).join(', ')}${gapFloors.length > 5 ? ' …' : ''}`
            });
            const idx = await window.appChoose(
                `「${describeBuildingForClear(bId)}」\n마킹번호 빈 칸을 뒤에서부터 앞으로 당길 범위를 고르세요.\n` +
                '층마다 번호를 따로 당깁니다(외부 입면은 외부 전체를 한 번호로).\n되돌리기(Ctrl+Z) 한 번으로 모두 되돌릴 수 있습니다.',
                choices.map((c) => ({ label: c.label, detail: c.detail })),
                { title: '빈 번호 당기기', okText: '당기기', defaultIndex: 0 }
            );
            if (idx == null || !choices[idx]) return;
            if (choices[idx].key === 'all') await compactGapsAllFloors(bId);
            else await compactGapsCurrentFloor(key, exteriorPool, false);
        });
    }

    /**
     * 2026-11-11 결함 번호 직접 바꾸기(NO.74-2 같은 하위번호 포함, js/shared/defect-sub-no.js).
     * 기둥 하나에 균열 여러 개 → 번호칸은 따로 두고 74-1, 74-2 … (통합 없이). 묶인 결함은 본번호만 바꾼다.
     */
    function defectRenumberLabelFor(d) {
        if (!d) return 'NO.?';
        const raw = d.groupId ? (d.groupNo || stripDefectNoSuffix(d.no || '')) : (d.no || '');
        return String(raw || 'NO.?');
    }
    function syncDefectRenumberButton(defect) {
        const btn = document.getElementById('btnDefectRenumber');
        if (!btn) return;
        const show = !!(defect && defect.id && !defect.surveyExtra && !window._defectBulkEditIds?.length);
        btn.hidden = !show;
        if (show) btn.textContent = `${defectRenumberLabelFor(defect)} ✎`;
    }
    window.syncDefectRenumberButton = syncDefectRenumberButton;

    async function renumberOpenDefect() {
        const api = window.BSA && window.BSA.shared && window.BSA.shared.defectSubNo;
        const pinId = document.getElementById('defectPinId')?.value;
        if (!api || !pinId || !state.currentBuildingId) return;
        const key = `${state.currentBuildingId}_${state.currentFloor}`;
        const findTarget = () => ((state.defects && state.defects[key]) || []).find((d) => d && d.id === pinId) || null;
        let target = findTarget();
        if (!target) return;
        const cur = defectRenumberLabelFor(target).replace(/^NO\.?\s*/i, '');
        const grouped = !!(target.groupId && (getFloorDefectsForNumbering(key) || []).filter((d) => d && d.groupId === target.groupId).length > 1);
        const hint = grouped
            ? '묶인 결함입니다. 본번호만 바꿀 수 있습니다(묶음째 이동).'
            : '하위번호도 쓸 수 있습니다: 74-2, 74-3 … (원래 NO.74는 자동으로 74-1)\n번호칸은 따로 두고, 통계에서는 같은 본번호를 한 개소(가장 넓은 균열)로 셉니다.';
        const input = await window.appPrompt(`새 결함 번호\n${hint}`, cur, { title: '결함 번호 바꾸기', okText: '바꾸기' });
        if (input == null) return;
        // 입력을 기다리는 사이 동기화가 결함을 새 객체로 바꿔 끼웠을 수 있다 — 다시 읽는다(빈칸 당기기와 같은 이유)
        target = findTarget();
        if (!target) return;
        const pool = getFloorDefectsForNumbering(key);
        const plan = api.planRenumber(pool, target, input);
        if (!plan.ok) {
            await window.appAlert(plan.reason, { title: '번호를 바꿀 수 없습니다' });
            return;
        }
        if (plan.unchanged) return;
        const poolKeys = Object.keys(state.defects || {}).filter((k) => {
            const arr = state.defects[k];
            return Array.isArray(arr) && arr.some((d) => pool.indexOf(d) >= 0);
        });
        if (typeof pushDefectHistory === 'function') pushDefectHistory(poolKeys);
        api.applyRenumber(plan, {
            stamp: stampDefectNumberChanged,
            groupNumbering: applyDefectGroupNumbering
        });
        poolKeys.concat([key]).forEach((k) => {
            const arr = state.defects[k] || [];
            if (arr.some((d) => d && d._numberChanged) && typeof markFloorKeyDirty === 'function') markFloorKeyDirty(k);
            arr.forEach((d) => {
                if (d && d._numberChanged) {
                    delete d._numberChanged;
                    if (typeof journalDefectChange === 'function') journalDefectChange('edit', d, k);
                }
            });
        });
        if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') discardStalePendingRemoteAfterLocalPinEdit();
        // 수정창 숨은 번호 칸도 맞춘다(자동 저장이 옛 번호를 되써넣지 않게)
        const noEl = document.getElementById('defectNo');
        if (noEl) noEl.value = target.no || '';
        saveStateToLocalStorage();
        refreshAfterDefectNumberChange();
        syncDefectRenumberButton(target);
        const alsoMsg = (plan.extra || []).map((x) => ` · 원래 ${x.from} → ${x.no}`).join('');
        window.showToast?.(`번호를 ${plan.no}(으)로 바꿨습니다.${alsoMsg}`, 'success', alsoMsg ? 5000 : 3000);
    }
    document.getElementById('btnDefectRenumber')?.addEventListener('click', () => {
        renumberOpenDefect().catch((e) => {
            console.warn('[번호 바꾸기] 실패', e);
            window.showToast?.('번호 바꾸기에 실패했습니다: ' + bsaErrKo(e), 'error', 5000);
        });
    });

    const btnConvertDefectShape = document.getElementById('btnConvertDefectShape');
    if (btnConvertDefectShape) {
        btnConvertDefectShape.addEventListener('click', async () => {
            const pinId = document.getElementById('defectPinId')?.value;
            if (!pinId || !state.currentBuildingId) {
                window.showToast?.('저장된 마킹만 형태를 바꿀 수 있습니다.', 'warning');
                return;
            }
            const key = `${state.currentBuildingId}_${state.currentFloor}`;
            const list = (state.defects && state.defects[key]) || [];
            const defect = list.find((d) => d && d.id === pinId);
            if (!defect) {
                window.showToast?.('마킹을 찾을 수 없습니다.', 'warning');
                return;
            }
            const mode = btnConvertDefectShape.dataset.mode || 'to-area';
            const toArea = mode === 'to-area';
            const msg = toArea
                ? '이 핀 마킹을 영역(사각형) 마킹으로 바꿀까요?\n(중심 tip 기준으로 기본 영역이 생깁니다. 이후 크기·위치는 도면에서 조절하세요.)'
                : '이 영역 마킹을 핀(화살표) 마킹으로 바꿀까요?\n(영역 중심이 tip이 됩니다.)';
            if (!await window.appConfirm(msg)) return;
            if (typeof pushDefectHistory === 'function') pushDefectHistory();
            const ok = toArea ? convertDefectPinToArea(defect) : convertDefectAreaToPin(defect);
            if (!ok) {
                window.showToast?.('형태 변경에 실패했습니다.', 'error');
                return;
            }
            if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') {
                discardStalePendingRemoteAfterLocalPinEdit();
            }
            // 모달 pending 좌표/영역 동기화
            if (toArea) {
                window._pendingAreaRect = {
                    x1: defect.areaX1, y1: defect.areaY1,
                    x2: defect.areaX2, y2: defect.areaY2,
                    areaShape: defect.areaShape || 'rect',
                    areaAngle: defect.areaAngle || 0,
                    areaPoints: defect.areaPoints
                };
            } else {
                window._pendingAreaRect = null;
            }
            window._pendingPinCoords = {
                x: defect.x, y: defect.y,
                targetX: defect.targetX, targetY: defect.targetY
            };
            saveStateToLocalStorage();
            if (typeof setDefectAreaStylePanelVisible === 'function') {
                setDefectAreaStylePanelVisible(!!toArea, defect);
            }
            if (toArea && typeof syncDefectAreaStyleUi === 'function') {
                syncDefectAreaStyleUi(defect.areaFillStyle || 'hatch', defect.areaBorderStyle || 'dashed');
            }
            const titleEl2 = document.getElementById('defectModalTitle');
            if (titleEl2) titleEl2.textContent = toArea ? '⬚ 결함 영역 수정' : '📍 결함 핀 수정';
            syncDefectShapeConvertButton(defect);
            if (typeof drawCanvas === 'function') drawCanvas();
            if (typeof renderSurveyTable === 'function') renderSurveyTable();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
            window.showToast?.(toArea ? '영역 마킹으로 변경했습니다.' : '핀 마킹으로 변경했습니다.', 'success');
        });
    }

    document.querySelectorAll('[data-area-shape-convert]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            if (btn.disabled) return;
            const targetShape = btn.getAttribute('data-area-shape-convert');
            const pinId = document.getElementById('defectPinId')?.value;
            if (!pinId || !state.currentBuildingId) {
                window.showToast?.('저장된 마킹만 모양을 바꿀 수 있습니다.', 'warning');
                return;
            }
            const key = `${state.currentBuildingId}_${state.currentFloor}`;
            const list = (state.defects && state.defects[key]) || [];
            const defect = list.find((d) => d && d.id === pinId);
            if (!defect) {
                window.showToast?.('마킹을 찾을 수 없습니다.', 'warning');
                return;
            }
            const wasArea = defect.shapeType === 'area' && defect.areaX1 !== undefined;
            const wantShape = normalizeAreaShape(targetShape);
            if (!wasArea && isPolyPointAreaShape(wantShape)) {
                // 일반(핀) 마킹 → 다각형·선: 입력창 내용을 저장하고 도면에 점을 찍어 그린다(번호·사진·내용 유지)
                if (window._defectAutoApplyTimer) {
                    window.clearTimeout(window._defectAutoApplyTimer);
                    window._defectAutoApplyTimer = null;
                }
                if (typeof commitDefectFromForm === 'function' && isDefectModalOpen()) {
                    try {
                        await commitDefectFromForm({
                            pushHistory: !window._defectEditSessionHistoryPushed,
                            uploadPhotos: !!window._defectPhotosDirty
                        });
                        window._defectEditSessionHistoryPushed = true;
                    } catch (_e) { /* 그리기는 계속 */ }
                }
                closeDefectModal({ discardPending: true });
                startAreaPolygonRedraw(defect, wantShape, { fromPin: true });
                return;
            }
            if (typeof pushDefectHistory === 'function') pushDefectHistory();
            let ok;
            if (!wasArea) {
                // 핀 → 네모/타원 영역
                ok = convertDefectPinToArea(defect);
                if (ok && wantShape !== 'rect') ok = convertDefectAreaShape(defect, wantShape);
            } else {
                ok = convertDefectAreaShape(defect, targetShape);
            }
            if (!ok) {
                window.showToast?.('모양 변경에 실패했습니다.', 'error');
                return;
            }
            if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') {
                discardStalePendingRemoteAfterLocalPinEdit();
            }
            window._pendingAreaRect = {
                x1: defect.areaX1, y1: defect.areaY1,
                x2: defect.areaX2, y2: defect.areaY2,
                areaShape: defect.areaShape || 'rect',
                areaAngle: defect.areaAngle || 0,
                areaPoints: defect.areaPoints
            };
            window._pendingPinCoords = {
                x: defect.x, y: defect.y,
                targetX: defect.targetX, targetY: defect.targetY
            };
            saveStateToLocalStorage();
            if (typeof setDefectAreaStylePanelVisible === 'function') {
                setDefectAreaStylePanelVisible(true, defect);
            }
            const angEl = document.getElementById('defectAreaAngle');
            if (angEl) angEl.value = String(Math.round(Number(defect.areaAngle) || 0));
            if (!wasArea) {
                if (typeof syncDefectAreaStyleUi === 'function') syncDefectAreaStyleUi(defect.areaFillStyle || 'hatch', defect.areaBorderStyle || 'dashed');
                const titleElConv = document.getElementById('defectModalTitle');
                if (titleElConv) titleElConv.textContent = '⬚ 결함 영역 수정';
            }
            syncDefectShapeConvertButton(defect);
            if (typeof drawCanvas === 'function') drawCanvas();
            if (typeof renderSurveyTable === 'function') renderSurveyTable();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
            window.showToast?.(`${areaShapeConvertPhrase(targetShape)} 변경했습니다.`, 'success');
        });
    });

    const btnRedrawDefectPolygon = document.getElementById('btnRedrawDefectPolygon');
    if (btnRedrawDefectPolygon) {
        btnRedrawDefectPolygon.addEventListener('click', async () => {
            const pinId = document.getElementById('defectPinId')?.value;
            if (!pinId || !state.currentBuildingId) {
                window.showToast?.('저장된 영역 마킹만 다시 그릴 수 있습니다.', 'warning');
                return;
            }
            const key = `${state.currentBuildingId}_${state.currentFloor}`;
            const list = (state.defects && state.defects[key]) || [];
            const defect = list.find((d) => d && d.id === pinId);
            if (!defect || !(defect.shapeType === 'area' && defect.areaX1 !== undefined)) {
                window.showToast?.('영역 마킹만 다각형을 다시 그릴 수 있습니다.', 'warning');
                return;
            }
            if (window._defectAutoApplyTimer) {
                window.clearTimeout(window._defectAutoApplyTimer);
                window._defectAutoApplyTimer = null;
            }
            if (typeof commitDefectFromForm === 'function' && isDefectModalOpen()) {
                try {
                    await commitDefectFromForm({
                        pushHistory: !window._defectEditSessionHistoryPushed,
                        uploadPhotos: !!window._defectPhotosDirty
                    });
                    window._defectEditSessionHistoryPushed = true;
                } catch (_e) { /* 기하 다시그리기는 계속 */ }
            }
            closeDefectModal({ discardPending: true });
            startAreaPolygonRedraw(defect, getAreaShape(defect) === 'polyline' ? 'polyline' : 'polygon');
        });
    }

    if (btnImportCadPins && inputImportCadPins) {
        // 바탕화면 cad_defects_import.json 이 있으면 파일 창 없이 바로(없거나 못 읽으면 지금처럼 파일 창)
        btnImportCadPins.addEventListener('click', () => { cadImportFromDesktop().catch((e) => { console.warn('[CAD] 바탕화면 불러오기 실패', e); inputImportCadPins.click(); }); });
        inputImportCadPins.addEventListener('change', window.importCadPinsJson);
    }


    // --- 9-2. 도면 교체 후 마킹 위치 맞추기 (2026-11-12) ---
    // PDF → DXF처럼 같은 층 도면을 바꾸면 테두리·범위가 달라져 마킹이 어긋난다. 도면 내용은 같은 축척이라
    // 옛 도면과 새 도면에서 같은 점 두 쌍(예: 기둥 모서리 두 개)만 찍으면 층 마킹 전체를 한 번에 옮길 수 있다.
    // - 도면을 바꾸기 직전 옛 도면 그림(+그때 좌표 기준 크기)을 이 기기에 보관 → 맞출 때 새 도면 위에 빨갛게 겹쳐 보여 준다.
    // - 보관된 옛 도면이 없으면(다른 기기에서 바꿨거나 이 기능 전에 바꿈) 마킹 점을 「옛 위치」로 찍는다.
    // - 계산은 js/core/marking-align.js(BSA.markingAlign). 미리보기는 자료를 바꾸지 않고 그릴 때만 옮겨 그린다.
    const DRAWING_ALIGN_DB = 'bsa-drawing-align';
    const DRAWING_ALIGN_STORE = 'prev';
    let _drawingAlignDbPromise = null;
    const _drawingAlignPendingKeys = new Set();
    let _drawingAlignPendingLoaded = false;
    let _drawingAlignLastBadgeKey = null;
    const _drawingAlignToastShown = new Set();
    // 2026-12-11 이 기기에서 방금 도면을 바꾼 층 — 새 도면이 뜨면 맞추기를 자동으로 열고 테두리로 맞춘 미리보기를 보인다
    const _drawingAlignAutoStartKeys = new Set();

    function openDrawingAlignDb() {
        if (_drawingAlignDbPromise) return _drawingAlignDbPromise;
        _drawingAlignDbPromise = new Promise((resolve, reject) => {
            if (!window.indexedDB) { reject(new Error('IndexedDB 없음')); return; }
            const req = indexedDB.open(DRAWING_ALIGN_DB, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(DRAWING_ALIGN_STORE)) db.createObjectStore(DRAWING_ALIGN_STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        _drawingAlignDbPromise.catch(() => { _drawingAlignDbPromise = null; });
        return _drawingAlignDbPromise;
    }

    async function drawingAlignDbOp(mode, key, value) {
        try {
            const db = await openDrawingAlignDb();
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(DRAWING_ALIGN_STORE, mode === 'get' || mode === 'keys' ? 'readonly' : 'readwrite');
                const st = tx.objectStore(DRAWING_ALIGN_STORE);
                let req = null;
                if (mode === 'get') req = st.get(key);
                else if (mode === 'keys') req = st.getAllKeys();
                else if (mode === 'put') st.put(value, key);
                else if (mode === 'delete') st.delete(key);
                if (req) {
                    req.onsuccess = () => resolve(req.result == null ? null : req.result);
                    req.onerror = () => reject(req.error);
                } else {
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => reject(tx.error);
                }
            });
        } catch (e) {
            console.warn('[마킹 맞추기] 기기 저장소 ' + mode + ' 실패', e);
            return mode === 'keys' ? [] : null;
        }
    }

    function loadDrawingAlignPendingKeys() {
        if (_drawingAlignPendingLoaded) return;
        _drawingAlignPendingLoaded = true;
        drawingAlignDbOp('keys').then((keys) => {
            (keys || []).forEach((k) => _drawingAlignPendingKeys.add(String(k)));
            _drawingAlignLastBadgeKey = null;
            if (typeof drawCanvas === 'function') drawCanvas();
        });
    }

    function countFloorAlignableMarkings(floorKey) {
        const MA = window.BSA && window.BSA.markingAlign;
        const has = (o) => (MA ? MA.hasPosition(o) : !!o);
        const defects = ((state.defects && state.defects[floorKey]) || []).filter(has).length;
        const ndt = ((state.ndtData && state.ndtData[floorKey]) || []).filter(has).length
            + ((state.ndtDisplacementGroups && state.ndtDisplacementGroups[floorKey]) || []).filter(has).length;
        const SM = window.BSA && window.BSA.structMembers;
        const struct = SM ? SM.listFor(state, floorKey).length + (SM.overlayFor(state, floorKey) ? 1 : 0) : 0;
        return { defects, ndt, struct, total: defects + ndt + struct };
    }

    /**
     * 2026-11-26 구조 부재(기둥·거더·빔·통심선)·구조도 그림, 비파괴 마킹을 결함과 같은 변환 T로 옮긴다.
     * 「마킹 맞추기」 확정과 「새 도면 비율에 맞춰 옮길까요?」 둘 다 쓴다. → { struct, ndt } 옮긴 개수
     */
    function moveFloorExtrasByTransform(floorKey, T, opts) {
        const o = opts || {};
        const MA = window.BSA && window.BSA.markingAlign;
        const out = { struct: 0, ndt: 0 };
        if (!MA || !T || !floorKey) return out;
        if (o.ndt) {
            ((state.ndtData && state.ndtData[floorKey]) || []).forEach((it) => {
                if (!it || !MA.hasPosition(it)) return;
                // 2026-12-16 시각은 「바로 다음」으로만 — 지금 시각을 찍으면 다른 기기가 그 전에 옮기거나 지운 것을 이겨 버린다(기록: alignLog)
                window.BSA.syncMerge.transformNdtKeepingStamps(it, (r) => MA.transformNdtItem(r, T), 1);
                if (it.id && typeof journalRecord === 'function') journalRecord('ndt', it.id, floorKey);
                out.ndt++;
            });
            ((state.ndtDisplacementGroups && state.ndtDisplacementGroups[floorKey]) || []).forEach((g) => {
                if (!g || !MA.hasPosition(g)) return;
                window.BSA.syncMerge.transformNdtKeepingStamps(g, (r) => MA.transformDispGroup(r, T), 1);
                if (g.id && typeof journalRecord === 'function') journalRecord('ndt', g.id, floorKey);
                out.ndt++;
            });
        }
        const SM = window.BSA && window.BSA.structMembers;
        if (o.struct && SM) {
            const now = Date.now();
            SM.listFor(state, floorKey).slice().forEach((m) => {
                const p = MA.transformStructMember(m, T);
                if (p && SM.update(state, floorKey, m.id, p, now)) out.struct++;
            });
            const ov = SM.overlayFor(state, floorKey);
            const fit = ov && MA.composeOverlayFit(ov.fit, T);
            if (fit && SM.setOverlay(state, floorKey, Object.assign({}, ov, { fit }), now)) out.struct++;
        }
        return out;
    }
    window.moveFloorExtrasByTransform = moveFloorExtrasByTransform;

    /** 비파괴 탭에 따로 넣은 도면이 있으면 비파괴 마킹은 그 도면 좌표 — 층 도면을 바꿔도 옮기지 않는다 */
    function floorNdtUsesOwnDrawing(floorKey) {
        if (state.ndtImages && state.ndtImages[floorKey]) return true;
        const ref = (typeof ndtDrawingRefFor === 'function') ? ndtDrawingRefFor(floorKey) : null;
        return !!(ref && ref.id);
    }

    function loadImageForAlign(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous';
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('옛 도면 그림을 읽지 못함'));
            img.src = src;
        });
    }

    /** 도면을 바꾸기 직전: 옛 도면 그림과 그때의 좌표 기준 크기를 보관한다(마킹이 있는 층만). 실패해도 교체는 계속 */
    async function captureFloorDrawingForAlign(bldg, floorCode) {
        if (!bldg || !bldg.id || !floorCode) return false;
        const floorKey = `${bldg.id}_${floorCode}`;
        if (countFloorAlignableMarkings(floorKey).total === 0) return false;
        // 아직 맞추지 않은 옛 도면이 있으면 그대로 둔다 — 마킹은 여전히 그 도면 좌표다(교체를 두 번 한 경우)
        const existing = await drawingAlignDbOp('get', floorKey);
        if (existing && existing.src) return false;

        // 2026-11-12 여러 층을 한꺼번에 바꾸면 이 기기에서 안 열어 본 층은 그림이 서버 주소(https)뿐이라
        // 캔버스로 못 읽어(CORS) 옛 도면이 비었다 → 도면 화면이 그림을 찾는 순서대로 하나씩 시도:
        // 기기(4000 티어·메모리·IndexedDB) → 열린 층 화면 → 서버 4000 티어 → 서버 원본 그림 → 옛 PDF를 직접 그림
        if (typeof window.updateLoadingText === 'function') window.updateLoadingText(`옛 도면 보관 중... (${floorCode})`);
        const usable = (u) => (typeof isUsableRasterDrawingUrl === 'function')
            ? isUsableRasterDrawingUrl(u)
            : (typeof u === 'string' && (u.startsWith('data:image/') || u.startsWith('blob:')));
        // ⚠️ 여기서는 **읽기만** 한다(2026-11-12). 예전엔 「받아서 기기에 저장」하는 함수(fetchAndCacheCloudFloorDrawingTier·
        // resolveFloorPdfDataUrlAsync·idbGetFloorDrawingTier)를 불렀는데, 그 저장이 끝나기를 기다리지 않아
        // 바로 뒤 교체 단계가 옛 그림을 지운 다음에 옛 그림이 다시 기기에 써지고 「저장됨」 표시까지 남아
        // 새 도면을 넣어도 옛 도면이 계속 보였다. 서버도 저장하지 않는 낮은 단계 읽기 함수만 쓴다.
        const sources = [
            async () => (typeof idbGet === 'function') ? idbGet('floorDrawingTiers', `${bldg.id}_${floorCode}_4000`) : null,
            async () => {
                if (typeof idbGet !== 'function') return null;
                const bundled = await idbGet('floorDrawingTiers', floorKey);
                return (bundled && typeof bundled === 'object') ? (bundled['4000'] || bundled[4000] || null) : null;
            },
            async () => {
                const tiers = bldg.floorDrawingTiers && bldg.floorDrawingTiers[floorCode];
                if (!tiers || typeof tiers !== 'object') return null;
                return ['4000', '8000', '2000', '16000'].map((k) => tiers[k]).find(usable) || null;
            },
            async () => bldg.floorDrawings && bldg.floorDrawings[floorCode],
            async () => (typeof idbGet === 'function') ? idbGet('floorDrawings', floorKey) : null,
            async () => (state.currentBuildingId === bldg.id && state.currentFloor === floorCode && state.bgImage)
                ? { img: state.bgImage } : null,
            async () => (typeof fetchCloudFloorDrawingTier === 'function' && navigator.onLine !== false)
                ? fetchCloudFloorDrawingTier(bldg.id, floorCode, 4000) : null,
            async () => (typeof fetchCloudFloorDrawingDataUrl === 'function' && navigator.onLine !== false)
                ? fetchCloudFloorDrawingDataUrl(bldg.id, floorCode) : null,
            async () => {
                if (typeof window.renderPdfDataUrlToImage !== 'function') return null;
                if (typeof isFloorPdfRemovedHere === 'function' && isFloorPdfRemovedHere(bldg, floorCode)) return null;
                const isPdf = (u) => typeof u === 'string' && u.startsWith('data:application/pdf');
                let pdf = bldg.floorDrawingPdfs && bldg.floorDrawingPdfs[floorCode];
                if (!isPdf(pdf) && typeof idbGet === 'function') pdf = await idbGet('floorDrawingPdfs', floorKey);
                if (!isPdf(pdf) && typeof fetchFloorDrawingPdfFromCloud === 'function' && navigator.onLine !== false) {
                    pdf = await fetchFloorDrawingPdfFromCloud(bldg.id, floorCode);
                }
                if (!isPdf(pdf)) return null;
                return window.renderPdfDataUrlToImage(pdf, window.FLOOR_DRAWING_PDF_PREVIEW_DIM || 4000, 6000000, undefined, { quality: 0.85 });
            }
        ];
        let img = null;
        for (const get of sources) {
            try {
                const v = await get();
                if (!v) continue;
                if (v.img) {
                    // 화면에 떠 있는 그림 — 캔버스로 읽을 수 있는지(CORS) 먼저 확인
                    const t = document.createElement('canvas'); t.width = 1; t.height = 1;
                    const tc = t.getContext('2d'); tc.drawImage(v.img, 0, 0, 1, 1); tc.getImageData(0, 0, 1, 1);
                    img = v.img;
                } else {
                    if (!usable(v) || String(v).startsWith('data:application/pdf')) continue;
                    img = await loadImageForAlign(v);
                }
                if (img && (img.naturalWidth || img.width) > 0) break;
                img = null;
            } catch (e) {
                img = null;
                console.warn('[마킹 맞추기] 옛 도면 후보 실패 — 다음으로', floorCode, e);
            }
        }
        if (!img) {
            console.warn('[마킹 맞추기] 옛 도면을 못 찾아 보관하지 못함', floorKey);
            return false;
        }
        const nw = img.naturalWidth || img.width, nh = img.naturalHeight || img.height;
        if (!(nw > 0 && nh > 0)) return false;

        // 마킹 좌표 기준 크기 — 화면에 열려 있던 층이면 그 값, 아니면 옛 PDF(4000px 기준), 그것도 없으면 그림 크기
        let refW = 0, refH = 0;
        const fpr = state.floorPlanRef;
        if (fpr && fpr.bldgId === bldg.id && fpr.floorCode === floorCode && fpr.w > 0 && fpr.h > 0) {
            refW = fpr.w; refH = fpr.h;
        }
        const pdfRemoved = typeof isFloorPdfRemovedHere === 'function' && isFloorPdfRemovedHere(bldg, floorCode);
        if (!(refW > 0) && !pdfRemoved && typeof window.getPdfRefPixelSize === 'function') {
            let pdf = bldg.floorDrawingPdfs && bldg.floorDrawingPdfs[floorCode];
            if (!(typeof pdf === 'string' && pdf.startsWith('data:application/pdf')) && typeof idbGet === 'function') {
                pdf = await idbGet('floorDrawingPdfs', floorKey);
            }
            if (typeof pdf === 'string' && pdf.startsWith('data:application/pdf')) {
                try {
                    const r = await window.getPdfRefPixelSize(pdf, window.FLOOR_DRAWING_PDF_PREVIEW_DIM || 4000);
                    if (r && r.w > 0 && r.h > 0) { refW = r.w; refH = r.h; }
                } catch (_e) { /* 그림 크기로 */ }
            }
        }
        if (!(refW > 0 && refH > 0)) { refW = nw; refH = nh; }

        // 4000px 안쪽 JPEG로 줄여 보관(겹쳐 보기용이라 이 정도면 충분)
        const k = Math.min(1, 4000 / Math.max(nw, nh));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(nw * k));
        cv.height = Math.max(1, Math.round(nh * k));
        const cx = cv.getContext('2d');
        cx.fillStyle = '#ffffff';
        cx.fillRect(0, 0, cv.width, cv.height);
        cx.drawImage(img, 0, 0, cv.width, cv.height);
        const dataUrl = cv.toDataURL('image/jpeg', 0.82);
        await drawingAlignDbOp('put', floorKey, {
            src: dataUrl, refW, refH, at: Date.now(), bldgId: bldg.id, floorCode
        });
        _drawingAlignPendingKeys.add(floorKey);
        _drawingAlignToastShown.delete(floorKey);
        _drawingAlignAutoStartKeys.add(floorKey);
        _drawingAlignLastBadgeKey = null;
        return true;
    }

    /** 교체 흐름에서 부른다 — 층마다 최대 45초(서버에서 받거나 PDF를 그릴 수 있음), 실패해도 교체를 막지 않는다 */
    async function captureFloorDrawingForAlignSafe(bldg, floorCode) {
        const loadingEl = document.querySelector('#globalLoadingOverlay .loading-text');
        const prevText = loadingEl ? loadingEl.textContent : '';
        try {
            return await Promise.race([
                captureFloorDrawingForAlign(bldg, floorCode),
                new Promise((resolve) => setTimeout(() => resolve(false), 45000))
            ]);
        } catch (e) {
            console.warn('[마킹 맞추기] 옛 도면 보관 실패(교체는 계속)', e);
            return false;
        } finally {
            if (loadingEl && prevText) loadingEl.textContent = prevText;
        }
    }
    window.captureFloorDrawingForAlign = captureFloorDrawingForAlignSafe;

    /** 화면을 그릴 때마다(가벼움): 지금 층에 맞추지 않은 옛 도면이 있으면 버튼을 강조하고 한 번 알린다 */
    function refreshDrawingAlignBadge() {
        loadDrawingAlignPendingKeys();
        const key = (state.currentBuildingId && state.currentFloor) ? `${state.currentBuildingId}_${state.currentFloor}` : '';
        if (key === _drawingAlignLastBadgeKey) return;
        _drawingAlignLastBadgeKey = key;
        const pending = !!key && _drawingAlignPendingKeys.has(key);
        const btn = document.getElementById('btnAlignMarkingsToDrawing');
        if (btn) btn.classList.toggle('drawing-align-pending', pending);
        const menuBtn = document.getElementById('btnToolbarMenuDrawing');
        if (menuBtn) menuBtn.classList.toggle('has-align-pending', pending);
        const quickBtn = document.getElementById('btnAlignMarkingsPendingQuick');
        if (quickBtn) {
            quickBtn.hidden = !pending;
            quickBtn.classList.toggle('drawing-align-pending', pending);
        }
        const mobileBtn = document.getElementById('mobileBtnAlignMarkings');
        if (mobileBtn) mobileBtn.classList.toggle('drawing-align-pending', pending);
        if (pending && _drawingAlignAutoStartKeys.has(key) && !window.drawingAlignState) {
            _drawingAlignAutoStartKeys.delete(key);
            _drawingAlignToastShown.add(key);
            scheduleDrawingAlignAutoStart(key);
            return;
        }
        if (pending && !_drawingAlignToastShown.has(key) && !window.drawingAlignState) {
            _drawingAlignToastShown.add(key);
            const cnt = countFloorAlignableMarkings(key);
            if (cnt.total > 0) {
                window.showToast?.(`이 층 도면이 바뀌었습니다. 마킹 ${cnt.total}개가 옛 도면 위치입니다 — 「📐 마킹 맞추기」로 새 도면에 맞추세요.`, 'info', 7000);
            }
        }
    }

    /**
     * 2026-12-11 도면을 새로 넣으면 마킹이 옛 도면 좌표 그대로라 어긋났다(「마킹 맞추기」를 찾아 눌러야 했다).
     * → 새 도면이 화면에 뜨면 맞추기를 자동으로 열고, 옛 도면 그림이 있으면 바깥 테두리로 맞춘 미리보기까지 만든다.
     *   확정은 사람이 한다(미리보기가 틀리면 다시 찍기·미세 조정·끌어 옮기기).
     */
    function scheduleDrawingAlignAutoStart(floorKey, tries) {
        const n = tries || 0;
        setTimeout(async () => {
            if (drawingAlignFloorKey() !== floorKey || window.drawingAlignState || window.cadCalibrationState) return;
            const overlay = document.getElementById('globalLoadingOverlay');
            const loading = overlay && overlay.offsetParent !== null && !overlay.hidden
                && getComputedStyle(overlay).display !== 'none';
            if (!state.bgImage || loading) {
                if (n < 20) scheduleDrawingAlignAutoStart(floorKey, n + 1);
                return;
            }
            try {
                await startDrawingAlign({ autoMatch: false });
                const st = window.drawingAlignState;
                if (st && st.floorKey === floorKey && st.ghost && st.ghost.raw) {
                    let matched = false;
                    try {
                        window.showLoading?.('도면 자동 맞추기 계산 중...');
                        await new Promise((resolve) => {
                            const t = setTimeout(resolve, 50);
                            requestAnimationFrame(() => { clearTimeout(t); resolve(); });
                        });
                        if (window.drawingAlignState === st && drawingAlignFloorKey() === floorKey) {
                            matched = runAutoAlignDrawing();
                        }
                    } finally {
                        window.hideLoading?.();
                    }
                    if (window.drawingAlignState !== st || drawingAlignFloorKey() !== floorKey) return;
                    if (matched && st.autoResult) {
                        const pct = Math.round(st.autoResult.score * 100);
                        window.showToast?.(
                            st.autoResult.confidence === 'high'
                                ? `자동으로 맞췄습니다(일치도 ${pct}%). 확인 후 「✅ 확정」을 누르세요.`
                                : `자동으로 맞췄습니다(일치도 ${pct}%). 어긋난 곳이 있으면 미세 조정하거나 「직접 점 찍기」를 누르세요.`,
                            st.autoResult.confidence === 'high' ? 'success' : 'info',
                            6500
                        );
                    } else {
                        autoAlignByFrame();
                        if (!window.drawingAlignState || !window.drawingAlignState.T) {
                            window.showToast?.('도면이 바뀌었습니다 — 옛 도면(빨강)과 새 도면에서 같은 점을 차례로 눌러 마킹을 맞추세요.', 'info', 7000);
                        }
                    }
                } else if (st) {
                    window.showToast?.('도면이 바뀌었습니다 — 마킹의 점과 새 도면의 같은 자리를 차례로 눌러 맞추세요.', 'info', 7000);
                }
            } catch (e) {
                console.warn('[마킹 맞추기] 자동 시작 실패', e);
            }
        }, 900);
    }

    // ---- 맞추기 진행 ----
    window.drawingAlignState = null;
    // 2026-11-16 2점(이동·배율·큰 회전) / 3점(회전·가로세로 배율·뒤집힘까지) 중 고른다. 고른 값은 이 기기에 기억
    const DRAWING_ALIGN_POINTS_KEY = 'bsa-drawing-align-points';
    function loadDrawingAlignPointCount() {
        try { return localStorage.getItem(DRAWING_ALIGN_POINTS_KEY) === '3' ? 3 : 2; } catch (_e) { return 2; }
    }
    function saveDrawingAlignPointCount(n) {
        try { localStorage.setItem(DRAWING_ALIGN_POINTS_KEY, String(n)); } catch (_e) { /* 기억 못 해도 그만 */ }
    }

    /** 찍기 단계 안내. 옛 → 새를 한 쌍씩: 단계 0·2·4 = 옛, 1·3·5 = 새 */
    function drawingAlignPickText(st, ghostOn) {
        const total = st.pointCount * 2;
        const i = st.step;
        const no = Math.floor(i / 2) + 1;
        const tag = `<b>${i + 1}/${total}</b> `;
        if (i % 2 === 1) return tag + '검은 <b>새 도면</b>에서 같은 점을 누르세요';
        const where = no === 1 ? '예: 왼쪽 위 기둥 모서리'
            : (st.pointCount === 3
                ? (no === 2 ? '1에서 멀리, 예: 오른쪽 위 기둥' : '1·2와 한 줄이 아닌 곳, 예: 왼쪽 아래 기둥')
                : '1에서 멀리 떨어진 곳, 예: 오른쪽 아래 기둥');
        if (ghostOn) return tag + `빨간 <b>옛 도면</b>에서 기준점 ${no}(${where})을 누르세요`;
        return tag + (no === 1 ? '옮길 <b>마킹의 점</b> 하나(지시선 끝 등)를 누르세요 — 지금 있는 자리'
            : `${no === 3 ? '앞의 두 점과 한 줄이 아닌' : '멀리 떨어진'} 다른 <b>마킹의 점</b>을 누르세요 — 지금 있는 자리`);
    }

    function drawingAlignFloorKey() {
        return (state.currentBuildingId && state.currentFloor) ? `${state.currentBuildingId}_${state.currentFloor}` : '';
    }

    async function buildAlignGhost(rec) {
        const MA = window.BSA && window.BSA.markingAlign;
        const img = await loadImageForAlign(rec.src);
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(img, 0, 0);
        try {
            const data = cx.getImageData(0, 0, w, h);
            if (MA) MA.tintGhostPixels(data.data, [220, 38, 38]);
            cx.putImageData(data, 0, 0);
        } catch (e) {
            console.warn('[마킹 맞추기] 옛 도면 색칠 실패 — 그대로 겹침', e);
        }
        return { canvas: cv, raw: img, refW: rec.refW || w, refH: rec.refH || h, at: rec.at || 0 };
    }

    /** 그림 → 바깥 테두리 상자(좌표 기준 크기 refW×refH 안의 좌표). 못 찾으면 null */
    function frameBoxOfImage(img, refW, refH) {
        const MA = window.BSA && window.BSA.markingAlign;
        const nw = img && (img.naturalWidth || img.width), nh = img && (img.naturalHeight || img.height);
        if (!MA || !(nw > 0 && nh > 0)) return null;
        const k = Math.min(1, 1600 / Math.max(nw, nh));
        const w = Math.max(16, Math.round(nw * k)), h = Math.max(16, Math.round(nh * k));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.fillStyle = '#ffffff';
        cx.fillRect(0, 0, w, h);
        cx.drawImage(img, 0, 0, w, h);
        const px = cx.getImageData(0, 0, w, h).data;
        const lum = new Uint8Array(w * h);
        for (let i = 0, j = 0; i < px.length; i += 4, j++) lum[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        const b = MA.findFrameBox(lum, w, h);
        if (!b) return null;
        const sx = refW / w, sy = refH / h;
        return { x0: b.x0 * sx, y0: b.y0 * sy, x1: (b.x1 + 1) * sx, y1: (b.y1 + 1) * sy };
    }

    /** 도면 이미지에서 2x2 min-pooling으로 얇은 CAD 선을 보존한 밝기 배열을 뽑는다 */
    function extractAlignLum(img, maxDim = 640) {
        const nw = img && (img.naturalWidth || img.width);
        const nh = img && (img.naturalHeight || img.height);
        if (!(nw > 8 && nh > 8)) return null;
        const kOut = Math.min(1, maxDim / Math.max(nw, nh));
        const w = Math.max(16, Math.round(nw * kOut));
        const h = Math.max(16, Math.round(nh * kOut));
        // 얇은 선이 줄어들 때 사라지지 않도록 2배 크기에서 2x2 min-pooling(어두운 선 유지)
        const canPool = Math.max(nw, nh) > Math.max(w, h) * 1.3;
        const sw = canPool ? w * 2 : w;
        const sh = canPool ? h * 2 : h;
        const cv = document.createElement('canvas');
        cv.width = sw;
        cv.height = sh;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.fillStyle = '#ffffff';
        cx.fillRect(0, 0, sw, sh);
        cx.drawImage(img, 0, 0, sw, sh);
        const px = cx.getImageData(0, 0, sw, sh).data;
        if (!canPool) {
            const lum = new Uint8Array(w * h);
            for (let i = 0, j = 0; i < px.length; i += 4, j++) {
                lum[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
            }
            return { lum, w, h };
        }
        const lum = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) {
            const y0 = y * 2, y1 = y0 + 1;
            for (let x = 0; x < w; x++) {
                const x0 = x * 2, x1 = x0 + 1;
                let minL = 255;
                const p00 = (y0 * sw + x0) * 4;
                const p10 = (y0 * sw + x1) * 4;
                const p01 = (y1 * sw + x0) * 4;
                const p11 = (y1 * sw + x1) * 4;
                const l00 = 0.299 * px[p00] + 0.587 * px[p00 + 1] + 0.114 * px[p00 + 2];
                if (l00 < minL) minL = l00;
                const l10 = 0.299 * px[p10] + 0.587 * px[p10 + 1] + 0.114 * px[p10 + 2];
                if (l10 < minL) minL = l10;
                const l01 = 0.299 * px[p01] + 0.587 * px[p01 + 1] + 0.114 * px[p01 + 2];
                if (l01 < minL) minL = l01;
                const l11 = 0.299 * px[p11] + 0.587 * px[p11 + 1] + 0.114 * px[p11 + 2];
                if (l11 < minL) minL = l11;
                lum[y * w + x] = minL;
            }
        }
        return { lum, w, h };
    }

    /** 옛 도면과 새 도면의 선 구조(벽·기둥)를 자동으로 맞춰 미리보기 상태에 넣는다 */
    function runAutoAlignDrawing(opts) {
        const st = window.drawingAlignState;
        const MA = window.BSA && window.BSA.markingAlign;
        if (!st || !MA || typeof MA.autoAlignDrawings !== 'function' || !st.ghost || !st.ghost.raw || !state.bgImage) {
            return false;
        }
        const dims = (typeof getFloorPlanDisplayDims === 'function') ? getFloorPlanDisplayDims() : null;
        const nw = state.bgImage.naturalWidth || state.bgImage.width || 0;
        const nh = state.bgImage.naturalHeight || state.bgImage.height || 0;
        const newW = (dims && dims.w) || nw, newH = (dims && dims.h) || nh;
        if (!(newW > 0 && newH > 0)) return false;

        let oldData = null, newData = null;
        try {
            oldData = extractAlignLum(st.ghost.raw, 640);
            newData = extractAlignLum(state.bgImage, 640);
        } catch (e) {
            console.warn('[마킹 맞추기] 자동 정합 이미지 읽기 실패', e);
            return false;
        }
        if (!oldData || !newData) return false;
        oldData.refW = st.ghost.refW;
        oldData.refH = st.ghost.refH;
        newData.refW = newW;
        newData.refH = newH;

        let res = null;
        try {
            res = MA.autoAlignDrawings(oldData, newData, opts || {});
        } catch (e) {
            console.warn('[마킹 맞추기] 자동 정합 계산 실패', e);
            return false;
        }
        if (!res || !res.T || res.confidence === 'low') {
            st.autoResult = null;
            return false;
        }
        st.oldPts = res.oldPts || [];
        st.newPts = res.newPts || [];
        st.pointCount = 2;
        st.step = 4;
        st.baseT = res.T;
        st.adj = { ds: 1, dr: 0, dx: 0, dy: 0 };
        st.autoResult = res;
        recomputeDrawingAlignT();
        renderDrawingAlignBar();
        drawCanvas();
        return true;
    }

    /** 바깥 테두리 모서리(왼쪽 위·오른쪽 아래)를 기준점으로 자동 지정 → 마킹을 테두리 비율대로 옮기는 미리보기 */
    function autoAlignByFrame() {
        const st = window.drawingAlignState;
        const MA = window.BSA && window.BSA.markingAlign;
        if (!st || !MA || !st.ghost || !st.ghost.raw) {
            window.showToast?.('옛 도면 그림이 없어 테두리로 맞출 수 없습니다. 기준점을 직접 찍어 주세요.', 'warning', 5000);
            return;
        }
        const dims = (typeof getFloorPlanDisplayDims === 'function') ? getFloorPlanDisplayDims() : null;
        const nw = state.bgImage && (state.bgImage.naturalWidth || state.bgImage.width) || 0;
        const nh = state.bgImage && (state.bgImage.naturalHeight || state.bgImage.height) || 0;
        const newW = (dims && dims.w) || nw, newH = (dims && dims.h) || nh;
        let oldBox = null, newBox = null;
        try {
            oldBox = frameBoxOfImage(st.ghost.raw, st.ghost.refW, st.ghost.refH);
            newBox = frameBoxOfImage(state.bgImage, newW, newH);
        } catch (e) {
            console.warn('[마킹 맞추기] 테두리 찾기 실패', e);
        }
        const pr = MA.frameCornerPairs(oldBox, newBox);
        const T = pr && MA.solveSimilarity(pr.oldPts, pr.newPts, { allowRotation: false });
        if (!T) {
            window.showToast?.('바깥 테두리를 찾지 못했습니다. 기준점을 직접 찍어 주세요.', 'warning', 5000);
            return;
        }
        st.oldPts = pr.oldPts; st.newPts = pr.newPts;
        // 테두리 모서리는 두 쌍(닮음 변환) — 3점 모드였어도 이번 맞추기는 2점으로(기기에 기억한 선택은 그대로)
        st.pointCount = 2;
        st.step = 4;
        st.baseT = T;
        st.adj = { ds: 1, dr: 0, dx: 0, dy: 0 };
        st.autoResult = null;
        recomputeDrawingAlignT();
        renderDrawingAlignBar();
        drawCanvas();
        window.showToast?.('바깥 테두리 모서리 기준으로 맞췄습니다. 어긋나면 미세 조정 후 확정하세요.', 'info', 5000);
    }

    /** 지금 층 행·열 선(이 층 도면 좌표로 확정된 것만 — 다른 층에서 복사해 와 아직 못 맞춘 선은 제외) */
    function drawingAlignGrid() {
        const grid = (typeof getCurrentFloorGrid === 'function') ? getCurrentFloorGrid(false) : null;
        if (!grid || grid.pendingScale) return null;
        const n = (grid.groups || []).reduce((a, g) => a + ((g.lines || []).length), 0);
        return (n > 0 || (grid.zones || []).length) ? grid : null;
    }
    function drawingAlignGridLineCount() {
        const grid = drawingAlignGrid();
        if (!grid) return 0;
        return (grid.groups || []).reduce((a, g) => a + ((g.lines || []).length), 0) || (grid.zones || []).length;
    }

    function isTouchAlignDevice() {
        try {
            return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
                || !document.documentElement.classList.contains('layout-desktop');
        } catch (_e) { return false; }
    }

    async function startDrawingAlign(opts) {
        opts = opts || {};
        const wantAuto = opts.autoMatch !== false;
        const MA = window.BSA && window.BSA.markingAlign;
        if (!MA) { await window.appAlert('마킹 맞추기 모듈이 로드되지 않았습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.'); return; }
        const floorKey = drawingAlignFloorKey();
        if (!floorKey || !state.bgImage) { window.showToast?.('도면이 열린 층에서 사용하세요.', 'warning'); return; }
        const cnt = countFloorAlignableMarkings(floorKey);
        if (cnt.total === 0) { window.showToast?.('이 층에는 옮길 마킹이 없습니다.', 'info'); return; }
        if (window.cadCalibrationState) cancelCadCalibration();
        if (window.drawingAlignState) endDrawingAlign();

        let ghost = null;
        const rec = await drawingAlignDbOp('get', floorKey);
        if (rec && rec.src) {
            try {
                window.showLoading?.('옛 도면 준비 중...');
                ghost = await buildAlignGhost(rec);
            } catch (e) {
                console.warn('[마킹 맞추기] 옛 도면을 못 읽음 — 마킹 점으로 맞춤', e);
            } finally {
                window.hideLoading?.();
            }
        }
        if (drawingAlignFloorKey() !== floorKey) return;
        window.drawingAlignState = {
            floorKey,
            ghost,
            showGhost: !!ghost,
            ghostAlpha: 0.55,
            snapLines: true,
            moveNdt: cnt.ndt > 0 && !floorNdtUsesOwnDrawing(floorKey),
            moveGrid: drawingAlignGridLineCount() > 0,
            moveStruct: cnt.struct > 0,
            structCount: cnt.struct,
            gridCount: drawingAlignGridLineCount(),
            ndtCount: cnt.ndt,
            defectCount: cnt.defects,
            pointCount: loadDrawingAlignPointCount(),
            step: 0,
            oldPts: [],
            newPts: [],
            baseT: null,
            T: null,
            adj: { ds: 1, dr: 0, dx: 0, dy: 0 },
            padFine: false,
            autoResult: null,
            busy: false
        };
        const st = window.drawingAlignState;
        renderDrawingAlignBar();
        drawCanvas();

        if (wantAuto && ghost && ghost.raw && state.bgImage) {
            let matched = false;
            try {
                window.showLoading?.('도면 자동 맞추기 계산 중...');
                await new Promise((resolve) => {
                    const t = setTimeout(resolve, 50);
                    requestAnimationFrame(() => { clearTimeout(t); resolve(); });
                });
                if (window.drawingAlignState !== st || drawingAlignFloorKey() !== floorKey) return;
                matched = runAutoAlignDrawing();
            } finally {
                window.hideLoading?.();
            }
            if (window.drawingAlignState !== st || drawingAlignFloorKey() !== floorKey) return;
            if (matched && st.autoResult) {
                const pct = Math.round(st.autoResult.score * 100);
                if (st.autoResult.confidence === 'high') {
                    window.showToast?.(`자동으로 맞췄습니다(일치도 ${pct}%). 확인 후 「✅ 확정」을 누르세요.`, 'success', 6000);
                } else {
                    window.showToast?.(`자동으로 맞췄습니다(일치도 ${pct}%). 어긋난 곳이 있으면 미세 조정하거나 「직접 점 찍기」를 누르세요.`, 'info', 7000);
                }
            } else {
                window.showToast?.('도면 모양 차이가 커서 자동으로 맞추지 못했습니다. 기준점 2곳을 직접 찍어 주세요.', 'warning', 6000);
            }
        }
    }

    function endDrawingAlign() {
        window.drawingAlignState = null;
        const bar = document.getElementById('drawingAlignBar');
        if (bar) bar.remove();
        syncDrawingAlignPad();
        _drawingAlignLastBadgeKey = null;
        drawCanvas();
    }

    function resetDrawingAlignPoints() {
        const st = window.drawingAlignState;
        if (!st) return;
        st.step = 0; st.oldPts = []; st.newPts = []; st.baseT = null; st.T = null; st.autoResult = null;
        st.adj = { ds: 1, dr: 0, dx: 0, dy: 0 };
        renderDrawingAlignBar();
        drawCanvas();
    }

    function setDrawingAlignPointCount(n) {
        const st = window.drawingAlignState;
        if (!st || (n !== 2 && n !== 3)) return;
        saveDrawingAlignPointCount(n);
        if (st.pointCount === n) return;
        st.pointCount = n;
        resetDrawingAlignPoints();
    }

    function recomputeDrawingAlignT() {
        const st = window.drawingAlignState;
        const MA = window.BSA && window.BSA.markingAlign;
        if (!st || !MA || !st.baseT || !st.newPts.length) return;
        // 미세 조정(배율·회전) 중심 = 새 도면에 찍은 점들의 가운데
        const c = {
            x: st.newPts.reduce((s, p) => s + p.x, 0) / st.newPts.length,
            y: st.newPts.reduce((s, p) => s + p.y, 0) / st.newPts.length
        };
        st.T = MA.adjustTransform(st.baseT, { ds: st.adj.ds, dr: st.adj.dr, cx: c.x, cy: c.y, dx: st.adj.dx, dy: st.adj.dy });
    }

    /** 옛 위치 찍기(옛 도면이 없을 때): 가까운 마킹 점(지시 끝·박스·영역 꼭짓점)에 붙인다 */
    function snapToMarkingAnchor(pt) {
        const st = window.drawingAlignState;
        const sc = Math.max(state.view.scale || 1, 0.01);
        const lim = 28 / sc;
        let best = null, bestD = lim;
        const consider = (x, y) => {
            if (typeof x !== 'number' || typeof y !== 'number') return;
            const d = Math.hypot(x - pt.x, y - pt.y);
            if (d < bestD) { bestD = d; best = { x, y }; }
        };
        ((state.defects && state.defects[st.floorKey]) || []).forEach((d) => {
            if (!d) return;
            consider(d.targetX, d.targetY);
            consider(d.x, d.y);
            (d.areaPoints || []).forEach((p) => p && consider(p.x, p.y));
            if (typeof d.areaX1 === 'number') {
                consider(d.areaX1, d.areaY1); consider(d.areaX2, d.areaY1);
                consider(d.areaX1, d.areaY2); consider(d.areaX2, d.areaY2);
            }
        });
        return best || pt;
    }

    function snapToNewDrawing(pt) {
        const st = window.drawingAlignState;
        if (!st.snapLines || !window.BSA_PDF_SNAP || !state.currentBuilding) return pt;
        const radius = 14 / Math.max(state.view.scale || 1, 0.01);
        const hit = window.BSA_PDF_SNAP.snap(state.currentBuilding.id, state.currentFloor, pt.x, pt.y, radius);
        return hit ? { x: hit.x, y: hit.y, snapped: hit.type } : pt;
    }

    function handleDrawingAlignPick(clientX, clientY, _opts) {
        const st = window.drawingAlignState;
        const total = st ? st.pointCount * 2 : 0;
        if (!st || st.step >= total || !elements.planCanvas) return;
        const rect = elements.planCanvas.getBoundingClientRect();
        let pt = canvasCssToImgCoords(clientX - rect.left, clientY - rect.top);
        const isOld = st.step % 2 === 0;
        if (isOld) {
            if (!(st.ghost && st.showGhost)) pt = snapToMarkingAnchor(pt);
            st.oldPts.push({ x: pt.x, y: pt.y });
        } else {
            pt = snapToNewDrawing(pt);
            st.newPts.push({ x: pt.x, y: pt.y });
        }
        st.step += 1;
        if (st.step === total) {
            const MA = window.BSA.markingAlign;
            st.baseT = st.pointCount === 3
                ? MA.solveAffine3(st.oldPts, st.newPts)
                : MA.solveSimilarity(st.oldPts, st.newPts);
            if (!st.baseT) {
                window.showToast?.(st.pointCount === 3
                    ? '세 기준점이 거의 한 줄에 있거나 너무 가깝습니다. 삼각형이 되도록 서로 떨어진 세 점으로 다시 찍어 주세요.'
                    : '두 기준점이 너무 가깝습니다. 서로 멀리 떨어진 두 점으로 다시 찍어 주세요.', 'warning', 5000);
                resetDrawingAlignPoints();
                return;
            }
            st.adj = { ds: 1, dr: 0, dx: 0, dy: 0 };
            recomputeDrawingAlignT();
        }
        renderDrawingAlignBar();
        drawCanvas();
    }

    /** 맞추기 중 도면 누르기: 끌면 화면 이동, 그냥 누르면 점 찍기(두 손가락 확대는 원래대로) */
    function drawingAlignPointerDown(clientX, clientY, isTouch) {
        const sx = clientX, sy = clientY;
        const ox = state.view.offsetX, oy = state.view.offsetY;
        let moved = false, aborted = false;
        const onMove = (ev) => {
            if (isTouch && ev.touches && ev.touches.length > 1) { aborted = true; return; }
            const p = isTouch ? (ev.touches && ev.touches[0]) : ev;
            if (!p || aborted) return;
            const dx = p.clientX - sx, dy = p.clientY - sy;
            if (!moved && Math.hypot(dx, dy) < 6) return;
            moved = true;
            state.view.offsetX = ox + dx;
            state.view.offsetY = oy + dy;
            drawCanvas();
            if (isTouch && ev.cancelable) ev.preventDefault();
        };
        const onUp = (ev) => {
            window.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onMove, true);
            window.removeEventListener(isTouch ? 'touchend' : 'mouseup', onUp, true);
            if (isTouch) window.removeEventListener('touchcancel', onUp, true);
            if (moved) {
                if (typeof scheduleViewportHiPatchSync === 'function') scheduleViewportHiPatchSync();
                return;
            }
            if (aborted || (ev && ev.type === 'touchcancel')) return;
            // 도면 누르기는 화면 이동·확대만 — 점 고르기·마킹 옮기기는 트랙패드(터치). 마우스는 클릭으로 찍어도 된다
            if (isTouch || (window.drawingAlignState && window.drawingAlignState.T)) return;
            const p = isTouch ? (ev.changedTouches && ev.changedTouches[0]) : ev;
            handleDrawingAlignPick(p ? p.clientX : sx, p ? p.clientY : sy);
        };
        window.addEventListener(isTouch ? 'touchmove' : 'mousemove', onMove, { capture: true, passive: false });
        window.addEventListener(isTouch ? 'touchend' : 'mouseup', onUp, true);
        if (isTouch) window.addEventListener('touchcancel', onUp, true);
    }

    /** 미리보기: 결함 목록을 옮긴 복사본으로 바꿔 그린다(진짜 자료는 확정할 때만 바뀜) */
    function drawingAlignPreviewList(list) {
        const st = window.drawingAlignState;
        const MA = window.BSA && window.BSA.markingAlign;
        if (!st || !st.T || !MA || st.floorKey !== drawingAlignFloorKey() || !Array.isArray(list)) return list;
        return list.map((d) => {
            if (!d) return d;
            const c = Object.assign({}, d);
            if (Array.isArray(d.areaPoints)) c.areaPoints = d.areaPoints.map((p) => Object.assign({}, p));
            if (Array.isArray(d.areaDrawings)) {
                c.areaDrawings = d.areaDrawings.map((s) => (s && Array.isArray(s.points))
                    ? Object.assign({}, s, { points: s.points.map((p) => Object.assign({}, p)) })
                    : s);
            }
            MA.transformDefect(c, st.T);
            return c;
        });
    }

    /** 구조 부재 화면(SVG)이 미리보기 때 부재를 옮겨 그리도록 변환을 준다(자료는 확정 때만 바뀜) */
    window.drawingAlignStructPreviewT = function (floorKey) {
        const st = window.drawingAlignState;
        if (!st || !st.T || !st.moveStruct || st.floorKey !== floorKey || floorKey !== drawingAlignFloorKey()) return null;
        return st.T;
    };

    /** 새 도면 바로 위(마킹 아래)에 옛 도면을 빨갛게 — 미리보기 때는 옮긴 자리에 */
    function drawDrawingAlignGhost(ctx) {
        refreshDrawingAlignBadge();
        const st = window.drawingAlignState;
        if (!st || !st.ghost || !st.showGhost || st.floorKey !== drawingAlignFloorKey()) return;
        ctx.save();
        if (st.T) ctx.transform(st.T.a, st.T.b, st.T.c, st.T.d, st.T.e, st.T.f);
        ctx.globalAlpha = st.ghostAlpha;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(st.ghost.canvas, 0, 0, st.ghost.refW, st.ghost.refH);
        ctx.restore();
    }

    /** 찍은 기준점 표시(옛 = 빨강, 새 = 파랑, 옛→새 점선) */
    function drawDrawingAlignMarks(ctx) {
        const st = window.drawingAlignState;
        if (!st || st.floorKey !== drawingAlignFloorKey()) return;
        if (st.autoResult && st.T) return;
        const sc = Math.max(state.view.scale || 1, 0.01);
        const r = 11 / sc;
        const mark = (p, color, label) => {
            ctx.save();
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = 2 / sc;
            ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(p.x - r * 1.7, p.y); ctx.lineTo(p.x + r * 1.7, p.y);
            ctx.moveTo(p.x, p.y - r * 1.7); ctx.lineTo(p.x, p.y + r * 1.7);
            ctx.stroke();
            ctx.font = `bold ${Math.round(14 / sc)}px "Pretendard", "Malgun Gothic", sans-serif`;
            ctx.lineWidth = 3 / sc;
            ctx.strokeStyle = '#ffffff';
            ctx.strokeText(label, p.x + r + 3 / sc, p.y - r);
            ctx.fillText(label, p.x + r + 3 / sc, p.y - r);
            ctx.restore();
        };
        if (!st.T) {
            st.oldPts.forEach((p, i) => {
                const q = st.newPts[i];
                if (q) {
                    ctx.save();
                    ctx.strokeStyle = 'rgba(100,116,139,0.9)';
                    ctx.lineWidth = 1.5 / sc;
                    ctx.setLineDash([6 / sc, 4 / sc]);
                    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
                    ctx.restore();
                }
                mark(p, '#dc2626', `옛 ${i + 1}`);
            });
        }
        st.newPts.forEach((q, i) => mark(q, '#2563eb', `새 ${i + 1}`));
    }

    function drawingAlignInfoText(st) {
        const T = st.T;
        if (!T) return '';
        const ang = Math.abs(T.angleDeg) < 0.05 ? '회전 없음' : `회전 ${T.angleDeg.toFixed(2)}°`;
        const parts = [];
        if (T.mode === 3 && T.scaleX > 0 && T.scaleY > 0 && Math.abs(T.scaleX / T.scaleY - 1) > 0.002) {
            parts.push(`배율 가로 ×${T.scaleX.toFixed(3)} · 세로 ×${T.scaleY.toFixed(3)}`);
        } else {
            parts.push(`배율 ×${T.scale.toFixed(3)}`);
        }
        parts.push(ang);
        if (T.mirrored) parts.push('<b>뒤집힘</b>');
        if (T.mode === 3 && Math.abs(T.skewDeg || 0) >= 0.3) parts.push(`비틀림 ${T.skewDeg.toFixed(1)}°`);
        return parts.join(' · ');
    }

    /**
     * 2026-12-11 마킹 옮기기 트랙패드 — 미리보기 때만 보인다. 패드를 문지르면 마킹 전체가 그만큼(화면 px 그대로) 움직이고,
     * 도면을 만지면 화면 이동·확대만 된다(손가락이 마킹을 가려 어디로 가는지 안 보이던 문제).
     * 「정밀」을 켜면 1/4 속도.
     */
    function syncDrawingAlignPad() {
        const st = window.drawingAlignState;
        let pad = document.getElementById('drawingAlignPad');
        let cur = document.getElementById('drawingAlignCursor');
        if (!st) { if (pad) pad.remove(); if (cur) cur.remove(); return; }
        const picking = !st.T;
        if (!pad) {
            pad = document.createElement('div');
            pad.id = 'drawingAlignPad';
            pad.className = 'drawing-align-pad';
            pad.innerHTML = '<div class="dap-head"><span class="dap-title"></span>'
                + '<label class="dap-fine"><input type="checkbox" id="dapFine"> 정밀</label></div>'
                + '<div class="dap-surface" id="dapSurface"><span class="dap-hint"></span></div>'
                + '<button type="button" class="dap-pick" id="dapPick">📍 여기 찍기</button>';
            document.body.appendChild(pad);
            ['mousedown', 'touchstart', 'wheel', 'click'].forEach((t) => pad.addEventListener(t, (e) => e.stopPropagation(), { passive: true }));
            const fine = pad.querySelector('#dapFine');
            fine.addEventListener('change', () => { const s2 = window.drawingAlignState; if (s2) s2.padFine = !!fine.checked; });
            pad.querySelector('#dapPick').addEventListener('click', () => {
                const s2 = window.drawingAlignState;
                if (!s2 || s2.T || !s2.cursor) return;
                handleDrawingAlignPick(s2.cursor.x, s2.cursor.y, { fromPad: true });
            });
            const surf = pad.querySelector('#dapSurface');
            let last = null;
            surf.addEventListener('pointerdown', (e) => {
                e.preventDefault(); e.stopPropagation();
                last = { x: e.clientX, y: e.clientY, id: e.pointerId };
                try { surf.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
                surf.classList.add('dap-active');
            });
            surf.addEventListener('pointermove', (e) => {
                const s2 = window.drawingAlignState;
                if (!last || e.pointerId !== last.id || !s2) return;
                e.preventDefault();
                const k = s2.padFine ? 0.25 : 1;
                const dx = (e.clientX - last.x) * k, dy = (e.clientY - last.y) * k;
                last.x = e.clientX; last.y = e.clientY;
                if (!s2.T) {
                    // 찍기: 십자선을 옮긴다(화면 좌표, 도면 영역 안으로)
                    const r = elements.planCanvas ? elements.planCanvas.getBoundingClientRect() : null;
                    const c = s2.cursor || { x: 0, y: 0 };
                    c.x += dx * 1.5; c.y += dy * 1.5;
                    if (r) { c.x = Math.min(r.right - 1, Math.max(r.left + 1, c.x)); c.y = Math.min(r.bottom - 1, Math.max(r.top + 1, c.y)); }
                    s2.cursor = c;
                    placeDrawingAlignCursor();
                    return;
                }
                const sc = Math.max(state.view.scale || 1, 0.01);
                const ang = -((state.rotationAngle || 0) * Math.PI) / 180;
                // 화면 이동량 → 도면 좌표 이동량(도면을 90° 단위로 돌려 보고 있을 수 있다)
                s2.adj.dx += (dx * Math.cos(ang) - dy * Math.sin(ang)) / sc;
                s2.adj.dy += (dx * Math.sin(ang) + dy * Math.cos(ang)) / sc;
                recomputeDrawingAlignT();
                drawCanvas();
            });
            const end = (e) => {
                if (!last || (e && e.pointerId !== last.id)) return;
                last = null;
                surf.classList.remove('dap-active');
                const s2 = window.drawingAlignState;
                if (s2 && s2.T && document.getElementById('drawingAlignBar')) renderDrawingAlignBar();
            };
            surf.addEventListener('pointerup', end);
            surf.addEventListener('pointercancel', end);
        }
        pad.classList.toggle('dap-picking', picking);
        pad.querySelector('.dap-title').textContent = picking ? '🎯 점 고르기' : '✋ 마킹 옮기기';
        pad.querySelector('.dap-hint').textContent = picking ? '문질러 십자선 이동' : '문질러 마킹 전체 이동';
        const fine = pad.querySelector('#dapFine');
        if (fine) fine.checked = !!st.padFine;
        if (picking) {
            if (!cur) {
                cur = document.createElement('div');
                cur.id = 'drawingAlignCursor';
                cur.className = 'drawing-align-cursor';
                cur.innerHTML = '<span></span>';
                document.body.appendChild(cur);
            }
            if (!st.cursor && elements.planCanvas) {
                const r = elements.planCanvas.getBoundingClientRect();
                st.cursor = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }
            cur.classList.toggle('dap-cursor-new', st.step % 2 === 1);
            placeDrawingAlignCursor();
        } else if (cur) {
            cur.remove();
        }
    }

    function placeDrawingAlignCursor() {
        const st = window.drawingAlignState;
        const cur = document.getElementById('drawingAlignCursor');
        if (!st || !cur || !st.cursor) return;
        cur.style.left = st.cursor.x + 'px';
        cur.style.top = st.cursor.y + 'px';
    }

    function renderDrawingAlignBar() {
        const st = window.drawingAlignState;
        let bar = document.getElementById('drawingAlignBar');
        syncDrawingAlignPad();
        if (!st) { if (bar) bar.remove(); return; }
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'drawingAlignBar';
            bar.className = 'drawing-align-bar';
            document.body.appendChild(bar);
            ['mousedown', 'touchstart', 'pointerdown', 'wheel'].forEach((t) => bar.addEventListener(t, (e) => e.stopPropagation(), { passive: true }));
        }
        const B = (id, label, cls, title) => `<button type="button" id="${id}" class="dab-btn ${cls || ''}"${title ? ` title="${title}"` : ''}>${label}</button>`;
        const preview = !!st.T;
        const ghostCtl = st.ghost
            ? `<label class="dab-chk" title="교체 전 도면을 빨갛게 겹쳐 봅니다"><input type="checkbox" id="dabGhost"${st.showGhost ? ' checked' : ''}> 옛 도면(빨강)</label>`
              + `<input type="range" id="dabGhostAlpha" class="dab-range" min="0.15" max="1" step="0.05" value="${st.ghostAlpha}" title="옛 도면 진하기">`
            : '<span class="dab-note" title="도면을 바꾸기 전 그림이 이 기기에 없습니다(다른 기기에서 바꿨거나 이 기능 전에 바꿈)">옛 도면 그림 없음 — 마킹 점으로 맞춤</span>';
        const snapCtl = window.BSA_PDF_SNAP
            ? `<label class="dab-chk" title="새 도면(캐드) 선의 끝점·교차점에 붙입니다"><input type="checkbox" id="dabSnap"${st.snapLines ? ' checked' : ''}> 선에 붙이기</label>`
            : '';
        const ndtOwn = floorNdtUsesOwnDrawing(st.floorKey);
        const ndtCtl = st.ndtCount > 0
            ? `<label class="dab-chk" title="${ndtOwn ? '비파괴 탭에 따로 넣은 도면을 쓰는 층 — 보통은 옮기지 않습니다' : '비파괴(강도·탄산화·기울기·변위 등) 마킹도 같이 옮깁니다'}"><input type="checkbox" id="dabNdt"${st.moveNdt ? ' checked' : ''}> 비파괴 ${st.ndtCount}개도</label>`
            : '';
        const gridCtl = st.gridCount > 0
            ? `<label class="dab-chk" title="행·열 선(구역 포함)도 마킹과 같은 비율로 옮깁니다 — 행·열 위치가 그대로 유지됩니다"><input type="checkbox" id="dabGrid"${st.moveGrid ? ' checked' : ''}> 행·열 선도</label>`
            : '';
        const structCtl = st.structCount > 0
            ? `<label class="dab-chk" title="구조 부재(기둥·거더·빔·통심선)와 구조도 그림도 마킹과 같은 비율로 옮깁니다"><input type="checkbox" id="dabStruct"${st.moveStruct ? ' checked' : ''}> 구조 부재 ${st.structCount}개도</label>`
            : '';
        const modeCtl = '<span class="dab-seg" role="group" aria-label="기준점 수">'
            + B('dabMode2', '2점', st.pointCount === 2 ? 'dab-seg-on' : '', '이동·배율·회전 — 1.5° 미만 기울기는 버림')
            + B('dabMode3', '3점', st.pointCount === 3 ? 'dab-seg-on' : '', '돌아간 도면용 — 작은 회전·가로세로 배율 차이·뒤집힘까지 맞춤(세 점이 삼각형이 되게)')
            + '</span>';
        let body;
        if (!preview) {
            body = modeCtl + `<span class="dab-step">${drawingAlignPickText(st, !!(st.ghost && st.showGhost))}</span>`
                + (st.ghost && st.ghost.raw
                    ? B('dabAuto', '✨ 자동 맞추기', 'dab-ok', '옛 도면과 새 도면의 선(벽·기둥) 모양을 비교해 자동으로 맞춥니다')
                      + B('dabFrame', '▣ 테두리로 맞추기', '', '옛 도면·새 도면의 바깥 테두리 모서리를 기준점으로 지정해 맞춥니다')
                    : '')
                + `<span class="dab-sep"></span>${ghostCtl}${snapCtl}`
                + `<span class="dab-sep"></span>${st.step > 0 ? B('dabRestart', '다시 찍기') : ''}${B('dabCancel', '취소', 'dab-cancel')}`;
        } else {
            const okLabel = `✅ 확정 (결함 ${st.defectCount}개${st.moveNdt && st.ndtCount ? ` + 비파괴 ${st.ndtCount}개` : ''}${st.moveStruct && st.structCount ? ` + 구조 부재 ${st.structCount}개` : ''})`;
            let stepHtml;
            if (st.autoResult) {
                const pct = Math.round(st.autoResult.score * 100);
                const cls = st.autoResult.confidence === 'high' ? 'dab-score-high' : 'dab-score-mid';
                stepHtml = `<span class="dab-step"><b>자동 맞춤 미리보기</b> <span class="dab-score ${cls}">일치도 ${pct}%</span> ${drawingAlignInfoText(st)} — 맞으면 확정</span>`;
            } else {
                stepHtml = `<span class="dab-step"><b>미리보기(${st.pointCount}점)</b> ${drawingAlignInfoText(st)} — 마킹이 새 도면 자리에 맞으면 확정</span>`;
            }
            const restartLabel = st.autoResult ? '직접 점 찍기' : '다시 찍기';
            body = stepHtml
                + '<span class="dab-sep"></span><span class="dab-note">미세 조정</span>'
                + B('dabL', '⬅', 'dab-sm', '왼쪽으로') + B('dabU', '⬆', 'dab-sm', '위로') + B('dabD', '⬇', 'dab-sm', '아래로') + B('dabR', '➡', 'dab-sm', '오른쪽으로')
                + B('dabSUp', '➕', 'dab-sm', '조금 크게(0.2%)') + B('dabSDown', '➖', 'dab-sm', '조금 작게(0.2%)')
                + B('dabRotL', '⟲', 'dab-sm', '반시계로 조금 돌리기(0.1°)') + B('dabRotR', '⟳', 'dab-sm', '시계로 조금 돌리기(0.1°)')
                + `<span class="dab-sep"></span>${ghostCtl}${ndtCtl}${structCtl}${gridCtl}`
                + '<span class="dab-sep"></span>'
                + B('dabConfirm', okLabel, 'dab-ok') + B('dabRestart', restartLabel) + B('dabCancel', '취소', 'dab-cancel');
        }
        const hint = preview
            ? '마킹 옮기기는 아래 트랙패드 · 도면은 끌면 화면 이동' + (isTouchAlignDevice() ? ' · 두 손가락 확대' : ' · 휠로 확대')
            : (isTouchAlignDevice() ? '한 손가락으로 끌면 화면 이동 · 두 손가락 확대' : '끌면 화면 이동 · 휠로 확대 · Esc 취소');
        bar.innerHTML = `<span class="dab-title"><i class="fa-solid fa-object-group"></i> 마킹 위치 맞추기</span>${body}`
            + `<span class="dab-hint">${hint}</span>`;

        const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
        on('dabCancel', 'click', () => endDrawingAlign());
        on('dabAuto', 'click', async () => {
            let matched = false;
            try {
                window.showLoading?.('도면 자동 맞추기 계산 중...');
                await new Promise((resolve) => {
                    const t = setTimeout(resolve, 50);
                    requestAnimationFrame(() => { clearTimeout(t); resolve(); });
                });
                matched = runAutoAlignDrawing();
            } finally {
                window.hideLoading?.();
            }
            if (matched && st.autoResult) {
                const pct = Math.round(st.autoResult.score * 100);
                window.showToast?.(`자동으로 맞췄습니다(일치도 ${pct}%). 확인 후 「✅ 확정」을 누르세요.`, st.autoResult.confidence === 'high' ? 'success' : 'info', 6000);
            } else {
                window.showToast?.('도면 모양 차이가 커서 자동으로 맞추지 못했습니다. 기준점 2곳을 직접 찍어 주세요.', 'warning', 6000);
            }
        });
        on('dabFrame', 'click', () => autoAlignByFrame());
        on('dabRestart', 'click', () => resetDrawingAlignPoints());
        on('dabGhost', 'change', (e) => { st.showGhost = !!e.target.checked; renderDrawingAlignBar(); drawCanvas(); });
        on('dabGhostAlpha', 'input', (e) => { st.ghostAlpha = Number(e.target.value) || 0.55; drawCanvas(); });
        on('dabSnap', 'change', (e) => { st.snapLines = !!e.target.checked; });
        on('dabNdt', 'change', (e) => { st.moveNdt = !!e.target.checked; renderDrawingAlignBar(); });
        on('dabGrid', 'change', (e) => { st.moveGrid = !!e.target.checked; });
        on('dabStruct', 'change', (e) => { st.moveStruct = !!e.target.checked; renderDrawingAlignBar(); drawCanvas(); });
        const nudge = (dxPx, dyPx) => {
            const sc = Math.max(state.view.scale || 1, 0.01);
            st.adj.dx += dxPx / sc; st.adj.dy += dyPx / sc;
            recomputeDrawingAlignT(); renderDrawingAlignBar(); drawCanvas();
        };
        on('dabL', 'click', () => nudge(-2, 0));
        on('dabR', 'click', () => nudge(2, 0));
        on('dabU', 'click', () => nudge(0, -2));
        on('dabD', 'click', () => nudge(0, 2));
        on('dabSUp', 'click', () => { st.adj.ds *= 1.002; recomputeDrawingAlignT(); renderDrawingAlignBar(); drawCanvas(); });
        on('dabSDown', 'click', () => { st.adj.ds /= 1.002; recomputeDrawingAlignT(); renderDrawingAlignBar(); drawCanvas(); });
        // 화면 y가 아래로 커서 각도 +가 시계 방향
        on('dabRotL', 'click', () => { st.adj.dr -= 0.1; recomputeDrawingAlignT(); renderDrawingAlignBar(); drawCanvas(); });
        on('dabRotR', 'click', () => { st.adj.dr += 0.1; recomputeDrawingAlignT(); renderDrawingAlignBar(); drawCanvas(); });
        on('dabMode2', 'click', () => setDrawingAlignPointCount(2));
        on('dabMode3', 'click', () => setDrawingAlignPointCount(3));
        on('dabConfirm', 'click', () => {
            confirmDrawingAlign().catch((e) => {
                console.error('[마킹 맞추기] 확정 실패', e);
                window.showToast?.('마킹 위치 맞추기에 실패했습니다: ' + bsaErrKo(e), 'error', 6000);
            });
        });
    }

    // 2026-12-14 [B68] 확정 중 오류(백업 스냅샷·IDB 등)가 나도 잠금을 푼다 — 예전엔 「✅ 확정」이 영영 안 눌렸다
    async function confirmDrawingAlign() {
        const st = window.drawingAlignState;
        if (!st || st.busy) return;
        st.busy = true;
        try {
            await confirmDrawingAlignNow(st);
        } catch (e) {
            console.error('[마킹 맞추기] 확정 실패', e);
            window.showToast?.('마킹 위치를 맞추지 못했습니다. 다시 눌러 주세요.' + (typeof bsaErrKo === 'function' ? ' (' + bsaErrKo(e) + ')' : ''), 'error', 6000);
        } finally {
            st.busy = false;
        }
    }

    async function confirmDrawingAlignNow(st) {
        const MA = window.BSA && window.BSA.markingAlign;
        if (!st.T || !MA) return;
        const floorKey = st.floorKey;
        if (floorKey !== drawingAlignFloorKey()) { endDrawingAlign(); return; }
        const T = st.T;
        const moveNdt = st.moveNdt;
        let snaps = [];
        if (typeof snapshotBeforeBulkOp === 'function') snaps = await snapshotBeforeBulkOp('마킹 위치 맞추기', [floorKey]);
        if (window.drawingAlignState !== st) return; // 기다리는 동안 취소됨
        if (typeof pushDefectHistory === 'function') pushDefectHistory();

        let nDef = 0;
        ((state.defects && state.defects[floorKey]) || []).forEach((d) => {
            if (!d || !MA.hasPosition(d)) return;
            const posAt = Number(d.positionUpdatedAt) || 0;
            MA.transformDefect(d, T);
            if (typeof touchDefectPositionUpdatedAt === 'function') touchDefectPositionUpdatedAt(d);
            // 2026-12-16 위치 시각은 「바로 다음」으로만 — 다른 기기가 그 전에 옮긴 자리는 alignLog로 변환해 살린다(reconcileFloorAlign)
            d.positionUpdatedAt = posAt + 1;
            nDef++;
        });
        const extra = moveFloorExtrasByTransform(floorKey, T, { ndt: moveNdt, struct: st.moveStruct });
        const nNdt = extra.ndt, nStruct = extra.struct;
        if (!state.floorAlignLog) state.floorAlignLog = {};
        state.floorAlignLog[floorKey] = (state.floorAlignLog[floorKey] || [])
            .concat([MA.makeAlignEntry(T, { d: true, n: !!moveNdt }, bsaSyncNow())]);
        // 행·열 선도 같은 변환으로 — 마킹만 옮기면 선과 어긋나 행·열 위치가 틀어진다
        let gridMoved = false;
        if (st.moveGrid) {
            const GL = (typeof gridLib === 'function') ? gridLib() : null;
            const grid = drawingAlignGrid();
            if (GL && grid && typeof GL.transformGridInPlace === 'function') {
                gridMoved = GL.transformGridInPlace(grid, T);
                if (gridMoved) {
                    const gd = (typeof getFloorPlanDisplayDims === 'function') ? getFloorPlanDisplayDims() : null;
                    if (gd && gd.w > 1 && gd.h > 1) { grid.refW = gd.w; grid.refH = gd.h; }
                }
            }
        }
        if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(floorKey);
        if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') discardStalePendingRemoteAfterLocalPinEdit();
        saveStateToLocalStorage();
        if (nStruct && typeof scheduleSyncToFirebase === 'function') scheduleSyncToFirebase();
        if (typeof recordAfterBulkOp === 'function') recordAfterBulkOp(snaps);

        await drawingAlignDbOp('delete', floorKey);
        _drawingAlignPendingKeys.delete(floorKey);
        const info = drawingAlignInfoText(st);
        endDrawingAlign();
        if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
        if (typeof drawNdtCanvas === 'function' && state.currentTab === 'tab-ndt') drawNdtCanvas();
        let msg = `마킹 위치를 새 도면에 맞췄습니다 — 결함 ${nDef}개${nNdt ? ` · 비파괴 ${nNdt}개` : ''}${nStruct ? ` · 구조 부재 ${nStruct}개` : ''}${gridMoved ? ' · 행·열 선' : ''} (${info}). 결함 위치는 되돌리기(Ctrl+Z)로 되돌릴 수 있습니다.`;
        if (T.scale < 0.6 || T.scale > 1.6) msg += ' 핀이 도면에 비해 크거나 작아 보이면 「크기」에서 조절하세요.';
        window.showToast?.(msg, 'success', 8000);
    }

    // ───────────────────────── 지금 방향을 0도로 (2026-12-17) ─────────────────────────
    // 「90° 회전」은 보기만 돌린다. 이 기능은 도면 자체를 그 방향으로 다시 저장하고, 그 층 좌표(결함·비파괴·행열 선·구조 부재·
    // 가이드·출력 범위)를 같은 변환으로 옮긴다. 다른 기기가 옛 도면에서 한 작업은 floorAlignLog로 맞춘다(「마킹 맞추기」와 같은 길).
    function loadImageForTurn(url) {
        return new Promise((resolve, reject) => {
            const im = new Image();
            if (/^https?:/i.test(url)) im.crossOrigin = 'anonymous';
            im.onload = () => resolve(im);
            im.onerror = () => reject(new Error('그림을 읽지 못했습니다'));
            im.src = url;
        });
    }

    /** 도면 그림(refW×refH 좌표계)을 시계 방향 deg로 돌린 JPEG. 새 좌표계는 90·270이면 refH×refW */
    async function turnedFloorImageDataUrl(info, deg) {
        for (const url of info.candidates) {
            try {
                const img = await loadImageForTurn(url);
                const W = info.refW, H = info.refH, long = Math.max(W, H);
                // 배율 규칙은 도면 편집기 저장(exportDataUrl)과 같다 — 좌표 기준 크기가 1픽셀도 달라지지 않게
                const k = (long === 4000 && Math.max(img.naturalWidth, img.naturalHeight) >= long * 1.6 && W * H * 4 <= 40000000) ? 2 : 1;
                const side = deg % 180 !== 0;
                const cv = document.createElement('canvas');
                cv.width = (side ? H : W) * k;
                cv.height = (side ? W : H) * k;
                const c = cv.getContext('2d');
                c.fillStyle = '#ffffff';
                c.fillRect(0, 0, cv.width, cv.height);
                c.imageSmoothingQuality = 'high';
                const T = window.BSA.markingAlign.quarterTurnTransform(deg, W * k, H * k);
                c.setTransform(T.a, T.b, T.c, T.d, T.e, T.f);
                c.drawImage(img, 0, 0, W * k, H * k);
                const out = cv.toDataURL('image/jpeg', 0.95);
                cv.width = cv.height = 1;
                return out;
            } catch (_e) { /* 다음 후보 */ }
        }
        throw new Error('도면 그림을 불러오지 못했습니다.');
    }

    /** 돌린 도면 → replaceFloorDrawingFromEditor에 넘길 값: DXF 층 = 캐드 선 그대로 돌린 PDF, PDF 층 = 쪽 회전, 그 밖 = 그림 */
    async function buildTurnedFloorDrawing(bldg, info, deg) {
        const P = window.BSA && window.BSA.dxfToPdf, V = window.BSA && window.BSA.drawingEditVector;
        // 파일 이름이 쪽 그림 캐시의 열쇠라 매번 다르게
        const asFile = (bytes) => new File([bytes], `turn_${Date.now()}.pdf`, { type: 'application/pdf', lastModified: Date.now() });
        if (info.dxf) {
            const meta = info.dxf.meta, model = info.dxf.model;
            const same = V.buildEditedFlat(model, meta, [], {});
            const r = P.rotateFlat(same.flat, meta, deg);
            const out = await P.convertFlatToPdf(r.flat, { fit: r.fit, lineWidth: model.lw, src: meta.src, unit: meta.unit });
            return { pdfFile: asFile(out.bytes) };
        }
        const pdf = await window.resolveFloorPdfDataUrlAsync(bldg, info.floorCode);
        if (pdf) {
            if (typeof PDFLib === 'undefined') throw new Error('PDF 모듈을 불러오지 못했습니다(인터넷 연결 확인).');
            const doc = await PDFLib.PDFDocument.load(window.dataUrlToUint8Array(pdf));
            const page = doc.getPages()[0];
            page.setRotation(PDFLib.degrees((((Number(page.getRotation().angle) || 0) + deg) % 360 + 360) % 360));
            return { pdfFile: asFile(await doc.save({ useObjectStreams: false })) };
        }
        return turnedFloorImageDataUrl(info, deg);
    }

    /** 그 층 좌표를 모두 T로 옮긴다(동기 — 중간에 동기화가 끼지 않게). 옮긴 개수 */
    function turnFloorCoordinates(floorKey, T, deg, refW, refH) {
        const MA = window.BSA.markingAlign;
        const moveNdt = !floorNdtUsesOwnDrawing(floorKey);
        const n = { defects: 0, ndt: 0, struct: 0, grid: false };
        ((state.defects && state.defects[floorKey]) || []).forEach((d) => {
            if (!d || !MA.hasPosition(d)) return;
            const posAt = Number(d.positionUpdatedAt) || 0;
            MA.transformDefect(d, T);
            if (typeof touchDefectPositionUpdatedAt === 'function') touchDefectPositionUpdatedAt(d);
            d.positionUpdatedAt = posAt + 1; // 「마킹 맞추기」와 같은 이유 — 다른 기기가 그 전에 옮긴 자리를 이기지 않게
            n.defects++;
        });
        if (moveNdt) {
            // 왼쪽·오른쪽이 아니라 8방향 글자로만 적힌 옛 기울기 — 비파괴 화면이 이미 돌아가 있던 만큼은 빼고 돌린다
            const rest = deg - ndtRotationForFloor(floorKey, refW, refH);
            ((state.ndtData && state.ndtData[floorKey]) || []).forEach((it) => {
                if (!it || it.category !== '기울기' || it.dispSide === 'left' || it.dispSide === 'right' || !it.dispDirection) return;
                window.BSA.syncMerge.transformNdtKeepingStamps(it, (r) => { r.dispDirection = MA.rotateDirGlyph(r.dispDirection, rest); }, 1);
            });
        }
        const extra = moveFloorExtrasByTransform(floorKey, T, { ndt: moveNdt, struct: true });
        n.ndt = extra.ndt;
        n.struct = extra.struct;
        const GS = window.BSA.guideShapes;
        if (GS) {
            GS.listFor(state, floorKey).slice().forEach((g) => {
                const p1 = MA.applyPoint(T, Number(g.x1), Number(g.y1)), p2 = MA.applyPoint(T, Number(g.x2), Number(g.y2));
                GS.update(state, floorKey, g.id, { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }, 1); // 시각은 「바로 다음」으로만(아래 메모와 같음)
            });
        }
        // 도면 위 글자 메모(손글씨 메모는 따로 있는 종이라 도면 좌표가 없다)
        const DM = window.BSA.drawingMemo;
        if (DM) {
            DM.listFor(state, floorKey).forEach((m) => {
                const p = MA.applyPoint(T, Number(m.x) || 0, Number(m.y) || 0);
                // 지금 시각을 찍으면 다른 기기가 그 전에 고친 글자를 이겨 버린다 — 옛 방향 자리는 합칠 때 돌린다(reconcileFloorAlign)
                DM.updateMemo(state, floorKey, m.id, { x: p.x, y: p.y }, 1);
            });
        }
        const side = deg % 180 !== 0;
        const GL = gridLib();
        const rawGrid = state.floorGridLines && state.floorGridLines[floorKey];
        if (GL && rawGrid) {
            const grid = GL.normalizeGrid(JSON.parse(JSON.stringify(rawGrid)));
            if (!grid.pendingScale && GL.transformGridInPlace(grid, T)) {
                grid.refW = side ? refH : refW;
                grid.refH = side ? refW : refH;
                state.floorGridLines[floorKey] = grid;
                n.grid = true;
            }
        }
        const crops = state.floorPrintCrops;
        if (crops && typeof crops === 'object') {
            if (crops[floorKey]) crops[floorKey] = MA.rotateStoredCrop(crops[floorKey], deg);
            if (moveNdt && crops[floorKey + '#ndt']) crops[floorKey + '#ndt'] = MA.rotateStoredCrop(crops[floorKey + '#ndt'], deg);
        }
        if (!state.floorAlignLog) state.floorAlignLog = {};
        const entry = MA.makeAlignEntry(T, { d: true, n: moveNdt, m: true }, bsaSyncNow());
        entry.rot0 = 1; // 이 변환은 도면 방향을 새 0도로 정한 것 — 받은 기기는 보기 각도를 0으로
        state.floorAlignLog[floorKey] = (state.floorAlignLog[floorKey] || []).concat([entry]);
        if (moveNdt) resetNdtRotationForFloor(floorKey);
        return n;
    }

    /** 도면 편집기 가이드선(이 기기에만 저장)도 같이 */
    function turnEditorGuides(buildingId, floorCode, T) {
        try {
            const k = `bsaDrawingEditorGuides:${buildingId}|${floorCode}`;
            const a = JSON.parse(localStorage.getItem(k) || '[]');
            if (!Array.isArray(a) || !a.length) return;
            const MA = window.BSA.markingAlign;
            localStorage.setItem(k, JSON.stringify(a.map((g) => {
                const p = MA.applyPoint(T, g.x1, g.y1), q = MA.applyPoint(T, g.x2, g.y2);
                return { x1: p.x, y1: p.y, x2: q.x, y2: q.y };
            })));
        } catch (_e) { /* 가이드선만 옛 자리 */ }
    }

    /** 다른 기기가 이 층 방향을 새 0도로 정했을 때(reconcileFloorAlign) */
    function applyRemoteRotationFix(floorKey) {
        if (!state.floorDrawingRotations) state.floorDrawingRotations = {};
        state.floorDrawingRotations[floorKey] = 0;
        resetNdtRotationForFloor(floorKey);
        if (floorKey !== `${state.currentBuildingId}_${state.currentFloor}` || !state.rotationAngle) return;
        state.rotationAngle = 0;
        if (typeof fitToScreen === 'function') fitToScreen();
        if (typeof drawCanvas === 'function') drawCanvas();
    }

    let _floorTurnBusy = false;
    async function fixFloorDrawingRotationAsZero() {
        const toast = (m, t, ms) => window.showToast?.(m, t || 'info', ms || 3500);
        if (_floorTurnBusy) return;
        const bId = state.currentBuildingId, fc = state.currentFloor;
        const deg = normalizeDrawingRotation(state.rotationAngle);
        if (!bId || !fc || !state.bgImage) { toast('도면이 있는 층에서 쓸 수 있습니다.'); return; }
        if (!deg) { toast('이미 0도입니다. 「90° 회전」으로 원하는 방향을 만든 뒤 눌러 주세요.'); return; }
        const floorKey = `${bId}_${fc}`;
        if (window.drawingAlignState || (window.hasPendingDrawingAlign && window.hasPendingDrawingAlign(floorKey))) {
            toast('이 층은 「마킹 맞추기」가 남아 있습니다. 먼저 끝낸 뒤 다시 눌러 주세요.', 'warning', 5000);
            return;
        }
        const cnt = countFloorAlignableMarkings(floorKey);
        const ownNdt = floorNdtUsesOwnDrawing(floorKey);
        const label = (typeof window.getFloorLabelFromCode === 'function' && window.getFloorLabelFromCode(fc)) || fc;
        const ok = await window.appConfirm(`「${label}」 도면을 지금 보이는 방향(${deg}° 돌린 상태)으로 다시 저장하고, 이 방향을 0도로 정할까요?\n\n`
            + `· 결함 ${cnt.defects}개${cnt.ndt && !ownNdt ? ` · 비파괴 ${cnt.ndt}개` : ''}${cnt.struct ? ` · 구조 부재 ${cnt.struct}개` : ''}와 행·열 선도 같이 돌아 제자리에 남습니다.\n`
            + (ownNdt ? '· 비파괴는 전용 도면을 쓰고 있어 그대로 둡니다.\n' : '')
            + '· 도면 편집·비파괴·보고서도 이 방향을 씁니다. 같이 쓰는 직원 화면도 바뀝니다.\n'
            + '· 되돌리기(Ctrl+Z)로는 안 돌아갑니다. 되돌리려면 반대로 돌린 뒤 이 단추를 다시 누르세요.',
        { title: '지금 방향을 0도로', okText: '저장' });
        if (!ok || state.currentBuildingId !== bId || state.currentFloor !== fc || normalizeDrawingRotation(state.rotationAngle) !== deg) return;
        _floorTurnBusy = true;
        window.showLoading?.('도면을 돌려 저장하는 중…');
        let turned = null;
        try {
            const info = await window.BSA.drawingEditorBridge.load();
            if (info.buildingId !== bId || info.floorCode !== fc) throw new Error('층이 바뀌어 멈췄습니다.');
            const bldg = (state.buildings || []).find((b) => b && b.id === bId) || state.currentBuilding;
            const payload = await buildTurnedFloorDrawing(bldg, info, deg);
            const T = window.BSA.markingAlign.quarterTurnTransform(deg, info.refW, info.refH);
            const snaps = typeof snapshotBeforeBulkOp === 'function' ? await snapshotBeforeBulkOp('도면 방향을 0도로', [floorKey]) : [];
            await window.BSA.drawingEditorBridge.save(bId, fc, payload, {
                beforeShow: () => {
                    turned = turnFloorCoordinates(floorKey, T, deg, info.refW, info.refH);
                    turnEditorGuides(bId, fc, T);
                    delete defectHistory[floorKey]; // 옛 좌표로 돌아가는 되돌리기는 새 도면과 어긋난다
                    if (typeof updateUndoRedoButtons === 'function') updateUndoRedoButtons();
                    state.floorPlanRef = null; // 가로·세로가 바뀐 새 도면 크기로 다시 잡게
                    saveFloorDrawingRotation(bId, fc, 0, { persist: false });
                    if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(floorKey);
                    if (typeof discardStalePendingRemoteAfterLocalPinEdit === 'function') discardStalePendingRemoteAfterLocalPinEdit();
                    saveStateToLocalStorage();
                    if (typeof recordAfterBulkOp === 'function') recordAfterBulkOp(snaps);
                }
            });
            if (window.BSA.dxfView && typeof window.BSA.dxfView.resetCache === 'function') window.BSA.dxfView.resetCache();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
            toast(`지금 방향을 0도로 저장했습니다 — 결함 ${turned.defects}개${turned.ndt ? ` · 비파괴 ${turned.ndt}개` : ''}${turned.struct ? ` · 구조 부재 ${turned.struct}개` : ''}${turned.grid ? ' · 행·열 선' : ''}도 같이 돌렸습니다.`, 'success', 6000);
        } catch (err) {
            console.error('[지금 방향을 0도로] 실패', err);
            toast((turned ? '도면은 돌려 저장했지만 마무리 중 문제가 있었습니다. 새로고침해 주세요.' : '도면을 돌리지 못했습니다.')
                + (typeof bsaErrKo === 'function' ? ` (${bsaErrKo(err)})` : ''), 'error', 7000);
        } finally {
            _floorTurnBusy = false;
            window.hideLoading?.();
        }
    }
    window.fixFloorDrawingRotationAsZero = fixFloorDrawingRotationAsZero;

    window.startDrawingAlign = startDrawingAlign;
    window.endDrawingAlign = endDrawingAlign;   // 2026-12-14 [B68] 탭을 옮기면 닫는다(switchTab)
    window.countFloorAlignableMarkings = countFloorAlignableMarkings;
    window.hasPendingDrawingAlign = (floorKey) => !!(floorKey && (_drawingAlignPendingKeys.has(floorKey) || _drawingAlignAutoStartKeys.has(floorKey)));

    const btnAlignMarkingsToDrawing = document.getElementById('btnAlignMarkingsToDrawing');
    if (btnAlignMarkingsToDrawing) {
        btnAlignMarkingsToDrawing.addEventListener('click', () => {
            startDrawingAlign().catch((e) => { console.error('[마킹 맞추기] 시작 실패', e); window.hideLoading?.(); });
        });
    }
    const mobileBtnAlignMarkings = document.getElementById('mobileBtnAlignMarkings');
    if (mobileBtnAlignMarkings && !mobileBtnAlignMarkings.dataset.alignBound) {
        mobileBtnAlignMarkings.dataset.alignBound = '1';
        mobileBtnAlignMarkings.addEventListener('click', () => {
            if (window.drawingAlignState) { endDrawingAlign(); return; }
            startDrawingAlign();
        });
    }
    const btnAlignMarkingsPendingQuick = document.getElementById('btnAlignMarkingsPendingQuick');
    if (btnAlignMarkingsPendingQuick && !btnAlignMarkingsPendingQuick.dataset.alignQuickBound) {
        btnAlignMarkingsPendingQuick.dataset.alignQuickBound = '1';
        btnAlignMarkingsPendingQuick.addEventListener('click', () => {
            document.getElementById('btnAlignMarkingsToDrawing')?.click();
        });
    }
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && window.drawingAlignState) {
            e.preventDefault();
            endDrawingAlign();
        }
    }, true);

    // ───────────────────────── 도면 거리 재기 (2026-11-27) ─────────────────────────
    // 두 점을 누르면 그 사이 실제 거리를 보여 준다. 자료로 저장하지 않는 화면 도구(끝내면 사라짐).
    // 축척: ① 이 기기에서 「축척 맞추기」로 잡은 값 ② DXF로 올린 층이면 캐드 좌표(자동) ③ 없으면 픽셀만.
    const MEASURE_CALIB_PREFIX = 'bsaMeasureCalib:';
    // DXF $INSUNITS → mm (0 = 단위 없음: 국내 건축 도면은 거의 mm라 mm로 본다)
    const MEASURE_INSUNITS_MM = { 0: 1, 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 14: 100 };
    window.measureState = null;

    function measureFloorKey() { return drawingAlignFloorKey(); }

    // 2026-11-28 비파괴 탭 도면에서도 — target 'map'(결함위치도) | 'ndt'(비파괴 도면). 좌표·화면·다시 그리기가 다르다
    function measureIsNdt(st) { return !!(st && st.target === 'ndt'); }
    function measureView(st) { return measureIsNdt(st) ? ndtView : state.view; }
    function measureRedraw() {
        const st = window.measureState;
        if (measureIsNdt(st)) { if (typeof drawNdtCanvas === 'function') drawNdtCanvas(); } else drawCanvas();
    }
    function measureClientToImg(st, clientX, clientY) {
        return measureIsNdt(st) ? ndtClientToImg(clientX, clientY) : clientToImgCoords(clientX, clientY);
    }
    /** 비파괴 전용 도면(층 도면과 다른 그림)이면 캐드 좌표·선 붙이기를 못 쓰고, 축척도 따로 기억한다 */
    function measureCalibKey(st) { return st.floorKey + (st.ownDrawing ? ':ndt' : ''); }

    function loadMeasureCalib(floorKey) {
        try {
            const v = Number(localStorage.getItem(MEASURE_CALIB_PREFIX + floorKey));
            return v > 0 && isFinite(v) ? v : null;
        } catch (_e) { return null; }
    }
    function saveMeasureCalib(floorKey, mmPerPx) {
        try {
            if (mmPerPx > 0) localStorage.setItem(MEASURE_CALIB_PREFIX + floorKey, String(mmPerPx));
            else localStorage.removeItem(MEASURE_CALIB_PREFIX + floorKey);
        } catch (_e) { /* ignore */ }
    }

    /** 지금 쓰는 mm/픽셀 — 맞춘 값이 있으면 그것, 아니면 DXF 값. 둘 다 없으면 null */
    function measureMmPerPx(st) {
        if (!st) return null;
        if (st.calibMmPerPx > 0) return st.calibMmPerPx;
        if (st.dxfMmPerPx > 0) return st.dxfMmPerPx;
        return null;
    }

    function formatMeasureMm(mm) {
        if (!isFinite(mm)) return '-';
        const abs = Math.abs(mm);
        const mmTxt = abs >= 100 ? Math.round(mm).toLocaleString('ko-KR') : (Math.round(mm * 10) / 10).toLocaleString('ko-KR');
        if (abs >= 1000) return `${mmTxt} mm (${(mm / 1000).toFixed(abs >= 100000 ? 1 : 2)} m)`;
        return `${mmTxt} mm`;
    }

    function measureLenText(st, pxLen) {
        const k = measureMmPerPx(st);
        return k ? formatMeasureMm(pxLen * k) : `${Math.round(pxLen).toLocaleString('ko-KR')} px`;
    }

    async function startMeasure(target) {
        target = target === 'ndt' ? 'ndt' : 'map';
        const floorKey = measureFloorKey();
        if (window.measureState) {
            const same = window.measureState.target === target;
            endMeasure();
            if (same) return;
        }
        const hasDrawing = target === 'ndt' ? !!ndtBgImage : !!state.bgImage;
        if (!floorKey || !hasDrawing) { window.showToast?.('도면이 열린 층에서 사용하세요.', 'warning'); return; }
        const ownDrawing = target === 'ndt' && !!currentNdtCustomDrawingSrc(floorKey);
        if (target === 'map') {
            if (window.cadCalibrationState) cancelCadCalibration();
            if (window.drawingAlignState) endDrawingAlign();
            if (typeof setDrawMode === 'function' && state.mode !== 'PAN') setDrawMode('PAN');
        } else if (typeof window.setNdtMode === 'function') {
            window.setNdtMode('PAN');
        }
        window.measureState = {
            target,
            ownDrawing,
            floorKey,
            segs: [], // [{a:{x,y}, b:{x,y}}] 도면 그림 좌표
            pending: null, // 첫 점을 찍고 두 번째를 기다리는 중
            hover: null,
            snapLines: true,
            calibMmPerPx: loadMeasureCalib(floorKey + (ownDrawing ? ':ndt' : '')),
            dxfMmPerPx: null,
            dxfUnit: null,
            dxfLoading: !ownDrawing
        };
        renderMeasureBar();
        syncMeasureButtons();
        measureRedraw();
        const st = window.measureState;
        if (ownDrawing) return;
        try {
            const bldg = state.currentBuilding;
            const fc = state.currentFloor;
            let ref = state.floorPlanRef;
            if (!(ref && bldg && ref.bldgId === bldg.id && ref.floorCode === fc)) ref = (bldg && fc) ? getFloorPlanDisplayDims() : null;
            if (bldg && ref && ref.w > 0 && ref.h > 0 && typeof window.getFloorDxfScaleInfo === 'function') {
                const info = await window.getFloorDxfScaleInfo(bldg, fc, ref.w, ref.h);
                if (info && window.measureState === st) {
                    const f = MEASURE_INSUNITS_MM[info.unit] || 1;
                    st.dxfMmPerPx = info.unitPerPx * f;
                    st.dxfUnit = info.unit;
                }
            }
        } catch (e) {
            console.warn('[거리 재기] DXF 축척 읽기 실패', e);
        }
        if (window.measureState !== st) return;
        st.dxfLoading = false;
        renderMeasureBar();
        measureRedraw();
    }

    function endMeasure() {
        const st = window.measureState;
        window.measureState = null;
        renderMeasureBar();
        syncMeasureButtons();
        if (elements.planCanvas) elements.planCanvas.style.cursor = getMapCanvasCursor();
        const ndtCv = document.getElementById('ndtCanvas');
        if (ndtCv) ndtCv.style.cursor = '';
        if (measureIsNdt(st)) { if (typeof drawNdtCanvas === 'function') drawNdtCanvas(); } else drawCanvas();
    }

    const MEASURE_BUTTONS = { map: ['btnMeasureDistance', 'mobileBtnMeasureDistance'], ndt: ['btnNdtMeasureDistance', 'mobileNdtBtnMeasureDistance'] };
    function syncMeasureButtons() {
        const st = window.measureState;
        Object.keys(MEASURE_BUTTONS).forEach((target) => {
            const on = !!st && st.target === target;
            MEASURE_BUTTONS[target].forEach((id) => {
                const b = document.getElementById(id);
                if (!b) return;
                b.classList.toggle('active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        });
        if (!st) return;
        const cv = measureIsNdt(st) ? document.getElementById('ndtCanvas') : elements.planCanvas;
        if (cv) cv.style.cursor = 'crosshair';
    }

    /** 누른 자리 → 도면 좌표(캐드 선 끝점·교차점에 붙이기, Shift면 가로·세로로 고정) */
    function measurePointAt(clientX, clientY, shiftKey) {
        const st = window.measureState;
        let pt = measureClientToImg(st, clientX, clientY);
        let snapped = null;
        if (st && st.snapLines && !st.ownDrawing && window.BSA_PDF_SNAP && state.currentBuilding) {
            const radius = 14 / Math.max(measureView(st).scale || 1, 0.01);
            const hit = window.BSA_PDF_SNAP.snap(state.currentBuilding.id, state.currentFloor, pt.x, pt.y, radius);
            if (hit) { pt = { x: hit.x, y: hit.y }; snapped = hit.type || 'line'; }
        }
        if (shiftKey && st && st.pending) {
            const a = st.pending;
            if (Math.abs(pt.x - a.x) >= Math.abs(pt.y - a.y)) pt = { x: pt.x, y: a.y };
            else pt = { x: a.x, y: pt.y };
        }
        return { x: pt.x, y: pt.y, snapped };
    }

    function handleMeasurePick(clientX, clientY, shiftKey) {
        const st = window.measureState;
        if (!st) return;
        const p = measurePointAt(clientX, clientY, shiftKey);
        if (!st.pending) {
            st.pending = { x: p.x, y: p.y };
        } else {
            const a = st.pending;
            if (Math.hypot(p.x - a.x, p.y - a.y) > 0.5) st.segs.push({ a, b: { x: p.x, y: p.y } });
            st.pending = null;
        }
        renderMeasureBar();
        measureRedraw();
    }

    function measurePointerDown(clientX, clientY, isTouch, shiftKey) {
        const sx = clientX, sy = clientY;
        const view = measureView(window.measureState);
        const ox = view.offsetX, oy = view.offsetY;
        let moved = false, aborted = false;
        const onMove = (ev) => {
            if (isTouch && ev.touches && ev.touches.length > 1) { aborted = true; return; }
            const p = isTouch ? (ev.touches && ev.touches[0]) : ev;
            if (!p || aborted) return;
            const dx = p.clientX - sx, dy = p.clientY - sy;
            if (!moved && Math.hypot(dx, dy) < 6) return;
            moved = true;
            view.offsetX = ox + dx;
            view.offsetY = oy + dy;
            measureRedraw();
            if (isTouch && ev.cancelable) ev.preventDefault();
        };
        const onUp = (ev) => {
            window.removeEventListener(isTouch ? 'touchmove' : 'mousemove', onMove, true);
            window.removeEventListener(isTouch ? 'touchend' : 'mouseup', onUp, true);
            if (isTouch) window.removeEventListener('touchcancel', onUp, true);
            if (moved) {
                if (!measureIsNdt(window.measureState) && typeof scheduleViewportHiPatchSync === 'function') scheduleViewportHiPatchSync();
                return;
            }
            if (aborted || (ev && ev.type === 'touchcancel')) return;
            const p = isTouch ? (ev.changedTouches && ev.changedTouches[0]) : ev;
            handleMeasurePick(p ? p.clientX : sx, p ? p.clientY : sy, !!(ev && ev.shiftKey) || shiftKey);
        };
        window.addEventListener(isTouch ? 'touchmove' : 'mousemove', onMove, { capture: true, passive: false });
        window.addEventListener(isTouch ? 'touchend' : 'mouseup', onUp, true);
        if (isTouch) window.addEventListener('touchcancel', onUp, true);
    }

    let _measureHoverRaf = 0;
    function measureHoverMove(clientX, clientY, shiftKey) {
        const st = window.measureState;
        if (!st) return;
        st.hover = measurePointAt(clientX, clientY, shiftKey);
        if (_measureHoverRaf) return;
        _measureHoverRaf = requestAnimationFrame(() => {
            _measureHoverRaf = 0;
            if (window.measureState) measureRedraw();
        });
    }

    function measureUndoLast() {
        const st = window.measureState;
        if (!st) return;
        if (st.pending) st.pending = null;
        else st.segs.pop();
        renderMeasureBar();
        measureRedraw();
    }

    /** 마지막으로 잰 선의 실제 길이를 넣어 축척을 잡는다(일반 PDF·그림 도면용) */
    async function measureCalibrateFromLast() {
        const st = window.measureState;
        if (!st) return;
        const seg = st.segs[st.segs.length - 1];
        if (!seg) { window.showToast?.('먼저 길이를 아는 곳(예: 기둥 간격)을 두 점으로 재세요.', 'info', 5000); return; }
        const px = Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y);
        const cur = measureMmPerPx(st);
        const hint = cur ? String(Math.round(px * cur)) : '';
        const ans = await window.appPrompt('방금 잰 선의 실제 길이를 mm로 넣으세요 (예: 기둥 간격 8400)', hint, { title: '축척 맞추기', placeholder: '예: 8400' });
        if (window.measureState !== st) return;
        if (ans == null) return;
        const mm = Number(String(ans).replace(/[,\s]/g, '').replace(/mm$/i, ''));
        if (!(mm > 0) || !isFinite(mm)) { window.showToast?.('숫자(mm)로 넣어 주세요.', 'warning'); return; }
        st.calibMmPerPx = mm / px;
        saveMeasureCalib(measureCalibKey(st), st.calibMmPerPx);
        renderMeasureBar();
        measureRedraw();
        window.showToast?.('이 층의 축척을 맞췄습니다(이 기기에 기억).', 'success');
    }

    function measureClearCalib() {
        const st = window.measureState;
        if (!st) return;
        st.calibMmPerPx = null;
        saveMeasureCalib(measureCalibKey(st), null);
        renderMeasureBar();
        measureRedraw();
    }

    function measureScaleNote(st) {
        if (st.calibMmPerPx > 0) return '축척: 직접 맞춘 값';
        if (st.dxfMmPerPx > 0) {
            const u = { 1: 'inch', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm', 14: 'dm' }[st.dxfUnit];
            return `축척: 캐드(DXF) 좌표${u ? ` · 단위 ${u}` : ' · 단위 없음 → mm로 봄'}`;
        }
        if (st.dxfLoading) return '축척 확인 중…';
        if (st.ownDrawing) return '비파괴 전용 도면 — 길이를 아는 곳을 재고 「축척 맞추기」';
        return '축척 없음 — 길이를 아는 곳을 재고 「축척 맞추기」';
    }

    /** 2026-12-14 [U38] 측정값 복사 — 클립보드 API가 안 되면(옛 WebView·http) 임시 입력칸으로 */
    async function copyMeasureText(text) {
        const t = String(text || '').trim();
        if (!t) return;
        let ok = false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); ok = true; }
        } catch (_e) { /* 아래로 */ }
        if (!ok) {
            try {
                const ta = document.createElement('textarea');
                ta.value = t;
                ta.setAttribute('readonly', '');
                ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                ta.remove();
            } catch (_e) { ok = false; }
        }
        window.showToast?.(ok ? `복사했습니다: ${t}` : '복사하지 못했습니다. 값을 직접 적어 주세요.', ok ? 'success' : 'warning', 2500);
    }

    function renderMeasureBar() {
        const st = window.measureState;
        let bar = document.getElementById('measureBar');
        if (!st) { if (bar) bar.remove(); return; }
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'measureBar';
            bar.className = 'drawing-align-bar measure-bar';
            document.body.appendChild(bar);
            ['mousedown', 'touchstart', 'pointerdown', 'wheel'].forEach((t) => bar.addEventListener(t, (e) => e.stopPropagation(), { passive: true }));
            bar.addEventListener('click', (e) => {
                // 2026-12-14 [U38] 잰 값·합계를 누르면 바로 복사(결함 크기·비고에 붙여 넣기)
                const copyEl = e.target.closest('[data-ms-copy]');
                if (copyEl) { copyMeasureText(copyEl.getAttribute('data-ms-copy')); return; }
                const btn = e.target.closest('button[data-ms]');
                if (!btn) return;
                const act = btn.getAttribute('data-ms');
                if (act === 'undo') measureUndoLast();
                else if (act === 'clear') {
                    const s = window.measureState;
                    if (s) { s.segs = []; s.pending = null; renderMeasureBar(); measureRedraw(); }
                } else if (act === 'calib') measureCalibrateFromLast().catch((err) => console.error('[거리 재기] 축척 맞추기 실패', err));
                else if (act === 'uncalib') measureClearCalib();
                else if (act === 'end') endMeasure();
            });
            bar.addEventListener('change', (e) => {
                if (e.target && e.target.id === 'msSnap' && window.measureState) window.measureState.snapLines = !!e.target.checked;
            });
        }
        const last = st.segs[st.segs.length - 1];
        const lastPx = last ? Math.hypot(last.b.x - last.a.x, last.b.y - last.a.y) : 0;
        const totalPx = st.segs.reduce((s, g) => s + Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y), 0);
        const step = st.pending ? '<b>두 번째 점</b>을 누르세요' : '<b>첫 점</b>을 누르세요';
        const result = last
            ? `<span class="ms-result" role="button" tabindex="0" data-ms-copy="${measureLenText(st, lastPx)}" title="눌러서 복사" style="cursor:copy;">${measureLenText(st, lastPx)}</span>${st.segs.length > 1 ? `<span class="dab-note" role="button" tabindex="0" data-ms-copy="${measureLenText(st, totalPx)}" title="눌러서 복사" style="cursor:copy;">합계 ${measureLenText(st, totalPx)} (${st.segs.length}개)</span>` : ''}`
            : '';
        const snapCtl = (window.BSA_PDF_SNAP && !st.ownDrawing)
            ? `<label class="dab-chk" title="캐드 선의 끝점·교차점에 붙입니다"><input type="checkbox" id="msSnap"${st.snapLines ? ' checked' : ''}> 선에 붙이기</label>`
            : '';
        const uncalib = (st.calibMmPerPx > 0)
            ? `<button type="button" class="dab-btn dab-sm" data-ms="uncalib" title="직접 맞춘 축척을 지웁니다">${st.dxfMmPerPx > 0 ? '캐드 축척으로' : '축척 지우기'}</button>`
            : '';
        bar.innerHTML = '<span class="dab-title">📏 거리 재기</span>'
            + `<span class="dab-step">${step}</span>${result}`
            + `<span class="dab-sep"></span><span class="dab-note">${measureScaleNote(st)}</span>`
            + '<button type="button" class="dab-btn dab-sm" data-ms="calib" title="마지막으로 잰 선의 실제 길이(mm)를 넣어 이 층 축척을 잡습니다">축척 맞추기</button>'
            + uncalib
            + snapCtl
            + '<button type="button" class="dab-btn dab-sm" data-ms="undo" title="마지막 점·선 지우기 (Backspace)">되돌리기</button>'
            + '<button type="button" class="dab-btn dab-sm" data-ms="clear">모두 지우기</button>'
            + '<button type="button" class="dab-btn dab-cancel" data-ms="end">끝내기</button>'
            + '<span class="dab-hint">누르기: 점 찍기 · 끌기: 화면 이동 · Shift: 가로·세로 고정 · Backspace: 되돌리기 · Esc: 끝내기</span>';
    }

    /** drawCanvas 안(도면 회전·확대가 걸린 상태, 도면 그림 좌표)에서 부른다 */
    function drawMeasureMarks(ctx, target) {
        const st = window.measureState;
        if (!st) return;
        // 층이나 탭을 바꿨으면 끝낸다(어느 도면이 그려지든 — 막대가 남지 않게)
        if (st.floorKey !== measureFloorKey() || state.currentTab !== (measureIsNdt(st) ? 'tab-ndt' : 'tab-map')) {
            setTimeout(() => { if (window.measureState === st) endMeasure(); }, 0);
            return;
        }
        if (st.target !== (target === 'ndt' ? 'ndt' : 'map')) return;
        const sc = Math.max(measureView(st).scale || 1, 0.01);
        const lw = 2 / sc;
        const tick = 7 / sc;
        const fontPx = 13 / sc;
        const drawSeg = (a, b, preview) => {
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            ctx.save();
            ctx.lineWidth = lw;
            ctx.strokeStyle = preview ? 'rgba(234, 88, 12, 0.85)' : '#ea580c';
            if (preview) ctx.setLineDash([6 / sc, 4 / sc]);
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
            ctx.setLineDash([]);
            if (len > 0) {
                // 양 끝 직각 눈금
                const nx = -(b.y - a.y) / len * tick, ny = (b.x - a.x) / len * tick;
                ctx.beginPath();
                ctx.moveTo(a.x - nx, a.y - ny); ctx.lineTo(a.x + nx, a.y + ny);
                ctx.moveTo(b.x - nx, b.y - ny); ctx.lineTo(b.x + nx, b.y + ny);
                ctx.stroke();
                const label = measureLenText(st, len);
                ctx.font = `bold ${fontPx}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`;
                const tw = ctx.measureText(label).width;
                const pad = 4 / sc;
                // 2026-11-28 길이 글자는 선 가운데가 아니라 끝점(=마우스·마지막으로 누른 자리) 오른쪽 아래에 —
                // 길게 잴 때 가운데가 화면 밖으로 나가 안 보이던 문제(사용자 요청)
                const gap = 14 / sc;
                const bx = b.x + gap, by = b.y + gap;
                ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
                ctx.strokeStyle = '#ea580c';
                ctx.lineWidth = 1 / sc;
                ctx.beginPath();
                ctx.rect(bx, by, tw + pad * 2, fontPx + pad * 2);
                ctx.fill(); ctx.stroke();
                ctx.fillStyle = '#9a3412';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText(label, bx + pad, by + pad + fontPx / 2);
            }
            ctx.restore();
        };
        const dot = (p, snapped) => {
            ctx.save();
            ctx.fillStyle = snapped ? '#16a34a' : '#ea580c';
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 1.5 / sc;
            ctx.beginPath(); ctx.arc(p.x, p.y, 4 / sc, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.restore();
        };
        st.segs.forEach((s) => { drawSeg(s.a, s.b, false); dot(s.a); dot(s.b); });
        if (st.pending) {
            if (st.hover) drawSeg(st.pending, st.hover, true);
            dot(st.pending);
        }
        if (st.hover) dot(st.hover, !!st.hover.snapped);
    }

    window.startMeasure = startMeasure;
    window.endMeasure = endMeasure;
    Object.keys(MEASURE_BUTTONS).forEach((target) => MEASURE_BUTTONS[target].forEach((id) => {
        const b = document.getElementById(id);
        if (b) b.addEventListener('click', (e) => {
            e.preventDefault();
            startMeasure(target).catch((err) => console.error('[거리 재기] 시작 실패', err));
        });
    }));
    [['map', elements.planCanvas], ['ndt', document.getElementById('ndtCanvas')]].forEach(([target, cv]) => {
        if (!cv) return;
        cv.addEventListener('mousemove', (e) => {
            const st = window.measureState;
            if (st && st.target === target) measureHoverMove(e.clientX, e.clientY, e.shiftKey);
        });
        cv.addEventListener('mouseleave', () => {
            const st = window.measureState;
            if (st && st.target === target && st.hover) { st.hover = null; measureRedraw(); }
        });
    });
    document.addEventListener('keydown', (e) => {
        if (!window.measureState) return;
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        if (document.querySelector('.bsa-dialog-overlay.open')) return; // 축척 입력 창이 떠 있을 때
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (window.measureState.pending) { window.measureState.pending = null; renderMeasureBar(); measureRedraw(); } else endMeasure();
        } else if (e.key === 'Backspace' || e.key === 'Delete') {
            e.preventDefault();
            e.stopImmediatePropagation();
            measureUndoLast();
        }
    }, true);
