// pwa/data/<level>.json 형식 검사 (브라우저 없이). 사용: node test/pwa-validate.js [n5 n4 ...]
// 정답 위치·중복·후리가나 누락처럼 사람이 놓치기 쉬운 것을 잡는다. 내용의 사실 정확성은 사람이 본다.
const fs = require("fs");
const path = require("path");
const Core = require("../pwa/core.js");

const POS = new Set(["n", "v", "a", "na", "adv", "x", "k"]);
const RUBY_LEVELS = new Set(["n5", "n4"]); // 이 급수는 문법·독해의 모든 한자에 후리가나가 있어야 한다
const KANJI = /[一-鿿々]/;

function check(level) {
  const file = path.join(__dirname, "..", "pwa", "data", level + ".json");
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const errs = [];
  const err = (m) => errs.push(`${level}: ${m}`);
  if (d.level !== level) err(`level 필드가 ${d.level}`);

  function rubyOk(s, where) {
    const open = (s.match(/\{/g) || []).length, close = (s.match(/\}/g) || []).length;
    if (open !== close) err(`${where}: { } 개수 불일치 — ${s}`);
    const stripped = s.replace(/\{([^|{}]+)\|([^|{}]+)\}/g, "");
    if (/[{}|]/.test(stripped)) err(`${where}: 깨진 후리가나 표기 — ${s}`);
    s.replace(/\{([^|{}]+)\|([^|{}]+)\}/g, (m, base, rt) => {
      if (!KANJI.test(base)) err(`${where}: 한자 없는 후리가나 ${m}`);
      if (!/^[぀-ゟー]+$/.test(rt)) err(`${where}: 후리가나가 히라가나가 아님 ${m}`);
    });
    if (RUBY_LEVELS.has(level) && KANJI.test(stripped)) err(`${where}: 후리가나 없는 한자 — ${stripped.match(/[一-鿿々]+/g).join(",")}`);
    if (/[a-zA-Z]/.test(Core.plain(s)) && !/[A-Z]「/.test(s)) err(`${where}: 알파벳 포함 — ${s}`);
  }

  const seenV = new Set(), meanings = {};
  (d.vocab || []).forEach((v, i) => {
    const w = `vocab[${i}] ${v[0]}`;
    if (!Array.isArray(v) || v.length !== 4) return err(`${w}: [단어,읽기,뜻,품사] 4칸이어야 함`);
    if (!POS.has(v[3])) err(`${w}: 품사 ${v[3]}`);
    if (!/^[぀-ヿー]+$/.test(v[1])) err(`${w}: 읽기가 가나가 아님 ${v[1]}`);
    if (!v[2] || /[぀-ヿ]/.test(v[2])) err(`${w}: 뜻이 비었거나 일본어가 섞임`);
    if (!KANJI.test(v[0]) && v[0] !== v[1]) err(`${w}: 가나 단어는 읽기와 같아야 함`);
    const key = v[0] + "|" + v[1];
    if (seenV.has(key)) err(`${w}: 중복`);
    seenV.add(key);
    meanings[v[2]] = (meanings[v[2]] || 0) + 1;
  });
  Object.keys(meanings).forEach((m) => { if (meanings[m] > 1) err(`뜻 중복 "${m}" ×${meanings[m]} (역방향 문제가 모호해짐)`); });

  function choiceSet(c, a, where, minEx, ex) {
    if (!Array.isArray(c) || c.length !== 4) err(`${where}: 선택지는 4개`);
    else if (new Set(c.map(Core.plain)).size !== 4) err(`${where}: 선택지 중복`);
    if (!Number.isInteger(a) || !(a >= 0 && a < (c || []).length)) err(`${where}: 정답 인덱스 ${a}`);
    if (!ex || ex.length < minEx) err(`${where}: 해설이 너무 짧음(${(ex || "").length}자)`);
    (c || []).forEach((x, k) => rubyOk(x, `${where} 선택지${k + 1}`));
  }

  const gids = new Set();
  (d.grammar || []).forEach((g, i) => {
    const w = `grammar[${i}] ${g.id}`;
    if (!g.id || gids.has(g.id)) err(`${w}: id 없음/중복`);
    gids.add(g.id);
    if (!g.p) err(`${w}: 문법 항목명(p) 없음`);
    if ((g.q.match(/＿＿/g) || []).length !== 1) err(`${w}: 빈칸(＿＿)은 정확히 1개`);
    if (!g.ko || /[぀-ヿ]/.test(g.ko)) err(`${w}: 번역(ko) 없음/일본어 섞임`);
    rubyOk(g.q, w);
    choiceSet(g.c, g.a, w, 40, g.ex);
  });

  // 문맥 어휘(文脈規定): 문법과 같은 모양. p는 정답 단어(사전형), 오답 3개도 같은 품사의 실제 단어여야 한다.
  const cids = new Set(), cq = new Set();
  (d.ctx || []).forEach((g, i) => {
    const w = `ctx[${i}] ${g.id}`;
    if (!g.id || cids.has(g.id)) err(`${w}: id 없음/중복`);
    cids.add(g.id);
    if (!g.p) err(`${w}: 정답 단어(p) 없음`);
    if (cq.has(g.q)) err(`${w}: 같은 문장 중복`);
    cq.add(g.q);
    if ((g.q.match(/＿＿/g) || []).length !== 1) err(`${w}: 빈칸(＿＿)은 정확히 1개`);
    if (!g.ko || /[぀-ヿ]/.test(g.ko)) err(`${w}: 번역(ko) 없음/일본어 섞임`);
    rubyOk(g.q, w);
    choiceSet(g.c, g.a, w, 30, g.ex);
  });

  const rids = new Set();
  (d.reading || []).forEach((r, i) => {
    const w = `reading[${i}] ${r.id}`;
    if (!r.id || rids.has(r.id)) err(`${w}: id 없음/중복`);
    rids.add(r.id);
    if (!r.title || !r.text || !r.ko) err(`${w}: title/text/ko 필요`);
    rubyOk(r.text, w + " 본문");
    rubyOk(r.title, w + " 제목");
    if (!r.qs || !r.qs.length) err(`${w}: 문제 없음`);
    (r.qs || []).forEach((q, k) => {
      rubyOk(q.q, `${w} Q${k + 1}`);
      if (!q.ko) err(`${w} Q${k + 1}: 질문 번역(ko) 없음`);
      choiceSet(q.c, q.a, `${w} Q${k + 1}`, 30, q.ex);
    });
  });

  // 실제로 문제를 만들어 보며 선택지가 4개·중복 없음·정답 포함인지 확인
  const rng = Core.rngFrom(7);
  (d.vocab || []).forEach((v) => {
    Core.vocabModes(v).forEach((mode) => {
      const q = Core.buildVocabQuestion(level, v, d.vocab, mode, rng);
      if (q.choices.length !== 4 || new Set(q.choices).size !== 4 || q.answer < 0)
        err(`생성 실패 ${v[0]} ${mode}: ${q.choices.join("/")}`);
    });
  });
  const counts = { vocab: (d.vocab || []).length, ctx: (d.ctx || []).length, grammar: (d.grammar || []).length, reading: (d.reading || []).length,
    readingQ: (d.reading || []).reduce((s, r) => s + r.qs.length, 0) };
  // 정답이 혼자 가장 긴 독해 문항이 많으면 지문을 안 읽고 "가장 긴 것"을 골라도 맞힌다(우연이면 약 25%).
  const rqs = (d.reading || []).flatMap((r) => r.qs);
  const longest = rqs.filter((q) => { const L = q.c.map((c) => c.length), m = Math.max(...L); return L[q.a] === m && L.filter((x) => x === m).length === 1; }).length;
  if (rqs.length >= 10 && longest / rqs.length > 0.35)
    err(`독해 정답이 혼자 가장 긴 문항 ${longest}/${rqs.length} — 35% 이하로(오답을 늘리거나 정답을 다듬기)`);
  const bp = Core.MOCK[level];
  if (counts.vocab < bp.vocab * 2 || counts.grammar < bp.grammar * 2 || counts.reading < bp.reading + 1)
    err(`모의고사 1회분의 2배(어휘 ${bp.vocab * 2}, 문법 ${bp.grammar * 2}, 지문 ${bp.reading + 1})에 못 미침`);
  return { errs, counts };
}

