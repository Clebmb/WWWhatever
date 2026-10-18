import { LEGACY_WEB_ROOTS } from './esoteric';

/**
 * archive — the Archived Sites source, over the Internet Archive's CDX API.
 *
 * The Wayback Machine remembers pages that no longer exist anywhere else, and it
 * publishes the index of what it remembers: the CDX API. Pointed at a hosting
 * service from the web's first decade and filtered to `statuscode:200`, it
 * becomes a time machine — the personal homepages, fan shrines and FrontPage
 * fanfares that the free hosts of 1996–2005 handed out by the million.
 *
 * Those hosts are the seed. A random era host (`geocities.com`,
 * `members.aol.com`, `angelfire.com`, …) is queried with a wildcard —
 * `url=<host>/*` under `matchType=domain`, which covers their subdomains too —
 * inside a random three-month window of the user's date range, keeping only
 * captures that were `text/html` and answered `200` at the time. That is a
 * genuinely random page from a genuinely lost decade.
 *
 * What is drawn is the *archive*, not the surviving site, so every landing is a
 * page as it looked then: the candidate URL is replayed through the Wayback
 * Machine with the `id_` flag, which serves the archived bytes with no toolbar
 * bolted on. The viewer keeps the original address in the URL bar and puts the
 * replay on the canvas (see `LiveSite.embedUrl`), and the ordinary gates still
 * apply — the replay has to be reachable, frameable, and not an error page
 * before anyone sees it.
 *
 * The CDX endpoint is strictly rate limited — bursts get a 429 in seconds — so
 * queries are serialised behind a promise-chain gate and the results are
 * buffered, which means one query serves many sweeps. Every failure is soft: a
 * 429 reads as "no candidates this round" rather than a crash.
 */

/** How long the drawn buffer is trusted (ms). */
const BUFFER_TTL_MS = 3 * 60 * 1000;
/** Minimum gap between two CDX queries (ms). The endpoint 429s much sooner. */
const MIN_QUERY_INTERVAL_MS = 6_000;
/** How long to stop querying after a 429 (ms). */
const COOLDOWN_MS = 45_000;
/** Per-request timeout (ms). */
const REQUEST_TIMEOUT_MS = 25_000;
/** How many records one query asks for. Big, because queries are the scarce thing. */
const PER_QUERY = 200;
/** How many months of the date range one query looks at. */
const WINDOW_MONTHS = 3;
/** A refill that yields less than this is retried once, against another host. */
const SPARSE = 8;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** Where the two halves live. Overridable so a fixture can stand in for a test. */
const CDX_ROOT = process.env.ARCHIVE_CDX_ROOT ?? 'https://web.archive.org/cdx/search/cdx';
const REPLAY_ROOT = process.env.ARCHIVE_REPLAY_ROOT ?? 'https://web.archive.org/web';

/**
 * A seed: a host whose pages are worth remembering.
 *
 * Chosen for *volume* — each one handed out pages to hundreds of thousands of
 * ordinary people, so a wildcard query in any month of any year is a crowded
 * room rather than an empty one. Most of the sites are gone; that is the point
 * of asking the archive instead of the web.
 */
interface Seed {
  host: string;
  /**
   * Whether this seed is one of the esoteric text roots rather than a free
   * host. Those are single sites with their own deep trees, so they are queried
   * with `matchType=prefix` (everything under the host) and their pages are
   * allowed to be plain text, since that is what a text archive serves.
   */
  esoteric?: boolean;
  /**
   * Whether members lived under the bare host as well as under subdomains.
   *
   * Geocities gave everyone a directory on `www.geocities.com`, so the bare host
   * is where its people are. Virtual Avenue gave everyone a subdomain, so the
   * bare host is the company's own marketing — and "Virtual Avenue - Free
   * Virtual Domain Hosting" is a page nobody stumbled onto on purpose.
   */
  sharedRoot: boolean;
}

