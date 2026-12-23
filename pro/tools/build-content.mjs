#!/usr/bin/env node
// Builds pro/content/<level>.json from the repository's authored data.
//
//   node pro/tools/build-content.mjs
//
// Sources:
//   n4  ← data/n4/*.json (the personal tracker's authored sentences and notes)
//   n3  ← data/n3/mock/*.json
//   n5  ← pro/content-src/n5.json (written for the product)
//
// Output is deterministic (seeded shuffles, stable ids), so a re-run on the
// same input produces the same file and diffs stay readable.

import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");
const OUT = join(here, "..", "content");
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

// ---------- helpers ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
}
function shuffle(arr, seedStr) {
  const r = rng(hash(seedStr));
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const pad = (n) => String(n).padStart(4, "0");
// Strip the "漢字（かな）" furigana markup to plain text.
const plain = (s) => String(s).replace(/（[ぁ-ゖァ-ヺー・]+）/g, "");

function q(base) {
  // Normalise: choices are stored with the answer as an index.
  const { choices, answer } = base;
  const idx = choices.indexOf(answer);
  if (idx < 0) throw new Error(`answer not in choices: ${base.id} ${answer}`);
  const out = { ...base, answer: idx };
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === "") delete out[k];
  return out;
}

// Near-miss reading distractors in the style the exam uses:
// voicing, a small っ, a long vowel, small ゃゅょ.
const VOICE = { か:"が",き:"ぎ",く:"ぐ",け:"げ",こ:"ご",さ:"ざ",し:"じ",す:"ず",せ:"ぜ",そ:"ぞ",た:"だ",ち:"ぢ",つ:"づ",て:"で",と:"ど",は:"ば",ひ:"び",ふ:"ぶ",へ:"べ",ほ:"ぼ" };
const UNVOICE = Object.fromEntries(Object.entries(VOICE).map(([a, b]) => [b, a]));
const HALF = { ば:"ぱ",び:"ぴ",ぶ:"ぷ",べ:"ぺ",ぼ:"ぽ",ぱ:"ば",ぴ:"び",ぷ:"ぶ",ぺ:"べ",ぽ:"ぼ" };
const SMALL = { や:"ゃ",ゆ:"ゅ",よ:"ょ",ゃ:"や",ゅ:"ゆ",ょ:"よ" };
const O_ROW = "おこごそぞとどのほぼぽもよろょ";
const U_ROW = "うくぐすずつづぬふぶぷむゆるゅ";
function nearMisses(reading) {
  const out = new Set();
  const chars = [...reading];
  chars.forEach((c, i) => {
    const swap = (to) => { const a = chars.slice(); a[i] = to; out.add(a.join("")); };
    if (VOICE[c] && i > 0) swap(VOICE[c]);
    if (UNVOICE[c]) swap(UNVOICE[c]);
    if (HALF[c]) swap(HALF[c]);
    if (SMALL[c] && i > 0) swap(SMALL[c]);
    if (c === "っ") { const a = chars.slice(); a.splice(i, 1); out.add(a.join("")); }
    if (c === "う" && i > 0 && (O_ROW + U_ROW).includes(chars[i - 1])) { const a = chars.slice(); a.splice(i, 1); out.add(a.join("")); }
  });
  for (let i = 0; i < chars.length - 1; i++) {
    const c = chars[i];
    if (O_ROW.includes(c) && chars[i + 1] !== "う") { const a = chars.slice(); a.splice(i + 1, 0, "う"); out.add(a.join("")); }
    // がくせい→がっせい style: く/つ/ち/き before a k/s/t/p sound becomes っ.
    if ("くつちき".includes(c) && i > 0 && "かきくけこさしすせそたちつてとぱぴぷぺぽ".includes(chars[i + 1])) {
      const a = chars.slice(); a[i] = "っ"; out.add(a.join(""));
    }
  }
  out.delete(reading);
  return [...out];
}


