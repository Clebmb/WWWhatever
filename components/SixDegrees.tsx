'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  sixDegrees,
  SIX_DEGREES_DEFAULT_HOPS,
  SIX_DEGREES_MAX_HOPS,
  SIX_DEGREES_MIN_HOPS,
  type SixDegreesHop,
  type SixDegreesOutcome,
} from '@/lib/hunt';

interface SixDegreesProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * SIX DEGREES — the shortest link-path between two sites.
 *
 * The other tools answer "give me a page". This one answers "how far apart are
 * these two, and by which road" — it locks onto a start and a finish and walks
 * the web between them, then lays the route out hop by hop. Every step is a
 * page the one before it actually links to, so the answer is not a claim about
 * the web but a piece of it you can click.
 */
export function SixDegrees({ onStatus }: SixDegreesProps) {
  const [mode, setMode] = useState<'random' | 'pair'>('random');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [maxHops, setMaxHops] = useState(SIX_DEGREES_DEFAULT_HOPS);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<SixDegreesOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<SixDegreesHop | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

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
    else if (running)
      onStatus(mode === 'random' ? 'tracing…' : `tracing: ${from.trim() || '…'} → ${to.trim() || '…'}`);
    else if (outcome && outcome.degrees >= 0) onStatus(`${hostOf(outcome.from)} → ${hostOf(outcome.to)} · ${outcome.degrees}°`);
    else onStatus('');
  }, [onStatus, opened, running, outcome, mode, from, to]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await sixDegrees({ mode, from, to, maxHops });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [mode, from, to, maxHops]);

  const sharedField = (label: string, value: string, set: (v: string) => void, placeholder: string) => (
    <label className="delve__field">
      <span className="delve__field-name">{label}</span>
      <input
        type="text"
        className="field__input"
        value={value}
        disabled={running}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => set(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.repeat) {
            event.preventDefault();
            void run();
          }
        }}
      />
    </label>
  );

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">SIX DEGREES</p>
        <p className="hint hint--tight">
          Two addresses, one chain. It walks out from the first link by link and
          stops the moment it steps onto the second, then lays the route out hop
          by hop.
        </p>

        <div className="divider" />

        <h2 className="card__title">ENDS</h2>
        <div className="delve__modes" role="group" aria-label="Endpoint mode">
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
            className={`delve__mode${mode === 'pair' ? ' delve__mode--on' : ''}`}
            aria-pressed={mode === 'pair'}
            disabled={running}
            onClick={() => setMode('pair')}
          >
            YOUR OWN
          </button>
        </div>

        {mode === 'pair' ? (
          <>
            {sharedField('FROM', from, setFrom, 'example.com')}
            {sharedField('TO', to, setTo, 'another.example')}
          </>
        ) : (
          <p className="hint hint--tight">
            It draws two unrelated live sites and sets them as the ends. Hit the
            button and see how few links lie between them.
          </p>
        )}

        <label className="delve__field">
          <span className="delve__field-top">
            <span className="delve__field-name">HOPS</span>
            <span className="delve__field-value">{maxHops} links</span>
          </span>
          <input
            type="range"
            min={SIX_DEGREES_MIN_HOPS}
            max={SIX_DEGREES_MAX_HOPS}
            step={1}
            value={maxHops}
            disabled={running}
            aria-label="Links the search may follow"
            onChange={(event) => setMaxHops(Number(event.target.value))}
          />
          <span className="hint hint--tight">
            How far it may wander. Six is the whole world; two is a dare.
          </span>
        </label>

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'TRACING…' : 'FIND PATH'}
        </button>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ PATH
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className="delve__view-rank">HOP</span>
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
              <span className="delve__results-query">
                {hostOf(outcome.from)} <span className="degrees__arrow">→</span> {hostOf(outcome.to)}
              </span>
              <span className="delve__results-meta">
                {outcome.degrees >= 0 ? `${outcome.degrees}° · ` : ''}
                {outcome.explored} pages read · {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            {outcome.degrees < 0 ? (
              <p className="delve__empty">{outcome.note ?? 'No path found under the hop limit.'}</p>
            ) : (
              <>
                <p className="orphan__note">
                  Each step links to the next. Click any hop to stand on that page.
                </p>
                <ol className="degrees__chain">
                  {outcome.hops.map((hop, index) => (
                    <li key={hop.url} className="degrees__step">
                      <button
                        type="button"
                        className="degrees__hop"
                        onClick={() => setOpened(hop)}
                      >
                        <span className="degrees__index">{index === 0 ? 'START' : index === outcome.hops.length - 1 ? 'END' : index}</span>
                        <span className="delve__result-main">
                          <span className="delve__result-title">{hop.title ?? hostOf(hop.url)}</span>
                          <span className="delve__result-url">{hop.url}</span>
                        </span>
                      </button>
                      {index < outcome.hops.length - 1 && (
                        <span className="degrees__link" aria-hidden="true">
                          ↳
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">SIX DEGREES</h2>
            <p className="hint">
              Search engines hand you a page. This hands you a <em>distance</em>:
              two sites, and the shortest chain of links that joins them. It walks
              out from the first, hop by hop, across as much of the web as it can
              afford to read, and stops the instant a link lands on the second.
            </p>
            <p className="hint">
              Pick <strong>RANDOM</strong> for a pair it chose itself, or{' '}
              <strong>YOUR OWN</strong> to name two. The <strong>HOPS</strong> limit
              is how far it may wander before it gives up — raise it when the two
              ends are strangers. Finding no chain is an answer too: at four hops
              the web is sparser than it looks, and a site can sit on its own
              island.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
