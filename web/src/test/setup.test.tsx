import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

const host = document.createElement('div');
const cleaned: string[] = [];

function Listening({ name }: { name: string }) {
  useEffect(() => () => void cleaned.push(name), [name]);
  return null;
}

// How every component test here ends, and outside `act`.
afterEach(() => render(null, host));

describe('the shared test setup', () => {
  it('leaves an effect behind for the next test to look at', () => {
    act(() => render(<Listening name="first" />, host));
    expect(cleaned).toEqual([]);
  });

  // Preact holds the cleanup back for a frame. After a file's last test, that
  // is long enough for the page, and `window` with it, to be gone.
  it('has run the effect cleanups of a test by the time it is over', () => {
    expect(cleaned).toEqual(['first']);
  });
});
