const CURRENT_LEVEL = "n4"; // active JLPT level (its quiz data); data/levels.json is the exam roadmap the topbar counts down to. Switch this (and eventually add a picker) once a new level's data/<level>/ folder exists.
const QUIZ_RESULTS_KEY = `jlpt_quiz_results_${CURRENT_LEVEL}`;

// Every data file is fetched once per page load and shared from here. Each
// caller used to fetch its own copy, which was right in isolation and added up:
// measured over one day's use — four rounds, the 한자 기초 tab, the 모의고사 tab
// — 255KB of 650KB was a file coming down again for a different caller.
// kanji.json came three times (the round, the cross-reference index, the exam),
// reading.json and grammar.json twice each, kanjichar.json twice. Nothing owned
// a file, so nothing could say it already had it.
//
// The *promise* is cached rather than the result, so two callers racing on the
// same file share one request instead of the second starting before the first
// resolves. A rejection is evicted: a fetch that failed on a flaky phone
// connection should be retried by the next caller, not remembered as a failure
// for the rest of the session.
const _jsonCache = new Map();

function loadJson(path) {
  if (!_jsonCache.has(path)) {
    _jsonCache.set(
      path,
      fetch(path)
        .then((r) => r.json())
        .catch((err) => {
          _jsonCache.delete(path);
          throw err;
        })
    );
  }
  return _jsonCache.get(path);
}

// Shorthand for the active level's folder, which is where all but strokes.json
// live. Keeping the level in one place is also what makes the N3 switch a
// one-line change, the way CURRENT_LEVEL is meant to work.
const levelJson = (name) => loadJson(`data/${CURRENT_LEVEL}/${name}.json`);
const QUIZ_TYPE_LABELS = {
  hiragana: "히라가나 쪽지 공부",
  katakana: "가타카나 쪽지 공부",
  loanword: "외래어 쪽지 공부",
  // 문자·어휘 in the paper's もんだい order (2026-11-06): 1·2, 3, 4, 5.
  kanji: "한자 읽기·표기 쪽지 공부",
  vocab: "문맥규정 쪽지 공부",
  synonym: "유의어 쪽지 공부",
  usage: "용법 쪽지 공부",
  grammar: "문법 쪽지 공부",
  reading: "독해 쪽지 공부",
  listening: "청해 쪽지 공부",
};
// The field that uniquely identifies an entry within each quiz type's data
// file, used to track which specific items were answered wrong (see
// REVIEW_KEY / buildQuizPool) so they come back on schedule.
const QUIZ_KEY_FIELD = {
  hiragana: "char",
  katakana: "char",
  loanword: "word",
  vocab: "word",
  kanji: "word",
  synonym: "sentence",
  usage: "word",
  grammar: "sentence",
  reading: "passage",
  listening: "script",
};
const WRONG_ITEMS_KEY = `jlpt_wrong_items_${CURRENT_LEVEL}`; // pre-2026-10-16 queue, migrated once
const REVIEW_KEY = `jlpt_review_${CURRENT_LEVEL}`;
// Days until an item comes back, indexed by its Leitner box. Each correct recall
// moves it one box up; any miss drops it straight back to box 0, due the same day.
// Six boxes reach 외움 after 0+1+3+7+14 = 25 days of correct recalls, so a word
// learned today can get there twice over before the exam.
const REVIEW_INTERVALS = [0, 1, 3, 7, 14, 30];
const MASTERED_BOX = REVIEW_INTERVALS.length - 1;
// Questions per round. Five, for every type (2026-10-15). 2026-10-08 took the
// three 20s down to 10 and 독해/청해 to 5 against "다하기 많네"; a week of the plan
// put the rest at 5 too. The unit of work is the day — eight quizzes beside the
// day's main block — not one round, and five questions is what actually gets done
// daily. A round is still capped at the number of entries the data file has.
//
// QUIZ_ROUND_SIZE is empty on purpose rather than deleted: it is the per-type
// override and has been used twice in the last week, so this records "nothing
// differs right now" instead of removing a mechanism that keeps coming back.
//
// It came back on 2026-11-05: kana goes to 15 ("히라가나, 가타가나 너무 못
// 외웠네"). A kana question is a single glance — one character, four readings —
// so fifteen take about as long as five of anything else, and the chart is a
// closed set of 104 where more sightings per sitting is the point.
// Choices shown per 쪽지 공부 question. The 모의고사 is unaffected (4, like the paper).
const CHOICE_COUNT = 2;
const DEFAULT_ROUND_SIZE = 5;
//
// 문자·어휘 went to 10 on 2026-11-06 ("문제1~5의 형태 쪽지 공부 10문제씩으로"),
// alongside the two new もんだい4·5 quiz types.
const QUIZ_ROUND_SIZE = { hiragana: 15, katakana: 15, kanji: 10, vocab: 10, synonym: 10, usage: 10 };

function roundSizeFor(type) {
  return QUIZ_ROUND_SIZE[type] || DEFAULT_ROUND_SIZE;
}
// How much of a round the review queue may take (see buildQuizPool). Half
// keeps missed items coming back often without crowding out new material.
const REVIEW_SHARE = 0.5;

// Local-clock arithmetic on a YYYY-MM-DD string, the same way todayStr() formats
// one. Never via toISOString(), for the reason stated above it.
function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + n);
  return todayStr(d);
}

function todayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}



function findWeek(dateStr, weeks) {
  return weeks.find((w) => dateStr >= w.start && dateStr <= w.end) || null;
}

function daysUntil(dateStr) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr + "T00:00:00");
  return Math.round((target - today) / 86400000);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Tabs ----------
const TABS = ["cards", "home", "quiz", "radical", "exam", "schedule"];

// One place that opens a tab, used by the tab row, the home page's shortcut
// buttons and the URL hash (#quiz, #schedule …), so a bookmark — and the
// tests, which open #quiz — land on a given tab.
function showTab(name) {
  if (!TABS.includes(name)) name = "home";
  document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${name}`));
  if (location.hash.slice(1) !== name) history.replaceState(null, "", `#${name}`);
  if (name === "home") renderHome();
  if (name === "schedule") renderSchedule();
  if (name === "radical") renderRadicalTab();
  // Not guarded like renderRadicalTab: the counts move with every round, so
  // this repaints each time the tab is opened, never at startup.
  if (name === "quiz") renderWrongNote();
  // Repainted on open for the same reason as the 복습 노트: the stored
  // section results move, and the exam.json fetch has no business delaying
  // the first screen.
  if (name === "cards") renderCardStatus();
  if (name === "exam" && !document.getElementById("exam-start").hidden) renderExamStart();
}

function setupTabs() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => showTab(btn.dataset.tab));
  });
}

// ---------- 한자 기초 tab ----------
// A browsable view of the same radical.json the post-answer note draws on. The
// note only reaches you mid-quiz and on about half the questions; this is the
// place to actually sit and look at the groups. Built on first open rather than
// at startup, so the two index fetches don't delay the 오늘 체크 screen.
let _radicalTabRendered = false;

async function renderRadicalTab() {
  if (_radicalTabRendered) return;
  const container = document.getElementById("radical-groups");
  const [, xref, chars] = await Promise.all([
    buildRadicalIndex(),
    buildXrefIndex(),
    levelJson("kanjichar"),
  ]);
  const groups = new Map();
  for (const [char, g] of _radicalIndex) {
    if (!groups.has(g.rad)) groups.set(g.rad, { name: g.name, sense: g.sense, base: g.base, chars: [] });
    groups.get(g.rad).chars.push(char);
  }

  for (const [rad, g] of groups) {
    const card = document.createElement("div");
    card.className = "card";

    const head = document.createElement("button");
    head.type = "button";
    head.className = "radical-head";
    head.setAttribute("aria-expanded", "true");
    head.addEventListener("click", () => {
      const collapsed = card.classList.toggle("collapsed");
      head.setAttribute("aria-expanded", String(!collapsed));
      syncRadicalCollapseLabel();
    });
    const glyph = document.createElement("span");
    glyph.className = "radical-glyph";
    glyph.lang = "ja";
    // A variant radical gets its standalone parent beside it: 礻 (示). U+793B and
    // friends are rare codepoints that some phones render from a fallback font,
    // so the glyph can come out looking unlike the same part inside 社 — which is
    // exactly what the owner hit. 示 is a common character every CJK font has, so
    // it anchors what the radical is even when the variant glyph renders oddly.
    glyph.textContent = g.base ? `${rad} (${g.base})` : rad;
    const name = document.createElement("span");
    name.className = "radical-name";
    name.textContent = `${g.name} · ${g.sense} · ${g.chars.length}자`;
    head.append(glyph, name);

    const list = document.createElement("ul");
    list.className = "kanji-list";

    for (const c of g.chars) {
      const entry = chars[c] || {};
      const row = document.createElement("li");
      row.className = "kanji-row";
      row.dataset.char = c;

      const big = document.createElement("button");
      big.className = "kanji-glyph";
      big.lang = "ja";
      big.textContent = c;

      const body = document.createElement("div");
      body.className = "kanji-body";
      const sense = document.createElement("p");
      sense.className = "kanji-sense";
      sense.textContent = entry.meaning || "";
      const readings = document.createElement("p");
      readings.className = "kanji-readings";
      readings.lang = "ja";
      const kun = (entry.kun || []).join(" · ");
      const on = (entry.on || []).join(" · ");
      readings.textContent = [kun && `훈독 ${kun}`, on && `음독 ${on}`].filter(Boolean).join(" / ");
      const note = document.createElement("p");
      note.className = "kanji-note";
      note.lang = "ja";
      note.textContent = entry.note || "";
      const words = document.createElement("p");
      words.className = "kanji-words";
      words.lang = "ja";
      const found = (xref.get(c) || []).map(labelFor);
      words.textContent = found.length ? found.join(", ") : "아직 이 글자가 쓰인 단어가 없습니다";
      body.append(sense, readings, note, words);

      // One tap opens the whole row: the words it appears in, and — in 가리기
      // mode — the meaning and the note that are covered until then. Two
      // different things behind one tap would be two things to remember.
      big.onclick = () => row.classList.toggle("open");
      row.append(big, body);
      list.append(row);
    }

    card.append(head, list);
    container.append(card);
  }
  _radicalTabRendered = true;
  filterRadicalTab();
}

// The button names what it will do next, so it follows the groups' state —
// a search auto-expands matching groups, and a single head tap changes it too.
function syncRadicalCollapseLabel() {
  const groups = [...document.querySelectorAll("#radical-groups .card:not([hidden])")];
  const anyOpen = groups.some((group) => !group.classList.contains("collapsed"));
  document.getElementById("radical-collapse").textContent = anyOpen ? "부수 모두 접기" : "부수 모두 펼치기";
}

function filterRadicalTab() {
  const query = document.getElementById("radical-search").value.trim().toLocaleLowerCase();
  let shown = 0;
  document.querySelectorAll("#radical-groups .card").forEach((group) => {
    let groupShown = 0;
    group.querySelectorAll(".kanji-row").forEach((row) => {
      const match = !query || [row.dataset.char, row.textContent].some((text) => text.toLocaleLowerCase().includes(query));
      row.hidden = !match;
      if (match) groupShown++;
    });
    group.hidden = groupShown === 0;
    if (query && groupShown) {
      group.classList.remove("collapsed");
      group.querySelector(".radical-head").setAttribute("aria-expanded", "true");
    }
    shown += groupShown;
  });
  syncRadicalCollapseLabel();
  document.getElementById("radical-count").textContent = query ? `${shown}자 찾음` : `전체 ${shown}자 · 부수별로 보기`;
}

// 가리기: hide every meaning and note, so the tab doubles as a flashcard deck —
// glyph first, tap to check. Asked for on 2026-10-17 ("약간 시험처럼 해도 좋고").
// No score and no schedule: the 쪽지 공부 side already owns that, and a second
// scoring system over the same characters would be two records of one thing.
function setupRadicalMask() {
  document.getElementById("radical-search").addEventListener("input", filterRadicalTab);
  document.getElementById("radical-collapse").addEventListener("click", (event) => {
    const groups = [...document.querySelectorAll("#radical-groups .card:not([hidden])")];
    const collapse = groups.some((group) => !group.classList.contains("collapsed"));
    groups.forEach((group) => {
      group.classList.toggle("collapsed", collapse);
      group.querySelector(".radical-head").setAttribute("aria-expanded", String(!collapse));
    });
    syncRadicalCollapseLabel();
  });
  const btn = document.getElementById("radical-mask");
  const groups = document.getElementById("radical-groups");
  btn.addEventListener("click", () => {
    const masked = groups.classList.toggle("masked");
    btn.textContent = masked ? "👀 뜻 보기" : "🙈 뜻 가리고 외우기";
    // Leaving rows open would defeat the cover the moment it goes on.
    if (masked) groups.querySelectorAll(".kanji-row.open").forEach((r) => r.classList.remove("open"));
  });
}

// ---------- Today tab ----------
const DAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

// The day's own line, from the week's `days` array. Stored Monday-first because
// every week in the plan starts on a Monday and that is how the table reads;
// Date#getDay() counts from Sunday, hence the shift. Built from the date string
// the same way todayStr() produces it — local, never toISOString().
function dayTaskFor(dateStr, week) {
  if (!week || !Array.isArray(week.days)) return null;
  const weekday = new Date(`${dateStr}T00:00:00`).getDay();
  return week.days[(weekday + 6) % 7] || null;
}

function dayLabel(dateStr) {
  const [, m, d] = dateStr.split("-");
  return `${Number(m)}/${Number(d)} (${DAY_NAMES[new Date(`${dateStr}T00:00:00`).getDay()]})`;
}

// The topbar: D-day, and what to do today. The 오늘 체크 and 전체 계획 tabs this
// used to fill were removed on 2026-10-17 — the owner had been looking at them
// for four days and called them "쓸대없는 모니터". The plan itself stays in
// plan.json, because this one line is the part of it that was being read.
// The exam roadmap (2026-12-20, "내년에는 3급 2급 1급까지"): N3 2027-07 →
// N2 2027-12 → N1 2028-07, one level per sitting because JLPT runs twice a
// year and a sitting takes one level. data/levels.json holds the dates; a date
// or registration window not yet announced officially carries
// `confirmed: false` and is labelled 예정/예상 on screen, so an estimate is
// never shown as fact. Update the file (and flip `confirmed`) when the
// JLPT 한국 실시기관 publishes the real dates.
function nextExam(levels, today) {
  return levels.find((l) => l.examDate >= today) || null;
}

function registrationLine(level, today) {
  const reg = level && level.registration;
  if (!reg) return "";
  const range = `${Number(reg.start.slice(5, 7))}/${Number(reg.start.slice(8))}~${Number(reg.end.slice(5, 7))}/${Number(reg.end.slice(8))}`;
  const tag = reg.confirmed ? "" : " (작년 기준 예상 · 공식 공지 확인)";
  if (today < reg.start) return `${level.label} 접수 시작까지 D-${daysUntil(reg.start)} · ${range}${tag}`;
  if (today <= reg.end) return `${level.label} 접수 중 · 마감 D-${daysUntil(reg.end)} · ${range}${tag}`;
  return "";
}

function renderTopbar(plan, levels) {
  const today = todayStr();
  const ddayEl = document.getElementById("dday");
  const exam = nextExam(levels || [], today);
  if (exam) {
    const diff = daysUntil(exam.examDate);
    const when = `${exam.examDate.replace(/-/g, ".")}${exam.examConfirmed ? "" : " 예정"}`;
    ddayEl.textContent = diff > 0 ? `${exam.label} 시험까지 D-${diff} (${when})` : `오늘이 ${exam.label} 시험일입니다!`;
  } else {
    ddayEl.textContent = "예정된 시험이 없습니다";
  }
  const regEl = document.getElementById("exam-reg");
  regEl.textContent = registrationLine(exam, today);
  regEl.hidden = !regEl.textContent;

  const week = findWeek(today, plan.weeks);
  const taskEl = document.getElementById("today-task");
  const task = dayTaskFor(today, week);
  if (task) {
    taskEl.textContent = `${dayLabel(today)} · ${task}`;
  } else if (today < plan.startDate && plan.preStart) {
    taskEl.textContent = plan.preStart;
  } else {
    taskEl.textContent = "";
  }
  taskEl.hidden = !taskEl.textContent;
}

// ---------- Quiz tab ----------
// Replays per listening question. The exam plays each clip once; unlimited
// replays here turned 청해 into a transcription exercise you could grind at.
const MAX_REPLAYS = 1;
const quiz = {
  type: null, pool: [], index: 0, score: 0, allItems: [],
  replays: 0, slowReplays: 0, answered: false, wrongOnly: false, misses: [],
};

// Replays left at `speed` on the current question. The slow pass keeps its own
// budget because it tests a different thing — parsing a sentence you couldn't
// catch at speed is still listening, where a second pass at full speed is just
// another go at the same attempt.
//
// After answering both are unlimited. The cap exists to stop the question
// becoming a transcription exercise you can grind at; once the answer and the
// transcript are both on screen there is nothing left to grind, and replaying
// while reading the script is the most useful moment in the whole question.
function replaysLeft(speed) {
  if (quiz.answered) return Infinity;
  return MAX_REPLAYS - (speed === "slow" ? quiz.slowReplays : quiz.replays);
}

// Repaints both 다시 듣기 buttons for what's left on the current question.
function renderReplayButtons() {
  const normal = document.getElementById("quiz-replay");
  const slow = document.getElementById("quiz-replay-slow");
  const n = replaysLeft("normal");
  const sl = replaysLeft("slow");
  normal.disabled = n <= 0;
  slow.disabled = sl <= 0;
  normal.textContent = quiz.answered ? "🔊 다시 듣기" : `🔊 다시 듣기 (${n}회)`;
  slow.textContent = quiz.answered ? "🐢 천천히 듣기" : `🐢 천천히 (${sl}회)`;
}

function playCurrentScript(speed) {
  const item = quiz.pool[quiz.index];
  if (!item || !item.script || replaysLeft(speed) <= 0) return;
  if (!quiz.answered) {
    if (speed === "slow") quiz.slowReplays += 1;
    else quiz.replays += 1;
  }
  speak(item.script, speed === "slow" ? SLOW_SPEECH_RATE : SPEECH_RATE);
  renderReplayButtons();
}

// 문제 수 고르기 (2026-12-20, "쪽지 공부 과목을 고르면 몇개풀건지 고를수 있게해줘").
// Tapping a subject no longer starts it: the subject buttons give way to a row
// of counts, and the one highlighted is the count last chosen for that subject
// — or its default (roundSizeFor) the first time — so a learner who always
// does 20 taps the same place every day. A round is still capped at the file's
// entry count, and the review share is computed from whatever size is chosen.
const QUIZ_COUNT_OPTIONS = [5, 10, 15, 20, 30, 50];
const QUIZ_COUNT_KEY = `jlpt_quiz_count_${CURRENT_LEVEL}`;

function loadQuizCounts() {
  try {
    return JSON.parse(localStorage.getItem(QUIZ_COUNT_KEY)) || {};
  } catch {
    return {};
  }
}

function preferredCount(type) {
  const n = loadQuizCounts()[type];
  return QUIZ_COUNT_OPTIONS.includes(n) ? n : roundSizeFor(type);
}

