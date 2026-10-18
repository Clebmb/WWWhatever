'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  needle,
  NEEDLE_MAX,
  NEEDLE_MIN,
  type Needle as NeedleQuery,
  type NeedleOutcome,
  type NeedlePage,
} from '@/lib/hunt';

const MIN_NEEDLES = 1;
const MAX_NEEDLES = 8;
const DEFAULT_NEEDLES = 5;

interface NeedleProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * NEEDLE — find the queries almost nothing answers.
 *
 * A search with millions of results is the popular web: the same handful of
 * enormous sites, ranked. A search with three results has no crowd to hide in,
 * so what comes back is the thing itself — the lone forum thread, the personal
 * page, the scan of a booklet that exists exactly once online. This draws pairs
 * of evocative words, asks the engine for each as an exact phrase, and keeps
 * only the ones that come back with a handful of pages. The rare query is the
 * whole find; its pages are the proof.
 */
export function Needle({ onStatus }: NeedleProps) {
  const [count, setCount] = useState(DEFAULT_NEEDLES);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<NeedleOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<NeedlePage | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(opened.host);
    else if (running) onStatus('threading…');
    else if (outcome) onStatus(`${outcome.matched} rare queries`);
    else onStatus('');
  }, [onStatus, opened, running, outcome]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await needle({ count });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [count]);

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">NEEDLE</p>
        <p className="hint hint--tight">
          It hunts for queries almost nothing answers. A search that has only a
          handful of pages has no crowd to hide in — what comes back is the thing
          itself.
        </p>

        <div className="divider" />

        <label className="delve__field">
          <span className="delve__field-top">
            <span className="delve__field-name">NEEDLES</span>
            <span className="delve__field-value">{count}</span>
          </span>
          <input
            type="range"
            min={MIN_NEEDLES}
            max={MAX_NEEDLES}
            step={1}
            value={count}
            disabled={running}
            aria-label="Rare queries to find"
            onChange={(event) => setCount(Number(event.target.value))}
          />
          <span className="hint hint--tight">
            Keeps the rarest {count} — the window is {NEEDLE_MIN}–{NEEDLE_MAX} pages.
          </span>
        </label>

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'THREADING…' : 'THREAD THE NEEDLE'}
        </button>

        <p className="hint hint--tight">
          Report-only. It only reads public pages; it never posts or signs in.
        </p>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ NEEDLES
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className="delve__view-rank">{opened.host}</span>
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
              <span className="delve__results-query">THE NEEDLES</span>
              <span className="delve__results-meta">
                {outcome.matched} of {outcome.probes} phrases · {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            <div className="delve__list">
              {outcome.note && <p className="delve__empty">{outcome.note}</p>}
              {outcome.needles.length === 0 && !outcome.note && (
                <p className="delve__empty">
                  Nothing rare enough came back this pass. Every phrase was either
                  too dead or too common — thread it again.
                </p>
              )}
              {outcome.needles.map((entry) => (
                <div key={entry.phrase} className="needle__group">
                  <div className="needle__head">
                    <span className="needle__phrase">“{entry.phrase}”</span>
                    <span className="needle__count">
                      {entry.count} {entry.count === 1 ? 'page' : 'pages'}
                    </span>
                  </div>
                  <div className="needle__pages">
                    {entry.pages.map((page) => (
                      <button
                        key={page.url}
                        type="button"
                        className="needle__page"
                        onClick={() => setOpened(page)}
                      >
                        <span className="needle__page-title">{page.title ?? page.host}</span>
                        <span className="needle__page-host">{page.host}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">NEEDLE</h2>
            <p className="hint">
              A search for a common word has millions of pages, and the first page
              is the same handful of enormous sites everyone already knows. A search
              that has only <strong>three</strong> pages has no crowd to hide in: a
              rare result set is not the popular web ranked, it is the thing itself
              — the one forum thread, the personal page, the booklet that exists
              online exactly once.
            </p>
            <p className="hint">
              This hunts for those queries directly. It draws pairs of evocative
              words, asks a search engine for each as an <strong>exact phrase</strong>,
              and counts what comes back. Most pairs answer nothing; some answer
              thousands; a few answer a small, countable handful. Only those are
              kept, and only their pages are shown.
            </p>
            <p className="hint">
              The count is read honestly: an engine answers at most one page of
              results, so a page that comes back full is not rare — it is capped.
              When a full page arrives the next one is checked, and only a query
              that genuinely ends after the first page is allowed through.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
