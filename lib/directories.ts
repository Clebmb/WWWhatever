/**
 * directories — the Open Directory Harvester.
 *
 * An open directory is a web server that never turned off its own file listing:
 * Apache's "Index of /" page, serving a raw tree of whatever happens to sit on
 * the disk. They are the last genuinely unfiltered layer of the web — no
 * templates, no analytics, no editorial hand — and the big engines either do not
 * index them deliberately or bury them, so searching for one normally means
 * knowing the dork already.
 *
 * There are nine ways in, and a batch draws a *mix* of them rather than
 * committing to one, which is both the variety and the reason a sweep is not
 * repetitive:
 *
 *   H. The scan archive  urlscan.io — the public scan archive, whose keyless
 *                        search answers `page.title:"index of /"` directly. By
 *                        far the widest route: ten thousand observed listings,
 *                        each one a server seen live, no guessing at all
 *
 *   G. The federated    the Lemmy communities (`opendirectories`, `datahoarder`)
 *      aggregation       read across instances — the open-directory community's
 *                        current home, and not rate limited like Reddit's feed
 *
 *   A. The dork          a niche keyword welded into a strict `intitle:"index of /"`
 *                        template and fired through a configured search API —
 *                        Brave or Mojeek with a key, or Marginalia, which is
 *                        keyless and indexes a completely different web
 *   B. The aggregations  the curated public lists: the r/opendirectories feed and
 *                        the data-hoarding feeds, plus a raw text dump of known
 *                        directory URLs
 *   C. The subdomains    hosts drawn from the Common Crawl index, knocked on at
 *                        the names file servers actually use (`files.`,
 *                        `download.`, `archive.`, `data.`, …)
 *   D. The deep paths    the same crawl hosts, walked at the *paths* a file
 *                        server actually uses (`/files/`, `/downloads/`,
 *                        `/archive/`, `/pub/`, …) — the other half of the guess
 *   E. The crawl slices  URLs the Common Crawl index itself recorded as
 *                        directory-shaped, i.e. ending in a slash and not a root
 *   F. The address sweep random hosts inside the hosting blocks the subnet
 *                        scanner knows, asked directly for a listing
 *   G. The buckets       public object-storage listings — S3, Google Cloud
 *                        Storage, DigitalOcean Spaces — which are open
 *                        directories in every sense but their markup
 *
 * Whatever the route, every candidate is held to the same confession before it
 * is shown: the response must announce itself as a listing — `Index of /` or
 * `Directory listing` in its `<title>` or `<h1>`, an IIS `[To Parent Directory]`
 * marker, or an object-storage `<ListBucketResult>`. That check is deliberately
 * narrower than Directory Mode's, because a page with the word "index" on it is
 * not a file tree — but it accepts every dialect a real listing speaks, so a
 * grey-area server running nginx or Python's `http.server` is not turned away.
 *
 * Nothing here is filtered for content. A directory is served because it is a
 * directory, not because of what is in it: a misconfigured box full of private
 * scans is exactly as valid an answer as a Linux mirror, and is left to the same
 * strict structural gate as everything else rather than being screened out.
 *
 * **The memory.** Every URL handed out is remembered for the life of the
 * process — and so is its *host* — and no route will offer either again until
 * the memory fills up and starts forgetting. That is the answer to the real
 * complaint about a source like this: it does not matter how many routes exist
 * if they all keep landing on the same three servers, and a second path on a
 * host already shown reads as a repeat to anyone watching. The caps are
 * deliberately enormous (see `MEMORY_LIMIT` and `HOST_MEMORY_LIMIT`): they exist
 * to stop repetition, not to run out of supply.
 */

import { randomCrawlUrls } from './commoncrawl';
import { randomSubnetHosts } from './subnet';
import { PROVIDERS, providerReady, searchRawQuery, type SearchProvider } from './searchapi';

/** How long a fetched list is trusted (ms). */
const LIST_TTL_MS = 60 * 60 * 1000;
/** Per-request timeout for the feed fetches (ms). */
const FEED_TIMEOUT_MS = 15_000;
/** Per-request timeout for the Marginalia API (ms). */
const MARGINALIA_TIMEOUT_MS = 12_000;
/** How many bytes of a feed we are willing to read. */
const MAX_FEED_BYTES = 512 * 1024;
/** Minimum gap between two Marginalia queries (ms). The API is a free service. */
const MARGINALIA_INTERVAL_MS = 1_500;

/**
 * How many served URLs to remember before the oldest start dropping.
 *
 * The memory is what makes the pool feel endless: the routes are effectively
 * unbounded, and this stops the *sweeps* from behaving as if they were not. The
 * cap is deliberately enormous — it exists to stop repetition, not to run out of
 * supply, and every candidate it refuses is a candidate the user has already
 * been shown. Only a session that has genuinely seen twenty thousand directories
 * starts forgetting the earliest ones.
 */
const MEMORY_LIMIT = 20_000;

/**
 * How many *hosts* to remember, so the same server is not re-served under a
 * different path.
 *
 * The URL memory alone would let `example.com/files/` come back after
 * `example.com/downloads/` was shown, which reads as a repeat to anyone
 * watching. A host that has already answered once is a host the sweep should
 * move past, and the same large cap applies: it is a repetition brake, not a
 * supply limit.
 */
