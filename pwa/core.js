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

  // ---------- 간격 반복 (SM-2 간소화, 날짜 단위) ----------
  // card: { i: interval(일), e: ease, n: 연속 정답, l: lapses, d: 다음 복습일 'YYYY-MM-DD', s: 처음 본 날 }
  function gradeCard(card, correct, today) {
    var c = card ? { i: card.i, e: card.e, n: card.n, l: card.l, d: card.d, s: card.s } : { i: 0, e: 2.5, n: 0, l: 0, d: today, s: today };
    if (correct) {
      if (c.i < 1) c.i = 1;
      else if (c.i < 3) c.i = 3;
      else c.i = Math.min(365, Math.round(c.i * c.e));
      c.e = Math.min(3.0, Math.round((c.e + 0.05) * 100) / 100);
      c.n += 1;
    } else {
      c.l += 1;
      c.n = 0;
      c.e = Math.max(1.3, Math.round((c.e - 0.2) * 100) / 100);
      c.i = 0;
    }
    c.d = addDays(today, c.i);
    return c;
  }
  function isDue(card, today) { return !!card && card.d <= today; }
  function cardStage(card) {
    if (!card) return "new";
    if (card.i >= 21) return "mastered";
    return "learning";
  }

  // ---------- 문항 ID ----------
  function vocabId(level, v) { return "v:" + level + ":" + v[0] + ":" + v[1]; }
  function grammarId(level, g) { return "g:" + level + ":" + g.id; }
  function readingQId(level, r, qi) { return "r:" + level + ":" + r.id + ":" + qi; }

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

  function buildGrammarQuestion(level, g, rng) {
    var order = shuffle([0, 1, 2, 3].slice(0, g.c.length), rng);
    return {
      id: grammarId(level, g), kind: "grammar", mode: "grammar", level: level,
      prompt: g.q, promptLang: "ja", ruby: true,
      choices: order.map(function (i) { return g.c[i]; }), choiceLang: "ja",
      answer: order.indexOf(g.a),
      point: g.p, ko: g.ko, ex: g.ex, item: g
    };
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

  // ---------- 오늘의 학습 큐 ----------
  // 복습 기한이 된 카드 먼저, 그다음 새 항목. 독해는 지문 단위라 SRS 대상에서 뺀다.
  function dailyQueue(level, data, cards, today, newLimit, rng) {
    rng = rng || Math.random;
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
    due.sort(function (a, b) { return a.card.d < b.card.d ? -1 : a.card.d > b.card.d ? 1 : 0; });
    // 새 항목은 데이터 순서(기초 → 응용)를 지키되 단어 3 : 문법 1 비율로 섞는다
    var fv = fresh.filter(function (f) { return f.type === "vocab"; });
    var fg = fresh.filter(function (f) { return f.type === "grammar"; });
    var picked = [];
    while (picked.length < newLimit && (fv.length || fg.length)) {
      for (var k = 0; k < 3 && fv.length && picked.length < newLimit; k++) picked.push(fv.shift());
      if (fg.length && picked.length < newLimit) picked.push(fg.shift());
    }
    return { due: due, fresh: picked, dueCount: due.length };
  }

  function questionFor(level, data, entry, rng) {
    if (entry.type === "grammar") return buildGrammarQuestion(level, entry.item, rng);
    var modes = vocabModes(entry.item);
    // 처음 보는 단어는 뜻부터, 복습 단계에서는 읽기·역방향도 섞는다
    var mode = !entry.card ? modes[modes.indexOf("meaning")] : modes[Math.floor((rng || Math.random)() * modes.length)];
    return buildVocabQuestion(level, entry.item, data.vocab, mode, rng);
  }

  // ---------- 모의고사 구성 (실제 시험의 축소판. 청해는 미포함) ----------
  var MOCK = {
    n5: { minutes: 30, vocab: 16, grammar: 10, reading: 3 },
    n4: { minutes: 35, vocab: 18, grammar: 12, reading: 3 },
    n3: { minutes: 40, vocab: 18, grammar: 12, reading: 3 },
    n2: { minutes: 45, vocab: 18, grammar: 12, reading: 3 },
    n1: { minutes: 50, vocab: 18, grammar: 10, reading: 3 }
  };
  // 실제 JLPT 합격 기준(총점/180). 앱 모의고사는 청해가 없어 환산하지 않고 참고로만 보여 준다.
  var PASS = { n5: 80, n4: 90, n3: 95, n2: 90, n1: 100 };

  function buildMock(level, data, rng) {
    rng = rng || Math.random;
    var bp = MOCK[level], qs = [];
    var vocab = shuffle(data.vocab, rng).slice(0, bp.vocab);
    vocab.forEach(function (v, i) {
      var modes = vocabModes(v);
      var mode = modes[i % modes.length];
      var q = buildVocabQuestion(level, v, data.vocab, mode, rng);
      q.section = "vocab";
      qs.push(q);
    });
    shuffle(data.grammar, rng).slice(0, bp.grammar).forEach(function (g) {
      var q = buildGrammarQuestion(level, g, rng);
      q.section = "grammar";
      qs.push(q);
    });
    var passages = shuffle(data.reading, rng), count = 0;
    for (var i = 0; i < passages.length && count < bp.reading; i++) {
      buildReadingQuestions(level, passages[i], rng).forEach(function (q) { q.section = "reading"; qs.push(q); });
      count++;
    }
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
    var res = { vocab: { new: 0, learning: 0, mastered: 0 }, grammar: { new: 0, learning: 0, mastered: 0 } };
    data.vocab.forEach(function (v) { res.vocab[cardStage(cards[vocabId(level, v)])]++; });
    data.grammar.forEach(function (g) { res.grammar[cardStage(cards[grammarId(level, g)])]++; });
    return res;
  }

  var api = {
    LEVELS: LEVELS, LEVEL_LABEL: LEVEL_LABEL, MOCK: MOCK, PASS: PASS,
    dayKey: dayKey, addDays: addDays, daysBetween: daysBetween,
    rngFrom: rngFrom, shuffle: shuffle,
    escapeHtml: escapeHtml, rubyHtml: rubyHtml, plain: plain, kanaOf: kanaOf,
    hasKanji: hasKanji, isKana: isKana, readingVariants: readingVariants, wordReadingVariants: wordReadingVariants,
    gradeCard: gradeCard, isDue: isDue, cardStage: cardStage,
    vocabId: vocabId, grammarId: grammarId, readingQId: readingQId,
    vocabModes: vocabModes, buildVocabQuestion: buildVocabQuestion,
    buildGrammarQuestion: buildGrammarQuestion, buildReadingQuestions: buildReadingQuestions,
    dailyQueue: dailyQueue, questionFor: questionFor,
    buildMock: buildMock, scoreMock: scoreMock,
    streak: streak, levelProgress: levelProgress
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Core = api;
})(typeof self !== "undefined" ? self : this);
