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
  // 인코딩이 깨지면 글자가 ???? 로 바뀐다 — 형식은 멀쩡해서 다른 검사에 안 걸린다
  for (const [k, list] of Object.entries(d)) if (Array.isArray(list)) list.forEach((x) => {
    if (/\?\?|\uFFFD|[\u0400-\u04FF]/.test(JSON.stringify(x))) err(`${k} ${x.id || x[0]}: 깨진 글자`);
  });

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

  // 문법·문맥 공통: 한 항목이 가진 문장마다(대표 문장 + alt) 같은 기준으로 본다. 유의어는 [[밑줄]], 배열은 조각 s와 ★ 자리 k.
  const norm = (s) => Core.plain(s).replace(/[\s　。、！？「」＿★\[\]]/g, "");
  const seenQ = new Map();
  function sentence(q, ko, w) {
    if (!ko || /[぀-ヿ]/.test(ko)) err(`${w}: 번역(ko) 없음/일본어 섞임`);
    else if (/＿/.test(ko)) err(`${w}: 번역(ko)에 빈칸이 남음 — 답한 뒤 그대로 보이므로 정답을 채워 쓴다`);
    rubyOk(q.replace(/\[\[|\]\]/g, ""), w);
    const k = norm(q);
    if (seenQ.has(k)) err(`${w}: ${seenQ.get(k)}와 같은 문장`);
    seenQ.set(k, w);
  }
  function fillItem(g, w, minEx) {
    if (g.t === "order") {
      if ((g.q.match(/＿＿/g) || []).length !== 1) err(`${w}: 빈칸(＿＿)은 정확히 1개`);
      if (!Array.isArray(g.s) || g.s.length !== 4 || new Set(g.s.map(Core.plain)).size !== 4) return err(`${w}: 조각 s는 서로 다른 4개`);
      if (!Number.isInteger(g.k) || g.k < 0 || g.k > 3) err(`${w}: ★ 자리 k는 0~3`);
      if (g.alt) err(`${w}: 배열 문제는 alt 대신 ★ 자리를 바꿔 낸다`);
      if (!g.ex || g.ex.length < 40) err(`${w}: 해설이 너무 짧음`);
      return sentence(Core.fullSentence(level, g), g.ko, w);
    }
    if (g.alt && (!Array.isArray(g.alt) || !g.alt.length)) return err(`${w}: alt는 비지 않은 배열`);
    [g].concat(g.alt || []).forEach((x, i) => {
      const at = i ? `${w} alt${i}` : w, mark = g.t === "para" ? /\[\[[^\[\]]+\]\]/g : /＿＿/g;
      if ((x.q.match(mark) || []).length !== 1) err(`${at}: ${g.t === "para" ? "밑줄 [[ ]]" : "빈칸(＿＿)"}은 정확히 1개`);
      sentence(x.q, x.ko, at);
      choiceSet(x.c, x.a, at, i ? 40 : minEx, x.ex);
    });
  }

  const gids = new Set();
  (d.grammar || []).forEach((g, i) => {
    const w = `grammar[${i}] ${g.id}`;
    if (!g.id || gids.has(g.id)) err(`${w}: id 없음/중복`);
    gids.add(g.id);
    if (!g.p) err(`${w}: 문법 항목명(p) 없음`);
    if (g.t && g.t !== "order") err(`${w}: 문법의 t는 order만`);
    fillItem(g, w, 40);
  });

  // 문맥 어휘(文脈規定): 문법과 같은 모양. p는 정답 단어(사전형), 오답 3개도 같은 품사의 실제 단어여야 한다.
  const cids = new Set();
  (d.ctx || []).forEach((g, i) => {
    const w = `ctx[${i}] ${g.id}`;
    if (!g.id || cids.has(g.id)) err(`${w}: id 없음/중복`);
    cids.add(g.id);
    if (!g.p) err(`${w}: 정답 단어(p) 없음`);
    if (g.t && g.t !== "para") err(`${w}: 문맥의 t는 para만`);
    fillItem(g, w, 30);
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

  // 청해: 기기 음성(TTS)이 읽으므로 글자로는 맞아도 소리로 틀리는 것을 잡는다.
  // 숫자는 4時(よじ)·1日(ついたち)처럼 음성이 잘못 읽기 쉬워 후리가나로 읽기를 정해 둔다.
  const LT = Core.LISTEN_TYPES;
  const LISTEN_MAX = { n5: 230, n4: 290, n3: 380, n2: 440, n1: 500 }; // 들려주는 글 전체 글자 수(대략 30초~1분 반)
  const lids = new Set(), lfirst = new Set(), ltypes = {};
  function spokenOk(s, where) {
    if (/[0-9０-９]/.test(String(s).replace(/\{([^|{}]+)\|([^|{}]+)\}/g, ""))) err(`${where}: 숫자는 {4時|よじ}처럼 읽기를 달아야 함 — ${s}`);
    if (/[ａ-ｚＡ-Ｚ]/.test(Core.plain(s))) err(`${where}: 알파벳은 음성이 읽지 못함 — ${s}`); // 반각 알파벳은 rubyOk가 잡는다
  }
  function koOk(s, where) { if (!s || /[぀-ヿ]/.test(s)) err(`${where}: 번역 없음/일본어 섞임`); }
  (d.listening || []).forEach((x, i) => {
    const w = `listening[${i}] ${x.id}`, T = LT[x.t];
    if (!x.id || lids.has(x.id)) err(`${w}: id 없음/중복`);
    lids.add(x.id);
    if (!T) return err(`${w}: 유형 t는 ${Object.keys(LT).join("/")} 중 하나`);
    if (T.levels.indexOf(level) < 0) err(`${w}: ${x.t}는 ${level} 시험에 없는 유형`);
    ltypes[x.t] = (ltypes[x.t] || 0) + 1;
    const needSit = T.q === "both" || T.q === "after";
    if (needSit !== !!x.sit) err(`${w}: sit(상황 설명)는 task·point·gist에만 있어야 함`);
    if (!!T.q !== !!x.q) err(`${w}: q(질문)는 resp를 뺀 유형에만 있어야 함`);
    if (x.sit) { rubyOk(x.sit, w + " sit"); spokenOk(x.sit, w + " sit"); }
    if (x.q) { rubyOk(x.q, w + " q"); spokenOk(x.q, w + " q"); }
    if (x.sit || x.q) koOk(x.qko, w + " qko");
    else if (x.qko) err(`${w}: qko는 sit·q가 있을 때만`);
    const s = x.s || [];
    if (!Array.isArray(s) || s.length < T.lines[0] || s.length > T.lines[1]) err(`${w}: 대본 s는 ${T.lines[0]}~${T.lines[1]}줄`);
    s.forEach((ln, k) => {
      if (!Array.isArray(ln) || ln.length !== 3 || (ln[0] !== "F" && ln[0] !== "M")) return err(`${w} s${k + 1}: ["F"|"M", 일본어, 한국어]`);
      if (!ln[1]) err(`${w} s${k + 1}: 대사 없음`);
      rubyOk(ln[1], `${w} s${k + 1}`); spokenOk(ln[1], `${w} s${k + 1}`); koOk(ln[2], `${w} s${k + 1}`);
    });
    if ((x.t === "task" || x.t === "point") && new Set(s.map((ln) => ln[0])).size < 2) err(`${w}: 대화는 두 사람(F·M)이 말해야 함`);
    if (s[0] && Array.isArray(s[0])) {
      const k1 = Core.plain(s[0][1]);
      if (lfirst.has(k1)) err(`${w}: 첫 대사가 다른 문항과 같음`);
      lfirst.add(k1);
    }
    if (!Array.isArray(x.c) || x.c.length !== T.n) err(`${w}: 선택지는 ${T.n}개`);
    else if (new Set(x.c.map(Core.plain)).size !== T.n) err(`${w}: 선택지 중복`);
    (x.c || []).forEach((c, k) => { rubyOk(c, `${w} 선택지${k + 1}`); if (T.spoken) spokenOk(c, `${w} 선택지${k + 1}`); });
    if (!Array.isArray(x.cko) || x.cko.length !== (x.c || []).length) err(`${w}: cko(선택지 번역)는 선택지와 같은 개수`);
    else x.cko.forEach((c, k) => koOk(c, `${w} 선택지${k + 1} 번역`));
    if (!Number.isInteger(x.a) || !(x.a >= 0 && x.a < (x.c || []).length)) err(`${w}: 정답 인덱스 ${x.a}`);
    if (!x.ex || x.ex.length < 40) err(`${w}: 해설이 너무 짧음(${(x.ex || "").length}자)`);
    const spoken = [x.sit, x.q].concat(s.map((ln) => ln[1])).concat(T.spoken ? x.c : []).filter(Boolean);
    const len = spoken.reduce((n, t) => n + Core.plain(t).replace(/[ 　]/g, "").length, 0);
    if (len > LISTEN_MAX[level]) err(`${w}: 들려주는 글이 너무 김(${len}자 > ${LISTEN_MAX[level]})`);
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
    readingQ: (d.reading || []).reduce((s, r) => s + r.qs.length, 0), listening: (d.listening || []).length, ltypes };
  // 정답이 혼자 가장 긴 독해 문항이 많으면 지문을 안 읽고 "가장 긴 것"을 골라도 맞힌다(우연이면 약 25%).
  const rqs = (d.reading || []).flatMap((r) => r.qs);
  const longest = rqs.filter((q) => { const L = q.c.map((c) => c.length), m = Math.max(...L); return L[q.a] === m && L.filter((x) => x === m).length === 1; }).length;
  if (rqs.length >= 10 && longest / rqs.length > 0.35)
    err(`독해 정답이 혼자 가장 긴 문항 ${longest}/${rqs.length} — 35% 이하로(오답을 늘리거나 정답을 다듬기)`);
  // 청해도 같은 기준: 4지선다는 35%, 3지선다(우연이면 33%)는 45% 이하
  [4, 3].forEach((n) => {
    const items = (d.listening || []).filter((x) => (x.c || []).length === n);
    const lg = items.filter((x) => { const L = x.c.map((c) => Core.plain(c).length), m = Math.max(...L); return L[x.a] === m && L.filter((y) => y === m).length === 1; }).length;
    const cap = n === 4 ? 0.35 : 0.45;
    if (items.length >= 10 && lg / items.length > cap) err(`청해 ${n}지선다에서 정답이 혼자 가장 긴 문항 ${lg}/${items.length} — ${cap * 100}% 이하로`);
  });
  const bp = Core.MOCK[level];
  if (counts.vocab < bp.vocab * 2 || counts.grammar < bp.grammar * 2 || counts.reading < bp.reading + 1 || counts.listening < bp.listening * 2)
    err(`모의고사 1회분의 2배(어휘 ${bp.vocab * 2}, 문법 ${bp.grammar * 2}, 지문 ${bp.reading + 1}, 청해 ${bp.listening * 2})에 못 미침`);
  const mix = Core.MOCK_LISTEN[level];
  Object.keys(mix).forEach((t) => { if ((ltypes[t] || 0) < mix[t] * 2) err(`청해 ${t}가 ${ltypes[t] || 0}개 — 모의고사 1회분의 2배(${mix[t] * 2}개) 이상 필요`); });
  return { errs, counts };
}

const levels = process.argv.slice(2).length ? process.argv.slice(2) : Core.LEVELS.filter((l) =>
  fs.existsSync(path.join(__dirname, "..", "pwa", "data", l + ".json")));
let bad = 0;
levels.forEach((l) => {
  const { errs, counts } = check(l);
  const lt = Core.LISTEN_ORDER.filter((t) => counts.ltypes[t]).map((t) => t + " " + counts.ltypes[t]).join("·");
  console.log(`${l}: 단어 ${counts.vocab} · 문맥 ${counts.ctx} · 문법 ${counts.grammar} · 지문 ${counts.reading}(문제 ${counts.readingQ}) · 청해 ${counts.listening}${lt ? "(" + lt + ")" : ""} — ${errs.length ? errs.length + "건 오류" : "OK"}`);
  errs.slice(0, 40).forEach((e) => console.log("  ✗ " + e));
  bad += errs.length;
});
// 급수 사이의 같은 단어: 오늘의 학습에서 두 급수 카드가 따로 쌓이고, 진도 숫자가 부풀려진다.
// 급수별 작업자가 병렬로 문항을 쓰므로 합칠 때 이 검사로 잡는다. 쉬운 급수 쪽을 남긴다.
if (levels.length > 1) {
  const owner = {}, ctxOwner = {};
  levels.slice().sort((a, b) => Core.LEVELS.indexOf(a) - Core.LEVELS.indexOf(b)).forEach((l) => {
    const d = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "pwa", "data", l + ".json"), "utf8"));
    (d.ctx || []).forEach((g) => {
      const k = Core.plain(g.p);
      if (ctxOwner[k] && ctxOwner[k] !== l) { console.log("  ✗ 급수 간 문맥 중복 " + k + ": " + ctxOwner[k] + " · " + l); bad++; }
      else if (!ctxOwner[k]) ctxOwner[k] = l;
    });
    (d.vocab || []).forEach((v) => {
      const k = v[0] + "|" + v[1];
      if (owner[k]) { console.log(`  ✗ 급수 간 중복 ${v[0]}(${v[1]}): ${owner[k]} · ${l} — ${l}에서 빼야 함`); bad++; }
      else owner[k] = l;
    });
  });
}
process.exit(bad ? 1 : 0);