const HOST_MEMORY_LIMIT = 20_000;

/**
 * Subdomain prefixes worth knocking on.
 *
 * The names file servers actually use, and then some: the standard CDN-ish
 * fronts, the hosting-panel defaults (`webmail.`, `cpanel.`), and the ones that
 * only ever appear on a machine somebody set up and forgot (`warez.`, `stuff.`,
 * `misc.`, `oldstuff.`).
 */
const SUBDOMAIN_PREFIXES = [
  'files',
  'download',
  'downloads',
  'data',
  'archive',
  'old',
  'media',
  'ftp',
  'static',
  'dl',
  'public',
  'share',
  'shared',
  'mirror',
  'mirrors',
  'backup',
  'backups',
  'srv',
  'host',
  'cloud',
  'repo',
  'pkg',
  'dist',
  'assets',
  'content',
  'uploads',
  'upload',
  'library',
  'lib',
  'docs',
  'doc',
  'documents',
  'images',
  'img',
  'photos',
  'video',
  'music',
  'audio',
  'software',
  'games',
  'iso',
  'roms',
  'stuff',
  'misc',
  'oldstuff',
  'vault',
  'store',
  'storage',
  'files2',
  'webmail',
  'cpanel',
  'panel',
  'admin',
] as const;

/**
 * The paths a file server actually serves.
 *
 * The other half of the same guess: a host is not just `files.example.com`, it is
 * also `example.com/files/`, and a machine that turned its listing on often left
 * several of these exposed. Short ones first — `/pub/`, `/dl/`, `/old/` — because
 * they are the ones an admin actually types.
 */
const DIRECTORY_PATHS = [
  'files',
  'downloads',
  'download',
  'pub',
  'public',
  'dl',
  'data',
  'archive',
  'archives',
  'backup',
  'backups',
  'old',
  'media',
  'share',
  'shared',
  'ftp',
  'mirror',
  'mirrors',
  'dist',
  'pkg',
  'software',
  'iso',
  'roms',
  'docs',
  'documents',
  'library',
  'uploads',
  'assets',
  'content',
  'static',
  'stuff',
  'misc',
  'vault',
  'storage',
  'dump',
  'release',
  'releases',
] as const;

/**
 * Hosts that are never the answer. A dork query is broad enough to catch the
 * platforms themselves — a GitHub repo named "index-of", an archive.org
 * collection — and a link to GitHub is not a raw file server.
 */
const EXCLUDED_HOSTS = [
  'github.com',
  'githubusercontent.com',
  'gist.github.com',
  'gitlab.com',
  'bitbucket.org',
  'archive.org',
  'sourceforge.net',
  'reddit.com',
  'redd.it',
  'wikipedia.org',
  'wikimedia.org',
  'youtube.com',
  'youtu.be',
  'google.com',
  'googleapis.com',
  'bing.com',
  'duckduckgo.com',
  'marginalia.nu',
  'medium.com',
  'twitter.com',
  'x.com',
  'facebook.com',
  'instagram.com',
  'tiktok.com',
  'linkedin.com',
  'pinterest.com',
  'amazon.com',
  'aws.amazon.com',
  'microsoft.com',
  'apple.com',
  'cloudflare.com',
  'stackoverflow.com',
  'stackexchange.com',
  'quora.com',
  'pinterest.co.uk',
  'blogspot.com',
  'wordpress.com',
  'tumblr.com',
  'godaddy.com',
  'namecheap.com',
  'sedo.com',
  'wixsite.com',
  'weebly.com',
] as const;

/**
 * The dork keywords: names for the kinds of material that end up on a server
 * nobody is watching. Historical, technical, or just odd — a directory full of
 * scans, ROMs or field manuals rather than someone's marketing site.
 */
