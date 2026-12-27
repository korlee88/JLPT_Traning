// pwa/core.js 단위 테스트 (브라우저 없이). 사용: node test/pwa-core.js
const assert = require("assert");
const C = require("../pwa/core.js");
let n = 0;
function t(name, fn) { fn(); n++; console.log("✓ " + name); }

t("dayKey는 로컬 날짜를 쓴다 (UTC로 밀리지 않음)", () => {
  assert.strictEqual(C.dayKey(new Date(2026, 0, 1, 0, 30)), "2026-01-01");
  assert.strictEqual(C.addDays("2026-12-31", 1), "2027-01-01");
  assert.strictEqual(C.addDays("2028-03-01", -1), "2028-02-29");
  assert.strictEqual(C.daysBetween("2026-12-23", "2027-01-02"), 10);
});

t("SRS: 정답이면 1 → 3 → ×ease, 오답이면 당일 재출제", () => {
  const d = "2026-12-23";
  let c = C.gradeCard(null, true, d);
  assert.strictEqual(c.i, 1); assert.strictEqual(c.d, "2026-12-24");
  c = C.gradeCard(c, true, "2026-12-24");
  assert.strictEqual(c.i, 3);
  c = C.gradeCard(c, true, "2026-12-27");
  assert.ok(c.i >= 7 && c.i <= 9, "세 번째 간격 " + c.i);
  const e = c.e;
  c = C.gradeCard(c, false, "2027-01-05");
  assert.strictEqual(c.i, 0); assert.strictEqual(c.d, "2027-01-05"); assert.strictEqual(c.l, 1);
  assert.ok(c.e < e && c.e >= 1.3);
  assert.ok(C.isDue(c, "2027-01-05"));
  let x = { i: 300, e: 3, n: 9, l: 0, d: d, s: d };
  assert.strictEqual(C.gradeCard(x, true, d).i, 365, "간격 상한 365일");
  for (let k = 0; k < 20; k++) x = C.gradeCard(x, false, d);
  assert.strictEqual(x.e, 1.3, "ease 하한 1.3");
});

t("SRS: 기한 전에 맞힌 것은 간격을 늘리지 않는다 (같은 날 반복 정답으로 57일이 되던 결함)", () => {
  const d = "2026-12-23";
  let c = C.gradeCard(null, true, d);
  for (let k = 0; k < 5; k++) c = C.gradeCard(c, true, d);
  assert.strictEqual(c.i, 1, "같은 날 다섯 번 더 맞혀도 1일");
  assert.strictEqual(c.r, 6, "채점 횟수는 센다");
  const early = C.gradeCard(c, false, d);
  assert.strictEqual(early.i, 0, "기한 전이라도 틀리면 재학습");
});

t("SRS: 응답 시간 — 빨리 맞히면 더 멀리, 망설였으면 덜 멀리", () => {
  assert.strictEqual(C.qualityFromTime("vocab", 2000), "easy");
  assert.strictEqual(C.qualityFromTime("vocab", 6000), "good");
  assert.strictEqual(C.qualityFromTime("vocab", 15000), "hard");
  assert.strictEqual(C.qualityFromTime("reading", 30000), "good", "독해는 기준이 길다");
  assert.strictEqual(C.qualityFromTime("vocab", undefined), "good");
  const base = { i: 10, e: 2.5, n: 3, l: 0, d: "2027-01-01", s: "2026-12-01" };
  const easy = C.gradeCard(base, true, "2027-01-01", { quality: "easy", id: "x" }).i;
  const good = C.gradeCard(base, true, "2027-01-01", { quality: "good", id: "x" }).i;
  const hard = C.gradeCard(base, true, "2027-01-01", { quality: "hard", id: "x" }).i;
  assert.ok(easy > good && good > hard && hard > 10, `easy ${easy} > good ${good} > hard ${hard} > 10`);
});

