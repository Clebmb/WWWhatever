import { describe, expect, it } from 'vitest';
import { WindowManager } from '../windows/WindowManager';
import type { Window } from '../windows/Window';

/**
 * A stand-in for a Window: the manager only ever touches `onClose`, `destroy`,
 * `setDepth`, `contains` and `depth` on one, so the contract can be tested
 * without a canvas. That contract is worth testing on its own because it is
 * what stops a closed window from leaving the object that owned it in the dark.
 */
function makeWindow(name: string) {
  const win = {
    name,
    onClose: null as (() => void) | null,
    destroyed: false,
    depth: 0,
    destroys: 0,
    setDepth(depth: number): void { win.depth = depth; },
    contains: (): boolean => true,
    // Idempotent, like the real Window: several parts of the app may ask.
    destroy(): void {
      if (win.destroyed) return;
      win.destroyed = true;
      win.destroys += 1;
    },
  };
  return win;
}

const asWindow = (win: ReturnType<typeof makeWindow>): Window => win as unknown as Window;

describe('WindowManager', () => {
  it('stacks windows in focus order', () => {
    const wm = new WindowManager();
    const a = makeWindow('a');
    const b = makeWindow('b');
    wm.open(asWindow(a));
    wm.open(asWindow(b));
    expect(wm.all).toHaveLength(2);
    expect(b.depth).toBeGreaterThan(a.depth);

    wm.focus(asWindow(a));
    expect(a.depth).toBeGreaterThan(b.depth);
  });

  it("keeps the caller's close handler instead of overwriting it", () => {
    const wm = new WindowManager();
    const win = makeWindow('panel');
    let ownerTold = 0;
    win.onClose = () => { ownerTold += 1; };
    wm.open(asWindow(win));

    // The close button is the manager's to act on...
    win.onClose?.();
    // ...and the object that opened the window still hears about it, and the
    // manager is no longer holding a window that is gone.
    expect(ownerTold).toBe(1);
    expect(wm.all).toHaveLength(0);
    expect(win.destroyed).toBe(false);
  });

  it('destroys a window nobody claimed, as it always did', () => {
    const wm = new WindowManager();
    const win = makeWindow('bare');
    wm.open(asWindow(win));
    win.onClose?.();
    expect(win.destroys).toBe(1);
    expect(wm.all).toHaveLength(0);
  });

  it('never leaves a destroyed window in the list', () => {
    const wm = new WindowManager();
    const a = makeWindow('a');
    const b = makeWindow('b');
    wm.open(asWindow(a));
    wm.open(asWindow(b));

    wm.close(asWindow(a));
    expect(a.destroys).toBe(1);
    expect(wm.all).toEqual([asWindow(b)]);

    // Closing something already gone is a no-op, not a second destroy.
    wm.close(asWindow(a));
    expect(a.destroys).toBe(1);

    wm.closeAll();
    expect(wm.all).toHaveLength(0);
    expect(b.destroys).toBe(1);
  });
});