// Look-alike kanji for 表記 distractors (shape, not sound, so a swapped
// spelling is very unlikely to be another valid way to write the reading).
const LOOKALIKE = [
  "待持特", "体休本", "間問聞門", "読続売", "話活", "校枚", "雨両", "先洗", "会合", "社祉",
  "見貝", "目自白", "日目", "土士", "未末", "人入八", "大太犬", "午牛", "左右石", "千干",
  "王玉", "天夫", "力刀", "鳥島", "住注柱", "使便", "銀鉄", "館飯", "遠園", "週近", "買貸",
  "旅族", "料科", "音意", "早草", "計許", "院完", "場湯", "晴暗", "暑署", "漢難", "電雷",
  "車東", "学字", "生星", "名各", "夕多", "毎海", "仕任", "物牧", "肉内", "魚角", "茶草",
  "紙級", "絵給", "線緑", "顔頭", "題類", "親新", "質貨", "問同", "研形", "究空", "員貝",
  "病痛", "院除", "薬楽", "歌欲", "運連", "動働", "重量", "考老", "教数", "習羽", "験険",
  "昼尽", "夜液", "朝潮", "晩免", "店点", "部郡", "屋室", "室窒", "家宇", "族旗", "兄足",
  "弟第", "姉妹", "妹味", "父交", "母毋", "子了", "男田", "女安", "友反", "客容", "主王",
];
const LOOK = {};
for (const g of LOOKALIKE) for (const c of g) LOOK[c] = [...new Set([...(LOOK[c] || []), ...[...g].filter((x) => x !== c)])];
function lookalikeSpellings(word, seedStr) {
  const out = new Set();
  [...word].forEach((c, i) => (LOOK[c] || []).forEach((alt) => { const a = [...word]; a[i] = alt; out.add(a.join("")); }));
  out.delete(word);
  return shuffle([...out], seedStr);
}

