'use client';

import { useState } from 'react';
import type { SourceAvailability, SourceStatus, StumbleSettings, Tally } from '@/lib/hunt';

/** The bare host of a URL, for a link label. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  settings: StumbleSettings;
  onChange: (next: StumbleSettings) => void;
  /** Rejection counts from the last search, or null before one. */
  tally: Tally | null;
  /** True while a search is running, which locks the controls. */
  busy: boolean;
  /** Which sources have the credentials they need. Null until it is known. */
  availability: SourceAvailability | null;
}

/**
 * The left rail: where the user decides what "random" means.
 *
 * Retracts to a narrow spine so the embedded site gets the width back. What a
 * control *does* is the server's business — this only carries the settings, and
 * mirrors back the rejection counts so the filters are visibly doing something.
 */
export function Sidebar({ collapsed, onToggle, settings, onChange, tally, busy, availability }: SidebarProps) {
  const { source, tab } = settings;
  // The "how do I add a key" panel, opened by the (?) next to the warning. One
  // at a time is enough: only one source can be selected.
  const [helpOpen, setHelpOpen] = useState(false);
  // Until the server answers, assume a source works rather than warning about it.
  const searchStatus = (id: 'brave' | 'mojeek') => availability?.search[id] ?? null;
  // The live web, ordinary or re-lit: both tabs share the same source list.
  const onLive = tab === 'default' || tab === 'esoteric';

  const set = (patch: Partial<StumbleSettings>) => {
    onChange({ ...settings, ...patch });
    setHelpOpen(false);
  };

  // The keyless warning is shown only for the selected source, and only when the
  // server says it has no key. Everywhere else it would cost a line of height on
  // a rail that is already the tightest thing on screen.
  const missingKey: SourceStatus | null =
    (source === 'brave' || source === 'mojeek') && searchStatus(source)?.ready === false
      ? (searchStatus(source) as SourceStatus)
      : null;
  // OBSCURA is keyless in a different way: it has no key of its own, but it is
  // useless without at least one search engine behind it.
  const obscuraKeyless = source === 'obscura' && availability !== null && !availability.obscura;

  return (
    <aside className={`panel sidebar${collapsed ? ' sidebar--collapsed' : ''}`}>
      <button
        type="button"
        className="sidebar__handle"
        onClick={onToggle}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expand options' : 'Collapse options'}
        title={collapsed ? 'Expand options' : 'Collapse options'}
      >
        {collapsed ? '▶' : '◀'}
      </button>

      {collapsed ? (
        <span className="sidebar__rail" aria-hidden="true">
          OPTIONS
        </span>
      ) : (
        <div className="sidebar__body">
          <h2 className="card__title">SOURCE</h2>
          <div className="divider" />

          {onLive && (
            <>
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'commoncrawl'}
                  disabled={busy}
                  onChange={() => set({ source: 'commoncrawl' })}
                />
                <span className="opt__label">COMMON CRAWL</span>
              </label>

              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'construct'}
                  disabled={busy}
                  onChange={() => set({ source: 'construct' })}
                />
                <span className="opt__label">CONSTRUCT RANDOM DOMAIN</span>
              </label>

              {/* The dial only means anything for invented names, so it lives under
                  the option that owns it rather than in a section of its own. */}
              {source === 'construct' && (
                <label className="slider">
                  <span className="slider__top">
                    <span className="slider__name">RANDOMNESS</span>
                    <span className="slider__value">{settings.randomness}</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={settings.randomness}
                    disabled={busy}
                    onChange={(event) => set({ randomness: Number(event.target.value) })}
                    aria-label="Randomness"
                  />
                  <span className="slider__note">{randomnessNote(settings.randomness)}</span>
                </label>
              )}

              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'shortener'}
                  disabled={busy}
                  onChange={() => set({ source: 'shortener' })}
                />
                <span className="opt__label">URL SHORTENERS</span>
              </label>

              {/* Fourth of the source list, and the only one whose label is not a
                  flat colour: FUN is the pointless one, and says so. */}
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'fun'}
                  disabled={busy}
                  onChange={() => set({ source: 'fun' })}
                />
                <span className="opt__label rainbow">FUN</span>
              </label>

              {/* The neighbor jumper, which needs no key and no crawl index — only
                  the rings themselves. */}
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'webring'}
                  disabled={busy}
                  onChange={() => set({ source: 'webring' })}
                />
                <span className="opt__label">WEBRING NEIGHBOR JUMPER</span>
              </label>

              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'subnet'}
                  disabled={busy}
                  onChange={() => set({ source: 'subnet' })}
                />
                <span className="opt__label">HTTP SUBNET SCANNER</span>
              </label>

              {/* The scanner's baseline, like the randomness dial: it belongs to one
                  source, so it only exists while that source is selected. */}
              {source === 'subnet' && (
                <label className="baseline">
                  <span className="baseline__top">
                    <span className="baseline__name">BASELINE IP</span>
                    <span className="baseline__value">
                      {settings.subnet.trim() ? '' : 'RANDOM BLOCK'}
                    </span>
                  </span>
                  <input
                    type="text"
                    className="field__input"
                    value={settings.subnet}
                    disabled={busy}
                    placeholder="104.131.0.0/16"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) => set({ subnet: event.target.value })}
                    aria-label="Baseline IP address or block"
                    aria-invalid={!baselineOk(settings.subnet)}
                  />
                  <span className={`baseline__note${baselineOk(settings.subnet) ? '' : ' baseline__note--bad'}`}>
                    {settings.subnet.trim() && !baselineOk(settings.subnet)
                      ? 'Not an IPv4 address or block.'
                      : 'Empty scans a known legacy hosting block.'}
                  </span>
                </label>
              )}

              {/* The harvester: its whole promise is a raw file tree, and the strict
                  `Index of /` gate is applied server-side, so there is nothing to
                  configure here. */}
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'opendir'}
                  disabled={busy}
                  onChange={() => set({ source: 'opendir' })}
                />
                <span className="opt__label">OPEN DIRECTORY HARVESTER</span>
              </label>

              {/* The raw probe: addresses instead of names, and the reveal is the
                  widget above the canvas rather than the page itself. */}
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'infra'}
                  disabled={busy}
                  onChange={() => set({ source: 'infra' })}
                />
                <span className="opt__label">RAW INFRASTRUCTURE PROBE</span>
              </label>

              {/* Shadow Libraries: documents instead of pages. A research concept
                  is drawn from a hardcoded list and put to a catalogue — an IPFS
                  gateway, the archive's file API, Project Gutenberg — and the
                  record comes back unpacked into a title, an extension and a
                  direct link. The reveal is a strip above the canvas. */}
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'shadow'}
                  disabled={busy}
                  onChange={() => set({ source: 'shadow' })}
                />
                <span className="opt__label">SHADOW LIBRARIES</span>
              </label>

              {/* GitHub: the web's source code. A blind draw — a concept, a query
                  shape, a page and a sort order each picked at random — against the
                  search API, landing on the repository's file listing, because
                  github.com refuses to be framed. */}
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'github'}
                  disabled={busy}
                  onChange={() => set({ source: 'github' })}
                />
                <span className="opt__label">GITHUB</span>
              </label>

              {/* The keyed search sources, last of the flat list: each needs an API
                  key, and warns under its own option when the key is missing. */}
              {SEARCH_SOURCES.map((id) => (
                <label key={id} className="opt">
                  <input
                    type="radio"
                    name="source"
                    checked={source === id}
                    disabled={busy}
                    onChange={() => set({ source: id })}
                  />
                  <span className="opt__label">{SEARCH_LABEL[id]}</span>
                </label>
              ))}

              {/* OBSCURA: not another engine but a merger of the keyed ones —
                  the same random phrase asked of every configured engine at
                  once, with the pages only one of them knew about handed out
                  first. Those lonely results are usually the interesting ones. */}
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'obscura'}
                  disabled={busy}
                  onChange={() => set({ source: 'obscura' })}
                />
                <span className="opt__label">OBSCURA</span>
              </label>
              {source === 'obscura' && (
                <p className="hint hint--tight opt__note">
                  Combines several search engines and gives higher weight to results
                  appearing in only one engine. Those are often the interesting ones.
                </p>
              )}

              {missingKey && (
                <p className="keyless">
                  <span className="keyless__bad">NO API KEY DETECTED</span>
                  <button
                    type="button"
                    className="keyless__help"
                    aria-expanded={helpOpen}
                    aria-label={helpOpen ? 'Hide API key instructions' : 'How do I add an API key?'}
                    title={helpOpen ? 'Hide' : 'How do I add an API key?'}
                    onClick={() => setHelpOpen((open) => !open)}
                  >
                    (?)
                  </button>
                </p>
              )}

              {missingKey && helpOpen && (
                <div className="keyless__body">
                  <p className="hint hint--tight">
                    Put <code>{missingKey.keyEnv}</code> in <code>.env.local</code> at
                    the project root, then restart the dev server:
                  </p>
                  <pre className="keyless__snippet">{missingKey.keyEnv}=your-key</pre>
                  <p className="hint hint--tight">
                    Get one at{' '}
                    <a href={missingKey.signup} target="_blank" rel="noopener noreferrer">
                      {hostOf(missingKey.signup)} ↗
                    </a>
                    . <code>.env.local</code> is git-ignored, so the key stays local.
                  </p>
                </div>
              )}

              {obscuraKeyless && (
                <p className="keyless">
                  <span className="keyless__bad">NO SEARCH KEY DETECTED</span>
                  <button
                    type="button"
                    className="keyless__help"
                    aria-expanded={helpOpen}
                    aria-label={helpOpen ? 'Hide API key instructions' : 'How do I add an API key?'}
                    title={helpOpen ? 'Hide' : 'How do I add an API key?'}
                    onClick={() => setHelpOpen((open) => !open)}
                  >
                    (?)
                  </button>
                </p>
              )}

              {obscuraKeyless && helpOpen && availability && (
                <div className="keyless__body">
                  <p className="hint hint--tight">
                    Obscura merges the search engines, so it needs at least one of
                    them. Put <code>BRAVE_SEARCH_API_KEY</code> or{' '}
                    <code>MOJEEK_API_KEY</code> in <code>.env.local</code> at the
                    project root, then restart the dev server:
                  </p>
                  <pre className="keyless__snippet">BRAVE_SEARCH_API_KEY=your-key</pre>
                  <p className="hint hint--tight">
                    Get one at{' '}
                    <a href={availability.search.brave.signup} target="_blank" rel="noopener noreferrer">
                      {hostOf(availability.search.brave.signup)} ↗
                    </a>{' '}
                    or{' '}
                    <a href={availability.search.mojeek.signup} target="_blank" rel="noopener noreferrer">
                      {hostOf(availability.search.mojeek.signup)} ↗
                    </a>
                    .
                  </p>
                </div>
              )}

              {/* The occult vault: shown only on the ESOTERIC tab, which is what
                  puts the strategy interception in place. There is nothing left
                  to switch — selecting the tab is the switch. Three of these
                  reach whole corpora — the hand-verified grimoire texts, the
                  Internet Archive's occult collections, and the dead occult sites
                  the Wayback Machine still remembers. The rest are live occult
                  archives, each its own pick: hermetics.org, the Alchemy Website,
                  the Alchemy Lab, the Avesta, IAPSOP's periodicals, Yogebooks,
                  Thelemapedia, Hermetic Kabbalah and Aeclectic Tarot. No general
                  repositories here: every source is only about the subject. */}
              {tab === 'esoteric' && (
                <>
                  <div className="divider" />
                  <p className="card__title esoteric__group">ESOTERIC VAULT</p>
                  {ESOTERIC_SOURCES.map((id) => (
                    <label key={id} className="opt">
                      <input
                        type="radio"
                        name="source"
                        checked={source === id}
                        disabled={busy}
                        onChange={() => set({ source: id })}
                      />
                      <span className="opt__label">{ESOTERIC_LABEL[id]}</span>
                    </label>
                  ))}
                </>
              )}
            </>
          )}

          {tab === 'legacy' && (
            <>
              <label className="opt">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'archive'}
                  disabled={busy}
                  onChange={() => set({ source: 'archive' })}
                />
                <span className="opt__label">ARCHIVED SITES</span>
              </label>

              {/* Two years, and nothing else: the archive source's only setting. */}
              {source === 'archive' && (
                <label className="years">
                  <span className="years__top">
                    <span className="years__name">DATE RANGE</span>
                    <span className="years__value" />
                  </span>
                  <span className="years__row">
                    <input
                      type="number"
                      className="field__input"
                      value={settings.archiveFrom}
                      disabled={busy}
                      min={1996}
                      max={thisYear()}
                      onChange={(event) => set({ archiveFrom: readYear(event.target.value, settings.archiveFrom) })}
                      aria-label="From year"
                      aria-invalid={!yearsOk(settings.archiveFrom, settings.archiveTo)}
                    />
                    <span className="years__dash">–</span>
                    <input
                      type="number"
                      className="field__input"
                      value={settings.archiveTo}
                      disabled={busy}
                      min={1996}
                      max={thisYear()}
                      onChange={(event) => set({ archiveTo: readYear(event.target.value, settings.archiveTo) })}
                      aria-label="To year"
                      aria-invalid={!yearsOk(settings.archiveFrom, settings.archiveTo)}
                    />
                  </span>
                  <span
                    className={`years__note${yearsOk(settings.archiveFrom, settings.archiveTo) ? '' : ' years__note--bad'}`}
                  >
                    {yearsOk(settings.archiveFrom, settings.archiveTo)
                      ? 'Wayback captures from a lost decade.'
                      : 'Years run 1996 to this one, earliest first.'}
                  </span>
                </label>
              )}

                  {/* Webring Resurrection: a member of a ring that no longer exists,
                      replayed from a snapshot the directory already resolved — and
                      the whole ring carried along, so the dead loop gets its nav
                      box back. */}
                  <label className="opt">
                    <input
                      type="radio"
                      name="source"
                      checked={source === 'resurrection'}
                      disabled={busy}
                      onChange={() => set({ source: 'resurrection' })}
                    />
                    <span className="opt__label">WEBRING RESURRECTION</span>
                  </label>
                  {source === 'resurrection' && (
                    <p className="hint hint--tight opt__note">
                      A ring that went dark, raised again from the Internet Archive —
                      roster and all, so PREV, NEXT and RANDOM still work.
                    </p>
                  )}
            </>
          )}

          <div className="divider" />

          <h2 className="card__title">FILTERS</h2>
          <div className="divider" />

          <label className="opt">
            <input
              type="checkbox"
              checked={settings.blockErrors}
              disabled={busy}
              onChange={(event) => set({ blockErrors: event.target.checked })}
            />
            <span className="opt__label">BLOCK 403/404</span>
          </label>

          <label className="opt">
            <input
              type="checkbox"
              checked={settings.blockParking}
              disabled={busy}
              onChange={(event) => set({ blockParking: event.target.checked })}
            />
            <span className="opt__label">BLOCK PARKING PAGES</span>
          </label>

          {/* Two filters only the live sources have a use for. A resurrection
              candidate is one specific page at one specific address, and an
              archive candidate is drawn from a whole host's tree — neither has
              a front door to skip past or an accidental listing to aim at, so
              both are live-tab filters rather than shared ones. */}
          {onLive && (
            <>
              <label className="opt">
                <input
                  type="checkbox"
                  checked={settings.directoryOnly}
                  disabled={busy}
                  onChange={(event) => set({ directoryOnly: event.target.checked })}
                />
                <span className="opt__label">DIRECTORY MODE</span>
              </label>

              {/* The deep hunt is a filter, not a source: it changes what every
                  other picker is allowed to hand back. */}
              <label className="opt">
                <input
                  type="checkbox"
                  checked={settings.deepen}
                  disabled={busy}
                  onChange={(event) => set({ deepen: event.target.checked })}
                />
                <span className="opt__label">FORCE DEEP SUBDIRECTORY HUNT</span>
              </label>
              {settings.deepen && (
                <p className="hint hint--tight opt__note">
                  No front doors. {DEEPEN_EXEMPT_NOTE}
                </p>
              )}
            </>
          )}

          <div className="divider" />

          <h2 className="card__title">REJECTED</h2>
          <div className="divider" />
          <dl className="tally">
            <TallyRow label="NO DNS" value={tally?.dns} />
            <TallyRow label="NOT 2XX" value={tally?.http} />
            <TallyRow label="CAN'T FRAME" value={tally?.framing} />
            <TallyRow label="ERROR PAGE" value={tally?.errorPage} />
            <TallyRow label="PARKED" value={tally?.parking} />
            <TallyRow label="NOT A DIR" value={tally?.directory} />
            <TallyRow label="DEAD SLUG" value={tally?.short} />
            <TallyRow label="NO SUBDIR" value={tally?.deep} />
          </dl>
        </div>
      )}
    </aside>
  );
}