function showCountPicker(type) {
  const preferred = preferredCount(type);
  document.getElementById("quiz-count-title").textContent = `${QUIZ_TYPE_LABELS[type]} — 몇 문제 풀까요?`;
  const box = document.getElementById("quiz-count-options");
  box.innerHTML = "";
  const options = QUIZ_COUNT_OPTIONS.includes(preferred) ? QUIZ_COUNT_OPTIONS : [...QUIZ_COUNT_OPTIONS, preferred].sort((a, b) => a - b);
  for (const n of options) {
    const btn = document.createElement("button");
    btn.className = "btn count-btn" + (n === preferred ? " preferred" : "");
    btn.dataset.count = n;
    btn.textContent = `${n}문제`;
    btn.addEventListener("click", () => {
      const counts = loadQuizCounts();
      counts[type] = n;
      try {
        localStorage.setItem(QUIZ_COUNT_KEY, JSON.stringify(counts));
      } catch {
        /* the choice just won't be remembered */
      }
      hideCountPicker();
      startQuiz(type, { size: n });
    });
    box.appendChild(btn);
  }
  document.getElementById("quiz-buttons").hidden = true;
  document.getElementById("quiz-count").hidden = false;
}

function hideCountPicker() {
  document.getElementById("quiz-count").hidden = true;
  document.getElementById("quiz-buttons").hidden = false;
}

// 그만두기 mid-round (same message). Answers already given stay recorded — each
// one went through recordAnswerOutcome as it was made — but an unfinished
// round earns no ✓ badge.
function quitQuiz() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  document.getElementById("quiz-play").hidden = true;
  document.getElementById("quiz-result").hidden = true;
  document.getElementById("quiz-start").hidden = false;
  renderQuizStartStatus();
  renderWrongNote();
}

function setupQuiz() {
  document.querySelectorAll(".quiz-type-btn").forEach((btn) =>
    btn.addEventListener("click", () => showCountPicker(btn.dataset.type))
  );
  document.getElementById("quiz-count-cancel").addEventListener("click", hideCountPicker);
  document.getElementById("quiz-quit").addEventListener("click", quitQuiz);
  document.getElementById("quiz-next").addEventListener("click", nextQuestion);
  document.getElementById("quiz-replay").addEventListener("click", () => playCurrentScript("normal"));
  document.getElementById("quiz-replay-slow").addEventListener("click", () => playCurrentScript("slow"));
  document.getElementById("quiz-retry").addEventListener("click", () => {
    document.getElementById("quiz-result").hidden = true;
    document.getElementById("quiz-start").hidden = false;
    renderQuizStartStatus();
    renderWrongNote();
  });
  renderQuizStartStatus();
}

// Above the default 1.0: real 청해 audio runs at natural conversational speed,
// and the default TTS rate is slower than that, so the quiz was easier than the
// exam. 1.15 is faster without blurring — the transcript is in the note either way.
const SPEECH_RATE = 1.15;
// The 천천히 듣기 pass, for a sentence that went by too fast to parse. Slow
// enough to separate the moras, not so slow the pitch accent falls apart.
const SLOW_SPEECH_RATE = 0.7;
// The answer read aloud after you pick one. Back at the plain default, not 청해's
// 1.15: that rate exists to match exam audio, and this isn't a listening test —
// it's "so how is this actually pronounced", where clarity is the whole job.
const ANSWER_SPEECH_RATE = 1.0;

function speak(text, rate = SPEECH_RATE) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "ja-JP";
  utter.rate = rate;
  window.speechSynthesis.speak(utter);
}

function loadQuizResults() {
  try {
    return JSON.parse(localStorage.getItem(QUIZ_RESULTS_KEY)) || {};
  } catch {
    return {};
  }
}

function saveQuizResults(data) {
  try {
    localStorage.setItem(QUIZ_RESULTS_KEY, JSON.stringify(data));
  } catch {
    /* localStorage unavailable — today's completion mark just won't persist */
  }
}

function recordQuizResult(type, score, total) {
  const today = todayStr();
  const data = loadQuizResults();
  data[today] = data[today] || {};
  data[today][type] = { score, total };
  saveQuizResults(data);
}


// Marks each quiz-type button with today's result (✓ + score), if it's been
// taken today. Resets naturally at midnight since it's keyed by todayStr().
function renderQuizStartStatus() {
  const todayResults = loadQuizResults()[todayStr()] || {};
  document.querySelectorAll(".quiz-type-btn").forEach((btn) => {
    const type = btn.dataset.type;
    const label = QUIZ_TYPE_LABELS[type];
    const result = todayResults[type];
    if (result) {
      btn.textContent = `✓ ${label} (${result.score}/${result.total})`;
      btn.classList.add("done-today");
    } else {
      btn.textContent = label;
      btn.classList.remove("done-today");
    }
  });
}

// ---------- 오늘의 오답 노트 ----------
// The 복습 노트 used to list everything the Leitner schedule called due, which
// after a few days was hundreds of items across every type (359 on the owner's
// phone, 2026-11-09) — a to-do list nobody could finish. It is now only what you
// got wrong **today**, and it empties itself at 00:00 Korean time ("복습에 당일
// 한국시간 00시에 리셋되는 오답노트만 남겨줘"). The schedule is untouched: it still
// steers what rounds draw and feeds the 오답 통계 below.
//
//   * Stored as { day, types: { <type>: [keys] } } under WRONG_TODAY_KEY. A list
//     whose `day` is not today's Korean date is simply not read — the reset is a
//     comparison, not a job that has to run.
//   * `kstDay` names the day in Asia/Seoul explicitly rather than trusting the
//     device clock, because "midnight" is the one thing the request pinned down.
//   * Written from recordAnswerOutcome, the single place every answer passes
//     (quizzes and exam alike): a miss adds the key, a right answer removes it, so
//     the note empties as you re-learn things and a 오답만 풀기 round shrinks it.
const WRONG_TODAY_KEY = `jlpt_wrong_today_${CURRENT_LEVEL}`;

