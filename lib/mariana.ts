/**
 * mariana — deliberate deep pagination across the engines that still allow it.
 *
 * Every ordinary search source takes the first page and stops. That page is the
 * popular web: the same dictionaries, wikis and content farms every engine
 * agrees on. Mariana does the opposite. It walks the *same* query down through
 * the results — page after page, dozens of pages deep — until result 300 and
 * beyond, which is the point past which the mainstream engines stop ranking and
 * the actual strange, old, hand-made web begins.
 *
 * Five engines, each addressed the way its own pagination works:
 *
 *   marginalia  api.marginalia.nu/public/search/<query>?page=N    (keyless)
 *   rightdao    rightdao.com/search?q=<query>&start=N             (keyless)
 *   wiby        wiby.me/?q=<query>&p=N                            (keyless)
 *   mojeek      api.mojeek.com/search?q=&s=N                      (keyed)
 *   brave       api.search.brave.com/res/v1/web/search?offset=N   (keyed)
 *
 * The keyless engines still have limits, and Brave stops at an offset of 9 (so
 * about 200 results) — Mariana reports how deep each engine actually got rather
 * than pretending they are all equal. Every failure is soft: a missing key, a
 * rate limit, an engine that changed its markup all come back as "that engine
 * contributed nothing", so a dive still returns whatever the others found.
 *
 * Server-only: it reads keys from the environment.
 */

import { WORDS } from './words';
import { providerKey, providerReady } from './searchapi';
import {
  MARIANA_ENGINES,
  MARIANA_ENGINE_INFO,
  MARIANA_DEFAULT_DEPTH,
  MARIANA_MAX_DEPTH,
  MARIANA_MIN_DEPTH,
  type MarianaEngine,
  type MarianaEngineReport,
  type MarianaOutcome,
  type MarianaResult,
} from './hunt';

/** How long any single engine request may take (ms). */
const REQUEST_TIMEOUT_MS = 12_000;
/** A breather between two pages of the same engine, to stay polite. */
const PAGE_GAP_MS = 140;
/**
 * The keyed engines enforce a rate limit (Brave's free tier is one query per
 * second), so their pages are spaced rather than fired back to back — otherwise
 * every page after the first collects a 429 and the dive stalls at one page.
 */
const KEYED_GAP_MS = 1_100;

/** Results per page, by engine — their own limits, not ours. */
const BRAVE_PER_PAGE = 20;
const BRAVE_MAX_OFFSET = 9;
const MOJEEK_PER_PAGE = 10;
const RIGHTDAO_PER_PAGE = 12;
const WIBY_PER_PAGE = 12;
const MARGINALIA_PER_PAGE = 100;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** Base URLs, overridable so a mock can stand in during a test. */
const MARGINALIA_API =
  process.env.MARGINALIA_API ?? 'https://api.marginalia.nu/public/search';
const MOJEEK_API = (process.env.MOJEEK_BASE_URL ?? 'https://api.mojeek.com').replace(/\/$/, '');
const BRAVE_API = (process.env.BRAVE_SEARCH_BASE_URL ?? 'https://api.search.brave.com').replace(/\/$/, '');
const WIBY_SEARCH = process.env.WIBY_SEARCH ?? 'https://wiby.me/';
const RIGHTDAO_SEARCH = process.env.RIGHTDAO_SEARCH ?? 'https://rightdao.com/search';

/** Can this engine be queried right now? Keyed engines need their key. */
export function marianaReady(engine: MarianaEngine): boolean {
  if (engine === 'mojeek') return providerReady('mojeek');
  if (engine === 'brave') return providerReady('brave');
  return true;
}

/** Which engines the tool can offer, for `/api/sources`. */
export function marianaAvailability(): Record<MarianaEngine, boolean> {
  return {
    marginalia: true,
    mojeek: marianaReady('mojeek'),
    rightdao: true,
    wiby: true,
    brave: marianaReady('brave'),
  };
}

/** The engines that are unavailable because their key is missing, for the UI. */
export function marianaKeyless(): MarianaEngine[] {
  return MARIANA_ENGINES.filter(
    (engine) => MARIANA_ENGINE_INFO[engine].keyed && !marianaReady(engine),
  );
}

