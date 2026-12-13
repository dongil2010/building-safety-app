#!/usr/bin/env python3
"""GitHub Pages 배포용 정적 파일을 _site/ 에 모은다."""
from __future__ import annotations

import json
import os
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "_site"
SHA = os.environ.get("GITHUB_SHA", "local")
SHORT = SHA[:7]

FILES = [
    "index.html",
    "app.js",
    "styles.css",
    "sw.js",
    "manifest.json",
    "photo-capture.html",
    "report-summary.html",
    "struct-plan.html",
    "web-version.json",
    "offline.html",  # 2026-12-13 [B20] 현장 앱 오프라인 안내 화면 — 빠지면 offline-precache가 404로 매번 실패
    # 2026-12-13 [I11] PWA 설치 아이콘(manifest.json icons)
    "branding/dongil-app-icon-192.png",
    "branding/dongil-app-icon-512.png",
]
DIRS = ["js", "templates", "vendor"]  # vendor: 밖에서 만든 번들 자리(2026-11-04 평가 탭·SAFETY357 삭제로 지금은 비어 있음 — 없으면 건너뜀)


def retoken(text: str, pattern: str, repl: str, label: str) -> str:
    """캐시버스팅 토큰을 '지금 값이 뭐든' 정규식으로 갈아끼운다. 0건이면 빌드를 세운다.

    2026-09-18: 예전엔 `?v=20260824_surveyLayout` 같은 '그때 그 값'을 문자열로 찾아 바꿨다.
    로컬 git-sync.ps1이 그 값들을 이미 시각 토큰으로 갈아버린 뒤로는 찾을 게 없어서 치환이
    전부 조용히 no-op이 됐고, 다른 기기에서 git-sync 없이 그냥 push하면 index.html의 `?v=`와
    sw.js 캐시 이름이 어제 토큰 그대로 배포됐다. 그러면 신규 방문자만 새 코드를 받고 기존
    사용자(=현장 전부)는 서비스워커 캐시의 옛 app.js를 계속 쓴다. 실제로 328329f 배포가
    이 상태였다. 그래서 (1) 값이 뭐든 덮어쓰고 (2) 안 맞으면 소리내어 죽게 한다.
    """
    new, n = re.subn(pattern, repl, text)
    if n == 0:
        raise SystemExit(
            f"[prepare-pages] 캐시 토큰 치환 실패: {label} — 패턴이 안 맞는다. "
            f"파일 구조가 바뀌었는지 확인할 것. pattern={pattern}"
        )
    print(f"[prepare-pages] {label}: {n}건 -> {SHORT}")
    return new


def copytree(src: Path, dst: Path) -> None:
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst)


