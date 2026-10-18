'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { siteKey, SOURCE_LABEL, type Landed, type Source, type Tab } from '@/lib/hunt';
import type { ResurrectedRing } from '@/lib/resurrection';
import { Collection } from './Collection';

/** How long a frame may take before we admit something is wrong. */
const SLOW_MS = 9_000;

export type Phase = 'idle' | 'searching' | 'live' | 'error';

interface ViewerProps {
  site: Landed | null;
  phase: Phase;
  /** Which source is selected, so the wait can say what is being waited for. */
  source: Source;
  /** Which section is open, so the empty states can speak the right language. */
  tab: Tab;
  error: string | null;
  /** Ask for another site; used by the error state. */
  onRetry: () => void;
  /** Every site gathered this session, oldest first — the collection. */
  collection: Landed[];
  /** Bring a collected site back to the canvas. */
  onPickCollected: (site: Landed) => void;
  /**
   * Bumped every time a site is put on the canvas. The frame loads on a change
   * of URL, but picking the site that is *already* on the canvas yields the
   * same URL — this is what tells the canvas to fetch it again anyway.
   */
  visit: number;
  /** Walk to another member of the ring on the canvas. */
  onOpenRingMember: (ring: ResurrectedRing, index: number) => void;
}

/**
 * The canvas: the stumbled site renders here, in the page, instead of a new tab.
 * The frame is sandboxed without `allow-top-navigation`, so a page cannot
 * framebust its way out and take over the app.
 *
 * Sites are swapped in with `location.replace` rather than by assigning `src`.
 * Two reasons, one practical and one that is a hard limit of the platform:
 *
 *   - `replace` adds no entry to the tab's history, so a session of stumbling
 *     does not leave fifty dead pages behind the browser's back button.
 *   - it is one of only two members of a cross-origin `Location` the web exposes
 *     (the other being `href`). Everything else about a frame we do not own is
 *     sealed: `location.href` / `history` / `history.back()` all throw
 *     SecurityError from here, and a parent's own `history.back()` provably does
 *     not walk a frame's navigations.
 *
 * The last part is why there are no back/forward arrows for the *site*: a
 * browser can offer them because it owns the frame's session history, and a page
 * that embeds another site simply does not. Every site gathered this session —
 * the part we can offer — lives in the COLLECTED menu instead.
 */