t("SRS: 잊은 카드는 잊기 전 간격의 40%로 돌아간다, 재시도 뒤 1일 카드도 같다", () => {
  let c = { i: 50, e: 2.5, n: 5, l: 0, d: "2027-02-01", s: "2026-12-01" };
  c = C.gradeCard(c, false, "2027-02-01");
  assert.strictEqual(c.i, 0); assert.strictEqual(c.p, 50);
  const back = C.gradeCard(c, true, "2027-02-01");
  assert.strictEqual(back.i, 20, "50의 40%");
  assert.strictEqual(back.p, 0, "한 번 쓰면 지운다");
  // 앱의 세션 재시도: 같은 날 다시 맞히면 i=1, 내일로. 내일 맞히면 p를 쓴다
  const retry = Object.assign({}, c, { i: 1, d: "2027-02-02" });
  assert.strictEqual(C.gradeCard(retry, true, "2027-02-02").i, 20);
  // 재시도로 1일이 된 카드를 다음 날 또 틀려도 잊기 전 간격(50)은 남는다 — 1로 덮이면 회복 간격이 1일로 무너진다
  const again = C.gradeCard(retry, false, "2027-02-02");
  assert.strictEqual(again.p, 50, "재학습 중 오답이 p를 덮지 않는다");
  assert.strictEqual(C.gradeCard(again, true, "2027-02-02").i, 20);
});

t("SRS: 긴 간격은 카드마다 조금씩 흔들려 한날에 몰리지 않는다, 같은 카드는 재현 가능", () => {
  const base = { i: 20, e: 2.5, n: 4, l: 0, d: "2027-03-01", s: "2027-01-01" };
  const vals = new Set();
  for (let k = 0; k < 30; k++) vals.add(C.gradeCard(base, true, "2027-03-01", { id: "v:n5:w" + k }).i);
  assert.ok(vals.size >= 3, "서로 다른 간격 " + [...vals]);
  [...vals].forEach((v) => assert.ok(v >= 47 && v <= 53, "±5% 안: " + v));
  const a = C.gradeCard(base, true, "2027-03-01", { id: "same" }).i, b = C.gradeCard(base, true, "2027-03-01", { id: "same" }).i;
  assert.strictEqual(a, b);
});

t("약점 카드·단계별 문제 방향·복습 예측", () => {
  const v = ["学校", "がっこう", "학교", "n"];
  const leech = { i: 1, e: 1.5, n: 0, l: C.LEECH, d: "2027-01-01", s: "2026-12-01" };
  assert.ok(C.isLeech(leech));
  for (let k = 0; k < 20; k++) {
    assert.strictEqual(C.pickVocabMode(v, null), "meaning", "처음은 뜻");
    assert.strictEqual(C.pickVocabMode(v, leech), "meaning", "약점 카드는 쉬운 방향");
    assert.notStrictEqual(C.pickVocabMode(v, { i: 30, l: 0 }), "meaning", "숙달은 떠올리기·읽기");
    assert.notStrictEqual(C.pickVocabMode(["すぐ", "すぐ", "곧", "adv"], { i: 1, l: 0 }), "reading", "가나 단어에 읽기 문제 없음");
  }
  const cards = { "v:n5:学校:がっこう": leech, "g:n5:x": { i: 3, d: "2027-01-03" }, "v:n4:a:b": { i: 3, d: "2027-01-01" } };
  assert.deepStrictEqual(C.forecast("n5", cards, "2027-01-02", 4), [1, 1, 0, 0], "밀린 것은 오늘 칸, 다른 급수는 제외");
  assert.deepStrictEqual(C.leeches("n5", cards), ["v:n5:学校:がっこう"]);
});

