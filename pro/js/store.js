// Local-only persistence. Everything lives in this device's localStorage;
// nothing is sent anywhere. Backup = JSON export/import.
import { dayKey, nextExamDate } from "./core.js";

export const STORAGE_KEY = "jlptdaily.v1";
const SCHEMA = 1;

export function defaultState() {
  return {
    schema: SCHEMA,
    createdAt: Date.now(),
    settings: {
      onboarded: false,
      level: "n4",
      dailyNew: 10,
      dailyQuestions: 10,
      furigana: true,
      theme: "system",
      ttsRate: 0.9,
      examDate: nextExamDate(),
      mockHideChoices: true,
    },
    levels: {},
    activity: {},
  };
}

export function levelState(state, level) {
  state.levels[level] ||= { cards: {}, q: {}, mocks: [], newByDay: {} };
  return state.levels[level];
}

export function migrate(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== "object") return base;
  const out = { ...base, ...raw, settings: { ...base.settings, ...(raw.settings || {}) } };
  out.levels = raw.levels && typeof raw.levels === "object" ? raw.levels : {};
  out.activity = raw.activity && typeof raw.activity === "object" ? raw.activity : {};
  out.schema = SCHEMA;
  return out;
}

function safeStorage() {
  // Some embedded or private-mode browsers block localStorage; fall back to memory.
  try { const ls = globalThis.localStorage; ls.setItem("__t", "1"); ls.removeItem("__t"); return ls; }
  catch { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; }
}

export function createStore(storage = safeStorage()) {
  let state;
  try { state = migrate(JSON.parse(storage.getItem(STORAGE_KEY) || "null")); }
  catch { state = defaultState(); }
  let timer = null;
  const listeners = new Set();
  function persist() {
    try { storage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { console.warn("save failed", e); }
  }
  return {
    get: () => state,
    save(now = false) {
      clearTimeout(timer);
      if (now) persist(); else timer = setTimeout(persist, 250);
      listeners.forEach((f) => f(state));
    },
    onChange: (f) => listeners.add(f),
    level: (lv) => levelState(state, lv || state.settings.level),
    logActivity(kind, { correct = null, ms = 0 } = {}) {
      const k = dayKey();
      const a = (state.activity[k] ||= { items: 0, cards: 0, questions: 0, correct: 0, ms: 0 });
      a.items++;
      if (kind === "card") a.cards++;
      if (kind === "question") { a.questions++; if (correct) a.correct++; }
      a.ms += Math.max(0, Math.min(ms, 5 * 60000));
    },
    exportJson: () => JSON.stringify({ app: "jlpt-daily", exportedAt: new Date().toISOString(), state }, null, 1),
    importJson(text) {
      const parsed = JSON.parse(text);
      const next = parsed && parsed.app === "jlpt-daily" ? parsed.state : parsed;
      if (!next || typeof next !== "object" || !next.settings) throw new Error("백업 파일 형식이 아니에요.");
      state = migrate(next);
      persist();
      listeners.forEach((f) => f(state));
    },
    reset() {
      state = defaultState();
      persist();
      listeners.forEach((f) => f(state));
    },
  };
}
