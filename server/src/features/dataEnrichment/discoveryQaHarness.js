import { startAuthHarness } from '../auth/tests/authHarness.js';
import https from 'node:https';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';

export async function startDiscoveryQa({ serveClient = false } = {}) {
  const harness = await startAuthHarness({ serveClient });
  const { env } = await import('../../config/env.js');
  const { apifySources, deepmineInstagram } = await import('./apifySources.js');
  env.apify.token = 'qa-apify-only';
  env.contactEnrichment.fullEnrichApiKey = 'qa-fullenrich-only';
  process.env.APOLLO_API_KEY = 'qa-apollo-only';
  process.env.FULLENRICH_API_KEY = 'qa-fullenrich-only';
  const realFetch = globalThis.fetch;
  const realHttps = https.request;
  const realDns = dns.lookup;
  // Official-contact crawling must also be isolated from actual public websites.
  https.request = () => { throw new Error('External HTTPS blocked in QA'); };
  dns.lookup = async () => { throw new Error('External DNS blocked in QA'); };
  syncBuiltinESMExports();
  const calls = [];
  const runs = new Map();
  const state = { autoComplete: false, fullEnrichPending: false, creditError: false, apolloCreditError: false, emptyActors: new Set(), unconfirmedActors: new Set() };
  const mapRows = [
    { title: 'QA Hotel One', placeId: 'qa1', url: 'https://maps.example.com/qa1', website: 'https://hotel.example.com', address: 'Gulberg, Lahore', countryCode: 'PK' },
    { title: 'QA Hotel Two', placeId: 'qa2', url: 'https://maps.example.com/qa2', website: 'https://hotel2.example.com', address: 'Gulberg, Lahore', countryCode: 'PK' },
    { title: 'Outside hotel', placeId: 'outside', url: 'https://maps.example.com/outside', address: 'Karachi', countryCode: 'PK' },
  ];
  function rows(actor, input) {
    if (state.emptyActors.has(actor)) return [];
    if (actor === apifySources.maps.actorId) return mapRows;
    const location = JSON.stringify(input).includes('Islamabad') ? 'Islamabad, Pakistan' : 'Gulberg, Lahore, Pakistan';
    if ([apifySources.linkedin.actorId, ...apifySources.linkedin.fallbackActorIds].includes(actor)) return [{ name: 'QA Hotel Company', linkedinUrl: 'https://linkedin.com/company/qa-hotel/', locations: [{ address: location, country: 'PK' }] }];
    if ([apifySources.instagram.actorId, deepmineInstagram].includes(actor)) return [{ username: 'qa_hotel', fullName: 'QA Hotel', biography: location, url: 'https://www.instagram.com/reel/qabc/', caption: `Hiring a video editor in ${location}` }];
    return [{ organicResults: [{ title: 'QA Hotel hiring a video editor', url: 'https://hotel.example.com/jobs/video-editor', description: `Hiring a video editor in ${location}` }] }];
  }
  let runNumber = 0;
  let enrichmentNumber = 0;
  globalThis.fetch = async (value, options = {}) => {
    const url = new URL(typeof value === 'string' ? value : value.url || String(value));
    if (url.origin === harness.url) return realFetch(value, options);
    const method = options.method || 'GET';
    let body;
    if (options.body) { try { body = JSON.parse(options.body); } catch { body = null; } }
    calls.push({ host: url.hostname, path: url.pathname, query: url.searchParams, method, body });
    if (url.hostname === 'api.apify.com') {
      const [, , collection, encoded] = url.pathname.split('/');
      const key = decodeURIComponent(encoded || '');
      if (collection === 'acts' && method === 'POST') {
        if (state.unconfirmedActors.has(key)) return Response.json({ error: {} }, { status: 503 });
        const id = `qa-actor-${++runNumber}`;
        runs.set(id, { actor: key, status: 'RUNNING', rows: rows(key, body) });
        return Response.json({ data: { id, status: 'RUNNING' } });
      }
      const run = runs.get(key);
      if (!run) return Response.json({ error: {} }, { status: 404 });
      if (collection === 'actor-runs') {
        if (url.pathname.endsWith('/abort')) run.status = 'ABORTED';
        else if (state.autoComplete && run.status === 'RUNNING') run.status = 'SUCCEEDED';
        return Response.json({ data: { id: key, status: run.status, defaultDatasetId: key } });
      }
      if (collection === 'datasets') return Response.json(run.rows);
    }
    if (url.hostname === 'api.apollo.io') {
      if (state.apolloCreditError && url.pathname.endsWith('/people/match')) return Response.json({ error_details: { code: 'BILLING.LIMIT.CREDITS_EXHAUSTED' } }, { status: 422 });
      if (url.pathname.endsWith('/mixed_people/api_search')) return Response.json({ people: [{ id: 'qa-person', has_email: true }] });
      if (url.pathname.endsWith('/mixed_companies/search')) return Response.json({ organizations: [{ id: 'qa-org', name: 'QA Hotel', website_url: 'https://hotel.example.com', primary_domain: 'hotel.example.com' }] });
      if (url.pathname.endsWith('/people/match')) return Response.json({ person: { id: 'qa-person', name: 'Jane Doe', email: 'jane@hotel.example.com', email_status: 'verified', title: 'Hotel Manager', organization_id: 'qa-org', organization: { id: 'qa-org', name: 'QA Hotel', primary_domain: 'hotel.example.com', primary_phone: { number: '+92 42 1234567' } } } });
    }
    if (url.hostname === 'app.fullenrich.com') {
      if (state.creditError) return Response.json({ status: 'CREDITS_INSUFFICIENT' }, { status: 402 });
      if (method === 'POST') return Response.json({ enrichment_id: `qa-enrich-${++enrichmentNumber}` });
      return Response.json(state.fullEnrichPending ? { status: 'IN_PROGRESS' } : { status: 'FINISHED', data: [{ contact_info: { most_probable_work_email: { email: 'jane@hotel.example.com', status: 'DELIVERABLE' }, most_probable_phone: { number: '+923001234567', line_status: 'ACTIVE' } } }] });
    }
    throw new Error(`Unexpected network request blocked: ${url.hostname}${url.pathname}`);
  };
  return { ...harness, calls, runs, state, async close() { globalThis.fetch = realFetch; https.request = realHttps; dns.lookup = realDns; syncBuiltinESMExports(); await harness.close(); } };
}

export async function seedDiscoveryCampaign(harness, user) {
  const { Campaign } = await import('../campaigns/campaign.model.js');
  const { AIRecommendation } = await import('../aiRecommendations/models/aiRecommendation.model.js');
  const campaign = await Campaign.create({ userId: user._id, name: 'QA hotel campaign', status: 'draft', productName: 'Hotel laundry', objective: 'generate_leads', audienceType: 'b2b', audience: 'Hotel managers in Lahore', targetLocations: ['Gulberg, Lahore'], keywords: ['hotels'] });
  const recommendation = await AIRecommendation.create({ userId: user._id, campaignId: campaign._id, campaignName: campaign.name, status: 'approved', modelId: 'fast', provider: 'gemini', providerModel: 'qa-model', targetAudience: 'Hotel managers', overview: { audience: 'Hotel managers', targetLocations: 'Gulberg, Lahore' }, sections: [{ id: 'leadSignals', keywords: ['boutique hotel'], businessSearchTerms: ['hotels'], businessSearchLocation: 'Gulberg, Lahore' }] });
  return { campaign, recommendation };
}
