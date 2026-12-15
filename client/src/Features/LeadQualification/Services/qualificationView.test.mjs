import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { readQualificationView, restoreQualificationStep, saveQualificationView } from './qualificationView.js';

function makeStorage() {
  const entries = new Map();
  return { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) };
}

afterEach(() => { delete globalThis.window; });

test('Restores each workspace view and remembers it in a fresh tab', () => {
  globalThis.window = { sessionStorage: makeStorage(), localStorage: makeStorage() };
  const business = { step: 3, campaign: 'campaign', selected: ['business-lead'] };
  const service = { step: -1, campaign: 'service', model: 'fast', aiModel: 'auto', style: 'creative' };
  saveQualificationView('business-user:view', business);
  saveQualificationView('service-user:view', service);
  assert.deepEqual(readQualificationView('business-user:view'), business);
  assert.deepEqual(readQualificationView('service-user:view'), service);
  window.sessionStorage = makeStorage();
  assert.deepEqual(readQualificationView('business-user:view'), business);
  assert.deepEqual(readQualificationView('service-user:view'), service);
  assert.deepEqual(readQualificationView('another-user:view'), {});
});

test('Navigation is restored for both roles while a run is active', () => {
  for (const firstStep of [0, -1]) {
    const running = { firstStep, phase: 'running', hasResult: false };
    for (const step of [firstStep, 0, 1, 2, 3]) assert.equal(restoreQualificationStep(step, running), step);
    assert.equal(restoreQualificationStep(undefined, running), 1);
    assert.equal(restoreQualificationStep(1, { ...running, phase: 'idle' }), 3);
    assert.equal(restoreQualificationStep(99, { ...running, phase: 'idle' }), firstStep);
  }
});
