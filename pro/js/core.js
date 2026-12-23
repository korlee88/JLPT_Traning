// Pure logic: dates, SRS scheduling, question selection, mock assembly and
// scoring. No DOM here, so test/logic.test.mjs can run it in plain Node.

export const LEVELS = {
  n5: {
    label: "N5", desc: "기초 · 가나·기본 한자",
    pass: 80, max: 180,
    sections: [
      { id: "lang", name: "언어지식·독해", max: 120, min: 38, parts: ["moji", "bunpou", "dokkai"] },
      { id: "listen", name: "청해", max: 60, min: 19, parts: ["choukai"] },
    ],
    // 2020 revision timings (minutes) and item counts per question type.
    papers: [
      { id: "moji", name: "언어지식 (문자·어휘)", minutes: 20, mix: { kanji_reading: 7, kanji_writing: 5, context: 6, synonym: 3 } },
      { id: "bunpou", name: "언어지식 (문법)·독해", minutes: 40, mix: { grammar: 9, order: 4, cloze: 4, passage: 5 } },
      { id: "choukai", name: "청해", minutes: 30, mix: { listen_task: 13, listen_utterance: 5, listen_response: 6 } },
    ],
  },
  n4: {
    label: "N4", desc: "기본 회화·일상 문장",
    pass: 90, max: 180,
    sections: [
      { id: "lang", name: "언어지식·독해", max: 120, min: 38, parts: ["moji", "bunpou", "dokkai"] },
      { id: "listen", name: "청해", max: 60, min: 19, parts: ["choukai"] },
    ],
    papers: [
      { id: "moji", name: "언어지식 (문자·어휘)", minutes: 25, mix: { kanji_reading: 7, kanji_writing: 5, context: 8, synonym: 4, usage: 4 } },
      { id: "bunpou", name: "언어지식 (문법)·독해", minutes: 55, mix: { grammar: 13, order: 4, cloze: 4, passage: 8 } },
      { id: "choukai", name: "청해", minutes: 35, mix: { listen_task: 15, listen_utterance: 5, listen_response: 8 } },
    ],
  },
  n3: {
    label: "N3", desc: "일상 화제·신문 제목 수준",
    pass: 95, max: 180,
    sections: [
      { id: "lang", name: "언어지식 (문자·어휘·문법)", max: 60, min: 19, parts: ["moji", "bunpou"] },
      { id: "read", name: "독해", max: 60, min: 19, parts: ["dokkai"] },
      { id: "listen", name: "청해", max: 60, min: 19, parts: ["choukai"] },
    ],
    papers: [
      { id: "moji", name: "언어지식 (문자·어휘)", minutes: 30 },
      { id: "bunpou", name: "언어지식 (문법)·독해", minutes: 70 },
      { id: "choukai", name: "청해", minutes: 40 },
    ],
  },
};

export const TYPE_LABEL = {
  kanji_reading: "한자 읽기",
  kanji_writing: "표기",
  context: "문맥 규정",
  synonym: "유의 표현",
  usage: "용법",
  grammar: "문법 형식",
  order: "문장 만들기 ★",
  cloze: "글의 문법",
  passage: "독해",
  listen_task: "청해 · 과제/포인트",
  listen_utterance: "청해 · 발화 표현",
  listen_response: "청해 · 즉시 응답",
  listen_meaning: "청해 · 문장 듣기",
};

export const PRACTICE_GROUPS = [
  { id: "moji", name: "문자·어휘", icon: "字", types: ["kanji_reading", "kanji_writing", "context", "synonym", "usage"] },
  { id: "bunpou", name: "문법", icon: "文", types: ["grammar", "order", "cloze"] },
  { id: "dokkai", name: "독해", icon: "読", types: ["passage"] },
  { id: "choukai", name: "청해", icon: "聴", types: ["listen_task", "listen_utterance", "listen_response", "listen_meaning"] },
];

