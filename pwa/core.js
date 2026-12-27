/* 니혼고 스텝 — 순수 로직 (DOM 없음). 브라우저에서는 window.Core, Node에서는 require로 쓴다.
 * 여기 있는 함수는 test/pwa-core.js가 Node에서 바로 검사한다. 화면 코드는 app.js. */
(function (root) {
  "use strict";

  var LEVELS = ["n5", "n4", "n3", "n2", "n1"];
  var LEVEL_LABEL = { n5: "N5", n4: "N4", n3: "N3", n2: "N2", n1: "N1" };

  // ---------- 날짜 (항상 로컬 시각. toISOString은 UTC라 한국 새벽에 날짜가 밀린다) ----------
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dayKey(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function parseDay(key) {
    var p = key.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function addDays(key, n) {
    var d = parseDay(key);
    d.setDate(d.getDate() + n);
    return dayKey(d);
  }
  function daysBetween(a, b) {
    return Math.round((parseDay(b) - parseDay(a)) / 86400000);
  }

  // ---------- 난수 (테스트 재현용 시드 지원) ----------
  function rngFrom(seed) {
    if (seed == null) return Math.random;
    var t = seed >>> 0;
    return function () {
      t += 0x6d2b79f5;
      var r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    rng = rng || Math.random;
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // ---------- 후리가나 표기: {漢字|かな} ----------
  var RUBY_RE = /\{([^|{}]+)\|([^|{}]+)\}/g;
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function rubyHtml(s, showFurigana) {
    var out = "", last = 0, m;
    RUBY_RE.lastIndex = 0;
    while ((m = RUBY_RE.exec(s))) {
      out += escapeHtml(s.slice(last, m.index));
      out += showFurigana
        ? "<ruby>" + escapeHtml(m[1]) + "<rt>" + escapeHtml(m[2]) + "</rt></ruby>"
        : escapeHtml(m[1]);
      last = RUBY_RE.lastIndex;
    }
    return out + escapeHtml(s.slice(last));
  }
  function plain(s) { return String(s).replace(RUBY_RE, "$1"); }
  function kanaOf(s) { return String(s).replace(RUBY_RE, "$2"); }

  // ---------- 문자 판별 ----------
  function hasKanji(s) { return /[一-鿿々]/.test(s); }
  function isKana(s) { return /^[぀-ヿー]+$/.test(s); }

  // ---------- 읽기 오답 생성: 장음·촉음·탁점·요음을 비튼다 ----------
  var DAKU = { か: "が", き: "ぎ", く: "ぐ", け: "げ", こ: "ご", さ: "ざ", し: "じ", す: "ず", せ: "ぜ", そ: "ぞ",
    た: "だ", ち: "ぢ", つ: "づ", て: "で", と: "ど", は: "ば", ひ: "び", ふ: "ぶ", へ: "べ", ほ: "ぼ" };
  var HANDAKU = { は: "ぱ", ひ: "ぴ", ふ: "ぷ", へ: "ぺ", ほ: "ぽ" };
  var UNDAKU = {};
  Object.keys(DAKU).forEach(function (k) { UNDAKU[DAKU[k]] = k; });
  Object.keys(HANDAKU).forEach(function (k) { UNDAKU[HANDAKU[k]] = k; });
  var SMALL = { ゃ: "や", ゅ: "ゆ", ょ: "よ" };
  var O_ROW = "おこごそぞとどのほぼぽもよろょ";
  var E_ROW = "えけげせぜてでねへべぺめれ";
  var SOKUON_BEFORE = "かきくけこさしすせそたちつてとぱぴぷぺぽ";

  function readingVariants(r) {
    var out = {};
    function add(s) { if (s && s !== r && !/^[っーん]/.test(s) && !/っ$/.test(s)) out[s] = 1; }
    for (var i = 0; i < r.length; i++) {
      var ch = r[i], next = r[i + 1];
      if (DAKU[ch]) add(r.slice(0, i) + DAKU[ch] + r.slice(i + 1));
      if (HANDAKU[ch]) add(r.slice(0, i) + HANDAKU[ch] + r.slice(i + 1));
      if (UNDAKU[ch] && ch !== "ぢ" && ch !== "づ") add(r.slice(0, i) + UNDAKU[ch] + r.slice(i + 1));
      if (SMALL[ch]) add(r.slice(0, i) + SMALL[ch] + r.slice(i + 1));
      if (ch === "う" && i > 0 && (O_ROW.indexOf(r[i - 1]) >= 0 || r[i - 1] === "ゅ")) add(r.slice(0, i) + r.slice(i + 1));
      if (ch === "い" && i > 0 && E_ROW.indexOf(r[i - 1]) >= 0) add(r.slice(0, i) + r.slice(i + 1));
      if ((O_ROW.indexOf(ch) >= 0 || ch === "ゅ") && next !== "う" && next !== undefined) add(r.slice(0, i + 1) + "う" + r.slice(i + 1));
      if (ch === "っ") add(r.slice(0, i) + r.slice(i + 1));
      if (i > 0 && SOKUON_BEFORE.indexOf(ch) >= 0 && r[i - 1] !== "っ" && r[i - 1] !== "ん" && !SMALL[r[i - 1]] && i < r.length) add(r.slice(0, i) + "っ" + r.slice(i));
    }
    return Object.keys(out);
  }

  // 화면에 인쇄되는 가나(送り仮名, 앞의 お·ご)를 바꾼 오답은 읽지 않고도 지워진다.
  // 그래서 한자 부분의 읽기만 비튼다. 食べる → [た]べる 에서 た만.
  function wordReadingVariants(word, reading) {
    var pre = (word.match(/^[぀-ゟ]+/) || [""])[0];
    var suf = (word.match(/[぀-ゟ]+$/) || [""])[0];
    if (pre.length + suf.length >= reading.length || reading.indexOf(pre) !== 0 ||
        reading.slice(reading.length - suf.length) !== suf) return readingVariants(reading);
    var core = reading.slice(pre.length, reading.length - suf.length);
    return readingVariants(core).map(function (v) { return pre + v + suf; })
      .filter(function (v) { return !/っ[぀-ゟ]?$/.test(pre + v.slice(pre.length, v.length - suf.length)) || !suf; });
  }

  // ---------- 해설 나누기 ----------
  // 해설은 '정답 이유 → 오답마다 안 되는 이유'로 쓰여 있다. 틀린 사람에게는 '내가 고른 것이 왜 안 되는지'가 가장 급하므로
  // 문장 단위로 나눠 그 문장을 앞으로 꺼낸다. 어느 문장인지 확실하지 않으면 꺼내지 않고(mine: "") 전체를 보여 준다.
  function sentencesOf(t) {
    var out = [], b = "", depth = 0;
    for (var i = 0; i < t.length; i++) {
      var ch = t[i];
      b += ch;
      if ("「(（".indexOf(ch) >= 0) depth++;
      else if ("」)）".indexOf(ch) >= 0) depth = Math.max(0, depth - 1);
      else if (ch === "." && !depth && (i === t.length - 1 || t[i + 1] === " ")) { out.push(b.trim()); b = ""; }
    }
    if (b.trim()) out.push(b.trim());
    return out;
  }
  function choiceStem(c) {
    var m = c.match(/^[぀-ヿ]*[一-鿿々]+/);
    return m ? m[0] : c.length >= 4 ? c.slice(0, Math.ceil(c.length / 2)) : "";
  }
  // 문장 속에서 그 선택지를 가리키는 말. 해설은 사전형으로 쓰므로(閉めて → 閉める) 어간이 같으면 같은 말로 본다.
  function mentionOf(sentence, choice, others) {
    var c = plain(choice).replace(/\s/g, ""), runs = sentence.match(/[぀-ヿ一-鿿々]+/g) || [];
    if (runs.indexOf(c) >= 0) return c;
    var stem = choiceStem(c);
    if (!stem || others.some(function (o) { return plain(o).replace(/\s/g, "").indexOf(stem) === 0; })) return "";
    return runs.filter(function (r) { return r.indexOf(stem) === 0; })[0] || "";
  }
  function splitExplanation(ex, choices, answer, picked) {
    var all = sentencesOf(ex), wrong = picked >= 0 && picked !== answer, hit = "";
    function find(s, i) { return mentionOf(s, choices[i], choices.filter(function (_, k) { return k !== i; })); }
    var mine = [], why = [], rest = [];
    all.forEach(function (s, n) {
      var m = n && wrong ? find(s, picked) : "";
      if (m) { mine.push(s); hit = hit || m; }
      else if (n && choices.some(function (_, i) { return i !== answer && find(s, i); })) rest.push(s);
      else why.push(s);
    });
    if (wrong && !mine.length) return { why: ex, mine: "", hit: "", rest: "" };
    return { why: why.join(" "), mine: mine.join(" "), hit: hit, rest: rest.join(" ") };
  }
  // 읽기를 틀렸을 때 두 읽기가 어디서 갈리는지. 한 군데만 다를 때만 말한다.
  function readingDiff(right, mine) {
    var i = 0, j = 0;
    while (i < right.length && i < mine.length && right[i] === mine[i]) i++;
    while (j < right.length - i && j < mine.length - i && right[right.length - 1 - j] === mine[mine.length - 1 - j]) j++;
    var a = right.slice(i, right.length - j), b = mine.slice(i, mine.length - j);
    if (a.length > 1 || b.length > 1 || a === b) return null;
    var one = a || b, why;
    if (a && b) {
      var base = function (x) { return x.normalize("NFD").replace(/[\u3099\u309a]/g, ""); };
      var small = function (x) { return "ゃゅょっ".indexOf(x) >= 0; };
      why = base(a) === base(b) ? "탁점(゛゜)이 달라요" : small(a) || small(b) ? "작은 글자가 달라요" : "한 글자가 달라요";
    } else {
      var kind = one === "っ" ? "작은 っ(막히는 소리)" : one === "う" || one === "ー" ? "길게 끄는 소리 " + one : one;
      why = a ? kind + " 하나가 빠졌어요" : kind + " 하나가 더 들어갔어요";
    }
    return { pre: right.slice(0, i), a: a, b: b, post: right.slice(right.length - j), why: why };
  }
  // 같은 한자를 쓰는 그 급수의 다른 단어. 하나를 배울 때 엮어 두면 덜 잊는다.
  function kanjiMates(vocab, word, max) {
    var ks = word.match(/[一-鿿]/g) || [];
    return vocab.filter(function (v) { return v[0] !== word && ks.some(function (k) { return v[0].indexOf(k) >= 0; }); })
      .sort(function (x, y) { return x[0].length - y[0].length; }).slice(0, max);
  }

  // ---------- 간격 반복 (SM-2 변형, 날짜 단위) ----------
  // card: { i: 간격(일), e: ease, n: 연속 정답, l: 잊은 횟수, d: 다음 복습일, s: 처음 본 날,
  //         p: 잊기 직전 간격(재학습 때 일부 되살림), r: 채점된 횟수, t: 마지막 채점일 }
  // 원칙
  // 1. 기한 전에 맞힌 것은 간격을 늘리지 않는다 — 같은 날 연습으로 다섯 번 맞히면 57일이 되던 결함 방지.
  //    기한 전이라도 틀리면 잊은 것이므로 바로 재학습으로 보낸다.
  // 2. 맞혀도 오래 망설였으면(hard) 덜 늘리고, 바로 맞혔으면(easy) 더 늘린다. 버튼을 더 누르게 하지 않고 응답 시간으로 정한다.
  // 3. 잊은 카드는 1일부터 다시 시작하지 않는다. 다시 맞히면 잊기 전 간격의 40%로 돌아간다.
  // 4. 간격이 7일 이상이면 ±5% 흔들어 같은 날 복습이 한꺼번에 몰리지 않게 한다(카드마다 고정된 값이라 재현 가능).
  var LEECH = 4; // 이만큼 잊으면 '약점 카드'
  var REVIEW_CAP = 200; // 하루 복습 상한. 화면이 오늘 이미 한 복습 수를 빼서 넘긴다
  var MAX_INTERVAL = 365;
  function hashStr(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }
  function gradeCard(card, correct, today, opts) {
    opts = opts || {};
    var q = opts.quality || "good";
    var c = card ? { i: card.i, e: card.e, n: card.n, l: card.l, d: card.d, s: card.s, p: card.p || 0, r: card.r || 0, t: card.t }
                 : { i: 0, e: 2.5, n: 0, l: 0, d: today, s: today, p: 0, r: 0 };
    var due = !card || card.d <= today;
    c.r += 1; c.t = today;
    if (correct) {
      if (!due) return c; // 원칙 1
      var prev = c.i;
      if (c.i < 1 || (c.p && c.i <= 1)) { // 오답 뒤 같은 세션 재시도로 1일이 된 카드도 재학습으로 본다
        if (c.p) { c.i = Math.max(1, Math.round(c.p * 0.4)); c.p = 0; } // 원칙 3
        else c.i = q === "easy" ? 3 : 1;
      } else if (c.i < 3) {
        c.i = q === "hard" ? 2 : q === "easy" ? 4 : 3;
      } else {
        var mult = q === "hard" ? 1.2 : q === "easy" ? c.e * 1.3 : c.e;
        c.i = Math.max(prev + 1, Math.round(c.i * mult));
      }
      if (c.i >= 7) c.i = Math.round(c.i * (0.95 + 0.1 * hashStr((opts.id || "") + c.s + c.r))); // 원칙 4
      c.i = Math.min(MAX_INTERVAL, c.i);
      var de = q === "hard" ? -0.15 : q === "easy" ? 0.15 : 0;
      c.e = Math.min(3.0, Math.max(1.3, Math.round((c.e + de) * 100) / 100));
      c.n += 1;
    } else {
      c.l += 1;
      c.n = 0;
      // 재학습 중(p가 남아 있음)에 또 틀려도 잊기 전 간격은 지킨다 — 30일 카드가 재시도로 1일이 된 뒤 다시 틀리면
      // p가 1로 덮여 회복 간격이 12일에서 1일로 무너지던 결함(GPT 리뷰 2026-12-24 #5)
      if (c.i >= 1) c.p = Math.max(c.p, c.i);
      c.e = Math.max(1.3, Math.round((c.e - 0.2) * 100) / 100);
      c.i = 0;
    }
    c.d = addDays(today, c.i);
    return c;
  }
  // 응답 시간 → 난이도. 문제 종류마다 읽을 양이 달라 기준을 다르게 둔다(초).
  var QUALITY_SECS = { vocab: [3, 10], grammar: [6, 20], ctx: [5, 15], reading: [15, 60], order: [12, 45] };
  function qualityFromTime(kind, ms) {
    var t = QUALITY_SECS[kind] || QUALITY_SECS.vocab, s = ms / 1000;
    if (!(s > 0)) return "good";
    return s <= t[0] ? "easy" : s >= t[1] ? "hard" : "good";
  }
  function isDue(card, today) { return !!card && card.d <= today; }
  function isLeech(card) { return !!card && card.l >= LEECH; }
  function cardStage(card) {
    if (!card) return "new";
    if (card.i >= 21) return "mastered";
    return "learning";
  }

  // ---------- 문항 ID ----------
  function vocabId(level, v) { return "v:" + level + ":" + v[0] + ":" + v[1]; }
  function grammarId(level, g) { return "g:" + level + ":" + g.id; }
  function readingQId(level, r, qi) { return "r:" + level + ":" + r.id + ":" + qi; }
  function ctxId(level, c) { return "c:" + level + ":" + c.id; }
  var SRS_PREFIX = ["v", "g", "c"]; // 간격 반복 대상: 단어·문법·문맥 어휘
  function isLevelCard(id, level) {
    for (var k = 0; k < SRS_PREFIX.length; k++) if (id.indexOf(SRS_PREFIX[k] + ":" + level + ":") === 0) return true;
    return false;
  }

  // ---------- 문제 만들기 ----------
  // 모든 문제는 같은 모양: { id, kind, mode, prompt, promptHtml?, choices:[str], answer:idx, ex, ko, item }
  function pickDistinct(pool, n, avoid, keyFn, rng) {
    var seen = {}, out = [];
    avoid.forEach(function (a) { seen[a] = 1; });
    var sh = shuffle(pool, rng);
    for (var i = 0; i < sh.length && out.length < n; i++) {
      var k = keyFn(sh[i]);
      if (!k || seen[k]) continue;
      seen[k] = 1;
      out.push(k);
    }
    return out;
  }

  function vocabModes(v) {
    var modes = ["meaning", "reverse"];
    if (hasKanji(v[0])) modes.unshift("reading");
    return modes;
  }

  function buildVocabQuestion(level, v, pool, mode, rng) {
    rng = rng || Math.random;
    var id = vocabId(level, v), choices, correct, prompt, promptLang;
    var samePos = pool.filter(function (p) { return p[3] === v[3] && p !== v; });
    var others = samePos.length >= 6 ? samePos : pool.filter(function (p) { return p !== v; });
    if (mode === "reading") {
      correct = v[1];
      // 같은 한자 표기가 다른 읽기로도 쓰이면 그 읽기는 오답이 될 수 없다
      var valid = pool.filter(function (p) { return p[0] === v[0]; }).map(function (p) { return p[1]; });
      var fakes = shuffle(wordReadingVariants(v[0], correct), rng).filter(function (s) { return valid.indexOf(s) < 0; });
      var wrong = fakes.slice(0, 2);
      var rest = pickDistinct(others.filter(function (p) { return Math.abs(p[1].length - correct.length) <= 2; }), 3 - wrong.length,
        valid.concat(wrong), function (p) { return p[1]; }, rng);
      wrong = wrong.concat(rest);
      if (wrong.length < 3) wrong = wrong.concat(fakes.slice(2, 2 + 3 - wrong.length));
      choices = [correct].concat(wrong.slice(0, 3));
      prompt = v[0];
      promptLang = "ja";
    } else if (mode === "meaning") {
      correct = v[2];
      var wrongM = pickDistinct(others, 3, [correct], function (p) { return p[2]; }, rng);
      choices = [correct].concat(wrongM);
      prompt = v[0];
      promptLang = "ja";
    } else {
      correct = v[0];
      var sameMeaning = pool.filter(function (p) { return p[2] === v[2]; }).map(function (p) { return p[0]; });
      var wrongW = pickDistinct(others, 3, sameMeaning, function (p) { return p[0]; }, rng);
      choices = [correct].concat(wrongW);
      prompt = v[2];
      promptLang = "ko";
    }
    var sh = shuffle(choices, rng);
    return {
      id: id, kind: "vocab", mode: mode, level: level,
      prompt: prompt, promptLang: promptLang,
      choices: sh, choiceLang: mode === "meaning" ? "ko" : "ja",
      answer: sh.indexOf(correct),
      reveal: { word: v[0], reading: v[1], meaning: v[2] },
      item: v
    };
  }

  // 문법·문맥 항목은 세 모양이다: 빈칸 채우기(t 없음), 문장 배열 ★(t: "order", 문법), 유의어(t: "para", 문맥).
  // 같은 카드가 같은 문장으로만 돌아오면 문법이 아니라 문장을 외운다. 그래서 카드가 채점된 횟수(turn)에 따라
  // 빈칸 문제는 다른 문장(alt)을, 배열 문제는 다른 ★ 자리를 낸다. 카드 id는 하나라 학습 기록은 그대로 이어진다.
  function variantOf(g, turn) {
    var all = [g].concat(g.alt || []);
    return all[(turn || 0) % all.length];
  }
  // N5·N4는 어절을 띄어 쓰므로 조각도 띄어서 잇는다
  function orderGap(level) { return level === "n5" || level === "n4" ? " " : ""; }
  // 항목의 대표 문장을 완성해 보여 준다(단어장·검색). 답이 되는 부분은 open·close로 감싼다.
  function fullSentence(level, g, open, close) {
    open = open || ""; close = close || "";
    if (g.t === "para") return g.q.replace("[[", open).replace("]]", close);
    return g.q.replace("＿＿", open + (g.t === "order" ? g.s.join(orderGap(level)) : g.c[g.a]) + close);
  }
  function buildGrammarQuestion(level, g, rng, turn) {
    turn = turn || 0;
    var order = shuffle([0, 1, 2, 3], rng);
    var q = { id: grammarId(level, g), kind: "grammar", mode: "grammar", level: level, promptLang: "ja", ruby: true, choiceLang: "ja", point: g.p, item: g, turn: turn };
    if (g.t === "order") {
      var star = (g.k + turn) % 4, gap = orderGap(level);
      q.mode = "order"; q.parts = g.s; q.star = star; q.ko = g.ko; q.ex = g.ex;
      q.prompt = g.q.replace("＿＿", [0, 1, 2, 3].map(function (i) { return i === star ? "★" : "＿＿"; }).join(" "));
      q.full = g.q.replace("＿＿", g.s.join(gap));
      q.choices = order.map(function (i) { return g.s[i]; });
      q.answer = order.indexOf(star);
      return q;
    }
    var x = variantOf(g, turn);
    q.prompt = x.q; q.ko = x.ko; q.ex = x.ex;
    q.choices = order.map(function (i) { return x.c[i]; });
    q.answer = order.indexOf(x.a);
    q.full = g.t === "para" ? x.q.replace("[[", "").replace("]]", "") : x.q.replace("＿＿", x.c[x.a]);
    return q;
  }

  // 문맥 어휘(文脈規定): 문장의 빈칸에 맞는 단어를 고른다. 모양은 문법 문제와 같고 종류만 다르다.
  function buildCtxQuestion(level, c, rng, turn) {
    var q = buildGrammarQuestion(level, c, rng, turn);
    q.id = ctxId(level, c); q.kind = "ctx"; q.mode = c.t === "para" ? "para" : "ctx";
    return q;
  }
  // 틀린 문제를 바로 다시 낼 때: 같은 항목의 다음 문장으로
  function nextVariant(q, rng) {
    return (q.kind === "ctx" ? buildCtxQuestion : buildGrammarQuestion)(q.level, q.item, rng, (q.turn || 0) + 1);
  }

  function buildReadingQuestions(level, r, rng) {
    return r.qs.map(function (q, qi) {
      var order = shuffle([0, 1, 2, 3].slice(0, q.c.length), rng);
      return {
        id: readingQId(level, r, qi), kind: "reading", mode: "reading", level: level,
        passage: r, prompt: q.q, promptLang: "ja", ruby: true,
        choices: order.map(function (i) { return q.c[i]; }), choiceLang: "ja",
        answer: order.indexOf(q.a), ex: q.ex, ko: q.ko, item: r
      };
    });
  }

  // ---------- 청해 (음성 파일 없이 기기의 일본어 음성 합성으로 들려준다) ----------
  // 유형 이름은 실제 시험의 もんだい: task 과제 이해 · point 포인트 이해 · gist 개요 이해 · utter 발화 표현 · resp 즉시 응답.
  // q: 질문을 언제 읽는가 — both 대화 앞뒤(시험지에도 인쇄) · after 대화 뒤에만(소리로만) · first 맨 앞(발화 표현의 상황).
  // spoken: 선택지를 소리로만 들려주는 유형. 시험지에는 번호만 있으므로 앱도 답하기 전에는 번호만 보여 준다.
  var LISTEN_TYPES = {
    task: { n: 4, q: "both", spoken: false, lines: [2, 12], levels: ["n5", "n4", "n3", "n2", "n1"] },
    point: { n: 4, q: "both", spoken: false, lines: [2, 12], levels: ["n5", "n4", "n3", "n2", "n1"] },
    gist: { n: 4, q: "after", spoken: true, lines: [1, 10], levels: ["n3", "n2", "n1"] },
    utter: { n: 3, q: "first", spoken: true, lines: [0, 0], levels: ["n5", "n4", "n3"] },
    resp: { n: 3, q: null, spoken: true, lines: [1, 1], levels: ["n5", "n4", "n3", "n2", "n1"] }
  };
  var LISTEN_ORDER = ["task", "point", "gist", "utter", "resp"]; // 시험에 나오는 순서
  var NUM_KANA = ["いち", "に", "さん", "よん"]; // 선택지 번호를 읽는 법 (시험 음성처럼 4는 よん)
  function listeningId(level, x) { return "l:" + level + ":" + x.id; }
  // 음성으로 읽을 글: 후리가나가 달린 말은 그 읽기로 읽힌다(一日·何で·4時처럼 음성이 잘못 읽기 쉬운 말을 막는다).
  // N5·N4 글의 띄어쓰기는 화면용이라 음성에서는 뺀다 — 남겨 두면 어절마다 끊어 읽는다.
  function ttsText(s) { return kanaOf(s).replace(/[ 　]+/g, ""); }
  function buildListeningQuestion(level, x, rng) {
    var order = shuffle([0, 1, 2, 3].slice(0, x.c.length), rng);
    return {
      id: listeningId(level, x), kind: "listening", mode: x.t, level: level,
      prompt: x.q || "", promptLang: "ja", ruby: true,
      choices: order.map(function (i) { return x.c[i]; }), choiceLang: "ja",
      ck: order.map(function (i) { return x.cko[i]; }), // 선택지 번역(같은 순서로 섞는다)
      answer: order.indexOf(x.a), ex: x.ex, ko: x.qko || "",
      lis: { t: x.t, sit: x.sit || "", q: x.q || "", s: x.s || [] }
    };
  }
  // 들려줄 순서. 선택지까지 섞인 순서대로 읽으므로, 같은 문제를 다시 풀어도 번호로 외울 수 없다.
  // sp: N 해설 · F 여자 · M 남자. gap: 이 말 뒤에 쉬는 시간(ms, 보통 속도 기준).
  function listeningParts(q) {
    var L = q.lis, T = LISTEN_TYPES[L.t], out = [];
    function add(sp, role, text, gap, extra) {
      var p = { sp: sp, role: role, text: ttsText(text), gap: gap };
      if (extra) Object.keys(extra).forEach(function (k) { p[k] = extra[k]; });
      out.push(p);
    }
    if (L.sit) add("N", "sit", L.sit, 600);
    if (L.q && (T.q === "both" || T.q === "first")) add("N", "q", L.q, 1000);
    L.s.forEach(function (ln, i) { add(ln[0], "line", ln[1], 450, { li: i }); });
    if (L.q && (T.q === "both" || T.q === "after")) add("N", "q", L.q, 1000);
    if (T.spoken) {
      // 즉시 응답은 말을 건 사람의 상대가 대답한다
      var sp = L.t === "resp" ? (L.s[0][0] === "F" ? "M" : "F") : "N";
      q.choices.forEach(function (c, i) { add(sp, "choice", NUM_KANA[i] + "、" + c, 800, { ci: i }); });
    }
    if (out.length) out[out.length - 1].gap = 0;
    return out;
  }

  // ---------- 오늘의 학습 큐 ----------
  // 복습 기한이 된 카드 먼저, 그다음 새 항목. 독해는 지문 단위라 SRS 대상에서 뺀다.
  function dailyQueue(level, data, cards, today, newLimit, rng, maxReviews) {
    rng = rng || Math.random;
    maxReviews = maxReviews == null ? REVIEW_CAP : maxReviews; // 0이면 오늘 몫을 다 쓴 것 — 0도 그대로 지킨다
    var due = [], fresh = [];
    data.vocab.forEach(function (v) {
      var id = vocabId(level, v), c = cards[id];
      if (c) { if (isDue(c, today)) due.push({ type: "vocab", item: v, id: id, card: c }); }
      else fresh.push({ type: "vocab", item: v, id: id });
    });
    data.grammar.forEach(function (g) {
      var id = grammarId(level, g), c = cards[id];
      if (c) { if (isDue(c, today)) due.push({ type: "grammar", item: g, id: id, card: c }); }
      else fresh.push({ type: "grammar", item: g, id: id });
    });
    (data.ctx || []).forEach(function (x) {
      var id = ctxId(level, x), c = cards[id];
      if (c) { if (isDue(c, today)) due.push({ type: "ctx", item: x, id: id, card: c }); }
      else fresh.push({ type: "ctx", item: x, id: id });
    });
    // 간격에 비해 많이 밀린 카드부터 (3일 간격이 2일 밀린 것 > 60일 간격이 2일 밀린 것). 약점 카드는 같은 조건이면 먼저.
    var urgency = function (e) { return (daysBetween(e.card.d, today) + 1) / Math.max(1, e.card.i) + (isLeech(e.card) ? 0.5 : 0); };
    due = shuffle(due, rng).sort(function (a, b) { return urgency(b) - urgency(a); });
    var dueCount = due.length;
    // 며칠 쉬어 복습이 수백 개 쌓여도 하루치는 상한까지만 — 나머지는 다음 날로 자연히 넘어간다
    due = due.slice(0, maxReviews);
    // 새 항목은 데이터 순서(기초 → 응용)를 지키되 단어 3 : 문법 1 : 문맥 1 비율로 섞는다
    var fv = fresh.filter(function (f) { return f.type === "vocab"; });
    var fg = fresh.filter(function (f) { return f.type === "grammar"; });
    var fc = fresh.filter(function (f) { return f.type === "ctx"; });
    var picked = [];
    while (picked.length < newLimit && (fv.length || fg.length || fc.length)) {
      for (var k = 0; k < 3 && fv.length && picked.length < newLimit; k++) picked.push(fv.shift());
      if (fg.length && picked.length < newLimit) picked.push(fg.shift());
      if (fc.length && picked.length < newLimit) picked.push(fc.shift());
    }
    return { due: due, fresh: picked, dueCount: dueCount };
  }

  // 단계에 따라 문제 방향을 바꾼다: 알아보기(뜻) → 읽기 → 떠올리기(한국어 → 일본어).
  // 같은 방향만 반복하면 '보면 아는데 말은 못 하는' 상태에 머문다. 약점 카드는 다시 쉬운 방향으로 굳힌다.
  function pickVocabMode(v, card, rng) {
    rng = rng || Math.random;
    var modes = vocabModes(v), has = function (m) { return modes.indexOf(m) >= 0; };
    var pool;
    if (!card || isLeech(card) && card.i < 3) pool = ["meaning"];
    else if (card.i < 3) pool = has("reading") ? ["meaning", "reading"] : ["meaning", "reverse"];
    else if (card.i < 21) pool = has("reading") ? ["reading", "reverse", "meaning"] : ["reverse", "meaning"];
    else pool = has("reading") ? ["reverse", "reading"] : ["reverse"];
    return pool[Math.floor(rng() * pool.length)];
  }

  function questionFor(level, data, entry, rng) {
    var turn = entry.card ? entry.card.r || 0 : 0;
    if (entry.type === "grammar") return buildGrammarQuestion(level, entry.item, rng, turn);
    if (entry.type === "ctx") return buildCtxQuestion(level, entry.item, rng, turn);
    return buildVocabQuestion(level, entry.item, data.vocab, pickVocabMode(entry.item, entry.card, rng), rng);
  }

  // 1.6.1에서 급수 사이 중복으로 지운 문맥 카드: 기록을 남은 쉬운 급수 카드로 옮긴다. 안 옮기면 약점 카드·복습 예보에 유령으로 남는다
  var CTX_ID_MIGRATIONS = {
    "c:n3:c3-kikikaesu": "c:n4:c4-kikikaesu", "c:n3:c3-sasou": "c:n4:c4-sasou",
    "c:n3:c3-teiki-ken": "c:n4:c4-teiki", "c:n3:c3-suppai": "c:n4:c4-suppai",
    "c:n3:c3-natsukashii": "c:n4:c4-natsukashii", "c:n1:c1-urazukeru": "c:n2:c2-urazukeru"
  };
  function migrateCtxRecords(cards, wrong) {
    var nextCards = Object.assign({}, cards), nextWrong = Object.assign({}, wrong);
    Object.keys(CTX_ID_MIGRATIONS).forEach(function (oldId) {
      var id = CTX_ID_MIGRATIONS[oldId], oldCard = cards[oldId], newCard = cards[id];
      var useOld = !!oldCard && (!newCard || (oldCard.r || 0) > (newCard.r || 0) ||
        ((oldCard.r || 0) === (newCard.r || 0) && (oldCard.i || 0) > (newCard.i || 0)));
      if (useOld) nextCards[id] = oldCard;
      delete nextCards[oldId];
      if (wrong[oldId]) {
        if (!wrong[id] || useOld) {
          var w = Object.assign({}, wrong[oldId]), level = id.split(":")[1];
          if (Object.prototype.hasOwnProperty.call(w, "id")) w.id = id;
          if (Object.prototype.hasOwnProperty.call(w, "level")) w.level = level;
          if (Object.prototype.hasOwnProperty.call(w, "lv")) w.lv = level;
          nextWrong[id] = w;
        }
        delete nextWrong[oldId];
      }
    });
    return { cards: nextCards, wrong: nextWrong };
  }
  // 앞으로 n일 동안 날마다 복습할 카드 수 (오늘 칸에는 밀린 것까지)
  function forecast(level, cards, today, days) {
    var out = [];
    for (var k = 0; k < days; k++) out.push(0);
    Object.keys(cards).forEach(function (id) {
      if (!isLevelCard(id, level)) return;
      var off = Math.max(0, daysBetween(today, cards[id].d));
      if (off < days) out[off]++;
    });
    return out;
  }
  function leeches(level, cards) {
    return Object.keys(cards).filter(function (id) {
      return isLevelCard(id, level) && isLeech(cards[id]);
    });
  }

  // ---------- 모의고사 구성 (실제 시험의 축소판) ----------
  // 청해는 문항마다 1분 남짓 걸려 8문항에 10분을 더했다.
  var MOCK = {
    n5: { minutes: 40, vocab: 16, grammar: 10, reading: 3, listening: 8 },
    n4: { minutes: 45, vocab: 18, grammar: 12, reading: 3, listening: 8 },
    n3: { minutes: 50, vocab: 18, grammar: 12, reading: 3, listening: 8 },
    n2: { minutes: 55, vocab: 18, grammar: 12, reading: 3, listening: 8 },
    n1: { minutes: 60, vocab: 18, grammar: 12, reading: 3, listening: 8 }
  };
  // 청해 8문항의 유형 구성 — 그 급수 시험에 있는 もんだい만, 실제 비중에 가깝게
  var MOCK_LISTEN = {
    n5: { task: 2, point: 2, utter: 2, resp: 2 },
    n4: { task: 2, point: 2, utter: 2, resp: 2 },
    n3: { task: 2, point: 2, gist: 1, utter: 1, resp: 2 },
    n2: { task: 2, point: 2, gist: 2, resp: 2 },
    n1: { task: 2, point: 2, gist: 2, resp: 2 }
  };
  // 실제 JLPT 합격 기준(총점/180). 앱 모의고사는 축소판이라 환산하지 않고 참고로만 보여 준다.
  var PASS = { n5: 80, n4: 90, n3: 95, n2: 90, n1: 100 };

  function buildMock(level, data, rng) {
    rng = rng || Math.random;
    var bp = MOCK[level], qs = [];
    var anyTurn = function () { return Math.floor(rng() * 12); }; // 모의고사는 복습 횟수와 상관없이 아무 문장이나
    // 문맥 어휘 풀이 1회분의 2배 이상 쌓이면 문자·어휘의 1/3을 문맥 문제로 낸다 (실제 시험의 もんだい 구성에 가깝게)
    var ctxPool = data.ctx || [], nCtx = Math.round(bp.vocab / 3);
    if (ctxPool.length < nCtx * 2) nCtx = 0;
    var vocab = shuffle(data.vocab, rng).slice(0, bp.vocab - nCtx);
    vocab.forEach(function (v, i) {
      var modes = vocabModes(v);
      var mode = modes[i % modes.length];
      var q = buildVocabQuestion(level, v, data.vocab, mode, rng);
      q.section = "vocab";
      qs.push(q);
    });
    shuffle(ctxPool, rng).slice(0, nCtx).forEach(function (x) {
      var q = buildCtxQuestion(level, x, rng, anyTurn());
      q.section = "vocab";
      qs.push(q);
    });
    shuffle(data.grammar, rng).slice(0, bp.grammar).forEach(function (g) {
      var q = buildGrammarQuestion(level, g, rng, anyTurn());
      q.section = "grammar";
      qs.push(q);
    });
    var passages = shuffle(data.reading, rng), count = 0;
    for (var i = 0; i < passages.length && count < bp.reading; i++) {
      buildReadingQuestions(level, passages[i], rng).forEach(function (q) { q.section = "reading"; qs.push(q); });
      count++;
    }
    // 청해는 실제 시험처럼 마지막에, もんだい 순서대로. 어느 유형이 모자라면 다른 유형으로 채운다.
    var lpool = data.listening || [], mix = MOCK_LISTEN[level] || {}, picked = [], used = {};
    Object.keys(mix).forEach(function (t) {
      shuffle(lpool.filter(function (x) { return x.t === t; }), rng).slice(0, mix[t]).forEach(function (x) { picked.push(x); used[x.id] = 1; });
    });
    shuffle(lpool.filter(function (x) { return !used[x.id]; }), rng).slice(0, Math.max(0, (bp.listening || 0) - picked.length))
      .forEach(function (x) { picked.push(x); });
    picked.slice(0, bp.listening || 0).sort(function (a, b) { return LISTEN_ORDER.indexOf(a.t) - LISTEN_ORDER.indexOf(b.t); })
      .forEach(function (x) { var q = buildListeningQuestion(level, x, rng); q.section = "listening"; qs.push(q); });
    return { level: level, minutes: bp.minutes, questions: qs };
  }

  function scoreMock(questions, answers) {
    var sec = {};
    questions.forEach(function (q, i) {
      var s = sec[q.section] || (sec[q.section] = { total: 0, correct: 0 });
      s.total++;
      if (answers[i] === q.answer) s.correct++;
    });
    var total = 0, correct = 0;
    Object.keys(sec).forEach(function (k) { total += sec[k].total; correct += sec[k].correct; });
    return { sections: sec, total: total, correct: correct, pct: total ? Math.round(correct * 100 / total) : 0 };
  }

  // ---------- 통계 ----------
  function streak(daily, today) {
    var n = 0, k = today;
    if (!(daily[k] && daily[k].a)) k = addDays(today, -1); // 오늘 아직 안 했으면 어제부터 센다
    while (daily[k] && daily[k].a > 0) { n++; k = addDays(k, -1); }
    return n;
  }
  function levelProgress(level, data, cards) {
    var res = { vocab: { new: 0, learning: 0, mastered: 0 }, grammar: { new: 0, learning: 0, mastered: 0 }, ctx: { new: 0, learning: 0, mastered: 0 } };
    (data.ctx || []).forEach(function (x) { res.ctx[cardStage(cards[ctxId(level, x)])]++; });
    data.vocab.forEach(function (v) { res.vocab[cardStage(cards[vocabId(level, v)])]++; });
    data.grammar.forEach(function (g) { res.grammar[cardStage(cards[grammarId(level, g)])]++; });
    return res;
  }

  var api = {
    LEVELS: LEVELS, LEVEL_LABEL: LEVEL_LABEL, MOCK: MOCK, MOCK_LISTEN: MOCK_LISTEN, PASS: PASS,
    LISTEN_TYPES: LISTEN_TYPES, LISTEN_ORDER: LISTEN_ORDER, listeningId: listeningId, ttsText: ttsText,
    buildListeningQuestion: buildListeningQuestion, listeningParts: listeningParts,
    dayKey: dayKey, addDays: addDays, daysBetween: daysBetween,
    rngFrom: rngFrom, shuffle: shuffle,
    escapeHtml: escapeHtml, rubyHtml: rubyHtml, plain: plain, kanaOf: kanaOf,
    hasKanji: hasKanji, isKana: isKana, readingVariants: readingVariants, wordReadingVariants: wordReadingVariants,
    splitExplanation: splitExplanation, readingDiff: readingDiff, kanjiMates: kanjiMates,
    gradeCard: gradeCard, qualityFromTime: qualityFromTime, isDue: isDue, isLeech: isLeech, cardStage: cardStage, LEECH: LEECH, REVIEW_CAP: REVIEW_CAP,
    CTX_ID_MIGRATIONS: CTX_ID_MIGRATIONS, migrateCtxRecords: migrateCtxRecords,
    pickVocabMode: pickVocabMode, forecast: forecast, leeches: leeches,
    vocabId: vocabId, grammarId: grammarId, readingQId: readingQId, ctxId: ctxId, isLevelCard: isLevelCard, buildCtxQuestion: buildCtxQuestion,
    nextVariant: nextVariant, fullSentence: fullSentence,
    vocabModes: vocabModes, buildVocabQuestion: buildVocabQuestion,
    buildGrammarQuestion: buildGrammarQuestion, buildReadingQuestions: buildReadingQuestions,
    dailyQueue: dailyQueue, questionFor: questionFor,
    buildMock: buildMock, scoreMock: scoreMock,
    streak: streak, levelProgress: levelProgress
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Core = api;
})(typeof self !== "undefined" ? self : this);