/** A random query, drawn from common words so the result set is deep enough. */
function randomMarianaQuery(random: () => number): string {
  const words = random() < 0.5 ? 1 : 2;
  const picked: string[] = [];
  for (let i = 0; i < words; i += 1) {
    for (let guard = 0; guard < 6; guard += 1) {
      const word = WORDS[Math.floor(random() * WORDS.length) % WORDS.length];
      if (!picked.includes(word)) {
        picked.push(word);
        break;
      }
    }
  }
  return picked.join(' ') || 'archive';
}

/** One engine page, before it is ranked. */
interface RawHit {
  url: string;
  title: string | null;
}

/** Fetch text with a timeout, treating every failure as "nothing here". */
async function getText(url: string, headers?: Record<string, string>): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: '*/*', ...headers },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return null;
    }
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch JSON, treating every failure as "nothing here". */
async function getJson(url: string, headers?: Record<string, string>): Promise<unknown> {
  const text = await getText(url, { accept: 'application/json', ...headers });
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Strip tags and decode the handful of entities a title tends to carry. */
function decodeText(raw: string): string | null {
  const text = raw
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 0 ? text : null;
}

/** Only http(s) addresses, normalised. */
function absolute(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/* ------------------------------------------------------------ page readers */

/** Marginalia's keyless public API — `page` is 1-indexed. */
async function marginaliaPage(query: string, index: number): Promise<RawHit[] | null> {
  const count = MARGINALIA_PER_PAGE;
  const url = `${MARGINALIA_API}/${encodeURIComponent(query)}?count=${count}&page=${index}`;
  const json = await getJson(url);
  if (json === null) return null;
  const results = json && typeof json === 'object' ? (json as Record<string, unknown>).results : undefined;
  if (!Array.isArray(results)) return [];
  const hits: RawHit[] = [];
  for (const item of results) {
    if (!item || typeof item !== 'object') continue;
    const raw = (item as Record<string, unknown>).url;
    const url2 = typeof raw === 'string' ? absolute(raw) : null;
    if (!url2) continue;
    const title = (item as Record<string, unknown>).title;
    hits.push({ url: url2, title: typeof title === 'string' ? decodeText(title) : null });
  }
  return hits;
}

/** Wiby — a small web index, results in `<a class="tlink">`, pages via `p`. */
async function wibyPage(query: string, index: number): Promise<RawHit[] | null> {
  const html = await getText(`${WIBY_SEARCH}?q=${encodeURIComponent(query)}&p=${index}`);
  if (html === null) return null;
  const hits: RawHit[] = [];
  const re = /<a class="tlink" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const url = absolute(match[1]);
    if (url) hits.push({ url, title: decodeText(match[2]) });
  }
  return hits;
}

/**
 * Right Dao — results in `<div class="item">`, pages via `start`.
 *
 * The first page must omit `start` entirely: `start=0` comes back with a blank
 * result list, while no parameter at all is the real front page. Later pages
 * begin at `start=1` and step by the page size.
 */
async function rightDaoPage(query: string, start: number): Promise<RawHit[] | null> {
  const url =
    start > 0
      ? `${RIGHTDAO_SEARCH}?q=${encodeURIComponent(query)}&start=${start}`
      : `${RIGHTDAO_SEARCH}?q=${encodeURIComponent(query)}`;
  const html = await getText(url);
  if (html === null) return null;
  const hits: RawHit[] = [];
  const re = /<div class="title"><a href="([^"]+)"[^>]*>([\s\S]*?)<\/a><\/div>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const url = absolute(match[1]);
    if (url) hits.push({ url, title: decodeText(match[2]) });
  }
  return hits;
}

/** Mojeek's API — `s` is the start offset. */
async function mojeekPage(query: string, start: number): Promise<RawHit[] | null> {
  const key = providerKey('mojeek');
  if (!key) return [];
  const url =
    `${MOJEEK_API}/search?q=${encodeURIComponent(query)}` +
    `&api_key=${encodeURIComponent(key)}&fmt=json&t=${MOJEEK_PER_PAGE}&s=${start}`;
  const json = await getJson(url);
  if (json === null) return null;
  const response = json && typeof json === 'object' ? (json as Record<string, unknown>).response : undefined;
  const results =
    response && typeof response === 'object' ? (response as Record<string, unknown>).results : undefined;
  if (!Array.isArray(results)) return [];
  const hits: RawHit[] = [];
  for (const item of results) {
    if (!item || typeof item !== 'object') continue;
    const raw = (item as Record<string, unknown>).url;
    const url2 = typeof raw === 'string' ? absolute(raw) : null;
    if (!url2) continue;
    const title = (item as Record<string, unknown>).title;
    hits.push({ url: url2, title: typeof title === 'string' ? decodeText(title) : null });
  }
  return hits;
}