t("오늘의 학습 큐: 많이 밀린 순서, 하루 상한", () => {
  const data = { vocab: [], grammar: [] }, cards = {};
  for (let k = 0; k < 300; k++) { const v = ["w" + k, "わ", "뜻" + k, "n"]; data.vocab.push(v); cards[C.vocabId("n5", v)] = { i: 30, e: 2.5, d: "2027-01-10", l: 0 }; }
  const urgent = data.vocab[299]; cards[C.vocabId("n5", urgent)] = { i: 3, e: 2.5, d: "2027-01-08", l: 0 };
  const q = C.dailyQueue("n5", data, cards, "2027-01-10", 10, C.rngFrom(1), 200);
  assert.strictEqual(q.due.length, 200); assert.strictEqual(q.dueCount, 300);
  assert.strictEqual(q.due[0].item, urgent, "3일 간격이 2일 밀린 카드가 맨 앞");
  // 하루 상한은 남은 몫을 넘겨받는다: 0이면 복습을 더 내지 않는다(기본값 200으로 되돌아가지 않음)
  const spent = C.dailyQueue("n5", data, cards, "2027-01-10", 10, C.rngFrom(1), 0);
  assert.strictEqual(spent.due.length, 0); assert.strictEqual(spent.dueCount, 300);
  assert.strictEqual(C.dailyQueue("n5", data, cards, "2027-01-10", 10, C.rngFrom(1)).due.length, C.REVIEW_CAP, "생략하면 기본 상한");
});

t("후리가나 표기 변환", () => {
  const s = "{今日|きょう}は{雨|あめ}です";
  assert.strictEqual(C.plain(s), "今日は雨です");
  assert.strictEqual(C.kanaOf(s), "きょうはあめです");
  assert.strictEqual(C.rubyHtml(s, true), "<ruby>今日<rt>きょう</rt></ruby>は<ruby>雨<rt>あめ</rt></ruby>です");
  assert.strictEqual(C.rubyHtml(s, false), "今日は雨です");
  assert.strictEqual(C.rubyHtml("<b>", true), "&lt;b&gt;");
});

t("읽기 오답은 인쇄된 오쿠리가나·접두 가나를 바꾸지 않는다", () => {
  for (const [w, r] of [["食べる", "たべる"], ["お茶", "おちゃ"], ["始まる", "はじまる"], ["勉強する", "べんきょうする"]]) {
    const pre = (w.match(/^[ぁ-ゖ]+/) || [""])[0], suf = (w.match(/[ぁ-ゖ]+$/) || [""])[0];
    for (const v of C.wordReadingVariants(w, r)) {
      assert.ok(v.startsWith(pre) && v.endsWith(suf), `${w}: ${v}`);
      assert.notStrictEqual(v, r);
    }
  }
  assert.ok(C.wordReadingVariants("学校", "がっこう").includes("がこう"), "촉음 탈락형");
  assert.ok(C.wordReadingVariants("学校", "がっこう").includes("がっこ"), "장음 탈락형");
});

const levels = C.LEVELS.map((l) => [l, require(`../pwa/data/${l}.json`)]);

t("중복 문맥 카드 기록 이동", () => {
  for (const [oldId, id] of Object.entries(C.CTX_ID_MIGRATIONS)) {
    const [, oldLevel, oldKey] = oldId.split(":"), [, level, key] = id.split(":");
    assert.ok(!levels.find(([l]) => l === oldLevel)[1].ctx.some(x => x.id === oldKey));
    assert.ok(levels.find(([l]) => l === level)[1].ctx.some(x => x.id === key));
  }
  const oldId = "c:n3:c3-sasou", id = C.CTX_ID_MIGRATIONS[oldId], other = "c:n3:other";
  const old = { r: 4, i: 5 }, newer = { r: 3, i: 99 }, unrelated = { r: 7, i: 3 };
  const cards = { [oldId]: old, [id]: newer, [other]: unrelated };
  const wrong = { [oldId]: { id: oldId, level: "n3", lv: "n3", n: 2 }, [id]: { lv: "n4", n: 1 } };
  const result = C.migrateCtxRecords(cards, wrong);
  assert.strictEqual(result.cards[id], old);
  assert.deepStrictEqual(result.wrong[id], { id, level: "n4", lv: "n4", n: 2 });
  assert.ok(!(oldId in result.cards) && !(oldId in result.wrong));
  assert.strictEqual(result.cards[other], unrelated);
  assert.deepStrictEqual(C.migrateCtxRecords(result.cards, result.wrong), result);
  assert.strictEqual(cards[oldId], old);
  assert.strictEqual(C.migrateCtxRecords({ [oldId]: { r: 3, i: 100 }, [id]: newer }, {}).cards[id].i, 100);
  assert.strictEqual(C.migrateCtxRecords({ [oldId]: { r: 2, i: 100 }, [id]: newer }, {}).cards[id], newer);
  assert.ok(C.migrateCtxRecords({}, { [oldId]: wrong[oldId] }).wrong[id]);
});

