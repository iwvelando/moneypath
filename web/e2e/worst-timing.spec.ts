import { expect, test, type Page } from '@playwright/test';
import { SHOCKS_EXAMPLE, openApp, overflow, problems, uploadAndRun } from './helpers';

/** The plan the worst-timing fixture pins, whose answers were derived by hand. */
const plan = '../testdata/conformance/worst-timing/config.yaml';

function panelOf(page: Page) {
  const panel = page.getByRole('region', { name: 'Worst timing' });
  return {
    panel,
    shock: panel.getByRole('combobox', { name: 'Shock' }),
    guardrail: panel.getByRole('combobox', { name: 'Guardrail' }),
    from: panel.getByRole('textbox', { name: 'From' }),
    to: panel.getByRole('textbox', { name: 'To' }),
    ask: panel.getByRole('button', { name: 'Find the worst month' }),
    headline: panel.locator('.worst-timing__headline'),
  };
}

test('finds the start month in which a shock hurts a guardrail most', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 1024, height: 700 });
  await openApp(page);
  await uploadAndRun(page, plan);
  const { panel, shock, guardrail, from, to, ask, headline } = panelOf(page);
  // Crash names nothing this scenario has, and the index is not on its path.
  await expect(shock.locator('option')).toHaveText(['Pay stops', 'Long layoff', 'Bill', 'Price surge']);
  await expect(guardrail.locator('option')).toHaveText(['Cushion', 'Rising floor', 'Loan gone by 2027']);
  await expect(panel).toContainText('Runs “Working” once for each of 24 start months.');

  await ask.click();
  await expect(headline).toHaveText('Worst start month: 2027-01.');
  await expect(panel).toContainText('Tightest 2027-03, $2,000.00 short');
  await expect(panel).toContainText('In breach for 10 months');
  await expect(panel).toContainText('Cushion breaks when Pay stops starts in 2026-12 to 2027-10, 11 of the 24 start months tried.');

  // The chart reads out a month chosen with the keyboard.
  await panel.locator('.chart__svg').focus();
  await page.keyboard.press('End');
  await expect(panel.locator('.chart__tooltip')).toContainText('Starts 2027-12');
  await expect(panel.locator('.chart__tooltip')).toContainText('$2,000.00');

  // Each reading ranks its own amounts.
  await shock.selectOption('Bill');
  await expect(headline).toHaveCount(0);
  await ask.click();
  await expect(headline).toHaveText('Worst start month: 2027-01.');
  await page.getByRole('group', { name: 'Show amounts' }).getByText('Today’s dollars').click();
  await expect(headline).toHaveText('Worst start month: 2026-01.');

  // A refused range is explained beside the button.
  await from.fill('2027-06');
  await to.fill('2027-01');
  await ask.click();
  await expect(panel.getByRole('alert')).toHaveText('The range starts in 2027-06, after it ends in 2027-01.');
  expect(found).toEqual([]);
});

test('worst timing at phone width', async ({ page }) => {
  const found = problems(page);
  await page.setViewportSize({ width: 360, height: 760 });
  await openApp(page);
  await uploadAndRun(page, plan);
  await page.getByRole('tab', { name: 'Retired' }).click();
  const { panel, shock, guardrail, from, ask, headline } = panelOf(page);
  await expect(shock.locator('option')).toHaveText(['Bill', 'Crash', 'Price surge']);
  await expect(from).toHaveAttribute('inputmode', 'numeric');
  await shock.selectOption('Price surge');
  await ask.click();
  await expect(headline).toHaveText('The start month makes no difference to Cushion from 2026-01 to 2027-12.');
  await shock.selectOption('Crash');
  await guardrail.selectOption('Index lasts');
  await ask.click();
  await expect(headline).toHaveText('Worst start month: 2026-01. Every start month in 2026-01 to 2026-07 is as bad.');
  await expect(panel.locator('.chart__legend')).toContainText('Months in breach');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  expect(found).toEqual([]);
});

test('sweeps every month of a forty-year plan', async ({ page }) => {
  const found = problems(page);
  await openApp(page);
  await uploadAndRun(page, SHOCKS_EXAMPLE);
  const { panel, shock, ask, headline } = panelOf(page);
  await shock.selectOption('Recession before retiring');
  await expect(panel).toContainText('each of 480 start months');
  await ask.click();
  await expect(headline).toContainText('Worst start month');
  expect(found).toEqual([]);
});