const levels = process.argv.slice(2).length ? process.argv.slice(2) : Core.LEVELS.filter((l) =>
  fs.existsSync(path.join(__dirname, "..", "pwa", "data", l + ".json")));
let bad = 0;
levels.forEach((l) => {
  const { errs, counts } = check(l);
  console.log(`${l}: 단어 ${counts.vocab} · 문맥 ${counts.ctx} · 문법 ${counts.grammar} · 지문 ${counts.reading}(문제 ${counts.readingQ}) — ${errs.length ? errs.length + "건 오류" : "OK"}`);
  errs.slice(0, 40).forEach((e) => console.log("  ✗ " + e));
  bad += errs.length;
});
// 급수 사이의 같은 단어: 오늘의 학습에서 두 급수 카드가 따로 쌓이고, 진도 숫자가 부풀려진다.
// 급수별 작업자가 병렬로 문항을 쓰므로 합칠 때 이 검사로 잡는다. 쉬운 급수 쪽을 남긴다.
if (levels.length > 1) {
  const owner = {};
  levels.slice().sort((a, b) => Core.LEVELS.indexOf(a) - Core.LEVELS.indexOf(b)).forEach((l) => {
    const d = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "pwa", "data", l + ".json"), "utf8"));
    (d.vocab || []).forEach((v) => {
      const k = v[0] + "|" + v[1];
      if (owner[k]) { console.log(`  ✗ 급수 간 중복 ${v[0]}(${v[1]}): ${owner[k]} · ${l} — ${l}에서 빼야 함`); bad++; }
      else owner[k] = l;
    });
  });
}
process.exit(bad ? 1 : 0);