function TallyRow({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="tally__row">
      <dt>{label}</dt>
      <dd>{value ?? 0}</dd>
    </div>
  );
}

/** The keyed sources, in the order the sidebar lists them. */
const SEARCH_SOURCES = ['brave', 'mojeek'] as const;

/** Display names for the search sources. */
const SEARCH_LABEL: Record<(typeof SEARCH_SOURCES)[number], string> = {
  brave: 'BRAVE SEARCH API',
  mojeek: 'MOJEEK',
};

/**
 * The esoteric sources, in the order the vault lists them.
 *
 * Three reach corpora (the grimoire texts, the Internet Archive, the archive's
 * resurrected dead); the rest are the live occult repositories the registry in
 * `lib/esoteric.ts` knows how to draw from. Every id here is a source that is
 * only about the occult — no general text, image or catalogue repository. The
 * comment on the vault block in the JSX carries the same list.
 */
const ESOTERIC_SOURCES = [
  'grimoire',
  'ia',
  'wayback',
  'hermetics',
  'alchemyweb',
  'alchemylab',
  'avesta',
  'iapsop',
  'yogabooks',
  'thelema',
  'kabbalah',
  'tarot',
] as const;

/** Display names for the esoteric sources. */
const ESOTERIC_LABEL: Record<(typeof ESOTERIC_SOURCES)[number], string> = {
  grimoire: 'GRIMOIRE CORPUS',
  ia: 'INTERNET ARCHIVE OCCULT',
  wayback: 'RESURRECTED OCCULT',
  hermetics: 'HERMETICS.ORG',
  alchemyweb: 'THE ALCHEMY WEBSITE',
  alchemylab: 'THE ALCHEMY LAB',
  avesta: 'AVESTA',
  iapsop: 'OCCULT PERIODICALS',
  yogabooks: 'YOGABOOKS',
  thelema: 'THELEMAPEDIA',
  kabbalah: 'HERMETIC KABBALAH',
  tarot: 'AECLECTIC TAROT',
};

