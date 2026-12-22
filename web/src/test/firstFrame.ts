/**
 * For checking what happens between a render and the next frame, which `act`
 * hides: in a browser, `useEffect` waits for that frame and a pick may not.
 */

/** Waits until effects that wait for a frame have run. */
export const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 150));

/** Changes a control at once, outside `act`, as a quick hand or a browser test does. */
export function pickNow(el: HTMLSelectElement | HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}
