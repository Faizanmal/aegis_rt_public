import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const screenshotRoot = path.resolve(import.meta.dirname, '../../evidence/phase04/screenshots');

test('reviews every Studio workspace and captures the first-run path', async ({ page }) => {
  const historyResponse = await page.request.get('/v1/runs?system_id=industrial_demo&limit=50');
  expect(historyResponse.ok()).toBeTruthy();
  const history = await historyResponse.json() as { runs: { run_id: string; status: string; has_counterexample: boolean }[] };
  const selected = history.runs.find((run) => run.status === 'PASS' && run.has_counterexample) ?? history.runs[0];
  expect(selected).toBeTruthy();
  await page.addInitScript(({ runId }) => {
    localStorage.setItem('aegis:selected-system', 'industrial_demo');
    localStorage.setItem('aegis:selected-interface', 'control_sensor_sample');
    if (runId) localStorage.setItem('aegis:active-run', runId);
  }, { runId: selected.run_id });
  await mkdir(screenshotRoot, { recursive: true });
  const capture = async (name: string) => page.screenshot({ path: path.join(screenshotRoot, name), fullPage: true, animations: 'disabled' });

  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { name: 'Engineering Studio' })).toBeVisible();
  await expect(page.getByText('Reference workflow')).toBeVisible();
  await expect(page.locator('.readiness-item').filter({ hasText: 'qnx-lab' }).getByText('ready', { exact: true })).toBeVisible();
  await capture('00-overview.png');

  await page.getByRole('button', { name: 'Architecture', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Architecture studio' })).toBeVisible();
  await page.getByRole('button', { name: 'Contracts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Contract studio' })).toBeVisible();
  await capture('02-contract-studio.png');
  await page.getByRole('button', { name: 'Compiler', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Compiler studio' })).toBeVisible();
  await page.getByRole('button', { name: 'Native Lab', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Native execution lab' })).toBeVisible();
  await expect(page.getByText('qnx-lab did not confirm', { exact: false })).toHaveCount(0);
  await capture('04-native-lab-ready.png');
  await page.getByRole('button', { name: 'Verification', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Verification studio' })).toBeVisible();
  await page.getByRole('button', { name: 'Event timeline', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Evidence timeline' })).toBeVisible();
  await page.getByRole('button', { name: 'Design explorer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Design explorer' })).toBeVisible();
  await page.getByRole('button', { name: 'Counterexample', exact: true }).click();
  await expect(page.getByRole('heading', { name: /counterexample/i })).toBeVisible();
  await page.getByRole('button', { name: 'Evidence', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Evidence studio' })).toBeVisible();
  await page.getByRole('button', { name: 'Intelligence', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Engineering intelligence' })).toBeVisible();
  await page.getByRole('tab', { name: 'Traceability' }).click();
  await page.getByRole('button', { name: 'Build traceability matrix' }).click();
  await expect(page.getByRole('region', { name: 'Requirements traceability' })).toBeVisible();
  await capture('10-requirements-traceability.png');
});
