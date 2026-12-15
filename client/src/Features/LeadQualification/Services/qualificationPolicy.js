export const QUALIFIED_MIN_SCORE = 70;
export const REVIEW_MIN_SCORE = 50;

export const qualificationBands = [
  { status: 'Qualified', range: `${QUALIFIED_MIN_SCORE}–100` },
  { status: 'Needs Review', range: `${REVIEW_MIN_SCORE}–${QUALIFIED_MIN_SCORE - 1}` },
  { status: 'Not Qualified', range: `0–${REVIEW_MIN_SCORE - 1}` },
];

export function scoreBand(score) {
  if (score >= QUALIFIED_MIN_SCORE) return 'high';
  if (score >= REVIEW_MIN_SCORE) return 'medium';
  return 'low';
}

export function matchesScoreRange(score, range) {
  if (range === qualificationBands[0].range) return scoreBand(score) === 'high';
  if (range === qualificationBands[1].range) return scoreBand(score) === 'medium';
  if (range === qualificationBands[2].range) return scoreBand(score) === 'low';
  return true;
}
