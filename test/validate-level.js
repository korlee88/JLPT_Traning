#!/usr/bin/env node
// Schema check for one level's data folder, without a browser.
//   npm run validate -- n3
// Written for whoever authors a new level (GPT included): every rule here is
// one test/smoke.js enforces for N4 or one CLAUDE.md states, so passing this
// means the files can be switched on without a schema surprise. It checks only
// the files that exist, so a level can be filled in one file at a time.
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const level = process.argv[2];
if (!level || !/^n[1-5]$/.test(level)) {
  console.error("usage: npm run validate -- <n1|n2|n3|n4|n5>");
  process.exit(2);
}
const dir = path.join(ROOT, "data", level);
if (!fs.existsSync(dir)) {
  console.error(`data/${level}/ does not exist`);
  process.exit(2);
}

const errors = [];
const warnings = [];
const err = (file, i, msg) => errors.push(`${file}[${i}]: ${msg}`);
const KANJI = /[\u4E00-\u9FFF]/;
const KANJI_G = /[\u4E00-\u9FFF]/g;
const KANA_ONLY = /^[\u3040-\u30FF\u3000-\u303F\uFF01-\uFF5E\s、。ー・]+$/;
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;
const count = (hay, needle) => hay.split(needle).length - 1;
const read = (name) => {
  const p = path.join(dir, `${name}.json`);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (e) {
    errors.push(`${name}.json: not valid JSON (${e.message})`);
    return null;
  }
};
const usedKanji = new Set();
const checked = [];

// ---- kanji.json: もんだい1 読み / もんだい2 表記 ----
const kanji = read("kanji");
if (kanji) {
  checked.push(`kanji.json ${kanji.length}`);
  const words = new Set();
  const readings = new Map();
  kanji.forEach((e, i) => {
    for (const f of ["word", "reading", "meaning", "sentence", "sentenceKo"])
      if (!nonEmpty(e[f])) err("kanji.json", i, `missing ${f}`);
    if (!nonEmpty(e.word)) return;
    if (!KANJI.test(e.word)) err("kanji.json", i, `${e.word}: word has no kanji`);
    if (words.has(e.word)) err("kanji.json", i, `${e.word}: duplicate word (it is the review key)`);
    words.add(e.word);
    if (nonEmpty(e.reading)) {
      if (!/^[\u3040-\u309Fー]+$/.test(e.reading)) err("kanji.json", i, `${e.word}: reading must be hiragana only`);
      if (readings.has(e.reading)) err("kanji.json", i, `${e.word}: reading ${e.reading} also used by ${readings.get(e.reading)} (choices would collide)`);
      readings.set(e.reading, e.word);
    }
    if (nonEmpty(e.sentence)) {
      if (count(e.sentence, e.word) !== 1) err("kanji.json", i, `${e.word}: sentence must contain the word exactly once`);
      const rest = e.sentence.split(e.word).join("");
      if (KANJI.test(rest)) err("kanji.json", i, `${e.word}: sentence has other kanji (${rest.match(KANJI_G).join("")}) — write everything else in kana`);
    }
    if (nonEmpty(e.sentenceKo) && /[\u3040-\u30FF]/.test(e.sentenceKo)) err("kanji.json", i, `${e.word}: sentenceKo contains Japanese`);
    for (const c of e.word.match(KANJI_G) || []) usedKanji.add(c);
  });
}

// ---- vocab.json: もんだい3 文脈規定 ----
const vocab = read("vocab");
if (vocab) {
  checked.push(`vocab.json ${vocab.length}`);
  const words = new Set();
  vocab.forEach((e, i) => {
    for (const f of ["word", "reading", "meaning", "blank", "blankAnswer", "blankKo"])
      if (!nonEmpty(e[f])) err("vocab.json", i, `missing ${f}`);
    if (!nonEmpty(e.word)) return;
    if (words.has(e.word)) err("vocab.json", i, `${e.word}: duplicate word (it is the review key)`);
    words.add(e.word);
    if (nonEmpty(e.blank)) {
      if (count(e.blank, "（　）") !== 1) err("vocab.json", i, `${e.word}: blank needs exactly one （　） (full-width parens + ideographic space)`);
      if (KANJI.test(e.blank)) err("vocab.json", i, `${e.word}: blank sentence must be all kana`);
    }
    const w = e.blankWrong;
    if (!Array.isArray(w) || w.length !== 3 || !w.every(nonEmpty)) err("vocab.json", i, `${e.word}: blankWrong must be 3 strings`);
    else {
      if (new Set(w).size !== 3) err("vocab.json", i, `${e.word}: blankWrong has duplicates`);
      if (w.includes(e.blankAnswer)) err("vocab.json", i, `${e.word}: blankWrong contains the answer`);
      for (const x of [e.blankAnswer, ...w]) if (nonEmpty(x) && !KANA_ONLY.test(x)) err("vocab.json", i, `${e.word}: choice ${x} must be kana`);
    }
    if (nonEmpty(e.blankKo) && /[\u3040-\u30FF]/.test(e.blankKo)) err("vocab.json", i, `${e.word}: blankKo contains Japanese`);
    for (const c of e.word.match(KANJI_G) || []) usedKanji.add(c);
  });
}

