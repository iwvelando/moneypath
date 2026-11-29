import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { parse } from 'yaml';
import { SHOCKS_EXAMPLE, openApp, problems, runForecast, uploadAndRun } from './helpers';

/** Each body row of the shocks table in view: the path, then each cell, without the stacked labels. */
async function rows(scope: Locator): Promise<string[][]> {
  return scope.locator('.shocks-table tbody tr').evaluateAll((trs) =>
    trs.map((tr) =>
      [...tr.querySelectorAll('th, td')].map((cell) => {
        const copy = cell.cloneNode(true) as HTMLElement;
        copy.querySelector('.figures-table__label')?.remove();
        return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
      }),
    ),
  );
}

async function downloadConfig(page: Page): Promise<Record<string, unknown>> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Config' }).click();
  return parse(readFileSync(await (await download).path(), 'utf8')) as Record<string, unknown>;
}

test('an uploaded plan reports what each shock does, in both readings, and keeps its shocks', async ({ page }) => {
  const found = problems(page);
  await openApp(page);
  await uploadAndRun(page, SHOCKS_EXAMPLE);

  const shocks = page.locator('#panel-results .shocks');
  const table = await rows(shocks);
  expect(table.map((row) => row[0])).toEqual([
    'As it is',
    'Lose my job',
    'Crash at retirement',
    'Five flat years',
    'New roof',
    'Recession before retiring',
    'Inflation surge',
  ]);
  // Path, lowest cash, ending total, ending net worth, then the three guardrails.
  expect(table[0]![2]).toBe('$5,161,784.08');
  expect(table[1]![2]).toBe('$4,580,000.05');
  expect(table[1]![4]).toBe('Breaks in 2030-06 Tightest 2030-12, $51,888.47 short');
  expect(table[2]![5]).toMatch(/^Breaks in 2062-06/);
  // The roof follows inflation: 1.03^8 times what a fixed 40,000 costs by the end.
  expect(table[4]![2]).toBe('$5,031,571.21');
  expect(table[4]!.slice(4).every((cell) => cell.startsWith('Holds'))).toBe(true);
  // Prices rise 8 % a year for three years from 2030-01.
  expect(table[6]![2]).toBe('$4,015,824.62');
  expect(table[6]!.slice(4).every((cell) => cell.startsWith('Holds'))).toBe(true);
  const note = 'In today’s dollars, a shock with an inflation change is read at its own prices';
  await expect(shocks).not.toContainText(note);

  const pick = shocks.getByRole('combobox', { name: 'Difference with' });
  await pick.selectOption({ label: 'New roof' });
  await expect(shocks.locator('.difference__reading')).toContainText('worse off with New roof than without it');
  await expect(shocks.locator('.chart__svg')).toBeVisible();

  const readings = page.getByRole('group', { name: 'Show amounts' });
  await readings.locator('label', { hasText: 'Today’s dollars' }).click();
  const today = await rows(shocks);
  expect(today[1]![2]).not.toBe(table[1]![2]);
  expect(today[1]![4]).toMatch(/^Breaks in 2030-06 Tightest 2030-12, /);
  await expect(shocks.locator('.results__section-heading')).toContainText(note);
  // At its own prices, the surge's ending cash in today's dollars.
  expect(today[6]![2]).not.toBe(table[6]![2]);

  const written = await downloadConfig(page);
  const source = parse(readFileSync(SHOCKS_EXAMPLE, 'utf8')) as Record<string, unknown>;
  expect(written['shocks']).toEqual(source['shocks']);
  const keys = Object.keys(written);
  expect(keys.indexOf('shocks')).toBe(keys.indexOf('guardrails') + 1);
  expect(found).toEqual([]);
});

test('a shock with an effect of each kind, built in the editor, is refused until complete, then reported', async ({ page }) => {
  const found = problems(page);
  await openApp(page);
  const section = page.locator('#section-shocks');
  await expect(section).toContainText('No shocks yet.');
  await section.getByRole('button', { name: 'Add shock' }).click();
  const name = section.getByRole('textbox', { name: 'Name', exact: true });
  await expect(name).toBeFocused();
  await name.fill('Hard times');

  // The first effect, an events change: pay stops.
  await section.getByRole('checkbox', { name: 'Take-home pay' }).check();
  await section.getByRole('textbox', { name: 'Change', exact: true }).fill('-100');

  await page.getByRole('button', { name: 'Run Forecast' }).first().click();
  await expect(page.locator('.workbar__error')).toContainText('needs fixing');
  await expect(section.locator('[data-path="shocks.0.effects.0.months"]')).toContainText('The number of months is required.');
  await section.getByRole('textbox', { name: 'Months', exact: true }).fill('6');

  const kinds = [
    { label: 'Cost', fill: [['Amount', '-2000']] },
    { label: 'Market fall', fill: [['Drop', '35']] },
    { label: 'Returns change', fill: [['Return rate', '0'], ['Months', '12']] },
    { label: 'Inflation change', fill: [['Inflation rate', '8'], ['Months', '12']] },
  ];
  for (const [j, kind] of kinds.entries()) {
    await section.getByRole('button', { name: 'Add effect' }).click();
    const effect = section.locator('.shock-effect').nth(j + 1);
    await effect.getByRole('combobox', { name: 'Kind' }).selectOption({ label: kind.label });
    for (const [label, value] of kind.fill) {
      await effect.getByRole('textbox', { name: label, exact: true }).fill(value!);
    }
  }
  await expect(section.locator('.editor-card__summary')).toHaveText('Events change, cost, market fall, returns change, inflation change');

  await runForecast(page);
  const table = await rows(page.locator('#panel-results .shocks').first());
  expect(table.map((row) => row[0])).toEqual(['As it is', 'Hard times']);
  expect(table[1]![2]).not.toBe(table[0]![2]);
  expect(found).toEqual([]);
});
