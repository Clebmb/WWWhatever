'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  fetchAvailability,
  hunt,
  siteKey,
  TAB_DEFAULT_SOURCE,
  TAB_SOURCES,
  type Landed,
  type Source,
  type SourceAvailability,
  type StumbleSettings,
  type Tab,
  type Tally,
} from '@/lib/hunt';
import type { ResurrectedRing } from '@/lib/resurrection';
import { Delve } from './Delve';
import { Sidebar } from './Sidebar';
import { TabSelect } from './TabSelect';
import { Viewer, type Phase } from './Viewer';

/** What the URL bar shows before anything has been stumbled. */
const PLACEHOLDER = 'www.com';

/** How many landed sites the back/forward trail remembers. */
const TRAIL_LIMIT = 40;

/**
 * How many collected sites the COLLECTED menu remembers. Far larger than the
 * trail, because the trail is a cursor a new hunt can abandon while this is
 * meant to keep everything the session has found.
 */
const COLLECTION_LIMIT = 200;

/** What each tab is for, said plainly enough to sit under its name. */
const TAB_TITLE: Record<Tab, string> = {
  default: 'The web as it is now',
  esoteric: 'The live web, re-lit — occult text archives and the esoteric vault',
  legacy: 'The web as it was — archived sites and resurrected webrings',
  delve: 'Rabbit holes — tools that dig deeper than a stumble',
};

/** The sites walked through, and where in them we currently are. */
interface Trail {
  stack: Landed[];
  index: number;
}

/**
 * The app shell: a top bar that never moves, a retractable options rail on the
 * left, and the canvas that shows wherever you landed.
 *
 * The top bar also owns the tab strip. The two sections are the same machine
 * pointed at different webs — LIVE at the one that answers today, LEGACY at the
 * one the Internet Archive keeps — and the strip is here rather than in the
 * rail because it changes what the rail is *for*, and because the rail can be
 * retracted to a spine.
 */