t("모든 급수: 모든 단어·모드에서 선택지 4개, 중복 없음, 정답 1개", () => {
  for (const [l, d] of levels) {
    const rng = C.rngFrom(42);
    for (const v of d.vocab) for (const m of C.vocabModes(v)) {
      for (let k = 0; k < 3; k++) {
        const q = C.buildVocabQuestion(l, v, d.vocab, m, rng);
        assert.strictEqual(q.choices.length, 4, `${l} ${v[0]} ${m}`);
        assert.strictEqual(new Set(q.choices).size, 4, `${l} ${v[0]} ${m} 중복: ${q.choices}`);
        assert.ok(q.answer >= 0);
        if (m === "reading") assert.strictEqual(q.choices.filter((c) => c === v[1]).length, 1);
      }
    }
  }
});

t("문법·독해: 섞어도 정답이 따라간다", () => {
  for (const [l, d] of levels) {
    const rng = C.rngFrom(3);
    for (const g of d.grammar) {
      const q = C.buildGrammarQuestion(l, g, rng);
      assert.strictEqual(q.choices[q.answer], g.t === "order" ? g.s[g.k] : g.c[g.a], `${l} ${g.id}`);
    }
    for (const r of d.reading) C.buildReadingQuestions(l, r, rng).forEach((q, qi) => {
      assert.strictEqual(q.choices[q.answer], r.qs[qi].c[r.qs[qi].a], `${l} ${r.id}`);
    });
  }
});

t("정답 위치가 고르게 섞인다 (편향 없음)", () => {
  const [, d] = levels[0], rng = C.rngFrom(11), pos = [0, 0, 0, 0];
  for (let k = 0; k < 4000; k++) pos[C.buildGrammarQuestion("n5", d.grammar[k % d.grammar.length], rng).answer]++;
  pos.forEach((p) => assert.ok(p > 850 && p < 1150, "위치 분포 " + pos));
});

t("오늘의 학습 큐: 복습 먼저, 새 항목은 한도까지, 단어 3 : 문법 1", () => {
  const [, d] = levels[0];
  const today = "2026-12-23";
  const cards = {};
  cards[C.vocabId("n5", d.vocab[5])] = { i: 3, e: 2.5, n: 2, l: 0, d: "2026-12-20", s: "2026-12-10" };
  cards[C.vocabId("n5", d.vocab[6])] = { i: 3, e: 2.5, n: 2, l: 0, d: "2026-12-30", s: "2026-12-10" };
  const q = C.dailyQueue("n5", d, cards, today, 8);
  assert.strictEqual(q.dueCount, 1);
  assert.strictEqual(q.fresh.length, 8);
  assert.deepStrictEqual(q.fresh.map((e) => e.type).slice(0, 4), ["vocab", "vocab", "vocab", "grammar"]);
  assert.ok(!q.fresh.some((e) => e.id === C.vocabId("n5", d.vocab[6])), "아직 기한 전인 카드는 새 항목으로도 안 나온다");
  assert.strictEqual(C.dailyQueue("n5", d, cards, today, 0).fresh.length, 0);
});