// YYYY-MM-DD in Korean time. Assembled from formatToParts rather than relying on
// a locale's default shape.
function kstDay(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function loadWrongToday() {
  const day = kstDay();
  try {
    const raw = JSON.parse(localStorage.getItem(WRONG_TODAY_KEY));
    if (raw && raw.day === day && raw.types && typeof raw.types === "object") return raw;
  } catch {
    /* unreadable — start the day empty */
  }
  return { day, types: {} };
}

function saveWrongToday(data) {
  try {
    localStorage.setItem(WRONG_TODAY_KEY, JSON.stringify(data));
  } catch {
    /* localStorage unavailable — the note just won't persist */
  }
}

function noteWrongToday(type, itemKey, correct) {
  const data = loadWrongToday();
  const list = data.types[type] || [];
  const i = list.indexOf(itemKey);
  if (correct && i >= 0) list.splice(i, 1);
  else if (!correct && i < 0) list.push(itemKey);
  if (list.length) data.types[type] = list;
  else delete data.types[type];
  saveWrongToday(data);
}

const wrongEntriesFor = (type) => levelJson(type);

// One line per missed item. The word-shaped types reuse the post-answer recap's
// own first line rather than formatting it again, so the two can't drift; the
// lines explanationFor puts under it (부수, 같은 글자를 쓰는 단어) belong in a note
// and not in a list. The three sentence-shaped types need their own label — a
// 문법 note is a paragraph, and what identifies a 독해 entry in a list is its
// question, not the translation that heads its recap.
function reviewLine(type, item) {
  switch (type) {
    case "grammar":
      return `${answerSpeech(type, item)} — ${item.meaning}`;
    case "reading":
      return `${item.question} — ${item.answer}`;
    case "listening":
      return `${item.script} — ${item.meaning}`;
    default:
      return (explanationFor(type, item) || "").split("\n")[0];
  }
}

// Quiz labels without the "쪽지 공부" tail — derived rather than kept as a second
// table, which would be one more pair of things to hold in sync.
function shortTypeLabel(type) {
  return QUIZ_TYPE_LABELS[type].replace(" 쪽지 공부", "");
}

async function renderWrongNote() {
  const groupsEl = document.getElementById("wrong-groups");
  const emptyEl = document.getElementById("wrong-empty");
  const totalEl = document.getElementById("wrong-total");
  const store = loadReview();
  const todays = loadWrongToday();
  groupsEl.innerHTML = "";
  let total = 0;
  let pruned = false;
  let prunedToday = false;
  const stats = [];

  // Object.keys(QUIZ_TYPE_LABELS) rather than the store's own key order, so the
  // groups come out in the same order as the quiz buttons above them.
  for (const type of Object.keys(QUIZ_TYPE_LABELS)) {
    const schedule = store.types[type] || {};
    const wrongKeys = todays.types[type] || [];
    if (!Object.keys(schedule).length && !wrongKeys.length) continue;
    const entries = await wrongEntriesFor(type);
    const keyField = QUIZ_KEY_FIELD[type];
    const byKey = new Map(entries.map((e) => [e[keyField], e]));

    // A key whose entry has since left the data file can never come up again, so
    // it would sit in the schedule forever and make the counts disagree with the
    // list. Dropped here, where the file is already loaded.
    for (const k of Object.keys(schedule)) {
      if (!byKey.has(k)) {
        delete schedule[k];
        pruned = true;
      }
    }
    const keys = Object.keys(schedule);
    if (keys.length) {
      stats.push({
        type,
        n: keys.reduce((a, k) => a + (schedule[k].n || 0), 0),
        miss: keys.reduce((a, k) => a + (schedule[k].miss || 0), 0),
        missed: keys
          .filter((k) => (schedule[k].miss || 0) >= 2)
          .map((k) => ({ key: k, item: byKey.get(k), ...schedule[k] })),
      });
    }

    const live = wrongKeys.filter((k) => byKey.has(k));
    if (live.length !== wrongKeys.length) {
      if (live.length) todays.types[type] = live;
      else delete todays.types[type];
      prunedToday = true;
    }
    if (!live.length) continue;
    total += live.length;

    const group = document.createElement("div");
    group.className = "wrong-group";

    // The drill button stays outside the collapsible part: it is the reason the
    // note exists, and burying the one action behind a tap to expand would undo
    // the point of it. Only the list collapses.
    const head = document.createElement("div");
    head.className = "wrong-head";
    const name = document.createElement("span");
    name.className = "wrong-name";
    name.textContent = `${shortTypeLabel(type)} ${live.length}개`;
    const drill = document.createElement("button");
    drill.className = "btn wrong-drill";
    drill.dataset.type = type;
    drill.textContent = `오답만 풀기 (${Math.min(live.length, roundSizeFor(type))}문제)`;
    drill.addEventListener("click", () => startQuiz(type, { focusKeys: live.slice() }));
    head.append(name, drill);
    group.append(head);

    const detail = document.createElement("details");
    detail.className = "wrong-detail";
    const summary = document.createElement("summary");
    summary.textContent = "목록 보기";
    detail.append(summary);
    const list = document.createElement("ul");
    list.className = "wrong-list";
    list.lang = "ja";
    for (const k of live) {
      const li = document.createElement("li");
      li.textContent = reviewLine(type, byKey.get(k));
      list.append(li);
    }
    detail.append(list);
    group.append(detail);
    groupsEl.append(group);
  }

  if (pruned) saveReview(store);
  if (prunedToday) saveWrongToday(todays);
  totalEl.textContent = total ? `(${total})` : "";
  emptyEl.hidden = groupsEl.children.length > 0;
  renderWrongStats(stats);
}

// 오답 통계: per type, how many answers and how many misses; then every item
// missed twice or more, worst first, with a drill per type. Counting started on
// 2026-11-06 — entries scheduled before then carry no counts and simply do not
// appear until they are answered again.
const STATS_REPEAT = 2;
const STATS_LIST_MAX = 30;
function renderWrongStats(stats) {
  const box = document.getElementById("wrong-stats");
  const body = document.getElementById("wrong-stats-body");
  body.innerHTML = "";
  const counted = stats.filter((s) => s.n > 0);
  box.hidden = !counted.length;
  if (!counted.length) return;

  const table = document.createElement("ul");
  table.className = "stats-types";
  for (const s of counted) {
    const li = document.createElement("li");
    const rate = Math.round(((s.n - s.miss) / s.n) * 100);
    li.textContent = `${shortTypeLabel(s.type)} — 푼 횟수 ${s.n} · 틀림 ${s.miss} · 정답률 ${rate}%`;
    table.append(li);
  }
  body.append(table);

  const all = counted
    .flatMap((s) => s.missed.map((m) => ({ ...m, type: s.type })))
    .sort((a, b) => b.miss - a.miss || b.miss / b.n - a.miss / a.n);
  const head = document.createElement("p");
  head.className = "stats-head";
  head.textContent = all.length
    ? `${STATS_REPEAT}번 이상 틀린 문제 ${all.length}개`
    : `아직 ${STATS_REPEAT}번 이상 틀린 문제는 없습니다.`;
  body.append(head);
  if (!all.length) return;

  const list = document.createElement("ul");
  list.className = "stats-list";
  list.lang = "ja";
  for (const m of all.slice(0, STATS_LIST_MAX)) {
    const li = document.createElement("li");
    li.textContent = `[${shortTypeLabel(m.type)}] ${reviewLine(m.type, m.item)} — ${m.miss}/${m.n}번 틀림`;
    list.append(li);
  }
  body.append(list);

  const drills = document.createElement("div");
  drills.className = "stats-drills";
  for (const s of counted.filter((x) => x.missed.length)) {
    const btn = document.createElement("button");
    btn.className = "btn stats-drill";
    btn.dataset.type = s.type;
    const keys = s.missed.sort((a, b) => b.miss - a.miss).map((m) => m.key);
    btn.textContent = `${shortTypeLabel(s.type)} 자주 틀린 ${Math.min(keys.length, roundSizeFor(s.type))}문제 풀기`;
    btn.addEventListener("click", () => startQuiz(s.type, { focusKeys: keys.slice(0, roundSizeFor(s.type)) }));
    drills.append(btn);
  }
  body.append(drills);
}

// Deduped by value, not just filtered against the answer. Entries can legitimately
// share one: お/を are both 오, and 탁음 brought じ/ぢ (지) and ず/づ (즈) with it,
// since those really are homophones in modern Japanese. Without the dedupe a kana
// round could render 지 as two separate choices.
function pickDistractors(items, correctValue, field) {
  const seen = new Set([correctValue]);
  return shuffle(items)
    .filter((v) => !seen.has(v[field]) && seen.add(v[field]))
    .slice(0, 3)
    .map((v) => v[field]);
}

// Near-miss katakana spellings, for the 외래어 quiz. The whole skill being
// tested is spelling, so the wrong choices have to be the traps learners
// actually fall into: a dropped or added 장음 ー (パートタイム/パトタイム),
// the visually confusable pairs ソ/ン and シ/ツ, and 촉음 ッ vs full-size ツ.
// Generating them keeps loanword.json a plain word list with nothing authored.
// Shapes that look alike (ソ/ン, シ/ツ), size (ツ/ッ), and voicing — a missing
// or stray 탁점 is one of the commonest spelling slips.
const KATAKANA_SWAPS = [
  "ソン", "シツ", "ツッ", "クケ",
  "カガ", "キギ", "クグ", "ケゲ", "コゴ", "サザ", "シジ", "スズ", "セゼ", "ソゾ",
  "タダ", "チヂ", "ツヅ", "テデ", "トド", "ハバ", "ヒビ", "フブ", "ヘベ", "ホボ",
];

function katakanaVariants(word) {
  const chars = [...word];
  const last = chars.length - 1;
  const variants = new Set();
  chars.forEach((c, i) => {
    if (c === "ー") {
      variants.add(chars.filter((_, j) => j !== i).join("")); // dropped 장음
    } else if (i !== last && chars[i + 1] !== "ー") {
      // Added 장음 — but never past the final mora: nobody writes バスー, and a
      // choice that obviously broken is eliminated without reading it.
      const lengthened = [...chars];
      lengthened.splice(i + 1, 0, "ー");
      variants.add(lengthened.join(""));
    }
    for (const pair of KATAKANA_SWAPS) {
      const swap = c === pair[0] ? pair[1] : c === pair[1] ? pair[0] : null;
      if (!swap) continue;
      const swapped = [...chars];
      swapped[i] = swap;
      variants.add(swapped.join(""));
    }
  });
  variants.delete(word);
  return [...variants];
}

// Three wrong spellings for `item`, topped up from other entries' words on the
// rare short word that yields fewer than three variants of its own.
function pickSpellingDistractors(items, item) {
  const picked = shuffle(katakanaVariants(item.word)).slice(0, 3);
  if (picked.length < 3) {
    const seen = new Set([item.word, ...picked]);
    for (const other of shuffle(items)) {
      if (picked.length === 3) break;
      if (!seen.has(other.word)) {
        picked.push(other.word);
        seen.add(other.word);
      }
    }
  }
  return picked;
}

// Trailing hiragana of a word: 売れる -> "れる", 重い -> "い", 会場 -> "".
function okuriganaTail(word) {
  const match = word.match(/[぀-ゟ]+$/);
  return match ? match[0] : "";
}

// Distractor readings for the kanji quiz. Picking them at random made the
// answer guessable without reading the kanji at all — 売れる against
// れんしゅう/げんき/いちど is decided by the trailing れる alone. This prefers
// readings that survive that shortcut: same okurigana tail first, then a
// similar mora count, then the same opening mora. Shuffling before the sort
// keeps equally-good candidates from always landing in the same order.
function pickReadingDistractors(items, item) {
  const answer = item.reading;
  const tail = okuriganaTail(item.word);
  const score = (reading) => {
    let s = 0;
    if (tail) s += reading.endsWith(tail) ? 4 : -2;
    s += Math.max(0, 3 - Math.abs(reading.length - answer.length));
    if (reading[0] === answer[0]) s += 1;
    return s;
  };
  // Dedupe by reading: preferring similar readings makes homophones likely to
  // be picked together, which would show the same choice twice.
  const seen = new Set([answer]);
  return shuffle(items)
    .filter((v) => !seen.has(v.reading) && seen.add(v.reading))
    .sort((a, b) => score(b.reading) - score(a.reading))
    .slice(0, 3)
    .map((v) => v.reading);
}

// Wrong readings shaped like the real 漢字読み ones: the answer with ONE mora
// changed in the way N4 actually tests — a long vowel added or dropped
// (せかい/せいかい, けんきゅう/けんきゅ), a 탁점 flipped (じてんしゃ/じでんしゃ),
// a small っ added or dropped, or a 요음 swapped (しゃ/ちゃ, しゅ/しょ). Picking
// other words' readings instead lets the answer be found by elimination; a
// near-miss can only be ruled out by knowing how the word is pronounced.
// Only the part the kanji spells is touched — the okurigana and a leading お
// are printed in the question, so changing them would be eliminated unread.
const DAKUTEN_SETS = [
  "かが", "きぎ", "くぐ", "けげ", "こご", "さざ", "しじ", "すず", "せぜ", "そぞ",
  "ただ", "てで", "とど", "はばぱ", "ひびぴ", "ふぶぷ", "へべぺ", "ほぼぽ",
];
const LONG_AFTER = { う: "おこそとのほもよろごぞどぼぽょくすつぬふむゆるぐずぶぷゅ", い: "えけせてねへめれげぜでべぺ" };
const YOON_SWAPS = [["しゃ", "ちゃ"], ["しゅ", "ちゅ"], ["しょ", "ちょ"], ["じゃ", "ちゃ"], ["ゅう", "ょう"], ["ゅ", "ょ"]];

// Which characters of the reading each kanji run spells. 昼ご飯 → ひる|ご|はん:
// the ご is printed in the question, so only ひる and はん may change.
function kanjiSpans(word, reading) {
  const parts = word.match(/[\u4E00-\u9FFF]+|[^\u4E00-\u9FFF]+/g) || [];
  const re = new RegExp(
    "^" + parts.map((p) => (/[\u4E00-\u9FFF]/.test(p) ? "(.+?)" : `(${p})`)).join("") + "$",
    "d"
  );
  const m = re.exec(reading);
  if (!m) return [[0, reading.length]];
  return parts.map((p, i) => (/[\u4E00-\u9FFF]/.test(p) ? m.indices[i + 1] : null)).filter(Boolean);
}

function readingVariants(word, reading) {
  const out = { long: [], daku: [], sokuon: [], yoon: [] };
  const at = (i, del, ins) => reading.slice(0, i) + ins + reading.slice(i + del);
  for (const [lo, hi] of kanjiSpans(word, reading)) {
    for (let i = lo; i < hi; i++) {
      const c = reading[i];
      const next = reading[i + 1];
      const set = DAKUTEN_SETS.find((g) => g.includes(c));
      if (set) for (const alt of set) if (alt !== c) out.daku.push(at(i, 1, alt));
      for (const [v, prev] of Object.entries(LONG_AFTER)) {
        if (c === v && i > lo && prev.includes(reading[i - 1])) out.long.push(at(i, 1, ""));
        // Only where a long vowel could really stand: not before ん/っ, which
        // gives shapes like ていんいん that nobody would pick.
        // Nor right before printed okurigana — しろうい reads as broken, not as
        // a plausible misspelling.
        const beforeKana = i + 1 === hi && hi < reading.length;
        if (prev.includes(c) && next !== v && !/[んっ]/.test(next || "") && !beforeKana) out.long.push(at(i + 1, 0, v));
      }
      if (c === "っ") out.sokuon.push(at(i, 1, ""));
      else if (i > lo && /[かきくけこさしすせそたちつてとぱぴぷぺぽ]/.test(c) && !/[っんー]/.test(reading[i - 1]))
        out.sokuon.push(at(i, 0, "っ"));
    }
    const span = reading.slice(lo, hi);
    for (const [a, b] of YOON_SWAPS) {
      for (const [from, to] of [[a, b], [b, a]]) {
        const j = span.indexOf(from);
        if (j >= 0) out.yoon.push(reading.slice(0, lo + j) + to + reading.slice(lo + j + from.length));
      }
    }
  }
  // One from each kind before a second from any, so the three wrong choices
  // test three different things rather than three 탁점 flips.
  const seen = new Set([reading]);
  const kinds = shuffle(Object.keys(out)).map((k) => shuffle(out[k]));
  const picked = [];
  for (let round = 0; picked.length < 3 && kinds.some((k) => k.length); round++) {
    for (const k of kinds) {
      while (k.length) {
        const v = k.shift();
        if (seen.has(v) || v.startsWith("っ") || /っ$|んっ|っっ/.test(v)) continue;
        seen.add(v);
        picked.push(v);
        break;
      }
      if (picked.length === 3) break;
    }
  }
  return picked;
}

// Near-misses first, then other words' readings (shape-matched) to fill a
// short word like 目 that has fewer than three variants.
function kanjiReadingChoices(items, item) {
  const near = readingVariants(item.word, item.reading);
  if (near.length >= 3) return near.slice(0, 3);
  const fill = pickReadingDistractors(items, item).filter((r) => !near.includes(r));
  return [...near, ...fill].slice(0, 3);
}

// The sentence with its one target word underlined (.quiz-target), the shape
// of every 문자·어휘 question on the real paper. `shown` is what the underline
// carries: the kanji for 漢字読み, the reading for 表記, （　） for 文脈規定.
function renderTargetSentence(el, sentence, target, shown) {
  const i = sentence.indexOf(target);
  el.textContent = "";
  const span = document.createElement("span");
  span.className = "quiz-target";
  if (target === "（　）") span.classList.add("blank");
  span.textContent = shown;
  el.append(sentence.slice(0, i), span, sentence.slice(i + target.length));
}

// { version: 1, types: { <quizType>: { <itemKey>: { box, due } } } }
//
// Replaces the wrong/not-wrong set this app ran on until 2026-10-16. That set
// had one defect that no amount of tuning could reach: **a single correct answer
// retired a word permanently.** In a 4-choice quiz a pure guess is right a
// quarter of the time, so an item you do not know leaves the queue after four
// encounters on average — measured over the shipped code, 60 simulated days of
// guessing retired 29 kanji that way. That is what "반복해서 봐도 잘 안 외워진다"
// feels like from the inside: the app kept declaring victory on your behalf.
function loadReview() {
  let store = null;
  try {
    store = JSON.parse(localStorage.getItem(REVIEW_KEY));
  } catch {
    store = null;
  }
  if (!store || store.version !== 1 || !store.types) store = { version: 1, types: {} };

  // One-time merge of the pre-2026-10-16 queue. Everything it held was by
  // definition not yet learned, so it all starts in box 0, due today.
  // WRONG_ITEMS_KEY is left where it is rather than deleted — it costs nothing
  // and is the only copy of that history.
  //
  // The guard is `store.migrated`, NOT "does a schedule exist yet": an empty
  // schedule gets written the first time any screen reads one, which on a phone
  // can easily happen before the legacy key is ever looked at. Keying off
  // existence meant a real queue could be skipped and silently lost.
  if (!store.migrated) {
    let legacy = {};
    try {
      legacy = JSON.parse(localStorage.getItem(WRONG_ITEMS_KEY)) || {};
    } catch {
      legacy = {};
    }
    const today = todayStr();
    for (const [type, keys] of Object.entries(legacy)) {
      if (!Array.isArray(keys)) continue;
      const forType = (store.types[type] = store.types[type] || {});
      // never knock a real schedule entry back to box 0
      for (const k of keys) if (!forType[k]) forType[k] = { box: 0, due: today };
    }
    store.migrated = true;
    saveReview(store);
  }
  return store;
}

function saveReview(data) {
  try {
    localStorage.setItem(REVIEW_KEY, JSON.stringify(data));
  } catch {
    /* localStorage unavailable — the schedule just won't persist */
  }
}

// Moves an item through the boxes. Right: up one, and the next sighting is
// REVIEW_INTERVALS[box] days out. Wrong: straight back to box 0, due today.
// A first correct answer lands in box 1 (tomorrow) rather than retiring the
// item — which is the whole change.
function recordAnswerOutcome(type, itemKey, correct) {
  if (!itemKey) return;
  const store = loadReview();
  const forType = (store.types[type] = store.types[type] || {});
  const prev = forType[itemKey];
  const box = correct ? Math.min((prev ? prev.box : 0) + 1, MASTERED_BOX) : 0;
  // n/miss/lastMiss feed the 오답 통계 (2026-11-06, "반복해서 틀리는 문제가 뭔지
  // 확인해서 공부하겠음"). The box alone cannot say it: a miss resets it to 0,
  // so a word missed five times looks the same as one missed once.
  const entry = { box, due: addDays(todayStr(), REVIEW_INTERVALS[box]) };
  entry.n = ((prev && prev.n) || 0) + 1;
  entry.miss = ((prev && prev.miss) || 0) + (correct ? 0 : 1);
  if (!correct) entry.lastMiss = todayStr();
  else if (prev && prev.lastMiss) entry.lastMiss = prev.lastMiss;
  forType[itemKey] = entry;
  saveReview(store);
  noteWrongToday(type, itemKey, correct);
}

// The keys of `schedule` that are due today or overdue, most overdue first and
// then lowest box — the words you keep missing come before the ones merely
// scheduled for today.
function dueKeys(schedule, today = todayStr()) {
  // Shuffled BEFORE the sort, which Array#sort then preserves because it is
  // stable: priority still decides across different (due, box) pairs, and ties
  // come out in a fresh order every call.
  //
  // Without the shuffle this returned Object.keys order, and after the migration
  // every item was (box 0, due today) — one single tie covering the whole queue.
  // The round's two review slots therefore served the same two words every day,
  // for ever, which is exactly what "매일같은게 보임" was (2026-10-17). The bug
  // was mine, from the day before.
  return shuffle(Object.keys(schedule).filter((k) => schedule[k].due <= today))
    .sort((a, b) => {
      const x = schedule[a];
      const y = schedule[b];
      return x.due === y.due ? x.box - y.box : x.due < y.due ? -1 : 1;
    });
}

// Fills a round: whatever the schedule says is due, up to REVIEW_SHARE of it,
// then material you have never been asked. The cap is the old lesson and still
// holds — the first version took `size` review items, so once the queue held a
// round's worth every round was 100% review and a word added today could not
// come up until every earlier mistake cleared.
//
// What the schedule adds is the other half of that: an item that is scheduled
// but **not due yet** is deliberately skipped. Pulling it early is exactly what
// spacing exists to avoid, and before this the app had no way to express
// "ask me about this one on Thursday".
function buildQuizPool(items, keyField, size, schedule = {}) {
  if (!keyField) return shuffle(items).slice(0, size);
  const today = todayStr();
  const due = [];
  const notDue = [];
  const unseen = [];
  for (const v of items) {
    const entry = schedule[v[keyField]];
    if (!entry) unseen.push(v);
    else if (entry.due <= today) due.push(v);
    else notDue.push({ v, due: entry.due });
  }
  const order = dueKeys(schedule, today);
  const rank = new Map(order.map((k, i) => [k, i]));
  due.sort((a, b) => rank.get(a[keyField]) - rank.get(b[keyField]));
  notDue.sort((a, b) => (a.due < b.due ? -1 : 1));

  // floor, not round: at a round of 5 rounding would hand review 3 of the 5
  // slots, which is more than half — the exact thing REVIEW_SHARE is here to
  // bound. Even round sizes come out the same either way.
  const reviewCap = Math.max(1, Math.floor(size * REVIEW_SHARE));
  const pool = due.slice(0, reviewCap);
  for (const v of shuffle(unseen)) {
    if (pool.length >= size) break;
    pool.push(v);
  }
  // Only once the file cannot fill the round: overflow review, then items whose
  // day has not come. A short round would be worse than either.
  for (const v of due.slice(reviewCap)) {
    if (pool.length >= size) break;
    pool.push(v);
  }
  for (const x of notDue) {
    if (pool.length >= size) break;
    pool.push(x.v);
  }
  return shuffle(pool);
}

// ---------- 암기 카드 ----------
// Asked for on 2026-12-20 ("암기 앱으로 진화 시키자"): N3 is ~3,700 words and
// N1 ~10,000, too many to meet only as quiz questions. A card shows the word,
// you try to recall its reading and meaning, flip, and say whether you knew it.
//
// Its OWN record (CARDS_KEY), not the quiz schedule. A self-graded "알았다" is
// the least trustworthy signal in the app — the reason 쓰기 연습 keeps no
// record at all — so it must not move the boxes the quizzes check honestly.
// The two still meet in the right place: a word drilled here comes up in the
// quiz on the quiz's own schedule, which is where a soft "알았다" gets tested.
//
// Same intervals as the quiz (REVIEW_INTERVALS). New cards are rationed per day
// (CARDS_NEW_PER_DAY) the way any spaced-repetition deck has to be: without a
// cap, a big first session turns into a review pile nobody can clear a week
// later — what the old 복습 노트 became at 359 items.
const CARDS_KEY = `jlpt_cards_${CURRENT_LEVEL}`;
const CARDS_NEW_PER_DAY = 10;
const CARD_SOURCES = ["kanji", "vocab"];

function loadCards() {
  let store = null;
  try {
    store = JSON.parse(localStorage.getItem(CARDS_KEY));
  } catch {
    store = null;
  }
  if (!store || store.version !== 1 || !store.cards) store = { version: 1, cards: {} };
  if (!store.newToday || store.newToday.day !== todayStr()) store.newToday = { day: todayStr(), count: 0 };
  return store;
}

function saveCards(store) {
  try {
    localStorage.setItem(CARDS_KEY, JSON.stringify(store));
  } catch {
    /* localStorage unavailable — cards just won't be remembered */
  }
}

// One card per word across kanji.json and vocab.json; a word in both keeps the
// kanji.json entry (its example has the word in kanji, which is what a card
// should show).
async function buildCardDeck() {
  const files = await Promise.all(CARD_SOURCES.map((t) => levelJson(t)));
  const deck = new Map();
  files.forEach((items, i) => {
    for (const e of items) {
      if (!e.word || deck.has(e.word)) continue;
      const example =
        CARD_SOURCES[i] === "kanji"
          ? { ja: e.sentence, ko: e.sentenceKo }
          : { ja: e.blank ? e.blank.replace("（　）", e.blankAnswer) : "", ko: e.blankKo };
      deck.set(e.word, { word: e.word, reading: e.reading, meaning: e.meaning, example });
    }
  });
  return [...deck.values()];
}

// Today's queue: every due card (most overdue first, lowest box breaking ties,
// shuffled within a tie — the dueKeys lesson), then new cards up to what is
// left of today's ration.
function buildCardQueue(deck, store) {
  const byWord = new Map(deck.map((c) => [c.word, c]));
  const due = dueKeys(store.cards).filter((w) => byWord.has(w)).map((w) => byWord.get(w));
  const room = Math.max(0, CARDS_NEW_PER_DAY - store.newToday.count);
  const fresh = shuffle(deck.filter((c) => !store.cards[c.word])).slice(0, room);
  return { due, fresh };
}

async function renderCardStatus() {
  const el = document.getElementById("cards-status");
  const btn = document.getElementById("cards-start");
  const deck = await buildCardDeck();
  const store = loadCards();
  const { due, fresh } = buildCardQueue(deck, store);
  const known = Object.values(store.cards).filter((c) => c.box >= MASTERED_BOX).length;
  const seen = Object.keys(store.cards).length;
  if (!due.length && !fresh.length) {
    el.textContent = `오늘 카드를 다 봤습니다. 내일 다시 오세요. (본 카드 ${seen} / ${deck.length})`;
    btn.hidden = true;
  } else {
    el.textContent = `오늘 복습 ${due.length}장 · 새 카드 ${fresh.length}장 · 지금까지 ${seen}/${deck.length}장${known ? ` (외움 ${known})` : ""}`;
    btn.hidden = false;
  }
}

const cards = { queue: [], current: null, flipped: false, missed: new Set(), good: 0, again: 0 };

async function startCards() {
  const deck = await buildCardDeck();
  const store = loadCards();
  const { due, fresh } = buildCardQueue(deck, store);
  cards.queue = [...due, ...fresh];
  cards.fresh = new Set(fresh.map((c) => c.word));
  cards.missed = new Set();
  cards.good = 0;
  cards.again = 0;
  if (!cards.queue.length) return renderCardStatus();
  document.getElementById("cards-home").hidden = true;
  document.getElementById("card-play").hidden = false;
  document.getElementById("card-done").hidden = true;
  showCard();
}

function showCard() {
  const c = (cards.current = cards.queue[0]);
  cards.flipped = false;
  document.getElementById("card-face").hidden = false;
  document.getElementById("card-progress").textContent = `남은 카드 ${cards.queue.length}장${cards.fresh.has(c.word) && !cards.missed.has(c.word) ? " · 새 카드" : ""}`;
  document.getElementById("card-word").textContent = c.word;
  document.getElementById("card-tap").hidden = false;
  document.getElementById("card-back").hidden = true;
  document.getElementById("card-grade").hidden = true;
  document.getElementById("card-reading").hidden = true;
  document.getElementById("card-meaning").hidden = true;
  document.getElementById("card-hints").hidden = false;
  document.getElementById("card-hint-reading").disabled = false;
  document.getElementById("card-hint-meaning").disabled = false;
  document.getElementById("card-hint-reading").hidden = !(c.reading && c.reading !== c.word);
  document.getElementById("card-say").hidden = !("speechSynthesis" in window);
}

function flipCard() {
  if (cards.flipped || !cards.current) return;
  const c = cards.current;
  cards.flipped = true;
  // kana-only words would just repeat the front
  const reading = document.getElementById("card-reading");
  reading.textContent = c.reading && c.reading !== c.word ? c.reading : "";
  reading.hidden = !reading.textContent;
  document.getElementById("card-meaning").textContent = c.meaning || "";
  document.getElementById("card-meaning").hidden = !c.meaning;
  document.getElementById("card-example").textContent = c.example.ja || "";
  document.getElementById("card-example-ko").textContent = c.example.ko || "";
  document.getElementById("card-tap").hidden = true;
  document.getElementById("card-back").hidden = false;
  document.getElementById("card-hints").hidden = true;
  document.getElementById("card-grade").hidden = false;
}

// 알았다: one box up — except a card missed earlier this session, which only
// earns tomorrow (box 1): getting it right two minutes after seeing the answer
// is not recall. 몰랐다: box 0, and the card goes to the back of today's queue
// until it is known.
function gradeCard(knew) {
  const c = cards.current;
  if (!c || !cards.flipped) return;
  const store = loadCards();
  const prev = store.cards[c.word];
  if (!prev) store.newToday.count += 1;
  const box = knew ? (cards.missed.has(c.word) ? 1 : Math.min((prev ? prev.box : 0) + 1, MASTERED_BOX)) : 0;
  store.cards[c.word] = {
    box,
    due: addDays(todayStr(), REVIEW_INTERVALS[box]),
    n: ((prev && prev.n) || 0) + 1,
    miss: ((prev && prev.miss) || 0) + (knew ? 0 : 1),
  };
  saveCards(store);
  cards.queue.shift();
  if (knew) cards.good += 1;
  else {
    cards.again += 1;
    cards.missed.add(c.word);
    cards.queue.push(c);
  }
  if (cards.queue.length) showCard();
  else finishCards();
}

function finishCards() {
  cards.current = null;
  document.getElementById("card-face").hidden = true;
  document.getElementById("card-grade").hidden = true;
  document.getElementById("card-hints").hidden = true;
  document.getElementById("card-progress").textContent = "";
  document.getElementById("card-summary").textContent = `오늘 카드 끝! 알았다 ${cards.good} · 몰랐다 ${cards.again}`;
  document.getElementById("card-done").hidden = false;
  document.getElementById("card-quit").textContent = "목록으로";
}

function quitCards() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  cards.current = null;
  document.getElementById("card-play").hidden = true;
  document.getElementById("card-quit").textContent = "그만두기";
  document.getElementById("cards-home").hidden = false;
  renderCardStatus();
}

function setupCards() {
  document.getElementById("cards-start").addEventListener("click", startCards);
  const face = document.getElementById("card-face");
  face.addEventListener("click", (e) => {
    if (!e.target.closest("button")) flipCard();
  });
  face.addEventListener("keydown", (e) => {
    // Enter/Space on a hint button inside the face activates that button; it
    // must not also turn the card over.
    if (e.target.closest("button")) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      flipCard();
    }
  });
  document.getElementById("card-hint-reading").addEventListener("click", () => {
    document.getElementById("card-reading").textContent = cards.current.reading;
    document.getElementById("card-reading").hidden = false;
    document.getElementById("card-hint-reading").disabled = true;
  });
  document.getElementById("card-hint-meaning").addEventListener("click", () => {
    document.getElementById("card-meaning").textContent = cards.current.meaning;
    document.getElementById("card-meaning").hidden = false;
    document.getElementById("card-hint-meaning").disabled = true;
  });
  document.getElementById("card-good").addEventListener("click", () => gradeCard(true));
  document.getElementById("card-again").addEventListener("click", () => gradeCard(false));
  document.getElementById("card-say").addEventListener("click", () => {
    if (cards.current) speak(cards.current.reading || cards.current.word, ANSWER_SPEECH_RATE);
  });
  document.getElementById("card-quit").addEventListener("click", quitCards);
}