// ---------- N4 ----------
function buildN4() {
  const D = (f) => read(`data/n4/${f}.json`);
  const kanji = D("kanji"), vocab = D("vocab"), loan = D("loanword");
  const synonym = D("synonym"), usage = D("usage"), grammar = D("grammar");
  const reading = D("reading"), listening = D("listening"), exam = D("exam");
  const kchar = D("kanjichar"), hira = D("hiragana"), kata = D("katakana");

  // Vocabulary cards (deduped by word).
  const cards = [];
  const seen = new Set();
  const addCard = (c) => { if (seen.has(c.word)) return; seen.add(c.word); cards.push({ id: `n4-v-${pad(cards.length + 1)}`, ...c }); };
  kanji.forEach((k) => addCard({ word: k.word, reading: k.reading, meaning: k.meaning, ex: k.sentence, exKo: k.sentenceKo }));
  vocab.forEach((v) => addCard({ word: v.word, reading: v.reading, meaning: v.meaning, ex: v.blank.replace("（　）", v.blankAnswer), exKo: v.blankKo }));
  loan.forEach((l) => addCard({ word: l.word, reading: l.word, meaning: l.meaning }));

  const kanjiCards = Object.entries(kchar).map(([ch, v], i) => ({
    id: `n4-k-${pad(i + 1)}`, char: ch, meaning: v.meaning, on: v.on, kun: v.kun, note: v.note,
  }));

  const qs = [];
  let n = 0;
  const id = (t) => `n4-${t}-${pad(++n)}`;

  // もんだい1: 漢字読み (sentence with the target underlined)
  const readingsByLen = {};
  kanji.forEach((k) => { (readingsByLen[k.reading.length] ||= []).push(k.reading); });
  kanji.forEach((k, i) => {
    const near = shuffle(nearMisses(k.reading), "nm" + k.word);
    const others = shuffle((readingsByLen[k.reading.length] || []).filter((r) => r !== k.reading), "ot" + k.word);
    const wrong = [...new Set([...near, ...others])].filter((r) => r !== k.reading).slice(0, 3);
    if (wrong.length < 3) return;
    qs.push(q({
      id: id("rk"), type: "kanji_reading", section: "moji",
      prompt: k.sentence.replace(k.word, `⟦${k.word}⟧`),
      choices: shuffle([k.reading, ...wrong], "c" + k.word), answer: k.reading,
      ko: k.sentenceKo, explain: `${k.word}（${k.reading}）= ${k.meaning}`,
    }));
  });
  // もんだい2: 表記 (reading underlined → pick the kanji spelling)
  const words = kanji.map((k) => k.word);
  const cardWords = new Set(cards.map((c) => c.word));
  kanji.forEach((k) => {
    const kanaOf = (w) => w.replace(/[一-龯々]/g, "*");
    const sameLen = words.filter((w) => w !== k.word && [...w].length === [...k.word].length && kanaOf(w).replace(/[^*]/g, "").length === kanaOf(k.word).replace(/[^*]/g, "").length);
    const sharing = sameLen.filter((w) => [...w].some((c) => k.word.includes(c)));
    const look = lookalikeSpellings(k.word, "lk" + k.word).filter((w) => !cardWords.has(w));
    const wrong = [...new Set([...look.slice(0, 2), ...shuffle(sharing, "s" + k.word), ...shuffle(sameLen, "l" + k.word), ...look.slice(2)])].slice(0, 3);
    if (wrong.length < 3) return;
    qs.push(q({
      id: id("wk"), type: "kanji_writing", section: "moji",
      prompt: k.sentence.replace(k.word, `⟦${k.reading}⟧`),
      choices: shuffle([k.word, ...wrong], "w" + k.word), answer: k.word,
      ko: k.sentenceKo, explain: `${k.reading} = ${k.word}（${k.meaning}）`,
    }));
  });
  // もんだい3: 文脈規定
  vocab.forEach((v) => qs.push(q({
    id: id("cx"), type: "context", section: "moji",
    prompt: v.blank, choices: shuffle([v.blankAnswer, ...v.blankWrong], "cx" + v.word), answer: v.blankAnswer,
    ko: v.blankKo, explain: `${v.word}（${v.reading}）= ${v.meaning}`,
  })));
  exam.context.forEach((e) => qs.push(q({ id: id("cx"), type: "context", section: "moji", prompt: e.sentence.replace("＿＿＿", "（　）"), choices: e.choices, answer: e.answer, ko: e.meaning, explain: e.note })));
  // もんだい4: 言い換え
  synonym.forEach((s) => qs.push(q({
    id: id("sy"), type: "synonym", section: "moji", prompt: s.sentence, choices: s.choices, answer: s.answer,
    ko: s.meaning, explain: s.answerKo ? `정답 문장: ${s.answerKo}` : "",
  })));
  exam.synonym.forEach((e) => qs.push(q({ id: id("sy"), type: "synonym", section: "moji", prompt: e.sentence, choices: e.choices, answer: e.answer, ko: e.meaning, explain: e.note })));
  // もんだい5: 用法
  usage.forEach((u) => qs.push(q({
    id: id("us"), type: "usage", section: "moji", prompt: u.word, choices: u.choices, answer: u.answer,
    ko: u.meaning, explain: u.ko ? `정답 문장: ${u.ko}` : "",
  })));
  exam.usage.forEach((e) => qs.push(q({ id: id("us"), type: "usage", section: "moji", prompt: e.word, choices: e.choices, answer: e.answer, ko: e.meaning, explain: e.note })));
  // 文法1: 文の文法
  grammar.forEach((g) => {
    qs.push(q({ id: id("gr"), type: "grammar", section: "bunpou", prompt: g.sentence.replace("＿＿＿", "（　）"), choices: g.choices, answer: g.answer, ko: g.meaning, explain: g.note }));
    if (g.order) {
      const o = g.order;
      qs.push(q({
        id: id("od"), type: "order", section: "bunpou",
        prompt: o.prefix + o.ordered.map((_, i) => (i === o.star ? "★" : "＿")).join(" ") + o.suffix,
        parts: shuffle(o.ordered, "op" + g.sentence),
        choices: shuffle(o.ordered, "oc" + g.sentence), answer: o.ordered[o.star],
        ko: g.meaning, explain: `완성: ${o.prefix}${o.ordered.join("")}${o.suffix}`,
      }));
    }
  });
  exam.order.forEach((o) => qs.push(q({
    id: id("od"), type: "order", section: "bunpou",
    prompt: o.prefix + o.ordered.map((_, i) => (i === o.star ? "★" : "＿")).join(" ") + o.suffix,
    parts: shuffle(o.ordered, "op" + o.prefix + o.suffix),
    choices: shuffle(o.ordered, "oc" + o.prefix + o.suffix), answer: o.ordered[o.star],
    ko: o.meaning, explain: o.note,
  })));
  // 読解
  const passages = [];
  const addPassage = (p) => { const pid = `n4-p-${pad(passages.length + 1)}`; passages.push({ id: pid, ...p }); return pid; };
  reading.forEach((r) => {
    const pid = addPassage({ body: r.ruby || r.passage, ko: r.translation });
    qs.push(q({ id: id("rd"), type: "passage", section: "dokkai", passage: pid, prompt: r.question, choices: r.choices, answer: r.answer, ko: r.questionTranslation, explain: r.note }));
  });
  exam.cloze.forEach((c) => {
    const pid = addPassage({ title: c.title, body: c.ruby, ko: c.translation });
    c.blanks.forEach((b, i) => qs.push(q({ id: id("cl"), type: "cloze", section: "bunpou", passage: pid, prompt: `（${i + 1}）에 들어갈 말`, choices: b.choices, answer: b.answer, explain: b.note })));
  });
  [...exam.longread, ...exam.infosearch].forEach((c) => {
    const pid = addPassage({ title: c.title, body: c.ruby || c.notice, ko: c.translation });
    c.questions.forEach((x) => qs.push(q({ id: id("rd"), type: "passage", section: "dokkai", passage: pid, prompt: x.question, choices: x.choices, answer: x.answer, ko: x.questionTranslation, explain: x.note })));
  });
  // 聴解 (spoken with the device's Japanese voice)
  exam.task.forEach((t) => qs.push(q({
    id: id("lt"), type: "listen_task", section: "choukai", lines: t.lines, prompt: t.question,
    choices: t.choices, answer: t.answer, ko: t.questionTranslation, explain: t.note,
  })));
  exam.utterance.forEach((u) => qs.push(q({ id: id("lu"), type: "listen_utterance", section: "choukai", prompt: u.situation, choices: u.choices, answer: u.answer, explain: u.note, speakChoices: true })));
  exam.response.forEach((u) => qs.push(q({ id: id("lr"), type: "listen_response", section: "choukai", lines: [["", u.line]], prompt: "알맞은 대답을 고르세요", choices: u.choices, answer: u.answer, explain: u.note, speakChoices: true })));
  listening.forEach((l) => qs.push(q({
    id: id("lm"), type: "listen_meaning", section: "choukai", lines: [["", l.script]], prompt: "들은 문장의 뜻은?",
    choices: shuffle([l.meaning, ...l.choices], "lm" + l.script), answer: l.meaning, explain: `스크립트: ${l.script}`,
  })));

  return {
    level: "n4", label: "N4",
    cards, kanji: kanjiCards, passages, questions: qs,
    kana: { hiragana: hira, katakana: kata },
    mocks: [{ id: "n4-mock-a", title: "N4 실전 모의고사 A", kind: "auto" }],
  };
}

