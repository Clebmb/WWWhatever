'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchAvailability,
  mariana,
  MARIANA_DEEP_START,
  MARIANA_DEFAULT_DEPTH,
  MARIANA_ENGINES,
  MARIANA_ENGINE_INFO,
  MARIANA_MAX_DEPTH,
  MARIANA_MIN_DEPTH,
  type MarianaEngine,
  type MarianaOutcome,
  type MarianaResult,
  type SourceAvailability,
} from '@/lib/hunt';

/** The bare host of a URL, for a link label. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

interface MarianaProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * MARIANA — deliberate deep pagination across the engines that still allow it.
 *
 * Where the stumble flow wants one site, this is a proper instrument: a query,
 * a depth to walk to, the engines to walk through, and a result list that leads
 * with the far end of the index, where the ordinary web stops and the strange
 * web begins. It keeps its own UI, its own button, and its own canvas, rather
 * than borrowing the one-button WHATEVER shape.
 */
export function Mariana({ onStatus }: MarianaProps) {
  const [mode, setMode] = useState<'random' | 'search'>('random');
  const [query, setQuery] = useState('');
  const [depth, setDepth] = useState(MARIANA_DEFAULT_DEPTH);
  const [enabled, setEnabled] = useState<Record<MarianaEngine, boolean>>(
    () => Object.fromEntries(MARIANA_ENGINES.map((engine) => [engine, true])) as Record<MarianaEngine, boolean>,
  );
  const [availability, setAvailability] = useState<SourceAvailability | null>(null);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<MarianaOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<MarianaResult | null>(null);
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

  // Keep the shell's URL slot honest about what the tool is doing.
  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(hostOf(opened.url));
    else if (running) onStatus(mode === 'random' ? 'diving…' : `diving: ${query.trim() || '…'}`);
    else if (outcome) onStatus(`${outcome.query} — ${outcome.results.length} deep results`);
    else onStatus('');
  }, [onStatus, opened, running, outcome, mode, query]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const engines = MARIANA_ENGINES.filter(
      (engine) => enabled[engine] && (availability?.mariana?.[engine] ?? true),
    );
    const { outcome: result, error: failure } = await mariana({ mode, query, depth, engines });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [mode, query, depth, enabled, availability]);

  const firstSurface = outcome ? outcome.results.findIndex((result) => result.rank <= MARIANA_DEEP_START) : -1;

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">MARIANA</p>
        <p className="hint hint--tight">
          Deep pagination across the engines that still allow it. Walk past result
          {' '}
          {MARIANA_DEEP_START}
          {' '}
          — where the modern web ends and the actual weird stuff begins.
        </p>

        <div className="divider" />

        <h2 className="card__title">MODE</h2>
        <div className="delve__modes" role="group" aria-label="Mariana mode">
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
            className={`delve__mode${mode === 'search' ? ' delve__mode--on' : ''}`}
            aria-pressed={mode === 'search'}
            disabled={running}
            onClick={() => setMode('search')}
          >
            SEARCH
          </button>
        </div>

        {mode === 'search' && (
          <label className="delve__field">
            <span className="delve__field-name">QUERY</span>
            <input
              type="text"
              className="field__input"
              value={query}
              disabled={running}
              placeholder="a word to walk down"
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

        <label className="delve__field">
          <span className="delve__field-top">
            <span className="delve__field-name">DEPTH</span>
            <span className="delve__field-value">{depth}</span>
          </span>
          <input
            type="range"
            min={MARIANA_MIN_DEPTH}
            max={MARIANA_MAX_DEPTH}
            step={20}
            value={depth}
            disabled={running}
            aria-label="Dive depth"
            onChange={(event) => setDepth(Number(event.target.value))}
          />
          <span className="hint hint--tight">
            {depth <= 150
              ? 'Just past the surface.'
              : depth >= 420
                ? 'As deep as the engines will go.'
                : 'Well down the index.'}
          </span>
        </label>

        <div className="divider" />

        <h2 className="card__title">ENGINES</h2>
        {MARIANA_ENGINES.map((engine) => {
          const info = MARIANA_ENGINE_INFO[engine];
          const ready = availability?.mariana?.[engine] ?? true;
          return (
            <label key={engine} className={`delve__engine${ready ? '' : ' delve__engine--off'}`}>
              <input
                type="checkbox"
                checked={enabled[engine] && ready}
                disabled={running || !ready}
                onChange={(event) =>
                  setEnabled((prev) => ({ ...prev, [engine]: event.target.checked }))
                }
              />
              <span className="delve__engine-name">{info.label}</span>
              {!ready && <span className="delve__engine-note">no key</span>}
            </label>
          );
        })}

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'DIVING…' : 'DIVE'}
        </button>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ RESULTS
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className="delve__view-rank">
                {MARIANA_ENGINE_INFO[opened.engine].label} · #{opened.rank}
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
              <span className="delve__results-query">“{outcome.query}”</span>
              <span className="delve__results-meta">
                {outcome.results.length} results · {outcome.depth} deep · {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            <div className="delve__engines-report">
              {outcome.engines.map((report) => (
                <span key={report.engine} className="delve__engine-report">
                  {MARIANA_ENGINE_INFO[report.engine].label}{' '}
                  <span className="delve__engine-report-n">
                    {report.skipped === 'no-key'
                      ? 'no key'
                      : report.skipped
                        ? report.skipped
                        : `${report.reached} deep`}
                  </span>
                </span>
              ))}
            </div>

            <div className="delve__list">
              {outcome.results.length === 0 && (
                <p className="delve__empty">
                  Nothing came back that deep. Widen the query, or dive again — the
                  random space is unkind sometimes.
                </p>
              )}
              {outcome.results.map((result, index) => (
                <div key={`${result.engine}:${result.url}`} className="delve__row">
                  {index === firstSurface && firstSurface > 0 && (
                    <p className="delve__divide">THE MODERN WEB ENDS HERE</p>
                  )}
                  <button
                    type="button"
                    className={`delve__result${result.rank > MARIANA_DEEP_START ? ' delve__result--deep' : ''}`}
                    onClick={() => setOpened(result)}
                  >
                    <span className="delve__rank">#{result.rank}</span>
                    <span className="delve__result-main">
                      <span className="delve__result-title">{result.title ?? hostOf(result.url)}</span>
                      <span className="delve__result-url">{hostOf(result.url)}</span>
                    </span>
                    <span className="delve__result-engine">
                      {MARIANA_ENGINE_INFO[result.engine].label}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">MARIANA</h2>
            <p className="hint">
              Most search tools read the first page and stop — the popular web,
              the same wikis and dictionaries every engine agrees on. Mariana
              walks the <em>same</em> query down through the results, page after
              page, until it is hundreds deep. That far down the index the
              mainstream results have run out, and what is left is the strange,
              the old, the hand-made.
            </p>
            <p className="hint">
              Pick <strong>RANDOM</strong> and let it choose a word, or{' '}
              <strong>SEARCH</strong> with one of your own. It walks Marginalia,
              Right Dao and Wiby — the small indexes that still page deep — plus
              Mojeek and Brave when their keys are set.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
