import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startAuthHarness } from '../auth/tests/authHarness.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AUTH_QA_PLAYWRIGHT || 'playwright');
const harness = await startAuthHarness({ serveClient: true });
let browser;
const errors = [];
const field = (page, name) => page.locator(`.cmp-form [name="${name}"]`);
const next = page => page.getByRole('button', { name: /^Next:/ });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const card = (page, name) => page.locator('.cmp-card').filter({ has: heading(page, name) });

async function account(role) {
  const user = await harness.User.create({ role, fullName: 'Wizard QA', companyName: 'QA Workspace', email: `${role}-wizard@example.invalid`, password: 'Cedar#River27', isEmailVerified: true });
  const { generateToken } = await import('../../utils/generateToken.js');
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.route('**/*', route => route.request().url().startsWith(harness.url) ? route.continue() : route.abort());
  await context.addCookies([{ name: 'gtm_token', value: generateToken(user._id, user.authVersion), url: harness.url, httpOnly: true }]);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  return { user, page, context };
}

async function waitForRecord(Model, userId, query = {}) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const item = await Model.findOne({ userId, ...query }).lean();
    if (item) return item;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Expected saved record was not found');
}

async function addChip(page, placeholder, text) {
  const input = page.getByPlaceholder(placeholder, { exact: true });
  await input.fill(text);
  await input.press('Enter');
}

async function deleteCard(page, title) {
  const row = card(page, title);
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  await row.getByRole('button', { name: 'Cancel', exact: true }).click();
  await row.waitFor();
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  await row.getByRole('button', { name: 'Yes, delete', exact: true }).click();
  await row.waitFor({ state: 'detached' });
}

