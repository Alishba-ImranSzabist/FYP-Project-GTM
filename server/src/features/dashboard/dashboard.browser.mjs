import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startAuthHarness } from '../auth/tests/authHarness.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AUTH_QA_PLAYWRIGHT || 'playwright');
const harness = await startAuthHarness({ serveClient: true });
let browser;
const errors = [];
const statValues = async page => (await page.locator('.gtmd-stat strong').allTextContents()).map(Number);

async function account(role, suffix = '') {
  const user = await harness.User.create({ role, fullName: 'Dashboard QA', companyName: 'QA Workspace', email: `${role}${suffix}@example.invalid`, password: 'Cedar#River27', isEmailVerified: true });
  const { generateToken } = await import('../../utils/generateToken.js');
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.route('**/*', route => route.request().url().startsWith(harness.url) ? route.continue() : route.abort());
  await context.addCookies([{ name: 'gtm_token', value: generateToken(user._id, user.authVersion), url: harness.url, httpOnly: true }]);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  return { user, context, page };
}

async function dashboard(page, expected) {
  await page.locator('.gtmd-stats').waitFor();
  assert.deepEqual(await statValues(page), expected);
}

async function back(page, expected) {
  const link = page.getByRole('link', { name: 'Back to Dashboard', exact: true });
  await link.waitFor();
  assert.equal(await link.count(), 1);
  await page.reload();
  await link.waitFor();
  await link.click();
  await dashboard(page, expected);
}

