import {test} from 'node:test';
import assert from 'node:assert/strict';
import {approve,emptyStore,previewLead,statusFor} from './serviceQualificationStore.js';
test('thresholds',()=>{assert.equal(statusFor(70),'Qualified');assert.equal(statusFor(69),'Needs Review');assert.equal(statusFor(49),'Not Qualified');});
test('approval gate and deduplication', () => {
  const lead = { id: 'a', score: 70, status: 'Qualified', decision: 'Pending' };
  const belowThreshold = { id: 'b', score: 69, status: 'Qualified', decision: 'Pending' };
  const store = { ...emptyStore(), history: [{ id: 'r', campaignId: 'c', leads: [lead, belowThreshold] }] };
  assert.equal(approve(store, 'r', 'b'), store);
  const next = approve(store, 'r', 'a');
  assert.equal(next.pipeline.length, 1);
  assert.equal(next.history[0].leads[0].decision, 'Approved');
  assert.equal(approve(next, 'r', 'a').pipeline.length, 1);
});
test('missing contact data can still qualify when fit meets the threshold',()=>{const lead=previewLead({id:'a',location:'Lahore'});assert.equal(lead.score,70);assert.equal(lead.status,'Qualified');});
