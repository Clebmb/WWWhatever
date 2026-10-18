'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { forumHole, type ForumOutcome, type ForumStop } from '@/lib/hunt';

const MIN_HOPS = 2;
const MAX_HOPS = 8;
const DEFAULT_HOPS = 5;

interface ForumHoleProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * FORUM HOLE — down through the small forums, one thread at a time, each hop
 * chosen by a word the last thread could not stop using.
 *
 * The broad web is a few enormous sites answering everything the same way.
 * Beneath it are thousands of tiny forums — a few hundred people who know one
 * subject absurdly well. This picks one at random, reads a thread that was active
 * this week, lifts the unusual words out of it (the jargon, the product names),
 * and carries the oddest one to a dozen other small forums until one is actually
 * discussing it. That forum's thread is the next stop, and the word is the bridge.
 */
export function ForumHole({ onStatus }: ForumHoleProps) {
  const [hops, setHops] = useState(DEFAULT_HOPS);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<ForumOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<ForumStop | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(opened.host);
    else if (running) onStatus('falling…');
    else if (outcome) onStatus(`${outcome.hops} forums`);
    else onStatus('');
  }, [onStatus, opened, running, outcome]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await forumHole({ hops });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [hops]);

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">FORUM HOLE</p>
        <p className="hint hint--tight">
          It searches the small forums instead of the broad web: one tiny
          community at a time, each hop chosen by an unusual word the last thread
          could not stop using.
        </p>

        <div className="divider" />

        <label className="delve__field">
          <span className="delve__field-top">
            <span className="delve__field-name">DEPTH</span>
            <span className="delve__field-value">{hops}</span>
          </span>
          <input
            type="range"
            min={MIN_HOPS}
            max={MAX_HOPS}
            step={1}
            value={hops}
            disabled={running}
            aria-label="Forums to visit"
            onChange={(event) => setHops(Number(event.target.value))}
          />
          <span className="hint hint--tight">
            {hops <= 3 ? 'A short drop.' : hops >= 7 ? 'As deep as it goes.' : 'Several communities down.'}
          </span>
        </label>

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'FALLING…' : 'DROP IN'}
        </button>

        <p className="hint hint--tight">
          Report-only. It reads public threads and never posts, joins or logs in.
        </p>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ CHAIN
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className="delve__view-rank">{opened.forum}</span>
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
              <span className="delve__results-query">THE HOLE</span>
              <span className="delve__results-meta">
                {outcome.stops.length} {outcome.stops.length === 1 ? 'forum' : 'forums'} ·{' '}
                {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            <div className="delve__list">
              {outcome.note && <p className="delve__empty">{outcome.note}</p>}
              {outcome.stops.map((stop, index) => (
                <div key={`${stop.url}:${index}`} className="forum__thread">
                  {stop.bridge && (
                    <p className="forum__bridge">
                      <span className="forum__bridge-word">{stop.bridge}</span>
                      <span className="forum__bridge-note">carried to the next forum</span>
                    </p>
                  )}
                  <button type="button" className="forum__card" onClick={() => setOpened(stop)}>
                    <span className="forum__head">
                      <span className="forum__forum">{stop.forum}</span>
                      <span className="forum__via">{stop.via === 'seed' ? 'SEED' : 'ARRIVED'}</span>
                      <span className="forum__about">{stop.about}</span>
                    </span>
                    <span className="forum__title">{stop.title}</span>
                    <span className="forum__excerpt">{stop.excerpt}</span>
                    <span className="forum__terms">
                      {stop.terms.map((term) => (
                        <span key={term} className="forum__term">
                          {term}
                        </span>
                      ))}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">FORUM HOLE</h2>
            <p className="hint">
              The broad web is a handful of enormous sites answering every question
              the same way. Beneath it there is another web: thousands of tiny
              forums, each a few hundred people who know one subject absurdly
              well — the typesetting forum, the 3D-printing forum, the file-sync
              forum. They are active and hand-made, and a search engine treats them
              as noise.
            </p>
            <p className="hint">
              This walks them. It opens a random community and reads a thread that
              was active this week, then lifts the <strong>unusual words</strong>{' '}
              out of it — the jargon, the product names, the nouns nobody explains
              — and carries the oddest one to a dozen other small forums. Whichever
              one is actually discussing it opens the next thread. The word that
              joins one community to the next is the shape of the whole thing.
            </p>
            <p className="hint">
              No key and no broad-web search is used: it searches the small forums
              instead. Click any thread to stand on it.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
