import { describe, it, expect } from 'vitest';
import { intToCss, shade, mix, luminance } from '../styles/color';

describe('intToCss', () => {
  it('renders six digits, lower-case', () => {
    expect(intToCss(0x7ec850)).toBe('#7ec850');
    expect(intToCss(0x000000)).toBe('#000000');
    expect(intToCss(0xffffff)).toBe('#ffffff');
    expect(intToCss(0x0a0a0f)).toBe('#0a0a0f');
  });
});

describe('shade', () => {
  it('darkens by a factor and clamps', () => {
    expect(shade(0xffffff, 0.5)).toBe(0x808080); // round, not floor
    expect(shade(0xffffff, 2)).toBe(0xffffff);
    expect(shade(0xffffff, -1)).toBe(0x000000);
  });
});

describe('mix', () => {
  it('blends two colours', () => {
    expect(mix(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(mix(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(mix(0x000000, 0xffffff, 0.5)).toBe(0x808080); // round, not floor
  });
});

describe('luminance', () => {
  it('is 0 for black and 1 for white', () => {
    expect(luminance(0x000000)).toBe(0);
    expect(luminance(0xffffff)).toBeCloseTo(1, 5);
    expect(luminance(0x808080)).toBeGreaterThan(0.4);
    expect(luminance(0x808080)).toBeLessThan(0.6);
  });
});