async function listError(page, url, route, emptyText) {
  await page.route(route, r => r.fulfill({ json: { success: true, data: {} } }));
  await page.goto(`${harness.url}${url}`);
  await page.getByText('The server returned an incomplete response. Please try again.', { exact: true }).waitFor();
  assert.equal(await page.getByText(emptyText, { exact: true }).count(), 0);
  await page.unroute(route);
  await button(page, 'Retry').click();
  await page.getByText(emptyText, { exact: true }).waitFor();
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.AUTH_QA_CHROME && { executablePath: process.env.AUTH_QA_CHROME }) });
  const { Campaign } = await import('./campaign.model.js');
  const { ServiceListing } = await import('../serviceListings/serviceListing.model.js');
  const { campaignToday } = await import('./campaign.validation.js');
  const today = campaignToday();
  const end = new Date(new Date(`${today}T00:00:00Z`).getTime() + 7 * 86400000).toISOString().slice(0, 10);
  const business = await account('business');
  const service = await account('service_provider');
  const admin = await account('admin');
  let page = business.page;

  await listError(page, '/campaigns', '**/api/campaigns?*', 'No campaigns yet');
  await page.goto(`${harness.url}/dashboard`);
  await page.getByRole('link', { name: '+ New Campaign', exact: true }).click();
  await heading(page, 'Campaign basics').waitFor();
  // The first successful create is committed, then its response is deliberately dropped.
  let dropped = false;
  const loseResponse = async route => {
    if (route.request().method() !== 'POST' || dropped) return route.continue();
    if (route.request().postDataJSON().name !== 'QA hotel campaign') return route.fulfill({ status: 503, json: { message: 'Temporary outage' } });
    await route.fetch();
    dropped = true;
    await route.abort();
  };
  await page.route('**/api/campaigns', loseResponse);
  await next(page).click();
  assert.equal(await field(page, 'name').getAttribute('aria-invalid'), 'true');
  await field(page, 'name').fill('123???');
  await button(page, 'Generate leads').click();
  await field(page, 'productName').fill('Hotel laundry');
  await next(page).click();
  await page.getByText('Enter meaningful text for this field.', { exact: true }).first().waitFor();

  await field(page, 'name').fill('QA hotel campaign');
  await field(page, 'description').fill('Laundry pickup and delivery for local hotels.');
  await waitForRecord(Campaign, business.user._id, { name: 'QA hotel campaign' });
  assert.equal(dropped, true);
  await page.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith('gtm:campaign:unfinished:') && JSON.parse(localStorage.getItem(key))?.creationId));
  await page.reload();
  await heading(page, 'Campaign basics').waitFor();
  assert.equal(await field(page, 'name').inputValue(), 'QA hotel campaign');
  await next(page).click();
  await heading(page, 'Audience & market').waitFor();
  await page.locator('.cmp-location-trigger').click();
  await page.getByLabel('Add a whole city (optional)').fill('Lahore');
  await button(page, 'Add city').click();
  await heading(page, 'Audience & market').waitFor();
  await button(page, 'Businesses (B2B)').click();
  await addChip(page, '+ Add keyword', 'hotel laundry');
  await addChip(page, '+ Add keyword', 'HOTEL LAUNDRY');
  assert.equal(await page.getByRole('button', { name: /Remove hotel laundry/i }).count(), 1);
  await page.getByPlaceholder('+ Add keyword', { exact: true }).fill('');
  await next(page).click();
  await heading(page, 'Budget & timing').waitFor();
  await field(page, 'budget').fill('-10');
  await field(page, 'startDate').fill(today);
  await field(page, 'endDate').fill(today);
  await button(page, 'Email outreach').click();
  await next(page).click();
  assert.equal(await field(page, 'budget').getAttribute('aria-invalid'), 'true');
  assert.equal(await field(page, 'endDate').getAttribute('aria-invalid'), 'true');
  await field(page, 'budget').fill('5000');
  await field(page, 'endDate').fill(end);
  await waitForRecord(Campaign, business.user._id, { wizardStep: 2, name: 'QA hotel campaign' });
  await page.reload();
  await heading(page, 'Budget & timing').waitFor();
  assert.equal(await field(page, 'budget').inputValue(), '5000');
  assert.equal(await field(page, 'endDate').inputValue(), end);
  assert.equal(await Campaign.countDocuments({ userId: business.user._id }), 1);
  // Session recovery on a simulated server restart retains the wizard step.
  const offlineAuth = route => route.fulfill({ status: 503, json: { message: 'Backend restarting' } });
  await page.route('**/api/auth/me', offlineAuth);
  await page.reload();
  await button(page, 'Retry session').waitFor();
  await page.unroute('**/api/auth/me', offlineAuth);
  await button(page, 'Retry session').click();
  await heading(page, 'Budget & timing').waitFor();
  await next(page).click();
  await heading(page, 'Review your campaign').waitFor();
  await button(page, 'Launch campaign').click();
  await card(page, 'QA hotel campaign').waitFor();
  assert.equal(await Campaign.countDocuments({ userId: business.user._id, status: 'active' }), 1);
  await page.getByRole('tab', { name: /^Active/ }).click();
  await page.reload();
  await card(page, 'QA hotel campaign').waitFor();
  assert.equal(await page.getByRole('tab', { name: /^Active/ }).getAttribute('aria-selected'), 'true');
  await card(page, 'QA hotel campaign').getByRole('link', { name: 'Edit' }).click();
  await heading(page, 'Review your campaign').waitFor();
  await button(page, 'Save changes').click();
  await card(page, 'QA hotel campaign').waitFor();
  await card(page, 'QA hotel campaign').getByRole('button', { name: 'Duplicate' }).click();
  await card(page, 'QA hotel campaign (copy)').waitFor();
  await deleteCard(page, 'QA hotel campaign (copy)');
  await deleteCard(page, 'QA hotel campaign');
  assert.equal(await Campaign.countDocuments({ userId: business.user._id }), 0);
  await page.getByRole('link', { name: 'New campaign', exact: true }).first().click();
  await heading(page, 'Campaign basics').waitFor();
  await field(page, 'name').fill('QA unfinished campaign');
  await button(page, 'Save as draft').click();
  await card(page, 'QA unfinished campaign').waitFor();
  assert.equal(await Campaign.countDocuments({ userId: business.user._id, status: 'draft' }), 1);
  await deleteCard(page, 'QA unfinished campaign');
  console.log('CAMPAIGN_BROWSER_OK create, validation, lost response, restart, refresh, filter, edit, duplicate, delete');

  page = service.page;
  await listError(page, '/services', '**/api/service-listings?*', 'No services yet');
  await page.getByRole('link', { name: 'Add service', exact: true }).first().click();
  await heading(page, 'What do you offer?').waitFor();
  await next(page).click();
  assert.equal(await field(page, 'name').getAttribute('aria-invalid'), 'true');
  await field(page, 'name').fill('QA photography');
  await button(page, '+ Other').click();
  await field(page, 'description').fill('Professional product photographs for local brands.');
  await addChip(page, '+ Add keyword', 'product photography');
  await next(page).click();
  assert.equal(await field(page, 'customCategory').getAttribute('aria-invalid'), 'true');
  await field(page, 'customCategory').fill('Product photography');
  await next(page).click();
  await heading(page, 'Details & terms').waitFor();
  await field(page, 'rate').fill('-500');
  await field(page, 'portfolioLink').fill('javascript:alert(1)');
  await field(page, 'languages').fill('12345');
  await next(page).click();
  for (const name of ['rate', 'portfolioLink', 'languages']) assert.equal(await field(page, name).getAttribute('aria-invalid'), 'true');
  await field(page, 'rate').fill('PKR 5000');
  await field(page, 'portfolioLink').fill('https://example.invalid/portfolio');
  await field(page, 'languages').fill('Urdu, English');
  const saved = await waitForRecord(ServiceListing, service.user._id, { wizardStep: 1, rate: 'PKR 5000' });
  await page.reload();
  await heading(page, 'Details & terms').waitFor();
  assert.equal(await field(page, 'rate').inputValue(), 'PKR 5000');
  assert.equal(await ServiceListing.countDocuments({ userId: service.user._id }), 1);
  // An earlier PATCH reaches the database after newer input has already been typed.
  const serviceRoute = `**/api/service-listings/${saved._id}`;
  let release, started;
  const delayedStart = new Promise(resolve => { started = resolve; });
  const releasePatch = new Promise(resolve => { release = resolve; });
  const slowPatch = async route => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const rate = route.request().postDataJSON().rate;
    if (rate === 'PKR 6000') {
      started();
      await releasePatch;
      return route.fulfill({ response: await route.fetch() });
    }
    if (rate === 'PKR 6500') return route.fulfill({ status: 503, json: { message: 'Temporary outage' } });
    return route.continue();
  };
  await page.route(serviceRoute, slowPatch);
  await field(page, 'rate').fill('PKR 6000');
  await delayedStart;
  await field(page, 'rate').fill('PKR 6500');
  release();
  await page.waitForFunction(() => Object.keys(localStorage).filter(key => key.startsWith('gtm:service:unfinished:')).some(key => {
    const item = JSON.parse(localStorage.getItem(key));
    return item?.values?.rate === 'PKR 6500' && item.pending && Date.parse(item.serverUpdatedAt) >= item.savedAt;
  }));
  await page.reload();
  await heading(page, 'Details & terms').waitFor();
  assert.equal(await field(page, 'rate').inputValue(), 'PKR 6500');
  await page.unroute(serviceRoute, slowPatch);
  // A failed GET of the server draft must preserve the locally edited value.
  await field(page, 'rate').fill('PKR 7500');
  const offline = route => route.fulfill({ status: 503, json: { message: 'Temporary outage' } });
  await page.route(serviceRoute, offline);
  await page.reload();
  await heading(page, 'Details & terms').waitFor();
  assert.equal(await field(page, 'rate').inputValue(), 'PKR 7500');
  await page.unroute(serviceRoute, offline);
  await field(page, 'rate').fill('PKR 8000');
  await next(page).click();
  await heading(page, 'Review your service').waitFor();
  await page.reload();
  await heading(page, 'Review your service').waitFor();
  await button(page, 'Save & enable matching').click();
  await card(page, 'QA photography').waitFor();
  assert.equal(await ServiceListing.countDocuments({ userId: service.user._id, status: 'active' }), 1);
  await card(page, 'QA photography').getByRole('button', { name: 'Pause' }).click();
  await card(page, 'QA photography').getByRole('button', { name: 'Resume' }).waitFor();
  await card(page, 'QA photography').getByRole('link', { name: 'Edit' }).click();
  await heading(page, 'Review your service').waitFor();
  await button(page, 'Save changes').click();
  await card(page, 'QA photography').getByRole('button', { name: 'Resume' }).waitFor();
  assert.equal(await ServiceListing.countDocuments({ userId: service.user._id, status: 'paused' }), 1);
  await card(page, 'QA photography').getByRole('button', { name: 'Resume' }).click();
  await card(page, 'QA photography').getByRole('button', { name: 'Pause' }).waitFor();
  await card(page, 'QA photography').getByRole('button', { name: 'Duplicate' }).click();
  await card(page, 'QA photography (copy)').waitFor();
  await deleteCard(page, 'QA photography (copy)');
  await deleteCard(page, 'QA photography');
  assert.equal(await ServiceListing.countDocuments({ userId: service.user._id }), 0);
  await page.getByRole('link', { name: 'Add service', exact: true }).first().click();
  await heading(page, 'What do you offer?').waitFor();
  await field(page, 'name').fill('QA unfinished service');
  await button(page, 'Save as draft').click();
  await card(page, 'QA unfinished service').waitFor();
  assert.equal(await ServiceListing.countDocuments({ userId: service.user._id, status: 'draft' }), 1);
  await deleteCard(page, 'QA unfinished service');
  console.log('SERVICE_BROWSER_OK create, validation, fresh-route refresh, offline recovery, edit, pause/resume, duplicate, delete');

  for (const [actor, path] of [[business, '/services/new'], [service, '/campaigns/new'], [admin, '/campaigns/new'], [admin, '/services/new']]) {
    await actor.page.goto(`${harness.url}${path}`);
    await actor.page.waitForURL('**/dashboard');
  }
  // Both modules use the same 20-second request timeout and retry path.
  let stalledRoute;
  const stall = route => { stalledRoute = route; };
  await business.page.route('**/api/campaigns?*', stall);
  await business.page.goto(`${harness.url}/campaigns`);
  await business.page.getByText('The request timed out. Please try again.', { exact: true }).waitFor({ timeout: 28000 });
  await stalledRoute?.abort().catch(() => {});
  await business.page.unroute('**/api/campaigns?*', stall);
  await button(business.page, 'Retry').click();
  await business.page.getByText('No campaigns yet', { exact: true }).waitFor();
  for (const [actor, path] of [[business, '/campaigns/new'], [service, '/services/new?fresh=1']]) {
    await actor.page.setViewportSize({ width: 390, height: 844 });
    await actor.page.goto(`${harness.url}${path}`);
    await actor.page.locator('.cmp-form').waitFor();
    assert.ok(await actor.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  assert.deepEqual(errors, []);
  assert.equal(harness.messages.length, 0);
  console.log('WIZARD_BROWSER_OK role restrictions and mobile layout');
} finally {
  await browser?.close();
  await harness.close();
}