t("모의고사: 구성 수와 채점", () => {
  for (const [l, d] of levels) {
    const m = C.buildMock(l, d, C.rngFrom(5));
    const bp = C.MOCK[l];
    const cnt = (s) => m.questions.filter((q) => q.section === s).length;
    assert.strictEqual(cnt("vocab"), bp.vocab, l);
    assert.strictEqual(cnt("grammar"), bp.grammar, l);
    assert.ok(cnt("reading") >= bp.reading, l);
    const ids = m.questions.map((q) => q.id);
    assert.strictEqual(new Set(ids).size, ids.length, l + " 문항 중복");
    const all = C.scoreMock(m.questions, m.questions.map((q) => q.answer));
    assert.strictEqual(all.pct, 100);
    const none = C.scoreMock(m.questions, m.questions.map(() => -1));
    assert.strictEqual(none.correct, 0);
  }
});

t("연속 학습일: 오늘 안 했으면 어제부터 센다", () => {
  const daily = { "2026-12-20": { a: 3 }, "2026-12-21": { a: 5 }, "2026-12-22": { a: 1 } };
  assert.strictEqual(C.streak(daily, "2026-12-23"), 3);
  daily["2026-12-23"] = { a: 2 };
  assert.strictEqual(C.streak(daily, "2026-12-23"), 4);
  assert.strictEqual(C.streak({ "2026-12-20": { a: 3 } }, "2026-12-23"), 0);
});

// ---------- 청해 ----------
function lisItem(id, t, extra) {
  const n = C.LISTEN_TYPES[t].n;
  return Object.assign({ id, t, c: ["あめ", "くもり", "はれ", "ゆき"].slice(0, n), cko: ["비", "흐림", "맑음", "눈"].slice(0, n), a: 1, ex: "해설".repeat(20) }, extra);
}

t("청해 문항: 선택지·번역·정답이 같은 순서로 섞인다", () => {
  for (const [l, d] of levels) {
    for (const x of d.listening || []) {
      for (let seed = 1; seed <= 12; seed++) {
        const q = C.buildListeningQuestion(l, x, C.rngFrom(seed));
        assert.strictEqual(q.id, "l:" + l + ":" + x.id);
        assert.strictEqual(q.kind, "listening");
        assert.strictEqual(q.choices[q.answer], x.c[x.a], x.id + " 정답 위치");
        assert.strictEqual(q.ck.length, q.choices.length);
        q.choices.forEach((c, i) => assert.strictEqual(q.ck[i], x.cko[x.c.indexOf(c)], x.id + " 번역이 선택지와 어긋남"));
        assert.deepStrictEqual(q.lis.s, x.s || []);
        assert.strictEqual(q.ko, x.qko || "");
      }
    }
  }
});

