# ChatGPT(Codex) 인계 — 판매용 빌드 `pro/`

2026-12-24 Claude(Claude Duet)가 밤사이 만든 `pro/` 폴더의 인계 문서입니다. 아래 "붙여넣을 지시서" 중 하나를 Codex에 그대로 붙여넣으면 됩니다.

## 지금 상태 한눈에

- 브랜치 `duet/pro-app`, draft PR. **main에는 병합하지 않았습니다**(병합하면 GitHub Pages에 공개됨).
- 루트 앱(`index.html`, `app.js`, `style.css`, `data/`)은 **한 줄도 바꾸지 않았습니다.** Codex가 하던 style.css 개편과 충돌하지 않습니다.
- `pro/`는 독립 앱입니다. 빌드 도구 없음, 정적 파일만. 검사는 `cd pro && npm install && npm run check`.
- 콘텐츠는 `pro/tools/build-content.mjs`가 루트 `data/n4`, `data/n3/mock`, `pro/content-src/n5.json`에서 `pro/content/*.json`을 만듭니다. **`content/*.json`은 생성물이라 직접 고치지 않습니다.**

## 공통 규칙 (모든 지시서에 해당)

1. 루트 앱 파일과 `data/`의 기존 항목은 고치지 않는다(추가만 허용). 
2. 빌드 도구·프레임워크·서버를 들이지 않는다.
3. 문항·예문은 항상 새로 쓴다. 기출·교재 문장을 옮기지 않는다. 없는 단어·문법·수치를 만들지 않는다.
4. 정답이 둘 이상 될 수 있는 문항은 만들지 않는다(문법적으로 가능한 오답이 있으면 문맥으로 배제되는지 확인).
5. 끝나면 `npm run check`가 통과해야 하고, `pro/sw.js`의 `VERSION`을 올린다.

---

## 붙여넣을 지시서 1 — 전체 코드·UX 검토

```
GitHub korlee88/JLPT_Traning 저장소의 duet/pro-app 브랜치에서 pro/ 폴더만 검토해 줘.
pro/는 판매용으로 새로 만든 독립 PWA야. pro/README.md와 pro/docs/GPT_HANDOFF.md의 공통 규칙을 먼저 읽어.

검토할 것:
1) 버그: js/main.js의 화면 흐름(온보딩 → 홈 → 단어 카드 → 문제 → 오답 노트 → 모의고사 → 기록 → 설정)에서
   상태가 꼬이는 곳, 뒤로 가기·새로고침 때 깨지는 곳.
2) js/core.js의 SRS(schedule), 문제 선택(pickPractice), 모의고사 구성·채점(assembleMock, scoreMock)이
   README의 설계 메모대로 동작하는지.
3) 320px·390px 화면에서 넘치거나 겹치는 곳(css/app.css). 다크 모드 대비.
4) 접근성: 버튼 이름표, 포커스 이동, 글자 크기.

고칠 때는 작은 커밋으로 나누고, 커밋마다 cd pro && npm run check 결과를 적어 줘.
루트 앱 파일(index.html, app.js, style.css)과 data/의 기존 항목은 건드리지 마.
끝나면 pro/docs/GPT_HANDOFF.md 맨 아래 "작업 로그"에 한 일·검증·남은 일을 추가해 줘.
```

## 붙여넣을 지시서 2 — N5 콘텐츠 원어민 수준 검수

```
korlee88/JLPT_Traning의 duet/pro-app 브랜치, pro/content-src/n5.json을 일본어 교사 입장에서 검수해 줘.
이 파일은 판매용 앱의 N5 원본이야(단어 228, 한자 98, 문맥 35, 유의 8, 문법 48, 문장 만들기 10, 독해 6지문, 청해 22).

항목마다 확인할 것:
- 일본어가 자연스러운가, N5 범위인가
- 정답이 하나뿐인가 (오답 선택지 중 문법적으로도 의미상으로도 맞는 것이 있으면 문제)
- 한국어 번역·해설(note)이 정확한가
- vocab의 예문은 "목표 단어만 한자, 나머지는 가나" 규칙을 지키는가
- kanji의 음독·훈독이 맞는가

결과는 수정 커밋 + pro/docs/n5-review.md에 "항목 / 문제 / 고친 내용" 표로 남겨 줘.
고친 뒤 cd pro && npm run build:content && npm run check.
```

## 붙여넣을 지시서 3 — N5 단어 확장 (228 → 600)

```
korlee88/JLPT_Traning의 duet/pro-app 브랜치, pro/content-src/n5.json의 "vocab" 배열을 600개 수준으로 늘려 줘 (지금 228개).
형식: [단어, 읽기, 한국어 뜻, 예문, 예문 한국어]
- 예문은 새로 쓴 짧은 문장. 목표 단어만 한자(또는 원래 가나 단어면 가나), 나머지는 전부 가나, 띄어쓰기 있음.
- 이미 있는 단어와 겹치지 않게. 같은 읽기가 이미 있으면 피하기.
- 동사는 예문에서 활용형으로 써도 되지만, 그러면 한자 읽기 문제가 안 만들어지니 절반 이상은 명사·형용사로.
- 교재 단어 목록을 그대로 옮기지 말고, 일반적인 N5 기본 어휘(생활·숫자·시간·장소·가족·음식·동사·형용사)로.
끝나면 cd pro && npm run build:content && npm run check.
```

## 붙여넣을 지시서 4 — N3 단어 카드·유형별 문제

```
korlee88/JLPT_Traning의 duet/pro-app 브랜치에 N3 연습 콘텐츠를 추가해 줘.
pro/content-src/n3.json을 새로 만들고, n5.json과 같은 형식(vocab, kanji, context, synonym, grammar, order, reading, utterance, response, task)을 써.
분량 목표: vocab 300, kanji 100, context 40, synonym 20, grammar 60, order 15, reading 8지문.
그 다음 pro/tools/build-content.mjs의 buildN3가 data/n3/mock(고정 회차)과 content-src/n3.json(연습)을 합치도록 고쳐 줘.
N5 빌더(buildN5) 로직을 재사용하고, 모의고사(mocks)는 기존 고정 회차를 유지.
끝나면 cd pro && npm run build:content && npm run check.
```

## Claude에게 다시 넘길 때

GPT가 만든 JSON을 채팅으로 받았다면 `pro/content-src/`에 넣기 전에 Claude에게 "검사하고 넣어 줘"라고 하면 됩니다. Claude가 형식 검사, 기존 단어와 중복, 정답 중복 여부를 확인하고 커밋합니다.

## 작업 로그

### 2026-12-24 · Claude · duet/pro-app
- 한 일: `pro/` 신설. 화면 12종, SRS, 모의고사 채점, PWA, N5 원본 작성, N4·N3 변환기, 테스트 2종, 판매 문서 4종.
- 검증: `npm test` 13개 통과, `npm run smoke` 전 화면 통과, headless Chromium으로 390×844·320×640 캡처 확인(콘솔 오류 0).
- 추가: 표기 문제 오답을 모양이 비슷한 한자로 바꿈(学校 → 学枚·字校), N5 단어 141→228·문항 328→518, 스토어 이미지 7장(`docs/store/`).
- 남은 일: SALES_CHECKLIST 2번(위험)과 6번(품질 과제). 결제 구현은 가격 모델 결정 후.
