import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadEngine } from '../engine';
import { inFile, leftOut, lostOnLoad, planUpload } from './upload';
import { fromConfigDocument, toConfigDocument } from './serialize';
import type { Problem } from '../engine/types';

const V2 = `version: 2
simulation:
  endDate: 2090-01
  startingCash: 100
scenarios:
  - name: current path
`;

const V1 = `startDate: 2025-06
common:
  startingValue: 30000
  deathDate: 2090-01
scenarios:
  - name: current path
    active: true
`;

describe('upload plan', () => {
  it('loads a v2 config directly', () => {
    const plan = planUpload(V2);
    expect(plan.action).toBe('load');
    if (plan.action === 'load') {
      expect((plan.document as Record<string, unknown>)['version']).toBe(2);
    }
  });

  it('refuses a version-less config as one that is no longer converted', () => {
    const plan = planUpload(V1);
    expect(plan.action).toBe('error');
    if (plan.action === 'error') {
      expect(plan.message).toBe(
        'This file has no `version` field, so it is not a moneypath plan. Plans in the older finance-forecast format are no longer converted.',
      );
    }
  });

  it('refuses a config carrying common.deathDate even when versioned', () => {
    const plan = planUpload('version: 2\ncommon:\n  deathDate: 2090-01\n');
    expect(plan.action).toBe('error');
    if (plan.action === 'error') {
      expect(plan.message).toBe(
        'This file uses `common.deathDate`, which belongs to the older finance-forecast format. Plans in that format are no longer converted.',
      );
    }
  });

  it('rejects an unparseable file', () => {
    const plan = planUpload('version: 2\n  bad: [unclosed\n');
    expect(plan.action).toBe('error');
  });

  it('rejects an empty file', () => {
    expect(planUpload('   \n').action).toBe('error');
  });

  it('rejects a YAML document that is not a mapping', () => {
    expect(planUpload('- a\n- b\n').action).toBe('error');
    expect(planUpload('just a string\n').action).toBe('error');
  });

  it('rejects an unsupported future version', () => {
    const plan = planUpload('version: 3\nscenarios: []\n');
    expect(plan.action).toBe('error');
    if (plan.action === 'error') expect(plan.message).toMatch(/version 2/);
  });
});

describe('what the editor leaves out of a file', () => {
  /** The problems among `found` whose value does not reach the editor. */
  function dropped(yaml: string, found: [Problem['level'], string][], again: string[] = []): string[] {
    const plan = planUpload(`version: 2\n${yaml}`);
    if (plan.action !== 'load') throw new Error(plan.message);
    const problem = ([level, path]: [Problem['level'], string]): Problem => ({ level, path, where: '', message: 'm' });
    const kept = toConfigDocument(fromConfigDocument(plan.document));
    return leftOut(found.map(problem), plan.document, again.map((path) => problem(['error', path])), kept).map((p) => p.path);
  }

  it('is a value of the wrong kind, wherever it is', () => {
    const yaml = `
simulation: {endDate: [2030-01]}
common:
  events: {name: Rent, amount: -5}
  loans: [{name: Car, downPayment: ten thousand, sellProperty: perhaps}]
scenarios: [{name: a}, only a name]
`;
    const paths = [
      'simulation.endDate', 'common.events', 'common.loans.0.downPayment', 'common.loans.0.sellProperty', 'scenarios.1',
    ];
    expect(dropped(yaml, paths.map((path) => ['error', path]))).toEqual(paths);
  });

  it('is a word the editor would replace with another', () => {
    const yaml = 'scenarios: [{name: a, events: [{amount: 1, optimize: {field: colour, min: 0, max: 5}}]}]';
    expect(dropped(yaml, [['error', 'scenarios.0.events.0.optimize.field']])).toEqual(['scenarios.0.events.0.optimize.field']);
  });

  it('is a setting nobody knows, even one with a dot in its name', () => {
    const yaml = 'scenarios: [{name: a, "color.dark": green}]';
    expect(dropped(yaml, [['warning', 'scenarios.0.color.dark']])).toEqual(['scenarios.0.color.dark']);
  });

  it('is not a value the editor reads as the same one', () => {
    const yaml = 'simulation: {startingCash: "5000"}\nscenarios: [{name: a, active: "no"}]';
    expect(dropped(yaml, [['error', 'simulation.startingCash'], ['error', 'scenarios.0.active']])).toEqual([]);
  });

  it('is not a value the plan holds with its problem, or one the file never gave', () => {
    const yaml = 'scenarios: [{name: a, events: [{amount: 1, frequency: 0}]}]';
    const frequency = 'scenarios.0.events.0.frequency';
    expect(dropped(yaml, [['error', frequency], ['error', 'simulation.endDate'], ['warning', 'simulation.startingCash']], [frequency])).toEqual([]);
  });

  it('is the whole file when the engine cannot read it', () => {
    expect(dropped('scenarios: [{name: a}]', [['error', '']])).toEqual(['']);
  });

  it('is nothing that a merge key brings', () => {
    const plan = planUpload('version: 2\nx: &rent {amount: -900, frequency: 2}\nscenarios: [{name: a, events: [{<<: *rent, name: Rent, frequency: 3}]}]');
    if (plan.action !== 'load') throw new Error(plan.message);
    expect(fromConfigDocument(plan.document).scenarios[0]!.events[0]).toMatchObject({ name: 'Rent', amount: -900, frequency: 3 });
  });
});