t("청해 음성: 유형마다 시험과 같은 순서로 읽는다", () => {
  const roles = (x) => C.listeningParts(C.buildListeningQuestion("n3", x, C.rngFrom(3))).map((p) => p.role + (p.sp === "N" ? "" : ":" + p.sp));
  const dlg = [["F", "{今日|きょう}は いい {天気|てんき}ですね。", "오늘은 날씨가 좋네요."], ["M", "そうですね。", "그러네요."]];
  // 과제·포인트 이해: 상황 → 질문 → 대화 → 질문 (선택지는 시험지에 인쇄)
  assert.deepStrictEqual(roles(lisItem("t1", "task", { sit: "{女|おんな}の{人|ひと}と{男|おとこ}の{人|ひと}が{話|はな}しています。", q: "{男|おとこ}の{人|ひと}は{何|なに}を{買|か}いますか。", s: dlg })),
    ["sit", "q", "line:F", "line:M", "q"]);
  // 개요 이해: 상황 → 이야기 → 질문 → 선택지(해설 목소리)
  assert.deepStrictEqual(roles(lisItem("g1", "gist", { sit: "ラジオで{話|はな}しています。", q: "{何|なに}について{話|はな}していますか。", s: [dlg[0]] })),
    ["sit", "line:F", "q", "choice", "choice", "choice", "choice"]);
  // 발화 표현: 상황(질문) → 선택지
  assert.deepStrictEqual(roles(lisItem("u1", "utter", { q: "{友|とも}だちの{家|いえ}から{帰|かえ}ります。{何|なん}と{言|い}いますか。", s: [] })), ["q", "choice", "choice", "choice"]);
  // 즉시 응답: 말 건 사람의 상대가 대답한다
  assert.deepStrictEqual(roles(lisItem("r1", "resp", { s: [dlg[0]] })), ["line:F", "choice:M", "choice:M", "choice:M"]);
  assert.deepStrictEqual(roles(lisItem("r2", "resp", { s: [["M", "おはよう。", "안녕."]] })), ["line:M", "choice:F", "choice:F", "choice:F"]);
  // 선택지는 시험 음성처럼 번호를 붙여 읽고(4는 よん), 섞인 순서 그대로 읽는다
  const q = C.buildListeningQuestion("n3", lisItem("g2", "gist", { sit: "{話|はな}しています。", q: "{何|なに}の{話|はなし}ですか。", s: [dlg[0]] }), C.rngFrom(9));
  const ch = C.listeningParts(q).filter((p) => p.role === "choice");
  assert.deepStrictEqual(ch.map((p) => p.text), q.choices.map((c, i) => ["いち", "に", "さん", "よん"][i] + "、" + c));
  assert.deepStrictEqual(ch.map((p) => p.ci), [0, 1, 2, 3]);
  // 쉬는 시간: 마지막 말 뒤에는 쉬지 않는다
  const parts = C.listeningParts(q);
  assert.strictEqual(parts[parts.length - 1].gap, 0);
  assert.ok(parts.slice(0, -1).every((p) => p.gap > 0));
  // 음성용 글: 후리가나는 읽기로, 화면용 띄어쓰기는 뺀다
  assert.strictEqual(C.ttsText("{今日|きょう}は いい {天気|てんき}ですね。"), "きょうはいいてんきですね。");
  assert.strictEqual(C.ttsText("会議は　三時からです。"), "会議は三時からです。");
});

t("모의고사: 청해는 유형 배분대로, 시험 순서로, 맨 끝에", () => {
  for (const [l, d] of levels) {
    const bp = C.MOCK[l], mix = C.MOCK_LISTEN[l];
    assert.ok(bp.listening > 0, l + " 청해 문항 수");
    assert.strictEqual(Object.values(mix).reduce((a, b) => a + b, 0), bp.listening, l + " 유형 배분 합계");
    Object.keys(mix).forEach((t) => assert.ok(C.LISTEN_TYPES[t].levels.includes(l), l + "에 없는 유형 " + t));
    // 실제 데이터: 문항이 모자라면 있는 만큼
    const real = C.buildMock(l, d, C.rngFrom(4)).questions.filter((q) => q.section === "listening");
    assert.strictEqual(real.length, Math.min(bp.listening, (d.listening || []).length), l);
    // 넉넉한 풀: 유형별 수가 배분과 같다
    const pool = [];
    C.LISTEN_ORDER.forEach((t) => { if (C.LISTEN_TYPES[t].levels.includes(l)) for (let i = 0; i < 5; i++) pool.push(lisItem(t + i, t, { s: [["F", "はい。", "네."]] })); });
    for (let seed = 1; seed <= 5; seed++) {
      const m = C.buildMock(l, Object.assign({}, d, { listening: pool }), C.rngFrom(seed));
      const ls = m.questions.filter((q) => q.section === "listening");
      assert.strictEqual(ls.length, bp.listening, l);
      const by = {};
      ls.forEach((q) => { by[q.mode] = (by[q.mode] || 0) + 1; });
      assert.deepStrictEqual(by, mix, l + " 유형 배분");
      const order = ls.map((q) => C.LISTEN_ORDER.indexOf(q.mode));
      assert.deepStrictEqual(order, order.slice().sort((a, b) => a - b), l + " 시험 순서");
      assert.ok(m.questions.slice(-ls.length).every((q) => q.section === "listening"), l + " 청해는 맨 끝");
      assert.strictEqual(new Set(ls.map((q) => q.id)).size, ls.length, l + " 청해 중복");
    }
  }
  // 한 유형이 모자라면 다른 유형으로 채운다
  const onlyTwo = [];
  for (let i = 0; i < 6; i++) { onlyTwo.push(lisItem("t" + i, "task", { s: [["F", "はい。", "네."]] })); onlyTwo.push(lisItem("r" + i, "resp", { s: [["F", "はい。", "네."]] })); }
  const d3 = levels.find(([l]) => l === "n3")[1];
  const ls = C.buildMock("n3", Object.assign({}, d3, { listening: onlyTwo }), C.rngFrom(2)).questions.filter((q) => q.section === "listening");
  assert.strictEqual(ls.length, C.MOCK.n3.listening);
  assert.ok(ls.every((q) => q.mode === "task" || q.mode === "resp"));
});