// Which quiz types get the "같은 글자를 쓰는 다른 단어" line, and which files the
// related words are drawn from. Crossing kanji.json with vocab.json is what makes
// it worth having: measured over the current data it lifts the share of questions
// that can show anything from 54% to 59% for 한자, and 23% to 39% for 단어.
const XREF_TYPES = ["kanji", "vocab"];
// Types that want the tap glossary but not the xref note itself.
const GLOSS_TYPES = ["reading", "grammar"];
const XREF_SOURCES = ["kanji", "vocab"];
let _xrefIndex = null; // char -> [{ word, reading, meaning }], built once per page load
let _wordIndex = null; // word -> { word, reading, meaning }, from the same files
let _gloss = null; // run -> { reading -> Korean }, the authored tap glossary
let _patterns = null; // grammar chunk -> Korean, the kana half of the glossary
let _patternKeys = null; // the same chunks, longest first
let _patternBlocked = null; // strings no chunk may start inside
let _radicalIndex = null; // char -> { rad, name, sense, siblings[] }

const CJK = /[\u4E00-\u9FFF]/gu;

async function buildXrefIndex() {
  if (_xrefIndex) return _xrefIndex;
  const files = await Promise.all(
    XREF_SOURCES.map((t) => levelJson(t))
  );
  const index = new Map();
  const words = new Map();
  const seen = new Set();
  for (const item of files.flat()) {
    if (seen.has(item.word)) continue; // a word in both files is one entry here
    seen.add(item.word);
    words.set(item.word, item);
    for (const c of new Set(item.word.match(CJK) || [])) {
      if (!index.has(c)) index.set(c, []);
      index.get(c).push({ word: item.word, reading: item.reading, meaning: item.meaning });
    }
  }
  _xrefIndex = index;
  _wordIndex = words;
  return index;
}

async function buildGloss() {
  if (_gloss) return _gloss;
  _gloss = await levelJson("gloss");
  return _gloss;
}

// data/<level>/pattern.json is the kana half of the same tap glossary. gloss.json
// answers "what does this kanji word mean"; this answers "what is this ending
// doing" — ました, ています, なければなりません. Asked for on 2026-10-18 from a
// screenshot of Chrome's text-selection toolbar: the owner had long-pressed
// ました, because only kanji runs were tappable, and the browser offered to
// search the web for it.
async function buildPatterns() {
  if (_patterns) return _patterns;
  const file = await levelJson("pattern");
  _patterns = file.chunks;
  // Longest match wins, so a longer form must be tried first: ませんでした is one
  // chunk, not ません followed by でした.
  _patternKeys = Object.keys(file.chunks).sort((a, b) => b.length - a.length);
  _patternBlocked = file.blocked;
  return _patterns;
}

// The Korean meaning of a tapped kanji run.
//
// **Keyed by run AND reading**, because the reading is what settles which word
// you are looking at: 行（い） is 가다 and 行（おこな） is 행하다, 分（ぷん） is
// 분 and 分（わ） is 알다. 20 of the runs in the data carry two or three
// readings like that, so a run-only key would have printed a wrong meaning on
// every one of them — the same trap the per-passage furigana exists to avoid.
//
// gloss.json is authored for exactly the runs the two files cannot supply; the
// word index covers the rest (会社, 来週, 毎朝…), so neither is duplicated.
// Falls back to null, and the reading alone still shows, if a new passage adds
// a run nobody has glossed yet.
function glossFor(word, reading) {
  const byReading = _gloss && _gloss[word];
  if (byReading && byReading[reading]) return byReading[reading];
  const hit = _wordIndex && _wordIndex.get(word);
  return hit ? hit.meaning : null;
}

// data/<level>/radical.json is a hand-verified table, not a derived one. The IDS
// decomposition that powers the cross-reference above cannot give the semantic
// radical: it recurses into nested parts, so it files 知 under 口 (really 矢), 社
// under 土 (really 礻) and 館 under 宀 (really 食). Those would teach the wrong
// thing, so the file only carries groups checked by hand — narrow on purpose.
async function buildRadicalIndex() {
  if (_radicalIndex) return _radicalIndex;
  const groups = await levelJson("radical");
  const index = new Map();
  for (const [rad, g] of Object.entries(groups)) {
    for (const c of g.chars) {
      index.set(c, { rad, name: g.name, sense: g.sense, base: g.base, siblings: g.chars.filter((x) => x !== c) });
    }
  }
  _radicalIndex = index;
  return index;
}

// Lines like "氵(삼수변·물): 池 泳 海 港" — the category the character belongs to,
// which is the half of a 形声字 that carries meaning. Deduped by radical, so 洗濯
// yields one line rather than the same one twice.
function radicalLines(word) {
  if (!_radicalIndex) return [];
  const lines = [];
  const seen = new Set();
  for (const c of new Set(word.match(CJK) || [])) {
    const g = _radicalIndex.get(c);
    if (!g || seen.has(g.rad) || !g.siblings.length) continue;
    seen.add(g.rad);
    lines.push(`${g.rad}(${g.name}, ${g.sense}): ${g.siblings.slice(0, 5).join(" ")}`);
    if (lines.length === 2) break;
  }
  return lines;
}

// "会社(かいしゃ, 회사)" — the reading is in there because the owner is still
// learning to read these: a bare 会社(회사) is no use if you can't read 会社. A
// kana-only vocab entry has reading === word, so it shows the word alone rather
// than repeating itself.
function labelFor(entry) {
  const reading = entry.reading && entry.reading !== entry.word ? `${entry.reading}, ` : "";
  return `${entry.word}(${reading}${entry.meaning})`;
}

// Lines like "社: 会社(かいしゃ, 회사)" — the meaning of a character isn't stored
// anywhere, and inventing one would be authoring a dictionary; showing the words it
// already appears in teaches the same sense by triangulation, from data that's
// there. Capped so the note stays a note: 3 characters, 1 word each — it was 2
// until each word started carrying its reading, which roughly doubled line width.
function relatedWordLines(word) {
  if (!_xrefIndex) return [];
  const lines = [];
  for (const c of new Set(word.match(CJK) || [])) {
    const others = (_xrefIndex.get(c) || []).filter((o) => o.word !== word);
    if (!others.length) continue;
    lines.push(`${c}: ${others.slice(0, 1).map(labelFor).join(", ")}`);
    if (lines.length === 3) break;
  }
  return lines;
}

// `focusKeys` runs a round drawn entirely from those items — today's 오답 노트,
// or what the 오답 통계 lists — still capped at the type's round length, since the
// point of it is a short targeted session. A normal round mixes review with fresh
// material instead (buildQuizPool).
// ---------- 문맥규정 선택지 번역 ----------
// After answering, each of the four choices shows its Korean meaning on the right
// (2026-11-07, "선택지들 오른쪽에 해당번호의 번역"): the wrong words are the ones
// you had no reason to look up, and what a distractor means is half of what the
// question teaches. Post-answer only — beside the choices during the question it
// would translate the answer.
//   * data/<level>/choicegloss.json is authored: the inflected forms and the words
//     vocab.json has no entry for (あらって → 씻어서, ちっとも → 조금도).
//   * Anything else is a plain vocab.json word, so its meaning comes from there
//     rather than being copied into a second file that could drift.
let _choiceGloss = null; // choice text -> Korean
async function buildChoiceGloss() {
  if (_choiceGloss) return _choiceGloss;
  const [authored, vocab] = await Promise.all([levelJson("choicegloss"), levelJson("vocab")]);
  const map = new Map();
  for (const e of vocab) {
    if (!map.has(e.reading)) map.set(e.reading, e.meaning);
    if (!map.has(e.word)) map.set(e.word, e.meaning);
  }
  for (const [k, v] of Object.entries(authored)) map.set(k, v);
  _choiceGloss = map;
  return map;
}

function addChoiceGlosses(buttons) {
  if (!_choiceGloss) return;
  buttons.forEach((b) => {
    const ko = _choiceGloss.get(b.dataset.choice);
    if (!ko) return;
    const span = document.createElement("span");
    span.className = "choice-gloss";
    span.textContent = ko;
    b.classList.add("has-gloss");
    b.append(span);
  });
}

async function startQuiz(type, { focusKeys = null, size = null } = {}) {
  const items = await levelJson(type);
  if (XREF_TYPES.includes(type)) await Promise.all([buildXrefIndex(), buildRadicalIndex()]);
  // 독해/문법 don't use the cross-reference note, but their tapped words show a
  // meaning, which needs both the authored glossary and the word index.
  else if (GLOSS_TYPES.includes(type))
    await Promise.all([buildXrefIndex(), buildGloss(), buildPatterns()]);
  if (type === "vocab") await buildChoiceGloss();
  quiz.type = type;
  quiz.allItems = items;
  const keyField = QUIZ_KEY_FIELD[type];
  const schedule = loadReview().types[type] || {};
  const roundSize = size || roundSizeFor(type);
  quiz.wrongOnly = !!focusKeys;
  if (focusKeys) {
    const want = new Set(focusKeys);
    quiz.pool = shuffle(items.filter((v) => want.has(v[keyField]))).slice(0, roundSize);
    // Cleared between opening the note and tapping the button: nothing to drill,
    // so repaint the note instead of starting an empty round.
    if (!quiz.pool.length) {
      renderWrongNote();
      return;
    }
  } else {
    quiz.pool = buildQuizPool(items, keyField, Math.min(roundSize, items.length), schedule);
  }
  quiz.index = 0;
  quiz.score = 0;
  quiz.misses = [];
  document.getElementById("quiz-review").hidden = true;

  document.getElementById("quiz-start").hidden = true;
  document.getElementById("quiz-result").hidden = true;
  document.getElementById("quiz-play").hidden = false;
  renderQuestion();
}

// Wires one tap-to-reveal hint line. Every hint in the app is free, because none
// of them reveals the asking quiz's own answer — the rule the 한자 quiz now
// follows too: it offers the 뜻, never the reading it is asking for. A hint that
// gave the answer away would have to cost the review-queue credit, and the way
// to avoid that is not to offer it.
function wireReveal(el, cue, value, { alsoTap = null } = {}) {
  el.textContent = cue;
  el.hidden = false;
  const reveal = () => {
    el.textContent = value;
    el.classList.add("revealed");
  };
  el.onclick = reveal;
  if (alsoTap) {
    alsoTap.classList.add("tappable");
    alsoTap.onclick = reveal;
  }
}

// A 독해 passage's furigana lives in its own `ruby` field as 漢字（かな）, the same
// notation grammar.json already uses. It is authored per passage rather than
// derived, because a kanji's reading depends on the word it sits in — 行きます is
// い but 行います is おこな, 時 is とき but 時間 is じ — so guessing one per
// character would teach wrong readings, which is the worst failure mode here. The
// passage text itself is NOT duplicated: stripRuby(ruby) must equal `passage`
// exactly, and a smoke test checks that for every entry, so the two cannot drift.
const RUBY = /([\u4E00-\u9FFF]+)（([\u3040-\u309F]+)）/gu;

function stripRuby(ruby) {
  return ruby.replace(RUBY, "$1");
}

// The one place a tap writes to #quiz-reveal, shared by the kanji runs and the
// kana chunks so the three call sites can't drift apart.
function showTapped(revealEl, text) {
  revealEl.textContent = text;
  revealEl.classList.add("revealed");
  revealEl.hidden = false;
}

// Appends a run of kana to `parent`, wrapping every known grammar chunk in its
// own tappable span. `blocked` is the hand-verified list of places a chunk would
// otherwise land inside a word: 分（わ）からない would show から as the particle,
// 私のではありません would show ので as the reason. A blocked string only stops a
// match from *starting* there — the scan moves on one character, so the ではあり
// ません inside it still gets its own span.
function appendChunks(parent, text, revealEl) {
  if (!_patternKeys) {
    parent.append(text);
    return;
  }
  let plain = "";
  const flush = () => {
    if (plain) parent.append(plain);
    plain = "";
  };
  for (let i = 0; i < text.length; ) {
    const hit = _patternBlocked.some((b) => text.startsWith(b, i))
      ? null
      : _patternKeys.find((k) => text.startsWith(k, i));
    if (!hit) {
      plain += text[i];
      i += 1;
      continue;
    }
    flush();
    const span = document.createElement("span");
    span.className = "gram-chunk";
    span.textContent = hit;
    span.onclick = () => showTapped(revealEl, `${hit} → ${_patterns[hit]}`);
    parent.append(span);
    i += hit.length;
  }
  flush();
}

// Builds the passage with each annotated word as its own tappable span. Tapping
// one shows its reading in #quiz-reveal — the same line the 한자/단어 quizzes use.
// Free, like every other hint: 독해 asks which statement matches the passage,
// not how a word is read.
function renderRubyPassage(promptEl, item, revealEl) {
  promptEl.textContent = "";
  if (!item.ruby) {
    promptEl.textContent = item.passage;
    return;
  }
  const show = (word, reading) => {
    const gloss = glossFor(word, reading);
    showTapped(revealEl, gloss ? `${word} → ${reading} · ${gloss}` : `${word} → ${reading}`);
  };
  let last = 0;
  for (const m of item.ruby.matchAll(RUBY)) {
    if (m.index > last) appendChunks(promptEl, item.ruby.slice(last, m.index), revealEl);
    const span = document.createElement("span");
    span.className = "ruby-word";
    span.textContent = m[1];
    span.onclick = () => show(m[1], m[2]);
    promptEl.append(span);
    last = m.index + m[0].length;
  }
  appendChunks(promptEl, item.ruby.slice(last), revealEl);
  // No cue line: the owner knows the words are tappable (2026-10-17, "이건 내가
  // 알고 있으니 삭제해줘") and the dotted underline says it anyway. The line
  // stays hidden until something is actually tapped.
}

// The 문법 sentence, with every 漢字（かな）run tappable for its meaning. Unlike
// 독해 the furigana stays *visible* — it is the only reading support that
// sentence has — so the span keeps the parens and the tap adds the Korean.
// Asked for on 2026-10-17 ("문법(숙어)도 누르면 뭔지 알려줘"); it had to wait for
// gloss.json, because matching the runs against kanji.json/vocab.json alone
// reached 15% of them and most taps would have done nothing.
function renderGlossedSentence(promptEl, sentence, revealEl) {
  promptEl.textContent = "";
  let last = 0;
  for (const m of sentence.matchAll(RUBY)) {
    if (m.index > last) appendChunks(promptEl, sentence.slice(last, m.index), revealEl);
    const span = document.createElement("span");
    span.className = "ruby-word";
    span.textContent = m[0];
    span.onclick = () => {
      const gloss = glossFor(m[1], m[2]);
      showTapped(revealEl, gloss ? `${m[1]} → ${m[2]} · ${gloss}` : `${m[1]} → ${m[2]}`);
    };
    promptEl.append(span);
    last = m.index + m[0].length;
  }
  appendChunks(promptEl, sentence.slice(last), revealEl);
}

