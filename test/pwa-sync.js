// Run against a test HTTPS server using a disposable SQLite database.
const assert = require("node:assert/strict");
const { createHash, X509Certificate } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { chromium } = require("playwright");

const base = process.argv[2];
const certFile = process.argv[3];
if (!base || !base.startsWith("https://") || !certFile) throw Error("Pass a disposable HTTPS test URL and its TLS certificate path");

async function settings(page) {
  await page.goto(new URL("#/settings", base).href);
  await page.locator("#sync-panel").waitFor();
}

async function authenticate(page, username, mode) {
  await settings(page);
  await page.fill("#sync-user", username);
  await page.fill("#sync-pass", "temporary-test-passphrase");
  const reload = page.waitForEvent("load");
  await page.locator("#sync-form button[value=" + mode + "]").click();
  await reload;
  await page.getByText(username + " 계정", { exact: true }).waitFor();
}

async function backup(page, goal) {
  await page.selectOption("#set-goal", String(goal));
  await page.waitForFunction(() => document.querySelector("#sync-status").textContent === "계정에 백업됐습니다.");
}

async function snapshot(page) {
  return page.evaluate(() => fetch("api/sync", { cache: "no-store" }).then(async response => ({
    status: response.status, data: await response.json()
  })));
}

(async () => {
  const certificate = new X509Certificate(readFileSync(certFile));
  const pin = createHash("sha256").update(certificate.publicKey.export({ type: "spki", format: "der" })).digest("base64");
  const browser = await chromium.launch({
    channel: process.env.JLPT_TEST_BROWSER || "msedge",
    args: ["--ignore-certificate-errors-spki-list=" + pin]
  });
  const options = { viewport: { width: 390, height: 844 } };
  try {
    const device = await browser.newContext(options);
    const second = await browser.newContext(options);
    const other = await browser.newContext(options);
    const phone = await device.newPage();
    const tablet = await second.newPage();
    const guest = await other.newPage();
    for (const page of [phone, tablet, guest]) page.on("dialog", dialog => dialog.accept());
    const username = "test-" + Date.now();
    await phone.goto(base);
    await phone.getByRole("heading", { name: "니혼고 스텝 시작하기" }).waitFor();
    await phone.getByRole("button", { name: "로그인", exact: true }).waitFor();
    await phone.getByRole("button", { name: "가입", exact: true }).waitFor();
    await phone.getByRole("button", { name: "가입 없이 시작" }).click();
    await phone.reload();
    assert.equal(await phone.getByRole("heading", { name: "니혼고 스텝 시작하기" }).count(), 0);
    await settings(guest);
    assert.equal((await snapshot(guest)).status, 401);
    await settings(phone);
    await phone.selectOption("#set-goal", "20");
    await authenticate(phone, username, "register");
    assert.equal(await phone.inputValue("#set-goal"), "20");
    await backup(phone, 50);
    assert.equal((await snapshot(phone)).data.state.settings.goal, 50);
    await authenticate(tablet, username, "login");
    assert.equal(await tablet.inputValue("#set-goal"), "50");

    await phone.waitForFunction(() => !!navigator.serviceWorker.controller);
    const blockApi = route => route.abort("internetdisconnected");
    await device.route("**/api/**", blockApi);
    await device.setOffline(true);
    await phone.selectOption("#set-goal", "10");
    await phone.reload();
    assert.equal(await phone.inputValue("#set-goal"), "10");
    await backup(tablet, 100);
    await device.unroute("**/api/**", blockApi);
    await device.setOffline(false);
    await phone.locator("#sync-remote").waitFor();
    assert.equal(await phone.inputValue("#set-goal"), "10");
    assert.equal((await snapshot(phone)).data.state.settings.goal, 100);
    await phone.click("#sync-remote");
    await phone.waitForFunction(() => window.__app.state().settings.goal === 100);
    await settings(phone);
    assert.equal(await phone.inputValue("#set-goal"), "100");
    await phone.click("#undo-import");
    await phone.waitForFunction(() => window.__app.state().settings.goal === 10);

    // 문항 신고: 로그인 전에는 기기에 남고, 로그인하면 서버로 간 뒤 기기에서 지워진다
    const pending = page => page.evaluate(() => JSON.parse(localStorage.getItem("jlptpwa:reports") || "[]").length);
    const post = (page, body) => page.evaluate(async body => {
      const response = await fetch("api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    }, body);
    const report = { rid: "test-report-1", at: "", ver: "", qid: "l:n5:l5-047", level: "n5", kind: "listening", mode: "point",
      prompt: "", answer: "", picked: "", type: "explain", text: "동기화 테스트 신고" };
    assert.equal((await post(guest, { reports: [report] })).status, 401);
    await guest.evaluate(report => localStorage.setItem("jlptpwa:reports", JSON.stringify([report])), report);
    await guest.reload();
    await guest.waitForTimeout(500);
    assert.equal(await pending(guest), 1);

    await authenticate(guest, username + "-other", "register");
    await guest.waitForFunction(() => localStorage.getItem("jlptpwa:reports") === "[]");
    assert.deepEqual(await post(guest, { reports: [report] }), { status: 200, data: { saved: [report.rid] } });
    for (const bad of [[], [{ ...report, text: "x".repeat(501) }], [{ ...report, rid: "<b>" }], [{ rid: "missing-fields" }]]) {
      assert.equal((await post(guest, { reports: bad })).status, 400);
    }
    const otherState = await snapshot(guest);
    const ownerState = await snapshot(phone);
    assert.equal(otherState.data.state, null);
    assert.notEqual(otherState.data.account.id, ownerState.data.account.id);
    const wrongAccount = await guest.evaluate(async payload => (await fetch("api/sync", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    })).status, { accountId: ownerState.data.account.id, revision: ownerState.data.revision, state: ownerState.data.state });
    assert.equal(wrongAccount, 400);
    await settings(phone);
    const reload = phone.waitForEvent("load");
    await phone.click("#sync-logout");
    await reload;
    assert.equal((await snapshot(phone)).status, 401);
    await phone.getByRole("heading", { name: "다시 로그인" }).waitFor();
    await phone.goto(new URL("#/home", base).href);
    await phone.reload();
    await phone.getByRole("heading", { name: "다시 로그인" }).waitFor();
    assert.equal(await phone.getByRole("navigation", { name: "주요 메뉴" }).isVisible(), false);
    // Simulate upgrading a device that already logged out in the older version.
    await phone.evaluate(() => localStorage.setItem("jlptpwa:account-welcome-dismissed", "true"));
    await phone.reload();
    await phone.getByRole("heading", { name: "다시 로그인" }).waitFor();
    await phone.getByRole("button", { name: "가입 없이 시작" }).click();
    await phone.waitForURL("**/#/home");
    await settings(phone);
    assert.equal(await phone.inputValue("#set-goal"), "20");
    assert.equal((await snapshot(tablet)).status, 200);

    const board = page => page.evaluate(() => fetch("api/leaderboard", { cache: "no-store" }).then(response => response.json()));
    for (const [page, count, nickname] of [[tablet, 8, "학습고래"], [guest, 3, "학습여우"]]) {
      const current = await snapshot(page);
      const { weekStart } = await board(page);
      const saved = await page.evaluate(async ({ current, count, weekStart }) => {
        const state = current.state || window.__app.state();
        state.daily = {
          [weekStart]: { a: count, c: 0, nw: {}, rv: {} },
          [window.Core.addDays(weekStart, -1)]: { a: 90, c: 0, nw: {}, rv: {} }
        };
        return (await fetch("api/sync", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accountId: current.account.id, revision: current.revision, state })
        })).status;
      }, { current: current.data, count, weekStart });
      assert.equal(saved, 200);
      assert.deepEqual((await board(page)).entries, []);
      await page.goto(new URL("#/stats", base).href);
      await page.fill("#rank-nick", nickname);
      await page.getByRole("button", { name: "순위 참여", exact: true }).click();
      await page.locator("#rank-leave").waitFor();
    }
    const ranking = await board(guest);
    assert.deepEqual(ranking.entries, [
      { nickname: "학습고래", total: 8, rank: 1, mine: false },
      { nickname: "학습여우", total: 3, rank: 2, mine: true }
    ]);
    await guest.click("#rank-leave");
    await guest.getByText("순위 참여를 껐습니다.").waitFor();
    assert.equal((await board(tablet)).entries.length, 1);
    console.log("가입·로그인, 계정 분리, 자동 백업, 오프라인, 충돌·복구, 로그아웃, 주간 순위 참여·해제, 문항 신고 전송 통과");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
