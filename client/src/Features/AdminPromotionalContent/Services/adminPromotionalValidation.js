export const validPrompt = c => Boolean(c.systemPrompt.trim() && c.userPrompt.trim() && c.systemPrompt.length <= 4000 && c.userPrompt.length <= 4000);
const validNumber = (value, min, max) => String(value).trim() !== '' && Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;
export const validRules = r => validNumber(r.daily, 1, 50) && validNumber(r.globalDaily, 1, 100) && validNumber(r.regeneration, 0, 10);
