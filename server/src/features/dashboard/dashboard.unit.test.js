import test from 'node:test';
import assert from 'node:assert/strict';
import { periods } from './dashboard.service.js';

for (const days of [7, 30, 90]) {
  test(`Dashboard ${days}-day date range and 12-week chart use exact elapsed time`, () => {
    const now = new Date('2026-12-23T15:00:00Z');
    const { start, chartStart, now: end } = periods(days, now);
    assert.equal(end.getTime(), now.getTime());
    assert.equal(end - start, days * 86400000);
    assert.equal(end - chartStart, 12 * 7 * 86400000);
    assert.equal(now.toISOString(), '2026-12-23T15:00:00.000Z');
  });
}
