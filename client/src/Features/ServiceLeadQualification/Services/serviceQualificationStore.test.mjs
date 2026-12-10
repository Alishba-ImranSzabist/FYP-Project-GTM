import {test} from 'node:test';
import assert from 'node:assert/strict';
import {approve,emptyStore,previewLead,statusFor} from './serviceQualificationStore.js';
test('thresholds',()=>{assert.equal(statusFor(80),'Qualified');assert.equal(statusFor(79),'Needs Review');assert.equal(statusFor(49),'Not Qualified');});
test('approval gate and deduplication',()=>{const lead={id:'a',status:'Qualified',decision:'Pending'};const store={...emptyStore(),history:[{id:'r',campaignId:'c',leads:[lead,{id:'b',status:'Needs Review'}]}]};assert.equal(approve(store,'r','b'),store);const next=approve(store,'r','a');assert.equal(next.pipeline.length,1);assert.equal(next.history[0].leads[0].decision,'Approved');assert.equal(approve(next,'r','a').pipeline.length,1);});
test('missing contact data remains below qualified threshold',()=>{assert.notEqual(previewLead({id:'a'}).status,'Qualified');});