// ---------- N3 (fixed mock rounds) ----------
function buildN3() {
  const dir = join(ROOT, "data/n3/mock");
  const files = readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).sort((a, b) => parseInt(a) - parseInt(b));
  const passages = [];
  const qs = [];
  const mocks = [];
  let n = 0;
  const id = (t) => `n3-${t}-${pad(++n)}`;
  const addPassage = (p) => { const pid = `n3-p-${pad(passages.length + 1)}`; passages.push({ id: pid, ...p }); return pid; };
  for (const f of files) {
    const m = JSON.parse(readFileSync(join(dir, f), "utf8"));
    const ids = { moji: [], bunpou: [], choukai: [] };
    const push = (sec, x) => { qs.push(q(x)); ids[sec].push(x.id); };
    const M = m.moji, B = m.bunpou, C = m.choukai;
    M["1"].forEach((x) => push("moji", { id: id("rk"), type: "kanji_reading", section: "moji", prompt: x.prompt.replace(x.target, `⟦${x.target}⟧`), choices: x.choices, answer: x.answer, explain: x.note }));
    M["2"].forEach((x) => push("moji", { id: id("wk"), type: "kanji_writing", section: "moji", prompt: x.prompt.replace(x.target, `⟦${x.target}⟧`), choices: x.choices, answer: x.answer, explain: x.note }));
    M["3"].forEach((x) => push("moji", { id: id("cx"), type: "context", section: "moji", prompt: x.prompt, choices: x.choices, answer: x.answer, explain: x.note }));
    M["4"].forEach((x) => push("moji", { id: id("sy"), type: "synonym", section: "moji", prompt: x.prompt.replace(x.target, `⟦${x.target}⟧`), choices: x.choices, answer: x.answer, explain: x.note }));
    M["5"].forEach((x) => push("moji", { id: id("us"), type: "usage", section: "moji", prompt: x.prompt, choices: x.choices, answer: x.answer, explain: x.note }));
    B["1"].forEach((x) => push("bunpou", { id: id("gr"), type: "grammar", section: "bunpou", prompt: x.prompt, choices: x.choices, answer: x.answer, explain: x.note }));
    B["2"].forEach((x) => push("bunpou", {
      id: id("od"), type: "order", section: "bunpou",
      prompt: x.prefix + x.ordered.map((_, i) => (i === x.star ? "★" : "＿")).join(" ") + x.suffix,
      parts: shuffle(x.ordered, "op" + x.prefix + x.suffix), choices: shuffle(x.ordered, "oc" + x.prefix + x.suffix), answer: x.ordered[x.star], explain: x.note,
    }));
    for (const k of ["3", "4", "5", "6", "7"]) {
      B[k].forEach((p) => {
        const pid = addPassage({ title: p.title, body: p.body, ko: p.translation });
        p.questions.forEach((x) => push("bunpou", { id: id(k === "3" ? "cl" : "rd"), type: k === "3" ? "cloze" : "passage", section: k === "3" ? "bunpou" : "dokkai", passage: pid, prompt: x.prompt, choices: x.choices, answer: x.answer, explain: x.note }));
      });
    }
    ["1", "2", "3"].forEach((k) => C[k].forEach((x) => push("choukai", {
      id: id("lt"), type: "listen_task", section: "choukai", intro: x.intro, lines: x.lines, prompt: x.question,
      choices: x.choices, answer: x.answer, explain: x.note, speakChoices: !!x.audioChoices,
    })));
    C["4"].forEach((x) => push("choukai", { id: id("lu"), type: "listen_utterance", section: "choukai", prompt: x.situation, choices: x.choices, answer: x.answer, explain: x.note, speakChoices: true }));
    C["5"].forEach((x) => push("choukai", { id: id("lr"), type: "listen_response", section: "choukai", lines: [["", x.line]], prompt: "알맞은 대답을 고르세요", choices: x.choices, answer: x.answer, explain: x.note, speakChoices: true }));
    mocks.push({ id: `n3-mock-${m.round}`, title: m.title, kind: "fixed", items: ids });
  }
  return { level: "n3", label: "N3", cards: [], kanji: [], passages, questions: qs, mocks };
}