/** The one caveat the deep hunt needs to say out loud, in the rail itself. */
const DEEPEN_EXEMPT_NOTE = 'Archived and esoteric sources already dig the whole tree.';

/** The last year the archive can hold anything for. */
function thisYear(): number {
  return new Date().getFullYear();
}

/**
 * A year from a number input, ignoring an empty one rather than reading it as 0
 * — clearing the field mid-edit should not blank the setting.
 */
function readYear(value: string, fallback: number): number {
  if (value.trim() === '') return fallback;
  const year = Number(value);
  return Number.isFinite(year) ? Math.trunc(year) : fallback;
}

/**
 * Is the archive range usable? Kept as a note rather than a clamp: clamping
 * while someone is typing "2005" would rewrite it at "2". The server clamps.
 */
function yearsOk(from: number, to: number): boolean {
  return (
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from >= 1996 &&
    to <= thisYear() &&
    from <= to
  );
}

/**
 * Does the baseline read as an IPv4 address or block? Empty does (it means
 * "pick one"), so the field only ever turns red on something that was typed.
 * The server checks again — this is so the typo is visible before a sweep.
 */
function baselineOk(value: string): boolean {
  const raw = value.trim();
  if (!raw) return true;

  const [address, prefix] = raw.split('/');
  const octets = (address ?? '').split('.');
  if (octets.length !== 4) return false;
  if (octets.some((octet) => !/^\d{1,3}$/.test(octet) || Number(octet) > 255)) return false;

  if (prefix === undefined) return true;
  return /^\d{1,2}$/.test(prefix) && Number(prefix) >= 8 && Number(prefix) <= 32;
}

/** A plain-language read of where the randomness dial currently sits. */
function randomnessNote(value: number): string {
  if (value < 15) return 'Plain words on .com.';
  if (value < 40) return 'Common suffixes, single words.';
  if (value < 70) return 'Two words welded, trailing digits.';
  return 'Invented letter/number strings.';
}
