/**
 * 도면 편집기 (2026-11-24)
 * - 도면 점검 화면의 「도면 편집」 단추로 여는 전체 화면 편집 창.
 * - 지금 층 도면 그림 위에 벽체·문·창문·기둥·집기 샘플을 놓고, 기존 선(벽·문 등)은 지우개·영역 지우기(흰색)로 지운다.
 * - 그린 것은 모두 개체(되돌리기·이동·크기·회전 가능)로 들고 있다가 「저장」 때 도면 그림에 합쳐 그 층 도면을 바꾼다.
 * - 좌표는 마킹과 같은 기준(floorPlanRef, 보통 긴 변 4000) → 저장해도 마킹이 그 자리에 그대로 남는다.
 * - 저장은 app.js의 BSA.drawingEditorBridge.save(「파일로 교체」와 같은 길: 기기·클라우드·고해상도 티어).
 */
(function () {
    'use strict';

    /** 2026-12-13 [T26] 오류를 한글 안내로(js/core/error-ko.js — 영어 원문이 그대로 나오지 않게) */
    function errKoDE(e) {
        if (typeof window !== 'undefined' && typeof window.describeErrorKo === 'function') return window.describeErrorKo(e);
        return String((e && e.message) || e || '');
    }

    var Z_INDEX = 20000; // 앱 창(12000)보다 위, 알림(100000)·로딩(100001)·확인창보다 아래

    // ---------- 샘플(기호) ----------
    // 각 기호는 가운데가 (0,0)인 w×h 상자 안에 그린다. lw = 기본 선 굵기(도면 좌표).
    function strokeRect(ctx, x, y, w, h) { ctx.strokeRect(x, y, w, h); }
    function fillWhiteRect(ctx, x, y, w, h) { ctx.save(); ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h); ctx.restore(); }
    function line(ctx, x1, y1, x2, y2) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    // 기록용 캔버스(createRecorder)가 roundRect를 안 받아서 lineTo+arc로 직접 그린다
    function rrectPath(ctx, x, y, w, h, r) {
        var rr = Math.max(0, Math.min(r || 0, Math.abs(w) / 2, Math.abs(h) / 2));
        if (!(rr > 1e-6)) { ctx.rect(x, y, w, h); return; }
        ctx.moveTo(x + rr, y);
        ctx.lineTo(x + w - rr, y);
        ctx.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
        ctx.lineTo(x + w, y + h - rr);
        ctx.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
        ctx.lineTo(x + rr, y + h);
        ctx.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI);
        ctx.lineTo(x, y + rr);
        ctx.arc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5);
        ctx.closePath();
    }
    function strokeRoundRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        rrectPath(ctx, x, y, w, h, r);
        ctx.stroke();
    }
    function fillWhiteRoundRect(ctx, x, y, w, h, r) {
        ctx.save();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        rrectPath(ctx, x, y, w, h, r);
        ctx.fill();
        ctx.restore();
    }
    function drawDoorJambs(ctx, w, cy, jw, jh, lw) {
        ctx.lineWidth = lw * 0.75;
        fillWhiteRect(ctx, -w / 2, cy - jh / 2, jw, jh);
        strokeRect(ctx, -w / 2, cy - jh / 2, jw, jh);
        fillWhiteRect(ctx, w / 2 - jw, cy - jh / 2, jw, jh);
        strokeRect(ctx, w / 2 - jw, cy - jh / 2, jw, jh);
    }
    function drawChairPlan(ctx, cx, cy, cw, ch, rot, lw) {
        ctx.save();
        ctx.translate(cx, cy);
        if (rot) ctx.rotate(rot);
        var armW = Math.min(cw * 0.15, ch * 0.17);
        var backH = ch * 0.22;
        var seatX = -cw / 2 + armW * 0.65;
        var seatW = cw - armW * 1.3;
        var seatY = -ch / 2 + backH * 0.7;
        var seatH = ch - backH * 0.7;
        ctx.lineWidth = lw * 0.65;
        fillWhiteRoundRect(ctx, seatX, seatY, seatW, seatH, Math.min(seatW, seatH) * 0.24);
        strokeRoundRect(ctx, seatX, seatY, seatW, seatH, Math.min(seatW, seatH) * 0.24);
        var armY = -ch / 2 + backH * 0.85;
        var armH = ch * 0.56;
        fillWhiteRoundRect(ctx, -cw / 2, armY, armW, armH, armW * 0.45);
        strokeRoundRect(ctx, -cw / 2, armY, armW, armH, armW * 0.45);
        fillWhiteRoundRect(ctx, cw / 2 - armW, armY, armW, armH, armW * 0.45);
        strokeRoundRect(ctx, cw / 2 - armW, armY, armW, armH, armW * 0.45);
        fillWhiteRoundRect(ctx, -cw / 2 + armW * 0.15, -ch / 2, cw - armW * 0.3, backH, backH * 0.45);
        strokeRoundRect(ctx, -cw / 2 + armW * 0.15, -ch / 2, cw - armW * 0.3, backH, backH * 0.45);
        ctx.restore();
    }
    function hatch(ctx, x, y, w, h, gap, clipFn) {
        ctx.save();
        ctx.beginPath();
        if (clipFn) clipFn(); else ctx.rect(x, y, w, h);
        ctx.clip();
        ctx.beginPath();
        for (var t = -h; t < w; t += gap) {
            ctx.moveTo(x + t, y + h);
            ctx.lineTo(x + t + h, y);
        }
        ctx.lineWidth = ctx.lineWidth * 0.6;
        ctx.stroke();
        ctx.restore();
    }
    /** 문 아래(또는 양방향 문 가운데) 흰 띠: 기존 벽선을 문 폭만큼 지운다 */
    function doorCut(ctx, o, w, h, centerY) {
        if (!(o.cut > 0)) return;
        var cy = centerY == null ? h / 2 : centerY;
        fillWhiteRect(ctx, -w / 2, cy - o.cut / 2, w, o.cut);
    }

    /**
     * 문짝(2026-11-26): 예전엔 선 굵기 1.6배 한 줄 → 확대하면 시커먼 막대, DXF에선 폭 준 굵은 선이 됐다.
     * 이제 문짝 두께(o.leaf, 도면 좌표)만큼의 가는 테두리 상자 — 0이면 가는 한 줄. 속성 칸 「문짝 두께」로 조절.
     * dir = 1이면 x에서 오른쪽(안쪽)으로, -1이면 왼쪽으로 두께를 준다. y0, y1을 주면 그 세로 구간만 그린다.
     */
    function doorLeaf(ctx, o, x, h, lw, dir, y0, y1) {
        var t = Math.max(0, +o.leaf || 0);
        var top = y0 == null ? -h / 2 : y0;
        var bot = y1 == null ? h / 2 : y1;
        var lh = bot - top;
        ctx.lineWidth = lw * 0.7;
        if (t > 0) {
            var x0 = dir > 0 ? x : x - t;
            fillWhiteRect(ctx, x0, top, t, lh);
            strokeRect(ctx, x0, top, t, lh);
        } else {
            line(ctx, x, bot, x, top);
        }
    }

    var SYMBOLS = {
        door1: {
            label: '여닫이문', group: '문', size: [1.8, 1.8], mmSize: [900, 900], mmLeaf: 45, cut: true, leaf: 0.08, lockAspect: true,
            draw: function (ctx, o, w, h, lw) {
                doorCut(ctx, o, w, h);
                var jw = Math.min(w * 0.045, h * 0.06);
                var jh = Math.min(h * 0.12, Math.max(o.cut > 0 ? o.cut * 0.42 : h * 0.07, lw * 2));
                drawDoorJambs(ctx, w, h / 2 - jh * 0.15, jw, jh, lw);
                ctx.lineWidth = lw * 0.65;
                ctx.beginPath();
                ctx.ellipse(-w / 2, h / 2, w, h, 0, -Math.PI / 2, 0);
                ctx.stroke();
                doorLeaf(ctx, o, -w / 2, h, lw, 1);
            }
        },
        door2: {
            label: '양여닫이문', group: '문', size: [3, 1.5], mmSize: [1800, 900], mmLeaf: 45, cut: true, leaf: 0.08, lockAspect: true,
            draw: function (ctx, o, w, h, lw) {
                doorCut(ctx, o, w, h);
                var jw = Math.min(w * 0.03, h * 0.06);
                var jh = Math.min(h * 0.14, Math.max(o.cut > 0 ? o.cut * 0.42 : h * 0.08, lw * 2));
                drawDoorJambs(ctx, w, h / 2 - jh * 0.15, jw, jh, lw);
                ctx.lineWidth = lw * 0.65;
                ctx.beginPath(); ctx.ellipse(-w / 2, h / 2, w / 2, h, 0, -Math.PI / 2, 0); ctx.stroke();
                ctx.beginPath(); ctx.ellipse(w / 2, h / 2, w / 2, h, 0, Math.PI, Math.PI * 1.5); ctx.stroke();
                doorLeaf(ctx, o, -w / 2, h, lw, 1);
                doorLeaf(ctx, o, w / 2, h, lw, -1);
            }
        },
        door1Both: {
            label: '양방향 여닫이문', group: '문', size: [1.8, 3.6], mmSize: [900, 1800], mmLeaf: 45, cut: true, cutAt: 'center', leaf: 0.08, lockAspect: true,
            draw: function (ctx, o, w, h, lw) {
                doorCut(ctx, o, w, h, 0);
                var jw = Math.min(w * 0.045, h * 0.04);
                var jh = Math.min(h * 0.09, Math.max(o.cut > 0 ? o.cut * 0.42 : h * 0.04, lw * 2));
                drawDoorJambs(ctx, w, 0, jw, jh, lw);
                ctx.lineWidth = lw * 0.65;
                ctx.beginPath();
                ctx.ellipse(-w / 2, 0, w, h / 2, 0, -Math.PI / 2, Math.PI / 2);
                ctx.stroke();
                doorLeaf(ctx, o, -w / 2, h / 2, lw, 1, -h / 2, 0);
                doorLeaf(ctx, o, -w / 2, h / 2, lw, 1, 0, h / 2);
            }
        },
        door2Both: {
            label: '양방향 양여닫이문', group: '문', size: [3, 3], mmSize: [1800, 1800], mmLeaf: 45, cut: true, cutAt: 'center', leaf: 0.08, lockAspect: true,
            draw: function (ctx, o, w, h, lw) {
                doorCut(ctx, o, w, h, 0);
                var jw = Math.min(w * 0.03, h * 0.04);
                var jh = Math.min(h * 0.09, Math.max(o.cut > 0 ? o.cut * 0.42 : h * 0.04, lw * 2));
                drawDoorJambs(ctx, w, 0, jw, jh, lw);
                ctx.lineWidth = lw * 0.65;
                ctx.beginPath(); ctx.ellipse(-w / 2, 0, w / 2, h / 2, 0, -Math.PI / 2, Math.PI / 2); ctx.stroke();
                ctx.beginPath(); ctx.ellipse(w / 2, 0, w / 2, h / 2, 0, Math.PI / 2, Math.PI * 1.5); ctx.stroke();
                doorLeaf(ctx, o, -w / 2, h / 2, lw, 1, -h / 2, 0);
                doorLeaf(ctx, o, -w / 2, h / 2, lw, 1, 0, h / 2);
                doorLeaf(ctx, o, w / 2, h / 2, lw, -1, -h / 2, 0);
                doorLeaf(ctx, o, w / 2, h / 2, lw, -1, 0, h / 2);
            }
        },
        doorSlide: {
            label: '미서기문', group: '문', size: [2.4, 0.4], mmSize: [1800, 200],
            draw: function (ctx, o, w, h, lw) {
                fillWhiteRect(ctx, -w / 2, -h / 2, w, h);
                var jw = Math.min(w * 0.04, h * 0.45);
                var innerW = Math.max(w * 0.5, w - jw * 2);
                var pw = innerW * 0.54;
                var ph = h * 0.36;
                ctx.lineWidth = lw * 0.45;
                line(ctx, -w / 2, -h * 0.26, w / 2, -h * 0.26);
                line(ctx, -w / 2, h * 0.26, w / 2, h * 0.26);
                ctx.lineWidth = lw * 0.85;
                fillWhiteRect(ctx, -w / 2 + jw, -ph, pw, ph);
                strokeRect(ctx, -w / 2 + jw, -ph, pw, ph);
                fillWhiteRect(ctx, w / 2 - jw - pw, 0, pw, ph);
                strokeRect(ctx, w / 2 - jw - pw, 0, pw, ph);
                ctx.lineWidth = lw * 0.9;
                fillWhiteRect(ctx, -w / 2, -h / 2, jw, h); strokeRect(ctx, -w / 2, -h / 2, jw, h);
                fillWhiteRect(ctx, w / 2 - jw, -h / 2, jw, h); strokeRect(ctx, w / 2 - jw, -h / 2, jw, h);
            }
        },
        window: {
            label: '창문', group: '창', size: [3, 0.4], mmSize: [1800, 200],
            draw: function (ctx, o, w, h, lw) {
                fillWhiteRect(ctx, -w / 2, -h / 2, w, h);
                var jw = Math.min(w * 0.035, h * 0.45);
                ctx.lineWidth = lw * 0.9;
                strokeRect(ctx, -w / 2, -h / 2, w, h);
                ctx.lineWidth = lw * 0.65;
                line(ctx, -w / 2 + jw, -h / 2, -w / 2 + jw, h / 2);
                line(ctx, w / 2 - jw, -h / 2, w / 2 - jw, h / 2);
                line(ctx, -w / 2 + jw, -h * 0.14, w / 2 - jw, -h * 0.14);
                line(ctx, -w / 2 + jw, h * 0.14, w / 2 - jw, h * 0.14);
            }
        },
        windowSlide: {
            label: '미서기창', group: '창', size: [3, 0.4], mmSize: [1800, 200],
            draw: function (ctx, o, w, h, lw) {
                fillWhiteRect(ctx, -w / 2, -h / 2, w, h);
                var jw = Math.min(w * 0.035, h * 0.45);
                var pw = Math.max(w * 0.4, (w - jw * 2) * 0.54);
                ctx.lineWidth = lw * 0.9;
                strokeRect(ctx, -w / 2, -h / 2, w, h);
                ctx.lineWidth = lw * 0.65;
                line(ctx, -w / 2 + jw, -h / 2, -w / 2 + jw, h / 2);
                line(ctx, w / 2 - jw, -h / 2, w / 2 - jw, h / 2);
                strokeRect(ctx, -w / 2 + jw, -h * 0.28, pw, h * 0.28);
                strokeRect(ctx, w / 2 - jw - pw, 0, pw, h * 0.28);
            }
        },
        colSq: {
            label: '각기둥', group: '기둥', size: [1.2, 1.2], mmSize: [600, 600],
            draw: function (ctx, o, w, h, lw) {
                fillWhiteRect(ctx, -w / 2, -h / 2, w, h);
                ctx.lineWidth = lw;
                hatch(ctx, -w / 2, -h / 2, w, h, Math.max(w, h) / 6);
                strokeRect(ctx, -w / 2, -h / 2, w, h);
            }
        },
        colSqSolid: {
            label: '각기둥(채움)', group: '기둥', size: [1.2, 1.2], mmSize: [600, 600],
            draw: function (ctx, o, w, h, lw) {
                ctx.save(); ctx.fillStyle = '#111'; ctx.fillRect(-w / 2, -h / 2, w, h); ctx.restore();
            }
        },
        colRound: {
            label: '원기둥', group: '기둥', size: [1.2, 1.2], mmSize: [600, 600],
            draw: function (ctx, o, w, h, lw) {
                var clip = function () { ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); };
                ctx.save(); ctx.fillStyle = '#fff'; ctx.beginPath(); clip(); ctx.fill(); ctx.restore();
                ctx.lineWidth = lw;
                hatch(ctx, -w / 2, -h / 2, w, h, Math.max(w, h) / 6, clip);
                ctx.beginPath(); clip(); ctx.stroke();
            }
        },
        stairs: {
            label: '계단', group: '집기', size: [6, 2.4], mmSize: [3600, 1200],
            draw: function (ctx, o, w, h, lw) {
                fillWhiteRect(ctx, -w / 2, -h / 2, w, h);
                var sh = h * 0.08;
                ctx.lineWidth = lw * 0.9;
                strokeRect(ctx, -w / 2, -h / 2, w, h);
                // 계단 측판(양쪽 얇은 난간띠)
                ctx.lineWidth = lw * 0.55;
                line(ctx, -w / 2, -h / 2 + sh, w / 2, -h / 2 + sh);
                line(ctx, -w / 2, h / 2 - sh, w / 2, h / 2 - sh);
                // 디딤판 눈금
                var n = Math.max(5, Math.min(20, Math.round((w / h) * 3.2)));
                for (var i = 1; i < n; i++) {
                    var tx = -w / 2 + (w * i) / n;
                    line(ctx, tx, -h / 2 + sh, tx, h / 2 - sh);
                }
                // 진행선: 시작 원 + 가운데 절단 지그재그 + 화살촉
                ctx.lineWidth = lw * 0.85;
                var x0 = -w / 2 + w / (n * 2), x1 = w / 2 - w / (n * 2);
                var bz = Math.min(w * 0.035, h * 0.14);
                ctx.beginPath();
                ctx.moveTo(x0, 0);
                ctx.lineTo(-bz, 0);
                ctx.lineTo(-bz * 0.35, -bz * 0.9);
                ctx.lineTo(bz * 0.35, bz * 0.9);
                ctx.lineTo(bz, 0);
                ctx.lineTo(x1, 0);
                ctx.stroke();
                ctx.save(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x0, 0, Math.min(w, h) * 0.045, 0, Math.PI * 2); ctx.fill(); ctx.restore();
                ctx.beginPath(); ctx.arc(x0, 0, Math.min(w, h) * 0.045, 0, Math.PI * 2); ctx.stroke();
                var ah = Math.min(h * 0.16, w * 0.065);
                line(ctx, x1, 0, x1 - ah, -ah * 0.72);
                line(ctx, x1, 0, x1 - ah, ah * 0.72);
            }
        },
        ev: {
            label: '승강기', group: '집기', size: [2.6, 2.6], mmSize: [2000, 2000],
            draw: function (ctx, o, w, h, lw) {
                fillWhiteRect(ctx, -w / 2, -h / 2, w, h);
                ctx.lineWidth = lw;
                strokeRect(ctx, -w / 2, -h / 2, w, h);
                // 내부 카(cab) + 좌측 균형추 + 하단 양개 슬라이딩 도어
                var cwW = w * 0.055;
                var cabX = -w / 2 + w * 0.16;
                var cabY = -h / 2 + h * 0.11;
                var cabW = w * 0.72;
                var cabH = h * 0.71;
                ctx.lineWidth = lw * 0.65;
                strokeRect(ctx, -w / 2 + w * 0.045, -h * 0.25, cwW, h * 0.5);
                ctx.lineWidth = lw * 0.85;
                strokeRect(ctx, cabX, cabY, cabW, cabH);
                // 카 안쪽 가는 대각선(X)
                ctx.lineWidth = lw * 0.45;
                line(ctx, cabX, cabY, cabX + cabW, cabY + cabH);
                line(ctx, cabX + cabW, cabY, cabX, cabY + cabH);
                // 하단 중앙 양개 문짝 표시
                var doorY = h / 2 - h * 0.095;
                var doorW = cabW * 0.36;
                var doorX = cabX + cabW / 2;
                ctx.lineWidth = lw * 0.7;
                fillWhiteRect(ctx, doorX - doorW, doorY - h * 0.025, doorW, h * 0.05);
                strokeRect(ctx, doorX - doorW, doorY - h * 0.025, doorW, h * 0.05);
                fillWhiteRect(ctx, doorX, doorY + h * 0.015, doorW, h * 0.05);
                strokeRect(ctx, doorX, doorY + h * 0.015, doorW, h * 0.05);
            }
        },
        desk: {
            label: '책상', group: '집기', size: [2.4, 1.2], mmSize: [1400, 700],
            draw: function (ctx, o, w, h, lw) {
                var r = Math.min(w, h) * 0.08;
                fillWhiteRoundRect(ctx, -w / 2, -h / 2, w, h, r);
                ctx.lineWidth = lw * 0.85;
                strokeRoundRect(ctx, -w / 2, -h / 2, w, h, r);
                // 우측 서랍장 경계선 + 상단 모니터·키보드·마우스
                ctx.lineWidth = lw * 0.55;
                line(ctx, w / 2 - w * 0.26, -h / 2, w / 2 - w * 0.26, h / 2);
                var mw = Math.min(w * 0.36, h * 0.72), mh = h * 0.07;
                var mcx = -w * 0.08;
                strokeRect(ctx, mcx - mw / 2, -h / 2 + h * 0.14, mw, mh);
                line(ctx, mcx - mw * 0.12, -h / 2 + h * 0.21, mcx - mw * 0.12, -h / 2 + h * 0.28);
                line(ctx, mcx + mw * 0.12, -h / 2 + h * 0.21, mcx + mw * 0.12, -h / 2 + h * 0.28);
                strokeRoundRect(ctx, mcx - mw * 0.42, h * 0.06, mw * 0.72, h * 0.2, Math.min(w, h) * 0.04);
                ctx.beginPath();
                ctx.ellipse(mcx + mw * 0.42, h * 0.16, Math.min(w, h) * 0.06, Math.min(w, h) * 0.09, 0, 0, Math.PI * 2);
                ctx.stroke();
            }
        },
        chair: {
            label: '의자', group: '집기', size: [0.9, 0.9], mmSize: [550, 550],
            draw: function (ctx, o, w, h, lw) {
                drawChairPlan(ctx, 0, 0, w, h, 0, lw);
            }
        },
        table: {
            label: '회의탁자', group: '집기', size: [5, 3], mmSize: [2400, 1200],
            draw: function (ctx, o, w, h, lw) {
                var sideChairs = w >= h * 1.1;
                var tw = sideChairs ? w * 0.66 : w * 0.92;
                var th = h * 0.50;
                var cw = Math.min(h * 0.21, tw * 0.22);
                var ch = h * 0.20;
                var n = Math.max(2, Math.min(6, Math.floor(tw / (cw * 1.38))));
                for (var i = 0; i < n; i++) {
                    var cx = -tw / 2 + (tw * (i + 0.5)) / n;
                    drawChairPlan(ctx, cx, -th / 2 - ch * 0.62, cw, ch, 0, lw);
                    drawChairPlan(ctx, cx, th / 2 + ch * 0.62, cw, ch, Math.PI, lw);
                }
                if (sideChairs) {
                    var sx = tw / 2 + ch * 0.62;
                    drawChairPlan(ctx, -sx, 0, cw, ch, -Math.PI / 2, lw);
                    drawChairPlan(ctx, sx, 0, cw, ch, Math.PI / 2, lw);
                }
                var tr = Math.min(tw, th) * 0.14;
                fillWhiteRoundRect(ctx, -tw / 2, -th / 2, tw, th, tr);
                ctx.lineWidth = lw * 0.9;
                strokeRoundRect(ctx, -tw / 2, -th / 2, tw, th, tr);
                var ins = Math.min(tw, th) * 0.07;
                ctx.lineWidth = lw * 0.45;
                strokeRoundRect(ctx, -tw / 2 + ins, -th / 2 + ins, tw - ins * 2, th - ins * 2, Math.max(0, tr - ins * 0.5));
            }
        },
        bed: {
            label: '침대', group: '집기', size: [2.8, 3.6], mmSize: [1500, 2000],
            draw: function (ctx, o, w, h, lw) {
                var hh = h * 0.075;
                var br = Math.min(w, h) * 0.05;
                fillWhiteRoundRect(ctx, -w / 2, -h / 2, w, h, br);
                ctx.lineWidth = lw * 0.85;
                strokeRoundRect(ctx, -w / 2, -h / 2, w, h, br);
                // 헤드보드 + 두 개 베개 + 접힌 이불선
                ctx.lineWidth = lw * 0.65;
                line(ctx, -w / 2, -h / 2 + hh, w / 2, -h / 2 + hh);
                var py = -h / 2 + hh + h * 0.04;
                var ph = h * 0.15;
                var pw = w * 0.40;
                var pr = Math.min(pw, ph) * 0.25;
                fillWhiteRoundRect(ctx, -w * 0.44, py, pw, ph, pr);
                strokeRoundRect(ctx, -w * 0.44, py, pw, ph, pr);
                fillWhiteRoundRect(ctx, w * 0.04, py, pw, ph, pr);
                strokeRoundRect(ctx, w * 0.04, py, pw, ph, pr);
                // 이불 접힘선과 접힌 깃 삼각형
                var fy = -h / 2 + hh + h * 0.26;
                line(ctx, -w / 2, fy, w / 2, fy);
                ctx.beginPath();
                ctx.moveTo(-w / 2 + w * 0.34, fy);
                ctx.lineTo(-w / 2, fy + h * 0.13);
                ctx.lineTo(-w / 2 + w * 0.34, fy + h * 0.13);
                ctx.closePath();
                ctx.stroke();
            }
        },
        toilet: {
            label: '변기', group: '집기', size: [0.9, 1.4], mmSize: [450, 700],
            draw: function (ctx, o, w, h, lw) {
                ctx.lineWidth = lw * 0.75;
                var tr = Math.min(w, h) * 0.09;
                fillWhiteRoundRect(ctx, -w * 0.46, -h / 2, w * 0.92, h * 0.26, tr);
                strokeRoundRect(ctx, -w * 0.46, -h / 2, w * 0.92, h * 0.26, tr);
                // 목 연결부
                fillWhiteRect(ctx, -w * 0.24, -h / 2 + h * 0.26, w * 0.48, h * 0.08);
                line(ctx, -w * 0.24, -h / 2 + h * 0.26, -w * 0.24, -h / 2 + h * 0.34);
                line(ctx, w * 0.24, -h / 2 + h * 0.26, w * 0.24, -h / 2 + h * 0.34);
                // 물내림 버튼
                ctx.lineWidth = lw * 0.55;
                ctx.beginPath(); ctx.arc(0, -h / 2 + h * 0.13, Math.min(w, h) * 0.055, 0, Math.PI * 2); ctx.stroke();
                // 타원형 시트 + 안쪽 변기 림
                ctx.save(); ctx.fillStyle = '#fff';
                ctx.beginPath(); ctx.ellipse(0, h * 0.14, w * 0.43, h * 0.36, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
                ctx.lineWidth = lw * 0.8;
                ctx.beginPath(); ctx.ellipse(0, h * 0.14, w * 0.43, h * 0.36, 0, 0, Math.PI * 2); ctx.stroke();
                ctx.lineWidth = lw * 0.55;
                ctx.beginPath(); ctx.ellipse(0, h * 0.17, w * 0.28, h * 0.24, 0, 0, Math.PI * 2); ctx.stroke();
                ctx.beginPath(); ctx.ellipse(0, h * 0.21, w * 0.10, h * 0.075, 0, 0, Math.PI * 2); ctx.stroke();
            }
        },
        sink: {
            label: '세면대', group: '집기', size: [1.3, 1], mmSize: [650, 500],
            draw: function (ctx, o, w, h, lw) {
                var cr = Math.min(w, h) * 0.08;
                fillWhiteRoundRect(ctx, -w / 2, -h / 2, w, h, cr);
                ctx.lineWidth = lw * 0.8;
                strokeRoundRect(ctx, -w / 2, -h / 2, w, h, cr);
                // 뒷선반 경계 + 볼 테두리 + 안쪽 볼 + 배수구 + 수전
                ctx.lineWidth = lw * 0.55;
                line(ctx, -w / 2, -h / 2 + h * 0.18, w / 2, -h / 2 + h * 0.18);
                var bw = w * 0.78, bh = h * 0.64;
                strokeRoundRect(ctx, -bw / 2, -h / 2 + h * 0.26, bw, bh, Math.min(bw, bh) * 0.38);
                ctx.beginPath(); ctx.ellipse(0, h * 0.09, bw * 0.41, bh * 0.37, 0, 0, Math.PI * 2); ctx.stroke();
                var mr = Math.min(w, h) * 0.045;
                ctx.beginPath(); ctx.arc(0, h * 0.13, mr, 0, Math.PI * 2); ctx.stroke();
                fillWhiteRect(ctx, -w * 0.035, -h / 2 + h * 0.08, w * 0.07, h * 0.25);
                strokeRect(ctx, -w * 0.035, -h / 2 + h * 0.08, w * 0.07, h * 0.25);
                ctx.beginPath(); ctx.arc(-w * 0.12, -h / 2 + h * 0.10, mr * 0.8, 0, Math.PI * 2); ctx.stroke();
                ctx.beginPath(); ctx.arc(w * 0.12, -h / 2 + h * 0.10, mr * 0.8, 0, Math.PI * 2); ctx.stroke();
            }
        },
        sofa: {
            label: '소파', group: '집기', size: [4, 1.8], mmSize: [2100, 900],
            draw: function (ctx, o, w, h, lw) {
                var r = Math.min(w, h) * 0.11;
                var aw = Math.min(w * 0.12, h * 0.30);
                var bh = h * 0.28;
                fillWhiteRoundRect(ctx, -w / 2, -h / 2, w, h, r);
                ctx.lineWidth = lw * 0.85;
                strokeRoundRect(ctx, -w / 2, -h / 2, w, h, r);
                // 양 팔걸이 + 3분할 등받이·방석 쿠션
                ctx.lineWidth = lw * 0.6;
                var cw = w - aw * 2;
                var sy = -h / 2 + bh;
                var sh = h - bh;
                var cr = Math.min(cw / 3, sh) * 0.2;
                for (var i = 0; i < 3; i++) {
                    var cx = -cw / 2 + (cw * i) / 3;
                    strokeRoundRect(ctx, cx, -h / 2, cw / 3, bh, Math.min(cw / 3, bh) * 0.28);
                    strokeRoundRect(ctx, cx, sy, cw / 3, sh, cr);
                }
                fillWhiteRoundRect(ctx, -w / 2, -h / 2 + h * 0.06, aw, h - h * 0.12, aw * 0.45);
                strokeRoundRect(ctx, -w / 2, -h / 2 + h * 0.06, aw, h - h * 0.12, aw * 0.45);
                fillWhiteRoundRect(ctx, w / 2 - aw, -h / 2 + h * 0.06, aw, h - h * 0.12, aw * 0.45);
                strokeRoundRect(ctx, w / 2 - aw, -h / 2 + h * 0.06, aw, h - h * 0.12, aw * 0.45);
            }
        },
        cabinet: {
            label: '수납장', group: '집기', size: [2.4, 0.9], mmSize: [1800, 600],
            draw: function (ctx, o, w, h, lw) {
                fillWhiteRect(ctx, -w / 2, -h / 2, w, h);
                ctx.lineWidth = lw * 0.85;
                strokeRect(ctx, -w / 2, -h / 2, w, h);
                // 앞문 띠(여닫이 3짝 또는 2짝 분할) + 옷걸이 봉과 걸이선
                var dw = h * 0.16;
                ctx.lineWidth = lw * 0.6;
                line(ctx, -w / 2, h / 2 - dw, w / 2, h / 2 - dw);
                var doors = w >= h * 2.2 ? 3 : 2;
                for (var d = 1; d < doors; d++) {
                    var dx = -w / 2 + (w * d) / doors;
                    line(ctx, dx, h / 2 - dw, dx, h / 2);
                }
                var ry = -h * 0.08;
                line(ctx, -w * 0.44, ry, w * 0.44, ry);
                var hc = Math.max(4, Math.min(9, Math.round(w / (h * 0.35))));
                ctx.lineWidth = lw * 0.45;
                for (var hi = 0; hi < hc; hi++) {
                    var hx = -w * 0.38 + (w * 0.76 * hi) / Math.max(1, hc - 1);
                    var tilt = (hi % 2 === 0 ? 1 : -1) * w * 0.025;
                    line(ctx, hx - tilt, ry - h * 0.2, hx + tilt, ry + h * 0.2);
                }
            }
        },
        sink2: {
            label: '싱크대', group: '집기', size: [3.6, 1.0], mmSize: [2400, 650],
            draw: function (ctx, o, w, h, lw) {
                fillWhiteRect(ctx, -w / 2, -h / 2, w, h);
                ctx.lineWidth = lw * 0.85;
                strokeRect(ctx, -w / 2, -h / 2, w, h);
                // 뒷턱선 + 좌측 물빠짐 홈 + 중앙 개수대 + 우측 3구 가스/인덕션
                ctx.lineWidth = lw * 0.5;
                line(ctx, -w / 2, -h / 2 + h * 0.12, w / 2, -h / 2 + h * 0.12);
                for (var g = 0; g < 4; g++) {
                    var gx = -w * 0.43 + w * 0.036 * g;
                    line(ctx, gx, -h * 0.24, gx, h * 0.30);
                }
                var bx = -w * 0.22, by = -h * 0.30, bw = Math.min(w * 0.34, h * 1.25), bh = h * 0.66;
                var br = Math.min(bw, bh) * 0.18;
                strokeRoundRect(ctx, bx, by, bw, bh, br);
                strokeRoundRect(ctx, bx + bw * 0.08, by + bh * 0.09, bw * 0.84, bh * 0.82, br * 0.7);
                var bCx = bx + bw * 0.5, bCy = by + bh * 0.52;
                ctx.beginPath(); ctx.arc(bCx, bCy, Math.min(bw, bh) * 0.08, 0, Math.PI * 2); ctx.stroke();
                fillWhiteRect(ctx, bCx - bw * 0.04, -h / 2 + h * 0.06, bw * 0.08, h * 0.24);
                strokeRect(ctx, bCx - bw * 0.04, -h / 2 + h * 0.06, bw * 0.08, h * 0.24);
                // 우측 3구 쿡탑
                var cx0 = w * 0.18, cy0 = -h * 0.31, cw0 = Math.min(w * 0.28, h * 1.15), ch0 = h * 0.68;
                strokeRoundRect(ctx, cx0, cy0, cw0, ch0, Math.min(cw0, ch0) * 0.14);
                var rL = Math.min(cw0, ch0) * 0.21;
                var rS = rL * 0.72;
                ctx.beginPath(); ctx.arc(cx0 + cw0 * 0.30, cy0 + ch0 * 0.34, rL, 0, Math.PI * 2); ctx.stroke();
                ctx.beginPath(); ctx.arc(cx0 + cw0 * 0.30, cy0 + ch0 * 0.34, rL * 0.45, 0, Math.PI * 2); ctx.stroke();
                ctx.beginPath(); ctx.arc(cx0 + cw0 * 0.70, cy0 + ch0 * 0.30, rS, 0, Math.PI * 2); ctx.stroke();
                ctx.beginPath(); ctx.arc(cx0 + cw0 * 0.66, cy0 + ch0 * 0.72, rS * 1.1, 0, Math.PI * 2); ctx.stroke();
            }
        },
        wipe: {
            label: '영역 지우기', group: '_', size: [2, 2], noIcon: true,
            draw: function (ctx, o, w, h) { fillWhiteRect(ctx, -w / 2, -h / 2, w, h); }
        }
    };
    var GROUP_ORDER = ['문', '창', '기둥', '집기'];

    // ---------- 상태 ----------
    var S = null; // 열려 있는 동안만 값이 있다
    var _lastSize = {}; // 기호 종류별 마지막 크기(px 모드)
    var _lastLeaf = {}; // 문 종류별 마지막 문짝 두께(px 모드)
    var _lastSizeMm = {}; // 기호 종류별 마지막 실거리 크기(mm 모드)
    var _lastLeafMm = {}; // 문 종류별 마지막 실거리 문짝 두께(mm 모드)

    function vecApi() { return window.BSA && window.BSA.drawingEditVector; }

    // 실제 도면 거리(mm) 기준 축척 — 거리 재기(app/11-cad-import.js)와 같은 키/단위(INSUNITS) 사용
    var MEASURE_CALIB_PREFIX = 'bsaMeasureCalib:';
    var INSUNITS_MM = { 0: 1, 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 14: 100 };
    function calibFloorKey(info) { return (info && info.buildingId ? info.buildingId : '') + '_' + (info && info.floorCode ? info.floorCode : ''); }
    function loadCalibMmPerPx(info) {
        try {
            var v = Number(localStorage.getItem(MEASURE_CALIB_PREFIX + calibFloorKey(info)));
            return (v > 0 && isFinite(v)) ? v : null;
        } catch (_e) { return null; }
    }
    function saveCalibMmPerPx(info, mmPerPxVal) {
        try {
            var k = MEASURE_CALIB_PREFIX + calibFloorKey(info);
            if (mmPerPxVal > 0 && isFinite(mmPerPxVal)) localStorage.setItem(k, String(mmPerPxVal));
            else localStorage.removeItem(k);
        } catch (_e) { /* ignore */ }
    }
    function computeDxfMmPerPx(dxf, refW, refH) {
        if (!dxf || !dxf.meta || !(refW > 0) || !(refH > 0)) return null;
        var meta = dxf.meta;
        var s = Number(meta.s);
        var pw = Number(meta.pageW) || (dxf.model && dxf.model.pageW);
        var ph = Number(meta.pageH) || (dxf.model && dxf.model.pageH);
        if (!(s > 0) || !(pw > 0) || !(ph > 0)) return null;
        var unitPerPx = ((pw / refW + ph / refH) / 2) / s;
        var f = INSUNITS_MM[Number(meta.unit) | 0] || 1;
        var mm = unitPerPx * f;
        return (mm > 0 && isFinite(mm)) ? mm : null;
    }
    function mmPerPx() {
        if (!S) return null;
        if (S.calibMmPerPx > 0) return S.calibMmPerPx;
        if (S.dxfMmPerPx > 0) return S.dxfMmPerPx;
        return null;
    }
    function distUnit() { return mmPerPx() ? 'mm' : 'px'; }
    function toDisplayDist(docVal) { var k = mmPerPx(); return k ? docVal * k : docVal; }
    function fromDisplayDist(dispVal) { var k = mmPerPx(); return k ? dispVal / k : dispVal; }
    function fmtDist(docVal) {
        var v = toDisplayDist(docVal);
        if (mmPerPx()) return Math.abs(v) >= 100 ? Math.round(v) : fmt(v);
        return fmt(v);
    }
    function fmtDistWithUnit(docVal) { return fmtDist(docVal) + distUnit(); }

    function newState(info, img) {
        var long = Math.max(info.refW, info.refH);
        var calib = loadCalibMmPerPx(info);
        var dxfScale = computeDxfMmPerPx(info.dxf, info.refW, info.refH);
        var activeScale = calib || dxfScale || null;
        var initWallTh = activeScale
            ? Math.max(2, Math.min(long * 0.05, 200 / activeScale))
            : Math.max(6, long / 250);
        return {
            info: info,
            img: img,
            unit: long / 100,
            // 선 굵기 단위: 긴 변 4000 기준 1px. 예전 기본(2px)은 원래 도면 선보다 굵어 보였다(2026-11-24)
            lwUnit: long / 4000,
            lw: Math.max(0.5, long / 4000),
            calibMmPerPx: calib,
            dxfMmPerPx: dxfScale,
            scaleOp: null,
            objs: [],
            guides: loadGuides(info), // 가이드선(무한 보조선) [{x1,y1,x2,y2}] — 붙이기 전용, 저장 도면에는 안 나감
            gsel: -1, // 고른 가이드선 번호
            undo: [],
            redo: [],
            tool: 'select',
            sel: -1,
            selSet: new Set(),
            cadSel: { lines: new Set(), texts: new Set() },
            hiddenLines: new Set(),
            hiddenTexts: new Set(),
            dxfModel: null,
            polyDraft: null,
            cadOp: null,
            view: { scale: 1, ox: 0, oy: 0 },
            angleStep: 15, // 끌어 그릴 때 각도 붙이기(0 = 자유). Shift를 누르면 반대로
            snapEnabled: loadSnapPref(),
            eraserSize: Math.max(4, long / 250),
            wallTh: initWallTh,
            wallFill: 'white',
            drag: null,
            pointers: new Map(),
            pinch: null,
            pinchActive: false,
            spaceDown: false,
            hover: null,
            grabHover: null,
            snapMark: null,
            dirtyFrame: false,
            propsExpanded: false,
            cfgOpen: false,
            touchMode: 'pan',
            sawTouch: false,
            cropActive: false,
            cropRect: null, // { x, y, w, h, orient: 'landscape'|'portrait', lockA4: true }
            cropShowMarks: true,
            savedJson: '[]',
            savedStateJson: '{"o":[],"hl":[],"ht":[],"cr":null}'
        };
    }

    var SNAP_PREF_KEY = 'bsaDrawingEditorSnap';
    function loadSnapPref() {
        try {
            var v = localStorage.getItem(SNAP_PREF_KEY);
            return v !== '0' && v !== 'false';
        } catch (_e) { return true; }
    }
    function persistSnapPref(on) {
        try { localStorage.setItem(SNAP_PREF_KEY, on ? '1' : '0'); } catch (_e) { /* 저장 공간 부족 */ }
    }

    // 가이드선은 층마다 이 기기에 남겨 둔다(편집기를 다시 열어도 그대로)
    function guidesKey(info) { return 'bsaDrawingEditorGuides:' + (info.buildingId || '') + '|' + (info.floorCode || ''); }
    function loadGuides(info) {
        try {
            var a = JSON.parse(localStorage.getItem(guidesKey(info)) || '[]');
            return Array.isArray(a) ? a.filter(function (g) { return g && isFinite(g.x1) && isFinite(g.y1) && isFinite(g.x2) && isFinite(g.y2); }) : [];
        } catch (_e) { return []; }
    }
    function persistGuides() {
        if (!S) return;
        try {
            if (S.guides.length) localStorage.setItem(guidesKey(S.info), JSON.stringify(S.guides));
            else localStorage.removeItem(guidesKey(S.info));
        } catch (_e) { /* 저장 공간 부족 등 — 이번 편집 동안만 */ }
    }

    // ---------- DOM ----------
    var root, canvas, ctx2d, propsEl, statusEl, titleEl, cfgPopEl, cfgTitleEl, touchBarEl, cropBarEl;

    function isTouchUi() {
        if (S && S.sawTouch) return true;
        if (window.BSA && typeof window.BSA.prefersMobileLayout === 'function' && window.BSA.prefersMobileLayout()) return true;
        try {
            if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
        } catch (_e) { /* ignore */ }
        return (window.innerWidth || document.documentElement.clientWidth || 0) <= 760;
    }

    function injectCss() {
        if (document.getElementById('bsaDrawingEditorCss')) return;
        var css = [
            '#bsaDrawingEditor{position:fixed;inset:0;z-index:' + Z_INDEX + ';display:flex;flex-direction:column;background:#e2e8f0;color:#0f172a;font-family:inherit;user-select:none;-webkit-user-select:none;}',
            '#bsaDrawingEditor[hidden]{display:none;}',
            '#bsaDrawingEditor .bde-top{display:flex;align-items:center;gap:5px;flex-wrap:nowrap;padding:5px 8px;padding-top:max(5px,env(safe-area-inset-top));background:#0f172a;color:#f8fafc;min-height:44px;box-sizing:border-box;overflow:hidden;}',
            '#bsaDrawingEditor .bde-title{font-weight:700;font-size:13px;margin-right:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:26vw;flex:0 1 auto;min-width:0;}',
            '#bsaDrawingEditor .bde-top-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto;}',
            '#bsaDrawingEditor .bde-top .bde-sp{flex:1 1 4px;min-width:2px;}',
            '#bsaDrawingEditor button.bde-b{border:1px solid #334155;background:#1e293b;color:#f8fafc;border-radius:7px;padding:5px 9px;min-height:34px;font-size:12.5px;line-height:1.2;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:3px;touch-action:manipulation;}',
            '#bsaDrawingEditor button.bde-b:hover{background:#334155;}',
            '#bsaDrawingEditor button.bde-b:disabled{opacity:.4;cursor:default;}',
            '#bsaDrawingEditor button.bde-save{background:#2563eb;border-color:#3b82f6;font-weight:700;}',
            '#bsaDrawingEditor button.bde-save:hover{background:#1d4ed8;}',
            '#bsaDrawingEditor button.bde-snap-btn.on{background:#0284c7;border-color:#38bdf8;color:#fff;font-weight:700;}',
            '#bsaDrawingEditor button.bde-snap-btn:not(.on){color:#94a3b8;}',
            '#bsaDrawingEditor button.bde-scale-btn.on{background:#0f766e;border-color:#2dd4bf;color:#fff;font-weight:700;}',
            '#bsaDrawingEditor button.bde-scale-btn.cal{background:#ea580c;border-color:#fb923c;color:#fff;font-weight:700;}',
            '#bsaDrawingEditor button.bde-crop-btn.on{background:#7c3aed;border-color:#a78bfa;color:#fff;font-weight:700;}',
            '#bsaDrawingEditor button.bde-crop-btn.has{background:#1d4ed8;border-color:#60a5fa;color:#fff;font-weight:700;}',
            '#bsaDrawingEditor button.bde-cfg-btn.on{background:#334155;border-color:#60a5fa;color:#fff;font-weight:700;}',
            '#bsaDrawingEditor .bde-cropbar{position:absolute;left:50%;top:8px;transform:translateX(-50%);z-index:6;background:rgba(15,23,42,.94);color:#f8fafc;border:1px solid #475569;border-radius:12px;padding:7px 10px;box-shadow:0 10px 28px rgba(15,23,42,.42);display:flex;flex-wrap:wrap;align-items:center;gap:6px;max-width:calc(100% - 16px);font-size:12px;backdrop-filter:blur(8px);}',
            '#bsaDrawingEditor .bde-cropbar[hidden]{display:none;}',
            '#bsaDrawingEditor .bde-cropbar button{border:1px solid #475569;background:#1e293b;color:#f8fafc;border-radius:7px;padding:4px 8px;min-height:30px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;touch-action:manipulation;}',
            '#bsaDrawingEditor .bde-cropbar button:hover{background:#334155;}',
            '#bsaDrawingEditor .bde-cropbar button.on{background:#2563eb;border-color:#60a5fa;color:#fff;}',
            '#bsaDrawingEditor .bde-cropbar button.ok{background:#16a34a;border-color:#4ade80;color:#fff;}',
            '#bsaDrawingEditor .bde-cropbar button.danger{color:#fca5a5;border-color:#7f1d1d;background:#450a0a;}',
            '#bsaDrawingEditor .bde-cropbar label{display:inline-flex;align-items:center;gap:4px;cursor:pointer;white-space:nowrap;color:#e2e8f0;font-size:12px;}',
            '#bsaDrawingEditor .bde-cropbar .bde-crop-info{color:#93c5fd;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;}',
            '#bsaDrawingEditor .bde-cropbar .bde-crop-warn{color:#fca5a5;font-weight:700;white-space:nowrap;}',
            '#bsaDrawingEditor .bde-cropbar .bde-crop-sep{width:1px;height:18px;background:#334155;flex:none;}',
            '#bsaDrawingEditor .bde-opt{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:#cbd5e1;white-space:nowrap;}',
            '#bsaDrawingEditor .bde-opt-ctrl{display:flex;align-items:center;gap:6px;flex:1;justify-content:flex-end;min-width:0;}',
            '#bsaDrawingEditor .bde-opt input[type=range]{width:100px;accent-color:#38bdf8;}',
            '#bsaDrawingEditor .bde-opt input.bde-num{width:60px;font-size:12px;padding:3px 5px;border:1px solid #475569;border-radius:5px;background:#1e293b;color:#f8fafc;font-variant-numeric:tabular-nums;}',
            '#bsaDrawingEditor .bde-opt .bde-unit{font-size:11px;color:#94a3b8;}',
            '#bsaDrawingEditor .bde-opt select{font-size:12px;border-radius:5px;padding:3px 6px;background:#1e293b;color:#f8fafc;border:1px solid #475569;}',
            '#bsaDrawingEditor .bde-opt .bde-val{min-width:34px;text-align:right;font-variant-numeric:tabular-nums;color:#f8fafc;}',
            '#bsaDrawingEditor .bde-cfg-pop{position:absolute;top:8px;right:8px;z-index:7;width:300px;max-width:calc(100% - 16px);max-height:calc(100% - 20px);overflow-y:auto;background:rgba(15,23,42,.96);color:#f8fafc;border:1px solid #334155;border-radius:12px;padding:10px 12px;box-shadow:0 12px 32px rgba(15,23,42,.42);display:flex;flex-direction:column;gap:9px;backdrop-filter:blur(8px);}',
            '#bsaDrawingEditor .bde-cfg-pop[hidden]{display:none;}',
            '#bsaDrawingEditor .bde-cfg-head{display:flex;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid #1e293b;padding-bottom:6px;}',
            '#bsaDrawingEditor .bde-cfg-title{font-size:12px;font-weight:700;color:#e2e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
            '#bsaDrawingEditor .bde-cfg-close{border:0;background:transparent;color:#94a3b8;font-size:16px;padding:2px 6px;border-radius:6px;cursor:pointer;line-height:1;}',
            '#bsaDrawingEditor .bde-cfg-close:hover{background:#1e293b;color:#fff;}',
            '#bsaDrawingEditor .bde-cfg-btns{display:flex;flex-wrap:wrap;gap:6px;}',
            '#bsaDrawingEditor .bde-cfg-btns button{flex:1 1 auto;}',
            '#bsaDrawingEditor .bde-body{flex:1;min-height:0;display:flex;}',
            '#bsaDrawingEditor .bde-side{width:176px;flex:none;overflow-y:auto;background:#fff;border-right:1px solid #cbd5e1;padding:6px;}',
            '#bsaDrawingEditor .bde-gt{font-size:11px;font-weight:700;color:#64748b;margin:8px 2px 4px;}',
            '#bsaDrawingEditor .bde-grid{display:grid;grid-template-columns:1fr 1fr;gap:4px;}',
            '#bsaDrawingEditor .bde-tool{display:flex;flex-direction:column;align-items:center;gap:2px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;padding:4px 2px;font-size:11px;cursor:pointer;color:#0f172a;touch-action:manipulation;}',
            '#bsaDrawingEditor .bde-tool canvas{width:52px;height:36px;}',
            '#bsaDrawingEditor .bde-tool .bde-ic{font-size:18px;line-height:36px;height:36px;}',
            '#bsaDrawingEditor .bde-tool.on{border-color:#2563eb;background:#dbeafe;box-shadow:0 0 0 1px #2563eb inset;}',
            '#bsaDrawingEditor .bde-stage{flex:1;min-width:0;position:relative;overflow:hidden;touch-action:none;}',
            '#bsaDrawingEditor .bde-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block;}',
            '#bsaDrawingEditor .bde-props{position:absolute;right:8px;top:8px;z-index:5;background:rgba(255,255,255,.96);border:1px solid #cbd5e1;border-radius:10px;box-shadow:0 6px 20px rgba(15,23,42,.18);font-size:12px;display:flex;flex-direction:column;max-width:min(420px,calc(100% - 16px));backdrop-filter:blur(6px);}',
            '#bsaDrawingEditor .bde-props[hidden]{display:none;}',
            '#bsaDrawingEditor .bde-props-bar{display:flex;align-items:center;gap:4px;padding:4px 6px;overflow-x:auto;scrollbar-width:none;white-space:nowrap;}',
            '#bsaDrawingEditor .bde-props-bar::-webkit-scrollbar{display:none;}',
            '#bsaDrawingEditor .bde-props-sum{font-weight:700;color:#0f172a;font-size:12px;padding:0 4px 0 2px;flex:0 0 auto;}',
            '#bsaDrawingEditor .bde-props-bar button{border:1px solid #cbd5e1;background:#f1f5f9;color:#0f172a;border-radius:7px;padding:4px 8px;min-height:30px;font-size:12px;font-weight:600;cursor:pointer;flex:0 0 auto;touch-action:manipulation;}',
            '#bsaDrawingEditor .bde-props-bar button.bde-pexp.on{background:#dbeafe;border-color:#2563eb;color:#1d4ed8;}',
            '#bsaDrawingEditor .bde-props-bar button.bde-del{color:#b91c1c;border-color:#fca5a5;background:#fef2f2;}',
            '#bsaDrawingEditor .bde-props-bar button.bde-pclr{color:#475569;background:#fff;}',
            '#bsaDrawingEditor .bde-props-body{border-top:1px solid #e2e8f0;padding:8px 10px;display:flex;flex-direction:column;gap:6px;max-height:min(44vh,300px);overflow-y:auto;}',
            '#bsaDrawingEditor .bde-props-body[hidden]{display:none;}',
            '#bsaDrawingEditor .bde-props .bde-row{display:flex;align-items:center;gap:4px;flex-wrap:wrap;}',
            '#bsaDrawingEditor .bde-props input[type=number]{width:64px;font-size:12px;padding:3px 5px;border:1px solid #cbd5e1;border-radius:5px;}',
            '#bsaDrawingEditor .bde-props input[type=text]{width:140px;font-size:12px;padding:3px 5px;border:1px solid #cbd5e1;border-radius:5px;}',
            '#bsaDrawingEditor .bde-props-body button{border:1px solid #cbd5e1;background:#f1f5f9;color:#0f172a;border-radius:6px;padding:4px 8px;font-size:12px;cursor:pointer;touch-action:manipulation;}',
            '#bsaDrawingEditor .bde-props-body button.bde-del{color:#b91c1c;border-color:#fca5a5;background:#fef2f2;}',
            // 모바일 CAD 터치 모드(이동·탭 / 드래그 선택 / 드래그 해제 / 객체 이동) 및 다단계 명령 버튼 바
            '#bsaDrawingEditor .bde-touchbar{position:absolute;left:50%;bottom:8px;transform:translateX(-50%);z-index:4;display:flex;align-items:center;gap:3px;padding:4px;background:rgba(15,23,42,.9);border:1px solid rgba(148,163,184,.28);border-radius:999px;box-shadow:0 6px 20px rgba(15,23,42,.32);max-width:calc(100% - 14px);overflow-x:auto;scrollbar-width:none;backdrop-filter:blur(6px);}',
            '#bsaDrawingEditor .bde-touchbar::-webkit-scrollbar{display:none;}',
            '#bsaDrawingEditor .bde-touchbar[hidden]{display:none;}',
            '#bsaDrawingEditor .bde-touchbar button{border:0;background:transparent;color:#e2e8f0;border-radius:999px;padding:6px 10px;min-height:32px;font:inherit;font-size:12px;font-weight:600;white-space:nowrap;cursor:pointer;display:inline-flex;align-items:center;gap:4px;touch-action:manipulation;flex:0 0 auto;}',
            '#bsaDrawingEditor .bde-touchbar button:active{background:rgba(255,255,255,.15);}',
            '#bsaDrawingEditor .bde-touchbar button.on{background:#2563eb;color:#fff;}',
            '#bsaDrawingEditor .bde-touchbar button.on.sub{background:#dc2626;color:#fff;}',
            '#bsaDrawingEditor .bde-touchbar button.on.mv{background:#0d9488;color:#fff;}',
            '#bsaDrawingEditor .bde-touchbar button.ok{background:#16a34a;color:#fff;}',
            '#bsaDrawingEditor .bde-touchbar button.danger{color:#fca5a5;}',
            '#bsaDrawingEditor .bde-touchbar button:disabled{opacity:.38;cursor:default;}',
            '#bsaDrawingEditor .bde-touchbar .bde-tb-lbl{color:#cbd5e1;font-size:11.5px;font-weight:600;padding:0 6px;white-space:nowrap;}',
            '#bsaDrawingEditor .bde-status{position:absolute;left:10px;bottom:8px;z-index:3;background:rgba(15,23,42,.78);color:#f8fafc;font-size:11.5px;padding:4px 9px;border-radius:7px;pointer-events:none;max-width:calc(100% - 20px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
            '#bsaDrawingEditor .bde-status[hidden]{display:none;}',
            '#bsaDrawingEditor .bde-status.above-tb{left:50%;transform:translateX(-50%);bottom:52px;max-width:calc(100% - 20px);}',
            '#bsaDrawingEditor .bde-busy{position:absolute;inset:0;z-index:9;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;color:#fff;font-size:15px;font-weight:700;}',
            '#bsaDrawingEditor .bde-busy[hidden]{display:none;}',
            '@media (max-width:1024px){',
            '#bsaDrawingEditor .bde-lbl-lg{display:none;}',
            '#bsaDrawingEditor .bde-lbl{display:none;}',
            '}',
            '@media (max-width:760px){',
            '#bsaDrawingEditor .bde-body{flex-direction:column-reverse;}',
            '#bsaDrawingEditor .bde-side{width:auto;height:auto;border-right:0;border-top:1px solid #cbd5e1;overflow-x:auto;overflow-y:hidden;display:flex;gap:5px;align-items:center;white-space:nowrap;padding:4px 6px max(4px,env(safe-area-inset-bottom));}',
            '#bsaDrawingEditor .bde-gt{display:none;}',
            '#bsaDrawingEditor .bde-grid{display:flex;gap:4px;}',
            '#bsaDrawingEditor .bde-tool{width:58px;flex:none;padding:3px 2px;font-size:10.5px;}',
            '#bsaDrawingEditor .bde-tool canvas{width:46px;height:28px;}',
            '#bsaDrawingEditor .bde-tool .bde-ic{font-size:16px;line-height:28px;height:28px;}',
            '#bsaDrawingEditor .bde-props{left:6px;right:6px;top:6px;max-width:none;}',
            '#bsaDrawingEditor .bde-cfg-pop{left:6px;right:6px;top:6px;width:auto;max-width:none;}',
            '}',
            '@media (max-width:640px){',
            '#bsaDrawingEditor .bde-title{display:none;}',
            '#bsaDrawingEditor button.bde-b.bde-hide-xs,#bsaDrawingEditor .bde-hide-xs{display:none;}',
            '#bsaDrawingEditor .bde-snap-txt{display:none;}',
            '#bsaDrawingEditor button.bde-b{padding:5px 8px;font-size:12px;}',
            '}'
        ].join('\n');
        var st = document.createElement('style');
        st.id = 'bsaDrawingEditorCss';
        st.textContent = css;
        document.head.appendChild(st);
    }

    var BASIC_TOOLS = [
        { id: 'select', label: '선택·이동', ic: '↖', key: 'Esc' },
        { id: 'line', label: '선', ic: '╱', key: 'L' },
        { id: 'rect', label: '네모', ic: '▭', key: 'B' },
        { id: 'poly', label: '폴리선', ic: '⛓', key: 'P' },
        { id: 'wall', label: '벽체', ic: '▬', key: 'W' },
        { id: 'text', label: '글자', ic: 'T', key: 'T' },
        { id: 'guide', label: '가이드선', ic: '┼', key: 'G' },
        { id: 'erase', label: '지우개', ic: '⌫', key: 'E' },
        { id: 'wipe', label: '영역 지우기', ic: '▯' },
        { id: 'stretch', label: '스트레치', ic: '⇔', key: 'S' },
        { id: 'trim', label: '트림', ic: '✂', key: 'TR' },
        { id: 'extend', label: '연장', ic: '⇥', key: 'EX' }
    ];
    // 도구 단축키 — e.code(자판 위치)로 봐서 한글 입력 상태(ㄷ·ㅈ·ㅣ·ㅅ)여도 똑같이 바뀐다
    var TOOL_KEYS = { KeyE: 'erase', KeyW: 'wall', KeyL: 'line', KeyB: 'rect', KeyP: 'poly', KeyT: 'text', KeyG: 'guide' };

    function stopOverlayLeak(el) {
        if (!el) return;
        ['pointerdown', 'pointerup', 'mousedown', 'touchstart'].forEach(function (ev) {
            el.addEventListener(ev, function (e) { e.stopPropagation(); });
        });
    }

    function buildDom() {
        injectCss();
        root = document.createElement('div');
        root.id = 'bsaDrawingEditor';
        root.hidden = true;
        root.innerHTML =
            '<div class="bde-top">' +
            '  <span class="bde-title"></span>' +
            '  <div class="bde-top-actions">' +
            '    <button type="button" class="bde-b" data-act="undo" title="되돌리기 (Ctrl+Z)">↶<span class="bde-lbl"> 되돌리기</span></button>' +
            '    <button type="button" class="bde-b" data-act="redo" title="다시 하기 (Ctrl+Y)">↷</button>' +
            '    <button type="button" class="bde-b" data-act="fit" title="화면에 맞추기 (0)">맞춤</button>' +
            '    <button type="button" class="bde-b bde-snap-btn" data-act="toggleSnap" title="객체 스냅 켜기/끄기 (단축키 F3 · Alt를 누른 동안 임시 끔)">🧲<span class="bde-snap-txt"> 스냅</span></button>' +
            '    <button type="button" class="bde-b bde-crop-btn" data-act="toggleCrop" title="외곽 도면을 A4 비율에 맞춰 자르거나 이동합니다. 저장 시 마킹 위치도 비율에 맞게 자동 보정됩니다">✂<span class="bde-lbl"> A4 자르기</span></button>' +
            '    <button type="button" class="bde-b bde-scale-btn bde-hide-xs" data-act="calibScale" title="도면 위 두 점을 찍어 실제 거리(mm) 기준 축척을 맞춥니다">📏 축척</button>' +
            '    <button type="button" class="bde-b bde-cfg-btn" data-act="toggleCfg" aria-expanded="false" title="그리기 설정 (축척·각도·벽 두께·선 굵기·지우개·가이드)">⚙<span class="bde-lbl"> 설정</span></button>' +
            '  </div>' +
            '  <span class="bde-sp"></span>' +
            '  <button type="button" class="bde-b bde-save" data-act="save">저장<span class="bde-lbl-lg"> (점검 도면에 반영)</span></button>' +
            '  <button type="button" class="bde-b" data-act="close">닫기</button>' +
            '</div>' +
            '<div class="bde-body">' +
            '  <div class="bde-side"></div>' +
            '  <div class="bde-stage drawing-editor-stage"><canvas></canvas>' +
            '    <div class="bde-cfg-pop" hidden>' +
            '      <div class="bde-cfg-head"><span class="bde-cfg-title"></span><button type="button" class="bde-cfg-close" data-act="closeCfg" aria-label="설정 닫기">✕</button></div>' +
            '      <div class="bde-cfg-btns">' +
            '        <button type="button" class="bde-b bde-scale-btn" data-act="calibScale" title="도면 위 두 점을 찍어 실제 거리(mm) 기준 축척을 맞춥니다">📏 축척 설정</button>' +
            '        <button type="button" class="bde-b" data-act="clearGuides" title="가이드선을 모두 지웁니다(저장 도면에는 원래 안 나갑니다)">가이드 지우기</button>' +
            '      </div>' +
            '      <label class="bde-opt" title="벽체·선을 끌 때 이 각도 단위로 붙입니다(자유 = 아무 각도)"><span>각도 붙임</span><span class="bde-opt-ctrl"><select data-opt="angleStep"><option value="0">자유</option><option value="15">15°</option><option value="45">45°</option><option value="90">90°</option></select></span></label>' +
            '      <label class="bde-opt" title="벽체 두께(도면 거리 기준) — 벽을 골라 두었으면 그 벽도 바뀝니다"><span>벽 두께</span><span class="bde-opt-ctrl"><input type="range" data-opt="wallTh" min="1" max="60"><input type="number" class="bde-num" data-opt="wallThNum" step="10" min="1"><span class="bde-unit" data-unit="dist">px</span></span></label>' +
            '      <label class="bde-opt"><span>벽 속</span><span class="bde-opt-ctrl"><select data-opt="wallFill"><option value="white">비움</option><option value="hatch">빗금</option><option value="solid">채움</option></select></span></label>' +
            '      <label class="bde-opt" title="선 굵기(벽 테두리·선·샘플) — 고른 개체가 있으면 그것도 바뀝니다"><span>선 굵기</span><span class="bde-opt-ctrl"><input type="range" data-opt="lw" min="1" max="16"><span class="bde-val" data-val="lw"></span></span></label>' +
            '      <label class="bde-opt" title="지우개 굵기"><span>지우개</span><span class="bde-opt-ctrl"><input type="range" data-opt="eraser" min="1" max="60"></span></label>' +
            '    </div>' +
            '    <div class="bde-props" hidden></div>' +
            '    <div class="bde-cropbar" hidden></div>' +
            '    <div class="bde-touchbar" hidden role="toolbar" aria-label="터치 선택 도구"></div>' +
            '    <div class="bde-status" hidden></div>' +
            '    <div class="bde-busy" hidden>저장 중…</div>' +
            '  </div>' +
            '</div>';
        document.body.appendChild(root);
        titleEl = root.querySelector('.bde-title');
        canvas = root.querySelector('.bde-stage canvas');
        ctx2d = canvas.getContext('2d');
        propsEl = root.querySelector('.bde-props');
        statusEl = root.querySelector('.bde-status');
        cfgPopEl = root.querySelector('.bde-cfg-pop');
        cfgTitleEl = root.querySelector('.bde-cfg-title');
        touchBarEl = root.querySelector('.bde-touchbar');
        cropBarEl = root.querySelector('.bde-cropbar');

        var side = root.querySelector('.bde-side');
        var html = '<div class="bde-gt">기본</div><div class="bde-grid">';
        BASIC_TOOLS.forEach(function (t) {
            html += '<button type="button" class="bde-tool" data-tool="' + t.id + '" title="' + t.label + (t.key ? ' (' + t.key + ')' : '') + '"><span class="bde-ic">' + t.ic + '</span>' + t.label + '</button>';
        });
        html += '</div>';
        GROUP_ORDER.forEach(function (g) {
            html += '<div class="bde-gt">' + g + '</div><div class="bde-grid">';
            Object.keys(SYMBOLS).forEach(function (k) {
                var sym = SYMBOLS[k];
                if (sym.group !== g) return;
                html += '<button type="button" class="bde-tool" data-tool="sym:' + k + '" title="' + sym.label + ' 놓기 — 도면을 누르면 그 자리에 놓입니다"><canvas width="104" height="72" data-icon="' + k + '"></canvas>' + sym.label + '</button>';
            });
            html += '</div>';
        });
        side.innerHTML = html;
        side.querySelectorAll('canvas[data-icon]').forEach(drawIcon);

        root.addEventListener('click', onRootClick);
        root.querySelectorAll('[data-opt]').forEach(function (el) {
            el.addEventListener('input', onOptChange);
            el.addEventListener('change', onOptChange);
        });
        canvas.addEventListener('pointerdown', onPointerDown);
        canvas.addEventListener('pointermove', onPointerMove);
        canvas.addEventListener('pointerup', onPointerUp);
        canvas.addEventListener('pointercancel', onPointerUp);
        canvas.addEventListener('pointerleave', function () { if (S && !S.drag) { S.hover = null; S.snapMark = null; S.grabHover = null; requestDraw(); } });
        canvas.addEventListener('wheel', onWheel, { passive: false });
        canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
        canvas.addEventListener('dblclick', onDblClick);
        window.addEventListener('resize', function () { if (S) { resizeCanvas(); syncTouchBar(); requestDraw(); } });
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('keyup', onKeyUp, true);
        propsEl.addEventListener('input', onPropInput);
        propsEl.addEventListener('click', onPropClick);
        stopOverlayLeak(propsEl);
        stopOverlayLeak(cfgPopEl);
        stopOverlayLeak(touchBarEl);
        stopOverlayLeak(cropBarEl);
        touchBarEl.addEventListener('click', onTouchBarClick);
        cropBarEl.addEventListener('click', onCropBarClick);
        cropBarEl.addEventListener('change', onCropBarChange);
    }

    function setCfgOpen(open) {
        if (!S || !cfgPopEl) return;
        S.cfgOpen = !!open;
        cfgPopEl.hidden = !S.cfgOpen;
        var b = root && root.querySelector('[data-act="toggleCfg"]');
        if (b) {
            b.classList.toggle('on', S.cfgOpen);
            b.setAttribute('aria-expanded', S.cfgOpen ? 'true' : 'false');
        }
    }

    function setStatusText(txt, forceShow) {
        if (!statusEl) return;
        var s = String(txt || '').trim();
        statusEl.textContent = s;
        if (!s) { statusEl.hidden = true; return; }
        // 모바일/터치 유휴 상태에서는 하단 긴 단축키 안내를 숨겨 도면이 가리지 않게 한다
        var tbVisible = touchBarEl && !touchBarEl.hidden;
        if (isTouchUi() && !forceShow) {
            statusEl.hidden = true;
            return;
        }
        statusEl.hidden = false;
        statusEl.classList.toggle('above-tb', !!tbVisible);
    }

    function setTouchMode(mode) {
        if (!S) return;
        if (mode === 'move' && !hasSelection() && S.gsel < 0) {
            toast('먼저 이동할 객체를 선택하세요.');
            return;
        }
        S.touchMode = mode;
        syncTouchBar();
        var msg = {
            pan: '이동·탭 모드: 드래그로 화면 이동 · 탭으로 선택/해제',
            boxAdd: '드래그 선택: 좌→우 포함(파랑) · 우→좌 걸침(초록) · 두 손가락 줌',
            boxSub: '드래그 해제: 좌→우 포함 해제 · 우→좌 걸침 해제(빨강) · 두 손가락 줌',
            move: '객체 이동: 화면을 드래그해 선택한 객체 이동 · 두 손가락 줌'
        }[mode];
        if (msg) toast(msg);
    }

    function onTouchBarClick(e) {
        if (!S) return;
        var tm = e.target.closest('button[data-tmode]');
        if (tm) {
            e.preventDefault();
            setTouchMode(tm.getAttribute('data-tmode'));
            return;
        }
        var ta = e.target.closest('button[data-ta]');
        if (!ta) return;
        e.preventDefault();
        var a = ta.getAttribute('data-ta');
        if (a === 'polyFinish') finishPolyDraft(false);
        else if (a === 'polyClose') finishPolyDraft(true);
        else if (a === 'polyBack') {
            if (S.polyDraft && S.polyDraft.pts.length) {
                S.polyDraft.pts.pop();
                if (!S.polyDraft.pts.length) S.polyDraft = null;
                syncTouchBar();
                requestDraw();
            }
        } else if (a === 'polyCancel') {
            S.polyDraft = null;
            syncTouchBar();
            requestDraw();
        } else if (a === 'cancelOp') {
            if (S.scaleOp) { S.scaleOp = null; syncScaleButton(); setTool(S.tool); }
            else if (S.cadOp) { S.cadOp = null; setTool('select'); }
        }
    }

    function syncTouchBar() {
        if (!touchBarEl) return;
        if (!S) { touchBarEl.hidden = true; return; }
        if (S.polyDraft && S.polyDraft.pts && S.polyDraft.pts.length) {
            var nPts = S.polyDraft.pts.length;
            var pKey = 'poly:' + (nPts >= 3 ? '3' : nPts >= 2 ? '2' : '1');
            if (touchBarEl._bdeKey !== pKey) {
                touchBarEl._bdeKey = pKey;
                touchBarEl.innerHTML =
                    '<span class="bde-tb-lbl">폴리선</span>' +
                    (nPts >= 2 ? '<button type="button" class="ok" data-ta="polyFinish">✓ 완료</button>' : '') +
                    (nPts >= 3 ? '<button type="button" data-ta="polyClose">⬡ 닫기</button>' : '') +
                    '<button type="button" data-ta="polyBack">↶ 점 취소</button>' +
                    '<button type="button" class="danger" data-ta="polyCancel">✕ 취소</button>';
            }
            touchBarEl.hidden = false;
            if (statusEl && !statusEl.hidden) statusEl.classList.add('above-tb');
            return;
        }
        if (S.scaleOp) {
            if (touchBarEl._bdeKey !== 'scale') {
                touchBarEl._bdeKey = 'scale';
                touchBarEl.innerHTML =
                    '<span class="bde-tb-lbl">📏 축척 2점 지정</span>' +
                    '<button type="button" class="danger" data-ta="cancelOp">✕ 취소</button>';
            }
            touchBarEl.hidden = false;
            if (statusEl && !statusEl.hidden) statusEl.classList.add('above-tb');
            return;
        }
        if (S.cadOp) {
            var opName = ({ copy: '기준점 복사', move: '기준점 이동', stretch: '스트레치', trim: '트림', extend: '연장' })[S.cadOp.kind] || '작업';
            var opKey = 'op:' + S.cadOp.kind;
            if (touchBarEl._bdeKey !== opKey) {
                touchBarEl._bdeKey = opKey;
                touchBarEl.innerHTML =
                    '<span class="bde-tb-lbl">' + opName + '</span>' +
                    '<button type="button" class="danger" data-ta="cancelOp">✓ 종료</button>';
            }
            touchBarEl.hidden = false;
            if (statusEl && !statusEl.hidden) statusEl.classList.add('above-tb');
            return;
        }
        if (isTouchUi() && S.tool === 'select') {
            var hasSel = hasSelection() || S.gsel >= 0;
            if (!hasSel && S.touchMode === 'move') S.touchMode = 'pan';
            var tKey = 'touch:' + S.touchMode + ':' + (hasSel ? '1' : '0');
            if (touchBarEl._bdeKey !== tKey) {
                touchBarEl._bdeKey = tKey;
                touchBarEl.innerHTML =
                    '<button type="button" data-tmode="pan" class="' + (S.touchMode === 'pan' ? 'on' : '') + '">✋ 이동·탭</button>' +
                    '<button type="button" data-tmode="boxAdd" class="' + (S.touchMode === 'boxAdd' ? 'on' : '') + '">⬚ +선택</button>' +
                    '<button type="button" data-tmode="boxSub" class="' + (S.touchMode === 'boxSub' ? 'on sub' : '') + '"' + (hasSel ? '' : ' disabled') + '>⬚ -해제</button>' +
                    '<button type="button" data-tmode="move" class="' + (S.touchMode === 'move' ? 'on mv' : '') + '"' + (hasSel ? '' : ' disabled') + '>✥ 이동</button>';
            }
            touchBarEl.hidden = false;
            if (statusEl && !statusEl.hidden) statusEl.classList.add('above-tb');
            return;
        }
        touchBarEl.hidden = true;
        if (statusEl) statusEl.classList.remove('above-tb');
    }

    function syncFloatBar() {
        syncTouchBar();
    }

    function drawIcon(cv) {
        var k = cv.getAttribute('data-icon');
        var sym = SYMBOLS[k];
        var c = cv.getContext('2d');
        c.clearRect(0, 0, cv.width, cv.height);
        var sw = sym.size[0], sh = sym.size[1];
        var s = Math.min((cv.width - 14) / sw, (cv.height - 14) / sh);
        c.save();
        c.translate(cv.width / 2, cv.height / 2);
        c.scale(s, s);
        c.strokeStyle = '#0f172a';
        c.fillStyle = '#0f172a';
        c.lineCap = 'round';
        c.lineJoin = 'round';
        var o = { k: k, cut: 0, leaf: sym.leaf || 0 };
        sym.draw(c, o, sw, sh, 1.8 / s);
        c.restore();
    }

    // ---------- 좌표 ----------
    function toDoc(clientX, clientY) {
        var r = canvas.getBoundingClientRect();
        var v = S.view;
        return { x: (clientX - r.left - v.ox) / v.scale, y: (clientY - r.top - v.oy) / v.scale };
    }
    function resizeCanvas() {
        var r = canvas.getBoundingClientRect();
        var dpr = window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.round(r.width * dpr));
        canvas.height = Math.max(1, Math.round(r.height * dpr));
    }
    function fitView() {
        var r = canvas.getBoundingClientRect();
        var pad = 24;
        var s = Math.min((r.width - pad * 2) / S.info.refW, (r.height - pad * 2) / S.info.refH);
        if (!(s > 0)) s = 0.1;
        S.view.scale = s;
        S.view.ox = (r.width - S.info.refW * s) / 2;
        S.view.oy = (r.height - S.info.refH * s) / 2;
        requestDraw();
    }
    function zoomAt(clientX, clientY, factor) {
        var r = canvas.getBoundingClientRect();
        var v = S.view;
        var fit = Math.min(r.width / S.info.refW, r.height / S.info.refH);
        var ns = Math.max(fit * 0.3, Math.min(fit * 80, v.scale * factor));
        var px = clientX - r.left, py = clientY - r.top;
        v.ox = px - ((px - v.ox) * ns) / v.scale;
        v.oy = py - ((py - v.oy) * ns) / v.scale;
        v.scale = ns;
        requestDraw();
    }

    // ---------- 그리기 ----------
    function requestDraw() {
        if (!S || S.dirtyFrame) return;
        S.dirtyFrame = true;
        requestAnimationFrame(function () {
            if (!S) return;
            S.dirtyFrame = false;
            draw();
        });
    }

    function drawObj(c, o, lw) {
        c.save();
        c.strokeStyle = '#000';
        c.fillStyle = '#000';
        c.lineCap = 'round';
        c.lineJoin = 'round';
        if (o.t === 'erase') {
            c.strokeStyle = '#fff';
            c.lineWidth = o.w;
            c.beginPath();
            o.pts.forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); });
            if (o.pts.length === 1) c.lineTo(o.pts[0][0] + 0.01, o.pts[0][1]);
            c.stroke();
        } else if (o.t === 'line') {
            c.lineWidth = o.lw || lw;
            line(c, o.x1, o.y1, o.x2, o.y2);
        } else if (o.t === 'rect') {
            c.translate(o.x, o.y);
            c.rotate(((o.rot || 0) * Math.PI) / 180);
            c.lineCap = 'butt';
            c.lineJoin = 'miter';
            c.lineWidth = o.lw || lw;
            c.strokeRect(-o.w / 2, -o.h / 2, o.w, o.h);
        } else if (o.t === 'poly') {
            if (o.pts && o.pts.length >= 2) {
                c.lineWidth = o.lw || lw;
                c.beginPath();
                c.moveTo(o.pts[0][0], o.pts[0][1]);
                for (var pi = 1; pi < o.pts.length; pi++) c.lineTo(o.pts[pi][0], o.pts[pi][1]);
                if (o.closed) c.closePath();
                c.stroke();
            }
        } else if (o.t === 'fill') {
            if (o.pts && o.pts.length >= 3) {
                var sh = o.shade != null ? Math.max(0, Math.min(255, o.shade | 0)) : 128;
                var hx = sh.toString(16); if (hx.length < 2) hx = '0' + hx;
                c.fillStyle = '#' + hx + hx + hx;
                c.beginPath();
                c.moveTo(o.pts[0][0], o.pts[0][1]);
                for (var fi = 1; fi < o.pts.length; fi++) c.lineTo(o.pts[fi][0], o.pts[fi][1]);
                c.closePath();
                c.fill();
            }
        } else if (o.t === 'wall') {
            var dx = o.x2 - o.x1, dy = o.y2 - o.y1;
            var len = Math.hypot(dx, dy) || 1;
            var nx = (-dy / len) * (o.th / 2), ny = (dx / len) * (o.th / 2);
            var poly = function () {
                c.beginPath();
                c.moveTo(o.x1 + nx, o.y1 + ny); c.lineTo(o.x2 + nx, o.y2 + ny);
                c.lineTo(o.x2 - nx, o.y2 - ny); c.lineTo(o.x1 - nx, o.y1 - ny); c.closePath();
            };
            c.fillStyle = o.fill === 'solid' ? '#333' : '#fff';
            poly(); c.fill();
            c.lineWidth = o.lw || lw;
            if (o.fill === 'hatch') {
                c.save(); poly(); c.clip();
                var minX = Math.min(o.x1, o.x2) - o.th, maxX = Math.max(o.x1, o.x2) + o.th;
                var minY = Math.min(o.y1, o.y2) - o.th, maxY = Math.max(o.y1, o.y2) + o.th;
                hatch(c, minX, minY, maxX - minX, maxY - minY, Math.max(o.th * 0.8, lw * 3));
                c.restore();
            }
            c.lineCap = 'butt';
            poly(); c.stroke();
        } else if (o.t === 'sym') {
            var sym = SYMBOLS[o.k];
            if (sym) {
                c.translate(o.x, o.y);
                c.rotate(((o.rot || 0) * Math.PI) / 180);
                if (o.flip) c.scale(-1, 1);
                c.lineCap = 'butt';
                sym.draw(c, o, o.w, o.h, o.lw || lw);
            }
        } else if (o.t === 'text') {
            c.translate(o.x, o.y);
            c.rotate(((o.rot || 0) * Math.PI) / 180);
            c.font = (o.cadText ? '' : '600 ') + o.size + 'px "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(o.text, 0, 0);
        }
        c.restore();
    }

    /**
     * 선 굵기를 늘 px(= 화면 1픽셀)로 고정하는 캔버스 대리(2026-11-26).
     * 흰색 선(지우개 자국)은 지우는 폭이라 그대로 둔다.
     */
    function hairlineCtx(c, px) {
        return new Proxy(c, {
            get: function (t, k) { var val = t[k]; return typeof val === 'function' ? val.bind(t) : val; },
            set: function (t, k, val) {
                if (k === 'lineWidth') {
                    var ss = String(t.strokeStyle).toLowerCase();
                    if (ss !== '#ffffff' && ss !== '#fff' && ss !== 'white') val = px;
                }
                t[k] = val;
                return true;
            }
        });
    }

    function draw() {
        var c = ctx2d;
        var dpr = window.devicePixelRatio || 1;
        var rect = canvas.getBoundingClientRect();
        if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) resizeCanvas();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.fillStyle = '#cbd5e1';
        c.fillRect(0, 0, canvas.width, canvas.height);
        var v = S.view;
        c.setTransform(dpr * v.scale, 0, 0, dpr * v.scale, dpr * v.ox, dpr * v.oy);
        c.fillStyle = '#fff';
        c.fillRect(0, 0, S.info.refW, S.info.refH);
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        // DXF 층은 바탕도 캐드 선으로(확대해도 선명) — 안 되면 그림
        var DV = window.BSA && window.BSA.dxfView;
        var vecDrawn = false;
        var drawModel = S.dxfModel || (S.dxf && S.dxf.model);
        if (drawModel && DV && typeof DV.drawOnCanvas === 'function') {
            try { vecDrawn = DV.drawOnCanvas(c, drawModel, S.info.refW, S.info.refH, { requestRedraw: requestDraw }); } catch (_e) { vecDrawn = false; }
            c.setTransform(dpr * v.scale, 0, 0, dpr * v.scale, dpr * v.ox, dpr * v.oy);
        }
        if (!vecDrawn) c.drawImage(S.img, 0, 0, S.info.refW, S.info.refH);
        // 화면에서는 그린 선을 모두 1픽셀(확대해도 안 굵어짐) — 캐드 바탕선과 같게. 저장(그림·DXF)은 원래 굵기 그대로
        var hc = hairlineCtx(c, 1 / v.scale);
        S.objs.forEach(function (o) { drawObj(hc, o, S.lw); });
        if (S.drag && S.drag.preview) drawObj(hc, S.drag.preview, S.lw);
        drawOverlay(c);
        updateButtons();
        syncFloatBar();
    }

    function strokeDxfEntityHighlight(c, model, kind, idx, px) {
        var V = vecApi();
        if (!V || !model) return;
        c.save();
        c.strokeStyle = '#2563eb';
        c.lineWidth = 2.2 * px;
        c.setLineDash([6 * px, 4 * px]);
        if (kind === 'text') {
            var obj = V.extractDxfEntityAsObj(model, S.info.refW, S.info.refH, 'text', idx, S.lw);
            if (obj) {
                var b = objBox(obj);
                c.translate(obj.x, obj.y);
                c.rotate(((obj.rot || 0) * Math.PI) / 180);
                c.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
            }
            c.restore();
            return;
        }
        if (idx < 0 || idx >= model.n) { c.restore(); return; }
        var cnt = model.count[idx], st = model.start[idx] * 2;
        if (cnt < 2) { c.restore(); return; }
        c.beginPath();
        for (var q = 0; q < cnt; q++) {
            var dp = V.modelToDocPt(model.coords[st + q * 2], model.coords[st + q * 2 + 1], S.info.refW, S.info.refH, model.pageW, model.pageH);
            if (q === 0) c.moveTo(dp[0], dp[1]); else c.lineTo(dp[0], dp[1]);
        }
        if ((model.flags[idx] & 1) || (model.flags[idx] & 2)) c.closePath();
        if (model.flags[idx] & 2) {
            c.fillStyle = 'rgba(37, 99, 235, 0.2)';
            c.fill();
        }
        c.stroke();
        c.restore();
    }

    function drawSingleObjSelection(c, o, px, withGrips) {
        c.save();
        c.strokeStyle = '#2563eb';
        c.lineWidth = 1.6 * px;
        c.setLineDash([5 * px, 4 * px]);
        if (o.t === 'sym' || o.t === 'text') {
            var b = objBox(o);
            c.translate(o.x, o.y);
            c.rotate(((o.rot || 0) * Math.PI) / 180);
            c.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
            c.setLineDash([]);
            if (withGrips && o.t === 'sym') {
                handleDot(c, b.w / 2, b.h / 2, px, '#2563eb');
                line(c, 0, -b.h / 2, 0, -b.h / 2 - 22 * px);
                handleDot(c, 0, -b.h / 2 - 22 * px, px, '#16a34a');
            }
        } else if (o.t === 'rect') {
            c.translate(o.x, o.y);
            c.rotate(((o.rot || 0) * Math.PI) / 180);
            c.strokeRect(-o.w / 2, -o.h / 2, o.w, o.h);
            if (withGrips) {
                c.setLineDash([]);
                gripSquare(c, -o.w / 2, -o.h / 2, px, '#2563eb');
                gripSquare(c, o.w / 2, -o.h / 2, px, '#2563eb');
                gripSquare(c, o.w / 2, o.h / 2, px, '#2563eb');
                gripSquare(c, -o.w / 2, o.h / 2, px, '#2563eb');
                line(c, 0, -o.h / 2, 0, -o.h / 2 - 22 * px);
                handleDot(c, 0, -o.h / 2 - 22 * px, px, '#16a34a');
            }
        } else if (o.t === 'line' || o.t === 'wall') {
            c.lineWidth = 2 * px;
            line(c, o.x1, o.y1, o.x2, o.y2);
            if (withGrips) {
                c.setLineDash([]);
                gripSquare(c, o.x1, o.y1, px, '#2563eb');
                gripSquare(c, o.x2, o.y2, px, '#2563eb');
            }
        } else if (o.t === 'poly' || o.t === 'fill') {
            if (o.pts && o.pts.length >= 2) {
                c.lineWidth = 2 * px;
                c.beginPath();
                c.moveTo(o.pts[0][0], o.pts[0][1]);
                for (var pi = 1; pi < o.pts.length; pi++) c.lineTo(o.pts[pi][0], o.pts[pi][1]);
                if (o.closed || o.t === 'fill') c.closePath();
                c.stroke();
                if (withGrips && o.t === 'poly' && o.pts.length <= 64) {
                    c.setLineDash([]);
                    for (var gi = 0; gi < o.pts.length; gi++) gripSquare(c, o.pts[gi][0], o.pts[gi][1], px, '#2563eb');
                }
            }
        } else if (o.t === 'erase') {
            var bb = eraseBounds(o);
            c.strokeRect(bb.x, bb.y, bb.w, bb.h);
        }
        c.restore();
    }

    /** 선택 표시·손잡이·박스선택·지우개·OSNAP 미리보기(화면 크기 기준 굵기) */
    function drawOverlay(c) {
        var px = 1 / S.view.scale;
        var big = (S.info.refW + S.info.refH) * 4;
        // 마우스 따라오는 십자선(화면에만, 저장 안 됨). 스냅이 걸리면 십자선이 스냅 지점으로 바로 달라붙는다.
        if (S.hover && !S.pinch && S.pointers.size < 2 && S.tool !== 'erase' && !S.cropActive) {
            var snapTarget = S.snapMark || (S.grabHover && S.grabHover.snappedToKey && !S.drag ? S.grabHover : null);
            var ch = snapTarget || S.hover;
            c.save();
            if (snapTarget) {
                var snapCol = snapTarget.kind === 'mid' ? 'rgba(6,182,212,0.75)'
                    : (snapTarget.kind === 'cross' ? 'rgba(239,68,68,0.75)'
                        : (snapTarget.snappedToKey ? 'rgba(14,165,233,0.75)' : 'rgba(245,158,11,0.78)'));
                c.strokeStyle = snapCol;
                c.lineWidth = 1.2 * px;
                c.setLineDash([]);
                line(c, ch.x - big, ch.y, ch.x + big, ch.y);
                line(c, ch.x, ch.y - big, ch.x, ch.y + big);
                // 원래 마우스 위치와 스냅 지점이 떨어져 있으면 자석처럼 당겨진 안내 점선 표시
                if (Math.hypot(S.hover.x - ch.x, S.hover.y - ch.y) > 2 * px) {
                    c.strokeStyle = snapCol;
                    c.lineWidth = 1.1 * px;
                    c.setLineDash([4 * px, 3 * px]);
                    line(c, S.hover.x, S.hover.y, ch.x, ch.y);
                }
            } else {
                c.strokeStyle = 'rgba(100,116,139,0.55)';
                c.lineWidth = 1 * px;
                c.setLineDash([]);
                line(c, ch.x - big, ch.y, ch.x + big, ch.y);
                line(c, ch.x, ch.y - big, ch.x, ch.y + big);
            }
            c.restore();
            // 기호 놓기 도구: 스냅된 위치(또는 마우스)에 반투명 미리보기 표시
            if (!S.drag && S.tool && S.tool.indexOf('sym:') === 0) {
                var symKeyP = S.tool.slice(4);
                var symDefP = SYMBOLS[symKeyP];
                if (symDefP) {
                    var szP = _lastSize[symKeyP] || [symDefP.size[0] * S.unit, symDefP.size[1] * S.unit];
                    var ghostSym = {
                        t: 'sym', k: symKeyP, x: ch.x, y: ch.y,
                        w: szP[0], h: szP[1], rot: 0, flip: false, lw: S.lw,
                        cut: symDefP.cut ? S.wallTh : 0,
                        leaf: symDefP.leaf ? (_lastLeaf[symKeyP] != null ? _lastLeaf[symKeyP] : S.lw * 2.5) : 0
                    };
                    c.save();
                    c.globalAlpha = 0.45;
                    drawObj(hairlineCtx(c, 1 / S.view.scale), ghostSym, S.lw);
                    c.restore();
                }
            }
        }
        // 가이드선: 도면 끝까지 이어지는 점선(화면에만, 저장 안 됨)
        var drawGuide = function (g, on) {
            var d = guideDir(g);
            c.save();
            c.strokeStyle = on ? '#2563eb' : 'rgba(8,145,178,0.85)';
            c.lineWidth = (on ? 2 : 1) * px;
            c.setLineDash([9 * px, 5 * px]);
            line(c, g.x1 - d.x * big, g.y1 - d.y * big, g.x1 + d.x * big, g.y1 + d.y * big);
            c.restore();
        };
        S.guides.forEach(function (g, i) { drawGuide(g, i === S.gsel); });
        if (S.drag && S.drag.kind === 'guide' && S.drag.len > 0) drawGuide(S.drag.preview, true);

        // CAD 기존 도면 선택 표시
        if (S.dxfModel && (S.cadSel.lines.size > 0 || S.cadSel.texts.size > 0)) {
            S.cadSel.lines.forEach(function (idx) { strokeDxfEntityHighlight(c, S.dxfModel, 'line', idx, px); });
            S.cadSel.texts.forEach(function (ti) { strokeDxfEntityHighlight(c, S.dxfModel, 'text', ti, px); });
            if (S.cadSel.lines.size === 1 && S.selSet.size === 0 && S.cadSel.texts.size === 0) {
                var V = vecApi();
                var singleCadIdx = Array.from(S.cadSel.lines)[0];
                var cadEnt = V && V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'line', singleCadIdx, S.lw);
                if (cadEnt && (cadEnt.t === 'line' || cadEnt.t === 'rect' || cadEnt.t === 'poly')) {
                    drawSingleObjSelection(c, cadEnt, px, true);
                }
            }
        }
        // 편집기 개체 선택 표시
        var showObjGrips = S.selSet.size === 1 && S.cadSel.lines.size === 0 && S.cadSel.texts.size === 0;
        S.selSet.forEach(function (idx) {
            var ob = S.objs[idx];
            if (ob) drawSingleObjSelection(c, ob, px, showObjGrips);
        });

        // 폴리선 그리는 중 미리보기
        if (S.polyDraft && S.polyDraft.pts.length) {
            var dp = S.polyDraft.pts;
            c.save();
            c.strokeStyle = '#0f172a';
            c.lineWidth = 1.4 * px;
            c.beginPath();
            c.moveTo(dp[0][0], dp[0][1]);
            for (var k = 1; k < dp.length; k++) c.lineTo(dp[k][0], dp[k][1]);
            c.stroke();
            if (S.hover) {
                var lastP = { x: dp[dp.length - 1][0], y: dp[dp.length - 1][1] };
                var nextP = S.polyDraft.previewPt || S.hover;
                c.strokeStyle = '#2563eb';
                c.setLineDash([5 * px, 4 * px]);
                line(c, lastP.x, lastP.y, nextP.x, nextP.y);
            }
            for (var vi = 0; vi < dp.length; vi++) gripSquare(c, dp[vi][0], dp[vi][1], px, vi === 0 ? '#16a34a' : '#2563eb');
            c.restore();
        }

        // 기준점 복사/이동 고스트 미리보기
        if (S.cadOp && S.cadOp.phase === 'pick' && S.cadOp.preview) {
            var pv = S.cadOp.preview;
            c.save();
            c.lineWidth = 3 * px;
            c.lineCap = 'round';
            c.setLineDash([6 * px, 4 * px]);
            if (pv.kind === 'trim') {
                c.strokeStyle = '#ef4444'; // 잘려 나갈 토막
                var rm = pv.res.removed;
                c.beginPath();
                c.moveTo(rm[0][0], rm[0][1]);
                for (var rmi = 1; rmi < rm.length; rmi++) c.lineTo(rm[rmi][0], rm[rmi][1]);
                c.stroke();
            } else {
                c.strokeStyle = '#16a34a'; // 늘어날 부분
                line(c, pv.res.from[0], pv.res.from[1], pv.res.to[0], pv.res.to[1]);
                c.setLineDash([]);
                c.beginPath();
                c.arc(pv.res.to[0], pv.res.to[1], 4 * px, 0, Math.PI * 2);
                c.stroke();
            }
            c.restore();
        }
        if (S.cadOp && S.cadOp.kind === 'stretch' && S.cadOp.box) {
            var sb = S.cadOp.box;
            c.save();
            c.strokeStyle = '#16a34a';
            c.lineWidth = 1.2 * px;
            c.setLineDash([6 * px, 4 * px]);
            c.strokeRect(sb.x0, sb.y0, sb.x1 - sb.x0, sb.y1 - sb.y0);
            c.restore();
        }
        if (S.drag && S.drag.kind === 'stretchbox') {
            var s0 = S.drag.start, s1 = S.drag.cur;
            c.save();
            c.strokeStyle = '#16a34a';
            c.fillStyle = 'rgba(22, 163, 74, 0.12)';
            c.lineWidth = 1.5 * px;
            c.setLineDash([6 * px, 4 * px]);
            c.fillRect(Math.min(s0.x, s1.x), Math.min(s0.y, s1.y), Math.abs(s1.x - s0.x), Math.abs(s1.y - s0.y));
            c.strokeRect(Math.min(s0.x, s1.x), Math.min(s0.y, s1.y), Math.abs(s1.x - s0.x), Math.abs(s1.y - s0.y));
            c.restore();
        }
        if (S.cadOp && S.cadOp.kind === 'stretch' && S.cadOp.phase === 'dest' && S.cadOp.base && S.cadOp.destPt) {
            var sdx = S.cadOp.destPt.x - S.cadOp.base.x, sdy = S.cadOp.destPt.y - S.cadOp.base.y;
            c.save();
            c.strokeStyle = '#2563eb';
            c.lineWidth = 1.3 * px;
            c.setLineDash([5 * px, 4 * px]);
            line(c, S.cadOp.base.x, S.cadOp.base.y, S.cadOp.destPt.x, S.cadOp.destPt.y);
            c.setLineDash([]);
            c.globalAlpha = 0.6;
            var hcs = hairlineCtx(c, px);
            S.cadOp.items.forEach(function (it) { drawObj(hcs, stretchObj(it, S.cadOp.box, sdx, sdy) || it, S.lw); });
            c.restore();
        } else if (S.cadOp && S.cadOp.phase === 'dest' && S.cadOp.base && S.cadOp.destPt) {
            var dxOp = S.cadOp.destPt.x - S.cadOp.base.x;
            var dyOp = S.cadOp.destPt.y - S.cadOp.base.y;
            c.save();
            c.strokeStyle = '#2563eb';
            c.lineWidth = 1.3 * px;
            c.setLineDash([5 * px, 4 * px]);
            line(c, S.cadOp.base.x, S.cadOp.base.y, S.cadOp.destPt.x, S.cadOp.destPt.y);
            c.setLineDash([]);
            c.globalAlpha = 0.88;
            c.translate(dxOp, dyOp);
            var hco = hairlineCtx(c, px);
            S.cadOp.items.forEach(function (it) {
                drawObj(hco, it, S.lw);
                drawSingleObjSelection(c, it, px, false);
            });
            c.restore();
        }

        // 창(Window, 파란 실선) / 걸침(Crossing, 초록 점선) 선택 박스 (PC boxsel + 모바일 touch-box)
        if (S.drag && (S.drag.kind === 'boxsel' || (S.drag.kind === 'touch-box' && S.drag.moved))) {
            var bs = S.drag.start, bc = S.drag.cur;
            var cross = bc.x < bs.x;
            var isSub = !!(S.drag.shift || S.drag.remove);
            var bx = Math.min(bs.x, bc.x), by = Math.min(bs.y, bc.y);
            var bw = Math.abs(bc.x - bs.x), bh = Math.abs(bc.y - bs.y);
            c.save();
            c.strokeStyle = isSub ? '#dc2626' : (cross ? '#16a34a' : '#2563eb'); // 빼기 = 빨강
            c.fillStyle = isSub ? 'rgba(220, 38, 38, 0.14)' : cross ? 'rgba(22, 163, 74, 0.13)' : 'rgba(37, 99, 235, 0.13)';
            c.lineWidth = (isTouchUi() ? 2 : 1.5) * px;
            if (cross) c.setLineDash([6 * px, 4 * px]);
            c.fillRect(bx, by, bw, bh);
            c.strokeRect(bx, by, bw, bh);
            c.restore();
        }

        if (S.hover && (S.tool === 'erase')) {
            c.save();
            c.strokeStyle = '#ef4444';
            c.lineWidth = 1.2 * px;
            c.beginPath();
            c.arc(S.hover.x, S.hover.y, S.eraserSize / 2, 0, Math.PI * 2);
            c.stroke();
            c.restore();
        }
        if (S.drag && S.drag.kind === 'move' && S.drag.grabPt) {
            var gdMove = S.drag.curDelta || { dx: 0, dy: 0 };
            drawGrabSquare(c, S.drag.grabPt.x + gdMove.dx, S.drag.grabPt.y + gdMove.dy, px, S.drag.grabSnapped ? 'snapped' : 'drag');
        } else if (S.cadOp && S.cadOp.phase === 'dest' && S.cadOp.destPt) {
            drawGrabSquare(c, S.cadOp.destPt.x, S.cadOp.destPt.y, px, S.snapMark ? 'snapped' : 'drag');
        } else if (S.grabHover && !S.drag && S.tool === 'select') {
            drawGrabSquare(c, S.grabHover.x, S.grabHover.y, px, 'hover');
        }
        if (S.scaleOp && S.scaleOp.p1) {
            var sp1 = S.scaleOp.p1, sp2 = S.scaleOp.p2 || S.hover;
            c.save();
            c.strokeStyle = '#f97316';
            c.lineWidth = 2 * px;
            c.setLineDash([6 * px, 4 * px]);
            if (sp2) line(c, sp1.x, sp1.y, sp2.x, sp2.y);
            c.setLineDash([]);
            gripSquare(c, sp1.x, sp1.y, px, '#f97316');
            if (sp2) {
                gripSquare(c, sp2.x, sp2.y, px, '#f97316');
                var sd = Math.hypot(sp2.x - sp1.x, sp2.y - sp1.y);
                if (sd > 2 * px) {
                    var slbl = fmt(sd) + 'px' + (mmPerPx() ? ' (' + fmtDistWithUnit(sd) + ')' : '');
                    c.save();
                    c.translate((sp1.x + sp2.x) / 2, (sp1.y + sp2.y) / 2);
                    c.scale(px, px);
                    c.font = '700 12px sans-serif';
                    var twS = c.measureText(slbl).width + 12;
                    c.fillStyle = 'rgba(15,23,42,0.88)';
                    c.fillRect(-twS / 2, -24, twS, 20);
                    c.fillStyle = '#fff';
                    c.textAlign = 'center';
                    c.textBaseline = 'middle';
                    c.fillText(slbl, 0, -14);
                    c.restore();
                }
            }
            c.restore();
        }
        if (S.snapMark) {
            // 끝점 = □, 중간점 = △, 교차점·가이드 = ×
            var m = S.snapMark;
            c.save();
            c.lineWidth = 2 * px;
            if (m.kind === 'mid') {
                c.strokeStyle = '#06b6d4';
                c.beginPath();
                c.moveTo(m.x, m.y - 7 * px);
                c.lineTo(m.x + 6 * px, m.y + 5 * px);
                c.lineTo(m.x - 6 * px, m.y + 5 * px);
                c.closePath();
                c.stroke();
            } else if (m.kind === 'cross') {
                c.strokeStyle = '#ef4444';
                line(c, m.x - 6 * px, m.y - 6 * px, m.x + 6 * px, m.y + 6 * px);
                line(c, m.x - 6 * px, m.y + 6 * px, m.x + 6 * px, m.y - 6 * px);
            } else if (m.kind === 'guide') {
                c.strokeStyle = '#f59e0b';
                line(c, m.x - 6 * px, m.y - 6 * px, m.x + 6 * px, m.y + 6 * px);
                line(c, m.x - 6 * px, m.y + 6 * px, m.x + 6 * px, m.y - 6 * px);
            } else {
                c.strokeStyle = '#f59e0b';
                c.strokeRect(m.x - 6 * px, m.y - 6 * px, 12 * px, 12 * px);
            }
            c.restore();
        }
        drawCropOverlay(c, px);
    }

    // ---------- A4 외곽 자르기 ----------
    var A4_LANDSCAPE = 297 / 210;
    var A4_PORTRAIT = 210 / 297;
    function a4RatioOf(orient) { return orient === 'portrait' ? A4_PORTRAIT : A4_LANDSCAPE; }

    function makeA4CropFit(mode, orient) {
        var W = S.info.refW, H = S.info.refH;
        var ori = orient || (W >= H ? 'landscape' : 'portrait');
        var ratio = a4RatioOf(ori);
        var w, h;
        if (mode === 'out') {
            if (W / H >= ratio) { w = W; h = W / ratio; }
            else { h = H; w = H * ratio; }
        } else {
            // 'in': 도면 안쪽에 들어가는 최대 A4 영역
            if (W / H >= ratio) { h = H; w = H * ratio; }
            else { w = W; h = W / ratio; }
        }
        return { x: (W - w) / 2, y: (H - h) / 2, w: w, h: h, orient: ori, lockA4: true };
    }

    function detectContentA4Crop(orient) {
        var W = S.info.refW, H = S.info.refH;
        var ori = orient || (S.cropRect ? S.cropRect.orient : (W >= H ? 'landscape' : 'portrait'));
        var ratio = a4RatioOf(ori);
        try {
            var maxSide = 800;
            var sc = maxSide / Math.max(W, H);
            var sw = Math.max(2, Math.round(W * sc)), sh = Math.max(2, Math.round(H * sc));
            var tmp = document.createElement('canvas');
            tmp.width = sw; tmp.height = sh;
            var tc = tmp.getContext('2d');
            tc.fillStyle = '#fff';
            tc.fillRect(0, 0, sw, sh);
            tc.drawImage(S.img, 0, 0, sw, sh);
            tc.save();
            tc.scale(sw / W, sh / H);
            S.objs.forEach(function (o) { drawObj(tc, o, S.lw); });
            tc.restore();
            var imgData = tc.getImageData(0, 0, sw, sh).data;
            var bounds = null;
            if (window.BSA && window.BSA.printCrop && typeof window.BSA.printCrop.inkBounds === 'function') {
                bounds = window.BSA.printCrop.inkBounds(imgData, sw, sh, { darkBelow: 238, frameBand: 0.08, frameCover: 0.55 });
            }
            if (!bounds) {
                var x0 = sw, y0 = sh, x1 = -1, y1 = -1;
                for (var py = 0; py < sh; py++) {
                    for (var px2 = 0; px2 < sw; px2++) {
                        var idx = (py * sw + px2) * 4;
                        if ((imgData[idx] * 299 + imgData[idx + 1] * 587 + imgData[idx + 2] * 114) / 1000 < 238) {
                            if (px2 < x0) x0 = px2; if (px2 > x1) x1 = px2;
                            if (py < y0) y0 = py; if (py > y1) y1 = py;
                        }
                    }
                }
                if (x1 > x0 && y1 > y0) bounds = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
            }
            tmp.width = tmp.height = 1;
            if (!bounds || !(bounds.w > 4) || !(bounds.h > 4)) return makeA4CropFit('in', ori);
            var bx = bounds.x / sc, by = bounds.y / sc, bw = bounds.w / sc, bh = bounds.h / sc;
            var pad = Math.max(bw, bh) * 0.035;
            bx -= pad; by -= pad; bw += pad * 2; bh += pad * 2;
            var fw = bw, fh = bh;
            if (fw / fh >= ratio) fh = fw / ratio; else fw = fh * ratio;
            return { x: bx + (bw - fw) / 2, y: by + (bh - fh) / 2, w: fw, h: fh, orient: ori, lockA4: true };
        } catch (_e) {
            return makeA4CropFit('in', ori);
        }
    }

    function cropHandles(cr) {
        var x0 = cr.x, y0 = cr.y, x1 = cr.x + cr.w, y1 = cr.y + cr.h;
        var xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
        return [
            { id: 'nw', x: x0, y: y0, cur: 'nwse-resize' },
            { id: 'n', x: xm, y: y0, cur: 'ns-resize' },
            { id: 'ne', x: x1, y: y0, cur: 'nesw-resize' },
            { id: 'e', x: x1, y: ym, cur: 'ew-resize' },
            { id: 'se', x: x1, y: y1, cur: 'nwse-resize' },
            { id: 's', x: xm, y: y1, cur: 'ns-resize' },
            { id: 'sw', x: x0, y: y1, cur: 'nesw-resize' },
            { id: 'w', x: x0, y: ym, cur: 'ew-resize' }
        ];
    }

    function hitCropHandle(p, extraPx) {
        if (!S || !S.cropActive || !S.cropRect) return null;
        var tol = (extraPx || 14) / S.view.scale;
        var hs = cropHandles(S.cropRect);
        for (var i = 0; i < hs.length; i++) {
            if (Math.hypot(p.x - hs[i].x, p.y - hs[i].y) <= tol) return hs[i];
        }
        var cr = S.cropRect;
        if (p.x >= cr.x && p.x <= cr.x + cr.w && p.y >= cr.y && p.y <= cr.y + cr.h) {
            return { id: 'move', cur: 'move' };
        }
        return null;
    }

    function applyCropDrag(orig, kind, dx, dy) {
        var W = S.info.refW, H = S.info.refH;
        var minSide = Math.max(40, Math.min(W, H) * 0.05);
        var lock = !!orig.lockA4;
        var ratio = a4RatioOf(orig.orient);
        if (kind === 'move') {
            return Object.assign({}, orig, { x: orig.x + dx, y: orig.y + dy });
        }
        var x0 = orig.x, y0 = orig.y, x1 = orig.x + orig.w, y1 = orig.y + orig.h;
        var nx0 = x0, ny0 = y0, nx1 = x1, ny1 = y1;
        if (kind.indexOf('w') >= 0) nx0 = Math.min(x1 - minSide, x0 + dx);
        if (kind.indexOf('e') >= 0) nx1 = Math.max(x0 + minSide, x1 + dx);
        if (kind.indexOf('n') >= 0) ny0 = Math.min(y1 - minSide, y0 + dy);
        if (kind.indexOf('s') >= 0) ny1 = Math.max(y0 + minSide, y1 + dy);
        var w = Math.max(minSide, nx1 - nx0), h = Math.max(minSide, ny1 - ny0);
        if (lock) {
            if (kind === 'n' || kind === 's') {
                w = Math.max(minSide, h * ratio);
                h = w / ratio;
                var cxm = (x0 + x1) / 2;
                nx0 = cxm - w / 2; nx1 = cxm + w / 2;
                if (kind === 'n') ny0 = y1 - h; else ny1 = y0 + h;
            } else if (kind === 'w' || kind === 'e') {
                h = Math.max(minSide, w / ratio);
                w = h * ratio;
                var cym = (y0 + y1) / 2;
                ny0 = cym - h / 2; ny1 = cym + h / 2;
                if (kind === 'w') nx0 = x1 - w; else nx1 = x0 + w;
            } else {
                // 네 모서리: 반대 모서리 고정 + A4 비율 엄격 유지
                if (w / h >= ratio) h = w / ratio; else w = h * ratio;
                if (kind === 'nw') { nx0 = x1 - w; ny0 = y1 - h; nx1 = x1; ny1 = y1; }
                else if (kind === 'ne') { nx0 = x0; ny0 = y1 - h; nx1 = x0 + w; ny1 = y1; }
                else if (kind === 'sw') { nx0 = x1 - w; ny0 = y0; nx1 = x1; ny1 = y0 + h; }
                else if (kind === 'se') { nx0 = x0; ny0 = y0; nx1 = x0 + w; ny1 = y0 + h; }
            }
        }
        return Object.assign({}, orig, { x: nx0, y: ny0, w: nx1 - nx0, h: ny1 - ny0 });
    }

    function countCropOutsideMarkings(cr) {
        if (!S || !cr || !Array.isArray(S.info.markings) || !S.info.markings.length) return 0;
        var out = 0;
        for (var i = 0; i < S.info.markings.length; i++) {
            var m = S.info.markings[i];
            if (m.x < cr.x || m.x > cr.x + cr.w || m.y < cr.y || m.y > cr.y + cr.h) out++;
        }
        return out;
    }

    function drawCropOverlay(c, px) {
        if (!S || !S.cropRect) return;
        var cr = S.cropRect;
        var W = S.info.refW, H = S.info.refH;
        c.save();
        if (S.cropActive) {
            // 바깥 영역 어둡게 마스킹(도면 바깥까지 넓게 덮는다)
            var pad = Math.max(W, H) * 4;
            c.fillStyle = 'rgba(15, 23, 42, 0.48)';
            c.beginPath();
            c.rect(-pad, -pad, W + pad * 2, H + pad * 2);
            c.rect(cr.x, cr.y, cr.w, cr.h);
            c.fill('evenodd');

            // 도면 바깥으로 확장된 흰 여백 미리보기(점선 표시)
            c.strokeStyle = 'rgba(148, 163, 184, 0.8)';
            c.lineWidth = 1.2 * px;
            c.setLineDash([4 * px, 4 * px]);
            c.strokeRect(0, 0, W, H);

            // 3분할 보조선
            c.strokeStyle = 'rgba(37, 99, 235, 0.35)';
            c.lineWidth = 1 * px;
            c.setLineDash([5 * px, 5 * px]);
            line(c, cr.x + cr.w / 3, cr.y, cr.x + cr.w / 3, cr.y + cr.h);
            line(c, cr.x + (cr.w * 2) / 3, cr.y, cr.x + (cr.w * 2) / 3, cr.y + cr.h);
            line(c, cr.x, cr.y + cr.h / 3, cr.x + cr.w, cr.y + cr.h / 3);
            line(c, cr.x, cr.y + (cr.h * 2) / 3, cr.x + cr.w, cr.y + (cr.h * 2) / 3);
            c.setLineDash([]);

            // 기존 마킹 위치 미리보기(범위 안 = 주황, 범위 밖 = 빨강 경고)
            if (S.cropShowMarks && Array.isArray(S.info.markings) && S.info.markings.length) {
                var rPin = 6 * px;
                c.font = '700 ' + (10 * px) + 'px sans-serif';
                c.textAlign = 'left';
                c.textBaseline = 'middle';
                for (var mi = 0; mi < S.info.markings.length; mi++) {
                    var mk = S.info.markings[mi];
                    var inside = mk.x >= cr.x && mk.x <= cr.x + cr.w && mk.y >= cr.y && mk.y <= cr.y + cr.h;
                    c.beginPath();
                    c.arc(mk.x, mk.y, rPin, 0, Math.PI * 2);
                    c.fillStyle = inside ? 'rgba(249, 115, 22, 0.88)' : 'rgba(239, 68, 68, 0.95)';
                    c.fill();
                    c.lineWidth = 1.6 * px;
                    c.strokeStyle = '#fff';
                    c.stroke();
                    if (mk.no) {
                        c.fillStyle = inside ? '#c2410c' : '#b91c1c';
                        c.fillText(mk.no, mk.x + rPin + 2 * px, mk.y);
                    }
                }
            }

            // A4 테두리
            c.strokeStyle = '#2563eb';
            c.lineWidth = 2.4 * px;
            c.strokeRect(cr.x, cr.y, cr.w, cr.h);

            // 8개 핸들
            var hs = cropHandles(cr);
            var hSz = (isTouchUi() ? 14 : 10) * px;
            for (var hi = 0; hi < hs.length; hi++) {
                var hh = hs[hi];
                c.fillStyle = '#fff';
                c.strokeStyle = '#2563eb';
                c.lineWidth = 2 * px;
                c.fillRect(hh.x - hSz / 2, hh.y - hSz / 2, hSz, hSz);
                c.strokeRect(hh.x - hSz / 2, hh.y - hSz / 2, hSz, hSz);
            }

            // 상단 비율 배지
            var badge = (cr.lockA4 ? (cr.orient === 'portrait' ? 'A4 세로 (210:297)' : 'A4 가로 (297:210)') : '자유 자르기')
                + ' · ' + Math.round(cr.w) + '×' + Math.round(cr.h);
            c.save();
            c.translate(cr.x + cr.w / 2, cr.y - 12 * px);
            c.scale(px, px);
            c.font = '700 12px sans-serif';
            var twC = c.measureText(badge).width + 14;
            c.fillStyle = 'rgba(37, 99, 235, 0.92)';
            c.fillRect(-twC / 2, -16, twC, 22);
            c.fillStyle = '#fff';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(badge, 0, -5);
            c.restore();
        } else {
            // 자르기 설정된 채 일반 편집 중일 때: 은은한 점선으로 자르기 경계만 표시
            c.strokeStyle = 'rgba(124, 58, 237, 0.85)';
            c.lineWidth = 2 * px;
            c.setLineDash([8 * px, 6 * px]);
            c.strokeRect(cr.x, cr.y, cr.w, cr.h);
            c.setLineDash([]);
        }
        c.restore();
    }

    function syncCropBar() {
        if (!cropBarEl || !root) return;
        var cropBtn = root.querySelector('[data-act="toggleCrop"]');
        if (cropBtn) {
            cropBtn.classList.toggle('on', !!(S && S.cropActive));
            cropBtn.classList.toggle('has', !!(S && !S.cropActive && S.cropRect));
        }
        if (!S || !S.cropActive || !S.cropRect) {
            cropBarEl.hidden = true;
            return;
        }
        var cr = S.cropRect;
        var scaleVal = Math.max(S.info.refW, S.info.refH) / Math.max(cr.w, cr.h);
        var outCnt = countCropOutsideMarkings(cr);
        var markCount = (S.info.markings && S.info.markings.length) || 0;
        cropBarEl.innerHTML =
            '<button type="button" data-ca="land" class="' + (cr.orient !== 'portrait' ? 'on' : '') + '">가로 A4</button>' +
            '<button type="button" data-ca="port" class="' + (cr.orient === 'portrait' ? 'on' : '') + '">세로 A4</button>' +
            '<label title="A4 비율(297:210)을 유지한 채 크기 조절"><input type="checkbox" data-ca="lock"' + (cr.lockA4 ? ' checked' : '') + '>A4 고정</label>' +
            '<span class="bde-crop-sep"></span>' +
            '<button type="button" data-ca="fitIn" title="현재 도면 안쪽에 딱 맞는 최대 A4 영역">안쪽 맞춤</button>' +
            '<button type="button" data-ca="fitOut" title="도면 전체가 잘리지 않게 흰 여백을 더해 A4 비율 맞추기">바깥 맞춤</button>' +
            '<button type="button" data-ca="fitInk" title="도면 외곽 여백을 자동 감지해 A4 비율로 맞추기">내용 자동</button>' +
            (markCount > 0 ? '<label title="현재 층 마킹 위치를 도면 위에 표시"><input type="checkbox" data-ca="marks"' + (S.cropShowMarks ? ' checked' : '') + '>마킹(' + markCount + ')</label>' : '') +
            '<span class="bde-crop-sep"></span>' +
            '<span class="bde-crop-info">배율 ' + scaleVal.toFixed(2) + '×</span>' +
            (outCnt > 0 ? '<span class="bde-crop-warn" title="자르기 영역 바깥에 있는 마킹 개수">⚠ 범위 밖 ' + outCnt + '개</span>' : '') +
            '<button type="button" data-ca="done" title="자르기 영역을 유지하고 일반 편집으로 돌아갑니다">영역 유지</button>' +
            '<button type="button" class="ok" data-ca="saveNow" title="이 A4 영역으로 도면을 자르고 마킹 위치도 맞춰 저장합니다">바로 저장</button>' +
            '<button type="button" class="danger" data-ca="clear" title="A4 자르기를 취소합니다">해제</button>';
        cropBarEl.hidden = false;
    }

    function toggleCropMode(forceOn) {
        if (!S) return;
        var next = forceOn != null ? !!forceOn : !S.cropActive;
        if (next) {
            if (S.cfgOpen) setCfgOpen(false);
            if (S.polyDraft) finishPolyDraft(false);
            S.scaleOp = null;
            S.cadOp = null;
            syncScaleButton();
            clearSelection();
            renderProps();
            if (!S.cropRect) S.cropRect = makeA4CropFit('in');
            S.cropActive = true;
            setStatusText('[A4 자르기] 파란 테두리 안을 끌어 이동 · 모서리/변 핸들로 A4 비율 크기 조절 · 화살표 미세 이동', true);
        } else {
            S.cropActive = false;
            setStatusText(S.cropRect ? 'A4 자르기 영역이 설정됨 — 「저장」 시 도면 자르기·마킹 보정이 함께 적용됩니다' : '', false);
        }
        syncCropBar();
        syncTouchBar();
        requestDraw();
    }

    function onCropBarClick(e) {
        if (!S || !S.cropRect) return;
        var b = e.target.closest('button[data-ca]');
        if (!b) return;
        var ca = b.getAttribute('data-ca');
        var cr = S.cropRect;
        if (ca === 'land' || ca === 'port') {
            var ori = ca === 'port' ? 'portrait' : 'landscape';
            var ratio = a4RatioOf(ori);
            var cx = cr.x + cr.w / 2, cy = cr.y + cr.h / 2;
            var area = cr.w * cr.h;
            var nw = Math.sqrt(area * ratio), nh = nw / ratio;
            S.cropRect = { x: cx - nw / 2, y: cy - nh / 2, w: nw, h: nh, orient: ori, lockA4: cr.lockA4 };
            syncCropBar();
            requestDraw();
        } else if (ca === 'fitIn') {
            S.cropRect = makeA4CropFit('in', cr.orient);
            S.cropRect.lockA4 = cr.lockA4;
            syncCropBar();
            requestDraw();
        } else if (ca === 'fitOut') {
            S.cropRect = makeA4CropFit('out', cr.orient);
            S.cropRect.lockA4 = cr.lockA4;
            fitView();
            syncCropBar();
            requestDraw();
        } else if (ca === 'fitInk') {
            S.cropRect = detectContentA4Crop(cr.orient);
            S.cropRect.lockA4 = cr.lockA4;
            syncCropBar();
            requestDraw();
        } else if (ca === 'done') {
            toggleCropMode(false);
        } else if (ca === 'clear') {
            S.cropRect = null;
            S.cropActive = false;
            syncCropBar();
            syncTouchBar();
            setStatusText('', false);
            requestDraw();
        } else if (ca === 'saveNow') {
            save();
        }
    }

    function onCropBarChange(e) {
        if (!S || !S.cropRect) return;
        var el = e.target;
        var ca = el.getAttribute('data-ca');
        if (ca === 'lock') {
            S.cropRect.lockA4 = !!el.checked;
            if (S.cropRect.lockA4) {
                var cr = S.cropRect;
                var ratio = a4RatioOf(cr.orient);
                var cx = cr.x + cr.w / 2, cy = cr.y + cr.h / 2;
                var nh = cr.w / ratio;
                S.cropRect = Object.assign({}, cr, { x: cx - cr.w / 2, y: cy - nh / 2, h: nh });
            }
            syncCropBar();
            requestDraw();
        } else if (ca === 'marks') {
            S.cropShowMarks = !!el.checked;
            requestDraw();
        }
    }
    function drawGrabSquare(c, x, y, px, state) {
        c.save();
        c.setLineDash([]);
        if (state === 'snapped') {
            var s1 = 16 * px, s2 = 10 * px;
            c.fillStyle = 'rgba(16,185,129,0.16)';
            c.strokeStyle = '#10b981';
            c.lineWidth = 2.4 * px;
            c.fillRect(x - s1 / 2, y - s1 / 2, s1, s1);
            c.strokeRect(x - s1 / 2, y - s1 / 2, s1, s1);
            c.strokeStyle = '#f59e0b';
            c.lineWidth = 2 * px;
            c.strokeRect(x - s2 / 2, y - s2 / 2, s2, s2);
        } else {
            var sz = (state === 'drag' ? 13 : 12) * px;
            var col = state === 'drag' ? '#2563eb' : '#0ea5e9';
            c.fillStyle = state === 'drag' ? 'rgba(37,99,235,0.18)' : 'rgba(14,165,233,0.14)';
            c.strokeStyle = col;
            c.lineWidth = (state === 'drag' ? 2.4 : 2) * px;
            c.fillRect(x - sz / 2, y - sz / 2, sz, sz);
            c.strokeRect(x - sz / 2, y - sz / 2, sz, sz);
            c.fillStyle = col;
            c.beginPath();
            c.arc(x, y, (state === 'drag' ? 2.5 : 2) * px, 0, Math.PI * 2);
            c.fill();
        }
        c.restore();
    }
    function gripSquare(c, x, y, px, color) {
        c.save();
        c.setLineDash([]);
        c.fillStyle = '#fff';
        c.strokeStyle = color;
        c.lineWidth = 1.8 * px;
        var s = (isTouchUi() ? 13 : 10) * px;
        c.fillRect(x - s / 2, y - s / 2, s, s);
        c.strokeRect(x - s / 2, y - s / 2, s, s);
        c.restore();
    }
    function handleDot(c, x, y, px, color) {
        c.save();
        c.setLineDash([]);
        c.fillStyle = '#fff';
        c.strokeStyle = color;
        c.lineWidth = 2 * px;
        c.beginPath();
        c.arc(x, y, (isTouchUi() ? 9.5 : 7) * px, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.restore();
    }

    // ---------- 개체 판정 ----------
    function syncHiddenMasks() {
        if (!S || !S.dxfModel) return;
        var hm = S.dxfModel.hiddenMask, ht = S.dxfModel.hiddenTexts;
        if (hm) { hm.fill(0); S.hiddenLines.forEach(function (i) { if (i >= 0 && i < hm.length) hm[i] = 1; }); }
        if (ht) { ht.fill(0); S.hiddenTexts.forEach(function (i) { if (i >= 0 && i < ht.length) ht[i] = 1; }); }
        S.dxfModel._rev = (S.dxfModel._rev || 0) + 1;
    }
    function syncSingleSel() {
        if (!S) return;
        S.sel = (S.selSet.size === 1 && S.cadSel.lines.size === 0 && S.cadSel.texts.size === 0)
            ? Array.from(S.selSet)[0]
            : -1;
    }
    function clearSelection() {
        if (!S) return;
        S.selSet.clear();
        S.cadSel.lines.clear();
        S.cadSel.texts.clear();
        S.sel = -1;
        S.gsel = -1;
        S.picked = false;
        S.propsExpanded = false;
        if (S.touchMode === 'move' || S.touchMode === 'boxSub') S.touchMode = 'pan';
    }
    /**
     * 2026-12-17 캐드식 고르기: 클릭·드래그로 고른 것은 계속 쌓이고, Shift면 빠진다. 다 풀기 = Esc.
     * 그리기·붙여넣기 뒤 저절로 선택된 것(S.picked=false)에는 쌓지 않고 새로 고른다 — 방금 그린 것이 딸려 지워지지 않게.
     */
    function beginPick() {
        if (!S.picked) clearSelection();
        S.gsel = -1;
        S.picked = true;
    }
    function applyPick(objIdx, lineIdx, textIdx, remove) {
        if (!remove) beginPick();
        var op = remove ? 'delete' : 'add';
        (objIdx || []).forEach(function (i) { S.selSet[op](i); });
        (lineIdx || []).forEach(function (i) { S.cadSel.lines[op](i); });
        (textIdx || []).forEach(function (i) { S.cadSel.texts[op](i); });
        syncSingleSel();
        if (remove && !hasSelection()) {
            S.picked = false;
            S.propsExpanded = false;
            if (S.touchMode === 'move' || S.touchMode === 'boxSub') S.touchMode = 'pan';
        }
    }
    function hasSelection() {
        return !!(S && (S.selSet.size > 0 || S.cadSel.lines.size > 0 || S.cadSel.texts.size > 0));
    }
    function totalSelectedCount() {
        return S ? (S.selSet.size + S.cadSel.lines.size + S.cadSel.texts.size) : 0;
    }
    function rectCorners(o) {
        var a = ((o.rot || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
        var hw = o.w / 2, hh = o.h / 2;
        return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(function (pt) {
            return [o.x + pt[0] * ca - pt[1] * sa, o.y + pt[0] * sa + pt[1] * ca];
        });
    }
    function objBox(o) {
        if (o.t === 'text') {
            ctx2d.save();
            ctx2d.font = (o.cadText ? '' : '600 ') + o.size + 'px "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
            var w = ctx2d.measureText(o.text).width;
            ctx2d.restore();
            return { w: Math.max(w, o.size * 0.6), h: o.size * 1.2 };
        }
        return { w: o.w, h: o.h };
    }
    function eraseBounds(o) {
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        o.pts.forEach(function (p) {
            minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
            minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
        });
        return { x: minX - o.w / 2, y: minY - o.w / 2, w: maxX - minX + o.w, h: maxY - minY + o.w };
    }
    function objBounds(o) {
        if (o.t === 'line' || o.t === 'wall') {
            var pad = o.t === 'wall' ? o.th / 2 : 0;
            return { x0: Math.min(o.x1, o.x2) - pad, y0: Math.min(o.y1, o.y2) - pad, x1: Math.max(o.x1, o.x2) + pad, y1: Math.max(o.y1, o.y2) + pad };
        }
        if (o.t === 'rect') {
            var rc = rectCorners(o);
            return {
                x0: Math.min(rc[0][0], rc[1][0], rc[2][0], rc[3][0]),
                y0: Math.min(rc[0][1], rc[1][1], rc[2][1], rc[3][1]),
                x1: Math.max(rc[0][0], rc[1][0], rc[2][0], rc[3][0]),
                y1: Math.max(rc[0][1], rc[1][1], rc[2][1], rc[3][1])
            };
        }
        if (o.t === 'poly' || o.t === 'fill') {
            var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            (o.pts || []).forEach(function (pt) {
                if (pt[0] < x0) x0 = pt[0]; if (pt[0] > x1) x1 = pt[0];
                if (pt[1] < y0) y0 = pt[1]; if (pt[1] > y1) y1 = pt[1];
            });
            return { x0: x0, y0: y0, x1: x1, y1: y1 };
        }
        if (o.t === 'erase') {
            var eb = eraseBounds(o);
            return { x0: eb.x, y0: eb.y, x1: eb.x + eb.w, y1: eb.y + eb.h };
        }
        var b = objBox(o);
        var a = ((o.rot || 0) * Math.PI) / 180, ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
        var hw = (b.w * ca + b.h * sa) / 2, hh = (b.w * sa + b.h * ca) / 2;
        return { x0: o.x - hw, y0: o.y - hh, x1: o.x + hw, y1: o.y + hh };
    }
    function toLocal(o, p) {
        var a = (-(o.rot || 0) * Math.PI) / 180;
        var dx = p.x - o.x, dy = p.y - o.y;
        return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
    }
    function segDist(p, x1, y1, x2, y2) {
        var dx = x2 - x1, dy = y2 - y1;
        var L = dx * dx + dy * dy;
        var t = L ? Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / L)) : 0;
        return Math.hypot(p.x - (x1 + t * dx), p.y - (y1 + t * dy));
    }
    function pointInPolyPts(pts, px, py) {
        var inside = false;
        for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
            if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-15) + xi)) inside = !inside;
        }
        return inside;
    }
    function segBoxHit(x1, y1, x2, y2, bx0, by0, bx1, by1) {
        var V = vecApi();
        if (V && V.segIntersectsRect) return V.segIntersectsRect(x1, y1, x2, y2, bx0, by0, bx1, by1);
        var sx0 = Math.min(x1, x2), sx1 = Math.max(x1, x2), sy0 = Math.min(y1, y2), sy1 = Math.max(y1, y2);
        return !(sx1 < bx0 || sx0 > bx1 || sy1 < by0 || sy0 > by1);
    }
    function hitObj(o, p, tol) {
        if (o.t === 'sym' || o.t === 'text') {
            var b = objBox(o);
            var l = toLocal(o, p);
            return Math.abs(l.x) <= b.w / 2 + tol && Math.abs(l.y) <= b.h / 2 + tol;
        }
        if (o.t === 'line') return segDist(p, o.x1, o.y1, o.x2, o.y2) <= (o.lw || S.lw) / 2 + tol;
        if (o.t === 'rect') {
            var rc = rectCorners(o);
            var rt = (o.lw || S.lw) / 2 + tol;
            for (var ri = 0; ri < 4; ri++) {
                var a = rc[ri], b2 = rc[(ri + 1) % 4];
                if (segDist(p, a[0], a[1], b2[0], b2[1]) <= rt) return true;
            }
            return false;
        }
        if (o.t === 'poly') {
            var pts = o.pts || [];
            var ptTol = (o.lw || S.lw) / 2 + tol;
            var segN = o.closed ? pts.length : pts.length - 1;
            for (var pi = 0; pi < segN; pi++) {
                var pa = pts[pi], pb = pts[(pi + 1) % pts.length];
                if (segDist(p, pa[0], pa[1], pb[0], pb[1]) <= ptTol) return true;
            }
            return false;
        }
        if (o.t === 'fill') {
            var fpts = o.pts || [];
            if (fpts.length >= 3 && pointInPolyPts(fpts, p.x, p.y)) return true;
            for (var fi = 0; fi < fpts.length; fi++) {
                var fa = fpts[fi], fb = fpts[(fi + 1) % fpts.length];
                if (segDist(p, fa[0], fa[1], fb[0], fb[1]) <= tol) return true;
            }
            return false;
        }
        if (o.t === 'wall') return segDist(p, o.x1, o.y1, o.x2, o.y2) <= o.th / 2 + tol;
        if (o.t === 'erase') {
            for (var i = 0; i < o.pts.length; i++) {
                var ea = o.pts[i], eb2 = o.pts[Math.min(i + 1, o.pts.length - 1)];
                if (segDist(p, ea[0], ea[1], eb2[0], eb2[1]) <= o.w / 2 + tol) return true;
            }
        }
        return false;
    }
    function objInBox(o, box, mode) {
        var b = objBounds(o);
        if (mode === 'window') return b.x0 >= box.x0 && b.x1 <= box.x1 && b.y0 >= box.y0 && b.y1 <= box.y1;
        if (b.x1 < box.x0 || b.x0 > box.x1 || b.y1 < box.y0 || b.y0 > box.y1) return false;
        if (b.x0 >= box.x0 && b.x1 <= box.x1 && b.y0 >= box.y0 && b.y1 <= box.y1) return true;
        // 선 굵기·벽 두께까지 — 눈에 보이는 부분이 조금이라도 닿으면 걸침
        var hw = o.t === 'wall' ? (o.th || 0) / 2 : ((o.t === 'line' || o.t === 'rect' || o.t === 'poly') ? (o.lw || S.lw || 0) / 2 : 0);
        if (hw > 0) box = { x0: box.x0 - hw, y0: box.y0 - hw, x1: box.x1 + hw, y1: box.y1 + hw };
        if (o.t === 'line' || o.t === 'wall') return segBoxHit(o.x1, o.y1, o.x2, o.y2, box.x0, box.y0, box.x1, box.y1);
        if (o.t === 'rect') {
            var rc = rectCorners(o);
            for (var i = 0; i < 4; i++) if (segBoxHit(rc[i][0], rc[i][1], rc[(i + 1) % 4][0], rc[(i + 1) % 4][1], box.x0, box.y0, box.x1, box.y1)) return true;
            return false;
        }
        if (o.t === 'poly' || o.t === 'fill') {
            var pts = o.pts || [];
            var segN = (o.closed || o.t === 'fill') ? pts.length : pts.length - 1;
            for (var k = 0; k < segN; k++) if (segBoxHit(pts[k][0], pts[k][1], pts[(k + 1) % pts.length][0], pts[(k + 1) % pts.length][1], box.x0, box.y0, box.x1, box.y1)) return true;
            if (o.t === 'fill' && pts.length >= 3 && pointInPolyPts(pts, (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2)) return true;
            return false;
        }
        return true;
    }
    function hitTest(p, tolPx) {
        var tol = (tolPx || 7) / S.view.scale;
        for (var i = S.objs.length - 1; i >= 0; i--) if (hitObj(S.objs[i], p, tol)) return i;
        return -1;
    }
    function hitHandleOnObj(o, p, r) {
        if (!o) return null;
        if (o.t === 'sym') {
            var l = toLocal(o, p);
            if (Math.hypot(l.x - o.w / 2, l.y - o.h / 2) <= r) return 'resize';
            if (Math.hypot(l.x, l.y - (-o.h / 2 - 22 / S.view.scale)) <= r) return 'rotate';
        } else if (o.t === 'rect') {
            var rc = rectCorners(o);
            for (var ci = 0; ci < 4; ci++) {
                if (Math.hypot(p.x - rc[ci][0], p.y - rc[ci][1]) <= r) return 'c' + ci;
            }
            var lr = toLocal(o, p);
            if (Math.hypot(lr.x, lr.y - (-o.h / 2 - 22 / S.view.scale)) <= r) return 'rotate';
        } else if (o.t === 'line' || o.t === 'wall') {
            if (Math.hypot(p.x - o.x1, p.y - o.y1) <= r) return 'p1';
            if (Math.hypot(p.x - o.x2, p.y - o.y2) <= r) return 'p2';
        } else if (o.t === 'poly' && o.pts && o.pts.length <= 64) {
            for (var vi = 0; vi < o.pts.length; vi++) {
                if (Math.hypot(p.x - o.pts[vi][0], p.y - o.pts[vi][1]) <= r) return 'v' + vi;
            }
        }
        return null;
    }
    /** 선택된 개체의 손잡이: { target:'obj'|'cad', h: string } | null */
    function hitHandle(p, tolPx) {
        var r = (tolPx || 11) / S.view.scale;
        if (S.selSet.size === 1 && S.cadSel.lines.size === 0 && S.cadSel.texts.size === 0) {
            var h = hitHandleOnObj(S.objs[S.sel], p, r);
            if (h) return { target: 'obj', h: h };
        }
        if (S.cadSel.lines.size === 1 && S.selSet.size === 0 && S.cadSel.texts.size === 0 && S.dxfModel) {
            var V = vecApi();
            var idx = Array.from(S.cadSel.lines)[0];
            var ent = V && V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'line', idx, S.lw);
            if (ent && (ent.t === 'line' || ent.t === 'rect' || ent.t === 'poly')) {
                var hc = hitHandleOnObj(ent, p, r);
                if (hc) return { target: 'cad', h: hc };
            }
        }
        return null;
    }

    // ---------- 가이드선 ----------
    function guideDir(g) {
        var dx = g.x2 - g.x1, dy = g.y2 - g.y1, L = Math.hypot(dx, dy) || 1;
        return { x: dx / L, y: dy / L };
    }
    function guideDist(g, p) { var d = guideDir(g); return Math.abs((p.x - g.x1) * d.y - (p.y - g.y1) * d.x); }
    function guideProject(g, p) {
        var d = guideDir(g);
        var t = (p.x - g.x1) * d.x + (p.y - g.y1) * d.y;
        return { x: g.x1 + d.x * t, y: g.y1 + d.y * t };
    }
    /** 무한 직선 a1-a2 와 b1-b2 의 교점(평행이면 null) */
    function lineCross(a1, a2, b1, b2) {
        var d1x = a2.x - a1.x, d1y = a2.y - a1.y, d2x = b2.x - b1.x, d2y = b2.y - b1.y;
        var den = d1x * d2y - d1y * d2x;
        if (Math.abs(den) <= 1e-9 * (Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y) || 1)) return null;
        var t = ((b1.x - a1.x) * d2y - (b1.y - a1.y) * d2x) / den;
        return { x: a1.x + d1x * t, y: a1.y + d1y * t };
    }
    function gA(g) { return { x: g.x1, y: g.y1 }; }
    function gB(g) { return { x: g.x2, y: g.y2 }; }
    function hitGuide(p, tolPx) {
        var tol = (tolPx || 6) / S.view.scale, best = -1, bd = tol;
        S.guides.forEach(function (g, i) { var d = guideDist(g, p); if (d <= bd) { bd = d; best = i; } });
        return best;
    }

    /**
     * 붙일 점 찾기(우선순위): 편집 개체 끝점/중간점 → CAD 도면 끝점/교차점/중간점 → 가이드선 교차점 → 가이드선 위.
     * skipSet = 빼고 볼 개체 인덱스 또는 Set, skipGuide = 빼고 볼 가이드. 없으면 null.
     */
    function findSnap(p, skipSet, skipGuide) {
        var tol = 12 / S.view.scale, best = null, bd = tol;
        var isSkipped = function (i) {
            if (skipSet == null || skipSet === -1) return false;
            if (typeof skipSet.has === 'function') return skipSet.has(i);
            return i === skipSet;
        };
        var considerPt = function (qx, qy, kind, scalePenalty) {
            var d = Math.hypot(p.x - qx, p.y - qy) * (scalePenalty || 1);
            if (d < bd) { bd = d; best = { x: qx, y: qy, kind: kind }; }
        };
        S.objs.forEach(function (o, i) {
            if (isSkipped(i)) return;
            if (o.t === 'wall' || o.t === 'line') {
                considerPt(o.x1, o.y1, 'end', 1);
                considerPt(o.x2, o.y2, 'end', 1);
                considerPt((o.x1 + o.x2) / 2, (o.y1 + o.y2) / 2, 'mid', 1.15);
            } else if (o.t === 'rect') {
                var rc = rectCorners(o);
                for (var ri = 0; ri < 4; ri++) {
                    var a = rc[ri], b = rc[(ri + 1) % 4];
                    considerPt(a[0], a[1], 'end', 1);
                    considerPt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 'mid', 1.15);
                }
            } else if (o.t === 'poly' && o.pts) {
                var lim = Math.min(o.pts.length, 64);
                for (var pi = 0; pi < lim; pi++) {
                    considerPt(o.pts[pi][0], o.pts[pi][1], 'end', 1);
                    if (pi + 1 < lim || (o.closed && lim >= 2)) {
                        var nxt = o.pts[(pi + 1) % o.pts.length];
                        considerPt((o.pts[pi][0] + nxt[0]) / 2, (o.pts[pi][1] + nxt[1]) / 2, 'mid', 1.15);
                    }
                }
            } else if (o.t === 'sym' && o.k !== 'wipe') {
                var symS = SYMBOLS[o.k];
                var radS = ((o.rot || 0) * Math.PI) / 180, caS = Math.cos(radS), saS = Math.sin(radS);
                [-0.5, 0, 0.5].forEach(function (fx) {
                    [-0.5, 0, 0.5].forEach(function (fy) {
                        var lx = fx * o.w, ly = fy * o.h;
                        var qx = o.x + lx * caS - ly * saS;
                        var qy = o.y + lx * saS + ly * caS;
                        var isCorner = (fx !== 0 && fy !== 0);
                        var isCenterHinge = (symS && symS.cutAt === 'center' && fy === 0 && fx !== 0);
                        if (isCorner || isCenterHinge) considerPt(qx, qy, 'end', 1);
                        else if (fx === 0 && fy === 0) considerPt(qx, qy, 'mid', 1.2);
                        else considerPt(qx, qy, 'mid', 1.12);
                    });
                });
            } else if (o.t === 'text') {
                considerPt(o.x, o.y, 'mid', 1.2);
            }
        });
        if (S.dxfModel) {
            var V = vecApi();
            var ds = V && V.findDxfSnap && V.findDxfSnap(S.dxfModel, S.info.refW, S.info.refH, p, tol, S.hiddenLines);
            if (ds) {
                var d = Math.hypot(p.x - ds.x, p.y - ds.y) * (ds.kind === 'end' ? 1 : (ds.kind === 'cross' ? 1.05 : 1.15));
                if (d < bd) { bd = d; best = ds; }
            }
        }
        if (best) return best;
        var G = S.guides;
        for (var i = 0; i < G.length; i++) {
            if (i === skipGuide) continue;
            for (var j = i + 1; j < G.length; j++) {
                if (j === skipGuide) continue;
                var q = lineCross(gA(G[i]), gB(G[i]), gA(G[j]), gB(G[j]));
                if (!q) continue;
                var d2 = Math.hypot(p.x - q.x, p.y - q.y);
                if (d2 < bd) { bd = d2; best = { x: q.x, y: q.y, kind: 'cross' }; }
            }
        }
        if (best) return best;
        bd = 10 / S.view.scale;
        G.forEach(function (g, gi) {
            if (gi === skipGuide) return;
            var dd = guideDist(g, p);
            if (dd < bd) { bd = dd; var r = guideProject(g, p); best = { x: r.x, y: r.y, kind: 'guide' }; }
        });
        return best;
    }

    /**
     * 점 붙이기. from이 있으면(끌어 그리는 중) 각도 붙이기도 같이 — 각도 방향 그대로 가이드선과 만나는 점에 붙는다.
     * free(Alt)면 아무 데도 안 붙음(각도 붙이기만).
     */
    function snapPoint(p, skipSet, from, shift, free) {
        S.snapMark = null;
        var isFree = free || !S.snapEnabled;
        if (!isFree) {
            var s = findSnap(p, skipSet, -1);
            if (s && s.kind !== 'guide') { S.snapMark = s; return s; }
        }
        var q = from ? orthoPoint(from, p, shift) : p;
        if (isFree) return q;
        var tol = 10 / S.view.scale, best = null, bd = tol;
        S.guides.forEach(function (g) {
            var d = guideDist(g, q);
            if (d >= bd) return;
            var r = null;
            if (from && q !== p) {
                r = lineCross(from, q, gA(g), gB(g));
                if (r && Math.hypot(r.x - q.x, r.y - q.y) > tol * 3) r = null; // 거의 나란하면 각도보다 가이드 우선
            }
            if (!r) r = guideProject(g, q);
            bd = d;
            best = { x: r.x, y: r.y, kind: 'guide' };
        });
        if (best) { S.snapMark = best; return best; }
        return q;
    }

    /** 옮길 때 붙일 기준점들(선·벽 = 양 끝·가운데, 네모·기호 = 가운데·모서리·변 가운데, 폴리선 = 꼭짓점, 글자 = 가운데) */
    function keyPoints(o) {
        if (o.t === 'line' || o.t === 'wall') {
            return [{ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }, { x: (o.x1 + o.x2) / 2, y: (o.y1 + o.y2) / 2 }];
        }
        if (o.t === 'text') {
            var tb = objBox(o);
            var at = ((o.rot || 0) * Math.PI) / 180, cat = Math.cos(at), sat = Math.sin(at);
            var outT = [];
            [-0.5, 0, 0.5].forEach(function (fx) {
                [-0.5, 0, 0.5].forEach(function (fy) {
                    var lx = fx * tb.w, ly = fy * tb.h;
                    outT.push({ x: o.x + lx * cat - ly * sat, y: o.y + lx * sat + ly * cat });
                });
            });
            return outT;
        }
        if (o.t === 'sym' || o.t === 'rect') {
            var a = ((o.rot || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
            var out = [];
            [-0.5, 0, 0.5].forEach(function (fx) {
                [-0.5, 0, 0.5].forEach(function (fy) {
                    var lx = fx * o.w, ly = fy * o.h;
                    out.push({ x: o.x + lx * ca - ly * sa, y: o.y + lx * sa + ly * ca });
                });
            });
            return out;
        }
        if ((o.t === 'poly' || o.t === 'fill') && o.pts) {
            var pts = o.pts, res = [];
            var step = Math.max(1, Math.floor(pts.length / 24));
            for (var i = 0; i < pts.length; i += step) res.push({ x: pts[i][0], y: pts[i][1] });
            if (pts.length >= 2 && pts.length <= 24) {
                var segLim = o.closed ? pts.length : pts.length - 1;
                for (var si = 0; si < segLim; si++) {
                    var pa = pts[si], pb = pts[(si + 1) % pts.length];
                    res.push({ x: (pa[0] + pb[0]) / 2, y: (pa[1] + pb[1]) / 2 });
                }
            }
            return res;
        }
        return [];
    }
    /** 잡은 점 주변에서 가장 가까운 기준점(끝점·모서리·중간점·문 경첩 등) 찾기 */
    function findNearestGrabPoint(objs, p, maxDist) {
        var best = null, bd = maxDist;
        var cap = Math.min(objs.length, 64);
        for (var i = 0; i < cap; i++) {
            var o = objs[i];
            if (!o) continue;
            var kps = keyPoints(o);
            for (var j = 0; j < kps.length; j++) {
                var kp = kps[j];
                var d = Math.hypot(kp.x - p.x, kp.y - p.y);
                if (d < bd) { bd = d; best = { x: kp.x, y: kp.y, snappedToKey: true }; }
            }
        }
        return best;
    }
    /** 개체 목록(옮기기 전)을 dx,dy 옮길 때 기준점 하나가 끝점·가이드에 붙도록 고친 이동량 */
    function snapMoveDeltaList(objs, dx, dy, skipSet, free) {
        S.snapMark = null;
        if (free || !S.snapEnabled) return { dx: dx, dy: dy };
        var best = null, bd = Infinity;
        var cap = Math.min(objs.length, 32);
        for (var i = 0; i < cap; i++) {
            keyPoints(objs[i]).forEach(function (kp) {
                var pt = { x: kp.x + dx, y: kp.y + dy };
                var s = findSnap(pt, skipSet, -1);
                if (!s) return;
                var d = Math.hypot(s.x - pt.x, s.y - pt.y) * (s.kind === 'guide' ? 1.2 : 1);
                if (d < bd) { bd = d; best = { s: s, pt: pt }; }
            });
        }
        if (!best) return { dx: dx, dy: dy };
        S.snapMark = best.s;
        return { dx: dx + best.s.x - best.pt.x, dy: dy + best.s.y - best.pt.y };
    }
    function snapMoveDelta(o, dx, dy, skipSet, free) {
        return snapMoveDeltaList([o], dx, dy, skipSet, free);
    }
    function translateObj(o, dx, dy) {
        if (o.t === 'sym' || o.t === 'text' || o.t === 'rect') { o.x += dx; o.y += dy; }
        else if (o.t === 'line' || o.t === 'wall') { o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; }
        else if (o.t === 'poly' || o.t === 'fill' || o.t === 'erase') o.pts = o.pts.map(function (q) { return [q[0] + dx, q[1] + dy]; });
    }
    function rotatePtAround(x, y, cx, cy, ca, sa) {
        var dx = x - cx, dy = y - cy;
        return [cx + dx * ca - dy * sa, cy + dx * sa + dy * ca];
    }
    function rotateObjAround(o, cx, cy, deg) {
        var rad = (deg * Math.PI) / 180, ca = Math.cos(rad), sa = Math.sin(rad);
        if (o.t === 'sym' || o.t === 'text' || o.t === 'rect') {
            var p = rotatePtAround(o.x, o.y, cx, cy, ca, sa);
            o.x = p[0]; o.y = p[1];
            o.rot = (((o.rot || 0) + deg) % 360 + 360) % 360;
        } else if (o.t === 'line' || o.t === 'wall') {
            var p1 = rotatePtAround(o.x1, o.y1, cx, cy, ca, sa);
            var p2 = rotatePtAround(o.x2, o.y2, cx, cy, ca, sa);
            o.x1 = p1[0]; o.y1 = p1[1]; o.x2 = p2[0]; o.y2 = p2[1];
        } else if (o.t === 'poly' || o.t === 'fill' || o.t === 'erase') {
            o.pts = (o.pts || []).map(function (q) { return rotatePtAround(q[0], q[1], cx, cy, ca, sa); });
        }
    }
    function objCenter(o) {
        if (o.t === 'sym' || o.t === 'text' || o.t === 'rect') return { x: o.x, y: o.y };
        if (o.t === 'line' || o.t === 'wall') return { x: (o.x1 + o.x2) / 2, y: (o.y1 + o.y2) / 2 };
        var b = objBounds(o);
        return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
    }
    function groupBounds(list) {
        var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        list.forEach(function (o) {
            var b = objBounds(o);
            if (b.x0 < x0) x0 = b.x0; if (b.y0 < y0) y0 = b.y0;
            if (b.x1 > x1) x1 = b.x1; if (b.y1 > y1) y1 = b.y1;
        });
        return isFinite(x0) ? { x0: x0, y0: y0, x1: x1, y1: y1 } : { x0: 0, y0: 0, x1: 0, y1: 0 };
    }

    /** 선택된 기존 CAD 개체들을 S.objs 로 꺼내고 원본을 숨긴다(pushUndo 뒤에 부를 것) */
    function detachCadSelection() {
        if (!S || !S.dxfModel || (!S.cadSel.lines.size && !S.cadSel.texts.size)) return [];
        var V = vecApi();
        if (!V) return [];
        var added = [];
        S.cadSel.lines.forEach(function (idx) {
            var ent = V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'line', idx, S.lw);
            if (ent) {
                S.objs.push(ent);
                var ni = S.objs.length - 1;
                S.selSet.add(ni);
                added.push(ni);
                S.hiddenLines.add(idx);
            }
        });
        S.cadSel.texts.forEach(function (ti) {
            var ent = V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'text', ti, S.lw);
            if (ent) {
                S.objs.push(ent);
                var ni = S.objs.length - 1;
                S.selSet.add(ni);
                added.push(ni);
                S.hiddenTexts.add(ti);
            }
        });
        S.cadSel.lines.clear();
        S.cadSel.texts.clear();
        syncHiddenMasks();
        syncSingleSel();
        return added;
    }

    /** 현재 선택된 모든 개체(편집 개체 + CAD 선택)를 복사본 배열로 모아 준다(원본은 유지) */
    function collectSelectedClones() {
        var items = [];
        Array.from(S.selSet).sort(function (a, b) { return a - b; }).forEach(function (idx) {
            if (S.objs[idx]) items.push(JSON.parse(JSON.stringify(S.objs[idx])));
        });
        var V = vecApi();
        if (S.dxfModel && V) {
            S.cadSel.lines.forEach(function (idx) {
                var ent = V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'line', idx, S.lw);
                if (ent) items.push(ent);
            });
            S.cadSel.texts.forEach(function (ti) {
                var ent = V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'text', ti, S.lw);
                if (ent) items.push(ent);
            });
        }
        return items;
    }

    // ---------- 복사·붙여넣기 (Ctrl+C / Ctrl+X / Ctrl+V) + CAD 기준점 복사/이동 (C / M) ----------
    // 편집기 안 전용 클립보드 — 다른 층 편집기로 옮겨 붙여도 된다(창을 닫아도 남음)
    var _clip = null, _pasteN = 0, _lastPasteAt = null;
    function toast(msg, kind) { if (window.showToast) window.showToast(msg, kind || 'info', 1800); }
    function startCadOp(kind) {
        if (!S) return;
        if (!hasSelection()) { toast('먼저 복사하거나 이동할 개체를 선택하세요.'); return; }
        if (S.polyDraft) finishPolyDraft(false);
        var items = collectSelectedClones();
        if (!items.length) return;
        S.propsExpanded = false;
        S.cadOp = { kind: kind, phase: 'base', base: null, destPt: null, items: items };
        setTool('select');
        renderProps();
        setStatusText((kind === 'copy' ? '[기준점 복사]' : '[기준점 이동]') + ' 기준점을 찍으세요 (스냅 지원)', true);
        requestDraw();
    }
    // ---------- 스트레치 (S) — 캐드 STRETCH: 걸침 창 안의 꼭짓점만 옮기고, 창 밖 점은 그대로 둔다 ----------
    // 순서: S → 걸침 창 끌기 → 기준점 → 옮길 위치. 개체가 통째로 창 안이면 그대로 이동, 기호·글자는 기준점이 창 안이면 이동.
    function startStretch() {
        if (!S) return;
        if (S.scaleOp) { S.scaleOp = null; syncScaleButton(); }
        if (S.polyDraft) finishPolyDraft(false);
        setTool('select');
        clearSelection();
        renderProps();
        S.cadOp = { kind: 'stretch', phase: 'window', base: null, destPt: null, items: [], box: null };
        root.querySelectorAll('.bde-tool').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tool') === 'stretch'); });
        canvas.style.cursor = 'crosshair';
        setStatusText('[스트레치] 옮길 꼭짓점을 창으로 끌어 감싸세요', true);
        requestDraw();
    }
    function ptInBox(x, y, b) { return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1; }
    /** 개체 하나를 스트레치한 결과(새 개체)를 돌려준다. 창 안 꼭짓점만 (dx,dy) 옮김. 바뀔 게 없으면 null */
    function stretchObj(o, b, dx, dy) {
        if (!o) return null;
        var c = JSON.parse(JSON.stringify(o));
        if (c.t === 'line' || c.t === 'wall') {
            var i1 = ptInBox(c.x1, c.y1, b), i2 = ptInBox(c.x2, c.y2, b);
            if (!i1 && !i2) return null;
            if (i1) { c.x1 += dx; c.y1 += dy; }
            if (i2) { c.x2 += dx; c.y2 += dy; }
            return c;
        }
        if (c.t === 'poly' || c.t === 'fill' || c.t === 'erase') {
            var any = false;
            c.pts = (c.pts || []).map(function (q) {
                if (ptInBox(q[0], q[1], b)) { any = true; return [q[0] + dx, q[1] + dy]; }
                return [q[0], q[1]];
            });
            return any ? c : null;
        }
        if (c.t === 'sym' || c.t === 'text') {
            if (!ptInBox(c.x, c.y, b)) return null;
            c.x += dx; c.y += dy;
            return c;
        }
        if (c.t === 'rect') {
            var rc = rectCorners(c);
            var inF = rc.map(function (q) { return ptInBox(q[0], q[1], b); });
            var n = inF.filter(Boolean).length;
            if (!n) return null;
            if (n === 4) { c.x += dx; c.y += dy; return c; }
            var q = rc.map(function (pt, i) { return inF[i] ? [pt[0] + dx, pt[1] + dy] : [pt[0], pt[1]]; });
            // 같은 회전각의 직사각형으로 남으면 네모 그대로(폭·높이만 바뀜), 아니면 닫힌 폴리선으로
            var a = ((c.rot || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
            var L = q.map(function (pt) { return [pt[0] * ca + pt[1] * sa, -pt[0] * sa + pt[1] * ca]; });
            var tol = 1e-6 * (1 + Math.abs(c.w) + Math.abs(c.h) + Math.abs(dx) + Math.abs(dy));
            var stillRect = Math.abs(L[0][1] - L[1][1]) <= tol && Math.abs(L[2][1] - L[3][1]) <= tol &&
                Math.abs(L[0][0] - L[3][0]) <= tol && Math.abs(L[1][0] - L[2][0]) <= tol;
            if (stillRect) {
                c.x = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4;
                c.y = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
                c.w = Math.abs(L[1][0] - L[0][0]);
                c.h = Math.abs(L[3][1] - L[0][1]);
                return c;
            }
            var pl = {};
            Object.keys(c).forEach(function (k) { if (['t', 'x', 'y', 'w', 'h', 'rot'].indexOf(k) < 0) pl[k] = c[k]; });
            pl.t = 'poly';
            pl.pts = q;
            pl.closed = true;
            return pl;
        }
        return null;
    }
    /** 걸침 창을 받은 뒤: 대상(편집 개체 + 기존 CAD 선·글자)을 골라 선택 표시하고 기준점 단계로 */
    function stretchPickTargets(box) {
        var op = S.cadOp;
        clearSelection();
        S.objs.forEach(function (o, i) {
            if (objInBox(o, box, 'crossing') && stretchObj(o, box, 1, 1)) S.selSet.add(i);
        });
        var V = vecApi();
        if (S.dxfModel && V && V.boxSelectDxfModel) {
            var res = V.boxSelectDxfModel(S.dxfModel, S.info.refW, S.info.refH, box, 'crossing', S.hiddenLines, S.hiddenTexts);
            res.lines.forEach(function (li) {
                var ent = V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'line', li, S.lw);
                if (ent && stretchObj(ent, box, 1, 1)) S.cadSel.lines.add(li);
            });
            res.texts.forEach(function (ti) {
                var ent = V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'text', ti, S.lw);
                if (ent && stretchObj(ent, box, 1, 1)) S.cadSel.texts.add(ti);
            });
        }
        syncSingleSel();
        if (!hasSelection()) {
            toast('창 안에 옮길 꼭짓점이 없습니다. 늘릴 쪽 끝을 감싸도록 다시 끌어 주세요.');
            requestDraw();
            return;
        }
        op.box = box;
        op.items = collectSelectedClones();
        op.phase = 'base';
        setStatusText('[스트레치] ' + totalSelectedCount() + '개 대상 — 기준점을 찍으세요', true);
        requestDraw();
    }
    function finishStretch(dx, dy) {
        var op = S.cadOp;
        if (!dx && !dy) { S.cadOp = null; setTool('select'); requestDraw(); return; }
        pushUndo();
        detachCadSelection();
        var n = 0;
        Array.from(S.selSet).forEach(function (idx) {
            var r = stretchObj(S.objs[idx], op.box, dx, dy);
            if (r) { S.objs[idx] = r; n++; }
        });
        S.cadOp = null;
        setTool('select');
        renderProps();
        requestDraw();
        toast(n + '개 스트레치함 — 되돌리기 Ctrl+Z');
    }

    // ---------- 트림(TR)·연장(EX) — 캐드 빠른 모드: 화면의 모든 선이 경계 ----------
    // 트림: 누른 토막(양옆 교차점 사이)을 잘라 낸다. 연장: 누른 쪽 끝을 가장 가까운 경계까지 늘린다.
    // 대상: 선·벽·폴리선·네모(네모를 자르면 열린 폴리선)·기존 CAD 선. 기호·글자·채움은 경계로만 쓴다.
    var GEO_EPS = 1e-6;
    function segInter(ax, ay, bx, by, cx, cy, dx, dy) {
        var rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
        var den = rx * sy - ry * sx;
        if (Math.abs(den) < 1e-12) return null; // 평행
        var qx = cx - ax, qy = cy - ay;
        return { t: (qx * sy - qy * sx) / den, u: (qx * ry - qy * rx) / den };
    }
    /** 경계로 쓸 선분 목록 [ax,ay,bx,by] */
    function segsOfObj(o) {
        var out = [];
        if (!o) return out;
        function chain(pts, closed) {
            var n = pts.length, m = closed ? n : n - 1;
            for (var i = 0; i < m; i++) { var a = pts[i], b = pts[(i + 1) % n]; out.push([a[0], a[1], b[0], b[1]]); }
        }
        if (o.t === 'line') out.push([o.x1, o.y1, o.x2, o.y2]);
        else if (o.t === 'wall') {
            // 벽은 양쪽 면(+끝 마구리)이 경계 — 선을 벽 면에 맞춰 자르고 늘리도록
            var L = Math.hypot(o.x2 - o.x1, o.y2 - o.y1);
            if (L < GEO_EPS) return out;
            var nx = -(o.y2 - o.y1) / L * (o.th || 0) / 2, ny = (o.x2 - o.x1) / L * (o.th || 0) / 2;
            if (!(o.th > 0)) { out.push([o.x1, o.y1, o.x2, o.y2]); return out; }
            chain([[o.x1 + nx, o.y1 + ny], [o.x2 + nx, o.y2 + ny], [o.x2 - nx, o.y2 - ny], [o.x1 - nx, o.y1 - ny]], true);
        } else if (o.t === 'rect') {
            var a = ((o.rot || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), hw = o.w / 2, hh = o.h / 2;
            chain([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(function (q) { return [o.x + q[0] * ca - q[1] * sa, o.y + q[0] * sa + q[1] * ca]; }), true);
        } else if ((o.t === 'poly' || o.t === 'fill') && o.pts && o.pts.length >= 2) chain(o.pts, o.t === 'fill' || !!o.closed);
        return out;
    }
    /** 자를·늘릴 대상의 경로 { pts, closed } (닫힌 경로는 pts 끝에 첫 점을 한 번 더 붙인다) */
    function pathOfObj(o) {
        if (!o) return null;
        if (o.t === 'line' || o.t === 'wall') return { pts: [[o.x1, o.y1], [o.x2, o.y2]], closed: false };
        if (o.t === 'poly' && o.pts && o.pts.length >= 2) {
            var p = o.pts.map(function (q) { return [q[0], q[1]]; });
            if (o.closed && p.length >= 3) p.push([p[0][0], p[0][1]]);
            return { pts: p, closed: !!(o.closed && o.pts.length >= 3) };
        }
        if (o.t === 'rect') {
            var rs = segsOfObj(o);
            var rp = rs.map(function (s) { return [s[0], s[1]]; });
            rp.push([rp[0][0], rp[0][1]]);
            return { pts: rp, closed: true };
        }
        return null;
    }
    function pathCum(pts) {
        var c = [0];
        for (var i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        return c;
    }
    function pathPointAt(pts, cum, s) {
        for (var i = 1; i < pts.length; i++) {
            if (s <= cum[i] + GEO_EPS || i === pts.length - 1) {
                var L = cum[i] - cum[i - 1], t = L > 0 ? (s - cum[i - 1]) / L : 0;
                t = Math.max(0, Math.min(1, t));
                return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
            }
        }
        return [pts[0][0], pts[0][1]];
    }
    function subPath(pts, cum, s0, s1) {
        var out = [pathPointAt(pts, cum, s0)];
        for (var i = 1; i < pts.length - 1; i++) if (cum[i] > s0 + GEO_EPS && cum[i] < s1 - GEO_EPS) out.push([pts[i][0], pts[i][1]]);
        out.push(pathPointAt(pts, cum, s1));
        return out;
    }
    /**
     * 트림 계산(순수 함수). path={pts,closed}, cutters=[[ax,ay,bx,by]...], click={x,y}
     * → null(자를 경계 없음) 또는 { pieces: [pts...] (남는 토막들), removed: pts (잘려 나갈 토막) }
     */
    function trimPath(path, cutters, click) {
        var pts = path.pts, cum = pathCum(pts), L = cum[cum.length - 1];
        if (!(L > GEO_EPS)) return null;
        var cuts = [];
        for (var i = 1; i < pts.length; i++) {
            var a = pts[i - 1], b = pts[i], segL = cum[i] - cum[i - 1];
            if (!(segL > GEO_EPS)) continue;
            cutters.forEach(function (c) {
                var r = segInter(a[0], a[1], b[0], b[1], c[0], c[1], c[2], c[3]);
                if (r && r.t >= -GEO_EPS && r.t <= 1 + GEO_EPS && r.u >= -GEO_EPS && r.u <= 1 + GEO_EPS) {
                    cuts.push(cum[i - 1] + Math.max(0, Math.min(1, r.t)) * segL);
                }
            });
        }
        // 누른 자리(경로 위 가장 가까운 점)의 거리값
        var best = Infinity, sc = 0;
        for (var j = 1; j < pts.length; j++) {
            var p0 = pts[j - 1], p1 = pts[j], vx = p1[0] - p0[0], vy = p1[1] - p0[1], vv = vx * vx + vy * vy;
            var tt = vv > 0 ? Math.max(0, Math.min(1, ((click.x - p0[0]) * vx + (click.y - p0[1]) * vy) / vv)) : 0;
            var d = Math.hypot(p0[0] + vx * tt - click.x, p0[1] + vy * tt - click.y);
            if (d < best) { best = d; sc = cum[j - 1] + tt * Math.sqrt(vv); }
        }
        var tolS = Math.max(L * 1e-9, 1e-7);
        cuts = cuts.filter(function (s) {
            // 열린 경로의 맨 끝에 닿은 교차는 자를 자리가 아니다
            return path.closed || (s > tolS && s < L - tolS);
        }).sort(function (x, y) { return x - y; });
        var uniq = [];
        cuts.forEach(function (s) { if (!uniq.length || s - uniq[uniq.length - 1] > tolS) uniq.push(s); });
        if (path.closed && uniq.length >= 2 && uniq[0] < tolS && L - uniq[uniq.length - 1] < tolS) uniq.pop(); // 시작=끝 점 중복
        var before = null, after = null;
        uniq.forEach(function (s) { if (s < sc - tolS) before = s; else if (after === null && s > sc + tolS) after = s; });
        if (!path.closed) {
            if (before === null && after === null) return null;
            var pieces = [];
            if (before !== null) pieces.push(subPath(pts, cum, 0, before));
            if (after !== null) pieces.push(subPath(pts, cum, after, L));
            return { pieces: pieces, removed: subPath(pts, cum, before === null ? 0 : before, after === null ? L : after) };
        }
        if (uniq.length < 2) return null;
        if (before === null) before = uniq[uniq.length - 1]; // 한 바퀴 돌아서
        if (after === null) after = uniq[0];
        var kept, removed;
        if (after < before) {
            kept = subPath(pts, cum, after, before);
            removed = subPath(pts, cum, before, L).concat(subPath(pts, cum, 0, after).slice(1));
        } else {
            kept = subPath(pts, cum, after, L).concat(subPath(pts, cum, 0, before).slice(1));
            removed = subPath(pts, cum, before, after);
        }
        return { pieces: [kept], removed: removed };
    }
    /**
     * 연장 계산(순수 함수). 열린 경로만. 누른 자리에 가까운 끝을 같은 방향으로 늘려 가장 가까운 경계에 붙인다.
     * → null 또는 { pts: 새 경로, from: [x,y], to: [x,y], atStart: bool }
     */
    function extendPath(path, cutters, click, maxLen) {
        if (!path || path.closed || path.pts.length < 2) return null;
        var pts = path.pts, n = pts.length;
        var dS = Math.hypot(click.x - pts[0][0], click.y - pts[0][1]);
        var dE = Math.hypot(click.x - pts[n - 1][0], click.y - pts[n - 1][1]);
        var atStart = dS < dE;
        var e = atStart ? pts[0] : pts[n - 1], q = atStart ? pts[1] : pts[n - 2];
        var vx = e[0] - q[0], vy = e[1] - q[1], vl = Math.hypot(vx, vy);
        if (!(vl > GEO_EPS)) return null;
        vx /= vl; vy /= vl;
        var far = maxLen > 0 ? maxLen : 1e7;
        var bx = e[0] + vx * far, by = e[1] + vy * far;
        var bestT = Infinity, minT = Math.max(1e-6, vl * 1e-6) / far;
        cutters.forEach(function (c) {
            var r = segInter(e[0], e[1], bx, by, c[0], c[1], c[2], c[3]);
            if (r && r.t > minT && r.u >= -GEO_EPS && r.u <= 1 + GEO_EPS && r.t < bestT) bestT = r.t;
        });
        if (!isFinite(bestT)) return null;
        var to = [e[0] + (bx - e[0]) * bestT, e[1] + (by - e[1]) * bestT];
        var np = pts.map(function (p) { return [p[0], p[1]]; });
        if (atStart) np[0] = to; else np[n - 1] = to;
        return { pts: np, from: [e[0], e[1]], to: to, atStart: atStart };
    }
    /** 남은 토막(점 목록)을 원래 개체 모양으로 */
    function pieceToObj(orig, pts) {
        if ((orig.t === 'line' || orig.t === 'wall') && pts.length === 2) {
            var c = JSON.parse(JSON.stringify(orig));
            c.x1 = pts[0][0]; c.y1 = pts[0][1]; c.x2 = pts[1][0]; c.y2 = pts[1][1];
            return c;
        }
        var pl = {};
        Object.keys(orig).forEach(function (k) {
            if (['t', 'x', 'y', 'w', 'h', 'rot', 'x1', 'y1', 'x2', 'y2', 'th', 'fill', 'pts', 'closed'].indexOf(k) < 0) pl[k] = JSON.parse(JSON.stringify(orig[k]));
        });
        if (orig.t === 'wall' && !pl.lw) pl.lw = orig.lw;
        pl.t = 'poly';
        pl.pts = pts.map(function (q) { return [q[0], q[1]]; });
        pl.closed = false;
        return pl;
    }

    function startTrimExtend(kind) {
        if (!S) return;
        if (S.scaleOp) { S.scaleOp = null; syncScaleButton(); }
        if (S.polyDraft) finishPolyDraft(false);
        setTool('select');
        clearSelection();
        renderProps();
        S.cadOp = { kind: kind, phase: 'pick', base: null, destPt: null, items: [], preview: null };
        root.querySelectorAll('.bde-tool').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tool') === kind); });
        canvas.style.cursor = 'crosshair';
        setStatusText(kind === 'trim'
            ? '[트림] 잘라 낼 토막을 누르세요 — 교차점까지 잘립니다'
            : '[연장] 늘릴 선의 끝 쪽을 누르세요 — 가까운 선까지 늘어납니다', true);
        requestDraw();
    }
    /** 누른 자리의 대상 찾기: 그린 개체 먼저, 없으면 기존 CAD 선 */
    function pickTrimTarget(p, tolPx) {
        var tol = (tolPx || 7) / S.view.scale;
        for (var i = S.objs.length - 1; i >= 0; i--) {
            var o = S.objs[i];
            if (o && (o.t === 'line' || o.t === 'wall' || o.t === 'poly' || o.t === 'rect') && hitObj(o, p, tol)) return { idx: i, obj: o };
        }
        var V = vecApi();
        if (S.dxfModel && V && V.hitTestDxfModel) {
            var h = V.hitTestDxfModel(S.dxfModel, S.info.refW, S.info.refH, p, tol, S.hiddenLines, S.hiddenTexts);
            if (h && h.kind === 'line') {
                var ent = V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'line', h.index, S.lw);
                if (ent && (ent.t === 'line' || ent.t === 'poly' || ent.t === 'rect')) return { cad: h.index, obj: ent };
            }
        }
        return null;
    }
    /** 경계 선분 모으기(대상 자신은 뺌). box 안에 걸치는 것만 — 큰 DXF에서도 가볍게 */
    function collectCutters(target, box) {
        var segs = [];
        S.objs.forEach(function (o, i) {
            if (!o || i === target.idx || o.t === 'erase') return;
            if (box && !objInBox(o, box, 'crossing')) return;
            segsOfObj(o).forEach(function (s) { segs.push(s); });
        });
        var V = vecApi();
        if (S.dxfModel && V && V.boxSelectDxfModel && box) {
            var res = V.boxSelectDxfModel(S.dxfModel, S.info.refW, S.info.refH, box, 'crossing', S.hiddenLines, S.hiddenTexts);
            res.lines.forEach(function (li) {
                if (li === target.cad) return;
                var ent = V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'line', li, S.lw);
                segsOfObj(ent).forEach(function (s) { segs.push(s); });
            });
        }
        return segs;
    }
    function boxOfPts(pts, pad) {
        var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        pts.forEach(function (q) {
            if (q[0] < b.x0) b.x0 = q[0]; if (q[0] > b.x1) b.x1 = q[0];
            if (q[1] < b.y0) b.y0 = q[1]; if (q[1] > b.y1) b.y1 = q[1];
        });
        b.x0 -= pad; b.y0 -= pad; b.x1 += pad; b.y1 += pad;
        return b;
    }
    /** 누른 자리에서 할 일 계산(아직 바꾸지 않음) */
    function planTrimExtend(kind, p, tolPx) {
        var target = pickTrimTarget(p, tolPx);
        if (!target) return { err: kind === 'trim' ? '자를 선을 눌러 주세요(선·벽·폴리선·네모·기존 CAD 선).' : '늘릴 선을 눌러 주세요(선·벽·열린 폴리선·기존 CAD 선).' };
        var path = pathOfObj(target.obj);
        if (!path) return { err: '이 개체는 자르거나 늘릴 수 없습니다.' };
        var pad = 2 / S.view.scale;
        if (kind === 'trim') {
            var cutters = collectCutters(target, boxOfPts(path.pts, pad));
            var r = trimPath(path, cutters, p);
            if (!r) return { err: '이 선과 만나는 다른 선이 없어 자를 수 없습니다.', target: target };
            return { kind: 'trim', target: target, res: r };
        }
        if (path.closed) return { err: '닫힌 도형(네모·닫힌 폴리선)은 늘릴 수 없습니다.', target: target };
        var far = Math.hypot(S.info.refW || 4000, S.info.refH || 4000) * 2;
        var n = path.pts.length;
        var atStart = Math.hypot(p.x - path.pts[0][0], p.y - path.pts[0][1]) < Math.hypot(p.x - path.pts[n - 1][0], p.y - path.pts[n - 1][1]);
        var e = atStart ? path.pts[0] : path.pts[n - 1], q = atStart ? path.pts[1] : path.pts[n - 2];
        var vl = Math.hypot(e[0] - q[0], e[1] - q[1]) || 1;
        var tip = [e[0] + (e[0] - q[0]) / vl * far, e[1] + (e[1] - q[1]) / vl * far];
        var ex = extendPath(path, collectCutters(target, boxOfPts([e, tip], pad)), p, far);
        if (!ex) return { err: '이 방향으로 만나는 선이 없어 늘릴 수 없습니다.', target: target };
        return { kind: 'extend', target: target, res: ex };
    }
    function applyTrimExtend(plan) {
        var t = plan.target, orig = t.obj;
        var newObjs;
        if (plan.kind === 'trim') {
            newObjs = plan.res.pieces.filter(function (pp) { return pathCum(pp)[pp.length - 1] > GEO_EPS; })
                .map(function (pp) { return pieceToObj(orig, pp); });
        } else {
            var np = plan.res.pts;
            if (orig.t === 'line' || orig.t === 'wall') newObjs = [pieceToObj(orig, np)];
            else { var c = JSON.parse(JSON.stringify(orig)); c.pts = np; newObjs = [c]; }
        }
        pushUndo();
        if (t.cad != null) {
            S.hiddenLines.add(t.cad); // 기존 CAD 선은 숨기고 바뀐 것을 개체로
            syncHiddenMasks();
            newObjs.forEach(function (o) { S.objs.push(o); });
        } else {
            Array.prototype.splice.apply(S.objs, [t.idx, 1].concat(newObjs));
        }
        clearSelection();
        S.cadOp.preview = null;
        renderProps();
        requestDraw();
    }
    function trimExtendClick(p, tolPx) {
        var kind = S.cadOp.kind;
        var plan = planTrimExtend(kind, p, tolPx);
        if (plan.err) { toast(plan.err); return; }
        applyTrimExtend(plan);
    }
    function trimExtendHover(p) {
        var op = S.cadOp;
        var now = Date.now();
        if (op._hoverAt && now - op._hoverAt < 50) return; // 큰 도면에서 마우스 따라 계산이 밀리지 않게
        op._hoverAt = now;
        var plan = planTrimExtend(op.kind, p);
        op.preview = plan.err ? null : plan;
    }

    function copySel(cut) {
        if (!hasSelection()) { toast(S.gsel >= 0 ? '가이드선은 복사하지 않습니다. 개체를 골라 주세요.' : '복사할 개체를 먼저 눌러 고르세요.'); return; }
        var items = collectSelectedClones();
        if (!items.length) return;
        _clip = items;
        _pasteN = 0;
        _lastPasteAt = null;
        if (cut) { act('del'); toast(items.length + '개 잘라 냈습니다 — Ctrl+V로 마우스 자리에 붙여넣기'); }
        else toast(items.length + '개 복사했습니다 — Ctrl+V로 마우스 자리에 붙여넣기');
    }
    function paste() {
        if (!_clip || !_clip.length) { toast('복사한 개체가 없습니다. 개체를 고르고 Ctrl+C 하세요.'); return; }
        var items = JSON.parse(JSON.stringify(_clip));
        var gb = groupBounds(items);
        var cc = { x: (gb.x0 + gb.x1) / 2, y: (gb.y0 + gb.y1) / 2 };
        var step = S.unit * 0.8;
        var dx, dy;
        if (S.hover) {
            var same = _lastPasteAt && Math.hypot(S.hover.x - _lastPasteAt.x, S.hover.y - _lastPasteAt.y) < 2 / S.view.scale;
            _pasteN = same ? _pasteN + 1 : 0;
            _lastPasteAt = { x: S.hover.x, y: S.hover.y };
            var m = snapMoveDeltaList(items, S.hover.x - cc.x, S.hover.y - cc.y, -1, false);
            dx = m.dx + step * _pasteN;
            dy = m.dy + step * _pasteN;
            S.snapMark = null;
        } else {
            _pasteN++;
            dx = dy = step * _pasteN;
        }
        pushUndo();
        clearSelection();
        items.forEach(function (c) {
            translateObj(c, dx, dy);
            S.objs.push(c);
            S.selSet.add(S.objs.length - 1);
        });
        syncSingleSel();
        if (S.tool !== 'select') setTool('select');
        renderProps();
        requestDraw();
    }
    function orthoPoint(a, p, shift) {
        var deg = S.angleStep || 0;
        if (shift) deg = deg ? 0 : 45; // Shift: 붙이기 켜짐 ↔ 끔
        if (!deg) return p;
        var dx = p.x - a.x, dy = p.y - a.y;
        var ang = Math.atan2(dy, dx);
        var step = (deg * Math.PI) / 180;
        var sa = Math.round(ang / step) * step;
        var len = Math.hypot(dx, dy) * Math.cos(ang - sa);
        return { x: a.x + Math.cos(sa) * len, y: a.y + Math.sin(sa) * len };
    }

    // ---------- 되돌리기 ----------
    // 되돌리기 기록에는 가이드선·기존 CAD 숨김 상태도 같이
    function snapshot() {
        return JSON.stringify({
            o: S.objs,
            g: S.guides,
            hl: Array.from(S.hiddenLines),
            ht: Array.from(S.hiddenTexts)
        });
    }
    function captureSelSnap() {
        if (!S) return null;
        return {
            objs: Array.from(S.selSet),
            lines: Array.from(S.cadSel.lines),
            texts: Array.from(S.cadSel.texts),
            gsel: S.gsel,
            picked: !!S.picked
        };
    }
    function restoreSelSnap(ss) {
        if (!S || !ss) return;
        S.selSet = new Set(ss.objs || []);
        S.cadSel.lines = new Set(ss.lines || []);
        S.cadSel.texts = new Set(ss.texts || []);
        S.gsel = ss.gsel != null ? ss.gsel : -1;
        S.picked = !!ss.picked;
        syncSingleSel();
    }
    function restoreSnap(s, selSnap) {
        var d = JSON.parse(s);
        S.objs = d.o || [];
        S.guides = d.g || [];
        S.hiddenLines = new Set(d.hl || []);
        S.hiddenTexts = new Set(d.ht || []);
        if (selSnap) restoreSelSnap(selSnap);
        else clearSelection();
        syncHiddenMasks();
    }
    function pushUndo(snap) {
        S.undo.push(snap || snapshot());
        if (S.undo.length > 200) S.undo.shift();
        S.redo = [];
    }
    function doUndo() {
        if (!S.undo.length) return;
        S.polyDraft = null;
        S.cadOp = null;
        S.redo.push(snapshot());
        restoreSnap(S.undo.pop());
        persistGuides();
        renderProps();
        requestDraw();
    }
    function doRedo() {
        if (!S.redo.length) return;
        S.polyDraft = null;
        S.cadOp = null;
        S.undo.push(snapshot());
        restoreSnap(S.redo.pop());
        persistGuides();
        renderProps();
        requestDraw();
    }
    function currentSaveSignature() {
        var cr = S.cropRect;
        return JSON.stringify({
            o: S.objs,
            hl: Array.from(S.hiddenLines).sort(function (a, b) { return a - b; }),
            ht: Array.from(S.hiddenTexts).sort(function (a, b) { return a - b; }),
            cr: cr ? [Math.round(cr.x), Math.round(cr.y), Math.round(cr.w), Math.round(cr.h)] : null
        });
    }
    // 저장할 것이 바뀌었는지 — 가이드선은 저장 도면에 안 들어가니 개체·숨긴 CAD 목록만 본다
    function isDirty() { return S && currentSaveSignature() !== S.savedStateJson; }

    function finishPolyDraft(closed) {
        if (!S || !S.polyDraft) return;
        var pts = S.polyDraft.pts || [];
        var lw = S.polyDraft.lw || S.lw;
        S.polyDraft = null;
        if (pts.length >= 2) {
            pushUndo();
            var obj = { t: 'poly', pts: pts, closed: !!(closed && pts.length >= 3), lw: lw };
            S.objs.push(obj);
            clearSelection();
            S.selSet.add(S.objs.length - 1);
            syncSingleSel();
        }
        renderProps();
        requestDraw();
    }

    // ---------- 도구 ----------
    function setTool(t) {
        if (S.scaleOp) { S.scaleOp = null; syncScaleButton(); }
        if (S.polyDraft && t !== 'poly') finishPolyDraft(false);
        S.tool = t;
        S.snapMark = null;
        S.grabHover = null;
        root.querySelectorAll('.bde-tool').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tool') === t); });
        canvas.style.cursor = t === 'select' ? 'default' : (t === 'erase' ? 'none' : 'crosshair');
        syncTouchBar();
        var tips = {
            select: '클릭·드래그로 계속 더해 고르기(좌→우 포함 / 우→좌 걸침) · Shift+클릭·드래그 빼기 · Esc 모두 풀기 · C 복사 · M 이동 · S 스트레치 · TR 트림 · EX 연장 · Del 삭제 · R 회전',
            line: '시작점~끝점 끌어서 선 그리기 (끝점·중간점·교차점·가이드선 스냅, Alt 스냅 끔)',
            rect: '모서리 두 점을 끌어 사각형 그리기 (Shift 정사각형, 스냅 지원)',
            poly: '점을 차례로 클릭해 폴리선 그리기 — 더블클릭/Enter 완료, C 닫기, Backspace 마지막 점 취소, Esc 종료',
            wall: '시작점~끝점 끌어 벽체 그리기 (두께·벽 속은 ⚙ 설정, 스냅 지원)',
            text: '글자를 넣을 곳을 누르세요 (더블클릭으로 기존 글자 수정)',
            guide: '끌어서 가이드선(끝없는 보조 점선) 긋기 — 저장 도면에는 안 나감',
            erase: '끌어서 흰색 지우기 (DXF 도면은 선택·삭제도 가능)',
            wipe: '사각형으로 끌어 그 안의 선을 한 번에 지웁니다'
        };
        if (t.indexOf('sym:') === 0) {
            var sym = SYMBOLS[t.slice(4)];
            setStatusText((sym ? sym.label : '') + ' — 도면을 누르면 놓입니다 (파란 점 크기 · 초록 점 회전)', false);
        } else {
            setStatusText(tips[t] || '', false);
        }
        requestDraw();
    }

    function placeSymbol(k, p) {
        var sym = SYMBOLS[k];
        var long = Math.max(S.info.refW, S.info.refH);
        var size = null;
        if (mmPerPx()) {
            if (_lastSizeMm[k]) {
                size = [fromDisplayDist(_lastSizeMm[k][0]), fromDisplayDist(_lastSizeMm[k][1])];
            } else if (sym.mmSize) {
                var cw = fromDisplayDist(sym.mmSize[0]), ch = fromDisplayDist(sym.mmSize[1]);
                if (cw >= 2 && ch >= 2 && cw <= long * 0.8 && ch <= long * 0.8) size = [cw, ch];
            }
        }
        if (!size) size = _lastSize[k] ? _lastSize[k].slice() : [sym.size[0] * S.unit, sym.size[1] * S.unit];
        if (sym.lockAspect && sym.size[1] > 0) size[1] = size[0] / (sym.size[0] / sym.size[1]);
        var o = { t: 'sym', k: k, x: p.x, y: p.y, w: size[0], h: size[1], rot: 0, flip: false, lw: S.lw };
        if (sym.cut) o.cut = S.wallTh * 1.4; // 벽 두께 기준으로 문 폭만큼 깔끔하게 뚫기(속성 「벽 뚫기」로 조절)
        if (sym.leaf) {
            if (mmPerPx()) {
                o.leaf = _lastLeafMm[k] != null
                    ? fromDisplayDist(_lastLeafMm[k])
                    : fromDisplayDist(sym.mmLeaf || 45);
            } else {
                o.leaf = _lastLeaf[k] != null ? _lastLeaf[k] : sym.leaf * S.unit;
            }
        }
        var prev = S.objs[S.sel];
        if (prev && prev.t === 'sym' && prev.k === k) { o.rot = prev.rot; o.flip = prev.flip; }
        if (sym.cut && sym.cutAt !== 'center') {
            // 한쪽 여닫이문은 누른 점이 문틀(아래 변) 가운데 — 양방향 문(cutAt:'center')은 기호 한가운데가 벽선 위
            var a = ((o.rot || 0) * Math.PI) / 180;
            o.x = p.x + Math.sin(a) * (o.h / 2);
            o.y = p.y - Math.cos(a) * (o.h / 2);
        }
        pushUndo();
        S.objs.push(o);
        clearSelection();
        S.selSet.add(S.objs.length - 1);
        syncSingleSel();
        renderProps();
        requestDraw();
    }

    async function addText(p) {
        var txt = typeof window.appPrompt === 'function'
            ? await window.appPrompt('넣을 글자 — 한글·영문·숫자·기호 모두 됩니다 (예: 사무실, Room-1, ※점검구, 12㎡)', '')
            : window.prompt('넣을 글자', '');
        if (!S || txt == null) return;
        txt = String(txt).trim();
        if (!txt) return;
        pushUndo();
        S.objs.push({ t: 'text', x: p.x, y: p.y, text: txt, size: S.unit * 1.2, rot: 0 });
        clearSelection();
        S.selSet.add(S.objs.length - 1);
        syncSingleSel();
        renderProps();
        requestDraw();
    }

    // ---------- 포인터 ----------
    function startMoveDrag(p) {
        var undoSnap = snapshot();
        var selSnap = captureSelSnap();
        detachCadSelection();
        var items = Array.from(S.selSet).map(function (idx) {
            return { idx: idx, orig: JSON.parse(JSON.stringify(S.objs[idx])) };
        }).filter(function (it) { return !!it.orig; });
        if (!items.length) return false;
        var origObjs = items.map(function (it) { return it.orig; });
        var nearKp = S.snapEnabled ? findNearestGrabPoint(origObjs, p, 22 / S.view.scale) : null;
        var grabPt = S.snapEnabled ? (nearKp || { x: p.x, y: p.y, snappedToKey: false }) : null;
        S.grabHover = null;
        S.drag = {
            kind: 'move',
            start: p,
            items: items,
            skipSet: new Set(S.selSet),
            grabPt: grabPt,
            curDelta: { dx: 0, dy: 0 },
            grabSnapped: false,
            undoSnap: undoSnap,
            selSnap: selSnap
        };
        pushUndo(undoSnap);
        return true;
    }

    // ---------- 터치·공통 동작 도우미 ----------
    function handleScaleTap(p, shiftKey, altKey) {
        if (!S || !S.scaleOp) return;
        if (!S.scaleOp.p1) {
            var sp1 = snapPoint(p, -1, null, false, altKey);
            S.scaleOp.p1 = { x: sp1.x, y: sp1.y };
            S.scaleOp.p2 = { x: sp1.x, y: sp1.y };
            setStatusText('[축척 설정] 끝점을 찍으세요', true);
            requestDraw();
            return;
        }
        var sp2 = snapPoint(p, -1, S.scaleOp.p1, shiftKey, altKey);
        var pxDist = Math.hypot(sp2.x - S.scaleOp.p1.x, sp2.y - S.scaleOp.p1.y);
        if (pxDist <= 1 / S.view.scale) { toast('두 점이 너무 가깝습니다.'); return; }
        S.scaleOp.p2 = { x: sp2.x, y: sp2.y };
        requestDraw();
        finishScaleCalib(pxDist);
    }

    function handleCadOpTap(p, shiftKey, altKey, isTouch) {
        if (!S || !S.cadOp) return;
        if (S.cadOp.phase === 'pick') {
            trimExtendClick(p, isTouch ? 16 : 7);
            return;
        }
        if (S.cadOp.phase === 'base') {
            var bp = snapPoint(p, -1, null, false, altKey);
            S.cadOp.base = { x: bp.x, y: bp.y };
            S.cadOp.destPt = { x: bp.x, y: bp.y };
            S.cadOp.phase = 'dest';
            setStatusText(S.cadOp.kind === 'stretch'
                ? '[스트레치] 옮길 위치를 찍으세요'
                : (S.cadOp.kind === 'copy'
                    ? '[기준점 복사] 붙여넣을 위치를 찍으세요 (연속 복사 가능)'
                    : '[기준점 이동] 옮길 위치를 찍으세요'), true);
            requestDraw();
            return;
        }
        if (S.cadOp.phase === 'dest') {
            var dp = snapPoint(p, -1, S.cadOp.base, shiftKey, altKey);
            var dx = dp.x - S.cadOp.base.x, dy = dp.y - S.cadOp.base.y;
            if (S.cadOp.kind === 'stretch') {
                finishStretch(dx, dy);
            } else if (S.cadOp.kind === 'copy') {
                pushUndo();
                var clones = JSON.parse(JSON.stringify(S.cadOp.items));
                clones.forEach(function (c) { translateObj(c, dx, dy); S.objs.push(c); });
                toast(clones.length + '개 복사됨 — 계속 찍거나 종료 버튼');
                requestDraw();
            } else {
                pushUndo();
                detachCadSelection();
                S.selSet.forEach(function (idx) { if (S.objs[idx]) translateObj(S.objs[idx], dx, dy); });
                S.cadOp = null;
                setTool('select');
                renderProps();
                requestDraw();
            }
        }
    }

    function handlePolyTap(p, shiftKey, altKey) {
        if (!S) return;
        if (!S.polyDraft) {
            var pa = snapPoint(p, -1, null, false, altKey);
            S.polyDraft = { pts: [[pa.x, pa.y]], previewPt: pa, lw: S.lw };
        } else {
            var pts0 = S.polyDraft.pts;
            var fromPt = { x: pts0[pts0.length - 1][0], y: pts0[pts0.length - 1][1] };
            var pq = snapPoint(p, -1, fromPt, shiftKey, altKey);
            var closeR = (isTouchUi() ? 16 : 9) / S.view.scale;
            if (pts0.length >= 3 && Math.hypot(pq.x - pts0[0][0], pq.y - pts0[0][1]) <= closeR) {
                finishPolyDraft(true);
                return;
            }
            if (Math.hypot(pq.x - fromPt.x, pq.y - fromPt.y) > 1 / S.view.scale) {
                pts0.push([pq.x, pq.y]);
            }
        }
        syncTouchBar();
        requestDraw();
    }

    /** 모바일 터치 탭 선택/해제: 빈 공간 탭은 기존 선택 유지(실수로 풀리지 않게), 객체 탭은 선택/해제 토글 */
    function touchTapPick(p, removeOnly) {
        if (!S) return;
        var tolPx = 15;
        var idx = hitTest(p, tolPx);
        if (idx >= 0) {
            var already = S.selSet.has(idx);
            if (removeOnly) {
                if (already) applyPick([idx], null, null, true);
            } else if (already) {
                applyPick([idx], null, null, true);
            } else {
                applyPick([idx], null, null, false);
            }
            return;
        }
        var V = vecApi();
        var dxfHit = (S.dxfModel && V && V.hitTestDxfModel)
            ? V.hitTestDxfModel(S.dxfModel, S.info.refW, S.info.refH, p, tolPx / S.view.scale, S.hiddenLines, S.hiddenTexts)
            : null;
        if (dxfHit) {
            var isTxt = dxfHit.kind === 'text';
            var cadSet = isTxt ? S.cadSel.texts : S.cadSel.lines;
            var cadAlready = cadSet.has(dxfHit.index);
            var lArr = isTxt ? null : [dxfHit.index];
            var tArr = isTxt ? [dxfHit.index] : null;
            if (removeOnly) {
                if (cadAlready) applyPick(null, lArr, tArr, true);
            } else if (cadAlready) {
                applyPick(null, lArr, tArr, true);
            } else {
                applyPick(null, lArr, tArr, false);
            }
            return;
        }
        if (!removeOnly) {
            var gi = hitGuide(p, 16);
            if (gi >= 0) {
                if (S.gsel === gi) {
                    S.gsel = -1;
                } else {
                    clearSelection();
                    S.gsel = gi;
                }
            }
        }
        // 빈 공간 터치: 기존 선택을 절대 풀지 않는다 (모두 해제는 상단 선택 바 ✕ 버튼으로)
    }

    function finishBoxSelection(startPt, curPt, remove) {
        var mode = curPt.x < startPt.x ? 'crossing' : 'window';
        var box = {
            x0: Math.min(startPt.x, curPt.x),
            y0: Math.min(startPt.y, curPt.y),
            x1: Math.max(startPt.x, curPt.x),
            y1: Math.max(startPt.y, curPt.y)
        };
        var inObjs = [];
        S.objs.forEach(function (o, i) { if (objInBox(o, box, mode)) inObjs.push(i); });
        var V = vecApi();
        var res = (S.dxfModel && V && V.boxSelectDxfModel)
            ? V.boxSelectDxfModel(S.dxfModel, S.info.refW, S.info.refH, box, mode, S.hiddenLines, S.hiddenTexts)
            : { lines: [], texts: [] };
        var hadN = totalSelectedCount();
        applyPick(inObjs, res.lines, res.texts, !!remove);
        var nowN = totalSelectedCount();
        var how = mode === 'window' ? '포함' : '걸침';
        if (remove) {
            if (hadN !== nowN) toast((hadN - nowN) + '개 선택 해제 · 남은 ' + nowN + '개');
            else toast('해제할 선택 객체가 없습니다.');
        } else if (nowN) {
            toast(nowN + '개 선택됨 (' + how + ')');
        }
    }

    function onPointerDown(e) {
        if (!S) return;
        try { canvas.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
        var isTouch = e.pointerType === 'touch';
        if (isTouch && !S.sawTouch) {
            S.sawTouch = true;
            syncTouchBar();
        }
        if (S.cfgOpen) setCfgOpen(false);
        if (S.propsExpanded) { S.propsExpanded = false; renderProps(); }
        S.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (S.pointers.size >= 2) {
            // 두 손가락: 하던 그리기·이동·탭은 취소하고 확대·이동 (선택은 절대 건드리지 않음)
            S.pinchActive = true;
            if (S.drag && S.drag.undoSnap && S.drag.kind !== 'pan' && S.drag.kind !== 'touch-pan-or-tap' && S.drag.kind !== 'touch-tap-or-pan') {
                restoreSnap(S.drag.undoSnap, S.drag.selSnap);
                S.undo.pop();
                renderProps();
            }
            S.drag = null;
            S.snapMark = null;
            S.grabHover = null;
            if (S.pointers.size === 2) {
                var pts = Array.from(S.pointers.values());
                S.pinch = { d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2 };
            }
            requestDraw();
            return;
        }
        if (S.pinchActive) return;
        var p = toDoc(e.clientX, e.clientY);

        // A4 자르기 모드: 핸들 조절 / 프레임 이동 / 바깥 클릭 시 화면 이동(PC·터치 공통)
        if (S.cropActive && S.cropRect) {
            if (!isTouch && (e.button === 1 || e.button === 2 || S.spaceDown)) {
                S.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: S.view.ox, oy: S.view.oy };
                return;
            }
            var ch = hitCropHandle(p, isTouch ? 24 : 14);
            if (ch) {
                S.drag = { kind: 'crop', handle: ch.id, start: p, orig: Object.assign({}, S.cropRect) };
                return;
            }
            S.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: S.view.ox, oy: S.view.oy };
            return;
        }

        // ---------- 모바일/터치 전용 제스처 (드래그 줌·팬 오선택 방지, CAD식 터치·드래그 선택/해제) ----------
        if (isTouch) {
            if (S.scaleOp) {
                S.drag = { kind: 'touch-tap-or-pan', action: 'scale', sx: e.clientX, sy: e.clientY, p: p, ox: S.view.ox, oy: S.view.oy, moved: false };
                return;
            }
            if (S.cadOp) {
                if (S.cadOp.phase === 'window') {
                    S.drag = { kind: 'stretchbox', start: p, cur: p };
                    requestDraw();
                    return;
                }
                S.drag = { kind: 'touch-tap-or-pan', action: 'cadop', sx: e.clientX, sy: e.clientY, p: p, ox: S.view.ox, oy: S.view.oy, moved: false };
                return;
            }
            var tt = S.tool;
            if (tt === 'select') {
                if (S.touchMode === 'boxAdd' || S.touchMode === 'boxSub') {
                    S.drag = { kind: 'touch-box', remove: S.touchMode === 'boxSub', start: p, cur: p, sx: e.clientX, sy: e.clientY, moved: false };
                    return;
                }
                if (S.touchMode === 'move') {
                    if (hasSelection()) {
                        S.drag = { kind: 'touch-move-pending', start: p, sx: e.clientX, sy: e.clientY };
                        return;
                    }
                    if (S.gsel >= 0 && S.guides[S.gsel]) {
                        S.drag = { kind: 'gmove', start: p, orig: JSON.parse(JSON.stringify(S.guides[S.gsel])), undoSnap: snapshot(), selSnap: captureSelSnap() };
                        pushUndo(S.drag.undoSnap);
                        requestDraw();
                        return;
                    }
                }
                // 기본 이동·탭 모드: 선택 개체 손잡이(그립)는 넉넉한 반경으로 바로 조절, 나머지는 끌면 팬·탭하면 선택/해제 토글
                var th = hitHandle(p, 22);
                if (th) {
                    var thUndo = snapshot();
                    var thSel = captureSelSnap();
                    if (th.target === 'cad') detachCadSelection();
                    var thObj = S.objs[S.sel];
                    if (thObj) {
                        S.drag = { kind: 'handle', h: th.h, start: p, orig: JSON.parse(JSON.stringify(thObj)), undoSnap: thUndo, selSnap: thSel };
                        pushUndo(thUndo);
                        renderProps();
                        requestDraw();
                        return;
                    }
                }
                S.drag = { kind: 'touch-pan-or-tap', sx: e.clientX, sy: e.clientY, p: p, ox: S.view.ox, oy: S.view.oy, moved: false };
                return;
            }
            if (tt.indexOf('sym:') === 0) {
                var sh = hitHandle(p, 22);
                if (sh) {
                    var shUndo = snapshot();
                    var shSel = captureSelSnap();
                    var shObj = S.objs[S.sel];
                    if (shObj) {
                        S.drag = { kind: 'handle', h: sh.h, start: p, orig: JSON.parse(JSON.stringify(shObj)), undoSnap: shUndo, selSnap: shSel };
                        pushUndo(shUndo);
                        renderProps();
                        requestDraw();
                        return;
                    }
                }
                if (S.sel >= 0 && hitTest(p, 16) === S.sel) {
                    S.drag = { kind: 'touch-move-pending', start: p, sx: e.clientX, sy: e.clientY };
                    return;
                }
                // 끌면 화면 이동, 가볍게 탭하면 기호 놓기 (핀치 줌 시 오배치 방지)
                S.drag = { kind: 'touch-tap-or-pan', action: 'placeSym', symKey: tt.slice(4), sx: e.clientX, sy: e.clientY, p: p, ox: S.view.ox, oy: S.view.oy, moved: false };
                return;
            }
            if (tt === 'text' || tt === 'poly') {
                S.drag = { kind: 'touch-tap-or-pan', action: tt, sx: e.clientX, sy: e.clientY, p: p, ox: S.view.ox, oy: S.view.oy, moved: false };
                return;
            }
            // wall / line / rect / guide / erase / wipe 는 한 손가락 드래그로 바로 그리기 (두 손가락 핀치 시 자동 취소)
        }

        // 축척 2점 지정 중 (PC)
        if (S.scaleOp) {
            if (e.button === 2) {
                S.scaleOp = null;
                syncScaleButton();
                setTool(S.tool);
                return;
            }
            if (e.button === 1 || S.spaceDown) {
                S.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: S.view.ox, oy: S.view.oy };
                return;
            }
            handleScaleTap(p, e.shiftKey, e.altKey);
            return;
        }

        // 기준점 복사/이동/스트레치/트림/연장 중 (PC)
        if (S.cadOp) {
            if (e.button === 2) {
                S.cadOp = null;
                setTool('select');
                return;
            }
            if (e.button === 1 || S.spaceDown) {
                S.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: S.view.ox, oy: S.view.oy };
                return;
            }
            if (S.cadOp.phase === 'window') {
                S.drag = { kind: 'stretchbox', start: p, cur: p };
                requestDraw();
                return;
            }
            var wasBase = S.cadOp.phase === 'base';
            handleCadOpTap(p, e.shiftKey, e.altKey, false);
            // 기준점 찍고 그대로 끌어서 놓는 드래그 이동도 지원(짧게 클릭 후 떼면 기존 2회 클릭 방식 유지)
            if (wasBase && S.cadOp && S.cadOp.phase === 'dest') {
                S.drag = { kind: 'cadop-drag', sx: e.clientX, sy: e.clientY, moved: false };
            }
            return;
        }

        if (e.button === 1 || e.button === 2 || S.spaceDown) {
            if (e.button === 2 && S.tool === 'poly' && S.polyDraft) { finishPolyDraft(false); return; }
            S.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: S.view.ox, oy: S.view.oy };
            return;
        }
        var t = S.tool;
        // 선택된 개체 손잡이는 먼저(편집 개체 또는 단일 CAD 선 그립)
        var h = (t === 'select' || t.indexOf('sym:') === 0) ? hitHandle(p) : null;
        if (h) {
            var hUndo = snapshot();
            if (h.target === 'cad') detachCadSelection();
            var hObj = S.objs[S.sel];
            if (hObj) {
                S.drag = { kind: 'handle', h: h.h, start: p, orig: JSON.parse(JSON.stringify(hObj)), undoSnap: hUndo };
                pushUndo(hUndo);
                renderProps();
                requestDraw();
                return;
            }
        }
        if (t === 'select' || t.indexOf('sym:') === 0) {
            // 스냅 잡기점(grabHover) 바로 위를 누르면 얇은 선에서 살짝 벗어나도 즉시 선택 객체 이동으로 진입
            if (t === 'select' && !e.shiftKey && S.grabHover && hasSelection()
                && Math.hypot(p.x - S.grabHover.x, p.y - S.grabHover.y) <= 14 / S.view.scale) {
                startMoveDrag(S.grabHover.snappedToKey ? { x: S.grabHover.x, y: S.grabHover.y } : p);
                requestDraw();
                return;
            }
            var idx = hitTest(p);
            if (t.indexOf('sym:') === 0 && idx !== S.sel) idx = -1;
            if (t === 'select' && e.shiftKey) {
                // Shift = 빼기. 개체 위에서 눌러도 네모를 끌 수 있고, 끌지 않고 떼면 누른 것 하나만 뺀다
                var Vs = vecApi();
                var sHit = (idx < 0 && S.dxfModel && Vs && Vs.hitTestDxfModel)
                    ? Vs.hitTestDxfModel(S.dxfModel, S.info.refW, S.info.refH, p, 7 / S.view.scale, S.hiddenLines, S.hiddenTexts)
                    : null;
                S.drag = { kind: 'boxsel', start: p, cur: p, shift: true, hitObj: idx, hitCad: sHit };
                requestDraw();
                return;
            }
            if (idx >= 0) {
                if (!S.selSet.has(idx)) {
                    // 선택 안 된 개체는 첫 클릭에선 고르기만 — 끌어도 움직이지 않는다(실수로 옮기는 것 방지)
                    applyPick([idx]);
                    renderProps();
                    requestDraw();
                    return;
                }
                startMoveDrag(p);
                requestDraw();
                return;
            }
            if (t === 'select') {
                // DXF 기존 선·채움·글자 히트 테스트
                var V = vecApi();
                var dxfHit = (S.dxfModel && V && V.hitTestDxfModel)
                    ? V.hitTestDxfModel(S.dxfModel, S.info.refW, S.info.refH, p, 7 / S.view.scale, S.hiddenLines, S.hiddenTexts)
                    : null;
                if (dxfHit) {
                    var cadSet = dxfHit.kind === 'text' ? S.cadSel.texts : S.cadSel.lines;
                    if (!cadSet.has(dxfHit.index)) {
                        // 첫 클릭은 고르기만(끌어도 이동 안 함)
                        applyPick(null, dxfHit.kind === 'text' ? null : [dxfHit.index], dxfHit.kind === 'text' ? [dxfHit.index] : null);
                        renderProps();
                        requestDraw();
                        return;
                    }
                    // 단순 클릭일 때는 CAD 원본 유지, 4px 이상 끌면 자동 분리하여 이동
                    S.drag = { kind: 'cadmove-pending', start: p, sx: e.clientX, sy: e.clientY };
                    requestDraw();
                    return;
                }
                var gi = hitGuide(p);
                if (gi >= 0) {
                    if (S.gsel !== gi) {
                        // 첫 클릭은 고르기만(끌어도 이동 안 함)
                        clearSelection();
                        S.gsel = gi;
                        renderProps();
                        requestDraw();
                        return;
                    }
                    S.drag = { kind: 'gmove', start: p, orig: JSON.parse(JSON.stringify(S.guides[gi])), undoSnap: snapshot() };
                    pushUndo(S.drag.undoSnap);
                    requestDraw();
                    return;
                }
                // 마우스는 빈 곳을 눌러도 고른 것이 그대로(캐드처럼 Esc로 푼다). 펜도 빈 곳 누르면 풀리지 않고 끌면 박스선택
                renderProps();
                S.drag = { kind: 'boxsel', start: p, cur: p, shift: false, tapClears: false };
                requestDraw();
                return;
            }
            placeSymbol(t.slice(4), snapPoint(p, -1, null, false, e.altKey));
            return;
        }
        if (t === 'text') { addText(snapPoint(p, -1, null, false, e.altKey)); return; }
        if (t === 'poly') {
            handlePolyTap(p, e.shiftKey, e.altKey);
            return;
        }
        if (t === 'rect') {
            var ra = snapPoint(p, -1, null, false, e.altKey);
            S.drag = { kind: 'rect', start: ra, preview: { t: 'rect', x: ra.x, y: ra.y, w: 0, h: 0, rot: 0, lw: S.lw } };
            requestDraw();
            return;
        }
        if (t === 'guide') {
            var ga = snapPoint(p, -1, null, false, e.altKey);
            S.drag = { kind: 'guide', start: ga, len: 0, preview: { x1: ga.x, y1: ga.y, x2: ga.x + 1, y2: ga.y } };
            requestDraw();
            return;
        }
        if (t === 'erase') {
            S.drag = { kind: 'erase', preview: { t: 'erase', w: S.eraserSize, pts: [[p.x, p.y]] } };
            requestDraw();
            return;
        }
        if (t === 'wipe') {
            var wa = snapPoint(p, -1, null, false, e.altKey);
            S.drag = { kind: 'wipe', start: wa, preview: { t: 'sym', k: 'wipe', x: wa.x, y: wa.y, w: 0, h: 0, rot: 0 } };
            return;
        }
        if (t === 'wall' || t === 'line') {
            var a = snapPoint(p, -1, null, false, e.altKey);
            var base = t === 'wall'
                ? { t: 'wall', x1: a.x, y1: a.y, x2: a.x, y2: a.y, th: S.wallTh, fill: S.wallFill, lw: S.lw }
                : { t: 'line', x1: a.x, y1: a.y, x2: a.x, y2: a.y, lw: S.lw };
            S.drag = { kind: 'draw', start: a, preview: base };
            requestDraw();
        }
    }

    function onPointerMove(e) {
        if (!S) return;
        if (S.pointers.has(e.pointerId)) S.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        var p = toDoc(e.clientX, e.clientY);
        var isTouch = e.pointerType === 'touch';
        if (S.pinch && S.pointers.size === 2) {
            var pts = Array.from(S.pointers.values());
            var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            var cx = (pts[0].x + pts[1].x) / 2, cy = (pts[0].y + pts[1].y) / 2;
            S.view.ox += cx - S.pinch.cx;
            S.view.oy += cy - S.pinch.cy;
            if (S.pinch.d > 0 && d > 0) zoomAt(cx, cy, d / S.pinch.d);
            S.pinch = { d: d, cx: cx, cy: cy };
            requestDraw();
            return;
        }
        if (S.pinchActive) return;
        if (!isTouch) S.hover = p;
        else if (S.drag && (S.drag.kind === 'draw' || S.drag.kind === 'rect' || S.drag.kind === 'wipe' || S.drag.kind === 'guide' || S.drag.kind === 'erase' || S.drag.kind === 'handle')) S.hover = p;
        else S.hover = null;
        if (S.scaleOp && !S.drag) {
            if (!S.scaleOp.p1) {
                snapPoint(p, -1, null, false, e.altKey);
            } else {
                var sq2 = snapPoint(p, -1, S.scaleOp.p1, e.shiftKey, e.altKey);
                S.scaleOp.p2 = { x: sq2.x, y: sq2.y };
                var sdNow = Math.hypot(sq2.x - S.scaleOp.p1.x, sq2.y - S.scaleOp.p1.y);
                setStatusText('[축척 설정] 잰 길이 ' + fmt(sdNow) + 'px' + (mmPerPx() ? ' (' + fmtDistWithUnit(sdNow) + ')' : '') + ' · 끝점 클릭', true);
            }
            requestDraw();
            return;
        }
        if (S.cadOp && !S.drag) {
            if (S.cadOp.phase === 'pick') {
                trimExtendHover(p);
            } else if (S.cadOp.phase === 'base') {
                snapPoint(p, -1, null, false, e.altKey);
            } else if (S.cadOp.phase === 'dest' && S.cadOp.base) {
                var dq = snapPoint(p, -1, S.cadOp.base, e.shiftKey, e.altKey);
                S.cadOp.destPt = { x: dq.x, y: dq.y };
                var dd = Math.hypot(dq.x - S.cadOp.base.x, dq.y - S.cadOp.base.y);
                var da = segAngle({ x1: S.cadOp.base.x, y1: S.cadOp.base.y, x2: dq.x, y2: dq.y });
                setStatusText(({ copy: '[기준점 복사] ', stretch: '[스트레치] ' }[S.cadOp.kind] || '[기준점 이동] ') + '거리 ' + fmtDistWithUnit(dd) + ' · 각도 ' + fmt(da) + '°', true);
            }
            requestDraw();
            return;
        }
        var g = S.drag;
        if (g && g.kind === 'cadop-drag') {
            if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) >= 8) g.moved = true;
            if (S.cadOp && S.cadOp.phase === 'dest' && S.cadOp.base) {
                var dqDrag = snapPoint(p, -1, S.cadOp.base, e.shiftKey, e.altKey);
                S.cadOp.destPt = { x: dqDrag.x, y: dqDrag.y };
                var ddDrag = Math.hypot(dqDrag.x - S.cadOp.base.x, dqDrag.y - S.cadOp.base.y);
                var daDrag = segAngle({ x1: S.cadOp.base.x, y1: S.cadOp.base.y, x2: dqDrag.x, y2: dqDrag.y });
                setStatusText(({ copy: '[기준점 복사] ', stretch: '[스트레치] ' }[S.cadOp.kind] || '[기준점 이동] ') + '거리 ' + fmtDistWithUnit(ddDrag) + ' · 각도 ' + fmt(daDrag) + '°', true);
            }
            requestDraw();
            return;
        }
        if (g && g.kind === 'crop') {
            S.cropRect = applyCropDrag(g.orig, g.handle, p.x - g.start.x, p.y - g.start.y);
            syncCropBar();
            requestDraw();
            return;
        }
        if (!g) {
            if (!isTouch && S.cropActive && S.cropRect) {
                var chH = hitCropHandle(p, 14);
                canvas.style.cursor = chH ? chH.cur : (S.spaceDown ? 'grab' : 'default');
                return;
            }
            if (isTouch) return;
            S.grabHover = null;
            if (S.tool === 'poly' && S.polyDraft && S.polyDraft.pts.length) {
                var pd = S.polyDraft.pts;
                var lf = { x: pd[pd.length - 1][0], y: pd[pd.length - 1][1] };
                var pq = snapPoint(p, -1, lf, e.shiftKey, e.altKey);
                S.polyDraft.previewPt = pq;
                setStatusText('폴리선 점 ' + pd.length + '개 · 각도 ' + fmt(segAngle({ x1: lf.x, y1: lf.y, x2: pq.x, y2: pq.y })) + '° · 길이 ' + fmtDistWithUnit(Math.hypot(pq.x - lf.x, pq.y - lf.y)), true);
            } else if (S.tool === 'select' && S.snapEnabled && !S.cadOp && !e.altKey) {
                if (!hitHandle(p)) {
                    var hIdx = hitTest(p);
                    if (hIdx >= 0) {
                        // 잡기 점 표시는 이미 선택된 개체만(선택 안 된 건 끌어도 안 움직임)
                        if (!S.selSet.has(hIdx)) hIdx = -2;
                    }
                    if (hIdx === -2) {
                        S.grabHover = null;
                    } else if (hIdx >= 0) {
                        var ho = S.objs[hIdx];
                        S.grabHover = (ho && findNearestGrabPoint([ho], p, 22 / S.view.scale)) || { x: p.x, y: p.y, snappedToKey: false };
                    } else if (S.dxfModel) {
                        var Vh = vecApi();
                        var dh = (Vh && Vh.hitTestDxfModel)
                            ? Vh.hitTestDxfModel(S.dxfModel, S.info.refW, S.info.refH, p, 7 / S.view.scale, S.hiddenLines, S.hiddenTexts)
                            : null;
                        if (dh && !(dh.kind === 'text' ? S.cadSel.texts : S.cadSel.lines).has(dh.index)) dh = null;
                        if (dh) {
                            var dEnt = Vh.extractDxfEntityAsObj && Vh.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, dh.kind, dh.index, S.lw);
                            S.grabHover = (dEnt && findNearestGrabPoint([dEnt], p, 22 / S.view.scale)) || { x: p.x, y: p.y, snappedToKey: false };
                        }
                    }
                }
            } else if (S.tool !== 'erase' && S.tool !== 'select' && S.tool !== 'wipe') {
                snapPoint(p, -1, null, false, e.altKey);
            }
            requestDraw(); // 십자선이 마우스를 따라오도록 늘 다시 그린다
            return;
        }
        // 끌기 도중 대상이 사라지면(지우기·되돌리기·선택 바뀜) 끌기를 그만둔다
        if ((g.kind === 'handle' && !S.objs[S.sel]) || (g.kind === 'gmove' && !S.guides[S.gsel])) {
            S.drag = null;
            S.snapMark = null;
            requestDraw();
            return;
        }
        if (g.kind === 'cadmove-pending' || g.kind === 'touch-move-pending') {
            var mvThresh = g.kind === 'touch-move-pending' ? 6 : 4;
            if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) >= mvThresh) {
                if (!startMoveDrag(g.start)) { S.drag = null; return; }
                g = S.drag;
            } else {
                requestDraw();
                return;
            }
        }
        if (g.kind === 'touch-pan-or-tap' || g.kind === 'touch-tap-or-pan') {
            if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) >= 8) g.moved = true;
            if (g.moved) {
                S.view.ox = g.ox + (e.clientX - g.sx);
                S.view.oy = g.oy + (e.clientY - g.sy);
            }
        } else if (g.kind === 'touch-box') {
            if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) >= 8) g.moved = true;
            g.cur = p;
            if (g.moved) {
                var crossT = g.cur.x < g.start.x;
                setStatusText(crossT
                    ? (g.remove ? '빨간 점선(우→좌): 걸친 객체 선택 해제' : '초록 점선(우→좌): 걸친 객체 모두 선택')
                    : (g.remove ? '빨간 실선(좌→우): 안쪽 객체 선택 해제' : '파란 실선(좌→우): 완전히 들어온 객체 선택'), true);
            }
        } else if (g.kind === 'pan') {
            S.view.ox = g.ox + (e.clientX - g.sx);
            S.view.oy = g.oy + (e.clientY - g.sy);
        } else if (g.kind === 'stretchbox') {
            g.cur = p;
            setStatusText('[스트레치] 창에 걸친 꼭짓점이 옮겨집니다 — 손을 떼면 대상 확정', true);
        } else if (g.kind === 'boxsel') {
            g.cur = p;
            var cross = g.cur.x < g.start.x;
            setStatusText(cross ? '점선(우→좌): 조금이라도 걸치면 ' + (g.shift ? '선택에서 뺌' : '선택에 더함') : '실선(좌→우): 완전히 들어온 것만 ' + (g.shift ? '선택에서 뺌' : '선택에 더함'), true);
        } else if (g.kind === 'move') {
            var origObjs = g.items.map(function (it) { return it.orig; });
            // 객체 기준점(끝점·모서리·중간점)을 스냅으로 잡았으면 그 기준점이 마우스 커서로 바로 오고, 선택 객체 전체가 함께 따라온다
            var hasKeyGrab = !!(S.snapEnabled && !e.altKey && g.grabPt && g.grabPt.snappedToKey);
            var rawDx = hasKeyGrab ? (p.x - g.grabPt.x) : (p.x - g.start.x);
            var rawDy = hasKeyGrab ? (p.y - g.grabPt.y) : (p.y - g.start.y);
            var mv = { dx: rawDx, dy: rawDy };
            g.grabSnapped = false;
            S.snapMark = null;
            if (S.snapEnabled && !e.altKey) {
                if (hasKeyGrab) {
                    var gsMouse = findSnap(p, g.skipSet, -1);
                    if (gsMouse && g.grabPt) {
                        mv = { dx: gsMouse.x - g.grabPt.x, dy: gsMouse.y - g.grabPt.y };
                        S.snapMark = gsMouse;
                        g.grabSnapped = true;
                    } else {
                        var curGrab = g.grabPt ? { x: g.grabPt.x + rawDx, y: g.grabPt.y + rawDy } : null;
                        var gsGrab = curGrab ? findSnap(curGrab, g.skipSet, -1) : null;
                        if (gsGrab) {
                            mv = { dx: gsGrab.x - g.grabPt.x, dy: gsGrab.y - g.grabPt.y };
                            S.snapMark = gsGrab;
                            g.grabSnapped = true;
                        } else {
                            mv = snapMoveDeltaList(origObjs, rawDx, rawDy, g.skipSet, false);
                        }
                    }
                } else {
                    // 객체 몸통을 잡았을 때: 클릭한 임의 지점이 아니라 객체의 실제 모서리·끝점을 목표 스냅에 우선 정렬
                    mv = snapMoveDeltaList(origObjs, rawDx, rawDy, g.skipSet, false);
                    if (S.snapMark) {
                        g.grabSnapped = true;
                    } else {
                        var gsBody = findSnap(p, g.skipSet, -1);
                        if (gsBody && g.grabPt) {
                            mv = { dx: gsBody.x - g.grabPt.x, dy: gsBody.y - g.grabPt.y };
                            S.snapMark = gsBody;
                            g.grabSnapped = true;
                        }
                    }
                }
            }
            g.curDelta = mv;
            g.items.forEach(function (it) {
                var moved = JSON.parse(JSON.stringify(it.orig));
                translateObj(moved, mv.dx, mv.dy);
                S.objs[it.idx] = moved;
            });
        } else if (g.kind === 'gmove') {
            var gdx = p.x - g.start.x, gdy = p.y - g.start.y;
            if (S.snapEnabled && !e.altKey) {
                var gp = { x: p.x, y: p.y };
                var gs = findSnap(gp, -1, S.gsel);
                S.snapMark = gs;
                if (gs) { gdx += gs.x - gp.x; gdy += gs.y - gp.y; }
            } else S.snapMark = null;
            var gg = S.guides[S.gsel];
            gg.x1 = g.orig.x1 + gdx; gg.y1 = g.orig.y1 + gdy; gg.x2 = g.orig.x2 + gdx; gg.y2 = g.orig.y2 + gdy;
        } else if (g.kind === 'guide') {
            var gq = snapPoint(p, -1, g.start, e.shiftKey, e.altKey);
            g.len = Math.hypot(gq.x - g.start.x, gq.y - g.start.y);
            if (g.len > 0) { g.preview.x2 = gq.x; g.preview.y2 = gq.y; }
            setStatusText('가이드선 각도 ' + fmt(segAngle(g.preview)) + '°', true);
        } else if (g.kind === 'handle') {
            var ob = S.objs[S.sel];
            if (g.h === 'resize') {
                var l = toLocal(g.orig, p);
                var symR = SYMBOLS[ob.k];
                var nw = Math.max(S.unit * 0.1, Math.abs(l.x) * 2);
                var nh = Math.max(S.unit * 0.1, Math.abs(l.y) * 2);
                var lockRatio = (symR && symR.lockAspect) ? !e.shiftKey : e.shiftKey;
                if (lockRatio) {
                    var r0 = (symR && symR.lockAspect && symR.size[1] > 0) ? (symR.size[0] / symR.size[1]) : (g.orig.w / (g.orig.h || 1));
                    nh = (nw * r0 + nh) / (r0 * r0 + 1);
                    nw = nh * r0;
                    var minDim = S.unit * 0.1;
                    if (nh < minDim) { nh = minDim; nw = nh * r0; }
                    if (nw < minDim) { nw = minDim; nh = nw / r0; }
                }
                ob.w = nw; ob.h = nh;
                _lastSize[ob.k] = [nw, nh];
                if (mmPerPx()) _lastSizeMm[ob.k] = [toDisplayDist(nw), toDisplayDist(nh)];
                setStatusText('크기 ' + fmtDistWithUnit(nw) + ' × ' + fmtDistWithUnit(nh), true);
                renderProps();
            } else if (g.h === 'rotate') {
                var ang = (Math.atan2(p.y - ob.y, p.x - ob.x) * 180) / Math.PI + 90;
                if (!e.shiftKey) ang = Math.round(ang / 15) * 15;
                ob.rot = ((ang % 360) + 360) % 360;
                setStatusText('회전 ' + fmt(ob.rot) + '°', true);
                renderProps();
            } else if (g.h.indexOf('c') === 0 && ob.t === 'rect') {
                var ci = parseInt(g.h.slice(1), 10);
                var opp = rectCorners(g.orig)[(ci + 2) % 4];
                var qCorner = snapPoint(p, S.sel, null, false, e.altKey);
                var radR = ((g.orig.rot || 0) * Math.PI) / 180;
                var ux = Math.cos(radR), uy = Math.sin(radR);
                var vx = -uy, vy = ux;
                var dxR = qCorner.x - opp[0], dyR = qCorner.y - opp[1];
                var dw = Math.abs(dxR * ux + dyR * uy), dh = Math.abs(dxR * vx + dyR * vy);
                if (e.shiftKey) { var mSide = Math.max(dw, dh); dw = mSide; dh = mSide; }
                ob.x = (opp[0] + qCorner.x) / 2;
                ob.y = (opp[1] + qCorner.y) / 2;
                ob.w = Math.max(S.unit * 0.05, dw);
                ob.h = Math.max(S.unit * 0.05, dh);
                renderProps();
            } else if (g.h.indexOf('v') === 0 && ob.t === 'poly') {
                var vi = parseInt(g.h.slice(1), 10);
                var prevIdx = vi > 0 ? vi - 1 : (ob.closed ? ob.pts.length - 1 : -1);
                var fromV = prevIdx >= 0 ? { x: g.orig.pts[prevIdx][0], y: g.orig.pts[prevIdx][1] } : null;
                var qv = snapPoint(p, S.sel, fromV, e.shiftKey, e.altKey);
                ob.pts[vi] = [qv.x, qv.y];
                renderProps();
            } else {
                var other = g.h === 'p1' ? { x: ob.x2, y: ob.y2 } : { x: ob.x1, y: ob.y1 };
                var q = snapPoint(p, S.sel, other, e.shiftKey, e.altKey);
                if (g.h === 'p1') { ob.x1 = q.x; ob.y1 = q.y; } else { ob.x2 = q.x; ob.y2 = q.y; }
                setStatusText('각도 ' + fmt(segAngle(ob)) + '° · 길이 ' + fmtDistWithUnit(segLen(ob)), true);
                renderProps();
            }
        } else if (g.kind === 'erase') {
            var last = g.preview.pts[g.preview.pts.length - 1];
            if (Math.hypot(p.x - last[0], p.y - last[1]) > 1 / S.view.scale) g.preview.pts.push([p.x, p.y]);
        } else if (g.kind === 'wipe' || g.kind === 'rect') {
            var wp = snapPoint(p, -1, null, false, e.altKey);
            var rw = Math.abs(wp.x - g.start.x), rh = Math.abs(wp.y - g.start.y);
            if (g.kind === 'rect' && e.shiftKey) {
                var side = Math.max(rw, rh);
                var sx = wp.x >= g.start.x ? 1 : -1, sy = wp.y >= g.start.y ? 1 : -1;
                g.preview.x = g.start.x + (sx * side) / 2;
                g.preview.y = g.start.y + (sy * side) / 2;
                g.preview.w = side;
                g.preview.h = side;
            } else {
                g.preview.x = (g.start.x + wp.x) / 2;
                g.preview.y = (g.start.y + wp.y) / 2;
                g.preview.w = rw;
                g.preview.h = rh;
            }
            if (g.kind === 'rect') setStatusText('네모 ' + fmtDistWithUnit(g.preview.w) + ' × ' + fmtDistWithUnit(g.preview.h), true);
        } else if (g.kind === 'draw') {
            var q2 = snapPoint(p, -1, g.start, e.shiftKey, e.altKey);
            g.preview.x2 = q2.x; g.preview.y2 = q2.y;
            setStatusText('각도 ' + fmt(segAngle(g.preview)) + '° · 길이 ' + fmtDistWithUnit(segLen(g.preview)), true);
        }
        requestDraw();
    }

    function onPointerUp(e) {
        if (!S) return;
        S.pointers.delete(e.pointerId);
        var isTouch = e.pointerType === 'touch';
        if (isTouch) S.hover = null;
        if (S.pinchActive) {
            if (S.pointers.size < 2) S.pinch = null;
            if (S.pointers.size === 0) S.pinchActive = false;
            S.drag = null;
            S.snapMark = null;
            S.grabHover = null;
            requestDraw();
            return;
        }
        var g = S.drag;
        S.drag = null;
        S.snapMark = null;
        S.grabHover = null;
        if (e.type === 'pointercancel') {
            if (g && g.undoSnap && g.kind !== 'pan' && g.kind !== 'touch-pan-or-tap' && g.kind !== 'touch-tap-or-pan') {
                restoreSnap(g.undoSnap, g.selSnap);
                S.undo.pop();
            }
            if (isTouch) setStatusText('', false);
            renderProps();
            requestDraw();
            return;
        }
        if (!g) return;
        if (g.kind === 'cadop-drag') {
            if (g.moved && S.cadOp && S.cadOp.phase === 'dest') {
                handleCadOpTap(toDoc(e.clientX, e.clientY), e.shiftKey, e.altKey, false);
            }
            requestDraw();
            return;
        }
        if (g.kind === 'crop') {
            syncCropBar();
            requestDraw();
            return;
        }
        var minLen = 3 / S.view.scale;
        if (g.kind === 'touch-pan-or-tap') {
            if (!g.moved) touchTapPick(g.p, false);
            renderProps();
            requestDraw();
            return;
        }
        if (g.kind === 'touch-tap-or-pan') {
            if (!g.moved) {
                if (g.action === 'scale') handleScaleTap(g.p, false, false);
                else if (g.action === 'cadop') handleCadOpTap(g.p, false, false, true);
                else if (g.action === 'placeSym') placeSymbol(g.symKey, snapPoint(g.p, -1, null, false, false));
                else if (g.action === 'text') addText(snapPoint(g.p, -1, null, false, false));
                else if (g.action === 'poly') handlePolyTap(g.p, false, false);
            }
            requestDraw();
            return;
        }
        if (g.kind === 'touch-box') {
            if (g.moved) {
                finishBoxSelection(g.start, g.cur, g.remove);
            } else {
                touchTapPick(g.start, g.remove);
            }
            setStatusText('', false);
            renderProps();
            requestDraw();
            return;
        }
        if (g.kind === 'cadmove-pending' || g.kind === 'touch-move-pending') {
            renderProps();
            requestDraw();
            return;
        }
        if (g.kind === 'stretchbox') {
            if (S.cadOp && S.cadOp.kind === 'stretch' && S.cadOp.phase === 'window') {
                if (Math.abs(g.cur.x - g.start.x) > minLen || Math.abs(g.cur.y - g.start.y) > minLen) {
                    stretchPickTargets({
                        x0: Math.min(g.start.x, g.cur.x), y0: Math.min(g.start.y, g.cur.y),
                        x1: Math.max(g.start.x, g.cur.x), y1: Math.max(g.start.y, g.cur.y)
                    });
                } else {
                    toast('클릭이 아니라 끌어서 창을 만들어 주세요.');
                }
            }
            requestDraw();
            return;
        }
        if (g.kind === 'boxsel') {
            var bw = Math.abs(g.cur.x - g.start.x), bh = Math.abs(g.cur.y - g.start.y);
            if (bw > minLen || bh > minLen) {
                finishBoxSelection(g.start, g.cur, g.shift);
            } else if (g.shift) {
                if (g.hitObj >= 0) applyPick([g.hitObj], null, null, true);
                else if (g.hitCad) applyPick(null, g.hitCad.kind === 'text' ? null : [g.hitCad.index], g.hitCad.kind === 'text' ? [g.hitCad.index] : null, true);
            } else if (g.tapClears) {
                clearSelection();
            }
            setTool('select');
            renderProps();
            requestDraw();
            return;
        }
        if (g.kind === 'move' || g.kind === 'handle' || g.kind === 'gmove') {
            if (snapshot() === g.undoSnap) S.undo.pop(); // 실제로 바뀐 것이 없으면 되돌리기 기록 안 함
            if (g.kind === 'gmove') persistGuides();
        } else if (g.kind === 'guide') {
            if (g.len > minLen) {
                pushUndo();
                S.guides.push(g.preview);
                persistGuides();
            }
            setTool('guide');
        } else if (g.kind === 'erase') {
            pushUndo();
            S.objs.push(g.preview);
        } else if (g.kind === 'wipe' || g.kind === 'rect') {
            if (g.preview.w > minLen && g.preview.h > minLen) {
                pushUndo();
                S.objs.push(g.preview);
                clearSelection();
                S.selSet.add(S.objs.length - 1);
                syncSingleSel();
            }
        } else if (g.kind === 'draw') {
            var pv = g.preview;
            if (Math.hypot(pv.x2 - pv.x1, pv.y2 - pv.y1) > minLen) {
                pushUndo();
                S.objs.push(pv);
                clearSelection();
                S.selSet.add(S.objs.length - 1);
                syncSingleSel();
            }
        }
        if (isTouch && !S.cadOp && !S.scaleOp && !S.polyDraft) setStatusText('', false);
        renderProps();
        requestDraw();
    }

    function onWheel(e) {
        if (!S) return;
        e.preventDefault();
        zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    }

    function onDblClick(e) {
        if (!S) return;
        if (S.tool === 'poly' && S.polyDraft) { finishPolyDraft(false); return; }
        var o = S.objs[S.sel];
        if (o && o.t === 'text') { editText(o); return; }
        if (S.cadSel.texts.size === 1 && S.selSet.size === 0 && S.cadSel.lines.size === 0) {
            pushUndo();
            detachCadSelection();
            if (S.objs[S.sel] && S.objs[S.sel].t === 'text') editText(S.objs[S.sel]);
        }
    }

    async function editText(o) {
        var txt = typeof window.appPrompt === 'function'
            ? await window.appPrompt('글자 고치기', o.text)
            : window.prompt('글자 고치기', o.text);
        if (!S || txt == null || !String(txt).trim()) return;
        pushUndo();
        o.text = String(txt).trim();
        renderProps();
        requestDraw();
    }

    // ---------- 선택 개체 속성 ----------
    function fmt(n) { return Math.round(n * 10) / 10; }
    /** 선·벽 각도(도, 오른쪽 0°·위로 +) / 길이 / 시작점 기준으로 다시 놓기 */
    function segAngle(o) {
        var a = (-Math.atan2(o.y2 - o.y1, o.x2 - o.x1) * 180) / Math.PI;
        if (a <= -179.95) a = 180; // -180 ~ 180 (오른쪽 아래로 15°면 -15°)
        return Math.abs(a) < 0.05 ? 0 : a;
    }
    function segLen(o) { return Math.hypot(o.x2 - o.x1, o.y2 - o.y1); }
    function setSeg(o, deg, len) {
        var r = (-deg * Math.PI) / 180;
        len = Math.max(1, len);
        o.x2 = o.x1 + Math.cos(r) * len;
        o.y2 = o.y1 + Math.sin(r) * len;
    }
    function renderProps() {
        var selCnt = S ? totalSelectedCount() : 0;
        var o = S && selCnt === 1 && S.selSet.size === 1 ? S.objs[S.sel] : null;
        if (selCnt > 0) S.gsel = -1; // 개체와 가이드선은 하나만 고른다
        var gd = S && !selCnt && S.guides[S.gsel];
        var exp = !!(S && S.propsExpanded);
        var expBtn = '<button type="button" class="bde-pexp' + (exp ? ' on' : '') + '" data-a="toggleProps" title="상세 속성 열기/접기">' + (exp ? '접기 ▴' : '속성 ▾') + '</button>';
        var clrBtn = '<button type="button" class="bde-pclr" data-a="clearSel" title="선택 해제 (Esc)">✕</button>';
        if (gd) {
            var gBar = '<div class="bde-props-bar">' +
                '<span class="bde-props-sum">가이드선 ' + fmt(segAngle(gd)) + '°</span>' +
                expBtn +
                '<button type="button" data-a="gang:0">0°</button>' +
                '<button type="button" data-a="gang:90">90°</button>' +
                '<button type="button" data-a="gdel" class="bde-del">삭제</button>' +
                clrBtn +
                '</div>';
            var gBody = exp ? ('<div class="bde-props-body">' +
                '<div class="bde-row" title="가이드선 각도(오른쪽 0°, 위로 +)">각도 <input type="number" step="1" data-p="gang" value="' + fmt(segAngle(gd)) + '">° <button type="button" data-a="gang:0">─ 0°</button><button type="button" data-a="gang:90">│ 90°</button></div>' +
                '<div class="bde-row"><button type="button" data-a="gdel" class="bde-del">이 가이드 삭제</button><button type="button" data-a="gclear">가이드 모두 지우기</button></div>' +
                '</div>') : '';
            propsEl.innerHTML = gBar + gBody;
            propsEl.hidden = false;
            syncTouchBar();
            return;
        }
        if (!selCnt) { propsEl.hidden = true; propsEl.innerHTML = ''; syncTouchBar(); return; }
        if (!o) {
            // 다중 선택 또는 기존 CAD 도면 개체 선택
            var V = vecApi();
            var label = '선택 ' + selCnt + '개';
            var shortSum = label;
            var onlyCadText = S.cadSel.texts.size === 1 && S.cadSel.lines.size === 0 && S.selSet.size === 0;
            var onlyCadLine = S.cadSel.lines.size === 1 && S.cadSel.texts.size === 0 && S.selSet.size === 0;
            var cadEnt = (onlyCadLine && S.dxfModel && V)
                ? V.extractDxfEntityAsObj(S.dxfModel, S.info.refW, S.info.refH, 'line', Array.from(S.cadSel.lines)[0], S.lw)
                : null;
            if (onlyCadText) { label = '기존 캐드 글자'; shortSum = '캐드 글자'; }
            else if (cadEnt) {
                label = ({ line: '기존 캐드 선', rect: '기존 캐드 네모', poly: '기존 캐드 폴리선', fill: '기존 캐드 채움' })[cadEnt.t] || '기존 캐드 개체';
                if (cadEnt.t === 'line') shortSum = '캐드 선 ' + fmtDistWithUnit(segLen(cadEnt));
                else if (cadEnt.t === 'rect') shortSum = '캐드 네모 ' + fmtDist(cadEnt.w) + '×' + fmtDist(cadEnt.h);
                else shortSum = label.replace('기존 ', '');
            }
            var mBar = '<div class="bde-props-bar">' +
                '<span class="bde-props-sum">' + shortSum + '</span>' +
                expBtn +
                '<button type="button" data-a="rotR" title="90° 회전 (R)">↻90°</button>' +
                '<button type="button" data-a="dup" title="복제 (Ctrl+D)">복제</button>' +
                '<button type="button" data-a="cadMove" title="기준점 찍어 이동 (M)">이동</button>' +
                '<button type="button" data-a="del" class="bde-del" title="삭제 (Del)">삭제</button>' +
                clrBtn +
                '</div>';
            var mBody = '';
            if (exp) {
                mBody = '<div class="bde-props-body"><div class="bde-row"><b>' + label + '</b></div>';
                if (cadEnt && cadEnt.t === 'line') mBody += '<div class="bde-row" style="color:#64748b">길이 ' + fmtDistWithUnit(segLen(cadEnt)) + ' · 각도 ' + fmt(segAngle(cadEnt)) + '° (점 끌면 바로 편집)</div>';
                else if (cadEnt && cadEnt.t === 'rect') mBody += '<div class="bde-row" style="color:#64748b">폭 ' + fmtDistWithUnit(cadEnt.w) + ' × 높이 ' + fmtDistWithUnit(cadEnt.h) + ' (모서리 끌면 크기조절)</div>';
                else if (cadEnt && cadEnt.t === 'poly') mBody += '<div class="bde-row" style="color:#64748b">꼭짓점 ' + (cadEnt.pts ? cadEnt.pts.length : 0) + '개 ' + (cadEnt.closed ? '(닫힘)' : '(열림)') + '</div>';
                mBody += '<div class="bde-row"><button type="button" data-a="cadCopy" title="기준점 찍어 복사 (C)">기준점 복사(C)</button><button type="button" data-a="cadMove" title="기준점 찍어 이동 (M)">이동(M)</button></div>';
                mBody += '<div class="bde-row"><button type="button" data-a="copy" title="Ctrl+C">복사</button><button type="button" data-a="dup" title="Ctrl+D">복제</button><button type="button" data-a="rotR" title="90° 회전 (R)">⟳90</button>' +
                    ((S.cadSel.lines.size + S.cadSel.texts.size > 0) ? '<button type="button" data-a="detach">꺼내 편집</button>' : '') +
                    '<button type="button" data-a="del" class="bde-del">삭제</button></div></div>';
            }
            propsEl.innerHTML = mBar + mBody;
            propsEl.hidden = false;
            syncTouchBar();
            return;
        }
        var isMm = !!mmPerPx();
        var u = distUnit();
        var dStep = isMm ? '10' : '1';
        var lwStep = isMm ? '5' : '0.5';
        var name = o.t === 'sym' ? (SYMBOLS[o.k] ? SYMBOLS[o.k].label : o.k)
            : ({ wall: '벽체', line: '선', rect: '네모', poly: '폴리선', fill: '채움', erase: '지우개', text: '글자' })[o.t];
        var sum = name;
        if (o.t === 'wall' || o.t === 'line') sum += ' ' + fmtDistWithUnit(segLen(o));
        else if (o.t === 'sym') sum += ' ' + fmtDistWithUnit(o.w);
        else if (o.t === 'rect') sum += ' ' + fmtDist(o.w) + '×' + fmtDist(o.h);
        var quick = '';
        if (o.t === 'sym') {
            quick += '<button type="button" data-a="rotR" title="90° 회전 (R)">↻90°</button>';
            if (o.k !== 'wipe') quick += '<button type="button" data-a="flip" title="좌우 뒤집기 (F)">⇋</button>';
            quick += '<button type="button" data-a="dup" title="복제 (Ctrl+D)">복제</button>';
        } else if (o.t === 'wall' || o.t === 'line') {
            quick += '<button type="button" data-a="ang:0" title="수평(0°)">0°</button>' +
                '<button type="button" data-a="ang:90" title="수직(90°)">90°</button>' +
                '<button type="button" data-a="dup" title="복제 (Ctrl+D)">복제</button>';
        } else if (o.t === 'rect' || o.t === 'text') {
            quick += '<button type="button" data-a="rotR" title="90° 회전 (R)">↻90°</button>' +
                '<button type="button" data-a="dup" title="복제 (Ctrl+D)">복제</button>';
        } else {
            quick += '<button type="button" data-a="dup" title="복제 (Ctrl+D)">복제</button>';
        }
        var bar = '<div class="bde-props-bar">' +
            '<span class="bde-props-sum">' + sum + '</span>' +
            expBtn +
            quick +
            '<button type="button" data-a="del" class="bde-del" title="삭제 (Del)">삭제</button>' +
            clrBtn +
            '</div>';
        var body = '';
        if (exp) {
            var h = '<div class="bde-row"><b>' + name + '</b>' +
                ((o.t === 'sym' && SYMBOLS[o.k] && SYMBOLS[o.k].lockAspect)
                    ? ' <span style="color:#2563eb;font-size:11px;font-weight:600" title="가로·세로 비율 자동 고정 (드래그 중 Shift로 임시 해제)">비율 고정</span>'
                    : '') +
                '</div>';
            if (o.t === 'sym') {
                h += '<div class="bde-row">폭 <input type="number" step="' + dStep + '" data-p="w" value="' + fmtDist(o.w) + '">' + u + ' 높이 <input type="number" step="' + dStep + '" data-p="h" value="' + fmtDist(o.h) + '">' + u + '</div>';
                if (isMm && (o.k === 'door1' || o.k === 'door1Both')) {
                    h += '<div class="bde-row"><button type="button" data-a="wmm:800">800</button><button type="button" data-a="wmm:900">900</button><button type="button" data-a="wmm:1000">1000</button><button type="button" data-a="wmm:1200">1200mm</button></div>';
                } else if (isMm && (o.k === 'door2' || o.k === 'door2Both')) {
                    h += '<div class="bde-row"><button type="button" data-a="wmm:1600">1600</button><button type="button" data-a="wmm:1800">1800</button><button type="button" data-a="wmm:2000">2000</button><button type="button" data-a="wmm:2400">2400mm</button></div>';
                }
                h += '<div class="bde-row">회전 <input type="number" data-p="rot" value="' + fmt(o.rot || 0) + '">° <button type="button" data-a="rotL">⟲90</button><button type="button" data-a="rotR">⟳90</button>' +
                    (o.k !== 'wipe' ? '<button type="button" data-a="flip">좌우 뒤집기</button>' : '') + '</div>';
                if (SYMBOLS[o.k] && SYMBOLS[o.k].cut) {
                    var cutTip = SYMBOLS[o.k].cutAt === 'center'
                        ? '문 가운데 기존 벽선을 문 폭만큼 흰색으로 지웁니다. 0이면 끔'
                        : '문 아래쪽 기존 벽선을 문 폭만큼 흰색으로 지웁니다. 0이면 끔';
                    h += '<div class="bde-row" title="' + cutTip + '">벽 뚫기 <input type="number" step="' + dStep + '" data-p="cut" value="' + fmtDist(o.cut || 0) + '">' + u + '</div>';
                }
                if (SYMBOLS[o.k] && SYMBOLS[o.k].leaf) {
                    h += '<div class="bde-row" title="문짝(여닫는 판) 두께. 0이면 가는 한 줄">문짝 두께 <input type="number" step="' + lwStep + '" min="0" data-p="leaf" value="' + fmtDist(o.leaf || 0) + '">' + u + '</div>' +
                        (isMm
                            ? '<div class="bde-row"><button type="button" data-a="leafmm:0">한 줄</button><button type="button" data-a="leafmm:40">40</button><button type="button" data-a="leafmm:50">50</button><button type="button" data-a="leafmm:80">80mm</button></div>'
                            : '<div class="bde-row"><button type="button" data-a="leaf:0">한 줄</button><button type="button" data-a="leaf:0.08">얇게</button><button type="button" data-a="leaf:0.16">보통</button><button type="button" data-a="leaf:0.3">두껍게</button></div>');
                }
                if (o.k !== 'wipe') {
                    h += '<div class="bde-row" title="이 기호의 선 굵기">선 굵기 <input type="number" step="' + lwStep + '" min="0.1" data-p="lw" value="' + fmtDist(o.lw || S.lw) + '">' + u + '</div>';
                }
            } else if (o.t === 'rect') {
                h += '<div class="bde-row">폭 <input type="number" step="' + dStep + '" data-p="w" value="' + fmtDist(o.w) + '">' + u + ' 높이 <input type="number" step="' + dStep + '" data-p="h" value="' + fmtDist(o.h) + '">' + u + '</div>';
                h += '<div class="bde-row">회전 <input type="number" data-p="rot" value="' + fmt(o.rot || 0) + '">° <button type="button" data-a="rotL">⟲90</button><button type="button" data-a="rotR">⟳90</button></div>';
                h += '<div class="bde-row">굵기 <input type="number" step="' + lwStep + '" min="0.1" data-p="lw" value="' + fmtDist(o.lw || S.lw) + '">' + u + ' <button type="button" data-a="explode" title="네 변을 각각의 선으로 분해">분해</button></div>';
            } else if (o.t === 'poly') {
                h += '<div class="bde-row">꼭짓점 ' + (o.pts ? o.pts.length : 0) + '개 <button type="button" data-a="toggleClosed">' + (o.closed ? '열기' : '닫기') + '</button> <button type="button" data-a="explode" title="각 변을 개별 선으로 분해">분해</button></div>';
                h += '<div class="bde-row">굵기 <input type="number" step="' + lwStep + '" min="0.1" data-p="lw" value="' + fmtDist(o.lw || S.lw) + '">' + u + '</div>';
            } else if (o.t === 'wall' || o.t === 'line') {
                if (o.t === 'wall') {
                    h += '<div class="bde-row">두께 <input type="number" step="' + dStep + '" min="0.5" data-p="th" value="' + fmtDist(o.th) + '">' + u + '</div>';
                    if (isMm) h += '<div class="bde-row"><button type="button" data-a="thmm:100">100</button><button type="button" data-a="thmm:150">150</button><button type="button" data-a="thmm:200">200</button><button type="button" data-a="thmm:250">250</button><button type="button" data-a="thmm:300">300mm</button></div>';
                }
                h += '<div class="bde-row" title="시작점(첫 점)을 기준으로 돌리고 늘립니다. 각도는 오른쪽이 0°, 위로 갈수록 +">각도 <input type="number" step="1" data-p="ang" value="' + fmt(segAngle(o)) + '">° 길이 <input type="number" step="' + dStep + '" min="1" data-p="len" value="' + fmtDist(segLen(o)) + '">' + u + '</div>';
                h += '<div class="bde-row">' + (o.t === 'wall' ? '테두리 ' : '') + '굵기 <input type="number" step="' + lwStep + '" min="0.1" data-p="lw" value="' + fmtDist(o.lw || S.lw) + '">' + u + ' <button type="button" data-a="ang:0">─ 0°</button><button type="button" data-a="ang:90">│ 90°</button></div>';
                h += '<div class="bde-row" title="이 선(벽은 가운데 선) 방향 그대로 가이드선을 하나 긋습니다"><button type="button" data-a="toGuide">이 선으로 가이드 긋기</button></div>';
            }
            if (o.t === 'wall') {
                h += '<div class="bde-row">벽 속 <button type="button" data-a="fill:white">비움</button><button type="button" data-a="fill:hatch">빗금</button><button type="button" data-a="fill:solid">채움</button></div>';
            } else if (o.t === 'text') {
                h += '<div class="bde-row"><input type="text" data-p="text" value="' + String(o.text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') + '"></div>';
                h += '<div class="bde-row">크기 <input type="number" step="' + dStep + '" data-p="size" value="' + fmtDist(o.size) + '">' + u + ' 회전 <input type="number" data-p="rot" value="' + fmt(o.rot || 0) + '">°</div>';
                h += '<div class="bde-row"><button type="button" data-a="tsize:0.7">작게</button><button type="button" data-a="tsize:1.2">보통</button><button type="button" data-a="tsize:2">크게</button><button type="button" data-a="rotL">⟲90</button><button type="button" data-a="rotR">⟳90</button></div>';
            }
            h += '<div class="bde-row"><button type="button" data-a="cadCopy" title="기준점 찍어 복사 (C)">기준점 복사(C)</button><button type="button" data-a="cadMove" title="기준점 찍어 이동 (M)">이동(M)</button></div>';
            h += '<div class="bde-row"><button type="button" data-a="copy" title="Ctrl+C — 붙여넣기는 Ctrl+V(마우스 자리)">복사</button><button type="button" data-a="dup">복제</button><button type="button" data-a="front">맨 앞</button><button type="button" data-a="del" class="bde-del">삭제</button></div>';
            body = '<div class="bde-props-body">' + h + '</div>';
        }
        propsEl.innerHTML = bar + body;
        propsEl.hidden = false;
        syncTouchBar();
    }
    var _propUndoArmed = false;
    function onPropInput(e) {
        var el = e.target;
        var key = el.getAttribute('data-p');
        if (key === 'gang' && S && S.guides[S.gsel]) {
            var gv = parseFloat(el.value);
            if (!isFinite(gv)) return;
            if (!_propUndoArmed) { pushUndo(); _propUndoArmed = true; setTimeout(function () { _propUndoArmed = false; }, 800); }
            var gd = S.guides[S.gsel];
            setSeg(gd, gv, Math.max(segLen(gd), S.unit * 10));
            persistGuides();
            requestDraw();
            return;
        }
        var o = S && S.objs[S.sel];
        if (!key || !o) return;
        if (!_propUndoArmed) { pushUndo(); _propUndoArmed = true; setTimeout(function () { _propUndoArmed = false; }, 800); }
        if (key === 'text') { if (el.value.trim()) o.text = el.value; }
        else {
            var v = parseFloat(el.value);
            if (!isFinite(v)) return;
            var isMm = !!mmPerPx();
            if (key === 'ang' || key === 'len') {
                var lenDoc = key === 'len' ? Math.max(isMm ? 0.2 : 1, fromDisplayDist(v)) : segLen(o);
                setSeg(o, key === 'ang' ? v : segAngle(o), lenDoc);
                requestDraw();
                return;
            }
            if (key === 'rot') {
                v = ((v % 360) + 360) % 360;
            } else {
                var minDisp = (key === 'cut' || key === 'leaf') ? 0 : (key === 'lw' ? 0.1 : 0.5);
                var dv = Math.max(minDisp, v);
                var docVal = fromDisplayDist(dv);
                if (key === 'cut' || key === 'leaf') docVal = Math.max(0, docVal);
                else if (key === 'lw') docVal = Math.max(isMm ? 0.05 : 0.1, docVal);
                else docVal = Math.max(isMm ? 0.1 : 0.5, docVal);
                v = docVal;
            }
            o[key] = v;
            if (o.t === 'sym' && SYMBOLS[o.k] && SYMBOLS[o.k].lockAspect && SYMBOLS[o.k].size[1] > 0 && (key === 'w' || key === 'h')) {
                var rP = SYMBOLS[o.k].size[0] / SYMBOLS[o.k].size[1];
                if (key === 'w') {
                    o.h = Math.max(isMm ? 0.1 : 0.5, o.w / rP);
                    var hInp = propsEl.querySelector('input[data-p="h"]');
                    if (hInp) hInp.value = String(fmtDist(o.h));
                } else {
                    o.w = Math.max(isMm ? 0.1 : 0.5, o.h * rP);
                    var wInp = propsEl.querySelector('input[data-p="w"]');
                    if (wInp) wInp.value = String(fmtDist(o.w));
                }
            }
            if (key === 'th') { S.wallTh = v; syncOptInputs(); }
            if (key === 'lw') { S.lw = v; syncOptInputs(); }
            if (o.t === 'sym' && (key === 'w' || key === 'h')) {
                _lastSize[o.k] = [o.w, o.h];
                if (isMm) _lastSizeMm[o.k] = [toDisplayDist(o.w), toDisplayDist(o.h)];
            }
            if (o.t === 'sym' && key === 'leaf') {
                _lastLeaf[o.k] = v;
                if (isMm) _lastLeafMm[o.k] = toDisplayDist(v);
            }
        }
        requestDraw();
    }
    function onPropClick(e) {
        var b = e.target.closest('button[data-a]');
        if (!b) return;
        act(b.getAttribute('data-a'));
    }
    function act(a) {
        if (a === 'toggleProps') {
            if (!S) return;
            S.propsExpanded = !S.propsExpanded;
            if (S.propsExpanded && S.cfgOpen) setCfgOpen(false);
            renderProps();
            return;
        }
        if (a === 'clearSel') {
            clearSelection();
            renderProps();
            requestDraw();
            return;
        }
        if (a === 'gclear') { clearGuides(); return; }
        if (a === 'copy') { copySel(false); return; }
        if (a === 'cadCopy') { startCadOp('copy'); return; }
        if (a === 'cadMove') { startCadOp('move'); return; }
        var gd = S.guides[S.gsel];
        if (gd && !hasSelection()) {
            if (a === 'del' || a === 'gdel') {
                pushUndo();
                S.guides.splice(S.gsel, 1);
                S.gsel = -1;
            } else if (a.indexOf('gang:') === 0) {
                pushUndo();
                setSeg(gd, Number(a.slice(5)), Math.max(segLen(gd), S.unit * 10));
            } else return;
            persistGuides();
            renderProps();
            requestDraw();
            return;
        }
        if (!hasSelection()) return;
        if (a === 'del') {
            pushUndo();
            Array.from(S.selSet).sort(function (x, y) { return y - x; }).forEach(function (idx) {
                if (idx >= 0 && idx < S.objs.length) S.objs.splice(idx, 1);
            });
            S.cadSel.lines.forEach(function (idx) { S.hiddenLines.add(idx); });
            S.cadSel.texts.forEach(function (ti) { S.hiddenTexts.add(ti); });
            clearSelection();
            syncHiddenMasks();
        } else if (a === 'detach') {
            pushUndo();
            detachCadSelection();
        } else if (a === 'dup') {
            var clones = collectSelectedClones();
            if (!clones.length) return;
            pushUndo();
            clearSelection();
            clones.forEach(function (c) {
                translateObj(c, S.unit * 0.8, S.unit * 0.8);
                S.objs.push(c);
                S.selSet.add(S.objs.length - 1);
            });
            syncSingleSel();
        } else if (a === 'rotL' || a === 'rotR') {
            var deg = a === 'rotR' ? 90 : -90;
            if (totalSelectedCount() === 1 && S.selSet.size === 1) {
                var o1 = S.objs[S.sel];
                if (!o1) return;
                pushUndo();
                if (o1.t === 'sym' || o1.t === 'text' || o1.t === 'rect') {
                    o1.rot = (((o1.rot || 0) + deg) % 360 + 360) % 360;
                } else {
                    var cc1 = objCenter(o1);
                    rotateObjAround(o1, cc1.x, cc1.y, deg);
                }
            } else {
                pushUndo();
                detachCadSelection();
                var listR = Array.from(S.selSet).map(function (i) { return S.objs[i]; }).filter(Boolean);
                var gbR = groupBounds(listR);
                var gcx = (gbR.x0 + gbR.x1) / 2, gcy = (gbR.y0 + gbR.y1) / 2;
                listR.forEach(function (ob) { rotateObjAround(ob, gcx, gcy, deg); });
            }
        } else {
            var o = S.objs[S.sel];
            if (!o) return;
            if (a === 'explode') {
                if (o.t !== 'rect' && o.t !== 'poly') return;
                var ptsE = o.t === 'rect' ? rectCorners(o) : (o.pts || []);
                if (ptsE.length < 2) return;
                var segNE = (o.t === 'rect' || o.closed) ? ptsE.length : ptsE.length - 1;
                pushUndo();
                S.objs.splice(S.sel, 1);
                clearSelection();
                for (var ei = 0; ei < segNE; ei++) {
                    var pa = ptsE[ei], pb = ptsE[(ei + 1) % ptsE.length];
                    S.objs.push({ t: 'line', x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1], lw: o.lw || S.lw });
                    S.selSet.add(S.objs.length - 1);
                }
                syncSingleSel();
            } else if (a === 'toggleClosed') {
                if (o.t !== 'poly') return;
                pushUndo();
                o.closed = !o.closed;
            } else if (a === 'toGuide') {
                if ((o.t !== 'wall' && o.t !== 'line') || segLen(o) <= 0) return;
                pushUndo();
                S.guides.push({ x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2 });
                persistGuides();
                toast('가이드선을 그었습니다');
            } else if (a === 'front') {
                pushUndo();
                S.objs.splice(S.sel, 1);
                S.objs.push(o);
                clearSelection();
                S.selSet.add(S.objs.length - 1);
                syncSingleSel();
            } else if (a === 'flip') {
                if (o.t !== 'sym') return;
                pushUndo();
                o.flip = !o.flip;
            } else if (a.indexOf('ang:') === 0) {
                if (o.t !== 'wall' && o.t !== 'line') return;
                pushUndo();
                setSeg(o, Number(a.slice(4)), segLen(o));
            } else if (a.indexOf('tsize:') === 0) {
                if (o.t !== 'text') return;
                pushUndo();
                o.size = Number(a.slice(6)) * S.unit;
            } else if (a.indexOf('leaf:') === 0) {
                if (o.t !== 'sym' || !(SYMBOLS[o.k] && SYMBOLS[o.k].leaf)) return;
                pushUndo();
                o.leaf = Number(a.slice(5)) * S.unit;
                _lastLeaf[o.k] = o.leaf;
            } else if (a.indexOf('leafmm:') === 0) {
                var lmm = Number(a.slice(7));
                if (o.t !== 'sym' || !(SYMBOLS[o.k] && SYMBOLS[o.k].leaf) || !(lmm >= 0)) return;
                pushUndo();
                o.leaf = fromDisplayDist(lmm);
                _lastLeaf[o.k] = o.leaf;
                if (mmPerPx()) _lastLeafMm[o.k] = lmm;
            } else if (a.indexOf('wmm:') === 0) {
                var wmm = Number(a.slice(4));
                if (o.t !== 'sym' || !(wmm > 0)) return;
                pushUndo();
                o.w = fromDisplayDist(wmm);
                if (SYMBOLS[o.k] && SYMBOLS[o.k].lockAspect && SYMBOLS[o.k].size[1] > 0) {
                    o.h = o.w / (SYMBOLS[o.k].size[0] / SYMBOLS[o.k].size[1]);
                }
                _lastSize[o.k] = [o.w, o.h];
                if (mmPerPx()) _lastSizeMm[o.k] = [toDisplayDist(o.w), toDisplayDist(o.h)];
            } else if (a.indexOf('thmm:') === 0) {
                var thmm = Number(a.slice(5));
                if (o.t !== 'wall' || !(thmm > 0)) return;
                pushUndo();
                o.th = fromDisplayDist(thmm);
                S.wallTh = o.th;
                syncOptInputs();
            } else if (a.indexOf('fill:') === 0) {
                if (o.t !== 'wall') return;
                pushUndo();
                o.fill = a.slice(5);
            }
        }
        renderProps();
        requestDraw();
    }

    // ---------- 위쪽 단추·설정 ----------
    function onRootClick(e) {
        var tb = e.target.closest('[data-tool]');
        if (tb && S) {
            if (S.cfgOpen) setCfgOpen(false);
            if (S.cropActive) toggleCropMode(false);
            if (S.propsExpanded) { S.propsExpanded = false; renderProps(); }
            if (tb.getAttribute('data-tool') === 'stretch') { startStretch(); return; }
            if (tb.getAttribute('data-tool') === 'trim' || tb.getAttribute('data-tool') === 'extend') { startTrimExtend(tb.getAttribute('data-tool')); return; }
            if (S.cadOp) S.cadOp = null; // 하던 기준점 복사·이동·스트레치는 그만두고 고른 도구로
            setTool(tb.getAttribute('data-tool'));
            return;
        }
        var ab = e.target.closest('[data-act]');
        if (!ab || !S) return;
        var a = ab.getAttribute('data-act');
        if (a === 'toggleCfg') {
            var next = !S.cfgOpen;
            if (next && S.propsExpanded) { S.propsExpanded = false; renderProps(); }
            setCfgOpen(next);
            return;
        }
        if (a === 'closeCfg') { setCfgOpen(false); return; }
        if (a === 'undo') doUndo();
        else if (a === 'redo') doRedo();
        else if (a === 'fit') fitView();
        else if (a === 'toggleSnap') toggleSnap();
        else if (a === 'toggleCrop') toggleCropMode();
        else if (a === 'calibScale') { setCfgOpen(false); startScaleCalib(); }
        else if (a === 'clearGuides') clearGuides();
        else if (a === 'save') save();
        else if (a === 'close') close();
    }
    function syncScaleButton() {
        if (!root || !S) return;
        var cal = !!S.scaleOp;
        var txt = cal ? '📏 점 찍는 중…'
            : (S.calibMmPerPx > 0 ? '📏 축척: mm(맞춤)'
                : (S.dxfMmPerPx > 0 ? '📏 축척: mm(DXF)' : '📏 축척(px)'));
        root.querySelectorAll('[data-act="calibScale"]').forEach(function (b) {
            b.classList.toggle('cal', cal);
            b.classList.toggle('on', !cal && !!mmPerPx());
            b.textContent = txt;
        });
        syncTouchBar();
    }
    function startScaleCalib() {
        if (!S) return;
        if (S.scaleOp) {
            S.scaleOp = null;
            syncScaleButton();
            setTool(S.tool);
            return;
        }
        if (S.polyDraft) finishPolyDraft(false);
        S.cadOp = null;
        S.scaleOp = { p1: null, p2: null };
        S.snapMark = null;
        S.grabHover = null;
        canvas.style.cursor = 'crosshair';
        syncScaleButton();
        setStatusText('[축척 설정] 길이를 아는 구간의 시작점을 찍으세요', true);
        requestDraw();
    }
    async function finishScaleCalib(pxDist) {
        var st = S;
        if (!st) return;
        var hint = mmPerPx() ? String(fmtDist(pxDist)) : '';
        var msg = '선택한 구간의 실제 길이를 mm로 입력하세요\n(예: 여닫이문 900, 기둥 간격 8400 · 0 입력 시 맞춤 축척 해제)';
        var ans = typeof window.appPrompt === 'function'
            ? await window.appPrompt(msg, hint)
            : window.prompt(msg, hint);
        if (!S || S !== st) return;
        if (ans != null && String(ans).trim() !== '') {
            var val = parseFloat(String(ans).replace(/,/g, '').trim());
            if (val === 0) {
                S.calibMmPerPx = null;
                saveCalibMmPerPx(S.info, null);
                toast('맞춤 축척을 해제했습니다.');
            } else if (isFinite(val) && val > 0) {
                S.calibMmPerPx = val / pxDist;
                saveCalibMmPerPx(S.info, S.calibMmPerPx);
                toast('축척 설정 완료 (' + Math.round(val) + 'mm 기준) — 크기·두께를 mm로 입력합니다.');
            } else {
                toast('올바른 길이(mm)를 입력해 주세요.', 'warning');
            }
        }
        S.scaleOp = null;
        syncScaleButton();
        syncOptInputs();
        renderProps();
        setTool(S.tool);
    }
    function syncSnapButton() {
        if (!root || !S) return;
        var b = root.querySelector('[data-act="toggleSnap"]');
        if (!b) return;
        var on = !!S.snapEnabled;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.innerHTML = '🧲<span class="bde-snap-txt"> ' + (on ? '스냅' : '스냅 끔') + '</span>';
    }
    function toggleSnap() {
        if (!S) return;
        S.snapEnabled = !S.snapEnabled;
        persistSnapPref(S.snapEnabled);
        if (!S.snapEnabled) { S.snapMark = null; S.grabHover = null; }
        syncSnapButton();
        toast(S.snapEnabled ? '객체 스냅 켜짐 (F3)' : '객체 스냅 꺼짐 (F3)');
        requestDraw();
    }
    function clearGuides() {
        if (!S.guides.length) { toast('지울 가이드선이 없습니다.'); return; }
        pushUndo();
        S.guides = [];
        S.gsel = -1;
        persistGuides();
        renderProps();
        requestDraw();
        toast('가이드선을 모두 지웠습니다 (Ctrl+Z로 되돌리기)');
    }
    function onOptChange(e) {
        if (!S) return;
        var el = e.target;
        var k = el.getAttribute('data-opt');
        var o = S.objs[S.sel];
        if (k === 'angleStep') S.angleStep = Number(el.value) || 0;
        else if (k === 'eraser') S.eraserSize = (S.unit / 10) * Number(el.value);
        else if (k === 'wallTh') {
            S.wallTh = mmPerPx() ? fromDisplayDist(Number(el.value) * 10) : (S.unit / 20) * Number(el.value);
            // 벽을 골라 두었으면 그 벽 두께도 같이(예전엔 새로 그릴 벽에만 먹어서 「두께 조절이 안 된다」)
            if (o && o.t === 'wall') { armOptUndo(); o.th = S.wallTh; renderProps(); }
        } else if (k === 'wallThNum') {
            var wn = parseFloat(el.value);
            if (!(wn > 0) || !isFinite(wn)) return;
            S.wallTh = Math.max(0.2, fromDisplayDist(wn));
            var wtRng = root.querySelector('[data-opt="wallTh"]');
            if (wtRng) {
                var rVal = mmPerPx() ? Math.round(wn / 10) : Math.round(S.wallTh / (S.unit / 20));
                wtRng.value = String(Math.max(1, Math.min(60, rVal)));
            }
            if (o && o.t === 'wall') { armOptUndo(); o.th = S.wallTh; renderProps(); }
        } else if (k === 'lw') {
            S.lw = (S.lwUnit / 2) * Number(el.value);
            if (S.selSet.size) {
                armOptUndo();
                S.selSet.forEach(function (idx) {
                    var ob = S.objs[idx];
                    if (ob && (ob.t === 'wall' || ob.t === 'line' || ob.t === 'rect' || ob.t === 'poly' || ob.t === 'sym')) ob.lw = S.lw;
                });
                renderProps();
            }
        } else if (k === 'wallFill') {
            S.wallFill = el.value;
            if (o && o.t === 'wall' && e.type === 'change') { pushUndo(); o.fill = S.wallFill; renderProps(); }
        }
        updateOptVals();
        requestDraw();
    }
    var _optUndoArmed = false;
    function armOptUndo() {
        if (_optUndoArmed) return;
        pushUndo();
        _optUndoArmed = true;
        setTimeout(function () { _optUndoArmed = false; }, 800);
    }
    function updateOptVals() {
        var wnEl = root.querySelector('[data-opt="wallThNum"]');
        if (wnEl && document.activeElement !== wnEl) {
            wnEl.value = String(fmtDist(S.wallTh));
            wnEl.step = mmPerPx() ? '10' : '1';
        }
        var b = root.querySelector('[data-val="lw"]');
        if (b) b.textContent = fmtDistWithUnit(S.lw);
        root.querySelectorAll('[data-unit="dist"]').forEach(function (u) { u.textContent = distUnit(); });
    }
    function syncOptInputs() {
        root.querySelector('[data-opt="angleStep"]').value = String(S.angleStep || 0);
        root.querySelector('[data-opt="eraser"]').value = String(Math.round(S.eraserSize / (S.unit / 10)));
        var wtSlider = mmPerPx() ? Math.round(toDisplayDist(S.wallTh) / 10) : Math.round(S.wallTh / (S.unit / 20));
        root.querySelector('[data-opt="wallTh"]').value = String(Math.max(1, Math.min(60, wtSlider)));
        root.querySelector('[data-opt="lw"]').value = String(Math.round(S.lw / (S.lwUnit / 2)));
        root.querySelector('[data-opt="wallFill"]').value = S.wallFill;
        updateOptVals();
    }
    function updateButtons() {
        var u = root.querySelector('[data-act="undo"]');
        var r = root.querySelector('[data-act="redo"]');
        if (u) u.disabled = !S.undo.length;
        if (r) r.disabled = !S.redo.length;
    }

    // ---------- 키보드 ----------
    function isTypingTarget(t) {
        return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    }
    function onKeyDown(e) {
        if (!S || root.hidden) return;
        if (window.appDialog && window.appDialog.isOpen && window.appDialog.isOpen()) return;
        var typing = isTypingTarget(e.target);
        var k = e.key;
        var mod = e.ctrlKey || e.metaKey;
        var handled = true;
        if (typing) {
            // 속성 칸에 쓰는 중: 앱 단축키만 막고 글자는 그대로
            if (k === 'Escape') e.target.blur();
            e.stopImmediatePropagation();
            return;
        }
        // 캐드식 두 글자 명령(TR·EX): 앞 글자(T·E)로 잠깐 바뀐 도구는 되돌리고 명령을 연다
        var seqPrev = S._keySeq;
        S._keySeq = null;
        function seqHit(code) {
            if (!seqPrev || seqPrev.code !== code || Date.now() - seqPrev.at > 1200) return false;
            if (seqPrev.cadOp) S.cadOp = seqPrev.cadOp;
            setTool(seqPrev.tool);
            return true;
        }
        if (!mod && !e.altKey && (e.code === 'KeyT' || e.code === 'KeyE')) {
            S._keySeq = { code: e.code, at: Date.now(), tool: S.tool, cadOp: null };
        }
        // 2026-12-14 [I37] Ctrl+Z·Y·D·S도 자판 위치(e.code)로 — 한글 입력 상태면 e.key가 ㅋ·ㅛ·ㅇ·ㄴ이라 안 먹었다
        var isZ = k === 'z' || k === 'Z' || e.code === 'KeyZ';
        if (mod && isZ && !e.shiftKey) doUndo();
        else if (mod && (k === 'y' || k === 'Y' || e.code === 'KeyY' || (isZ && e.shiftKey))) doRedo();
        else if (mod && !e.shiftKey && !e.altKey && (e.code === 'KeyA' || k === 'a' || k === 'A')) {
            clearSelection();
            S.objs.forEach(function (_o, idx) { S.selSet.add(idx); });
            S.picked = true;
            syncSingleSel();
            renderProps();
            requestDraw();
        }
        else if (mod && !e.shiftKey && !e.altKey && (e.code === 'KeyC' || k === 'c' || k === 'C')) copySel(false);
        else if (mod && !e.shiftKey && !e.altKey && (e.code === 'KeyX' || k === 'x' || k === 'X')) copySel(true);
        else if (mod && !e.shiftKey && !e.altKey && (e.code === 'KeyV' || k === 'v' || k === 'V')) paste();
        else if (mod && (k === 'd' || k === 'D' || e.code === 'KeyD')) act('dup');
        else if (mod && (k === 's' || k === 'S' || e.code === 'KeyS')) save();
        else if (k === 'F3' && !mod && !e.altKey) toggleSnap();
        else if (S.tool === 'poly' && S.polyDraft && k === 'Enter') finishPolyDraft(false);
        else if (S.tool === 'poly' && S.polyDraft && !mod && !e.altKey && e.code === 'KeyC') {
            if (S.polyDraft.pts.length >= 3) finishPolyDraft(true);
            else toast('폴리선을 닫으려면 점이 3개 이상 필요합니다.');
        } else if (S.tool === 'poly' && S.polyDraft && k === 'Backspace') {
            S.polyDraft.pts.pop();
            if (!S.polyDraft.pts.length) S.polyDraft = null;
            requestDraw();
        } else if (k === 'Delete' || k === 'Backspace') act('del');
        else if (!mod && !e.altKey && e.code === 'KeyC' && hasSelection()) startCadOp('copy');
        else if (!mod && !e.altKey && e.code === 'KeyM' && hasSelection()) startCadOp('move');
        else if (!mod && !e.altKey && e.code === 'KeyS') startStretch();
        else if (!mod && !e.altKey && e.code === 'KeyR' && seqHit('KeyT')) startTrimExtend('trim'); // T→R = 트림
        else if (!mod && !e.altKey && e.code === 'KeyX' && seqHit('KeyE')) startTrimExtend('extend'); // E→X = 연장
        // 2026-12-14 [I31] 자판 위치(e.code)로도 — 한글 입력 상태면 e.key가 ㄱ·ㄹ이라 회전·뒤집기가 안 됐다
        else if (!mod && !e.altKey && (k === 'r' || k === 'R' || e.code === 'KeyR')) act(e.shiftKey ? 'rotL' : 'rotR');
        else if (!mod && !e.altKey && (k === 'f' || k === 'F' || e.code === 'KeyF')) act('flip');
        else if (k === 'Escape') {
            if (S.cfgOpen) { setCfgOpen(false); return; }
            if (S.cropActive) { toggleCropMode(false); return; }
            if (S.propsExpanded) { S.propsExpanded = false; renderProps(); return; }
            if (S.scaleOp) { S.scaleOp = null; syncScaleButton(); setTool(S.tool); return; }
            if (S.cadOp) { S.cadOp = null; setTool('select'); return; }
            if (S.polyDraft) {
                if (S.polyDraft.pts.length >= 2) finishPolyDraft(false);
                else { S.polyDraft = null; syncTouchBar(); requestDraw(); }
                return;
            }
            // ESC: 선택을 풀고 「선택·이동」 도구로 — 편집 창은 닫지 않는다(닫기는 「닫기」 버튼으로만)
            if (hasSelection() || S.gsel >= 0) { clearSelection(); renderProps(); requestDraw(); }
            if (S.tool !== 'select') setTool('select');
        } else if (!mod && !e.altKey && TOOL_KEYS[e.code]) {
            if (S.cadOp) S.cadOp = null; // 하던 캐드 명령은 그만두고 그 도구로
            setTool(TOOL_KEYS[e.code]);
        } // 한글 입력 상태여도 같은 자판 위치로 동작
        else if (S.cropActive && S.cropRect && (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown')) {
            var step = (e.shiftKey ? 25 : 5) / Math.max(0.2, S.view.scale);
            if (k === 'ArrowLeft') S.cropRect.x -= step;
            else if (k === 'ArrowRight') S.cropRect.x += step;
            else if (k === 'ArrowUp') S.cropRect.y -= step;
            else if (k === 'ArrowDown') S.cropRect.y += step;
            syncCropBar();
            requestDraw();
        }
        else if (k === ' ') { S.spaceDown = true; canvas.style.cursor = 'grab'; }
        else if (k === '0' && !mod) fitView();
        else handled = false;
        e.stopImmediatePropagation(); // 편집기가 열려 있는 동안 도면 점검 화면 단축키는 쉬게 한다
        if (handled) e.preventDefault();
    }
    function onKeyUp(e) {
        if (!S || root.hidden) return;
        if (e.key === ' ') { S.spaceDown = false; setTool(S.tool); }
    }

    // ---------- 내보내기·저장 ----------
    function exportDataUrl() {
        var W = S.info.refW, H = S.info.refH;
        var cr = S.cropRect;
        var nat = Math.max(S.img.naturalWidth || 0, S.img.naturalHeight || 0);
        var long = Math.max(W, H);
        var outW = W, outH = H, k = 1;
        if (cr && cr.w > 0 && cr.h > 0) {
            outW = cr.w >= cr.h ? 4000 : Math.max(100, Math.round(4000 * (cr.w / cr.h)));
            outH = cr.w >= cr.h ? Math.max(100, Math.round(4000 * (cr.h / cr.w))) : 4000;
            var srcPxPerDoc = Math.max((S.img.naturalWidth || W) / W, (S.img.naturalHeight || H) / H);
            k = (Math.max(cr.w, cr.h) * srcPxPerDoc >= 6400 && outW * outH * 4 <= 40000000) ? 2 : 1;
        } else {
            // 바탕 그림이 더 선명하면 2배로 내보낸다. 긴 변이 정확히 4000일 때만 — 4000 티어로 줄였을 때 지금 좌표 기준과
            // 같은 크기가 나와야 마킹이 1픽셀도 안 밀린다.
            k = (long === 4000 && nat >= long * 1.6 && W * H * 4 <= 40000000) ? 2 : 1;
        }
        var cv = document.createElement('canvas');
        cv.width = outW * k;
        cv.height = outH * k;
        var c = cv.getContext('2d');
        c.fillStyle = '#fff';
        c.fillRect(0, 0, cv.width, cv.height);
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        if (cr && cr.w > 0 && cr.h > 0) {
            var sx = (outW * k) / cr.w, sy = (outH * k) / cr.h;
            c.setTransform(sx, 0, 0, sy, -cr.x * sx, -cr.y * sy);
            c.drawImage(S.img, 0, 0, W, H);
            var hcCrop = hairlineCtx(c, 1 / Math.max(sx, sy));
            S.objs.forEach(function (o) { drawObj(hcCrop, o, S.lw); });
        } else {
            c.drawImage(S.img, 0, 0, cv.width, cv.height);
            c.scale(k, k);
            // 저장 그림도 그린 선은 모두 1픽셀(그림 픽셀 기준, 2026-11-26)
            var hc = hairlineCtx(c, 1 / k);
            S.objs.forEach(function (o) { drawObj(hc, o, S.lw); });
        }
        var url = cv.toDataURL('image/jpeg', 0.92);
        cv.width = cv.height = 1;
        return url;
    }

    /** DXF 층: 개체를 기록용 캔버스로 그려 캐드 선 자료를 고치고, 옛 좌표계(또는 자르기 영역)로 벡터 PDF를 다시 만든다 */
    async function buildDxfPdfFile() {
        var V = window.BSA && window.BSA.drawingEditVector;
        var P = window.BSA && window.BSA.dxfToPdf;
        if (!V || !P) throw new Error('DXF 편집 모듈을 불러오지 못했습니다. 화면을 새로고침(앱은 껐다 다시 켜기)한 뒤 다시 시도해 주세요.');
        var d = S.dxf, meta = d.meta;
        var W = S.info.refW, H = S.info.refH;
        var R = V.createRecorder(V.pxToPtMatrix(W, H, meta.pageW, meta.pageH));
        // 그린 선은 모두 기본 굵기 = 캐드 가는 선(폭 없는 폴리선 → 화면·PDF 1픽셀). 지우개(흰 선)는 폭 그대로
        var hr = hairlineCtx(R.ctx, S.lw);
        S.objs.forEach(function (o) { drawObj(hr, o, S.lw); });
        var k = Math.sqrt((meta.pageW / W) * (meta.pageH / H));
        var res = V.buildEditedFlat(d.model, meta, R.events, {
            baseLwPt: S.lw * k,
            hiddenLines: S.hiddenLines,
            hiddenTexts: S.hiddenTexts
        });
        var finalFlat = res.flat;
        var finalFit = meta;
        if (S.cropRect && S.cropRect.w > 0 && S.cropRect.h > 0 && typeof V.cropEditedFlat === 'function') {
            var cropped = V.cropEditedFlat(res.flat, meta, S.cropRect, W, H);
            finalFlat = cropped.flat;
            finalFit = cropped.fit;
        }
        var out = await P.convertFlatToPdf(finalFlat, { fit: finalFit, lineWidth: d.model.lw, src: meta.src, unit: meta.unit });
        if (typeof console !== 'undefined' && console.info) console.info('[도면 편집] DXF 벡터 저장', res.stats, out.info);
        var pdfName = S.cropRect ? String(d.pdfName || 'floor.pdf').replace(/\.pdf$/i, '') + '_crop_' + Date.now() + '.pdf' : d.pdfName;
        return new File([out.bytes], pdfName, { type: 'application/pdf', lastModified: Date.now() });
    }

    async function save() {
        if (!S || S.saving) return;
        var bridge = window.BSA && window.BSA.drawingEditorBridge;
        if (!bridge) return;
        var hasCrop = !!(S.cropRect && S.cropRect.w > 0 && S.cropRect.h > 0);
        if (!S.objs.length && !S.hiddenLines.size && !S.hiddenTexts.size && !hasCrop) { window.showToast && window.showToast('바뀐 것이 없습니다.', 'info'); return; }
        var cropNote = '';
        if (hasCrop) {
            var oriLabel = S.cropRect.lockA4 ? (S.cropRect.orient === 'portrait' ? '세로 A4(210:297)' : '가로 A4(297:210)') : '지정 영역';
            var outCnt = countCropOutsideMarkings(S.cropRect);
            cropNote = '\n· 외곽 도면을 ' + oriLabel + ' 비율에 맞춰 자르고 저장합니다.' +
                '\n· 마킹 ' + S.info.markingCount + '개(결함·비파괴·구조 부재·행열 선 등)도 자르기·이동 비율에 맞춰 자동 보정됩니다.' +
                (outCnt > 0 ? '\n· ⚠ 현재 자르기 영역 바깥에 마킹 ' + outCnt + '개가 있습니다.' : '');
        }
        var msg = S.dxf
            ? ('이 층(' + S.info.floorLabel + ') DXF 도면을 고친 내용으로 바꿀까요?\n\n' +
                '· 벡터 그대로 저장됩니다 — 지운 곳은 캐드 선이 잘리고, 그린 것은 캐드 선으로 들어갑니다.\n' +
                '· 확대 선명도·DXF 출력(원래 캐드 좌표)도 그대로입니다.' +
                (hasCrop ? cropNote : ('\n· 마킹 ' + S.info.markingCount + '개는 위치 그대로 남습니다.')))
            : ('이 층(' + S.info.floorLabel + ') 점검 도면을 편집한 그림으로 바꿀까요?\n\n' +
                (hasCrop ? cropNote.slice(1) : ('· 마킹 ' + S.info.markingCount + '개는 위치 그대로 남습니다.')) +
                '\n· 다른 기기·보고서에도 바뀐 도면이 쓰입니다.' +
                (S.info.hasPdf ? '\n· 원래 PDF 도면은 그림 도면으로 바뀝니다(벡터 PDF 출력 대신 그림으로 나감).' : ''));
        var ok = typeof window.appConfirm === 'function'
            ? await window.appConfirm(msg, { title: hasCrop ? 'A4 자르기 및 도면 저장' : '도면 저장', okText: '저장' })
            : window.confirm(msg);
        if (!ok || !S) return;
        S.saving = true;
        var busy = root.querySelector('.bde-busy');
        busy.hidden = false;
        try {
            await new Promise(function (r) { setTimeout(r, 30); });
            var payload = S.dxf ? { pdfFile: await buildDxfPdfFile() } : exportDataUrl();
            var saveOpts = hasCrop
                ? { crop: { x: S.cropRect.x, y: S.cropRect.y, w: S.cropRect.w, h: S.cropRect.h, oldW: S.info.refW, oldH: S.info.refH } }
                : undefined;
            var res = await bridge.save(S.info.buildingId, S.info.floorCode, payload, saveOpts);
            // 2026-12-14 [B85] 저장하는 사이 창이 닫혔으면(S 비움) 저장은 됐으니 알리고 끝 — 예전엔 여기서 오류가 나
            // 실제로는 저장됐는데 「도면 저장 실패」가 떴다
            if (!S) {
                window.showToast && window.showToast('편집한 도면을 저장했습니다.', 'success', 4000);
                return;
            }
            S.savedJson = JSON.stringify(S.objs);
            S.savedStateJson = currentSaveSignature();
            var moveSummary = '';
            if (res && res.cropMoved) {
                var cm = res.cropMoved;
                var parts = [];
                if (cm.defects) parts.push('결함 ' + cm.defects + '개');
                if (cm.ndt) parts.push('비파괴 ' + cm.ndt + '개');
                if (cm.struct) parts.push('구조 부재 ' + cm.struct + '개');
                if (cm.grid) parts.push(cm.zones ? ('행·열 선·구역 ' + cm.zones + '개') : '행·열 선');
                if (parts.length) moveSummary = ' (' + parts.join(' · ') + ' 위치 보정됨)';
            }
            window.showToast && window.showToast(res && res.uploaded
                ? '편집한 도면을 저장했습니다.' + moveSummary
                : (res && res.queued
                    ? '편집한 도면을 저장했습니다.' + moveSummary + ' 점검 도면에 반영됐고, 서버에는 뒤에서 올리는 중입니다.'
                    : '편집한 도면을 이 기기에 저장했습니다.' + moveSummary + ' (서버 올리기는 연결되면 다시 시도)'), res && (res.uploaded || res.queued) ? 'success' : 'warning', 5500);
            hide();
        } catch (err) {
            console.error('[도면 편집] 저장 실패', err);
            window.showToast && window.showToast('도면 저장 실패: ' + errKoDE(err), 'error', 6000);
        } finally {
            if (S) S.saving = false;
            busy.hidden = true;
        }
    }

    async function close() {
        if (!S) return;
        // [B85] 저장 중에는 닫지 않는다(끝나면 저절로 닫힌다)
        if (S.saving) { window.showToast && window.showToast('도면을 저장하는 중입니다. 끝나면 저절로 닫힙니다.', 'info', 2500); return; }
        if (isDirty()) {
            var ok = typeof window.appConfirm === 'function'
                ? await window.appConfirm('저장하지 않은 편집이 있습니다. 버리고 닫을까요?', { title: '도면 편집', okText: '버리고 닫기', danger: true })
                : window.confirm('저장하지 않은 편집이 있습니다. 버리고 닫을까요?');
            if (!ok) return;
        }
        hide();
    }
    function hide() {
        var wasDxf = !!(S && S.dxf);
        persistGuides();
        if (root) root.hidden = true;
        S = null;
        document.documentElement.style.overflow = '';
        // 벡터 그리기 캐시를 편집기와 같이 썼다 — 결함위치도가 새로 그리게
        var DV = window.BSA && window.BSA.dxfView;
        if (wasDxf && DV && typeof DV.resetCache === 'function') DV.resetCache();
        if (wasDxf && typeof window.drawCanvas === 'function') { try { window.drawCanvas({ immediate: true }); } catch (_e) { /* 다음 그리기 때 */ } }
    }

    // ---------- 열기 ----------
    function loadImage(url) {
        return new Promise(function (resolve, reject) {
            var im = new Image();
            if (/^https?:/i.test(url)) im.crossOrigin = 'anonymous';
            im.onload = function () { resolve(im); };
            im.onerror = function () { reject(new Error('그림을 읽지 못했습니다')); };
            im.src = url;
        });
    }
    /** 내보낼 때 캔버스가 막히지 않는지(다른 주소 그림이면 toDataURL이 안 됨) */
    function canExport(im) {
        try {
            var c = document.createElement('canvas');
            c.width = c.height = 2;
            c.getContext('2d').drawImage(im, 0, 0, 2, 2);
            c.toDataURL();
            return true;
        } catch (_e) { return false; }
    }

    var _opening = false;
    async function open() {
        if (S || _opening) return;
        _opening = true;
        var bridge = window.BSA && window.BSA.drawingEditorBridge;
        if (!bridge) { _opening = false; window.showToast && window.showToast('도면 편집을 불러오지 못했습니다. 화면을 새로고침(앱은 껐다 다시 켜기)한 뒤 다시 시도해 주세요.', 'error'); return; }
        var info;
        try {
            window.showLoading && window.showLoading('편집할 도면 불러오는 중…');
            info = await bridge.load();
            var img = null;
            for (var i = 0; i < info.candidates.length && !img; i++) {
                try {
                    var im = await loadImage(info.candidates[i]);
                    if (canExport(im)) img = im;
                } catch (_e) { /* 다음 후보 */ }
            }
            if (!img) throw new Error('도면 그림을 불러오지 못했습니다.');
            if (!root) buildDom();
            S = newState(info, img);
            S.dxf = info.dxf || null;
            if (S.dxf && S.dxf.model) {
                var m0 = S.dxf.model;
                S.dxfModel = Object.assign({}, m0, {
                    hiddenMask: new Uint8Array(m0.n),
                    hiddenTexts: new Uint8Array((m0.texts || []).length),
                    _rev: 0
                });
            }
        } catch (err) {
            window.showToast && window.showToast(errKoDE(err), 'warning', 5000);
            return;
        } finally {
            _opening = false;
            window.hideLoading && window.hideLoading();
        }
        titleEl.textContent = '도면 편집 — ' + (info.buildingName ? info.buildingName + ' · ' : '') + info.floorLabel + (S.dxf ? ' · DXF' : '');
        titleEl.title = titleEl.textContent;
        if (cfgTitleEl) cfgTitleEl.textContent = titleEl.textContent;
        root.hidden = false;
        document.documentElement.style.overflow = 'hidden';
        propsEl.hidden = true;
        setCfgOpen(false);
        syncOptInputs();
        syncSnapButton();
        syncScaleButton();
        syncCropBar();
        resizeCanvas();
        fitView();
        setTool('select');
    }

    function bindButton() {
        ['btnEditFloorDrawing', 'mobileBtnEditFloorDrawing'].forEach(function (id) {
            var btn = document.getElementById(id);
            if (btn && !btn._bdeBound) {
                btn._bdeBound = true;
                btn.addEventListener('click', function () { open(); });
            }
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindButton); else bindButton();

    window.BSA = window.BSA || {};
    /**
     * 2026-12-13 [B35] 안드로이드 뒤로가기: 하던 작업(축척·복사/이동·폴리선 그리기)이 있으면 그것만 그만두고,
     * 없으면 닫기(저장 안 한 편집이 있으면 버릴지 묻는다). 앱의 뒤로가기 처리(02-buildings)가 부른다.
     */
    function backPress() {
        if (!S) return false;
        if (S.saving) return true;
        if (S.cfgOpen) { setCfgOpen(false); return true; }
        if (S.cropActive) { toggleCropMode(false); return true; }
        if (S.propsExpanded) { S.propsExpanded = false; renderProps(); return true; }
        if (S.scaleOp) { S.scaleOp = null; syncScaleButton(); setTool(S.tool); return true; }
        if (S.cadOp) { S.cadOp = null; setTool('select'); return true; }
        if (S.polyDraft) {
            if (S.polyDraft.pts.length >= 2) finishPolyDraft(false);
            else { S.polyDraft = null; syncTouchBar(); requestDraw(); }
            return true;
        }
        void close();
        return true;
    }

    window.BSA.drawingEditor = {
        open: open,
        close: close,
        backPress: backPress,
        isOpen: function () { return !!S; },
        symbols: SYMBOLS,
        _computeDxfMmPerPx: computeDxfMmPerPx,
        _stretchObj: stretchObj,
        _trimPath: trimPath,
        _extendPath: extendPath,
        _state: function () { return S; }
    };
})();
