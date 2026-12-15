export function readQualificationView(key) {
  for (const storage of ['sessionStorage', 'localStorage']) {
    try {
      const view = JSON.parse(window[storage].getItem(key));
      if (view && typeof view === 'object' && !Array.isArray(view)) return view;
    } catch {
      // Try the other browser storage when this one is unavailable.
    }
  }
  return {};
}

export function saveQualificationView(key, view) {
  const serialized = JSON.stringify(view);
  for (const storage of ['sessionStorage', 'localStorage']) {
    try {
      window[storage].setItem(key, serialized);
    } catch {
      // The current view remains usable when browser storage is unavailable.
    }
  }
}

export function restoreQualificationStep(savedStep, { firstStep, phase, hasResult }) {
  if (savedStep === 1) return phase === 'idle' ? 3 : 1;
  if (Number.isInteger(savedStep) && savedStep >= firstStep && savedStep <= 3) return savedStep;
  if (phase === 'running' || phase === 'finishing') return 1;
  return hasResult ? 2 : firstStep;
}