// ---------- dates (local calendar days) ----------
export function dayKey(d = new Date()) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function parseDay(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
export function daysBetween(a, b) {
  return Math.round((parseDay(b) - parseDay(a)) / 86400000);
}
// JLPT in Korea and Japan: first Sunday of July and of December.
export function nextExamDate(from = new Date()) {
  const firstSunday = (y, m) => { const d = new Date(y, m, 1); d.setDate(1 + ((7 - d.getDay()) % 7)); return d; };
  const today = parseDay(dayKey(from));
  for (let y = from.getFullYear(); y <= from.getFullYear() + 1; y++) {
    for (const m of [6, 11]) {
      const d = firstSunday(y, m);
      if (d >= today) return dayKey(d);
    }
  }
  return dayKey(firstSunday(from.getFullYear() + 1, 6));
}
export function streak(activity, today = dayKey()) {
  let n = 0;
  let k = activity[today] && activity[today].items > 0 ? today : addDays(today, -1);
  while (activity[k] && activity[k].items > 0) { n++; k = addDays(k, -1); }
  return n;
}

// ---------- SRS for vocabulary cards ----------
// A compact SM-2 variant. Times in ms; intervals in days once graduated.
const MIN = 60000, DAY = 86400000;
export const LEARN_STEPS = [1 * MIN, 10 * MIN];
export function newCardState() {
  return { s: 0, step: 0, ivl: 0, ease: 2.5, due: 0, reps: 0, lapses: 0 };
}
// grade: 0 again, 1 hard, 2 good, 3 easy. s: 0 new, 1 learning, 2 review, 3 relearning.
export function schedule(state, grade, now = Date.now()) {
  const c = { ...(state || newCardState()) };
  c.reps += 1;
  if (c.s === 0 || c.s === 1 || c.s === 3) {
    const relearn = c.s === 3;
    if (grade === 0) { c.s = relearn ? 3 : 1; c.step = 0; c.due = now + LEARN_STEPS[0]; }
    else if (grade === 1) { c.s = relearn ? 3 : 1; c.due = now + Math.round((LEARN_STEPS[c.step] + (LEARN_STEPS[c.step + 1] || LEARN_STEPS[c.step])) / 2); }
    else if (grade === 2) {
      if (c.step + 1 < LEARN_STEPS.length) { c.s = relearn ? 3 : 1; c.step += 1; c.due = now + LEARN_STEPS[c.step]; }
      else { c.s = 2; c.step = 0; c.ivl = relearn ? Math.max(1, c.ivl) : 1; c.due = now + c.ivl * DAY; }
    } else { c.s = 2; c.step = 0; c.ivl = relearn ? Math.max(2, c.ivl) : 4; c.due = now + c.ivl * DAY; }
    return c;
  }
  // review
  if (grade === 0) {
    c.lapses += 1; c.ease = Math.max(1.3, c.ease - 0.2); c.ivl = Math.max(1, Math.round(c.ivl * 0.5));
    c.s = 3; c.step = 0; c.due = now + LEARN_STEPS[0];
    return c;
  }
  if (grade === 1) { c.ease = Math.max(1.3, c.ease - 0.15); c.ivl = Math.max(c.ivl + 1, Math.round(c.ivl * 1.2)); }
  else if (grade === 2) { c.ivl = Math.max(c.ivl + 1, Math.round(c.ivl * c.ease)); }
  else { c.ease = c.ease + 0.15; c.ivl = Math.max(c.ivl + 1, Math.round(c.ivl * c.ease * 1.3)); }
  c.ivl = Math.min(c.ivl, 365);
  c.due = now + c.ivl * DAY;
  return c;
}
export function previewLabel(state, grade, now = Date.now()) {
  const next = schedule(state, grade, now);
  const ms = next.due - now;
  if (ms < 60 * MIN) return `${Math.max(1, Math.round(ms / MIN))}분`;
  if (ms < DAY) return `${Math.round(ms / (60 * MIN))}시간`;
  const d = Math.round(ms / DAY);
  return d >= 30 ? `${Math.round(d / 30)}개월` : `${d}일`;
}
// Cards for one study session: due learning/review first, then new cards up to the daily limit.
export function cardQueue(cards, states, { now = Date.now(), newLimit = 10, newDoneToday = 0 } = {}) {
  const due = [], fresh = [];
  for (const card of cards) {
    const st = states[card.id];
    if (!st || st.s === 0) fresh.push(card);
    else if (st.due <= now) due.push(card);
  }
  due.sort((a, b) => states[a.id].due - states[b.id].due);
  const room = Math.max(0, newLimit - newDoneToday);
  return { due, fresh: fresh.slice(0, room), totalNew: fresh.length };
}
export function cardCounts(cards, states, now = Date.now()) {
  const out = { new: 0, learning: 0, young: 0, mature: 0, due: 0 };
  for (const c of cards) {
    const st = states[c.id];
    if (!st || st.s === 0) { out.new++; continue; }
    if (st.due <= now) out.due++;
    if (st.s === 1 || st.s === 3) out.learning++;
    else if (st.ivl >= 21) out.mature++;
    else out.young++;
  }
  return out;
}

// ---------- questions ----------
const BOX_DAYS = [0, 1, 3, 7, 16, 35];
export function gradeQuestion(stat, correct, today = dayKey()) {
  const s = { seen: 0, ok: 0, ng: 0, box: 0, due: today, last: today, ...(stat || {}) };
  s.seen++;
  s.last = today;
  if (correct) { s.ok++; s.box = Math.min(BOX_DAYS.length - 1, s.box + 1); s.due = addDays(today, BOX_DAYS[s.box]); }
  else { s.ng++; s.box = 0; s.due = addDays(today, 1); s.wrongOn = today; }
  return s;
}
export function isWrongNote(stat) {
  return !!stat && stat.ng > 0 && stat.box < 2;
}
function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}
export function shuffled(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// Group passage questions so a passage's questions stay together.
function units(questions) {
  const byPassage = new Map(), out = [];
  for (const q of questions) {
    if (q.passage) {
      if (!byPassage.has(q.passage)) { const u = []; byPassage.set(q.passage, u); out.push(u); }
      byPassage.get(q.passage).push(q);
    } else out.push([q]);
  }
  return out;
}
// Practice set: wrong-note items due today, then unseen, then items due for review, then the rest.
export function pickPractice(questions, stats, { types, count = 10, mode = "smart", today = dayKey(), rand = Math.random } = {}) {
  let pool = questions.filter((q) => !types || types.includes(q.type));
  if (mode === "wrong") pool = pool.filter((q) => isWrongNote(stats[q.id]));
  const us = shuffled(units(pool), rand);
  const rank = (u) => {
    const st = stats[u[0].id];
    if (mode === "wrong") return 0;
    if (st && isWrongNote(st) && st.due <= today) return 0;
    if (!st) return 1;
    if (st.due <= today) return 2;
    return 3;
  };
  us.sort((a, b) => rank(a) - rank(b));
  const picked = [];
  for (const u of us) {
    if (picked.length >= count) break;
    if (picked.length && picked.length + u.length > count + 2) continue;
    picked.push(...u);
  }
  return picked;
}

// ---------- mock exams ----------
// "auto" mocks draw a fresh paper from the bank following the JLPT mix;
// "fixed" mocks are authored rounds (N3).
export function assembleMock(content, mock, seed = Date.now()) {
  const lv = LEVELS[content.level];
  const byId = new Map(content.questions.map((q) => [q.id, q]));
  if (mock.kind === "fixed") {
    return lv.papers.map((p) => {
      const ids = p.id === "bunpou" ? mock.items.bunpou : mock.items[p.id];
      return { ...p, questions: (ids || []).map((id) => byId.get(id)).filter(Boolean) };
    });
  }
  const rand = seeded(seed);
  const used = new Set();
  return lv.papers.map((p) => {
    const qs = [];
    for (const [type, n] of Object.entries(p.mix)) {
      const pool = content.questions.filter((q) => q.type === type && !used.has(q.id));
      if (type === "passage" || type === "cloze") {
        let got = 0;
        for (const u of shuffled(units(pool), rand)) {
          if (got >= n) break;
          if (got + u.length > n + 1) continue;
          u.forEach((q) => used.add(q.id));
          qs.push(...u);
          got += u.length;
        }
      } else {
        shuffled(pool, rand).slice(0, n).forEach((q) => { used.add(q.id); qs.push(q); });
      }
    }
    return { id: p.id, name: p.name, minutes: p.minutes, questions: qs };
  });
}
// answers: { [questionId]: choiceIndex }
export function scoreMock(level, papers, answers) {
  const lv = LEVELS[level];
  const tally = {};
  for (const p of papers) for (const q of p.questions) {
    const part = q.section;
    tally[part] ||= { right: 0, total: 0 };
    tally[part].total++;
    if (answers[q.id] === q.answer) tally[part].right++;
  }
  const sections = lv.sections.map((s) => {
    let right = 0, total = 0;
    for (const part of s.parts) if (tally[part]) { right += tally[part].right; total += tally[part].total; }
    const score = total ? Math.round((right / total) * s.max) : 0;
    return { id: s.id, name: s.name, right, total, max: s.max, min: s.min, score, passMin: score >= s.min };
  });
  const total = sections.reduce((a, s) => a + s.score, 0);
  const passed = total >= lv.pass && sections.every((s) => s.passMin);
  return { total, max: lv.max, pass: lv.pass, passed, sections, tally };
}

// ---------- text ----------
export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// "漢字（かんじ）" → <ruby>, "⟦x⟧" → underlined target. Input is escaped first.
export function rubyHtml(s) {
  return escapeHtml(s)
    .replace(/([々〆ヵヶ\u4e00-\u9fff]+)（([ぁ-ゖァ-ヺー]+)）/g, "<ruby>$1<rt>$2</rt></ruby>")
    .replace(/⟦(.+?)⟧/g, '<u class="target">$1</u>')
    .replace(/\n/g, "<br>");
}
export function plainText(s) {
  return String(s ?? "").replace(/（[ぁ-ゖァ-ヺー]+）/g, "").replace(/[⟦⟧]/g, "");
}
