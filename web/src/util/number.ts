/** The minus sign of typeset text, and the en dash some documents use for one. */
const OTHER_MINUSES = /[\u2212\u2013]/g;

/** What groups thousands. One number uses one of these throughout: in "1 000,500" the comma is a decimal one. */
const SEPARATORS = [',', String.raw`['\u2019]`, String.raw`[ \u00a0\u2009\u202f]`];

/**
 * Digits in groups, the last of three, as thousands are written: "1,234.56",
 * "1 000", "1'000", "1,00,000". They never start with a zero: "0,125" is less than one.
 */
const GROUPED = `(?:${SEPARATORS.map((mark) => String.raw`[1-9]\d*(?:${mark}\d{2,3})*${mark}\d{3}`).join('|')})(?:\\.\\d*)?`;

/** One amount, alone but for the marks around it: a sign or parentheses, a currency symbol, a percent sign. */
const AMOUNT = new RegExp(
  String.raw`^\s*(-?)\s*\p{Sc}?\s*(-?)\s*(\(?)\s*\p{Sc}?\s*(${GROUPED}|\d*\.?\d*)\s*\p{Sc}?\s*(\)?)\s*%?\s*$`,
  'u',
);

/**
 * Pasted money values often arrive with currency symbols, thousands
 * separators or spaces ("$1,234.56"). Those are taken away, so the paste lands
 * as an editable number, and a negative amount stays negative however it was
 * written, in parentheses too, as a spreadsheet writes it. Anything else stays
 * in the box as it came, with its error when it is not a number: "1,25" without
 * its comma would be a hundred times as much, and "5k" without its letter 5.
 */
export function sanitizeNumberInput(raw: string): string {
  const text = raw.replace(OTHER_MINUSES, '-');
  const match = AMOUNT.exec(text);
  if (!match) return text;
  const [, before, after, open, written, close] = match as unknown as string[];
  const digits = written!.replace(/[,'\u2019\s]/g, '');
  const parentheses = open !== '' || close !== '';
  // Half a pair, an empty pair or a second sign is not one amount.
  if (parentheses && (open === '' || close === '' || digits === '' || before || after)) return text;
  if (before && after) return text;
  return `${parentheses || before || after ? '-' : ''}${digits}`;
}
