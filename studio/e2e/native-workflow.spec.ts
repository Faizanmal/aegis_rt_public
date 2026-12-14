import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const evidenceRoot = path.resolve(import.meta.dirname, '../../evidence/phase04');
const screenshots = path.join(evidenceRoot, 'screenshots');
const apiEvidence = path.join(evidenceRoot, 'api');

async function capture(page: import('@playwright/test').Page, name: string, fullPage = true) {
  await page.screenshot({ path: path.join(screenshots, name), fullPage, animations: 'disabled' });
}

test('drives evidence-guided intelligence and contract regression through the Studio on QNX', async ({ page }) => {
  test.setTimeout(600_000);
  await mkdir(screenshots, { recursive: true });
  await mkdir(apiEvidence, { recursive: true });
  await mkdir(path.join(evidenceRoot, 'playwright-results'), { recursive: true });
  page.setDefaultTimeout(30_000);
  const startedAt = Date.now();
  const performanceMs: Record<string, number> = {};
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Engineering Studio' })).toBeVisible();
  await expect(page.getByText('ready', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Select project' })).toHaveValue('industrial_demo');
  performanceMs.studioReady = Date.now() - startedAt;

  await page.getByRole('button', { name: 'Architecture', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Architecture studio' })).toBeVisible();
  await expect(page.getByText('Potential blocking hazard')).toBeVisible();
  await expect(page.getByRole('application').getByText('Sensor Acquisition')).toBeVisible();
  await capture(page, '01-architecture.png');

  await page.getByRole('button', { name: 'Contracts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Contract studio' })).toBeVisible();
  const validationStarted = Date.now();
  const validationResponse = page.waitForResponse((response) => response.url().includes('/v1/specifications/industrial_demo/validate') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Validate & analyze' }).click();
  const validation = await validationResponse;
  performanceMs.contractValidation = Date.now() - validationStarted;
  expect(validation.ok()).toBeTruthy();
  await expect(page.getByRole('status')).toContainText('validated and analyzed');
  await writeFile(path.join(apiEvidence, 'validation.json'), JSON.stringify(await validation.json(), null, 2));

  await page.getByRole('button', { name: 'Compiler', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Compiler studio' })).toBeVisible();
  const generationStarted = Date.now();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Generated source and verification manifest');
  performanceMs.sourceGeneration = Date.now() - generationStarted;
  const generated = await page.request.post('/v1/specifications/industrial_demo/generate', { data: { interface_id: 'control_sensor_sample' } });
  expect(generated.ok()).toBeTruthy();
  await expect(page.getByRole('region', { name: /system.c generated content/i })).toBeVisible();
  await capture(page, '02-generated-source.png');
  await writeFile(path.join(apiEvidence, 'generation.json'), JSON.stringify(await generated.json(), null, 2));

  const buildStarted = Date.now();
  const buildResponse = page.waitForResponse((response) => response.url().includes('/v1/specifications/industrial_demo/build') && response.request().method() === 'POST', { timeout: 180_000 });
  await page.getByRole('button', { name: 'Build variants', exact: true }).click();
  const built = await buildResponse;
  performanceMs.qnxCrossBuild = Date.now() - buildStarted;
  expect(built.ok()).toBeTruthy();
  const buildPayload = await built.json();
  expect(buildPayload.result).toBe('PASS');
  expect(Object.keys(buildPayload.binary_sha256)).toEqual(expect.arrayContaining(['system_sync', 'system_worker']));
  await writeFile(path.join(apiEvidence, 'build.json'), JSON.stringify(buildPayload, null, 2));

  await page.getByRole('button', { name: 'Native Lab', exact: true }).click();
  await expect(page.getByText('qnx-lab did not confirm', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run native scenarios', exact: true })).toBeEnabled();
  const repeatsSlider = page.getByLabel('Repeats per scenario and variant');
  await repeatsSlider.focus();
  await repeatsSlider.press('ArrowRight');
  await repeatsSlider.press('ArrowRight');
  await expect(repeatsSlider).toHaveValue('3');
  const runStarted = Date.now();
  const queueResponse = page.waitForResponse((response) => response.url().includes('/v1/specifications/industrial_demo/runs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run native scenarios', exact: true }).click();
  const queued = await queueResponse;
  expect(queued.status()).toBe(202);
  const queuePayload = await queued.json() as { run_id: string; target: string };
  expect(queuePayload.target).toBe('qnx-lab');
  await writeFile(path.join(apiEvidence, 'run-queued.json'), JSON.stringify(queuePayload, null, 2));
  await expect(page.getByText('Native evidence verified.', { exact: true })).toBeVisible({ timeout: 180_000 });
  performanceMs.nativeRunAndIndependentCheck = Date.now() - runStarted;
  await expect(page.locator('tr').filter({ hasText: queuePayload.run_id.slice(0, 12) }).getByText('PASS', { exact: true })).toBeVisible();
  await expect(page.getByRole('log', { name: 'Native workflow progress logs' })).toContainText('COMPLETE');
  await expect(page.getByText(/Normal scenarios passed and the deliberate negative test was detected/)).toBeVisible();
  await capture(page, '03-native-run-pass.png', false);

  const statusResponse = await page.request.get(`/v1/runs/${queuePayload.run_id}`);
  expect(statusResponse.ok()).toBeTruthy();
  const statusPayload = await statusResponse.json();
  expect(statusPayload.status).toBe('PASS');
  const rawResponse = await page.request.get(`/v1/runs/${queuePayload.run_id}/evidence`);
  expect(rawResponse.ok()).toBeTruthy();
  const rawPayload = await rawResponse.json();
  expect(rawPayload.origin).toMatch(/qnx/i);
  expect(rawPayload.target.release).toMatch(/^8\.0/);
  expect(rawPayload.runs).toHaveLength(12);
  expect(JSON.stringify(rawPayload)).not.toContain('artifact_directory');
  await writeFile(path.join(apiEvidence, 'run-status.json'), JSON.stringify(statusPayload, null, 2));
  await writeFile(path.join(apiEvidence, 'raw-evidence-summary.json'), JSON.stringify({
    origin: rawPayload.origin, run_id: rawPayload.run_id, system_sha256: rawPayload.system_sha256,
    interface_id: rawPayload.interface_id, target: rawPayload.target, binary_sha256: rawPayload.binary_sha256,
    repeats: rawPayload.repeats, invocations: rawPayload.runs.map((run: { variant: string; scenario: string; repeat: number; exit: number }) => ({ variant: run.variant, scenario: run.scenario, repeat: run.repeat, exit: run.exit })),
  }, null, 2));
  await writeFile(path.join(apiEvidence, 'native-evidence.json'), JSON.stringify(rawPayload, null, 2));
  const counterexampleResponse = await page.request.get(`/v1/runs/${queuePayload.run_id}/counterexample`);
  expect(counterexampleResponse.ok()).toBeTruthy();
  const counterexamplePayload = await counterexampleResponse.json();
  expect(counterexamplePayload.observed.response_value).toBe(43);
  expect(counterexamplePayload.original_run_id).toBe(queuePayload.run_id);
  await writeFile(path.join(apiEvidence, 'counterexample.json'), JSON.stringify(counterexamplePayload, null, 2));

  await page.getByRole('button', { name: 'Intelligence', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Engineering intelligence' })).toBeVisible();
  await page.getByRole('tab', { name: 'Recommendation' }).click();
  await page.getByLabel('Native run').selectOption(queuePayload.run_id);
  const recommendResponse = page.waitForResponse((response) => response.url().includes('/v1/intelligence/recommendations') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Evaluate evidence' }).click();
  const recommendationResponse = await recommendResponse;
  expect(recommendationResponse.ok()).toBeTruthy();
  const recommendation = await recommendationResponse.json();
  expect(recommendation.outcome).toBe('RECOMMENDED_WITHIN_OBSERVED_EVIDENCE');
  expect(recommendation.supporting_run_ids).toContain(queuePayload.run_id);
  await writeFile(path.join(apiEvidence, 'recommendation.json'), JSON.stringify(recommendation, null, 2));
  await expect(page.locator('.intelligence-result')).toContainText('RECOMMENDED_WITHIN_OBSERVED_EVIDENCE');

  await page.getByRole('button', { name: 'Counterexample', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reproduce this failure' })).toBeEnabled();
  const reproduceResponse = page.waitForResponse((response) => response.url().includes(`/v1/runs/${queuePayload.run_id}/reproduce`) && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Reproduce this failure' }).click();
  const reproducedQueued = await reproduceResponse;
  expect(reproducedQueued.status()).toBe(202);
  const reproduction = await reproducedQueued.json() as { run_id: string };
  await page.getByText('REPRODUCED', { exact: true }).waitFor({ timeout: 180_000 });
  const reproductionEvidence = await (await page.request.get(`/v1/runs/${reproduction.run_id}/reproduction`)).json();
  expect(reproductionEvidence.original_run_id).toBe(queuePayload.run_id);
  expect(reproductionEvidence.original_preserved).toBe(true);
  await writeFile(path.join(apiEvidence, 'counterexample-reproduction.json'), JSON.stringify(reproductionEvidence, null, 2));

  await page.getByRole('button', { name: 'Contracts', exact: true }).click();
  const oldDeadline = Number(await page.getByLabel('Response deadline').inputValue());
  await page.getByLabel('Response deadline').fill(String(oldDeadline >= 200 ? oldDeadline - 100 : oldDeadline + 1));
  const savedVersionResponse = page.waitForResponse((response) => response.url().includes('/v1/specifications') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save version' }).click();
  const savedVersion = await savedVersionResponse;
  expect(savedVersion.ok()).toBeTruthy();
  const newDigest = (await savedVersion.json()).system_sha256 as string;
  await expect(page.getByText('Saved version', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Intelligence', exact: true }).click();
  await page.getByRole('tab', { name: 'Impact' }).click();
  const impactResponse = page.waitForResponse((response) => response.url().includes('/impact?') && response.ok());
  await page.getByRole('button', { name: 'Analyze version impact' }).click();
  const impact = await (await impactResponse).json();
  expect(impact.from_digest).toBe(statusPayload.system_digest);
  expect(impact.to_digest).toBe(newDigest);
  expect(impact.affected_generated_artifacts).toContain('system.c');
  await writeFile(path.join(apiEvidence, 'contract-impact.json'), JSON.stringify(impact, null, 2));

  await page.getByRole('button', { name: 'Compiler', exact: true }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Generated source and verification manifest');
  const changedBuildResponse = page.waitForResponse((response) => response.url().includes('/v1/specifications/industrial_demo/build') && response.request().method() === 'POST', { timeout: 180_000 });
  await page.getByRole('button', { name: 'Build variants', exact: true }).click();
  expect((await changedBuildResponse).ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Native Lab', exact: true }).click();
  const currentRunStarted = Date.now();
  const currentQueueResponse = page.waitForResponse((response) => response.url().includes('/v1/specifications/industrial_demo/runs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run native scenarios', exact: true }).click();
  const currentQueued = await currentQueueResponse;
  expect(currentQueued.status()).toBe(202);
  const currentRun = await currentQueued.json() as { run_id: string };
  await expect(page.getByText('Native evidence verified.', { exact: true })).toBeVisible({ timeout: 180_000 });
  performanceMs.changedContractRun = Date.now() - currentRunStarted;

  await page.getByRole('button', { name: 'Intelligence', exact: true }).click();
  await page.getByRole('tab', { name: 'Regression' }).click();
  await page.getByLabel('Baseline').selectOption(queuePayload.run_id);
  await page.getByLabel('Current run').selectOption(currentRun.run_id);
  const regressionResponse = page.waitForResponse((response) => response.url().includes('/v1/intelligence/regressions') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Compare runs' }).click();
  const regression = await (await regressionResponse).json();
  expect(regression.outcome).toBe('COMPARED');
  expect(regression.coverage.complete).toBe(true);
  await writeFile(path.join(apiEvidence, 'regression-comparison.json'), JSON.stringify(regression, null, 2));

  await page.getByRole('tab', { name: 'Traceability' }).click();
  const traceabilityResponse = page.waitForResponse((response) => response.url().includes('/traceability?') && response.ok());
  await page.getByRole('button', { name: 'Build traceability matrix' }).click();
  const traceability = await (await traceabilityResponse).json();
  expect(traceability.requirements.length).toBeGreaterThan(0);
  await expect(page.getByRole('region', { name: 'Requirements traceability' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Evidence events/ }).first()).toBeVisible();
  await capture(page, '10-requirements-traceability.png');
  await writeFile(path.join(apiEvidence, 'traceability.json'), JSON.stringify(traceability, null, 2));

  const linkedRun = page.getByRole('button', { name: /Run [a-f0-9]{8} · PASS/ }).first();
  const linkedRunPrefix = (await linkedRun.innerText()).match(/Run ([a-f0-9]{8})/)?.[1];
  expect(linkedRunPrefix).toBeTruthy();
  await linkedRun.click();
  await expect(page.getByRole('heading', { name: 'Verification studio' })).toBeVisible();
  await expect(page.locator('.run-context code')).toHaveText(new RegExp(`^${linkedRunPrefix}`));
  await page.getByRole('button', { name: 'Intelligence', exact: true }).click();
  await page.getByRole('tab', { name: 'Traceability' }).click();
  await page.getByRole('button', { name: 'Build traceability matrix' }).click();
  await expect(page.getByRole('button', { name: 'system.c' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'system.c' }).first().click();
  await expect(page.getByRole('heading', { name: 'Compiler studio' })).toBeVisible();
  await expect(page.getByRole('region', { name: /system.c generated content/i })).toBeVisible();
  await page.getByRole('button', { name: 'Intelligence', exact: true }).click();
  await page.getByRole('tab', { name: 'Traceability' }).click();
  await page.getByRole('button', { name: 'Build traceability matrix' }).click();
  await page.getByRole('button', { name: 'Contract', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Contract studio' })).toBeVisible();
  await page.getByRole('button', { name: 'Intelligence', exact: true }).click();

  await page.getByRole('tab', { name: 'Exploration' }).click();
  const explorationResponse = page.waitForResponse((response) => response.url().includes('/explore') && response.ok());
  await page.getByRole('button', { name: 'Generate bounded candidates' }).click();
  const exploration = await (await explorationResponse).json();
  expect(exploration.candidate_count).toBe(2);
  expect(exploration.candidates.every((candidate: { result: string }) => candidate.result === 'VALIDATED_NOT_EXECUTED')).toBeTruthy();
  await writeFile(path.join(apiEvidence, 'exploration.json'), JSON.stringify(exploration, null, 2));
  await capture(page, '09-engineering-intelligence.png');

  await page.getByRole('button', { name: 'Verification', exact: true }).click();
  await expect(page.getByText('The checker verified the declared experiment.')).toBeVisible();
  await expect(page.getByText('Expected violation detected').first()).toBeVisible();
  await expect(page.getByRole('row', { name: /normal repeat 1 system_sync PASS PASS 42 42/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /incorrect_response repeat 1 system_sync FAIL Expected violation detected 42 43/ })).toBeVisible();
  await capture(page, '04-independent-verification.png');

  await page.getByRole('button', { name: 'Event timeline', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Evidence timeline' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Native event records' })).toBeVisible();
  await expect(page.getByText(/Measurement clock: monotonic · ns/)).toBeVisible();
  await capture(page, '05-native-event-timeline.png');

  await page.getByRole('button', { name: 'Design explorer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Design explorer' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'system_sync', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'system_worker', exact: true })).toBeVisible();
  await expect(page.locator('.comparison-context code').first()).toHaveText(/^[a-f0-9]{64}$/);
  await expect(page.getByText('VM sample · no controlled baseline')).toBeVisible();
  await capture(page, '06-design-comparison.png');

  await page.getByRole('button', { name: 'Counterexample', exact: true }).click();
  await expect(page.getByText('VERIFIED NATIVE COUNTEREXAMPLE')).toBeVisible();
  await expect(page.getByText('Observed response', { exact: true })).toBeVisible();
  await expect(page.getByText('43', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/phase01_run.cmd/)).toBeVisible();
  await capture(page, '07-counterexample.png');

  await page.getByRole('button', { name: 'Evidence', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Evidence studio' })).toBeVisible();
  await expect(page.getByText('QNX native · qnx-lab')).toBeVisible();
  const exportResponsePromise = page.waitForResponse((response) => response.url().includes(`/v1/runs/${currentRun.run_id}/export`), { timeout: 30_000 });
  const downloadPromise = page.waitForEvent('download', { timeout: 30_000 });
  const exportStarted = Date.now();
  const exportButton = page.getByRole('button', { name: 'Export evidence ZIP' });
  await expect(exportButton).toBeEnabled();
  await exportButton.click();
  const exportResponse = await exportResponsePromise;
  expect(exportResponse.status()).toBe(200);
  const download = await downloadPromise;
  const zipPath = path.join(evidenceRoot, 'exports', download.suggestedFilename());
  await mkdir(path.dirname(zipPath), { recursive: true });
  await download.saveAs(zipPath);
  performanceMs.evidenceExport = Date.now() - exportStarted;
  await expect(page.getByRole('button', { name: 'Export evidence ZIP' })).toBeEnabled();
  await capture(page, '08-evidence-export.png', false);

  await writeFile(path.join(apiEvidence, 'export-metadata.json'), JSON.stringify({ filename: download.suggestedFilename(), saved_to: 'evidence/phase04/exports', run_id: currentRun.run_id }, null, 2));
  const apiResourceTimings = await page.evaluate(() => performance.getEntriesByType('resource')
    .filter((entry) => entry.name.includes('/v1/'))
    .map((entry) => ({ path: new URL(entry.name).pathname,
      durationMs: Number(entry.duration.toFixed(2)),
      transferBytes: (entry as PerformanceResourceTiming).transferSize })));
  await writeFile(path.join(evidenceRoot, 'performance.json'), JSON.stringify({
    environment: { browser: 'Chromium via Google Chrome', viewport: '1600x1000', target: 'QNX 8.0.0 x86_64 VirtualBox' },
    measuredWallClockMs: performanceMs, apiResources: apiResourceTimings,
  }, null, 2));
  expect(errors).toEqual([]);
});

test('keeps native execution blocked when the target is unavailable', async ({ page }) => {
  await page.route('**/v1/readiness', (route) => route.fulfill({ json: {
    backend: 'ready', sdk: { status: 'ready', compiler: 'qcc' },
    target: { status: 'unavailable', detail: 'test only: target unavailable' }, target_allowlist: ['qnx-lab'],
  } }));
  await page.goto('/#/native');
  await expect(page.getByRole('heading', { name: 'Native execution lab' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run native scenarios', exact: true })).toBeDisabled();
  await expect(page.getByText('test only: target unavailable')).toBeVisible();
});

test('executes only the scenario selected in Native Lab', async ({ page }) => {
  await page.goto('/#/native');
  await expect(page.getByRole('heading', { name: 'Native execution lab' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Deliberate incorrect response' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Deliberate incorrect response' }).uncheck();
  await expect(page.getByText('2 native process-pair invocations')).toBeVisible();
  const queuedResponse = page.waitForResponse((response) => response.url().includes('/v1/specifications/industrial_demo/runs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run native scenarios', exact: true }).click();
  const queued = await queuedResponse;
  expect(queued.status()).toBe(202);
  expect(queued.request().postDataJSON().scenarios).toEqual(['normal']);
  const { run_id: runId } = await queued.json() as { run_id: string };
  await page.waitForFunction((id) => localStorage.getItem('aegis:active-run') === id, runId);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Native execution lab' })).toBeVisible();
  await expect(page.getByText('Native evidence verified.', { exact: true })).toBeVisible({ timeout: 180_000 });
  const evidence = await page.request.get(`/v1/runs/${runId}/evidence`);
  expect(evidence.ok()).toBeTruthy();
  const raw = await evidence.json();
  expect(raw.scenarios).toEqual(['normal']);
  expect(raw.runs).toHaveLength(2);
  await mkdir(apiEvidence, { recursive: true });
  await writeFile(path.join(apiEvidence, 'scenario-subset.json'), JSON.stringify({ run_id: runId, scenarios: raw.scenarios, invocations: raw.runs.map((run: { variant: string; scenario: string }) => ({ variant: run.variant, scenario: run.scenario })) }, null, 2));
});

test('executes only the implementation variant selected in Native Lab', async ({ page }) => {
  await page.goto('/#/native');
  await expect(page.getByRole('heading', { name: 'Native execution lab' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Worker · system_worker' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Worker · system_worker' }).uncheck();
  await expect(page.getByText('2 native process-pair invocations')).toBeVisible();
  const queuedResponse = page.waitForResponse((response) => response.url().includes('/v1/specifications/industrial_demo/runs') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Run native scenarios', exact: true }).click();
  const queued = await queuedResponse;
  expect(queued.status()).toBe(202);
  expect(queued.request().postDataJSON().variants).toEqual(['system_sync']);
  const { run_id: runId } = await queued.json() as { run_id: string };
  await expect(page.getByText('Native evidence verified.', { exact: true })).toBeVisible({ timeout: 180_000 });
  const evidence = await page.request.get(`/v1/runs/${runId}/evidence`);
  expect(evidence.ok()).toBeTruthy();
  const raw = await evidence.json();
  expect(raw.variants).toEqual(['system_sync']);
  expect(Object.keys(raw.binary_sha256)).toEqual(['system_sync', 'system_worker']);
  expect(raw.runs).toHaveLength(2);
  expect(raw.runs.every((run: { variant: string }) => run.variant === 'system_sync')).toBeTruthy();
  await mkdir(apiEvidence, { recursive: true });
  await writeFile(path.join(apiEvidence, 'variant-subset.json'), JSON.stringify({ run_id: runId, executed_variants: [...new Set(raw.runs.map((run: { variant: string }) => run.variant))], invocations: raw.runs.map((run: { variant: string; scenario: string }) => ({ variant: run.variant, scenario: run.scenario })) }, null, 2));
});
