import { hasMeaningfulText } from "../../utils/wizardValidation.js";

const noisyText = /[?!="'\[\]{}<>|\\~^_*#;:]{3,}|[^\p{L}\p{M}\p{N}\s.,'’&()+/–—-]/u;
const repeatedWord = /(?:^|[^\p{L}])(\p{L})\1{3,}(?=$|[^\p{L}])/iu;

export const validSearchTerm = (value) =>
  hasMeaningfulText(value) && !noisyText.test(value) && !repeatedWord.test(value);

export const validAudienceDescription = (value) =>
  !value || hasMeaningfulText(value, 5) && !noisyText.test(value) && !repeatedWord.test(value);

const normalize = (value) => value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function validPakistanLocation(value, cityNames) {
  const parts = value.split(",").map((part) => part.trim());
  if (/^(?:pakistan|pk)$/i.test(parts.at(-1))) parts.pop();
  return parts.length > 0 && cityNames.has(normalize(parts.at(-1))) &&
    parts.every((part) => /^[\p{L}\p{M}\p{N}\s.'’/&()-]+$/u.test(part) &&
      (validSearchTerm(part) || /^[a-z]-?\d{1,2}(?:\/\d)?$/i.test(part)));
}

export function pakistanCitySet(names) {
  return new Set(names.map(normalize));
}