// ---- grammar.json: もんだい1 빈칸 / もんだい2 ★ ----
const grammar = read("grammar");
if (grammar) {
  checked.push(`grammar.json ${grammar.length}`);
  const sentences = new Set();
  const meanings = new Set();
  grammar.forEach((e, i) => {
    for (const f of ["sentence", "meaning", "answer", "note"])
      if (!nonEmpty(e[f])) err("grammar.json", i, `missing ${f}`);
    if (!nonEmpty(e.sentence)) return;
    if (sentences.has(e.sentence)) err("grammar.json", i, "duplicate sentence");
    sentences.add(e.sentence);
    if (meanings.has(e.meaning)) err("grammar.json", i, "duplicate meaning");
    meanings.add(e.meaning);
    if (count(e.sentence, "＿＿＿") !== 1) err("grammar.json", i, "sentence needs exactly one ＿＿＿");
    if (/[()]/.test(e.sentence)) err("grammar.json", i, "half-width paren — furigana uses full-width （ ）");
    if (KANJI.test(e.sentence.replace(/[\u4E00-\u9FFF]+（[^）]*）/g, "")))
      err("grammar.json", i, "some kanji has no furigana — write 漢字（かな）");
    if (/々/.test(e.sentence)) err("grammar.json", i, "々 is outside the app's ruby range — spell it out");
    const c = e.choices;
    if (!Array.isArray(c) || c.length !== 4 || new Set(c).size !== 4) err("grammar.json", i, "choices must be 4 distinct strings");
    else {
      if (c[0] !== e.answer) err("grammar.json", i, "answer must be choices[0] (the app shuffles)");
      if (c.some((x) => /[A-Za-z々]/.test(x))) err("grammar.json", i, "no Latin letters or 々 in choices");
    }
    if (nonEmpty(e.note) && e.note.length < 70) err("grammar.json", i, `note is ${e.note.length} chars; ≥70 — explain the answer AND why each wrong choice fails (meaning or 접속)`);
    if (e.order) {
      const o = e.order;
      const filled = e.sentence.replace("＿＿＿", e.answer);
      if (!Array.isArray(o.ordered) || o.ordered.length !== 4) err("grammar.json", i, "order.ordered must have 4 parts");
      else if (o.prefix + o.ordered.join("") + o.suffix !== filled) err("grammar.json", i, "order: prefix + ordered + suffix must equal the filled sentence");
      if (!(Number.isInteger(o.star) && o.star >= 0 && o.star <= 3)) err("grammar.json", i, "order.star is a 0-based index 0..3");
    }
  });
}

// ---- strokes: every kanji in kanji/vocab words needs KanjiVG data ----
if (usedKanji.size) {
  const strokes = JSON.parse(fs.readFileSync(path.join(ROOT, "data/strokes.json"), "utf8")).strokes;
  const missing = [...usedKanji].filter((c) => !strokes[c]);
  if (missing.length) errors.push(`data/strokes.json: no stroke data for ${missing.length} kanji: ${missing.join("")}`);
}

// ---- overlap with lower levels is allowed but worth knowing ----
for (const lower of ["n5", "n4", "n3", "n2"]) {
  if (lower === level || Number(lower[1]) <= Number(level[1])) continue;
  const p = path.join(ROOT, "data", lower, "kanji.json");
  if (!kanji || !fs.existsSync(p)) continue;
  const prev = new Set(JSON.parse(fs.readFileSync(p, "utf8")).map((e) => e.word));
  const dup = kanji.filter((e) => prev.has(e.word)).map((e) => e.word);
  if (dup.length) warnings.push(`kanji.json: ${dup.length} words already in ${lower} (${dup.slice(0, 10).join(" ")}${dup.length > 10 ? " …" : ""})`);
}

console.log(`data/${level}: ${checked.join(", ") || "no checkable files"}`);
for (const w of warnings) console.log(`warn  ${w}`);
for (const e of errors.slice(0, 200)) console.log(`FAIL  ${e}`);
if (errors.length > 200) console.log(`… and ${errors.length - 200} more`);
if (errors.length) {
  console.log(`\n${errors.length} problem(s).`);
  process.exit(1);
}
console.log("OK");