function renderQuestion() {
  const item = quiz.pool[quiz.index];
  document.getElementById("quiz-progress").textContent = `${quiz.index + 1} / ${quiz.pool.length}`;
  document.getElementById("quiz-note").hidden = true;
  document.getElementById("quiz-next").hidden = true;
  const sayEl = document.getElementById("quiz-say");
  sayEl.hidden = true;
  sayEl.onclick = null;

  const promptEl = document.getElementById("quiz-prompt");
  const hintEl = document.getElementById("quiz-hint");
  const hintKoEl = document.getElementById("quiz-hint-ko");
  const replaysEl = document.getElementById("quiz-replays");
  const revealEl = document.getElementById("quiz-reveal");
  const meaningEl = document.getElementById("quiz-meaning");
  promptEl.classList.remove("passage", "sentence", "tappable", "info");
  promptEl.onclick = null;
  revealEl.hidden = true;
  revealEl.classList.remove("revealed");
  revealEl.onclick = null;
  meaningEl.hidden = true;
  meaningEl.classList.remove("revealed");
  meaningEl.onclick = null;
  hintKoEl.hidden = true;
  document.getElementById("quiz-next-review").hidden = true;
  hintKoEl.textContent = "";
  quiz.replays = 0;
  quiz.slowReplays = 0;
  quiz.answered = false;
  replaysEl.hidden = true;
  renderReplayButtons();
  let choices, answer;

  if (quiz.type === "hiragana" || quiz.type === "katakana") {
    promptEl.textContent = item.char;
    hintEl.textContent = "읽는 법(한글)을 고르세요";
    choices = shuffle([item.hangul, ...pickDistractors(quiz.allItems, item.hangul, "hangul")]);
    answer = item.hangul;
  } else if (quiz.type === "loanword") {
    // Korean meaning in, katakana spelling out — the direction that actually
    // tests 장음/촉음, which reading the word back to Korean never would.
    promptEl.textContent = item.meaning;
    hintEl.textContent = "가타카나 표기를 고르세요";
    choices = shuffle([item.word, ...pickSpellingDistractors(quiz.allItems, item)]);
    answer = item.word;
  } else if (quiz.type === "vocab" && item.blank) {
    // もんだい3 文脈規定 (2026-11-05, a photo of the real format: "사진과 같은
    // 형태의 문제로"). The word is asked in a sentence with a blank, and the
    // choices are words — so knowing 만나다 is not enough, you have to know
    // which of あって/あらって/およいで fits after ともだちに. The distractors
    // are authored per entry, like 청해's, because a random word from the file
    // too often fits the blank as well.
    promptEl.classList.add("sentence");
    renderTargetSentence(promptEl, item.blank, "（　）", "（　　）");
    hintEl.textContent = "（　）에 들어갈 말을 고르세요";
    choices = shuffle([item.blankAnswer, ...item.blankWrong]);
    answer = item.blankAnswer;
  } else if (quiz.type === "vocab") {
    // An entry without a blank sentence still works the old way: word in,
    // Korean meaning out, reading behind a tap.
    promptEl.textContent = item.word;
    hintEl.textContent = "뜻을 고르세요";
    if (item.reading !== item.word) {
      wireReveal(revealEl, "글자를 누르면 읽는 법", item.reading, { alsoTap: promptEl });
    }
    choices = shuffle([item.meaning, ...pickDistractors(quiz.allItems, item.meaning, "meaning")]);
    answer = item.meaning;
  } else if (quiz.type === "synonym") {
    // もんだい4 言い換え類義: the whole sentence is underlined on the paper, and the
    // four choices are full sentences — only the paraphrased part differs.
    promptEl.classList.add("sentence");
    promptEl.textContent = "";
    const under = document.createElement("span");
    under.className = "quiz-under";
    under.textContent = item.sentence;
    promptEl.append(under);
    hintEl.textContent = "밑줄 친 문장과 거의 같은 뜻의 문장을 고르세요";
    quiz.stackedChoices = true;
    choices = shuffle(item.choices);
    answer = item.answer;
  } else if (quiz.type === "usage") {
    // もんだい5 用法: one word, four sentences, and only one uses it rightly.
    promptEl.textContent = item.word;
    hintEl.textContent = "이 말을 바르게 쓴 문장을 고르세요";
    quiz.stackedChoices = true;
    choices = shuffle(item.choices);
    answer = item.answer;
  } else if (quiz.type === "kanji" && item.sentence) {
    // もんだい1 漢字読み and もんだい2 表記, from the same photo. One entry, either
    // direction at random: the underline carries the kanji and you pick its
    // reading, or it carries the reading and you pick the kanji. Both write to
    // the one review key, so a word is one record however it was asked.
    // quiz.modeOverride exists for the tests, which need a known direction.
    const canWrite = /[\u4E00-\u9FFF]/.test(item.word);
    quiz.mode = quiz.modeOverride || (canWrite && Math.random() < 0.5 ? "write" : "read");
    promptEl.classList.add("sentence");
    if (quiz.mode === "write") {
      renderTargetSentence(promptEl, item.sentence, item.word, item.reading);
      hintEl.textContent = "밑줄 친 말을 한자로 어떻게 쓰나요?";
      choices = shuffle([item.word, ...kanjiLookalikes(item.word, quiz.allItems)]);
      answer = item.word;
      // The choices are the thing being read here, and 洗/洋/海 differ by a stroke.
      quiz.bigChoices = true;
    } else {
      renderTargetSentence(promptEl, item.sentence, item.word, item.word);
      hintEl.textContent = "밑줄 친 말의 읽는 법을 고르세요";
      choices = shuffle([item.reading, ...kanjiReadingChoices(quiz.allItems, item)]);
      answer = item.reading;
    }
    // The 뜻 is still the one hint, and tapping the sentence opens it. It
    // answers neither direction: it names the word, not its spelling or sound.
    wireReveal(meaningEl, "💡 뜻 힌트", `뜻: ${item.meaning}`, { alsoTap: promptEl });
  } else if (quiz.type === "kanji") {
    promptEl.textContent = item.word;
    hintEl.textContent = "읽는 법을 고르세요";
    // The one hint here is the 뜻, and tapping the word itself opens it. The quiz
    // used to also reveal the reading on tap — which is the very thing it asks
    // for, so the hint was the answer (2026-10-24, "힌트가 답이야"). The meaning
    // narrows a half-known word without handing it over.
    wireReveal(meaningEl, "💡 뜻 힌트", `뜻: ${item.meaning}`, { alsoTap: promptEl });
    choices = shuffle([item.reading, ...pickReadingDistractors(quiz.allItems, item)]);
    answer = item.reading;
  } else if (quiz.type === "grammar" && item.order && (quiz.modeOverride || (Math.random() < 0.35 ? "order" : "blank")) === "order") {
    // もんだい2 文の文法2 (2026-11-05, photographed 文法・読解 paper: "같은 유사한
    // 방식으로 갱신해줘"). The same sentence as the blank question, cut into four
    // parts around the grammar point; you put them in order and pick the one that
    // lands on ★. One entry, two directions, one review key — as 한자 does with
    // 読み/表記. `order` is authored so that only one order is grammatical.
    quiz.mode = "order";
    promptEl.classList.add("sentence");
    const slots = item.order.ordered.map((_, i) => (i === item.order.star ? "＿★＿" : "＿＿"));
    renderGlossedSentence(promptEl, `${item.order.prefix}${slots.join(" ")}${item.order.suffix}`, revealEl);
    hintEl.textContent = `★에 들어갈 것을 고르세요 — ${item.meaning}`;
    choices = shuffle(item.order.ordered);
    answer = item.order.ordered[item.order.star];
  } else if (quiz.type === "grammar") {
    quiz.mode = "blank";
    promptEl.classList.add("sentence");
    renderGlossedSentence(promptEl, item.sentence, revealEl);
    hintEl.textContent = item.meaning;
    choices = shuffle(item.choices);
    answer = item.answer;
  } else if (quiz.type === "reading") {
    promptEl.classList.add("passage");
    // もんだい6 情報検索 notices sit in a box like the paper's, so a timetable
    // reads as a notice rather than as run-on prose.
    if (item.kind === "info") promptEl.classList.add("info");
    renderRubyPassage(promptEl, item, revealEl);
    hintEl.textContent = item.question;
    // Shown outright rather than behind a tap, unlike the 한자 quiz's 뜻 힌트:
    // the question is not what 독해 tests — the passage is — and a question you
    // cannot read stops the exercise before it starts (2026-10-16, "한자가
    // 어렵구만"). The furigana on the passage does not reach this line, since
    // `ruby` covers the passage only.
    if (item.questionTranslation) {
      hintKoEl.textContent = item.questionTranslation;
      hintKoEl.hidden = false;
    }
    choices = shuffle(item.choices);
    answer = item.answer;
  } else {
    // listening
    promptEl.textContent = "🔊 음성을 듣고 뜻을 고르세요";
    hintEl.textContent = `다시 듣기는 각 ${MAX_REPLAYS}회, 정답 확인 후에는 자유롭게`;
    replaysEl.hidden = false;
    // Authored near-miss distractors where the entry has them: a random meaning
    // from another sentence is eliminated by one caught word, so the question
    // tested nothing past that. item.choices differ by a single detail — a time,
    // a day, a direction, who is doing it — so the whole sentence has to land.
    const listeningDistractors =
      item.choices || pickDistractors(quiz.allItems, item.meaning, "meaning");
    choices = shuffle([item.meaning, ...listeningDistractors]);
    answer = item.meaning;
    speak(item.script);
  }

  // 쪽지 공부 offers two choices (2026-11-11, "모든 문제에 선택이 2개만"). The
  // data and the generators still produce four — the 모의고사 uses all four, as
  // the real paper does — so this is a render-time cut: the answer plus one
  // wrong choice drawn at random from the rest.
  choices = shuffle([answer, ...shuffle(choices.filter((c) => c !== answer)).slice(0, CHOICE_COUNT - 1)]);

  quiz.answer = answer;
  const choicesEl = document.getElementById("quiz-choices");
  choicesEl.innerHTML = "";
  choicesEl.classList.toggle("kanji-choices", !!quiz.bigChoices);
  choicesEl.classList.toggle("sentence-choices", !!quiz.stackedChoices);
  quiz.bigChoices = false;
  quiz.stackedChoices = false;
  choices.forEach((choice) => {
    const btn = document.createElement("button");
    btn.className = "choice-btn";
    btn.textContent = choice;
    btn.dataset.choice = choice;
    btn.addEventListener("click", () => selectAnswer(btn, choice, answer, item));
    choicesEl.appendChild(btn);
  });
}

// Recap shown after every answer (right or wrong), so wrong picks always come
// with the correct word/reading/meaning, not just a red highlight.
// Only ever appended to the post-answer note. During the question it would hand
// over the 한자 quiz's answer — 新聞社 beside 会社(회사) gives away しゃ.
function withRelated(text, word) {
  // Radical first (which category the character is in), then the words that show
  // that category in use — the general lesson before the instances.
  const lines = [...radicalLines(word), ...relatedWordLines(word)];
  return lines.length ? `${text}\n${lines.join("\n")}` : text;
}

function explanationFor(type, item) {
  switch (type) {
    case "hiragana":
    case "katakana":
      return `${item.char} = ${item.hangul}`;
    case "loanword":
      return `${item.word} = ${item.meaning}`;
    case "vocab":
      return withRelated(
        `${item.word} (${item.reading}) = ${item.meaning}`,
        item.word
      );
    case "kanji":
      return withRelated(
        `${item.word} → ${item.reading} (${item.meaning})`,
        item.word
      );
    case "synonym":
      return item.pair;
    case "usage":
      return `${item.word} = ${item.meaning}\n바른 문장: ${item.answer}`;
    case "grammar":
      // A ★ question shows the order first: which part went where is the
      // thing that was asked, and the note then explains the grammar point.
      if (quiz.type === "grammar" && quiz.mode === "order" && item.order && quiz.pool[quiz.index] === item) {
        const o = item.order;
        const seq = o.ordered.map((p, i) => (i === o.star ? `★${p}` : p)).join(" → ");
        return [`순서: ${seq}`, `${o.prefix}${o.ordered.join("")}${o.suffix}`, item.meaning, item.note]
          .filter(Boolean)
          .join("\n");
      }
      return item.note || null;
    case "reading":
      // The Korean translation of the passage comes first, then the explanation.
      // Asked for on 2026-10-07: the furigana gets you through the reading, but
      // you still finish the question without knowing what the passage said.
      return [item.translation && `번역: ${item.translation}`, item.note]
        .filter(Boolean)
        .join("\n\n") || null;
    case "listening":
      return `스크립트: ${item.script}\n뜻: ${item.meaning}`;
    default:
      return null;
  }
}

// What gets read aloud once an answer is picked — the Japanese the question was
// about, in its correct reading. Asked for on 2026-10-08 from the 외래어 quiz,
// where the entire question is a spelling (파티 → パーティー) you still can't
// pronounce after getting it right, and extended to 단어 in the same breath.
//
// 단어 is the type where "the answer" and "what to speak" come apart: that quiz
// asks for the Korean meaning, and reading 만나다 back in a Japanese voice would
// teach nothing — so it speaks the entry's reading, あう, which is the thing the
// prompt 会う actually sounds like. 한자 lands on the same field from the other
// direction, where the reading IS the answer.
//
// 청해 gets nothing: its script is spoken already and both replay buttons go
// unlimited the moment you answer, so a third control saying the same sentence
// would only crowd the screen.
function answerSpeech(type, item) {
  switch (type) {
    case "hiragana":
    case "katakana":
      return item.char;
    case "loanword":
      return item.word;
    case "vocab":
      // The whole sentence with the blank filled: the word heard where it
      // belongs, which is what the 文脈規定 question was about.
      return item.blank ? item.blank.replace("（　）", item.blankAnswer) : item.reading;
    case "kanji":
      // All kana once the word is swapped for its reading, so the voice cannot
      // misread a neighbouring kanji.
      return item.sentence ? item.sentence.replace(item.word, item.reading) : item.reading;
    case "grammar":
      // The blank filled in, so the pattern is heard where it attaches rather
      // than as a bare suffix — 접속 is half of what 문법 tests. Both halves need
      // stripRuby: the sentence carries 漢字（かな）and several answers carry
      // their own (召（め）し上（あ）がり), and a 「かな」read aloud beside the
      // kanji it annotates would double every word.
      return stripRuby(item.sentence).replace("＿＿＿", stripRuby(item.answer));
    case "reading":
      return item.answer;
    case "synonym":
      return stripRuby(item.sentence);
    case "usage":
      return stripRuby(item.answer);
    default:
      return null;
  }
}

// The question sentence in Korean, written under the question once it has been
// answered (2026-11-08, "질문의 번역도 답을 고르면 밑에 작성해줘"). It used to be a
// "→" line inside the note, mixed in with the 부수 and related-word lines, where
// it did not read as the question's translation. Post-answer only: during the
// question it would translate the answer into the sentence.
function questionTranslation(type, item) {
  switch (type) {
    case "kanji":
      return item.sentenceKo || null;
    case "vocab":
      return item.blankKo || null;
    case "synonym":
      // The underlined sentence's Korean, then the right answer's own (2026-11-11,
      // "유의어 정답의 번역도 넣어줘"): the answer is a paraphrase, so its Korean
      // is a different sentence and `answerKo` is authored per entry.
      if (!item.meaning) return null;
      return item.answerKo ? `${item.meaning}\n(정답 문장) ${item.answerKo}` : item.meaning;
    case "usage":
      // 용법's prompt is a single word, so what gets translated is the one
      // sentence that uses it rightly (2026-11-08, "용법 쪽지 공부에도 정답 문장
      // 번역 밑에 보여줘").
      return item.ko ? `(정답 문장) ${item.ko}` : null;
    default:
      return null;
  }
}

function selectAnswer(btn, choice, answer, item) {
  const buttons = document.querySelectorAll(".choice-btn");
  buttons.forEach((b) => (b.disabled = true));
  // Frees both replay buttons: the transcript is about to be on screen, and
  // listening again while reading it is where the question actually teaches.
  quiz.answered = true;
  renderReplayButtons();
  const qko = questionTranslation(quiz.type, item);
  if (qko) {
    const hintKoEl = document.getElementById("quiz-hint-ko");
    hintKoEl.textContent = `번역: ${qko}`;
    hintKoEl.hidden = false;
  }
  const isCorrect = choice === answer;
  if (isCorrect) {
    btn.classList.add("correct");
    quiz.score++;
  } else {
    btn.classList.add("wrong");
    buttons.forEach((b) => {
      if (b.textContent === answer) b.classList.add("correct");
    });
  }
  // Added after the highlight above, which finds the right button by its text.
  if (quiz.type === "vocab") addChoiceGlosses(buttons);
  recordAnswerOutcome(quiz.type, item[QUIZ_KEY_FIELD[quiz.type]], isCorrect);
  showNextReview(item, isCorrect);
  if (!isCorrect) {
    const promptText = document.getElementById("quiz-prompt").textContent.trim();
    quiz.misses.push({ prompt: promptText.slice(0, 60), mine: choice, answer });
  }
  const noteEl = document.getElementById("quiz-note");
  const note = explanationFor(quiz.type, item);
  if (note) {
    noteEl.textContent = note;
    noteEl.hidden = false;
  }
  // Say the answer out loud, and leave the button for a repeat — one pass over a
  // 문법 sentence isn't enough. Everything that changes the page height has to
  // happen before the scrollIntoView below, or it measures a layout that's about
  // to move. Hidden when there's nothing to say (청해) or no voice to say it
  // with, rather than left on screen as a dead control.
  const sayEl = document.getElementById("quiz-say");
  const speech = answerSpeech(quiz.type, item);
  if (speech && "speechSynthesis" in window) {
    sayEl.hidden = false;
    sayEl.onclick = () => speak(speech, ANSWER_SPEECH_RATE);
    speak(speech, ANSWER_SPEECH_RATE);
  }

  const nextBtn = document.getElementById("quiz-next");
  nextBtn.hidden = false;
  // 독해 passages plus a full note run past a phone screen — 23 of reading.json's
  // 41 entries put this button below the fold at 390x844 — and hunting for 다음
  // after every question is friction the quiz doesn't need. `block: "nearest"`
  // scrolls the minimum required and does nothing at all when the button is
  // already on screen, so short questions don't jump.
  nextBtn.scrollIntoView({ block: "nearest" });
}

function nextQuestion() {
  quiz.index++;
  if (quiz.index >= quiz.pool.length) {
    document.getElementById("quiz-play").hidden = true;
    document.getElementById("quiz-result").hidden = false;
    document.getElementById("quiz-score").textContent = `${quiz.score} / ${quiz.pool.length} 정답!`;
    renderRoundReview();
    // A 오답만 풀기 round is drawn entirely from items you already missed, so its
    // score isn't comparable to a normal round's. It fills today's badge for a
    // type you haven't taken yet — you did study it — but never overwrites a
    // fuller round's result with a narrower one.
    const takenToday = (loadQuizResults()[todayStr()] || {})[quiz.type];
    if (!quiz.wrongOnly || !takenToday) {
      recordQuizResult(quiz.type, quiz.score, quiz.pool.length);
    }
  } else {
    renderQuestion();
  }
}

// ---------- 강사형 피드백 (2026-12-24) ----------
// "수강자가 잘 이해하고 받아들일 수 있는 방법을 항상 고민" — 판매용 pwa/에 먼저 넣은 것을
// 이 앱에도 옮겼다. 두 가지: ① 답한 직후 '다음 복습이 언제, 왜'를 보여 준다. 틀려도 다시
// 기회가 온다는 걸 알아야 반복을 믿는다. ② 라운드가 끝나면 틀린 문제를 '내 답 → 정답'으로
// 모아 보여 준다. 무엇과 헷갈렸는지가 다음에 같은 실수를 막는다.
function nextReviewText(type, item, isCorrect) {
  const entry = (loadReview().types[type] || {})[item[QUIZ_KEY_FIELD[type]]];
  if (!entry) return "";
  const days = Math.round((new Date(entry.due) - new Date(todayStr())) / 86400000);
  const when = days <= 0 ? "오늘 다시" : days === 1 ? "내일" : `${days}일 뒤`;
  const why = !isCorrect
    ? "틀린 문제는 금방 다시 봐야 기억에 남아요."
    : entry.box >= MASTERED_BOX
      ? "이제 오래 기억하는 단계예요."
      : "맞힐수록 간격이 늘어납니다.";
  return `🗓 다음 복습: ${when} · ${why}`;
}

function showNextReview(item, isCorrect) {
  const el = document.getElementById("quiz-next-review");
  const text = nextReviewText(quiz.type, item, isCorrect);
  el.textContent = text;
  el.hidden = !text;
}

function renderRoundReview() {
  const box = document.getElementById("quiz-review");
  const list = document.getElementById("quiz-review-list");
  list.replaceChildren();
  for (const m of quiz.misses) {
    const li = document.createElement("li");
    li.lang = "ja";
    li.textContent = `${m.prompt} — 내 답 ${m.mine} → 정답 ${m.answer}`;
    list.append(li);
  }
  box.hidden = quiz.misses.length === 0;
}

// ---------- 한자 쓰기 연습 ----------
// Asked for on 2026-10-23 ("한자를 내가 쓰는 그런것도 가능할까?"). **JLPT is
// multiple choice — handwriting is never tested**, and the screen says so. It is
// here because writing a character is a different and stronger kind of recall
// than picking it off a list, and "반복해서 봐도 잘 안 외워진다" has come up twice.
//
// **Rebuilt the same day it shipped.** The first version drilled all 321
// characters in the word files and started with the guide OFF, on the reasoning
// that tracing is copying rather than recall. That reasoning was right about
// tracing and wrong about the learner: "한자를 너무 모르니까 하나도 못 쓴다" —
// there is nothing to recall yet. So it moved to the 한자 기초 tab's **105 기초
// characters**, and every character is written **twice**: once over the example,
// then once with the pad blank. Copy first, recall second.
//
// **Three passes per character** (2026-10-23, "획순 먼저 보여주고 혼자 따라쓰고
// 블라인드로 써보는 순서로 하자"): **획순 보기** plays the stroke order through,
// **따라 쓰기** puts the example under your finger, **혼자 쓰기** takes it away.
// Watch, copy, recall — the first pass answers "which stroke goes first", which
// a static glyph never does, and it is the one thing you cannot work out from
// looking at a character you have never written.
//
// **Practice, not a quiz: no score and no schedule**, like the 가리기 deck on the
// same tab. What it reuses is the 한자 review queue as a SOURCE — a character
// sitting in a word that is due today comes first. Nothing is written back.
// Five characters, each written twice after watching the order — the owner
// asked for "5개정도만" (2026-10-26), the same number the 쪽지 공부 rounds settled
// on for the same reason: it is what actually gets done daily beside the day's
// main block.
const WRITE_ROUND = 5;
const WRITE_STEPS = ["watch", "trace", "recall"];

const write = {
  pool: [], index: 0, step: "watch",
  strokes: [], drawing: null, trace: true, checked: false, anim: null,
};

let _strokeData = null; // char -> [SVG path d], from KanjiVG (CC BY-SA 3.0)
async function buildStrokeData() {
  if (_strokeData) return _strokeData;
  const file = await loadJson("data/strokes.json");
  _strokeData = file.strokes;
  return _strokeData;
}

let _kanjiChars = null; // the 훈음 and composition note the 한자 기초 tab shows
async function buildKanjiChars() {
  if (_kanjiChars) return _kanjiChars;
  _kanjiChars = await levelJson("kanjichar");
  return _kanjiChars;
}

// The 기초 set, due characters first. The unit is the character, so the pool
// cannot lose one the way the earlier word-walking version could — there, a
// character was claimed by whichever word reached it first and a due word could
// end up contributing nothing.
// Weighted sample without replacement, Efraimidis-Spirakis: a key of
// random()^(1/weight) and take the largest. A plain sort by weight would serve
// the same five characters every day for ever — the failure already reported
// once on the review queue ("매일같은게 보임") — and a plain shuffle would spend
// a five-card round on 捨 and 沸 as readily as on 間 and 車. This leans hard on
// the frequent ones and still rotates every round.
function weightedPick(items, weightOf, n) {
  return items
    .map((v) => ({ v, k: Math.random() ** (1 / Math.max(1, weightOf(v))) }))
    .sort((a, b) => b.k - a.k)
    .slice(0, n)
    .map((x) => x.v);
}

