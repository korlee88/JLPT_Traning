// Japanese speech through the device's own voice (Web Speech API).
// Works offline on most phones once a Japanese voice is installed.
import { plainText } from "./core.js";

let voice = null;
function pickVoice() {
  if (!("speechSynthesis" in globalThis)) return null;
  const vs = speechSynthesis.getVoices().filter((v) => /^ja(-|_|$)/i.test(v.lang));
  voice = vs.find((v) => /google|kyoko|o-ren|haruka|nanami/i.test(v.name)) || vs[0] || null;
  return voice;
}
if ("speechSynthesis" in globalThis) {
  pickVoice();
  speechSynthesis.addEventListener?.("voiceschanged", pickVoice);
}
export const ttsSupported = () => "speechSynthesis" in globalThis;
export const hasJapaneseVoice = () => !!(voice || pickVoice());

export function stop() {
  if (ttsSupported()) speechSynthesis.cancel();
}
// lines: string or [[speaker, text], ...]. Resolves when finished.
export function speak(lines, { rate = 0.9 } = {}) {
  if (!ttsSupported()) return Promise.resolve(false);
  stop();
  const list = typeof lines === "string" ? [["", lines]] : lines;
  return new Promise((resolve) => {
    let i = 0;
    const next = () => {
      if (i >= list.length) return resolve(true);
      const [who, text] = list[i++];
      const u = new SpeechSynthesisUtterance(plainText(text));
      u.lang = "ja-JP";
      if (voice) u.voice = voice;
      u.rate = rate;
      u.pitch = who === "男" ? 0.8 : who === "女" ? 1.25 : 1;
      u.onend = () => setTimeout(next, 350);
      u.onerror = () => resolve(false);
      speechSynthesis.speak(u);
    };
    next();
  });
}
