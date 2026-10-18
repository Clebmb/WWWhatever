'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { wormhole, type WormholeKind, type WormholeOutcome, type WormholeStop } from '@/lib/hunt';

/** How each station is named on the tunnel wall. */
const KIND_LABEL: Record<WormholeKind, string> = {
  wikipedia: 'WIKIPEDIA',
  homepage: 'HOMEPAGE',
  webring: 'WEBRING',
  neocities: 'NEOCITIES',
  archive: 'GEOCITIES',
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Wikipedia addresses are long; show the article, and otherwise host + path. */
function shortUrl(stop: WormholeStop): string {
  if (stop.kind === 'wikipedia') {
    const title = stop.url.split('/wiki/')[1];
    if (title) return `en.wikipedia.org/wiki/${decodeURIComponent(title).replace(/_/g, ' ')}`;
  }
  try {
    const url = new URL(stop.url);
    const host = url.hostname.replace(/^www\./, '');
    const path = url.pathname === '/' ? '' : url.pathname;
    return `${host}${path}`;
  } catch {
    return stop.url;
  }
}

interface WormholeProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * WORMHOLE — random tunnels that go somewhere.
 *
 * A stumble hands you one page and a shrug. This hands you a *journey*: a
 * running chain of stations that belong to the same lineage — an article, the
 * personal homepage it cites, the webring that homepage still carries, a
 * Neocities neighbour, the Geocities page it all descends from. Each station is
 * dug out of the one before it where the page allows, so the tunnel reads like
 * a trail of curiosity rather than five unrelated rolls of the dice.
 */
export function Wormhole({ onStatus }: WormholeProps) {
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<WormholeOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<WormholeStop | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(hostOf(opened.url));
    else if (running) onStatus('digging…');
    else if (outcome) onStatus(`${outcome.topic} — ${outcome.stops.length} stations`);
    else onStatus('');
  }, [onStatus, opened, running, outcome]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await wormhole();

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, []);

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">WORMHOLE</p>
        <p className="hint hint--tight">
          A tunnel, not a page. It opens on a random article and follows the
          thread out: the homepage it cites, the ring that homepage still
          carries, a Neocities neighbour, and the Geocities page it all came
          from.
        </p>

        <div className="divider" />

        <p className="hint hint--tight">
          Every station is dug out of the one before it, wherever that page
          allows — so two tunnels are never the same trip.
        </p>

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'DIGGING…' : 'DIG A TUNNEL'}
        </button>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ TUNNEL
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className="delve__view-rank">{KIND_LABEL[opened.kind]}</span>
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
                src={opened.embedUrl}
                title={opened.title}
                loading="eager"
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              />
            </div>
          </div>
        ) : outcome ? (
          <div className="delve__results">
            <div className="delve__results-head">
              <span className="delve__results-query">{outcome.topic}</span>
              <span className="delve__results-meta">
                {outcome.stops.length} stations · {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            {outcome.note && <p className="orphan__note">{outcome.note}</p>}

            <ol className="worm__tunnel">
              {outcome.stops.map((stop, index) => (
                <li key={`${stop.kind}-${stop.url}`} className="worm__stop">
                  <button type="button" className="worm__card" onClick={() => setOpened(stop)}>
                    <span className="worm__head">
                      <span className={`worm__kind worm__kind--${stop.kind}`}>{KIND_LABEL[stop.kind]}</span>
                      <span className="worm__title">{stop.title}</span>
                    </span>
                    <span className="worm__url">{shortUrl(stop)}</span>
                  </button>
                  <span className="worm__note">
                    <span className="worm__bullet" aria-hidden="true">
                      ↳
                    </span>
                    {stop.note}
                  </span>
                  {index < outcome.stops.length - 1 && <span className="worm__thread" aria-hidden="true" />}
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">WORMHOLE</h2>
            <p className="hint">
              Most sources in this reliquary roll the dice. This one digs a{' '}
              <em>tunnel</em>: a random article, then the personal homepage that
              article cites, then the webring that homepage still carries, then a
              Neocities neighbour, then the archived Geocities page at the far
              end — each station chosen from the one before it, so the chain is a
              line you can follow rather than a pile of luck.
            </p>
            <p className="hint">
              When a page offers nothing to follow, the tunnel falls back to a
              curated draw of that station — a genuinely dead ring, a Neocities
              shelf, an era capture — so the journey always reaches the far end.
              Press <strong>DIG A TUNNEL</strong>, then click any station to stand
              on it.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