// The 기초 set, due characters first and the rest weighted by how much of the
// N4 material actually uses them (`freq` in kanjichar.json — see CLAUDE.md for
// what it counts). Asked for on 2026-10-26, "가장 출제가 높은 한자들을 위주로":
// 間 appears 69 times across the corpus and 捨 once, so a five-card round spent
// equally on both is four fifths wasted. The unit is the character, so the pool
// cannot lose one the way the earlier word-walking version could — there, a
// character was claimed by whichever word reached it first and a due word could
// contribute nothing.
function buildWritePool(size) {
  const schedule = loadReview().types.kanji || {};
  const hot = new Set();
  for (const word of dueKeys(schedule)) for (const c of word.match(CJK) || []) hot.add(c);
  const chars = Object.keys(_kanjiChars).filter((c) => _strokeData[c]);
  const weight = (c) => _kanjiChars[c].freq || 1;
  // Due characters come first and are weighted among themselves; the rest fill
  // what is left of the round.
  const due = weightedPick(chars.filter((c) => hot.has(c)), weight, size);
  const rest = weightedPick(chars.filter((c) => !hot.has(c)), weight, size - due.length);
  return [...due, ...rest].map((c) => ({ char: c, ..._kanjiChars[c] }));
}

function writeCanvasSetup() {
  const canvas = document.getElementById("write-canvas");
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 6;
  ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue("color") || "#000";
  return ctx;
}

