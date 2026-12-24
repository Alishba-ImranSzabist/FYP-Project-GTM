import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startPipelineQa } from './pipelineQaHarness.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AUTH_QA_PLAYWRIGHT || 'playwright');
const qa = await startPipelineQa({ serveClient: true });
let browser;
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });

async function newPage(actor) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.route('**/*', route => route.request().url().startsWith(qa.url) ? route.continue() : route.abort());
  await context.addCookies([{ ...qa.cookie(actor), url: qa.url, httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  return page;
}

async function pick(page, selector, name) {
  const control = page.locator(selector);
  await control.locator('summary').click();
  await button(control, name).click();
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.AUTH_QA_CHROME && { executablePath: process.env.AUTH_QA_CHROME }) });
  for (const scope of qa.workspaces) {
    const { role, title, actor, endpoint, context, empty, param, path } = scope;
    const page = await newPage(actor);
    const selectedUrl = `${qa.url}${endpoint}?${param}=${context.id}`;
    const alphaName = `Alpha ${role} QA`;
    const bravoName = `Bravo ${role} QA`;
    const alpha = page.getByRole('row').filter({ hasText: alphaName });
    const bravo = page.getByRole('row').filter({ hasText: bravoName });
    const search = page.getByRole('textbox', { name: 'Search leads' });
    const stage = name => pick(alpha, '.ml-stage', name);
    const filter = name => pick(page, '.ml-filter', name);

    await page.goto(`${qa.url}${endpoint}`);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.equal(await button(page, 'Save changes').isDisabled(), true);
    await pick(page, '.ml-service-picker', `${context.name} (2 approved)`);
    await alpha.waitFor();
    await bravo.waitFor();
    await page.getByRole('checkbox', { name: 'Select all visible leads' }).check();
    assert.equal(await alpha.getByRole('checkbox').isChecked(), true);
    assert.equal(await bravo.getByRole('checkbox').isChecked(), true);
    await page.getByRole('checkbox', { name: 'Select all visible leads' }).uncheck();
    await search.fill('alpha@example.invalid');
    await bravo.waitFor({ state: 'hidden' });
    await alpha.getByRole('checkbox').check();
    await page.reload();
    await alpha.waitFor();
    assert.equal(new URL(page.url()).searchParams.get(param), context.id);
    assert.equal(await search.inputValue(), 'alpha@example.invalid');
    assert.equal(await alpha.getByRole('checkbox').isChecked(), true);
    await button(page, 'Save changes').click();
    await page.getByText(`Selected leads saved to ${title}.`).waitFor();
    await search.clear();
    await stage('Contacted');
    await filter('Contacted');
    await page.reload();
    await page.getByText('Unsaved stage changes.').waitFor();
    assert.match(await alpha.locator('.ml-stage summary').innerText(), /Contacted/);
    assert.match(await page.locator('.ml-filter summary').innerText(), /Contacted/);
    await button(page, 'Save changes').click();
    await page.getByText('Stage changes saved.').waitFor();
    await filter('All');

    const secondTab = await page.context().newPage();
    await secondTab.goto(selectedUrl);
    const secondAlpha = secondTab.getByRole('row').filter({ hasText: alphaName });
    await secondAlpha.waitFor();
    await stage('Lost');
    await pick(secondAlpha, '.ml-stage', 'Converted');
    await button(secondTab, 'Save changes').click();
    await secondTab.getByText('Stage changes saved.').waitFor();
    await button(page, 'Save changes').click();
    await page.getByRole('alert').filter({ hasText: 'changed in another session' }).waitFor();
    await button(page, 'Reload').click();
    await alpha.locator('.ml-stage summary').filter({ hasText: 'Converted' }).waitFor();
    assert.equal(await page.getByText('Unsaved stage changes.').count(), 0);
    await secondTab.close();

    await stage('Responded');
    await pick(page, '.ml-service-picker', `${empty.name} (0 approved)`);
    await button(page.getByRole('dialog'), 'Cancel').click();
    await page.getByText('Unsaved stage changes.').waitFor();
    await pick(page, '.ml-service-picker', `${empty.name} (0 approved)`);
    await button(page.getByRole('dialog'), role === 'Business' ? 'Switch campaign' : 'Switch service').click();
    await page.getByText('No approved leads match this view.').waitFor();
    await pick(page, '.ml-service-picker', `${context.name} (2 approved)`);
    await alpha.locator('.ml-stage summary').filter({ hasText: 'Converted' }).waitFor();
    assert.equal(await page.getByText('Unsaved stage changes.').count(), 0);

    await bravo.getByRole('checkbox').check();
    await button(page, 'Discard').click();
    await bravo.waitFor({ state: 'hidden' });
    await button(page, `${title} History`).click();
    await bravo.locator('td').last().filter({ hasText: /^Discarded/ }).waitFor();
    await search.fill('Bravo');
    const route = `${qa.url}/api/lead-qualification${path}`;
    await page.route(route, handler => handler.fulfill({ status: 503, json: { message: 'Backend restarting' } }));
    await page.reload();
    await page.getByRole('alert').filter({ hasText: 'Backend restarting' }).waitFor();
    await page.unroute(route);
    await button(page, 'Reload').click();
    await bravo.locator('td').last().filter({ hasText: /^Discarded/ }).waitFor();
    assert.equal(await search.inputValue(), 'Bravo');
    await button(page, 'Back to approved leads').waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${title} overflows the mobile viewport`);
    await page.getByRole('link', { name: 'Back to Lead Qualification' }).click();
    await page.waitForURL(url => url.pathname === (role === 'Business' ? '/lead-qualification' : '/service-lead-qualification'));
    await page.goto(`${qa.url}${role === 'Business' ? '/matched-leads' : '/lead-pipeline'}`);
    await page.waitForURL('**/dashboard');
    console.log('PIPELINE_BROWSER_OK', role, 'selection, save/discard, draft refresh, stale-tab protection, restart recovery, history and mobile');
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(qa.calls, []);
} finally {
  await browser?.close();
  await qa.close();
}
