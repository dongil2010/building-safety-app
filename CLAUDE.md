# 협업 Git 동기화 규칙

이 프로젝트는 사용자와 회사 직원이 동시에 작업합니다. 작업 마무리·기능 반영·"푸시"/"동기화"/"sync"
요청 시 **항상** 아래 순서를 자동으로 진행합니다 (커밋 확인 → 풀 → 커밋 → **푸시 전 다시 풀** → 푸시):

## 표준 루틴 (커밋 확인 → 풀 → 커밋 → 푸시 전 풀 → 푸시)

1. `git fetch origin` 후 `git log HEAD..origin/main`으로 **원격에만 있는 커밋** 확인
2. **푸시 전에 항상 pull** 한다 (원격이 앞서지 않아도 생략하지 않음):
   - 로컬에 미커밋 수정이 있으면 `git stash push -u` → `git pull origin main` → `git stash pop`
   - 충돌이 나면 자동으로 풀지 말고, 충돌 파일/내용을 보여주고 사용자에게 물어봄
3. 커밋 전에도 동일하게 pull 1회로 원격과 맞춘다
4. 변경 파일을 지정해서 `git add` (예: `app.js app/ index.html styles.css js/`, `-A` 금지)
5. 의미 있는 메시지로 `git commit`
6. **`git push` 직전에 다시 `git pull origin main`으로 확인**한 뒤 `git push origin main`
7. **브라우저 배포는 GitHub Pages** — push 후 Actions가 사이트를 갱신한다.
   현장 Android 앱도 `capacitor.config.json`의 `server.url`(GitHub Pages 주소)을 바로 불러온다 —
   **웹(app/·js/·css·index.html) 변경은 push·Pages 배포만으로 앱에 반영되고 APK 재빌드가 필요 없다.**
   APK 안 `www`는 오프라인일 때만 쓰인다(`OfflineAwareWebViewClient.java`).
   APK 재빌드는 네이티브(Java·플러그인·전용 촬영 화면 등)가 바뀔 때만. APK 갱신은 Firebase Storage `releases/latest.json`.
   (2026-09-16부터: Pages Source가 "Deploy from a branch"가 아니라 **GitHub Actions**로
   바뀜 — `.github/workflows/deploy-web.yml`이 `scripts/prepare-pages.py`로 `_site/`를
   만들어 배포한다. push하면 자동으로 이 워크플로가 돌아가는 건 그대로 동일하다.)

## app.js 조각 (2026-11-08)

`app.js`는 **자동 생성 파일**이다. 실제 원본은 `app/01-base.js` … `app/16-backup-auth-init.js` 조각이고,
`node scripts/app-parts.js join`이 이걸 이어 `app.js`를 만든다. 브라우저·테스트(`lib-extract-fn.js`)·
배포(`prepare-pages.py`·`prepare-www.ps1`·`sw.js`)는 지금처럼 `app.js` 하나만 쓴다.

- **코드는 `app/` 조각에서 고치고 `join`** 한다. `app.js`를 직접 고치지 않는다.
- 병합 충돌은 **조각만 푼다.** `app.js` 충돌은 손대지 말고 조각을 다 푼 뒤 `join --force`로 다시 만든다.
- `npm test`·배포 워크플로가 `check`로 어긋남을 잡는다. `git-sync.ps1`은 커밋 전에 `sync`(한쪽만 바뀐 조각을
  자동으로 맞춤) + `check`를 돌고, `app/`도 같이 `git add` 한다.
- 콘솔 오류 줄 → 조각: `node scripts/app-parts.js where <app.js 줄>`.
- app.js 1번 줄과 각 조각 앞의 `// @@app-part …` 줄은 경계 표시(주석)다. 이 줄들을 빼면 나누기 전 app.js와
  바이트까지 같다. 코드에 `// @@app-part`로 시작하는 줄을 새로 쓰지 않는다.
- 한글 출력 고정 구간(`test-pdf-preview-hwpx-layout.js`의 해시 구간)은 `app/13-report-export.js` 한 조각 안에
  있어야 한다 — 경계를 그 안에 넣으면 `check`가 실패한다.
