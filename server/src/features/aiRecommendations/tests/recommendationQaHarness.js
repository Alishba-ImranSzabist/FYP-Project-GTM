import { startAuthHarness } from '../../auth/tests/authHarness.js';

export async function startRecommendationQa({ serveClient = false } = {}) {
  const harness = await startAuthHarness({ serveClient });
  const { env } = await import('../../../config/env.js');
  Object.assign(env.ai, {
    geminiApiKey: 'qa-only', compatibleApiKey: 'qa-only', compatibleBaseUrl: 'https://provider.invalid/v1',
    requestTimeoutMs: 15000, qwenTimeoutMs: 15000, maxOutputTokens: 4096,
  });
  const realFetch = globalThis.fetch;
  const calls = [];
  const state = { mode: 'success', hold: null, onStart: null };
  const content = {
    audience: { items: [{ title: 'Hotel managers', label: 'Primary audience', match: 82, description: 'Hotel managers seeking reliable services.', reason: 'They purchase locally.' }] },
    channels: { items: [{ title: 'Email', priority: 'High priority', purpose: 'Reach hotel purchasing teams.', formats: 'Personalised email', reason: 'Direct business contact.' }] },
    budget: { range: { min: 1000, max: 2000 }, allocations: [{ label: 'Email pilot', percentage: 60, purpose: 'Test local outreach.' }, { label: 'Content pilot', percentage: 30, purpose: 'Test interest.' }], currency: 'PKR' },
    content: { pillars: [{ title: 'Service benefits', format: 'Post', hook: 'Show a consistent service standard.', goal: 'Trust' }] },
    leadSignals: { keywords: ['hotel purchasing manager Lahore'], businessSearchTerms: ['hotels'], businessSearchLocation: 'Lahore', signals: [{ title: 'Hotel demand', description: 'Public requests for suppliers.' }] },
    schedule: { duration: 'One week', windows: ['Weekday mornings'], weeks: [{ title: 'Test', detail: 'Measure responses.', week: 'Week 1' }] },
  };
  globalThis.fetch = async (url, options = {}) => {
    const target = new URL(typeof url === 'string' ? url : url.url || String(url));
    if (target.origin === harness.url) return realFetch(url, options);
    const gemini = target.hostname === 'generativelanguage.googleapis.com';
    const qwen = target.hostname === 'provider.invalid';
    if (!gemini && !qwen) throw new Error(`Unexpected external request blocked: ${target.hostname}`);
    if (gemini && options.method !== 'POST') return Response.json({ supportedGenerationMethods: ['generateContent'] });
    const body = JSON.parse(options.body);
    const model = gemini ? decodeURIComponent(target.pathname.split('/').at(-1).split(':')[0]) : body.model;
    const prompt = JSON.parse(gemini ? body.contents[0].parts[0].text : body.messages[1].content);
    calls.push({ model, prompt, system: gemini ? body.systemInstruction.parts[0].text : body.messages[0].content, file: gemini ? body.contents[0].parts[1]?.fileData : undefined });
    if (state.onStart) { const notify = state.onStart; state.onStart = null; notify(); }
    if (state.hold) await state.hold;
    if (state.mode === 'qwen-outage' && qwen) return new Response('Error 1033', { status: 530 });
    const plan = {
      overview: { audience: 'Hotel managers', audienceMatch: 82, budgetMin: 1000, budgetMax: 2000, currency: 'PKR', topChannel: 'Email', targetLocations: 'Lahore' },
      strategy: 'Test local hotel outreach.', assessment: { recommendation: 'Test a small email pilot.', rationale: `Relevant to ${prompt.campaign.name}.`, validation: 'Measure replies.' },
      sections: prompt.requiredOutputContract.sections.map(({ id }) => ({ id, summary: `QA recommendation for ${id}`, ...(content[id] || { content: { recommendation: 'Test relevant customer demand.' } }) })),
    };
    if (state.mode === 'invalid') plan.sections = plan.sections.map(({ id }) => ({ id }));
    const result = JSON.stringify(plan);
    return gemini
      ? Response.json({ modelVersion: model, candidates: [{ finishReason: 'STOP', content: { parts: [{ text: result }] } }], usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 20, totalTokenCount: 50 } })
      : Response.json({ model, choices: [{ message: { content: result }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 } });
  };
  return { ...harness, calls, state, async close() { globalThis.fetch = realFetch; await harness.close(); } };
}
