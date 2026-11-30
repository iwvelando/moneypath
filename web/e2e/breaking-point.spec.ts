import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { KEYS } from '../src/state/persistence';
import { openApp, overflow, problems, runForecast, uploadAndRun } from './helpers';

const plan = '../testdata/conformance/breaking-point/config.yaml';
const csv = '../testdata/conformance/breaking-point/expected.csv';

test('a breaking point uses the run, reports the first tested failure, and keeps the plan', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 1024, height: 620 });
  await openApp(page);
  await runForecast(page);
  const panel = page.getByRole('region', { name: 'Breaking point' });
  await expect(panel).toHaveCount(0);

  await page.getByRole('tab', { name: 'Planning Workspace' }).click();
  await uploadAndRun(page, plan);
  await expect(panel.getByText('Forecast value: $100.00')).toBeVisible();
  const limit = panel.getByRole('textbox', { name: 'Limit' });
  const increment = panel.getByRole('textbox', { name: 'Increment' });
  const ask = panel.getByRole('button', { name: 'Find the breaking point' });
  await limit.fill('90');
  await limit.press('Tab');
  await expect(increment).toBeFocused();
  await increment.fill('4');
  await increment.press('Enter');
  await expect(panel.getByText('First tested failure at $92.00')).toBeVisible();
  await expect(panel).toContainText('$8.00 from $100.00');
  await expect(panel.getByRole('option', { name: 'Later cushion' })).toHaveCount(0);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  expect(readFileSync(await (await download).path(), 'utf8')).toBe(readFileSync(csv, 'utf8'));

  await page.setViewportSize({ width: 360, height: 760 });
  await panel.getByRole('combobox', { name: 'Assumption' }).selectOption({ label: 'Cash interest rate' });
  await expect(panel.getByText('Forecast value: 12%')).toBeVisible();
  await expect(panel.getByText('First tested failure at $92.00')).toHaveCount(0);
  await expect(limit).toHaveAttribute('inputmode', 'decimal');
  await limit.fill('-1');
  await ask.click();
  await expect(panel.getByRole('alert')).toHaveText('Enter a number for the increment.');
  await increment.fill('3');
  await ask.click();
  await expect(panel.getByRole('alert')).toHaveText('The cash interest rate limit must be at least 0.');
  await limit.fill('6');
  await increment.fill('3');
  await ask.click();
  await expect(panel).toContainText('Cushion held at every tested value through 6%.');
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), KEYS.editorState)).toContain('As planned');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready');
  await runForecast(page);
  await expect(panel.getByText('Forecast value: $100.00')).toBeVisible();
  await expect(limit).toBeEmpty();
  expect(found).toEqual([]);
});

test('an optimized forecast explains its starting point and accepts a finer search budget', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await openApp(page);
  await page.getByRole('button', { name: /^Optimizer:/ }).click();
  await page.getByRole('checkbox', { name: 'Run the optimizer', exact: true }).check();
  await page.getByRole('button', { name: /^Optimizer:/ }).click();
  await uploadAndRun(page, '../testdata/conformance/guardrail-optimizer/config.yaml');

  const panel = page.getByRole('region', { name: 'Breaking point' });
  await expect(panel).toContainText('This search uses the adjusted values from this forecast.');
  await expect(panel).toContainText('With the optimizer off, apply the adjustments to reproduce this starting point.');
  await panel.getByRole('combobox', { name: 'Assumption' }).selectOption({ label: 'New expense (amount)' });
  await expect(panel.getByText('Forecast value: -$225.64')).toBeVisible();

  const maximum = panel.getByRole('textbox', { name: 'Maximum values' });
  await expect(maximum).toHaveValue('500');
  await panel.getByRole('textbox', { name: 'Limit' }).fill('-231.64');
  await panel.getByRole('textbox', { name: 'Increment' }).fill('0.01');
  const ask = panel.getByRole('button', { name: 'Find the breaking point' });
  await ask.click();
  await expect(panel.getByRole('alert')).toContainText('The range needs more than 500 values.');

  await maximum.fill('600');
  await ask.click();
  await expect(panel.getByText('First tested failure at -$225.65')).toBeVisible();
  await expect(panel).toContainText('$0.01 from -$225.64');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  expect(found).toEqual([]);
});
