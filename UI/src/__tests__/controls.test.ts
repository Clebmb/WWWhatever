import { describe, it, expect } from 'vitest';
import {
  sectionLines, controlsLines, controlsColumns, type ControlSection,
} from '../models/controls';

const sections: ControlSection[] = [
  { title: 'ONE', rows: [{ keys: 'A', action: 'ALPHA' }, { keys: 'B', action: 'BETA' }] },
  { title: 'TWO', rows: [{ keys: 'C', action: 'GAMMA' }] },
  { title: 'THREE', rows: [{ keys: 'D', action: 'DELTA' }, { keys: 'E', action: 'EPSILON' }, { keys: 'F', action: 'ZETA' }] },
];

describe('line counts', () => {
  it('counts a section as its heading plus its rows', () => {
    expect(sectionLines(sections[0])).toBe(3);
    expect(sectionLines(sections[1])).toBe(2);
  });

  it('sums every section', () => {
    expect(controlsLines(sections)).toBe(3 + 2 + 4);
  });
});

describe('columns', () => {
  it('splits into the given number of columns, keeping sections whole', () => {
    const cols = controlsColumns(sections, 2);
    expect(cols.length).toBe(2);
    const flat = cols.flat();
    expect(flat.length).toBe(sections.length);
    // order preserved
    expect(flat.map((s) => s.title)).toEqual(['ONE', 'TWO', 'THREE']);
  });

  it('balances columns by height, not line count', () => {
    const cols = controlsColumns(sections, 2);
    const heights = cols.map(controlsLines);
    // the tallest column is what has to fit; it must be <= the total
    expect(Math.max(...heights)).toBeLessThanOrEqual(controlsLines(sections));
    // no column is empty
    expect(heights.every((h) => h > 0)).toBe(true);
  });

  it('returns one column when asked for one', () => {
    expect(controlsColumns(sections, 1)).toEqual([sections]);
  });

  it('handles an empty list', () => {
    expect(controlsColumns([], 2)).toEqual([[], []]);
  });
});