/** Brave's API — `offset` steps of 10 pages, the hard limit of the endpoint. */
async function bravePage(query: string, offset: number): Promise<RawHit[] | null> {
  const key = providerKey('brave');
  if (!key) return [];
  const url =
    `${BRAVE_API}/res/v1/web/search?q=${encodeURIComponent(query)}` +
    `&count=${BRAVE_PER_PAGE}&offset=${offset}&safesearch=off&text_decorations=false`;
  const json = await getJson(url, { 'x-subscription-token': key });
  if (json === null) return null;
  const web = json && typeof json === 'object' ? (json as Record<string, unknown>).web : undefined;
  const results = web && typeof web === 'object' ? (web as Record<string, unknown>).results : undefined;
  if (!Array.isArray(results)) return [];
  const hits: RawHit[] = [];
  for (const item of results) {
    if (!item || typeof item !== 'object') continue;
    const raw = (item as Record<string, unknown>).url;
    const url2 = typeof raw === 'string' ? absolute(raw) : null;
    if (!url2) continue;
    const title = (item as Record<string, unknown>).title;
    hits.push({ url: url2, title: typeof title === 'string' ? decodeText(title) : null });
  }
  return hits;
}

/* ------------------------------------------------------------- the dive */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Walk one engine down to the target depth, page by page. */
async function diveEngine(
  engine: MarianaEngine,
  query: string,
  depth: number,
  deadline: number,
): Promise<{ results: MarianaResult[]; report: MarianaEngineReport }> {
  const perPage =
    engine === 'marginalia'
      ? MARGINALIA_PER_PAGE
      : engine === 'mojeek'
        ? MOJEEK_PER_PAGE
        : engine === 'brave'
          ? BRAVE_PER_PAGE
          : engine === 'wiby'
            ? WIBY_PER_PAGE
            : RIGHTDAO_PER_PAGE;

  // Brave cannot page past an offset of 9; everything else is bounded by depth.
  const maxPages =
    engine === 'brave'
      ? BRAVE_MAX_OFFSET + 1
      : Math.max(1, Math.ceil(depth / perPage));

  const results: MarianaResult[] = [];
  let rank = 0;
  /** How many requests this engine actually made, retries included. */
  let requests = 0;
  let unreachable = false;

  const pageGap = engine === 'brave' || engine === 'mojeek' ? KEYED_GAP_MS : PAGE_GAP_MS;

  const fetchPage = (page: number): Promise<RawHit[] | null> => {
    requests += 1;
    if (engine === 'marginalia') return marginaliaPage(query, page + 1);
    if (engine === 'wiby') return wibyPage(query, page + 1);
    if (engine === 'rightdao') return rightDaoPage(query, page === 0 ? 0 : page * RIGHTDAO_PER_PAGE + 1);
    if (engine === 'mojeek') return mojeekPage(query, page * MOJEEK_PER_PAGE);
    return bravePage(query, page);
  };

  // The keyless engines have no key to spend and tolerate a few requests at
  // once, so their pages are read in small parallel batches; the keyed engines
  // are paced one at a time. Either way, ranks are assigned in page order.
  const batchSize = engine === 'brave' || engine === 'mojeek' ? 1 : 4;

  let page = 0;
  let stop = false;
  while (page < maxPages && !stop && Date.now() < deadline) {
    const batch: number[] = [];
    for (let i = 0; i < batchSize && page + i < maxPages; i += 1) batch.push(page + i);

    if (page > 0) await sleep(pageGap);

    const answers = await Promise.all(
      batch.map(async (index) => {
        let hits = await fetchPage(index);
        // A single dark first page is most often a rate limit rather than a dead
        // engine — Marginalia's shared public key, especially — so give it one
        // more try before calling the engine unreachable.
        if (hits === null && index === 0) {
          await sleep(700);
          hits = await fetchPage(index);
        }
        return { page: index, hits };
      }),
    );

    for (const answer of answers) {
      // A null means the engine itself did not answer, which is worth reporting;
      // an empty page means we simply ran past the end of its index.
      if (answer.hits === null) {
        if (rank === 0 && answer.page === 0) unreachable = true;
        stop = true;
        break;
      }
      if (answer.hits.length === 0) {
        stop = true;
        break;
      }

      // Results within a page are consecutive ranks. A page can repeat one
      // already read; dedupe here keeps `rank` honest.
      const seen = new Set(results.map((entry) => entry.url));
      let added = 0;
      for (const hit of answer.hits) {
        rank += 1;
        if (seen.has(hit.url)) continue;
        seen.add(hit.url);
        results.push({ url: hit.url, title: hit.title, engine, rank });
        added += 1;
      }
      if (added === 0 || rank >= depth) {
        stop = true;
        break;
      }
    }

    page += batch.length;
  }

  return {
    results,
    report: {
      engine,
      pages: requests,
      found: results.length,
      reached: rank,
      skipped: unreachable && results.length === 0 ? 'unreachable' : null,
    },
  };
}