export const DORK_KEYWORDS: readonly string[] = [
  'vintage-computing',
  'textfiles',
  'zine',
  'zines',
  'ufo',
  'bbs',
  'retroarchive',
  'shareware',
  'abandonware',
  'demoscene',
  'amiga',
  'c64',
  'atari',
  'zx-spectrum',
  'dosgames',
  'midi',
  'modfiles',
  'tracker',
  'phreaking',
  'anarchy',
  'survival',
  'hamradio',
  'shortwave',
  'numbers-station',
  'cryptozoology',
  'paranormal',
  'occult',
  'grimoire',
  'tarot',
  'mythology',
  'folklore',
  'genealogy',
  'cartography',
  'fossils',
  'taxidermy',
  'beekeeping',
  'mushroom',
  'herbal',
  'blacksmithing',
  'lockpicking',
  'chess',
  'model-railway',
  'aviation',
  'field-manuals',
  'repair-manuals',
  'schematics',
  'datasheets',
  'scans',
  'old-site',
  'mirror',
  'sheet-music',
  'linux-iso',
  // The second tranche: the same idea further out. Archival media, dead
  // platforms, hobbyist obsessions and the odd corners of technical history.
  'microfiche',
  'slides',
  'negatives',
  'postcards',
  'ephemera',
  'almanac',
  'catalogues',
  'auction-catalogue',
  'seed-catalogue',
  'patents',
  'blueprints',
  'topographic',
  'nautical-charts',
  'star-charts',
  'weather-data',
  'seismic',
  'orbital',
  'telemetry',
  'firmware',
  'romsets',
  'cpm',
  'pdp-11',
  'vax',
  'sgi',
  'nextcube',
  'os2',
  'beos',
  'irix',
  'solaris',
  'newsgroups',
  'usenet',
  'fidonet',
  'gopher',
  'waistxt',
  'irc-logs',
  'mailing-list',
  'conference-proceedings',
  'thesis',
  'dissertation',
  'preprint',
  'lecture-notes',
  'lab-notes',
  'sketchbook',
  'portfolio',
  'animation-cels',
  'storyboards',
  'screenplays',
  'radio-drama',
  'old-time-radio',
  'victrola',
  'piano-rolls',
  'cylinders',
  'vinyl-rips',
  'bootlegs',
  'concert-recordings',
  'field-recordings',
  'bird-songs',
  'whale-song',
  'nature-sounds',
  'dialect-survey',
  'oral-history',
  'obituaries',
  'cemetery-records',
  'census',
  'land-records',
  'ship-manifests',
  'passenger-lists',
  'wanted-posters',
  'circus',
  'vaudeville',
  'sideshow',
  'magic-tricks',
  'juggling',
  'origami',
  'knots',
  'sailing-ships',
  'lighthouse',
  'narrow-gauge',
  'trams',
  'zeppelins',
  'vintage-advertising',
  'packaging',
  'label-art',
  'matchbox-labels',
  'cigarette-cards',
  'trade-cards',
  'stamps',
  'banknotes',
  'coins',
  'medals',
  'uniforms',
  'heraldry',
  'bookplates',
  'typography',
  'woodcuts',
  'engravings',
  'lithographs',
  'daguerreotypes',
  'stereographs',
  'stereoviews',
  'lantern-slides',
  'magic-lantern',
  'zoetrope',
  'phenakistoscope',
  'camera-obscura',
];

/**
 * The dork templates.
 *
 * `intitle:"index of /"` is the load-bearing half: it asks the engine for pages
 * whose title announces a listing, which is the one thing an open directory
 * always says about itself. The rest of the template narrows it to a subject, or
 * to a particular *kind* of listing — the classic `"parent directory"` footer,
 * the `Apache/` server signature, a `filetype:` that names what is inside.
 *
 * Multiple shapes matter more than any single good one: the engines cache
 * differently, index different halves of the web, and a query form that returns
 * twenty results today may return four tomorrow. Eight forms around one keyword
 * is a much wider mouth than one form.
 */
const DORK_TEMPLATES: readonly ((keyword: string) => string)[] = [
  (k) => `intitle:"index of /" "${k}"`,
  (k) => `intitle:"index of /" "${k}" "parent directory"`,
  (k) => `intitle:"Index of /" "modified" "size" "${k}"`,
  (k) => `intitle:"index of /" "${k}" -inurl:html`,
  (k) => `intitle:"index of" "${k}" "Apache/"`,
  (k) => `"index of /" "${k}" filetype:pdf`,
  (k) => `intitle:"index of /" intext:"${k}" -htm -html`,
  (k) => `intitle:"index of /" "${k}" "Last modified"`,
  (k) => `"parent directory" "${k}" "bytes" -inurl:html`,
];

/** Base URLs, overridable so a fixture can stand in for a test. */
const LIST_URLS: readonly string[] = [
  process.env.OPEN_DIR_LIST_URL ??
    'https://gist.githubusercontent.com/44213/90c56797dc4906f17aa4c32348ca329a/raw',
];

/**
 * The feeds, in the order they are tried.
 *
 * Reddit's Atom feed is the living half of the aggregation: it is small, it is
 * current, and it is posted by people who just found something. It is also
 * strictly rate limited for anonymous callers — a second request a minute gets a
 * 429 — so the list is short on purpose and every entry is cached hard. The
 * subreddits are different rooms of the same house: `opendirectories` is the
 * listings themselves, `DataHoarder` is the people who collect them.
 */
const RSS_URLS: readonly string[] = [
  process.env.OPENDIR_RSS_URL ?? 'https://www.reddit.com/r/opendirectories/.rss',
  'https://www.reddit.com/r/DataHoarder/.rss',
];

/** Marginalia's keyless public search API. A different index from the big two. */
const MARGINALIA_API =
  process.env.MARGINALIA_API ?? 'https://api.marginalia.nu/public/search';

/**
 * urlscan.io — the public scan archive, and by far the widest route here.
 *
 * Every URL that anyone submits to urlscan is scanned and its *page metadata*
 * indexed, including the `<title>`. Its search API is keyless and answers a
 * Lucene-style query, so `page.title:"index of /"` is a direct question to a
 * ten-thousand-strong archive of real, observed directory listings — each one a
 * server that was seen live, with the exact URL and title it served. This is the
 * single biggest multiplier the harvester has: one draw is a hundred fresh
 * directories the other routes would need dozens of guesses to stumble into.
 */
