import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { startDiscoveryQa, seedDiscoveryCampaign } from './discoveryQaHarness.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AUTH_QA_PLAYWRIGHT || 'playwright');
const harness = await startDiscoveryQa({ serveClient: true });
let browser;
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });

async function account(role) {
  const user = await harness.User.create({ role, fullName: 'Discovery QA', companyName: 'QA Workspace', email: `${role}-discovery@example.invalid`, password: 'Cedar#River27', isEmailVerified: true });
  const { generateToken } = await import('../../utils/generateToken.js');
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await context.route('**/*', route => route.request().url().startsWith(harness.url) ? route.continue() : route.abort());
  await context.addCookies([{ name: 'gtm_token', value: generateToken(user._id, user.authVersion), url: harness.url, httpOnly: true }]);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  return { user, page, context };
}

async function waitFor(predicate, label) {
  for (let i = 0; i < 120; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function restartRecovery(page, path, progressHeading) {
  const offline = route => route.fulfill({ status: 503, json: { message: 'Backend restarting' } });
  await page.route('**/api/auth/me', offline);
  await page.reload();
  await button(page, 'Retry session').waitFor();
  assert.equal(new URL(page.url()).pathname, path);
  await page.unroute('**/api/auth/me', offline);
  await button(page, 'Retry session').click();
  await heading(page, progressHeading).waitFor();
}

async function checkExport(page, name, content) {
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  assert.match(download.suggestedFilename(), /\.csv$/);
  assert.ok((await readFile(await download.path(), 'utf8')).includes(content));
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.AUTH_QA_CHROME && { executablePath: process.env.AUTH_QA_CHROME }) });
  const { ServiceListing } = await import('../serviceListings/serviceListing.model.js');
  const { DataCollectionJob, Lead, ScraperSettings } = await import('./dataEnrichment.models.js');
  const { OpportunityScan, OpportunityScraperSettings } = await import('../opportunities/opportunity.models.js');
  const business = await account('business');
  const provider = await account('service_provider');
  const admin = await account('admin');
  const { campaign } = await seedDiscoveryCampaign(harness, business.user);
  const service = await ServiceListing.create({ userId: provider.user._id, name: 'QA video editing', status: 'active', category: 'video_editing', description: 'Video editing for hotels.', keywords: ['video editing'], locations: ['Islamabad'] });

  let page = business.page;
  await page.goto(`${harness.url}/data-enrichment`);
  await heading(page, 'Saved history').waitFor();
  await button(page, 'New collection').click();
  await heading(page, 'Collection setup').waitFor();
  await page.locator('#de-campaign').click();
  await button(page, campaign.name).click();
  await page.locator('#de-market').fill('London');
  await page.locator('#de-keyword').fill('???');
  await page.locator('#de-limit').fill('0');
  assert.equal(await button(page, 'Start collection').isEnabled(), false);
  assert.equal(await page.locator('#de-market').getAttribute('aria-invalid'), 'true');
  await page.locator('#de-market').fill('Gulberg, Lahore');
  await page.locator('#de-keyword').fill('boutique hotel');
  await page.locator('#de-audience').fill('Hotel managers who need regular laundry pickup.');
  await page.locator('#de-limit').fill('3');
  await button(page, 'Save draft').click();
  await page.reload();
  await heading(page, 'Collection setup').waitFor();
  assert.equal(await page.locator('#de-keyword').inputValue(), 'boutique hotel');
  assert.equal(await page.locator('#de-audience').inputValue(), 'Hotel managers who need regular laundry pickup.');
  assert.equal(await page.locator('#de-limit').inputValue(), '3');
  await button(page, 'Start collection').click();
  await heading(page, 'Collection progress').waitFor();
  await waitFor(() => harness.runs.size === 1, 'business actor start');
  await button(page, 'Pause display').click();
  await button(page, 'Resume display').waitFor();
  await button(page, 'Resume display').click();
  await restartRecovery(page, '/data-enrichment', 'Collection progress');
  assert.equal(harness.runs.size, 1);
  harness.state.autoComplete = true;
  await waitFor(async () => Boolean(await DataCollectionJob.exists({ userId: business.user._id, status: 'completed' })), 'business completion');
  await button(page, 'Review collected leads').click();
  await heading(page, 'Enriched leads').waitFor();
  await page.getByText('QA Hotel One', { exact: true }).first().waitFor();
  await page.getByRole('textbox', { name: 'Search collected leads' }).fill('QA Hotel One');
  await page.getByRole('checkbox', { name: 'Select QA Hotel One' }).check();
  await page.reload();
  await heading(page, 'Enriched leads').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Search collected leads' }).inputValue(), 'QA Hotel One');
  assert.equal(await page.getByRole('checkbox', { name: 'Select QA Hotel One' }).isChecked(), true);
  harness.state.apolloCreditError = true;
  await page.getByRole('button', { name: /Enrich selected with Apollo/ }).click();
  await page.getByText(/Apollo credits are exhausted for this billing cycle/).first().waitFor();
  harness.state.apolloCreditError = false;
  await page.getByRole('button', { name: /Enrich selected with Apollo/ }).click();
  await page.getByText('jane@hotel.example.com', { exact: true }).waitFor();
  await button(page, 'Find email and phone with FullEnrich').click();
  await page.getByText('+923001234567', { exact: false }).first().waitFor();
  await checkExport(page, 'Export selected', 'QA Hotel One');
  await button(page, 'Save selected leads').click();
  await waitFor(async () => await Lead.countDocuments({ userId: business.user._id }) === 1, 'saved business lead');
  await page.locator('.de-step').filter({ hasText: 'Saved history' }).click();
  await button(page, 'View saved leads').click();
  await page.getByText('QA Hotel One', { exact: true }).first().waitFor();
  await page.reload();
  await button(page, 'Back to saved history').waitFor();
  await page.getByText('QA Hotel One', { exact: true }).first().waitFor();
  await button(page, 'Back to saved history').click();
  await button(page, 'Delete').click();
  await button(page, 'Remove from history').click();
  await heading(page, 'No saved leads yet').waitFor();
  await button(page, 'New collection').click();
  await heading(page, 'Collection setup').waitFor();
  // Previous approved campaign can be selected again for a new run.
  await page.locator('#de-campaign').click();
  await button(page, campaign.name).click();
  await page.locator('#de-keyword').fill('hotel');
  await page.locator('#de-market').fill('Gulberg, Lahore');
  await page.locator('#de-limit').fill('3');
  harness.state.autoComplete = false;
  await button(page, 'Start collection').click();
  await waitFor(() => harness.runs.size >= 2, 'second collection actor');
  await button(page, 'Cancel run').click();
  await waitFor(async () => Boolean(await DataCollectionJob.exists({ userId: business.user._id, status: 'cancelled' })), 'business cancellation');
  await page.getByText(/Collection cancelled/).first().waitFor();
  console.log('BUSINESS_DISCOVERY_BROWSER_OK validation, draft/selection persistence, pause/restart, Apollo/FullEnrich, export, history and cancel');

  page = provider.page;
  await page.goto(`${harness.url}/opportunities`);
  await heading(page, 'Saved history').waitFor();
  await button(page, 'New scan').click();
  await page.locator('#opp-service').waitFor();
  await page.locator('#opp-service').selectOption(String(service._id));
  await page.locator('#opp-record-limit').fill('1');
  assert.equal(await button(page, 'Start opportunity scan').isEnabled(), false);
  await page.locator('#opp-record-limit').fill('6');
  await page.reload();
  await page.locator('#opp-record-limit').waitFor();
  assert.equal(await page.locator('#opp-record-limit').inputValue(), '6');
  assert.equal(await page.locator('#opp-service').inputValue(), String(service._id));
  await button(page, 'Start opportunity scan').click();
  await heading(page, 'Searching for opportunities').waitFor();
  await button(page, 'Pause display').click();
  await button(page, 'Resume display').waitFor();
  await button(page, 'Resume display').click();
  const starts = harness.runs.size;
  await restartRecovery(page, '/opportunities', 'Searching for opportunities');
  assert.equal(harness.runs.size, starts);
  harness.state.autoComplete = true;
  await heading(page, 'Discovery complete').waitFor();
  await button(page, 'View opportunities').click();
  await heading(page, 'Public opportunities').waitFor();
  const checkbox = page.locator('.opp-discovery-table tbody input[type="checkbox"]').first();
  await checkbox.check();
  await page.reload();
  await heading(page, 'Public opportunities').waitFor();
  assert.equal(await checkbox.isChecked(), true);
  const storedScan = await OpportunityScan.findOne({ userId: provider.user._id, status: 'completed' });
  await OpportunityScan.updateOne({ _id: storedScan._id, 'results.id': storedScan.results[0].id }, { $set: { 'results.$.companyWebsite': 'https://hotel.example.com', 'results.$.websiteContactLookup': { status: 'found' }, 'results.$.listingContactLookup': { status: 'found' } } });
  await page.reload();
  await heading(page, 'Public opportunities').waitFor();
  harness.state.apolloCreditError = true;
  await button(page, 'Enrich by Apollo').click();
  await page.getByText(/Apollo credits are exhausted for this billing cycle/).first().waitFor();
  harness.state.apolloCreditError = false;
  await checkbox.check();
  await checkExport(page, 'Export selected', 'Opportunity');
  await button(page, 'Save selected leads').click();
  await waitFor(async () => Boolean(await OpportunityScan.exists({ userId: provider.user._id, 'results.saved': true })), 'saved opportunity');
  await page.locator('.opp-step').filter({ hasText: 'Saved history' }).click();
  await button(page, 'View saved leads').click();
  await button(page, 'Back to saved history').waitFor();
  await page.reload();
  await button(page, 'Back to saved history').waitFor();
  await button(page, 'Back to saved history').click();
  await page.locator('.opp-history-card').getByRole('button', { name: 'Delete' }).click();
  await button(page, 'Remove from history').click();
  await heading(page, 'No saved leads yet').waitFor();
  await button(page, 'New scan').click();
  await page.locator('#opp-record-limit').waitFor();
  harness.state.autoComplete = false;
  await button(page, 'Start opportunity scan').click();
  await heading(page, 'Searching for opportunities').waitFor();
  await button(page, 'Cancel run').click();
  await heading(page, 'Scan cancelled').waitFor();
  console.log('SERVICE_DISCOVERY_BROWSER_OK limit validation, setup/selection refresh, pause/restart, export, saved history and cancel');

  for (const [actor, path, Model] of [[business, '/data-enrichment/apify-scrapers', ScraperSettings], [provider, '/opportunities/apify-scrapers', OpportunityScraperSettings]]) {
    await actor.page.goto(`${harness.url}${path}`);
    const max = actor.page.getByLabel('Maximum records for this source', { exact: true }).first();
    await max.waitFor();
    await max.fill('7');
    await actor.page.reload();
    await max.waitFor();
    assert.equal(await max.inputValue(), '7');
    await button(actor.page, 'Save changes').click();
    await actor.page.getByText('Scraper settings saved.', { exact: true }).waitFor();
    assert.ok(await Model.exists({ userId: actor.user._id }));
    await actor.page.reload();
    await max.waitFor();
    assert.equal(await max.inputValue(), '7');
  }
  for (const [actor, path] of [[business, '/opportunities'], [provider, '/data-enrichment'], [admin, '/opportunities'], [admin, '/data-enrichment']]) {
    await actor.page.goto(`${harness.url}${path}`);
    await actor.page.waitForURL('**/dashboard');
  }
  for (const [actor, path] of [[business, '/data-enrichment?view=setup'], [provider, '/opportunities?stage=setup']]) {
    await actor.page.setViewportSize({ width: 390, height: 844 });
    await actor.page.goto(`${harness.url}${path}`);
    await actor.page.locator('h1').first().waitFor();
    await actor.page.locator(actor === business ? '#de-campaign' : '#opp-service').waitFor();
    const layout = await actor.page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      overflowing: [...document.querySelectorAll('main *')].map(el => ({ cls: String(el.className), right: Math.round(el.getBoundingClientRect().right) })).filter(el => el.right > innerWidth + 1).slice(0, 12) }));
    assert.ok(layout.scrollWidth <= layout.width + 1, `${path}: ${JSON.stringify(layout)}`);
  }
  assert.deepEqual(errors, []);
  console.log('DISCOVERY_BROWSER_OK scraper settings, role access and responsive layout');
} finally { await browser?.close(); await harness.close(); }
