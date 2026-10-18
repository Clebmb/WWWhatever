'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAvailability,
  symbolSearch,
  SYMBOL_FAMILIES,
  SYMBOL_FAMILY_INFO,
  type SourceAvailability,
  type SymbolFamily,
  type SymbolOutcome,
  type SymbolPage,
} from '@/lib/hunt';

interface SymbolsProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * SYMBOL SEARCH — find the pages written in characters that are not words.
 *
 * A symbol query defeats the ordinary search box: a run of mathematical
 * notation, a kaomoji, a string of occult sigils is a *combination*, not a word,
 * and the small indexes answer it with nothing. So this composes a combination
 * out of the chosen families of glyphs, searches the engines that will still take
 * one, and then — because a symbol query mostly surfaces the collectors — fetches
 * every page it found and scores it by how densely it is written in the marks it
 * was looking for. Densest first: the pages where the symbols actually cluster.
 *
 * Each family also carries a few archives known to be full of it, so the hunt
 * lands somewhere real even when no engine will take a query made of glyphs.
 */
export function Symbols({ onStatus }: SymbolsProps) {
  const [mode, setMode] = useState<'draw' | 'type'>('draw');
  const [query, setQuery] = useState('');
  const [enabled, setEnabled] = useState<Record<SymbolFamily, boolean>>(
    () =>
      Object.fromEntries(SYMBOL_FAMILIES.map((family) => [family, true])) as Record<SymbolFamily, boolean>,
  );
  const [availability, setAvailability] = useState<SourceAvailability | null>(null);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<SymbolOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<SymbolPage | null>(null);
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

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(opened.host);
    else if (running) onStatus('searching the symbol space…');
    else if (outcome) onStatus(`${outcome.query} — ${outcome.pages.length} pages`);
    else onStatus('');
  }, [onStatus, opened, running, outcome]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const families = SYMBOL_FAMILIES.filter((family) => enabled[family]);
    const { outcome: result, error: failure } = await symbolSearch({ mode, query, families });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [mode, query, enabled]);

  const engines = (['brave', 'mojeek'] as const).filter((engine) => availability?.search?.[engine]?.ready);

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">SYMBOL SEARCH</p>
        <p className="hint hint--tight">
          Compose a combination of unusual characters — mathematical notation,
          dingbats, kaomoji, occult sigils, runes, uncommon punctuation — and hunt
          the pages written in them.
        </p>

        <div className="divider" />

        <h2 className="card__title">MODE</h2>
        <div className="delve__modes" role="group" aria-label="Symbol search mode">
          <button
            type="button"
            className={`delve__mode${mode === 'draw' ? ' delve__mode--on' : ''}`}
            aria-pressed={mode === 'draw'}
            disabled={running}
            onClick={() => setMode('draw')}
          >
            COMPOSE
          </button>
          <button
            type="button"
            className={`delve__mode${mode === 'type' ? ' delve__mode--on' : ''}`}
            aria-pressed={mode === 'type'}
            disabled={running}
            onClick={() => setMode('type')}
          >
            TYPE
          </button>
        </div>

        {mode === 'type' && (
          <label className="delve__field">
            <span className="delve__field-name">COMBINATION</span>
            <input
              type="text"
              className="field__input symbols__input"
              value={query}
              disabled={running}
              placeholder="( ͡° ͜ʖ ͡°)  ·  ⛤⛥⛦⛧  ·  ∀∃∅∆∇"
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.repeat) {
                  event.preventDefault();
                  void run();
                }
              }}
            />
          </label>
        )}

        <div className="divider" />

        <h2 className="card__title">FAMILIES</h2>
        {SYMBOL_FAMILIES.map((family) => {
          const info = SYMBOL_FAMILY_INFO[family];
          return (
            <label key={family} className="delve__engine symbols__family">
              <input
                type="checkbox"
                checked={enabled[family]}
                disabled={running}
                onChange={(event) => setEnabled((prev) => ({ ...prev, [family]: event.target.checked }))}
              />
              <span className="delve__engine-name">{info.label}</span>
              <span className="symbols__glyph">{info.glyph}</span>
            </label>
          );
        })}

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'SEARCHING…' : 'SEARCH'}
        </button>

        <span className="hint hint--tight">
          {engines.length > 0
            ? `engines: ${engines.join(' + ').toUpperCase()}`
            : 'no search key — the family archives alone'}
        </span>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ PAGES
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className="delve__view-rank">{opened.total} marks</span>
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
                title={opened.host}
                loading="eager"
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              />
            </div>
          </div>
        ) : outcome ? (
          <div className="delve__results">
            <div className="delve__results-head">
              <span className="delve__results-query symbols__query" title={outcome.query}>
                {outcome.query}
              </span>
              <span className="delve__results-meta">
                {outcome.pages.length} pages · {outcome.scanned} scored ·{' '}
                {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            <div className="delve__engines-report">
              {outcome.families.map((family) => (
                <span key={family} className="delve__engine-report">
                  {SYMBOL_FAMILY_INFO[family].label}
                </span>
              ))}
            </div>

            <div className="delve__list">
              {outcome.note ? (
                <p className="delve__empty">{outcome.note}</p>
              ) : (
                outcome.pages.map((page) => (
                  <button
                    key={page.url}
                    type="button"
                    className="delve__result symbols__page"
                    onClick={() => setOpened(page)}
                  >
                    <span className="delve__result-main">
                      <span className="delve__result-title">{page.title ?? page.host}</span>
                      {page.sample.length > 0 && <span className="symbols__sample">{page.sample}</span>}
                      <span className="delve__result-url">
                        {page.host} · {page.total} marks · {page.via}
                      </span>
                    </span>
                    <span className="beam__badges">
                      {page.counts.slice(0, 3).map((count) => (
                        <span key={count.family} className="beam__tag">
                          {SYMBOL_FAMILY_INFO[count.family].label} {count.count}
                        </span>
                      ))}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">SYMBOL SEARCH</h2>
            <p className="hint">
              Part of the web is written in characters that are not words —
              mathematical notation, box-drawing tables, dingbats, occult sigils,
              astrological glyphs, kaomoji, ASCII art, punctuation no keyboard has.
              Type a run of those into an ordinary search box and it shrugs: they
              are marks, not language.
            </p>
            <p className="hint">
              So this composes a <strong>combination</strong> out of the families
              you choose, searches the engines that still accept one, and then
              fetches every page it found and scores it by how densely it is
              written in those marks. What leads the list is where the symbols
              actually cluster, not where they are merely mentioned. Each family
              also carries its own archives, so the hunt lands somewhere real even
              when no engine will take a query made of glyphs.
            </p>
            <p className="hint">
              Click any page to stand on it.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
