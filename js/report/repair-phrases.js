/**
 * 보수방안 문구 회사 공용 모음 (2026-12-09 사용자: 5장 보수방안 기본 문구가 비거나 틀린 것이 많다 —
 * 보고서마다 고쳐 쓴 문구를 모아 다음 보고서에 쓰게).
 *
 * 저장: Firestore safety_app/{회사}/reportPhrases/{문구ID}
 *   { field: 'repair', key: '분류|손상유형|부재', cat, type, member, text, reports: [보고서 저장이름…], updatedAt, by }
 *   「한글 파일 생성」(5장)을 누를 때, 기본 문구(core.repairOf)와 다른 보수방안 칸을 그 보고서 이름으로 더한다.
 *   같은 보고서에서 여러 번 눌러도 한 번으로 센다(reports 배열 = 쓴 보고서 목록).
 * 쓰기: 같은 문구를 2개 이상 보고서에서 쓴 것만 기본값. 1번만 쓴 것은 칸 목록의 후보로만.
 * 관리: 5장 화면 아래 목록에서 잘못된 문구를 지운다(회사 직원 누구나).
 *
 * 계산 부분(keyOf·rank·idOf)은 node 에서도 돈다. 서버 부분은 브라우저의 firebase compat(app·auth·firestore)가 있을 때만.
 */
