import { expect, test, type Page } from '@playwright/test';
import { openApp, overflow, problems, uploadAndRun } from './helpers';

const plan = '../testdata/conformance/breaking-point-shocks/config.yaml';
const noShocks = '../testdata/conformance/breaking-point/config.yaml';

function panelOf(page: Page) {
  const panel = page.getByRole('region', { name: 'Breaking point' });
  return {
    panel,
    assumption: panel.getByRole('combobox', { name: 'Assumption' }),
    guardrail: panel.getByRole('combobox', { name: 'Guardrail' }),
    direction: panel.getByRole('combobox', { name: 'Direction' }),
    limit: panel.getByRole('textbox', { name: 'Limit' }),
    increment: panel.getByRole('textbox', { name: 'Increment' }),
    ask: panel.getByRole('button', { name: 'Find the breaking point' }),
  };
}

test('searches a shock’s sizes from no shock, beside the assumptions', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 1024, height: 700 });
  await openApp(page);
  await uploadAndRun(page, noShocks);
  const { panel, assumption, guardrail, direction, limit, increment, ask } = panelOf(page);
  await expect(assumption.locator('optgroup')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Planning Workspace' }).click();
  await uploadAndRun(page, plan);
  await expect(assumption.locator('optgroup[label="Shock sizes"] option')).toHaveText([
    'Pay stops: events change (percent)',
    'Pay stops: events change (months)',
    'Crash: market fall (drop)',
    'Low returns: returns change (rate)',
    'Low returns: returns change (months)',
    'Steady slump: returns change (rate)',
    'Steady slump: returns change (months)',
    'Price surge: inflation change (rate)',
    'Price surge: inflation change (months)',
    'Recession: market fall (drop)',
    'Recession: events change (percent)',
    'Recession: events change (months)',
  ]);

  await assumption.selectOption({ label: 'Crash: market fall (drop)' });
  await expect(panel).toContainText('Starts at 0%, no fall. This shock uses a 35% fall.');
  await expect(direction.locator('option')).toHaveText(['Increase']);
  await guardrail.selectOption('Index floor');
  await limit.fill('35');
  await increment.fill('1');
  await ask.click();
  await expect(panel.getByText('First tested failure at 23%')).toBeVisible();
  await expect(panel).toContainText('23% from no fall. Index floor breaks in 2026-06.');

  // A limit the plan format refuses is refused beside the button.
  await limit.fill('101');
  await ask.click();
  await expect(panel.getByRole('alert')).toHaveText('The limit must be more than 0% and at most 100%.');

  await assumption.selectOption({ label: 'Low returns: returns change (rate)' });
  await expect(panel).toContainText('Starts at 7%, the highest own rate among the investments it reaches.');
  await guardrail.selectOption('Growth floor');
  await limit.fill('-5');
  await increment.fill('1');
  await ask.click();
  await expect(panel.getByText('First tested failure at -1%')).toBeVisible();
  await expect(panel.locator('.breaking-point__answer')).toHaveText(/^First tested failure at -1%Growth floor breaks in 2026-01\.$/);

  await assumption.selectOption({ label: 'Price surge: inflation change (rate)' });
  await expect(direction).toHaveValue('increase');
  await guardrail.selectOption('Reserve lasts');
  await limit.fill('20');
  await increment.fill('1.5');
  await ask.click();
  await expect(panel).toContainText('9 percentage points from the plan’s 2%. Reserve lasts breaks in 2027-01.');
  expect(found).toEqual([]);
});

test('a shock size at phone width, and a scenario its shock does not reach', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await openApp(page);
  await uploadAndRun(page, plan);
  const { panel, assumption, limit, increment, ask } = panelOf(page);

  await assumption.selectOption({ label: 'Pay stops: events change (months)' });
  await expect(limit).toHaveAttribute('inputmode', 'numeric');
  await limit.fill('9');
  await increment.fill('1');
  await ask.click();
  await expect(panel.getByText('First tested failure at 5 months')).toBeVisible();
  await expect(panel).toContainText('5 months from none. Cushion breaks in 2026-07.');
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await page.getByRole('tab', { name: 'Lean' }).click();
  const lean = panelOf(page);
  await expect(lean.assumption.locator('optgroup[label="Shock sizes"] option')).toHaveCount(10);
  await expect(lean.assumption.getByRole('option', { name: /^Low returns/ })).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  expect(found).toEqual([]);
});
