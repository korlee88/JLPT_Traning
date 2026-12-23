# 밝은 학습 앱 디자인 지시서 (style.css 전면 개편)

듀오링고처럼 밝고 경쾌한 학습 앱 느낌으로 **`style.css`만** 다시 씁니다. 화면 구조·기능·문구는 그대로 두고, 보이는 모습만 바꿉니다.

쓰는 방법:
- **A. ChatGPT 채팅 (기본):** 아래 「지시」를 붙여넣고, 그 밑에 지금 `style.css` 전체를 붙여넣습니다. GPT가 새 `style.css` 전체를 출력하면 그대로 Claude에게 붙여넣으세요. Claude가 테스트를 돌리고, 폰 크기 화면을 캡처해 확인한 뒤 배포합니다.
- **B. Codex (저장소 접근):** 같은 지시를 주고 `style.css`만 고친 PR을 만들게 합니다. Claude가 점검하고 병합합니다.

참고 화면: https://korlee88.github.io/JLPT_Traning/ (폰으로 열어 6개 탭을 둘러본 뒤 시키면 좋습니다)

---

## 지시

일본어(JLPT) 공부용 개인 웹앱의 `style.css`를 새로 써 주세요. 아래에 지금 파일을 붙입니다. **CSS 파일 하나만** 출력하고, 설명은 맨 끝에 5줄 이내로 씁니다.

### 원하는 느낌
- 듀오링고 같은 **밝고 친근한 학습 앱** 분위기: 흰 배경, 선명한 원색 포인트, 크고 둥근 버튼, 누르는 맛이 있는 버튼(아래쪽에 두꺼운 그림자가 있고 누르면 눌려 들어가는 효과), 넉넉한 둥근 모서리, 굵고 또렷한 글씨.
- **느낌만 참고하고 베끼지는 마세요.** 듀오링고의 고유 색(#58CC02 같은 그 초록), 전용 글꼴, 부엉이 캐릭터, 로고는 쓰지 않습니다. 자체 색 조합을 정하세요.
- 정답은 초록, 오답은 빨강 계열이 분명히 구분되어야 합니다. 색약도 구분할 수 있게, 색만이 아니라 테두리 굵기나 밝기 차이도 함께 두세요.
- 다크 모드(`@media (prefers-color-scheme: dark)`)도 같은 느낌으로 만들어 주세요.

### 바꿔도 되는 것
- 색, 둥근 정도, 그림자, 여백, 테두리, 버튼 모양, 탭 모양, 카드 모양, 전환 효과(`transition`), 굵기.
- CSS 변수(`:root`)를 새로 정리해도 됩니다.

### 절대 바꾸면 안 되는 것 (자동 테스트가 검사합니다)
1. **HTML과 JS는 손대지 않습니다.** 클래스 이름과 id는 지금 CSS에 있는 그대로 씁니다. 새 클래스를 만들어도 HTML에는 붙지 않으니 효과가 없습니다.
2. **외부 파일을 불러오지 않습니다.** 웹 글꼴(Google Fonts 등), 이미지 URL, `@import`를 쓰지 않습니다. 글꼴은 시스템 글꼴만 씁니다(지금 `font-family` 유지 가능).
3. **`[hidden]` 함정:** `display`를 주는 규칙이 `hidden` 속성이 붙을 수 있는 요소에 걸리면, 지금처럼 `:not([hidden])`을 붙여야 합니다(예: `.quiz-buttons:not([hidden])`). 맨 `display: flex`를 쓰면 숨겨야 할 것이 화면에 남습니다. 지금 파일에서 `:not([hidden])`이 붙은 규칙은 그대로 유지하세요.
4. **글자 크기 최소값:**
   - `.quiz-prompt` 2.767rem 이상(가나 한 글자를 크게 보여 주는 곳, 40px 넘어야 함)
   - `.quiz-prompt.sentence`는 `.quiz-prompt`의 절반보다 작게(지금 1.367rem)
   - `.quiz-target` 2.067rem 이상(밑줄 친 한자)
   - `.quiz-choices.kanji-choices .choice-btn` 1.75rem, 일반 `.choice-btn` 1.2rem, `.choice-gloss` 1.1rem은 줄이지 않습니다.
5. **폰 화면(390×844)에서 문제 화면이 한 화면에 들어가야 합니다.** 답을 고르면 나오는 `#quiz-next`(다음) 버튼이 스크롤 없이 보여야 하므로, 문제 화면(`.quiz-*`, `.choice-btn`)의 세로 여백을 지금보다 크게 늘리지 마세요. 버튼 높이를 키우면 그만큼 다른 여백을 줄입니다.
6. **320px 폭에서 가로 스크롤이 생기면 안 됩니다.** 상단 탭(`.tabs`)은 지금처럼 **3개씩 두 줄** 그리드를 유지합니다(`grid-template-columns: repeat(3, 1fr)`).
7. **유지해야 하는 기능성 규칙:**
   - `.write-canvas { touch-action: none; }` (손글씨 칸)
   - `.write-stroke` 기본은 `stroke: transparent`, `.write-guide.traced .write-stroke`는 보이게, `.write-guide.animating .write-stroke`는 투명, `.write-guide.animating .write-stroke.drawing`은 보이게 (획순 애니메이션)
   - `#quiz-next`의 `scroll-margin-bottom`
   - `.ruby-word`(점선, 회색 = 단어 뜻 보기)와 `.gram-chunk`(파선, 포인트 색 = 문법 설명)는 **서로 다르게** 보여야 합니다.
   - `.exam-choice.picked`(모의고사에서 고른 답)는 **정답·오답 색(초록·빨강)과 다르게** 보여야 합니다. 모의고사는 제출 전에는 정답을 알려 주지 않기 때문입니다.
   - `.choice-gloss`는 선택지 버튼 안 오른쪽 끝에 붙습니다.

### 화면 목록 (참고)
- 상단: `.topbar`, `#today-task`, `.tabs` / `.tab-btn` / `.tab-btn.active`
- 홈: `.dday-tile`, `.dday-big`, `.event-list` / `.event`, `.home-shortcuts`
- 암기 노트: 카드(`#card-face` 주변의 `.card-*`), 알았다/몰랐다 버튼
- 쪽지 공부: 과목 버튼 `.quiz-type-btn`(완료하면 `.done-today`), 문제 수 고르기 `.quiz-count-options .btn`(추천 개수는 `.preferred`), 문제 `.quiz-prompt`, 선택지 `.choice-btn`(`.correct` / `.wrong`), 오답 노트 `.wrong-*`
- 한자 기초: `.kanji-row`, 부수 그룹, 쓰기 연습 `.write-*`
- 모의고사: `.exam-*`, 세트 칩 `.exam-set-btn`
- 일정: `.road-item`, `.phase`, `.my-schedule-form`
- 공통: `.card`, `.btn`, `.btn.secondary`

### 출력
- 새 `style.css` 전체(생략 없이). "…기존과 동일" 같은 줄임은 쓰지 않습니다.
- 끝에 바꾼 점 요약 5줄 이내.

(여기 아래에 지금 style.css 전체를 붙여넣습니다)
