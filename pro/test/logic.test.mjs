// node --test pro/test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LEVELS, TYPE_LABEL, schedule, newCardState, cardQueue, gradeQuestion, isWrongNote, pickPractice,
  assembleMock, scoreMock, nextExamDate, streak, addDays, rubyHtml, plainText, dayKey,
} from "../js/core.js";
import { createStore, defaultState, migrate } from "../js/store.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = (lv) => JSON.parse(readFileSync(join(here, "..", "content", `${lv}.json`), "utf8"));
const LV = ["n5", "n4", "n3"];

test("content: every question is well formed", () => {
  for (const lv of LV) {
    const c = load(lv);
    const ids = new Set();
    const pids = new Set(c.passages.map((p) => p.id));
    for (const q of c.questions) {
      assert.ok(!ids.has(q.id), `duplicate id ${q.id}`); ids.add(q.id);
      assert.ok(TYPE_LABEL[q.type], `unknown type ${q.type}`);
      assert.ok(["moji", "bunpou", "dokkai", "choukai"].includes(q.section), `${q.id} section`);
      assert.ok(Array.isArray(q.choices) && q.choices.length >= 3, `${q.id} choices`);
      assert.equal(new Set(q.choices).size, q.choices.length, `${q.id} duplicate choices`);
      assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.choices.length, `${q.id} answer`);
      assert.ok(q.prompt, `${q.id} prompt`);
      if (q.passage) assert.ok(pids.has(q.passage), `${q.id} passage missing`);
      if (q.type === "order") assert.ok(q.prompt.includes("★"), `${q.id} star`);
    }
  }
});

test("content: vocabulary cards are unique and complete", () => {
  for (const lv of ["n5", "n4"]) {
    const c = load(lv);
    assert.ok(c.cards.length > 100, `${lv} has cards`);
    const words = new Set();
    for (const k of c.cards) {
      assert.ok(k.word && k.reading && k.meaning, `${k.id} fields`);
      assert.ok(!words.has(k.word), `${lv} duplicate word ${k.word}`); words.add(k.word);
    }
  }
});

test("content: reading questions underline the target and the answer is its reading", () => {
  const c = load("n4");
  const cards = new Map(c.cards.map((k) => [k.word, k.reading]));
  for (const q of c.questions.filter((x) => x.type === "kanji_reading")) {
    const m = q.prompt.match(/⟦(.+?)⟧/);
    assert.ok(m, q.id);
    assert.equal(q.choices[q.answer], cards.get(m[1]), q.id);
  }
});

test("srs: learning steps then graduation", () => {
  const t0 = 1_000_000;
  let c = schedule(newCardState(), 2, t0);
  assert.equal(c.s, 1); assert.equal(c.step, 1);
  c = schedule(c, 2, t0 + 600000);
  assert.equal(c.s, 2); assert.equal(c.ivl, 1);
  const c2 = schedule(c, 2, t0 + 86400000);
  assert.ok(c2.ivl >= 2, "interval grows");
  const lapse = schedule(c2, 0, t0 + 3 * 86400000);
  assert.equal(lapse.s, 3); assert.equal(lapse.lapses, 1);
  assert.ok(lapse.ease < c2.ease);
  const easy = schedule(newCardState(), 3, t0);
  assert.equal(easy.s, 2); assert.equal(easy.ivl, 4);
});

test("srs: queue respects the daily new limit and puts due cards first", () => {
  const cards = Array.from({ length: 30 }, (_, i) => ({ id: "c" + i }));
  const now = 10_000_000;
  const states = { c5: { s: 2, due: now - 1, ivl: 3 }, c6: { s: 2, due: now + 99999, ivl: 3 } };
  const q = cardQueue(cards, states, { now, newLimit: 10, newDoneToday: 4 });
  assert.deepEqual(q.due.map((x) => x.id), ["c5"]);
  assert.equal(q.fresh.length, 6);
});

test("questions: wrong answers go to the note and leave after two rights", () => {
  const d = "2026-12-24";
  let s = gradeQuestion(undefined, false, d);
  assert.ok(isWrongNote(s)); assert.equal(s.due, "2026-12-25");
  s = gradeQuestion(s, true, "2026-12-25");
  assert.ok(isWrongNote(s));
  s = gradeQuestion(s, true, "2026-12-26");
  assert.ok(!isWrongNote(s));
});

