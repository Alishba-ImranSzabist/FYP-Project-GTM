import assert from 'node:assert/strict';
import test from 'node:test';
import { startPipelineQa } from './pipelineQaHarness.js';

test('Business Lead Pipeline and Service Matched Leads persist approved leads, stage edits and history', { skip: process.env.PIPELINE_INTEGRATION_TEST !== '1', timeout: 90000 }, async () => {
  const qa = await startPipelineQa();
  try {
    for (const scope of qa.workspaces) {
      const { actor, wrongRole, otherOwner, path, emptyPath, endpoint, contextList, context, run } = scope;
      const list = () => qa.call(actor, path);
      const write = (body, status = 200) => qa.call(actor, `${path}/selection`, 'PATCH', body, status);
      await qa.call(null, path, 'GET', undefined, 401);
      await qa.call(wrongRole, path, 'GET', undefined, 403);
      await qa.call(qa.admin, path, 'GET', undefined, 403);
      await qa.call(otherOwner, path, 'GET', undefined, 404);
      await qa.call(actor, `${endpoint}/invalid`, 'GET', undefined, 400);
      assert.deepEqual(await qa.call(actor, emptyPath), { leads: [], revision: 0 });
      const contexts = (await qa.call(actor, `${endpoint}/${contextList}`))[contextList];
      assert.equal(contexts.find(item => item.id === context.id).approvedCount, 2);
      const initial = await list();
      assert.equal(initial.revision, 0);
      assert.deepEqual(initial.leads.map(lead => [lead.id, lead.state]), [['alpha', 'Pending'], ['bravo', 'Pending']]);
      const [alpha, bravo] = initial.leads;
      const selection = (lead, expectedState = lead.state) => ({ key: lead.key, runId: lead.runId, expectedState });
      const save = { decision: 'Saved', items: [selection(alpha)], expectedRevision: 0 };
      await qa.call(otherOwner, `${path}/selection`, 'PATCH', save, 404);
      await qa.call(actor, `${emptyPath}/selection`, 'PATCH', save, 409);
      await write({ ...save, items: [] }, 400);
      await write({ ...save, items: [selection(alpha), selection(alpha)] }, 400);
      await write({ ...save, expectedRevision: -1 }, 400);
      await write({ ...save, stages: { [alpha.key]: 'Invalid' } }, 400);
      await write({ decision: 'Saved', items: [], stages: { [alpha.key]: 'Contacted' } }, 409);
      await write({ ...save, decision: 'Discarded', stages: { [alpha.key]: 'Lost' } }, 400);

      const saved = await write(save);
      assert.equal(saved.revision, 1);
      assert.equal(saved.leads.find(lead => lead.id === 'alpha').state, 'Saved');
      assert.equal((await write(save)).revision, 1);
      for (const stage of ['Contacted', 'Responded', 'Converted', 'Lost', 'Qualified']) {
        const current = await list();
        const updated = await write({ decision: 'Saved', items: [], stages: { [alpha.key]: stage }, expectedRevision: current.revision });
        assert.equal(updated.revision, current.revision + 1);
        assert.equal((await list()).leads.find(lead => lead.id === 'alpha').stage, stage);
      }
      await write({ decision: 'Saved', items: [], stages: { [alpha.key]: 'Lost' }, expectedRevision: saved.revision }, 409);
      assert.equal((await list()).leads.find(lead => lead.id === 'alpha').stage, 'Qualified');

      const { revision } = await list();
      const cookie = qa.cookie(actor);
      const change = stage => fetch(`${qa.url}/api/lead-qualification${path}/selection`, { method: 'PATCH', headers: { Cookie: `${cookie.name}=${cookie.value}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'Saved', items: [], stages: { [alpha.key]: stage }, expectedRevision: revision }) });
      const racing = await Promise.all([change('Contacted'), change('Converted')]);
      assert.deepEqual(racing.map(response => response.status).sort(), [200, 409]);
      for (const response of racing) await response.json();
      assert.equal((await list()).revision, revision + 1);
      if (scope.role === 'Service') {
        await qa.call(actor, `${path}/stages`, 'PATCH', { stages: { [alpha.key]: 'Responded' } });
        assert.equal((await list()).leads.find(lead => lead.id === 'alpha').stage, 'Responded');
      }

      const current = await list();
      const discard = { decision: 'Discarded', items: [selection(alpha, 'Saved'), selection(bravo)], expectedRevision: current.revision };
      const discarded = await write(discard);
      assert.equal(discarded.revision, current.revision + 1);
      assert.ok(discarded.leads.every(lead => lead.state === 'Discarded' && lead.stage === 'Qualified' && lead.decidedAt));
      assert.equal((await write(discard)).revision, discarded.revision);
      await qa.call(actor, `/runs/${run.id}`, 'DELETE');
      assert.equal((await list()).leads.length, 2);

      const subsequent = await scope.createNewApproval('Requalified Alpha');
      const after = await list();
      const pending = after.leads.find(lead => lead.state === 'Pending');
      assert.equal(pending.runId, subsequent.id);
      assert.equal(pending.id, alpha.id);
      assert.equal(after.leads.filter(lead => lead.state === 'Discarded').length, 2);
      await write(save, 409);
      const newSave = await write({ decision: 'Saved', items: [selection(pending)], expectedRevision: after.revision });
      assert.equal(newSave.leads.filter(lead => lead.state === 'Saved').length, 1);
      assert.equal(newSave.leads.filter(lead => lead.state === 'Discarded').length, 2);
      console.log('PIPELINE_API_OK', scope.role, 'ownership, validation, stages, concurrency, idempotency and qualification history retention');
    }
    assert.deepEqual(qa.calls, []);
  } finally { await qa.close(); }
});
