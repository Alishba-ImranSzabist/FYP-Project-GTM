export const QUALIFIED_MIN_SCORE = 70;
export const REVIEW_MIN_SCORE = 50;

export function qualificationStatus(score) {
  if (score >= QUALIFIED_MIN_SCORE) return "Qualified";
  if (score >= REVIEW_MIN_SCORE) return "Needs Review";
  return "Not Qualified";
}