async function range(page, days) {
  await page.getByRole('button', { name: /Dashboard date range/ }).click();
  await Promise.all([
    page.waitForResponse(response => response.url().includes(`/api/dashboard?days=${days}`)),
    page.getByRole('button', { name: `Last ${days} days`, exact: true }).click(),
  ]);
  await page.locator('.gtmd-stats').waitFor();
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.AUTH_QA_CHROME && { executablePath: process.env.AUTH_QA_CHROME }) });
  const { Campaign } = await import('../campaigns/campaign.model.js');
  const { ServiceListing } = await import('../serviceListings/serviceListing.model.js');
  const { DataCollectionJob, Lead } = await import('../dataEnrichment/dataEnrichment.models.js');
  const { OpportunityScan } = await import('../opportunities/opportunity.models.js');
  const { BusinessLeadQualificationRun, ServiceLeadQualificationRun } = await import('../leadQualification/leadQualification.models.js');
  const business = await account('business');
  const service = await account('service_provider');
  const admin = await account('admin');
  const empty = await account('business', '-empty');
  const campaign = await Campaign.create({ userId: business.user._id, name: 'QA active campaign', status: 'active' });
  const listing = await ServiceListing.create({ userId: service.user._id, name: 'QA active service', status: 'active' });
  const job = await DataCollectionJob.create({ userId: business.user._id, campaignId: campaign._id, location: 'Lahore', maxRecords: 10, status: 'completed' });
  const lead = await Lead.create({ userId: business.user._id, campaignId: campaign._id, jobId: job._id, sourceId: 'qa', name: 'QA business lead', profileUrl: 'https://example.invalid/business' });
  await Lead.create({ userId: business.user._id, campaignId: campaign._id, jobId: job._id, sourceId: 'older', name: 'QA older lead', profileUrl: 'https://example.invalid/older', createdAt: new Date(Date.now() - 15 * 86400000) });
  const scan = await OpportunityScan.create({ userId: service.user._id, serviceId: listing._id, service: { name: listing.name }, status: 'completed', queries: ['qa'], results: [{ id: 'qa', name: 'QA opportunity', handle: 'qa', domain: 'example.invalid', match: 85, tier: 'high', sourceUrl: 'https://example.invalid/opportunity', saved: true }] });
  for (const [model, user, role, contextId, sourceRunId, sourceLeadId] of [
    [BusinessLeadQualificationRun, business.user, 'Business', campaign._id, job._id, String(lead._id)],
    [ServiceLeadQualificationRun, service.user, 'Service', listing._id, scan._id, 'qa'],
  ]) await model.create({ userId: user._id, role, contextId, sourceRunId, title: `QA ${role} qualification`, model: 'fast', status: 'completed', leads: [{ sourceLeadId, lead: { name: 'QA qualified lead' }, score: 85, status: 'Qualified', contactReadiness: 'Needs contact details' }] });

  for (const [actor, expected, activeLabel, listPath, totalPath, qualificationPath, normalBack, historyTitle] of [
    [business, [1, 2, 1], 'Active Campaigns', '/campaigns', '/data-enrichment', '/lead-qualification', 'Back to Data & Lead Enrichment History', 'QA active campaign'],
    [service, [1, 1, 1], 'Active Services', '/services', '/opportunities', '/service-lead-qualification', 'Back to Opportunity Discovery History', 'QA active service'],
  ]) {
    const { page, user } = actor;
    await page.goto(`${harness.url}/dashboard`);
    await dashboard(page, expected);
    await page.getByRole('link', { name: new RegExp(activeLabel) }).click();
    assert.equal(new URL(page.url()).pathname, listPath);
    await page.getByText(historyTitle, { exact: true }).first().waitFor();
    await back(page, expected);

    // Simulate a previously saved scan or review view.
    await page.evaluate(({ role, id }) => {
      if (role === 'service_provider') localStorage.setItem(`gtm:opportunity-apollo:${id}:view`, JSON.stringify({ stage: 'scanning' }));
      const key = role === 'business' ? `gtm:business:qualification:${id}:view` : `gtm:service-lead-qualification:view:${id}`;
      sessionStorage.setItem(key, JSON.stringify({ step: 2 }));
      localStorage.setItem(key, JSON.stringify({ step: 2 }));
    }, { role: user.role, id: String(user._id) });
    await page.getByRole('link', { name: /Total Leads/ }).click();
    assert.equal(new URL(page.url()).pathname, totalPath);
    await page.getByRole('heading', { name: 'Saved history', exact: true }).waitFor();
    await page.getByText(historyTitle, { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'View saved leads' }).click();
    await page.getByRole('button', { name: 'Back to saved history' }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Back to saved history' }).waitFor();
    await page.getByRole('button', { name: 'Back to saved history' }).click();
    await page.getByRole('heading', { name: 'Saved history', exact: true }).waitFor();
    await back(page, expected);

    await page.locator('.gtmd-stat-link').filter({ hasText: 'Qualified Leads' }).click();
    assert.equal(new URL(page.url()).pathname, qualificationPath);
    await page.getByRole('heading', { name: 'Lead History', level: 1 }).waitFor();
    await page.getByText(`QA ${user.role === 'business' ? 'Business' : 'Service'} qualification`, { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: normalBack, exact: true }).count(), 0);
    await page.reload();
    await page.getByRole('heading', { name: 'Lead History', level: 1 }).waitFor();
    if (user.role === 'business') {
      const offline = route => route.fulfill({ status: 503, json: { message: 'Backend restarting' } });
      await page.route('**/api/auth/me', offline);
      await page.reload();
      await page.getByRole('button', { name: 'Retry session' }).waitFor();
      assert.equal(new URL(page.url()).pathname, qualificationPath);
      await page.unroute('**/api/auth/me', offline);
      await page.getByRole('button', { name: 'Retry session' }).click();
      await page.getByRole('heading', { name: 'Lead History', level: 1 }).waitFor();
      await page.getByRole('link', { name: 'Back to Dashboard', exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'View results' }).click();
    await page.getByRole('heading', { name: 'Qualified Leads', level: 1 }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Qualified Leads', level: 1 }).waitFor();
    await back(page, expected);
    await page.getByRole('link', { name: /Review Qualified Leads/ }).click();
    await page.getByRole('heading', { name: 'Qualified Leads', level: 1 }).waitFor();
    await page.getByRole('link', { name: 'Lead Qualification', exact: true }).click();
    await page.getByRole('link', { name: normalBack, exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Back to Dashboard', exact: true }).count(), 0);
    await page.goto(`${harness.url}/dashboard`);
    await dashboard(page, expected);
    await page.getByRole('link', { name: /Review Content/ }).click();
    await back(page, expected);
    await page.getByRole('link', { name: /New Campaign|New Service/ }).click();
    await page.getByText('Back to Dashboard', { exact: true }).waitFor();
    await page.goto(`${harness.url}/dashboard`);
    await dashboard(page, expected);
    console.log(`DASHBOARD_NAVIGATION_OK ${user.role}`);
  }

  await range(business.page, 7);
  await dashboard(business.page, [1, 1, 1]);
  await business.page.reload();
  await dashboard(business.page, [1, 1, 1]);
  await range(business.page, 90);
  await dashboard(business.page, [1, 2, 1]);
  await business.page.route('**/api/dashboard?*', route => route.fulfill({ status: 503, json: { message: 'Dashboard temporarily unavailable' } }));
  await business.page.reload();
  await business.page.getByText('Dashboard temporarily unavailable', { exact: true }).waitFor();
  assert.equal(await business.page.locator('.gtmd-stats').count(), 0);
  await business.page.unroute('**/api/dashboard?*');
  await business.page.getByRole('button', { name: 'Retry', exact: true }).click();
  await dashboard(business.page, [1, 2, 1]);

  // Keep a response pending until the client's real 20-second timeout fires.
  let pendingDashboard;
  const stalled = route => { pendingDashboard = route; };
  await business.page.route('**/api/dashboard?*', stalled);
  await business.page.reload();
  await business.page.getByText('Dashboard loading timed out. Please retry.', { exact: true }).waitFor({ timeout: 28000 });
  await pendingDashboard?.abort().catch(() => {});
  await business.page.unroute('**/api/dashboard?*', stalled);
  await business.page.getByRole('button', { name: 'Retry', exact: true }).click();
  await dashboard(business.page, [1, 2, 1]);
  await business.page.route('**/api/dashboard?*', route => route.fulfill({ json: { success: true, data: { stats: [1, -1, 4] } } }));
  await business.page.reload();
  await business.page.getByText('Dashboard data is incomplete. Please retry.', { exact: true }).waitFor();
  assert.equal(await business.page.locator('.gtmd-stats').count(), 0);
  await business.page.unroute('**/api/dashboard?*');
  await business.page.getByRole('button', { name: 'Retry', exact: true }).click();
  await dashboard(business.page, [1, 2, 1]);

  await admin.page.goto(`${harness.url}/dashboard`);
  await dashboard(admin.page, [4, 1, 0]);
  await admin.page.getByRole('heading', { name: 'AI Usage Overview' }).waitFor();
  await admin.page.getByRole('link', { name: 'Manage AI Models' }).click();
  await back(admin.page, [4, 1, 0]);
  await admin.page.getByRole('link', { name: /Promotional Drafts/ }).click();
  await back(admin.page, [4, 1, 0]);
  await empty.page.goto(`${harness.url}/dashboard`);
  await dashboard(empty.page, [0, 0, 0]);
  await empty.page.getByRole('img', { name: 'No data' }).waitFor();
  await empty.page.goto(`${harness.url}/service-lead-qualification?from=dashboard&view=history`);
  await dashboard(empty.page, [0, 0, 0]);
  for (const actor of [business, service, admin]) {
    await actor.page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await actor.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  assert.deepEqual(errors, []);
  console.log('DASHBOARD_BROWSER_OK all roles, navigation, history refresh, session recovery, range, API failure, timeout and malformed response retry, role guard, empty data and mobile layout');
} finally {
  await browser?.close();
  await harness.close();
}
