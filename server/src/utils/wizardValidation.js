// Keep this rule aligned in the client and server. Names and short labels may use any script.
export function hasMeaningfulText(value, minLetters = 2) {
  const normalized = value.normalize("NFKC").toLowerCase();
  const letters = normalized.match(/\p{L}/gu) || [];
  if (letters.length < minLetters || new Set(letters).size < 2) return false;
  const compact = normalized.replace(/[^\p{L}\p{N}]/gu, "");
  return !/^(?:asdf+|qwerty+|zxcv+|ty{2,})$/u.test(compact);
}

export const MIN_CAMPAIGN_DAYS = 30;

let languageNames;
const normalizeLanguage = (name) => name.trim().normalize("NFKC").toLowerCase();

// Keep client and server validation aligned. Recognize international and local language names.
export function validServiceLanguages(value) {
  if (!value.trim()) return true;
  if (!languageNames) {
    const names = ["Saraiki", "Seraiki", "Hindko", "Potohari", "Balochi", "Baluchi", "Brahui",
      "Shina", "Balti", "Burushaski", "Khowar", "Pahari", "Pushto", "Farsi", "Mandarin",
      "اردو", "انگریزی", "پنجابی", "پشتو", "سندھی", "بلوچی", "سرائیکی"];
    const english = new Intl.DisplayNames("en", { type: "language", fallback: "none" });
    const alphabet = "abcdefghijklmnopqrstuvwxyz";
    for (const first of alphabet) {
      for (const second of alphabet) {
        const name = english.of(first + second);
        if (name) names.push(name);
      }
    }
    languageNames = new Set(names.map(normalizeLanguage));
  }
  const entries = value.split(/[,،]/).map(normalizeLanguage);
  return entries.every((name) => languageNames.has(name)) && new Set(entries).size === entries.length;
}

export function minimumCampaignEndDate(startDate) {
  const date = new Date(startDate + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + MIN_CAMPAIGN_DAYS);
  return date.toISOString().slice(0, 10);
}

export function isPositiveServiceRate(value) {
  if (/^negotiable$/i.test(value)) return true;
  const match = /^(?:(?:[A-Z]{3}|Rs\.?)\s*|[$€£]\s*)?(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*(?:[-–—]|to)\s*(\d+(?:,\d{3})*(?:\.\d+)?))?(?:\s*(?:per\s+|\/\s*)[\p{L}][\p{L}\p{M} -]*)?$/iu.exec(value);
  if (!match) return false;
  const low = Number(match[1].replaceAll(",", ""));
  const high = match[2] ? Number(match[2].replaceAll(",", "")) : low;
  return Number.isFinite(high) && low > 0 && high >= low;
}
