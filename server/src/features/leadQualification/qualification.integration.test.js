import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startQualificationQa, models } from './qualificationQaHarness.js';

test('Qualification validates both workspace flows, recovery, decisions and admin settings', { skip: process.env.QUALIFICATION_INTEGRATION_TEST !== '1', timeout: 90000 }, async () => {
  const qa = await startQualificationQa();
  let release;
  let outstanding;
  try {
    const { BusinessLeadQualificationRun } = await import('./leadQualification.models.js');
    const { business, service, admin, other, campaign, job, businessLeads, listing, scan } = await qa.seed();
    const { call } = qa;
    const businessInput = { runId: String(job._id), leadIds: businessLeads.map(lead => String(lead._id)), model: models.qwen, requestId: 'a'.repeat(24) };
    const serviceInput = { runId: String(scan._id), leadIds: scan.results.slice(0, 2).map(lead => lead.id), style: 'conservative', model: models.gemini, requestId: 'b'.repeat(24) };
    await call(null, '/history', 'GET', undefined, 401);
    await call(admin, '/history', 'GET', undefined, 403);
    await call(business, '/admin/config', 'GET', undefined, 403);
    await call(service, '/admin/logs', 'GET', undefined, 403);
    for (const days of ['0', '1.5', 'bad', '91']) await call(admin, `/admin/logs?days=${days}`, 'GET', undefined, 400);
    for (const invalid of [{ runId: 'bad' }, { leadIds: [] }, { leadIds: ['invalid-id'] }, { leadIds: [businessInput.leadIds[0], businessInput.leadIds[0]] }, { model: 'disabled' }, { style: 'bad' }, { requestId: 'bad' }]) {
      await call(business, '/runs', 'POST', { ...businessInput, ...invalid }, 400);
    }
    await call(other, '/runs', 'POST', businessInput, 404);
    await call(service, '/runs', 'POST', { ...serviceInput, leadIds: [scan.results[2].id] }, 400);
    const { config } = await call(admin, '/admin/config');
    const settings = { Business: [35, 20, 20, 15, 10], Service: [25, 25, 25, 10, 15], enabled: false, instructions: 'Use only saved QA evidence.', expectedVersion: config.version };
    await call(admin, '/admin/config', 'PUT', { ...settings, Business: [50, 50, 5, 0, 0] }, 400);
    const disabled = (await call(admin, '/admin/config', 'PUT', settings)).config;
    await call(admin, '/admin/config', 'PUT', { ...settings, enabled: true }, 409);
    await call(business, '/runs', 'POST', businessInput, 409);
    const enabled = (await call(admin, '/admin/config', 'PUT', { ...settings, enabled: true, expectedVersion: disabled.version })).config;
    assert.equal(qa.calls.length, 0);

    const { SUPPORTED_AI_MODELS } = await import('../aiRecommendations/constants/recommendation.constants.js');
    for (const { id, provider } of SUPPORTED_AI_MODELS) {
      for (const [actor, input] of [[business, businessInput], [service, serviceInput]]) {
        const before = qa.calls.length;
        const { run } = await call(actor, '/runs', 'POST', {
          ...input, requestId: undefined, leadIds: [input.leadIds[1]], model: id,
        }, 201);
        assert.equal(run.status, 'completed');
        assert.equal(run.model, id);
        assert.equal(run.providerModel, id);
        assert.equal(run.leads.length, 1);
        assert.equal(run.leads[0].providerModel, id);
        assert.equal(run.leads[0].criteriaEvidence.length, 5);
        assert.deepEqual(qa.calls.slice(before).map(call => [call.model, call.provider]), [[id, provider === 'gemini' ? 'gemini' : 'qwen']]);
        assert.equal((await call(actor, `/runs/${run.id}`)).run.providerModel, id);
        console.log('QUALIFICATION_MODEL_OK', run.role, id);
        await call(actor, `/runs/${run.id}`, 'DELETE');
      }
    }

    qa.state.mode = 'qwen-outage';
    qa.state.hold = new Promise(resolve => { release = resolve; });
    const callsBeforeOutage = qa.calls.length;
    outstanding = call(business, '/runs', 'POST', businessInput, 201);
    for (let i = 0; i < 100 && !qa.calls.slice(callsBeforeOutage).some(call => call.provider === 'qwen'); i++) await delay(25);
    const pending = (await call(business, `/requests/${businessInput.requestId}`)).run;
    assert.equal(pending.status, 'running');
    assert.deepEqual((await call(business, '/history')).runs, []);
    await call(other, `/requests/${businessInput.requestId}`, 'GET', undefined, 404);
    await call(business, `/runs/${pending.id}`, 'DELETE', undefined, 404);
    assert.equal((await call(business, '/runs', 'POST', businessInput, 201)).run.id, pending.id);
    await call(business, '/runs', 'POST', { ...businessInput, requestId: 'c'.repeat(24) }, 409);
    release();
    qa.state.hold = null;
    const { run: businessRun } = await outstanding;
    assert.equal(businessRun.status, 'completed');
    assert.equal((await call(business, `/requests/${businessInput.requestId}`)).run.id, businessRun.id);
    assert.equal(businessRun.configVersion, enabled.version);
    const high = businessRun.leads.find(lead => lead.name.includes('High'));
    const low = businessRun.leads.find(lead => lead.name.includes('Low'));
    assert.equal(high.status, 'Qualified');
    assert.equal(low.status, 'Not Qualified');
    assert.equal(high.contactVerification.emails[0].status, 'valid');
    assert.equal(high.whatsappAvailable, true);
    assert.equal(high.criteriaEvidence[0].points, 29);
    assert.ok(qa.calls.some(call => call.provider === 'gemini' && call.prompt.approvedCampaignRecommendation && call.prompt.qualificationPolicy.instructions === settings.instructions));
    const before = qa.calls.length;
    assert.equal((await call(business, '/runs', 'POST', businessInput, 201)).run.id, businessRun.id);
    assert.equal(qa.calls.length, before);

    const highDecision = `/runs/${businessRun.id}/leads/${high.id}/decision`;
    const lowDecision = `/runs/${businessRun.id}/leads/${low.id}/decision`;
    await call(other, highDecision, 'PATCH', { decision: 'Approved' }, 404);
    await call(business, highDecision, 'PATCH', { decision: 'Pending' }, 400);
    await call(business, lowDecision, 'PATCH', { decision: 'Approved' }, 409);
    await call(business, lowDecision, 'PATCH', { decision: 'Rejected' });
    await call(business, highDecision, 'PATCH', { decision: 'Approved' });
    await call(business, highDecision, 'PATCH', { decision: 'Approved' });
    await call(business, highDecision, 'PATCH', { decision: 'Rejected' }, 409);
    assert.equal((await call(business, `/lead-pipeline/${campaign._id}`)).leads.length, 1);

    qa.state.mode = 'success';
    const { run: serviceRun } = await call(service, '/runs', 'POST', serviceInput, 201);
    assert.equal(serviceRun.style, 'conservative');
    assert.ok(qa.calls.some(call => call.prompt?.role === 'Service' && call.prompt.campaignOrService.serviceSetup.name === listing.name));
    const qualified = serviceRun.leads.find(lead => lead.status === 'Qualified');
    await call(service, `/runs/${serviceRun.id}/leads/${qualified.id}/decision`, 'PATCH', { decision: 'Approved' });
    const matched = (await call(service, `/matched-leads/${listing._id}`)).leads;
    assert.equal(matched.length, 1);
    await call(service, `/matched-leads/${listing._id}/selection`, 'PATCH', { items: [{ key: matched[0].key, runId: serviceRun.id, expectedState: 'Pending' }], decision: 'Saved' });
    assert.equal((await call(service, `/matched-leads/${listing._id}`)).leads[0].state, 'Saved');

    qa.state.mode = 'invalid';
    const invalidRequest = 'd'.repeat(24);
    await call(service, '/runs', 'POST', { ...serviceInput, requestId: invalidRequest }, 502);
    const failed = (await call(service, `/requests/${invalidRequest}`)).run;
    assert.equal(failed.status, 'failed');
    assert.match(failed.errorMessage, /invalid lead score/);
    await call(service, `/runs/${failed.id}/leads/${qualified.id}/decision`, 'PATCH', { decision: 'Approved' }, 409);
    const interruptedRequest = 'e'.repeat(24);
    await BusinessLeadQualificationRun.create({ userId: business._id, role: 'Business', sourceRunId: job._id, contextId: campaign._id, title: 'Interrupted QA', model: 'auto', status: 'running', requestId: interruptedRequest, leaseUntil: new Date(Date.now() - 3000) });
    const interrupted = (await call(business, `/requests/${interruptedRequest}`)).run;
    assert.equal(interrupted.status, 'failed');
    assert.match(interrupted.errorMessage, /interrupted/);
    const { runs } = await call(admin, '/admin/logs?days=30');
    assert.ok(runs.some(run => run.id === businessRun.id && run.qualified === 1 && run.tokens === 100));
    assert.ok(runs.some(run => run.id === serviceRun.id && run.role === 'Service'));
    assert.ok(runs.some(run => run.id === failed.id && run.status === 'Failed'));
    await call(business, `/runs/${businessRun.id}`, 'DELETE');
    await call(business, `/runs/${businessRun.id}`, 'GET', undefined, 404);
    assert.equal((await call(business, `/lead-pipeline/${campaign._id}`)).leads.length, 1);
  } finally {
    release?.();
    await outstanding?.catch(() => {});
    await qa.close();
  }
});
