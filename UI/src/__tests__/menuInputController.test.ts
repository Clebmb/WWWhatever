/**
 * The input controller must not replay a press from before it was listening.
 *
 * This is the bug behind "pressing Esc to close a menu makes the EXIT prompt
 * appear", and it is a timing bug, so it is pinned here as the exact sequence
 * that produced it rather than as a line of code:
 *
 *   1. a menu opens, and the app detaches the controller so the menu can have
 *      the arrows;
 *   2. Escape arrives — the KEY still records it (Phaser keeps updating a key
 *      that is registered, whether or not anything is polling it), but nothing
 *      latches it, because we are not listening;
 *   3. the menu closes DURING that keydown, which re-attaches the controller;
 *   4. the next `update()` reads the un-consumed "just down" and emits a
 *      `cancel` that nobody asked for — so one Escape closed the menu and then
 *      answered the way-out question.
 *
 * Step 4 is what would be silently reintroduced by a refactor, so it is the
 * assertion: after an attach that happens under a key that is already down,
 * `update()` must be quiet.
 *
 * The `Key` objects are hand-made — the controller touches four fields on one —
 * and so is the two-line `JustDown` below. Phaser itself cannot be loaded here:
 * its bundle wants a `window`, and the whole suite runs Phaser-free on purpose
 * (see `vitest.config.ts`). The controller depends on exactly two things from
 * Phaser, so both are modelled rather than left untested — and `JustDown` is
 * modelled on Phaser's own, which reports a press once and clears the flag.
 * The `reset()` that carries the fix is modelled on Phaser's Key too: it clears
 * `_justDown`, which is why a press from before `attach()` cannot be replayed.
 */

import { describe, expect, it, vi } from 'vitest';

// Hoisted above the imports by Vitest, so the controller sees this instead of
// the real bundle. The codes are the DOM key codes Phaser's own table holds.
vi.mock('phaser', () => ({
  default: {
    Input: {
      Keyboard: {
        KeyCodes: { ENTER: 13, ESC: 27, SPACE: 32, TAB: 9, LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, A: 65, D: 68, S: 83, W: 87, F: 70 },
        JustDown: (key: { _justDown: boolean }): boolean => {
          if (key._justDown) {
            key._justDown = false;
            return true;
          }
          return false;
        },
      },
    },
  },
}));

import Phaser from 'phaser';
import { MenuInputController } from '../input/MenuInputController';

const K = Phaser.Input.Keyboard.KeyCodes;

/** A Key object with only what the controller and `JustDown` touch. */
function fakeKey(code: number) {
  return {
    code,
    isDown: false,
    _justDown: false,
    resets: 0,
    reset(this: { isDown: boolean; _justDown: boolean; resets: number }) {
      this.isDown = false;
      this._justDown = false;
      this.resets += 1;
      return this;
    },
    /** What Phaser's KeyboardPlugin does to a registered key on a keydown. */
    press(this: { isDown: boolean; _justDown: boolean }) {
      this.isDown = true;
      this._justDown = true;
    },
    release(this: { isDown: boolean; _justDown: boolean }) {
      this.isDown = false;
      this._justDown = false;
    },
  };
}

/** A scene with just the keyboard surface the controller uses. */
function fakeScene() {
  // Phaser's emitter takes a CONTEXT beside the listener and calls it that way,
  // so the fake keeps both: the controller's listener reads its own `enabled`
  // flag, which is undefined if the context is dropped.
  const listeners: Array<{ fn: (event: KeyboardEvent) => void; ctx: unknown }> = [];
  const keys = new Map<number, ReturnType<typeof fakeKey>>();
  const keyboard = {
    addKey(code: number) {
      let key = keys.get(code);
      if (!key) key = fakeKey(code), keys.set(code, key);
      return key;
    },
    on(_event: string, fn: (event: KeyboardEvent) => void, ctx?: unknown) { listeners.push({ fn, ctx }); },
    off(_event: string, fn: (event: KeyboardEvent) => void) {
      const at = listeners.findIndex((listener) => listener.fn === fn);
      if (at >= 0) listeners.splice(at, 1);
    },
    enableGlobalCapture() {},
    disableGlobalCapture() {},
  };
  const scene = { input: { keyboard, gamepad: undefined } };
  return {
    scene: scene as unknown as Phaser.Scene,
    keys,
    listeners,
    /** Phaser's own keydown dispatch: the Key first, then the emitter. */
    keydown(code: number) {
      const key = keys.get(code);
      if (!key) throw new Error(`key ${code} was never registered`);
      key.press();
      // As much of a KeyboardEvent as the listener touches: the key code it
      // matches on, and the `preventDefault` it calls to stop the page scrolling.
      const event = {
        keyCode: code,
        code: '',
        defaultPrevented: false,
        preventDefault(this: { defaultPrevented: boolean }) { this.defaultPrevented = true; },
      } as unknown as KeyboardEvent;
      for (const listener of [...listeners]) listener.fn.call(listener.ctx, event);
      return key;
    },
  };
}

const ESCAPE = K.ESC;

describe('MenuInputController press edges', () => {
  it('emits one cancel for one Escape and then goes quiet', () => {
    const host = fakeScene();
    const input = new MenuInputController(host.scene);
    input.attach();

    host.keydown(ESCAPE);
    expect(input.update(16)).toEqual({ action: 'cancel', source: 'keyboard' });
    expect(input.update(16)).toBeNull();
  });

  it('does not act on an Escape that arrived while it was detached', () => {
    const host = fakeScene();
    const input = new MenuInputController(host.scene);
    input.attach();

    // 1. A menu opens and takes the keyboard.
    input.detach();

    // 2. Escape lands: the Key sees it, the controller does not.
    const esc = host.keydown(ESCAPE);
    expect(esc._justDown).toBe(true);
    expect(input.update(16)).toBeNull();

    // 3. The menu closes on that same press and the app re-attaches.
    input.attach();

    // 4. The press belongs to the menu that just closed, not to us.
    expect(input.update(16)).toBeNull();

    // ...and a FRESH Escape is still ours, so the way out is not swallowed.
    host.keydown(ESCAPE);
    expect(input.update(16)).toEqual({ action: 'cancel', source: 'keyboard' });
  });

  it('keeps the presses it owns working after an attach', () => {
    const host = fakeScene();
    const input = new MenuInputController(host.scene);
    input.attach();
    input.detach();
    input.attach();

    host.keydown(K.ENTER);
    expect(input.update(16)).toEqual({ action: 'confirm', source: 'keyboard' });
    // The frame right after a press is quiet by design — `suppressAll` marks every
    // other channel seen, so one press cannot also read as a direction. A QUIET
    // frame clears that, and the next real press is heard as a press.
    expect(input.update(16)).toBeNull();

    host.keydown(K.UP);
    expect(input.update(16)).toEqual({ action: 'dir', dir: 'up', source: 'keyboard' });
  });
});
