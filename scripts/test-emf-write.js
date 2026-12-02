'use strict';
// 결함위치도 · 비파괴위치도 EMF 쓰기(2026-12-03): 핀 박스·지시선·영역·범례·원본 도면(벡터)·그림 바탕·굴림 글꼴
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const E = require('../js/core/emf-write.js');
const VC = require('../js/core/vector-canvas.js');
const P = require('../js/core/dxf-to-pdf.js');
const V = require('../js/core/dxf-view.js');
const HV = require('../js/shared/hwpx-validate.js');

function fakeStreamObj(num, tag, raw) {
    const z = zlib.deflateSync(Buffer.from(raw));
    return Buffer.concat([
        Buffer.from(`${num} 0 obj\n<<\n/Filter /FlateDecode\n/BSADxf /${tag}\n/Length ${z.length}\n>>\nstream\n`, 'latin1'),
        z,
        Buffer.from('\nendstream\nendobj\n', 'latin1')
    ]);
}

async function modelOf(flat) {
    const fit = P.computeFit(flat.bounds);
    const lw = P.pickLineWidth(flat, fit);
    const content = P.buildPathContent(flat, fit, { lineWidth: lw });
    const vt = P.buildViewTexts(flat, fit, lw);
    const bytes = new Uint8Array(Buffer.concat([
        Buffer.from('%PDF-1.7\n1 0 obj\n<<\n/Type /Catalog\n>>\nendobj\n', 'latin1'),
        fakeStreamObj(5, 'Paths', content),
        fakeStreamObj(6, 'Texts', Buffer.from(JSON.stringify(vt), 'utf8')),
        Buffer.from('%%EOF\n', 'latin1')
    ]));
    return V.buildModelFromPdfBytes(bytes, { pageW: fit.pageW, pageH: fit.pageH });
}

function parseEmf(u8) {
    assert(u8 instanceof Uint8Array, 'Uint8Array 반환');
    assert(u8.length >= 108, '최소 EMF 길이');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    assert.strictEqual(dv.getUint32(0, true), 1, 'EMR_HEADER');
    assert.strictEqual(dv.getUint32(4, true), 88, '헤더 88바이트');
    assert.strictEqual(dv.getUint32(40, true), 0x464d4520, 'EMF 서명');
    assert.strictEqual(dv.getUint32(44, true), 0x00010000, 'EMF 버전 1.0');
    const nBytes = dv.getUint32(48, true);
    const nRecords = dv.getUint32(52, true);
    const nHandles = dv.getUint16(56, true);
    assert.strictEqual(nBytes, u8.length, 'nBytes === 바이트 길이');
    assert(nHandles >= 1, 'nHandles >= 1');

    const records = [];
    const counts = {};
    const fonts = [];
    const texts = [];
    let textColor = null;
    let off = 0;
    while (off + 8 <= u8.length) {
        const iType = dv.getUint32(off, true);
        const nSize = dv.getUint32(off + 4, true);
        assert(nSize >= 8 && (nSize % 4) === 0, `레코드 크기 4바이트 정렬 위반: type=${iType}, size=${nSize}`);
        assert(off + nSize <= u8.length, `레코드가 파일 끝을 넘음: type=${iType}`);
        const recIdx = records.length;
        records.push({ iType, nSize, off, idx: recIdx });
        counts[iType] = (counts[iType] || 0) + 1;
        if (iType === 24) {
            textColor = dv.getUint32(off + 8, true);
        } else if (iType === 82) {
            const ih = dv.getUint32(off + 8, true);
            assert(ih >= 1 && ih < nHandles, `핸들 범위 오류: ih=${ih}, nHandles=${nHandles}`);
            const h = dv.getInt32(off + 12, true);
            const cs = u8[off + 35];
            const esc = dv.getInt32(off + 20, true);
            const faceBuf = Buffer.from(u8.subarray(off + 40, off + 104));
            const face = faceBuf.toString('utf16le').replace(/\0.*$/, '');
            fonts.push({ ih, h, cs, esc, face, recIdx });
        } else if (iType === 84) {
            const nChars = dv.getUint32(off + 44, true);
            const offStr = dv.getUint32(off + 48, true);
            const str = Buffer.from(u8.subarray(off + offStr, off + offStr + nChars * 2)).toString('utf16le');
            const x = dv.getInt32(off + 36, true);
            const y = dv.getInt32(off + 40, true);
            texts.push({ str, x, y, textColor, recIdx });
        }
        off += nSize;
        if (iType === 14) break;
    }
    assert.strictEqual(off, u8.length, 'EMR_EOF 뒤 남은 바이트 없음');
    assert.strictEqual(records.length, nRecords, 'nRecords 일치');
    assert.strictEqual(records[records.length - 1].iType, 14, '끝은 EMR_EOF');

    return {
        bounds: [dv.getInt32(8, true), dv.getInt32(12, true), dv.getInt32(16, true), dv.getInt32(20, true)],
        frame: [dv.getInt32(24, true), dv.getInt32(28, true), dv.getInt32(32, true), dv.getInt32(36, true)],
        nHandles,
        records,
        counts,
        fonts,
        texts
    };
}

