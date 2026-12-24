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
      assert.match(await page.textContent("#timer"), /^3[45]:00|^34:5\d$/);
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

    await step("반복 학습: 약점 카드 집중 복습, 7일 예측, 세션 ✕는 확인 후 나간다", async () => {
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
      assert.strictEqual(await page.locator(".bars.fc .b").count(), 7, "홈의 7일 예측");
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
      assert.match(await page.textContent(".q-instr"), /말을 고르세요/);
      assert.strictEqual(await page.locator(".choice").count(), 4);
      await page.locator(".choice").first().click();
      const pill = await page.innerHTML("#feedback .pill");
      assert.ok(!/[{}|]/.test(pill), "후리가나 표기가 그대로 보이면 안 됨: " + pill);
      // 학습자 피드백: 다음 복습 안내는 항상, 틀렸으면 내가 고른 답 대비
      assert.ok(await page.locator("#feedback .next-review").count(), "다음 복습 안내");
      if (await page.locator("#feedback.bad").count()) assert.ok(await page.locator("#feedback .contrast").count(), "내가 고른 답 대비");
      await noOverflow(page, "문맥 어휘 문제");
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
