import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  THEMES, DEFAULT_THEME_ID, themeById, themeIndex, neighborThemeId,
  activeTheme, setActiveTheme, activeColors, activePalette, onThemeChanged,
} from '../theme/themes';
import { DEFAULT_COLORS } from '../theme/palette';

afterEach(() => setActiveTheme(DEFAULT_THEME_ID));

describe('theme registry', () => {
  it('ships the ten original looks, uniquely named', () => {
    expect(THEMES.length).toBe(10);
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
  });

  it('resolves by id and falls back to the shipped theme', () => {
    expect(themeById('parchment').id).toBe('parchment');
    expect(themeById('does-not-exist').id).toBe(DEFAULT_THEME_ID);
  });

  it('reports a stable index and wraps neighbours', () => {
    expect(themeIndex('reliquary')).toBe(0);
    expect(themeIndex('nope')).toBe(0);
    expect(neighborThemeId('reliquary', 'prev')).toBe(THEMES[THEMES.length - 1].id);
    expect(neighborThemeId('reliquary', 'next')).toBe(THEMES[1].id);
  });
});

describe('active theme', () => {
  it('defaults to the shipped look', () => {
    expect(activeTheme().id).toBe(DEFAULT_THEME_ID);
    expect(activeColors()).toBe(DEFAULT_COLORS);
  });

  it('switches the colours a painter would read', () => {
    setActiveTheme('parchment');
    expect(activeTheme().id).toBe('parchment');
    expect(activeColors().panelFill).toBe(0xd8cfae);
    expect(activePalette().ink).toBe(activeColors().ink);
  });

  it('notifies listeners and unsubscribes', () => {
    const seen: string[] = [];
    const off = onThemeChanged((t) => seen.push(t.id));
    setActiveTheme('forge');
    setActiveTheme('nest');
    off();
    setActiveTheme('ossuary');
    expect(seen).toEqual(['forge', 'nest']);
  });
});

describe('palette integrity', () => {
  it('every theme carries every key the painters need', () => {
    const keys = Object.keys(DEFAULT_COLORS);
    for (const theme of THEMES) {
      for (const k of keys) {
        expect(theme.colors, `${theme.id} missing ${k}`).toHaveProperty(k);
      }
    }
  });

  it('every theme has a non-empty name and note', () => {
    for (const theme of THEMES) {
      expect(theme.name.length).toBeGreaterThan(0);
      expect(theme.note.length).toBeGreaterThan(0);
    }
  });
});

// guard against accidental side effects in tests
afterEach(() => vi.restoreAllMocks());
