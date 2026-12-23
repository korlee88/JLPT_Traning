// Drives the real UI in jsdom through every screen and fails on any error.
//   cd pro && npm install && npm run smoke
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8").replace(/<script type="module".*?<\/script>/, "");
const dom = new JSDOM(html, { url: "http://localhost/pro/", pretendToBeVisual: true });
const { window } = dom;
const errors = [];
for (const k of ["window", "document", "localStorage", "location", "navigator", "HTMLElement", "Event", "URLSearchParams", "Blob", "getComputedStyle"]) {
  try { globalThis[k] = window[k]; } catch { Object.defineProperty(globalThis, k, { value: window[k], configurable: true }); }
}
window.matchMedia = globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
window.confirm = globalThis.confirm = () => true;
window.scrollTo = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
globalThis.addEventListener = window.addEventListener.bind(window);
globalThis.fetch = async (url) => {
  const p = join(root, String(url).replace(/^\.?\//, ""));
  const body = readFileSync(p, "utf8");
  return { ok: true, json: async () => JSON.parse(body) };
};
const origError = console.error;
console.error = (...a) => { errors.push(a.map(String).join(" ")); origError(...a); };
window.addEventListener("error", (e) => errors.push(String(e.error || e.message)));
process.on("unhandledRejection", (e) => errors.push(String(e && e.stack || e)));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => window.document.querySelector(s);
const $$ = (s) => [...window.document.querySelectorAll(s)];
const text = () => window.document.getElementById("app").textContent;
async function go(hash) { window.location.hash = hash; await sleep(60); }
function click(sel) {
  const el = typeof sel === "string" ? $(sel) : sel;
  if (!el) throw new Error(`missing element ${sel}`);
  el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
}
function expect(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}\n--- screen ---\n${text().slice(0, 600)}`); console.log("ok -", msg); }

await import(pathToFileURL(join(root, "js/main.js")).href);
await sleep(100);

// Onboarding
expect(location.hash === "#/onboarding" && text().includes("목표 급수"), "first run opens onboarding");
click('[data-level="n4"]'); click('[data-goal="5"]'); click("#start"); await sleep(120);
expect(text().includes("오늘의 목표") && text().includes("N4"), "home shows today's goal");

// Cards
click("#go-today"); await sleep(120);
expect($("#flash") && $("#reveal"), "study card shown");
for (let i = 0; i < 12 && $("#flash"); i++) {
  click("#reveal"); await sleep(10);
  click($$("[data-g]")[2]); await sleep(40);
}
expect(text().includes("오늘 카드를 다 봤어요"), "card session finishes after daily limit");
await sleep(300);
const st = JSON.parse(localStorage.getItem("jlptdaily.v1"));
expect(Object.keys(st.levels.n4.cards).length === 5, "5 new cards scheduled");

// Practice
await go("#/practice");
expect(text().includes("문자·어휘") && text().includes("청해"), "practice groups listed");
await go("#/run?mode=smart&count=5");
let answered = 0;
for (let i = 0; i < 12 && $(".choice"); i++) {
  click($$(".choice")[0]); await sleep(40);
  expect($(".explain"), `explanation after answer ${i + 1}`);
  answered++;
  click("#next"); await sleep(40);
}
expect(text().includes("결과") || text().includes("/ "), `practice result after ${answered} answers`);

// Each question type renders
for (const t of ["kanji_reading", "kanji_writing", "context", "synonym", "usage", "grammar", "order", "cloze", "passage", "listen_task", "listen_utterance", "listen_response", "listen_meaning"]) {
  await go(`#/practice`);
  await go(`#/run?types=${t}&count=1`);
  expect($(".choice") && $(".qprompt"), `type ${t} renders`);
  click($$(".choice")[1]); await sleep(30);
  expect($(".explain"), `type ${t} explains`);
}

// Wrong note
await go("#/review");
expect(text().includes("오답") , "review screen");

// Mock (one paper, answer everything)
await go("#/mock");
expect(text().includes("합격선 90/180"), "N4 mock info");
await go("#/exam/n4-mock-a?paper=moji");
click("#go"); await sleep(60);
expect($("#timer"), "timer visible");
let n = 0;
while ($("#nextq") && n < 60) { click($$(".choice")[0]); click("#nextq"); await sleep(25); n++; }
expect(n === 28 && text().includes("모의고사 결과"), `mock paper submitted after ${n} items`);
click($$("#rv [data-n]")[0]); await sleep(20);
expect($("#rv-box .explain"), "mock review explains");

// Full N3 mock scores sections
await go("#/settings"); click('[data-level="n3"]'); await sleep(40);
await go("#/");
expect(text().includes("N3"), "N3 home");
await go("#/exam/n3-mock-1");
for (let paper = 0; paper < 3; paper++) {
  click("#go"); await sleep(40);
  let k = 0;
  while ($("#nextq") && k < 80) { click("#nextq"); await sleep(10); const ok = $('.modal [data-a="1"]'); if (ok) { click(ok); await sleep(20); } k++; }
}
expect(text().includes("아직 불합격권"), "empty N3 mock fails");
await sleep(300);
const n3 = JSON.parse(localStorage.getItem("jlptdaily.v1")).levels.n3;
expect(n3.mocks.length === 1 && n3.mocks[0].max === 180, "full mock saved to history");

// Other screens
await go("#/settings"); click('[data-level="n5"]'); await sleep(40);
for (const h of ["#/", "#/cards", "#/words", "#/words?kanji=1", "#/kana", "#/kana?set=katakana&quiz=1", "#/stats", "#/settings", "#/about", "#/mock"]) {
  await go(h);
  expect(text().length > 40, `screen ${h}`);
}
await go("#/exam/n5-mock-a");
expect(text().includes("시작"), "N5 mock intro");

if (errors.length) { console.log(errors.join("\n")); process.exit(1); }
console.log("\nAll smoke checks passed.");
process.exit(0);
