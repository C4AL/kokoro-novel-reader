export const defaults = { rate: 1 };

const supertonicLanguages = new Set(
  "en ko ja ar bg cs da de el es et fi fr hi hr hu id it lt lv nl pl pt ro ru sk sl sv tr uk vi".split(" "),
);
const phraseBreak = /[，、；…：,;:—]/u;
const speakable = /[\p{L}\p{N}]/u;

export async function narrationLanguage(text, hint = "") {
  const sample = text.slice(0, 2400);
  const detection = await chrome.i18n.detectLanguage(sample).catch(() => undefined);
  const detected = detection?.languages?.[0]?.language.toLowerCase().split("-")[0];
  const preferred = hint.toLowerCase().split("-")[0];

  const han = sample.match(/\p{Script=Han}/gu)?.length ?? 0;
  const kana = sample.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
  const hangul = sample.match(/\p{Script=Hangul}/gu)?.length ?? 0;
  if (kana && kana >= hangul && (detected === "ja" || kana * 12 >= han)) return "ja";
  if (hangul && (detected === "ko" || hangul * 8 >= han)) return "ko";
  if (han && (detected === "ja" || (preferred === "ja" && !detection?.isReliable))) return "ja";
  if (han) return "zh";
  if (!detection?.isReliable && supertonicLanguages.has(preferred)) return preferred;
  return supertonicLanguages.has(detected) ? detected : "na";
}

export function splitPassage(text, language) {
  const segmenter = new Intl.Segmenter(language === "na" ? undefined : language, { granularity: "sentence" });
  const compact = language === "ja" || language === "ko";
  const limit = language === "zh" ? 78 : compact ? 112 : 210;
  const chunks = [];
  for (const [paragraph, line] of text.split(/\r?\n+/u).entries()) {
    function append(from, to) {
      const raw = line.slice(from, to);
      const part = raw.trim();
      if (speakable.test(part)) chunks.push({ text: part, paragraph, offset: from + raw.indexOf(part) });
    }

    let start = 0;
    for (const { segment, index } of segmenter.segment(line)) {
      const end = index + segment.length;
      if (end - start <= limit) continue;
      if (index > start) {
        append(start, index);
        start = index;
      }
      while (end - start > limit) {
        const cut = phraseEnd(line, start, limit);
        append(start, cut);
        start = cut;
      }
    }
    append(start, line.length);
  }
  return chunks;
}

function phraseEnd(line, start, limit) {
  const end = start + limit;
  const earliest = start + Math.floor(limit * 0.55);
  let space = 0;
  for (let at = end - 1; at >= earliest; at--) {
    if (phraseBreak.test(line[at])) return at + 1;
    if (!space && /\s/u.test(line[at])) space = at + 1;
  }
  if (space) return space;
  const previous = line.charCodeAt(end - 1);
  return previous >= 0xd800 && previous <= 0xdbff ? end - 1 : end;
}

export function clamp(value, min, max, fallback) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}