t("해설 나누기: 내가 고른 답의 이유를 꺼내고, 잃어버리는 문장이 없다", () => {
  const ex = "약한 대응이므로 手ぬるい다. 手堅い는 안정적임, 物々しい는 삼엄함이다.";
  const x = C.splitExplanation(ex, ["手ぬるい", "手堅い", "物々しい"], 0, 2);
  assert.deepStrictEqual([x.why, x.hit, x.rest], ["약한 대응이므로 手ぬるい다.", "物々しい", ""]);
  assert.strictEqual(C.splitExplanation("버티므로 持つ다. もがく는 버둥거리다.", ["持った", "もがいた"], 0, 1).hit, "もがく", "활용형은 어간으로 찾는다");
  assert.strictEqual(C.splitExplanation("で가 맞다. からでは 안 된다.", ["で", "から"], 0, 1).mine, "", "다른 말의 일부는 근거로 삼지 않는다");
  const cover = {};
  for (const [l, d] of levels) for (const k of ["grammar", "ctx"]) for (const g of d[k].filter((g) => g.t !== "order").flatMap((g) => [g].concat((g.alt || []).map((a) => Object.assign({ id: g.id + " alt" }, a))))) {
    const len = (s) => s.replace(/\s/g, "").length;
    g.c.forEach((_, i) => {
      const r = C.splitExplanation(g.ex, g.c, g.a, i);
      assert.ok(r.why, `${l} ${g.id}: 정답 이유가 비었다`);
      assert.strictEqual(len(r.why + r.mine + r.rest), len(g.ex), `${l} ${g.id}: 문장이 사라졌다`);
      if (i !== g.a) { cover[k] = cover[k] || [0, 0]; cover[k][1]++; if (r.mine) cover[k][0]++; }
    });
  }
  for (const k in cover) assert.ok(cover[k][0] / cover[k][1] >= 0.85, `${k}: 고른 답을 짚어 주는 비율 ${cover[k]}`);
});

t("해설의 한국어 조사 자리에 일본어 は가 섞이지 않는다 (くせには 비난 → くせに는)", () => {
  for (const [l, d] of levels) for (const g of d.grammar.concat(d.ctx).flatMap((g) => [g].concat((g.alt || []).map((a) => Object.assign({ id: g.id + " alt" }, a))))) {
    const m = g.ex.replace(/「[^」]*」/g, "").match(/[぀-ヿ一-鿿]+は(?= +[가-힣])/);
    assert.ok(!m, `${l} ${g.id}: ${m && m[0]}`);
  }
});