export function Viewer({
  site,
  phase,
  source,
  tab,
  error,
  onRetry,
  collection,
  onPickCollected,
  visit,
  onOpenRingMember,
}: ViewerProps) {
  const [reloadKey, setReloadKey] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  // Whether the visitor has wandered off the landed page — which is how we know
  // to offer a way back. See `onFrameLoad` for how it is detected, and the note
  // above the BACK button for why detection is all we get.
  const [wandered, setWandered] = useState(false);

  const frameRef = useRef<HTMLIFrameElement | null>(null);
  /** How many documents the frame has loaded since this site landed. */
  const frameLoads = useRef(0);

  // The archive source keeps the page's original address in `url` and puts the
  // replay in `embedUrl`; every other source has only the one URL.
  const target = site ? (site.embedUrl ?? site.url) : null;
  const src = site && site.frameable ? target : null;

  /**
   * Send the frame somewhere without adding a history entry.
   *
   * Discarded if the browser refuses, which it should not: `location.replace` is
   * one of the two members of a cross-origin `Location` that the spec exposes
   * (the other being `href`), and that is the reason this is a replace rather
   * than a `src` assignment.
   */
  const navigateFrame = useCallback((url: string) => {
    const frame = frameRef.current;
    const win = frame?.contentWindow;
    if (!win) return;
    try {
      win.location.replace(url);
    } catch {
      // Should be unreachable; falling back to `src` is still better than a
      // blank canvas, and only costs a history entry.
      if (frame) frame.src = url;
    }
  }, []);

  // Load a site when it changes, on RELOAD, and when the collection picks a
  // site again — that last one is deliberate: choosing a site that is already
  // on the canvas should re-fetch it rather than do nothing at all.
  useEffect(() => {
    if (!src) return;
    setLoaded(false);
    setSlow(false);
    // A fresh site starts with a clean slate, so the first load below is the
    // landing and anything after it is the visitor wandering.
    frameLoads.current = 0;
    setWandered(false);
    navigateFrame(src);
  }, [src, reloadKey, visit, navigateFrame]);

  /**
   * Every document the frame loads fires this — including the ones a click
   * inside the page causes. That is the whole trick: the load event is not
   * blocked by the same-origin policy, so it is the one signal a page that
   * embeds a foreign site can actually read.
   *
   * What it cannot tell us is *where* the frame went. So `wandered` is a boolean
   * and the way back is "reload the page you landed on", not a real back step:
   * the browser seals a cross-origin frame's history, and the only two members
   * of its `Location` we may touch are `href` and `replace`.
   */
  const onFrameLoad = useCallback(() => {
    setLoaded(true);
    frameLoads.current += 1;
    if (frameLoads.current > 1) setWandered(true);
  }, []);

  /**
   * Back to where this site was landed on. Not a history step — see above — but
   * it is the thing a visitor actually wants after following a link: the page
   * they arrived at, restored.
   */
  const backToStart = useCallback(() => {
    if (!src) return;
    // The load effect above resets the counter and the flag, so this is the
    // same path a fresh landing takes — which is exactly what we want.
    setReloadKey((n) => n + 1);
  }, [src]);

  useEffect(() => {
    if (!src) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [src, reloadKey, visit]);

  const searching = phase === 'searching';

  // A hunt can honestly take half a minute — directory mode in particular — so
  // show the clock ticking rather than a screen that looks frozen.
  useEffect(() => {
    if (!searching) {
      setElapsed(0);
      return;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.round((Date.now() - startedAt) / 1000));
    }, 500);
    return () => clearInterval(timer);
  }, [searching]);

  // The infrastructure reveal, if this landing came from the raw probe.
  const infra = site?.infra ?? null;
  // The document, if this landing came from Shadow Libraries.
  const asset = site?.asset ?? null;
  // The repository, if this landing came from GitHub.
  const repo = site?.repo ?? null;
  // The ring, if this landing came from the Webring Resurrection.
  const ring = site?.ring ?? null;
  const ringSize = ring?.members.length ?? 0;
  const infraNames = infra ? (infra.neighbours.length > 0 ? infra.neighbours : infra.hostnames) : [];

  return (
    <section className="panel viewer">
      <div className="viewer__bar">
        <div className="viewer__where">
          {site ? (
            <>
              <span className="viewer__title" title={site.title ?? site.domain}>
                {site.title ?? site.domain}
              </span>
              <span className="viewer__url">{site.url}</span>
              {site.shortUrl && (
                <span className="viewer__short" title={site.shortUrl}>
                  via {site.shortUrl.replace(/^https?:\/\//, '')}
                </span>
              )}
            </>
          ) : (
            <span className="viewer__url viewer__url--empty">
              {searching ? 'hunting…' : 'nothing stumbled yet'}
            </span>
          )}
        </div>

        <div className="viewer__stats">
          <span className={`status status--${STATUS[phase].tone}`}>
            <span className="status__dot" aria-hidden="true" />
            {STATUS[phase].label}
          </span>
          {site && (
            <>
              <span className="viewer__stat">{SOURCE_LABEL[site.source]}</span>
              <span className="viewer__stat">{site.attempts} TRIED</span>
              <span className="viewer__stat">{(site.ms / 1000).toFixed(2)}S</span>
              <span className="viewer__stat">HTTP {site.status}</span>
            </>
          )}
        </div>

        <div className="viewer__actions">
          {collection.length > 0 && (
            <Collection
              sites={collection}
              currentKey={site ? siteKey(site) : null}
              onPick={onPickCollected}
            />
          )}

          {/*
           * One slot, two jobs. Before the visitor wanders it is RELOAD; after
           * they follow a link it becomes BACK, because getting back to the
           * page you landed on is then the only thing worth offering.
           */}
          {site && site.frameable && (
            <button
              type="button"
              className="btn btn--sm"
              onClick={wandered ? backToStart : () => setReloadKey((n) => n + 1)}
              title={wandered ? 'Back to the page you landed on' : 'Reload this page'}
            >
              {wandered ? '↩ BACK' : 'RELOAD'}
            </button>
          )}

          {site && (
            <a
              className="btn btn--sm"
              href={target ?? site.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              OPEN ↗
            </a>
          )}
        </div>
      </div>

      {/*
       * The infrastructure reveal. An address has no name to put in the URL
       * bar, so the interesting part of a raw probe — the address itself, the
       * ports Shodan saw open, and the other sites on the same hardware — gets
       * a strip of its own above the canvas.
       */}
      {/*
       * The ring. A resurrected webring member is only half the find; the other
       * half is the circle it sat in, which is what the ring's own nav box used
       * to offer and what nothing on the modern web still does. So the visitor
       * gets the ring's name, the ringmaster's blurb, the position in the ring,
       * and the roster — every member a button, and PREV / NEXT / RANDOM
       * wrapping around, because a ring is a circle and always did.
       */}
      {ring && (
        <div className="ring">
          <div className="ring__head">
            <span className="ring__name">{ring.name}</span>
            <span className="ring__position">
              MEMBER {ring.index + 1} / {ringSize}
            </span>

            <span className="ring__actions">
              <button
                type="button"
                className="btn btn--sm"
                disabled={ringSize < 2}
                title="Previous site in the ring"
                onClick={() => onOpenRingMember(ring, (ring.index - 1 + ringSize) % ringSize)}
              >
                ◀ PREV
              </button>
              <button
                type="button"
                className="btn btn--sm"
                disabled={ringSize < 2}
                title="Next site in the ring"
                onClick={() => onOpenRingMember(ring, (ring.index + 1) % ringSize)}
              >
                NEXT ▶
              </button>
              <button
                type="button"
                className="btn btn--sm"
                disabled={ringSize < 2}
                title="A random member of this ring"
                onClick={() =>
                  onOpenRingMember(ring, Math.floor(Math.random() * ringSize))
                }
              >
                RANDOM
              </button>
              <a
                className="btn btn--sm"
                href={ring.homeEmbedUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="The ring's own archived front page"
              >
                RING HOME ↗
              </a>
            </span>
          </div>

          {ring.description && <p className="ring__blurb">{ring.description}</p>}

          <div className="ring__roster" role="list">
            {ring.members.map((member, index) => (
              <button
                key={member.url}
                type="button"
                role="listitem"
                className={`ring__site${index === ring.index ? ' ring__site--here' : ''}`}
                title={`${member.url}${member.description ? ` — ${member.description}` : ''}`}
                onClick={() => onOpenRingMember(ring, index)}
              >
                {member.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {repo && (
        <div className="repo">
          <span className="repo__field">
            <span className="repo__label">REPOSITORY</span>
            <a
              className="repo__name"
              href={repo.htmlUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={repo.htmlUrl}
            >
              {repo.fullName}
            </a>
          </span>

          <span className="repo__field">
            <span className="repo__label">LANGUAGE</span>
            <span className="repo__lang">{repo.language ?? 'none declared'}</span>
          </span>

          <span className="repo__field">
            <span className="repo__label">STARS</span>
            <span className="repo__stars">{repo.stars}</span>
          </span>

          {repo.archived && (
            <span className="repo__field">
              <span className="repo__archived">ARCHIVED</span>
            </span>
          )}

          <span className="repo__field repo__field--wide">
            <span className="repo__label">DESCRIPTION</span>
            <span className="repo__desc">{repo.description ?? 'no description'}</span>
          </span>
        </div>
      )}

      {asset && (
        <div className="asset">
          <span className="asset__field asset__field--wide">
            <span className="asset__label">TITLE</span>
            <span className="asset__title">{asset.title}</span>
          </span>

          <span className="asset__field">
            <span className="asset__label">FORMAT</span>
            <span className="asset__ext">.{asset.extension}</span>
          </span>

          <span className="asset__field">
            <span className="asset__label">HELD ON</span>
            <span className="asset__protocol">{asset.protocol}</span>
          </span>

          <span className="asset__field asset__field--wide">
            <span className="asset__label">DIRECT LINK</span>
            <a
              className="asset__link"
              href={asset.fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={asset.fileUrl}
            >
              {asset.fileUrl}
            </a>
          </span>
        </div>
      )}

      {infra && (
        <div className="infra">
          <span className="infra__field">
            <span className="infra__label">TARGET IP</span>
            <span className="infra__ip">{infra.ip}</span>
          </span>

          <span className="infra__field">
            <span className="infra__label">OPEN PORTS</span>
            <span className="infra__ports">
              {infra.ports.length === 0 && <span className="infra__none">none seen</span>}
              {infra.ports.map((port) => (
                <span
                  key={port}
                  className={`infra__port${
                    infra.webPorts.includes(port) ? ' infra__port--web' : ''
                  }`}
                  title={infra.webPorts.includes(port) ? 'Serves the web' : 'Shodan saw this open'}
                >
                  {port}
                </span>
              ))}
            </span>
          </span>

          <span className="infra__field infra__field--wide">
            <span className="infra__label">
              SERVER NEIGHBORS{infra.neighbours.length === 0 && infra.hostnames.length > 0 ? ' (SHODAN)' : ''}
            </span>
            <span className="infra__hosts">
              {infraNames.length === 0 && <span className="infra__none">no names resolve here</span>}
              {infraNames.slice(0, 14).map((host) => (
                <a
                  key={host}
                  className="infra__host"
                  href={`https://${host}/`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Open ${host} in a new tab`}
                >
                  {host}
                </a>
              ))}
              {infraNames.length > 14 && (
                <span className="infra__none">+{infraNames.length - 14} more</span>
              )}
            </span>
          </span>
        </div>
      )}

      <div className="viewer__stage">
        {site && src && (
          <>
            <iframe
              ref={frameRef}
              className="viewer__frame"
              title={site.domain}
              loading="eager"
              referrerPolicy="no-referrer"
              // No allow-top-navigation: a framebuster cannot hijack the app.
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              onLoad={onFrameLoad}
            />
            {!loaded && (
              <div className="viewer__veil">
                <span className="status status--live">
                  <span className="status__dot" aria-hidden="true" />
                  LOADING {site.domain}
                </span>
              </div>
            )}
          </>
        )}

        {site && !site.frameable && (
          <div className="stage-note">
            <h2 className="stage-note__title">THIS SITE REFUSES TO BE EMBEDDED</h2>
            <p className="hint">
              {site.domain} sends an <code>X-Frame-Options</code> or{' '}
              <code>frame-ancestors</code> header, so it cannot be shown inside
              wwwhatever. It is still live:
            </p>
            <p className="stage-note__links">
              <a href={target ?? site.url} target="_blank" rel="noopener noreferrer">
                OPEN {site.domain} ↗
              </a>
            </p>
            <p className="hint hint--tight">
              Press WHATEVER for a site that will play nicely.
            </p>
          </div>
        )}

        {/*
         * The raw probe's wait, as a terminal. Nothing is streamed from the
         * server yet, so these are the steps the pipeline is actually taking
         * rather than live output — but they are the real steps, in order, and
         * the clock beside them is real.
         */}
        {!site && searching && source === 'infra' && (
          <div className="stage-note">
            <h2 className="stage-note__title">
              RAW NETWORK PROBE
              {elapsed > 0 && <span className="stage-note__clock">{elapsed}S</span>}
              <span className="caret" aria-hidden="true" />
            </h2>
            <pre className="terminal">
{`$ draw public IPv4 (private ranges filtered)
$ internetdb.shodan.io/<ip>      \u2192 ports 80 / 443 ?
$ 404 no information available    \u2192 loop, draw another
$ api.hackertarget.com/reverseiplookup/<ip>
$ filter wildcard farms, parking, boilerplate
$ \u2026`}
            </pre>
            <p className="hint">
              Most addresses are unknown to Shodan, so the draw loops until one
              answers with a name attached. Each lookup gives up after two
              seconds rather than hanging the sweep.
            </p>
          </div>
        )}

        {!site && searching && source !== 'infra' && (
          <div className="stage-note">
            <h2 className="stage-note__title">
              {tab === 'legacy' ? 'RAISING THE ARCHIVED WEB' : 'HUNTING FOR A LIVE SITE'}
              {elapsed > 0 && <span className="stage-note__clock">{elapsed}S</span>}
              <span className="caret" aria-hidden="true" />
            </h2>
            <p className="hint">
              {tab === 'legacy'
                ? 'Drawing a ring that went dark, resolving its members to the snapshots that still hold them, and waiting for one to answer.'
                : 'Inventing candidates, checking their DNS, and knocking on the door. The first one that answers and passes the filters lands here.'}
            </p>
          </div>
        )}

        {!site && !searching && phase === 'error' && (
          <div className="stage-note">
            <h2 className="stage-note__title stage-note__title--bad">{error ?? 'NO LUCK'}</h2>
            <p className="hint">
              The random space is unkind sometimes. Try again, or loosen the
              filters in OPTIONS.
            </p>
            <p className="stage-note__links">
              <button type="button" className="btn" onClick={onRetry}>
                WHATEVER, AGAIN
              </button>
            </p>
          </div>
        )}

        {!site && !searching && phase === 'idle' && (
          <div className="stage-note">
            <div className="stage-note__art" aria-hidden="true">
              ?
            </div>
            <h2 className="stage-note__title">PRESS {tab === 'legacy' ? 'EXHUME' : 'WHATEVER'}</h2>
            <p className="hint">
              {tab === 'legacy'
                ? 'A page the web forgot will be raised from the Internet Archive and rendered right here — a 1998 fan shrine, a webring that stopped turning, a dead host\u2019s last surviving tenant.'
                : 'A random live website will be found and rendered right here — no new tabs, no bookmarks, no idea what you are about to see.'}
            </p>
          </div>
        )}

        {slow && !loaded && site && site.frameable && (
          <div className="viewer__slow">
            <span className="status status--error">
              <span className="status__dot" aria-hidden="true" />
              TAKING A WHILE
            </span>
            <a href={target ?? site.url} target="_blank" rel="noopener noreferrer">
              open {site.domain} in a tab instead ↗
            </a>
          </div>
        )}
      </div>
    </section>
  );
}

/** The status pill in the viewer bar, per phase. */
const STATUS: Record<Phase, { label: string; tone: 'idle' | 'live' | 'error' }> = {
  idle: { label: 'READY', tone: 'idle' },
  searching: { label: 'HUNTING', tone: 'idle' },
  live: { label: 'LANDED', tone: 'live' },
  error: { label: 'NO LUCK', tone: 'error' },
};
