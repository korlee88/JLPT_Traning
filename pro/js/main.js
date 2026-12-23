import {
  LEVELS, TYPE_LABEL, PRACTICE_GROUPS, dayKey, daysBetween, streak, schedule, previewLabel, cardQueue, cardCounts,
  gradeQuestion, isWrongNote, pickPractice, assembleMock, scoreMock, rubyHtml, escapeHtml, shuffled, addDays,
} from "./core.js";
import { createStore, levelState } from "./store.js";
import { speak, stop as stopSpeech, ttsSupported, hasJapaneseVoice } from "./tts.js";

export const APP_NAME = "JLPT 데일리";
export const APP_VERSION = "0.9.0";

const store = createStore();
const S = () => store.get();
const app = document.getElementById("app");
const contentCache = {};
let session = null; // running practice / mock / card session (memory only)

// ---------- tiny helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = escapeHtml;
const R = rubyHtml;
function toast(msg) {
  document.querySelector(".toast")?.remove();
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg; t.setAttribute("role", "status");
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}
function ask(message, { ok = "확인", cancel = "취소", danger = false } = {}) {
  // In-page dialog: works in sandboxed frames where window.confirm is blocked.
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "modal";
    wrap.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true"><p>${esc(message)}</p><div class="row" style="gap:8px"><button class="btn ghost" data-a="0" style="flex:1">${esc(cancel)}</button><button class="btn ${danger ? "danger" : ""}" data-a="1" style="flex:1">${esc(ok)}</button></div></div>`;
    const done = (v) => { wrap.remove(); resolve(v); };
    wrap.addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (b) done(b.dataset.a === "1"); else if (e.target === wrap) done(false); });
    document.body.appendChild(wrap);
    wrap.querySelector('[data-a="1"]').focus();
  });
}
const ICON = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
  cards: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="14" height="14" rx="2"/><path d="M7 3h12a2 2 0 0 1 2 2v12"/></svg>',
  quiz: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><circle cx="12" cy="17.5" r=".6" fill="currentColor"/></svg>',
  exam: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l1 2h3v15H5V6h3z"/><path d="M9 12l2 2 4-4"/></svg>',
  me: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  speaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
};

async function loadContent(level) {
  if (contentCache[level]) return contentCache[level];
  const res = await fetch(`content/${level}.json`);
  if (!res.ok) throw new Error(`콘텐츠를 불러오지 못했어요 (${level})`);
  const c = await res.json();
  c.passageById = Object.fromEntries(c.passages.map((p) => [p.id, p]));
  c.questionById = Object.fromEntries(c.questions.map((q) => [q.id, q]));
  contentCache[level] = c;
  return c;
}

