/* 니혼고 스텝 — 화면·저장·라우팅. 순수 로직은 core.js(window.Core). 빌드 도구 없이 그대로 동작한다. */
(function () {
  "use strict";
  var C = window.Core;
  var syncAccount = window.StudySync;
  var KEY = "jlptpwa:v1";
  var RECOVERY_KEY = syncAccount.scope("jlptpwa:before-import");
  var APP_VERSION = "1.10.0"; // sw.js의 VERSION("ns-" + 이 값)과 같이 올린다 — test/pwa-core.js가 확인한다
  var LEVEL_INFO = {
    n5: "기초 · 히라가나·기본 단어와 문형",
    n4: "초급 · 일상 회화와 기본 문법",
    n3: "중급 입문 · 일상 장면의 글과 대화",
    n2: "중상급 · 신문·업무 수준의 글",
    n1: "상급 · 논리적인 글과 고급 표현"
  };
  var KIND_LABEL = { vocab: "단어", ctx: "문맥", grammar: "문법", reading: "독해", listening: "청해" };
  var KINDS = ["vocab", "ctx", "grammar", "reading", "listening"];
  var LTYPE_LABEL = { task: "과제 이해", point: "포인트 이해", gist: "개요 이해", utter: "발화 표현", resp: "즉시 응답" };
  function isFill(q) { return q.kind === "grammar" || q.kind === "ctx"; } // 빈칸 채우기 모양
  var MODE_LABEL = { reading: "읽기", meaning: "뜻", reverse: "표기", grammar: "문법", reading_q: "독해", para: "유의어", order: "문장 배열" };
  // 이 항목을 몇 번째 만나는지 — 문장이 여러 벌인 항목은 만날 때마다 다른 문장을 낸다
  function turnOf(id) { var c = S.cards[id], w = S.wrong[id]; return c ? c.r || 0 : w ? w.n : 0; }

  // ---------- 저장 ----------
  function freshState() {
    return {
      v: 1, level: "n5", onboarded: false,
      settings: { newPerDay: 15, goal: 30, furigana: true, tts: false, theme: "system", hideInstall: false },
      cards: {}, wrong: {}, daily: {}, stats: {}, mocks: [],
      lastBackup: undefined, backupNag: undefined
    };
  }
  // 저장값·백업은 사용자가 고칠 수 있는 파일이라 믿지 않는다: 모양과 타입을 맞추고, 숫자는 숫자로 바꾼다.
  // 화면은 이 값들을 HTML에 넣으므로 여기서 문자열이 숫자 칸에 들어오는 것을 막는 것이 첫 방어선이다.
  function isObj(x) { return !!x && typeof x === "object" && !Array.isArray(x); }
  function num(x, lo, hi, def) { x = +x; return isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def; }
  var DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  // 배열 ["2026-12-20"]도 정규식 검사에서는 문자열로 바뀌어 통과한다 — 타입까지 본다 (GPT 리뷰 #2)
  function isDay(x) { return typeof x === "string" && DAY_RE.test(x); }
  function sanitize(raw) {
    if (!isObj(raw) || raw.v !== 1) return null;
    var base = freshState(), out = freshState();
    out.level = C.LEVELS.indexOf(raw.level) >= 0 ? raw.level : base.level;
    out.onboarded = !!raw.onboarded;
    var st = isObj(raw.settings) ? raw.settings : {};
    out.settings = {
      newPerDay: num(st.newPerDay, 0, 200, base.settings.newPerDay),
      goal: num(st.goal, 1, 1000, base.settings.goal),
      furigana: st.furigana === undefined ? true : !!st.furigana,
      tts: !!st.tts,
      theme: ["system", "light", "dark"].indexOf(st.theme) >= 0 ? st.theme : "system",
      hideInstall: !!st.hideInstall
    };
    // 마지막으로 백업을 내보낸 날, 백업 안내를 '나중에'로 미룬 날
    out.lastBackup = isDay(raw.lastBackup) ? raw.lastBackup : undefined;
    out.backupNag = isDay(raw.backupNag) ? raw.backupNag : undefined;
    if (isObj(raw.cards)) Object.keys(raw.cards).forEach(function (id) {
      var c = raw.cards[id];
      if (!isObj(c) || !isDay(c.d)) return;
      out.cards[id] = { i: num(c.i, 0, 400, 0), e: num(c.e, 1.3, 3, 2.5), n: num(c.n, 0, 1e6, 0), l: num(c.l, 0, 1e6, 0),
        d: c.d, s: isDay(c.s) ? c.s : c.d, p: num(c.p, 0, 400, 0), r: num(c.r, 0, 1e6, 0), t: isDay(c.t) ? c.t : undefined };
    });
    if (isObj(raw.wrong)) Object.keys(raw.wrong).forEach(function (id) {
      var w = raw.wrong[id];
      if (!isObj(w) || C.LEVELS.indexOf(w.lv) < 0 || !KIND_LABEL[w.k]) return;
      out.wrong[id] = { n: num(w.n, 1, 1e6, 1), lv: w.lv, k: w.k, d: isDay(w.d) ? w.d : undefined };
    });
    if (isObj(raw.daily)) Object.keys(raw.daily).forEach(function (k) {
      var d = raw.daily[k];
      if (!isDay(k) || !isObj(d)) return;
      // nw: 급수별 오늘 새로 배운 수, rv: 급수별 오늘 한 복습 수(하루 복습 상한 계산용)
      var nw = {}, rv = {};
      C.LEVELS.forEach(function (l) {
        if (isObj(d.nw) && d.nw[l] !== undefined) nw[l] = num(d.nw[l], 0, 1e6, 0);
        if (isObj(d.rv) && d.rv[l] !== undefined) rv[l] = num(d.rv[l], 0, 1e6, 0);
      });
      out.daily[k] = { a: num(d.a, 0, 1e6, 0), c: num(d.c, 0, 1e6, 0), nw: nw, rv: rv };
    });
    if (isObj(raw.stats)) C.LEVELS.forEach(function (l) {
      if (!isObj(raw.stats[l])) return;
      out.stats[l] = {};
      Object.keys(KIND_LABEL).forEach(function (k) {
        var x = raw.stats[l][k];
        if (isObj(x)) out.stats[l][k] = { a: num(x.a, 0, 1e7, 0), c: num(x.c, 0, 1e7, 0) };
      });
    });
    if (Array.isArray(raw.mocks)) out.mocks = raw.mocks.filter(function (m) { return isObj(m) && C.LEVELS.indexOf(m.level) >= 0 && isDay(m.day); })
      .slice(-100).map(function (m) {
        return { level: m.level, day: m.day, total: num(m.total, 0, 1000, 0), correct: num(m.correct, 0, 1000, 0), pct: num(m.pct, 0, 100, 0), secs: num(m.secs, 0, 1e6, 0) };
      });
    var migrated = C.migrateCtxRecords(out.cards, out.wrong);
    out.cards = migrated.cards; out.wrong = migrated.wrong;
    return out;
  }
  var S = load();
  function load() {
    try {
      var ok = sanitize(syncAccount.load(KEY));
      if (ok) return ok;
    } catch (e) { /* 깨진 저장값은 새로 시작 */ }
    return freshState();
  }
  // 저장에 실패하면 false — 호출한 쪽이 '저장했습니다'를 띄우지 않도록
  function save() {
    try { syncAccount.save(KEY, S); return true; }
    catch (e) { toast("저장 공간이 부족하거나 막혀 있어 기록을 저장하지 못했습니다. 설정에서 백업을 내보내 두세요."); return false; }
  }
  // 브라우저가 저장 공간이 부족할 때 이 사이트 기록부터 지우지 않도록 요청한다.
  // 공부를 한 번 마친 뒤에 부른다 — 첫 화면에서 묻는 브라우저(Firefox)도 있어서, 지킬 기록이 생긴 다음이 맞다.
  function requestPersist() {
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(function (p) { if (!p) return navigator.storage.persist(); }).catch(function () {});
    } catch (e) { /* 지원하지 않는 브라우저 */ }
  }
  // ---------- 설치 안내 ----------
  // iPhone Safari는 브라우저로만 쓰면 한동안 열지 않은 사이트의 저장 기록을 지운다. 홈 화면에 추가한 앱은 그 정리 대상이 아니다.
  // 안드로이드 크롬은 설치 이벤트를 주므로 버튼 하나로 설치할 수 있다.
  var installEvt = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); installEvt = e; fillHintSlot(); });
  window.addEventListener("appinstalled", function () { installEvt = null; fillHintSlot(); });
  function isStandalone() { return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true; }
  function isIOS() { return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); }
  function installHintHtml() {
    if (S.settings.hideInstall || isStandalone()) return "";
    var body;
    if (installEvt) body = "앱으로 설치하면 홈 화면에서 바로 열리고, 인터넷 없이도 공부할 수 있어요.";
    else if (isIOS()) body = "Safari로만 쓰면 한동안 열지 않았을 때 학습 기록이 지워질 수 있어요. 아래쪽 <b>공유 버튼 → '홈 화면에 추가'</b>로 앱처럼 쓰면 그런 정리 대상에서 빠집니다.";
    else return "";
    return '<div class="card hint-card"><b>📲 홈 화면에 추가해 두세요</b><p class="small" style="margin:6px 0 10px">' + body + "</p>" +
      '<div class="row" style="gap:8px">' + (installEvt ? '<button class="btn small" id="hint-install">설치하기</button>' : "") +
      '<button class="btn small ghost" id="hint-close">닫기</button></div></div>';
  }
  // 기기를 바꾸거나 브라우저 데이터를 지우면 기록이 사라진다. 지킬 기록이 쌓였는데 한 달 넘게 백업이 없으면 한 번 알려 준다.
  function backupNagHtml() {
    var n = Object.keys(S.cards).length, t = today();
    if (n < 100) return "";
    if (S.lastBackup && C.daysBetween(S.lastBackup, t) < 30) return "";
    if (S.backupNag && C.daysBetween(S.backupNag, t) < 14) return "";
    return '<div class="card hint-card"><b>💾 학습 카드 ' + n + "개 — 백업해 두세요</b>" +
      '<p class="small" style="margin:6px 0 10px">기록은 이 기기에만 있어서, 기기를 바꾸거나 브라우저 데이터를 지우면 사라집니다. ' +
      (S.lastBackup ? "마지막 백업은 " + C.daysBetween(S.lastBackup, t) + "일 전입니다." : "아직 백업한 적이 없어요.") + "</p>" +
      '<div class="row" style="gap:8px"><button class="btn small" id="nag-backup">지금 백업</button><button class="btn small ghost" id="nag-later">나중에</button></div></div>';
  }
  function fillHintSlot() {
    var slot = document.getElementById("hint-slot");
    if (!slot) return;
    slot.innerHTML = installHintHtml() || backupNagHtml();
    var bi = document.getElementById("hint-install");
    if (bi) bi.addEventListener("click", function () {
      var ev = installEvt; installEvt = null;
      if (ev) { ev.prompt(); (ev.userChoice || Promise.resolve()).then(fillHintSlot, fillHintSlot); }
    });
    var bc = document.getElementById("hint-close");
    if (bc) bc.addEventListener("click", function () { S.settings.hideInstall = true; save(); fillHintSlot(); });
    var nb = document.getElementById("nag-backup");
    if (nb) nb.addEventListener("click", function () { exportData(); fillHintSlot(); });
    var nl = document.getElementById("nag-later");
    if (nl) nl.addEventListener("click", function () { S.backupNag = today(); save(); fillHintSlot(); });
  }
  // 다른 탭에서 저장하면 그 상태를 받아온다. 그대로 두면 이 탭이 다음에 저장할 때 다른 탭의 기록을 통째로 덮어쓴다.
  window.addEventListener("storage", function (e) {
    if (e.key !== KEY) return;
    S = load();
    if (!document.body.classList.contains("in-session")) render();
  });
  function today() { return C.dayKey(); }
  function dayRec(d) {
    d = d || today();
    var r = S.daily[d] || (S.daily[d] = { a: 0, c: 0, nw: {}, rv: {} });
    if (!r.rv) r.rv = {};
    return r;
  }

  // ---------- 데이터 ----------
  var dataCache = {}, levelData = {};
  function loadLevel(level) {
    if (!dataCache[level]) {
      dataCache[level] = fetch("data/" + level + ".json").then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      }).then(function (d) { levelData[level] = d; return d; }).catch(function (e) { delete dataCache[level]; throw e; });
    }
    return dataCache[level];
  }

  // ---------- 작은 도우미 ----------
  var $view = document.getElementById("view");
  function h(s) { return C.escapeHtml(s); }
  function ruby(s) { return C.rubyHtml(s, S.settings.furigana); }
  function pct(a, b) { return b ? Math.round(a * 100 / b) : 0; }
  function toast(msg) {
    var t = document.getElementById("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, 2600);
  }
  // ---------- 음성 (발음 듣기와 청해가 함께 쓴다) ----------
  var canSpeak = "speechSynthesis" in window;
  var speechToken = 0, speechTimer = null, speechHold = [], onVoices = null;
  // 우리가 읽던 것이 있었는지 돌려준다. 무음 '깨우기'(primeSpeech)는 끊지 않는다 — iPhone에서 그것까지 끊으면 깨우기가 무효가 된다.
  function stopSpeech() {
    speechToken++;
    clearTimeout(speechTimer);
    var had = speechHold.length > 0;
    speechHold = [];
    if (canSpeak && had) try { speechSynthesis.cancel(); } catch (e) { /* 음성 합성이 없는 기기 */ }
    return had;
  }
  // 기기 안에서 합성하는 일본어 음성이 있으면 그것만 쓴다 — 인터넷 없이 되고 문장이 밖으로 나가지 않는다(privacy.html)
  function jaVoices() {
    if (!canSpeak) return [];
    var ja = (speechSynthesis.getVoices() || []).filter(function (v) { return /^ja([-_]|$)/i.test(v.lang || ""); });
    var local = ja.filter(function (v) { return v.localService; });
    return local.length ? local : ja;
  }
  // 크롬은 처음에 빈 목록을 준다 — 목록을 받기 전에는 '일본어 음성이 없다'고 단정하지 않는다
  function voiceState() {
    if (!canSpeak) return "none";
    if (!(speechSynthesis.getVoices() || []).length) return "unknown";
    return jaVoices().length ? "ok" : "none";
  }
  if (canSpeak) {
    var voicesChanged = function () { if (onVoices) onVoices(); };
    if (speechSynthesis.addEventListener) speechSynthesis.addEventListener("voiceschanged", voicesChanged);
    else speechSynthesis.onvoiceschanged = voicesChanged;
  }
  var MALE_RE = /ichiro|otoya|keita|daichi|naoki|hattori|takumi|\beddy\b|\breed\b|\brocko\b|grandpa|\bmale\b|男性/i,
    FEMALE_RE = /haruka|ayumi|sayaka|nanami|kyoko|o-ren|mizuki|\bmayu\b|\baoi\b|shiori|\bflo\b|grandma|\bsandy\b|shelley|female|女性/i;
  // 청해의 남녀 목소리: 남녀 음성이 따로 있으면 그대로 쓰고, 하나뿐이면 높낮이로 나눈다. N은 해설(상황·질문·선택지 번호).
  function castVoices() {
    var ja = jaVoices();
    var fs = ja.filter(function (v) { return FEMALE_RE.test(v.name); }), ms = ja.filter(function (v) { return MALE_RE.test(v.name); });
    if (fs.length && ms.length) return { F: { v: fs[0], p: 1 }, M: { v: ms[0], p: 1 }, N: { v: fs[1] || ms[1] || fs[0], p: 1 }, split: true };
    var one = fs[0] || ms[0] || ja[0] || null;
    return { F: { v: one, p: 1.2 }, M: { v: one, p: 0.7 }, N: { v: one, p: 1 }, split: false };
  }
  function voiceDesc() {
    var vs = voiceState();
    if (!canSpeak) return "이 브라우저는 음성 합성을 지원하지 않아 청해는 대본을 보고 풉니다.";
    if (vs === "unknown") return "기기의 음성 목록을 확인하는 중입니다.";
    if (vs === "none") return "이 기기에는 일본어 음성이 없어 청해는 대본을 보고 풉니다. 기기 설정에서 일본어 음성(TTS)을 추가하면 들을 수 있어요.";
    var c = castVoices(), name = function (v) { return v ? String(v.name).replace(/^Microsoft\s+/, "").split(/\s[-(]/)[0] : "기본"; };
    var online = c.N.v && !c.N.v.localService ? " · 인터넷으로 합성하는 음성이라 연결이 필요합니다" : "";
    return (c.split ? "여자 " + name(c.F.v) + " · 남자 " + name(c.M.v) : "일본어 음성 1개(" + name(c.N.v) + ") — 남녀는 높낮이로 구분합니다") + online;
  }
  // 한 줄씩 차례로 읽는다. 대본 전체를 한 번에 넘기면 긴 글이 중간에 끊기는 브라우저가 있고(크롬), 화자마다 목소리를 바꿀 수 없다.
  // parts: [{ text, sp: "N"|"F"|"M", gap: 다음 줄까지 쉬는 ms }]
  // hooks: { line(k, part) 읽기 시작, end() 다 읽음, fail(이유) 소리를 낼 수 없음, silent() 3초가 지나도 소리가 시작되지 않음 }
  function speakParts(parts, rate, hooks) {
    hooks = hooks || {};
    var cut = stopSpeech();
    if (!canSpeak || !parts.length) { if (hooks.end) hooks.end(); return; }
    var token = speechToken, cast = castVoices(), i = 0, anyStart = false;
    function fail(why) { stopSpeech(); if (hooks.fail) hooks.fail(why); }
    function step() {
      if (token !== speechToken) return;
      if (i >= parts.length) { if (hooks.end) hooks.end(); return; }
      var k = i++, p = parts[k], c = cast[p.sp] || cast.N, done = false, guard = null, u;
      function next() {
        if (done || token !== speechToken) return;
        done = true;
        clearTimeout(guard);
        speechTimer = setTimeout(step, Math.round((p.gap || 0) / rate));
      }
      try {
        u = new SpeechSynthesisUtterance(p.text);
        u.lang = "ja-JP"; u.rate = rate; u.pitch = c.p;
        if (c.v) u.voice = c.v;
      } catch (e) { fail("error"); return; }
      u.onstart = function () { anyStart = true; };
      u.onend = next;
      u.onerror = function (e) {
        if (token !== speechToken) return;
        var why = e && e.error;
        if (why === "interrupted" || why === "canceled") return; // 우리가 끊은 것 — 남은 처리는 감시 타이머가 한다
        if (why === "text-too-long" || why === "invalid-argument") { next(); return; }
        fail(why || "error"); // not-allowed(재생 허락 없음), 음성 없음·합성 실패·오디오 장치 문제
      };
      // onend가 오지 않는 브라우저가 있다: 글자 수로 넉넉히 잡은 시간이 지나면 다음 줄로 (아직 읽는 중이면 대기열에 쌓일 뿐 겹치지 않는다)
      guard = setTimeout(next, Math.round((2500 + p.text.length * 320) / rate));
      speechHold.push(u); // 읽는 중인 발화가 가비지 컬렉션되면 onend가 오지 않는다(크롬)
      if (hooks.line) hooks.line(k, p);
      try {
        if (speechSynthesis.paused) speechSynthesis.resume();
        speechSynthesis.speak(u);
      } catch (e) { fail("error"); return; }
      if (k === 0) setTimeout(function () { if (token === speechToken && !anyStart && hooks.silent) hooks.silent(); }, 3000);
    }
    // 방금 끊은 직후에 바로 말을 시키면 그 말까지 사라지는 브라우저가 있다(iPhone Safari) — 끊었을 때만 잠깐 쉬고 시작한다.
    // 아무것도 끊지 않았으면 누른 그 순간에 바로 시작해야 재생 허락이 유지된다.
    if (cut) speechTimer = setTimeout(step, 150);
    else step();
  }
  function speak(text) {
    if (text) speakParts([{ text: text, sp: "N", gap: 0 }], 0.95);
  }
  // iPhone Safari는 사용자가 누른 그 순간에 한 번 말을 시켜야 이후에도 소리를 낸다.
  // 청해를 시작하는 버튼에서 소리 없는 말을 한 번 시켜 둔다(곧 첫 문제의 재생이 이것을 끊는다).
  var speechPrimed = false;
  function primeSpeech() {
    if (speechPrimed || !canSpeak) return;
    speechPrimed = true;
    try { var u = new SpeechSynthesisUtterance(" "); u.volume = 0; u.lang = "ja-JP"; speechSynthesis.speak(u); } catch (e) { /* 지원하지 않는 기기 */ }
  }
  function applyTheme() {
    var t = S.settings.theme;
    if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }
  function setSession(on) { document.body.classList.toggle("in-session", !!on); }

  // ---------- 기록 ----------
  function recordAnswer(q, correct, opts) {
    opts = opts || {};
    var d = dayRec();
    d.a++; if (correct) d.c++;
    var st = S.stats[q.level] || (S.stats[q.level] = {});
    var ks = st[q.kind] || (st[q.kind] = { a: 0, c: 0 });
    ks.a++; if (correct) ks.c++;
    var day = today();
    if (opts.retry && correct && S.cards[q.id] && S.cards[q.id].i === 0) {
      // 같은 세션에서 다시 맞힌 항목은 내일 한 번 더 확인 (간격·ease는 올리지 않는다).
      // 잊기 전 간격(p)은 남겨 두어, 내일 맞히면 처음부터가 아니라 그 일부로 돌아간다.
      S.cards[q.id].i = 1; S.cards[q.id].d = C.addDays(day, 1);
    }
    if (!opts.noSrs && (q.kind === "vocab" || isFill(q))) {
      var isNew = !S.cards[q.id];
      if (!isNew && C.isDue(S.cards[q.id], day)) d.rv[q.level] = (d.rv[q.level] || 0) + 1;
      S.cards[q.id] = C.gradeCard(S.cards[q.id], correct, day, { id: q.id, quality: C.qualityFromTime(q.mode === "order" ? "order" : q.kind, opts.ms) });
      if (isNew) d.nw[q.level] = (d.nw[q.level] || 0) + 1;
    }
    if (correct) {
      if (S.wrong[q.id]) { delete S.wrong[q.id]; }
    } else {
      var w = S.wrong[q.id] || (S.wrong[q.id] = { n: 0, lv: q.level, k: q.kind });
      w.n++; w.d = day;
    }
    return save();
  }

  // ---------- 라우터 ----------
  var routes = {};
  var leaveGuard = null; // 세션 중 이탈 확인
  function go(hash) {
    if (location.hash === hash) render(); // hashchange가 안 나는 경우 (세션 화면의 ✕ 등)
    else location.hash = hash;
  }
  function currentRoute() {
    var m = (location.hash || "#/home").replace(/^#\/?/, "").split("?");
    var params = {};
    (m[1] || "").split("&").forEach(function (p) { if (p) { var kv = p.split("="); params[kv[0]] = decodeURIComponent(kv[1] || ""); } });
    return { name: m[0] || "home", params: params };
  }
  var lastHash = location.hash;
  function render() {
    var r = currentRoute();
    if (syncAccount.requiresLogin() && r.name !== "account") {
      history.replaceState(null, "", "#/account");
      r = currentRoute();
    }
    if (leaveGuard && !leaveGuard(r)) { history.replaceState(null, "", lastHash); return; }
    lastHash = location.hash;
    leaveGuard = null;
    stopSpeech(); // 화면을 떠나면 읽던 대본도 멈춘다
    onVoices = null;
    navSeq++;
    renderedDay = today();
    scheduleMidnight();
    stopTimers();
    setSession(false);
    document.body.classList.toggle("account-entry", r.name === "account");
    var fn = routes[r.name] || routes.home;
    document.querySelectorAll("#tabbar a").forEach(function (a) {
      if (a.dataset.tab === r.name) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    document.getElementById("level-chip").textContent = C.LEVEL_LABEL[S.level];
    window.scrollTo(0, 0);
    fn(r.params);
  }
  window.addEventListener("hashchange", function () {
    if (location.hash && location.hash.indexOf("#/") !== 0) { history.replaceState(null, "", lastHash || "#/home"); return; }
    render();
  });
  document.querySelector(".skip").addEventListener("click", function (e) { e.preventDefault(); $view.focus(); });
  var navSeq = 0, renderedDay = today();
  // 지금 화면에서 시작한 비동기 작업의 결과만 반영한다 (느린 로딩이 새 화면을 덮어쓰지 않게)
  function stillHere(fn) {
    var seq = navSeq;
    return function (x) { if (seq === navSeq) return fn(x); };
  }
  // 홈을 열어 둔 채 자정을 넘기면 다시 그려 오늘 큐를 새로 만든다
  function refreshIfNewDay() {
    if (document.visibilityState === "visible" && renderedDay !== today() && !document.body.classList.contains("in-session")) render();
  }
  var midnightTimer = null;
  function scheduleMidnight() {
    clearTimeout(midnightTimer);
    var now = new Date(), next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    midnightTimer = setTimeout(function () { refreshIfNewDay(); scheduleMidnight(); }, next - now);
  }
  document.addEventListener("visibilitychange", refreshIfNewDay);
  window.addEventListener("focus", refreshIfNewDay);
  document.addEventListener("click", function (e) {
    var j = e.target.closest && e.target.closest("[data-jump]");
    if (!j) return;
    var t = document.getElementById("q-ask");
    if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  // 세션·결과 화면은 주소가 그대로라(#/home 위에서 학습) 같은 주소 링크는 hashchange가 안 난다 — 직접 다시 그린다
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#/"]');
    if (a && a.getAttribute("href") === location.hash) { e.preventDefault(); render(); }
  });
  var timers = [];
  function stopTimers() { timers.forEach(clearInterval); timers = []; }

  // ---------- 급수 선택 시트 ----------
  var sheet = document.getElementById("sheet");
  function openSheet(html, bind) {
    sheet.innerHTML = '<div class="sheet-body">' + html + "</div>";
    if (bind) bind(sheet);
    if (sheet.showModal) sheet.showModal(); else sheet.setAttribute("open", "");
  }
  function closeSheet() { if (sheet.close) sheet.close(); else sheet.removeAttribute("open"); }
  sheet.addEventListener("click", function (e) { if (e.target === sheet) closeSheet(); });
  function levelOptions(selected) {
    return C.LEVELS.map(function (l) {
      return '<button type="button" class="level-opt" data-level="' + l + '" aria-pressed="' + (l === selected) + '"><b>' +
        C.LEVEL_LABEL[l] + "</b><span>" + h(LEVEL_INFO[l]) + "</span></button>";
    }).join("");
  }
  function openLevelSheet() {
    openSheet('<h2 id="sheet-title">급수 선택</h2><div class="level-grid">' + levelOptions(S.level) +
      '</div><p class="small muted" style="margin:12px 2px 0">급수마다 학습 기록이 따로 저장됩니다.</p>', function (el) {
      el.querySelectorAll(".level-opt").forEach(function (b) {
        b.addEventListener("click", function () {
          S.level = b.dataset.level; save(); closeSheet();
          toast(C.LEVEL_LABEL[S.level] + " 학습으로 바꿨습니다.");
          render();
        });
      });
    });
  }
  document.getElementById("level-chip").addEventListener("click", function () {
    if (document.body.classList.contains("in-session")) { toast("학습을 마치거나 그만둔 뒤에 급수를 바꿀 수 있습니다."); return; }
    openLevelSheet();
  });

  // ---------- 첫 실행 ----------
  function onboarding() {
    $view.innerHTML =
      '<div class="card" style="margin-top:12px"><h1 class="page-title" style="margin-top:0">반가워요! 👋</h1>' +
      '<p class="muted" style="margin-top:-6px">어느 급수부터 시작할까요? 나중에 언제든 바꿀 수 있어요.</p>' +
      '<div class="level-grid" id="ob-levels">' + levelOptions(S.level) + "</div>" +
      '<p class="section-title" style="margin-top:18px">하루에 새로 배울 항목</p>' +
      '<div class="seg" id="ob-new">' + [10, 15, 20, 30].map(function (n) {
        return '<button type="button" data-n="' + n + '" aria-pressed="' + (n === S.settings.newPerDay) + '">' + n + "개</button>";
      }).join("") + "</div>" +
      '<p class="small muted" style="margin:8px 2px 16px">복습할 항목은 이와 별도로 기억 곡선에 맞춰 나옵니다.</p>' +
      '<button class="btn block" id="ob-go">시작하기</button></div>';
    $view.querySelectorAll("#ob-levels .level-opt").forEach(function (b) {
      b.addEventListener("click", function () {
        S.level = b.dataset.level;
        $view.querySelectorAll("#ob-levels .level-opt").forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
      });
    });
    $view.querySelectorAll("#ob-new button").forEach(function (b) {
      b.addEventListener("click", function () {
        S.settings.newPerDay = +b.dataset.n;
        $view.querySelectorAll("#ob-new button").forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
      });
    });
    document.getElementById("ob-go").addEventListener("click", function () {
      S.onboarded = true; save(); render();
    });
  }

  // ---------- 홈 ----------
  routes.home = function () {
    if (!S.onboarded) return onboarding();
    var level = S.level;
    $view.innerHTML = '<div class="empty">불러오는 중…</div>';
    loadLevel(level).then(stillHere(function (data) {
      var d = dayRec();
      var newDone = d.nw[level] || 0;
      var newLeft = Math.max(0, S.settings.newPerDay - newDone);
      // 하루 복습 상한은 '세션마다'가 아니라 '하루'다: 오늘 이미 한 복습을 빼고 남은 몫만 낸다 (GPT 리뷰 #6)
      var revLeft = Math.max(0, C.REVIEW_CAP - (d.rv[level] || 0));
      var q = C.dailyQueue(level, data, S.cards, today(), newLeft, undefined, revLeft);
      var prog = C.levelProgress(level, data, S.cards);
      var streak = C.streak(S.daily, today());
      var ctxN = (data.ctx || []).length;
      var todo = q.due.length + q.fresh.length;
      var leechN = C.leeches(level, S.cards).length;
      var saved = loadSavedMock();
      $view.innerHTML =
        (saved ? '<a class="card resume-card row between" href="#/mock" id="home-resume"><div><b>풀던 모의고사 이어서 풀기</b><div class="small muted">' +
          C.LEVEL_LABEL[saved.level] + " · " + answeredCount(saved) + " / " + saved.questions.length + "문제 답함 · 남은 시간 " + fmtClock(Math.round(saved.remaining)) +
          '</div></div><span class="chev" aria-hidden="true">›</span></a>' : "") +
        '<section class="hero" aria-label="오늘의 학습">' +
          '<div class="row between"><h2>오늘의 학습 · ' + C.LEVEL_LABEL[level] + "</h2>" + (streak ? '<span class="streak">🔥 ' + streak + "일 연속</span>" : "") + "</div>" +
          "<p>" + (todo ? "기억이 흐려지기 전에 복습하고, 새 항목을 익혀요." : "오늘 할 일을 모두 끝냈어요. 대단해요!") + "</p>" +
          '<div class="counts"><div><b id="due-count">' + q.due.length + "</b><span>복습</span></div>" +
          '<div><b id="new-count">' + q.fresh.length + "</b><span>새 항목</span></div>" +
          "<div><b>" + d.a + '<small> / ' + S.settings.goal + "</small></b><span>오늘 푼 문제 / 목표</span></div></div>" +
          (todo ? '<button class="btn" id="start-daily">학습 시작 →</button>'
                : '<div class="done">✓ 완료 · 연습 탭에서 더 풀 수 있어요</div>') +
        "</section>" +
        '<div id="hint-slot"></div>' +
        (q.dueCount > q.due.length ? '<p class="small muted" style="margin:8px 4px 0">' + (q.due.length
          ? "밀린 복습 " + q.dueCount + "개 중 급한 " + q.due.length + "개만 오늘 냅니다(하루 " + C.REVIEW_CAP + "개까지). 나머지는 내일로 넘어갑니다."
          : "오늘 복습 상한 " + C.REVIEW_CAP + "개를 채웠어요. 남은 " + q.dueCount + "개는 내일 이어서 냅니다. 더 하고 싶으면 연습 탭을 쓰세요.") + "</p>" : "") +
        (leechN ? '<div class="card leech-card" style="margin-top:12px"><div class="row between"><div><b>약점 카드 ' + leechN + "개</b>" +
          '<div class="small muted">' + C.LEECH + "번 이상 잊은 항목 · 쉬운 형식으로 다시 굳혀요</div></div>" +
          '<button class="btn small" id="start-leech">집중 복습</button></div></div>' : "") +
        '<p class="section-title">' + C.LEVEL_LABEL[level] + " 진도</p>" +
        '<div class="card">' + progressBlock("단어", prog.vocab, data.vocab.length) +
          (ctxN ? '<div style="height:14px"></div>' + progressBlock("문맥 어휘", prog.ctx, ctxN) : "") +
          '<div style="height:14px"></div>' + progressBlock("문법", prog.grammar, data.grammar.length) +
          '<div class="legend"><span><i style="background:var(--ok)"></i>숙달(간격 21일+)</span><span><i style="background:var(--primary);opacity:.55"></i>학습 중</span><span><i style="background:var(--surface-2)"></i>아직 안 봄</span></div>' +
        "</div>" +
        // 연습·모의고사·오답은 하단 탭에 늘 있다. 여기에는 탭에 없는 화면만 둔다
        '<div class="menu-list" style="margin-top:12px">' + menuItem("#/list", "本", "", "단어장 · 문법 목록", "찾아보고 발음 듣기, 고른 것만 풀기") + "</div>" +
        '<p class="disclaimer">니혼고 스텝은 JLPT 공식 앱이 아니며, 모든 문항은 이 앱을 위해 새로 작성한 연습 문제입니다.</p>';
      fillHintSlot();
      var btn = document.getElementById("start-daily");
      if (btn) btn.addEventListener("click", function () {
        if (renderedDay !== today()) return render(); // 자정이 지났으면 오늘 큐로 다시
        startDaily(level, data, q);
      });
      var lb = document.getElementById("start-leech");
      if (lb) lb.addEventListener("click", function () { startLeech(level, data); });
    })).catch(stillHere(loadError));
  };
  function forecastHtml(fc, n) {
    var max = Math.max.apply(null, fc.concat([1])), t = today();
    var names = ["일", "월", "화", "수", "목", "금", "토"];
    return '<div class="card"><div class="bars fc" role="img" aria-label="앞으로 ' + n + '일 날마다 복습할 카드 수: ' + fc.join(", ") + '">' +
      fc.map(function (c, i) {
        var k = C.addDays(t, i), wd = names[new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8)).getDay()];
        return '<div class="b' + (i === 0 ? " today" : "") + '"><em>' + c + '</em><i style="height:' + (c * 100 / max) + '%"></i><span>' + (i === 0 ? "오늘" : n > 7 ? +k.slice(8) : wd) + "</span></div>";
      }).join("") + '</div><p class="small muted" style="margin:8px 0 0">맞힐수록 간격이 늘어 같은 카드는 점점 드물게 나옵니다. 빨리 맞히면 더 멀리, 망설였으면 덜 멀리 미룹니다.</p></div>';
  }
  function drawForecast(level) {
    var el = document.getElementById("fc-wrap");
    if (!el) return;
    var fc = C.forecast(level, S.cards, today(), 14), le = C.leeches(level, S.cards).length;
    var total = Object.keys(S.cards).filter(function (id) { return id.indexOf(":" + level + ":") === 1; }).length;
    el.innerHTML = forecastHtml(fc, 14) + '<div class="grid-3" style="margin-top:12px">' +
      '<div class="stat-tile"><b>' + total + '</b><span>' + C.LEVEL_LABEL[level] + " 학습 카드</span></div>" +
      '<div class="stat-tile"><b>' + fc.reduce(function (a, b) { return a + b; }, 0) + "</b><span>2주 복습 예정</span></div>" +
      '<div class="stat-tile"><b>' + le + "</b><span>약점 카드</span></div></div>";
  }
  function progressBlock(label, p, total) {
    return '<div class="row between small"><b style="font-size:15px">' + label + '</b><span class="muted">숙달 ' + p.mastered +
      " · 학습 중 " + p.learning + " · 전체 " + total + "</span></div>" +
      '<div class="progress" style="margin-top:6px" role="img" aria-label="' + label + " 숙달 " + p.mastered + "개, 학습 중 " + p.learning + "개, 전체 " + total + '개">' +
      '<i class="m" style="width:' + (p.mastered * 100 / total) + '%"></i><i class="l" style="width:' + (p.learning * 100 / total) + '%"></i></div>';
  }
  function menuItem(href, ico, cls, title, sub) {
    return '<a class="menu-item" href="' + href + '"><span class="ico ' + cls + '" aria-hidden="true">' + ico + "</span><div><b>" +
      h(title) + "</b><span>" + h(sub) + '</span></div><span class="chev" aria-hidden="true">›</span></a>';
  }
  function loadError() {
    $view.innerHTML = '<div class="empty"><div class="big">⚠️</div><p>문항을 불러오지 못했습니다.<br>인터넷에 한 번 연결해 앱을 열면 이후에는 오프라인에서도 동작합니다.</p>' +
      '<button class="btn secondary" onclick="location.reload()">다시 시도</button></div>';
  }

  // ---------- 오늘의 학습 ----------
  function startDaily(level, data, q) {
    var entries = q.due.concat(q.fresh);
    var rng = Math.random;
    var questions = entries.map(function (e) { return C.questionFor(level, data, e, rng); });
    runSession({ title: "오늘의 학습", questions: questions, requeueWrong: true, back: "#/home" });
  }

  // 약점 카드: 여러 번 잊은 항목을 가장 쉬운 형식(뜻 고르기)으로 모아 푼다. 틀리면 세션 끝에 한 번 더.
  function startLeech(level, data) {
    var ids = {};
    C.leeches(level, S.cards).forEach(function (id) { ids[id] = 1; });
    var qs = [];
    data.vocab.forEach(function (v) { if (ids[C.vocabId(level, v)]) qs.push(C.buildVocabQuestion(level, v, data.vocab, "meaning")); });
    data.grammar.forEach(function (g) { if (ids[C.grammarId(level, g)]) qs.push(C.buildGrammarQuestion(level, g, null, turnOf(C.grammarId(level, g)))); });
    (data.ctx || []).forEach(function (x) { if (ids[C.ctxId(level, x)]) qs.push(C.buildCtxQuestion(level, x, null, turnOf(C.ctxId(level, x)))); });
    runSession({ title: "약점 카드 집중", questions: C.shuffle(qs).slice(0, 20), requeueWrong: true, back: "#/home" });
  }

  // ---------- 연습 ----------
  var practicePrefs = { kind: "vocab", mode: "mix", count: 10 };
  routes.practice = function () {
    var level = S.level;
    var p = practicePrefs;
    $view.innerHTML = '<h1 class="page-title">연습 · ' + C.LEVEL_LABEL[level] + "</h1>" +
      '<div class="card stack">' +
        '<div class="lbl"><b>유형</b></div><div class="seg" id="pk">' +
          seg("vocab", "단어", p.kind) + seg("ctx", "문맥", p.kind) + seg("grammar", "문법", p.kind) + seg("reading", "독해", p.kind) + seg("listening", "청해", p.kind) + "</div>" +
        '<p class="small muted" id="kind-tip" style="margin:6px 2px 0"></p>' +
        '<div id="mode-wrap"><div class="lbl" style="margin-top:6px"><b>단어 문제 형식</b></div><div class="seg" id="pm">' +
          seg("mix", "섞어서", p.mode) + seg("reading", "읽기", p.mode) + seg("meaning", "뜻", p.mode) + seg("reverse", "표기", p.mode) + "</div>" +
          '<p class="small muted" style="margin:6px 2px 0" id="mode-desc"></p></div>' +
        '<div class="lbl" style="margin-top:6px"><b id="count-label">문제 수</b></div><div class="seg" id="pc">' +
          [5, 10, 20, 30].map(function (n) { return seg(String(n), n + (p.kind === "reading" ? "지문" : "문제"), String(p.count)); }).join("") + "</div>" +
        '<label class="row small" style="margin-top:8px"><input type="checkbox" id="pfocus"> 아직 안 본 항목·약한 항목 위주로</label>' +
        '<button class="btn block" id="pstart" style="margin-top:8px">시작</button>' +
      "</div>" +
      '<p class="section-title">유형별 정답률 (' + C.LEVEL_LABEL[level] + ")</p>" + accuracyCard(level);
    var desc = { mix: "읽기·뜻·표기를 골고루 냅니다.", reading: "한자 단어를 보고 읽는 법을 고릅니다. 오답은 장음·촉음·탁점이 다른 형태라 꼼꼼히 봐야 합니다.",
      meaning: "일본어 단어를 보고 한국어 뜻을 고릅니다.", reverse: "한국어 뜻을 보고 맞는 일본어 단어를 고릅니다." };
    // 유형마다 무엇부터 봐야 하는지. 단어는 형식별 안내(mode-desc)가 그 역할을 한다
    var tips = { vocab: "", ctx: "푸는 순서: ① 빈칸이나 밑줄 앞뒤에서 단서가 되는 말을 찾고 ② 보기의 뜻을 하나씩 넣어 보세요.",
      grammar: "푸는 순서: ① 빈칸 바로 앞의 활용형에 붙을 수 있는 것만 남기고 ② 그중 문장의 뜻에 맞는 것을 고르세요. 문장 배열(★)은 서로 꼭 붙는 두 조각부터 이으면 쉽습니다.",
      reading: "푸는 순서: ① 질문을 먼저 읽고 ② 지문에서 근거가 되는 문장을 찾은 뒤 ③ 보기와 비교하세요." };
    function sync() {
      document.getElementById("mode-wrap").hidden = p.kind !== "vocab";
      document.getElementById("mode-desc").textContent = desc[p.mode];
      document.getElementById("kind-tip").textContent = p.kind !== "listening" ? tips[p.kind] : !canSpeak ? "이 브라우저는 음성 합성을 지원하지 않아 대본을 보고 풉니다."
        : voiceState() === "none" ? "이 기기에는 일본어 음성이 없어 대본을 보고 풉니다. 기기 설정에서 일본어 음성을 추가하면 들을 수 있어요."
        : "기기의 일본어 음성으로 대화를 들려줍니다. 소리를 켜 주세요. 천천히 듣기와 문장별 다시 듣기도 됩니다.";
      document.querySelectorAll("#pc button").forEach(function (b) {
        b.textContent = b.dataset.v + (p.kind === "reading" ? "지문" : "문제");
      });
    }
    bindSeg("pk", function (v) { p.kind = v; sync(); });
    bindSeg("pm", function (v) { p.mode = v; sync(); });
    bindSeg("pc", function (v) { p.count = +v; });
    sync();
    document.getElementById("pstart").addEventListener("click", function () {
      var focus = document.getElementById("pfocus").checked;
      if (p.kind === "listening") primeSpeech();
      this.disabled = true;
      loadLevel(level).then(stillHere(function (data) { startPractice(level, data, p, focus); })).catch(stillHere(loadError));
    });
  };
  function seg(v, label, cur) { return '<button type="button" data-v="' + v + '" aria-pressed="' + (v === cur) + '">' + label + "</button>"; }
  function bindSeg(id, fn) {
    var wrap = document.getElementById(id);
    wrap.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () {
        wrap.querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
        fn(b.dataset.v);
      });
    });
  }
  function weakFirst(list, idFn) {
    // 안 본 항목과 틀린 적 있는 항목을 앞으로, 숙달된 항목을 뒤로
    return C.shuffle(list).map(function (x) {
      var c = S.cards[idFn(x)], w = S.wrong[idFn(x)];
      var score = w ? 0 : !c ? 1 : c.i < 7 ? 2 : 3;
      return { x: x, s: score };
    }).sort(function (a, b) { return a.s - b.s; }).map(function (o) { return o.x; });
  }
  function startPractice(level, data, p, focus) {
    var qs = [];
    if (p.kind === "vocab") {
      var src = p.mode === "reading" ? data.vocab.filter(function (v) { return C.hasKanji(v[0]); }) : data.vocab;
      var pool = focus ? weakFirst(src, function (v) { return C.vocabId(level, v); }) : C.shuffle(src);
      pool.slice(0, p.count).forEach(function (v, i) {
        var modes = C.vocabModes(v);
        // '섞어서'는 이름대로 돌아가며 낸다. 복습 단계로 고르면 기록이 없는 사람에게는 뜻 문제만 나왔다
        var mode = p.mode === "mix" ? modes[i % modes.length] : (modes.indexOf(p.mode) >= 0 ? p.mode : "meaning");
        qs.push(C.buildVocabQuestion(level, v, data.vocab, mode));
      });
    } else if (p.kind === "ctx") {
      var cpool = focus ? weakFirst(data.ctx || [], function (x) { return C.ctxId(level, x); }) : C.shuffle(data.ctx || []);
      cpool.slice(0, p.count).forEach(function (x) { qs.push(C.buildCtxQuestion(level, x, null, turnOf(C.ctxId(level, x)))); });
    } else if (p.kind === "grammar") {
      var gpool = focus ? weakFirst(data.grammar, function (g) { return C.grammarId(level, g); }) : C.shuffle(data.grammar);
      gpool.slice(0, p.count).forEach(function (g) { qs.push(C.buildGrammarQuestion(level, g, null, turnOf(C.grammarId(level, g)))); });
    } else if (p.kind === "listening") {
      var lpool = focus ? weakFirst(data.listening || [], function (x) { return C.listeningId(level, x); }) : C.shuffle(data.listening || []);
      lpool.slice(0, p.count).forEach(function (x) { qs.push(C.buildListeningQuestion(level, x)); });
    } else {
      var rpool = focus ? weakFirst(data.reading, function (r) { return C.readingQId(level, r, 0); }) : C.shuffle(data.reading);
      rpool.slice(0, p.count).forEach(function (r) { qs = qs.concat(C.buildReadingQuestions(level, r)); });
    }
    runSession({ title: KIND_LABEL[p.kind] + " 연습", questions: qs, back: "#/practice" });
  }
  function accuracyCard(level) {
    var st = S.stats[level] || {};
    var rows = KINDS.map(function (k) {
      var s = st[k] || { a: 0, c: 0 };
      return "<tr><td>" + KIND_LABEL[k] + "</td><td>" + s.a + "</td><td>" + (s.a ? pct(s.c, s.a) + "%" : "—") + "</td></tr>";
    }).join("");
    return '<div class="card"><table class="tbl"><thead><tr><th>유형</th><th>푼 문제</th><th>정답률</th></tr></thead><tbody>' + rows + "</tbody></table></div>";
  }

  // ---------- 문제 풀이 세션 (오늘의 학습·연습·오답 다시 풀기 공용) ----------
  function instrFor(q) {
    if (q.kind === "vocab") {
      if (q.mode === "reading") return "읽는 법으로 알맞은 것을 고르세요.";
      if (q.mode === "meaning") return "뜻으로 알맞은 것을 고르세요.";
      return "뜻에 맞는 일본어를 고르세요.";
    }
    if (q.mode === "order") return "네 조각을 이어 문장을 완성할 때, ★ 자리에 오는 것을 고르세요.";
    if (q.mode === "para") return "밑줄 친 말과 뜻이 가장 가까운 것을 고르세요.";
    if (q.kind === "grammar") return "＿＿에 들어갈 가장 알맞은 것을 고르세요.";
    if (q.kind === "ctx") return "＿＿에 들어갈 가장 알맞은 말을 고르세요.";
    // 청해는 유형마다 '무엇을 들어야 하는지'가 다르다 — 그것을 먼저 알려 주는 것이 강의의 절반이다
    if (q.kind === "listening") return (lisAudio() ? {
      task: "대화를 듣고, 이 사람이 이다음에 무엇을 하는지 고르세요. 처음 계획이 바뀌는 경우가 많아요.",
      point: "질문을 먼저 읽고, 무엇을 들어야 할지 정한 뒤 들으세요. 대화에 나온 다른 것은 함정이에요.",
      gist: "이야기를 끝까지 듣고 주제나 말하는 사람의 생각을 고르세요. 세부 숫자보다 흐름이 중요해요.",
      utter: "상황을 읽고, 이 사람이 할 말을 듣고 고르세요. 선택지는 소리로만 나와요.",
      resp: "짧은 말을 듣고 알맞은 대답을 고르세요."
    } : { // 일본어 음성이 없는 기기: 대본을 읽고 푼다
      task: "대화를 읽고, 이 사람이 이다음에 무엇을 하는지 고르세요. 처음 계획이 바뀌는 경우가 많아요.",
      point: "질문을 먼저 보고, 무엇을 찾을지 정한 뒤 대화를 읽으세요. 대화에 나온 다른 것은 함정이에요.",
      gist: "이야기를 끝까지 읽고 주제나 말하는 사람의 생각을 고르세요. 세부 숫자보다 흐름이 중요해요.",
      utter: "상황을 읽고, 이 사람이 할 말로 알맞은 것을 고르세요.",
      resp: "말을 읽고 알맞은 대답을 고르세요."
    })[q.mode] || "알맞은 것을 고르세요.";
    return "글을 읽고 질문에 답하세요.";
  }
  function underlined(s) { return ruby(s).replace("[[", '<u class="target">').replace("]]", "</u>"); }
  function promptHtml(q, answered, revealed) {
    if (q.kind === "listening") return listenPromptHtml(q, answered, revealed);
    if (q.kind === "vocab") {
      return '<div class="q-word ' + (q.promptLang === "ko" ? "ko" : "") + '" lang="' + q.promptLang + '">' + h(q.prompt) + "</div>";
    }
    if (q.mode === "para") return '<p class="q-sentence" lang="ja">' + underlined(q.prompt) + "</p>";
    if (q.mode === "order") {
      // 빈칸 네 개(하나는 ★). 답한 뒤에는 조각을 제자리에 넣어 완성된 문장으로 보여 준다
      var at = q.item ? q.item.q.split("＿＿") : q.around;
      return '<p class="q-sentence" lang="ja">' + ruby(at[0]) + q.parts.map(function (s, i) {
        var star = i === q.star;
        return '<span class="blank slot' + (star ? " star" : "") + '"' + (answered ? "" : ' aria-label="' + (star ? "별표 빈칸" : "빈칸") + '"') + ">" +
          (answered ? ruby(s) : star ? "★" : "　") + "</span>";
      }).join(" ") + ruby(at[1] || "") + "</p>";
    }
    if (isFill(q)) {
      var fill = answered ? '<span class="blank">' + ruby(q.choices[q.answer]) + "</span>" : '<span class="blank" aria-label="빈칸">　</span>';
      var parts = q.prompt.split("＿＿");
      return '<p class="q-sentence" lang="ja">' + ruby(parts[0]) + fill + ruby(parts[1] || "") + "</p>";
    }
    var r = q.passage;
    // 긴 지문은 보기가 첫 화면 아래로 내려간다 — 다시 읽으러 오르내릴 때를 위해 질문으로 가는 길을 둔다
    var jump = C.plain(r.text).length > 260 && !answered ? '<button type="button" class="link-btn jump-q" data-jump="q">질문·보기로 ↓</button>' : "";
    return jump + '<div class="passage" lang="ja"><div class="passage-title">' + ruby(r.title) + "</div>" + ruby(r.text) + "</div>" +
      '<p class="q-sentence" id="q-ask" lang="ja" style="font-size:18px;line-height:1.9">' + ruby(q.prompt) + "</p>";
  }
  function revealLine(q) {
    var r = q.reveal;
    return '<span lang="ja">' + h(r.word) + (r.word !== r.reading ? "（" + h(r.reading) + "）" : "") + "</span> · " + h(r.meaning);
  }
  // st(청해만): 0 번호만(소리로 듣는 선택지) · 1 글 · 2 글과 번역(답한 뒤). 주지 않으면 2.
  function choiceHtml(q, i, st) {
    if (q.kind === "listening") return lisChoiceHtml(q, i, st === undefined ? 2 : st);
    var lang = q.choiceLang;
    var label = lang === "ja" ? ruby(q.choices[i]) : h(q.choices[i]);
    return '<button type="button" class="choice ' + (lang === "ko" ? "ko" : "") + '" data-i="' + i + '" lang="' + lang + '"><span class="no" aria-hidden="true">' +
      (i + 1) + "</span><span>" + label + "</span></button>";
  }
  function speechFor(q) {
    if (q.kind === "vocab") return q.reveal.reading;
    if (isFill(q)) return C.kanaOf(q.full || q.prompt.replace("＿＿", q.choices[q.answer])); // full이 없는 것은 1.5 이전에 저장한 모의고사
    return ""; // 독해는 글이 길고, 청해는 아래 플레이어로 다시 듣는다
  }

  // ---------- 청해 ----------
  // 대본은 답하기 전에 숨긴다. 답한 뒤에는 줄마다 번역을 붙이고, 줄을 누르면 그 줄만 다시 들려준다
  // ('어디서 놓쳤는지'를 찾는 것이 청해 복습의 핵심). 일본어 음성이 없는 기기에서는 처음부터 대본으로 푼다.
  var lisPrefs = { slow: false }; // 천천히 듣기는 앱을 닫을 때까지 유지한다
  function lisRate(level, slow) {
    var base = level === "n5" || level === "n4" ? 0.9 : 1; // 초급은 시험 음성도 조금 느리다
    return slow ? base * 0.72 : base;
  }
  function lisShowsText(revealed) { return !!revealed || voiceState() === "none"; }
  function lisAudio() { return canSpeak && voiceState() !== "none"; } // 일본어 음성이 없으면 다른 언어 음성이 엉터리로 읽으므로 버튼을 두지 않는다
  var SPK_LABEL = { F: "여", M: "남", N: "해설" };
  // 대본 자리: 글로 푸는 경우(글로 보기·음성 없음)는 선택지 위, 소리로 들은 경우는 답한 뒤 해설 아래(lisReviewHtml).
  // 소리로 듣고 답한 순간 선택지 위에 대본을 끼워 넣으면 방금 누른 선택지가 화면 아래로 밀려난다.
  function listenPromptHtml(q, answered, revealed) {
    var L = q.lis, T = C.LISTEN_TYPES[L.t], show = lisShowsText(revealed);
    var html = '<div class="lplayer" id="lplayer">' +
      (lisAudio() ? '<button type="button" class="btn lplay" id="lplay" aria-pressed="false">▶ 듣기</button>' +
        '<button type="button" class="btn secondary small lslow" id="lslow" aria-pressed="' + lisPrefs.slow + '">🐢 천천히</button>' : "") +
      '<span class="lstat small muted" id="lstat" aria-live="polite">' +
        (voiceState() === "none" ? "이 기기에는 일본어 음성이 없어 대본으로 풉니다." : "") + "</span></div>";
    // 시험지에 인쇄되는 질문(과제·포인트 이해, 발화 표현의 상황)은 처음부터 보여 준다
    if (L.q && T.q !== "after") html += '<p class="lq" lang="ja">' + ruby(L.q) + "</p>";
    else if (!show && !answered) html += '<p class="small muted lnote">' + (L.t === "resp" ? "말과 대답은" : "질문과 선택지는") + " 소리로만 나옵니다. 끝까지 듣고 번호를 고르세요.</p>";
    if (show) html += scriptHtml(q, answered);
    else if (!answered) html += '<button type="button" class="link-btn lreveal" id="lreveal">안 들리면 글로 보기</button>';
    return html;
  }
  // 소리로 듣고 푼 문제의 복습 대본(해설 아래). 글로 푼 문제는 선택지 위 대본에 번역이 붙으므로 비운다.
  function lisReviewHtml(q, revealed) {
    if (lisShowsText(revealed)) return "";
    return scriptHtml(q, true) + (lisAudio() ? '<p class="small muted ltip">🎧 복습법: 정답이 갈린 줄을 눌러 다시 듣고, 소리 내어 따라 말해 보세요(섀도잉). 귀와 입이 같이 익어야 다음에 들립니다.</p>' : "");
  }
  function scriptHtml(q, answered) {
    var parts = C.listeningParts(q), L = q.lis, T = C.LISTEN_TYPES[L.t], rows = [];
    function idx(role, key, val) {
      for (var k = 0; k < parts.length; k++) if (parts[k].role === role && (key == null || parts[k][key] === val)) return k;
      return -1;
    }
    var tap = lisAudio();
    function row(k, sp, tag, ja, ko) {
      return "<li>" + (tap && k >= 0 ? '<button type="button" class="lline" data-p="' + k + '">' : '<div class="lline">') +
        '<span class="spk ' + sp.toLowerCase() + '">' + tag + '</span><span lang="ja">' + ruby(ja) + "</span>" +
        (tap && k >= 0 ? '<span class="lsay" aria-hidden="true">🔊</span></button>' : "</div>") +
        (answered && ko ? '<div class="lko">' + h(ko) + "</div>" : "") + "</li>";
    }
    if (L.sit) rows.push(row(idx("sit"), "N", SPK_LABEL.N, L.sit, ""));
    L.s.forEach(function (ln, i) { rows.push(row(idx("line", "li", i), ln[0], SPK_LABEL[ln[0]], ln[1], ln[2])); });
    if (L.q && T.q === "after") rows.push(row(idx("q"), "N", "질문", L.q, ""));
    // 선택지는 아래 선택지 칸에 글로 나오므로, 대본에는 답한 뒤 '그 선택지만 다시 듣기'용으로만 둔다
    if (T.spoken && answered && tap) q.choices.forEach(function (c, i) {
      var p = parts[idx("choice", "ci", i)];
      rows.push(row(idx("choice", "ci", i), p ? p.sp : "N", String(i + 1), c, q.ck[i]));
    });
    if (!rows.length) return "";
    return '<div class="lscript"><div class="lscript-head small muted">대본' + (answered && tap ? " · 줄을 누르면 그 줄만 다시 들려줍니다" : "") + "</div>" +
      '<ol class="lines">' + rows.join("") + "</ol></div>";
  }
  function lisChoiceHtml(q, i, st) {
    var no = '<span class="no" aria-hidden="true">' + (i + 1) + "</span>";
    if (st === 0) return '<button type="button" class="choice lnum" data-i="' + i + '" aria-label="' + (i + 1) + '번">' + no + "</button>";
    return '<button type="button" class="choice" data-i="' + i + '" lang="ja">' + no + "<span>" + ruby(q.choices[i]) +
      (st === 2 && q.ck ? '<span class="cko" lang="ko">' + h(q.ck[i]) + "</span>" : "") + "</span></button>";
  }
  // 답하기 전의 선택지 칸: 소리로 듣는 유형은 번호만(시험지와 같게), 글로 보기를 눌렀거나 음성이 없으면 글로
  function lisChoiceState(q, answered, revealed) {
    if (answered) return 2;
    return C.LISTEN_TYPES[q.mode].spoken && !lisShowsText(revealed) ? 0 : 1;
  }
  // 플레이어 버튼을 잇는다. opt.auto: 바로 재생, opt.onReveal: '글로 보기'·음성 없음이 확인됐을 때 다시 그리기
  function bindListening(q, opt) {
    opt = opt || {};
    var parts = C.listeningParts(q), plays = 0, playing = false, hint = "";
    var btn = document.getElementById("lplay"), slowBtn = document.getElementById("lslow"), stat = document.getElementById("lstat");
    var speaking = parts.filter(function (p) { return p.role === "line" || p.role === "choice"; }).length;
    function setStat(t) { if (stat) stat.textContent = t; }
    function label() {
      if (!btn) return;
      btn.textContent = playing ? "■ 멈춤" : plays ? "↺ 다시 듣기" : "▶ 듣기";
      btn.setAttribute("aria-pressed", playing);
    }
    function mark(k) {
      $view.querySelectorAll(".lline.speaking").forEach(function (el) { el.classList.remove("speaking"); });
      var el = k >= 0 ? $view.querySelector('.lline[data-p="' + k + '"]') : null;
      if (el) el.classList.add("speaking");
    }
    function run(list, offset, whole) {
      if (!lisAudio()) return;
      playing = true;
      if (whole) plays++;
      label();
      var said = 0;
      speakParts(list, lisRate(q.level, lisPrefs.slow), {
        line: function (k, p) {
          mark(offset + k);
          if (whole && (p.role === "line" || p.role === "choice")) said++;
          setStat(hint || (whole ? "듣는 중… " + (speaking ? said + " / " + speaking : "") : "이 줄을 다시 듣는 중…"));
        },
        end: function () { playing = false; label(); mark(-1); setStat(hint || (plays ? "들은 횟수 " + plays + "회" + (lisPrefs.slow ? " · 천천히" : "") : "")); },
        fail: function (why) {
          playing = false; label(); mark(-1);
          setStat(why === "not-allowed" ? "▶ 듣기를 눌러 주세요." : "소리를 낼 수 없어요. 음량·무음 모드를 확인하거나 '글로 보기'를 쓰세요.");
        },
        silent: function () { hint = "소리가 들리지 않으면 음량·무음 모드를 확인하거나 '글로 보기'를 쓰세요."; setStat(hint); }
      });
    }
    if (btn) btn.addEventListener("click", function () {
      if (playing) { stopSpeech(); playing = false; label(); mark(-1); setStat("멈췄어요. 다시 누르면 처음부터 들려줍니다."); return; }
      run(parts, 0, true);
    });
    if (slowBtn) slowBtn.addEventListener("click", function () {
      lisPrefs.slow = !lisPrefs.slow;
      slowBtn.setAttribute("aria-pressed", lisPrefs.slow);
      if (playing) run(parts, 0, true); // 듣는 중에 바꾸면 그 속도로 처음부터
      else setStat(lisPrefs.slow ? "천천히 들려줍니다." : "보통 속도로 들려줍니다.");
    });
    $view.querySelectorAll("button.lline").forEach(function (b) {
      b.addEventListener("click", function () { var k = +b.dataset.p; if (parts[k]) run([parts[k]], k, false); });
    });
    var rv = document.getElementById("lreveal");
    if (rv && opt.onReveal) rv.addEventListener("click", function () { stopSpeech(); opt.onReveal(); });
    // 음성 목록이 늦게 와서 일본어 음성이 없다고 확인되면 대본으로 바꾼다
    onVoices = function () { if (voiceState() === "none" && document.getElementById("lreveal") && opt.onReveal) { stopSpeech(); opt.onReveal(); } };
    if (opt.auto && lisAudio()) run(parts, 0, true);
    else label();
  }
  // ---------- 학습자 관점의 피드백 ----------
  // 틀렸을 때 '정답'만 보여 주면 같은 혼동을 또 한다. 내가 고른 것이 무엇이었는지 대비시켜 보여 준다.
  // 틀렸을 때는 '정답이 무엇인지'보다 '내가 고른 것이 무엇이고 왜 아닌지'가 먼저 풀려야 같은 실수를 안 한다.
  // 말해 줄 내용이 없으면 상자를 만들지 않는다 — '아래 해설을 보세요'는 설명이 아니다.
  function pickedContrast(q, picked) {
    if (!(picked >= 0) || picked === q.answer) return "";
    var data = levelData[q.level];
    if (!data) return "";
    var choice = q.choices[picked], word = C.plain(choice), body = "";
    if (q.kind === "vocab") {
      var field = q.mode === "reading" ? 1 : q.mode === "meaning" ? 2 : 0;
      var diff = q.mode === "reading" ? C.readingDiff(q.choices[q.answer], choice) : null;
      var hit = data.vocab.filter(function (v) { return v[field] === choice && v !== q.item; })[0];
      if (hit) body = wordLine(hit);
      if (diff) body += (hit ? "<br>" : "") + '<span lang="ja">' + h(diff.pre) + (diff.b ? "<s>" + h(diff.b) + "</s>" : "") + (diff.a ? "<b>" + h(diff.a) + "</b>" : "") + h(diff.post) + "</span> · " + h(diff.why) + ".";
      if (!body) body = '<span lang="ja">' + h(choice) + "</span>";
    } else if (q.kind === "ctx") {
      var g = data.vocab.filter(function (v) { return v[0] === word; })[0];
      if (g) body = wordLine(g);
    }
    return body ? contrastBox(body) : "";
  }
  function contrastBox(body) { return '<div class="contrast"><span class="tag">내가 고른 답</span>' + body + "</div>"; }
  function wordLine(v) { return '<span lang="ja">' + h(v[0]) + (v[0] !== v[1] ? "（" + h(v[1]) + "）" : "") + "</span> = " + h(v[2]); }
  // 문법·문맥 해설: 왜 정답인가 → 내가 고른 답은 왜 아닌가 → 다른 보기
  function fillExplain(q, picked) {
    // 배열 문제의 해설은 조각을 잇는 순서대로 쓰여 있다 — 나누지 않고 완성된 순서와 함께 보여 준다
    if (q.mode === "order") return '<p class="ex order-line" lang="ja">' + q.parts.map(function (s, i) { return i === q.star ? "<b>★ " + ruby(s) + "</b>" : ruby(s); }).join(" → ") + "</p>" +
      '<p class="ex"><span class="tag">순서를 정하는 단서</span>' + h(q.ex) + "</p>";
    var x = C.splitExplanation(q.ex, q.choices, q.answer, picked);
    var mine = x.mine ? contrastBox(h(x.mine).split(h(x.hit)).join("<b>" + h(x.hit) + "</b>")) : pickedContrast(q, picked);
    return '<p class="ex"><span class="tag">왜 정답일까요</span>' + h(x.why) + "</p>" + mine +
      (x.rest ? '<p class="ex rest"><span class="tag">다른 보기</span>' + h(x.rest) + "</p>" : "");
  }
  function matesHtml(q) {
    var data = levelData[q.level], list = data ? C.kanjiMates(data.vocab, q.item[0], 2) : [];
    return list.length ? '<div class="mates"><span class="tag">같은 한자</span>' + list.map(wordLine).join(" · ") + "</div>" : "";
  }
  // 단어를 문장 속에서 한 번 더 보면 기억에 남는다: 그 단어가 정답인 문맥 문제의 문장을 예문으로 쓴다.
  function exampleFor(q) {
    var data = levelData[q.level];
    if (q.kind !== "vocab" || !data || !data.ctx) return "";
    var w = q.item[0];
    var c = data.ctx.filter(function (x) { return !x.t && C.plain(x.p) === w; })[0];
    if (!c) return "";
    return '<div class="example"><span class="tag">예문</span><span lang="ja">' + ruby(c.q.replace("＿＿", "<<" + c.c[c.a] + ">>")).replace("&lt;&lt;", "<b>").replace("&gt;&gt;", "</b>") +
      '</span><div class="small muted">' + h(c.ko) + "</div></div>";
  }
  // 다음에 언제 다시 나오는지 알려 주면, 틀려도 '다시 기회가 있다'는 것을 알고 반복을 믿게 된다.
  function nextReviewLine(q, correct) {
    if (!(q.kind === "vocab" || isFill(q))) return "";
    var c = S.cards[q.id];
    if (!c) return "";
    var n = C.daysBetween(today(), c.d), when = n <= 0 ? "오늘 다시" : n === 1 ? "내일" : n + "일 뒤";
    var why = !correct ? "틀린 항목은 금방 다시 봐야 기억에 남아요." : n >= 21 ? "이제 오래 기억하는 단계예요." : n >= 7 ? "기억이 자리 잡고 있어요." : "맞힐수록 간격이 늘어납니다.";
    if (q.retry && correct) { when = "내일"; why = "방금 다시 맞혔지만, 내일 한 번 더 확인해야 진짜 내 것이 돼요."; }
    return '<div class="next-review">🗓 다음 복습: <b>' + when + "</b> · " + why + "</div>";
  }
  function feedbackHtml(q, correct, picked, inSession) {
    reportTarget = { q: q, picked: picked }; // 화면에 떠 있는 해설 카드는 늘 하나다
    var body = "";
    if (q.kind === "vocab") {
      body = '<div class="answer-line">' + revealLine(q) + "</div>" + pickedContrast(q, picked) + exampleFor(q) + matesHtml(q);
    } else if (isFill(q)) {
      body = '<div class="small"><span class="pill primary" lang="ja">' + ruby(q.point) + "</span></div>" +
        '<div class="ko-line">' + h(q.ko) + "</div>" + fillExplain(q, picked);
    } else if (q.kind === "listening") {
      body = (q.ko ? '<div class="ko-line">' + h(q.ko) + "</div>" : "") + '<p class="ex">' + h(q.ex) + "</p>";
    } else {
      body = (q.ko ? '<div class="ko-line">질문: ' + h(q.ko) + "</div>" : "") + '<p class="ex">' + h(q.ex) + "</p>" +
        '<details class="small" style="margin-top:8px"><summary>본문 번역 보기</summary><p>' + h(q.passage.ko) + "</p></details>";
    }
    var say = canSpeak && speechFor(q) ? ' <button type="button" class="say-btn" id="say">🔊 발음</button>' : "";
    return '<div class="feedback ' + (correct ? "ok" : "bad") + '" id="feedback" tabindex="-1"><h3>' +
      (correct ? "정답이에요! 🎉" : "아쉬워요 · 정답은 " + (q.answer + 1) + "번") + say + "</h3>" + body +
      (inSession ? nextReviewLine(q, correct) : "") +
      '<div class="report-line"><button type="button" class="link-btn" data-report>🚩 문제 신고</button></div></div>';
  }

  // ---------- 문항 신고 ----------
  // 이상한 문항을 본 그 자리에서 적게 한다. 신고는 먼저 기기에 쌓고, 로그인 상태면 PC 서버로 보낸 뒤 지운다.
  // 학습 기록(S)과 따로 둔다 — 초기화·백업 불러오기가 아직 보내지 못한 신고를 지우면 안 된다.
  var REPORT_KEY = "jlptpwa:reports", REPORT_MAX = 200, REPORT_TEXT = 500;
  var REPORT_TYPES = [["answer", "정답이 이상해요"], ["explain", "번역·해설이 이상해요"], ["typo", "오타·읽기가 틀렸어요"], ["audio", "소리가 이상해요"], ["etc", "기타"]];
  var reportTarget = null, reportSending = false;
  function loadReports() {
    try {
      var list = JSON.parse(localStorage.getItem(REPORT_KEY));
      return Array.isArray(list) ? list.filter(function (r) { return isObj(r) && typeof r.rid === "string"; }) : [];
    } catch (e) { return []; }
  }
  function storeReports(list) {
    try { localStorage.setItem(REPORT_KEY, JSON.stringify(list)); return true; }
    catch (e) { return false; }
  }
  // 문항이 나중에 고쳐져도 무엇을 보고 신고했는지 알 수 있게 그때의 글을 함께 남긴다
  function makeReport(t, type, text) {
    var q = t.q, prompt = q.kind === "listening" ? q.lis.q || (q.lis.s[0] ? q.lis.s[0][1] : "") : q.prompt;
    var cut = function (s) { return C.plain(String(s || "")).slice(0, 300); };
    return {
      rid: Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10), at: new Date().toISOString(), ver: APP_VERSION,
      qid: q.id, level: q.level, kind: q.kind, mode: q.mode || "", prompt: cut(prompt),
      answer: cut(q.choices[q.answer]), picked: t.picked >= 0 ? cut(q.choices[t.picked]) : "", type: type, text: text
    };
  }
  function openReportSheet(t) {
    openSheet('<h2 id="sheet-title">문제 신고</h2><form id="report-form">' +
      '<fieldset class="report-types"><legend class="small muted">무엇이 이상한가요?</legend>' + REPORT_TYPES.filter(function (o) { return o[0] !== "audio" || canSpeak; }).map(function (o, i) {
        return '<label><input type="radio" name="type" value="' + o[0] + '"' + (i ? "" : " checked") + "><span>" + o[1] + "</span></label>";
      }).join("") + "</fieldset>" +
      '<label class="small muted" for="report-text">어떤 점이 이상했는지 적어 주세요</label>' +
      '<textarea id="report-text" name="text" rows="4" maxlength="' + REPORT_TEXT + '" required placeholder="예: 2번도 답이 될 수 있을 것 같아요"></textarea>' +
      '<p class="small muted">문제 내용과 내가 고른 답은 자동으로 함께 저장됩니다. 개인정보는 적지 마세요.</p>' +
      '<div class="row"><button class="btn">신고하기</button> <button class="btn secondary" type="button" id="report-cancel">취소</button></div></form>', function (el) {
      el.querySelector("#report-cancel").addEventListener("click", closeSheet);
      el.querySelector("#report-form").addEventListener("submit", function (e) {
        e.preventDefault();
        var f = e.currentTarget, text = f.elements.text.value.trim();
        if (!text) { f.elements.text.value = ""; f.reportValidity(); return; }
        var list = loadReports();
        if (list.length >= REPORT_MAX) { toast("보관한 신고가 " + REPORT_MAX + "건입니다. 설정에서 내보낸 뒤 비워 주세요."); closeSheet(); return; }
        list.push(makeReport(t, f.elements.type.value, text));
        if (!storeReports(list)) { toast("저장 공간이 부족해 신고를 저장하지 못했습니다."); return; } // 적은 글은 화면에 남긴다
        closeSheet();
        toast("신고를 저장했습니다. 고맙습니다!");
        sendReports();
      });
    });
  }
  async function sendReports() {
    var list = loadReports().slice(0, 50);
    if (reportSending || !list.length) return;
    reportSending = true;
    var saved = [];
    try { saved = await syncAccount.sendReports(list); }
    catch (e) { /* 서버가 없거나 오프라인 — 기기에 남겨 두고 다음에 보낸다 */ }
    reportSending = false;
    if (!saved.length) return;
    // 보내는 사이에 새로 적은 신고를 잃지 않게 다시 읽어서 보낸 것만 뺀다
    if (!storeReports(loadReports().filter(function (r) { return saved.indexOf(r.rid) < 0; }))) return;
    drawReportBox();
    if (loadReports().length) sendReports();
  }
  function drawReportBox() {
    var box = document.getElementById("report-box"), n = loadReports().length;
    if (!box) return;
    box.hidden = !n;
    box.innerHTML = n ? '<div class="set-row"><div><div class="lbl">문항 신고 <span id="report-count">' + n + '</span>건</div><div class="desc">아직 보내지 않은 신고입니다. 로그인하면 자동으로 보내고, 파일로 내보내 전달할 수도 있습니다</div></div>' +
      '<div class="report-btns"><button class="btn small secondary" id="report-exp">내보내기</button><button class="btn small ghost" id="report-clear">비우기</button></div></div>' : "";
    if (!n) return;
    document.getElementById("report-exp").addEventListener("click", function () {
      downloadJson({ app: "nihongo-step", reports: loadReports() }, "nihongo-step-reports-" + today() + ".json");
    });
    document.getElementById("report-clear").addEventListener("click", function () {
      if (!confirm("보내지 않은 신고 " + loadReports().length + "건을 지울까요? 내보내지 않았다면 되돌릴 수 없습니다.")) return;
      if (storeReports([])) drawReportBox();
    });
  }
  document.addEventListener("click", function (e) {
    if (reportTarget && e.target.closest && e.target.closest("[data-report]")) openReportSheet(reportTarget);
  });
  window.addEventListener("online", sendReports);

  function runSession(opt) {
    var qs = opt.questions.slice();
    if (!qs.length) { toast("풀 문제가 없습니다."); go(opt.back); return; }
    var total = qs.length, idx = 0, answered = false, results = [], requeued = {}, shownAt = 0;
    var startedAt = Date.now();
    setSession(true);
    leaveGuard = function (r) {
      if (idx >= qs.length) return true;
      return confirm("학습을 그만둘까요? 지금까지 푼 문제는 기록됩니다.");
    };
    var revealed = false; // 청해: 이 문제에서 '글로 보기'를 눌렀는지
    function drawChoices(q) {
      var box = document.getElementById("choices");
      var st = q.kind === "listening" ? lisChoiceState(q, answered, revealed) : 2;
      box.className = "choices" + (st === 0 ? " nums n" + q.choices.length : "");
      box.innerHTML = q.choices.map(function (_, i) { return choiceHtml(q, i, st); }).join("");
      box.querySelectorAll(".choice").forEach(function (b) {
        b.addEventListener("click", function () { pick(+b.dataset.i); });
      });
    }
    function drawListening(q, auto) {
      document.getElementById("prompt").innerHTML = promptHtml(q, answered, revealed);
      bindListening(q, { auto: auto, onReveal: function () { revealed = true; drawListening(q, false); if (!answered) drawChoices(q); } });
    }
    function draw() {
      var q = qs[idx];
      answered = false;
      revealed = false;
      stopSpeech();
      shownAt = Date.now();
      var done = Math.min(idx, total);
      $view.innerHTML =
        '<div class="session-bar"><button class="close-btn" id="quit" aria-label="그만두기">✕</button>' +
        '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + done + '"><i style="width:' + (done * 100 / total) + '%"></i></div>' +
        '<span class="count">' + Math.min(idx + 1, qs.length) + " / " + qs.length + "</span></div>" +
        '<div class="q-card"><div class="q-meta"><span class="pill primary">' + C.LEVEL_LABEL[q.level] + "</span>" +
          '<span class="pill">' + KIND_LABEL[q.kind] + (q.kind === "vocab" || q.mode === "para" || q.mode === "order" ? " · " + MODE_LABEL[q.mode] : q.kind === "listening" ? " · " + LTYPE_LABEL[q.mode] : "") + "</span>" +
          (q.retry ? '<span class="pill accent">다시</span>' : "") + "</div>" +
          '<p class="q-instr">' + instrFor(q) + "</p>" + '<div id="prompt">' + (q.kind === "listening" ? "" : promptHtml(q, false)) + "</div>" +
          '<div class="choices" id="choices"></div>' +
        "</div>" +
        '<div id="fb"></div><div class="next-bar" id="next-bar" hidden><button class="btn block" id="next">다음 →</button>' +
        '<div class="kbd-hint">키보드: 1~4 선택 · Enter 다음</div></div>';
      document.getElementById("quit").addEventListener("click", function () { go(opt.back); });
      drawChoices(q);
      // 청해는 화면이 뜨면 바로 들려준다(다음 버튼을 누른 그 동작으로 재생이 허락된다)
      if (q.kind === "listening") drawListening(q, true);
      document.getElementById("next").addEventListener("click", next);
      var first = $view.querySelector(q.kind === "listening" ? "#lplay, .choice" : ".choice");
      if (first && matchMedia("(hover: hover)").matches) first.focus({ preventScroll: true });
    }
    function pick(i) {
      if (answered) return;
      answered = true;
      var q = qs[idx], correct = i === q.answer;
      if (q.kind === "listening") { stopSpeech(); drawChoices(q); } // 번호만 보이던 선택지를 글과 번역으로 바꾼다
      recordAnswer(q, correct, { noSrs: q.retry, retry: q.retry, ms: Date.now() - shownAt });
      if (!q.retry) results.push({ q: q, correct: correct, picked: i });
      $view.querySelectorAll(".choice").forEach(function (b) {
        var k = +b.dataset.i;
        b.disabled = true;
        if (k === q.answer) b.classList.add("correct");
        else if (k === i) b.classList.add("wrong");
        else b.classList.add("dim");
      });
      document.getElementById("fb").innerHTML = feedbackHtml(q, correct, i, true) + (q.kind === "listening" ? lisReviewHtml(q, revealed) : "");
      if (q.kind === "listening") drawListening(q, false); // 해설 아래 대본의 줄 버튼까지 함께 잇는다
      else document.getElementById("prompt").innerHTML = promptHtml(q, true);
      var sayBtn = document.getElementById("say");
      if (sayBtn) sayBtn.addEventListener("click", function () { speak(speechFor(q)); });
      if (S.settings.tts) speak(speechFor(q));
      // 틀린 단어·문법은 세션 끝에 한 번 더 (오늘의 학습)
      if (!correct && opt.requeueWrong && q.kind !== "reading" && q.kind !== "listening" && !requeued[q.id]) {
        requeued[q.id] = 1;
        var again = askAgain(q);
        again.retry = true;
        qs.push(again);
      }
      var bar = document.getElementById("next-bar");
      bar.hidden = false;
      var nb = document.getElementById("next");
      nb.textContent = idx + 1 >= qs.length ? "결과 보기" : "다음 →";
      // 해설 첫머리가 화면 가운데쯤 오게 올린다. 지문이 길면 답한 뒤에도 해설이 있는 줄 모르고 넘어갔다
      requestAnimationFrame(function () {
        var over = document.getElementById("feedback").getBoundingClientRect().top - window.innerHeight * 0.5;
        if (over > 0) window.scrollBy({ top: over, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      });
    }
    // 문법·문맥은 같은 항목의 다른 문장으로 다시 낸다 — 방금 본 답을 외워서 맞히지 않게
    function askAgain(q) { return isFill(q) && q.item ? C.nextVariant(q) : reshuffled(q); }
    function reshuffled(q) {
      // 같은 문제를 그대로 다시 내면 위치로 외운다 — 선택지 순서를 다시 섞는다
      var order = C.shuffle(q.choices.map(function (_, i) { return i; }));
      var copy = {};
      Object.keys(q).forEach(function (k) { copy[k] = q[k]; });
      copy.choices = order.map(function (i) { return q.choices[i]; });
      if (q.ck) copy.ck = order.map(function (i) { return q.ck[i]; }); // 청해 선택지 번역도 같은 순서로
      copy.answer = order.indexOf(q.answer);
      return copy;
    }
    function next() {
      if (!answered) return;
      idx++;
      if (idx >= qs.length) return finish();
      draw();
      window.scrollTo(0, 0);
    }
    function finish() {
      leaveGuard = null;
      stopSpeech();
      setSession(false);
      requestPersist();
      var correct = results.filter(function (r) { return r.correct; }).length;
      var secs = Math.round((Date.now() - startedAt) / 1000);
      var wrongs = results.filter(function (r) { return !r.correct; });
      var p = pct(correct, results.length);
      $view.innerHTML = '<h1 class="page-title">' + h(opt.title) + " 결과</h1>" +
        '<div class="card result-score"><div class="big">' + p + '<span style="font-size:24px">%</span></div>' +
        '<div class="muted">' + results.length + "문제 중 " + correct + "개 정답 · " + Math.floor(secs / 60) + "분 " + (secs % 60) + "초</div>" +
        '<p style="margin:12px 0 0;font-weight:700">' + (p >= 90 ? "완벽에 가까워요! 🌸" : p >= 70 ? "좋아요, 이 흐름을 유지해요." : "틀린 문제는 오답 노트와 복습에서 다시 나와요.") + "</p></div>" +
        (wrongs.length ? '<p class="section-title">틀린 문제 ' + wrongs.length + "개</p>" + '<div class="wrong-list">' + wrongs.map(function (r) { return wrongRowHtml(r.q, r.picked); }).join("") + "</div>" : "") +
        '<div class="stack" style="margin-top:16px">' +
          (wrongs.length ? '<button class="btn block" id="retry-wrong">틀린 문제만 다시 풀기</button>' : "") +
          '<a class="btn block secondary" href="' + opt.back + '">돌아가기</a></div>';
      var rw = document.getElementById("retry-wrong");
      if (rw) rw.addEventListener("click", function () {
        var again = wrongs.map(function (r) { var c = askAgain(r.q); c.retry = false; return c; });
        runSession({ title: "틀린 문제 다시 풀기", questions: again, back: opt.back });
      });
    }
    draw();
    keyHandler = function (e) {
      if (sheet.open || e.repeat || e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (!answered && /^[1-4]$/.test(e.key)) {
        var n = +e.key - 1;
        if (n < qs[idx].choices.length) { e.preventDefault(); pick(n); }
      } else if (answered && (e.key === "Enter" || e.key === " ")) {
        var ae = document.activeElement;
        // 발음·그만두기·해설 펼치기에 포커스가 있으면 그 버튼이 눌려야 한다
        if (ae && /BUTTON|A|SUMMARY/.test(ae.tagName) && ae.id !== "next" && !ae.classList.contains("choice")) return;
        e.preventDefault(); next();
      }
    };
  }
  var keyHandler = null;
  document.addEventListener("keydown", function (e) {
    if (keyHandler && document.body.classList.contains("in-session")) keyHandler(e);
  });

  function wrongRowHtml(q, picked) {
    var head, ans;
    if (q.kind === "vocab") {
      head = '<span lang="ja">' + h(q.reveal.word) + "</span>";
      ans = '<span lang="ja">' + h(q.reveal.reading) + "</span> · " + h(q.reveal.meaning);
    } else if (q.mode === "para") {
      head = '<span lang="ja">' + underlined(q.prompt) + "</span>";
      ans = '<span lang="ja">≒ ' + ruby(q.choices[q.answer]) + "</span> · " + h(q.ko);
    } else if (q.mode === "order") {
      head = '<span lang="ja">' + ruby(q.full) + "</span>";
      ans = '<span lang="ja">★ ' + ruby(q.choices[q.answer]) + "</span> · " + h(q.ko);
    } else if (isFill(q)) {
      head = '<span lang="ja">' + ruby(q.prompt.replace("＿＿", "【" + q.choices[q.answer] + "】")) + "</span>";
      ans = h(q.ko);
    } else if (q.kind === "listening") {
      // 즉시 응답은 질문이 없으니 들려준 한마디를, 나머지는 질문을 머리로
      var L = q.lis;
      head = '<span class="pill" style="margin-right:6px">' + LTYPE_LABEL[q.mode] + '</span><span lang="ja">' + ruby(L.q || (L.s[0] ? L.s[0][1] : "")) + "</span>";
      ans = "정답: " + '<span lang="ja">' + ruby(q.choices[q.answer]) + "</span> · " + h(q.ck ? q.ck[q.answer] : "");
    } else {
      head = '<span lang="ja">' + ruby(q.prompt) + "</span>";
      ans = "정답: " + '<span lang="ja">' + ruby(q.choices[q.answer]) + "</span>";
    }
    var ex = q.ex ? '<details><summary>' + (q.kind === "listening" ? "해설·대본" : "해설") + '</summary><p>' + h(q.ex) + "</p>" +
      (q.kind === "listening" ? '<ol class="lines small">' + q.lis.s.map(function (ln) {
        return '<li><span class="spk ' + ln[0].toLowerCase() + '">' + SPK_LABEL[ln[0]] + '</span><span lang="ja">' + ruby(ln[1]) + '</span><div class="lko">' + h(ln[2]) + "</div></li>";
      }).join("") + "</ol>" + listenChoiceList(q) : "") + "</details>" : "";
    // 결과 화면에서는 내가 고른 답을 정답 옆에 둔다 — '무엇과 헷갈렸는지'가 다음에 같은 실수를 막는다
    var mine = picked >= 0 && picked !== q.answer ? '<div class="mine">내 답: <span lang="' + q.choiceLang + '">' +
      (q.choiceLang === "ja" ? ruby(q.choices[picked]) : h(q.choices[picked])) + "</span>" + (q.ck ? " · " + h(q.ck[picked]) : "") + "</div>" : "";
    return '<div class="wrong-row"><div class="top"><div class="q">' + head + '</div><span class="pill">' + KIND_LABEL[q.kind] + "</span></div>" +
      '<div class="a">' + ans + "</div>" + mine + ex + "</div>";
  }

  // 발화 표현·즉시 응답·개요 이해는 선택지를 소리로만 들었다. 복습할 때는 무엇과 무엇 사이에서 골랐는지 글로 다시 본다.
  function listenChoiceList(q) {
    if (!q.ck || !C.LISTEN_TYPES[q.mode].spoken) return "";
    return '<ol class="lines small">' + q.choices.map(function (c, i) {
      return '<li><span class="spk">' + (i + 1) + (i === q.answer ? " ✓" : "") + '</span><span lang="ja">' + ruby(c) + '</span><div class="lko">' + h(q.ck[i]) + "</div></li>";
    }).join("") + "</ol>";
  }

  // ---------- 단어장 ----------
  // 문제로만 만나면 미리 훑어볼 곳이 없다. 급수의 단어·문법을 찾아보고(누르면 발음), 걸러 낸 것만 바로 풀게 한다.
  var listPrefs = { kind: "vocab", q: "", st: "all" };
  var LIST_PAGE = 60, LIST_DRILL = 20;
  var STAGE_LABEL = { "new": "안 봄", learning: "학습 중", mastered: "숙달" };
  routes.list = function () {
    var level = S.level, p = listPrefs;
    $view.innerHTML = '<div class="empty">불러오는 중…</div>';
    loadLevel(level).then(stillHere(function (data) {
      $view.innerHTML = '<h1 class="page-title">단어장 · ' + C.LEVEL_LABEL[level] + "</h1>" +
        '<div class="card stack">' +
          '<div class="seg" id="lk">' + seg("vocab", "단어 " + data.vocab.length, p.kind) + seg("grammar", "문법 " + data.grammar.length, p.kind) + "</div>" +
          '<input type="search" class="search" id="lq" placeholder="일본어 · 읽기 · 뜻으로 찾기" aria-label="단어장 검색" autocomplete="off" value="' + h(p.q) + '">' +
          '<div class="seg" id="ls">' + seg("all", "전체", p.st) + seg("new", "안 봄", p.st) + seg("learning", "학습 중", p.st) + seg("mastered", "숙달", p.st) + seg("wrong", "오답", p.st) + "</div>" +
        "</div>" +
        '<div class="row between" style="margin:14px 2px 8px;gap:8px"><span class="small muted" id="lcount" aria-live="polite"></span>' +
          '<button class="btn small" id="lgo">이 목록 풀기</button></div>' +
        '<div class="word-list" id="llist"></div>' +
        '<button class="btn block secondary" id="lmore" style="margin-top:12px" hidden>더 보기</button>';
      var shown = LIST_PAGE, items = [];
      function idOf(x) { return p.kind === "vocab" ? C.vocabId(level, x) : C.grammarId(level, x); }
      function hay(x) {
        return (p.kind === "vocab" ? x[0] + " " + x[1] + " " + x[2]
          : C.plain(x.p) + " " + C.kanaOf(x.p) + " " + C.plain(C.fullSentence(level, x)) + " " + x.ko).toLowerCase();
      }
      function stDot(id) {
        var st = C.cardStage(S.cards[id]), w = !!S.wrong[id];
        // 모의고사에서만 틀린 항목은 복습 카드가 없다 — '안 봄 · 오답'은 모순이라 '오답'만 적는다
        var label = w ? (st === "new" ? "오답" : STAGE_LABEL[st] + " · 오답") : STAGE_LABEL[st];
        return '<span class="wr-st st-' + st + (w ? " st-wrong" : "") + '" aria-hidden="true"></span><span class="vh">' + label + "</span>";
      }
      function vocabRow(v) {
        var tag = canSpeak ? "button" : "div";
        return "<" + tag + (canSpeak ? ' type="button"' : "") + ' class="word-row" data-say="' + h(v[1]) + '">' +
          '<span class="wr-main"><span class="wr-word" lang="ja">' + h(v[0]) + "</span>" + (v[0] !== v[1] ? '<span class="wr-read" lang="ja">' + h(v[1]) + "</span>" : "") + "</span>" +
          '<span class="wr-mean">' + h(v[2]) + "</span>" + stDot(C.vocabId(level, v)) + "</" + tag + ">";
      }
      function grammarRow(g) {
        var filled = ruby(C.fullSentence(level, g, "<<", ">>")).replace("&lt;&lt;", "<b>").replace("&gt;&gt;", "</b>");
        return '<details class="gram-row"><summary><span class="wr-word" lang="ja">' + ruby(g.p) + "</span>" + stDot(C.grammarId(level, g)) + "</summary>" +
          '<p class="gr-ex" lang="ja">' + filled + '</p><p class="small muted">' + h(g.ko) + '</p><p class="small">' + h(g.ex) + "</p></details>";
      }
      function filter() {
        var q = p.q.trim().toLowerCase(), src = p.kind === "vocab" ? data.vocab : data.grammar;
        items = src.filter(function (x) {
          if (q && hay(x).indexOf(q) < 0) return false;
          if (p.st === "all") return true;
          var id = idOf(x);
          return p.st === "wrong" ? !!S.wrong[id] : C.cardStage(S.cards[id]) === p.st;
        });
        shown = LIST_PAGE;
        draw();
      }
      function draw() {
        var list = document.getElementById("llist");
        list.innerHTML = items.length ? items.slice(0, shown).map(p.kind === "vocab" ? vocabRow : grammarRow).join("")
          : '<div class="empty"><p>' + (p.q ? "찾는 항목이 없어요." : "이 조건에 맞는 항목이 없어요.") + "</p></div>";
        document.getElementById("lcount").textContent = items.length + "개" + (canSpeak && p.kind === "vocab" && items.length ? " · 누르면 발음" : "");
        document.getElementById("lmore").hidden = items.length <= shown;
        var go = document.getElementById("lgo");
        go.disabled = !items.length;
        go.textContent = "이 목록 " + Math.min(LIST_DRILL, items.length) + "문제 풀기";
      }
      bindSeg("lk", function (v) { p.kind = v; filter(); });
      bindSeg("ls", function (v) { p.st = v; filter(); });
      document.getElementById("lq").addEventListener("input", function (e) { p.q = e.target.value; filter(); });
      document.getElementById("lmore").addEventListener("click", function () { shown += LIST_PAGE; draw(); });
      document.getElementById("llist").addEventListener("click", function (e) {
        var r = e.target.closest && e.target.closest(".word-row[data-say]");
        if (r && canSpeak) speak(r.dataset.say);
      });
      document.getElementById("lgo").addEventListener("click", function () {
        var pick = C.shuffle(items).slice(0, LIST_DRILL);
        var qs = pick.map(function (x) {
          if (p.kind !== "vocab") return C.buildGrammarQuestion(level, x, null, turnOf(C.grammarId(level, x)));
          return C.buildVocabQuestion(level, x, data.vocab, C.pickVocabMode(x, S.cards[C.vocabId(level, x)]));
        });
        runSession({ title: "단어장 연습", questions: qs, requeueWrong: true, back: "#/list" });
      });
      filter();
    })).catch(stillHere(loadError));
  };

  // ---------- 오답 노트 ----------
  var wrongFilter = "all", WRONG_PAGE = 50;
  function wrongNoteRow(x) {
    return wrongRowHtml(x.q).replace('<div class="a">', '<div class="a"><span class="pill bad" style="margin-right:6px">' + x.n + "회</span>");
  }
  routes.wrong = function () {
    var level = S.level;
    $view.innerHTML = '<div class="empty">불러오는 중…</div>';
    loadLevel(level).then(stillHere(function (data) {
      var items = rebuildWrong(level, data);
      var shown = items.filter(function (x) { return wrongFilter === "all" || x.q.kind === wrongFilter; });
      $view.innerHTML = '<h1 class="page-title">오답 노트 · ' + C.LEVEL_LABEL[level] + "</h1>" +
        '<div class="seg" id="wf">' + seg("all", "전체 " + items.length, wrongFilter) +
          KINDS.map(function (k) {
            return seg(k, KIND_LABEL[k] + " " + items.filter(function (x) { return x.q.kind === k; }).length, wrongFilter);
          }).join("") + "</div>" +
        (shown.length
          ? '<button class="btn block" id="wrong-go" style="margin:14px 0">이 목록 다시 풀기 (' + Math.min(shown.length, 30) + "문제)</button>" +
            '<p class="small muted" style="margin:-4px 2px 12px">다시 풀어서 맞히면 노트에서 빠집니다. 많이 틀린 순서입니다.</p>' +
            '<div class="wrong-list" id="wrong-list">' + shown.slice(0, WRONG_PAGE).map(wrongNoteRow).join("") + "</div>" +
            (shown.length > WRONG_PAGE ? '<button class="btn block secondary" id="wrong-more" style="margin-top:12px">더 보기 (' + (shown.length - WRONG_PAGE) + "개 남음)</button>" : "") +
            '<div style="text-align:center;margin-top:14px"><button class="link-btn" id="wrong-clear">이 목록 비우기</button></div>'
          : '<div class="empty"><div class="big">🌱</div><p>' + (items.length ? "이 유형의 오답이 없어요." : "아직 오답이 없어요.<br>틀린 문제는 여기에 자동으로 모입니다.") + "</p></div>");
      bindSeg("wf", function (v) { wrongFilter = v; routes.wrong(); });
      // 오답이 수백 개 쌓이면 한 번에 다 그리는 데 0.3초가 넘는다 — 50개씩 붙인다 (GPT 리뷰 #15)
      var drawn = WRONG_PAGE, more = document.getElementById("wrong-more");
      if (more) more.addEventListener("click", function () {
        document.getElementById("wrong-list").insertAdjacentHTML("beforeend", shown.slice(drawn, drawn + WRONG_PAGE).map(wrongNoteRow).join(""));
        drawn += WRONG_PAGE;
        if (drawn >= shown.length) more.remove(); else more.textContent = "더 보기 (" + (shown.length - drawn) + "개 남음)";
      });
      var goBtn = document.getElementById("wrong-go");
      if (goBtn) goBtn.addEventListener("click", function () {
        if (shown.some(function (x) { return x.q.kind === "listening"; })) primeSpeech();
        runSession({ title: "오답 다시 풀기", questions: shown.slice(0, 30).map(function (x) { return x.q; }), back: "#/wrong" });
      });
      var clr = document.getElementById("wrong-clear");
      if (clr) clr.addEventListener("click", function () {
        if (!confirm("표시된 오답 " + shown.length + "개를 노트에서 지울까요? 학습 기록(복습 일정)은 그대로입니다.")) return;
        var keep = {};
        shown.forEach(function (x) { keep[x.id] = S.wrong[x.id]; delete S.wrong[x.id]; });
        if (!save()) Object.keys(keep).forEach(function (id) { S.wrong[id] = keep[id]; });
        routes.wrong();
      });
    })).catch(stillHere(loadError));
  };
  function rebuildWrong(level, data) {
    var byGid = {}, byRid = {}, byV = {};
    data.grammar.forEach(function (g) { byGid[C.grammarId(level, g)] = g; });
    var byC = {};
    (data.ctx || []).forEach(function (x) { byC[C.ctxId(level, x)] = x; });
    data.reading.forEach(function (r) { r.qs.forEach(function (_, qi) { byRid[C.readingQId(level, r, qi)] = [r, qi]; }); });
    data.vocab.forEach(function (v) { byV[C.vocabId(level, v)] = v; });
    var byL = {};
    (data.listening || []).forEach(function (x) { byL[C.listeningId(level, x)] = x; });
    var out = [];
    Object.keys(S.wrong).forEach(function (id) {
      var w = S.wrong[id];
      if (w.lv !== level) return;
      var q = null;
      if (byV[id]) {
        var v = byV[id], modes = C.vocabModes(v);
        q = C.buildVocabQuestion(level, v, data.vocab, modes[Math.floor(Math.random() * modes.length)]);
      } else if (byGid[id]) q = C.buildGrammarQuestion(level, byGid[id], null, turnOf(id));
      else if (byC[id]) q = C.buildCtxQuestion(level, byC[id], null, turnOf(id));
      else if (byRid[id]) q = C.buildReadingQuestions(level, byRid[id][0])[byRid[id][1]];
      else if (byL[id]) q = C.buildListeningQuestion(level, byL[id]);
      if (!q) { delete S.wrong[id]; return; } // 데이터에서 사라진 문항
      out.push({ id: id, n: w.n, q: q });
    });
    out.sort(function (a, b) { return b.n - a.n; });
    return out;
  }

  // ---------- 통계 ----------
  routes.stats = function () {
    var t = today(), days = [], maxA = 1;
    for (var i = 13; i >= 0; i--) {
      var k = C.addDays(t, -i), r = S.daily[k] || { a: 0, c: 0 };
      days.push({ k: k, a: r.a, c: r.c });
      maxA = Math.max(maxA, r.a);
    }
    var totalA = 0, totalC = 0;
    Object.keys(S.daily).forEach(function (k) { totalA += S.daily[k].a; totalC += S.daily[k].c; });
    var studyDays = Object.keys(S.daily).filter(function (k) { return S.daily[k].a > 0; }).length;
    var week = days.slice(7).reduce(function (s, d) { return s + d.a; }, 0);
    $view.innerHTML = '<h1 class="page-title">통계</h1>' +
      '<div class="grid-3"><div class="stat-tile"><b>' + C.streak(S.daily, t) + '일</b><span>연속 학습</span></div>' +
        '<div class="stat-tile"><b>' + totalA + '</b><span>누적 문제</span></div>' +
        '<div class="stat-tile"><b>' + (totalA ? pct(totalC, totalA) + "%" : "—") + '</b><span>전체 정답률</span></div></div>' +
      '<section id="leaderboard-panel" hidden></section>' +
      '<p class="section-title">최근 14일 · 최근 7일 ' + week + "문제 · 학습한 날 " + studyDays + "일</p>" +
      '<div class="card"><div class="bars" role="img" aria-label="최근 14일 하루 푼 문제 수">' + days.map(function (d, i) {
        var md = d.k.slice(5).replace("-", "/");
        return '<div class="b' + (i === 13 ? " today" : "") + '" title="' + md + " · " + d.a + '문제"><i style="height:' + (d.a * 100 / maxA) + '%"></i><span>' +
          (i % 2 === 1 || i === 13 ? +d.k.slice(8) : "") + "</span></div>";
      }).join("") + "</div></div>" +
      '<p class="section-title">' + C.LEVEL_LABEL[S.level] + ' 복습 예측 · 2주</p><div id="fc-wrap"><div class="card muted small">계산 중…</div></div>' +
      '<p class="section-title">급수별 진도</p><div class="card" id="lv-table"><div class="muted small">계산 중…</div></div>' +
      '<p class="section-title">모의고사 기록</p>' + mockHistoryHtml();
    syncAccount.mountLeaderboard();
    var fcLevel = S.level;
    loadLevel(fcLevel).then(stillHere(function () { drawForecast(fcLevel); })).catch(function () { /* 오프라인 첫 실행 */ });
    Promise.all(C.LEVELS.map(function (l) { return loadLevel(l).catch(function () { return null; }); })).then(stillHere(function (all) {
      var rows = C.LEVELS.map(function (l, i) {
        var d = all[i];
        if (!d) return "";
        var p = C.levelProgress(l, d, S.cards), st = S.stats[l] || {};
        var a = 0, c = 0;
        KINDS.forEach(function (k) { if (st[k]) { a += st[k].a; c += st[k].c; } });
        var tot = d.vocab.length + d.grammar.length + (d.ctx || []).length;
        return "<tr><td><b>" + C.LEVEL_LABEL[l] + "</b></td><td>" + (p.vocab.mastered + p.grammar.mastered + p.ctx.mastered) + "</td><td>" +
          (p.vocab.learning + p.grammar.learning + p.ctx.learning) + "</td><td>" + tot + "</td><td>" + (a ? pct(c, a) + "%" : "—") + "</td></tr>";
      }).join("");
      document.getElementById("lv-table").innerHTML = '<table class="tbl"><thead><tr><th>급수</th><th>숙달</th><th>학습 중</th><th>전체</th><th>정답률</th></tr></thead><tbody>' + rows + "</tbody></table>" +
        '<p class="small muted" style="margin:8px 0 0">숙달 = 복습 간격이 21일 이상인 단어·문법</p>';
    }));
  };
  function mockHistoryHtml(level) {
    var list = S.mocks.filter(function (m) { return !level || m.level === level; }).slice(-10).reverse();
    if (!list.length) return '<div class="card muted small">아직 응시 기록이 없습니다.</div>';
    return '<div class="card"><table class="tbl"><thead><tr><th>날짜</th><th>급수</th><th>점수</th><th>시간</th></tr></thead><tbody>' +
      list.map(function (m) {
        return "<tr><td>" + h(String(m.day).slice(5).replace("-", "/")) + "</td><td>" + h(C.LEVEL_LABEL[m.level] || "") + "</td><td>" + (+m.correct || 0) + "/" + (+m.total || 0) + " (" + (+m.pct || 0) + "%)</td><td>" +
          Math.round(m.secs / 60) + "분</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  // ---------- 모의고사 ----------
  // 푸는 중인 모의고사는 따로 저장해 둔다. 휴대폰은 뒤로 보낸 앱을 수시로 종료하는데,
  // 40~60분짜리 답안이 통째로 사라지면 다시 풀 마음이 사라진다. 제출하거나 그만두면 지운다.
  var MOCK_KEY = syncAccount.scope("jlptpwa:mock");
  var SEC_LABEL = { vocab: "문자·어휘", grammar: "문법", reading: "독해", listening: "청해" };
  // 저장된 청해 문항은 화면이 그대로 읽어 쓰므로 모양을 확인한다(손상된 저장값이 화면을 막지 않게)
  function validLis(q) {
    var L = q.lis;
    return isObj(L) && !!C.LISTEN_TYPES[L.t] && L.t === q.mode && typeof L.sit === "string" && typeof L.q === "string" &&
      Array.isArray(L.s) && L.s.every(function (ln) { return Array.isArray(ln) && (ln[0] === "F" || ln[0] === "M") && typeof ln[1] === "string" && typeof ln[2] === "string"; }) &&
      (L.t !== "resp" || L.s.length === 1) &&
      Array.isArray(q.ck) && q.ck.length === q.choices.length && q.ck.every(function (c) { return typeof c === "string"; });
  }
  function strs(a, n) { return Array.isArray(a) && a.length === n && a.every(function (s) { return typeof s === "string"; }); }
  function loadSavedMock() {
    try {
      var m = JSON.parse(localStorage.getItem(MOCK_KEY));
      if (!isObj(m) || m.v !== 1 || C.LEVELS.indexOf(m.level) < 0 || !Array.isArray(m.questions) || !m.questions.length ||
        !Array.isArray(m.answers) || m.answers.length !== m.questions.length) return null;
      var ok = m.questions.every(function (q) {
        return isObj(q) && SEC_LABEL[q.section] && KIND_LABEL[q.kind] && typeof q.prompt === "string" && typeof q.id === "string" &&
          Array.isArray(q.choices) && q.choices.length >= 2 && q.choices.every(function (c) { return typeof c === "string"; }) &&
          q.answer >= 0 && q.answer < q.choices.length && (q.kind !== "reading" || isObj(q.passage)) && (q.kind !== "vocab" || isObj(q.reveal)) &&
          (q.kind !== "listening" || validLis(q)) &&
          (q.mode !== "order" || strs(q.parts, 4) && strs(q.around, 2) && typeof q.full === "string" && q.star >= 0 && q.star < 4);
      });
      if (!ok) return null;
      function listeningMarks(value) {
        var marks = {};
        if (!isObj(value)) return marks;
        Object.keys(value).forEach(function (key) {
          var i = Number(key);
          if (String(i) === key && Number.isInteger(i) && i >= 0 && i < m.questions.length &&
            m.questions[i].kind === "listening" && value[key] === 1) marks[key] = 1;
        });
        return marks;
      }
      return {
        heard: listeningMarks(m.heard), shownText: listeningMarks(m.shownText),
        level: m.level, minutes: num(m.minutes, 1, 300, 40), questions: m.questions,
        answers: m.answers.map(function (a, i) { a = Math.floor(+a); return a >= 0 && a < m.questions[i].choices.length ? a : -1; }),
        flags: isObj(m.flags) ? m.flags : {}, idx: Math.floor(num(m.idx, 0, m.questions.length - 1, 0)),
        remaining: num(m.remaining, 0, 6 * 3600, 0), elapsed: num(m.elapsed, 0, 1e6, 0)
      };
    } catch (e) { return null; }
  }
  function clearSavedMock() { try { localStorage.removeItem(MOCK_KEY); } catch (e) { /* 저장소를 못 쓰는 기기 */ } }
  // 저장할 때는 화면에 필요한 것만 남긴다 (독해 문항마다 지문 전체가 두 벌씩 들어가지 않게)
  function slimQuestion(q) {
    var o = {};
    Object.keys(q).forEach(function (k) { o[k] = q[k]; });
    if (q.mode === "order") o.around = q.around || q.item.q.split("＿＿");
    if (q.kind !== "vocab") delete o.item;
    if (q.passage) o.passage = { title: q.passage.title, text: q.passage.text, ko: q.passage.ko };
    return o;
  }
  function fmtClock(s) { return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2); }
  function answeredCount(m) { return m.answers.filter(function (a) { return a >= 0; }).length; }
  routes.mock = function () {
    var level = S.level, bp = C.MOCK[level], saved = loadSavedMock();
    $view.innerHTML = '<h1 class="page-title">모의고사 · ' + C.LEVEL_LABEL[level] + "</h1>" +
      (saved ? '<div class="card resume-card stack" id="resume-card"><div><b>풀던 모의고사가 있어요 · ' + C.LEVEL_LABEL[saved.level] + "</b>" +
        '<div class="small muted">' + answeredCount(saved) + " / " + saved.questions.length + "문제 답함 · 남은 시간 " + fmtClock(Math.round(saved.remaining)) + "</div></div>" +
        '<div class="row" style="gap:8px"><button class="btn small" id="mock-resume">이어서 풀기</button>' +
        '<button class="btn small ghost" id="mock-discard">버리기</button></div></div>' : "") +
      '<div class="card stack"><div class="row between"><b>구성</b><span class="pill accent">' + bp.minutes + "분</span></div>" +
        '<div class="sec-row"><span>문자·어휘</span><b>' + bp.vocab + "문제</b></div>" +
        '<div class="sec-row"><span>문법</span><b>' + bp.grammar + "문제</b></div>" +
        '<div class="sec-row"><span>독해</span><b>' + bp.reading + "지문</b></div>" +
        '<div class="sec-row"><span>청해</span><b>' + bp.listening + "문제</b></div>" +
        '<p class="small muted">실제 시험을 줄인 연습판입니다. 풀이 중에는 정답을 보여 주지 않고, 제출 후 한꺼번에 채점합니다. 청해는 기기의 일본어 음성으로 문제가 뜨자마자 들려줍니다. 실제 시험은 한 번만 들려주니 다시 듣기는 아껴 쓰세요(일본어 음성이 없는 기기는 대본을 보고 풉니다). 점수는 참고용이며 실제 JLPT 척도 점수와 다릅니다. 실제 ' +
        C.LEVEL_LABEL[level] + " 합격 기준은 180점 만점에 " + C.PASS[level] + "점 이상이고, 구분별 기준점도 있습니다.</p>" +
        '<p class="small muted" style="margin:0">풀다가 앱을 닫아도 답안과 남은 시간이 저장돼 이어서 풀 수 있습니다.</p>' +
        '<button class="btn block" id="mock-start">시작하기</button></div>' +
      '<p class="section-title">지난 기록</p>' + mockHistoryHtml(level);
    document.getElementById("mock-start").addEventListener("click", function () {
      if (loadSavedMock() && !confirm("풀던 모의고사를 버리고 새로 시작할까요?")) return;
      clearSavedMock();
      primeSpeech();
      this.disabled = true;
      loadLevel(level).then(stillHere(function (data) { startMock(C.buildMock(level, data)); })).catch(stillHere(loadError));
    });
    var rb = document.getElementById("mock-resume");
    if (rb) rb.addEventListener("click", function () {
      var m = loadSavedMock();
      if (!m) return render();
      primeSpeech();
      this.disabled = true;
      // 해설의 '내가 고른 답' 대비와 예문은 그 급수 데이터에서 찾는다
      loadLevel(m.level).then(stillHere(function () { startMock({ level: m.level, minutes: m.minutes, questions: m.questions }, m); })).catch(stillHere(loadError));
    });
    var db = document.getElementById("mock-discard");
    if (db) db.addEventListener("click", function () {
      if (!confirm("풀던 모의고사를 버릴까요? 답안은 채점되지 않습니다.")) return;
      clearSavedMock(); render();
    });
  };
  var mockPersist = null; // 푸는 중인 모의고사를 저장하는 함수 (앱이 뒤로 가거나 닫힐 때 부른다)
  var mockPause = null; // 앱이 뒤로 간 동안 시험 시계를 멈추는 함수
  function flushMock() { if (mockPersist) mockPersist(); }
  document.addEventListener("visibilitychange", function () {
    var hidden = document.visibilityState === "hidden";
    if (hidden) flushMock();
    if (mockPause) mockPause(hidden);
  });
  window.addEventListener("pagehide", flushMock);
  function startMock(mock, saved) {
    var qs = mock.questions, idx = saved ? saved.idx : 0, flags = saved ? saved.flags : {};
    var answers = saved ? saved.answers : qs.map(function () { return -1; });
    // 남은 시간은 앱이 열려 있는 동안만 줄어든다: 기기가 앱을 종료한 시간까지 깎으면 이어 풀기가 의미 없다
    var endAt = Date.now() + (saved ? saved.remaining * 1000 : mock.minutes * 60000);
    var spentBefore = saved ? saved.elapsed : 0, resumedAt = Date.now();
    var slim = qs.map(slimQuestion), saveWarned = false;
    setSession(true);
    leaveGuard = function () {
      if (!confirm("모의고사를 그만둘까요? 지금까지의 답안은 지워지고 채점되지 않습니다.")) return false;
      mockPersist = mockPause = null; clearSavedMock(); return true;
    };
    function qnavLabel(i) { return (i + 1) + "번" + (answers[i] >= 0 ? " 답함" : " 안 풂") + (flags[i] ? " · 나중에 보기" : ""); }
    // 앱을 종료했을 때뿐 아니라 뒤로 보내 둔 동안에도 시간이 가지 않아야 한다(전화 한 통에 시험이 끝나지 않게)
    var hiddenAt = 0;
    function clock() { return hiddenAt || Date.now(); }
    mockPause = function (hidden) {
      if (hidden) { hiddenAt = hiddenAt || Date.now(); return; }
      if (!hiddenAt) return;
      var away = Date.now() - hiddenAt;
      endAt += away; resumedAt += away; hiddenAt = 0;
    };
    function remaining() { return Math.max(0, Math.round((endAt - clock()) / 1000)); }
    function elapsed() { return spentBefore + Math.round((clock() - resumedAt) / 1000); }
    var heard = saved ? saved.heard : {}, shownText = saved ? saved.shownText : {};
    mockPersist = function () {
      try {
        localStorage.setItem(MOCK_KEY, JSON.stringify({ v: 1, level: mock.level, minutes: mock.minutes, questions: slim,
          answers: answers, flags: flags, heard: heard, shownText: shownText, idx: idx, remaining: remaining(), elapsed: elapsed() }));
      } catch (e) { // 시험은 계속하되, 이어 풀 수 있다고 믿고 닫지 않게 한 번 알린다
        if (!saveWarned) { saveWarned = true; toast("저장 공간이 부족해 답안을 저장하지 못했습니다. 끝까지 풀고 제출해 주세요."); }
      }
    };
    function draw() {
      var q = qs[idx], isLis = q.kind === "listening";
      var st = isLis ? lisChoiceState(q, false, shownText[idx]) : 2;
      stopSpeech();
      $view.innerHTML =
        '<div class="exam-head"><button class="close-btn" id="mquit" aria-label="그만두기">✕</button>' +
        '<span class="timer" id="timer" role="timer" aria-label="남은 시간">' + fmtClock(remaining()) + "</span>" +
        '<span class="pill">' + SEC_LABEL[q.section] + '</span><span class="count small muted" style="margin-left:auto">' + (idx + 1) + " / " + qs.length + "</span></div>" +
        '<div class="q-card"><p class="q-instr">' + instrFor(q) + "</p>" + promptHtml(q, false, shownText[idx]) +
          '<div class="choices' + (st === 0 ? " nums n" + q.choices.length : "") + '">' + q.choices.map(function (_, i) { return choiceHtml(q, i, st); }).join("") + "</div></div>" +
        '<div class="row" style="margin-top:12px;gap:8px"><button class="btn secondary small" id="mprev"' + (idx === 0 ? " disabled" : "") + ">← 이전</button>" +
          '<button class="btn secondary small" id="mflag" aria-pressed="' + !!flags[idx] + '">' + (flags[idx] ? "★ 표시됨" : "☆ 나중에 보기") + "</button>" +
          '<button class="btn small" id="mnext" style="margin-left:auto">' + (idx === qs.length - 1 ? "제출" : "다음 →") + "</button></div>" +
        '<p class="section-title">문제 목록</p><div class="qnav" id="qnav">' + qs.map(function (_, i) {
          return '<button type="button" data-i="' + i + '" class="' + (answers[i] >= 0 ? "answered " : "") + (i === idx ? "current " : "") + (flags[i] ? "flag" : "") +
            '" aria-label="' + qnavLabel(i) + '"' + (i === idx ? ' aria-current="true"' : "") + ">" + (i + 1) + "</button>";
        }).join("") + "</div>" +
        (idx === qs.length - 1 ? "" : '<button class="btn block danger" id="msubmit" style="margin-top:16px">제출하고 채점하기</button>');
      $view.querySelectorAll(".choice").forEach(function (b) {
        var i = +b.dataset.i;
        if (answers[idx] === i) b.classList.add("picked");
        b.setAttribute("aria-pressed", answers[idx] === i);
        b.addEventListener("click", function () {
          answers[idx] = i;
          $view.querySelectorAll(".choice").forEach(function (x) { x.classList.toggle("picked", x === b); x.setAttribute("aria-pressed", x === b); });
          var nb = $view.querySelector('#qnav [data-i="' + idx + '"]');
          if (nb) { nb.classList.add("answered"); nb.setAttribute("aria-label", qnavLabel(idx)); }
          mockPersist();
        });
      });
      document.getElementById("mquit").addEventListener("click", function () { go("#/mock"); });
      document.getElementById("mprev").addEventListener("click", function () { idx--; draw(); window.scrollTo(0, 0); });
      document.getElementById("mnext").addEventListener("click", function () {
        if (idx === qs.length - 1) return trySubmit();
        idx++; draw(); window.scrollTo(0, 0);
      });
      document.getElementById("mflag").addEventListener("click", function () {
        flags[idx] = !flags[idx];
        this.textContent = flags[idx] ? "★ 표시됨" : "☆ 나중에 보기";
        this.setAttribute("aria-pressed", !!flags[idx]);
        var nb = $view.querySelector('#qnav [data-i="' + idx + '"]');
        if (nb) { nb.classList.toggle("flag", !!flags[idx]); nb.setAttribute("aria-label", qnavLabel(idx)); }
        mockPersist();
      });
      var ms = document.getElementById("msubmit"); // 마지막 문제에서는 '다음' 자리가 제출 버튼이다
      if (ms) ms.addEventListener("click", trySubmit);
      $view.querySelectorAll("#qnav button").forEach(function (b) {
        b.addEventListener("click", function () { idx = +b.dataset.i; draw(); window.scrollTo(0, 0); });
      });
      // 청해는 처음 볼 때만 바로 들려준다 — 답을 고치러 돌아올 때마다 다시 울리면 방해가 된다
      if (isLis) {
        var cur = idx;
        bindListening(q, { auto: !heard[cur], onReveal: function () { shownText[cur] = 1; mockPersist(); if (idx === cur) draw(); } });
        heard[cur] = 1;
      }
      mockPersist();
    }
    function trySubmit() {
      var left = answers.filter(function (a) { return a < 0; }).length;
      if (!confirm(left ? "안 푼 문제가 " + left + "개 있습니다. 제출할까요?" : "제출하고 채점할까요?")) return;
      submit();
    }
    function submit() {
      stopTimers();
      stopSpeech();
      leaveGuard = null;
      mockPersist = mockPause = null;
      clearSavedMock();
      setSession(false);
      var sc = C.scoreMock(qs, answers);
      qs.forEach(function (q, i) { if (answers[i] >= 0) recordAnswer(q, answers[i] === q.answer, { noSrs: true }); }); // 안 푼 문제는 오답 노트에 넣지 않는다
      var secs = elapsed();
      S.mocks.push({ level: mock.level, day: today(), total: sc.total, correct: sc.correct, pct: sc.pct, secs: secs, sections: sc.sections });
      if (S.mocks.length > 100) S.mocks = S.mocks.slice(-100);
      save();
      requestPersist();
      showMockResult(mock, qs, answers, sc, secs);
    }
    draw();
    timers.push(setInterval(function () {
      var s = remaining(), el = document.getElementById("timer");
      if (el) { el.textContent = fmtClock(s); el.classList.toggle("low", s <= 300); }
      if (s <= 0) { toast("시간이 끝나 자동으로 제출했습니다."); submit(); return; }
      if (s % 20 === 0) mockPersist(); // 남은 시간도 틈틈이 저장
    }, 1000));
    keyHandler = function (e) {
      if (e.repeat) return;
      if (/^[1-4]$/.test(e.key)) {
        var b = $view.querySelector('.choice[data-i="' + (+e.key - 1) + '"]');
        if (b) { e.preventDefault(); b.click(); }
      } else if (e.key === "ArrowRight" && idx < qs.length - 1) { idx++; draw(); }
      else if (e.key === "ArrowLeft" && idx > 0) { idx--; draw(); }
    };
  }
  function showMockResult(mock, qs, answers, sc, secs) {
    var secHtml = ["vocab", "grammar", "reading", "listening"].map(function (k) {
      var s = sc.sections[k];
      if (!s) return "";
      var p = pct(s.correct, s.total);
      return '<div class="sec-row"><span>' + SEC_LABEL[k] + "</span><b>" + s.correct + "/" + s.total + " · " + p + "%</b>" +
        '<div class="progress"><i style="width:' + p + '%;background:' + (p >= 60 ? "var(--ok)" : p >= 40 ? "var(--warn)" : "var(--bad)") + '"></i></div></div>';
    }).join("");
    var weakest = Object.keys(sc.sections).sort(function (a, b) {
      return sc.sections[a].correct / sc.sections[a].total - sc.sections[b].correct / sc.sections[b].total;
    })[0];
    $view.innerHTML = '<h1 class="page-title">모의고사 결과 · ' + C.LEVEL_LABEL[mock.level] + "</h1>" +
      '<div class="card result-score"><div class="big">' + sc.pct + '<span style="font-size:24px">%</span></div>' +
        '<div class="muted">' + sc.total + "문제 중 " + sc.correct + "개 정답 · " + Math.floor(secs / 60) + "분 " + (secs % 60) + "초</div></div>" +
      '<div class="card">' + secHtml + '<p class="small muted" style="margin:6px 0 0">' +
        (sc.pct >= 70 ? "안정권에 가까워요. 틀린 문제를 다시 보고 이 흐름을 유지하세요." : "가장 약한 영역은 <b>" + SEC_LABEL[weakest] + "</b>입니다. 다음에는 여기부터 연습해 보세요.") +
        " · 이 비율은 앱의 참고 지표이며 실제 합격 여부를 뜻하지 않습니다.</p></div>" +
      '<p class="section-title">문제 다시 보기</p><div class="qnav" id="rnav">' + qs.map(function (q, i) {
        return '<button type="button" data-i="' + i + '" class="' + (answers[i] === q.answer ? "ok" : "ng") + '" aria-label="' + (i + 1) + "번 " + (answers[i] === q.answer ? "정답" : "오답") + '">' + (i + 1) + "</button>";
      }).join("") + '</div><div id="rview" style="margin-top:12px"></div>' +
      '<div class="stack" style="margin-top:16px"><button class="btn block" id="weak-go">' + SEC_LABEL[weakest] + " 연습하기</button></div>";
    document.getElementById("weak-go").addEventListener("click", function () { practicePrefs.kind = weakest; go("#/practice"); });
    function show(i) {
      var q = qs[i], a = answers[i];
      stopSpeech(); // 앞 문제의 대본을 읽던 중이면 멈춘다
      document.getElementById("rview").innerHTML = '<div class="q-card"><div class="q-meta"><span class="pill">' + (i + 1) + "번 · " + SEC_LABEL[q.section] + "</span></div>" +
        promptHtml(q, true) + '<div class="choices">' + q.choices.map(function (_, k) {
          return choiceHtml(q, k).replace('class="choice', 'disabled class="choice ' + (k === q.answer ? "correct" : k === a ? "wrong" : "dim"));
        }).join("") + "</div>" + (a < 0 ? '<p class="small muted">답하지 않은 문제입니다.</p>' : "") + "</div>" +
        feedbackHtml(q, a === q.answer, a, false).replace(/<button[^>]*id="say"[^>]*>.*?<\/button>/, "") +
        (q.kind === "listening" ? lisReviewHtml(q, false) : "");
      if (q.kind === "listening") bindListening(q, {}); // 다시 보기에서도 줄을 눌러 다시 듣는다
    }
    $view.querySelectorAll("#rnav button").forEach(function (b) {
      b.addEventListener("click", function () { show(+b.dataset.i); document.getElementById("rview").scrollIntoView({ behavior: "smooth", block: "start" }); });
    });
    var firstWrong = qs.findIndex(function (q, i) { return answers[i] !== q.answer; });
    if (firstWrong >= 0) show(firstWrong);
  }

  // ---------- 설정 ----------
  routes.settings = function () {
    var st = S.settings;
    $view.innerHTML = '<h1 class="page-title">설정</h1>' +
      '<div class="card">' +
        selRow("set-new", "하루 새 항목", "복습과 별도로 새로 배우는 단어·문법 수", [5, 10, 15, 20, 30, 50], st.newPerDay, "개") +
        selRow("set-goal", "하루 목표", "홈 화면에 오늘 푼 문제와 함께 표시", [10, 20, 30, 50, 80, 100], st.goal, "문제") +
        switchRow("set-furi", "후리가나 표시", "N5·N4 문장의 한자 위에 읽는 법 표시", st.furigana) +
        switchRow("set-tts", "답한 뒤 자동 발음", canSpeak ? "기기의 일본어 음성으로 읽어 줍니다" : "이 기기는 음성 합성을 지원하지 않습니다", st.tts, !canSpeak) +
        '<div class="set-row"><div><div class="lbl">청해 음성</div><div class="desc" id="voice-desc">' + h(voiceDesc()) + "</div></div>" +
          '<button class="btn small secondary" id="voice-test"' + (canSpeak ? "" : " disabled") + ">들어 보기</button></div>" +
        '<div class="set-row"><div><div class="lbl">화면 테마</div></div><select class="sel" id="set-theme" aria-label="화면 테마">' +
          [["system", "시스템 설정"], ["light", "라이트"], ["dark", "다크"]].map(function (o) {
            return '<option value="' + o[0] + '"' + (st.theme === o[0] ? " selected" : "") + ">" + o[1] + "</option>";
          }).join("") + "</select></div>" +
      "</div>" +
      '<p class="section-title">데이터</p><div class="card">' +
        (!isStandalone() && (installEvt || isIOS()) ? '<div class="set-row"><div><div class="lbl">홈 화면에 추가</div><div class="desc">' +
          (installEvt ? "앱으로 설치하면 바로 열리고 오프라인에서도 씁니다" : "Safari 공유 버튼 → '홈 화면에 추가' · 앱으로 쓰면 기록이 정리 대상에서 빠집니다") + "</div></div>" +
          (installEvt ? '<button class="btn small secondary" id="set-install">설치하기</button>' : "") + "</div>" : "") +
        '<div class="set-row"><div><div class="lbl">백업 내보내기</div><div class="desc">학습 기록을 파일로 저장합니다 · ' + (S.lastBackup ? "마지막 백업 " + h(S.lastBackup) : "아직 백업 없음") + '</div></div><button class="btn small secondary" id="exp">내보내기</button></div>' +
        '<div class="set-row"><div><div class="lbl">백업 불러오기</div><div class="desc">현재 기록을 복구용으로 저장한 뒤 백업 파일의 기록으로 바꿉니다</div></div><button class="btn small secondary" id="imp-btn">불러오기</button><input type="file" id="imp" accept="application/json,.json" hidden></div>' +
        (readRecovery() ? '<div class="set-row"><div><div class="lbl">이전 기록 복구</div><div class="desc">이 기기에 보관한 복구용 기록으로 돌아갑니다</div></div><button class="btn small secondary" id="undo-import">복구</button></div>' : "") +
        '<div id="report-box" hidden></div>' +
        '<div class="set-row"><div><div class="lbl">기록 초기화</div><div class="desc">모든 학습 기록을 지웁니다</div></div><button class="btn small danger" id="reset">초기화</button></div>' +
      "</div>" +
      '<section id="sync-panel" hidden></section><p class="section-title">정보</p><div class="card small">' +
        '<p style="margin-top:0">학습 기록은 이 기기에 저장됩니다. 계정으로 로그인하면 운영 PC에도 기록을 백업합니다. 광고·분석 도구는 없습니다.</p>' +
        '<p><a href="privacy.html">개인정보처리방침</a></p>' +
        '<p class="muted">JLPT(日本語能力試験)는 국제교류기금과 일본국제교육지원협회가 시행하는 시험입니다. 이 앱은 해당 기관과 관계없는 독립 학습 도구이며, 모든 문항은 새로 작성한 연습 문제입니다.</p>' +
        '<p class="muted" style="margin-bottom:0">버전 <span id="ver">' + APP_VERSION + "</span></p></div>";
    syncAccount.mount();
    drawReportBox();
    document.getElementById("set-new").addEventListener("change", function (e) { st.newPerDay = +e.target.value; if (save()) toast("저장했습니다."); });
    document.getElementById("set-goal").addEventListener("change", function (e) { st.goal = +e.target.value; if (save()) toast("저장했습니다."); });
    document.getElementById("set-furi").addEventListener("change", function (e) { st.furigana = e.target.checked; save(); });
    document.getElementById("set-tts").addEventListener("change", function (e) { st.tts = e.target.checked; save(); if (st.tts) speak("こんにちは"); });
    // 청해가 어떤 목소리로 나오는지 미리 확인한다 — '소리가 안 나요'의 원인을 여기서 가린다
    document.getElementById("voice-test").addEventListener("click", function () {
      speakParts([{ sp: "F", text: "すみません、えきは どこですか。", gap: 500 }, { sp: "M", text: "えきなら、この みちを まっすぐ いって ください。", gap: 0 }], 1);
    });
    onVoices = function () { var vd = document.getElementById("voice-desc"); if (vd) vd.textContent = voiceDesc(); };
    document.getElementById("set-theme").addEventListener("change", function (e) { st.theme = e.target.value; save(); applyTheme(); });
    document.getElementById("exp").addEventListener("click", function () { exportData(); routes.settings(); });
    var si = document.getElementById("set-install");
    if (si) si.addEventListener("click", function () { var ev = installEvt; installEvt = null; if (ev) ev.prompt(); routes.settings(); });
    document.getElementById("imp").addEventListener("change", importData);
    document.getElementById("imp-btn").addEventListener("click", function () { document.getElementById("imp").click(); });
    var undo = document.getElementById("undo-import");
    if (undo) undo.addEventListener("click", function () {
      var prior = readRecovery();
      if (prior && confirm("보관한 이전 기록으로 돌아갈까요? 현재 기록은 복구용으로 보관합니다.")) {
        replaceWithRecovery(prior, "이전 기록을 복구했습니다.");
      }
    });
    document.getElementById("reset").addEventListener("click", function () {
      if (!confirm("모든 학습 기록(복습 일정, 오답, 통계, 모의고사)을 지울까요? 되돌릴 수 없습니다. 먼저 백업을 내보내는 것을 권합니다.")) return;
      var keepTheme = S.settings.theme, prev = S;
      S = freshState(); S.settings.theme = keepTheme; S.onboarded = true;
      if (!save()) { S = prev; return; } // 저장 실패: 지금 기록을 그대로 둔다 (save가 실패 안내를 띄운다)
      try { localStorage.removeItem(RECOVERY_KEY); } catch (e) { /* 저장소 접근 불가 */ }
      clearSavedMock();
      toast("초기화했습니다."); go("#/home");
    });
  };
  function selRow(id, label, desc, opts, cur, unit) {
    return '<div class="set-row"><div><label class="lbl" for="' + id + '">' + label + '</label><div class="desc">' + desc + '</div></div><select class="sel" id="' + id + '">' +
      opts.map(function (o) { return '<option value="' + o + '"' + (o === cur ? " selected" : "") + ">" + o + unit + "</option>"; }).join("") + "</select></div>";
  }
  function switchRow(id, label, desc, on, disabled) {
    return '<div class="set-row"><div><label class="lbl" for="' + id + '">' + label + '</label><div class="desc">' + desc + '</div></div>' +
      '<span class="switch"><input type="checkbox" role="switch" id="' + id + '"' + (on ? " checked" : "") + (disabled ? " disabled" : "") + "><span></span></span></div>";
  }
  function exportData() {
    S.lastBackup = today(); save(); // 파일 안에도 이 날짜가 들어가게 먼저 적는다
    downloadJson(S, "nihongo-step-backup-" + today() + ".json");
  }
  function downloadJson(data, name) {
    var blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function readRecovery() {
    try { return sanitize(JSON.parse(localStorage.getItem(RECOVERY_KEY))); }
    catch (e) { return null; }
  }
  function replaceWithRecovery(next, message) {
    var prev = S;
    try { localStorage.setItem(RECOVERY_KEY, JSON.stringify(prev)); }
    catch (e) { toast("복구용 기록을 저장하지 못했습니다. 현재 기록은 그대로입니다."); return; }
    S = next;
    if (!save()) { S = prev; return; }
    applyTheme(); toast(message); go("#/home");
  }
  function importData(e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      var raw, d;
      try { raw = JSON.parse(rd.result); } catch (err) { toast("파일을 읽지 못했습니다. 니혼고 스텝에서 내보낸 백업 파일인지 확인하세요."); return; }
      // v:1만 맞고 속이 비거나 깨진 파일을 받아들이면 지금 기록이 빈 상태로 덮인다 (GPT 리뷰 #1)
      if (!isObj(raw) || raw.v !== 1 || !isObj(raw.settings) || !isObj(raw.cards) || !isObj(raw.daily) || !(d = sanitize(raw))) {
        toast("니혼고 스텝 백업 파일이 아니거나 내용이 깨져 있습니다."); return;
      }
      var nCards = Object.keys(d.cards).length, nNow = Object.keys(S.cards).length;
      if (!confirm("이 백업에는 학습 카드 " + nCards + "개, 오답 " + Object.keys(d.wrong).length + "개, 모의고사 " + d.mocks.length + "회가 있습니다" +
        (d.lastBackup ? " (" + d.lastBackup + " 백업)" : "") + ".\n지금 기록(학습 카드 " + nNow + "개)을 이 백업으로 바꿀까요?")) return;
      replaceWithRecovery(d, "백업을 불러왔습니다.");
    };
    rd.readAsText(f);
    e.target.value = ""; // 같은 파일을 다시 골라도 change가 나도록
  }

  // ---------- 시작 ----------
  routes.account = function () {
    $view.innerHTML = '<h1>' + (syncAccount.requiresLogin() ? "다시 로그인" : "니혼고 스텝 시작하기") +
      '</h1><section id="sync-panel" hidden></section>' +
      '<p><button class="btn secondary" id="account-skip">가입 없이 시작</button></p>';
    syncAccount.mount();
    document.getElementById("account-skip").addEventListener("click", function () {
      syncAccount.dismissWelcome();
      go("#/home");
    });
  };
  applyTheme();
  if (!location.hash) history.replaceState(null, "", "#/home");
  render();
  syncAccount.start(function (state) {
    var remote = sanitize(state);
    if (!remote) return;
    S = remote;
    applyTheme();
    if (["#/home", "#/stats", "#/wrong", "#/settings"].indexOf(location.hash) >= 0) render();
  }, function () {
    if (location.hash === "#/home" && !S.onboarded && !document.body.classList.contains("in-session") &&
        !document.activeElement.matches("input, button, select") && syncAccount.showWelcome()) go("#/account");
  });
  sendReports();
  // 새 버전: 홈 화면 앱은 '완전히 닫기'가 잘 안 돼서, 기다리기만 하면 고친 문항이 몇 주씩 안 간다.
  // 새 서비스워커가 준비되면 아래에 '업데이트' 막대를 띄우고, 누르면 바로 바꿔 다시 연다. 학습·시험 중에는 숨긴다(CSS).
  var waitingSW = null, updateAsked = false, swReg = null, lastSwCheck = Date.now();
  function offerUpdate(w) {
    waitingSW = w;
    var bar = document.getElementById("update-bar");
    if (bar) bar.hidden = false;
  }
  document.getElementById("update-go").addEventListener("click", function () {
    updateAsked = true;
    if (waitingSW) waitingSW.postMessage("skipWaiting"); else location.reload();
  });
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    // 처음 설치될 때도 controllerchange가 난다 — 사용자가 업데이트를 누른 경우에만 다시 연다
    navigator.serviceWorker.addEventListener("controllerchange", function () { if (updateAsked) { updateAsked = false; location.reload(); } });
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").then(function (reg) {
        swReg = reg;
        if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
        reg.addEventListener("updatefound", function () {
          var w = reg.installing;
          if (w) w.addEventListener("statechange", function () {
            if (w.state === "installed" && navigator.serviceWorker.controller) offerUpdate(w);
          });
        });
      }).catch(function () { /* 오프라인 캐시 없이도 동작 */ });
    });
    // 며칠씩 켜 두는 홈 화면 앱도 새 버전을 찾도록, 다시 열릴 때 한 시간에 한 번 확인한다
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible" || !swReg || Date.now() - lastSwCheck < 3600e3) return;
      lastSwCheck = Date.now();
      swReg.update().catch(function () {});
    });
  }
  // 테스트에서 상태를 들여다볼 수 있게 (읽기 전용 용도)
  window.__app = { state: function () { return S; }, loadLevel: loadLevel };
})();
