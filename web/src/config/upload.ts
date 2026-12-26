/**
 * "Upload Config" decision logic (spec/06): the file is read locally and never
 * uploaded anywhere. A version 2 config loads straight into the editor; a plan
 * in the older finance-forecast format is refused, since nothing converts it.
 *
 * This module is pure — parsing YAML is not finance math, and the decision is
 * unit-tested without a browser or an engine.
 */

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { Problem } from '../engine/types';
import { isFinanceForecastDocument } from './serialize';

export type UploadPlan =
  | { action: 'load'; document: unknown }
  | { action: 'error'; message: string };

export function planUpload(text: string): UploadPlan {
  if (text.trim() === '') {
    return { action: 'error', message: 'That file is empty.' };
  }

  let document: unknown;
  try {
    // The engine reads merge keys (<<), so a file may use them.
    document = parseYaml(text, { merge: true });
  } catch (error) {
    return {
      action: 'error',
      message: `That file is not valid YAML: ${(error as Error).message}`,
    };
  }

  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    return { action: 'error', message: 'That file does not contain a moneypath config.' };
  }

  const record = document as Record<string, unknown>;

  if (isFinanceForecastDocument(record)) {
    const message =
      typeof record['version'] === 'undefined'
        ? 'This file has no `version` field, so it is not a moneypath plan. Plans in the older finance-forecast format are no longer converted.'
        : 'This file uses `common.deathDate`, which belongs to the older finance-forecast format. Plans in that format are no longer converted.';
    return { action: 'error', message };
  }

  if (record['version'] !== 2) {
    return {
      action: 'error',
      message: `Unsupported config version: ${JSON.stringify(record['version'])}. moneypath reads version 2.`,
    };
  }

  return { action: 'load', document: record };
}

/** The value at a problem's path, or undefined. A key may itself have dots in it. */
function valueAt(node: unknown, path: string[]): unknown {
  if (path.length === 0) return node;
  if (typeof node !== 'object' || node === null) return undefined;
  const entries = node as Record<string, unknown>;
  for (let length = 1; length <= path.length; length += 1) {
    const key = path.slice(0, length).join('.');
    if (!Object.hasOwn(entries, key)) continue;
    const value = valueAt(entries[key], path.slice(length));
    if (value !== undefined) return value;
  }
  return undefined;
}

/** Whether the file gives nothing there, so that the editor has nothing to lose. */
function isAbsent(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/** Whether the editor holds what the file says, though perhaps not as the same kind of value. */
function reads(written: unknown, kept: unknown): boolean {
  if (typeof written === 'object' || typeof kept === 'object' || kept === undefined) return false;
  if (typeof kept === 'number') return Number(String(written).replaceAll('_', '')) === kept;
  if (typeof kept === 'boolean') return /^(true|yes|on|false|no|off)$/i.test(String(written));
  return String(written).trim().toLowerCase() === String(kept).toLowerCase();
}

/**
 * What the engine says about a file that loading it into the editor would
 * make disappear, together with the value it is about: `found` is what is
 * wrong with the file as written, `again` with the plan as the editor holds
 * it, and `kept` is that plan's document. Everything else stays on screen,
 * with its problem under its field.
 */
export function leftOut(found: Problem[], document: unknown, again: Problem[], kept: unknown): Problem[] {
  const stays = new Set(again.map((problem) => `${problem.path} ${problem.message}`));
  return found.filter((problem) => {
    if (stays.has(`${problem.path} ${problem.message}`)) return false;
    if (problem.path === '') return problem.level === 'error';
    const path = problem.path.split('.');
    const written = valueAt(document, path);
    // A list of no scenarios loads as a plan with a blank one.
    if (problem.path === 'scenarios' && Array.isArray(written) && written.length === 0) return false;
    // A setting the file does not give is not one the editor lost.
    return !isAbsent(written) && !reads(written, valueAt(kept, path));
  });
}

/** A copy in which nothing is shared: an anchor's mapping is one object everywhere it is used. */
function copyOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyOf);
  if (typeof value !== 'object' || value === null || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copyOf(entry)]));
}

/** Puts `value` at a path that is in the document, or takes the setting there away. */
function replaceAt(document: unknown, path: string[], value: unknown): void {
  const parent = valueAt(document, path.slice(0, -1)) as Record<string, unknown>;
  const key = path[path.length - 1]!;
  if (value === undefined && !Array.isArray(parent)) delete parent[key];
  else parent[key] = value ?? null;
}

/**
 * Everything loading a file into the editor would lose. The engine stops at a
 * value of the wrong kind before it checks the rest, and the editor reads some
 * of those well enough ("1000" in quotes), so each is put in the file as the
 * editor reads it and the file is checked again, until nothing hides the rest.
 */
export function lostOnLoad(
  text: string,
  document: unknown,
  kept: unknown,
  validate: (yaml: string) => Problem[],
): Problem[] {
  const again = validate(JSON.stringify(kept));
  const stays = new Set(again.map((problem) => `${problem.path} ${problem.message}`));
  const read = copyOf(document);
  const replaced = new Set<string>();
  for (let found = validate(text); ; found = validate(stringifyYaml(read, { aliasDuplicateObjects: false }))) {
    const lost = leftOut(found, read, again, kept);
    if (lost.some((problem) => problem.level === 'error')) return lost;
    const hiding = found.filter(
      ({ level, path, message }) =>
        level === 'error' && !stays.has(`${path} ${message}`) && !replaced.has(path) &&
        valueAt(read, path.split('.')) !== undefined,
    );
    if (hiding.length === 0) return lost;
    for (const { path } of hiding) {
      replaced.add(path);
      replaceAt(read, path.split('.'), valueAt(kept, path.split('.')));
    }
  }
}

/**
 * A problem with a file that was not loaded. No field is on screen to show
 * which setting it is about, so it is named by its key in the file.
 */
export function inFile(problem: Problem): string {
  const path = problem.path.split('.');
  const entry = path.map((step) => /^\d+$/.test(step)).lastIndexOf(true);
  const key = path.slice(entry < 0 && path.length > 1 ? 1 : entry + 1).join('.');
  const place = [problem.where, key].filter((part) => part !== '').join(', ');
  return place === '' ? problem.message : `${place}: ${problem.message}`;
}