function samplePlans(W, H) {
    return [
        {
            color: '#ff0000', fontSize: 14, borderW: 1.5, lineW: 1.2, label: 'NO.01',
            boxX: W * 0.3, boxY: H * 0.2, boxW: 60, boxH: 22,
            leaders: [{ route: [{ x: W * 0.3, y: H * 0.2 + 11 }, { x: W * 0.32, y: H * 0.3 }], tipX: W * 0.32, tipY: H * 0.3, headLen: 11 }],
            area: { shape: 'rect', x1: W * 0.3, y1: H * 0.32, x2: W * 0.36, y2: H * 0.38, fillStyle: 'hatch' }
        },
        {
            color: '#0000ff', fontSize: 14, borderW: 1.5, lineW: 1.2, label: 'NO.02', fill: true,
            boxX: W * 0.6, boxY: H * 0.5, boxW: 80, boxH: 22,
            leaders: [{ route: [{ x: W * 0.6, y: H * 0.5 }, { x: W * 0.65, y: H * 0.55 }], tipX: W * 0.65, tipY: H * 0.55, useCircleTip: true }],
            areas: [{ shape: 'ellipse', x1: W * 0.62, y1: H * 0.58, x2: W * 0.7, y2: H * 0.64, fillStyle: 'solid', borderStyle: 'dashed' }]
        },
        {
            color: '#ff0000', fontSize: 12, borderW: 1, lineW: 1, label: 'NO.03', typeCallout: true, typeLabel: '균열', col1W: 40,
            boxX: W * 0.8, boxY: H * 0.8, boxW: 90, boxH: 20, leaders: []
        }
    ];
}

const legend = () => ({
    boxX: 20, boxY: 20, boxW: 120, boxH: 66, col1W: 45, col2W: 75, headerRowH: 22, rowH: 22, fontSize: 12, lineW: 1,
    items: [{ color: '#ff0000', colorName: '적색', label: '결함발생' }, { color: '#0000ff', colorName: '청색', label: '상태양호' }]
});

