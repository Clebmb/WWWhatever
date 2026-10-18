/**
 * needle — find the queries almost nothing answers.
 *
 * A search for a common word has millions of results, and the first page is the
 * same handful of enormous sites everyone already knows. A search that has only
 * three pages has no crowd to hide in: what comes back is the thing itself — the
 * one forum thread, the personal page, the scan of a booklet nobody else put
 * online. Rarity is the whole signal, so the tool hunts for it directly.
 *
 * It draws an evocative pair of words, asks the engine for that *exact phrase*
 * in quotes, and counts what comes back. Most pairs answer nothing at all, some
 * answer thousands, and a few — the ones worth keeping — answer a small,
 * countable handful. Only those are kept, and only their pages are shown.
 *
 * The count is read honestly rather than assumed: an engine answers at most one
 * page of results (20), so a page that comes back full is not "rare", it is
 * capped. When a full page arrives the tool asks for the *next* one; if anything
 * is there, the query is not a needle, and only a query that genuinely ends after
 * the first page is allowed through.
 *
 * Two engines are wired up, both approached the way the rest of the app already
 * approaches them:
 *
 *   brave    https://api.search.brave.com/res/v1/web/search   X-Subscription-Token
 *   mojeek   https://api.mojeek.com/search                    ?api_key=
 *
 * Queries are paced one per second: the free tiers enforce that, and a needle
 * hunt is a long run of questions, exactly the shape that collects rate limits.
 *
 * Server-only: it reads keys from the environment.
 */

import {
  NEEDLE_MAX,
  NEEDLE_MIN,
  type Needle,
  type NeedleOutcome,
  type NeedlePage,
} from './hunt';
import { PROVIDERS, providerKey, providerReady, type SearchProvider } from './searchapi';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
/** Per-request timeout (ms). An engine answers fast or not at all. */
const REQUEST_TIMEOUT_MS = 8_000;
/**
 * Minimum gap between two queries to the same engine (ms). Brave's free tier
 * allows one query per second and enforces it, and a needle hunt is a long run
 * of questions — the exact shape that would collect 429s if fired together.
 */
const MIN_QUERY_INTERVAL_MS = 1_100;
/** Results wanted per page. Both engines accept 20, and 20 is the most either gives. */
const PER_QUERY = 20;
/** How many needles to keep by default, and the most that can be asked for. */
const DEFAULT_NEEDLES = 5;
const MAX_NEEDLES = 8;
/** How many phrases to try by default, and the hard ceiling on a pass. */
const DEFAULT_PROBES = 30;
const MAX_PROBES = 48;
/** How long a whole pass may run, in ms. */
const DEADLINE_MS = 50_000;
/** Consecutive transport failures before the pass gives up and reports the key. */
const FAILURE_LIMIT = 3;

/** Base URLs, overridable so a mock can stand in during a test. */
const BRAVE_API = (process.env.BRAVE_SEARCH_BASE_URL ?? 'https://api.search.brave.com').replace(/\/$/, '');
const MOJEEK_API = (process.env.MOJEEK_BASE_URL ?? 'https://api.mojeek.com').replace(/\/$/, '');

/** Engines in the order they are preferred. Only the keyed ones can be asked. */
const PROVIDER_ORDER: readonly SearchProvider[] = ['brave', 'mojeek'];

/** The engine a pass will use, or null when no search key is configured. */
export function needleProvider(): SearchProvider | null {
  return PROVIDER_ORDER.find(providerReady) ?? null;
}

/** Can the Needle run at all? For `/api/sources`. */
export function needleAvailability(): boolean {
  return needleProvider() !== null;
}

/**
 * The nouns a needle is drawn from: instruments, weather, small architecture, the
 * objects of a reliquary. Paired with a modifier below, one of these names a
 * poem, a small press, a boat, a colourway, a single page on somebody's site, far
 * more often than it names anything the whole web knows.
 */