export function Stumbler() {
  const [settings, setSettings] = useState<StumbleSettings>(DEFAULT_SETTINGS);
  const [collapsed, setCollapsed] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  // Landing somewhere pushes onto the trail; BACK and FORWARD just move the
  // cursor along it. The embedded pages are cross-origin, so their own history
  // is not ours to read — this is the history wwwhatever can actually offer.
  const [trail, setTrail] = useState<Trail>({ stack: [], index: -1 });
  // Everything gathered this session, in the order it was stumbled. The trail
  // above is a cursor a fresh hunt can abandon; this never drops a site that
  // was not pushed out by COLLECTION_LIMIT, which is what the COLLECTED menu
  // reads. Re-stumbling a site moves it back to the front rather than doubling
  // it.
  const [collection, setCollection] = useState<Landed[]>([]);
  // Bumped on every landing. The canvas reloads on a change of URL, but picking
  // the site that is already showing yields the same URL — this is what tells
  // it to fetch again regardless.
  const [visit, setVisit] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // The wordmark and the UNLOCK label glitch for about a second when esoteric
  // knowledge is switched on — a deliberate tell that the tool has changed its
  // footing, not an accident of rendering.
  const [esotericGlitch, setEsotericGlitch] = useState(false);
  const wasEsoteric = useRef(false);
  // Each tab remembers the source it was last on, so flipping to LEGACY and
  // back does not quietly reset the rail. Kept in a ref rather than in the
  // settings: the tab's own memory is not a setting the server needs to hear.
  const lastSource = useRef<Record<Tab, Source>>({
    default: TAB_DEFAULT_SOURCE.default,
    esoteric: TAB_DEFAULT_SOURCE.esoteric,
    legacy: TAB_DEFAULT_SOURCE.legacy,
    delve: TAB_DEFAULT_SOURCE.delve,
  });
  // What the DELVE tab is doing, so the top bar can say it instead of showing a
  // stale URL from whichever tab was last used to stumble.
  const [delveStatus, setDelveStatus] = useState('');

  const site = trail.index >= 0 ? trail.stack[trail.index] : null;
  // Kept separately: a failed search still has rejections worth showing.
  const [tally, setTally] = useState<Tally | null>(null);
  // Which keyed sources are configured, so the sidebar can grey out the rest.
  const [availability, setAvailability] = useState<SourceAvailability | null>(null);
  const tab = settings.tab;

  useEffect(() => {
    let live = true;
    void fetchAvailability().then((answer) => {
      if (live) setAvailability(answer);
    });
    return () => {
      live = false;
    };
  }, []);

  // Remember where each tab was left, so the tab strip is not destructive.
  useEffect(() => {
    lastSource.current[settings.tab] = settings.source;
  }, [settings.tab, settings.source]);

  useEffect(() => {
    const esoteric = settings.tab === 'esoteric';
    if (esoteric && !wasEsoteric.current) {
      setEsotericGlitch(true);
      const timer = setTimeout(() => setEsotericGlitch(false), 1_100);
      wasEsoteric.current = true;
      return () => clearTimeout(timer);
    }
    if (!esoteric) wasEsoteric.current = false;
    return undefined;
  }, [settings.tab]);

  // A ref, not the phase state: two clicks in the same tick would both read a
  // stale `phase` and start two hunts.
  const busy = useRef(false);

  /** Put a site on the canvas, abandoning whatever was ahead of it. */
  const pushSite = useCallback((landed: Landed) => {
    setTrail((prev) => {
      // Going back and then hunting again abandons the forward branch.
      const stack = [...prev.stack.slice(0, prev.index + 1), landed];
      const capped = stack.length > TRAIL_LIMIT ? stack.slice(stack.length - TRAIL_LIMIT) : stack;
      return { stack: capped, index: capped.length - 1 };
    });
    setCollection((prev) => {
      const key = siteKey(landed);
      const without = prev.filter((item) => siteKey(item) !== key);
      const next = [...without, landed];
      return next.length > COLLECTION_LIMIT ? next.slice(next.length - COLLECTION_LIMIT) : next;
    });
    setVisit((n) => n + 1);
    setPhase('live');
    setError(null);
  }, []);

  const handleWhatever = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;

    setPhase('searching');
    setError(null);

    const outcome = await hunt(settings);
    setTally(outcome.tally);

    if (outcome.site) {
      pushSite(outcome.site);
    } else {
      setError(outcome.error ?? 'something went wrong');
      setPhase('error');
    }

    busy.current = false;
  }, [settings, pushSite]);

  /**
   * Flip between the live web and the archived one.
   *
   * The two tabs do not share a source list, so a source from the tab being
   * left would leave the rail with nothing checked. The target tab's own last
   * source is restored when it still exists, and its default when it does not.
   */
  const switchTab = useCallback((next: Tab) => {
    setSettings((prev) => {
      if (prev.tab === next) return prev;
      const remembered = lastSource.current[next];
      const source = TAB_SOURCES[next].includes(remembered) ? remembered : TAB_DEFAULT_SOURCE[next];
      return { ...prev, tab: next, source };
    });
  }, []);

  // Enter anywhere is the same as pressing WHATEVER — everywhere but DELVE,
  // whose tools own their own inputs and their own keys.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat) return;
      if (settings.tab === 'delve') return;
      event.preventDefault();
      void handleWhatever();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleWhatever, settings.tab]);

  const searching = phase === 'searching';

  /**
   * Walk to another member of the ring already on the canvas.
   *
   * This is what makes the resurrection a tool rather than a source: a landing
   * carries the whole roster with it, each member with the snapshot that holds
   * it, so PREV, NEXT, RANDOM and the list are all a local move between sites
   * wwwhatever has already been given. Nothing is asked of the archive a second
   * time, and a ring the visitor is halfway through does not have to be
   * re-drawn.
   */
  const openRingMember = useCallback(
    (ring: ResurrectedRing, index: number) => {
      const member = ring.members[index];
      if (!member) return;

      let domain = member.url;
      try {
        domain = new URL(member.url).hostname;
      } catch {
        /* an address that will not parse is still the address it had */
      }

      pushSite({
        domain,
        url: member.url,
        status: 200,
        scheme: member.url.startsWith('http://') ? 'http' : 'https',
        frameable: true,
        source: 'resurrection',
        title: member.name || null,
        shortUrl: null,
        embedUrl: member.embedUrl,
        infra: null,
        asset: null,
        repo: null,
        ring: { ...ring, index },
        attempts: 0,
        ms: 0,
        tally: null,
      });
    },
    [pushSite],
  );

  const action = tab === 'legacy' ? 'EXHUME' : 'WHATEVER';
  // The ESOTERIC tab is a change of footing, not a filter: it re-lights the
  // whole instrument, so the class that does it hangs off the tab itself.
  const esoteric = tab === 'esoteric';

  return (
    <div
      className={`app${esoteric ? ' app--esoteric' : ''}${
        esotericGlitch ? ' app--glitch' : ''
      }`}
    >
      <header className="panel bar">
        <div className="bar__left">
          <span className="wordmark">WWWHATEVER</span>

          {/* The sections of the reliquary: the default live web, the same
              thing re-lit for esoteric material, and the archived web.
              Switching is a change of errand, so it is kept in the chrome that
              never moves rather than in the rail that can be retracted. */}
          <TabSelect
            current={tab}
            titles={TAB_TITLE}
            disabled={searching}
            onSelect={switchTab}
          />
        </div>

        <div className="bar__center">
          <div className="urlbar inset" role="status" aria-live="polite">
            <span className="urlbar__scheme">
              {tab === 'delve' ? '' : site ? `${site.scheme}://` : 'https://'}
            </span>
            <span
              className={`urlbar__host${
                tab === 'delve' ? '' : site ? '' : ' urlbar__host--empty'
              }`}
            >
              {tab === 'delve' ? delveStatus || 'mariana' : site ? site.domain : PLACEHOLDER}
            </span>
            {searching && <span className="caret" aria-hidden="true" />}
          </div>
        </div>

        <div className="bar__right">
          {/* DELVE is not a stumble: its tools carry their own button, so the
              top bar's action slot is left empty rather than offering a
              WHATEVER that would hunt behind the tool's back. */}
          {tab !== 'delve' && (
            <button
              type="button"
              className="btn"
              onClick={() => void handleWhatever()}
              disabled={searching}
              title={tab === 'legacy' ? 'Raise something from the archive' : 'Find a random live site'}
            >
              {searching ? (tab === 'legacy' ? 'DIGGING…' : 'HUNTING…') : action}
            </button>
          )}
        </div>
      </header>

      <div className="workspace">
        {tab === 'delve' ? (
          <Delve onStatus={setDelveStatus} />
        ) : (
          <>
            <Sidebar
              collapsed={collapsed}
              onToggle={() => setCollapsed((value) => !value)}
              settings={settings}
              onChange={setSettings}
              tally={tally}
              busy={searching}
              availability={availability}
            />
            <Viewer
              site={site}
              phase={phase}
              source={settings.source}
              tab={tab}
              error={error}
              onRetry={() => void handleWhatever()}
              collection={collection}
              onPickCollected={pushSite}
              visit={visit}
              onOpenRingMember={openRingMember}
            />
          </>
        )}
      </div>
    </div>
  );
}