(async () => {
    // 1) 마킹만(굴림 · 반투명 AlphaBlend · 빗금 클리핑 · 점선 · 범례)
    {
        const W = 1000, H = 700;
        const emf = E.buildMarkingEmf({ width: W, height: H, plans: samplePlans(W, H), legendPlan: legend() });
        const info = parseEmf(emf);
        assert.deepStrictEqual(info.bounds, [0, 0, 9999, 6999], '960 DPI 논리 크기');
        assert(info.fonts.length >= 1 && info.fonts.every((f) => f.face === '굴림' && f.cs === 129), '굴림 + HANGEUL_CHARSET(129)');
        assert(info.counts[114] >= 1, 'EMR_ALPHABLEND 로 반투명 영역 채우기');
        assert(info.counts[67] >= 2, 'EMR_SELECTCLIPPATH 로 빗금·반투명 자르기');
        assert(info.counts[95] >= 1, 'EMR_EXTCREATEPEN (점선·굵기)');
        const txtSet = new Set(info.texts.map((t) => t.str));
        assert(txtSet.has('NO.01') && txtSet.has('NO.02') && txtSet.has('균열') && txtSet.has('결함발생') && txtSet.has('구분'), '한글·번호 글자');
        console.log('마킹 EMF: ok');
    }

    // 2) 글꼴 폭 측정 프록시(굴림)
    {
        assert(/Gulim/.test(E.FONT) && /굴림/.test(E.FONT), '굴림 글꼴 목록');
        assert.strictEqual(E.withFontFamily('bold 11px "Pretendard", sans-serif', E.FONT), 'bold 11px ' + E.FONT);
        const real = { font: '10px sans-serif', measureText: () => ({ width: 5 }) };
        const m = E.emfMeasureCtx(real);
        m.font = 'bold 11px "Pretendard"';
        assert.strictEqual(real.font, 'bold 11px ' + E.FONT);
        console.log('굴림 폭 측정: ok');
    }

    // 3) 한글 위치도 종이(1800×2540, 90° 회전, clip)
    {
        const W = 1000, H = 700, s = 0.5;
        const emf = E.buildMarkingEmf({
            width: W, height: H, plans: samplePlans(W, H), legendPlan: legend(),
            page: { w: 1800, h: 2540, matrix: [0, -s, s, 0, 10, 2000], clip: { x: 100, y: 50, w: 800, h: 600 } }
        });
        const info = parseEmf(emf);
        assert.deepStrictEqual(info.bounds, [0, 0, 17999, 25399], '종이 크기');
        assert(info.fonts.some((f) => f.esc === 900), '가로 도면 90도 회전 시 굴림 각도 900(0.1도)');
        console.log('종이 회전·클립 EMF: ok');
    }

    // 4) DXF 원본 도면 벡터 + 래스터 DIB 바탕
    {
        const flat = {
            polylines: [
                { pts: [0, 0, 1000, 0, 1000, 500, 0, 500], closed: true },
                { pts: [200, 200, 300, 200], width: 50 },
                { pts: [400, 100, 500, 100, 500, 200, 400, 200], fill: true, fillId: 1 }
            ],
            texts: [
                { x: 500, y: 250, h: 20, rot: 0, hAlign: 1, vAlign: 2, text: 'X1' },
                { x: 100, y: 450, h: 20, rot: 90, hAlign: 0, vAlign: 0, text: '계단실' }
            ],
            bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 500 }
        };
        const model = await modelOf(flat);
        const W = 2000, H = Math.round(2000 * model.pageH / model.pageW);
        const emf = E.buildMarkingEmf({ width: W, height: H, plans: [], drawing: { model } });
        const info = parseEmf(emf);
        assert(info.counts[8] >= 1, 'EMR_POLYPOLYGON 채움');
        assert(info.counts[7] >= 1, 'EMR_POLYPOLYLINE 선');
        assert(info.texts.some((t) => t.str === '계단실') && info.fonts.some((f) => f.esc === 900), '90도 회전 도면 글자');

        const rgba = new Uint8ClampedArray(4 * 3 * 4);
        rgba.fill(200);
        const dib = E.rgbaToDib24(rgba, 4, 3);
        assert.strictEqual(dib.bgr.length, 12 * 3, '4바이트 stride 정렬 BGR');
        const emfBg = E.buildMarkingEmf({
            width: 400, height: 300, plans: [],
            background: { dib, x: 0, y: 0, w: 400, h: 300 }
        });
        const infoBg = parseEmf(emfBg);
        assert.strictEqual(infoBg.counts[81], 1, 'EMR_STRETCHDIBITS 배경');
        console.log('DXF 벡터 · 래스터 DIB EMF: ok');
    }

    // 5) vector-canvas ops → EMF (비파괴 위치도 경로)
    {
        const ctx = VC.createVectorContext({ width: 500, height: 500 });
        ctx.save();
        ctx.beginPath();
        ctx.rect(10, 10, 480, 480);
        ctx.clip();
        ctx.fillStyle = 'rgba(255,0,0,0.3)';
        ctx.fillRect(50, 50, 100, 80);
        ctx.strokeStyle = '#0000ff';
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.strokeRect(50, 50, 100, 80);
        ctx.font = 'bold 16px sans-serif';
        ctx.fillStyle = '#000000';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('비파괴 S1', 100, 90);
        ctx.restore();
        const emf = E.opsToEmf(ctx.ops, { width: 500, height: 500 });
        const info = parseEmf(emf);
        assert(info.counts[114] >= 1, '비파괴 반투명 채움');
        assert(info.texts.some((t) => t.str === '비파괴 S1'), '비파괴 텍스트');
        console.log('비파괴 opsToEmf: ok');
    }

    // 5-1) 비파괴 글자 흰 halo (2겹 12방향 + 박스 클리핑 후 테두리·본 글자 순) 및 앱 배선
    {
        const ctx = VC.createVectorContext({ width: 500, height: 300 });
        ctx.save();
        ctx.beginPath();
        ctx.rect(40, 40, 140, 32);
        ctx.clip();
        ctx.font = 'bold 20px Gulim';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.strokeText('NO.01', 110, 56);
        ctx.restore();
        ctx.strokeStyle = '#0066ff';
        ctx.lineWidth = 2;
        ctx.strokeRect(40, 40, 140, 32);
        ctx.fillStyle = '#0066ff';
        ctx.fillText('NO.01', 110, 56);

        const emf = E.opsToEmf(ctx.ops, { width: 500, height: 300 });
        const info = parseEmf(emf);
        const halos = info.texts.filter((t) => t.textColor === 0x00ffffff && t.str === 'NO.01');
        const fgs = info.texts.filter((t) => t.textColor === 0x00ff6600 && t.str === 'NO.01');
        assert.strictEqual(halos.length, 12, 'opsToEmf 흰 halo 2겹 12방향');
        assert.strictEqual(fgs.length, 1, '비파괴 본 글자 1개');
        const clipRec = info.records.find((r) => r.iType === 67 && r.idx < halos[0].recIdx);
        assert(clipRec, '비파괴 흰 halo 전 EMR_SELECTCLIPPATH 클리핑');
        const restoreRec = info.records.find((r) => r.iType === 34 && r.idx > halos[halos.length - 1].recIdx && r.idx < fgs[0].recIdx);
        assert(restoreRec, '비파괴 흰 halo 뒤 EMR_RESTOREDC 복원');
        const borderRec = info.records.find((r) => r.iType === 7 && r.idx > restoreRec.idx && r.idx < fgs[0].recIdx);
        assert(borderRec, '박스 테두리 EMR_POLYPOLYLINE 이 흰 halo 뒤·본 글자 앞에 그려짐');
        const xs = halos.map((t) => t.x);
        const minSpread = 2 * Math.floor(20 * 0.90 * 0.12 * 10);
        assert((Math.max(...xs) - Math.min(...xs)) >= minSpread, '작은 strokeWidth(1) 여도 글자 크기 비례 halo 간격 유지');

        const s03 = fs.readFileSync(path.join(__dirname, '..', 'app', '03-canvas.js'), 'utf8');
        assert(s03.includes('if (opts.haloOnly) return;'), 'drawOutlinedPinText haloOnly 지원');
        assert(s03.includes('function drawPinBoxLabel(ctx, text, fillColor, scale, shapeCfg, fontMul, opts)'), 'drawPinBoxLabel opts 전달');
        const s04 = fs.readFileSync(path.join(__dirname, '..', 'app', '04-ndt-disp.js'), 'utf8');
        const ndtPinBody = s04.slice(s04.indexOf('function drawNdtPin('), s04.indexOf('function drawNdtDisplacementGroup('));
        assert(ndtPinBody.includes('{ haloOnly: true }') && ndtPinBody.includes('{ outlineWidth: 0 }') && ndtPinBody.includes('ctx.clip()'), 'drawNdtPin 흰 halo 클리핑·테두리 분리');
        const ndtDispBody = s04.slice(s04.indexOf('function drawNdtDisplacementGroup('), s04.indexOf('function roundRectPath('));
        assert(ndtDispBody.includes('{ haloOnly: true }') && ndtDispBody.includes('{ outlineWidth: 0 }') && ndtDispBody.includes('ctx.clip()'), 'drawNdtDisplacementGroup 흰 halo 클리핑·테두리 분리');
        console.log('비파괴 글자 흰 halo · 클리핑 순서: ok');
    }

    // 6) HWPX 매니페스트 호환성 (image/emf)
    {
        const hpf = '<opf:manifest><opf:item id="locationMapAuto1" href="BinData/locationMapAuto1.emf" media-type="image/emf" isEmbeded="1"/></opf:manifest>';
        const missing = HV.checkManifest(hpf, ['BinData/locationMapAuto1.emf']);
        assert.deepStrictEqual(missing, [], 'HWPX manifest 일치');
        console.log('HWPX manifest 호환: ok');
    }

    // 6-1) 다른 층(floorImageCache 삭제 뒤)도 도면을 다시 불러와 EMF 로 넣는지 배선 검증
    {
        const s12 = fs.readFileSync(path.join(__dirname, '..', 'app', '12-survey-table.js'), 'utf8');
        const idx = s12.indexOf('async function planReportFloorMapLayout(');
        assert(idx > 0, 'planReportFloorMapLayout 은 async 함수여야 한다');
        const body = s12.slice(idx, s12.indexOf('async function renderFloorPlanSvgForReport('));
        assert(body.includes('loadImageElementFromSrc('), 'floorImageCache 가 비어 있어도 다른 층 도면을 loadImageElementFromSrc 로 불러와야 한다');
        const emfFn = s12.slice(s12.indexOf('async function renderFloorPlanEmfForReport('), s12.indexOf('window.renderFloorPlanEmfForReport'));
        assert(emfFn.includes('await planReportFloorMapLayout('), 'renderFloorPlanEmfForReport 는 await planReportFloorMapLayout 호출');
        const canvasFn = s12.slice(s12.indexOf('function renderFloorPlanCanvasDataUrl('), idx);
        assert(canvasFn.includes('state.floorImageCache[cacheKey] = tempImg'), '동기 tempImg 로드 시 floorImageCache 에 기록');
        console.log('다른 층 EMF 도면 폴백 배선: ok');
    }

    // 6-2) 한컴 굴림 폭 맞춤(fitTextSizeInBox) · 흰 halo 클리핑 및 테두리 위 그리기 순서
    {
        const shrunk = E.fitTextSizeInBox('NO.40', 30, 14, 11, 1);
        assert(shrunk < 11, '좁은 박스에서 글자 크기 자동 축소: ' + shrunk);
        assert(E.fitTextSizeInBox('NO.40', 43.8, 16.8, 13.8, 1) < 13.8, '실도면 좁은 번호 박스 축소');
        assert.strictEqual(E.fitTextSizeInBox('NO.01', 200, 40, 11, 1), 11, '여유가 충분하면 원래 크기 유지');

        const tightEmf = E.buildMarkingEmf({
            width: 400, height: 200,
            plans: [{ color: '#ff0000', fontSize: 13.8, borderW: 1, label: 'NO.40', boxX: 100, boxY: 100, boxW: 43.8, boxH: 16.8 }]
        });
        const tInfo = parseEmf(tightEmf);
        assert(tInfo.fonts.length >= 1 && Math.abs(tInfo.fonts[0].h) < 138, '폰트 lfHeight 가 박스 폭에 맞게 축소됨: ' + tInfo.fonts[0].h);
        const halos = tInfo.texts.filter((t) => t.textColor === 0x00ffffff && t.str === 'NO.40');
        const fgs = tInfo.texts.filter((t) => t.textColor === 0x000000ff && t.str === 'NO.40');
        assert.strictEqual(halos.length, 8, '흰 halo 8방향');
        assert.strictEqual(fgs.length, 1, '본 글자 1개');
        const firstHaloIdx = halos[0].recIdx;
        const lastHaloIdx = halos[halos.length - 1].recIdx;
        const fgIdx = fgs[0].recIdx;
        const clipBeforeHalo = tInfo.records.some((r) => r.iType === 67 && r.idx < firstHaloIdx);
        assert(clipBeforeHalo, '흰 halo 전 EMR_SELECTCLIPPATH 로 박스 내부 클리핑');
        const restoreAfterHalo = tInfo.records.find((r) => r.iType === 34 && r.idx > lastHaloIdx && r.idx < fgIdx);
        assert(restoreAfterHalo, '흰 halo 뒤 EMR_RESTOREDC 로 클리핑 복원');
        const borderAfterHalo = tInfo.records.find((r) => r.iType === 4 && r.idx > restoreAfterHalo.idx && r.idx < fgIdx);
        assert(borderAfterHalo, '박스 테두리 EMR_POLYLINE 이 흰 halo 뒤·본 글자 앞에 그려짐');
        console.log('한컴 굴림 폭 맞춤 · halo 클리핑 · 테두리 순서: ok');
    }

    // 7) (선택) 첫 번째 테스트 EMF를 파일로 내보내기: node scripts/test-emf-write.js out.emf [dxf-rotated.emf]
    const outPath = process.argv[2];
    if (outPath) {
        const W = 1000, H = 700;
        const rgba = new Uint8ClampedArray(16 * 12 * 4);
        for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 240; rgba[i + 1] = 245; rgba[i + 2] = 250; rgba[i + 3] = 255; }
        const dib = E.rgbaToDib24(rgba, 16, 12);
        const emf = E.buildMarkingEmf({
            width: W, height: H,
            plans: samplePlans(W, H),
            legendPlan: legend(),
            background: { dib, x: 0, y: 0, w: W, h: H }
        });
        fs.writeFileSync(path.resolve(outPath), emf);
        console.log('wrote sample emf:', outPath, emf.length, 'bytes');
    }
    const rotPath = process.argv[3];
    if (rotPath) {
        const flat = {
            polylines: [
                { pts: [0, 0, 1000, 0, 1000, 500, 0, 500], closed: true },
                { pts: [200, 200, 300, 200], width: 20 },
                { pts: [400, 100, 500, 100, 500, 200, 400, 200], fill: true, fillId: 1 }
            ],
            texts: [
                { x: 500, y: 250, h: 24, rot: 0, hAlign: 1, vAlign: 2, text: 'X1 중심' },
                { x: 100, y: 420, h: 24, rot: 90, hAlign: 0, vAlign: 0, text: '계단실' }
            ],
            bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 500 }
        };
        const model = await modelOf(flat);
        const W = 2000, H = Math.round(2000 * model.pageH / model.pageW);
        const cw = 900, ch = 1270;
        const s = Math.min(cw / H, ch / W);
        const matrix = [0, -s, s, 0, cw / 2 - s * H / 2, ch / 2 + s * W / 2];
        const emf = E.buildMarkingEmf({
            width: W, height: H,
            plans: samplePlans(W, H),
            legendPlan: legend(),
            drawing: { model },
            page: { w: cw, h: ch, matrix }
        });
        fs.writeFileSync(path.resolve(rotPath), emf);
        console.log('wrote rotated dxf emf:', rotPath, emf.length, 'bytes');
    }

    console.log('test-emf-write: ok');
})().catch((err) => { console.error(err); process.exit(1); });
