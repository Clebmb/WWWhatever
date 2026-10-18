/**
 * searchapi — find live sites through a search engine's own API.
 *
 * Instead of inventing names or sampling an index, this asks a search engine
 * about a *random subject* and takes the pages that come back. The randomness is
 * in the query, not the result: draw a random one-to-three word phrase from the
 * same word list the constructed-domain source uses, search for it, and any
 * result is then a real page about something nobody chose deliberately.
 *
 * Two providers are wired up, both keyed:
 *
 *   brave    https://api.search.brave.com/res/v1/web/search   X-Subscription-Token
 *   mojeek   https://api.mojeek.com/search                    ?api_key=
 *
 * Two things are done to keep a sweep cheap. Queries are drawn in small parallel
 * bursts rather than one at a time, and results are kept in a short-lived buffer
 * so a second batch draws from what the first already fetched — Brave's free
 * tier allows one query per second, and a naive "one query per batch" loop would
 * exhaust it in seconds and start collecting 429s.
 *
 * Every failure is soft: a missing key, a rate limit, a 500 or a nonsense body
 * all come back as "no candidates" so the caller simply tries again. The key
 * check that gives the user a real message lives in the route, not here.
 */

import { WORDS } from './words';
import { randomEsotericQuery } from './esoteric';

/** The search engines we know how to query. */
export type SearchProvider = 'brave' | 'mojeek';

/** What a provider needs and where it lives, for display and for the UI. */
export interface ProviderInfo {
  id: SearchProvider;
  /** Shown in the sidebar. */
  label: string;
  /** The host, so the sidebar can say what will be contacted. */
  host: string;
  /** Environment variables that may carry the key, in order of preference. */
  keyEnv: readonly string[];
  /** Where to get one, shown when the key is missing. */
  signup: string;
}

export const PROVIDERS: Record<SearchProvider, ProviderInfo> = {
  brave: {
    id: 'brave',
    label: 'BRAVE SEARCH API',
    host: 'api.search.brave.com',
    keyEnv: ['BRAVE_SEARCH_API_KEY', 'BRAVE_API_KEY'],
    signup: 'https://brave.com/search/api/',
  },
  mojeek: {
    id: 'mojeek',
    label: 'MOJEEK',
    host: 'api.mojeek.com',
    keyEnv: ['MOJEEK_API_KEY'],
    signup: 'https://www.mojeek.com/services/search/web-search-api/',
  },
};

/** Base URLs, overridable so a mock can stand in for a provider in a test. */
const BRAVE_BASE = (process.env.BRAVE_SEARCH_BASE_URL ?? 'https://api.search.brave.com').replace(/\/$/, '');
const MOJEEK_BASE = (process.env.MOJEEK_BASE_URL ?? 'https://api.mojeek.com').replace(/\/$/, '');

/** Per-request timeout (ms). Search APIs answer fast or not at all. */
const REQUEST_TIMEOUT_MS = 8_000;
/**
 * How many random queries one refill runs. One is enough: a query asks for 20
 * results, which is already more candidates than a batch of probes.
 */
const QUERIES_PER_REFILL = 1;
/**
 * Minimum gap between two queries to the same provider (ms).
 *
 * Brave's free tier allows one query per second, and it is enforced: two
 * parallel queries reliably collect a 429 on one of them, and a burst of
 * back-to-back sweeps collects them on both. Requests are therefore queued
 * rather than fired together — a sweep takes a second longer and answers,
 * instead of being fast and empty.
 */
const MIN_QUERY_INTERVAL_MS = 1_100;
/** Results wanted per query. Both providers accept 20. */
const PER_QUERY = 20;
/** How long buffered URLs stay usable (ms). */
const BUFFER_TTL_MS = 3 * 60 * 1000;
/** Words in a random query. Mostly single words; see `randomQuery`. */
const MAX_QUERY_WORDS = 3;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** The key for a provider, or null when it has not been configured. */
export function providerKey(provider: SearchProvider): string | null {
  for (const name of PROVIDERS[provider].keyEnv) {
    const value = process.env[name];
    if (value && value.trim().length > 0) return value.trim();
  }
  return null;
}

/** Is this provider usable right now? */
export function providerReady(provider: SearchProvider): boolean {
  return providerKey(provider) !== null;
}

/** One result, as far as we care. */
interface SearchHit {
  url: string;
  title: string | null;
}

/** Results already paid for but not yet handed out, keyed by provider and mode. */
const buffers = new Map<string, { hits: SearchHit[]; at: number }>();

/**
 * The buffer key. Esoteric and ordinary results are kept apart: without this,
 * a sweep that unlocked esoteric knowledge would keep handing out occult text
 * dumps for the rest of the buffer's life after it was switched back off.
 */
function bufferKey(provider: SearchProvider, esoteric: boolean): string {
  return esoteric ? `${provider}:esoteric` : provider;
}

