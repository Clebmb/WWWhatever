import { describe, it, expect } from 'vitest';
import {
  adjustOption, activateOption, formatOptionValue, formatPercent, litCells,
  optionValueLabels, type OptionRow,
} from '../models/settings';

const vol: OptionRow = { id: 'masterVolume', label: 'MASTER VOLUME', kind: 'volume' };
const flag: OptionRow = { id: 'scanlines', label: 'SCANLINES', kind: 'toggle' };

describe('formatting', () => {
  it('formats percent and cells', () => {
    expect(formatPercent(0.854)).toBe('85%');
    expect(formatPercent(2)).toBe('100%');
    expect(litCells(0.5, 10)).toBe(5);
    expect(litCells(-1, 10)).toBe(0);
  });

  it('formats a value by row kind', () => {
    expect(formatOptionValue(vol, 0.7)).toBe('70%');
    expect(formatOptionValue(flag, true)).toBe('ON');
    expect(formatOptionValue(flag, false)).toBe('OFF');
  });
});

describe('adjustOption', () => {
  it('steps volumes in notches and clamps at the ends', () => {
    expect(adjustOption(vol, 0.5, 'right')).toBeCloseTo(0.6);
    expect(adjustOption(vol, 0.5, 'left')).toBeCloseTo(0.4);
    expect(adjustOption(vol, 1, 'right')).toBe(1);
    expect(adjustOption(vol, 0, 'left')).toBe(0);
  });

  it('flips toggles whichever way you press', () => {
    expect(adjustOption(flag, false, 'right')).toBe(true);
    expect(adjustOption(flag, true, 'left')).toBe(false);
  });
});

describe('activateOption', () => {
  it('flips toggles', () => {
    expect(activateOption(flag, false)).toBe(true);
    expect(activateOption(flag, true)).toBe(false);
  });

  it('steps a volume up and wraps past the top to silence', () => {
    expect(activateOption(vol, 0.5)).toBeCloseTo(0.6);
    expect(activateOption(vol, 1)).toBe(0);
    expect(activateOption(vol, 0.95)).toBe(0);
  });
});

describe('optionValueLabels', () => {
  it('reads every row in order', () => {
    const values: Record<string, number | boolean> = { masterVolume: 0.3, scanlines: true };
    expect(optionValueLabels([vol, flag], (r) => values[r.id])).toEqual(['30%', 'ON']);
  });
});