const ERA_HOSTS: readonly Seed[] = [
  // Yahoo! Geocities — the archetype, closed in 2009. Members at /Area51/als/…
  { host: 'geocities.com', sharedRoot: true },
  // AOL Hometown / AOL Members, closed in 2008. Members at /~user/…
  { host: 'members.aol.com', sharedRoot: true },
  { host: 'hometown.aol.com', sharedRoot: true },
  // Angelfire and Tripod — both still run, both still full of 1998
  { host: 'angelfire.com', sharedRoot: true },
  { host: 'tripod.com', sharedRoot: true },
  { host: 'members.tripod.com', sharedRoot: true },
  // The rest of the free-hosting boom
  { host: '50megs.com', sharedRoot: true },
  { host: 'expage.com', sharedRoot: true },
  { host: 'homestead.com', sharedRoot: true },
  { host: 'fortunecity.com', sharedRoot: true },
  // Subdomain-per-user hosts: the apex is company stationery
  { host: 'xoom.com', sharedRoot: false },
  { host: 'nbci.com', sharedRoot: false },
  { host: 'crosswinds.net', sharedRoot: false },
  { host: 'spaceports.com', sharedRoot: false },
  { host: 'brinkster.com', sharedRoot: false },
  { host: 'freewebs.com', sharedRoot: false },
  { host: 'virtualave.net', sharedRoot: false },
  // ISP personal web space, the other great habitat
  { host: 'home.earthlink.net', sharedRoot: true },
  { host: 'users.erols.com', sharedRoot: true },
  { host: 'home.att.net', sharedRoot: true },
  { host: 'pipeline.com', sharedRoot: true },
];

/**
 * The esoteric roots: the old hand-kept text archives.
 *
 * These are not free hosts, they are libraries — one site each, with a deep tree
 * of texts beneath it. They are therefore drawn from when esoteric knowledge is
 * unlocked, so the archive source stops sampling GeoCities fan pages and starts
 * walking `sacred-texts.com`, `esotericarchives.com`, `iapsop.com` and
 * `occultarchives.org` instead.
 */
const ESOTERIC_SEEDS: readonly Seed[] = LEGACY_WEB_ROOTS.map((host) => ({
  host,
  sharedRoot: true,
  esoteric: true,
}));

/** One remembered page. */
export interface ArchiveHit {
  /** The address the page had at the time. */
  url: string;
  /** The CDX capture stamp, `YYYYMMDDhhmmss`, used to replay it. */
  timestamp: string;
}

/** The drawn-from buffer, keyed by the date range it was gathered for. */
const buffers = new Map<string, { hits: ArchiveHit[]; at: number }>();

/** Promise-chain gate, so two batches never query the CDX endpoint at once. */
let gate: Promise<void> = Promise.resolve();
let lastCallAt = 0;
/**
 * When a 429 says "later", this is how much later. Everything touching the
 * archive is rate limited together — the index and the replays share a quota —
 * so the polite move is to stop asking for a while rather than to keep trying
 * and lengthen the penalty.
 */
let blockedUntil = 0;

