import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startRecommendationQa } from './recommendationQaHarness.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AUTH_QA_PLAYWRIGHT || 'playwright');
const harness = await startRecommendationQa({ serveClient: true });
const base = '/admin/ai-model-management';
let browser;
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });

async function account(role) {
  const user = await harness.User.create({ role, fullName: 'Recommendation QA', companyName: 'QA Workspace', email: `${role}-recommendation@example.invalid`, password: 'Cedar#River27', isEmailVerified: true });
  const { generateToken } = await import('../../../utils/generateToken.js');
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.route('**/*', route => route.request().url().startsWith(harness.url) ? route.continue() : route.abort());
  await context.addCookies([{ name: 'gtm_token', value: generateToken(user._id, user.authVersion), url: harness.url, httpOnly: true }]);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  return { user, page, context };
}

async function choose(page, label, option) {
  const picker = page.locator('.air-picker').filter({ has: page.getByText(label, { exact: true }) });
  await picker.locator('summary').click();
  await picker.getByRole('button', { name: option, exact: true }).click();
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.AUTH_QA_CHROME && { executablePath: process.env.AUTH_QA_CHROME }) });
  const { Campaign } = await import('../../campaigns/campaign.model.js');
  const { AIRecommendation } = await import('../models/aiRecommendation.model.js');
  const { AIRecommendationConfig } = await import('../models/aiRecommendationConfig.model.js');
  const { getOrCreateRecommendationConfig } = await import('../services/admin/recommendationConfig.service.js');
  const admin = await account('admin');
  const business = await account('business');
  const service = await account('service_provider');
  const config = await getOrCreateRecommendationConfig();
  await AIRecommendationConfig.updateOne({ _id: config._id }, { $set: { aiModels: [{ id: 'gemini-3.5-flash-lite', provider: 'gemini', enabled: true }, { id: 'qwen2.5-coder:14b', provider: 'openai-compatible', enabled: true }] } });
  const campaign = await Campaign.create({ userId: business.user._id, name: 'QA hotel campaign', productName: 'Laundry service', objective: 'generate_leads', audienceType: 'b2b', targetLocations: ['Lahore'], keywords: ['hotel laundry'], status: 'draft', updatedAt: new Date(Date.now() - 10 * 86400000) });
  await Campaign.insertMany(Array.from({ length: 51 }, (_, index) => ({ userId: business.user._id, name: `QA incomplete draft ${index}`, status: 'draft' })));

  let page = admin.page;
  await page.goto(`${harness.url}${base}/providers`);
  await page.locator('.aimm-gemini-model-row').first().waitFor();
  await page.locator('.aimm-gemini-model-row').nth(1).getByRole('button', { name: 'Move up' }).click();
  await page.reload();
  await page.locator('.aimm-gemini-model-row').first().waitFor();
  assert.equal(await page.locator('.aimm-gemini-model-row select').first().inputValue(), 'qwen2.5-coder:14b');
  await button(page, 'Save models').click();
  await page.getByText('AI model and fallback settings saved.', { exact: true }).waitFor();
  await page.goto(`${harness.url}${base}/prompts`);
  const prompt = page.getByLabel('Prompt instructions');
  await prompt.fill('Keep guidance specific to local hotel buyers and test demand carefully.');
  await page.reload();
  await prompt.waitFor();
  assert.equal(await prompt.inputValue(), 'Keep guidance specific to local hotel buyers and test demand carefully.');
  await button(page, 'Publish prompt').click();
  await page.getByText('Published. This guidance applies to new recommendations.', { exact: true }).waitFor();
  await page.goto(`${harness.url}${base}/recommendations`);
  const section = page.locator('.aimm-recommendation-row').filter({ hasText: 'Content Strategy Recommendation' });
  await section.waitFor();
  const toggle = section.locator('input[type="checkbox"]');
  await toggle.uncheck();
  await page.reload();
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  await button(page, 'Publish sections').click();
  await page.getByText('Section settings published for new recommendations.', { exact: true }).waitFor();
  assert.equal((await AIRecommendationConfig.findById(config._id)).sections.find(item => item.id === 'content').enabled, false);
  await page.goto(`${harness.url}${base}`);
  await page.locator('.aimm-routing-pills').getByText('Qwen 2.5 Coder 14B', { exact: true }).waitFor();
  console.log('AI_ADMIN_BROWSER_OK persisted model ordering, prompt draft/publish and section draft/publish');

  page = business.page;
  await page.goto(`${harness.url}/ai-recommendations`);
  await heading(page, 'Choose a campaign').waitFor();
  assert.equal(await button(page, 'Generate recommendations').isEnabled(), false);
  await choose(page, 'Your campaigns', 'QA hotel campaign · Draft');
  await choose(page, 'AI model', 'Qwen 2.5 Coder 14B');
  await page.getByRole('button', { name: /Creative/ }).click();
  await page.reload();
  await heading(page, 'Choose a campaign').waitFor();
  await heading(page, 'QA hotel campaign').waitFor();
  assert.equal(await page.getByRole('button', { name: /Creative/ }).getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('.air-gemini-picker summary').textContent(), /Qwen 2.5 Coder 14B/);
  let release, started;
  harness.state.hold = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  harness.state.onStart = started;
  await button(page, 'Generate recommendations').click();
  await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(new Error('Provider call not started')), 10000))]);
  await page.reload();
  release();
  harness.state.hold = null;
  await heading(page, 'AI recommendation').waitFor();
  assert.match(await page.locator('.air-results__header').textContent(), /qwen2.5-coder:14b/);
  assert.equal(await AIRecommendation.countDocuments({ userId: business.user._id }), 1);
  assert.equal(harness.calls.length, 2);
  assert.ok(harness.calls.every(call => call.prompt.campaign.name === campaign.name));
  assert.equal(await page.locator('.air-results__tab').filter({ hasText: 'Content Strategy Recommendation' }).count(), 0);
  await page.locator('.air-results__tab').filter({ hasText: 'Lead Discovery Signals' }).click();
  await page.getByRole('link', { name: 'Back to recommendations', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('link', { name: 'Back to recommendations', exact: true }).waitFor();
  const offlineAuth = route => route.fulfill({ status: 503, json: { message: 'Backend restarting' } });
  await page.route('**/api/auth/me', offlineAuth);
  await page.reload();
  await button(page, 'Retry session').waitFor();
  await page.unroute('**/api/auth/me', offlineAuth);
  await button(page, 'Retry session').click();
  await page.getByRole('link', { name: 'Back to recommendations', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Back to recommendations', exact: true }).click();
  await button(page, 'Save as draft').click();
  await heading(page, 'Draft saved').waitFor();
  await page.reload();
  await heading(page, 'Draft saved').waitFor();
  await button(page, 'Mark as approved').click();
  await heading(page, 'Plan approved').waitFor();
  await page.getByRole('link', { name: 'Use in Data & Enrichment', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Saved history', exact: true }).click();
  await heading(page, 'Saved recommendations').waitFor();
  await button(page, 'View recommendation').click();
  await heading(page, 'Plan approved').waitFor();
  await page.reload();
  await heading(page, 'Plan approved').waitFor();
  await page.getByRole('link', { name: 'Back to saved history', exact: true }).waitFor();
  harness.state.mode = 'invalid';
  await button(page, 'Regenerate').click();
  await page.getByText(/No enabled AI model completed the recommendation/).first().waitFor();
  await heading(page, 'Plan approved').waitFor();
  assert.equal(await AIRecommendation.countDocuments({ userId: business.user._id }), 1);
  await page.getByRole('link', { name: 'Back to saved history', exact: true }).click();
  await button(page, 'View recommendation').waitFor();
  await page.getByRole('button', { name: 'Delete saved recommendation for QA hotel campaign' }).click();
  await button(page, 'Remove recommendation').click();
  await page.getByText('No saved recommendations yet.', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Back to setup', exact: true }).click();
  await heading(page, 'Choose a campaign').waitFor();
  console.log('AI_BUSINESS_BROWSER_OK pagination, input validation, selected model/style, pending recovery, detail refresh, draft/approval, protected failure and deletion');

  await admin.page.goto(`${harness.url}${base}/usage-logs`);
  await admin.page.getByText('Generation failed', { exact: false }).first().waitFor();
  await admin.page.getByText('Plan generated', { exact: false }).first().waitFor();
  for (const [actor, path] of [[business, base], [service, '/ai-recommendations'], [admin, '/ai-recommendations']]) {
    await actor.page.goto(`${harness.url}${path}`);
    await actor.page.waitForURL('**/dashboard');
  }
  for (const [actor, path] of [[business, '/ai-recommendations'], [admin, `${base}/providers`]]) {
    await actor.page.setViewportSize({ width: 390, height: 844 });
    await actor.page.goto(`${harness.url}${path}`);
    await actor.page.locator('h1').first().waitFor();
    assert.ok(await actor.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  assert.deepEqual(errors, []);
  console.log('AI_RECOMMENDATION_BROWSER_OK role guards, admin usage logs and mobile layout');
} finally { await browser?.close(); await harness.close(); }