const NEEDLE_NOUNS: readonly string[] = [
  'almanac', 'antler', 'anvil', 'apothecary', 'arboretum', 'astrolabe', 'augury', 'aviary',
  'belfry', 'binnacle', 'brazier', 'briar', 'caldera', 'cameo', 'cinder', 'cistern',
  'clockwork', 'codicil', 'colophon', 'compass', 'conclave', 'conservatory', 'crucible', 'driftwood',
  'elixir', 'ember', 'escarpment', 'estuary', 'falconry', 'fathom', 'filigree', 'firefly',
  'flint', 'folio', 'fresco', 'gable', 'garland', 'gazetteer', 'gimbal', 'ginkgo',
  'glacier', 'glyph', 'granite', 'gypsum', 'heather', 'hemlock', 'horology', 'inkwell',
  'ironwork', 'keystone', 'kiln', 'lattice', 'lichen', 'lighthouse', 'linden', 'lodestone',
  'menhir', 'meridian', 'minaret', 'monsoon', 'moraine', 'mosaic', 'mullein', 'nocturne',
  'ocarina', 'ossuary', 'parchment', 'pendulum', 'pennant', 'plinth', 'quarry', 'quill',
  'rampart', 'ravine', 'relic', 'resin', 'reverie', 'rookery', 'rosette', 'rowan',
  'rubric', 'runestone', 'sandglass', 'scriptorium', 'sepulchre', 'sextant', 'shard', 'sheaf',
  'sigil', 'skein', 'spindle', 'spire', 'stamen', 'steeple', 'sumac', 'suture',
  'sycamore', 'talisman', 'tarn', 'thistle', 'tinder', 'trellis', 'tumulus', 'undertow',
  'vesper', 'vintner', 'warden', 'whetstone', 'whimbrel', 'willow', 'windlass', 'yarrow',
  'marigold', 'reliquary', 'orrery', 'vexillum', 'herbarium', 'vellum', 'observatory', 'foundry',
  'hourglass', 'lantern', 'ledger', 'larch', 'verdigris',
];

/**
 * The modifiers a needle is drawn from: colours, materials, and quiet qualities.
 *
 * A pair drawn as modifier-plus-noun reads like a real thing — a fabric colourway,
 * a paint, a small boat, an album — which is exactly the kind of phrase that
 * exists in three places rather than three million. Two bare nouns mostly answer
 * nothing at all, so the nouns are paired with one of these.
 */
