import { expect, test } from '@playwright/test';

test('loads flagship, identifies public mode, and never calls backend endpoints', async ({ page }) => {
  const badRequests: string[] = [];
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const badResponses: string[] = [];
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('requestfailed', request => failedRequests.push(request.url()));
  page.on('response', response => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });
  page.on('request', request => {
    const url = request.url();
    const parsed = new URL(url);
    const sameOrigin = parsed.host === '127.0.0.1:5187';
    if (/\/v1(?:\/|$)/i.test(parsed.pathname) || (!sameOrigin && /^(localhost|127\.|10\.|192\.168\.)/i.test(parsed.hostname))) badRequests.push(url);
  });
  page.on('pageerror', error => consoleErrors.push(error.message));
  await page.goto('/#/overview');
  await expect(page.getByText(/PUBLIC INTERACTIVE DEMO/).first()).toBeVisible();
  await expect(page.getByText('industrial_demo').first()).toBeVisible();
  await expect(page.getByText(/Explore genuine recorded QNX 8.0 execution evidence/)).toBeVisible();
  await expect(page.getByText('PUBLIC DEMO', { exact: true })).toBeVisible();
  await expect(page.getByText('127.0.0.1', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Engineering Studio' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Engineering Studio' })).toBeVisible();
  expect(badRequests).toEqual([]);
  expect(badResponses).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
});

test('supports architecture, read-only contracts, and generated source browsing', async ({ page }) => {
  await page.goto('/#/architecture');
  await expect(page.getByRole('heading', { name: 'Architecture studio' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add service' })).toHaveCount(0);
  await expect(page.getByLabel('Interface name')).toHaveAttribute('readonly');
  await page.goto('/#/contracts');
  await expect(page.getByRole('heading', { name: 'Contract studio' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Validate & analyze/ })).toBeDisabled();
  await page.getByRole('tab', { name: /JSON source/ }).click();
  await expect(page.getByRole('textbox', { name: 'System specification JSON source' })).toHaveAttribute('readonly');
  await expect(page.getByRole('button', { name: /Validate & analyze/ })).toBeDisabled();
  await page.goto('/#/compiler');
  await expect(page.getByText('RECORDED ARTIFACTS')).toBeVisible();
  await expect(page.getByRole('region', { name: 'system.c generated content' })).toBeVisible();
  await expect(page.getByText(/Generated source hash matches/)).toBeVisible();
});

test('shows historical native evidence and exact recorded counterexample', async ({ page }) => {
  await page.goto('/#/native');
  await expect(page.getByRole('heading', { name: 'Native execution lab' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Explore recorded run' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run native scenarios' })).toHaveCount(0);
  await expect(page.getByText(/no target connection/i)).toBeVisible();
  await page.goto('/#/counterexample');
  await expect(page.getByText('42', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('43', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Phase 04 run 68a4bc7e/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reproduce this failure' })).toHaveCount(0);
  await page.goto('/#/verification');
  await expect(page.locator('.verification-results tbody tr').filter({ hasText: 'system_sync' }).first()).toBeVisible();
  await expect(page.locator('.verification-results tbody tr').filter({ hasText: 'system_worker' }).first()).toBeVisible();
});

test('downloads a sanitized JSON evidence bundle and supports a narrow mobile viewport', async ({ page }) => {
  await page.goto('/#/evidence');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download sanitized evidence JSON/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/architecture');
  await expect(page.getByRole('heading', { name: 'Architecture studio' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
  await expect(page.getByRole('button', { name: 'Add service' })).toHaveCount(0);
  await expect(page.getByLabel('Interface name')).toHaveAttribute('readonly');
});

test('all supported workspaces load directly and survive refresh', async ({ page }) => {
  const routes = ['overview', 'architecture', 'contracts', 'compiler', 'native', 'verification', 'timeline', 'explorer', 'counterexample', 'evidence', 'intelligence'];
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  for (const route of routes) {
    await page.goto(`/#/${route}`);
    await expect(page.locator('main h1, .page-title h1').first()).toBeVisible();
    await page.reload();
    await expect(page.locator('main h1, .page-title h1').first()).toBeVisible();
  }
  expect(pageErrors).toEqual([]);
});

test('keeps archived intelligence outputs distinct from current contract operations', async ({ page }) => {
  await page.goto('/#/intelligence');
  await expect(page.getByText(/Recorded Phase 04 intelligence outputs/)).toBeVisible();
  await expect(page.getByText(/standalone sanitized contract-impact response is not present/)).toBeVisible();
  await expect(page.getByRole('button', { name: /View recorded impact result/ })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Traceability' }).click();
  await page.getByRole('button', { name: /View recorded traceability result/ }).click();
  await expect(page.getByRole('region', { name: 'Requirements traceability' })).toBeVisible();
  await expect(page.getByText(/Archived traceability output/).first()).toBeVisible();
  await expect(page.locator('.traceability-links button')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Regression' }).click();
  await page.getByRole('button', { name: /View recorded regression result/ }).click();
  await expect(page.getByLabel('Regression result')).toContainText('baseline_run_id');
  await page.getByRole('tab', { name: 'Recommendation' }).click();
  await page.getByRole('button', { name: /View recorded recommendation result/ }).click();
  await expect(page.getByLabel('Recommendation result')).toContainText('supporting_run_ids');
});
