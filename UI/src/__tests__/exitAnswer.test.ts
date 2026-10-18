import { describe, expect, it } from 'vitest';

import { exitKey } from '../host/exitAnswer';

/**
 * The way-out question's keys, as the property `exitAnswer.ts` exists to
 * guarantee: Enter and Space answer the HIGHLIGHTED option, and the only keys
 * that leave are the ones that say so.
 *
 * The bug this pins is worth spelling out, because it was in every editor in the
 * kit at once and it was the *safe* option that failed: the prompt opens with NO
 * focused, and Enter used to confirm regardless — so agreeing with the button
 * under the highlight left the app.
 */

describe('Enter and Space', () => {
  it('answers the highlighted option, not YES', () => {
    // The regression, in one line: NO is what the prompt opens on.
    expect(exitKey('Enter', 'no')).toEqual({ kind: 'answer', choice: 'no' });
    expect(exitKey(' ', 'no')).toEqual({ kind: 'answer', choice: 'no' });
  });

  it('answers YES when YES is highlighted', () => {
    expect(exitKey('Enter', 'yes')).toEqual({ kind: 'answer', choice: 'yes' });
    expect(exitKey(' ', 'yes')).toEqual({ kind: 'answer', choice: 'yes' });
  });
});

describe('the keys that say an answer out loud', () => {
  it('answers YES for Y, whatever is highlighted', () => {
    expect(exitKey('y', 'no')).toEqual({ kind: 'answer', choice: 'yes' });
    expect(exitKey('Y', 'no')).toEqual({ kind: 'answer', choice: 'yes' });
  });

  it('answers NO for N and for Escape, whatever is highlighted', () => {
    for (const focused of ['yes', 'no'] as const) {
      expect(exitKey('n', focused)).toEqual({ kind: 'answer', choice: 'no' });
      expect(exitKey('N', focused)).toEqual({ kind: 'answer', choice: 'no' });
      // Escape is the one already in the user's hand: in four of these apps it is
      // the key that opened the question in the first place.
      expect(exitKey('Escape', focused)).toEqual({ kind: 'answer', choice: 'no' });
    }
  });
});

describe('moving the highlight', () => {
  it('flips to the other option', () => {
    expect(exitKey('ArrowLeft', 'no')).toEqual({ kind: 'focus', choice: 'yes' });
    expect(exitKey('ArrowRight', 'yes')).toEqual({ kind: 'focus', choice: 'no' });
    // The kit walks a row of buttons with Tab and WASD elsewhere, so the question
    // should answer to them too.
    expect(exitKey('Tab', 'no')).toEqual({ kind: 'focus', choice: 'yes' });
    expect(exitKey('a', 'no')).toEqual({ kind: 'focus', choice: 'yes' });
    expect(exitKey('D', 'yes')).toEqual({ kind: 'focus', choice: 'no' });
  });

  it('never answers, however many times it is pressed', () => {
    // Flipping is not answering: a doubled arrow press must not leave the app.
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'tab', 'w', 's']) {
      expect(exitKey(key, 'no').kind).not.toBe('answer');
    }
  });
});

describe('everything else', () => {
  it('is not the question’s key, so the caller leaves it alone', () => {
    for (const key of ['F1', 'F5', 'q', '?', 'Shift', 'Control']) {
      expect(exitKey(key, 'no')).toEqual({ kind: 'ignore' });
    }
  });
});