describe('a problem said away from its field', () => {
  const say = (path: string, where: string) => inFile({ level: 'error', path, where, message: 'This must be a number.' });

  it('names the setting as the file does', () => {
    expect(say('common.loans.0.downPayment', 'Baseline, loan “Car”')).toBe('Baseline, loan “Car”, downPayment: This must be a number.');
    expect(say('simulation.startingCash', 'Simulation')).toBe('Simulation, startingCash: This must be a number.');
    expect(say('scenarios.0.events.1.optimize.min', 'Scenario “a”, event 2')).toBe('Scenario “a”, event 2, optimize.min: This must be a number.');
  });

  it('names only the place when the entry itself is at fault', () => {
    expect(say('scenarios.1', 'Scenario 2')).toBe('Scenario 2: This must be a number.');
    expect(say('', '')).toBe('This must be a number.');
  });
});

describe('a file checked through the engine', () => {
  const head = 'version: 2\nsimulation: {startDate: 2027-01, endDate: 2027-03, startingCash: "1000"}\n';
  const fund = (rest: string) => `scenarios: [{name: Plan, investments: [{name: Fund, startingValue: 5000, ${rest}}]}]\n`;

  async function lost(text: string): Promise<string[]> {
    const status = await loadEngine();
    if (status.state !== 'ready') throw new Error('no engine');
    const plan = planUpload(text);
    if (plan.action !== 'load') throw new Error(plan.message);
    const kept = toConfigDocument(fromConfigDocument(plan.document));
    return lostOnLoad(text, plan.document, kept, (yaml) => status.engine.validate(yaml, { now: '2027-01' })).map((p) => p.path);
  }

  // The engine stops at a value of the wrong kind, here the quoted "1000" the
  // editor reads well enough. What it would have said next still counts.
  it('loses nothing behind a quoted number', async () => {
    expect(await lost(head + fund('withdrawals: [{amount: 50}]'))).toEqual([]);
    expect(await lost(head + fund('withdrawals: [{amount: 50, percentage: 1}]'))).toEqual([
      'scenarios.0.investments.0.withdrawals.0.amount',
    ]);
    expect(await lost(`${head}scenarios: [{name: a, events: [{amount: 1, optimize: {field: colour, min: 0, max: 5}}]}]\n`)).toEqual([
      'scenarios.0.events.0.optimize.field',
    ]);
    expect(await lost(`${head}scenarios: [{name: a, colour: green}]\n`)).toEqual(['scenarios.0.colour']);
    expect(await lost(`${head}scenarios: [{name: a, events: [{amount: .nan}]}]\n`)).toEqual(['scenarios.0.events.0.amount']);
  });

  it('loses nothing behind a blank where a number belongs', async () => {
    const blank = head.replace('"1000"', '""');
    expect(await lost(blank + fund('withdrawals: [{amount: 50, percentage: 1}]'))).toEqual([
      'scenarios.0.investments.0.withdrawals.0.amount',
    ]);
  });

  it('refuses an empty value of the wrong shape, and takes one of the right shape', async () => {
    expect(await lost(`${head}scenarios: [{name: Plan, events: {}}]\n`)).toEqual(['scenarios.0.events']);
    expect(await lost(`${head}scenarios: [{name: Plan, events: []}]\ncommon: {}\n`)).toEqual([]);
  });

  it('judges each use of a shared entry by itself', async () => {
    // One mapping, an event here and a withdrawal there: only the withdrawal cannot hold both.
    const shared = `common: {events: [&both {amount: 50, frequency: "2"}]}\n`;
    expect(await lost(head + shared + fund('withdrawals: [{<<: *both, percentage: 1}, *both]'))).toEqual([
      'scenarios.0.investments.0.withdrawals.0.amount',
    ]);
  });

  it('reads a number with underscores as the engine does', () => {
    const plan = planUpload('version: 2\nsimulation: {startingCash: 1_000, inflationRate: 2.5}\nscenarios: [{name: a, events: [{amount: -12_500.50}]}]');
    if (plan.action !== 'load') throw new Error(plan.message);
    const model = fromConfigDocument(plan.document);
    expect(model.simulation.startingCash).toBe(1000);
    expect(model.scenarios[0]!.events[0]!.amount).toBe(-12500.5);
  });

  it('takes picks brought by a merge key', async () => {
    const choices = 'choices: [{name: Home, options: [{name: Stay}, {name: Move}]}]\n';
    expect(await lost(`${head}${choices}scenarios: [{name: a, select: &pick {Home: Move}}, {name: b, select: {<<: *pick}}]\n`)).toEqual([]);
  });
});

