---
trigger: always_on
description: 파이어베이스 앱 및 회사 서버 로컬 수정 시 GitHub 저장소에 즉시 커밋·푸시하는 규칙
---

# 로컬 수정 즉시 GitHub 푸시 규칙

- **파이어베이스 앱(`C:\Users\dlawo\building-safety-app`)** 또는 **회사 서버(`d:\회사서버`)**에서 의미 있는 코드 수정을 마치면, 별도 지시 없이도 검증 후 **즉시 GitHub 원격 저장소(`origin/main`)에 커밋·푸시**한다.
- 회사 서버(`d:\회사서버`)에서 `pb_public/`을 직접 수정한 경우에도 `node stamp_web_version.mjs` 실행 후 즉시 `dongil2010/building-safety-company-server`로 커밋·푸시한다.
- 예외: 사용자가 명시적으로 "푸시하지 마"라고 한 경우, 또는 보안 규칙 파일(`firestore.rules`, `storage.rules`, `firebase.json`) 변경 시에는 커밋까지만 하고 사용자 확인 후 푸시한다.
