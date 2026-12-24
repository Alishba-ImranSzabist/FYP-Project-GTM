import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { startAuthHarness } from '../auth/tests/authHarness.js';
import { seedDiscoveryCampaign } from './discoveryQaHarness.js';

if (process.env.DISCOVERY_LIVE_TEST !== '1') throw new Error('Set DISCOVERY_LIVE_TEST=1 to authorize the bounded live smoke test.');

const credentials = parse(readFileSync(new URL('../../../.env', import.meta.url)));
const token = credentials.APIFY_TOKEN?.trim();
assert.ok(token, 'Apify token is missing');

if (process.argv.includes('--fullenrich-check')) {
  const { startFullEnrich, getFullEnrichResult } = await import('./fullEnrich.js');
  process.env.FULLENRICH_API_KEY = credentials.FULLENRICH_API_KEY?.trim() || '';
  assert.ok(process.env.FULLENRICH_API_KEY, 'FullEnrich key is missing');
  // Official FullEnrich zero-credit fixture, including all documented identifiers.
  const id = await startFullEnrich({ first_name: 'Grégoire', last_name: 'Démogé', domain: 'fullenrich.com', company_name: 'FullEnrich', linkedin_url: 'https://www.linkedin.com/in/demoge/' }, 'both');
  let result;
  for (let i = 0; i < 24; i++) {
    result = await getFullEnrichResult(id);
    if (result.status !== 'pending') break;
    await new Promise(resolve => setTimeout(resolve, 5000));
  }
  console.log('LIVE_FULLENRICH_FIXTURE', JSON.stringify({ status: result?.status, emailFound: Boolean(result?.record?.contact_info?.most_probable_work_email?.email), phoneFound: Boolean(result?.record?.contact_info?.most_probable_phone?.number), credits: result?.credits ?? null }));
  process.exit(result?.status === 'finished' ? 0 : 1);
}

if (process.argv.includes('--contact-check')) {
  const { lookupApolloContacts } = await import('./apollo.js');
  const apolloKey = credentials.APOLLO_API_KEY?.trim();
  const fullEnrichKey = credentials.FULLENRICH_API_KEY?.trim();
  if (apolloKey) {
    process.env.APOLLO_API_KEY = apolloKey;
    let calls = 0;
    const [contact] = await lookupApolloContacts([
      { id: 'live-contact-check', name: 'Serena Hotels', website: 'https://www.serenahotels.com', location: 'Islamabad, Pakistan' },
    ], { role: true, email: true, phone: false, skip: true }, async (url, options) => {
      if (++calls > 2 || new URL(url).hostname !== 'api.apollo.io') throw new Error('Contact check request budget reached');
      const response = await fetch(url, options);
      if (!response.ok) {
        const data = await response.clone().json().catch(() => ({}));
        const message = String(data.error_details?.message ?? data.error ?? data.message ?? '').replaceAll(apolloKey, '[redacted]');
        console.log('LIVE_APOLLO_ERROR_DETAIL', JSON.stringify({ status: response.status, code: data.error_details?.code, message: message.slice(0, 300) }));
      }
      console.log('LIVE_APOLLO_HTTP', new URL(url).pathname, response.status);
      return response;
    }, 'Islamabad');
    console.log('LIVE_APOLLO_CONTACT_CHECK', JSON.stringify({ status: contact.status, nameFound: Boolean(contact.name), emailFound: Boolean(contact.email), calls }));
  }
  if (fullEnrichKey) {
    const response = await fetch('https://app.fullenrich.com/api/v2/account/keys/verify', { headers: { Authorization: `Bearer ${fullEnrichKey}` }, signal: AbortSignal.timeout(10000) });
    console.log('LIVE_FULLENRICH_KEY_CHECK', response.status);
  }
  process.exit(0);
}

const harness = await startAuthHarness();
const realFetch = globalThis.fetch;
const runs = new Map();
const providerCalls = { apifyStarts: 0, apollo: 0, apolloMatches: 0, fullEnrichStarts: 0, fullEnrichPolls: 0 };
let phase = '';
const serviceInstagramCheck = process.argv.includes('--service-instagram-check');
const socialCheck = process.argv.includes('--social-check') || serviceInstagramCheck;
const startedPhases = new Map();

