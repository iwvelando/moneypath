import { expect, test, type Locator, type Page } from '@playwright/test';
import { openApp, overflow, problems, runForecast, uploadAndRun } from './helpers';

const plan = '../testdata/conformance/breaking-point-ranking/config.yaml';
const limits = '../testdata/conformance/breaking-point-ranking-limits/config.yaml';

const names = (list: Locator) => list.locator('li strong').allTextContents();

function ranking(page: Page) {
  const panel = page.getByRole('region', { name: 'Rank assumptions' });
  return {
    panel,
    rank: panel.getByRole('button', { name: 'Rank assumptions' }),
    stop: panel.getByRole('button', { name: 'Stop' }),
    progress: panel.locator('.ranking__ask [role="status"]'),
    amounts: panel.getByRole('list', { name: 'Event amounts' }),
    rates: panel.getByRole('list', { name: 'Rates' }),
  };
}

/** A 40-year plan with 40 events: long enough to stop part way. */
function longPlan(): string {
  const events = Array.from({ length: 38 }, (_, i) => `    - {name: Expense ${i + 1}, amount: -${40 + i * 7}, growth: inflation}`);
  return [
    'version: 2',
    'simulation: {startDate: 2026-01, endDate: 2065-12, startingCash: 50000, cashInterestRate: 3, inflationRate: 2.5}',
    'guardrails:',
    '  - {name: Cushion, kind: cashFloor, amount: 5000}',
    'common:',
    '  investments:',
    '    - {name: Brokerage, startingValue: 100000, annualReturnRate: 6.5}',
    '    - {name: Bonds, startingValue: 50000, annualReturnRate: 4}',
    '  events:',
    '    - {name: Salary, amount: 9000, growth: inflation, endDate: 2050-12}',
    '    - {name: Pension, amount: 4000, growth: inflation, startDate: 2051-01}',
    ...events,
    'scenarios:',
    '  - name: Base',
    '',
  ].join('\n');
}

test('ranks each kind by its own distance and leaves the single search alone', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 1024, height: 700 });
  await openApp(page);
  await uploadAndRun(page, plan);
  const { panel, rank, progress, amounts, rates } = ranking(page);

  await expect(panel.getByRole('combobox', { name: 'Guardrail' })).toHaveValue('Cushion');
  await rank.click();
  await expect(progress).toHaveText('All 6 assumptions searched.');
  // Pay and Rent tie at 6%: the plan's own order decides.
  expect(await names(amounts)).toEqual(['Pay', 'Rent', 'Tip']);
  await expect(amounts.locator('li').first()).toContainText('Breaks at $1,880.00, 6% from the planned $2,000.00. Cushion first breaks in 2026-01.');
  await expect(amounts.locator('li').nth(2)).toContainText('Holds through $0.00, from the planned $50.00.');
  expect(await names(rates)).toEqual(['Fund (annual return)', 'Bonds (annual return)', 'Cash interest rate']);

  await panel.getByRole('combobox', { name: 'Guardrail' }).selectOption('Fund floor');
  await expect(amounts).toHaveCount(0);
  await rank.click();
  await expect(progress).toHaveText('All 6 assumptions searched.');
  await expect(rates.locator('li').first()).toContainText('Fund (annual return)');
  await expect(rates.locator('li').first()).toContainText('Breaks at 4.9%, 7.1 points below the planned 12%.');

  // The single search still answers as before.
  const single = page.getByRole('region', { name: 'Breaking point' });
  await single.getByRole('textbox', { name: 'Limit' }).fill('1000');
  await single.getByRole('textbox', { name: 'Increment' }).fill('150');
  await single.getByRole('button', { name: 'Find the breaking point' }).click();
  await expect(single.getByText('First tested failure at $1,850.00')).toBeVisible();
  await expect(single).toContainText('$150.00 from $2,000.00');
  await expect(rates.locator('li').first()).toContainText('Fund (annual return)');

  // Running the forecast again clears the ranking.
  await page.getByRole('tab', { name: 'Planning Workspace' }).click();
  await runForecast(page);
  await expect(amounts).toHaveCount(0);
  await expect(rates).toHaveCount(0);
  expect(found).toEqual([]);
});

test('says why an assumption is not ranked, and reports a first failure that holds again later', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await openApp(page);
  await uploadAndRun(page, limits);
  const { rank, progress, amounts, rates } = ranking(page);

  await rank.click();
  await expect(progress).toHaveText('All 2 assumptions searched.');
  await expect(amounts.locator('li').first()).toContainText('Breaks at $1,138.50, 1% from the planned $1,150.00.');
  await expect(rates).toContainText('Not ranked. The cash interest rate is already 0%, the lowest it can go.');

  await page.getByRole('tab', { name: 'Unranked' }).click();
  const unranked = ranking(page);
  await unranked.rank.click();
  await expect(unranked.progress).toHaveText('All 2 assumptions searched.');
  expect(await names(unranked.amounts)).toEqual(['Wage', 'Placeholder']);
  await expect(unranked.amounts).toContainText('Not ranked. Its amount is 0, so there is no percent to measure.');
  expect(await names(unranked.rates)).toEqual([
    'Edge (annual return)', 'Falling (annual return)', 'Moonshot (annual return)', 'Cash interest rate',
  ]);
  await expect(unranked.rates).toContainText('Not ranked. Stepping down to -10% by 0.1 point needs more than 5,000 values.');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  expect(found).toEqual([]);
});

test('a long ranking repaints as it goes, stops on request, and clears when the plan changes', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await openApp(page);
  await page.getByLabel('Upload a moneypath config file').setInputFiles({
    name: 'long.yaml', mimeType: 'application/yaml', buffer: Buffer.from(longPlan()),
  });
  await expect(page.locator('#section-guardrails')).toBeVisible();
  await runForecast(page);
  const { rank, stop, progress, amounts } = ranking(page);

  await rank.click();
  await expect(progress).toHaveText(/^[1-9]\d* of 43 assumptions searched$/);
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(progress).toHaveText(/^Stopped after \d+ of 43 assumptions\. The ranking is incomplete\.$/);
  await expect(stop).toHaveCount(0);
  const kept = await amounts.locator('li').count();
  expect(kept).toBeGreaterThan(0);
  expect(kept).toBeLessThan(40);
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await page.getByRole('tab', { name: 'Planning Workspace' }).click();
  await page.getByRole('textbox', { name: 'Starting cash', exact: true }).fill('60000');
  await page.getByRole('tab', { name: 'Results', exact: true }).click();
  await expect(amounts).toHaveCount(0);
  await expect(progress).toHaveText('Searches every assumption downward, one at a time.');

  // A ranking of the now outdated results clears on the next edit too.
  await rank.click();
  await expect(progress).toHaveText(/^[1-9]\d* of 43 assumptions searched$/);
  await stop.click();
  await expect(amounts.locator('li').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Planning Workspace' }).click();
  await page.getByRole('textbox', { name: 'Starting cash', exact: true }).fill('70000');
  await page.getByRole('tab', { name: 'Results', exact: true }).click();
  await expect(amounts).toHaveCount(0);
  await expect(progress).toHaveText('Searches every assumption downward, one at a time.');
  expect(found).toEqual([]);
});