test("practice: keeps passage questions together and prefers unseen", () => {
  const c = load("n4");
  const stats = {};
  const list = pickPractice(c.questions, stats, { types: ["passage"], count: 6, rand: () => 0.3 });
  assert.ok(list.length >= 6 && list.length <= 8);
  const order = list.map((q) => q.passage);
  const seen = new Set();
  for (let i = 0; i < order.length; i++) {
    if (i && order[i] !== order[i - 1]) assert.ok(!seen.has(order[i]), "passage split");
    seen.add(order[i]);
  }
  const wrongOnly = pickPractice(c.questions, { [c.questions[0].id]: gradeQuestion(null, false) }, { mode: "wrong", count: 10 });
  assert.deepEqual(wrongOnly.map((q) => q.id), [c.questions[0].id]);
});

test("mock: auto papers follow the JLPT mix without repeats", () => {
  for (const lv of ["n5", "n4"]) {
    const c = load(lv);
    const papers = assembleMock(c, c.mocks[0], 42);
    assert.equal(papers.length, 3);
    const all = papers.flatMap((p) => p.questions.map((q) => q.id));
    assert.equal(new Set(all).size, all.length, "no repeats");
    const moji = papers[0].questions.filter((q) => q.type === "kanji_reading").length;
    assert.equal(moji, LEVELS[lv].papers[0].mix.kanji_reading);
    for (const p of papers) assert.ok(p.questions.length > 0, `${lv} ${p.id} empty`);
  }
  const n4 = assembleMock(load("n4"), load("n4").mocks[0], 7);
  assert.equal(n4[0].questions.length, 28, "N4 moji 28 items");
});

test("mock: N3 fixed round has 102 items and full marks pass", () => {
  const c = load("n3");
  const papers = assembleMock(c, c.mocks[0]);
  const all = papers.flatMap((p) => p.questions);
  assert.equal(all.length, 102);
  const answers = Object.fromEntries(all.map((q) => [q.id, q.answer]));
  const r = scoreMock("n3", papers, answers);
  assert.equal(r.total, 180); assert.ok(r.passed);
  const none = scoreMock("n3", papers, {});
  assert.equal(none.total, 0); assert.ok(!none.passed);
});

test("mock: a section below its minimum fails even with a high total", () => {
  const c = load("n4");
  const papers = assembleMock(c, c.mocks[0], 3);
  const answers = {};
  for (const p of papers) for (const q of p.questions) if (q.section !== "choukai") answers[q.id] = q.answer;
  const r = scoreMock("n4", papers, answers);
  assert.equal(r.sections[0].score, 120);
  assert.ok(r.total >= 90);
  assert.ok(!r.passed, "listening 0 < 19 fails");
});

test("dates: exam date and streak", () => {
  assert.equal(nextExamDate(new Date(2026, 11, 23)), "2027-07-04");
  assert.equal(nextExamDate(new Date(2027, 6, 4)), "2027-07-04");
  assert.equal(nextExamDate(new Date(2027, 6, 5)), "2027-12-05");
  const t = "2026-12-24";
  const act = { [t]: { items: 3 }, [addDays(t, -1)]: { items: 1 }, [addDays(t, -2)]: { items: 2 }, [addDays(t, -4)]: { items: 9 } };
  assert.equal(streak(act, t), 3);
  assert.equal(streak({ [addDays(t, -1)]: { items: 1 } }, t), 1, "today not started yet keeps yesterday's streak");
});

test("text: ruby markup and escaping", () => {
  assert.equal(rubyHtml("駅（えき）"), "<ruby>駅<rt>えき</rt></ruby>");
  assert.equal(rubyHtml("<b>⟦会社⟧</b>"), '&lt;b&gt;<u class="target">会社</u>&lt;/b&gt;');
  assert.equal(rubyHtml("（　）"), "（　）");
  assert.equal(plainText("朝（あさ）ご飯（はん）"), "朝ご飯");
});

test("store: persists, exports, imports and migrates", () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const s = createStore(storage);
  s.get().settings.level = "n5";
  s.level("n5").cards.x = { s: 2 };
  s.logActivity("question", { correct: true, ms: 1000 });
  s.save(true);
  const again = createStore(storage);
  assert.equal(again.get().settings.level, "n5");
  assert.equal(again.get().activity[dayKey()].correct, 1);
  const dump = again.exportJson();
  const third = createStore({ getItem: () => null, setItem: () => {} });
  third.importJson(dump);
  assert.deepEqual(third.get().levels.n5.cards.x, { s: 2 });
  assert.throws(() => third.importJson('{"foo":1}'));
  const m = migrate({ settings: { level: "n3" } });
  assert.equal(m.settings.dailyNew, defaultState().settings.dailyNew);
});
