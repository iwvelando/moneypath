import type { MonthSpan } from '../engine/types';

function span({ from, to }: MonthSpan): string {
  return from === to ? from : `${from} to ${to}`;
}

/** Stretches of months in words: "a", "a and b", "a, b and c". */
export function spans(list: MonthSpan[]): string {
  const parts = list.map(span);
  if (parts.length < 2) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