def main() -> None:
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    for name in FILES:
        src = ROOT / name
        if src.exists():
            (OUT / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, OUT / name)

    for name in DIRS:
        src = ROOT / name
        if src.exists():
            copytree(src, OUT / name)

    (OUT / ".nojekyll").write_text("", encoding="utf-8")

    index = OUT / "index.html"
    html = index.read_text(encoding="utf-8")
    html = retoken(html, r'href="styles\.css\?v=[^"]+"',
                   f'href="styles.css?v={SHORT}"', "styles.css")
    html = retoken(html, r'(src="(?:app\.js|js/[^"]+\.js))\?v=[^"]+"',
                   r'\g<1>?v=' + SHORT + '"', "app.js / js/*")
    html = retoken(html, r"window\.BSA_APP_VERSION = '[^']*'",
                   f"window.BSA_APP_VERSION = '{SHORT}'", "화면 표시 버전")
    html = retoken(html, r"register\('\./sw\.js\?v=[^']+'\)",
                   f"register('./sw.js?v={SHORT}')", "sw.js 등록 URL")

    # 2026-12-02(보안 진단 A-3): Gemini 키를 공개 HTML에 넣지 않는다. 예전엔 여기서 GEMINI_API_KEY를
    # window.GEMINI_DIRECT_API_KEY로 index.html·report-summary.html·struct-plan.html에 넣었는데,
    # 사이트를 연 누구나 키를 볼 수 있었다. 이제 키는 서버(Cloud Functions 비밀값)에만 있고
    # 브라우저는 로그인 토큰으로 functions/gemini-proxy.js를 부른다(js/shared/gemini-proxy.js).
    # 혹시 키가 다시 들어가면 배포를 멈춘다(아래 확인).

    index.write_text(html, encoding="utf-8")

    # 2026-10-14: 구조도 부재 페이지 스크립트에도 배포 버전을 붙인다(새 HTML이 옛 스크립트 캐시를 쓰지 않게).
    # 반대로 옛 HTML + 새 스크립트가 섞이는 경우는 스크립트 쪽에서 없는 칸을 건너뛰게 해 두었다(struct-plan-page.js).
    # 2026-12-03 보안 진단 E: 요약 보고서 페이지(report-summary.html)도 — 예전엔 버전 없이 불러 옛 스크립트 캐시를 썼다
    for page_name in ("struct-plan.html", "report-summary.html"):
        sub_page = OUT / page_name
        if sub_page.exists():
            text = sub_page.read_text(encoding="utf-8")
            text = retoken(text, r'(src="js/[^"]+\.js)\?v=[^"]+"', r'\g<1>?v=' + SHORT + '"', page_name + " 스크립트")
            sub_page.write_text(text, encoding="utf-8")

    # 키가 공개 파일에 다시 들어가지 않았는지(2026-12-02 A-3)
    for f in OUT.rglob("*"):
        if f.is_file() and f.suffix in (".html", ".js") and "node_modules" not in f.parts:
            t = f.read_text(encoding="utf-8", errors="ignore")
            if "GEMINI_DIRECT_API_KEY =" in t or "generativelanguage.googleapis.com/v1beta/models/" in t and "?key=" in t and f.name not in ("ocr-proxy.js", "ocr-proxy-dashboard-single-file.js"):
                raise SystemExit(f"[prepare-pages] 공개 파일에 Gemini 키/직접 호출이 남아 있다: {f.relative_to(OUT)}")

    sw = OUT / "sw.js"
    if sw.exists():
        text = sw.read_text(encoding="utf-8")
        text = retoken(text, r"const CACHE_NAME = '[^']*'",
                       f"const CACHE_NAME = 'building-safety-v{SHORT}'", "SW 캐시 이름")
        sw.write_text(text, encoding="utf-8")

    # 2026-09-23 사진 고유 ID 전환 2단계: 배포본의 사진 ID 방식 번호를 적는다. 태블릿의 앱 코드가
    # 이보다 옛 방식이면 클라우드 사진을 쓰지도 지우지도 않는다(app.js isCloudPhotoWriteBlocked).
    # 못 찾으면 빌드를 세운다 — 조용히 빠지면 3단계 때 옛 앱을 못 막는데 아무도 모른다.
    app_text = (ROOT / "app.js").read_text(encoding="utf-8")
    scheme = re.search(r"const PHOTO_ID_SCHEME = (\d+);", app_text)
    if not scheme:
        raise SystemExit(
            "[prepare-pages] app.js에서 PHOTO_ID_SCHEME을 못 찾았다 — "
            "옛 사진 방식 앱을 막는 안전장치가 빠진다. 선언 모양이 바뀌었는지 확인할 것."
        )
    photo_id_scheme = int(scheme.group(1))
    print(f"[prepare-pages] photoIdScheme: {photo_id_scheme}")

    version = {
        "sha": SHA,
        "short": SHORT,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "photoIdScheme": photo_id_scheme,
    }
    (OUT / "web-version.json").write_text(
        json.dumps(version, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print("pages site ready:", OUT)
    print("version:", version)


if __name__ == "__main__":
    main()