// ---------- N5 (authored for the product) ----------
function buildN5() {
  const src = JSON.parse(readFileSync(join(here, "..", "content-src", "n5.json"), "utf8"));
  const cards = src.vocab.map(([word, reading, meaning, ex, exKo], i) => ({ id: `n5-v-${pad(i + 1)}`, word, reading, meaning, ex, exKo }));
  const kanji = src.kanji.map(([char, meaning, on, kun, note], i) => ({ id: `n5-k-${pad(i + 1)}`, char, meaning, on, kun, note }));
  const qs = [];
  let n = 0;
  const id = (t) => `n5-${t}-${pad(++n)}`;
  // Readings/spellings from vocab entries whose word has kanji and whose example contains it.
  const kanjiWords = src.vocab.filter(([w, r, , ex]) => /[一-龯]/.test(w) && ex && plain(ex).includes(w));
  const byLen = {};
  kanjiWords.forEach(([, r]) => (byLen[r.length] ||= []).push(r));
  kanjiWords.forEach(([w, r, m, ex, exKo]) => {
    const near = shuffle(nearMisses(r), "nm" + w);
    const others = shuffle((byLen[r.length] || []).filter((x) => x !== r), "ot" + w);
    const wrong = [...new Set([...near, ...others])].filter((x) => x !== r).slice(0, 3);
    if (wrong.length < 3) return;
    qs.push(q({ id: id("rk"), type: "kanji_reading", section: "moji", prompt: plain(ex).replace(w, `⟦${w}⟧`), choices: shuffle([r, ...wrong], "c" + w), answer: r, ko: exKo, explain: `${w}（${r}）= ${m}` }));
  });
  const ws = kanjiWords.map(([w]) => w);
  const cardWords = new Set(src.vocab.map(([w]) => w));
  kanjiWords.forEach(([w, r, m, ex, exKo]) => {
    const kanaOf = (x) => x.replace(/[一-龯々]/g, "*");
    const sameLen = ws.filter((x) => x !== w && [...x].length === [...w].length && kanaOf(x) .replace(/[^*]/g, "").length === kanaOf(w).replace(/[^*]/g, "").length);
    const sharing = sameLen.filter((x) => [...x].some((c) => w.includes(c)));
    const look = lookalikeSpellings(w, "lk" + w).filter((x) => !cardWords.has(x));
    const wrong = [...new Set([...look.slice(0, 2), ...shuffle(sharing, "s" + w), ...shuffle(sameLen, "l" + w), ...look.slice(2)])].slice(0, 3);
    if (wrong.length < 3) return;
    qs.push(q({ id: id("wk"), type: "kanji_writing", section: "moji", prompt: plain(ex).replace(w, `⟦${r}⟧`), choices: shuffle([w, ...wrong], "w" + w), answer: w, ko: exKo, explain: `${r} = ${w}（${m}）` }));
  });
  src.context.forEach((x) => qs.push(q({ id: id("cx"), type: "context", section: "moji", prompt: x.s, choices: x.c, answer: x.a, ko: x.ko, explain: x.note })));
  src.synonym.forEach((x) => qs.push(q({ id: id("sy"), type: "synonym", section: "moji", prompt: x.s, choices: x.c, answer: x.a, ko: x.ko, explain: x.note })));
  src.grammar.forEach((x) => qs.push(q({ id: id("gr"), type: "grammar", section: "bunpou", prompt: x.s, choices: x.c, answer: x.a, ko: x.ko, explain: x.note })));
  src.order.forEach((x) => qs.push(q({
    id: id("od"), type: "order", section: "bunpou",
    prompt: x.prefix + x.ordered.map((_, i) => (i === x.star ? "★" : "＿")).join(" ") + x.suffix,
    parts: shuffle(x.ordered, "op" + x.prefix), choices: shuffle(x.ordered, "oc" + x.prefix), answer: x.ordered[x.star],
    ko: x.ko, explain: `완성: ${x.prefix}${x.ordered.join("")}${x.suffix}`,
  })));
  const passages = [];
  src.reading.forEach((p, i) => {
    const pid = `n5-p-${pad(i + 1)}`;
    passages.push({ id: pid, title: p.title, body: p.body, ko: p.ko });
    p.q.forEach((x) => qs.push(q({ id: id("rd"), type: "passage", section: "dokkai", passage: pid, prompt: x.q, choices: x.c, answer: x.a, ko: x.qko, explain: x.note })));
  });
  src.utterance.forEach((x) => qs.push(q({ id: id("lu"), type: "listen_utterance", section: "choukai", prompt: x.situation, choices: x.c, answer: x.a, explain: x.note, speakChoices: true })));
  src.response.forEach((x) => qs.push(q({ id: id("lr"), type: "listen_response", section: "choukai", lines: [["", x.line]], prompt: "알맞은 대답을 고르세요", choices: x.c, answer: x.a, explain: x.note, speakChoices: true })));
  src.task.forEach((x) => qs.push(q({ id: id("lt"), type: "listen_task", section: "choukai", lines: x.lines, prompt: x.q, choices: x.c, answer: x.a, ko: x.qko, explain: x.note })));
  const hira = read("data/n4/hiragana.json"), kata = read("data/n4/katakana.json");
  return {
    level: "n5", label: "N5", cards, kanji, passages, questions: qs,
    kana: { hiragana: hira, katakana: kata },
    mocks: [{ id: "n5-mock-a", title: "N5 실전 모의고사 A", kind: "auto" }],
  };
}

// ---------- write ----------
mkdirSync(OUT, { recursive: true });
const builders = { n5: buildN5, n4: buildN4, n3: buildN3 };
const index = [];
for (const [lv, fn] of Object.entries(builders)) {
  if (lv === "n5" && !existsSync(join(here, "..", "content-src", "n5.json"))) continue;
  const c = fn();
  c.version = 1;
  writeFileSync(join(OUT, `${lv}.json`), JSON.stringify(c));
  const counts = { cards: c.cards.length, kanji: c.kanji.length, questions: c.questions.length, passages: c.passages.length, mocks: c.mocks.length };
  index.push({ level: lv, label: c.label, ...counts });
  console.log(lv, counts);
}
writeFileSync(join(OUT, "index.json"), JSON.stringify(index, null, 1));
