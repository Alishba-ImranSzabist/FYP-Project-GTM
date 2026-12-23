import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { startAuthHarness } from '../auth/tests/authHarness.js';

test('Campaign and service APIs validate, isolate owners, recover create retries, and enforce lifecycle', { skip: process.env.WIZARD_INTEGRATION_TEST !== '1', timeout: 90000 }, async () => {
  const harness = await startAuthHarness();
  try {
    const { generateToken, AUTH_COOKIE } = await import('../../utils/generateToken.js');
    const { Campaign } = await import('./campaign.model.js');
    const { ServiceListing } = await import('../serviceListings/serviceListing.model.js');
    const { OpportunityScan } = await import('../opportunities/opportunity.models.js');
    const { campaignToday } = await import('./campaign.validation.js');
    const roles = ['business', 'business', 'service_provider', 'service_provider', 'admin'];
    const users = await harness.User.create(roles.map((role, index) => ({ role, fullName: `Wizard QA ${index}`, companyName: 'QA Workspace', email: `wizard-${index}@example.invalid`, password: 'Cedar#River27', isEmailVerified: true })));
    const [business, otherBusiness, provider, otherProvider, admin] = users;
    const date = days => new Date(new Date(`${campaignToday()}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);
    const campaign = { status: 'active', name: 'Hotel laundry campaign', objective: 'generate_leads', productName: 'Laundry service', targetLocations: ['Lahore'], audienceType: 'b2b', keywords: ['hotel laundry'], budget: 5000, startDate: date(0), endDate: date(5), channels: ['email'] };
    const service = { status: 'active', name: 'Product photography', category: 'photography', description: 'Professional photography for local brands.', keywords: ['product photography'], portfolioLink: 'https://example.invalid/portfolio', rate: 'PKR 5000', languages: 'Urdu, English' };
    async function call(actor, path, method = 'GET', body, expected = 200) {
      const response = await fetch(`${harness.url}/api/${path}`, { method, headers: { ...(actor && { Cookie: `${AUTH_COOKIE}=${generateToken(actor._id, actor.authVersion)}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const json = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(json)}`);
      return json.data;
    }
    for (const [route, owner, other, wrong, full, model, field] of [
      ['campaigns', business, otherBusiness, provider, campaign, Campaign, 'campaign'],
      ['service-listings', provider, otherProvider, business, service, ServiceListing, 'service'],
    ]) {
      await call(null, route, 'GET', undefined, 401);
      for (const actor of [wrong, admin]) await call(actor, route, 'GET', undefined, 403);
      for (const query of ['page=0', 'page=1.5', 'limit=51', 'limit=abc', 'page=1&page=2', 'userId=other']) await call(owner, `${route}?${query}`, 'GET', undefined, 400);
      await call(owner, `${route}/invalid`, 'GET', undefined, 400);
      for (const invalid of [{ status: 'active' }, { ...full, name: '123???' }, { ...full, keywords: ['???'] }, { ...full, userId: other._id }, { status: 'draft', wizardStep: 999 }, { status: 'draft', creationId: 'bad' }]) await call(owner, route, 'POST', invalid, 400);
      const creationId = randomBytes(12).toString('hex');
      const first = await call(owner, route, 'POST', { status: 'draft', name: 'A', wizardStep: 1, creationId }, 201);
      const id = first[field].id;
      assert.equal(id, creationId);
      const recovered = await call(owner, route, 'POST', { status: 'draft', name: 'A', creationId });
      assert.equal(recovered.reused, true);
      assert.equal(recovered[field].id, id);
      assert.equal(await model.countDocuments({ userId: owner._id }), 1);
      await call(other, route, 'POST', { status: 'draft', name: 'Other', creationId }, 409);
      for (const [method, tail, body] of [['GET', '', undefined], ['PATCH', '', full], ['DELETE', '', undefined], ['POST', '/duplicate', undefined]]) await call(other, `${route}/${id}${tail}`, method, body, 404);
      assert.equal((await call(other, route))[`${field}s`]?.length ?? 0, 0);
      const active = await call(owner, `${route}/${id}`, 'PATCH', { ...full, wizardStep: field === 'campaign' ? 3 : 2 });
      assert.equal(active[field].status, 'active');
      assert.equal(active[field].name, full.name);
      await call(owner, `${route}/${id}`, 'PATCH', { status: 'draft', name: 'Invalid transition' }, 409);
      const after = await call(owner, `${route}/${id}`, 'GET');
      assert.equal(after[field].status, 'active');
      const copied = (await call(owner, `${route}/${id}/duplicate`, 'POST', undefined, 201))[field];
      assert.equal(copied.status, 'draft');
      assert.notEqual(copied.id, id);
      assert.equal(copied.name, `${full.name} (copy)`);
      const listing = await call(owner, `${route}?page=1&limit=1`);
      assert.equal(listing.total, 2);
      assert.equal(listing.pages, 2);
      assert.equal((await call(owner, `${route}?page=2&limit=1`))[`${field}s`].length, 1);
      if (field === 'campaign') {
        assert.equal(copied.startDate, null);
        assert.equal(copied.endDate, null);
        const pastStart = date(-2);
        await Campaign.updateOne({ _id: id }, { $set: { startDate: new Date(`${pastStart}T00:00:00Z`) } });
        await call(owner, `${route}/${id}`, 'PATCH', { ...full, startDate: date(-3) }, 400);
        await call(owner, `${route}/${id}`, 'PATCH', { ...full, startDate: pastStart, name: 'Edited active campaign' });
        await Campaign.updateOne({ _id: id }, { $set: { endDate: new Date(`${date(0)}T00:00:00Z`) } });
        assert.equal((await call(owner, 'dashboard')).stats[0], 1);
        await Campaign.updateOne({ _id: id }, { $set: { endDate: new Date(`${date(-1)}T00:00:00Z`) } });
        assert.equal((await call(owner, `${route}/${id}`)).campaign.status, 'completed');
        await call(owner, `${route}/${id}`, 'PATCH', full, 409);
        const tabs = await call(owner, `${route}?status=completed`);
        assert.deepEqual(tabs.counts, { all: 2, draft: 1, active: 0, completed: 1 });
      } else {
        const serviceId = (await ServiceListing.findById(id))._id;
        await OpportunityScan.collection.insertMany([
          { userId: owner._id, serviceId, status: 'completed', results: [{ saved: true }, { saved: false }] },
          { userId: owner._id, serviceId, status: 'cancelled', results: [{ saved: false }] },
          { userId: owner._id, serviceId, status: 'failed', results: [{ saved: false }] },
        ]);
        assert.deepEqual((await call(owner, route)).services.find(item => item.id === id).stats, { savedMatches: 1, newMatches: 2 });
        await call(owner, `${route}/${copied.id}/status`, 'PATCH', { status: 'active' }, 409);
        await call(other, `${route}/${id}/status`, 'PATCH', { status: 'paused' }, 404);
        assert.equal((await call(owner, `${route}/${id}/status`, 'PATCH', { status: 'paused' })).service.status, 'paused');
        assert.equal((await call(owner, `${route}/${id}`, 'PATCH', { ...full, name: 'Edited paused service' })).service.status, 'paused');
        assert.equal((await call(owner, `${route}/${id}/status`, 'PATCH', { status: 'active' })).service.status, 'active');
        assert.equal((await call(owner, `${route}/draft/recent`)).service.id, copied.id);
      }
      await call(owner, `${route}/${copied.id}`, 'DELETE');
      await call(owner, `${route}/${copied.id}`, 'DELETE', undefined, 404);
      await call(owner, `${route}/${id}`, 'DELETE');
      assert.equal(await model.countDocuments({ userId: owner._id }), 0);
      console.log(`WIZARD_API_OK ${route}`);
    }
    assert.equal(harness.messages.length, 0);
  } finally { await harness.close(); }
});
