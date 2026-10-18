'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAvailability,
  MARIANA_ENGINE_INFO,
  orphanHunter,
  type MarianaEngine,
  type OrphanOutcome,
  type OrphanPage,
  type SourceAvailability,
} from '@/lib/hunt';

/** The engines with a queryable index, so they can be asked about a page. */
const INDEX_ENGINES: readonly MarianaEngine[] = ['marginalia', 'brave', 'mojeek'];

/** How many pages the walk reads by default, matching the engine's own default. */
const DEFAULT_PAGES = 24;
const MIN_PAGES = 6;
const MAX_PAGES = 60;

interface OrphanHunterProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * ORPHAN HUNTER — the inverse of a search engine.
 *
 * A search engine starts from links and ends at pages people point to. This
 * starts from the opposite end: it reads what a site *declares* about itself —
 * its sitemap, its feeds, the marks it puts on its own alternates — then walks
 * the site's own link graph to see which of those addresses nothing links to.
 * The residue is the dark forest: pages the site keeps but has stopped showing
 * anyone, that the engines, which rank by links, were never led to.
 */
export function OrphanHunter({ onStatus }: OrphanHunterProps) {
  const [mode, setMode] = useState<'random' | 'seed'>('random');
  const [seed, setSeed] = useState('');
  const [pages, setPages] = useState(DEFAULT_PAGES);
  const [enabled, setEnabled] = useState<Record<MarianaEngine, boolean>>({
    marginalia: true,
    brave: true,
    mojeek: true,
    rightdao: false,
    wiby: false,
  });
  const [availability, setAvailability] = useState<SourceAvailability | null>(null);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<OrphanOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<OrphanPage | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    void fetchAvailability().then((answer) => {
      if (live) setAvailability(answer);
    });
    return () => {
      live = false;
    };
  }, []);

  const hostOf = (url: string): string => {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return url;
    }
  };

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(hostOf(opened.url));
    else if (running) onStatus(mode === 'random' ? 'hunting…' : `hunting: ${seed.trim() || '…'}`);
    else if (outcome) onStatus(`${hostOf(outcome.seed)} — ${outcome.orphans.length} orphans`);
    else onStatus('');
  }, [onStatus, opened, running, outcome, mode, seed]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const engines = INDEX_ENGINES.filter((engine) => enabled[engine]);
    const { outcome: result, error: failure } = await orphanHunter({ mode, seed, pages, engines });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [mode, seed, pages, enabled]);

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">ORPHAN HUNTER</p>
        <p className="hint hint--tight">
          Crawls a site&apos;s own link graph and the pages it <em>declares</em> —
          sitemaps, feeds, alternates — and keeps the ones nothing links to. Then
          it asks the engines whether any of them has ever seen them.
        </p>

        <div className="divider" />

        <h2 className="card__title">MODE</h2>
        <div className="delve__modes" role="group" aria-label="Seed mode">
          <button
            type="button"
            className={`delve__mode${mode === 'random' ? ' delve__mode--on' : ''}`}
            aria-pressed={mode === 'random'}
            disabled={running}
            onClick={() => setMode('random')}
          >
            RANDOM
          </button>
          <button
            type="button"
            className={`delve__mode${mode === 'seed' ? ' delve__mode--on' : ''}`}
            aria-pressed={mode === 'seed'}
            disabled={running}
            onClick={() => setMode('seed')}
          >
            SEED
          </button>
        </div>

        {mode === 'seed' && (
          <label className="delve__field">
            <span className="delve__field-name">SITE</span>
            <input
              type="text"
              className="field__input"
              value={seed}
              disabled={running}
              placeholder="example.com"
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setSeed(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.repeat) {
                  event.preventDefault();
                  void run();
                }
              }}
            />
          </label>
        )}

        <label className="delve__field">
          <span className="delve__field-top">
            <span className="delve__field-name">WALK</span>
            <span className="delve__field-value">{pages} pages</span>
          </span>
          <input
            type="range"
            min={MIN_PAGES}
            max={MAX_PAGES}
            step={3}
            value={pages}
            disabled={running}
            aria-label="Pages to walk"
            onChange={(event) => setPages(Number(event.target.value))}
          />
          <span className="hint hint--tight">
            How much of the link graph to read before calling a page an orphan.
          </span>
        </label>

        <div className="divider" />

        <h2 className="card__title">INDEX CHECK</h2>
        {INDEX_ENGINES.map((engine) => {
          const info = MARIANA_ENGINE_INFO[engine];
          const ready = availability?.mariana?.[engine] ?? true;
          return (
            <label key={engine} className={`delve__engine${ready ? '' : ' delve__engine--off'}`}>
              <input
                type="checkbox"
                checked={enabled[engine] && ready}
                disabled={running || !ready}
                onChange={(event) => setEnabled((prev) => ({ ...prev, [engine]: event.target.checked }))}
              />
              <span className="delve__engine-name">{info.label}</span>
              {!ready && <span className="delve__engine-note">no key</span>}
            </label>
          );
        })}

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'HUNTING…' : 'HUNT'}
        </button>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ ORPHANS
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className="delve__view-rank">
                {opened.dark ? 'DARK FOREST' : opened.declaredBy.toUpperCase()}
              </span>
              <button type="button" className="btn btn--sm" onClick={() => setFrameKey((n) => n + 1)}>
                RELOAD
              </button>
              <a className="btn btn--sm" href={opened.url} target="_blank" rel="noopener noreferrer">
                OPEN ↗
              </a>
            </div>
            <div className="delve__view-stage">
              <iframe
                key={frameKey}
                className="delve__frame"
                src={opened.url}
                title={hostOf(opened.url)}
                loading="eager"
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              />
            </div>
          </div>
        ) : outcome ? (
          <div className="delve__results">
            <div className="delve__results-head">
              <span className="delve__results-query">{hostOf(outcome.seed)}</span>
              <span className="delve__results-meta">
                {outcome.orphans.length} orphans · {outcome.pagesCrawled} walked ·{' '}
                {outcome.declared} declared · {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            <p className="orphan__note">
              Declared addresses the walk never reached. “Dark” means no engine
              returned the page when asked for it by name — a page the web has
              stopped pointing at.
            </p>

            <div className="delve__list">
              {outcome.orphans.length === 0 && (
                <p className="delve__empty">
                  {outcome.note ??
                    "No orphans here — this site's link graph covers everything it declares."}
                </p>
              )}
              {outcome.orphans.map((orphan) => {
                // A page is only *known* dark when we actually put it to the
                // engines. The ones the budget did not reach are unasked, and are
                // labelled as such rather than tarred with the same brush.
                const askable = orphan.indexedBy.length > 0 || orphan.dark;
                return (
                  <button
                    key={orphan.url}
                    type="button"
                    className={`delve__result${orphan.dark ? ' delve__result--dark' : ''}`}
                    onClick={() => setOpened(orphan)}
                  >
                    <span className="delve__rank">{orphan.dark ? 'DARK' : 'LIVE'}</span>
                    <span className="delve__result-main">
                      <span className="delve__result-title">{orphan.title ?? hostOf(orphan.url)}</span>
                      <span className="delve__result-url">{orphan.url}</span>
                    </span>
                    <span className="orphan__badges">
                      <span className="orphan__badge">{orphan.declaredBy.toUpperCase()}</span>
                      {orphan.robotsBlocked && <span className="orphan__badge orphan__badge--warn">ROBOTS</span>}
                      <span
                        className={`orphan__badge${!askable ? '' : orphan.dark ? ' orphan__badge--dark' : ''}`}
                      >
                        {orphan.indexedBy.length > 0
                          ? orphan.indexedBy.map((e) => MARIANA_ENGINE_INFO[e].label).join(' ')
                          : orphan.dark
                            ? 'UNINDEXED'
                            : 'UNCHECKED'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">ORPHAN HUNTER</h2>
            <p className="hint">
              Search engines walk links and rank what people point at, so a page
              nobody links to is, to them, a page that does not exist. This does
              the opposite. It reads what a site <em>declares</em> — its sitemap,
              its feeds, the alternates it marks on its own pages — then walks the
              site&apos;s link graph, and keeps whatever is left over: alive, but
              unlinked, and usually unindexed.
            </p>
            <p className="hint">
              Pick <strong>RANDOM</strong> and it draws a site to sift, or{' '}
              <strong>SEED</strong> with one of your own. It only sees what the
              walk reaches, so a bigger <strong>WALK</strong> narrows the field;
              and it asks the engines about each find, to tell a quiet corner from
              a genuinely dark one.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