function writeRepaint() {
  const canvas = document.getElementById("write-canvas");
  const ctx = writeCanvasSetup();
  const rect = canvas.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width, rect.height);
  for (const stroke of write.strokes) {
    if (stroke.length < 2) {
      // A tap with no movement is still a dot of ink, not nothing.
      ctx.beginPath();
      ctx.arc(stroke[0].x, stroke[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(stroke[0].x, stroke[0].y);
    for (const p of stroke.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  document.getElementById("write-undo").disabled = write.strokes.length === 0;
}

// The reference glyph, as SVG under the canvas. Two jobs: the 밑글씨 you trace
// over, and the 획순 animation. Both are the same paths, so the stroke you watch
// being drawn is the stroke you then trace.
function writeRenderGuide() {
  const svg = document.getElementById("write-guide");
  const card = write.pool[write.index];
  const paths = card ? _strokeData[card.char] : [];
  svg.innerHTML = "";
  const ns = "http://www.w3.org/2000/svg";
  // Centre lines, the way a 원고지 square has them.
  for (const [x1, y1, x2, y2] of [[54.5, 0, 54.5, 109], [0, 54.5, 109, 54.5]]) {
    const l = document.createElementNS(ns, "line");
    l.setAttribute("x1", x1); l.setAttribute("y1", y1);
    l.setAttribute("x2", x2); l.setAttribute("y2", y2);
    l.setAttribute("class", "write-grid");
    svg.append(l);
  }
  paths.forEach((d) => {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("class", "write-stroke");
    svg.append(path);
  });
  svg.classList.toggle("traced", write.trace);
}

// Stops the playback AND undoes everything it set. The class matters as much as
// the inline styles: `.animating .write-stroke` is transparent, so leaving it on
// after an interrupted playback made the 밑글씨 invisible for the whole copying
// pass — and you advance mid-animation as soon as you have seen enough, which is
// most of the time. Caught by the test that checks the computed stroke rather
// than the `traced` flag.
function writeStopAnimation() {
  if (write.anim) clearTimeout(write.anim);
  write.anim = null;
  document.getElementById("write-guide").classList.remove("animating");
  document.querySelectorAll("#write-guide .write-stroke").forEach((p) => {
    p.classList.remove("drawing");
    p.style.removeProperty("stroke-dasharray");
    p.style.removeProperty("stroke-dashoffset");
    p.style.removeProperty("transition");
  });
}

function writePlayOrder() {
  writeStopAnimation();
  const paths = [...document.querySelectorAll("#write-guide .write-stroke")];
  const svg = document.getElementById("write-guide");
  svg.classList.add("animating");
  paths.forEach((p) => {
    const len = p.getTotalLength();
    p.style.strokeDasharray = `${len}`;
    p.style.strokeDashoffset = `${len}`;
  });
  let i = 0;
  const step = () => {
    if (i >= paths.length) {
      write.anim = setTimeout(writeStopAnimation, 700);
      return;
    }
    const p = paths[i++];
    const len = p.getTotalLength();
    const ms = Math.max(220, Math.min(700, len * 9));
    p.classList.add("drawing");
    p.style.transition = `stroke-dashoffset ${ms}ms linear`;
    p.style.strokeDashoffset = "0";
    write.anim = setTimeout(step, ms + 90);
  };
  step();
}

// Three passes over the same character. `watch` plays the stroke order and leaves
// the glyph on the pad; `trace` keeps it there to draw over; `recall` clears the
// pad and takes it away. **The step decides the guide, not the toggle** — turning
// it off in a copying step would just be the recall-first design back.
const WRITE_STEP_LABEL = { watch: "획순 보기", trace: "따라 쓰기", recall: "혼자 쓰기" };
const WRITE_STEP_HINT = {
  watch: "획이 그려지는 순서를 보세요",
  trace: "밑글씨 위를 그대로 따라 써 보세요",
  recall: "이번엔 밑글씨 없이 써 보세요",
};
const WRITE_ADVANCE_LABEL = { watch: "따라 써보기 ▸", trace: "혼자 써보기 ▸" };

// 훈독 in hiragana, 음독 in katakana, the way every dictionary prints them, so
// the two kinds are told apart without a label: うみ ・ カイ. A character with no
// common 훈독 at this level (社, 電, 週) shows only its 음독.
function writeReadingLine(card) {
  return [...(card.kun || []), ...(card.on || [])].join(" ・ ");
}

function renderWriteCard() {
  const card = write.pool[write.index];
  const step = write.step;
  write.strokes = [];
  write.checked = false;
  // Only the last pass hides the example.
  write.trace = step !== "recall";
  writeStopAnimation();
  const n = _strokeData[card.char].length;
  document.getElementById("write-progress").textContent =
    `${write.index + 1} / ${write.pool.length} · ${WRITE_STEP_LABEL[step]}`;
  // What to write, in Japanese — the readings, 훈독 then 음독. It was the Korean
  // 훈음 alone until 2026-10-26 ("한자의 뜻이 한글 뜻풀이인데 일본어로 알려줘야해"):
  // 바다 해 tells you which character is meant but nothing you would ever hear,
  // and 海 is worth writing because うみ and カイ are. The 훈음 stays underneath,
  // smaller, because dropping it would leave a beginner with a prompt they
  // cannot read — the v1 failure this feature was already rebuilt once for.
  document.getElementById("write-prompt").textContent = writeReadingLine(card);
  document.getElementById("write-meaning").textContent = card.meaning;
  document.getElementById("write-note-line").textContent = card.note;
  document.getElementById("write-hint").textContent = `${n}획 · ${WRITE_STEP_HINT[step]}`;
  const advance = document.getElementById("write-advance");
  advance.hidden = step === "recall";
  advance.textContent = WRITE_ADVANCE_LABEL[step] || "";
  document.getElementById("write-check").hidden = step !== "recall";
  // Nothing to undo or clear while you are only watching, and 밑글씨 is forced
  // on — so the row collapses to the one control that still means something.
  document.getElementById("write-tools").classList.toggle("watching", step === "watch");
  document.getElementById("write-order").textContent = step === "watch" ? "▶ 다시 보기" : "▶ 획순";
  document.getElementById("write-answer").hidden = true;
  document.getElementById("write-next").hidden = true;
  document.getElementById("write-trace").classList.toggle("on", write.trace);
  writeRenderGuide();
  writeRepaint();
  // The whole point of the first pass is the order, so it plays itself.
  if (step === "watch") writePlayOrder();
}

function writeCheck() {
  const card = write.pool[write.index];
  write.checked = true;
  writeStopAnimation();
  // Showing the glyph *is* the grading — you compare it against what you drew.
  // There is no automatic recognition here, and claiming one would be worse than
  // honest self-comparison: a wrong "맞았습니다" teaches the wrong shape.
  document.getElementById("write-answer-char").textContent = card.char;
  const words = (_xrefIndex.get(card.char) || []).slice(0, 2).map(labelFor).join(", ");
  document.getElementById("write-answer-meaning").textContent =
    words ? `${card.meaning} — ${words}` : card.meaning;
  document.getElementById("write-answer").hidden = false;
  document.getElementById("write-check").hidden = true;
  document.getElementById("write-next").hidden = write.index === write.pool.length - 1;
  write.trace = true;
  document.getElementById("write-guide").classList.add("traced");
  document.getElementById("write-trace").classList.add("on");
}

function writeShowPanel(on) {
  document.getElementById("radical-intro").hidden = on;
  document.getElementById("radical-groups").hidden = on;
  document.getElementById("write-play").hidden = !on;
}

async function startWriting() {
  await Promise.all([buildXrefIndex(), buildStrokeData(), buildKanjiChars()]);
  write.pool = buildWritePool(WRITE_ROUND);
  write.index = 0;
  write.step = WRITE_STEPS[0];
  writeShowPanel(true);
  renderWriteCard();
}

function setupWriting() {
  const canvas = document.getElementById("write-canvas");
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  // Pointer events rather than touch+mouse: one code path for finger, stylus and
  // trackpad, and setPointerCapture keeps a stroke alive when the finger slides
  // off the pad mid-stroke.
  canvas.addEventListener("pointerdown", (e) => {
    if (write.checked || write.step === "watch") return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    write.drawing = [at(e)];
    write.strokes.push(write.drawing);
    writeRepaint();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!write.drawing) return;
    e.preventDefault();
    write.drawing.push(at(e));
    writeRepaint();
  });
  const end = () => { write.drawing = null; };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", end);

  document.getElementById("write-undo").addEventListener("click", () => {
    write.strokes.pop();
    writeRepaint();
  });
  document.getElementById("write-clear").addEventListener("click", () => {
    write.strokes = [];
    writeRepaint();
  });
  document.getElementById("write-order").addEventListener("click", writePlayOrder);
  document.getElementById("write-trace").addEventListener("click", (e) => {
    write.trace = !write.trace;
    document.getElementById("write-guide").classList.toggle("traced", write.trace);
    e.currentTarget.classList.toggle("on", write.trace);
  });
  document.getElementById("write-advance").addEventListener("click", () => {
    write.step = WRITE_STEPS[WRITE_STEPS.indexOf(write.step) + 1];
    renderWriteCard();
  });
  document.getElementById("write-check").addEventListener("click", writeCheck);
  document.getElementById("write-next").addEventListener("click", () => {
    write.index += 1;
    write.step = WRITE_STEPS[0];
    renderWriteCard();
  });
  document.getElementById("write-quit").addEventListener("click", () => {
    writeStopAnimation();
    writeShowPanel(false);
  });
  document.getElementById("start-writing").addEventListener("click", startWriting);
}

// ---------- N4 모의고사 ----------
// The real exam, in the real shape: three sittings in the official もんだい
// order with the official counts, the official 115 minutes split 25/55/35, and
// the official 180-point scale — 언어지식·독해 out of 120, 청해 out of 60, pass
// at 90 with a 19-point floor per scored block. Asked for on 2026-10-22
// ("기출고사형식으로"), where the format *is* the point: the 쪽지 공부 side
// already drills the content, and what it cannot teach is what 85 questions in
// a row under a clock feel like.
//
// **No feedback until you submit.** That is the whole difference from 쪽지 공부 —
// a quiz that tells you the answer after every question is a different exercise.
// The notes all appear together in the review afterwards.
//
// Five もんだい draw from the files the 쪽지 공부 already uses, so they vary every
// sitting and feed the same review schedule. The other nine are formats no quiz
// type expresses (문맥규정, 유의표현, 용법, 문장 조립, 글의 문법, 중문, 정보검색,
// and the three 청해 shapes), and they live in data/<level>/exam.json.
const EXAM_KEY = `jlpt_exam_${CURRENT_LEVEL}`;

// 25/55/35 is the current (2022~) N4 timetable, not the older 30/60/35.
const EXAM_SPEC = [
  {
    id: "moji",
    label: "언어지식 (문자·어휘)",
    minutes: 25,
    mondai: [
      { n: 1, ja: "漢字読み", ko: "한자 읽기", count: 7, instruction: "ことばの　読み方を　えらんでください。" },
      { n: 2, ja: "表記", ko: "표기", count: 5, instruction: "ひらがなの　ことばは　どう　書きますか。" },
      { n: 3, ja: "文脈規定", ko: "문맥 규정", count: 8, instruction: "（　）に　入れるのに　いちばん　いい　ものを　えらんでください。" },
      { n: 4, ja: "言い換え類義", ko: "유의 표현", count: 4, instruction: "ぶんと　だいたい　おなじ　いみの　ぶんを　えらんでください。" },
      { n: 5, ja: "用法", ko: "용법", count: 4, instruction: "つぎの　ことばの　つかいかたで　いちばん　いい　ものを　えらんでください。" },
    ],
  },
  {
    id: "bunpou",
    label: "언어지식 (문법)·독해",
    minutes: 55,
    mondai: [
      { n: 1, ja: "文の文法1", ko: "문법 형식 판단", count: 13, instruction: "（　）に　入れるのに　いちばん　いい　ものを　えらんでください。" },
      { n: 2, ja: "文の文法2", ko: "문장 만들기", count: 4, instruction: "★に　入る　ものを　えらんでください。" },
      { n: 3, ja: "文章の文法", ko: "글의 문법", count: 4, instruction: "ぶんしょうを　読んで、（　）に　入る　ものを　えらんでください。" },
      { n: 4, ja: "内容理解（短文）", ko: "내용 이해 (단문)", count: 3, instruction: "ぶんしょうを　読んで、しつもんに　こたえてください。" },
      { n: 5, ja: "内容理解（中文）", ko: "내용 이해 (중문)", count: 3, instruction: "ぶんしょうを　読んで、しつもんに　こたえてください。" },
      { n: 6, ja: "情報検索", ko: "정보 검색", count: 2, instruction: "右の　おしらせを　見て、しつもんに　こたえてください。" },
    ],
  },
  {
    id: "choukai",
    label: "청해",
    minutes: 35,
    mondai: [
      { n: 1, ja: "課題理解", ko: "과제 이해", count: 8, instruction: "はなしを　聞いて、これから　何を　するか　えらんでください。" },
      { n: 2, ja: "ポイント理解", ko: "포인트 이해", count: 7, instruction: "はなしを　聞いて、しつもんに　こたえてください。" },
      { n: 3, ja: "発話表現", ko: "발화 표현", count: 5, instruction: "こんな　とき、何と　言いますか。" },
      { n: 4, ja: "即時応答", ko: "즉시 응답", count: 8, instruction: "ぶんを　聞いて、いちばん　いい　へんじを　えらんでください。" },
    ],
  },
];

// 언어지식(문자·어휘·문법)·독해 is ONE scored block out of 120 even though it is
// sat as two papers; 청해 is its own out of 60. That split is the exam's, not a
// presentation choice, and it decides the 과락 — which is why it is modelled
// rather than just totalling 85 questions.
const EXAM_SCALE = [
  { id: "goi", label: "언어지식·독해", max: 120, parts: [{ section: "moji" }, { section: "bunpou" }] },
  { id: "choukai", label: "청해", max: 60, parts: [{ section: "choukai" }] },
];
const EXAM_PASS_TOTAL = 90;
const EXAM_PASS_BLOCK = 19;

// N3 (2026-12-22, "창작 회차로 진행해줘"). The official N3 structure: 35/39/28
// questions in 30/70/40 minutes. Its scale splits differently from N4's —
// 언어지식(문자·어휘·문법), 독해 and 청해 are three blocks of 60 each, pass 95
// with 19 per block — so the 문법·독해 paper feeds two blocks, which is why a
// block is a list of (section, もんだい) parts rather than whole sections.
// The rounds are authored, fixed papers (data/n3/mock/<n>.json), not drawn
// from quiz files: there is no N3 quiz data yet, and a round you can retake
// and compare is what "회차" means. All items are original.
const EXAM_SPEC_N3 = [
  {
    id: "moji",
    label: "언어지식 (문자·어휘)",
    minutes: 30,
    mondai: [
      { n: 1, ja: "漢字読み", ko: "한자 읽기", count: 8, instruction: "＿＿の言葉の読み方として最もよいものを選びなさい。" },
      { n: 2, ja: "表記", ko: "표기", count: 6, instruction: "＿＿の言葉を漢字で書くとき、最もよいものを選びなさい。" },
      { n: 3, ja: "文脈規定", ko: "문맥 규정", count: 11, instruction: "（　）に入れるのに最もよいものを選びなさい。" },
      { n: 4, ja: "言い換え類義", ko: "유의 표현", count: 5, instruction: "＿＿に意味が最も近いものを選びなさい。" },
      { n: 5, ja: "用法", ko: "용법", count: 5, instruction: "次の言葉の使い方として最もよいものを選びなさい。" },
    ],
  },
  {
    id: "bunpou",
    label: "언어지식 (문법)·독해",
    minutes: 70,
    mondai: [
      { n: 1, ja: "文の文法1", ko: "문법 형식 판단", count: 13, instruction: "（　）に入れるのに最もよいものを選びなさい。" },
      { n: 2, ja: "文の文法2", ko: "문장 만들기", count: 5, instruction: "★に入る最もよいものを選びなさい。" },
      { n: 3, ja: "文章の文法", ko: "글의 문법", count: 5, instruction: "文章を読んで、（　）に入る最もよいものを選びなさい。" },
      { n: 4, ja: "内容理解（短文）", ko: "내용 이해 (단문)", count: 4, instruction: "次の文章を読んで、質問に答えなさい。" },
      { n: 5, ja: "内容理解（中文）", ko: "내용 이해 (중문)", count: 6, instruction: "次の文章を読んで、質問に答えなさい。" },
      { n: 6, ja: "内容理解（長文）", ko: "내용 이해 (장문)", count: 4, instruction: "次の文章を読んで、質問に答えなさい。" },
      { n: 7, ja: "情報検索", ko: "정보 검색", count: 2, instruction: "右のページを見て、下の質問に答えなさい。" },
    ],
  },
  {
    id: "choukai",
    label: "청해",
    minutes: 40,
    mondai: [
      { n: 1, ja: "課題理解", ko: "과제 이해", count: 6, instruction: "話を聞いて、正しい答えを選んでください。" },
      { n: 2, ja: "ポイント理解", ko: "포인트 이해", count: 6, instruction: "質問を見てから話を聞いて、正しい答えを選んでください。" },
      { n: 3, ja: "概要理解", ko: "개요 이해", count: 3, instruction: "質問と選択肢は音声だけです。話を聞いて答えを選んでください。" },
      { n: 4, ja: "発話表現", ko: "발화 표현", count: 4, instruction: "この人は何と言いますか。選択肢は音声だけです。" },
      { n: 5, ja: "即時応答", ko: "즉시 응답", count: 9, instruction: "文を聞いて、最もよい返事を選んでください。選択肢は音声だけです。" },
    ],
  },
];
const EXAM_SCALE_N3 = [
  { id: "gengo", label: "언어지식(문자·어휘·문법)", max: 60, parts: [{ section: "moji" }, { section: "bunpou", mondai: [1, 2, 3] }] },
  { id: "dokkai", label: "독해", max: 60, parts: [{ section: "bunpou", mondai: [4, 5, 6, 7] }] },
  { id: "choukai", label: "청해", max: 60, parts: [{ section: "choukai" }] },
];
const N3_ROUNDS = [1];

// An exam set is one thing the 모의고사 tab can sit: N4 (drawn fresh from the
// quiz files every time) or one fixed N3 round. Each keeps its own results.
const EXAM_SETS = [
  {
    id: "n4", title: "N4 모의고사", chip: "N4", spec: EXAM_SPEC, scale: EXAM_SCALE,
    passTotal: EXAM_PASS_TOTAL, passBlock: EXAM_PASS_BLOCK, storeKey: EXAM_KEY, file: null,
    intro: "실제 JLPT N4와 같은 구성·문항수·시간입니다. 한자 읽기·표기·문법·독해 문항은 쪽지 공부 데이터에서 매번 새로 뽑힙니다.",
  },
  ...N3_ROUNDS.map((r) => ({
    id: `n3-${r}`, title: `N3 모의고사 제${r}회`, chip: `N3 제${r}회`, spec: EXAM_SPEC_N3, scale: EXAM_SCALE_N3,
    passTotal: 95, passBlock: 19, storeKey: `jlpt_exam_n3_r${r}`, file: `data/n3/mock/${r}.json`,
    intro: "실제 JLPT N3와 같은 구성·문항수·시간의 창작 문항입니다. 실제 시험처럼 후리가나가 없습니다. 회차가 고정이라 다시 풀어 점수를 비교할 수 있습니다.",
  })),
];
const EXAM_SET_KEY = "jlpt_exam_set";
function currentExamSet() {
  let id = null;
  try { id = localStorage.getItem(EXAM_SET_KEY); } catch { /* blocked storage */ }
  return EXAM_SETS.find((s) => s.id === id) || EXAM_SETS[0];
}

const exam = {
  set: null, section: null, questions: [], index: 0, answers: [],
  deadline: 0, timer: null, played: [], reviewing: false,
};

let _examData = null;
async function buildExamData() {
  if (_examData) return _examData;
  const names = ["exam", "kanji", "grammar", "reading"];
  const [extra, kanji, grammar, reading] = await Promise.all(
    names.map((n) => levelJson(n))
  );
  await buildRadicalIndex();
  _examData = { ...extra, kanji, grammar, reading };
  return _examData;
}

// Wrong spellings for 問題2, built the way the real ones are: swap one character
// for another that looks like it. radical.json already groups characters by the
// component they share, so 洗 yields 洋/海/港 — visually close, and wrong. Words
// whose characters are in no group fall back to other words of the same length,
// which is weaker but never produces the right answer by accident.
function kanjiLookalikes(word, pool) {
  const out = [];
  const chars = [...word];
  for (let i = 0; i < chars.length; i++) {
    const g = _radicalIndex && _radicalIndex.get(chars[i]);
    if (!g) continue;
    for (const sib of g.siblings) {
      // A sibling already in the word gives 濯濯 for 洗濯 — a doubled
      // character nobody would write, so it is eliminated unread.
      if (chars.includes(sib)) continue;
      const variant = [...chars.slice(0, i), sib, ...chars.slice(i + 1)].join("");
      if (variant !== word) out.push(variant);
    }
  }
  const picked = shuffle([...new Set(out)]).slice(0, 3);
  if (picked.length < 3) {
    // The fallback has to look like the answer or it is eliminated without being
    // read: 飛行機 against 有名だ is settled by the trailing kana alone. Same
    // kanji/kana shape is the floor, a shared character is the preference.
    const shape = (w) => [...w].map((c) => (/[\u4E00-\u9FFF]/.test(c) ? "K" : "k")).join("");
    const want = shape(word);
    const chars = new Set(word);
    const fill = shuffle(pool)
      .filter((v) => v.word !== word && shape(v.word) === want && !picked.includes(v.word))
      .sort((a, b) => [...b.word].filter((c) => chars.has(c)).length - [...a.word].filter((c) => chars.has(c)).length)
      .slice(0, 3 - picked.length)
      .map((v) => v.word);
    picked.push(...fill);
  }
  if (picked.length < 3) {
    // Last resort, and it has to exist: お正月 is the only "kKK" word in the
    // file, so the shape filter above returns nothing and the question would
    // render with fewer than four choices. A weak distractor beats a broken item.
    const any = shuffle(pool)
      .filter((v) => v.word !== word && !picked.includes(v.word))
      .slice(0, 3 - picked.length)
      .map((v) => v.word);
    picked.push(...any);
  }
  return picked;
}

// No word may be asked twice in one paper. 問題1 prints 飛行機 and asks for its
// reading; 問題2 then asks you to spell ひこうき a few questions later, with the
// answer already on the paper above — and both write to the same review key, so
// whichever lands second silently overwrites the other outcome. The two もんだい
// draw from kanji.json independently, which put a duplicate in 12% of papers
// over 1,000 generated. buildExamSection threads the keys already used through.
function pickUnused(items, used, n) {
  return shuffle(items).filter((v) => !used.has(v.word)).slice(0, n);
}

function examQuestion(fields) {
  return { context: null, sub: null, note: "", reviewType: null, reviewKey: null, speech: null, ...fields };
}

// One builder per もんだい. Each returns exactly `count` questions, or fewer when
// the data cannot fill it — buildExamSection asserts the total, so a short file
// shows up as a failed test rather than a quietly shorter exam.
const EXAM_BUILDERS = {
  "moji-1": (d, n, used) =>
    pickUnused(d.kanji, used, n).map((item) =>
      examQuestion({
        prompt: item.word, promptClass: "big",
        choices: shuffle([item.reading, ...pickReadingDistractors(d.kanji, item)]),
        answer: item.reading,
        note: `${item.word}（${item.reading}）= ${item.meaning}`,
        reviewType: "kanji", reviewKey: item.word,
      })
    ),
  "moji-2": (d, n, used) =>
    pickUnused(d.kanji.filter((v) => /[一-鿿]/.test(v.word)), used, n).map((item) =>
      examQuestion({
        prompt: item.reading, promptClass: "big", sub: item.meaning,
        choices: shuffle([item.word, ...kanjiLookalikes(item.word, d.kanji)]),
        answer: item.word,
        note: `${item.word}（${item.reading}）= ${item.meaning}`,
        reviewType: "kanji", reviewKey: item.word,
      })
    ),
  "moji-3": (d, n) =>
    shuffle(d.context).slice(0, n).map((item) =>
      examQuestion({ prompt: item.sentence, choices: shuffle(item.choices), answer: item.answer, sub: item.meaning, note: item.note })
    ),
  "moji-4": (d, n) =>
    shuffle(d.synonym).slice(0, n).map((item) =>
      examQuestion({ prompt: item.sentence, choices: shuffle(item.choices), answer: item.answer, sub: item.meaning, note: item.note, stacked: true })
    ),
  "moji-5": (d, n) =>
    shuffle(d.usage).slice(0, n).map((item) =>
      examQuestion({ prompt: item.word, promptClass: "big", sub: item.meaning, choices: shuffle(item.choices), answer: item.answer, note: item.note, stacked: true })
    ),
  "bunpou-1": (d, n) =>
    shuffle(d.grammar).slice(0, n).map((item) =>
      examQuestion({
        prompt: item.sentence, sub: item.meaning,
        choices: shuffle(item.choices), answer: item.answer, note: item.note,
        reviewType: "grammar", reviewKey: item.sentence,
      })
    ),
  "bunpou-2": (d, n) =>
    shuffle(d.order).slice(0, n).map((item) => {
      const slots = item.ordered.map((_, i) => (i === item.star ? "　★　" : "　＿＿　"));
      return examQuestion({
        prompt: `${item.prefix}${slots.join("")}${item.suffix}`,
        sub: item.meaning, choices: shuffle(item.ordered), answer: item.ordered[item.star], note: item.note,
      });
    }),
  "bunpou-3": (d, n) => {
    const p = shuffle(d.cloze)[0];
    return p.blanks.slice(0, n).map((b, i) =>
      examQuestion({
        context: { title: p.title, body: p.ruby }, prompt: `＿${i + 1}＿`, promptClass: "big",
        choices: shuffle(b.choices), answer: b.answer, note: b.note,
      })
    );
  },
  "bunpou-4": (d, n) =>
    shuffle(d.reading).slice(0, n).map((item) =>
      examQuestion({
        context: { title: null, body: item.ruby || item.passage },
        prompt: item.question, sub: item.questionTranslation,
        choices: shuffle(item.choices), answer: item.answer,
        note: `번역: ${item.translation}\n\n${item.note}`,
        reviewType: "reading", reviewKey: item.passage,
      })
    ),
  "bunpou-5": (d, n) => {
    const p = shuffle(d.longread)[0];
    return p.questions.slice(0, n).map((q) =>
      examQuestion({
        context: { title: p.title, body: p.ruby },
        prompt: q.question, sub: q.questionTranslation,
        choices: shuffle(q.choices), answer: q.answer,
        note: `번역: ${p.translation}\n\n${q.note}`,
      })
    );
  },
  "bunpou-6": (d, n) => {
    const p = shuffle(d.infosearch)[0];
    return p.questions.slice(0, n).map((q) =>
      examQuestion({
        context: { title: p.title, body: p.notice, pre: true },
        prompt: q.question, sub: q.questionTranslation,
        choices: shuffle(q.choices), answer: q.answer,
        note: `번역: ${p.translation}\n\n${q.note}`,
      })
    );
  },
  "choukai-1": (d, n) => examListening(d.task.filter((t) => t.kind === "task"), n),
  "choukai-2": (d, n) => examListening(d.task.filter((t) => t.kind === "point"), n),
  "choukai-3": (d, n) =>
    shuffle(d.utterance).slice(0, n).map((item) =>
      examQuestion({
        prompt: item.situation, choices: shuffle(item.choices), answer: item.answer,
        note: item.note, speech: item.choices.join("。 "), audioOnly: false,
      })
    ),
  "choukai-4": (d, n) =>
    shuffle(d.response).slice(0, n).map((item) =>
      examQuestion({
        prompt: null, choices: shuffle(item.choices), answer: item.answer,
        note: `${item.line}\n\n${item.note}`, speech: item.line, audioOnly: true,
      })
    ),
};

function examListening(pool, n) {
  return shuffle(pool).slice(0, n).map((item) =>
    examQuestion({
      prompt: item.question, sub: item.questionTranslation,
      choices: shuffle(item.choices), answer: item.answer,
      speech: item.lines.map(([, text]) => text).join(" "),
      transcript: item.lines.map(([who, text]) => `${who}: ${text}`).join("\n"),
      note: item.note, audioOnly: true,
    })
  );
}

async function buildExamSection(sectionId, set = EXAM_SETS[0]) {
  if (set.file) return buildFixedSection(sectionId, set);
  const spec = set.spec.find((s) => s.id === sectionId);
  const data = await buildExamData();
  const questions = [];
  const used = new Set(); // review keys already asked on this paper
  for (const m of spec.mondai) {
    const built = EXAM_BUILDERS[`${sectionId}-${m.n}`](data, m.count, used);
    built.forEach((q) => {
      if (q.reviewKey) used.add(q.reviewKey);
      questions.push({ ...q, mondai: m });
    });
  }
  return { spec, questions };
}

// A fixed round: the file holds each もんだい's items in paper order. Choices
// are still shuffled per sitting (answers are authored first), and the order
// of the もんだい and their items never changes, so a retake is the same paper.
async function buildFixedSection(sectionId, set) {
  const spec = set.spec.find((s) => s.id === sectionId);
  const data = await loadJson(set.file);
  const questions = [];
  for (const m of spec.mondai) {
    const items = (data[sectionId] && data[sectionId][String(m.n)]) || [];
    items.flatMap(fixedQuestions).forEach((q) => questions.push({ ...q, mondai: m }));
  }
  return { spec, questions };
}

// Spoken choices are numbered in the audio and only the number is on the
// answer sheet — the real N3 概要理解·発話表現·即時応答 print nothing else.
function spokenChoices(choices) {
  return choices.map((c, i) => `${i + 1}、${c}。`).join(" ");
}

function fixedQuestions(item) {
  if (item.ordered) {
    const slots = item.ordered.map((_, i) => (i === item.star ? "　★　" : "　＿＿　"));
    return [examQuestion({
      prompt: `${item.prefix}${slots.join("")}${item.suffix}`,
      choices: shuffle([...item.ordered]), answer: item.ordered[item.star], note: item.note,
    })];
  }
  if (item.questions) {
    return item.questions.map((q) => examQuestion({
      context: { title: item.title || null, body: item.body, pre: !!item.pre },
      prompt: q.prompt, choices: shuffle([...q.choices]), answer: q.answer,
      note: item.translation ? `${q.note}\n\n번역: ${item.translation}` : q.note,
      stacked: true,
    }));
  }
  if (item.lines) {
    const choices = shuffle([...item.choices]);
    const talk = item.lines.map(([, text]) => text).join(" ");
    const transcript = item.lines.map(([who, text]) => `${who}: ${text}`).join("\n");
    if (item.audioChoices) {
      return [examQuestion({
        prompt: null, choices, answer: item.answer, audioChoices: true, audioOnly: true,
        speech: `${item.intro ? item.intro + " " : ""}${talk} ${item.question} ${spokenChoices(choices)}`,
        transcript: `${item.intro ? item.intro + "\n" : ""}${transcript}\n\n${item.question}\n${spokenChoices(choices)}`,
        note: item.note,
      })];
    }
    return [examQuestion({
      prompt: item.question, choices, answer: item.answer, stacked: true,
      speech: `${item.intro ? item.intro + " " : ""}${talk} ${item.question}`,
      transcript: `${item.intro ? item.intro + "\n" : ""}${transcript}`,
      note: item.note, audioOnly: true,
    })];
  }
  if (item.situation) {
    const choices = shuffle([...item.choices]);
    return [examQuestion({
      prompt: item.situation, choices, answer: item.answer, audioChoices: true,
      speech: `${item.situation} ${spokenChoices(choices)}`,
      transcript: `${item.situation}\n${spokenChoices(choices)}`, note: item.note,
    })];
  }
  if (item.line) {
    const choices = shuffle([...item.choices]);
    return [examQuestion({
      prompt: null, choices, answer: item.answer, audioChoices: true, audioOnly: true,
      speech: `${item.line} ${spokenChoices(choices)}`,
      transcript: `${item.line}\n${spokenChoices(choices)}`, note: item.note,
    })];
  }
  return [examQuestion({
    prompt: item.prompt, target: item.target || null, choices: shuffle([...item.choices]),
    answer: item.answer, note: item.note, stacked: !!item.stacked,
  })];
}

// A 청해 section is unanswerable if the browser has no Japanese voice, so the
// scripts are revealed as text instead of leaving the whole paper blank. The
// 청해 쪽지 공부 degrades the same way; here it is the difference between a
// section you can sit and one you cannot.
function examSpeechAvailable() {
  return "speechSynthesis" in window;
}

function examStore(set = exam.set || currentExamSet()) {
  try {
    return JSON.parse(localStorage.getItem(set.storeKey) || "{}") || {};
  } catch {
    return {};
  }
}

// Scales a block's raw correct count onto its official maximum. Sections that
// have never been sat are reported as 미응시 rather than scored 0 — a paper you
// did not take is not a paper you failed.
// A part is a whole section or some of its もんだい. Per-もんだい counts are
// stored since 2026-12-22; an older N4 record has only the section total,
// which is all an N4 block (whole sections) ever needs.
function examBlockScore(store, set = exam.set || currentExamSet()) {
  return set.scale.map((block) => {
    let correct = 0;
    let total = 0;
    let complete = true;
    for (const part of block.parts) {
      const spec = set.spec.find((s) => s.id === part.section);
      const mondai = part.mondai ? spec.mondai.filter((m) => part.mondai.includes(m.n)) : spec.mondai;
      total += mondai.reduce((b, m) => b + m.count, 0);
      const rec = store[part.section];
      if (!rec) { complete = false; continue; }
      correct += part.mondai
        ? mondai.reduce((b, m) => b + ((rec.byMondai && rec.byMondai[m.n]) || 0), 0)
        : rec.correct;
    }
    const score = Math.round((correct / total) * block.max);
    return { ...block, correct, total, score, complete };
  });
}

function renderExamStart() {
  const set = currentExamSet();
  exam.set = set;
  const chips = document.getElementById("exam-sets");
  chips.innerHTML = "";
  for (const s of EXAM_SETS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `exam-set-btn${s.id === set.id ? " active" : ""}`;
    b.dataset.set = s.id;
    b.textContent = s.chip;
    b.addEventListener("click", () => {
      try { localStorage.setItem(EXAM_SET_KEY, s.id); } catch { /* blocked storage */ }
      renderExamStart();
    });
    chips.append(b);
  }
  document.getElementById("exam-title").textContent = set.title;
  document.getElementById("exam-set-intro").textContent = set.intro;
  const blocksMax = set.scale.reduce((a, b) => a + b.max, 0);
  document.getElementById("exam-foot").textContent =
    `채점: ${set.scale.map((b) => `${b.label} ${b.max}점`).join(" + ")} = ${blocksMax}점, 합격선은 합계 ${set.passTotal}점에 구분별 ${set.passBlock}점입니다. 실제 시험은 문항마다 배점이 다른 척도 점수라, 여기 점수는 맞힌 비율을 단순 환산한 참고치입니다.`;
  const store = examStore(set);
  const host = document.getElementById("exam-sections");
  host.innerHTML = "";
  for (const spec of set.spec) {
    const count = spec.mondai.reduce((a, m) => a + m.count, 0);
    const done = store[spec.id];
    const card = document.createElement("div");
    card.className = "exam-section";
    const head = document.createElement("div");
    head.className = "exam-section-head";
    head.innerHTML = `<strong>${spec.label}</strong><span class="exam-meta">${count}문항 · ${spec.minutes}분</span>`;
    card.append(head);
    const parts = document.createElement("p");
    parts.className = "exam-parts";
    parts.textContent = spec.mondai.map((m) => `問題${m.n} ${m.ko}(${m.count})`).join(" · ");
    card.append(parts);
    if (done) {
      const last = document.createElement("p");
      last.className = "exam-done";
      last.textContent = `지난 응시 ${done.correct}/${done.total} · ${done.at}`;
      card.append(last);
    }
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.textContent = done ? "다시 풀기" : "시작";
    btn.addEventListener("click", () => startExamSection(spec.id));
    card.append(btn);
    host.append(card);
  }

  const blocks = examBlockScore(store, set);
  const line = document.getElementById("exam-last");
  if (!blocks.some((b) => b.correct > 0 || b.complete)) {
    line.hidden = true;
  } else {
    const total = blocks.reduce((a, b) => a + b.score, 0);
    const anyMissing = blocks.some((b) => !b.complete);
    const pass = total >= set.passTotal && blocks.every((b) => b.score >= set.passBlock);
    line.innerHTML =
      blocks.map((b) => `${b.label} <strong>${b.score}</strong>/${b.max}`).join(" · ") +
      ` → 합계 <strong>${total}</strong>/${blocksMax} ` +
      (anyMissing ? "<em>(아직 안 친 교시가 있습니다)</em>" : pass ? "<em class='exam-pass'>합격선 통과</em>" : "<em class='exam-fail'>합격선 미달</em>");
    line.hidden = false;
  }
}

async function startExamSection(id) {
  exam.set = currentExamSet();
  const { spec, questions } = await buildExamSection(id, exam.set);
  exam.section = spec;
  exam.questions = questions;
  exam.answers = questions.map(() => null);
  exam.played = questions.map(() => 0);
  exam.index = 0;
  exam.reviewing = false;
  exam.deadline = Date.now() + spec.minutes * 60000;
  document.getElementById("exam-start").hidden = true;
  document.getElementById("exam-result").hidden = true;
  document.getElementById("exam-review-list").hidden = true;
  document.getElementById("exam-play").hidden = false;
  if (exam.timer) clearInterval(exam.timer);
  exam.timer = setInterval(examTick, 1000);
  examTick();
  renderExamQuestion();
}

// The clock is the point of the thing, so it runs down even while you sit on one
// question, and hitting zero submits what you have rather than discarding it.
function examTick() {
  const left = Math.max(0, exam.deadline - Date.now());
  const el = document.getElementById("exam-clock");
  const m = Math.floor(left / 60000);
  const sec = Math.floor((left % 60000) / 1000);
  el.textContent = `${m}:${String(sec).padStart(2, "0")}`;
  el.classList.toggle("low", left <= 60000);
  if (left === 0) submitExam();
}

function renderExamQuestion() {
  const q = exam.questions[exam.index];
  document.getElementById("exam-where").textContent =
    `${exam.section.label} · ${exam.index + 1}/${exam.questions.length}`;
  document.getElementById("exam-mondai").textContent = `問題${q.mondai.n}　${q.mondai.ja}`;
  document.getElementById("exam-instruction").textContent = q.mondai.instruction;

  const body = document.getElementById("exam-body");
  body.innerHTML = "";

  if (q.context) {
    const box = document.createElement("div");
    box.className = q.context.pre ? "exam-context pre" : "exam-context";
    if (q.context.title) {
      const h = document.createElement("p");
      h.className = "exam-context-title";
      h.textContent = q.context.title;
      box.append(h);
    }
    const t = document.createElement("p");
    t.lang = "ja";
    t.textContent = q.context.body;
    box.append(t);
    body.append(box);
  }

  if (q.speech) {
    const row = document.createElement("div");
    row.className = "exam-audio";
    const play = document.createElement("button");
    play.className = "btn replay-btn";
    const left = () => MAX_REPLAYS - Math.max(0, exam.played[exam.index] - 1);
    const paint = () => {
      const n = left();
      play.textContent = exam.played[exam.index] === 0 ? "🔊 듣기" : `🔊 다시 듣기 (${n}회)`;
      play.disabled = exam.played[exam.index] > 0 && n <= 0;
    };
    play.addEventListener("click", () => {
      if (exam.played[exam.index] > 0 && left() <= 0) return;
      exam.played[exam.index] += 1;
      speak(q.speech, SPEECH_RATE);
      paint();
    });
    paint();
    row.append(play);
    body.append(row);
    if (!examSpeechAvailable()) {
      const fallback = document.createElement("p");
      fallback.className = "exam-fallback";
      fallback.lang = "ja";
      fallback.textContent = q.transcript || q.speech;
      body.append(fallback);
    } else if (exam.played[exam.index] === 0) {
      exam.played[exam.index] = 1;
      speak(q.speech, SPEECH_RATE);
      paint();
    }
  }

  if (q.prompt) {
    const p = document.createElement("p");
    p.className = `exam-prompt${q.promptClass === "big" ? " big" : ""}`;
    p.lang = "ja";
    const at = q.target ? q.prompt.indexOf(q.target) : -1;
    if (at >= 0) {
      const u = document.createElement("u");
      u.className = "exam-target";
      u.textContent = q.target;
      p.append(q.prompt.slice(0, at), u, q.prompt.slice(at + q.target.length));
    } else {
      p.textContent = q.prompt;
    }
    body.append(p);
  }
  if (q.sub) {
    const sub = document.createElement("p");
    sub.className = "exam-sub";
    sub.textContent = q.sub;
    body.append(sub);
  }

  const list = document.createElement("div");
  list.className = `exam-choices${q.stacked ? " stacked" : ""}`;
  list.lang = "ja";
  q.choices.forEach((choice, i) => {
    const btn = document.createElement("button");
    btn.className = "choice-btn exam-choice";
    if (exam.answers[exam.index] === choice) btn.classList.add("picked");
    btn.innerHTML = `<span class="exam-num">${i + 1}</span>`;
    // Spoken choices: the sheet carries only the number, as on the real paper —
    // unless there is no voice, in which case the transcript above has the text.
    if (!q.audioChoices || !examSpeechAvailable()) btn.append(document.createTextNode(choice));
    else btn.classList.add("audio-choice");
    btn.addEventListener("click", () => {
      exam.answers[exam.index] = choice;
      renderExamQuestion();
    });
    list.append(btn);
  });
  body.append(list);

  document.getElementById("exam-prev").disabled = exam.index === 0;
  document.getElementById("exam-next").disabled = exam.index === exam.questions.length - 1;
  const unanswered = exam.answers.filter((a) => a === null).length;
  document.getElementById("exam-submit").textContent =
    unanswered ? `답안 제출 (${unanswered}문항 미표기)` : "답안 제출";
}

function examGo(delta) {
  const next = exam.index + delta;
  if (next < 0 || next >= exam.questions.length) return;
  exam.index = next;
  renderExamQuestion();
}

function submitExam() {
  if (exam.timer) clearInterval(exam.timer);
  exam.timer = null;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  let correct = 0;
  const byMondai = {};
  exam.questions.forEach((q, i) => {
    const right = exam.answers[i] === q.answer;
    if (right) correct += 1;
    if (right) byMondai[q.mondai.n] = (byMondai[q.mondai.n] || 0) + 1;
    // The five もんだい drawn from the quiz files feed the same Leitner schedule
    // the 쪽지 공부 does — a word you missed under exam conditions is exactly a
    // word to see again tomorrow. The exam-only formats have no key and are
    // skipped, which is why reviewKey is set rather than inferred.
    if (q.reviewType && q.reviewKey) recordAnswerOutcome(q.reviewType, q.reviewKey, right);
  });
  const store = examStore();
  store[exam.section.id] = { correct, total: exam.questions.length, at: todayStr(), byMondai };
  try {
    localStorage.setItem((exam.set || currentExamSet()).storeKey, JSON.stringify(store));
  } catch {
    /* a full or blocked localStorage must not lose the result on screen */
  }
  document.getElementById("exam-play").hidden = true;
  document.getElementById("exam-result").hidden = false;
  renderExamResult(correct);
}

function renderExamResult(correct) {
  const host = document.getElementById("exam-score");
  host.innerHTML = "";
  const head = document.createElement("p");
  head.className = "exam-raw";
  head.textContent = `${exam.section.label} — ${correct}/${exam.questions.length}문항`;
  host.append(head);

  const byMondai = document.createElement("ul");
  byMondai.className = "exam-breakdown";
  for (const m of exam.section.mondai) {
    const qs = exam.questions.filter((q) => q.mondai.n === m.n);
    const got = qs.filter((q, i) => exam.answers[exam.questions.indexOf(q)] === q.answer).length;
    const li = document.createElement("li");
    li.textContent = `問題${m.n} ${m.ko} — ${got}/${qs.length}`;
    if (got / qs.length < 0.5) li.classList.add("weak");
    byMondai.append(li);
  }
  host.append(byMondai);

  const set = exam.set || currentExamSet();
  const blocks = examBlockScore(examStore(set), set);
  const total = blocks.reduce((a, b) => a + b.score, 0);
  const max = blocks.reduce((a, b) => a + b.max, 0);
  const scale = document.createElement("div");
  scale.className = "exam-scale";
  scale.innerHTML =
    blocks
      .map(
        (b) =>
          `<p>${b.label} <strong>${b.score}</strong>/${b.max}${b.complete ? "" : " <em>(미응시 교시 포함)</em>"}${b.complete && b.score < set.passBlock ? " <em class='exam-fail'>기준점 미달</em>" : ""}</p>`
      )
      .join("") + `<p class="exam-total">합계 <strong>${total}</strong> / ${max}　(합격 ${set.passTotal}점, 구분별 ${set.passBlock}점)</p>`;
  host.append(scale);
}

function renderExamReview() {
  const host = document.getElementById("exam-review-list");
  host.innerHTML = "";
  exam.questions.forEach((q, i) => {
    const right = exam.answers[i] === q.answer;
    const card = document.createElement("div");
    card.className = `card exam-review-item ${right ? "ok" : "ng"}`;
    const head = document.createElement("p");
    head.className = "exam-review-head";
    head.textContent = `${i + 1}. 問題${q.mondai.n} ${q.mondai.ko} — ${right ? "정답" : "오답"}`;
    card.append(head);
    if (q.context) {
      const ctx = document.createElement("p");
      ctx.className = q.context.pre ? "exam-context pre" : "exam-context";
      ctx.lang = "ja";
      ctx.textContent = q.context.body;
      card.append(ctx);
    }
    if (q.transcript || (q.speech && !q.prompt)) {
      const tr = document.createElement("p");
      tr.className = "exam-transcript";
      tr.lang = "ja";
      tr.textContent = q.transcript || q.speech;
      card.append(tr);
    }
    if (q.prompt) {
      const p = document.createElement("p");
      p.className = "exam-review-prompt";
      p.lang = "ja";
      p.textContent = q.prompt;
      card.append(p);
    }
    const ans = document.createElement("p");
    ans.className = "exam-review-answer";
    ans.lang = "ja";
    ans.textContent = right
      ? `정답 ${q.answer}`
      : `정답 ${q.answer}　/　내 답 ${exam.answers[i] === null ? "(무표기)" : exam.answers[i]}`;
    card.append(ans);
    if (q.note) {
      const note = document.createElement("p");
      note.className = "exam-review-note";
      note.lang = "ja";
      note.textContent = q.note;
      card.append(note);
    }
    host.append(card);
  });
  host.hidden = false;
}

function setupExam() {
  document.getElementById("exam-prev").addEventListener("click", () => examGo(-1));
  document.getElementById("exam-next").addEventListener("click", () => examGo(1));
  document.getElementById("exam-submit").addEventListener("click", submitExam);
  document.getElementById("exam-quit").addEventListener("click", () => {
    if (exam.timer) clearInterval(exam.timer);
    exam.timer = null;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    document.getElementById("exam-play").hidden = true;
    document.getElementById("exam-start").hidden = false;
    renderExamStart();
  });
  document.getElementById("exam-review").addEventListener("click", renderExamReview);
  document.getElementById("exam-back").addEventListener("click", () => {
    document.getElementById("exam-result").hidden = true;
    document.getElementById("exam-review-list").hidden = true;
    document.getElementById("exam-start").hidden = false;
    renderExamStart();
  });
}

// ---------- 홈 · 일정 ----------
// 2026-12-22 ("일정 탭을 만들어두고 시험일정들과 디데이 … 메인페이지도 만들어서
// 시험접수 디데이, 시험일 디데이, 내 학습 스케쥴"). 홈 is the first screen: the
// next exam and its registration window as D-days, where the study plan stands
// today, and what is coming up. 일정 is the full roadmap behind it.
//
// Three sources, none duplicated: data/levels.json (exam dates, already the
// topbar's source), data/schedule.json (the suggested study phases — authored
// and labelled 제안, not a fact), and the owner's own entries, which are
// personal and so live in localStorage only (MY_SCHEDULE_KEY, not per level:
// a dentist appointment is not an N3 fact).
const MY_SCHEDULE_KEY = "jlpt_my_schedule";

function loadMySchedule() {
  try {
    const list = JSON.parse(localStorage.getItem(MY_SCHEDULE_KEY) || "[]");
    return Array.isArray(list) ? list.filter((e) => e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.text) : [];
  } catch {
    return [];
  }
}
function saveMySchedule(list) {
  try {
    localStorage.setItem(MY_SCHEDULE_KEY, JSON.stringify(list));
  } catch {
    /* a blocked localStorage must not break the page */
  }
}

function ddayText(dateStr) {
  const n = daysUntil(dateStr);
  return n > 0 ? `D-${n}` : n === 0 ? "D-day" : `D+${-n}`;
}
function shortDate(dateStr) {
  return `${Number(dateStr.slice(5, 7))}/${Number(dateStr.slice(8))}`;
}
function rangeText(a, b) {
  return `${a.replace(/-/g, ".")} ~ ${shortDate(b)}`;
}

function currentPhase(schedule, today) {
  return schedule.phases.find((p) => p.start <= today && today <= p.end) || null;
}

// Every dated thing in one list: exam days, registration windows, phase starts
// and the owner's entries. Home shows the next few, 일정 does not need it.
function upcomingEvents(levels, schedule, mine, today) {
  const ev = [];
  for (const l of levels) {
    if (l.registration) {
      const tag = l.registration.confirmed ? "" : " (예상)";
      ev.push({ date: l.registration.start, text: `${l.label} 접수 시작${tag}`, kind: "reg" });
      ev.push({ date: l.registration.end, text: `${l.label} 접수 마감${tag}`, kind: "reg" });
    }
    ev.push({ date: l.examDate, text: `${l.label} 시험${l.examConfirmed ? "" : " (예정)"}`, kind: "exam" });
  }
  for (const p of schedule.phases) ev.push({ date: p.start, text: `학습 단계: ${p.name}`, kind: "phase" });
  for (const m of mine) ev.push({ date: m.date, text: m.text, kind: "mine" });
  return ev.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

function eventRow(e) {
  const li = document.createElement("li");
  li.className = `event event-${e.kind}`;
  const d = document.createElement("span");
  d.className = "event-dday";
  d.textContent = ddayText(e.date);
  const t = document.createElement("span");
  t.className = "event-text";
  t.textContent = `${shortDate(e.date)} · ${e.text}`;
  li.append(d, t);
  return li;
}

async function loadHomeData() {
  const [levels, schedule] = await Promise.all([loadJson("data/levels.json"), loadJson("data/schedule.json")]);
  return { levels, schedule };
}

async function renderHome() {
  const { levels, schedule } = await loadHomeData();
  const today = todayStr();
  const next = nextExam(levels, today);

  const tiles = document.getElementById("home-ddays");
  tiles.innerHTML = "";
  const tile = (label, big, sub) => {
    const t = document.createElement("div");
    t.className = "dday-tile";
    t.innerHTML = `<p class="dday-label"></p><p class="dday-big"></p><p class="dday-sub"></p>`;
    t.querySelector(".dday-label").textContent = label;
    t.querySelector(".dday-big").textContent = big;
    t.querySelector(".dday-sub").textContent = sub;
    tiles.append(t);
  };
  if (next) {
    tile(`${next.label} 시험`, ddayText(next.examDate), `${next.examDate.replace(/-/g, ".")}${next.examConfirmed ? "" : " 예정"}`);
    const reg = next.registration;
    if (reg && today <= reg.end) {
      const open = today >= reg.start;
      tile(open ? `${next.label} 접수 마감` : `${next.label} 접수 시작`, ddayText(open ? reg.end : reg.start),
        `${shortDate(reg.start)}~${shortDate(reg.end)}${reg.confirmed ? "" : " 예상"}`);
    }
  } else {
    tile("시험", "—", "예정된 시험이 없습니다");
  }

  const phase = currentPhase(schedule, today);
  const box = document.getElementById("home-phase");
  box.innerHTML = "";
  if (phase) {
    const h = document.createElement("p");
    h.className = "phase-name";
    h.textContent = `${phase.name} · ${shortDate(phase.start)}~${shortDate(phase.end)} (남은 ${daysUntil(phase.end) + 1}일)`;
    const ul = document.createElement("ul");
    ul.className = "phase-goals";
    phase.goals.forEach((g) => {
      const li = document.createElement("li");
      li.textContent = g;
      ul.append(li);
    });
    box.append(h, ul);
  } else {
    box.textContent = "지금 진행 중인 학습 단계가 없습니다.";
  }
  const routine = schedule.routine && schedule.routine[(new Date(`${today}T00:00:00`).getDay() + 6) % 7];
  const rEl = document.getElementById("home-routine");
  rEl.textContent = routine ? `오늘 ${dayLabel(today)}: ${routine}` : "";
  rEl.hidden = !routine;

  const list = document.getElementById("home-upcoming");
  list.innerHTML = "";
  upcomingEvents(levels, schedule, loadMySchedule(), today).slice(0, 5).forEach((e) => list.append(eventRow(e)));
}

async function renderSchedule() {
  const { levels, schedule } = await loadHomeData();
  const today = todayStr();

  const road = document.getElementById("schedule-roadmap");
  road.innerHTML = "";
  for (const l of levels) {
    const done = l.examDate < today;
    const card = document.createElement("div");
    card.className = `road-item${done ? " done" : ""}${nextExam(levels, today) === l ? " next" : ""}`;
    const reg = l.registration;
    const regState = !reg ? "" : today < reg.start ? `시작 ${ddayText(reg.start)}` : today <= reg.end ? `접수 중 · 마감 ${ddayText(reg.end)}` : "마감";
    card.innerHTML = `<div class="road-head"><strong></strong><span class="road-dday"></span></div>
      <p class="road-line road-exam"></p><p class="road-line road-reg"></p>`;
    card.querySelector("strong").textContent = l.label;
    card.querySelector(".road-dday").textContent = done ? "응시 완료" : ddayText(l.examDate);
    card.querySelector(".road-exam").textContent = `시험일 ${l.examDate.replace(/-/g, ".")}${l.examConfirmed ? " (확정)" : " (예정 · 공식 공지 전)"}`;
    card.querySelector(".road-reg").textContent = reg
      ? `접수 ${rangeText(reg.start, reg.end)}${reg.confirmed ? " (확정)" : " (작년 기준 예상)"}${done ? "" : ` · ${regState}`}`
      : "";
    road.append(card);
  }

  const phases = document.getElementById("schedule-phases");
  phases.innerHTML = "";
  document.getElementById("schedule-plan-title").textContent = schedule.title;
  document.getElementById("schedule-plan-note").textContent = schedule.note;
  for (const p of schedule.phases) {
    const li = document.createElement("li");
    const state = p.end < today ? "past" : p.start <= today ? "now" : "future";
    li.className = `phase ${state}`;
    li.innerHTML = `<p class="phase-name"></p><p class="phase-goals-line"></p>`;
    li.querySelector(".phase-name").textContent = `${state === "now" ? "▶ " : ""}${p.name} · ${shortDate(p.start)}~${shortDate(p.end)}`;
    li.querySelector(".phase-goals-line").textContent = p.goals.join(" / ");
    phases.append(li);
  }
  renderMySchedule();
}

function renderMySchedule() {
  const today = todayStr();
  const list = document.getElementById("my-schedule-list");
  list.innerHTML = "";
  const mine = loadMySchedule().sort((a, b) => a.date.localeCompare(b.date));
  if (!mine.length) {
    const li = document.createElement("li");
    li.className = "my-empty";
    li.textContent = "아직 넣은 일정이 없습니다. 위에서 날짜와 할 일을 넣어 보세요.";
    list.append(li);
    return;
  }
  for (const m of mine) {
    const li = eventRow({ ...m, kind: "mine" });
    if (m.date < today) li.classList.add("past");
    const del = document.createElement("button");
    del.type = "button";
    del.className = "my-del";
    del.textContent = "삭제";
    del.setAttribute("aria-label", `${m.text} 삭제`);
    del.addEventListener("click", () => {
      saveMySchedule(loadMySchedule().filter((e) => e.id !== m.id));
      renderMySchedule();
    });
    li.append(del);
    list.append(li);
  }
}

function setupSchedule() {
  const form = document.getElementById("my-schedule-form");
  const dateEl = document.getElementById("my-schedule-date");
  dateEl.value = todayStr();
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = document.getElementById("my-schedule-text").value.trim();
    const date = dateEl.value;
    if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const list = loadMySchedule();
    list.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, date, text });
    saveMySchedule(list);
    document.getElementById("my-schedule-text").value = "";
    renderMySchedule();
  });
  document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.goto)));
}

// ---------- Init ----------
async function init() {
  setupTabs();
  setupQuiz();
  setupRadicalMask();
  setupExam();
  setupWriting();
  setupCards();
  setupSchedule();
  showTab(location.hash.slice(1));
  const [plan, levels] = await Promise.all([levelJson("plan"), loadJson("data/levels.json")]);
  renderTopbar(plan, levels);
}

init();