const NEEDLE_MODIFIERS: readonly string[] = [
  'amber', 'ashen', 'azure', 'black', 'brass', 'bronze', 'cold', 'copper',
  'crimson', 'dark', 'deep', 'dim', 'faded', 'fawn', 'gilded', 'glass',
  'green', 'grey', 'hidden', 'hollow', 'iron', 'ivory', 'leaden', 'linen',
  'lunar', 'marble', 'mossy', 'ochre', 'pale', 'paper', 'pearl', 'quiet',
  'rose', 'russet', 'salt', 'scarlet', 'silver', 'slow', 'soft', 'solar',
  'still', 'storm', 'tawny', 'thin', 'umber', 'velvet', 'white', 'wicker',
  'wild', 'winter', 'wooden', 'obsidian', 'sable', 'coastal', 'frozen', 'burnt',
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Clamp an integer option into range, falling back when it is not a number. */
function clamp(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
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

/** The bare host of a URL, for a label. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Pull pages out of a Brave web-search response. */
function parseBrave(json: unknown): NeedlePage[] {
  const web = (json as { web?: unknown } | null)?.web;
  const results = (web as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  const pages: NeedlePage[] = [];
  for (const result of results) {
    if (!result || typeof result !== 'object') continue;
    const rawUrl = (result as Record<string, unknown>).url;
    const url = typeof rawUrl === 'string' ? absolute(rawUrl) : null;
    if (!url) continue;
    const rawTitle = (result as Record<string, unknown>).title;
    pages.push({ url, title: typeof rawTitle === 'string' ? decodeText(rawTitle) : null, host: hostOf(url) });
  }
  return pages;
}

/** Pull pages out of a Mojeek response. */
function parseMojeek(json: unknown): NeedlePage[] {
  const response = (json as { response?: unknown } | null)?.response;
  // Mojeek reports failures as `status` on the response object, not an HTTP code.
  const status = (response as { status?: unknown } | null)?.status;
  if (typeof status === 'string' && status.startsWith('ERROR')) return [];
  const results = (response as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  const pages: NeedlePage[] = [];
  for (const result of results) {
    if (!result || typeof result !== 'object') continue;
    const rawUrl = (result as Record<string, unknown>).url;
    const url = typeof rawUrl === 'string' ? absolute(rawUrl) : null;
    if (!url) continue;
    const rawTitle = (result as Record<string, unknown>).title;
    pages.push({ url, title: typeof rawTitle === 'string' ? decodeText(rawTitle) : null, host: hostOf(url) });
  }
  return pages;
}

/**
 * When the engine was last asked, so queries can be spaced. One engine is used
 * per pass, so a single timestamp is enough.
 */
let lastCallAt = 0;

/** Wait until the engine may be asked again, then stamp the call. */
async function pace(random: () => number): Promise<void> {
  const wait = MIN_QUERY_INTERVAL_MS - (Date.now() - lastCallAt);
  if (wait > 0) await sleep(wait);
  lastCallAt = Date.now();
  // A little jitter keeps a long pass from looking like a metronome.
  await sleep(Math.floor(random() * 100));
}

/**
 * One page of results for one exact phrase.
 *
 * Returns `null` when the engine itself did not answer — a 429, a timeout, a
 * body that is not JSON — which is distinct from an empty list (the phrase
 * genuinely has no results). The caller counts the two very differently.
 */
async function fetchPage(
  provider: SearchProvider,
  phrase: string,
  page: number,
  random: () => number,
): Promise<NeedlePage[] | null> {
  const key = providerKey(provider);
  if (!key) return [];

  await pace(random);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    // The phrase is quoted, so the engine matches it exactly rather than
    // treating the words as loose suggestions and padding the page.
    const query = encodeURIComponent(`"${phrase}"`);
    const headers: Record<string, string> = {
      'user-agent': USER_AGENT,
      accept: 'application/json',
    };

    let url: string;
    if (provider === 'brave') {
      url =
        `${BRAVE_API}/res/v1/web/search?q=${query}` +
        `&count=${PER_QUERY}&offset=${page}&safesearch=off&text_decorations=false`;
      headers['x-subscription-token'] = key;
    } else {
      url =
        `${MOJEEK_API}/search?q=${query}` +
        `&api_key=${encodeURIComponent(key)}&fmt=json&t=${PER_QUERY}&s=${page * PER_QUERY}`;
    }

    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return null;
    }

    const json: unknown = await res.json();
    return provider === 'brave' ? parseBrave(json) : parseMojeek(json);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask one phrase its result count.
 *
 * A page that comes back *full* is not a rare query — it is a query the engine
 * truncated. So a full first page is followed by a second request: anything on
 * it means the true count is over the window and the phrase is dropped, and an
 * empty second page means the count really is the page size, which is allowed.
 */
async function probePhrase(
  provider: SearchProvider,
  phrase: string,
  random: () => number,
): Promise<{ count: number; pages: NeedlePage[] } | null> {
  const first = await fetchPage(provider, phrase, 0, random);
  if (first === null) return null;

  if (first.length >= PER_QUERY) {
    const second = await fetchPage(provider, phrase, 1, random);
    if (second === null) return null;
    if (second.length > 0) return { count: first.length + second.length, pages: first };
  }

  return { count: first.length, pages: first.slice(0, NEEDLE_MAX) };
}

/** Draw one word from a list. */
function pick(list: readonly string[], random: () => number): string {
  return list[Math.floor(random() * list.length) % list.length];
}

/** A word of a list, never one already used. */
function pickOther(list: readonly string[], avoid: string, random: () => number): string {
  for (let guard = 0; guard < 12; guard += 1) {
    const word = pick(list, random);
    if (word !== avoid) return word;
  }
  return pick(list, random);
}

/**
 * A fresh phrase, never one already asked this pass.
 *
 * Most are a modifier and a noun, because that pair reads like a real, findable
 * thing. The rest are two nouns, which mostly answer nothing — included so the
 * shape of what a needle can be stays wider than a single recipe.
 */
function makePhrase(random: () => number, asked: Set<string>): string {
  for (let guard = 0; guard < 40; guard += 1) {
    let phrase: string;
    if (random() < 0.8) {
      const modifier = pick(NEEDLE_MODIFIERS, random);
      const noun = pick(NEEDLE_NOUNS, random);
      phrase = random() < 0.5 ? `${modifier} ${noun}` : `${noun} ${modifier}`;
    } else {
      const a = pick(NEEDLE_NOUNS, random);
      const b = pickOther(NEEDLE_NOUNS, a, random);
      phrase = `${a} ${b}`;
    }
    if (asked.has(phrase)) continue;
    asked.add(phrase);
    return phrase;
  }
  // Vanishingly unlikely, but never return a duplicate: fall back to a suffix.
  let n = asked.size;
  while (asked.has(`needle ${n}`)) n += 1;
  asked.add(`needle ${n}`);
  return `needle ${n}`;
}

/**
 * One pass of the Needle: probe phrases until enough rare ones are found, the
 * probes run out, or the deadline passes. Kept needles are ordered rarest-first,
 * because a three-page query is stranger than a nineteen-page one.
 */
export async function findNeedles(
  options: {
    /** How many needles to keep. */
    count?: number;
    /** How many phrases to try. */
    probes?: number;
    /** Hard cap on the whole pass, in ms. */
    deadlineMs?: number;
    random?: () => number;
  } = {},
): Promise<NeedleOutcome & { error?: string }> {
  const started = Date.now();
  const want = clamp(options.count, 1, MAX_NEEDLES, DEFAULT_NEEDLES);
  const maxProbes = clamp(options.probes, 1, MAX_PROBES, DEFAULT_PROBES);
  const deadlineMs = options.deadlineMs ?? DEADLINE_MS;
  const random = options.random ?? Math.random;

  const provider = needleProvider();
  if (!provider) {
    const info = PROVIDERS.brave;
    return {
      needles: [],
      probes: 0,
      matched: 0,
      ms: 0,
      error: `NO API KEY DETECTED — set ${info.keyEnv[0]} in .env.local (${info.signup}) and restart`,
    };
  }

  const deadline = started + deadlineMs;
  const needles: Needle[] = [];
  const asked = new Set<string>();
  let probes = 0;
  let failures = 0;

  while (probes < maxProbes && needles.length < want && Date.now() < deadline) {
    const phrase = makePhrase(random, asked);
    probes += 1;

    const answer = await probePhrase(provider, phrase, random);
    if (answer === null) {
      failures += 1;
      if (failures >= FAILURE_LIMIT) break;
      continue;
    }
    failures = 0;

    // Too dead (nothing) or too common (over the window): neither is a needle.
    if (answer.count < NEEDLE_MIN || answer.count > NEEDLE_MAX) continue;
    needles.push({ phrase, count: answer.count, provider, pages: answer.pages });
  }

  needles.sort((a, b) => a.count - b.count);

  const ms = Date.now() - started;
  const error =
    needles.length > 0
      ? undefined
      : failures >= FAILURE_LIMIT
        ? 'the search engine refused the queries — check the API key'
        : 'no needle turned up this pass — every phrase was either too dead or too common; try again';

  return {
    needles,
    probes,
    matched: needles.length,
    ms,
    note:
      error === undefined && needles.length < want
        ? `Ran out of probes at ${needles.length} of ${want} — the rare ones are getting rarer.`
        : undefined,
    error,
  };
}