/** Wait until the endpoint may be called again. */
async function pace(): Promise<void> {
  const previous = gate;
  const mine = previous.then(async () => {
    const wait = MIN_QUERY_INTERVAL_MS - (Date.now() - lastCallAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCallAt = Date.now();
  });
  gate = mine.catch(() => undefined);
  await mine;
}

/** A three-month window inside the range, as `YYYYMM` bounds the CDX API takes. */
function randomWindow(from: number, to: number, random: () => number): { from: string; to: string } {
  const years = Math.max(1, to - from + 1);
  const year = from + Math.floor(random() * years);

  // The start is capped so the window always ends inside the same year. Letting
  // it spill into January would quietly break the promise the date range makes:
  // a November start under "to: 2005" would reach into 2006, and the sidebar
  // would be showing a page from outside the years it was asked for.
  const pad = (n: number): string => String(n).padStart(2, '0');
  const startMonth = 1 + Math.floor(random() * (13 - WINDOW_MONTHS));
  const endMonth = startMonth + WINDOW_MONTHS - 1;
  return { from: `${year}${pad(startMonth)}`, to: `${year}${pad(endMonth)}` };
}

/**
 * Is this remembered page worth someone's afternoon?
 *
 * The CDX filters do the heavy lifting (200, `text/html`), but an index is not a
 * curated thing: the sorting starts at the top of the alphabet, which on
 * `members.aol.com` means a wall of `%20`-prefixed directories, and every host
 * has its counters, hit trackers and CGI scripts. Their absence is what makes
 * the difference between "a page someone made" and "a page a server made".
 */
function isUsable(original: string, seed: Seed): boolean {
  let url: URL;
  try {
    url = new URL(original);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const hostname = url.hostname.toLowerCase();
  if (!hostname.endsWith(seed.host)) return false;
  if (!seed.sharedRoot && (hostname === seed.host || hostname === `www.${seed.host}`)) return false;

  const path = url.pathname;
  if (path === '/' || path === '') return false;
  if (/[%\s]/.test(path)) return false;
  // A query string in an era index is nearly always a frame, a counter or a
  // redirect shim rather than a page — Fortune City's `ShowStreet` navigation
  // calls, for instance, which are what a naive draw lands on first.
  if (url.search) return false;
  if (
    /\/(cgi(-bin)?|scripts?|stats?|count|counters?|banner|ads?|icons?|pics?|apps|nav|navbar|frames?|templates?)(\/|$)/i.test(
      path,
    )
  ) {
    return false;
  }
  // A text archive serves its material as plain text or as an old scanned PDF,
  // both of which the canvas renders happily; the free-host seeds keep the
  // stricter rule, where a stray `.txt` is nearly always a server artefact.
  const assetRe = seed.esoteric
    ? /\.(gif|jpe?g|png|css|js|swf|class|exe|zip)$/i
    : /\.(gif|jpe?g|png|css|js|swf|class|exe|zip|txt)$/i;
  if (assetRe.test(path)) return false;
  return true;
}

/** Normalise a remembered address: no default port, no fragment. */
function normalize(original: string): string | null {
  try {
    const url = new URL(original);
    url.port = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/** Where a remembered page is replayed from, raw, with no toolbar. */
export function replayUrl(original: string, timestamp: string): string {
  return `${REPLAY_ROOT}/${timestamp}id_/${original}`;
}

/**
 * A capture-nearest replay, when only the year is known.
 *
 * Wayback resolves a bare year to the closest capture it holds and honours the
 * `id_` flag on the way through, so this is the toolbar-free replay of a page
 * whose exact capture stamp was never looked up — the cheap way to reach into
 * the archive without spending a metered CDX query.
 */
export function replayUrlNearest(original: string, year: number): string {
  return `${REPLAY_ROOT}/${year}id_/${original}`;
}

/** One CDX query. Returns whatever usable records it found. */
async function queryCdx(seed: Seed, range: { from: string; to: string }): Promise<ArchiveHit[]> {
  if (Date.now() < blockedUntil) return [];

  const params = new URLSearchParams();
  if (seed.esoteric) {
    // The esoteric roots are single sites, so there is no subdomain wildcard to
    // ask for: `matchType=prefix` on the bare host walks the whole tree.
    params.set('url', `${seed.host}/`);
    params.set('matchType', 'prefix');
  } else {
    // The wildcard: everything under this host, subdomains included.
    params.set('url', `${seed.host}/*`);
    params.set('matchType', 'domain');
  }
  params.set('from', range.from);
  params.set('to', range.to);
  // The two filters that make the result worth showing: it answered 200 at the
  // time, and it was a page rather than an asset.
  params.append('filter', 'statuscode:200');
  params.append('filter', 'mimetype:text/html');
  params.set('collapse', 'urlkey');
  params.set('fl', 'timestamp,original');
  params.set('limit', String(PER_QUERY));

  await pace();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${CDX_ROOT}?${params}`, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/plain' },
    });

    // A 429 is the endpoint saying "later". It is not an error worth surfacing:
    // the sweep simply comes back with nothing, and the buffer carries the next
    // few sweeps while the cooldown runs.
    if (!res.ok) {
      if (res.status === 429) blockedUntil = Date.now() + COOLDOWN_MS;
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return [];
    }

    const body = await res.text();
    const hits: ArchiveHit[] = [];
    const seen = new Set<string>();

    for (const line of body.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const gap = trimmed.indexOf(' ');
      if (gap <= 0) continue;

      const timestamp = trimmed.slice(0, gap);
      if (!/^\d{14}$/.test(timestamp)) continue;

      const normalized = normalize(trimmed.slice(gap + 1));
      if (!normalized || !isUsable(normalized, seed)) continue;

      const key = normalized.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({ url: normalized, timestamp });
    }

    return hits;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** A fresh set of remembered pages, from a random era host and window. */
async function refill(from: number, to: number, random: () => number, esoteric: boolean): Promise<ArchiveHit[]> {
  const seeds = esoteric ? ESOTERIC_SEEDS : ERA_HOSTS;
  // Two tries at most: the endpoint is metered, and a second query is only
  // worth spending when the first host turned out to be thin on captures. The
  // better of the two is kept, so a thin first query is not thrown away.
  let best: ArchiveHit[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const seed = seeds[Math.floor(random() * seeds.length) % seeds.length];
    const hits = await queryCdx(seed, randomWindow(from, to, random));
    if (hits.length > best.length) best = hits;
    if (best.length >= SPARSE) break;
  }
  return best;
}

/** Fisher–Yates, in place. */
function shuffle<T>(items: T[], random: () => number): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/**
 * Up to `count` remembered pages from `from`–`to`, newest buffer first.
 *
 * Served from a buffer keyed by the date range, so changing the years starts a
 * fresh one rather than pouring 1996 into a range that asked for 2001, and so a
 * burst of sweeps costs one CDX query instead of one per sweep.
 */
export async function randomArchivedSites(options: {
  random?: () => number;
  count?: number;
  from?: number;
  to?: number;
  /** Walk the legacy text roots instead of the free-host seeds. */
  esoteric?: boolean;
} = {}): Promise<ArchiveHit[]> {
  const { random = Math.random, count = 12, from = 1996, to = 2005, esoteric = false } = options;

  const key = `${from}-${to}${esoteric ? '-eso' : ''}`;
  const buffered = buffers.get(key);
  const warm = buffered && Date.now() - buffered.at < BUFFER_TTL_MS ? buffered : null;

  // Refill only when the buffer is nearly dry, and keep what was left — the
  // same economy the search buffers use, for the same reason: querying for a
  // full batch every time is what collects rate limits.
  let pool = warm?.hits ?? [];
  let stamp = warm?.at ?? 0;
  // Kept a full batch in reserve rather than refilling at the last drop: a
  // refill that arrives while the endpoint is rate limiting returns nothing,
  // and a buffer with nothing left in it cannot cover the next sweep.
  if (pool.length < Math.max(8, count)) {
    const fresh = await refill(from, to, random, esoteric);
    // Only cache a real answer: caching a 429 would retire the source for the
    // whole TTL because of one bad moment at the archive.
    if (fresh.length > 0) {
      pool = [...pool, ...fresh];
      stamp = Date.now();
    }
  }

  // Drawn from the top of a shuffled pool, so the draw is uniform even though
  // the leftover is kept in order. What is left stays cached for the next batch.
  shuffle(pool, random);
  const picked = pool.slice(0, count);
  const leftover = pool.slice(count);

  if (picked.length > 0) {
    if (leftover.length > 0) buffers.set(key, { hits: leftover, at: stamp || Date.now() });
    else buffers.delete(key);
  }

  return picked;
}