(function (root) {
    'use strict';

    const core = (root.BSA && root.BSA.reportSummary) || (typeof require === 'function' ? require('./summary-core.js') : null);
    const MIN_REPORTS = 2;
    const COLL = 'reportPhrases';

    /** 분류 + 손상유형 + 부재(같은 부재·손상유형끼리 원인 모으기와 같은 부재 판단) */
    function keyOf(cat, type, content) {
        const member = core && core.causeMemberOf ? core.causeMemberOf({ category: cat, content: String(content || '') }) : '';
        return [cat || '', type || '', member || ''].join('|');
    }

    /** 문서 ID: 키+문구 → 짧은 해시(같은 키·같은 문구는 같은 문서) */
    function idOf(key, text) {
        const s = String(key) + '::' + String(text).replace(/\s+/g, ' ').trim();
        let h1 = 5381;
        let h2 = 52711;
        for (let i = 0; i < s.length; i++) {
            const c = s.charCodeAt(i);
            h1 = ((h1 * 33) ^ c) >>> 0;
            h2 = ((h2 * 31) + c) >>> 0;
        }
        return 'rp_' + h1.toString(36) + h2.toString(36) + '_' + s.length;
    }

    /**
     * 같은 키의 문구들 → { best: 기본값(2개 이상 보고서에서 쓴 것 중 가장 많은 것) | '', list: [{text, n, id}] 많은 순 }
     */
    function rank(docs, key) {
        const list = (docs || []).filter(function (d) { return d && d.key === key && d.text; })
            .map(function (d) { return { id: d.id, text: d.text, n: (d.reports || []).length, at: d.updatedAt || 0 }; })
            .sort(function (a, b) { return b.n - a.n || b.at - a.at; });
        const top = list[0];
        return { best: top && top.n >= MIN_REPORTS ? top.text : '', list: list };
    }

    /* ── 서버(브라우저에서만) ── */
    const state = { docs: [], companyId: '', loaded: false, error: '', db: null };

    function fb() { return (typeof window !== 'undefined' && window.firebase) || null; }
    /**
     * 2026-12-13 [B28] 로그인한 Firebase 앱의 Firestore — 미니 로그인은 본 앱 세션을 지키려고 'geminiAuth' 라는 별도 앱에 로그인한다.
     * 예전엔 firestore()(인자 없음 = 로그인 안 된 [DEFAULT] 앱)를 불러, 로그인하고도 읽기·저장이 권한 오류로 실패했다.
     */
    function db() {
        return state.db || fb().firestore();
    }

    async function companyIdOf(user) {
        try {
            const t = await user.getIdTokenResult();
            if (t && t.claims && typeof t.claims.companyId === 'string' && t.claims.companyId) return t.claims.companyId;
        } catch (_e) { /* 아래 */ }
        const snap = await db().collection('users').doc(user.uid).get();
        const c = snap.exists ? snap.data().companyId : '';
        return typeof c === 'string' ? c : '';
    }

    function coll() {
        return db().collection('safety_app').doc(state.companyId).collection(COLL);
    }

    /** 회사 문구를 받아 둔다. 로그인(앱과 같은 주소면 앱 로그인 그대로)이 없으면 조용히 건너뛴다. */
    async function load(opts) {
        state.error = '';
        const f = fb();
        if (!f || typeof f.firestore !== 'function' || !(root.BSA && root.BSA.gemini)) { state.error = '서버 연결 도구가 없습니다'; return false; }
        let user = null;
        try { user = await root.BSA.gemini.ensureSignedIn({ noPrompt: !(opts && opts.prompt) }); } catch (_e) { user = null; }
        if (!user) { state.error = '로그인이 필요합니다'; return false; }
        const g = root.BSA.gemini;
        state.db = (typeof g.firestoreFor === 'function' && g.firestoreFor(user)) || (user.app ? f.firestore(user.app) : f.firestore());
        try {
            state.companyId = await companyIdOf(user);
            if (!state.companyId) { state.error = '회사에 소속된 계정만 쓸 수 있습니다'; return false; }
            const snap = await coll().where('field', '==', 'repair').get();
            state.docs = snap.docs.map(function (d) {
                const x = d.data() || {};
                const at = x.updatedAt && typeof x.updatedAt.toMillis === 'function' ? x.updatedAt.toMillis() : 0;
                return { id: d.id, key: x.key, text: x.text, reports: x.reports || [], updatedAt: at, cat: x.cat, type: x.type, member: x.member };
            });
            state.loaded = true;
            return true;
        } catch (e) {
            // 2026-12-14 [T39] Firestore 영문 오류 대신 한글 원인(js/core/error-ko.js)
            state.error = typeof window.describeErrorKo === 'function' ? window.describeErrorKo(e) : ((e && e.message) || String(e));
            return false;
        }
    }

    /**
     * entries: [{ cat, type, content, text }] — 이 보고서에서 쓴 보수방안(기본 문구와 다른 것만 넘긴다)
     * reportId: 보고서 저장 이름(같은 보고서는 한 번으로 센다)
     */
    async function record(entries, reportId, byName) {
        if (!state.companyId) { const ok = await load(); if (!ok) return { saved: 0, error: state.error }; }
        const f = fb();
        const FV = f.firestore.FieldValue;
        let saved = 0;
        for (const e of entries || []) {
            const text = String(e.text || '').replace(/\s+/g, ' ').trim();
            if (!text || text === '-') continue;
            const key = keyOf(e.cat, e.type, e.content);
            const id = idOf(key, text);
            const parts = key.split('|');
            await coll().doc(id).set({
                field: 'repair', key: key, cat: parts[0], type: parts[1], member: parts[2], text: text,
                reports: FV.arrayUnion(String(reportId || 'unknown')),
                updatedAt: FV.serverTimestamp(), by: String(byName || '')
            }, { merge: true });
            saved += 1;
            const have = state.docs.filter(function (d) { return d.id === id; })[0];
            if (have) { if (have.reports.indexOf(reportId) < 0) have.reports.push(reportId); have.updatedAt = Date.now(); }
            else state.docs.push({ id: id, key: key, text: text, reports: [reportId], updatedAt: Date.now(), cat: parts[0], type: parts[1], member: parts[2] });
        }
        return { saved: saved };
    }

    async function remove(id) {
        await coll().doc(id).delete();
        state.docs = state.docs.filter(function (d) { return d.id !== id; });
    }

    const api = {
        MIN_REPORTS: MIN_REPORTS,
        keyOf: keyOf,
        idOf: idOf,
        rank: rank,
        load: load,
        record: record,
        remove: remove,
        suggest: function (cat, type, content) { return rank(state.docs, keyOf(cat, type, content)); },
        docs: function () { return state.docs.slice(); },
        status: function () { return { loaded: state.loaded, error: state.error, count: state.docs.length }; }
    };
    root.BSA = root.BSA || {};
    root.BSA.repairPhrases = api;
    if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
