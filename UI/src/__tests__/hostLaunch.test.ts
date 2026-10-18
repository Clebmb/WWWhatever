import { describe, expect, it } from 'vitest';
import {
  FROM_PARAM, HOST_PARAM, THEME_PARAM, hostBackUrl, readLaunch, readLaunchTheme,
} from '../host/launch';

describe('reading a launch', () => {
  it('is nothing when the app was opened directly', () => {
    expect(readLaunch('')).toBeNull();
    expect(readLaunch('?from=')).toBeNull();
  });

  it('is nothing when a URL carries only a theme, because nobody launched it', () => {
    // A launch is identified by `from` alone. A theme on a URL nobody handed
    // over is a typed address, not a handover, and there is nothing to answer.
    expect(readLaunch('?theme=ossuary')).toBeNull();
    expect(readLaunch('?theme=ossuary&host=http%3A%2F%2Flocalhost%3A5400%2F')).toBeNull();
  });

  it('names the launcher and the way back', () => {
    const launch = readLaunch('?from=doodadarium&host=http%3A%2F%2Flocalhost%3A5400%2F');
    expect(launch).toEqual({ from: 'doodadarium', host: 'http://localhost:5400/', theme: null });
  });

  it('carries the look the launcher asked for', () => {
    const launch = readLaunch('?from=doodadarium&theme=parchment');
    expect(launch?.theme).toBe('parchment');
  });

  it('carries that look with or without a way back', () => {
    // The two pairs travel independently: `from`/`host` are the way out and are
    // withheld for a new tab, while the theme is about arriving and is not.
    expect(readLaunch('?from=doodadarium&theme=parchment')?.host).toBeNull();
    expect(readLaunch('?from=doodadarium&host=https%3A%2F%2Fkit.example%2F&theme=parchment')?.theme)
      .toBe('parchment');
  });

  it('reports an absent theme as absent, not as an empty one', () => {
    expect(readLaunch('?from=doodadarium')?.theme).toBeNull();
    expect(readLaunch('?from=doodadarium&theme=')?.theme).toBeNull();
  });

  it('accepts a bare search string, with or without the mark', () => {
    expect(readLaunch('from=doodadarium')).toEqual({ from: 'doodadarium', host: null, theme: null });
    expect(readLaunch('?from=doodadarium')).toEqual({ from: 'doodadarium', host: null, theme: null });
  });

  it('is nothing when the launcher is not the one being asked about', () => {
    expect(readLaunch('?from=elsewhere', 'doodadarium')).toBeNull();
    expect(readLaunch('?from=doodadarium', 'doodadarium')).not.toBeNull();
  });

  it('accepts any launcher when the caller does not name one', () => {
    expect(readLaunch('?from=anything')?.from).toBe('anything');
  });

  it('reports a missing way back rather than inventing one', () => {
    const launch = readLaunch('?from=doodadarium');
    expect(launch?.host).toBeNull();
    expect(launch && hostBackUrl(launch)).toBeNull();
  });

  it('ignores the parameters a launch does not define', () => {
    const search = `?${FROM_PARAM}=doodadarium&${HOST_PARAM}=https%3A%2F%2Fkit.example%2F`
      + `&${THEME_PARAM}=parchment&debug=1&scale=2`;
    expect(readLaunch(search)).toEqual({
      from: 'doodadarium',
      host: 'https://kit.example/',
      theme: 'parchment',
    });
  });

  it('survives a host URL that is itself full of query parameters', () => {
    const host = 'https://kit.example/?a=b%26c#top';
    const launch = readLaunch(`?from=doodadarium&host=${encodeURIComponent(host)}`);
    expect(launch?.host).toBe(host);
    expect(launch && hostBackUrl(launch)).toBe(host);
  });

  it('does not validate the theme, because themes are not its business', () => {
    // An id nothing knows is the caller's to ignore — exactly as it ignores an
    // unknown one out of its own storage. Refusing it here would put a theme
    // list inside a contract that deliberately has no opinion about looks.
    expect(readLaunch('?from=doodadarium&theme=not-a-theme-at-all')?.theme).toBe('not-a-theme-at-all');
  });
});

describe('reading the look a URL asks for', () => {
  it('finds it on a launch that is NOT a handover', () => {
    // The new-tab launch: no `from`, because the launcher kept its own page and
    // there is nobody behind this one to go back to. The look is still asked for
    // and still has to arrive, which is the whole reason this is not a field of
    // `readLaunch` — that one is correctly null here.
    expect(readLaunch('?theme=parchment')).toBeNull();
    expect(readLaunchTheme('?theme=parchment')).toBe('parchment');
    expect(readLaunchTheme('?theme=parchment&from=')).toBe('parchment');
  });

  it('finds it on a handover too, and finds nothing where nothing was asked', () => {
    expect(readLaunchTheme('?from=doodadarium&host=x&theme=forge')).toBe('forge');
    expect(readLaunchTheme('?from=doodadarium')).toBeNull();
    expect(readLaunchTheme('')).toBeNull();
  });

  it('reports an empty theme as absent, not as an empty one', () => {
    expect(readLaunchTheme('?theme=')).toBeNull();
    expect(readLaunchTheme('?from=doodadarium&theme=')).toBeNull();
  });

  it('accepts a bare search string, with or without the mark', () => {
    expect(readLaunchTheme('theme=nest')).toBe('nest');
    expect(readLaunchTheme('?theme=nest')).toBe('nest');
  });

  it('ignores the parameters a launch does not define', () => {
    expect(readLaunchTheme('?debug=1&theme=ossuary&scale=2')).toBe('ossuary');
  });

  it('does not validate the theme, for the same reason `readLaunch` does not', () => {
    expect(readLaunchTheme('?theme=not-a-theme-at-all')).toBe('not-a-theme-at-all');
  });
});
