import { describe, it, expect, afterEach } from 'vitest';
import {
  themeMenuRows, themeIdFromRow, themeRowId, applyThemeRow, themeIds,
} from '../menus/themePicker';
import { activeTheme, setActiveTheme, THEMES, DEFAULT_THEME_ID } from '../theme/themes';

afterEach(() => setActiveTheme(DEFAULT_THEME_ID));

describe('theme rows', () => {
  it('gives one row per theme', () => {
    const rows = themeMenuRows();
    expect(rows.length).toBe(THEMES.length);
    expect(rows.every((r) => r.kind === 'choice')).toBe(true);
  });

  it('marks the active theme', () => {
    const rows = themeMenuRows('forge');
    const on = rows.filter((r) => r.on);
    expect(on.length).toBe(1);
    expect(themeIdFromRow(on[0])).toBe('forge');
  });

  it('round-trips the row id', () => {
    expect(themeRowId('nest')).toBe('theme:nest');
    expect(themeIdFromRow({ id: 'theme:nest', label: 'N', kind: 'choice' })).toBe('nest');
    expect(themeIdFromRow({ id: 'other', label: 'X', kind: 'action' })).toBeNull();
  });
});

describe('applyThemeRow', () => {
  it('switches the active theme and reports the change', () => {
    const row = themeMenuRows().find((r) => themeIdFromRow(r) === 'boghollow')!;
    expect(applyThemeRow(row)).toBe(true);
    expect(activeTheme().id).toBe('boghollow');
  });

  it('is a no-op for the already-active theme', () => {
    expect(applyThemeRow({ id: themeRowId(DEFAULT_THEME_ID), label: 'x', kind: 'choice' })).toBe(false);
  });

  it('ignores non-theme rows', () => {
    expect(applyThemeRow({ id: 'settings', label: 'S', kind: 'action' })).toBe(false);
  });

  it('exposes the ids in picker order', () => {
    expect(themeIds()).toEqual(THEMES.map((t) => t.id));
  });
});
