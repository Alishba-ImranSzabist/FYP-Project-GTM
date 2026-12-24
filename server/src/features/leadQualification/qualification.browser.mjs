import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startQualificationQa } from './qualificationQaHarness.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AUTH_QA_PLAYWRIGHT || 'playwright');
const qa = await startQualificationQa({ serveClient: true });
let browser;
let release;
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).first();

async function pageFor(user) {
  const auth = qa.cookie(user);
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.route('**/*', route => route.request().url().startsWith(qa.url) ? route.continue() : route.abort());
  await context.addCookies([{ ...auth, url: qa.url, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  return page;
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.AUTH_QA_CHROME && { executablePath: process.env.AUTH_QA_CHROME }) });
  const { business, service, admin } = await qa.seed();
  for (const { user, path, role, title, startHeading } of [
    { user: business, path: '/lead-qualification', role: 'Business', title: 'QA hotel campaign', startHeading: 'Select Campaign & Leads' },
    { user: service, path: '/service-lead-qualification', role: 'Service', title: 'Hotel Video Editing QA', startHeading: 'Select Service & Opportunities' },
  ]) {
    const page = await pageFor(user);
    await page.goto(`${qa.url}${path}?view=history&from=dashboard`);
    await heading(page, 'Lead History').waitFor();
    await page.getByRole('link', { name: 'Back to Dashboard' }).waitFor();
    await button(page, 'New qualification').click();
    if (role === 'Service') {
      await heading(page, 'AI Model & Recommendation Style').waitFor();
      await button(page, 'Continue').click();
    }
    await heading(page, startHeading).waitFor();
    assert.equal(await button(page, 'Continue').isDisabled(), true);
    await page.locator('.air-picker summary').first().click();
    await button(page, new RegExp(title)).click();
    const high = page.getByRole('checkbox', { name: `Select High ${role} QA`, exact: true });
    await high.check();
    await page.getByRole('checkbox', { name: `Select Low ${role} QA`, exact: true }).check();
    await button(page, 'Save draft').click();
    await page.getByText('Draft saved on this browser.').waitFor();
    await page.reload();
    await heading(page, startHeading).waitFor();
    await high.waitFor();
    assert.equal(await high.isChecked(), true);
    await page.getByPlaceholder('Search leads').fill('High');
    await page.reload();
    assert.equal(await page.getByPlaceholder('Search leads').inputValue(), 'High');
    await page.getByPlaceholder('Search leads').clear();

    qa.state.hold = new Promise(resolve => { release = resolve; });
    const started = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/lead-qualification/runs'));
    await button(page, 'Continue').click();
    const { requestId } = (await started).postDataJSON();
    await heading(page, 'AI Lead Qualification').waitFor().catch(async error => {
      const request = await started;
      const response = await request.response();
      console.log('QUALIFICATION_BROWSER_START', role, page.url(), response?.status(), response ? (await response.json()).message : '', await page.locator('h1').allTextContents(), await page.getByRole('status').allTextContents());
      throw error;
    });
    const endpoint = `**/api/lead-qualification/requests/${requestId}`;
    let statusCalls = 0;
    await page.route(endpoint, route => ++statusCalls === 1 ? route.fulfill({ status: 503, json: { message: 'Backend restarting' } }) : route.continue());
    await page.reload();
    await heading(page, 'AI Lead Qualification').waitFor();
    await page.waitForResponse(response => response.url().endsWith(`/requests/${requestId}`) && response.ok());
    release();
    qa.state.hold = null;
    await heading(page, 'Qualified Leads').waitFor();
    await page.getByRole('textbox', { name: 'Search results' }).fill('High');
    await page.reload();
    await heading(page, 'Qualified Leads').waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Search results' }).inputValue(), 'High');
    await button(page.getByRole('row').filter({ hasText: `High ${role} QA` }), 'View details').click();
    await button(page, /Approve lead/).click();
    await page.getByText(/Lead approved/).waitFor();
    await button(page, 'Close details').click();
    await page.getByRole('textbox', { name: 'Search results' }).clear();
    await button(page.getByRole('row').filter({ hasText: `Low ${role} QA` }), 'View details').click();
    assert.equal(await button(page, /Approve lead/).isDisabled(), true);
    await button(page, 'Reject lead').click();
    await page.getByText('Lead rejected.').waitFor();
    await button(page, 'Close details').click();
    await button(page, /Lead History/).last().click();
    await heading(page, 'Lead History').waitFor();
    await page.reload();
    await heading(page, 'Lead History').waitFor();
    await button(page, 'View results').click();
    await heading(page, 'Qualified Leads').waitFor();
    assert.equal((await qa.call(user, '/history')).runs.length, 1);
    console.log('QUALIFICATION_BROWSER_OK', role, 'drafts, reload, transient outage recovery, decisions and history');
    await page.goto(`${qa.url}/admin/lead-qualification`);
    await page.waitForURL('**/dashboard');
  }

  const page = await pageFor(admin);
  await page.goto(`${qa.url}/admin/lead-qualification`);
  await heading(page, 'Lead Qualification Overview').waitFor();
  await button(page, 'Qualification Settings').click();
  const first = page.getByRole('slider', { name: 'Campaign Fit', exact: true });
  const second = page.getByRole('slider', { name: 'Target Audience Fit', exact: true });
  await first.press('ArrowRight');
  assert.equal(await first.inputValue(), '31');
  assert.equal(await button(page, 'Save Changes').isDisabled(), true);
  await page.reload();
  await first.waitFor();
  assert.equal(await first.inputValue(), '31');
  await second.press('ArrowLeft');
  await button(page, 'Save Changes').click();
  await page.getByText('Qualification settings saved.').waitFor();
  assert.deepEqual((await qa.call(admin, '/admin/config')).config.business, [31, 24, 20, 15, 10]);
  await button(page, 'Activity Logs').click();
  await heading(page, 'Qualification Activity Logs').waitFor();
  await page.reload();
  await heading(page, 'Qualification Activity Logs').waitFor();
  await page.getByRole('row').filter({ hasText: 'Qualification QA 0' }).waitFor();
  const historical = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  await page.getByLabel('From', { exact: true }).fill(historical);
  assert.equal(await page.getByRole('alert').count(), 0);
  await page.getByRole('row').filter({ hasText: 'Qualification QA 1' }).waitFor();
  await page.goto(`${qa.url}/lead-qualification`);
  await page.waitForURL('**/dashboard');
  assert.deepEqual(errors, []);
  console.log('QUALIFICATION_BROWSER_OK Admin settings, draft refresh, actual logs and role restrictions');
} finally {
  release?.();
  await browser?.close();
  await qa.close();
}
