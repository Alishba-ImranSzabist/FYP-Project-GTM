import test from 'node:test';
import assert from 'node:assert/strict';
import { preferLocalDraft, draftCreationId } from './wizardDraftRecovery.js';
import { EMPTY_VALUES, validateBudgetAndDates, minimumCampaignEndDate } from '../Features/Campaigns/campaignForm.js';

test('a late autosave response preserves newer local typing', () => {
  const updatedAt = '2026-12-23T10:00:02.000Z';
  const cache = { savedAt: Date.parse('2026-12-23T10:00:01.000Z'), serverUpdatedAt: updatedAt, pending: true };
  assert.equal(preferLocalDraft(cache, updatedAt), true);
  assert.equal(preferLocalDraft({ ...cache, pending: false }, updatedAt), false);
  assert.equal(preferLocalDraft(cache, '2026-12-23T10:00:03.000Z'), false);
  assert.equal(preferLocalDraft(null, updatedAt), false);
});

test('creation ID is a valid unique MongoDB object ID', () => {
  const ids = new Set(Array.from({ length: 20 }, draftCreationId));
  assert.equal(ids.size, 20);
  for (const id of ids) assert.match(id, /^[a-f\d]{24}$/);
});

test('an existing campaign may keep its original past start date, while newly selected past dates fail', () => {
  const today = '2026-12-23';
  const startDate = '2026-12-21';
  const values = { ...EMPTY_VALUES, startDate, endDate: today };
  assert.ok(validateBudgetAndDates(values, today).startDate);
  assert.deepEqual(validateBudgetAndDates(values, today, startDate), {});
  assert.ok(validateBudgetAndDates({ ...values, startDate: '2026-12-20' }, today, startDate).startDate);
  assert.equal(minimumCampaignEndDate(startDate, today), today);
  assert.equal(minimumCampaignEndDate(today, today), '2026-12-24');
});