const URLSCAN_SEARCH = process.env.URLSCAN_SEARCH ?? 'https://urlscan.io/api/v1/search/';
/** Optional urlscan API key. Anonymous is 100 searches/hour; a key is 1000. */
const URLSCAN_API_KEY = (process.env.URLSCAN_API_KEY ?? '').trim();

/**
 * The title queries, one of which is asked per draw.
 *
 * All are `page.title:` phrases, because the title is the one field a listing
 * always sets and urlscan always indexes. The variants matter: the bare phrase
 * is capped at ten thousand results and skewed toward whichever servers are
 * scanned most, while the narrower ones (`/pub`, `/data`, `/img`, Apache's
 * signature) reach entirely different servers, and "directory listing" catches
 * nginx, lighttpd and the Python `http.server` that never write "Index of".
 */
const URLSCAN_QUERIES: readonly string[] = [
  'page.title:"index of /"',
  'page.title:"index of"',
  'page.title:"index of /pub"',
  'page.title:"index of /data"',
  'page.title:"index of /img"',
  'page.title:"index of /images"',
  'page.title:"index of /assets"',
  'page.title:"index of /downloads"',
  'page.title:"index of /upload"',
  'page.title:"directory listing"',
  'page.title:"index of" AND page.server:Apache',
  'page.title:"index of" AND page.server:nginx',
  'page.title:"index of" AND page.server:"Microsoft-IIS"',
  'page.title:"index of /backup"',
  'page.title:"index of /old"',
  'page.title:"index of /temp"',
  'page.title:"index of /private"',
  'page.title:"index of /secret"',
  'page.title:"index of /wp-content"',
  'page.title:"index of /files"',
];

/** Per-request timeout for urlscan (ms). It scans slowly but answers fast. */
const URLSCAN_TIMEOUT_MS = 20_000;
/** Results asked of urlscan per query. Its API caps the answer at 100. */
const URLSCAN_PAGE_SIZE = 100;

/**
 * Lemmy — the federated link aggregator, and the open-directory community's
 * home away from Reddit.
 *
 * Reddit's anonymous feed is rate limited to roughly one request a minute, which
 * is why the harvester only reads it on a long cache. Lemmy's public API has no
 * such limit, so the same idea — people posting directories they just found — is
 * available from several instances at once, in one JSON read each.
 */
const LEMMY_INSTANCES: readonly string[] = [
  process.env.LEMMY_INSTANCE ?? 'lemmy.world',
  'lemmy.dbzer0.com',
  'sh.itjust.works',
  'lemmy.ml',
];

/**
 * The communities whose posts are, or lead to, open directories.
 *
 * Deliberately just the two directory-focused ones: `selfhosted` and `homelab`
 * are mostly hardware news, and pulling them in cost a probe each without ever
 * landing. `datahoarder` is where the collectors cross-post what they find.
 */
const LEMMY_COMMUNITIES: readonly string[] = ['opendirectories', 'datahoarder'];

/** Per-request timeout for a Lemmy feed (ms). */
const LEMMY_TIMEOUT_MS = 12_000;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwhatever/0.1; +https://github.com/wwwhatever)';

/** Pick a random element. */
function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length) % items.length];
}

/** Fisher–Yates, in place. */
function shuffle<T>(items: T[], random: () => number): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/** Is this a host we refuse to call an open directory? */
function excluded(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  const bare = host.replace(/^www\./, '');
  // A bare address is never on the list — the address sweep exists precisely to
  // reach hosts that have no name at all.
  return EXCLUDED_HOSTS.some((bad) => bare === bad || bare.endsWith(`.${bad}`));
}

/** A http(s) URL, or null. */
function asUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------- the memory */

/**
 * The served set: every URL this process has already handed to a sweep.
 *
 * Kept as an insertion-ordered array alongside the set so the oldest can be
 * dropped when the cap is reached — a `Set` alone has no notion of age, and the
 * point is to forget in the order things were learned.
 */
const served: string[] = [];
const servedSet = new Set<string>();
const servedHosts: string[] = [];
const servedHostSet = new Set<string>();

/**
 * The host of a URL, for the host memory. A bare address keeps its port, so
 * `1.2.3.4:8080` and `1.2.3.4:80` are treated as different servers — which they
 * are, and both are worth showing.
 */
