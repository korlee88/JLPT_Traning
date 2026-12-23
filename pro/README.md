# JLPT 데일리 (판매용 빌드)

개인 학습 트래커(저장소 루트)와 별개로, **다른 학습자에게 팔 수 있는 형태**로 다시 만든 PWA입니다. 루트 앱의 파일은 건드리지 않고, 루트 `data/`의 창작 문장을 변환해 씁니다.

| 항목 | 내용 |
|---|---|
| 대상 | 한국인 JLPT 학습자, N5·N4 (N3는 모의고사 1회분) |
| 형태 | 설치형 웹앱(PWA). 정적 파일만, 빌드 도구·서버 없음 |
| 저장 | 기기 localStorage만. 회원가입·서버·광고·분석 없음 |
| 화면 | 온보딩, 홈(오늘의 목표·D-day·연속 학습), 단어 카드(간격 반복), 단어장·한자 카드, 가나 연습, 유형별 문제 13종, 오답 노트, 모의고사(실전 시간·과목별 기준점 채점), 기록(통계), 설정(백업·복원·테마·후리가나·음성 속도) |

## 폴더

```
pro/
  index.html, manifest.webmanifest, sw.js   앱 껍데기·설치·오프라인 캐시
  css/app.css                               디자인 토큰(라이트/다크)과 컴포넌트
  js/core.js     순수 로직: 날짜, SRS, 문제 선택, 모의고사 구성·채점, 후리가나 렌더링
  js/store.js    저장·백업·복원·마이그레이션
  js/tts.js      기기 일본어 음성(Web Speech)
  js/main.js     화면(라우터: #/, #/study, #/practice, #/run, #/review, #/mock, #/exam/<id>, #/stats, #/settings …)
  content-src/n5.json    N5 원본(이 빌드를 위해 새로 쓴 단어·한자·문항)
  content/*.json         생성물. 직접 고치지 말고 tools/build-content.mjs로 다시 만든다
  tools/build-content.mjs  data/n4, data/n3/mock, content-src/n5 → content/<급수>.json
  test/logic.test.mjs    로직·콘텐츠 무결성 테스트
  test/dom-smoke.mjs     jsdom으로 모든 화면을 실제로 눌러 보는 점검
  docs/                  판매 준비 체크리스트, 개인정보 처리방침 초안, 스토어 문구, GPT 인계
```

## 실행·검사

```bash
cd pro
npm install          # jsdom (smoke 테스트용) 한 번만
npm run check        # 콘텐츠 재생성 → 로직 테스트 → 화면 점검
npm start            # http://localhost:8080
```

`data/n4/*.json`이나 `content-src/n5.json`을 고친 뒤에는 반드시 `npm run build:content`를 돌리고, 바뀐 `content/*.json`도 함께 커밋합니다. `sw.js`의 `VERSION`도 올려야 설치된 앱이 새 파일을 받습니다.

## 설계 메모

- **문항 형식 통일**: 모든 문항은 `{id, type, section, prompt, choices[], answer(index), explain, ko?, passage?, lines?}`. `⟦단어⟧`는 밑줄, `漢字（かんじ）`는 후리가나로 그려진다.
- **한자 읽기 오답 선택지**: 실제 시험처럼 탁음·촉음·장음·요음을 바꾼 비슷한 읽기를 자동 생성한다(`nearMisses`). 표기 문제 오답은 모양이 비슷한 한자로 한 글자를 바꾼 표기(学校 → 学枚·字校)를 먼저 쓰고, 모자라면 같은 길이의 다른 단어로 채운다(`LOOKALIKE`).
- **단어 SRS**: SM-2 변형. 학습 단계 1분 → 10분 → 1일, 쉬움은 4일. 하루 새 단어 수는 설정값.
- **문제 복습**: 틀리면 오답 노트(box 0, 내일 다시), 연속 두 번 맞히면 빠진다. 섞어 풀기는 오늘 볼 오답 → 안 푼 문제 → 복습 순.
- **모의고사**: N5·N4는 문제 은행에서 실제 유형 비율(2020년 개정 문항 수)대로 매번 새로 뽑고, N3는 고정 회차. 점수는 정답률 환산 추정치이며 화면에 그렇게 표시한다. 과목별 기준점 미달이면 총점이 넘어도 불합격권.
- **청해**: 녹음 파일 대신 기기 TTS. 모의고사에서는 선택지를 소리로만 들려주는 옵션이 기본.
