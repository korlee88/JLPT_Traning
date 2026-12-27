# JLPT N4 학습 트래커

2026-12-06 JLPT N4 시험 대비용 개인 학습 도구입니다. 순수 HTML/CSS/JS 정적 사이트로, 빌드 과정 없이 브라우저에서 바로 동작합니다.

- 학습 계획: [STUDY_PLAN.md](./STUDY_PLAN.md)
- 오늘 체크리스트, 최근 14일 스트릭, 12주 전체 계획, 단어/문법 쪽지시험 제공
- 진행 상황은 브라우저 `localStorage`에 저장됩니다 (기기/브라우저별로 별도 저장, 서버 저장 없음)

## 로컬에서 보기

```bash
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000 접속
```

## GitHub Pages 배포

`main` 브랜치에 푸시되면 `.github/workflows/deploy-pages.yml`이 자동으로 배포합니다. 최초 1회만 저장소 설정에서 활성화가 필요합니다.

1. GitHub 저장소 → **Settings** → **Pages**
2. **Build and deployment** → **Source**를 **GitHub Actions**로 변경

설정 후 `main`에 새 커밋이 올라가면 `https://<계정>.github.io/JLPT_Traning/` 에서 확인할 수 있습니다.

판매용 PWA(니혼고 스텝)는 `https://korlee88.github.io/JLPT_Traning/pwa/` 로 공개됩니다(2026-12-25부터, 교육용). 휴대폰에서 이 주소를 열고 홈 화면에 추가하면 오프라인으로 쓸 수 있습니다. 공개 주소에는 계정 서버가 없어서 학습 기록은 각 기기에만 저장됩니다.

## 데이터 추가하기

레벨별로 `data/<level>/` 폴더에 `plan.json`(주차별 계획), `vocab.json`(단어 쪽지시험), `grammar.json`(문법 쪽지시험)을 둡니다. 현재는 `data/n4/`만 존재합니다. 새 레벨(N3 등) 추가 절차와 코드 컨벤션은 [CLAUDE.md](./CLAUDE.md)를 참고하세요.

## 테스트

```bash
npm install
npm test
```

`test/smoke.js`가 로컬 서버를 띄우고 헤드리스 브라우저로 오늘 체크/스트릭/전체 계획/쪽지시험 흐름과 날짜 경계 로직을 검증합니다. UI나 데이터를 바꾼 뒤에는 커밋 전에 실행하세요.

## 판매용 PWA (`pwa/`) — 니혼고 스텝(가칭)

루트 앱과 별개인 N5~N1 학습 PWA입니다. 문항은 모두 새로 작성했고, 기록은 `localStorage`의 `jlptpwa:v1` 키에 따로 저장합니다(루트 앱 기록과 섞이지 않음).

PowerShell에서 `C:\Users\ASUS\Desktop\AI\App\05.Persnal\260912_JLPT\JLPT_Traning`으로 이동한 뒤 `python -m http.server 8000`을 실행하고, 브라우저에서 http://localhost:8000/pwa/ 를 엽니다.

문항 신고 모아 보기: `python tools/reports.py --db <learning.sqlite3>` 또는 `--file <내보낸 신고.json>`, 고친 뒤 `--done <문항 id>`.

테스트: `npm run test:pwa` (문항 검사 → 로직 단위 테스트 → Edge/Chrome으로 390px·320px·오프라인 화면 흐름).
판매 준비 상태는 [docs/SALES_CHECKLIST.md](./docs/SALES_CHECKLIST.md), GPT 검토 지시는 [docs/GPT_REVIEW.md](./docs/GPT_REVIEW.md)에 있습니다.

## 파일 구성

| 경로 | 역할 |
|---|---|
| `index.html` · `style.css` · `app.js` | 개인용 N4 학습 앱 (GitHub Pages 루트) |
| `data/` | 개인용 앱 데이터 (`data/<level>/`, 획순 `strokes.json`, 시험 일정 `levels.json`·`schedule.json`) |
| `pwa/index.html` · `app.css` · `app.js` | 판매용 PWA 화면·라우팅·저장 |
| `pwa/core.js` | PWA 순수 로직 (SRS, 문제 생성, 모의고사 채점) — 브라우저와 Node 양쪽에서 사용 |
| `pwa/data/n5~n1.json` | PWA 급수별 오리지널 문항 (단어·문법·문맥·독해·청해, 둘째 문장·★ 배열·유의어 포함) |
| `pwa/sw.js` · `manifest.webmanifest` · `icons/` | 오프라인 캐시, 설치 정보, 아이콘 |
| `pwa/privacy.html` | 개인정보처리방침 초안 |
| `test/smoke.js` · `validate-level.js` | 개인용 앱 브라우저 회귀 테스트 · 급수 데이터 검사 |
| `test/pwa-validate.js` · `pwa-core.js` · `pwa-e2e.js` | PWA 문항 검사 · 로직 단위 테스트 · 화면 흐름 테스트 |
| `docs/SALES_CHECKLIST.md` | 판매 준비 체크리스트 (스토어 요건, 가격 모델, 남은 과제, 확인 필요 목록) |
| `docs/GPT_REVIEW.md` | Codex(GPT) 검토·작업 지시서 |
| `prompts/` | GPT에게 주는 콘텐츠·디자인 작업 지시서 |
| `AGENTS.md` · `HANDOFF.md` · `CLAUDE.md` | 에이전트 공통 규칙 · 인수인계 · 설계 기록 |
| `STUDY_PLAN.md` · `ROADMAP.md` | 개인 학습 계획 · 급수 로드맵 |
| `.github/workflows/deploy-pages.yml` | `main` 푸시 시 Pages 배포 (`pwa/`도 함께 공개됨) |

## 서드파티 데이터

`data/strokes.json`의 획순 데이터는 [KanjiVG](https://kanjivg.tagaini.net/)(Ulrich Apel)에서 가져왔고, **Creative Commons Attribution-Share Alike 3.0**으로 배포됩니다. 원본 SVG에서 글자별 획 경로만 순서대로 추출했으며, 같은 라이선스로 재배포합니다. 파일 안의 `license`/`source` 항목을 지우지 마세요 — `test/smoke.js`가 확인합니다.

나머지 `data/**`는 이 저장소에서 직접 작성한 것입니다.