/**
 * One Mariana dive: a query, the engines to ask, and how deep to walk.
 *
 * Engines run in parallel, pages within an engine are read in order, and the
 * whole thing is bounded by a deadline so a slow engine cannot hold up a dive
 * the others have already answered.
 */
export async function searchMariana(options: {
  mode?: 'random' | 'search';
  query?: string;
  depth?: number;
  engines?: MarianaEngine[];
  random?: () => number;
  /** Hard cap on the whole dive, in ms. */
  deadlineMs?: number;
} = {}): Promise<MarianaOutcome & { error?: string }> {
  const {
    mode = 'search',
    depth = MARIANA_DEFAULT_DEPTH,
    engines,
    random = Math.random,
    deadlineMs = 45_000,
  } = options;

  const started = Date.now();
  const wantedDepth = Math.min(MARIANA_MAX_DEPTH, Math.max(MARIANA_MIN_DEPTH, depth));
  const query =
    mode === 'random' ? randomMarianaQuery(random) : (options.query ?? '').trim();

  const reports: MarianaEngineReport[] = [];
  if (query.length === 0) {
    return {
      query: '',
      mode,
      depth: wantedDepth,
      results: [],
      engines: [],
      ms: Date.now() - started,
      error: 'type something to dive toward',
    };
  }

  // Which engines to ask, and which were asked but cannot run.
  const requested = (engines && engines.length > 0 ? engines : MARIANA_ENGINES).filter((engine) =>
    MARIANA_ENGINE_INFO[engine] !== undefined,
  );
  const active: MarianaEngine[] = [];
  for (const engine of requested) {
    if (marianaReady(engine)) active.push(engine);
    else
      reports.push({ engine, pages: 0, found: 0, reached: 0, skipped: 'no-key' });
  }

  const deadline = started + deadlineMs;
  const dives = await Promise.all(
    active.map((engine) => diveEngine(engine, query, wantedDepth, deadline)),
  );

  const results: MarianaResult[] = [];
  const seen = new Set<string>();
  for (const dive of dives) {
    reports.push(dive.report);
    for (const result of dive.results) {
      if (seen.has(result.url)) continue;
      seen.add(result.url);
      results.push(result);
    }
  }

  // Deepest first: the whole point is the far end of the index, so the rarest
  // results — the ones a first page would never show — lead the list.
  results.sort((a, b) => b.rank - a.rank || a.engine.localeCompare(b.engine));

  const ran = reports.filter((report) => report.skipped === null);
  const error =
    results.length === 0
      ? ran.length === 0
        ? 'no engine could be reached — the keyless indexes may be down, and the keyed ones need a key'
        : 'nothing came back that deep — try a broader word, or a shallower depth'
      : undefined;

  return {
    query,
    mode,
    depth: wantedDepth,
    results,
    engines: reports,
    ms: Date.now() - started,
    error,
  };
}

/** Exposed so the tool can name what it is about to ask. */
export { hostOf as marianaHostOf };