describe('the plans of the fixtures and the examples', () => {
  const root = new URL('../../../', `file://${__dirname}/`);
  const files = [
    ...readdirSync(new URL('testdata/conformance', root)).map((name) => `testdata/conformance/${name}/config.yaml`),
    ...readdirSync(new URL('examples', root)).filter((name) => name.endsWith('.yaml')).map((name) => `examples/${name}`),
  ];

  it('load whole: nothing in a sound plan is refused or left out', async () => {
    const status = await loadEngine();
    if (status.state !== 'ready') throw new Error('no engine');
    expect(files.length).toBeGreaterThan(50);
    for (const file of files) {
      const text = readFileSync(new URL(file, root), 'utf8');
      const plan = planUpload(text);
      if (plan.action !== 'load') throw new Error(`${file}: ${plan.message}`);
      const kept = toConfigDocument(fromConfigDocument(plan.document));
      const check = (yaml: string) => status.engine.validate(yaml, { now: '2025-01' });
      expect(leftOut(check(text), plan.document, check(JSON.stringify(kept)), kept), file).toEqual([]);
    }
  });

  it('refuse an amount beside a percentage, which a withdrawal holds only one of', async () => {
    const status = await loadEngine();
    if (status.state !== 'ready') throw new Error('no engine');
    const text = `version: 2
simulation: {startDate: 2025-01, endDate: 2030-01, startingCash: 0}
scenarios: [{name: a, investments: [{name: Fund, withdrawals: [{amount: 5, percentage: 4}]}]}]
`;
    const plan = planUpload(text);
    if (plan.action !== 'load') throw new Error(plan.message);
    const kept = toConfigDocument(fromConfigDocument(plan.document));
    const check = (yaml: string) => status.engine.validate(yaml, { now: '2025-01' });
    expect(leftOut(check(text), plan.document, check(JSON.stringify(kept)), kept).map((p) => p.path)).toEqual([
      'scenarios.0.investments.0.withdrawals.0.amount',
    ]);
  });
});