- 자세한 사용법은 `scripts/app-parts.js` 머리 주석, Cursor 쪽 규칙은 `.cursor/rules/app-parts.mdc`.

## Gemini API 키 — 서버에만 (2026-12-02 보안 진단 A-3)

예전엔 배포 때 키를 공개 HTML(`window.GEMINI_DIRECT_API_KEY`)에 넣고 브라우저가 Gemini를 직접 불렀다 —
누구나 F12로 키를 볼 수 있었고, `report-summary.html`·`struct-plan.html`은 로그인 없이 AI를 쓸 수 있었다.

**지금 구조**: 키는 Cloud Functions 비밀값(`GEMINI_API_KEY`, Secret Manager)에만 있다.
브라우저는 `js/shared/gemini-proxy.js`(`BSA.gemini.generate`)로 Firebase 로그인 토큰을 붙여
`functions/gemini-proxy.js`(함수 `gemini`, 서울 리전 asia-northeast3)를 부르고, 함수가
로그인(익명 거부)·회사 소속·사람당 호출 수(분 20·일 600, `aiQuota/{uid}`)·모델·크기를 확인한 뒤 Gemini를 부른다.
(Cloudflare Worker에서 Gemini를 부르면 엣지 위치 때문에 지역 제한에 걸렸다 — 서울 리전 함수는 괜찮다.)

- **키를 다시 HTML/JS에 넣지 않는다.** `scripts/prepare-pages.py`가 공개 파일에 키·직접 호출이 있으면 배포를 멈추고,
  `scripts/test-gemini-proxy.js`도 잡는다.
- 키 바꾸기: AI Studio에서 새 키 → `firebase functions:secrets:set GEMINI_API_KEY` → `firebase deploy --only functions:gemini`
  → 옛 키 삭제. **함수는 main push로 자동 배포되지 않는다**(deploy-web.yml은 규칙·사이트만).
- AI Studio 월 지출 한도는 그대로 걸어 둔다(마지막 안전장치).

### PowerShell 스크립트

```powershell
.\scripts\git-sync.ps1 -Message "커밋 메시지"
.\scripts\git-sync.ps1 -Message "커밋 메시지" -NoPush  # push만 생략
```

배포 시 스크립트가 `app.js`/`styles.css`/`js/*`의 `?v=`, 화면 `BSA_APP_VERSION`, `sw.js` 등록 URL·캐시 이름을 **같은 시각 토큰**으로 맞춘다. 에이전트가 `?v=`를 손으로 올리지 않아도 된다.

## Cursor 에이전트 동작

- **상시 동기화**: 의미 있는 코드 변경을 마치면 별도 지시 없이도 표준 루틴(커밋 확인 → pull → commit → push 전 pull → push)을 수행
- push 전에 **커밋 요약 + 커밋 메시지**를 짧게 알리고, **항상 pull로 원격 확인 후** `git push origin main` (사용자가 "푸시 하지 마" / `-NoPush` 한 경우만 생략)
- ⚠️ **보안 규칙 파일은 자동 push 대상이 아니다.** `firestore.rules` / `storage.rules` / `firebase.json`이
  바뀐 변경은 **커밋까지만 하고 멈춰서 사람에게 확인받는다.** 무엇이 어떻게 바뀌는지(누가 무엇을
  읽고 쓸 수 있게 되는지) 먼저 설명하고, 사람이 "올려"라고 해야 push한다.
  이유: 2026-09-23부터 `main`에 push하면 `.github/workflows/deploy-web.yml`이 규칙을 **운영에 자동
  게시**한다. 규칙은 회사 데이터 전체를 지키는 문지기인데, 느슨해져도 앱은 멀쩡히 돌아가서 티가
  안 난다 — 다른 버그와 달리 조용히 나간다. 설정 절차는 [docs/firebase-rules-ci.md](docs/firebase-rules-ci.md).
- 사용자가 **깃 커밋/푸시**라고 하면 작업 브랜치만이 아니라 **`main`에 합쳐 GitHub Pages 배포까지** 한다
- `git status`만 단독 요청이면 순수 상태 조회만 (동기화 절차 실행 안 함)
- 임시 폴더(`_tmp_*`, `experiments/` 등)는 커밋하지 않음
