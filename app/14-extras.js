// @@app-part 14-extras.js — app.js의 일부(단독 실행 안 됨). 고친 뒤 `node scripts/app-parts.js join`
    // ==========================================================================
    // 🛠️ 6대 추천 개선 및 신규 기능 모듈 (100% 한글 주석 & 독립 보조엔진)
    // ==========================================================================

    // 2026-12-12 내보내기 중복 실행 잠금(app/13-report-export.js bsaSingleFlightExport) — 한글·도면 출력
    if (typeof window.bsaSingleFlightExport === 'function') {
        [['exportHwpxSurveyTable', '한글(HWPX) 파일을'],
            ['exportVectorPdfWithScopeChoice', '벡터 PDF를'],
            ['exportFloorDrawingWithScopeChoice', 'DXF·PDF 출력 파일을'],
            ['exportMarkingDxfWithScopeChoice', '마킹 DXF를'],
            ['exportMarkingEmfWithScopeChoice', 'EMF 파일을'],
            ['exportMarkingSvgWithScopeChoice', 'SVG 파일을']]
            .forEach(([n, label]) => window.bsaSingleFlightExport(n, label));
    }

    // --- 2. 도면 손상 유형별 필터링 선택 이벤트 ---
    const filterDamageTypeSel = document.getElementById('filterDamageType');
    if (filterDamageTypeSel) {
        filterDamageTypeSel.addEventListener('change', (e) => {
            window.state.damageTypeFilter = e.target.value; if (typeof window.pruneHiddenDefectSelection === "function") window.pruneHiddenDefectSelection();
            if (typeof drawCanvas === 'function') drawCanvas();
        });
    }

    // --- 2-1. ⭐ 중요 결함만 보기 필터 ---
    const filterOnlyBookmarkEl = document.getElementById('filterOnlyBookmark');
    if (filterOnlyBookmarkEl) {
        filterOnlyBookmarkEl.addEventListener('change', (e) => {
            window.state.bookmarkOnlyFilter = e.target.checked; if (typeof window.pruneHiddenDefectSelection === "function") window.pruneHiddenDefectSelection();
            if (typeof drawCanvas === 'function') drawCanvas();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
        });
    }

    // --- 2-2. 부재 분류(기둥·벽체/보·슬래브/비구조체/마감재) 필터 ---
    window.state.categoryFilter = { columnWall: true, beamSlab: true, nonStructural: true, finishing: true };
    if (window.state.showOpeningCracks === undefined) window.state.showOpeningCracks = true;
    const catFilterMap = [
        ['filterCatColumnWall', 'columnWall'],
        ['filterCatBeamSlab', 'beamSlab'],
        ['filterCatNonStructural', 'nonStructural'],
        ['filterCatFinishing', 'finishing']
    ];
    catFilterMap.forEach(([elId, stateKey]) => {
        const el = document.getElementById(elId);
        if (!el) return;
        el.addEventListener('change', (e) => {
            window.state.categoryFilter[stateKey] = e.target.checked;
            if (typeof window.pruneHiddenDefectSelection === "function") window.pruneHiddenDefectSelection();
            if (typeof drawCanvas === 'function') drawCanvas();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
        });
    });

    // --- 2-2-1. 점검 차수 필터 ---
    window.state.periodFilter = { '2026년_하반기': true, '2026년_상반기': true, '2025년_하반기': false };
    const periodFilterMap = [
        ['filterPeriod2026H2', '2026년_하반기'],
        ['filterPeriod2026H1', '2026년_상반기'],
        ['filterPeriod2025H2', '2025년_하반기']
    ];
    periodFilterMap.forEach(([elId, roundKey]) => {
        const el = document.getElementById(elId);
        if (!el) return;
        window.state.periodFilter[roundKey] = el.checked;
        el.addEventListener('change', (e) => {
            window.state.periodFilter[roundKey] = e.target.checked; if (typeof window.pruneHiddenDefectSelection === "function") window.pruneHiddenDefectSelection();
            if (typeof drawCanvas === 'function') drawCanvas();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
        });
    });

    // --- 2-3. ◆ 중점관리만 보기 필터 ---
    const filterOnlyPriorityManageEl = document.getElementById('filterOnlyPriorityManage');
    if (filterOnlyPriorityManageEl) {
        filterOnlyPriorityManageEl.addEventListener('change', (e) => {
            window.state.priorityManageOnlyFilter = e.target.checked; if (typeof window.pruneHiddenDefectSelection === "function") window.pruneHiddenDefectSelection();
            if (typeof drawCanvas === 'function') drawCanvas();
            if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
        });
    }

    // --- 3. 현장 사진 2차 주석(드로잉) 모달 엔진 ---
    // 2026-11-10 「찍은 사진 눌러보면 그리기 기능 있는데 화면 제일 큰 상태에서 그리기 실행되게」
    //  - 창은 화면 가득(index.html #photoAnnotationModal, styles.css .photo-annot-*), 사진은 남은 자리에 꽉 차게.
    //  - 캔버스 해상도 = 사진 원래 크기(긴 변은 현장 사진 규격 2000까지). 예전엔 860×550으로 줄여 그려서
    //    크게 띄우면 흐리고, 저장하면 사진이 작아졌다. 보이는 크기는 style(width/height)로만 정하고
    //    좌표는 늘 「캔버스 크기 ÷ 보이는 크기」로 환산한다(photoAnnotPoint) — 화면을 돌려도 어긋나지 않는다.
    //  - 선 굵기·글자 크기는 캔버스가 커진 만큼 키운다(photoAnnotStrokeScale) — 출력물에서 예전과 같은 굵기.
    //  - 그린 것은 목록(annotationOps)으로 들고 다시 그린다 — 큰 캔버스에서도 되돌리기·미리보기가 가볍다.
    // 2026-11-11 지우개: 그린 것은 사진과 따로 「그림 층」(annotationInk, 투명 캔버스)에 그리고,
    //  저장용 캔버스 = 사진 + 그림 층. 지우개는 그림 층만 destination-out으로 지워서 사진은 그대로 남는다.
    //  지우개도 목록에 한 획으로 들어가 되돌리기로 살릴 수 있다.
    const PHOTO_ANNOT_OLD_MAX_W = 860;
    const PHOTO_ANNOT_OLD_MAX_H = 550;

    /** 그리기 캔버스 크기: 사진 원래 크기 그대로, 긴 변이 maxEdge를 넘을 때만 줄인다 */
    function photoAnnotCanvasSize(iw, ih, maxEdge) {
        let w = Math.round(Number(iw) || 0);
        let h = Math.round(Number(ih) || 0);
        if (!(w > 0 && h > 0)) return { w: 1, h: 1 };
        const cap = Number(maxEdge) > 0 ? Number(maxEdge) : 2000;
        const long = Math.max(w, h);
        if (long > cap) {
            const r = cap / long;
            w = Math.max(1, Math.round(w * r));
            h = Math.max(1, Math.round(h * r));
        }
        return { w, h };
    }

    /** 화면에 보이는 크기: 비율을 지키며 남은 자리(W×H)에 가장 크게(작은 사진은 키운다) */
    function photoAnnotFitSize(cw, ch, W, H) {
        if (!(cw > 0 && ch > 0 && W > 0 && H > 0)) return null;
        const s = Math.min(W / cw, H / ch);
        return { w: Math.max(1, Math.floor(cw * s)), h: Math.max(1, Math.floor(ch * s)) };
    }

    /** 굵기 배율: 예전 창이 860×550으로 줄이던 비율의 역수(그보다 작은 사진은 1) */
    function photoAnnotStrokeScale(cw, ch) {
        if (!(cw > 0 && ch > 0)) return 1;
        return Math.max(1, cw / PHOTO_ANNOT_OLD_MAX_W, ch / PHOTO_ANNOT_OLD_MAX_H);
    }

    /** 화면 좌표 → 캔버스 좌표 (rect = 캔버스가 화면에 보이는 자리) */
    function photoAnnotPoint(clientX, clientY, rect, cw, ch) {
        const rw = rect && rect.width > 0 ? rect.width : cw;
        const rh = rect && rect.height > 0 ? rect.height : ch;
        const left = rect ? rect.left : 0;
        const top = rect ? rect.top : 0;
        return { x: (clientX - left) * (cw / rw), y: (clientY - top) * (ch / rh) };
    }

    let annotationCanvas = null;
    let annotationCtx = null;
    let currentAnnotationTool = 'pen';
    let annotationOps = [];        // 확정된 그림 목록
    let annotationRedoOps = [];    // 2026-12-14 [U47] 되돌린 그림(새로 그리기 전까지 「다시 실행」으로 복구)
    let annotationDraft = null;    // 지금 그리는 중인 것
    let annotationPointerId = null;
    let annotationBase = null;     // 사진 + 확정된 그림(화면 밖 캔버스) — 저장도 이걸로
    let annotationBaseCtx = null;
    let annotationInk = null;      // 그린 것만(투명 바탕) — 지우개는 여기만 지운다
    let annotationInkCtx = null;
    let annotationOpenSeq = 0;
    let basePhotoImg = null;
    let targetPhotoCallback = null;

    function isPhotoAnnotationModalOpen() {
        const modal = document.getElementById('photoAnnotationModal');
        return !!(modal && modal.classList.contains('open'));
    }
    window.isPhotoAnnotationModalOpen = isPhotoAnnotationModalOpen;

    /** 2026-12-14 [B94] 화면 밖 캔버스(사진 + 그림, 최대 2000×1500 두 장 ≈ 24MB)도 바로 비운다 — null만 넣으면 폰 WebView가 늦게 돌려줬다 */
    function releaseAnnotationOffscreen() {
        [annotationBase, annotationInk].forEach((c) => { if (c) { try { c.width = 0; c.height = 0; } catch (_e) { /* ignore */ } } });
    }

    function syncAnnotationRedoBtn() {
        const b = document.getElementById('btnRedoAnnotation');
        if (b) b.disabled = !annotationRedoOps.length;
    }

    function closePhotoAnnotationModal() {
        const modal = document.getElementById('photoAnnotationModal');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('open');
        }
        annotationOpenSeq++;
        targetPhotoCallback = null;
        annotationOps = [];
        annotationRedoOps = [];
        annotationDraft = null;
        annotationPointerId = null;
        releaseAnnotationOffscreen();
        annotationBase = null;
        annotationBaseCtx = null;
        annotationInk = null;
        annotationInkCtx = null;
        basePhotoImg = null;
        // 큰 캔버스가 잡고 있던 메모리를 돌려준다
        if (annotationCanvas) { annotationCanvas.width = 1; annotationCanvas.height = 1; }
    }
    window.closePhotoAnnotationModal = closePhotoAnnotationModal;

    window.openPhotoAnnotationModal = function(photoDataUrl, callback) {
        const modal = document.getElementById('photoAnnotationModal');
        const canvas = document.getElementById('annotationCanvas');
        if (!modal || !canvas || !photoDataUrl) return;

        targetPhotoCallback = callback;
        annotationCanvas = canvas;
        annotationCtx = canvas.getContext('2d');
        annotationOps = [];
        annotationRedoOps = [];
        syncAnnotationRedoBtn();
        annotationDraft = null;
        annotationPointerId = null;
        releaseAnnotationOffscreen();   // [B94]
        annotationBase = null;
        annotationBaseCtx = null;
        annotationInk = null;
        annotationInkCtx = null;
        basePhotoImg = null;
        canvas.width = 1;
        canvas.height = 1;
        canvas.style.width = '';
        canvas.style.height = '';

        modal.style.display = 'flex';
        modal.classList.add('open');
        try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (_e) { /* ignore */ }

        const seq = ++annotationOpenSeq;
        const img = new Image();
        img.onload = function() {
            if (seq !== annotationOpenSeq) return; // 그 사이 닫았거나 다른 사진을 열었다
            basePhotoImg = img;
            const maxEdge = typeof window.getPhotoLongEdge === 'function' ? window.getPhotoLongEdge() : 2000;
            const size = photoAnnotCanvasSize(img.naturalWidth || img.width, img.naturalHeight || img.height, maxEdge);
            canvas.width = size.w;
            canvas.height = size.h;
            annotationBase = document.createElement('canvas');
            annotationBase.width = size.w;
            annotationBase.height = size.h;
            annotationBaseCtx = annotationBase.getContext('2d');
            annotationInk = document.createElement('canvas');
            annotationInk.width = size.w;
            annotationInk.height = size.h;
            annotationInkCtx = annotationInk.getContext('2d');
            rebuildAnnotationBase();
            fitAnnotationCanvas();
        };
        img.onerror = function() {
            if (seq !== annotationOpenSeq) return;
            closePhotoAnnotationModal();
            window.showToast?.('사진을 불러오지 못해 그리기를 열 수 없습니다.', 'error', 4000);
        };
        img.src = photoDataUrl;
    };

    /** 사진(캔버스)을 남은 자리에 꽉 차게 — 창을 열 때, 화면 크기·방향이 바뀔 때 */
    function fitAnnotationCanvas() {
        const stage = document.getElementById('photoAnnotationStage');
        if (!annotationCanvas || !stage || !basePhotoImg) return;
        const size = photoAnnotFitSize(annotationCanvas.width, annotationCanvas.height, stage.clientWidth, stage.clientHeight);
        if (!size) return;
        annotationCanvas.style.width = size.w + 'px';
        annotationCanvas.style.height = size.h + 'px';
    }

    function drawArrowOnCtx(ctx, fromX, fromY, toX, toY, width, color) {
        const headLength = width * 3 + 6;
        const angle = Math.atan2(toY - fromY, toX - fromX);

        ctx.beginPath();
        ctx.moveTo(fromX, fromY);
        ctx.lineTo(toX, toY);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(toX, toY);
        ctx.lineTo(toX - headLength * Math.cos(angle - Math.PI / 6), toY - headLength * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(toX - headLength * Math.cos(angle + Math.PI / 6), toY - headLength * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
    }

    function drawAnnotationOp(ctx, op) {
        if (!ctx || !op) return;
        ctx.save();
        ctx.strokeStyle = op.color;
        ctx.fillStyle = op.color;
        ctx.lineWidth = op.width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (op.tool === 'pen' || op.tool === 'eraser') {
            if (op.tool === 'eraser') {
                // 그림 층에서만 쓰인다: 칠한 자리를 투명하게
                ctx.globalCompositeOperation = 'destination-out';
                ctx.strokeStyle = '#000';
                ctx.fillStyle = '#000';
            }
            const pts = op.pts || [];
            if (pts.length === 1) {
                ctx.beginPath();
                ctx.arc(pts[0].x, pts[0].y, op.width / 2, 0, 2 * Math.PI);
                ctx.fill();
            } else if (pts.length > 1) {
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].y);
                for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
                ctx.stroke();
            }
        } else if (op.tool === 'arrow') {
            drawArrowOnCtx(ctx, op.x1, op.y1, op.x2, op.y2, op.width, op.color);
        } else if (op.tool === 'circle') {
            ctx.beginPath();
            ctx.arc(op.x1, op.y1, Math.hypot(op.x2 - op.x1, op.y2 - op.y1), 0, 2 * Math.PI);
            ctx.stroke();
        } else if (op.tool === 'text') {
            ctx.font = `bold ${op.size}px "Pretendard", "Malgun Gothic", "맑은 고딕", sans-serif`;
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = op.width;
            ctx.strokeText(op.text, op.x, op.y);
            ctx.fillText(op.text, op.x, op.y);
        }
        ctx.restore();
    }

    /** 확정된 그림을 그림 층에 처음부터 다시 그리고(지우개 획 포함) 사진과 합친다 */
    function rebuildAnnotationBase() {
        if (!annotationInkCtx || !basePhotoImg) return;
        annotationInkCtx.clearRect(0, 0, annotationInk.width, annotationInk.height);
        annotationOps.forEach((op) => drawAnnotationOp(annotationInkCtx, op));
        composeAnnotationBase();
    }

    /** 저장용 캔버스 = 사진 + 그림 층, 그리고 화면에 옮긴다 */
    function composeAnnotationBase() {
        if (!annotationBaseCtx || !annotationInk || !basePhotoImg) return;
        annotationBaseCtx.clearRect(0, 0, annotationBase.width, annotationBase.height);
        annotationBaseCtx.drawImage(basePhotoImg, 0, 0, annotationBase.width, annotationBase.height);
        annotationBaseCtx.drawImage(annotationInk, 0, 0);
        showAnnotationBase();
    }

    /** 지우는 중: 그림 층을 지우고, 화면은 지운 자리 둘레만 사진 + 그림 층으로 다시 그린다(큰 캔버스에서도 가볍게) */
    function eraseAnnotationSegment(d, from, to) {
        if (!annotationInkCtx || !annotationCtx || !basePhotoImg) return;
        drawAnnotationOp(annotationInkCtx, { tool: 'eraser', width: d.width, pts: from === to ? [to] : [from, to] });
        const pad = d.width / 2 + 2;
        const x = Math.floor(Math.min(from.x, to.x) - pad);
        const y = Math.floor(Math.min(from.y, to.y) - pad);
        const w = Math.ceil(Math.abs(to.x - from.x) + pad * 2) + 1;
        const h = Math.ceil(Math.abs(to.y - from.y) + pad * 2) + 1;
        annotationCtx.save();
        annotationCtx.beginPath();
        annotationCtx.rect(x, y, w, h);
        annotationCtx.clip();
        annotationCtx.clearRect(x, y, w, h);
        annotationCtx.drawImage(basePhotoImg, 0, 0, annotationCanvas.width, annotationCanvas.height);
        annotationCtx.drawImage(annotationInk, 0, 0);
        annotationCtx.restore();
    }

    function showAnnotationBase() {
        if (!annotationCtx || !annotationBase) return;
        annotationCtx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
        annotationCtx.drawImage(annotationBase, 0, 0);
    }

    function commitAnnotationOp(op) {
        if (!op || !annotationInkCtx) return;
        annotationOps.push(op);
        if (annotationRedoOps.length) { annotationRedoOps = []; syncAnnotationRedoBtn(); }   // 새로 그리면 다시 실행은 사라진다
        // 지우개 획은 지우는 동안 이미 그림 층에 반영됐다(두 번 지우면 가장자리가 더 깎인다)
        if (op.tool !== 'eraser') drawAnnotationOp(annotationInkCtx, op);
        composeAnnotationBase();
    }

    /** 그린 것이 하나라도 있나(지우개 획만 있으면 없음) */
    function hasDrawnAnnotation() {
        return annotationOps.some((op) => op.tool !== 'eraser');
    }

    function undoPhotoAnnotation() {
        if (annotationDraft || !annotationOps.length) return;
        annotationRedoOps.push(annotationOps.pop());   // [U47]
        syncAnnotationRedoBtn();
        rebuildAnnotationBase();
    }

    /** [U47] 되돌린 그림을 다시 */
    function redoPhotoAnnotation() {
        if (annotationDraft || !annotationRedoOps.length) return;
        annotationOps.push(annotationRedoOps.pop());
        syncAnnotationRedoBtn();
        rebuildAnnotationBase();
    }

    function initPhotoAnnotationEvents() {
        const canvas = document.getElementById('annotationCanvas');
        if (!canvas) return;

        const getPos = (e) => photoAnnotPoint(e.clientX, e.clientY, canvas.getBoundingClientRect(), canvas.width, canvas.height);
        const currentStyle = () => {
            const scale = photoAnnotStrokeScale(canvas.width, canvas.height);
            const slider = parseInt(document.getElementById('annotationLineWidth')?.value || '4', 10) || 4;
            return {
                color: document.getElementById('annotationColorPicker')?.value || '#ef4444',
                width: slider * scale,
                textSize: Math.round((slider * 3 + 12) * scale),
                textOutline: 3 * scale
            };
        };

        const startDraw = (e) => {
            if (!annotationBase || annotationPointerId !== null) return; // 사진을 아직 못 불렀거나, 이미 다른 손가락으로 그리는 중
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            e.preventDefault();
            annotationPointerId = e.pointerId;
            try { canvas.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
            const pos = getPos(e);
            const style = currentStyle();
            if (currentAnnotationTool === 'pen') {
                annotationDraft = { tool: 'pen', color: style.color, width: style.width, pts: [pos] };
            } else if (currentAnnotationTool === 'eraser') {
                // 지우개는 펜보다 넓게(굵기 막대로 조절)
                annotationDraft = { tool: 'eraser', width: style.width * 3, pts: [pos] };
                eraseAnnotationSegment(annotationDraft, pos, pos);
            } else if (currentAnnotationTool === 'arrow' || currentAnnotationTool === 'circle') {
                annotationDraft = { tool: currentAnnotationTool, color: style.color, width: style.width, x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y };
            } else {
                annotationDraft = { tool: 'text' }; // 글자는 손을 뗀 자리에 넣는다
            }
        };

        const moveDraw = (e) => {
            const d = annotationDraft;
            if (!d || e.pointerId !== annotationPointerId) return;
            e.preventDefault();
            const pos = getPos(e);
            if (d.tool === 'pen') {
                // 자유선은 늘어난 마디만 덧그린다(움직일 때마다 전체를 다시 그리지 않게)
                const last = d.pts[d.pts.length - 1];
                d.pts.push(pos);
                annotationCtx.save();
                annotationCtx.strokeStyle = d.color;
                annotationCtx.lineWidth = d.width;
                annotationCtx.lineCap = 'round';
                annotationCtx.lineJoin = 'round';
                annotationCtx.beginPath();
                annotationCtx.moveTo(last.x, last.y);
                annotationCtx.lineTo(pos.x, pos.y);
                annotationCtx.stroke();
                annotationCtx.restore();
            } else if (d.tool === 'eraser') {
                const last = d.pts[d.pts.length - 1];
                d.pts.push(pos);
                eraseAnnotationSegment(d, last, pos);
            } else if (d.tool === 'arrow' || d.tool === 'circle') {
                d.x2 = pos.x;
                d.y2 = pos.y;
                showAnnotationBase();
                drawAnnotationOp(annotationCtx, d);
            }
        };

        const endDraw = async (e, cancelled) => {
            const d = annotationDraft;
            if (!d || e.pointerId !== annotationPointerId) return;
            annotationDraft = null;
            annotationPointerId = null;
            try { canvas.releasePointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
            if (d.tool === 'pen') {
                commitAnnotationOp(d); // 끊긴(취소된) 선도 그린 데까지는 남긴다
            } else if (d.tool === 'eraser') {
                // 지운 데까지는 남긴다. 지울 그림이 없었으면 목록에 넣지 않는다(빈 되돌리기·사진 재압축 방지)
                if (hasDrawnAnnotation()) commitAnnotationOp(d);
                else rebuildAnnotationBase();
            } else if (d.tool === 'arrow' || d.tool === 'circle') {
                // 끌지 않고 누르기만 했으면(길이 0) 넣지 않는다
                if (!cancelled && Math.hypot(d.x2 - d.x1, d.y2 - d.y1) >= 1) commitAnnotationOp(d);
                else showAnnotationBase();
            } else if (d.tool === 'text' && !cancelled) {
                const pos = getPos(e);
                const seq = annotationOpenSeq;
                const text = await window.appPrompt('사진 위에 입력할 결함 설명 문구를 입력하세요:', '손상 부위');
                if (text && seq === annotationOpenSeq) {
                    const style = currentStyle();
                    commitAnnotationOp({ tool: 'text', color: style.color, width: style.textOutline, size: style.textSize, text: String(text), x: pos.x, y: pos.y });
                }
            }
        };

        canvas.addEventListener('pointerdown', startDraw);
        canvas.addEventListener('pointermove', moveDraw);
        canvas.addEventListener('pointerup', (e) => { void endDraw(e, false); });
        canvas.addEventListener('pointercancel', (e) => { void endDraw(e, true); });
        canvas.addEventListener('contextmenu', (e) => e.preventDefault());
        // 그리는 동안 화면이 같이 밀리거나 브라우저가 확대되지 않게(도구 줄의 굵기 조절·세로 넘김은 그대로)
        document.getElementById('photoAnnotationStage')?.addEventListener('touchmove', (e) => {
            if (e.cancelable) e.preventDefault();
        }, { passive: false });

        document.querySelectorAll('.annotation-tool-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.annotation-tool-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                currentAnnotationTool = btn.dataset.tool || 'pen';
            });
        });

        document.getElementById('btnUndoAnnotation')?.addEventListener('click', undoPhotoAnnotation);
        document.getElementById('btnRedoAnnotation')?.addEventListener('click', redoPhotoAnnotation);

        document.getElementById('btnClearAnnotation')?.addEventListener('click', async () => {
            if (!annotationOps.length) return;
            const seq = annotationOpenSeq;
            if (!await window.confirmDelete('사진 위 마킹을 모두 지울까요?')) return;
            if (seq !== annotationOpenSeq) return;
            annotationOps = [];
            annotationRedoOps = [];
            syncAnnotationRedoBtn();
            rebuildAnnotationBase();
        });

        document.getElementById('btnCancelPhotoAnnotation')?.addEventListener('click', closePhotoAnnotationModal);
        document.getElementById('btnSavePhotoAnnotation')?.addEventListener('click', () => {
            // 아무것도 안 그렸으면 사진을 다시 압축해 바꾸지 않는다
            if (annotationBase && hasDrawnAnnotation() && typeof targetPhotoCallback === 'function') {
                const quality = typeof window.getPhotoJpegQuality === 'function' ? window.getPhotoJpegQuality() : 0.85;
                const cb = targetPhotoCallback;
                cb(annotationBase.toDataURL('image/jpeg', quality));
            }
            closePhotoAnnotationModal();
        });

        // 화면 크기·방향이 바뀌면 사진을 다시 맞춘다(그린 것은 캔버스 좌표라 그대로)
        window.addEventListener('resize', () => { if (isPhotoAnnotationModalOpen()) fitAnnotationCanvas(); });
        window.addEventListener('orientationchange', () => { setTimeout(() => { if (isPhotoAnnotationModalOpen()) fitAnnotationCanvas(); }, 250); });
        // 사진 자리 크기가 바뀌는 것을 직접 본다 — resize가 안 오는 경우(화면 나누기·도구 줄이 두 줄로 접힘)에도 맞춘다
        if (typeof ResizeObserver === 'function') {
            const stageEl = document.getElementById('photoAnnotationStage');
            if (stageEl) new ResizeObserver(() => { if (isPhotoAnnotationModalOpen()) fitAnnotationCanvas(); }).observe(stageEl);
        }
        // Esc = 취소, Ctrl+Z = 되돌리기. window 캡처: 아래에 깔린 수정창의 Esc 처리보다 먼저 받는다
        window.addEventListener('keydown', (e) => {
            if (!isPhotoAnnotationModalOpen()) return;
            if (window.appDialog && typeof window.appDialog.isOpen === 'function' && window.appDialog.isOpen()) return; // 글자 입력·확인 창이 먼저
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closePhotoAnnotationModal();
            } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z' || e.code === 'KeyZ')) {
                // 2026-12-14 [I41] 자판 위치(e.code)로도 — 한글 입력 상태면 e.key가 ㅋ라 안 됐다
                e.preventDefault();
                e.stopPropagation();
                undoPhotoAnnotation();
            } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y' || e.code === 'KeyY'
                || (e.shiftKey && (e.key === 'z' || e.key === 'Z' || e.code === 'KeyZ')))) {
                e.preventDefault();   // [U47] Ctrl+Y · Ctrl+Shift+Z = 다시 실행
                e.stopPropagation();
                redoPhotoAnnotation();
            }
        }, true);
    }

    initPhotoAnnotationEvents();

    // --- 5. 현장 음성 인식 (Speech-to-Text) 이벤트 핸들러 ---
    window.startSpeechRecognition = function(inputId, btnElement) {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            window.showToast('해당 브라우저에서는 음성 인식을 지원하지 않습니다. 구글 크롬(Chrome) 또는 마이크로소프트 엣지(Edge) 브라우저를 이용해 주세요.', 'warning', 5000);
            return;
        }

        const inputField = document.getElementById(inputId);
        if (!inputField) return;

        try {
            const recognition = new SpeechRecognition();
            recognition.lang = 'ko-KR';
            recognition.interimResults = false;
            recognition.maxAlternatives = 1;

            if (btnElement) {
                btnElement.style.background = '#ef4444';
                btnElement.style.color = '#ffffff';
                btnElement.innerHTML = '<i class="fa-solid fa-microphone"></i> 🔴 듣는 중...';
            }

            recognition.start();

            recognition.onresult = function(event) {
                const transcript = event.results[0][0].transcript;
                if (transcript) {
                    if (inputField.value) {
                        inputField.value += ' ' + transcript;
                    } else {
                        inputField.value = transcript;
                    }
                    // 2026-12-14 [B91] 손으로 친 것처럼 알린다 — 자동 반영·일괄 수정 바뀐 칸 표시가 음성 입력을 놓쳤다
                    inputField.dispatchEvent(new Event('input', { bubbles: true }));
                    inputField.dispatchEvent(new Event('change', { bubbles: true }));
                }
            };

            const resetSpeechBtn = () => {
                if (!btnElement) return;
                btnElement.style.background = '';
                btnElement.style.color = '#6b6b6b';
                btnElement.innerHTML = '<i class="fa-solid fa-microphone"></i> 🎤 음성입력';
            };

            recognition.onspeechend = function() {
                recognition.stop();
                resetSpeechBtn();
            };

            // 말없이 끝나도(no-speech·시간 초과) 버튼이 「듣는 중...」에 멈추지 않게
            recognition.onend = resetSpeechBtn;

            // 2026-12-14 [T35] Web Speech 오류 코드(no-speech·not-allowed …)를 한글 안내로 — 영문 코드는 콘솔에만
            const SPEECH_ERR_KO = {
                'no-speech': '말소리가 들리지 않았습니다. 버튼을 누르고 바로 말씀해 주세요.',
                'aborted': '음성 입력을 멈췄습니다.',
                'audio-capture': '마이크를 찾지 못했습니다. 마이크 연결을 확인해 주세요.',
                'not-allowed': '마이크 사용이 허용되지 않았습니다. 브라우저·앱 설정에서 마이크 권한을 켜 주세요.',
                'service-not-allowed': '이 기기에서는 음성 인식을 쓸 수 없습니다. 마이크 권한·음성 입력 설정을 확인해 주세요.',
                'network': '인터넷 연결이 불안정해 음성을 인식하지 못했습니다.',
                'language-not-supported': '한국어 음성 인식을 지원하지 않는 기기입니다.',
                'bad-grammar': '음성을 인식하지 못했습니다. 다시 말씀해 주세요.'
            };
            recognition.onerror = function(event) {
                const code = event && event.error;
                console.warn('[음성 인식] 오류:', code);
                if (code === 'aborted') { resetSpeechBtn(); return; }
                window.showToast(SPEECH_ERR_KO[code] || '음성을 인식하지 못했습니다. 다시 시도해 주세요.', code === 'no-speech' ? 'info' : 'error', 4000);
                resetSpeechBtn();
            };
        } catch (e) {
            window.showToast('음성 인식 시작 실패: ' + bsaErrKo(e), 'error');
        }
    };

    const btnSpeechLocation = document.getElementById('btnSpeechLocation');
    if (btnSpeechLocation) {
        btnSpeechLocation.addEventListener('click', () => window.startSpeechRecognition('defectLocation', btnSpeechLocation));
    }

    // --- 6. Excel 상태조사표 다운로드 엔진 ---
    window.exportToExcel = function() {
        try {
            const bldg = window.state.currentBuilding;
            if (!bldg) {
                window.showToast('선택된 건축물이 없습니다.', 'warning');
                return;
            }

            // 2026-12-14 [B75] 화면 조사표와 같은 목록 — 외부 면이면 외부 전체(모든 면)를 한 표로. 예전엔 지금 면 하나만 나갔다
            const exteriorSurvey = typeof isExteriorFloorCode === 'function' && isExteriorFloorCode(window.state.currentFloor);
            const rawDefects = (typeof getSurveyTableSourceDefects === 'function') ? getSurveyTableSourceDefects() : getCurrentFloorDefects();
            if (!rawDefects || rawDefects.length === 0) {
                window.showToast('현재 층에 등록된 결함 데이터가 없습니다.', 'warning');
                return;
            }
            // 마킹 추가는 한 행, 「번호 부여」(surveyExtra)만 N-1… 별도 행
            const defects = getSurveyRowsForReport(rawDefects);

            const floorCode = window.state.currentFloor;
            // [B75] 제목·시트·파일 이름은 층 코드(1F) 대신 층 이름(지상1층), 외부는 「외부 전체」
            const floorLabelRaw = exteriorSurvey ? '외부 전체'
                : ((typeof window.getFloorLabelFromCode === 'function' && window.getFloorLabelFromCode(floorCode, bldg)) || floorCode || '');
            const floorLabel = String(stripFloorCodeSuffix(floorLabelRaw) || floorLabelRaw || floorCode || '');
            const activeColumns = getActiveSurveyColumns();

            // 화면 표와 동일한 사진 라벨(비고) 계산 — raw(합치기 전) 결함 기준
            // 사진번호 순서도 화면 표·사진첩과 같게(마킹 번호순)
            const defectPhotoLabels = {};
            let pCounter = 0;
            sortDefectsByMarkNoForPhotos(rawDefects).forEach((d) => {
                const dIdx = rawDefects.indexOf(d);
                const defectKey = d.id || `idx_${dIdx}`;
                defectPhotoLabels[defectKey] = [];
                getDefectOutputPhotos(d).forEach(() => {
                    pCounter++;
                    const pNumStr = pCounter < 10 ? `0${pCounter}` : `${pCounter}`;
                    defectPhotoLabels[defectKey].push(`사진${pNumStr}`);
                });
            });

            // 시트 이름: 엑셀 금지 문자([]:*?/\) 빼고 31자까지. 건물명·층명은 이스케이프(& < 가 있으면 파일이 깨졌다)
            const xlsSheetName = (String(floorLabel || '상태조사표').replace(/[\[\]:*?\/\\]/g, '_').slice(0, 31)) || '상태조사표';
            let tableHtml = `
                <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
                <head>
                    <meta charset="utf-8">
                    <!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet>
                    <x:Name>${escapeHtml(xlsSheetName)}</x:Name>
                    <x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
                    </x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->
                    <style>
                        td, th { border: 1px solid #cccccc; text-align: center; vertical-align: middle; padding: 6px; }
                        th { background-color: #1e293b; color: #ffffff; font-weight: bold; }
                    </style>
                </head>
                <body>
                    <h2>[스마트 건축물 안전점검] ${escapeHtml(bldg.name || '')} (${escapeHtml(floorLabel)}) 상태조사표</h2>
                    <table>
                        <thead>
                            <tr>
                                ${activeColumns.map(c => `<th>${escapeHtml(c.label)}</th>`).join('')}
                            </tr>
                        </thead>
                        <tbody>
            `;

            defects.forEach((d, dIdx) => {
                const memberIds = (d._groupMemberIds && d._groupMemberIds.length)
                    ? d._groupMemberIds
                    : [d.id || `idx_${dIdx}`];
                const labels = memberIds.flatMap((mid) => defectPhotoLabels[mid] || []);
                const pRemark = labels.length > 0 ? labels.join(' ') : '-';
                const grade3 = isGrade3Building(bldg);
                const rowFloor = d._exteriorFloorCode || floorCode;   // [B75] 외부 합친 표: 행마다 그 면(화면 조사표와 같게)
                const cellCtx = {
                    floorCode: rowFloor,
                    photoRemark: pRemark,
                    surveyReportNo: formatSurveyReportNo(d, grade3, rowFloor)
                };
                if (grade3) {
                    cellCtx.gradeNo = cellCtx.surveyReportNo;
                    cellCtx.floorDisplayLabel = getGrade3FloorDisplayLabel(rowFloor, bldg);
                } else if (exteriorSurvey && rowFloor) {
                    cellCtx.floorDisplayLabel = getGrade3FloorDisplayLabel(rowFloor, bldg);
                }
                tableHtml += `
                    <tr>
                        ${activeColumns.map(c => `<td style="${getSurveyCellColorStyle(c.key, d, cellCtx)};mso-number-format:\\@">${escapeHtml(getSurveyCellText(c.key, d, cellCtx)).replace(/\n/g, '<br>')}</td>`).join('')}
                    </tr>
                `;
            });

            tableHtml += `
                        </tbody>
                    </table>
                </body>
                </html>
            `;

            const blob = new Blob(['\ufeff' + tableHtml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            const fileSafe = (v) => String(v == null ? '' : v).replace(/[\\/:*?"<>|]/g, '_').trim();
            const filename = `${fileSafe(bldg.name) || '건물'}_${fileSafe(floorLabel) || '층'}_상태조사표.xls`;

            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            // 바로 해제하면 모바일 WebView에서 다운로드가 시작되기 전에 주소가 사라진다
            setTimeout(() => URL.revokeObjectURL(url), 4000);
        } catch (e) {
            window.showToast('엑셀 내보내기 중 오류가 발생했습니다: ' + bsaErrKo(e), 'error', 5000);
        }
    };

    const btnExportExcel = document.getElementById('btnExportExcel');
    if (btnExportExcel) {
        btnExportExcel.addEventListener('click', window.exportToExcel);
    }

    /**
     * 2026-10-20 「상태조사표 엑셀 전체층 다 탭으로 묶어서 한 파일로」.
     * 한 층 엑셀과 같은 열·글자·색으로, 층마다 시트 하나(지하 → 지상 → 옥상·옥탑 → 외부 순).
     * 안 열어 본 층도 빠지지 않게 한글 보고서처럼 모든 층을 서버에서 먼저 받는다.
     */
    function buildSurveyExcelSheetForFloor(bldg, floorCode, rawDefects, activeColumns, opts) {
        // 2026-12-13 [B29] 외부는 면(EXT_1·2…)을 한 표로 합친 행·사진번호(opts)를 그대로 쓴다 — 화면·한글 보고서와 같게
        const defects = (opts && opts.rows) || getSurveyRowsForReport(rawDefects);
        if (!defects.length) return null;
        let defectPhotoLabels = opts && opts.photoLabels;
        if (!defectPhotoLabels) {
            // 2026-12-13 [B29] 사진번호는 화면 조사표·사진첩·한글과 같게 마킹 번호순 — 예전엔 입력순이라 비고 번호가 사진첩과 어긋났다
            defectPhotoLabels = {};
            let pCounter = 0;
            sortDefectsByMarkNoForPhotos(rawDefects).forEach((d) => {
                const dIdx = rawDefects.indexOf(d);
                const defectKey = d.id || `idx_${dIdx}`;
                defectPhotoLabels[defectKey] = [];
                getDefectOutputPhotos(d).forEach(() => {
                    pCounter++;
                    defectPhotoLabels[defectKey].push(`사진${pCounter < 10 ? '0' + pCounter : pCounter}`);
                });
            });
        }
        const grade3 = isGrade3Building(bldg);
        const rows = defects.map((d, dIdx) => {
            const memberIds = (d._groupMemberIds && d._groupMemberIds.length) ? d._groupMemberIds : [d.id || `idx_${dIdx}`];
            const labels = memberIds.flatMap((mid) => defectPhotoLabels[mid] || []);
            const rowFloor = d._exteriorFloorCode || floorCode; // 외부 합친 표: 화면 조사표처럼 행마다 그 면
            const cellCtx = {
                floorCode: rowFloor,
                photoRemark: labels.length > 0 ? labels.join(' ') : '-',
                surveyReportNo: formatSurveyReportNo(d, grade3, rowFloor)
            };
            if (grade3) {
                cellCtx.gradeNo = cellCtx.surveyReportNo;
                cellCtx.floorDisplayLabel = getGrade3FloorDisplayLabel(rowFloor, bldg);
            } else if (d._exteriorFloorCode) {
                cellCtx.floorDisplayLabel = getGrade3FloorDisplayLabel(rowFloor, bldg);
            }
            return activeColumns.map((c) => ({
                text: String(getSurveyCellText(c.key, d, cellCtx) == null ? '' : getSurveyCellText(c.key, d, cellCtx)),
                style: getSurveyCellColorStyle(c.key, d, cellCtx)
            }));
        });
        return { header: activeColumns.map((c) => c.label), rows };
    }

    window.exportSurveyExcelAllFloors = async function () {
        const bldg = window.state.currentBuilding;
        const bldgId = (bldg && bldg.id) || window.state.currentBuildingId;
        if (!bldg || !bldgId) { window.showToast('선택된 건축물이 없습니다.', 'warning'); return; }
        const xl = window.BSA && window.BSA.surveyXlsx;
        if (!xl || !window.JSZip) { window.showToast('엑셀 만들기 도구를 불러오지 못했습니다. 새로고침 후 다시 해 주세요.', 'error'); return; }
        const btn = document.getElementById('btnExportExcelAll');
        if (btn) btn.disabled = true;
        if (typeof window.showLoading === 'function') window.showLoading('전체 층 상태조사표 엑셀 만드는 중…');
        try {
            if (!(await ensureBuildingFloorsFreshForReport(bldg, '전체 층 엑셀'))) return;
            let floors = [];
            if (typeof listNdtFloorCodesForBuilding === 'function') floors = listNdtFloorCodesForBuilding(bldgId) || [];
            else if (bldg.floorsList) floors = bldg.floorsList.map((f) => f.floorCode);
            if (!floors.length && window.state.currentFloor) floors = [window.state.currentFloor];
            const ordered = xl.orderFloorCodes(floors,
                (fc) => typeof isExteriorFloorCode === 'function' && isExteriorFloorCode(fc),
                (list) => (typeof window.sortFloorsLowToHigh === 'function' ? window.sortFloorsLowToHigh(list) : list));
            const getFloorLabel = (floorCode) => {
                const fromList = (bldg.floorsList || []).find((f) => f.floorCode === floorCode);
                const raw = fromList ? fromList.floorLabel
                    : (typeof window.getFloorLabelFromCode === 'function' ? window.getFloorLabelFromCode(floorCode, bldg) : floorCode);
                return stripFloorCodeSuffix(raw || floorCode).replace(/\s+(?=\d)/g, '') || floorCode;
            };
            const activeColumns = getActiveSurveyColumns();
            const used = new Set();
            const sheets = [];
            ordered.inner.forEach((fc) => {
                const key = `${bldgId}_${fc}`;
                const raw = window.state.defects[key] || (window.state.currentFloor === fc ? getCurrentFloorDefects() : []);
                if (!raw || !raw.length) return;
                const sh = buildSurveyExcelSheetForFloor(bldg, fc, raw, activeColumns);
                if (!sh) return;
                const label = getFloorLabel(fc);
                sh.name = xl.sheetName(label, used);
                sh.title = `[스마트 건축물 안전점검] ${bldg.name} (${label}) 상태조사표`;
                sheets.push(sh);
            });
            // 2026-12-13 [B29] 외부 면은 한 탭(건축물 외부)으로 합치고 사진번호도 이어 매긴다 — 예전엔 면마다 사진01부터 다시 매겼다
            if (ordered.exterior.length) {
                const getExt = (efc) => window.state.defects[`${bldgId}_${efc}`] || (window.state.currentFloor === efc ? getCurrentFloorDefects() : []);
                const extRaw = [];
                ordered.exterior.forEach((efc) => { (getExt(efc) || []).forEach((d) => { if (d) extRaw.push(d); }); });
                if (extRaw.length) {
                    const photoLabels = {};
                    buildCombinedExteriorPhotoEntries(bldgId, ordered.exterior, getExt).forEach((e) => {
                        (photoLabels[e.defectKey] = photoLabels[e.defectKey] || []).push(e.label);
                    });
                    const rows = buildCombinedExteriorSurveyDefects(bldgId, ordered.exterior);
                    const sh = buildSurveyExcelSheetForFloor(bldg, 'EXT', extRaw, activeColumns, { rows, photoLabels });
                    if (sh) {
                        const label = '건축물 외부';
                        sh.name = xl.sheetName(label, used);
                        sh.title = `[스마트 건축물 안전점검] ${bldg.name} (${label}) 상태조사표`;
                        sheets.push(sh);
                    }
                }
            }
            if (!sheets.length) { window.showToast('등록된 결함이 있는 층이 없습니다.', 'warning'); return; }
            const blob = await xl.buildXlsxBlob(sheets, window.JSZip);
            const safeName = String(bldg.name || '건물').replace(/[\\/:*?"<>|]/g, '_');
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `${safeName}_전체층_상태조사표.xlsx`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            window.showToast(`전체 ${sheets.length}개 층을 한 파일(층마다 탭)로 저장했습니다.`, 'success', 4000);
        } catch (e) {
            window.showToast('전체 층 엑셀 저장 중 오류: ' + bsaErrKo(e), 'error', 5000);
        } finally {
            if (typeof window.hideLoading === 'function') window.hideLoading();
            if (btn) btn.disabled = false;
        }
    };
    const btnExportExcelAll = document.getElementById('btnExportExcelAll');
    if (btnExportExcelAll) btnExportExcelAll.addEventListener('click', () => window.exportSurveyExcelAllFloors());

    // --- 7. 외부(엑셀) 결함표 가져오기 엔진 ---
    // 이미 엑셀로 결함조사표를 작성해오던 점검자들이 그대로 파일만 올리면 되도록,
    // 엑셀/CSV의 헤더를 자동 인식해 매칭해주고 사용자가 확인/보정할 수 있는 화면을 띄운다.
    // 엑셀에는 도면상 위치(x,y) 정보가 없으므로, 가져온 결함은 도면 좌측 상단부터 격자로
    // 임시 배치하고 사용자가 직접 도면 위 정확한 위치로 드래그하도록 안내한다.
    const IMPORT_DEFECT_FIELD_DEFS = [
        { key: 'no', label: '결함번호', aliases: ['결함번호', '번호', 'no', 'no.'] },
        { key: 'component', label: '부재명칭', aliases: ['부재명칭', '부재', '부재명'] },
        // 2026-12-13 [B30] 「구조체 여부」를 「구분」보다 먼저 — 3종 서식은 「구분」 칸이 층 이름(구분(지상1층))이라 그쪽을 잡았다
        { key: 'category', label: '구분(구조체/비구조체/마감재)', aliases: ['구조체여부', '구조체 여부', '구분', '대분류', '카테고리'], templateHeader: '구분' },
        { key: 'defectType', label: '결함종류(조사내용)', aliases: ['조사내용', '결함종류', '결함유형', '종류'] },
        // 2026-12-13 [B30] 제3종시설물 서식의 「점검내용」(부재 + 결함 + 크기 한 칸) — 부재·결함 칸이 비어 있으면 나눠 채운다
        { key: 'inspectionContent', label: '점검내용(3종: 부재+결함+크기)', aliases: ['점검내용'], noTemplate: true },
        { key: 'location', label: '위치', aliases: ['위치', '상세위치'] },
        { key: 'size', label: '결함크기(규모)', aliases: ['결함크기', '규모', '크기', '규모 및 상태'] },
        { key: 'crackWidth', label: '균열폭', aliases: ['균열폭'] },
        { key: 'crackLength', label: '균열길이', aliases: ['균열길이'] },
        // 2026-09-28 '진행'·'누수' 추가 — 한글 가져오기 머리글(HWPX_IMPORT_HEADERS)이 이 이름이라 여부가 빠지고 있었다
        { key: 'progress', label: '진행여부', aliases: ['진행여부', '진행중', '진행'] },
        { key: 'leak', label: '누수여부', aliases: ['누수여부', '누수중', '누수'] },
        { key: 'cause', label: '결함원인추정', aliases: ['결함원인추정', '결함원인', '발생원인', '원인추정', '원인'] }
    ];

    const IMPORT_NEGATIVE_FLAG_VALUES = ['-', 'x', '아니오', '아니요', 'no', 'n', '0', '없음', '',
        // 2026-09-28: '미진행'·'해당없음' 등이 켜짐으로 들어가던 것
        '×', '✕', '✗', '–', '—', '－', 'false', 'none', 'n/a', 'na', '무', '해당없음', '미해당', '비해당', '정지', '안정'];
    const IMPORT_NEGATIVE_FLAG_PATTERNS = [/^(?:미|비|무)(?:진행|누수)$/, /^(?:진행|누수)(?:없음|아님|안함|x|×)$/, /^없/];

    function guessImportColumnForField(headers, aliases) {
        const norm = (s) => (s || '').toString().trim().toLowerCase().replace(/\s+/g, '');
        for (const alias of aliases) {
            const idx = headers.findIndex(h => norm(h) === norm(alias));
            if (idx !== -1) return idx;
        }
        for (const alias of aliases) {
            const idx = headers.findIndex(h => norm(h).includes(norm(alias)));
            if (idx !== -1) return idx;
        }
        return -1;
    }

    // 엑셀 시트 이름 ↔ 건축물의 실제 층(floorCode/floorLabel) 자동 매칭
    // 주의: "1층"이 "지하 1층"·"1층외부" 라벨에 부분일치로 빨려 들어가지 않게 점수화한다.
    function parseSheetFloorStoryHint(text) {
        const raw = String(text || '').trim();
        if (!raw) return null;
        let m = raw.match(/지하\s*([0-9]{1,2})\s*층/);
        if (m) return { basement: true, num: parseInt(m[1], 10) };
        m = raw.match(/B\s*([0-9]{1,2})\s*F\b/i);
        if (m) return { basement: true, num: parseInt(m[1], 10) };
        m = raw.match(/지상\s*([0-9]{1,2})\s*층/);
        if (m) return { basement: false, num: parseInt(m[1], 10) };
        m = raw.match(/(?:^|[^A-Za-z0-9])([0-9]{1,2})\s*F\b/i);
        if (m) return { basement: false, num: parseInt(m[1], 10) };
        m = raw.match(/(?:^|[^0-9])([0-9]{1,2})\s*층/);
        if (m) return { basement: false, num: parseInt(m[1], 10) };
        return null;
    }

    function sheetNameLooksExterior(text) {
        const raw = String(text || '');
        const n = raw.toLowerCase();
        return /외부|입면|외벽|파사드|facade|elevation|exterior/.test(raw)
            || /(?:^|[^a-z0-9])ext(?:[^a-z0-9]|$)/i.test(n);
    }

    function guessFloorForSheetName(sheetName, floors) {
        const norm = (s) => (s || '').toString().trim().toLowerCase().replace(/[\s()]/g, '');
        const n = norm(sheetName);
        if (!n || !floors || !floors.length) return null;

        let match = floors.find(f => norm(f.floorLabel) === n || norm(f.floorCode) === n);
        if (match) return match.floorCode;

        // 2026-10-16 「옥탑층, 옥탑1층 이런 층들도 있다」: 옥상·옥탑·지붕 시트는 옥상·옥탑 층끼리만 맞춘다.
        // 예전엔 「옥탑1층」이 숫자 1 때문에 1F로, 없는 「12층」이 아무 층(B1F)으로 갔다.
        const roofOf = (t) => (typeof window.resolveRoofFloorFromText === 'function' ? window.resolveRoofFloorFromText(String(t || '')) : null);
        const roofIdx = (t) => (typeof window.parseRooftopIndex === 'function' ? window.parseRooftopIndex(String(t || '')) : null);
        const floorRoof = (f) => roofOf(f.floorCode) || roofOf(f.floorLabel);
        const floorRoofIdx = (f) => roofIdx(f.floorCode) || roofIdx(f.floorLabel);
        // 2026-10-16 「지붕층하고 옥상층은 다른 거」: 지붕층은 앱의 지붕층에만(옥상층·옥탑 지붕층으로 안 감)
        const deckOf = (t) => (typeof window.isStandaloneRoofDeckText === 'function' && window.isStandaloneRoofDeckText(String(t || '')));
        if (deckOf(sheetName)) {
            const deck = floors.find((f) => f && f.floorCode && (deckOf(f.floorCode) || deckOf(f.floorLabel)));
            return deck ? deck.floorCode : null;
        }
        // 「옥상지붕층이랑 옥탑지붕층도 다른거」: 옥상지붕층은 앱의 옥상지붕층에만
        const topDeckOf = (t) => (typeof window.isRoofTopDeckText === 'function' && window.isRoofTopDeckText(String(t || '')));
        if (topDeckOf(sheetName)) {
            const td = floors.find((f) => f && f.floorCode && (topDeckOf(f.floorCode) || topDeckOf(f.floorLabel)));
            return td ? td.floorCode : null;
        }
        const sheetRoof = roofOf(sheetName);
        if (sheetRoof) {
            const same = floors.filter((f) => f && f.floorCode && floorRoof(f) && floorRoof(f).code === sheetRoof.code);
            const si = sheetRoof.code === 'PH' ? roofIdx(sheetName) : null;
            const byIdx = same.find((f) => floorRoofIdx(f) === si);   // 번호까지 같음(옥탑2층 ↔ PH2)
            if (byIdx) return byIdx.floorCode;
            // 번호 없는 옥탑층 하나뿐이면 옥탑1층·PH1은 거기로. 옥탑2층 이상은 맞는 층이 없으면 직접 선택
            if (si === 1 || si == null) {
                const plain = same.find((f) => floorRoofIdx(f) == null);
                if (plain) return plain.floorCode;
            }
            return null;
        }

        const sheetStory = parseSheetFloorStoryHint(sheetName);
        const sheetExt = sheetNameLooksExterior(sheetName);
        let best = null;
        let bestScore = 0;

        floors.forEach((f) => {
            if (!f || !f.floorCode) return;
            if (floorRoof(f) || deckOf(f.floorCode) || deckOf(f.floorLabel)
                || (typeof window.isRoofTopDeckText === 'function' && (window.isRoofTopDeckText(f.floorCode) || window.isRoofTopDeckText(f.floorLabel)))) return;   // 「1층」 시트가 「옥탑1층」으로 가지 않게
            const fc = norm(f.floorCode);
            const fl = norm(f.floorLabel);
            const floorExt = (typeof isExteriorFloorCode === 'function' && isExteriorFloorCode(f.floorCode))
                || sheetNameLooksExterior(f.floorLabel)
                || sheetNameLooksExterior(f.floorCode);
            let score = 0;

            // 코드가 시트명에 포함 (단, "1"처럼 한 글자 코드는 "1층"에 오매칭되므로 제외)
            if (fc && fc.length >= 2 && n.includes(fc)) score += 55;
            if (fl && fl.length >= 2) {
                if (n.includes(fl)) score += 35;
                if (fl.includes(n)) score += 25;
            }

            const floorStory = parseSheetFloorStoryHint(`${f.floorCode} ${f.floorLabel || ''}`);
            if (sheetStory && floorStory
                && sheetStory.num === floorStory.num
                && sheetStory.basement === floorStory.basement) {
                score += floorExt ? 15 : 90;
            }

            // 시트명이 순수 층(1층/2F)인데 후보가 외부(1층외부·EXT)면 감점 — 1F 시트가 EXT 미마킹으로 새는 주원인
            if (sheetStory && !sheetExt && floorExt) score -= 60;
            if (sheetExt && floorExt) score += 45;
            if (sheetExt && !floorExt) score -= 25;
            // 내부 층 가산점은 이름·번호가 이미 맞을 때만 (없는 층 「12층」이 첫 층으로 가던 것)
            if (score > 0 && sheetStory && !sheetExt && isInteriorFloorDrawingCode(f.floorCode)) score += 20;

            if (score > bestScore) {
                bestScore = score;
                best = f;
            }
        });

        return (best && bestScore > 0) ? best.floorCode : null;
    }

    /**
     * 2026-11-11 「시트 배정을 층을 다 보여주고 엑셀에 어떤 탭을 넣을지로」 — 층 기준 배정의 처음 값.
     * 탭 이름으로 추정한 층에 그 탭을 넣는다. 같은 층으로 추정된 탭이 둘이면 앞 탭만 넣고 나머지는 미배정.
     * 반환 { byFloor: { floorCode: 탭 번호 }, unassigned: [탭 번호] }
     */
    function buildImportFloorSheetAssignment(sheets, floors) {
        const byFloor = {};
        const unassigned = [];
        (sheets || []).forEach((sh, i) => {
            const code = sh && sh.guessedFloorCode;
            const known = !!code && (floors || []).some((f) => f && f.floorCode === code);
            if (known && byFloor[code] === undefined) byFloor[code] = i;
            else unassigned.push(i);
        });
        return { byFloor, unassigned };
    }

    /** 층별 탭 선택값 → 실제로 가져올 [{ floorCode, sheetIdx }] (층 순서 그대로, 「넣지 않음」·없는 탭은 뺌) */
    function collectImportFloorSheetPairs(selections, sheetCount) {
        const pairs = [];
        (selections || []).forEach((sel) => {
            const idx = parseInt(sel && sel.value, 10);
            if (!sel || !sel.floorCode || !(idx >= 0) || idx >= sheetCount) return;
            pairs.push({ floorCode: sel.floorCode, sheetIdx: idx });
        });
        return pairs;
    }

    /** 어느 층에도 넣지 않은 탭 / 여러 층에 같이 넣은 탭을 배정 목록 아래에 알린다 */
    function updateImportFloorSheetNotice() {
        const box = document.getElementById('importDefectExcelSheetMapNotice');
        if (!box) return;
        const sheets = window._importExcelSheets || [];
        const unit = window._importFromHwpx ? '층 블록' : '탭';
        const count = {};
        document.querySelectorAll('.import-defect-floor-sheet-map').forEach((sel) => {
            if (sel.value !== '') count[sel.value] = (count[sel.value] || 0) + 1;
            const row = sel.closest('.import-floor-sheet-row');
            if (row) row.style.opacity = sel.value === '' ? '0.6' : '';
        });
        const nameOf = (i) => `${escapeHtml(sheets[i].sheetName)}(${sheets[i].rows.length}행)`;
        const unused = sheets.map((sh, i) => i).filter((i) => !count[i]);
        const dup = sheets.map((sh, i) => i).filter((i) => count[i] > 1);
        const lines = [];
        if (unused.length) lines.push(`⚠ 아직 어느 층에도 넣지 않은 ${unit}: <b>${unused.map(nameOf).join(', ')}</b> — 이대로면 가져오지 않습니다. 넣을 층에서 골라 주세요(맞는 층이 없으면 건축물 정보에서 층을 먼저 추가).`);
        if (dup.length) lines.push(`⚠ 여러 층에 같이 넣는 ${unit}: <b>${dup.map(nameOf).join(', ')}</b> — 같은 내용이 층마다 들어갑니다.`);
        box.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
        box.style.display = lines.length ? '' : 'none';
    }

    window.handleImportDefectExcelFile = function(event) {
        const file = event.target.files && event.target.files[0];
        if (!file) return;

        if (typeof XLSX === 'undefined') {
            window.showToast('엑셀 파싱 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인 후 다시 시도해주세요.', 'error', 5000);
            event.target.value = '';
            return;
        }
        if (!state.currentBuildingId) {
            window.showToast('가져올 건축물이 선택되지 않았습니다.', 'warning');
            event.target.value = '';
            return;
        }

        const reader = new FileReader();
        reader.onload = function(e) {
            try {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const floors = state.currentBuilding ? window.getBuildingAvailableFloors(state.currentBuilding) : [];

                const sheetInfos = workbook.SheetNames.map(sheetName => {
                    const sheet = workbook.Sheets[sheetName];
                    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
                    if (!rows || rows.length < 1) return null;
                    const headers = (rows[0] || []).map(h => (h || '').toString().trim());
                    const dataRows = rows.slice(1).filter(r => r.some(cell => cell !== '' && cell !== null && cell !== undefined));
                    if (dataRows.length === 0) return null;
                    return {
                        sheetName,
                        headers,
                        rows: dataRows,
                        guessedFloorCode: guessFloorForSheetName(sheetName, floors)
                    };
                }).filter(Boolean);

                if (sheetInfos.length === 0) {
                    window.showToast('엑셀 파일에서 가져올 데이터를 찾지 못했습니다. 각 시트의 첫 행은 헤더, 둘째 행부터 데이터여야 합니다.', 'warning', 5000);
                    event.target.value = '';
                    return;
                }

                window._importExcelSheets = sheetInfos;
                window._importExcelFloors = floors;
                openImportDefectExcelModal();
            } catch (err) {
                window.showToast('엑셀 파일을 읽는 중 오류가 발생했습니다: ' + bsaErrKo(err), 'error', 5000);
            } finally {
                event.target.value = '';
            }
        };
        reader.readAsArrayBuffer(file);
    };

    function updateImportDefectExcelHelpText() {
        const helpEl = document.getElementById('importDefectExcelHelpText');
        const prevRound = document.getElementById('importDefectExcelPrevRound')?.checked === true;
        if (!helpEl) return;
        if (prevRound) {
            helpEl.innerHTML = '엑셀로 가져온 결함은 <b>전차(전회차) 조사내용</b>으로 등록됩니다. 도면에는 자동 배치되지 않습니다.<br>좌측 <b>「전차 미등록」</b> 목록에서 결함을 클릭한 뒤, 도면에서 마킹 위치를 직접 지정하세요.';
        } else {
            helpEl.innerHTML = '엑셀로 가져온 결함은 <b>전차(전회차) 조사내용</b>으로 등록됩니다.<br>도면 좌측 상단에 임시 배치되므로, 좌측 목록에서 각 결함을 클릭해 정확한 위치로 <b>직접 드래그</b>해주세요.';
        }
    }

    function openImportDefectExcelModal() {
        const sheets = window._importExcelSheets || [];
        const floors = window._importExcelFloors || [];
        const refHeaders = (sheets[0] && sheets[0].headers) || [];
        const totalRows = sheets.reduce((sum, s) => sum + s.rows.length, 0);
        const fromHwpx = !!window._importFromHwpx;

        const titleEl = document.getElementById('importDefectExcelModalTitle');
        if (titleEl) {
            titleEl.innerHTML = fromHwpx
                ? '<i class="fa-solid fa-file-lines"></i> 📥 한글(HWPX) 상태조사표 가져오기'
                : '<i class="fa-solid fa-file-import"></i> 📥 외부 엑셀 결함표 가져오기';
        }

        const summaryEl = document.getElementById('importDefectExcelSummary');
        if (summaryEl) {
            summaryEl.textContent = fromHwpx
                ? `한글 문서 ${sheets.length}개 층 블록, 결함 ${totalRows}건 감지됨 (${window._importHwpxGradeLabel || '상태조사표'}).`
                : `시트 ${sheets.length}개, 데이터 ${totalRows}행 감지됨.`;
        }

        const sheetMapTitle = document.getElementById('importDefectExcelSheetMapTitle');
        if (sheetMapTitle) {
            sheetMapTitle.textContent = fromHwpx
                ? '층별 배정 — 층마다 넣을 한글 문서 층 블록을 고르세요 (이름으로 자동 추정)'
                : '층별 시트 배정 — 층마다 넣을 엑셀 탭을 고르세요 (탭 이름으로 자동 추정)';
        }

        const sheetMapBody = document.getElementById('importDefectExcelSheetMapBody');
        if (sheetMapBody) {
            if (floors.length === 0) {
                sheetMapBody.innerHTML = `<div style="font-size:0.82rem; color:var(--text-muted);">선택된 건축물의 층 정보를 찾지 못해 모든 시트를 현재 층(${state.currentFloor || ''})으로 가져옵니다.</div>`;
            } else {
                // 2026-11-11 층 기준: 건물의 모든 층을 한 줄씩 보여주고, 층마다 넣을 탭을 고른다
                const unit = fromHwpx ? '층 블록' : '탭';
                const initial = buildImportFloorSheetAssignment(sheets, floors);
                sheetMapBody.innerHTML = floors.map((f) => {
                    const picked = initial.byFloor[f.floorCode];
                    const options = ['<option value="">(넣지 않음)</option>']
                        .concat(sheets.map((sh, i) => `<option value="${i}" ${i === picked ? 'selected' : ''}>${escapeHtml(sh.sheetName)} (${sh.rows.length}행)</option>`));
                    return `
                        <div class="import-floor-sheet-row" style="display:flex; align-items:center; gap:0.6rem;">
                            <span style="flex:1; min-width:0; font-size:0.82rem; font-weight:700; color:var(--text-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(f.floorLabel || f.floorCode)}">${escapeHtml(f.floorLabel || f.floorCode)}</span>
                            <select class="form-select import-defect-floor-sheet-map" data-floor="${escapeHtml(f.floorCode)}" title="이 층에 넣을 ${unit}" style="width:260px; max-width:60%; flex-shrink:0;">${options.join('')}</select>
                        </div>
                    `;
                }).join('') + '<div id="importDefectExcelSheetMapNotice" class="import-floor-nomatch" style="display:none; color:#b45309; font-weight:600; font-size:0.78rem; line-height:1.5;"></div>';
                sheetMapBody.querySelectorAll('.import-defect-floor-sheet-map').forEach((sel) => {
                    sel.addEventListener('change', updateImportFloorSheetNotice);
                });
                updateImportFloorSheetNotice();
            }
        }

        const mappingTitle = document.getElementById('importDefectExcelMappingTitle');
        const mappingBody = document.getElementById('importDefectExcelMappingBody');
        if (mappingTitle) mappingTitle.style.display = fromHwpx ? 'none' : '';
        if (mappingBody) {
            mappingBody.style.display = fromHwpx ? 'none' : '';
            mappingBody.innerHTML = IMPORT_DEFECT_FIELD_DEFS.map(field => {
                const guessIdx = guessImportColumnForField(refHeaders, field.aliases);
                const options = ['<option value="-1">(사용 안 함)</option>']
                    .concat(refHeaders.map((h, i) => `<option value="${i}" ${i === guessIdx ? 'selected' : ''}>${h ? escapeHtml(h) : `(이름없음 컬럼 ${i + 1})`}</option>`));
                return `
                    <div style="display:flex; align-items:center; gap:0.6rem;">
                        <span style="width:190px; flex-shrink:0; font-size:0.82rem; font-weight:700; color:var(--text-secondary);">${field.label}</span>
                        <select class="form-select import-defect-field-map" data-field="${field.key}" style="flex:1;">${options.join('')}</select>
                    </div>
                `;
            }).join('');
            if (fromHwpx) {
                const HWPX_FIELD_COL = { no: 0, component: 1, category: 2, defectType: 3, location: 4, size: 5, crackWidth: 6, crackLength: 7, progress: 8, leak: 9, cause: 10 };
                mappingBody.querySelectorAll('.import-defect-field-map').forEach((sel) => {
                    const idx = HWPX_FIELD_COL[sel.dataset.field];
                    sel.value = idx !== undefined ? String(idx) : '-1'; // 한글 행에는 없는 칸(점검내용 등)은 쓰지 않음
                    sel.disabled = true;
                });
            }
        }

        const previewTable = document.getElementById('importDefectExcelPreviewTable');
        if (previewTable) {
            const previewRows = ((sheets[0] && sheets[0].rows) || []).slice(0, 5);
            previewTable.innerHTML = `
                <thead><tr>${refHeaders.map(h => `<th style="border:1px solid var(--border-color); background:var(--bg-primary); padding:0.35rem 0.5rem; text-align:left;">${h ? escapeHtml(h) : '-'}</th>`).join('')}</tr></thead>
                <tbody>${previewRows.map(r => `<tr>${refHeaders.map((h, i) => `<td style="border:1px solid var(--border-color); padding:0.35rem 0.5rem;">${escapeHtml(r[i] !== undefined ? r[i] : '')}</td>`).join('')}</tr>`).join('')}</tbody>
            `;
        }

        const modal = document.getElementById('importDefectExcelModal');
        if (modal) {
            modal.style.display = 'flex';
            modal.classList.add('open');
        }
        updateImportDefectExcelHelpText();
    }

    function closeImportDefectExcelModal() {
        const modal = document.getElementById('importDefectExcelModal');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('open');
        }
        document.querySelectorAll('.import-defect-field-map').forEach((sel) => { sel.disabled = false; });
        window._importExcelSheets = null;
        window._importExcelFloors = null;
        window._importFromHwpx = false;
        window._importHwpxGradeLabel = null;
    }

    window.handleImportDefectHwpxFile = async function (event) {
        const file = event.target.files && event.target.files[0];
        if (!file) return;
        event.target.value = '';

        if (typeof window.parseHwpxSurveyImport !== 'function') {
            window.showToast('한글 가져오기 모듈을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.', 'error', 5000);
            return;
        }
        if (!state.currentBuildingId) {
            window.showToast('가져올 건축물이 선택되지 않았습니다.', 'warning');
            return;
        }

        try {
            if (typeof window.showLoading === 'function') window.showLoading('한글(HWPX) 상태조사표 분석 중...');
            const buffer = await file.arrayBuffer();
            const parsed = await window.parseHwpxSurveyImport(buffer, {
                facilityGrade: state.currentBuilding && state.currentBuilding.facilityGrade
            });
            const floors = state.currentBuilding ? window.getBuildingAvailableFloors(state.currentBuilding) : [];
            const bldgGrade3 = isGrade3Building();
            if (parsed.grade3 !== bldgGrade3) {
                window.showToast(
                    `파일은 ${parsed.grade3 ? '3종(칠산타워)' : '1·2종(신가병원)'} 서식, 선택 건물은 ${bldgGrade3 ? '3종' : '1·2종'}입니다. 내용은 그대로 가져오되 표 컬럼은 건물 종별에 맞게 표시됩니다.`,
                    'warning',
                    7000
                );
            }
            const headers = window.HWPX_IMPORT_HEADERS || ['번호', '부재', '구분', '조사내용', '위치', '크기', '균열폭', '균열길이', '진행', '누수', '원인'];
            const sheetInfos = parsed.floors.map((f) => ({
                sheetName: f.floorLabel,
                headers,
                rows: (typeof window.hwpxDefectsToImportRows === 'function')
                    ? window.hwpxDefectsToImportRows(f.defects)
                    : [],
                guessedFloorCode: guessFloorForSheetName(f.floorLabel, floors)
            })).filter((s) => s.rows.length > 0);

            if (sheetInfos.length === 0) {
                window.showToast('한글 파일에서 가져올 결함 행을 찾지 못했습니다.', 'warning', 5000);
                return;
            }

            window._importFromHwpx = true;
            window._importHwpxGradeLabel = parsed.grade3 ? '3종 칠산타워' : '1·2종 신가병원';
            window._importExcelSheets = sheetInfos;
            window._importExcelFloors = floors;
            openImportDefectExcelModal();
        } catch (err) {
            console.error('HWPX 가져오기 실패:', err);
            window.showToast('한글 파일을 읽는 중 오류: ' + bsaErrKo(err), 'error', 6000);
        } finally {
            if (typeof window.hideLoading === 'function') window.hideLoading();
        }
    };

    // 구조체여부만 ○/-로 표기된 표는 비구조체/마감재 세부구분이 불가능해 '-'는 비구조체로 간주
    // 마감재 오타·약어(마감제/마김제/마감ㅈ 등)도 마감재로 인식
    function looksLikeFinishMaterialText(raw) {
        const t = (raw || '').toString().trim().replace(/\s+/g, '');
        if (!t) return false;
        if (/마감재|마감제|마김재|마김제|마감ㅈ|마김ㅈ|마감젯|마김젯/.test(t)) return true;
        // 마 + (감|김) + (재|제|ㅈ) 근처 — 중간 1글자 오타 허용
        if (/마.?[감김].?[재제ㅈ]/.test(t)) return true;
        return false;
    }

    function resolveImportCategory(raw) {
        const v = (raw || '').toString().trim();
        if (!v) return '구조체';
        if (v.includes('비구조체')) return '비구조체';
        if (looksLikeFinishMaterialText(v) || v.includes('마감재')) return '마감재';
        if (v.includes('구조체')) return '구조체';
        if (v === '○' || v.toLowerCase() === 'o') return '구조체';
        if (v === '-') return '비구조체';
        return '구조체';
    }

    // 구분 칸이 비었거나 구조체로만 잡혀도, 결함내용·부재명에 마감재(오타 포함)가 있으면 마감재로 승격
    function resolveImportCategoryWithContent(categoryRaw, defectTypeRaw, componentRaw) {
        const fromCol = resolveImportCategory(categoryRaw);
        if (fromCol === '마감재') return '마감재';
        if (looksLikeFinishMaterialText(defectTypeRaw) || looksLikeFinishMaterialText(componentRaw)) {
            return '마감재';
        }
        return (window.bsaPlasterNonStructCategory ? window.bsaPlasterNonStructCategory(fromCol, defectTypeRaw, { force: true }) : fromCol);
    }

    function resolveImportFlag(raw) {
        const v = (raw || '').toString().trim().toLowerCase();
        if (v === '' || IMPORT_NEGATIVE_FLAG_VALUES.includes(v)) return false;
        const compact = v.replace(/\s+/g, '');
        if (IMPORT_NEGATIVE_FLAG_VALUES.includes(compact)) return false;
        return !IMPORT_NEGATIVE_FLAG_PATTERNS.some((re) => re.test(compact));
    }

    /**
     * 2026-10-27 엑셀/한글 가져오기: 부재명칭 칸에 개구부 말(문 상부·문 측면·창 상부·창 하부·창 측면 — 띄어쓰기 무관, 개구부 주위, 개구부)이 있으면
     * 그 말을 부재명칭에서 지우고 { found, pos(창 상부 …, 종류를 알 수 있을 때), component(남은 부재명) }로 돌려준다. 없으면 found=false, component는 원문 그대로.
     * 「출입문 상부」처럼 한글에 바로 붙은 「문」은 다른 낱말의 일부라 글은 지우지 않고 종류만 알아 둔다.
     */
    function extractOpeningFromMemberName(raw) {
        const orig = String(raw == null ? '' : raw);
        const out = { found: false, pos: '', component: orig.trim() };
        if (!orig.trim()) return out;
        let work = orig;
        // 2026-11-27 성가롤로병원: 여러 위치를 한데 쓴 것(「개구부 상·하부」「개구부 상부·하부」「창 상부/하부」「창 상하부」)은
        // 글을 그대로 둔다 — 한 낱말씩 지우면 「하부 벽체 개구부 상부 벽체」·「상·하부 벽체 개구부 주위」로 깨졌다.
        // 개구부 결함으로 보고, 아는 위치는 칩(「개구부 상부, 개구부 하부」)으로. 조사내용은 부재 + 결함 내용 원문 순서(formatOpeningAwareDefectType)
        const kept = [];
        // 2026-11-10 개구부 상부·개구부 하부도 위치로 — 「개구부」만 지우면 「상부 벽체」가 남는다
        work = work.replace(/(개구부|창|문)[\s\u3000]*(?:상부|하부|측면|상(?=[\s\u3000]*[·ㆍ\/]?[\s\u3000]*하부))(?:(?:[\s\u3000]*[·ㆍ\/][\s\u3000]*(?:(?:개구부|창|문)[\s\u3000]*)?)?(?:상부|하부|측면))*/g, (m, a, off, all) => {
            const parts = [];
            let kind = a;
            m.replace(/(개구부|창|문)?[\s\u3000]*(상부|하부|측면|상)/g, (t, k, p) => {
                if (k) kind = k;
                const name = `${kind} ${p === '상' ? '상부' : p}`;
                if (parts.indexOf(name) < 0) parts.push(name);
                return t;
            });
            if (parts.length > 1) {
                out.found = true;
                const known = parts.filter((name) => OPENING_POS_NAMES.indexOf(name) >= 0);
                if (!out.pos && known.length) out.pos = known.join(', ');
                kept.push(m);
                return `\uE000${kept.length - 1}\uE001`;
            }
            const name = parts[0];
            if (OPENING_POS_NAMES.indexOf(name) < 0) return m;
            out.found = true;
            if (!out.pos) out.pos = name;
            return (a !== '개구부' && off > 0 && /[가-힣]/.test(all.charAt(off - 1))) ? m : ' ';
        });
        // 2026-11-16 시립도서관: 「기존 개구부 부위」는 부재 이름의 일부 — 「개구부」를 지우면 「기존 부위」만 남는다.
        // 개구부 결함으로는 보되 글은 그대로 둔다(조사내용에 「개구부 주위」도 안 붙음 — formatOpeningAwareDefectType)
        if (/개구부[\s\u3000]*부위/.test(work)) out.found = true;
        work = work.replace(/개구부[\s\u3000]*주위|개구부(?![\s\u3000]*부위)/g, () => { out.found = true; return ' '; });
        if (!out.found) return out;
        const JUNK = '[\\s\\u3000,;:·ㆍ\\/\\-_]';
        work = work.replace(new RegExp('[(（]' + JUNK + '*[)）]|\\[' + JUNK + '*\\]', 'g'), ' ')
            .replace(new RegExp('^' + JUNK + '+|' + JUNK + '+$', 'g'), '')
            .replace(/[\s\u3000]{2,}/g, ' ')
            .trim();
        // 앞뒤 괄호는 짝이 안 맞을 때만 뗀다(「벽체(기존 개구부 부위)」의 닫는 괄호를 지키려고)
        const opens = () => (work.match(/[(（\[]/g) || []).length;
        const closes = () => (work.match(/[)）\]]/g) || []).length;
        while (/[)）\]]$/.test(work) && closes() > opens()) work = work.slice(0, -1).replace(new RegExp(JUNK + '+$'), '');
        while (/^[(（\[]/.test(work) && opens() > closes()) work = work.slice(1).replace(new RegExp('^' + JUNK + '+'), '');
        out.component = work.replace(/\uE000(\d+)\uE001/g, (t, i) => kept[+i]).trim();
        return out;
    }

    /** 엑셀/한글 가져오기: 문상부·창하부·창측면 등 개구부 위치·내용이면 개구부 균열 체크 */
    function detectImportOpeningCrack(fields) {
        if (!fields || fields.isGood) return false;
        if (fields.openingFromMember) return true; // 부재명칭에서 개구부 말을 찾아 지운 경우
        const compact = [fields.location, fields.defectType, fields.component, fields.size]
            .map((s) => String(s || ''))
            .join(' ')
            .replace(/\s+/g, '');
        if (!compact) return false;
        if (/개구부/.test(compact)) return true;
        if (findOpeningPosInText(compact)) return true; // 창 상부·창 하부·창 측면·문 상부·문 측면
        // 문상부, 창하부, 창측면, 문측면, 창좌측 등
        if (/(?:문|창)(?:상부|하부|측면|좌측|우측|주위|틀)/.test(compact)) return true;
        if (/(?:문|창)측/.test(compact)) return true;
        return false;
    }

    // 결함 변경 직전 특정 층 키의 되돌리기 스냅샷을 저장 (pushDefectHistory는 항상 현재 층 기준이라
    // 현재 화면에 없는 다른 층으로 가져올 때를 위해 층을 직접 지정해서 저장)
    function pushDefectHistoryForKey(key) {
        if (!defectHistory[key]) defectHistory[key] = { undo: [], redo: [] };
        const h = defectHistory[key];
        h.undo.push(JSON.stringify(state.defects[key] || []));
        if (h.undo.length > 30) h.undo.shift();
        h.redo = [];
    }

    window.confirmImportDefectExcel = async function() {
        if (!state.currentBuildingId) {
            window.showToast('가져올 건축물이 선택되지 않았습니다.', 'warning');
            return;
        }
        const sheets = window._importExcelSheets || [];
        if (sheets.length === 0) return;

        // 층 정보가 아예 없는 건축물은 매칭 UI 자체가 없으므로 모든 시트를 현재 층으로 간주
        const noFloorInfo = (window._importExcelFloors || []).length === 0;
        // 2026-11-11 층 기준 배정 — 층마다 고른 탭대로 넣는다(화면 값은 누른 순간에 읽어 둔다)
        const importPairs = noFloorInfo
            ? sheets.map((sh, i) => ({ floorCode: state.currentFloor, sheetIdx: i }))
            : collectImportFloorSheetPairs(
                Array.from(document.querySelectorAll('.import-defect-floor-sheet-map')).map((sel) => ({ floorCode: sel.dataset.floor, value: sel.value })),
                sheets.length
            );

        const keysToSnap = [];
        importPairs.forEach((pair) => {
            const floorCode = pair.floorCode;
            if (!floorCode) return;
            const key = `${state.currentBuildingId}_${floorCode}`;
            if (keysToSnap.indexOf(key) < 0) keysToSnap.push(key);
        });
        if (!keysToSnap.length) {
            window.showToast('넣을 탭이 지정된 층이 없습니다. 층별 시트 배정을 확인해주세요.', 'warning', 5000);
            return;
        }
        // 화면 선택값(열 매칭·병합 옵션)은 백업을 기다리기 **전에** 읽는다 — 기다리는 사이 창이
        // 바뀌어도 사용자가 누른 순간의 값으로 가져온다(일괄 수정에서 실제로 겪은 문제와 같은 원리).
        const mapSelects = document.querySelectorAll('.import-defect-field-map');
        const colIdxByField = {};
        mapSelects.forEach(sel => {
            colIdxByField[sel.dataset.field] = parseInt(sel.value, 10);
        });
        const getCell = (row, field) => {
            const idx = colIdxByField[field];
            if (idx === undefined || idx === -1) return '';
            const cellVal = (row[idx] !== undefined && row[idx] !== null) ? row[idx].toString().trim() : '';
            // 2026-09-28 부재 명칭 정리('상부' 삭제, 큰보→보(G) 등)는 가져올 때부터 적용
            return field === 'component' ? (memberNameOut(cellVal) || '') : cellVal;
        };

        const mergeByNo = document.getElementById('importDefectExcelMergeByNo')?.checked !== false;
        const importPrevRound = document.getElementById('importDefectExcelPrevRound')?.checked === true;

        // 적용 직전에 배정된 층만 기기에 남긴다. 실패해도 가져오기는 막지 않는다.
        // 누른 순간의 건물·층 — 백업을 기다리는 사이 층을 바꿔도 가져오기가 다른 층에 들어가지 않게(2026-09-21 감사)
        const importBuildingAtClick = state.currentBuildingId;
        const importFloorAtClick = state.currentFloor;
        let excelImportSnaps = [];
        if (typeof snapshotBeforeBulkOp === 'function') {
            excelImportSnaps = await snapshotBeforeBulkOp('조사표 가져오기', keysToSnap);
        }

        let totalImported = 0;
        let totalMatched = 0;
        let totalUnregistered = 0;
        let floorsTouched = 0;
        // 가져온 칸이 비어 있어 기존 내용을 지키기만 한 횟수(부재·결함·원인 칸 단위).
        // 0이 아니면 헤더가 안 맞거나 내용 칸이 빈 시트일 수 있어 사용자에게 알린다.
        let keptExistingOnImport = 0;

        importPairs.forEach((pair) => {
            const sheetInfo = sheets[pair.sheetIdx];
            const floorCode = pair.floorCode; // 「(넣지 않음)」 층은 importPairs에 없다
            if (!sheetInfo || !floorCode) return;

            const key = `${importBuildingAtClick}_${floorCode}`;
            if (!state.defects[key]) state.defects[key] = [];
            pushDefectHistoryForKey(key);

            // 기존 결함번호 중 가장 큰 숫자를 이어서 번호 매기기 (엑셀 결함번호 칸이 비어있는 행용)
            let seq = state.defects[key].reduce((max, d) => {
                const n = getDefectSortNo(d);
                return n === Number.MAX_SAFE_INTEGER ? max : Math.max(max, n);
            }, 0);

            // 도면 크기는 현재 화면에 열려있는 층일 때만 실제 이미지 크기를 알 수 있고,
            // 그 외 층은 도면이 로드되어 있지 않으므로 기본 캔버스 크기로 배치한다
            const img = (importBuildingAtClick === state.currentBuildingId && floorCode === state.currentFloor) ? state.bgImage : null;
            const imgW = img ? (img.naturalWidth || img.width || 1200) : 1200;
            const imgH = img ? (img.naturalHeight || img.height || 700) : 700;
            const marginX = Math.max(80, imgW * 0.06);
            const marginY = Math.max(80, imgH * 0.06);
            const gridCols = 8;
            const stepX = Math.max(60, (imgW - marginX * 2) / gridCols);
            const stepY = Math.max(60, stepX * 0.7);

            let importedThisFloor = 0;
            let matchedThisFloor = 0;
            sheetInfo.rows.forEach((row, i) => {
                const noRaw = getCell(row, 'no');
                let defectTypeRaw = getCell(row, 'defectType');
                // 2026-12-13 [B30] 3종 「점검내용」: 끝의 진행中·누수中 표기는 여부로, 나머지는 부재·결함·크기로 나눈다(한글 가져오기와 같은 규칙)
                let inspSplit = null;
                let inspMarkers = null;
                const inspRaw = getCell(row, 'inspectionContent');
                if (inspRaw) {
                    inspMarkers = typeof window.hwpxExtractProgressLeakMarkers === 'function'
                        ? window.hwpxExtractProgressLeakMarkers(inspRaw) : { text: inspRaw, progress: false, leak: false };
                    if (typeof window.hwpxSplitInspectionContent === 'function') inspSplit = window.hwpxSplitInspectionContent(inspMarkers.text);
                    if (inspSplit && !defectTypeRaw) defectTypeRaw = inspSplit.defectType === '기타' ? '' : inspSplit.defectType;
                }
                // 2026-10-27 부재명칭 칸의 개구부 말(문 상부·창 하부·개구부 주위 …)은 지우고 「개구부 결함」 체크 + 개구부 종류로 옮긴다.
                // 다 지워져 비면 개구부는 벽에 나는 것이라 「벽체」(그 밖의 빈 칸은 예전처럼 「기타」)
                const componentCellRaw = getCell(row, 'component')
                    || (inspSplit && inspSplit.component !== '기타' ? (memberNameOut(inspSplit.component) || inspSplit.component) : '');
                const openingFromMember = extractOpeningFromMemberName(componentCellRaw);
                let componentCellClean = openingFromMember.found ? (openingFromMember.component || '벽체') : componentCellRaw;
                let componentRaw = componentCellClean || '기타';
                const categoryRaw = getCell(row, 'category');
                const locationRaw = getCell(row, 'location');
                const sizeRaw = getCell(row, 'size') || (inspSplit ? inspSplit.size : '');
                let causeRaw = getCell(row, 'cause');
                let crackWidthRaw = getCell(row, 'crackWidth');
                let crackLengthRaw = getCell(row, 'crackLength');
                const progressRaw = getCell(row, 'progress') || (inspMarkers && inspMarkers.progress ? '○' : '');
                const leakRaw = getCell(row, 'leak') || (inspMarkers && inspMarkers.leak ? '○' : '');

                const category = resolveImportCategoryWithContent(categoryRaw, defectTypeRaw, componentRaw);
                // 2026-10-30 회사 결함표 형식: 비구조체·마감재는 「부재 벽체 + 조사내용 타일 파손」→ 부재 「벽체 타일」 + 결함 「파손」.
                // 원인은 띄어쓰기·표기 변형을 표준 표기로(js/core/company-vocab.js). 구조체는 원인 표기만.
                const companyVocab = window.BSA && window.BSA.companyVocab;
                if (companyVocab) {
                    const cv = companyVocab.convertImportRow({ component: componentCellClean, defectType: defectTypeRaw, cause: causeRaw, category });
                    if (cv.split) {
                        componentCellClean = memberNameOut(cv.component) || cv.component;
                        componentRaw = componentCellClean || '기타';
                    }
                    defectTypeRaw = cv.defectType;
                    causeRaw = cv.cause;
                }
                const defectType = defectTypeRaw || '기타';
                const isGood = isGoodDefectType(defectType);

                // 규모칸에 "0.3/3.00.2/3.0", "0.3/2.00.3*0.3"처럼 여러 폭·길이가 붙어 있으면
                // crackMeasures 행으로 분리 ( / → 슬래시, *·x → x 조인 )
                let parsedMeasures = [];
                if (!isGood && sizeRaw) {
                    parsedMeasures = parseSizeTextToCrackMeasures(sizeRaw, { defectType });
                }
                const hasParsedPairs = parsedMeasures.some((m) => m && m.width && m.length);
                const typeHasCrack = /균열/.test(defectType);
                if (hasParsedPairs || (typeHasCrack && parsedMeasures.length && !crackWidthRaw && !crackLengthRaw)) {
                    if (!crackWidthRaw && !crackLengthRaw) {
                        crackWidthRaw = parsedMeasures.map((m) => m.width).filter(Boolean).join(' / ');
                        crackLengthRaw = parsedMeasures.map((m) => m.length).filter(Boolean).join(' / ');
                    }
                } else {
                    parsedMeasures = [];
                }

                const noRawTrimmed = (noRaw || '').trim();
                // 번호가 같은 기존 핀이 있으면 위치는 그대로 두고 내용만 채운다.
                // 외부 입면(정·배·좌·우 또는 정배/좌우)은 같은 동·같은 이름 면들 전체를 본다.
                // 본관/신관처럼 이름이 다르거나 다른 동은 섞지 않는다.
                const elevationCodes = elevationSiblingFloorCodes(importBuildingAtClick, floorCode);
                const matchPool = elevationCodes.length > 1
                    ? elevationCodes.reduce((acc, fc) => {
                        const list = state.defects[`${importBuildingAtClick}_${fc}`];
                        if (list) acc.push.apply(acc, list);
                        return acc;
                    }, [])
                    : state.defects[key];
                const existing = (mergeByNo && noRawTrimmed)
                    ? ((window.BSA && window.BSA.shared && window.BSA.shared.cadUnmarkedPlace
                        && typeof window.BSA.shared.cadUnmarkedPlace.findDefectByNormalizedNo === 'function')
                        ? window.BSA.shared.cadUnmarkedPlace.findDefectByNormalizedNo(matchPool, noRawTrimmed)
                        : (matchPool || []).find(d => (d.no || '').trim() === noRawTrimmed))
                    : null;

                if (existing) {
                    // 가져온 칸이 비었다고 기본값('기타'·'건조수축')으로 덮어쓰면 현장에서
                    // 작성한 내용이 사라진다. 값이 있을 때만 덮어쓴다.
                    // (2026-09-21 지하1층 주차장-1 NO.01~10 사고)
                    const importMerge = (window.BSA && window.BSA.syncMerge) || null;
                    const pick = (incoming, current, fallback) => (importMerge && typeof importMerge.pickImportedText === 'function'
                        ? importMerge.pickImportedText(incoming, current, fallback)
                        : (String(incoming || '').trim() || String(current || '').trim() || String(fallback || '').trim()));
                    if (importMerge && typeof importMerge.countKeptExistingOnImport === 'function') {
                        keptExistingOnImport += importMerge.countKeptExistingOnImport([
                            { incoming: componentCellClean, existing: existing.component },
                            { incoming: defectTypeRaw, existing: existing.defectType },
                            { incoming: causeRaw, existing: existing.cause }
                        ]);
                    }
                    existing.category = category;
                    existing.component = pick(componentCellClean, existing.component, '기타');
                    if (locationRaw) existing.location = locationRaw;
                    existing.defectType = pick(defectTypeRaw, existing.defectType, '기타');
                    // 합친 결과로 다시 판정한다 — 빈 가져오기 값으로 '기타'가 되어 있으면 안 된다
                    const isGoodMerged = isGoodDefectType(existing.defectType);
                    existing.cause = isGoodMerged ? '-' : pick(causeRaw, existing.cause, '');
                    existing.size = isGoodMerged ? '' : pick(sizeRaw, existing.size, '');
                    existing.crackWidth = isGoodMerged ? '' : pick(crackWidthRaw, existing.crackWidth, '');
                    existing.crackLength = isGoodMerged ? '' : pick(crackLengthRaw, existing.crackLength, '');
                    if (!isGoodMerged && parsedMeasures.length) {
                        applyParsedCrackMeasuresToDefect(existing, parsedMeasures, sizeRaw);
                    } else if (isGoodMerged) {
                        existing.crackMeasures = [];
                    }
                    existing.isProgress = isGoodMerged ? false : resolveImportFlag(progressRaw);
                    existing.isLeak = isGoodMerged ? false : resolveImportFlag(leakRaw);
                    existing.isOpeningCrack = isGoodMerged
                        ? false
                        : detectImportOpeningCrack({
                            location: locationRaw || existing.location,
                            defectType: existing.defectType,
                            component: existing.component,
                            size: existing.size,
                            isGood: isGoodMerged,
                            openingFromMember: openingFromMember.found
                        });
                    // 부재명칭에서 찾은 개구부 종류를 칩(openingPos)으로 — 가져온 부재명칭이 우선, 없으면 비어 있을 때만 결함 내용·위치 글에서
                    if (!isGoodMerged) {
                        const opPosM = openingFromMember.pos
                            || (existing.openingPos ? '' : (findOpeningPosInText(existing.defectType) || findOpeningPosInText(locationRaw)));
                        if (opPosM) existing.openingPos = opPosM;
                    }
                    // 엑셀 가져오기는 항상 전차(전회차) 조사내용으로 분류
                    existing.isCarriedOver = true;
                    // 위치 칸 '외부'만으로 외부 시트로 보내지 않음 — 시트↔층 배정(floorCode)만 본다.
                    const importToExteriorExisting = !isInteriorFloorDrawingCode(floorCode)
                        && typeof isExteriorFloorCode === 'function' && isExteriorFloorCode(floorCode);
                    existing._importFloorCode = floorCode;
                    if (importPrevRound || importToExteriorExisting) {
                        const hasMapCoords = existing.x !== undefined && existing.y !== undefined;
                        // 외부는 좌표가 있어도 「미등록」으로 두지 않음 — 이미 배치된 핀은 유지
                        if (importToExteriorExisting && hasMapCoords && !existing.mapUnregistered) {
                            /* keep placed */
                        } else {
                            existing.mapUnregistered = !hasMapCoords;
                        }
                    } else if (existing.mapUnregistered) {
                        existing.mapUnregistered = false;
                    }
                    // 가져온 내용이 동기화에서 이기도록 수정 시각을 올린다 — 병합은 시각이 같으면 서버를 따른다
                    touchDefectUpdatedAt(existing);
                    if (elevationCodes.length > 1 && typeof markFloorKeyDirty === 'function') {
                        elevationCodes.forEach((fc) => {
                            const ownerKey = `${importBuildingAtClick}_${fc}`;
                            const ownerList = state.defects[ownerKey];
                            if (ownerList && ownerList.indexOf(existing) >= 0) markFloorKeyDirty(ownerKey);
                        });
                    }
                    matchedThisFloor++;
                    return;
                }

                seq += 1;
                const seqStr = seq < 10 ? `0${seq}` : `${seq}`;
                const no = noRawTrimmed || `NO.${seqStr}`;

                const newDefect = {
                    id: generateDefectUniqueId(`${importBuildingAtClick}_${floorCode}`),
                    no,
                    category,
                    component: componentRaw,
                    // 2026-10-27 위치칸이 공란이면 상세위치도 공란(1·2종 '' · 3종 층 이름만 = 상세위치 공란). 예전엔 '2F 기둥'처럼 부재명이 상세위치로 들어갔다
                    location: locationRaw || composeDefectLocation('', floorCode),
                    defectType,
                    cause: isGood ? '-' : (causeRaw || ''), // 2026-10-30 원인을 안 적으면 빈칸(예전 「건조수축」)
                    size: isGood ? '' : sizeRaw,
                    crackWidth: isGood ? '' : crackWidthRaw,
                    crackLength: isGood ? '' : crackLengthRaw,
                    isProgress: isGood ? false : resolveImportFlag(progressRaw),
                    isLeak: isGood ? false : resolveImportFlag(leakRaw),
                    isOpeningCrack: isGood
                        ? false
                        : detectImportOpeningCrack({
                            location: locationRaw || composeDefectLocation('', floorCode),
                            defectType,
                            component: componentRaw,
                            size: sizeRaw,
                            isGood,
                            openingFromMember: openingFromMember.found
                        }),
                    // 2026-10-27 새로 가져온 개구부 결함의 위치(창 상부…)는 부재명칭·결함 내용·위치 글에서 찾아 둔다(이미 있는 결함은 건드리지 않음)
                    ...(isGood ? {} : (() => {
                        const op = openingFromMember.pos || findOpeningPosInText(defectType) || findOpeningPosInText(locationRaw) || findOpeningPosInText(componentRaw);
                        return op ? { openingPos: op } : {};
                    })()),
                    photos: [],
                    inspectorName: window.state.userName || ''
                };
                if (!isGood && parsedMeasures.length) {
                    applyParsedCrackMeasuresToDefect(newDefect, parsedMeasures, sizeRaw);
                }

                // 1F 등 내부 층 시트는 위치 '외부'여도 외부 공유 미마킹으로 넣지 않음
                const importToExterior = !isInteriorFloorDrawingCode(floorCode)
                    && typeof isExteriorFloorCode === 'function' && isExteriorFloorCode(floorCode);
                newDefect._importFloorCode = floorCode;
                // 외부(입면·평면도)는 어느 도면에서나 「전차 미등록」으로 보이게 좌표 없이 등록.
                // 배치할 때 보고 있는 외부 도면으로 옮긴다.
                if (importPrevRound || importToExterior) {
                    newDefect.isCarriedOver = true;
                    newDefect.mapUnregistered = true;
                    totalUnregistered++;
                } else {
                    const col = i % gridCols;
                    const rowIdx = Math.floor(i / gridCols);
                    const boxX = marginX + col * stepX;
                    const boxY = marginY + rowIdx * stepY;
                    newDefect.isCarriedOver = true;
                    newDefect.mapUnregistered = false;
                    newDefect.x = boxX;
                    newDefect.y = boxY;
                    newDefect.targetX = boxX - 35;
                    newDefect.targetY = boxY + 35;
                }
                state.defects[key].push(newDefect);
                importedThisFloor++;
            });

            if (importedThisFloor > 0 || matchedThisFloor > 0) {
                // 지금 보고 있지 않은 층에 넣은 것도 서버에 올라가게 — 저장은 현재 층만 dirty로 표시한다
                if (typeof markFloorKeyDirty === 'function') markFloorKeyDirty(key);
                totalImported += importedThisFloor;
                totalMatched += matchedThisFloor;
                floorsTouched++;
            }
            if (elevationSiblingFloorCodes(importBuildingAtClick, floorCode).length > 1) {
                pruneElevationUnregisteredTwins(importBuildingAtClick, floorCode);
            }
        });

        if (totalImported === 0 && totalMatched === 0) {
            window.showToast('가져온 내용이 없습니다. 층별 시트 배정과 탭 내용을 확인해주세요.', 'warning', 5000);
            return;
        }

        updateUndoRedoButtons();
        saveStateToLocalStorage();
        // 가져오기 직후 상태 — 되살리기가 "이 가져오기가 바꾼 행"만 고르는 기준
        if (typeof recordAfterBulkOp === 'function') recordAfterBulkOp(excelImportSnaps);
        renderSurveyTable();
        drawCanvas();
        if (typeof renderDefectListPanel === 'function') renderDefectListPanel();
        closeImportDefectExcelModal();

        const parts = [];
        if (totalMatched > 0) parts.push(`같은 번호 핀 ${totalMatched}건은 위치 유지하고 전차 조사내용만 업데이트`);
        if (totalUnregistered > 0) {
            parts.push(`전차 ${totalUnregistered}건은 「전차 미등록」 목록에 추가(외부는 모든 입면·평면도에서 보임, 좌측에서 클릭 후 마킹)`);
        } else if (totalImported > 0) {
            parts.push(`전차 조사내용 ${totalImported}건 신규 등록(도면 좌측 상단 임시 배치, 직접 드래그 필요)`);
        }
        window.showToast(`${floorsTouched}개 층 반영 완료 — ${parts.join(' / ')}`, 'success', 8000);
        if (keptExistingOnImport > 0) {
            // 예전에는 이 경우 '기타'·'건조수축'으로 덮어써서 작성한 내용이 사라졌다.
            window.showToast(
                `가져온 파일에 부재·결함·원인이 비어 있는 칸이 ${keptExistingOnImport}개 있어 기존 내용을 그대로 두었습니다. `
                + '파일의 열 제목이 맞는지 확인해 주세요.',
                'warning', 10000
            );
            console.warn('[가져오기] 빈 칸으로 기존 내용을 덮어쓰지 않았습니다:', keptExistingOnImport);
        }
    };

    /**
     * 가져오기 중복 실행 방지.
     * 백업을 기다리게 바뀌면서, 그 사이 「가져오기」를 한 번 더 누르면 두 번 돌 수 있었다
     * (번호가 안 맞는 행은 결함이 두 번 생김). 진행 중이면 두 번째 누름은 무시한다.
     */
    (function guardConfirmImportDefectExcel() {
        const run = window.confirmImportDefectExcel;
        if (typeof run !== 'function' || run._bsaGuarded) return;
        let inFlight = false;
        const guarded = async function (...args) {
            if (inFlight) {
                window.showToast?.('가져오기를 진행하고 있습니다. 잠시만 기다려 주세요.', 'info', 2500);
                return undefined;
            }
            inFlight = true;
            try {
                return await run.apply(this, args);
            } finally {
                inFlight = false;
            }
        };
        guarded._bsaGuarded = true;
        window.confirmImportDefectExcel = guarded;
    })();

    const btnImportDefectExcel = document.getElementById('btnImportDefectExcel');
    const inputImportDefectExcel = document.getElementById('inputImportDefectExcel');
    if (btnImportDefectExcel && inputImportDefectExcel) {
        btnImportDefectExcel.addEventListener('click', () => inputImportDefectExcel.click());
        inputImportDefectExcel.addEventListener('change', window.handleImportDefectExcelFile);
    }
    const btnImportDefectHwpx = document.getElementById('btnImportDefectHwpx');
    const inputImportDefectHwpx = document.getElementById('inputImportDefectHwpx');
    if (btnImportDefectHwpx && inputImportDefectHwpx) {
        btnImportDefectHwpx.addEventListener('click', () => inputImportDefectHwpx.click());
        inputImportDefectHwpx.addEventListener('change', window.handleImportDefectHwpxFile);
    }
    const btnCloseImportDefectExcelModal = document.getElementById('btnCloseImportDefectExcelModal');
    if (btnCloseImportDefectExcelModal) btnCloseImportDefectExcelModal.addEventListener('click', closeImportDefectExcelModal);
    const btnCancelImportDefectExcel = document.getElementById('btnCancelImportDefectExcel');
    if (btnCancelImportDefectExcel) btnCancelImportDefectExcel.addEventListener('click', closeImportDefectExcelModal);
    const btnConfirmImportDefectExcel = document.getElementById('btnConfirmImportDefectExcel');
    if (btnConfirmImportDefectExcel) btnConfirmImportDefectExcel.addEventListener('click', window.confirmImportDefectExcel);
    const importPrevRoundCheckbox = document.getElementById('importDefectExcelPrevRound');
    if (importPrevRoundCheckbox) importPrevRoundCheckbox.addEventListener('change', updateImportDefectExcelHelpText);

    // 엑셀 시트 이름으로 쓸 수 없는 문자를 제거하고 31자로 자르며, 중복되면 뒤에 번호를 붙인다
    function sanitizeSheetName(name, usedNames) {
        let clean = (name || '시트').replace(/[:\\/?*\[\]]/g, '').trim().slice(0, 31) || '시트';
        let finalName = clean;
        let suffix = 2;
        while (usedNames.has(finalName)) {
            finalName = `${clean.slice(0, 28)}(${suffix})`;
            suffix++;
        }
        usedNames.add(finalName);
        return finalName;
    }

    // 결함표 가져오기 양식(빈 엑셀 템플릿) 다운로드 — 건축물의 실제 층마다 시트를 하나씩 만들어서
    // 각 층 결함을 해당 시트에 나눠 적으면 가져오기 때 시트 이름으로 층이 자동 배정되도록 함.
    // 헤더는 IMPORT_DEFECT_FIELD_DEFS와 항상 일치하도록 그대로 재사용.
    window.downloadImportDefectExcelTemplate = function() {
        if (typeof XLSX === 'undefined') {
            window.showToast('엑셀 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인 후 다시 시도해주세요.', 'error', 5000);
            return;
        }
        const headerRow = IMPORT_DEFECT_FIELD_DEFS.filter(f => !f.noTemplate).map(f => f.templateHeader || f.aliases[0]);
        const exampleRows = [
            ['NO.01', '기둥', '구조체', '균열', '(예시) 101동 1F 기둥 C1 하부', '0.15/1.2', '0.15', '1.2', '진행중', '-', '건조수축'],
            ['NO.02', '슬래브', '구조체', '상태양호', '(예시) 101동 1F 슬래브 중앙', '', '', '', '', '', ''],
            ['NO.03', '조적벽', '비구조체', '조적벽체 균열', '(예시) 2F 조적벽', 'W=0.3mm', '', '', '-', '누수중', '부등침하']
        ];
        const colWidths = [10, 14, 14, 18, 30, 14, 10, 10, 10, 10, 18].map(w => ({ wch: w }));

        const bldg = state.currentBuilding;
        const floors = bldg ? window.getBuildingAvailableFloors(bldg) : [];
        const wb = XLSX.utils.book_new();
        const usedNames = new Set();

        if (floors.length > 0) {
            floors.forEach((f, idx) => {
                const aoa = idx === 0 ? [headerRow, ...exampleRows] : [headerRow];
                const ws = XLSX.utils.aoa_to_sheet(aoa);
                ws['!cols'] = colWidths;
                XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(f.floorLabel, usedNames));
            });
        } else {
            const ws = XLSX.utils.aoa_to_sheet([headerRow, ...exampleRows]);
            ws['!cols'] = colWidths;
            XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName('결함목록', usedNames));
        }

        const notes = [
            ['[스마트 건축물 안전점검] 결함표 가져오기 양식 작성 안내'],
            [''],
            [floors.length > 0
                ? "1. 시트가 층별로 나뉘어 있습니다. 각 시트 이름이 곧 층 이름이니, 해당 층의 결함만 그 시트에 적으세요. 쓰지 않는 층 시트는 그냥 비워두거나 삭제해도 됩니다."
                : "1. 건축물의 층 정보가 없어 시트가 하나로 되어 있습니다. '결함목록' 시트 하나에 모두 적으세요."],
            ["2. 각 시트 2~4행(예시 행, 위치 칸에 '(예시)' 표시)은 형식을 보여주기 위한 것입니다. 실제 데이터 입력 전 삭제하세요."],
            ["3. 첫 행(헤더)의 열 이름은 그대로 두는 것을 권장합니다. 이름을 바꿔도 앱에서 가져올 때 직접 매칭할 수 있지만, 그대로 두면 자동으로 인식됩니다."],
            ["4. '결함번호' 칸을 비워두면 앱에서 가져올 때 자동으로 순번(NO.01, NO.02…)을 매깁니다. 기존 번호 체계를 유지하려면 직접 입력하세요."],
            ["5. '구분' 칸은 반드시 '구조체' / '비구조체' / '마감재' 중 하나로 입력하세요. 비워두면 '구조체'로 처리됩니다."],
            ["6. '조사내용'은 결함 종류입니다 (예: 균열, 누수, 백태, 철근노출, 조적벽체 균열 등). 상태가 양호한 항목은 '상태양호'라고 입력하면 결함크기·균열폭·균열길이·결함원인추정 칸은 비워도 자동으로 무시됩니다."],
            ["7. '결함크기'는 자유 텍스트입니다. 균열의 경우 균열폭/균열길이를 별도 칸에 나눠 적거나, 결함크기 칸에 '0.15/1.2'처럼 슬래시로 합쳐 적어도 자동으로 나뉘어 인식됩니다."],
            ["8. '진행여부' / '누수여부'는 해당되면 '진행중' / '누수중'처럼 아무 문자나 입력하고, 해당 없으면 '-' 또는 빈 칸으로 두세요."],
            ["9. 작성이 끝나면 이 파일을 저장한 뒤, 이 화면의 '📥 외부 엑셀 결함표 가져오기' 버튼으로 업로드하세요. 가져오기 화면에 건물의 모든 층이 나오고, 층마다 넣을 탭(시트)이 탭 이름으로 자동 추정됩니다. 다르면 층별로 직접 바꿀 수 있습니다."],
            ["10. 엑셀에는 도면 위 위치(좌표) 정보가 없어, 가져온 결함은 각 층 도면 좌측 상단에 임시로 배치됩니다. 가져오기 후 좌측 결함 목록에서 각 항목을 도면 위 정확한 위치로 직접 드래그해주세요."]
        ];
        const ws2 = XLSX.utils.aoa_to_sheet(notes);
        ws2['!cols'] = [{ wch: 100 }];
        XLSX.utils.book_append_sheet(wb, ws2, sanitizeSheetName('작성안내', usedNames));

        const fileLabel = bldg && bldg.name ? bldg.name.replace(/[:\\/?*\[\]]/g, '') : '결함표';
        XLSX.writeFile(wb, `${fileLabel}_가져오기_양식.xlsx`);
    };

    const btnDownloadImportTemplate = document.getElementById('btnDownloadImportTemplate');
    if (btnDownloadImportTemplate) {
        btnDownloadImportTemplate.addEventListener('click', window.downloadImportDefectExcelTemplate);
    }


    // --- 단축키 도움말 (2026-12-13 U13) ---
    // 이미 되는 단축키를 PC 사용자가 한눈에 보게 상단 「?」 단추·? 키로 작은 창을 띄운다.
    const SHORTCUT_HELP_ROWS = [
        ['Ctrl + Z', '되돌리기'],
        ['Ctrl + Y  /  Ctrl + Shift + Z', '다시 실행'],
        ['D', '마킹 모드(결함위치도·비파괴 도면에 찍기)'],
        ['A', '영역 그리기 모드(결함위치도)'],
        ['N  /  G', '부동침하·부재변위: 새 측정 구역 / 기준선 그리기'],
        ['Delete  /  Backspace', '선택한 마킹 지우기(창이 열려 있으면 그 항목)'],
        ['Enter', '다각형 영역 마무리'],
        ['Esc', '모드 끄기·선택 취소·창 닫기'],
        ['마우스 휠', '도면 확대 / 축소'],
        ['가운데 버튼 끌기', '도면 이동'],
        ['Ctrl + F  /  F3', '상태조사표에서 찾기 / 다음 찾기'],
        ['?', '이 도움말 열기·닫기']
    ];
    function ensureShortcutHelpPopover() {
        let pop = document.getElementById('shortcutHelpPopover');
        if (pop) return pop;
        pop = document.createElement('div');
        pop.id = 'shortcutHelpPopover';
        pop.className = 'shortcut-help-popover';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', '단축키 도움말');
        pop.hidden = true;
        pop.innerHTML = '<div class="shortcut-help-head"><strong><i class="fa-solid fa-keyboard"></i> 단축키</strong>'
            + '<button type="button" class="shortcut-help-close" aria-label="닫기">&times;</button></div>'
            + '<table class="shortcut-help-table"><tbody>'
            + SHORTCUT_HELP_ROWS.map(([k, d]) => `<tr><td><kbd>${escapeHtml(k)}</kbd></td><td>${escapeHtml(d)}</td></tr>`).join('')
            + '</tbody></table><p class="shortcut-help-note">글자를 입력하는 칸에 있을 때는 단축키가 동작하지 않습니다.</p>';
        document.body.appendChild(pop);
        pop.querySelector('.shortcut-help-close').addEventListener('click', () => toggleShortcutHelp(false));
        return pop;
    }
    function toggleShortcutHelp(force) {
        const pop = ensureShortcutHelpPopover();
        const show = typeof force === 'boolean' ? force : pop.hidden;
        pop.hidden = !show;
        const btn = document.getElementById('btnShortcutHelp');
        if (btn) btn.setAttribute('aria-expanded', show ? 'true' : 'false');
    }
    window.toggleShortcutHelp = toggleShortcutHelp;
    const btnShortcutHelp = document.getElementById('btnShortcutHelp');
    if (btnShortcutHelp) btnShortcutHelp.addEventListener('click', (e) => { e.stopPropagation(); toggleShortcutHelp(); });
    document.addEventListener('click', (e) => {
        const pop = document.getElementById('shortcutHelpPopover');
        if (!pop || pop.hidden) return;
        if (pop.contains(e.target)) return;
        toggleShortcutHelp(false);
    });
    document.addEventListener('keydown', (e) => {
        const pop = document.getElementById('shortcutHelpPopover');
        if (e.key === 'Escape' && pop && !pop.hidden) { toggleShortcutHelp(false); return; }
        if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
        const t = e.target;
        const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
        if (typing) return;
        if (window.appDialog && typeof window.appDialog.isOpen === 'function' && window.appDialog.isOpen()) return;
        e.preventDefault();
        toggleShortcutHelp();
    });