/** A random phrase to search for. */
function randomQuery(random: () => number): string {
  // One word most of the time: a single common word returns the widest and least
  // predictable spread, and anything narrower starts reading like a topic list.
  const words = random() < 0.7 ? 1 : 1 + Math.floor(random() * (MAX_QUERY_WORDS - 1)) + 1;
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
  return picked.join(' ');
}

/** Read a string field off an unknown JSON object. */
function field(value: unknown, key: string): string | null {
  if (!value || typeof value !== 'object') return null;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === 'string' ? found : null;
}

/** Pull URLs out of a Brave web-search response. */
function parseBrave(json: unknown): SearchHit[] {
  const web = (json as { web?: unknown } | null)?.web;
  const results = (web as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  const hits: SearchHit[] = [];
  for (const result of results) {
    const url = field(result, 'url');
    if (url) hits.push({ url, title: field(result, 'title') });
  }
  return hits;
}

/** Pull URLs out of a Mojeek response. */
function parseMojeek(json: unknown): SearchHit[] {
  const response = (json as { response?: unknown } | null)?.response;
  // Mojeek reports failures as `status` on the response object, not an HTTP code.
  if (field(response, 'status')?.startsWith('ERROR')) return [];
  const results = (response as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  const hits: SearchHit[] = [];
  for (const result of results) {
    const url = field(result, 'url');
    if (url) hits.push({ url, title: field(result, 'title') });
  }
  return hits;
}

/**
 * Wait until this provider is allowed to be called again.
 *
 * A promise chain per provider, not a timestamp check: two calls arriving in the
 * same tick would both read the same "last called at" and both go out, which is
 * the parallel burst the pacing exists to prevent.
 */
const lastCallAt = new Map<SearchProvider, number>();
const gates = new Map<SearchProvider, Promise<void>>();

async function pace(provider: SearchProvider, random: () => number): Promise<void> {
  const previous = gates.get(provider) ?? Promise.resolve();
  const mine = previous.then(async () => {
    const last = lastCallAt.get(provider) ?? 0;
    const wait = MIN_QUERY_INTERVAL_MS - (Date.now() - last);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCallAt.set(provider, Date.now());
  });
  gates.set(provider, mine.catch(() => undefined));
  // Jitter the gap slightly so a long sweep does not look like a metronome.
  await mine;
  await new Promise((resolve) => setTimeout(resolve, Math.floor(random() * 120)));
}

/** One search, at a random result offset so the same query is not always the top page. */
async function searchOnce(
  provider: SearchProvider,
  query: string,
  random: () => number,
): Promise<SearchHit[]> {
  const key = providerKey(provider);
  if (!key) return [];

  await pace(provider, random);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let url: string;
    const headers: Record<string, string> = {
      'user-agent': USER_AGENT,
      accept: 'application/json',
    };

    if (provider === 'brave') {
      const offset = Math.floor(random() * 5); // 0–4: skip the most obvious page
      url =
        `${BRAVE_BASE}/res/v1/web/search?q=${encodeURIComponent(query)}` +
        `&count=${PER_QUERY}&offset=${offset}&safesearch=off&text_decorations=false`;
      headers['x-subscription-token'] = key;
    } else {
      // Mojeek pages results rather than offsetting them; page 1 is the tail.
      const start = 1 + Math.floor(random() * 5);
      url =
        `${MOJEEK_BASE}/search?q=${encodeURIComponent(query)}` +
        `&api_key=${encodeURIComponent(key)}&fmt=json&t=${PER_QUERY}&s=${start}`;
    }

    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return [];
    }

    const json: unknown = await res.json();
    return provider === 'brave' ? parseBrave(json) : parseMojeek(json);
  } catch {
    // Offline, aborted, a 429, or a body that is not JSON: all just a dry batch.
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch a fresh set of results for a provider. */
async function refill(
  provider: SearchProvider,
  random: () => number,
  esoteric: boolean,
): Promise<SearchHit[]> {
  const queries: string[] = [];
  for (let i = 0; i < QUERIES_PER_REFILL; i += 1) {
    for (let guard = 0; guard < 4; guard += 1) {
      // Esoteric mode intercepts the query itself: instead of a random
      // dictionary word, the search names an occult subject and points at the
      // public-domain text dumps that actually hold it.
      const query = esoteric ? randomEsotericQuery(random) : randomQuery(random);
      if (!queries.includes(query)) {
        queries.push(query);
        break;
      }
    }
  }

  const batches = await Promise.all(queries.map((query) => searchOnce(provider, query, random)));
  return batches.flat();
}

/**
 * Run one query verbatim and hand back its URLs.
 *
 * The random-query sources below build their own phrasing; this is for callers
 * that already know exactly what to ask — the Open Directory Harvester's dork is
 * a fixed operator expression, not a random word, and it must not be buffered
 * with anybody else's results. Still paced through the same gate, because the
 * provider's rate limit does not care why we are asking.
 */
export async function searchRawQuery(options: {
  provider: SearchProvider;
  query: string;
  random?: () => number;
}): Promise<string[]> {
  const { provider, query, random = Math.random } = options;
  if (!providerReady(provider)) return [];

  const hits = await searchOnce(provider, query, random);
  const urls: string[] = [];
  for (const hit of hits) {
    try {
      const parsed = new URL(hit.url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
    } catch {
      continue;
    }
    urls.push(hit.url);
  }
  return urls;
}

/**
 * Up to `count` candidate URLs from a search provider, one per host.
 *
 * Served from the buffer when it is warm, so a burst of batches costs one set of
 * queries rather than one per batch.
 */
export async function searchRandomUrls(options: {
  provider: SearchProvider;
  random?: () => number;
  count?: number;
  /** Force queries toward public-domain occult text collections. */
  esoteric?: boolean;
}): Promise<string[]> {
  const { provider, random = Math.random, count = 12, esoteric = false } = options;
  if (!providerReady(provider)) return [];

  const key = bufferKey(provider, esoteric);
  const buffered = buffers.get(key);
  const fresh = buffered && Date.now() - buffered.at < BUFFER_TTL_MS ? buffered.hits : null;

  // Refill only when the buffer is nearly dry, and keep whatever was left.
  // Waiting for a *full* batch before serving would re-query the API on every
  // batch, which is exactly the pattern that collects 429s on a
  // one-query-per-second tier.
  let pool = fresh ?? [];
  if (pool.length < Math.max(1, Math.ceil(count / 4))) {
    pool = [...pool, ...(await refill(provider, random, esoteric))];
  }

  // Hand out one URL per host, dropping the rest back for the next batch.
  const urls: string[] = [];
  const hosts = new Set<string>();
  const leftover: SearchHit[] = [];

  for (const hit of pool) {
    let host: string;
    try {
      const parsed = new URL(hit.url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      host = parsed.hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    if (hosts.has(host)) {
      leftover.push(hit);
      continue;
    }
    if (urls.length >= count) {
      leftover.push(hit);
      continue;
    }
    hosts.add(host);
    urls.push(hit.url);
  }

  buffers.set(key, { hits: leftover, at: Date.now() });
  return urls;
}

/** Fisher–Yates, so the weighting below does not always favour the same tail. */
function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * OBSCURA: one query, several engines, and a bias toward the lonely result.
 *
 * Every other search source takes one engine's word for it. This one asks every
 * configured engine the *same* random question and then sorts the answers by how
 * many of them agreed: a page three engines all return is popular, and the web
 * already knows how to surface popular pages. A page only one engine found is
 * the interesting kind — the deep, indexed-by-accident, half-forgotten corner —
 * so those are handed out first, and the agreed-upon ones only pad the batch
 * when the lonely ones run dry. Order within each rank is shuffled, so the same
 * query does not always surface the same handful.
 */
export async function searchObscuraUrls(options: {
  random?: () => number;
  count?: number;
  /** Force queries toward public-domain occult text collections. */
  esoteric?: boolean;
}): Promise<string[]> {
  const { random = Math.random, count = 12, esoteric = false } = options;
  const engines = (Object.keys(PROVIDERS) as SearchProvider[]).filter(providerReady);
  if (engines.length === 0) return [];

  const query = esoteric ? randomEsotericQuery(random) : randomQuery(random);
  const batches = await Promise.all(engines.map((engine) => searchOnce(engine, query, random)));

  // One entry per host, carrying which engines returned it. Working per host
  // rather than per URL collapses the `www.` / trailing-slash duplicates that
  // two engines disagree about but that are clearly the same page.
  const byHost = new Map<string, { url: string; engines: Set<SearchProvider> }>();
  engines.forEach((engine, i) => {
    for (const hit of batches[i]) {
      let host: string;
      try {
        const parsed = new URL(hit.url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
        host = parsed.hostname.replace(/^www\./, '');
      } catch {
        continue;
      }
      const found = byHost.get(host);
      if (found) found.engines.add(engine);
      else byHost.set(host, { url: hit.url, engines: new Set([engine]) });
    }
  });

  const entries = [...byHost.values()];
  const lonely = shuffled(entries.filter((entry) => entry.engines.size === 1), random);
  const agreed = shuffled(entries.filter((entry) => entry.engines.size > 1), random);
  return [...lonely, ...agreed].slice(0, count).map((entry) => entry.url);
}

/** A one-line reason a provider cannot be used, for the sources endpoint. */
export function providerProblem(provider: SearchProvider): string | null {
  if (providerReady(provider)) return null;
  const info = PROVIDERS[provider];
  return `NO API KEY DETECTED — set ${info.keyEnv[0]} in .env.local (${info.signup}) and restart`;
}
