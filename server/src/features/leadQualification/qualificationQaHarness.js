import assert from 'node:assert/strict';
import { startAuthHarness } from '../auth/tests/authHarness.js';
import { seedDiscoveryCampaign } from '../dataEnrichment/discoveryQaHarness.js';

export const models = { gemini: 'gemini-3.5-flash-lite', qwen: 'qwen2.5-coder:14b' };

export async function startQualificationQa(options) {
  const harness = await startAuthHarness(options);
  const { env } = await import('../../config/env.js');
  const { AUTH_COOKIE, generateToken } = await import('../../utils/generateToken.js');
  const originalFetch = globalThis.fetch;
  const calls = [];
  const state = { mode: 'success', hold: null };
  Object.assign(env.ai, { geminiApiKey: 'qa-only', compatibleApiKey: 'qa-only', compatibleBaseUrl: 'https://qualification.invalid/v1', requestTimeoutMs: 20000, qwenTimeoutMs: 8000 });
  env.apify.token = 'qa-only';
  Object.assign(env.contactVerification, { emailVerifierActorId: 'rMMUYawDy2g1tELh2', whatsappActorId: 'njRI9qaTzWS5kwzeh', emailFallbackActorId: '', whatsappFallbackActorId: '' });

  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url || String(input));
    if (url.origin === harness.url) return originalFetch(input, options);
    const body = JSON.parse(options.body || '{}');
    if (url.hostname === 'api.apify.com') {
      calls.push({ provider: 'apify', body });
      if (body.emails) return Response.json(body.emails.map(email => ({ email, result: 'ok' })));
      if (body.numbers) return Response.json(body.numbers.map(number => ({ normalized: number, status: 'ok', registered: true })));
      throw new Error('Unexpected verification call');
    }
    const gemini = url.hostname === 'generativelanguage.googleapis.com';
    if (!gemini && url.hostname !== 'qualification.invalid') throw new Error('External network blocked in Qualification QA');
    if (gemini && options.method !== 'POST') return Response.json({ supportedGenerationMethods: ['generateContent'] });
    const model = gemini ? decodeURIComponent(url.pathname.split('/').at(-1).split(':')[0]) : body.model;
    const prompt = JSON.parse(gemini ? body.contents[0].parts[0].text : body.messages[1].content);
    calls.push({ provider: gemini ? 'gemini' : 'qwen', model, prompt });
    if (state.hold) await state.hold;
    if (!gemini && state.mode === 'qwen-outage') return new Response('Error 1033', { status: 530 });
    const labels = prompt.role === 'Business' ? ['Campaign fit', 'Audience fit', 'Purchase intent', 'Location relevance', 'Contact completeness']
      : ['Service fit', 'Client fit', 'Service demand', 'Location relevance', 'Contact completeness'];
    const rating = prompt.lead.name.includes('Low') ? 35 : 82;
    const text = JSON.stringify({ rationale: 'Assessment based on saved source details.', criteria: state.mode === 'invalid' ? [null, null, null, null, null] : labels.map(criterion => ({ criterion, rating, evidence: 'Saved lead name and location.' })) });
    return gemini
      ? Response.json({ modelVersion: model, candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 20, totalTokenCount: 50 } })
      : Response.json({ model, choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } });
  };

  function cookie(user) { return { name: AUTH_COOKIE, value: generateToken(user._id, user.authVersion) }; }
  async function call(user, path, method = 'GET', body, expected = 200) {
    const auth = user && cookie(user);
    const response = await fetch(`${harness.url}/api/lead-qualification${path}`, { method,
      headers: { ...(auth && { Cookie: `${auth.name}=${auth.value}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await response.json();
    assert.equal(response.status, expected, `${method} ${path}: ${json.message}`);
    return json.data;
  }
  async function seed() {
    const { DataCollectionJob, Lead } = await import('../dataEnrichment/dataEnrichment.models.js');
    const { OpportunityScan } = await import('../opportunities/opportunity.models.js');
    const { ServiceListing } = await import('../serviceListings/serviceListing.model.js');
    const [business, service, admin, other] = await harness.User.create(['business', 'service_provider', 'admin', 'business'].map((role, index) => ({ role, fullName: `Qualification QA ${index}`, companyName: 'Qualification Workspace', email: `qualification-${index}@example.invalid`, password: 'Cedar#River27', isEmailVerified: true })));
    const { campaign } = await seedDiscoveryCampaign(harness, business);
    const job = await DataCollectionJob.create({ userId: business._id, campaignId: campaign._id, location: 'Lahore', maxRecords: 3, status: 'completed', source: 'maps', reviewRequired: true });
    const businessLeads = await Lead.create(['High', 'Low'].map((grade, index) => ({ userId: business._id, campaignId: campaign._id, jobId: job._id, name: `${grade} Business QA`, location: 'Lahore', sourceId: `qa-${index}`, profileUrl: `https://example.invalid/business-${index}`, ...(index === 0 && { sourceEmail: 'office@example.invalid', sourcePhone: '+923005550101' }) })));
    const listing = await ServiceListing.create({ userId: service._id, name: 'Hotel Video Editing QA', status: 'active', category: 'video_editing', locations: ['Lahore'] });
    const scan = await OpportunityScan.create({ userId: service._id, serviceId: listing._id, service: { name: listing.name, locations: ['Lahore'] }, queries: ['Hotels in Lahore'], status: 'completed', results: ['High', 'Low', 'Unsaved'].map((grade, index) => ({ id: `qualification-service-${index}`, name: `${grade} Service QA`, location: 'Lahore', organizationName: 'QA Hotel', handle: 'example.invalid', sourceUrl: `https://example.invalid/opportunity-${index}`, domain: 'example.invalid', source: 'Google Search', match: 80, tier: 'high', saved: index < 2 })) });
    return { business, service, admin, other, campaign, job, businessLeads, listing, scan };
  }
  return { ...harness, state, calls, call, cookie, seed, async close() { globalThis.fetch = originalFetch; await harness.close(); } };
}
