'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { NOSEO_VERDICT_LABEL, noseo, type NoseoOutcome, type NoseoPage } from '@/lib/hunt';

/** The path shown beside a host, so two pages of one site are told apart. */
function pathOf(raw: string): string {
  try {
    const url = new URL(raw);
    const path = url.pathname.replace(/\/$/, '');
    return path.length > 0 ? `${url.hostname.replace(/^www\./, '')}${path}` : url.hostname.replace(/^www\./, '');
  } catch {
    return raw;
  }
}

interface NoseoProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * NO SEO — rank pages higher the less they are built for a search engine.
 *
 * A commercial page is assembled to be found: a keyworded title with a brand
 * suffix, a meta description, an OpenGraph card, schema.org, three analytics
 * scripts, a consent banner, a framework that emits all of it by default. A page
 * somebody wrote for its own sake has almost none of that. This scores the
 * markup for those tells and puts the hand-made pages first — the ones that had
 * no one doing SEO on their behalf.
 *
 * Give it one address; it reads that page, follows its own links once, scores
 * every page it reached, and sorts them by how little each one is dressed for
 * the machine. Every point is one tell, named, so the score can be argued with.
 */
export function Noseo({ onStatus }: NoseoProps) {
  const [url, setUrl] = useState('');
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<NoseoOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<NoseoPage | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(pathOf(opened.url));
    else if (running) onStatus(`auditing: ${url.trim() || '…'}`);
    else if (outcome) onStatus(`${outcome.seed} — ${outcome.pages.length} pages scored`);
    else onStatus('');
  }, [onStatus, opened, running, outcome, url]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await noseo({ url });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [url]);

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">NO SEO</p>
        <p className="hint hint--tight">
          Rank pages by how little they are built for a search engine. Hand-made
          pages — odd titles, no metadata, no schema, no trackers, barely any
          JavaScript — score highest.
        </p>

        <div className="divider" />

        <label className="delve__field">
          <span className="delve__field-name">ADDRESS</span>
          <input
            type="text"
            className="field__input"
            value={url}
            disabled={running}
            placeholder="example.com"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.repeat) {
                event.preventDefault();
                void run();
              }
            }}
          />
        </label>

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'AUDITING…' : 'AUDIT'}
        </button>

        <p className="hint hint--tight">
          Reads the seed, follows its own links once, and ranks what it reached.
        </p>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ RANKING
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className={`noseo__verdict noseo__verdict--${opened.verdict}`}>
                {opened.score} · {NOSEO_VERDICT_LABEL[opened.verdict]}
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
              <span className="delve__results-query">{outcome.seed.replace(/^https?:\/\//, '')}</span>
              <span className="delve__results-meta">
                {outcome.pages.length} pages scored · {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            {outcome.note ? (
              <p className="delve__empty">{outcome.note}</p>
            ) : (
              <div className="delve__list">
                {outcome.pages.map((page) => (
                  <button
                    key={page.url}
                    type="button"
                    className="noseo__row"
                    onClick={() => setOpened(page)}
                  >
                    <span className={`noseo__score noseo__score--${page.verdict}`}>{page.score}</span>
                    <span className="noseo__body">
                      <span className="noseo__head">
                        <span className="delve__result-title">{page.title ?? pathOf(page.url)}</span>
                        <span className={`noseo__verdict noseo__verdict--${page.verdict}`}>
                          {NOSEO_VERDICT_LABEL[page.verdict]}
                        </span>
                      </span>
                      <span className="delve__result-url">{pathOf(page.url)}</span>
                      <span className="noseo__signals">
                        {page.signals.slice(0, 5).map((signal) => (
                          <span
                            key={signal.text}
                            className={`noseo__signal noseo__signal--${signal.points > 0 ? 'hand' : 'seo'}`}
                          >
                            {signal.points > 0 ? '+' : ''}
                            {signal.points} {signal.text}
                          </span>
                        ))}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">NO SEO</h2>
            <p className="hint">
              Modern commercial pages are assembled to be <em>found</em>: a
              keyworded title with a brand suffix, a meta description, an
              OpenGraph card, schema.org structured data, three analytics scripts,
              a consent banner, and a framework emitting all of it by default.
            </p>
            <p className="hint">
              A page somebody made for its own sake has almost none of that,
              because nobody told it to. This reads the markup and scores the
              second kind high — a weird title, little metadata, no schema, no
              OpenGraph, no trackers, barely any JavaScript, and the old marks of
              hand-written HTML. It follows the seed&apos;s own links once and
              ranks what it reached, so a site&apos;s polished front page and its
              forgotten back pages sort themselves out.
            </p>
            <p className="hint">
              Every point is one tell, named, so the score can be argued with.
              Click any page to stand on it.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
