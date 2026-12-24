import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { startAuthHarness } from '../auth/tests/authHarness.js';
import { seedDiscoveryCampaign } from '../dataEnrichment/discoveryQaHarness.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AUTH_QA_PLAYWRIGHT || 'playwright');
const harness = await startAuthHarness({ serveClient: true });
const realFetch = globalThis.fetch;
const calls = [];
const errors = [];
const png = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGOQzMskCTGMahjVkDlsNQAASJHwAX8ltW4AAAAASUVORK5CYII=';
let browser;
let blockImage = false;
let pauseText;
let release;
const button = (root, name) => root.getByRole('button', { name, exact: typeof name === 'string' });
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).first();

async function pick(page, label, name) {
  const picker = page.locator('.pc-field').filter({ has: page.getByText(label, { exact: true }) });
  await picker.locator('summary').click();
  await button(picker, name).click();
}

async function pageFor(actor) {
  const { AUTH_COOKIE, generateToken } = await import('../../utils/generateToken.js');
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await context.route('**/*', route => route.request().url().startsWith(harness.url) ? route.continue() : route.abort());
  await context.addCookies([{ name: AUTH_COOKIE, value: generateToken(actor._id, actor.authVersion), url: harness.url, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  return page;
}

try {
  const { env } = await import('../../config/env.js');
  const { ServiceListing } = await import('../serviceListings/serviceListing.model.js');
  const { PromoContent, PromoPrompt } = await import('./promo.models.js');
  Object.assign(env.ai, { geminiApiKey: 'qa-only', compatibleApiKey: 'qa-only', compatibleBaseUrl: 'https://promo-qa.invalid/v1', requestTimeoutMs: 20000, qwenTimeoutMs: 15000 });
  process.env.CLOUDFLARE_ACCOUNT_ID = '0123456789abcdef0123456789abcdef';
  process.env.CLOUDFLARE_API_TOKEN = 'qa-only';
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url || String(input));
    if (url.origin === harness.url) return realFetch(input, options);
    if (url.hostname === 'api.cloudflare.com') {
      calls.push({ task: 'image' });
      return blockImage ? Response.json({ success: false, errors: [{ code: 10000 }] }, { status: 401 }) : Response.json({ success: true, result: { image: png } });
    }
    const gemini = url.hostname === 'generativelanguage.googleapis.com';
    if (!gemini && url.hostname !== 'promo-qa.invalid') throw new Error('Unexpected external request blocked');
    const body = JSON.parse(options.body);
    const request = JSON.parse(gemini ? body.contents[0].parts[0].text : body.messages.at(-1).content);
    const source = request.context.campaign || request.context.service;
    const task = request.outputFormat.prompt ? 'prompt' : 'content';
    calls.push({ task, type: request.type, source: source.name });
    if (task === 'content' && pauseText) await pauseText;
    const output = task === 'prompt' ? { prompt: `Promote ${source.name} to local customers.` } : {
      headline: `QA ${request.type} creative`, caption: 'A specific caption for local customers.', hashtags: '#Local', cta: 'Book a consultation',
      ...(request.type === 'Reel' ? { scenes: ['Discover the offer', 'See the benefits', 'Book today'].map(text => ({ text, imagePrompt: 'A simple product photograph' })) } : { imagePrompt: 'A simple product photograph' }),
    };
    const text = JSON.stringify(output);
    return gemini ? Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] })
      : Response.json({ model: body.model, choices: [{ finish_reason: 'stop', message: { content: text } }] });
  };
  browser = await chromium.launch({ headless: true, ...(process.env.AUTH_QA_CHROME && { executablePath: process.env.AUTH_QA_CHROME }) });
  const [business, service, admin] = await harness.User.create(['business', 'service_provider', 'admin'].map((role, index) => ({ role, fullName: `Promo QA ${index}`, companyName: 'Promo QA', email: `promo-browser-${index}@example.invalid`, password: 'Cedar#River27', isEmailVerified: true })));
  const { campaign } = await seedDiscoveryCampaign(harness, business);
  const listing = await ServiceListing.create({ userId: service._id, name: 'QA Photography Listing', category: 'photography', status: 'active', description: 'Product photography for cafes in Lahore.', locations: ['Lahore'] });

  for (const [actor, path, source, sourceLabel, format] of [[business, '/promotional-content', campaign, 'Campaign', 'Post'], [service, '/service-promotional-content', listing, 'Service', 'Story']]) {
    const page = await pageFor(actor);
    await page.goto(`${harness.url}${path}`);
    await heading(page, 'AI Promotional Content').waitFor();
    assert.equal(await button(page, 'Continue to content type').isDisabled(), true);
    await pick(page, `Select existing ${sourceLabel}`, source.name);
    await button(page, 'Continue to content type').click();
    const prompt = page.getByLabel('Content generation prompt');
    await button(page, new RegExp(`^${format} `)).click();
    await button(page, 'Edit Prompt').click();
    await prompt.fill('');
    assert.equal(await button(page, 'Save Prompt').isDisabled(), true);
    await prompt.fill('QA edited promotional prompt for this source.');
    await page.reload();
    await heading(page, 'Select Content Type').waitFor();
    assert.equal(await prompt.inputValue(), 'QA edited promotional prompt for this source.');
    await button(page, 'Save Prompt').click();
    await PromoPrompt.updateMany({ userId: actor._id, type: format }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await button(page, 'Generate Content').click();
    await page.getByText('Regenerate the prompt to continue.').waitFor();
    assert.equal(await button(page, 'Generate Content').isDisabled(), true);
    await button(page, 'Regenerate Prompt').click();

    blockImage = true;
    await button(page, 'Generate Content').click();
    await page.getByText(/valid Workers AI token/).first().waitFor();
    await button(page.locator('section.pc-card'), 'Review content').click();
    assert.equal(await button(page, 'Approve & Save').isDisabled(), true);
    await page.reload();
    await button(page, 'Generate / Retry Image').waitFor();
    blockImage = false;
    await button(page, 'Generate / Retry Image').click();
    await button(page, 'View Full Image').click();
    await page.reload();
    const imageDialog = page.getByRole('dialog', { name: 'Full content preview' });
    await imageDialog.waitFor();
    const pngDownload = page.waitForEvent('download');
    await button(imageDialog, 'Download Image (PNG)').click();
    const image = await pngDownload;
    assert.match(image.suggestedFilename(), /\.png$/);
    assert.equal((await readFile(await image.path())).toString('hex', 0, 8), '89504e470d0a1a0a');
    await button(imageDialog, 'Back to Review').click();
    await button(page, 'Edit Content').click();
    await page.getByLabel('Caption / ad copy', { exact: true }).fill('');
    await button(page, 'Save Draft').click();
    await page.getByText('Complete the headline, caption and call to action first.').waitFor();
    await page.getByLabel('Caption / ad copy', { exact: true }).fill('QA caption kept through refresh.');
    await page.reload();
    await heading(page, 'Content editor').waitFor();
    assert.equal(await page.getByLabel('Caption / ad copy', { exact: true }).inputValue(), 'QA caption kept through refresh.');
    await button(page, 'Approve & Save').click();
    await heading(page, 'AI Promotional Content').waitFor();

    await button(page, 'Continue to content type').click();
    await button(page, /^Reel /).click();
    const before = calls.filter(call => call.task === 'content' && call.source === source.name).length;
    pauseText = new Promise(resolve => { release = resolve; });
    const posted = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/promotional-content'));
    await button(page, 'Generate Content').click();
    const { requestId } = (await posted).postDataJSON();
    for (let attempt = 0; attempt < 80 && !await PromoContent.exists({ requestId }); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(await PromoContent.exists({ requestId }));
    const requestPath = `**/api/promotional-content/requests/${requestId}`;
    let polled = 0;
    await page.route(requestPath, route => ++polled === 1 ? route.fulfill({ status: 503, json: { message: 'Backend restarting' } }) : route.continue());
    await page.reload();
    await heading(page, 'AI Content Generation').waitFor();
    const recovered = page.waitForResponse(response => response.url().endsWith(`/requests/${requestId}`) && response.ok());
    release();
    pauseText = null;
    await recovered;
    assert.equal(calls.filter(call => call.task === 'content' && call.source === source.name).length, before + 1);
    await button(page, 'Continue Reel Generation').click();
    await page.locator('progress[value="5"]').waitFor({ timeout: 120000 });
    await button(page.locator('section.pc-card'), 'Review content').click();
    await button(page, 'View Full Reel').click();
    const reelDialog = page.getByRole('dialog', { name: 'Full Reel preview' });
    const mp4Download = page.waitForEvent('download');
    await button(reelDialog, 'Download Reel (MP4)').click();
    const reel = await mp4Download;
    assert.match(reel.suggestedFilename(), /\.mp4$/);
    assert.equal((await readFile(await reel.path())).toString('ascii', 4, 8), 'ftyp');
    await button(reelDialog, 'Back to Review').click();
    await button(page, 'Approve & Save').click();
    await heading(page, 'AI Promotional Content').waitFor();
    await page.getByRole('row').filter({ hasText: 'QA Reel creative' }).getByText(/Downloaded/).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${path} overflows the mobile viewport`);
    await page.goto(`${harness.url}/admin/promotional-content`);
    await page.waitForURL('**/dashboard');
    console.log('PROMO_BROWSER_OK', actor.role, 'expired prompt, refresh, provider failure, PNG/MP4 downloads, approval and history');
  }

  const page = await pageFor(admin);
  await page.goto(`${harness.url}/admin/promotional-content`);
  await button(page, /Prompt Configuration/).click();
  await pick(page, 'User role', 'Service');
  await pick(page, 'Content type', 'Story');
  const instructions = page.getByLabel('Instructions for AI-generated user prompt');
  await instructions.fill('');
  await button(page, 'Save Configuration').click();
  await page.getByText('Both prompts must contain 1-4000 characters.').waitFor();
  await instructions.fill('QA service story instructions for {{saved_context}}.');
  await page.reload();
  await heading(page, 'Prompt Configuration').waitFor();
  await button(page, 'Save Configuration').click();
  await page.getByText('Service prompt configuration saved.').waitFor();
  assert.equal(await instructions.inputValue(), 'QA service story instructions for {{saved_context}}.');
  await button(page, /Content Rules/).click();
  const daily = page.getByLabel('Daily image requests per user', { exact: true });
  await daily.fill('0');
  await button(page, 'Save Settings').click();
  await page.getByText('Enter valid daily and regeneration limits.').waitFor();
  await daily.fill('41');
  await page.reload();
  await heading(page, 'Content Quality & Rules').waitFor();
  await button(page, 'Save Settings').click();
  await page.getByText('Content settings saved for both roles.').waitFor();
  assert.equal(await daily.inputValue(), '41');
  await button(page, /Generation Logs/).click();
  await pick(page, 'Role', 'Service');
  await page.reload();
  await heading(page, 'Content Generation Logs').waitFor();
  const entries = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Service', exact: true }) });
  await entries.first().waitFor();
  assert.equal(await page.getByRole('row').filter({ hasText: 'Business' }).count(), 0);
  assert.ok(await entries.count() >= 2);
  await page.goto(`${harness.url}/promotional-content`);
  await page.waitForURL('**/dashboard');
  console.log('PROMO_BROWSER_OK admin persisted settings, invalid limits, actual logs and role restrictions');
  assert.deepEqual(errors, []);
} finally {
  release?.();
  await browser?.close();
  globalThis.fetch = realFetch;
  await harness.close();
}