t("문장 바꿔 내기: 같은 카드를 다시 만나면 다른 문장이 나오고, 카드 id와 정답은 맞는다", () => {
  const g = { id: "x", p: "p", q: "A＿＿。", c: ["1", "2", "3", "4"], a: 0, ko: "가", ex: "나", alt: [{ q: "B＿＿。", c: ["5", "6", "7", "8"], a: 2, ko: "다", ex: "라" }] };
  const at = (r) => C.questionFor("n3", {}, { type: "grammar", item: g, card: r === undefined ? undefined : { r } }, C.rngFrom(3));
  assert.deepStrictEqual([undefined, 1, 2, 3].map((r) => at(r).prompt), ["A＿＿。", "B＿＿。", "A＿＿。", "B＿＿。"]);
  const b = at(1);
  assert.deepStrictEqual([b.id, b.choices[b.answer], b.ko, b.ex, b.full], ["g:n3:x", "7", "다", "라", "B7。"]);
  assert.strictEqual(C.nextVariant(b).prompt, "A＿＿。", "틀린 문제는 다른 문장으로 다시");
  const c = C.buildCtxQuestion("n3", g, null, 1);
  assert.deepStrictEqual([c.id, c.kind, C.nextVariant(c).kind], ["c:n3:x", "ctx", "ctx"]);
});

t("문장 배열(★)·유의어: 정답이 ★ 자리의 조각이고, 다시 만나면 ★ 자리가 바뀐다", () => {
  const o = { id: "o", t: "order", p: "p", q: "는＿＿。", s: ["a", "b", "c", "d"], k: 1, ko: "가", ex: "나" };
  for (let r = 0; r < 4; r++) {
    const q = C.buildGrammarQuestion("n4", o, C.rngFrom(r + 1), r);
    assert.strictEqual(q.choices[q.answer], o.s[(1 + r) % 4]);
    assert.strictEqual(q.prompt.replace("는", "").replace("。", "").split(" ").indexOf("★"), (1 + r) % 4);
    assert.deepStrictEqual([q.mode, q.full], ["order", "는a b c d。"]);
  }
  const p = C.buildCtxQuestion("n3", { id: "p", t: "para", p: "x", q: "あ[[い]]う", c: ["1", "2", "3", "4"], a: 3, ko: "가", ex: "나" });
  assert.deepStrictEqual([p.mode, p.full, p.choices[p.answer]], ["para", "あいう", "4"]);
});

t("읽기 대비: 한 군데만 다르면 어디가 왜 다른지 말한다", () => {
  const w = (a, b) => (C.readingDiff(a, b) || {}).why;
  assert.match(w("べんきょう", "べんきょ"), /길게 끄는 소리 う 하나가 빠졌/);
  assert.match(w("がっこう", "がこう"), /작은 っ.*빠졌/);
  assert.match(w("みぎ", "みき"), /탁점/);
  assert.match(w("でんしゃ", "でんちゃ"), /한 글자/);
  assert.strictEqual(w("たべもの", "のみもの"), undefined);
});

t("같은 한자: 자기 자신은 빼고 짧은 단어부터", () => {
  const v = [["会社", "かいしゃ", ""], ["会社員", "かいしゃいん", ""], ["会う", "あう", ""], ["本", "ほん", ""]];
  assert.deepStrictEqual(C.kanjiMates(v, "会社", 2).map((x) => x[0]), ["会う", "会社員"]);
  assert.deepStrictEqual(C.kanjiMates(v, "すし", 2), []);
});

t("배포: 설정 화면 버전과 서비스워커 VERSION이 같다", () => {
  const fs = require("fs"), path = require("path");
  const app = fs.readFileSync(path.join(__dirname, "../pwa/app.js"), "utf8");
  const sw = fs.readFileSync(path.join(__dirname, "../pwa/sw.js"), "utf8");
  const av = (app.match(/APP_VERSION = "([\d.]+)"/) || [])[1], sv = (sw.match(/VERSION = "ns-([\d.]+)"/) || [])[1];
  assert.ok(av && sv, "버전 문자열을 찾지 못함");
  assert.strictEqual(av, sv, "app.js APP_VERSION과 sw.js VERSION을 같이 올린다");
});

console.log(`\npwa-core: ${n}개 통과`);