try {
  const { env } = await import('../../config/env.js');
  const { generateToken, AUTH_COOKIE } = await import('../../utils/generateToken.js');
  const { ServiceListing } = await import('../serviceListings/serviceListing.model.js');
  env.apify.token = token;
  env.apify.actorTimeoutSeconds = serviceInstagramCheck ? 90 : 180;
  process.env.APOLLO_API_KEY = credentials.APOLLO_API_KEY?.trim() || '';
  process.env.FULLENRICH_API_KEY = credentials.FULLENRICH_API_KEY?.trim() || '';
  env.contactEnrichment.fullEnrichApiKey = process.env.FULLENRICH_API_KEY;

  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url || String(input));
    if (url.origin === harness.url) return realFetch(input, options);
    const method = options.method || 'GET';
    const start = url.hostname === 'api.apify.com' && method === 'POST' && /^\/v2\/(acts|actors)\/[^/]+\/runs$/.test(url.pathname);
    if (start) {
      const allowed = socialCheck ? ['business-linkedin', 'business-instagram', 'service-linkedin', 'service-instagram'] : ['business', 'service'];
      const count = startedPhases.get(phase) || 0;
      if (!allowed.includes(phase) || count >= (socialCheck ? 2 : 1)) throw new Error('Live test actor budget reached');
      startedPhases.set(phase, count + 1);
      providerCalls.apifyStarts++;
      // Apify rejects lower cost ceilings. The small inputs and short timeout
      // constrain this smoke test further within the provider's minimum ceiling.
      url.searchParams.set('maxTotalChargeUsd', '0.50');
      console.log('LIVE_ACTOR_START', phase, decodeURIComponent(url.pathname.split('/')[3]));
    } else if (url.hostname === 'api.apify.com') {
      const id = url.pathname.split('/')[3];
      const known = runs.has(id) || [...runs.values()].some(run => run.defaultDatasetId === id);
      if (!known) throw new Error('Unexpected Apify run or dataset blocked');
    } else if (url.hostname === 'api.apollo.io' && phase === 'apollo') {
      if (providerCalls.apollo >= 4) throw new Error('Apollo test request budget reached');
      if (url.pathname.endsWith('/people/match') && providerCalls.apolloMatches++ >= 1) throw new Error('Apollo match budget reached');
      providerCalls.apollo++;
    } else if (url.hostname === 'app.fullenrich.com' && phase === 'fullenrich') {
      if (method === 'POST' && providerCalls.fullEnrichStarts++ >= 1) throw new Error('FullEnrich test request budget reached');
      if (method === 'GET' && providerCalls.fullEnrichPolls++ >= 12) throw new Error('FullEnrich poll budget reached');
    } else {
      throw new Error('Unexpected external request blocked');
    }
    const response = await realFetch(url, options);
    if (url.hostname === 'api.apify.com' && (start || url.pathname.includes('/actor-runs/'))) {
      const payload = await response.clone().json().catch(() => ({}));
      const data = payload.data;
      if (data?.id) runs.set(data.id, { ...runs.get(data.id), ...data, phase: runs.get(data.id)?.phase ?? phase });
      if (start || !response.ok) console.log('LIVE_APIFY_HTTP', phase, response.status, data?.status || '');
      if (!response.ok) console.log('LIVE_APIFY_ERROR', String(payload.error?.type || ''), String(payload.error?.message || '').replaceAll(token, '[redacted]').slice(0, 300));
    } else if (url.hostname !== 'api.apify.com') {
      console.log('LIVE_PROVIDER_HTTP', url.hostname, url.pathname.replace(/\/[^/]+$/, '/…'), response.status);
    }
    return response;
  };

  async function call(user, path, method = 'GET', body, expected = 200) {
    const response = await fetch(`${harness.url}/api/${path}`, { method, headers: { Cookie: `${AUTH_COOKIE}=${generateToken(user._id, user.authVersion)}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await response.json();
    assert.equal(response.status, expected, `${method} ${path}: ${json.message}`);
    return json.data;
  }
  const accounts = await harness.User.create(['business', 'service_provider'].map(role => ({ role, fullName: 'Live Discovery QA', email: `${role}-live-discovery@example.invalid`, password: 'Cedar#River27', isEmailVerified: true })));
  const [business, service] = accounts;
  const { campaign } = await seedDiscoveryCampaign(harness, business);
  const listing = await ServiceListing.create({ userId: service._id, name: 'Video editor', status: 'active', category: 'video_editing', keywords: ['video editor'], locations: ['Islamabad'] });

  async function finish(user, path, id, key) {
    const deadline = Date.now() + 210000;
    let data;
    do {
      data = await call(user, `${path}/${id}`);
      if (!['starting', 'running'].includes(data[key].status)) return data;
      await new Promise(resolve => setTimeout(resolve, 5000));
    } while (Date.now() < deadline);
    data = await call(user, `${path}/${id}/cancel`, 'POST');
    return data;
  }

  if (socialCheck) {
    const target = serviceInstagramCheck ? 'Nishat Hotel' : 'hotel';
    const socialListing = await ServiceListing.create({ userId: service._id, name: `Laundry for ${target}`, status: 'active', category: 'other', customCategory: 'Laundry', keywords: [target], locations: ['Lahore'] });
    for (const source of serviceInstagramCheck ? ['instagram'] : ['linkedin', 'instagram']) {
      if (!serviceInstagramCheck) {
      phase = `business-${source}`;
      try {
        const { job } = await call(business, 'data-enrichment/runs', 'POST', { campaignId: String(campaign._id), audienceDescription: 'Hotel managers in Lahore', sources: [source], keywords: ['hotel'], location: 'Lahore', maxRecords: 1 }, 202);
        const result = await finish(business, 'data-enrichment/runs', job.id, 'job');
        const progress = result.job.sourceProgress[0];
        console.log('LIVE_SOCIAL_RESULT', JSON.stringify({ phase, status: result.job.status, results: result.leads.length, rawCount: progress.stats?.raw, issues: progress.issues }));
        assert.ok(result.leads.length <= 1);
        if (result.leads.length && ['completed', 'cancelled'].includes(result.job.status)) {
          await call(business, `data-enrichment/runs/${job.id}/save`, 'POST', { selectedIds: [result.leads[0].id] });
          assert.equal((await call(business, `data-enrichment/saved/${job.id}`)).leads.length, 1);
          console.log('LIVE_SOCIAL_SAVED', phase, 1);
        }
        if (result.job.status !== 'completed') process.exitCode = 1;
      } catch (error) { console.log('LIVE_SOCIAL_ERROR', phase, error.message); process.exitCode = 1; }
      }

      phase = `service-${source}`;
      try {
        const config = await call(service, 'opportunities/config');
        await call(service, 'opportunities/config', 'PUT', Object.fromEntries(config.actors.map(actor => [actor.actorId, { ...actor.preferences, enabled: actor.source === source, maxRecords: 1 }])));
        const { run } = await call(service, 'opportunities/runs', 'POST', { serviceId: String(socialListing._id), maxRecords: 1 }, 201);
        const result = (await finish(service, 'opportunities/runs', run.id, 'run')).run;
        const progress = result.sourceProgress.find(item => item.source === source);
        console.log('LIVE_SOCIAL_RESULT', JSON.stringify({ phase, status: result.status, results: result.results.length, actor: progress?.actorId, message: progress?.message, error: result.errorMessage }));
        assert.ok(result.results.length <= 1);
        if (result.results.length && ['completed', 'cancelled'].includes(result.status)) {
          await call(service, `opportunities/runs/${run.id}/results`, 'PATCH', { resultIds: [result.results[0].id] });
          assert.equal((await call(service, 'opportunities/saved')).scans.find(scan => scan.id === run.id)?.savedCount, 1);
          console.log('LIVE_SOCIAL_SAVED', phase, 1);
        }
        if (result.status !== 'completed') process.exitCode = 1;
      } catch (error) { console.log('LIVE_SOCIAL_ERROR', phase, error.message); process.exitCode = 1; }
    }
  } else {
  phase = 'business';
  const started = await call(business, 'data-enrichment/runs', 'POST', { campaignId: String(campaign._id), audienceDescription: 'Hotel managers in Lahore', sources: ['maps'], keywords: ['hotel'], location: 'Gulberg, Lahore', maxRecords: 2 }, 202);
  const businessResult = await finish(business, 'data-enrichment/runs', started.job.id, 'job');
  console.log('LIVE_BUSINESS_RESULT', JSON.stringify({ status: businessResult.job.status, results: businessResult.leads.length }));
  assert.ok(businessResult.leads.length <= 2);
  const lead = businessResult.leads.find(item => item.website) || businessResult.leads[0];
  if (lead && ['completed', 'cancelled'].includes(businessResult.job.status)) {
    if (process.env.APOLLO_API_KEY) {
      phase = 'apollo';
      let enriched = await call(business, `data-enrichment/runs/${started.job.id}/enrich`, 'POST', { ids: [lead.id], options: { role: true, email: true, phone: false, skip: true } });
      let contact = enriched.leads.find(item => item.id === lead.id)?.apollo;
      console.log('LIVE_APOLLO_RESULT', JSON.stringify({ status: contact?.status, emailFound: Boolean(contact?.email), nameFound: Boolean(contact?.name) }));
      if (process.env.FULLENRICH_API_KEY && contact?.name && !contact?.email) {
        phase = 'fullenrich';
        enriched = await call(business, `data-enrichment/runs/${started.job.id}/email-lookup`, 'POST', { leadId: lead.id, mode: 'fullenrich-email' });
        contact = enriched.leads.find(item => item.id === lead.id)?.apollo;
        for (let i = 0; contact?.emailLookup?.status === 'pending' && i < 10; i++) {
          await new Promise(resolve => setTimeout(resolve, 5000));
          enriched = await call(business, `data-enrichment/runs/${started.job.id}/email-lookup`, 'POST', { leadId: lead.id, mode: 'poll' });
          contact = enriched.leads.find(item => item.id === lead.id)?.apollo;
        }
        console.log('LIVE_FULLENRICH_RESULT', JSON.stringify({ status: contact?.emailLookup?.status, emailFound: Boolean(contact?.email) }));
      } else console.log('LIVE_FULLENRICH_SKIPPED no missing email with matched contact');
    }
    await call(business, `data-enrichment/runs/${started.job.id}/save`, 'POST', { selectedIds: [lead.id] });
    const saved = await call(business, `data-enrichment/saved/${started.job.id}`);
    assert.equal(saved.leads.length, 1);
    console.log('LIVE_BUSINESS_SAVED 1');
  }

  phase = 'service';
  const config = await call(service, 'opportunities/config');
  await call(service, 'opportunities/config', 'PUT', Object.fromEntries(config.actors.map(actor => [actor.actorId, { ...actor.preferences, enabled: actor.actorId === config.primaryActorId, maxRecords: 1 }])));
  let serviceResult;
  try {
    const scan = await call(service, 'opportunities/runs', 'POST', { serviceId: String(listing._id), maxRecords: 1 }, 201);
    serviceResult = (await finish(service, 'opportunities/runs', scan.run.id, 'run')).run;
    console.log('LIVE_SERVICE_RESULT', JSON.stringify({ status: serviceResult.status, results: serviceResult.results.length }));
    assert.ok(serviceResult.results.length <= 1);
    if (serviceResult.results.length && ['completed', 'cancelled'].includes(serviceResult.status)) {
      await call(service, `opportunities/runs/${scan.run.id}/results`, 'PATCH', { resultIds: [serviceResult.results[0].id] });
      const saved = await call(service, 'opportunities/saved');
      assert.equal(saved.scans[0].savedCount, 1);
      console.log('LIVE_SERVICE_SAVED 1');
    }
  } catch (error) { console.log('LIVE_SERVICE_ERROR', error.message); process.exitCode = 1; }
  if (businessResult.job.status !== 'completed' || serviceResult?.status !== 'completed') process.exitCode = 1;
  }
} finally {
  for (const run of runs.values()) {
    if (['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING'].includes(run.status)) {
      const response = await realFetch(`https://api.apify.com/v2/actor-runs/${run.id}/abort`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) }).catch(() => null);
      console.log('LIVE_ACTOR_CLEANUP', run.phase, response?.status ?? 'unconfirmed');
    }
    const response = await realFetch(`https://api.apify.com/v2/actor-runs/${run.id}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) }).catch(() => null);
    const data = response?.ok ? (await response.json()).data : run;
    console.log('LIVE_ACTOR_USAGE', JSON.stringify({ phase: run.phase, status: data.status, usageTotalUsd: data.usageTotalUsd ?? null }));
  }
  console.log('LIVE_REQUEST_COUNTS', JSON.stringify(providerCalls));
  globalThis.fetch = realFetch;
  await harness.close();
}