function hostKey(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/** Has this URL, or any URL on its host, already been served in this process? */
function alreadyServed(url: string): boolean {
  if (servedSet.has(url)) return true;
  const host = hostKey(url);
  return host !== null && servedHostSet.has(host);
}

/** Record URLs as served, dropping the oldest once the caps are reached. */
function remember(urls: readonly string[]): void {
  for (const url of urls) {
    if (!servedSet.has(url)) {
      servedSet.add(url);
      served.push(url);
    }
    const host = hostKey(url);
    if (host !== null && !servedHostSet.has(host)) {
      servedHostSet.add(host);
      servedHosts.push(host);
    }
  }
  while (served.length > MEMORY_LIMIT) {
    const oldest = served.shift();
    if (oldest) servedSet.delete(oldest);
  }
  while (servedHosts.length > HOST_MEMORY_LIMIT) {
    const oldest = servedHosts.shift();
    if (oldest) servedHostSet.delete(oldest);
  }
}

/**
 * Drop the served history and take `urls` down to what has not been seen, then
 * remember what is left.
 *
 * Every route funnels through here, which is what makes the memory universal
 * rather than a property of one route. A candidate that survives is by
 * construction one the caller is about to show, so this is also where the
 * remembering happens.
 */
function take(urls: readonly string[], limit: number): string[] {
  const out: string[] = [];
  for (const url of urls) {
    if (out.length >= limit) break;
    if (alreadyServed(url)) continue;
    out.push(url);
  }
  remember(out);
  return out;
}

/** How many URLs the process is currently holding back. For the tests. */
export function harvestMemorySize(): number {
  return served.length;
}

/** Forget everything served. For the tests. */
export function resetHarvestMemory(): void {
  served.length = 0;
  servedSet.clear();
  servedHosts.length = 0;
  servedHostSet.clear();
}

/* --------------------------------------------------------------- the dork */

/**
 * A strict open-directory query around one keyword.
 *
 * Drawn from `DORK_TEMPLATES` rather than written inline, so adding a shape is
 * one array entry and every route that dorks gets it.
 */
export function buildDorkQuery(random: () => number): string {
  const keyword = pick(DORK_KEYWORDS, random);
  return pick(DORK_TEMPLATES, random)(keyword);
}

/** Which search providers this deployment can actually dork with. */
export function dorkProviders(): SearchProvider[] {
  return (Object.keys(PROVIDERS) as SearchProvider[]).filter((provider) => providerReady(provider));
}

/** A promise-chain gate for the Marginalia API, which is one free service. */
let marginaliaGate: Promise<void> = Promise.resolve();
let marginaliaLastCall = 0;

/** Ask Marginalia, the independent index, and return its result URLs. */
async function marginaliaQuery(query: string): Promise<string[]> {
  const previous = marginaliaGate;
  const mine = previous.then(async () => {
    const wait = MARGINALIA_INTERVAL_MS - (Date.now() - marginaliaLastCall);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    marginaliaLastCall = Date.now();
  });
  marginaliaGate = mine.catch(() => undefined);
  await mine;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MARGINALIA_TIMEOUT_MS);
  try {
    const res = await fetch(`${MARGINALIA_API}/${encodeURIComponent(query)}`, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return [];
    }
    const json = (await res.json()) as unknown;
    const results =
      json && typeof json === 'object'
        ? (json as Record<string, unknown>).results
        : undefined;
    if (!Array.isArray(results)) return [];

    const urls: string[] = [];
    for (const item of results) {
      const url = item && typeof item === 'object' ? (item as Record<string, unknown>).url : null;
      if (typeof url === 'string') urls.push(url);
    }
    return urls;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fire one dork.
 *
 * Three engines, drawn between: the two keyed APIs the rest of the toolkit uses,
 * and Marginalia, which needs no key at all and indexes a deliberately different
 * web — small sites, personal pages, old text — which is exactly where open
 * directories live. A deployment with no keys at all still gets to dork, and a
 * deployment with keys gets three pools of results instead of two.
 */
export async function randomDorkUrls(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const query = buildDorkQuery(random);
  const providers = dorkProviders();

  // A keyed provider is preferred whenever one is configured, and Marginalia is
  // the keyless fallback rather than an equal partner. That ordering matters:
  // Marginalia is a small volunteer index that is frequently unreachable, so
  // drawing it evenly against a working keyed engine would throw away half the
  // dorks on a service that is down. With no keys at all, Marginalia is all
  // there is — and the route still runs.
  const urls =
    providers.length > 0
      ? await searchRawQuery({ provider: providers[Math.floor(random() * providers.length) % providers.length], query, random })
      : await marginaliaQuery(query);

  const out: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    const clean = asUrl(url);
    if (!clean || excluded(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  shuffle(out, random);
  return take(out, count);
}

/* --------------------------------------------------------------- the feeds */

/** A fetched list, cached for an hour so a burst of sweeps costs one request. */
interface Feed {
  urls: string[];
  at: number;
}
const feeds = new Map<string, Feed>();

/** Fetch a feed body, capped, or null. */
async function fetchFeed(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/plain, application/xml, text/xml, */*' },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return null;
    }
    const text = await res.text();
    return text.slice(0, MAX_FEED_BYTES);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Pull every http(s) URL out of a blob of text, cleaning escaped artifacts. */
function urlsIn(text: string): string[] {
  const found: string[] = [];
  const re = /https?:\/\/[^\s"'<>()[\]]+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    // Reddit's feed escapes anchor markup, so a URL can arrive with the closing
    // tag welded onto it (`…/stalkermods/&quot;&gt;`). Cut at the first escaped
    // or real delimiter and keep the part that is actually a URL.
    const raw = match[0].split(/&(?:quot|gt|lt|amp|#\d+);?/i)[0].replace(/[.,;]+$/, '');
    const clean = asUrl(raw);
    if (clean && !excluded(clean)) found.push(clean);
  }
  return found;
}

/** Fetch one feed with its own cache, and hand back the URLs. */
async function feedUrls(source: string): Promise<string[]> {
  const cached = feeds.get(source);
  if (cached && Date.now() - cached.at < LIST_TTL_MS) return cached.urls;

  const body = await fetchFeed(source);
  // A failed refetch keeps the stale copy rather than emptying the route: the
  // Reddit feed 429s routinely, and yesterday's list still holds directories.
  if (!body) return cached?.urls ?? [];

  const urls = urlsIn(body);
  if (urls.length > 0) feeds.set(source, { urls, at: Date.now() });
  return urls.length > 0 ? urls : (cached?.urls ?? []);
}

/**
 * A random draw from the aggregation feeds.
 *
 * Every configured list and feed is fetched in parallel and merged, so the route
 * is as wide as all of them together rather than one of them at a time. Each has
 * its own cache entry, so a feed that is rate limited does not take the others
 * down with it and does not cost a request on every sweep.
 */
export async function randomFeedUrls(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const bodies = await Promise.all([...LIST_URLS, ...RSS_URLS].map((url) => feedUrls(url)));
  const pool = new Set<string>();
  for (const urls of bodies) for (const url of urls) pool.add(url);
  if (pool.size === 0) return [];

  const drawn = [...pool];
  shuffle(drawn, random);
  // Drawn wider than the batch and then filtered by the memory, because a warm
  // cache means most of this pool has already been served and the draw has to
  // look past it.
  return take(drawn.slice(0, Math.max(count * 6, 60)), count);
}

/* --------------------------------------------------------- the subdomains */

/** Crawl-derived hosts, de-duplicated and filtered, for the two probers. */
async function crawlHosts(count: number, random: () => number): Promise<string[]> {
  const seeds = await randomCrawlUrls({ random, count: Math.max(8, count) });
  const hosts: string[] = [];
  const seen = new Set<string>();
  for (const seed of seeds) {
    let host: string;
    try {
      host = new URL(seed).hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    if (EXCLUDED_HOSTS.some((bad) => host === bad || host.endsWith(`.${bad}`))) continue;
    if (seen.has(host)) continue;
    seen.add(host);
    hosts.push(host);
  }
  return hosts;
}

/**
 * Knock on the subdomains file servers use.
 *
 * The base hosts come from the Common Crawl index, which is the toolkit's
 * existing pool of *discovered* domains — a crawl slice is a fair sample of what
 * is out there, and a slice of it is far more likely to hold a forgotten server
 * than anything invented. Each host is asked at a handful of prefixes; the
 * response is then judged by the same strict rule as every other candidate, so a
 * prefix that answers with a marketing page simply dies at the gate.
 */
export async function randomSubdomainProbes(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const hosts = await crawlHosts(count, random);
  if (hosts.length === 0) return [];

  // Walk prefixes in the outer loop so the draw spreads across hosts before it
  // starts doubling up on any one of them.
  const prefixes = [...SUBDOMAIN_PREFIXES];
  shuffle(prefixes, random);

  const out: string[] = [];
  outer: for (const prefix of prefixes) {
    for (const host of hosts) {
      const url = `https://${prefix}.${host}/`;
      if (alreadyServed(url)) continue;
      out.push(url);
      if (out.length >= count * 4) break outer;
    }
  }

  return take(out, count);
}

/**
 * Walk the crawl hosts at the *paths* a file server uses.
 *
 * The companion to the subdomain prober, and the reason both exist: an open
 * directory is exposed either by a name someone gave a subdomain or by a
 * directory someone dropped files into, and a machine that did one rarely did
 * the other. Guessing `/files/` on a host is a different bet from guessing
 * `files.` on it, and it reaches the sites whose DNS has exactly one A record.
 */
export async function randomPathProbes(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const hosts = await crawlHosts(count, random);
  if (hosts.length === 0) return [];

  const paths = [...DIRECTORY_PATHS];
  shuffle(paths, random);

  const out: string[] = [];
  outer: for (const path of paths) {
    for (const host of hosts) {
      const url = `https://${host}/${path}/`;
      if (alreadyServed(url)) continue;
      out.push(url);
      if (out.length >= count * 4) break outer;
    }
  }

  return take(out, count);
}

/* ---------------------------------------------------------- the crawl slices */

/**
 * The crawl index's own idea of a directory.
 *
 * Common Crawl records what it fetched, and a URL ending in a slash that is not
 * a bare root is a URL somebody's server treated as a directory — often because
 * it answered with a listing. This is the least invented route of the seven: no
 * guess about a name, just the index's own record of the shape. Most of what it
 * returns is a blog archive rather than a file tree, which is what the strict
 * gate is for.
 */
export async function randomCrawlDirectories(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const urls = await randomCrawlUrls({ random, count: count * 3, directories: true });
  const out: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    const clean = asUrl(url);
    if (!clean || excluded(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return take(out, count);
}

/* --------------------------------------------------------- the address sweep */

/**
 * Ask random addresses in the hosting blocks directly.
 *
 * The subnet scanner already established that this is not a hopeless bet: those
 * blocks are where the cheap VPS live, and a surprising number of them serve a
 * default Apache listing. Where the scanner looks for any live site, this looks
 * for exactly one thing — a file tree — so it can afford to spend its draws on
 * addresses the crawl has never heard of, which is the only route here that can
 * reach a host with no inbound links at all.
 */
export async function randomAddressProbes(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const hosts = randomSubnetHosts({ random, count: count * 2 });
  const out: string[] = [];
  for (const host of hosts) {
    const url = `http://${host}/`;
    if (alreadyServed(url)) continue;
    out.push(url);
  }
  return take(out, count);
}

/* -------------------------------------------------------------- urlscan */

/**
 * urlscan is metered, and the meter is the whole design here.
 *
 * The anonymous API allows **100 searches an hour** — shared by every draw this
 * process makes — so it cannot be asked per batch the way the other routes are.
 * Instead its answers are held in a buffer: one query brings back a hundred real
 * listings, the buffer serves them out across as many batches as they last, and
 * the API is only asked again once the buffer is running low *and* the hourly
 * pace allows it. That turns a hard ceiling into a steady stream: at one query
 * every forty seconds the buffer stays fed well within a hundred an hour, and
 * each query is worth a hundred directories.
 */

/** The last time a urlscan query was actually issued (ms since epoch). */
let urlscanLastCall = 0;
/**
 * Minimum gap between two urlscan queries (ms).
 *
 * 100 searches an hour is one every 36 seconds; 40 leaves headroom for the odd
 * retry, and the buffer makes the wait invisible — a draw takes what is already
 * in hand rather than waiting on the API.
 */
const URLSCAN_MIN_INTERVAL_MS = 40_000;
/** How many unserved urls the buffer should hold before another query is worth it. */
const URLSCAN_LOW_WATER = 24;
/** The buffer: real listings fetched but not yet handed to a sweep. */
let urlscanPool: string[] = [];
/** A promise-chain gate, so two draws in the same tick cannot both refill. */
let urlscanGate: Promise<void> = Promise.resolve();

/** Normalise a urlscan result URL, which is sometimes missing its scheme. */
function urlscanUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return asUrl(withScheme);
}

/**
 * One metered query: a random title phrase, up to a hundred observed listings.
 *
 * A 429 is not retried — the hourly budget is spent when it is spent, and the
 * buffer plus the other routes carry the source until it resets.
 */
async function urlscanQuery(random: () => number): Promise<string[]> {
  const previous = urlscanGate;
  const mine = previous.then(async () => {
    const wait = URLSCAN_MIN_INTERVAL_MS - (Date.now() - urlscanLastCall);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    urlscanLastCall = Date.now();
  });
  urlscanGate = mine.catch(() => undefined);
  await mine;

  const query = pick(URLSCAN_QUERIES, random);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), URLSCAN_TIMEOUT_MS);
  try {
    const params = new URLSearchParams({ q: query, size: String(URLSCAN_PAGE_SIZE) });
    const headers: Record<string, string> = {
      'user-agent': USER_AGENT,
      accept: 'application/json',
    };
    // An optional key raises the quota from 100 searches an hour (anonymous) to
    // a thousand. The header is urlscan's own; without it everything still works,
    // just at the anonymous pace.
    if (URLSCAN_API_KEY) headers['api-key'] = URLSCAN_API_KEY;
    const res = await fetch(`${URLSCAN_SEARCH}?${params.toString()}`, {
      signal: controller.signal,
      headers,
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return [];
    }

    const json = (await res.json()) as unknown;
    const results =
      json && typeof json === 'object' ? (json as Record<string, unknown>).results : undefined;
    if (!Array.isArray(results)) return [];

    const urls: string[] = [];
    const seen = new Set<string>();
    for (const item of results) {
      const page = item && typeof item === 'object' ? (item as Record<string, unknown>).page : null;
      const url =
        page && typeof page === 'object'
          ? urlscanUrl((page as Record<string, unknown>).url)
          : null;
      if (!url || excluded(url) || seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
    return urls;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A random slice of urlscan's archive of observed directory listings.
 *
 * Served from the buffer whenever it holds anything. A refill only happens when
 * the buffer has fallen below the low-water mark *and* the metered pace allows
 * it; the refill makes exactly one query, and its hundred results are merged in
 * rather than replacing what is left. Draws are then one-per-host and filtered
 * through the same memory as every other route, so the hundred listings a single
 * query is worth are spread across many batches rather than spent at once.
 */
export async function randomUrlscanDirectories(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  // Drop anything the memory has already served, so the low-water check is about
  // what is genuinely still on offer rather than what was fetched long ago.
  urlscanPool = urlscanPool.filter((url) => !alreadyServed(url));

  if (
    urlscanPool.length < Math.max(URLSCAN_LOW_WATER, count) &&
    urlscanLastCall > 0 &&
    Date.now() - urlscanLastCall >= URLSCAN_MIN_INTERVAL_MS
  ) {
    const fresh = await urlscanQuery(random);
    if (fresh.length > 0) {
      const held = new Set(urlscanPool);
      for (const url of fresh) {
        if (held.has(url) || alreadyServed(url)) continue;
        held.add(url);
        urlscanPool.push(url);
      }
    }
  } else if (urlscanPool.length === 0 && urlscanLastCall === 0) {
    // The very first call of the process has no prior timestamp to pace against:
    // the gate's own wait is zero, so this is the one that seeds the buffer.
    const fresh = await urlscanQuery(random);
    if (fresh.length > 0) urlscanPool.push(...fresh);
  }

  if (urlscanPool.length === 0) return [];

  const drawn = [...urlscanPool];
  shuffle(drawn, random);
  const fresh = take(drawn, count);
  // Whatever was handed out is now in the memory, and the filter at the top of
  // the next call will strip it; dropping it here keeps the buffer honest in the
  // meantime.
  urlscanPool = urlscanPool.filter((url) => !alreadyServed(url));
  return fresh;
}

/* ---------------------------------------------------------------- lemmy */

/** Fetch a Lemmy community feed and return the external links its posts share. */
async function lemmyFeed(instance: string, community: string): Promise<string[]> {
  const cacheKey = `lemmy:${instance}:${community}`;
  const cached = feeds.get(cacheKey);
  if (cached && Date.now() - cached.at < LIST_TTL_MS) return cached.urls;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LEMMY_TIMEOUT_MS);
  try {
    const url =
      `https://${instance}/api/v3/post/list?community_name=${encodeURIComponent(community)}` +
      `&limit=50&sort=New`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return cached?.urls ?? [];
    }

    const json = (await res.json()) as unknown;
    const posts =
      json && typeof json === 'object' ? (json as Record<string, unknown>).posts : undefined;
    if (!Array.isArray(posts)) return cached?.urls ?? [];

    const urls: string[] = [];
    for (const item of posts) {
      const post = item && typeof item === 'object' ? (item as Record<string, unknown>).post : null;
      const raw = post && typeof post === 'object' ? (post as Record<string, unknown>).url : null;
      if (typeof raw !== 'string') continue;
      const clean = asUrl(raw);
      if (!clean || excluded(clean)) continue;
      // Drop the aggregator's own media (pictrs images) and anything that is
      // plainly a file rather than a directory — those are the community's
      // chatter, not a server to walk.
      if (/\/pictrs\//i.test(clean)) continue;
      if (/\.(jpe?g|png|gif|webp|avif|svg|mp4|mp3)$/i.test(new URL(clean).pathname)) continue;
      urls.push(clean);
    }
    if (urls.length > 0) feeds.set(cacheKey, { urls, at: Date.now() });
    return urls.length > 0 ? urls : (cached?.urls ?? []);
  } catch {
    return cached?.urls ?? [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The Lemmy route: the open-directory community, read across instances.
 *
 * Every configured instance is asked for its copy of the communities, because a
 * federated post lives on whichever instance its author used and a single
 * instance only sees what it has fetched. Lemmy's API is keyless and not rate
 * limited the way Reddit's feed is, so this is the current half of the
 * aggregation — a stream of directories people just found.
 */
export async function randomLemmyDirectories(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const jobs: Promise<string[]>[] = [];
  for (const instance of LEMMY_INSTANCES) {
    for (const community of LEMMY_COMMUNITIES) {
      jobs.push(lemmyFeed(instance, community));
    }
  }

  const batches = await Promise.all(jobs);
  const pool = new Set<string>();
  for (const urls of batches) for (const url of urls) pool.add(url);
  if (pool.size === 0) return [];

  const drawn = [...pool];
  shuffle(drawn, random);
  return take(drawn.slice(0, Math.max(count * 6, 60)), count);
}

/* ------------------------------------------------------------- validation */

/**
 * The confession: does this page announce itself as a file listing?
 *
 * Only `<title>` and `<h1>` are consulted, because those are the two places an
 * index generator puts the string and both are cheap to find. Case is ignored —
 * Apache writes "Index of /", nginx "Index of /", lighttpd the same, but a
 * themed server may have re-cased it; requiring the exact capitalisation would
 * throw away real directories to prove a point.
 *
 * Object storage is the one exception, and it is not a loosening so much as the
 * same test in another dialect: an S3 or GCS bucket that is open to the world
 * answers with `<ListBucketResult>`, which is precisely the sentence "here is a
 * listing of everything in this bucket".
 */
export function isIndexListing(html: string): boolean {
  for (const tag of ['title', 'h1']) {
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) !== null) {
      const text = match[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      // Apache and lighttpd write "Index of /". nginx autoindex, Python's
      // `http.server` and IIS write "Directory listing for /" or "Directory
      // listing" instead — the same confession in a different dialect, and
      // excluding them would throw away a large share of real file trees.
      if (/index of \//i.test(text) || /directory listing/i.test(text)) return true;
    }
  }
  // Google Cloud Storage's XML dialect, and a couple of less common servers.
  if (/ListBucketResult|ListAllMyBucketsResult/.test(html)) return true;
  // IIS's listing has no title tag to speak of; its body carries the marker.
  if (/\[To Parent Directory\]/i.test(html)) return true;
  return false;
}