// ---------- theme / settings side effects ----------
function applySettings() {
  const st = S().settings;
  const dark = st.theme === "dark" || (st.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#121019" : "#f6f5fb");
  document.body.classList.toggle("no-furigana", !st.furigana);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applySettings);

// ---------- shell ----------
function shell({ title, back, actions = "", nav = true, body }) {
  const tab = (location.hash.split("/")[1] || "").split("?")[0];
  const navItem = (href, key, icon, label) =>
    `<a href="#/${href}" ${key === (tab || "home") ? 'aria-current="page"' : ""}>${ICON[icon]}<span>${label}</span></a>`;
  app.innerHTML = `
    <header class="topbar">
      ${back ? `<button class="icon-btn" data-back="${esc(back)}" aria-label="뒤로">${ICON.back}</button>` : ""}
      <h1>${title}</h1>${actions}
    </header>
    <main class="page stack">${body}</main>
    ${nav ? `<nav class="nav" aria-label="주 메뉴"><div class="nav-inner">
      ${navItem("", "home", "home", "홈")}
      ${navItem("cards", "cards", "cards", "단어")}
      ${navItem("practice", "practice", "quiz", "문제")}
      ${navItem("mock", "mock", "exam", "모의고사")}
      ${navItem("stats", "stats", "me", "기록")}
    </div></nav>` : ""}`;
  app.querySelector("[data-back]")?.addEventListener("click", async (e) => {
    const to = e.currentTarget.dataset.back;
    if (session && session.kind === "exam" && session.phase !== "result" && !(await ask("모의고사를 그만둘까요? 이번 응시는 기록되지 않아요.", { ok: "그만두기", cancel: "계속 풀기" }))) return;
    endSession();
    location.hash = to;
  });
  window.scrollTo(0, 0);
}
function endSession() {
  stopSpeech();
  if (session?.timer) clearInterval(session.timer);
  session = null;
}

// ---------- router ----------
const routes = {
  "": viewHome,
  onboarding: viewOnboarding,
  cards: viewCards,
  study: viewStudy,
  words: viewWords,
  kana: viewKana,
  practice: viewPractice,
  run: viewRun,
  review: viewReview,
  mock: viewMock,
  exam: viewExam,
  stats: viewStats,
  settings: viewSettings,
  about: viewAbout,
};
async function route() {
  const [path, query] = (location.hash.replace(/^#\/?/, "") || "").split("?");
  const [name, ...rest] = path.split("/");
  const params = Object.fromEntries(new URLSearchParams(query || ""));
  if (!S().settings.onboarded && name !== "onboarding" && name !== "about") { location.hash = "#/onboarding"; return; }
  if (session && !["study", "run", "exam"].includes(name)) endSession();
  const view = routes[name] || viewHome;
  try { await view(params, rest); }
  catch (e) {
    console.error(e);
    shell({ title: "문제가 생겼어요", body: `<div class="card"><p>${esc(e.message)}</p><a class="btn block" href="#/">홈으로</a></div>` });
  }
}
window.addEventListener("hashchange", route);

// ---------- onboarding ----------
function viewOnboarding() {
  const st = S().settings;
  const draft = { level: st.level, dailyNew: st.dailyNew, examDate: st.examDate };
  const levelBtns = () => Object.entries(LEVELS).map(([id, l]) =>
    `<button data-level="${id}" aria-pressed="${draft.level === id}"><b>${l.label}</b><span>${l.desc}</span></button>`).join("");
  const goalBtns = () => [5, 10, 20, 30].map((n) =>
    `<button data-goal="${n}" aria-pressed="${draft.dailyNew === n}">${n}개</button>`).join("");
  shell({
    title: "", nav: false,
    body: `
      <div class="center" style="padding:24px 0 8px">
        <div style="font-size:44px">🌸</div>
        <h2 style="margin:8px 0 4px;font-size:24px">${APP_NAME}</h2>
        <p class="muted" style="margin:0">하루 15분, 단어·문제·모의고사로 JLPT 합격까지</p>
      </div>
      <div class="card stack">
        <h3>목표 급수</h3>
        <div class="level-pick" id="lv">${levelBtns()}</div>
        <p class="tiny">N5·N4는 단어 카드와 전 영역 문제, N3는 실전 모의고사 1회분이 들어 있어요.</p>
      </div>
      <div class="card stack">
        <h3>하루 새 단어</h3>
        <div class="seg" id="goal">${goalBtns()}</div>
        <p class="tiny">복습 카드는 이와 별도로 그날 나와야 할 만큼 나와요.</p>
      </div>
      <div class="card stack">
        <h3>시험일</h3>
        <div class="field"><input type="date" id="exam" value="${esc(draft.examDate)}"></div>
        <p class="tiny">JLPT는 보통 7월·12월 첫째 일요일에 치러요. 접수 일정은 JLPT 공식 사이트에서 확인하세요.</p>
      </div>
      <button class="btn block" id="start">시작하기</button>
      <p class="tiny center">학습 기록은 이 기기에만 저장되고 어디에도 전송되지 않아요.</p>`,
  });
  $("#lv").addEventListener("click", (e) => {
    const b = e.target.closest("[data-level]"); if (!b) return;
    draft.level = b.dataset.level; $("#lv").innerHTML = levelBtns();
  });
  $("#goal").addEventListener("click", (e) => {
    const b = e.target.closest("[data-goal]"); if (!b) return;
    draft.dailyNew = +b.dataset.goal; $("#goal").innerHTML = goalBtns();
  });
  $("#start").addEventListener("click", () => {
    Object.assign(S().settings, draft, { examDate: $("#exam").value || st.examDate, onboarded: true });
    store.save(true);
    location.hash = "#/";
  });
}

// ---------- home ----------
async function viewHome() {
  const st = S().settings, lv = LEVELS[st.level];
  const c = await loadContent(st.level);
  const ls = store.level();
  const today = dayKey();
  const counts = cardCounts(c.cards, ls.cards);
  const newToday = ls.newByDay[today] || 0;
  const q = cardQueue(c.cards, ls.cards, { newLimit: st.dailyNew, newDoneToday: newToday });
  const act = S().activity[today] || { cards: 0, questions: 0, correct: 0 };
  const wrongCount = c.questions.filter((x) => isWrongNote(ls.q[x.id])).length;
  const dday = st.examDate ? daysBetween(today, st.examDate) : null;
  const goalTotal = (c.cards.length ? st.dailyNew : 0) + st.dailyQuestions;
  const done = Math.min(goalTotal, Math.min(newToday, st.dailyNew) + Math.min(act.questions, st.dailyQuestions));
  const pct = goalTotal ? Math.round((done / goalTotal) * 100) : 0;
  const str = streak(S().activity, today);
  const lastMock = ls.mocks[ls.mocks.length - 1];
  shell({
    title: `${lv.label} <span class="chip" style="vertical-align:middle;margin-left:4px">${dday !== null && dday >= 0 ? `D-${dday}` : "시험일 미정"}</span>`,
    actions: `<a class="icon-btn" href="#/settings" aria-label="설정">${ICON.gear}</a>`,
    body: `
      <section class="hero stack">
        <div class="row between"><span class="label">오늘의 목표</span><span class="chip">🔥 ${str}일 연속</span></div>
        <div class="big">${pct >= 100 ? "오늘 목표 달성! 🎉" : `${done} / ${goalTotal}`}</div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="small" style="opacity:.9">${c.cards.length ? `복습 ${q.due.length}장 · 새 단어 ${q.fresh.length}장 · ` : ""}문제 ${Math.max(0, st.dailyQuestions - act.questions)}개 남음</div>
        <button class="btn block" id="go-today">${pct >= 100 ? "더 공부하기" : "오늘 학습 시작"}</button>
      </section>
      <div class="grid2">
        ${c.cards.length ? `<a class="tile" href="#/study"><span class="ico">🃏</span><b>단어 카드</b><span>복습 ${counts.due} · 새 단어 ${q.fresh.length}</span></a>` : ""}
        <a class="tile" href="#/practice"><span class="ico">✏️</span><b>유형별 문제</b><span>${c.questions.length.toLocaleString()}문항</span></a>
        <a class="tile" href="#/review"><span class="ico">📕</span><b>오답 노트</b><span>${wrongCount ? `다시 볼 문제 ${wrongCount}개` : "아직 없어요"}</span></a>
        <a class="tile" href="#/mock"><span class="ico">⏱️</span><b>모의고사</b><span>${lastMock ? `최근 ${lastMock.total}점 / ${lastMock.max}` : "실전처럼 풀어 보기"}</span></a>
        ${c.kana ? `<a class="tile" href="#/kana"><span class="ico">あ</span><b>가나 연습</b><span>히라가나·가타카나</span></a>` : ""}
        ${c.cards.length ? `<a class="tile" href="#/words"><span class="ico">📚</span><b>단어장</b><span>${c.cards.length}개 · 검색</span></a>` : ""}
      </div>
      ${c.cards.length ? `<div class="card">
        <div class="row between"><h3>단어 진도</h3><span class="tiny">전체 ${c.cards.length}</span></div>
        <div class="grid3" style="margin-top:8px">
          <div class="stat"><b>${counts.learning + counts.young}</b><span>익히는 중</span></div>
          <div class="stat"><b>${counts.mature}</b><span>장기 기억</span></div>
          <div class="stat"><b>${counts.new}</b><span>아직 안 본 단어</span></div>
        </div>
      </div>` : ""}
      <p class="tiny center">${APP_NAME} ${APP_VERSION} · 문항은 모두 창작 문항이며 실제 기출이 아니에요.</p>`,
  });
  $("#go-today").addEventListener("click", () => {
    if (c.cards.length && (q.due.length || q.fresh.length)) location.hash = "#/study?then=quiz";
    else location.hash = `#/run?mode=smart&count=${st.dailyQuestions}`;
  });
}

// ---------- vocabulary cards ----------
async function viewCards() {
  const st = S().settings;
  const c = await loadContent(st.level);
  const ls = store.level();
  if (!c.cards.length) {
    shell({ title: "단어", body: `<div class="card empty"><div class="big">📦</div><p>${LEVELS[st.level].label}는 아직 단어 카드가 없어요.<br>모의고사와 문제로 공부할 수 있어요.</p><a class="btn" href="#/settings">급수 바꾸기</a></div>` });
    return;
  }
  const counts = cardCounts(c.cards, ls.cards);
  const q = cardQueue(c.cards, ls.cards, { newLimit: st.dailyNew, newDoneToday: ls.newByDay[dayKey()] || 0 });
  shell({
    title: "단어",
    body: `
      <div class="card stack">
        <div class="row between"><h2>오늘의 카드</h2><span class="chip">${q.due.length + q.fresh.length}장</span></div>
        <p class="muted small" style="margin:0">잊을 때쯤 다시 보여 주는 간격 반복 방식이에요. 기억난 정도를 솔직하게 고를수록 정확해져요.</p>
        <div class="grid3">
          <div class="stat"><b>${q.due.length}</b><span>복습</span></div>
          <div class="stat"><b>${q.fresh.length}</b><span>새 단어</span></div>
          <div class="stat"><b>${counts.mature}</b><span>장기 기억</span></div>
        </div>
        <a class="btn block" href="#/study" ${q.due.length + q.fresh.length ? "" : 'aria-disabled="true"'}>${q.due.length + q.fresh.length ? "카드 시작" : "오늘 카드 끝! 더 하려면 아래"}</a>
        ${q.due.length + q.fresh.length ? "" : `<a class="btn ghost block" href="#/study?extra=10">새 단어 10장 더</a>`}
      </div>
      <div class="list">
        <a href="#/words" class="chev"><span class="grow"><b>단어장</b><div class="sub">전체 ${c.cards.length}개 · 검색·발음 듣기</div></span></a>
        ${c.kanji.length ? `<a href="#/words?kanji=1" class="chev"><span class="grow"><b>한자 카드</b><div class="sub">${c.kanji.length}자 · 음독·훈독</div></span></a>` : ""}
        ${c.kana ? `<a href="#/kana" class="chev"><span class="grow"><b>가나 연습</b><div class="sub">히라가나·가타카나 읽기</div></span></a>` : ""}
      </div>`,
  });
}

async function viewStudy(params) {
  const st = S().settings;
  const c = await loadContent(st.level);
  const ls = store.level();
  const today = dayKey();
  if (!session || session.kind !== "cards") {
    const extra = +params.extra || 0;
    const q = cardQueue(c.cards, ls.cards, { newLimit: st.dailyNew + extra, newDoneToday: ls.newByDay[today] || 0 });
    const queue = [...q.due, ...q.fresh].map((card) => card.id);
    session = { kind: "cards", queue, done: 0, total: queue.length, again: 0, then: params.then, start: Date.now() };
  }
  const s = session;
  if (!s.queue.length) {
    const nextQuiz = s.then === "quiz";
    endSession();
    shell({
      title: "카드 완료", back: "#/", nav: false,
      body: `<div class="card center stack" style="padding:28px 16px">
        <div style="font-size:48px">✅</div>
        <h2>오늘 카드를 다 봤어요</h2>
        <p class="muted">${s.total}장 학습 · 다시 본 카드 ${s.again}장</p>
        ${nextQuiz ? `<a class="btn block" href="#/run?mode=smart&count=${st.dailyQuestions}">이어서 오늘의 문제 ${st.dailyQuestions}개</a>` : ""}
        <a class="btn ${nextQuiz ? "ghost" : ""} block" href="#/">홈으로</a></div>`,
    });
    return;
  }
  const card = c.cards.find((x) => x.id === s.queue[0]);
  const state = ls.cards[card.id];
  const isNew = !state || state.s === 0;
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
  shell({
    title: "", back: "#/cards", nav: false,
    actions: `<span class="tiny" style="flex:1">${s.queue.length}장 남음</span>`,
    body: `
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="flash" id="flash" role="button" tabindex="0" aria-label="카드 뒤집기">
        <span class="badge chip ${isNew ? "" : "ok"}">${isNew ? "새 단어" : "복습"}</span>
        ${ttsSupported() ? `<button class="icon-btn speak" id="say" aria-label="발음 듣기">${ICON.speaker}</button>` : ""}
        <div class="word">${esc(card.word)}</div>
        <div id="back" class="hidden" style="width:100%">
          ${card.reading !== card.word ? `<div class="reading">${esc(card.reading)}</div>` : ""}
          <div class="meaning">${esc(card.meaning)}</div>
          ${card.ex ? `<div class="ex"><div class="jp">${R(card.ex)}</div><div class="muted small">${esc(card.exKo || "")}</div></div>` : ""}
        </div>
        <div id="hint" class="tiny" style="margin-top:18px">탭해서 뜻 보기</div>
      </div>
      <div id="grade-area" class="hidden">
        <div class="grades">
          ${["다시", "어려움", "알맞음", "쉬움"].map((label, g) => `<button class="g${g}" data-g="${g}">${label}<small>${previewLabel(state, g)}</small></button>`).join("")}
        </div>
      </div>
      <button class="btn block" id="reveal">정답 보기</button>`,
  });
  const reveal = () => {
    $("#back").classList.remove("hidden"); $("#hint").classList.add("hidden");
    $("#reveal").classList.add("hidden"); $("#grade-area").classList.remove("hidden");
    if (st.autoSpeak) speak(card.reading, { rate: st.ttsRate });
  };
  $("#flash").addEventListener("click", (e) => { if (!e.target.closest("#say")) reveal(); });
  $("#reveal").addEventListener("click", reveal);
  $("#say")?.addEventListener("click", () => speak(card.reading, { rate: st.ttsRate }));
  $("#grade-area").addEventListener("click", (e) => {
    const b = e.target.closest("[data-g]"); if (!b) return;
    const g = +b.dataset.g;
    const next = schedule(state, g);
    ls.cards[card.id] = next;
    if (isNew) ls.newByDay[today] = (ls.newByDay[today] || 0) + 1;
    store.logActivity("card", { ms: Date.now() - (s.cardStart || s.start) });
    s.cardStart = Date.now();
    s.queue.shift();
    if (next.s === 1 || next.s === 3) { s.queue.splice(Math.min(s.queue.length, 4), 0, card.id); if (g === 0) s.again++; }
    else s.done++;
    s.total = s.done + s.queue.length;
    store.save();
    viewStudy(params);
  });
  document.onkeydown = (e) => {
    if (location.hash.indexOf("#/study") !== 0) { document.onkeydown = null; return; }
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (!$("#grade-area").classList.contains("hidden")) return; reveal(); }
    if (["1", "2", "3", "4"].includes(e.key) && !$("#grade-area").classList.contains("hidden")) $(`[data-g="${+e.key - 1}"]`).click();
  };
}

async function viewWords(params) {
  const st = S().settings;
  const c = await loadContent(st.level);
  const ls = store.level();
  const kanjiMode = params.kanji === "1";
  const items = kanjiMode ? c.kanji : c.cards;
  shell({
    title: kanjiMode ? "한자 카드" : "단어장", back: "#/cards",
    body: `
      <input type="search" id="q" placeholder="${kanjiMode ? "한자·뜻으로 검색" : "단어·읽기·뜻으로 검색"}" style="width:100%;min-height:46px;border-radius:12px;border:1.5px solid var(--line);padding:0 14px;background:var(--surface)">
      <div class="list" id="list"></div>`,
  });
  const render = (term = "") => {
    const t = term.trim();
    const rows = items.filter((x) => !t || Object.values(x).some((v) => String(v).includes(t))).slice(0, 200);
    $("#list").innerHTML = rows.length ? rows.map((x) => kanjiMode
      ? `<div><span class="jp" style="font-size:30px;width:44px;text-align:center">${esc(x.char)}</span><span class="grow"><b>${esc(x.meaning)}</b><div class="sub jp">음: ${esc((x.on || []).join("、") || "—")} · 훈: ${esc((x.kun || []).join("、") || "—")}</div>${x.note ? `<div class="sub">${esc(x.note)}</div>` : ""}</span></div>`
      : `<button data-say="${esc(x.reading)}"><span class="grow"><b class="jp">${esc(x.word)}</b> <span class="sub jp">${x.reading !== x.word ? esc(x.reading) : ""}</span><div class="sub">${esc(x.meaning)}</div></span>${ls.cards[x.id]?.ivl >= 21 ? '<span class="chip ok">암기</span>' : ls.cards[x.id] ? '<span class="chip">학습 중</span>' : ""}</button>`).join("")
      : `<div class="empty">찾는 결과가 없어요.</div>`;
  };
  render();
  $("#q").addEventListener("input", (e) => render(e.target.value));
  $("#list").addEventListener("click", (e) => { const b = e.target.closest("[data-say]"); if (b) speak(b.dataset.say, { rate: st.ttsRate }); });
}

async function viewKana(params) {
  const st = S().settings;
  const c = await loadContent(st.level === "n3" ? "n4" : st.level);
  const set = params.set === "katakana" ? "katakana" : "hiragana";
  const list = c.kana?.[set] || [];
  if (params.quiz === "1") return kanaQuiz(list, set);
  shell({
    title: "가나 연습", back: "#/cards",
    body: `
      <div class="seg"><button data-set="hiragana" aria-pressed="${set === "hiragana"}">히라가나</button><button data-set="katakana" aria-pressed="${set === "katakana"}">가타카나</button></div>
      <a class="btn block" href="#/kana?set=${set}&quiz=1">읽기 퀴즈 (20문제)</a>
      <div class="kana-grid">${list.map((k) => `<button data-say="${esc(k.char)}"><span>${esc(k.char)}</span><small>${esc(k.hangul)}</small></button>`).join("")}</div>
      <p class="tiny">한글 표기는 대략적인 발음이에요. 글자를 누르면 소리를 들을 수 있어요.</p>`,
  });
  app.querySelector(".seg").addEventListener("click", (e) => { const b = e.target.closest("[data-set]"); if (b) location.hash = `#/kana?set=${b.dataset.set}`; });
  app.querySelector(".kana-grid").addEventListener("click", (e) => { const b = e.target.closest("[data-say]"); if (b) speak(b.dataset.say, { rate: st.ttsRate }); });
}
function kanaQuiz(list, set) {
  const qs = shuffled(list).slice(0, 20);
  let i = 0, right = 0;
  const draw = () => {
    if (i >= qs.length) {
      shell({ title: "가나 퀴즈", back: `#/kana?set=${set}`, body: `<div class="card center stack"><div class="score-big">${right}/${qs.length}</div><a class="btn block" href="#/kana?set=${set}&quiz=1">한 번 더</a><a class="btn ghost block" href="#/kana?set=${set}">목록으로</a></div>` });
      return;
    }
    const k = qs[i];
    const opts = shuffled([k.hangul, ...shuffled(list.filter((x) => x.hangul !== k.hangul).map((x) => x.hangul)).filter((v, j, a) => a.indexOf(v) === j).slice(0, 3)]);
    shell({
      title: "가나 퀴즈", back: `#/kana?set=${set}`, nav: false,
      body: `<div class="qhead"><div class="bar"><i style="width:${(i / qs.length) * 100}%"></i></div><span class="tiny">${i + 1}/${qs.length}</span></div>
        <div class="flash" style="min-height:200px"><div class="word" style="font-size:72px">${esc(k.char)}</div></div>
        <div class="choices">${opts.map((o, n) => `<button class="choice" data-o="${esc(o)}"><span class="num">${n + 1}</span>${esc(o)}</button>`).join("")}</div>`,
    });
    app.querySelector(".choices").addEventListener("click", (e) => {
      const b = e.target.closest("[data-o]"); if (!b) return;
      const ok = b.dataset.o === k.hangul;
      if (ok) right++;
      app.querySelectorAll(".choice").forEach((x) => { x.disabled = true; if (x.dataset.o === k.hangul) x.classList.add("right"); });
      if (!ok) b.classList.add("wrong");
      speak(k.char);
      setTimeout(() => { i++; draw(); }, ok ? 500 : 1200);
    });
  };
  draw();
}

// ---------- practice ----------
async function viewPractice() {
  const st = S().settings;
  const c = await loadContent(st.level);
  const ls = store.level();
  const countOf = (types) => c.questions.filter((q) => types.includes(q.type)).length;
  const seenOf = (types) => c.questions.filter((q) => types.includes(q.type) && ls.q[q.id]).length;
  const accOf = (types) => {
    let ok = 0, seen = 0;
    for (const q of c.questions) if (types.includes(q.type) && ls.q[q.id]) { ok += ls.q[q.id].ok; seen += ls.q[q.id].seen; }
    return seen ? Math.round((ok / seen) * 100) : null;
  };
  const groups = PRACTICE_GROUPS.map((g) => ({ ...g, types: g.types.filter((t) => countOf([t])) })).filter((g) => g.types.length);
  shell({
    title: "유형별 문제",
    body: `
      <div class="card stack">
        <div class="row between"><h3>문제 수</h3></div>
        <div class="seg" id="cnt">${[5, 10, 20, 30].map((n) => `<button data-n="${n}" aria-pressed="${n === st.dailyQuestions}">${n}</button>`).join("")}</div>
        <a class="btn block" id="mix" href="#/run?mode=smart&count=${st.dailyQuestions}">전 영역 섞어서 풀기</a>
      </div>
      ${groups.map((g) => `
        <div class="card stack">
          <div class="row between"><h3><span class="jp" style="color:var(--brand)">${g.icon}</span> ${g.name}</h3><span class="tiny">${accOf(g.types) !== null ? `정답률 ${accOf(g.types)}%` : ""}</span></div>
          <div class="list" style="box-shadow:none;border:1px solid var(--line)">
            ${g.types.map((t) => `<a class="chev" data-types="${t}" href="#/run?types=${t}&count=${st.dailyQuestions}"><span class="grow"><b>${TYPE_LABEL[t]}</b><div class="sub">${seenOf([t])} / ${countOf([t])} 풀어 봄</div></span></a>`).join("")}
          </div>
        </div>`).join("")}`,
  });
  $("#cnt").addEventListener("click", (e) => {
    const b = e.target.closest("[data-n]"); if (!b) return;
    st.dailyQuestions = +b.dataset.n; store.save();
    app.querySelectorAll("#cnt button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    app.querySelectorAll("a[href^='#/run']").forEach((a) => { a.href = a.href.replace(/count=\d+/, `count=${st.dailyQuestions}`); });
  });
}

async function viewReview() {
  const st = S().settings;
  const c = await loadContent(st.level);
  const ls = store.level();
  const wrong = c.questions.filter((q) => isWrongNote(ls.q[q.id]));
  const byType = {};
  wrong.forEach((q) => (byType[q.type] = (byType[q.type] || 0) + 1));
  shell({
    title: "오답 노트", back: "#/",
    body: wrong.length ? `
      <div class="card stack">
        <p class="muted small" style="margin:0">틀린 문제는 여기에 모였다가, 연달아 두 번 맞히면 빠져요.</p>
        <a class="btn block" href="#/run?mode=wrong&count=${Math.min(20, wrong.length)}">오답 ${Math.min(20, wrong.length)}문제 다시 풀기</a>
      </div>
      <div class="list">${Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<a class="chev" href="#/run?mode=wrong&types=${t}&count=${Math.min(20, n)}"><span class="grow"><b>${TYPE_LABEL[t]}</b><div class="sub">${n}문제</div></span></a>`).join("")}</div>
      <div class="card stack"><h3>최근 틀린 문제</h3>
        ${wrong.sort((a, b) => (ls.q[b.id].wrongOn || "").localeCompare(ls.q[a.id].wrongOn || "")).slice(0, 8).map((q) => `<div class="small" style="border-top:1px solid var(--line);padding-top:8px"><span class="qtype">${TYPE_LABEL[q.type]}</span><div class="jp">${R(q.prompt)}</div><div class="muted">정답: <span class="jp">${R(q.choices[q.answer])}</span></div></div>`).join("")}
      </div>`
      : `<div class="card empty"><div class="big">📕</div><p>아직 틀린 문제가 없어요.<br>문제를 풀다 틀리면 자동으로 모여요.</p><a class="btn" href="#/practice">문제 풀러 가기</a></div>`,
  });
}

function questionBody(q, c, { mockMode = false, answered = null } = {}) {
  const p = q.passage ? c.passageById[q.passage] : null;
  const isListen = q.section === "choukai";
  const hideChoices = mockMode && isListen && q.speakChoices && S().settings.mockHideChoices && answered === null;
  const koPrompt = q.type === "listen_utterance" || (q.prompt && !/[ぁ-んァ-ン一-龯]/.test(q.prompt));
  let head = "";
  if (p) head += `<div class="passage">${p.title ? `<h4>${R(p.title)}</h4>` : ""}${R(p.body)}</div>`;
  if (isListen && q.lines) head += `<div class="listen-box"><button class="icon-btn" id="play" aria-label="음성 듣기">${ICON.play}</button><div><b>음성 듣기</b><div class="tiny">${hasJapaneseVoice() ? "기기의 일본어 음성으로 읽어 줘요" : "일본어 음성이 없으면 기기 설정에서 추가해 주세요"}</div></div></div>`;
  if (q.intro && answered === null && !mockMode) head += `<div class="small muted jp">${R(q.intro)}</div>`;
  const promptHtml = q.type === "order"
    ? `<div class="qprompt">${R(q.prompt)}</div><div class="tiny">★에 들어갈 것을 고르세요</div>`
    : q.type === "usage" ? `<div class="qprompt"><b>${R(q.prompt)}</b></div><div class="tiny">이 말을 바르게 쓴 문장을 고르세요</div>`
    : q.type === "synonym" ? `<div class="qprompt">${R(q.prompt)}</div><div class="tiny">${q.prompt.includes("⟦") ? "밑줄 친 말과" : "이 문장과"} 뜻이 가장 가까운 것을 고르세요</div>`
    : `<div class="qprompt ${koPrompt ? "ko" : ""}">${R(q.prompt)}</div>`;
  const choices = q.choices.map((ch, i) => {
    let cls = "choice";
    if (answered !== null) { if (i === q.answer) cls += " right"; else if (i === answered) cls += " wrong"; }
    const label = hideChoices ? `<span class="muted">선택지 ${i + 1}</span>` : R(ch);
    const play = isListen && q.speakChoices ? `<span class="play icon-btn" data-say="${i}" role="button" aria-label="선택지 ${i + 1} 듣기" style="width:36px;height:36px">${ICON.speaker}</span>` : "";
    return `<button class="${cls}" data-i="${i}" ${answered !== null ? "disabled" : ""}><span class="num">${i + 1}</span><span>${label}</span>${play}</button>`;
  }).join("");
  return `${head}${promptHtml}<div class="choices">${choices}</div>`;
}
function explainHtml(q, c, picked) {
  const ok = picked === q.answer;
  const lines = q.lines ? `<div class="script">${q.lines.map(([w, t]) => `${w ? `<b>${esc(w)}</b> ` : ""}${R(t)}`).join("<br>")}</div>` : "";
  const p = q.passage ? c.passageById[q.passage] : null;
  return `<div class="explain">
    <div class="verdict ${ok ? "ok" : "bad"}">${ok ? "정답이에요" : `오답 · 정답은 ${q.answer + 1}번`}</div>
    ${q.ko ? `<p><b>번역</b> ${esc(q.ko)}</p>` : ""}
    ${q.explain ? `<p>${R(q.explain)}</p>` : ""}
    ${lines}
    ${p && p.ko ? `<details style="margin-top:8px"><summary class="small">지문 번역 보기</summary><p class="small">${esc(p.ko)}</p></details>` : ""}
  </div>`;
}
function wireAudio(q) {
  const st = S().settings;
  $("#play")?.addEventListener("click", () => speak(q.lines, { rate: st.ttsRate }));
  app.querySelectorAll("[data-say]").forEach((el) => el.addEventListener("click", (e) => {
    e.stopPropagation();
    speak(q.choices[+el.dataset.say], { rate: st.ttsRate });
  }));
}

async function viewRun(params) {
  const st = S().settings;
  const c = await loadContent(st.level);
  const ls = store.level();
  if (!session || session.kind !== "run") {
    const types = params.types ? params.types.split(",") : null;
    const list = pickPractice(c.questions, ls.q, { types, count: +params.count || 10, mode: params.mode || "smart" });
    if (!list.length) {
      shell({ title: "문제", back: "#/practice", body: `<div class="card empty"><div class="big">🎈</div><p>지금 풀 문제가 없어요.</p><a class="btn" href="#/practice">돌아가기</a></div>` });
      return;
    }
    session = { kind: "run", list: list.map((q) => q.id), i: 0, picks: {}, start: Date.now(), qStart: Date.now() };
  }
  const s = session;
  if (s.i >= s.list.length) return runResult(c);
  const q = c.questionById[s.list[s.i]];
  const picked = s.picks[q.id] ?? null;
  shell({
    title: "", back: "#/practice", nav: false,
    actions: `<span class="qtype" style="flex:1">${TYPE_LABEL[q.type]}</span>`,
    body: `
      <div class="qhead"><div class="bar"><i style="width:${(s.i / s.list.length) * 100}%"></i></div><span class="tiny">${s.i + 1}/${s.list.length}</span></div>
      ${questionBody(q, c, { answered: picked })}
      <div id="exp">${picked !== null ? explainHtml(q, c, picked) : ""}</div>
      <div class="sticky-foot ${picked === null ? "hidden" : ""}" id="next-wrap"><button class="btn block" id="next">${s.i + 1 >= s.list.length ? "결과 보기" : "다음 문제"}</button></div>`,
  });
  wireAudio(q);
  if (q.lines && picked === null && st.autoPlay !== false) setTimeout(() => speak(q.lines, { rate: st.ttsRate }), 300);
  app.querySelector(".choices").addEventListener("click", (e) => {
    if (e.target.closest("[data-say]")) return;
    const b = e.target.closest("[data-i]"); if (!b || s.picks[q.id] !== undefined) return;
    const i = +b.dataset.i;
    s.picks[q.id] = i;
    const ok = i === q.answer;
    ls.q[q.id] = gradeQuestion(ls.q[q.id], ok);
    store.logActivity("question", { correct: ok, ms: Date.now() - s.qStart });
    store.save();
    if (navigator.vibrate && !ok) navigator.vibrate(30);
    viewRun(params);
    setTimeout(() => $("#exp")?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50);
  });
  $("#next")?.addEventListener("click", () => { stopSpeech(); s.i++; s.qStart = Date.now(); viewRun(params); });
}
function runResult(c) {
  const s = session;
  const qs = s.list.map((id) => c.questionById[id]);
  const right = qs.filter((q) => s.picks[q.id] === q.answer).length;
  const wrong = qs.filter((q) => s.picks[q.id] !== q.answer);
  endSession();
  shell({
    title: "결과", back: "#/practice", nav: false,
    body: `
      <div class="card center stack" style="padding:24px 16px">
        <div class="score-big">${right}<span style="font-size:24px;color:var(--text-3)"> / ${qs.length}</span></div>
        <p class="muted" style="margin:0">${right === qs.length ? "완벽해요! 🎉" : right / qs.length >= 0.7 ? "좋아요. 틀린 문제는 오답 노트에 모였어요." : "틀린 문제를 한 번 더 보면 확실히 남아요."}</p>
      </div>
      ${wrong.length ? `<div class="card stack"><h3>틀린 문제</h3>${wrong.map((q) => `<div class="small" style="border-top:1px solid var(--line);padding-top:8px"><span class="qtype">${TYPE_LABEL[q.type]}</span><div class="jp">${R(q.prompt)}</div><div class="muted">정답: <span class="jp">${R(q.choices[q.answer])}</span></div></div>`).join("")}</div>` : ""}
      <a class="btn block" href="#/run?mode=smart&count=${qs.length}">${qs.length}문제 더</a>
      ${wrong.length ? `<a class="btn ghost block" href="#/review">오답 노트</a>` : ""}
      <a class="btn outline block" href="#/">홈으로</a>`,
  });
}

// ---------- mock exams ----------
async function viewMock() {
  const st = S().settings, lv = LEVELS[st.level];
  const c = await loadContent(st.level);
  const ls = store.level();
  shell({
    title: "모의고사",
    body: `
      <div class="card stack">
        <h3>${lv.label} 시험 구성</h3>
        <div class="list" style="box-shadow:none;border:1px solid var(--line)">${lv.papers.map((p) => `<div><span class="grow">${p.name}</span><span class="tiny">${p.minutes}분</span></div>`).join("")}</div>
        <p class="tiny" style="margin:0">합격선 ${lv.pass}/${lv.max}점, 과목별 기준점 ${lv.sections.map((s) => `${s.name} ${s.min}점`).join(" · ")}. 앱의 점수는 정답률을 환산한 추정치로, 실제 JLPT 척도 점수와 다를 수 있어요.</p>
      </div>
      ${c.mocks.map((m) => {
        const tries = ls.mocks.filter((x) => x.mockId === m.id);
        const best = tries.reduce((a, x) => Math.max(a, x.total), 0);
        return `<div class="card stack">
          <div class="row between"><h3>${esc(m.title)}</h3>${tries.length ? `<span class="chip ${best >= lv.pass ? "ok" : "warn"}">최고 ${best}점</span>` : ""}</div>
          <p class="muted small" style="margin:0">${m.kind === "auto" ? "문제 은행에서 실제 시험 유형 비율대로 매번 새로 출제해요. 일부 유형은 보유 문항만큼 나와요." : "실제 시험과 같은 문항 수로 만든 고정 회차예요."}</p>
          <div class="grid2">${lv.papers.map((p) => `<a class="btn ghost sm" href="#/exam/${m.id}?paper=${p.id}">${{ moji: "문자·어휘", bunpou: "문법·독해", choukai: "청해" }[p.id]}만</a>`).join("")}<a class="btn sm" href="#/exam/${m.id}">전체 응시</a></div>
        </div>`;
      }).join("")}
      ${ls.mocks.length ? `<div class="card stack"><h3>응시 기록</h3>${ls.mocks.slice(-10).reverse().map((x) => `<div class="row between small" style="border-top:1px solid var(--line);padding-top:8px"><span>${esc(x.date)} · ${esc(x.title)}</span><b style="color:${x.passed ? "var(--ok)" : "var(--text)"}">${x.total}/${x.max}</b></div>`).join("")}</div>` : ""}
      <label class="row card flat" style="justify-content:space-between"><span><b>청해 선택지 숨기기</b><div class="tiny">실제 시험처럼 선택지를 소리로만 들려줘요</div></span><span class="switch"><input type="checkbox" id="hide" ${st.mockHideChoices ? "checked" : ""}><i></i></span></label>`,
  });
  $("#hide").addEventListener("change", (e) => { st.mockHideChoices = e.target.checked; store.save(); });
}

async function viewExam(params, rest) {
  const st = S().settings;
  const c = await loadContent(st.level);
  const ls = store.level();
  const mock = c.mocks.find((m) => m.id === rest[0]);
  if (!mock) { location.hash = "#/mock"; return; }
  if (!session || session.kind !== "exam" || session.mockId !== mock.id) {
    let papers = assembleMock(c, mock);
    if (params.paper) papers = papers.filter((p) => p.id === params.paper);
    session = { kind: "exam", mockId: mock.id, title: mock.title + (params.paper ? ` (${papers[0].name})` : ""), papers, p: 0, i: 0, answers: {}, phase: "intro" };
  }
  const s = session;
  const paper = s.papers[s.p];
  if (s.phase === "intro") {
    shell({
      title: esc(s.title), back: "#/mock", nav: false,
      body: `<div class="card stack">
        <h2>${esc(paper.name)}</h2>
        <p class="muted">${paper.questions.length}문항 · ${paper.minutes}분</p>
        <p class="small">시간이 끝나면 다음 과목으로 넘어가요. 정답은 마지막에 한꺼번에 보여 줘요.${paper.id === "choukai" ? " 청해는 소리가 나오니 이어폰을 준비해 주세요." : ""}</p>
        <button class="btn block" id="go">시작</button></div>`,
    });
    $("#go").addEventListener("click", () => {
      s.phase = "run"; s.i = 0; s.deadline = Date.now() + paper.minutes * 60000;
      clearInterval(s.timer);
      s.timer = setInterval(() => {
        const left = s.deadline - Date.now();
        const el = $("#timer");
        if (el) { el.textContent = fmtTime(left); el.classList.toggle("low", left < 5 * 60000); }
        if (left <= 0) { clearInterval(s.timer); finishPaper(); }
      }, 1000);
      viewExam(params, rest);
    });
    return;
  }
  if (s.phase === "result") return examResult(c, ls);
  const q = paper.questions[s.i];
  const picked = s.answers[q.id];
  shell({
    title: "", back: "#/mock", nav: false,
    actions: `<span class="tiny" style="flex:1">${esc(paper.name)}</span><span class="timer" id="timer">${fmtTime(s.deadline - Date.now())}</span>`,
    body: `
      <div class="qhead"><span class="qtype">${TYPE_LABEL[q.type]}</span><span class="tiny" style="margin-left:auto">${s.i + 1}/${paper.questions.length}</span></div>
      ${questionBody(q, c, { mockMode: true, answered: null })}
      <div class="row" style="gap:8px">
        <button class="btn ghost" id="prev" ${s.i === 0 ? "disabled" : ""}>이전</button>
        <button class="btn" id="nextq" style="flex:1">${s.i + 1 >= paper.questions.length ? "이 과목 제출" : "다음"}</button>
      </div>
      <details class="card flat"><summary class="small">문항 바로가기</summary><div class="pill-nav" style="margin-top:10px">${paper.questions.map((x, n) => `<button data-go="${n}" class="${s.answers[x.id] !== undefined ? "done" : ""} ${n === s.i ? "cur" : ""}">${n + 1}</button>`).join("")}</div></details>`,
  });
  if (picked !== undefined) app.querySelector(`.choice[data-i="${picked}"]`)?.classList.add("sel");
  wireAudio(q);
  if (q.lines && s.played !== q.id) { s.played = q.id; setTimeout(() => speak(q.lines, { rate: st.ttsRate }), 300); }
  app.querySelector(".choices").addEventListener("click", (e) => {
    if (e.target.closest("[data-say]")) return;
    const b = e.target.closest("[data-i]"); if (!b) return;
    s.answers[q.id] = +b.dataset.i;
    app.querySelectorAll(".choice").forEach((x) => x.classList.toggle("sel", x === b));
  });
  $("#prev").addEventListener("click", () => { stopSpeech(); s.i--; viewExam(params, rest); });
  $("#nextq").addEventListener("click", async () => {
    stopSpeech();
    if (s.i + 1 < paper.questions.length) { s.i++; viewExam(params, rest); return; }
    const blank = paper.questions.filter((x) => s.answers[x.id] === undefined).length;
    if (blank && !(await ask(`안 푼 문제가 ${blank}개 있어요. 이 과목을 제출할까요?`, { ok: "제출", cancel: "더 풀기" }))) return;
    finishPaper();
  });
  app.querySelector(".pill-nav").addEventListener("click", (e) => { const b = e.target.closest("[data-go]"); if (b) { stopSpeech(); s.i = +b.dataset.go; viewExam(params, rest); } });
  function finishPaper() {
    clearInterval(s.timer); stopSpeech();
    if (s.p + 1 < s.papers.length) { s.p++; s.phase = "intro"; }
    else s.phase = "result";
    viewExam(params, rest);
  }
}
function fmtTime(ms) {
  const t = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
function examResult(c, ls) {
  const s = session;
  const level = S().settings.level;
  const r = scoreMock(level, s.papers, s.answers);
  if (!s.saved) {
    s.saved = true;
    for (const p of s.papers) for (const q of p.questions) {
      const ok = s.answers[q.id] === q.answer;
      if (s.answers[q.id] !== undefined) ls.q[q.id] = gradeQuestion(ls.q[q.id], ok);
    }
    const full = s.papers.length === LEVELS[level].papers.length;
    if (full) ls.mocks.push({ mockId: s.mockId, title: s.title, date: dayKey(), total: r.total, max: r.max, passed: r.passed, sections: r.sections.map(({ id, score }) => ({ id, score })) });
    store.logActivity("mock");
    store.save(true);
  }
  const all = s.papers.flatMap((p) => p.questions);
  const full = s.papers.length === LEVELS[level].papers.length;
  shell({
    title: "모의고사 결과", back: "#/mock", nav: false,
    body: `
      <div class="card center stack" style="padding:24px 16px">
        ${full ? `<span class="chip ${r.passed ? "ok" : "bad"}" style="align-self:center">${r.passed ? "합격권" : "아직 불합격권"}</span>
        <div class="score-big">${r.total}<span style="font-size:22px;color:var(--text-3)"> / ${r.max}</span></div>
        <p class="tiny" style="margin:0">합격선 ${r.pass}점 · 정답률 환산 추정치</p>` : `<div class="score-big">${all.filter((q) => s.answers[q.id] === q.answer).length}<span style="font-size:22px;color:var(--text-3)"> / ${all.length}</span></div><p class="tiny" style="margin:0">과목별 응시는 기록에 남기지 않고 정답 수만 보여 줘요</p>`}
      </div>
      ${full ? `<div class="card stack">${r.sections.map((x) => `<div><div class="row between small"><b>${x.name}</b><span>${x.score}/${x.max} ${x.passMin ? "" : `<span class="chip bad">기준점 ${x.min} 미달</span>`}</span></div><div class="bar" style="margin-top:6px"><i style="width:${(x.score / x.max) * 100}%;background:${x.passMin ? "var(--brand)" : "var(--bad)"}"></i></div><div class="tiny">${x.right}/${x.total} 정답</div></div>`).join("")}</div>` : ""}
      <div class="card stack"><h3>문항별 확인</h3><div class="pill-nav" id="rv">${all.map((q, n) => `<button data-n="${n}" class="${s.answers[q.id] === q.answer ? "right" : "wrong"}">${n + 1}</button>`).join("")}</div><div id="rv-box"></div></div>
      <a class="btn block" href="#/review">오답 노트로</a>
      <a class="btn outline block" href="#/mock">모의고사 목록</a>`,
  });
  $("#rv").addEventListener("click", (e) => {
    const b = e.target.closest("[data-n]"); if (!b) return;
    const q = all[+b.dataset.n];
    const picked = s.answers[q.id] ?? -1;
    $("#rv-box").innerHTML = `<div class="stack" style="margin-top:12px">${questionBody(q, c, { answered: picked })}${explainHtml(q, c, picked)}</div>`;
    wireAudio(q);
  });
}

// ---------- stats ----------
async function viewStats() {
  const st = S().settings;
  const c = await loadContent(st.level);
  const ls = store.level();
  const act = S().activity;
  const today = dayKey();
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const maxItems = Math.max(1, ...days.map((d) => act[d]?.items || 0));
  const heatDays = Array.from({ length: 35 }, (_, i) => addDays(today, i - 34));
  const totals = Object.values(act).reduce((a, x) => ({ items: a.items + x.items, q: a.q + x.questions, ok: a.ok + x.correct, ms: a.ms + x.ms }), { items: 0, q: 0, ok: 0, ms: 0 });
  const byType = {};
  for (const q of c.questions) {
    const s = ls.q[q.id]; if (!s) continue;
    const t = (byType[q.type] ||= { ok: 0, seen: 0 });
    t.ok += s.ok; t.seen += s.seen;
  }
  const counts = cardCounts(c.cards, ls.cards);
  shell({
    title: "기록",
    actions: `<a class="icon-btn" href="#/settings" aria-label="설정">${ICON.gear}</a>`,
    body: `
      <div class="grid3">
        <div class="card stat"><b>🔥 ${streak(act, today)}</b><span>연속 학습일</span></div>
        <div class="card stat"><b>${Math.round(totals.ms / 60000)}</b><span>누적 학습(분)</span></div>
        <div class="card stat"><b>${totals.q ? Math.round((totals.ok / totals.q) * 100) : 0}%</b><span>전체 정답률</span></div>
      </div>
      <div class="card stack"><h3>최근 2주 학습량</h3>
        <div class="bars">${days.map((d) => { const n = act[d]?.items || 0; return `<div><i class="${n ? "" : "zero"}" style="height:${Math.max(3, (n / maxItems) * 80)}px" title="${d}: ${n}"></i><small>${+d.slice(8)}</small></div>`; }).join("")}</div>
      </div>
      <div class="card stack"><h3>최근 5주</h3>
        <div class="heat">${heatDays.map((d) => { const n = act[d]?.items || 0; return `<i class="${n === 0 ? "" : n < 15 ? "l1" : n < 40 ? "l2" : "l3"}" title="${d}: ${n}"></i>`; }).join("")}</div>
      </div>
      <div class="card stack"><h3>유형별 정답률</h3>
        ${Object.keys(byType).length ? Object.entries(byType).map(([t, v]) => { const p = Math.round((v.ok / v.seen) * 100); return `<div class="acc-row"><span>${TYPE_LABEL[t]}</span><div class="bar"><i style="width:${p}%;background:${p < 60 ? "var(--bad)" : p < 80 ? "var(--warn)" : "var(--ok)"}"></i></div><b>${p}%</b></div>`; }).join("") : `<p class="muted small">문제를 풀면 여기에 쌓여요.</p>`}
      </div>
      ${c.cards.length ? `<div class="card stack"><h3>단어 카드</h3>
        <div class="grid2"><div class="stat"><b>${counts.mature}</b><span>장기 기억 (21일 이상 간격)</span></div><div class="stat"><b>${counts.young + counts.learning}</b><span>익히는 중</span></div></div>
        <div class="bar"><i style="width:${(counts.mature / c.cards.length) * 100}%"></i></div><div class="tiny">${c.cards.length}개 중 ${Math.round((counts.mature / c.cards.length) * 100)}% 장기 기억</div></div>` : ""}`,
  });
}

// ---------- settings ----------
function viewSettings() {
  const st = S().settings;
  shell({
    title: "설정", back: "#/",
    body: `
      <div class="card stack"><h3>학습 급수</h3>
        <div class="level-pick" id="lv">${Object.entries(LEVELS).map(([id, l]) => `<button data-level="${id}" aria-pressed="${st.level === id}"><b>${l.label}</b><span>${l.desc}</span></button>`).join("")}</div>
        <p class="tiny" style="margin:0">급수마다 기록이 따로 저장돼요.</p>
      </div>
      <div class="list">
        <div><span class="grow"><b>하루 새 단어</b></span><select id="dn">${[5, 10, 15, 20, 30, 50].map((n) => `<option ${n === st.dailyNew ? "selected" : ""}>${n}</option>`).join("")}</select></div>
        <div><span class="grow"><b>하루 문제 수</b></span><select id="dq">${[5, 10, 20, 30].map((n) => `<option ${n === st.dailyQuestions ? "selected" : ""}>${n}</option>`).join("")}</select></div>
        <div><span class="grow"><b>시험일</b></span><input type="date" id="ed" value="${esc(st.examDate || "")}"></div>
        <label><span class="grow"><b>후리가나 표시</b><div class="sub">한자 위에 읽기를 작게 표시</div></span><span class="switch"><input type="checkbox" id="fg" ${st.furigana ? "checked" : ""}><i></i></span></label>
        <label><span class="grow"><b>카드 뒤집을 때 발음</b></span><span class="switch"><input type="checkbox" id="as" ${st.autoSpeak ? "checked" : ""}><i></i></span></label>
        <div><span class="grow"><b>화면 테마</b></span><select id="th"><option value="system" ${st.theme === "system" ? "selected" : ""}>기기 설정</option><option value="light" ${st.theme === "light" ? "selected" : ""}>밝게</option><option value="dark" ${st.theme === "dark" ? "selected" : ""}>어둡게</option></select></div>
        <div><span class="grow"><b>음성 속도</b><div class="sub">${ttsSupported() ? (hasJapaneseVoice() ? "일본어 음성 사용 가능" : "일본어 음성이 아직 없어요") : "이 브라우저는 음성을 지원하지 않아요"}</div></span><select id="tr">${[0.7, 0.8, 0.9, 1, 1.1].map((n) => `<option value="${n}" ${n === st.ttsRate ? "selected" : ""}>${n}x</option>`).join("")}</select></div>
      </div>
      <div class="list">
        <button id="exp" class="chev"><span class="grow"><b>기록 백업 파일 받기</b><div class="sub">기기를 바꿀 때 이 파일로 옮길 수 있어요</div></span></button>
        <button id="imp" class="chev"><span class="grow"><b>백업 파일 불러오기</b></span></button>
        <a href="#/about" class="chev"><span class="grow"><b>앱 정보·개인정보 처리</b></span></a>
        <button id="rst"><span class="grow" style="color:var(--bad)"><b>모든 기록 지우기</b></span></button>
      </div>
      <input type="file" id="file" accept="application/json,.json" class="hidden">`,
  });
  const set = (k, v) => { st[k] = v; store.save(); applySettings(); };
  $("#lv").addEventListener("click", (e) => {
    const b = e.target.closest("[data-level]"); if (!b) return;
    set("level", b.dataset.level);
    app.querySelectorAll("#lv button").forEach((x) => x.setAttribute("aria-pressed", x === b));
    toast(`${LEVELS[b.dataset.level].label}로 바꿨어요`);
  });
  $("#dn").addEventListener("change", (e) => set("dailyNew", +e.target.value));
  $("#dq").addEventListener("change", (e) => set("dailyQuestions", +e.target.value));
  $("#ed").addEventListener("change", (e) => set("examDate", e.target.value));
  $("#fg").addEventListener("change", (e) => set("furigana", e.target.checked));
  $("#as").addEventListener("change", (e) => set("autoSpeak", e.target.checked));
  $("#th").addEventListener("change", (e) => set("theme", e.target.value));
  $("#tr").addEventListener("change", (e) => { set("ttsRate", +e.target.value); speak("こんにちは", { rate: +e.target.value }); });
  $("#exp").addEventListener("click", async () => {
    const json = store.exportJson();
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `jlpt-daily-backup-${dayKey()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    // Some embedded viewers block downloads; keep a copy on the clipboard too.
    try { await navigator.clipboard.writeText(json); toast("백업 파일을 받았어요 (클립보드에도 복사)"); } catch { toast("백업 파일을 받았어요"); }
  });
  $("#imp").addEventListener("click", () => $("#file").click());
  $("#file").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { store.importJson(await f.text()); applySettings(); toast("백업을 불러왔어요"); viewSettings(); }
    catch (err) { toast(err.message || "불러오지 못했어요"); }
  });
  $("#rst").addEventListener("click", async () => {
    if (!(await ask("모든 학습 기록과 설정을 지울까요? 되돌릴 수 없어요.", { ok: "모두 지우기", danger: true }))) return;
    store.reset(); applySettings(); location.hash = "#/onboarding";
  });
}

