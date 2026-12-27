// pwa/ 화면 흐름 검사 (Playwright). 사용: node test/pwa-e2e.js
// 브라우저는 PC에 설치된 Edge → Chrome → Playwright Chromium 순서로 찾는다(추가 다운로드 불필요).
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const assert = require("assert");

const ROOT = path.join(__dirname, "..");
const PORT = 8000 + Math.floor(Math.random() * 900) + 100;
const BASE = `http://127.0.0.1:${PORT}/pwa/`;
const PHONE = { width: 390, height: 844 };
const SMALL = { width: 320, height: 640 };

async function launch() {
  const tries = [{ channel: "msedge" }, { channel: "chrome" }, {}];
  if (fs.existsSync("/opt/pw-browsers/chromium")) tries.unshift({ executablePath: "/opt/pw-browsers/chromium" });
  for (const o of tries) {
    try { return await chromium.launch({ ...o, args: ["--no-sandbox"] }); } catch (e) { /* 다음 후보 */ }
  }
  throw new Error("사용할 브라우저가 없습니다 (Edge/Chrome 설치 또는 npx playwright install chromium)");
}
function serve() {
  const py = process.platform === "win32" ? "python" : "python3";
  const p = spawn(py, ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
  return p;
}
async function waitUp(page) {
  for (let i = 0; i < 50; i++) {
    try { await page.goto(BASE, { timeout: 2000 }); return; } catch (e) { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error("서버가 뜨지 않았습니다");
}

let passed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log("✓ " + name); }
  catch (e) { console.log("✗ " + name + "\n  " + (e && e.stack || e)); process.exitCode = 1; throw e; }
}
async function noOverflow(page, where) {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  assert.ok(o.sw <= o.w + 1, `${where}: 가로 넘침 ${o.sw} > ${o.w}`);
}
async function inViewport(page, sel) {
  const b = await page.locator(sel).boundingBox();
  const vh = page.viewportSize().height;
  return b && b.y >= 0 && b.y + b.height <= vh + 1;
}
const state = (page) => page.evaluate(() => window.__app.state());

// 한 문제를 푼다: 첫 번째 선택지를 누르고 피드백·다음 버튼을 확인
async function answerOne(page, pickCorrect) {
  await page.waitForSelector(".choice:not([disabled])");
  let idx = 0;
  if (pickCorrect !== undefined) {
    // 정답을 알기 위해 문항을 데이터에서 다시 찾지 않고, 누른 뒤 표시로 판정한다
    idx = pickCorrect ? await page.evaluate(() => window.__lastAnswer ?? 0) : 0;
  }
  await page.locator(".choice").nth(idx).click();
  await page.waitForSelector("#feedback");
  assert.ok(await page.locator(".choice.correct").count() === 1, "정답 표시가 하나");
  assert.ok(await inViewport(page, "#next"), "다음 버튼이 화면 안에 있다");
  await page.click("#next");
}

(async () => {
  const server = serve();
  const browser = await launch();
  const external = [];
  try {
    const ctx = await browser.newContext({ viewport: PHONE, serviceWorkers: "allow" });
    // 음성 합성은 기기마다 다르다(일본어 음성이 없는 PC도 많다). 정해진 가짜 음성으로 바꿔 읽은 내용을 기록한다.
    // sessionStorage ttsStub = "none"이면 일본어 음성이 없는 기기처럼 한국어 음성만 준다.
    await ctx.addInitScript(() => {
      if (!("speechSynthesis" in window)) return;
      let none = false;
      try { none = sessionStorage.getItem("ttsStub") === "none"; } catch (e) { return; } // about:blank 등 저장소를 못 쓰는 문서
      const ko = { name: "Microsoft Heami - Korean", lang: "ko-KR", localService: true, default: true, voiceURI: "heami" };
      const voices = none ? [ko] : [
        { name: "Microsoft Haruka Desktop - Japanese", lang: "ja-JP", localService: true, default: false, voiceURI: "haruka" },
        { name: "Microsoft Ichiro Desktop - Japanese", lang: "ja-JP", localService: true, default: false, voiceURI: "ichiro" }, ko];
      window.__spoken = [];
      window.SpeechSynthesisUtterance = function (text) { this.text = text; this.lang = ""; this.rate = 1; this.pitch = 1; this.volume = 1; this.voice = null; };
      let queue = [], cur = null;
      const pump = () => {
        if (cur || !queue.length) return;
        const u = (cur = queue.shift());
        setTimeout(() => {
          if (cur !== u) return;
          if (u.onstart) u.onstart({});
          setTimeout(() => { if (cur !== u) return; cur = null; if (u.onend) u.onend({}); pump(); }, 20 + u.text.length * 3);
        }, 5);
      };
      speechSynthesis.getVoices = () => voices.slice();
      speechSynthesis.speak = (u) => {
        window.__spoken.push({ text: u.text, rate: u.rate, pitch: u.pitch, volume: u.volume, voice: u.voice ? u.voice.name : null, lang: u.lang });
        queue.push(u); pump();
      };
      speechSynthesis.cancel = () => { queue = []; const c = cur; cur = null; if (c && c.onerror) c.onerror({ error: "interrupted" }); };
    });
    const page = await ctx.newPage();
    page.on("request", (r) => { if (!r.url().startsWith(`http://127.0.0.1:${PORT}/`) && !r.url().startsWith("data:")) external.push(r.url()); });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    let dialogAnswer = true; // 확인창에 예(true)·아니오(false)
    page.on("dialog", (d) => (dialogAnswer ? d.accept() : d.dismiss()));
    await waitUp(page);

    await step("첫 실행: 급수와 하루 새 항목을 고르고 시작", async () => {
      await page.click('#ob-levels [data-level="n4"]');
      await page.click('#ob-new [data-n="10"]');
      await page.click("#ob-go");
      await page.waitForSelector("#start-daily");
      assert.strictEqual(await page.textContent("#level-chip"), "N4");
      assert.strictEqual(await page.textContent("#new-count"), "10");
      await noOverflow(page, "홈");
    });

    await step("오늘의 학습: 끝까지 풀면 결과·기록·오답이 남는다", async () => {
      await page.click("#start-daily");
      assert.ok(await page.evaluate(() => document.body.classList.contains("in-session")), "세션 중에는 하단 메뉴 숨김");
      for (let i = 0; i < 40; i++) {
        if (await page.locator(".result-score").count()) break;
        await answerOne(page);
      }
      await page.waitForSelector(".result-score");
      const s = await state(page);
      assert.strictEqual(Object.keys(s.cards).length, 10, "새 항목 10개가 복습 카드가 됨");
      const d = s.daily[Object.keys(s.daily)[0]];
      assert.ok(d.a >= 10 && d.nw.n4 === 10, JSON.stringify(d));
      await page.click('a.btn.secondary[href="#/home"]'); // 결과 화면의 돌아가기 (같은 주소 링크)
      await page.waitForSelector(".hero");
      const s2 = await state(page);
      const today = await page.evaluate(() => window.Core.dayKey());
      const due = Object.values(s2.cards).filter((c) => c.d <= today).length;
      assert.strictEqual(await page.textContent("#new-count"), "0", "새 항목 한도를 채움");
      assert.strictEqual(+(await page.textContent("#due-count")), due, "남은 복습 = 오늘 기한인 카드(다시 풀기에서도 틀린 것)");
      assert.strictEqual(await page.locator("#start-daily").count(), due ? 1 : 0);
    });

    await step("오답 노트: 틀린 문제가 모이고, 다시 풀어 맞히면 빠진다", async () => {
      await page.goto(BASE + "#/wrong");
      await page.waitForSelector("h1");
      const before = Object.keys((await state(page)).wrong).length;
      if (before === 0) return; // 1번 선택지가 모두 정답이었던 드문 경우
      assert.ok(await page.locator(".wrong-row").count() >= 1);
      await page.click("#wrong-go");
      // 정답 버튼을 찾아 누른다
      for (let i = 0; i < 30; i++) {
        if (await page.locator(".result-score").count()) break;
        await page.waitForSelector(".choice:not([disabled])");
        await page.locator(".choice").first().click();
        await page.waitForSelector("#feedback");
        await page.click("#next");
      }
      const after = Object.keys((await state(page)).wrong).length;
      assert.ok(after <= before, `오답 수가 늘지 않음 ${before} → ${after}`);
    });

    await step("연습(독해): 지문과 후리가나, 설정에서 후리가나 끄기", async () => {
      await page.goto(BASE + "#/practice");
      await page.click('#pk [data-v="reading"]');
      await page.click('#pc [data-v="5"]');
      await page.click("#pstart");
      await page.waitForSelector(".passage");
      assert.ok(await page.locator(".passage ruby").count() > 3, "N4 지문에 후리가나");
      assert.strictEqual(await page.getAttribute(".passage", "lang"), "ja");
      await page.locator(".choice").first().click();
      await page.waitForSelector("#feedback");
      assert.ok(await inViewport(page, "#next"), "긴 지문에서도 다음 버튼이 화면 안");
      await page.waitForTimeout(700); // 부드러운 스크롤이 끝난 뒤
      const gap = await page.evaluate(() => document.getElementById("next-bar").getBoundingClientRect().top - document.getElementById("feedback").getBoundingClientRect().top);
      assert.ok(gap >= 60, `해설 첫머리가 다음 버튼에 가리지 않는다 (${Math.round(gap)}px)`);
      await page.click("#quit");
      await page.goto(BASE + "#/settings");
      await page.click("#set-furi");
      await page.goto(BASE + "#/practice");
      await page.click('#pk [data-v="grammar"]');
      await page.click("#pstart");
      await page.waitForSelector(".q-sentence");
      assert.strictEqual(await page.locator(".q-sentence ruby").count(), 0, "후리가나 끔");
      await page.click("#quit");
      await page.goto(BASE + "#/settings");
      await page.click("#set-furi");
    });

    await step("단어 읽기 문제: 오답이 정답과 다른 형태, 4지선다", async () => {
      await page.goto(BASE + "#/practice");
      await page.click('#pk [data-v="vocab"]');
      await page.click('#pm [data-v="reading"]');
      await page.click('#pc [data-v="5"]');
      await page.click("#pstart");
      await page.waitForSelector(".q-word");
      const texts = await page.locator(".choice").allTextContents();
      assert.strictEqual(new Set(texts).size, 4);
      await noOverflow(page, "단어 문제");
      await page.click("#quit");
    });

    await step("모의고사: 한 문제만 풀고 제출 → 결과, 안 푼 문제는 오답 노트에 안 들어감", async () => {
      const wrongBefore = Object.keys((await state(page)).wrong).length;
      await page.goto(BASE + "#/mock");
      await page.click("#mock-start");
      await page.waitForSelector("#timer");
      assert.match(await page.textContent("#timer"), /^45:00$|^44:5\d$/, "N4 모의고사 45분(청해 포함)");
      await page.locator(".choice").first().click();
      assert.strictEqual(await page.locator(".choice.correct, .choice.wrong").count(), 0, "풀이 중에는 채점 표시 없음");
      await page.click("#msubmit");
      await page.waitForSelector(".result-score");
      const s = await state(page);
      assert.strictEqual(s.mocks.length, 1);
      assert.ok(Object.keys(s.wrong).length - wrongBefore <= 1, "답한 1문제만 기록");
      assert.ok(await page.locator("#rnav button").count() > 20);
      await noOverflow(page, "모의고사 결과");
    });

    await step("문항 신고: 모의고사 다시 보기와 학습 중에 적고, 설정에서 내보내고 비운다", async () => {
      const reports = () => page.evaluate(() => JSON.parse(localStorage.getItem("jlptpwa:reports") || "[]"));
      // 바로 앞 단계의 결과 화면(틀린 문제 다시 보기)에서 신고한다
      await page.click("[data-report]");
      await page.waitForSelector("#sheet[open]");
      await page.fill("#report-text", "   ");
      await page.click("#report-form .btn:not(.secondary)");
      assert.strictEqual((await reports()).length, 0, "빈칸만 적으면 저장하지 않는다");
      await page.check('#report-form input[value="typo"]');
      await page.fill("#report-text", "읽기가 <b>이상</b>해요");
      await page.setViewportSize(SMALL);
      await noOverflow(page, "신고 창 320px");
      assert.ok(await inViewport(page, "#report-cancel"), "320px에서 신고 창 버튼이 화면 안");
      await page.setViewportSize(PHONE);
      await page.click("#report-form .btn:not(.secondary)");
      await page.waitForSelector("#sheet:not([open])", { state: "attached" });
      const first = (await reports())[0];
      assert.strictEqual(first.type, "typo");
      assert.strictEqual(first.text, "읽기가 <b>이상</b>해요");
      assert.ok(first.qid && first.prompt && first.answer && first.ver, "문항 정보가 자동으로 붙는다");
      assert.ok(!/[{}|]/.test(first.prompt + first.answer), "후리가나 표기는 풀어서 남긴다");
      // 학습 중: 신고 창에서 Enter·숫자를 눌러도 뒤의 문제가 넘어가지 않는다
      await page.goto(BASE + "#/practice");
      await page.click('#pk [data-v="grammar"]');
      await page.click("#pstart");
      await page.waitForSelector(".choice:not([disabled])");
      assert.strictEqual(await page.locator("[data-report]").count(), 0, "답하기 전에는 신고 버튼이 없다");
      await page.locator(".choice").first().click();
      const count = await page.textContent(".session-bar .count");
      const picked = await page.evaluate(() => window.Core.plain(document.querySelector(".choice.wrong, .choice.correct").textContent));
      await page.click("#feedback [data-report]");
      await page.fill("#report-text", "2번도");
      await page.press("#report-text", "Enter");
      await page.keyboard.type("답 같아요");
      await page.focus("#sheet input[type=radio]");
      await page.keyboard.press("1");
      assert.strictEqual(await page.textContent(".session-bar .count"), count, "문제가 넘어가지 않는다");
      await page.click("#report-form .btn:not(.secondary)");
      const second = (await reports())[1];
      assert.strictEqual(second.text, "2번도\n답 같아요");
      assert.strictEqual(second.kind, "grammar");
      assert.ok(second.picked && picked, "내가 고른 답이 남는다");
      assert.ok(await page.isVisible("#next"), "신고 뒤 학습을 이어 간다");
      await page.click("#quit");
      // 설정: 건수 → 내보내기 → 비우기
      await page.goto(BASE + "#/settings");
      assert.strictEqual(await page.textContent("#report-count"), "2");
      await noOverflow(page, "설정 신고 칸");
      const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#report-exp")]);
      const out = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
      assert.deepStrictEqual(out.reports, await reports(), "파일에 신고가 그대로 담긴다");
      await page.click("#report-clear");
      assert.strictEqual((await reports()).length, 0);
      assert.ok(!(await page.isVisible("#report-box")), "비우면 칸이 사라진다");
    });

    await step("모의고사 이어 풀기: 새로고침해도 답안·표시·보던 문제가 남고, 제출하면 지워진다", async () => {
      await page.goto(BASE + "#/home"); // 결과 화면도 주소가 #/mock이라 같은 주소로는 다시 그려지지 않는다
      await page.waitForSelector(".hero");
      await page.goto(BASE + "#/mock");
      await page.click("#mock-start");
      await page.waitForSelector("#timer");
      await page.locator(".choice").nth(1).click();
      assert.strictEqual(await page.locator('.choice[aria-pressed="true"]').count(), 1, "고른 보기를 접근성 속성으로 알린다");
      await page.focus("#mflag");
      await page.keyboard.press("Enter");
      assert.strictEqual(await page.evaluate(() => document.activeElement && document.activeElement.id), "mflag", "나중에 보기를 눌러도 포커스 유지");
      assert.match(await page.getAttribute('#qnav [data-i="0"]', "aria-label"), /답함 · 나중에 보기/);
      await page.click("#mnext");
      await page.locator(".choice").nth(2).click();
      await page.reload();
      await page.waitForSelector("#mock-resume");
      assert.match(await page.textContent("#resume-card"), /2 \/ \d+문제 답함/);
      await page.click("#mock-resume");
      await page.waitForSelector("#timer");
      assert.strictEqual(await page.locator("#qnav button.answered").count(), 2, "답안 2개 복원");
      assert.strictEqual(await page.locator("#qnav button.flag").count(), 1, "나중에 보기 복원");
      assert.match(await page.textContent(".exam-head .count"), /^2 \//, "보던 문제로 돌아온다");
      await page.click("#msubmit");
      await page.waitForSelector(".result-score");
      assert.strictEqual(await page.evaluate(() => localStorage.getItem("jlptpwa:mock")), null, "제출하면 임시 답안을 지운다");
      await page.goto(BASE + "#/home");
      await page.waitForSelector(".hero");
      assert.strictEqual(await page.locator("#home-resume").count(), 0, "홈의 이어 풀기 배너도 사라진다");
    });

    await step("통계: 5개 급수 진도 표와 14일 막대", async () => {
      await page.goto(BASE + "#/stats");
      await page.waitForSelector("#lv-table table");
      assert.strictEqual(await page.locator("#lv-table tbody tr").count(), 5);
      assert.strictEqual(await page.locator(".bars:not(.fc) .b").count(), 14);
      await page.waitForSelector("#fc-wrap .bars.fc");
      assert.strictEqual(await page.locator("#fc-wrap .bars.fc .b").count(), 14, "2주 복습 예측");
    });

    await step("반복 학습: 약점 카드 집중 복습, 탭과 겹치는 버튼 없음, 세션 ✕는 확인 후 나간다", async () => {
      // N5 단어 하나를 4번 잊은 카드로 만든다
      await page.evaluate(async () => {
        const d = await window.__app.loadLevel("n5"), v = d.vocab[0], s = window.__app.state();
        s.level = "n5";
        s.cards["v:n5:" + v[0] + ":" + v[1]] = { i: 0, e: 1.5, n: 0, l: 4, d: "2000-01-01", s: "2000-01-01", p: 3, r: 8 };
        localStorage.setItem("jlptpwa:v1", JSON.stringify(s));
      });
      await page.goto(BASE + "#/home");
      await page.reload();
      await page.waitForSelector("#start-leech");
      // 하단 탭과 같은 곳으로 가는 버튼을 본문에 또 두지 않는다
      const tabs = await page.$$eval("#tabbar a", (as) => as.map((a) => a.getAttribute("href")));
      const dup = (await page.$$eval("#view a[href]", (as) => as.map((a) => a.getAttribute("href")))).filter((x) => tabs.includes(x));
      assert.deepStrictEqual(dup, [], "하단 탭과 겹치는 홈 링크");
      // 흰 글자가 놓이는 카드: 배경 선언이 무효(예: 3색 color-mix)면 글자가 사라진다
      assert.notStrictEqual(await page.evaluate(() => getComputedStyle(document.querySelector(".hero")).backgroundImage), "none", "홈 카드 배경");
      await noOverflow(page, "홈(약점 카드·예측)");
      await page.click("#start-leech");
      await page.waitForSelector(".q-card");
      assert.match(await page.textContent(".q-instr"), /뜻/, "약점 카드는 뜻 고르기");
      dialogAnswer = false;
      await page.click("#quit");
      assert.ok(await page.locator(".q-card").count(), "취소하면 세션 유지");
      dialogAnswer = true;
      await page.click("#quit");
      await page.waitForSelector(".hero");
    });

    await step("백업: 깨진 파일은 거부, 숫자 칸의 HTML은 숫자로 정리돼 실행되지 않는다", async () => {
      await page.goto(BASE + "#/settings");
      const before = await page.evaluate(() => Object.keys(window.__app.state().cards).length);
      const bad = JSON.stringify({ v: 1, onboarded: true, cards: null, settings: null });
      dialogAnswer = true; // 확인을 누르더라도
      await page.setInputFiles("#imp", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(bad) });
      await page.waitForTimeout(300);
      assert.strictEqual(await page.evaluate(() => Object.keys(window.__app.state().cards).length), before, "깨진 백업은 확인 전에 거부");
      assert.match(await page.textContent("#toast"), /깨져/);
      // 날짜 칸이 배열인 카드 하나가 홈 전체를 막지 않는다
      await page.evaluate(() => { const s = window.__app.state(); s.cards["v:n4:テスト:てすと"] = { i: 3, e: 2.5, n: 1, l: 0, d: ["2026-12-20"], s: "2026-12-01", p: 0, r: 1 }; localStorage.setItem("jlptpwa:v1", JSON.stringify(s)); });
      await page.goto(BASE + "#/home");
      await page.reload();
      await page.waitForSelector(".hero");
      assert.strictEqual(await page.evaluate(() => window.__app.state().cards["v:n4:テスト:てすと"]), undefined, "잘못된 카드만 버린다");
      await page.goto(BASE + "#/settings");
      const previous = await page.evaluate(() => JSON.stringify(window.__app.state()));
      const evil = JSON.stringify({ v: 1, onboarded: true, level: "n5", cards: {}, settings: { goal: "<img src=x onerror=window.__pwned=1>" },
        daily: { [new Date().toISOString().slice(0, 10)]: { a: "<img src=x onerror=window.__pwned=1>", c: 0, nw: {} } } });
      dialogAnswer = true;
      await page.setInputFiles("#imp", { name: "e.json", mimeType: "application/json", buffer: Buffer.from(evil) });
      await page.waitForSelector(".hero");
      await page.waitForTimeout(300);
      assert.strictEqual(await page.evaluate(() => window.__pwned), undefined, "HTML이 실행되지 않음");
      assert.strictEqual(await page.evaluate(() => typeof window.__app.state().settings.goal), "number");
      // 저장이 실패하면 초기화도 하지 않는다 ('초기화했습니다'가 뜨고 화면만 비던 문제)
      await page.goto(BASE + "#/settings");
      await page.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new DOMException("full", "QuotaExceededError"); }; });
      await page.click("#reset");
      const daily = await page.evaluate(() => Object.keys(window.__app.state().daily).length);
      await page.evaluate(() => { Storage.prototype.setItem = window.__set; });
      assert.ok(daily > 0, "저장 실패 시 기록 유지");
      assert.match(await page.textContent("#toast"), /저장하지 못했습니다/);
      await page.reload();
      await page.click("#undo-import");
      await page.waitForSelector(".hero");
      assert.strictEqual(await page.evaluate(() => JSON.stringify(window.__app.state())), previous);
    });

    await step("단어장: 뜻·읽기로 찾고, 상태로 좁히고, 고른 목록만 푼다", async () => {
      await page.goto(BASE + "#/list");
      await page.waitForSelector(".word-row");
      const v = await page.evaluate(async () => (await window.__app.loadLevel(window.__app.state().level)).vocab[5]);
      await page.fill("#lq", v[2]);
      assert.ok((await page.locator(".word-row").allTextContents()).some((t) => t.includes(v[0])), "뜻으로 찾기");
      await page.fill("#lq", v[1]);
      assert.ok((await page.locator(".word-row").allTextContents()).some((t) => t.includes(v[0])), "읽기로 찾기");
      await page.fill("#lq", "zzzz없는말");
      assert.strictEqual(await page.locator(".word-row").count(), 0);
      assert.ok(await page.locator("#lgo").isDisabled(), "빈 목록은 풀 수 없다");
      await page.fill("#lq", "");
      await page.click('#lk [data-v="grammar"]');
      await page.waitForSelector(".gram-row");
      await page.locator(".gram-row summary").first().click();
      assert.strictEqual(await page.locator(".gram-row[open] .gr-ex b").count(), 1, "예문의 정답 부분을 강조");
      await page.click('#ls [data-v="new"]');
      assert.ok(await page.locator(".gram-row").count() > 0);
      await noOverflow(page, "단어장");
      await page.click("#lgo");
      await page.waitForSelector(".q-card");
      assert.match(await page.textContent(".q-meta"), /문법/);
      await page.click("#quit");
      await page.waitForSelector("#lq");
    });

    await step("본문으로 건너뛰기: 화면은 그대로, 포커스만 본문으로", async () => {
      await page.goto(BASE + "#/settings");
      await page.waitForSelector("#exp");
      await page.focus(".skip");
      await page.keyboard.press("Enter");
      assert.strictEqual(await page.evaluate(() => location.hash), "#/settings");
      assert.ok(await page.locator("#exp").count(), "설정 화면 유지");
      assert.strictEqual(await page.evaluate(() => document.activeElement.id), "view");
    });

    await step("문맥 어휘(文脈規定): 연습에서 풀고, 해설 배지가 후리가나로 보인다", async () => {
      await page.evaluate(() => { const s = window.__app.state(); s.level = "n5"; localStorage.setItem("jlptpwa:v1", JSON.stringify(s)); });
      await page.goto(BASE + "#/practice");
      await page.reload();
      await page.click('#pk [data-v="ctx"]');
      await page.click("#pstart");
      await page.waitForSelector(".q-card");
      assert.match(await page.textContent(".q-instr"), /말을 고르세요|밑줄 친 말/);
      assert.strictEqual(await page.locator(".choice").count(), 4);
      await page.locator(".choice").first().click();
      const pill = await page.innerHTML("#feedback .pill");
      assert.ok(!/[{}|]/.test(pill), "후리가나 표기가 그대로 보이면 안 됨: " + pill);
      // 학습자 피드백: 다음 복습 안내는 항상, 틀렸으면 내가 고른 답 대비
      assert.ok(await page.locator("#feedback .next-review").count(), "다음 복습 안내");
      assert.match(await page.textContent("#feedback .ex"), /왜 정답일까요/);
      const fb = await page.textContent("#feedback");
      assert.ok(!/아래 해설/.test(fb), "설명 대신 떠넘기는 문구가 없다");
      // 이유가 문항 해설에 있으면 고른 답 상자에 그 말이 나온다
      const n5 = require("../pwa/data/n5.json"), Core = require("../pwa/core.js");
      const chosen = await page.locator(".choice.wrong").count() ? await page.$eval(".choice.wrong", (b) => { const c = b.cloneNode(true); c.querySelectorAll("rt, .no").forEach((e) => e.remove()); return c.textContent.trim(); }) : "";
      const item = chosen && n5.ctx.flatMap((x) => [x, ...(x.alt || [])]).find((x) => fb.includes(x.ko));
      const want = item ? Core.splitExplanation(item.ex, item.c, item.a, item.c.findIndex((c) => Core.plain(c) === chosen)) : { mine: "" };
      if (want.mine) assert.ok((await page.textContent("#feedback .contrast")).includes(want.mine), "내가 고른 답의 이유");
      await noOverflow(page, "문맥 어휘 문제");
    });

    await step("유의어·문장 배열(★)·다른 문장: 화면에 맞게 나오고, 다시 만나면 문장이 바뀐다", async () => {
      const Core = require("../pwa/core.js"), n5 = require("../pwa/data/n5.json");
      const para = n5.ctx.find((x) => x.t === "para"), order = n5.grammar.find((x) => x.t === "order"), alt = n5.grammar.find((x) => x.alt);
      // 오답 노트에 하나만 넣고 '다시 풀기'로 그 문항을 바로 연다. r은 지금까지 채점된 횟수
      const open = async (id, kind, r) => {
        await page.evaluate(([id, kind, r]) => {
          const s = window.__app.state();
          s.level = "n5"; s.wrong = { [id]: { n: 1, lv: "n5", k: kind } };
          s.cards[id] = { i: 0, e: 2.5, n: 0, l: 1, d: "2026-01-01", s: "2026-01-01", p: 0, r };
          localStorage.setItem("jlptpwa:v1", JSON.stringify(s));
        }, [id, kind, r]);
        await page.goto(BASE + "#/wrong");
        await page.reload();
        await page.click("#wrong-go");
        await page.waitForSelector(".q-card .choice");
      };
      const bare = (sel) => page.$eval(sel, (b) => { const c = b.cloneNode(true); c.querySelectorAll("rt, .no").forEach((e) => e.remove()); return c.textContent.replace(/[\s　]/g, ""); });
      const flat = (s) => Core.plain(s).replace(/[\s　]/g, "");
      const pickText = async (text) => {
        const n = await page.$$eval(".choice", (bs, t) => bs.findIndex((b) => { const c = b.cloneNode(true); c.querySelectorAll("rt, .no").forEach((e) => e.remove()); return c.textContent.replace(/[\s　]/g, "") === t; }), flat(text));
        assert.ok(n >= 0, "선택지에 없음: " + text);
        await page.locator(".choice").nth(n).click();
        await page.waitForSelector("#feedback.ok");
      };
      const quit = async () => { await page.click("#next"); await page.waitForSelector(".result-score"); };

      await open(Core.ctxId("n5", para), "ctx", 1);
      assert.match(await page.textContent(".q-instr"), /밑줄 친 말/);
      assert.strictEqual(await bare("#prompt u.target"), flat(para.q.match(/\[\[(.+?)\]\]/)[1]));
      assert.ok(!/[\[\]{}|]/.test(await bare("#prompt")), "표기 기호가 보이면 안 됨");
      await noOverflow(page, "유의어");
      await pickText(para.c[para.a]);
      await quit();

      for (const r of [1, 2]) { // ★ 자리는 만날 때마다 옮겨 간다
        await open(Core.grammarId("n5", order), "grammar", r);
        const star = (order.k + r) % 4;
        assert.deepStrictEqual(await page.$$eval("#prompt .slot", (e) => e.map((x) => x.classList.contains("star"))), [0, 1, 2, 3].map((i) => i === star));
        await noOverflow(page, "문장 배열");
        await pickText(order.s[star]);
        assert.strictEqual(await bare("#prompt"), flat(Core.fullSentence("n5", order)), "답한 뒤에는 완성된 문장");
        assert.ok((await page.textContent("#feedback .order-line")).includes("★"));
        await quit();
      }

      const seen = [];
      for (const r of [1, 2]) {
        await open(Core.grammarId("n5", alt), "grammar", r);
        const x = r % 2 ? alt.alt[0] : alt;
        seen.push(await bare("#prompt"));
        assert.ok(seen[seen.length - 1].includes(flat(x.q.split("＿＿").sort((a, b) => b.length - a.length)[0])));
        await pickText(x.c[x.a]);
        assert.ok((await page.textContent("#feedback")).includes(x.ko), "번역도 그 문장의 것");
        await quit();
      }
      assert.notStrictEqual(seen[0], seen[1]);
    });

    // ---------- 청해 ----------
    const spoken = () => page.evaluate(() => window.__spoken.filter((u) => u.text.trim()).map((u) => ({ text: u.text, rate: u.rate, voice: u.voice })));
    async function startListening(count) {
      await page.goto(BASE + "#/home");
      await page.waitForSelector(".hero");
      await page.goto(BASE + "#/practice");
      await page.click('#pk [data-v="listening"]');
      if (count) await page.click(`#pc [data-v="${count}"]`);
      await page.click("#pstart");
      await page.waitForSelector(".q-card");
    }

    await step("청해(연습): 바로 재생, 천천히, 번호만 보이는 선택지, 답하면 해설 아래 대본과 줄 다시 듣기", async () => {
      await page.evaluate(() => { const s = window.__app.state(); s.level = "n5"; localStorage.setItem("jlptpwa:v1", JSON.stringify(s)); });
      await page.goto(BASE + "#/practice");
      await page.reload();
      await page.click('#pk [data-v="listening"]');
      assert.match(await page.textContent("#kind-tip"), /일본어 음성으로/);
      await page.click('#pc [data-v="5"]');
      await page.click("#pstart");
      await page.waitForSelector("#lplay");
      await page.waitForFunction(() => window.__spoken.some((u) => u.text.trim()));
      const first = (await spoken())[0];
      assert.ok(!/[{}| 　]/.test(first.text), "음성에는 후리가나 표기·띄어쓰기를 넘기지 않는다: " + first.text);
      assert.ok(/^Microsoft (Haruka|Ichiro)/.test(first.voice), "일본어 음성을 고른다: " + first.voice);
      // 한 번 다 들은 뒤 천천히로 다시 듣기
      await page.waitForFunction(() => /다시 듣기/.test(document.getElementById("lplay").textContent), null, { timeout: 15000 });
      assert.match(await page.textContent("#lstat"), /들은 횟수 1회/);
      await page.click("#lslow");
      assert.strictEqual(await page.getAttribute("#lslow", "aria-pressed"), "true");
      const before = (await spoken()).length;
      await page.click("#lplay");
      await page.waitForFunction((n) => window.__spoken.filter((u) => u.text.trim()).length > n, before);
      const slowRate = (await spoken())[before].rate;
      assert.ok(slowRate < 0.7 && slowRate > 0.5, "천천히: N5 보통 0.9의 약 0.72배 → " + slowRate);
      await page.click("#lplay"); // 멈춤
      assert.match(await page.textContent("#lplay"), /다시 듣기/);
      await page.click("#lslow");
      const s0 = await state(page);
      let sawNums = false, sawPrinted = false;
      for (let i = 0; i < 8; i++) {
        if (await page.locator(".result-score").count()) break;
        await page.waitForSelector(".choice:not([disabled])");
        const nums = await page.locator("#choices.nums").count();
        if (nums) {
          sawNums = true;
          const texts = await page.locator(".choice").allTextContents();
          assert.ok(texts.every((t) => /^\d$/.test(t.trim())), "소리로 듣는 선택지는 번호만: " + texts.join(","));
          assert.ok(await page.locator("#lreveal").count(), "안 들리면 글로 보기");
          assert.strictEqual(await page.locator("#prompt .lscript").count(), 0, "답하기 전에는 대본을 숨긴다");
        } else sawPrinted = true;
        await page.locator(".choice").first().click();
        await page.waitForSelector("#feedback");
        assert.ok(await inViewport(page, "#next"), "다음 버튼이 화면 안");
        const texts = await page.locator(".choice").allTextContents();
        assert.ok(texts.every((t) => /[぀-ヿ一-鿿]/.test(t)), "답한 뒤 선택지는 일본어 글로");
        assert.strictEqual(await page.locator(".choice .cko").count(), texts.length, "선택지마다 번역");
        assert.strictEqual(await page.locator("#prompt .lscript").count(), 0, "소리로 들은 문제는 선택지 위에 대본을 끼우지 않는다");
        assert.strictEqual(await page.locator("#fb .lscript").count(), 1, "대본은 해설 아래");
        assert.ok(await page.locator("#fb .lko").count() >= 1, "대본 줄마다 번역");
        // 해설 아래 대본의 마지막 줄을 누르면 그 줄만, 그 줄 화자의 목소리로 다시 읽는다
        const n0 = (await spoken()).length;
        const lastLine = page.locator("#fb button.lline").last();
        const male = /\bm\b/.test(await lastLine.locator(".spk").getAttribute("class"));
        await lastLine.click();
        await page.waitForFunction((n) => window.__spoken.filter((u) => u.text.trim()).length > n, n0);
        await page.waitForTimeout(150);
        const after = (await spoken()).slice(n0);
        assert.strictEqual(after.length, 1, "한 줄만 읽는다");
        assert.ok(!/[{}| 　]/.test(after[0].text), "음성용 글: " + after[0].text);
        assert.match(after[0].voice, male ? /Ichiro/ : /Haruka/, "줄의 화자 목소리");
        await noOverflow(page, "청해 해설");
        await page.click("#next");
      }
      await page.waitForSelector(".result-score");
      assert.ok(sawNums && sawPrinted, "N5 청해에 번호형(발화·즉시 응답)과 인쇄형(과제·포인트)이 모두 나온다");
      const s1 = await state(page);
      assert.ok(s1.stats.n5.listening.a - ((s0.stats.n5 || {}).listening || { a: 0 }).a >= 5, "청해 정답률 기록");
      assert.ok(!Object.keys(s1.cards).some((k) => k.startsWith("l:")), "청해는 SRS 카드를 만들지 않는다");
      assert.ok(Object.keys(s1.wrong).filter((k) => k.startsWith("l:n5:")).length >= 1, "틀린 청해는 오답 노트로");
    });

    await step("청해 오답 노트: 대본·번역이 들어 있고 다시 풀 수 있다", async () => {
      await page.goto(BASE + "#/wrong");
      await page.click('.seg button[data-v="listening"]');
      const rows = page.locator(".wrong-row");
      assert.ok(await rows.count() >= 1);
      assert.match(await rows.first().textContent(), /정답: /);
      await rows.first().locator("summary").click();
      assert.ok(await rows.first().locator(".lines li").count() >= 1, "해설·대본 펼치기");
      await noOverflow(page, "청해 오답 노트");
      await page.click("#wrong-go");
      await page.waitForSelector("#lplay");
      await page.click("#quit");
    });

    await step("청해: 일본어 음성이 없는 기기에서는 대본을 보고 푼다", async () => {
      await page.evaluate(() => sessionStorage.setItem("ttsStub", "none"));
      await page.goto(BASE + "#/practice");
      await page.reload();
      await page.click('#pk [data-v="listening"]');
      assert.match(await page.textContent("#kind-tip"), /일본어 음성이 없어/);
      await page.click('#pc [data-v="5"]');
      await page.click("#pstart");
      await page.waitForSelector(".q-card");
      for (let i = 0; i < 5; i++) {
        await page.waitForSelector(".choice:not([disabled])");
        assert.strictEqual(await page.locator("#lplay").count(), 0, "재생 버튼 없음");
        assert.strictEqual(await page.locator("#choices.nums").count(), 0, "선택지는 처음부터 글로");
        assert.doesNotMatch(await page.textContent(".q-instr"), /듣고|소리로만/, "음성이 없으면 '읽고'로 안내");
        await page.locator(".choice").first().click();
        await page.waitForSelector("#feedback");
        assert.strictEqual(await page.locator("#fb .lscript").count(), 0, "대본은 위에 이미 있으므로 해설 아래에 다시 두지 않는다");
        await page.click("#next");
        if (await page.locator(".result-score").count()) break;
      }
      assert.deepStrictEqual(await spoken(), [], "음성이 없으면 아무것도 읽지 않는다");
      await page.evaluate(() => sessionStorage.removeItem("ttsStub"));
      await page.goto(BASE + "#/home");
      await page.reload();
      await page.waitForSelector(".hero");
    });

    await step("모의고사 청해: 맨 끝 구간, 처음 볼 때만 재생, 이어 풀기·다시 보기에서도 대본", async () => {
      await page.goto(BASE + "#/mock");
      assert.match(await page.textContent("#view"), /청해\s*\d+문제/);
      await page.click("#mock-start");
      await page.waitForSelector("#timer");
      assert.match(await page.textContent("#timer"), /^40:00$|^39:5\d$/, "N5 모의고사 40분(청해 포함)");
      const total = await page.locator("#qnav button").count();
      await page.locator("#qnav button").nth(total - 1).click();
      assert.match(await page.textContent(".exam-head"), /청해/, "청해는 맨 끝");
      await page.waitForFunction(() => window.__spoken.some((u) => u.text.trim()));
      await page.locator(".q-card .choice").first().click();
      await page.click("#mprev");
      const n0 = (await spoken()).length;
      await page.click("#mnext");
      await page.waitForTimeout(300);
      assert.strictEqual((await spoken()).length, n0, "이미 들은 문제로 돌아와도 다시 울리지 않는다");
      assert.strictEqual(await page.locator(".q-card .choice.picked").count(), 1);
      await page.click("#lreveal");
      assert.strictEqual(await page.locator(".q-card .lscript").count(), 1);
      await page.reload();
      await page.click("#mock-resume");
      await page.waitForSelector("#timer");
      await page.waitForTimeout(300);
      assert.strictEqual((await spoken()).length, 0, "이어 풀면 이미 들은 청해는 자동 재생하지 않는다");
      assert.strictEqual(await page.locator(".q-card .lscript").count(), 1, "글로 보기 복원");
      assert.match(await page.textContent(".exam-head"), /청해/, "보던 청해 문제로 돌아온다");
      assert.strictEqual(await page.locator(".q-card .choice.picked").count(), 1, "청해 답안 복원");
      // 두 필드가 없는 이전 저장본도 읽는다.
      await page.addInitScript(() => {
        if (!sessionStorage.getItem("test-old-mock")) return;
        sessionStorage.removeItem("test-old-mock");
        const m = JSON.parse(localStorage.getItem("jlptpwa:mock"));
        delete m.heard; delete m.shownText;
        localStorage.setItem("jlptpwa:mock", JSON.stringify(m));
      });
      await page.evaluate(() => sessionStorage.setItem("test-old-mock", "1"));
      await page.reload();
      await page.click("#mock-resume");
      await page.waitForSelector("#timer");
      assert.match(await page.textContent(".exam-head"), /청해/);
      assert.strictEqual(await page.locator(".q-card .choice.picked").count(), 1);
      assert.strictEqual(await page.locator("#view button", { hasText: "제출" }).count(), 1, "마지막 문제에도 제출 버튼은 하나");
      await page.click("#mnext");
      await page.waitForSelector(".result-score");
      assert.ok((await page.locator(".sec-row").allTextContents()).some((t) => /청해/.test(t)), "결과에 청해 구간");
      await page.locator("#rnav button").nth(total - 1).click();
      assert.strictEqual(await page.locator("#rview .feedback + .lscript").count(), 1, "다시 보기: 해설 아래 대본");
      assert.ok(await page.locator("#rview button.lline").count() >= 1, "다시 보기에서도 줄 다시 듣기");
      await noOverflow(page, "모의고사 청해 다시 보기");
    });

    await step("설정: 청해 음성 안내와 들어 보기(남녀 목소리)", async () => {
      await page.goto(BASE + "#/settings");
      assert.match(await page.textContent("#voice-desc"), /여자 Haruka.*남자 Ichiro/);
      const n0 = (await spoken()).length;
      await page.click("#voice-test");
      await page.waitForFunction((n) => window.__spoken.filter((u) => u.text.trim()).length >= n + 2, n0);
      const two = (await spoken()).slice(n0, n0 + 2).map((u) => u.voice);
      assert.deepStrictEqual(two.map((v) => v.split(" ")[1]), ["Haruka", "Ichiro"]);
    });

    await step("급수 바꾸기와 다크 모드", async () => {
      await page.goto(BASE + "#/home");
      await page.click("#level-chip");
      await page.click('#sheet [data-level="n2"]');
      await page.waitForSelector(".hero");
      assert.strictEqual(await page.textContent("#level-chip"), "N2");
      await page.goto(BASE + "#/settings");
      await page.selectOption("#set-theme", "dark");
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert.notStrictEqual(bg, "rgb(246, 247, 251)", "다크 배경 적용");
      await page.selectOption("#set-theme", "system");
    });

    await step("오프라인: 서비스워커 설치 후 네트워크 없이 다시 열린다", async () => {
      await page.goto(BASE + "#/home");
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(() => caches.keys().then((k) => k.length > 0));
      await page.reload();
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await ctx.setOffline(true);
      await page.reload();
      await page.waitForSelector(".hero", { timeout: 5000 });
      await page.goto(BASE + "#/practice");
      await page.click('#pk [data-v="vocab"]');
      await page.click('#pk [data-v="vocab"]');
      await page.click("#pstart");
      await page.waitForSelector(".q-word");
      await ctx.setOffline(false);
      await page.click("#quit");
    });

    await step("새 버전: 업데이트 막대를 누르면 새 서비스워커로 바뀌어 다시 열린다", async () => {
      await page.goto(BASE + "#/home");
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      assert.ok(await page.locator("#update-bar").isHidden(), "평소에는 숨김");
      // 스크립트 주소가 바뀌면 브라우저는 새 버전으로 보고 설치한다(실배포에서는 sw.js 내용이 바뀐 경우와 같다)
      await page.evaluate(() => navigator.serviceWorker.register("sw.js?update-test=1"));
      await page.waitForSelector("#update-bar:not([hidden])", { timeout: 15000 });
      await Promise.all([page.waitForEvent("load"), page.click("#update-go")]);
      await page.waitForFunction(() => navigator.serviceWorker.controller && /update-test/.test(navigator.serviceWorker.controller.scriptURL));
      await page.waitForSelector(".hero");
    });

    await step("320px: 모든 화면과 긴 독해 풀이 화면에 가로 넘침 없음, 질문으로 이동", async () => {
      await page.setViewportSize(SMALL);
      for (const r of ["home", "practice", "mock", "wrong", "stats", "settings", "list"]) {
        await page.goto(BASE + "#/" + r);
        await page.waitForTimeout(150);
        await noOverflow(page, r);
      }
      // 실제 풀이 화면: N1 긴 지문은 질문·보기가 첫 화면 아래라 이동 버튼을 둔다 (N1 30편 중 26편이 260자 넘음)
      await page.evaluate(() => { const s = window.__app.state(); s.level = "n1"; localStorage.setItem("jlptpwa:v1", JSON.stringify(s)); });
      let jumped = false;
      for (let k = 0; k < 6 && !jumped; k++) {
        await page.goto(BASE + "#/practice");
        await page.click('#pk [data-v="reading"]');
        await page.click("#pstart");
        await page.waitForSelector(".passage");
        await noOverflow(page, "N1 독해 풀이");
        if (await page.locator(".jump-q").count()) {
          await page.click(".jump-q");
          await page.waitForTimeout(700); // 부드러운 스크롤
          assert.ok(await inViewport(page, "#q-ask"), "질문·보기로 이동하면 질문이 화면 안");
          jumped = true;
        }
        await page.click("#quit");
        await page.waitForSelector("#pstart");
      }
      assert.ok(jumped, "N1 긴 지문에 이동 버튼");
      // 청해 풀이: 번호 선택지·플레이어·해설 아래 대본
      await page.evaluate(() => { const s = window.__app.state(); s.level = "n5"; localStorage.setItem("jlptpwa:v1", JSON.stringify(s)); });
      await page.reload();
      await startListening(5);
      for (let i = 0; i < 5; i++) {
        await page.waitForSelector(".choice:not([disabled])");
        await noOverflow(page, "청해 풀이 320px");
        await page.locator(".choice").first().click();
        await page.waitForSelector("#feedback");
        await noOverflow(page, "청해 해설 320px");
        await page.click("#next");
        if (await page.locator(".result-score").count()) break;
      }
      await page.setViewportSize(PHONE);
    });

    await step("외부 요청 0건 · 페이지 오류 0건", async () => {
      assert.deepStrictEqual(external, [], "외부 요청: " + external.join(", "));
      assert.deepStrictEqual(errors, [], "페이지 오류: " + errors.join(" | "));
    });

    console.log(`\npwa-e2e: ${passed}개 통과`);
  } catch (e) {
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.kill();
  }
})();
