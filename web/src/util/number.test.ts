import { describe, expect, it } from 'vitest';
import { sanitizeNumberInput } from './number';

describe('sanitizeNumberInput', () => {
  it('strips currency symbols, commas and spaces from pasted values', () => {
    expect(sanitizeNumberInput('$1,234.56')).toBe('1234.56');
    expect(sanitizeNumberInput('1 000 000')).toBe('1000000');
    expect(sanitizeNumberInput('€2500.75')).toBe('2500.75');
  });

  it('keeps a leading minus so spending amounts survive', () => {
    expect(sanitizeNumberInput('-$500.00')).toBe('-500.00');
    expect(sanitizeNumberInput('- 1,250')).toBe('-1250');
  });

  it('passes plain numbers and partial drafts through unchanged', () => {
    expect(sanitizeNumberInput('123.45')).toBe('123.45');
    expect(sanitizeNumberInput('-')).toBe('-');
    expect(sanitizeNumberInput('1.')).toBe('1.');
    expect(sanitizeNumberInput('')).toBe('');
  });
});

describe('a negative amount pasted from elsewhere', () => {
  it('stays negative when its minus is not the keyboard’s', () => {
    // U+2212, the minus of typeset pages, and the en dash some documents use.
    expect(sanitizeNumberInput('\u2212$1,250.50')).toBe('-1250.50');
    expect(sanitizeNumberInput('\u2013500')).toBe('-500');
  });

  it('stays negative in the parentheses of a spreadsheet', () => {
    expect(sanitizeNumberInput('(1,234.56)')).toBe('-1234.56');
    expect(sanitizeNumberInput(' ($500) ')).toBe('-500');
    expect(sanitizeNumberInput('$(500)')).toBe('-500');
  });

  it('is not guessed from half a pair', () => {
    expect(sanitizeNumberInput('(500')).toBe('(500');
    expect(sanitizeNumberInput('()')).toBe('()');
  });
});

describe('text that is not only a number', () => {
  it('stays as typed, so its error shows and no other number takes its place', () => {
    // Dropping the letters would make these 13, 5 and 1.23456.
    expect(sanitizeNumberInput('1e3')).toBe('1e3');
    expect(sanitizeNumberInput('5k')).toBe('5k');
    expect(sanitizeNumberInput('1.234,56')).toBe('1.234,56');
    // A decimal comma, a mark inside the number, two numbers.
    for (const text of ['1,25', '(€12,50)', '12,3456', '1%2', '1$2', '1 25', "1'5", '1,234.5,678']) {
      expect(sanitizeNumberInput(text)).toBe(text);
    }
  });

  it('is not joined into a number many times its size', () => {
    // No thousands start with a zero, so this comma is a decimal one.
    expect(sanitizeNumberInput('0,125')).toBe('0,125');
    expect(sanitizeNumberInput('(0,250)')).toBe('(0,250)');
    // One number groups with one mark: after a space or an apostrophe, a comma is the decimal one.
    expect(sanitizeNumberInput('1 000,500')).toBe('1 000,500');
    expect(sanitizeNumberInput("1'234,567")).toBe("1'234,567");
    // Two cells of a spreadsheet.
    expect(sanitizeNumberInput('5\t100')).toBe('5\t100');
  });

  it('loses only the marks around a number', () => {
    expect(sanitizeNumberInput("1'000")).toBe('1000');
    expect(sanitizeNumberInput('$12,345,678.9')).toBe('12345678.9');
    expect(sanitizeNumberInput('1,00,000')).toBe('100000');
    expect(sanitizeNumberInput('1 234,00 €')).toBe('1 234,00 €');
    expect(sanitizeNumberInput('1 234 €')).toBe('1234');
    // Typed on after the first thousands were already joined.
    expect(sanitizeNumberInput('1234,567')).toBe('1234567');
    expect(sanitizeNumberInput('6.5 %')).toBe('6.5');
    expect(sanitizeNumberInput('1\u00a0000\u202f000')).toBe('1000000');
  });
});