function viewAbout() {
  shell({
    title: "앱 정보", back: S().settings.onboarded ? "#/settings" : "#/onboarding",
    body: `
      <div class="card stack">
        <h3>${APP_NAME} ${APP_VERSION}</h3>
        <p class="small">JLPT(일본어능력시험) N5·N4·N3 대비 학습 앱이에요. 단어는 간격 반복 카드로, 문제는 실제 시험 유형별로, 모의고사는 실제 시험 시간과 구성에 맞춰 풀 수 있어요.</p>
        <p class="small">모든 문항·예문·해설은 이 앱을 위해 새로 쓴 창작 문항이에요. JLPT 공식 기출 문제나 시판 교재의 문장을 옮기지 않았어요. 모의고사 점수는 정답률을 환산한 추정치이고, 실제 JLPT 척도 점수와 다를 수 있어요.</p>
        <p class="tiny">JLPT는 국제교류기금과 일본국제교육지원협회가 주최하는 시험이며, 이 앱은 두 기관과 관계가 없어요.</p>
      </div>
      <div class="card stack">
        <h3>개인정보 처리</h3>
        <p class="small">학습 기록과 설정은 이 기기의 브라우저 저장소에만 저장돼요. 회원가입이 없고, 기록을 서버로 보내지 않으며, 광고·분석 도구를 쓰지 않아요. 발음은 기기에 내장된 음성 기능을 사용해요.</p>
        <p class="small">기록을 지우려면 설정 › 모든 기록 지우기를 누르거나 브라우저의 사이트 데이터를 삭제하면 돼요.</p>
      </div>`,
  });
}

// ---------- boot ----------
addEventListener("pagehide", () => store.save(true));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") store.save(true); });
applySettings();
route();
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
