import { describe, it, expect } from 'vitest';
import {
  selectable, clampCursor, moveCursor, firstCursor, lastCursor,
  buildView, withCursor, choiceRows, isSelectable, type MenuRow,
} from '../menus/model';

const rows: MenuRow[] = [
  { id: 'h1', label: 'SECTION', kind: 'header' },
  { id: 'a', label: 'A', kind: 'choice', on: true },
  { id: 'b', label: 'B', kind: 'choice' },
  { id: 'c', label: 'C', kind: 'action', disabled: true },
  { id: 'd', label: 'D', kind: 'nav' },
  { id: 'h2', label: 'SECTION', kind: 'header' },
];

describe('selectable', () => {
  it('skips headers and disabled rows', () => {
    expect(selectable(rows)).toEqual([1, 2, 4]);
  });

  it('treats a header and a disabled row as unselectable', () => {
    expect(isSelectable(rows[0])).toBe(false);
    expect(isSelectable(rows[3])).toBe(false);
    expect(isSelectable(rows[1])).toBe(true);
  });
});

describe('cursor', () => {
  it('clamps to the nearest selectable row', () => {
    expect(clampCursor(rows, -5)).toBe(1);
    expect(clampCursor(rows, 0)).toBe(1);   // header nudges forward
    expect(clampCursor(rows, 3)).toBe(4);   // disabled nudges forward
    expect(clampCursor(rows, 99)).toBe(4);
  });

  it('returns -1 when nothing is selectable', () => {
    const onlyHeaders: MenuRow[] = [{ id: 'h', label: 'X', kind: 'header' }];
    expect(clampCursor(onlyHeaders, 0)).toBe(-1);
    expect(moveCursor(onlyHeaders, 0, 1)).toBe(-1);
  });

  it('moves between selectable rows and stops at the ends', () => {
    expect(moveCursor(rows, 1, 1)).toBe(2);
    expect(moveCursor(rows, 2, 1)).toBe(4);  // skips disabled row 3
    expect(moveCursor(rows, 1, -1)).toBe(1); // stops at the top
    expect(moveCursor(rows, 4, 1)).toBe(4);  // stops at the bottom
  });

  it('exposes first and last', () => {
    expect(firstCursor(rows)).toBe(1);
    expect(lastCursor(rows)).toBe(4);
  });
});

describe('views', () => {
  it('builds with a clamped cursor', () => {
    expect(buildView('T', rows, 0).cursor).toBe(1);
    expect(buildView('T', rows, 0).title).toBe('T');
  });

  it('copies with a new clamped cursor', () => {
    const view = buildView('T', rows, 1);
    expect(withCursor(view, 3).cursor).toBe(4);
    expect(view.cursor).toBe(1); // unchanged
  });
});

describe('choiceRows', () => {
  it('marks the active id and passes through values', () => {
    const out = choiceRows([
      { id: 'x', label: 'X' },
      { id: 'y', label: 'Y', value: 'ON' },
    ], 'y');
    expect(out.map((r) => r.kind)).toEqual(['choice', 'choice']);
    expect(out[0].on).toBe(false);
    expect(out[1].on).toBe(true);
    expect(out[1].value).toBe('ON');
  });
});
