/**
 * stumble — the engine behind the WHATEVER button.
 *
 * Whatever the source, the shape is the same: invent or look up a candidate
 * URL, prove it is worth visiting, and hand the winner to the UI. Three cheap
 * gates do the proving, in order of cost:
 *
 *   1. DNS gate  — `resolve4`/`resolve6`. An NXDOMAIN answer is instant and
 *      rejects most made-up names, so we never open a connection to a host that
 *      does not exist.
 *   2. HTTP gate — a GET with `redirect: 'follow'`; only a final 2xx passes.
 *   3. Content gate — optional, and only paid for when asked: is the site
 *      frameable, is it a 403/404 page wearing a 200, is it a parking page.
 *
 * Two sources produce candidates:
 *
 *   construct    one word from `WORDS` plus a TLD, with a `randomness` dial
 *                that controls how much entropy is mixed in (see
 *                `randomDomain`).
 *   commoncrawl  a random slice of the Common Crawl URL index (see
 *                `commoncrawl.ts`).
 *   shortener    invented slugs on real shorteners (see `shorteners.ts`).
 *   fun          the curated useless-site lists (see `useless.ts`).
 *   brave        a search for a random phrase, via Brave's Search API.
 *   mojeek       the same idea, via Mojeek (see `searchapi.ts`).
 *   obscura      the same phrase put to *every* configured engine at once, with
 *                the results only one engine knew about handed out first (see
 *                `searchapi.ts`).
 *   webring      a random member of a random hand-kept webring (see
 *                `webring.ts`).
 *   subnet       a random address in a /24, either one the user names or one
 *                inside a known legacy hosting block (see `subnet.ts`).
 *   archive      a page the Wayback Machine remembers from a chosen span of
 *                years, replayed as it was (see `archive.ts`).
 *   resurrection a member of a webring that no longer exists, replayed from a
 *                snapshot the directory already resolved, with the whole ring
 *                carried along so the dead loop still works (see
 *                `resurrection.ts`).
 *
 * `archive` and `resurrection` are the Legacy tab's two sources — the archived
 * web, as opposed to the live one — and they are the only two that judge a
 * snapshot rather than an address.
 *
 * Unlocking esoteric knowledge narrows the section to genuine occult primary
 * material rather than live websites (see `esoteric.ts`). Three sources reach
 * corpora: `ia` (the Internet Archive's occult collections), `grimoire` (the
 * hand-verified grimoire corpus) and `wayback` (dead occult sites replayed from
 * the archive). Beyond them, `ESOTERIC_REPOSITORIES` defines a live occult archive
 * per source — hermetics, alchemyweb, alchemylab, avesta, iapsop, yogabooks,
 * thelema, kabbalah and tarot — each its own radio in the vault.
 *
 * The flag also intercepts the others: the archive source walks the occult text
 * roots by prefix, Directory Mode knocks on esoteric folder names, and the search
 * sources query for public-domain occult text dumps.
 *
 * `findLiveSite` keeps a probe pool busy and resolves the instant the first
 * candidate passes, so one slow candidate cannot hold up a win that already
 * happened. A deadline and an attempt cap keep a request bounded.
 *
 * Node-only (`node:dns`), which is why the API route pins the Node runtime.
 */

import { promises as dns } from 'node:dns';
import { WORDS } from './words';
import { randomCrawlUrls } from './commoncrawl';
import {
  isIndexListing,
  randomAddressProbes,
  randomCrawlDirectories,
  randomDorkUrls,
  randomFeedUrls,
  randomLemmyDirectories,
  randomPathProbes,
  randomSubdomainProbes,
  randomUrlscanDirectories,
} from './directories';
import { isSentinelDestination, randomShortUrl, SHORTENER_HOSTS } from './shorteners';
import { searchObscuraUrls, searchRandomUrls, type SearchProvider } from './searchapi';
import { randomUselessUrls } from './useless';
import { randomWebringUrls } from './webring';
import { randomResurrection, type ResurrectedRing } from './resurrection';
import { parseBaseline, randomSubnetHosts } from './subnet';
import { randomArchivedSites, replayUrl } from './archive';
import { deepenToSubdirectory, isRootUrl } from './deepen';
import { probeRandomInfrastructure, type InfraFinding } from './infra';
import {
  ESOTERIC_DIRECTORIES,
  isEsotericRepository,
  randomArchiveTexts,
  randomEsotericRepositoryPaths,
  randomGrimoireTexts,
  randomWaybackOccult,
} from './esoteric';
import {
  randomArchiveAssets,
  randomGutenbergAssets,
  randomIpfsAssets,
  type ShadowAsset,
} from './shadow';
import { randomRepos, type RepoInfo } from './github';

/** Where a candidate came from. */
export type Source =
  | 'construct'
  | 'commoncrawl'
  | 'shortener'
  | 'fun'
  | 'webring'
  | 'subnet'
  | 'archive'
  | 'ia'
  | 'grimoire'
  | 'wayback'
  | 'hermetics'
  | 'alchemyweb'
  | 'alchemylab'
  | 'avesta'
  | 'iapsop'
  | 'yogabooks'
  | 'thelema'
  | 'kabbalah'
  | 'tarot'
  | 'resurrection'
  | 'opendir'
  | 'infra'
  | 'shadow'
  | 'github'
  | 'obscura'
  | SearchProvider;

/** How long one DNS lookup may take before we give up on it (ms). */
const DNS_TIMEOUT_MS = 2_000;
/** How long one HTTP probe may take before we give up on it (ms). */
const HTTP_TIMEOUT_MS = 4_500;
/** How many bytes of a page we are willing to read when inspecting content. */
const MAX_BODY_BYTES = 48 * 1024;

/** The User-Agent we probe with. Some hosts 403 an empty agent. */
const USER_AGENT =
  'Mozilla/5.0 (compatible; wwwhatever/0.1; +https://github.com/wwwhatever)';

/** A site that answered the door. */
export interface LiveSite {
  /** The hostname, e.g. `quiet.io`. */
  domain: string;
  /** The full URL to send the browser to. */
  url: string;
  /**
   * Where to load the page when that is not `url`. Only the archive source uses
   * it: `url` stays the address the page had at the time, while this points at
   * the Wayback replay that actually renders.
   */
  embedUrl?: string;
  /** The final HTTP status that made it count. */
  status: number;
  /** Which scheme answered. */
  scheme: 'https' | 'http';
  /** Whether the site may be shown in an iframe. */
  frameable: boolean;
  /** Which source produced it. */
  source: Source;
  /** The page's `<title>`, when we read the body. */
  title?: string;
  /** For the shortener source: the short link that led here. */
  shortUrl?: string;
  /**
   * For the Raw Infrastructure Probe: the address this site is hosted on, the
   * ports Shodan saw open there, and the other domains resolving to it. Travels
   * with the site so the viewer can reveal the machinery behind the page.
   */
  infra?: InfraFinding;
  /**
   * For the Shadow Libraries source: the document the candidate stands for —
   * its title, its extension, and a direct link to the node that hosts it.
   * Travels with the site so the viewer can show the payload rather than just
   * the shelf it was found on.
   */
  asset?: ShadowAsset;
  /**
   * For the GitHub source: the repository that was drawn — owner, name,
   * description, language and its own `html_url`. The canvas loads a jsDelivr
   * file listing instead (see `embedUrl`), because github.com refuses to frame.
   */
  repo?: RepoInfo;
  /**
   * For the Webring Resurrection source: the ring the candidate belonged to —
   * its name, the ringmaster's blurb, every member in ring order, and which of
   * them is on the canvas. Travels with the site so the viewer can offer what
   * the ring always offered: prev, next, random, and the roster.
   */
  ring?: ResurrectedRing;
}

/** Why candidates were thrown away, for the SCAN panel. */
export interface Tally {
  dns: number;
  http: number;
  framing: number;
  errorPage: number;
  parking: number;
  directory: number;
  /** Short links that stayed put: an unknown slug, or a self-redirect. */
  short: number;
  /** Deep Subdirectory Hunt only: a front door the explorer could not get past. */
  deep: number;
}

/**
 * The outcome of one `findLiveSite` run. `site` is `null` when nothing passed
 * the gates — the counts still describe what was tried, which is what lets the
 * UI explain a miss instead of just saying no.
 */
export interface FindResult {
  site: LiveSite | null;
  /** How many candidates were generated and considered. */
  attempts: number;
  /** Wall-clock time for the whole run. */
  ms: number;
  /** Rejection counts by reason. */
  tally: Tally;
}

/** Options for `findLiveSite`. All have sane defaults. */
export interface StumbleOptions {
  /** Where candidates come from. Default `construct`. */
  source?: Source;
  /** 0–100. Higher invents stranger domains. `construct` only. */
  randomness?: number;
  /** Skip pages whose content reads as a 403/404 error page. */
  blockErrors?: boolean;
  /** Skip domain-for-sale / parked landing pages. */
  blockParking?: boolean;
  /** Only land on open directory listings. */
  directoryOnly?: boolean;
  /**
   * The subnet scanner's baseline: an IPv4 address or block. Empty, or
   * unparseable, means a random /24 from a known legacy hosting block.
   */
  subnet?: string;
  /** The archive source's date range, in years. Defaults to 1996–2005. */
  archiveFrom?: number;
  archiveTo?: number;
  /**
   * Unlock esoteric knowledge: intercept the ordinary strategies and aim them at
   * occult text archives, and enable every esoteric source.
   */
  esoteric?: boolean;
  /**
   * Force the Deep Subdirectory Hunt: every candidate is pushed one step off its
   * front door before it is judged, and a front door that cannot be deepened is
   * refused outright (see `deepen.ts`).
   */
  deepen?: boolean;
  /** Require the site to be embeddable in an iframe. */
  embed?: boolean;
  /** Candidates probed at once. Higher is faster but louder. */
  concurrency?: number;
  /** Hard cap on generated candidates. */
  maxAttempts?: number;
  /** Hard cap on wall-clock time, in ms. */
  deadlineMs?: number;
  /** Injectable RNG, so tests can make a search deterministic. */
  random?: () => number;
}

/* ------------------------------------------------------------------ values */

/** The TLDs, grouped by how exotic they are. The dial picks the group. */
const TLD_TIERS: readonly (readonly string[])[] = [
  ['com'],
  ['com', 'com', 'org', 'net'],
  ['com', 'org', 'net', 'io', 'co', 'xyz', 'info'],
  [
    'com', 'org', 'net', 'io', 'co', 'xyz', 'info', 'app', 'dev', 'me',
    'site', 'online', 'live', 'space', 'fun', 'club', 'art', 'store', 'tech',
    'blog', 'shop', 'world', 'run', 'one',
  ],
];

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * Directories worth knocking on when the user wants open listings. A random
 * domain's root is almost never an open directory, but the paths below are the
 * ones that accidentally become one: upload folders, leftovers from a deploy,
 * and the WordPress media tree, which is the single most common offender.
 */
const DIRECTORY_PATHS: readonly string[] = [
  'images',
  'img',
  'files',
  'uploads',
  'assets',
  'static',
  'media',
  'docs',
  'downloads',
  'backup',
  'backups',
  'old',
  'archive',
  'data',
  'pub',
  'gallery',
  'photos',
  'video',
  'music',
  'content',
  'wp-content/uploads',
  'wp-content/plugins',
  'uploads/files',
  'files/images',
  'assets/images',
  'dist',
];

/* ------------------------------------------------------------------ helpers */

/** A promise that rejects with a `timeout` error if it has not settled in `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}: timeout`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Pick a random element. */
function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length) % items.length];
}

/** Clamp to a range. */
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Force a string into a legal DNS label. */
function sanitizeLabel(label: string): string {
  const clean = label
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
  return clean.length > 0 ? clean : 'whatever';
}

/* ------------------------------------------------- domain construction */

/** A random alphanumeric label, starting with a letter. */
function randomString(random: () => number, min: number, max: number): string {
  const length = min + Math.floor(random() * (max - min + 1));
  let out = LETTERS[Math.floor(random() * LETTERS.length)];
  for (let i = 1; i < length; i += 1) {
    const pool = random() < 0.7 ? LETTERS : '0123456789';
    out += pool[Math.floor(random() * pool.length)];
  }
  return out;
}

/**
 * The left half of a constructed domain, as a function of the randomness dial.
 *
 * `randomness` runs 0–100 and every branch scales a probability by it, so the
 * dial is a genuine gradient rather than a set of modes:
 *
 *   0    a plain dictionary word, verbatim
 *   mid  sometimes two words welded together, sometimes a trailing digit
 *   high mostly invented letter/digit strings
 */
export function randomLabel(
  random: () => number = Math.random,
  words: readonly string[] = WORDS,
  randomness = 35,
): string {
  const r = clamp(randomness, 0, 100) / 100;
  const roll = random();

  let label: string;
  if (r >= 0.75 && roll < (r - 0.75) * 2.2) {
    // Invented string: only reachable once the dial is high.
    label = randomString(random, 6, 10);
  } else if (r >= 0.35 && roll < 0.35 + (r - 0.35) * 0.8) {
    label = pick(words, random) + pick(words, random);
  } else {
    label = pick(words, random);
  }

  const decorate = random();
  if (decorate < r * 0.45) {
    label += String(1 + Math.floor(random() * 97));
  } else if (decorate < r * 0.6) {
    label += LETTERS[Math.floor(random() * LETTERS.length)];
  }

  return sanitizeLabel(label);
}

/** The TLD pool for a given randomness. */
export function tldPool(randomness: number): readonly string[] {
  const r = clamp(randomness, 0, 100) / 100;
  if (r < 0.15) return TLD_TIERS[0];
  if (r < 0.4) return TLD_TIERS[1];
  if (r < 0.7) return TLD_TIERS[2];
  return TLD_TIERS[3];
}

/**
 * Invent a plausible hostname: one label from `randomLabel` plus one suffix
 * from the tier the randomness dial selects.
 */
export function randomDomain(
  random: () => number = Math.random,
  words: readonly string[] = WORDS,
  randomness = 35,
): string {
  return `${randomLabel(random, words, randomness)}.${pick(tldPool(randomness), random)}`;
}

/* ------------------------------------------------------------- DNS gate */

/**
 * Does this name resolve to anything? A name with only AAAA records still
 * counts, and ENODATA on one family is not a failure when the other answered.
 */
export async function hasDnsRecords(domain: string): Promise<boolean> {
  try {
    const answers = await withTimeout(
      Promise.allSettled([dns.resolve4(domain), dns.resolve6(domain)]),
      DNS_TIMEOUT_MS,
      'dns',
    );
    return answers.some((a) => a.status === 'fulfilled' && a.value.length > 0);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------ HTTP gate */

/** One answered request: what came back, and how much of the body we kept. */
export interface Probe {
  status: number;
  headers: Headers;
  finalUrl: string;
  /** The first `MAX_BODY_BYTES` of the page, or `''` when we did not read it. */
  body: string;
}

/** Read at most `max` bytes from a stream, then stop pulling. */
async function readCapped(stream: ReadableStream<Uint8Array>, max: number): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      size += value.byteLength;
    }
  } catch {
    /* a truncated read is still useful — keep what we got */
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* already gone */
    }
  }

  const out = new Uint8Array(Math.min(size, max));
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= out.length) break;
    const room = out.length - offset;
    out.set(chunk.byteLength <= room ? chunk : chunk.subarray(0, room), offset);
    offset += Math.min(chunk.byteLength, room);
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(out);
}

/**
 * Probe one URL. We only read the body when the caller needs to inspect the
 * page; otherwise the response is cancelled as soon as the headers are in, so
 * a slow, huge page cannot stall the search.
 */
export async function probeUrl(
  url: string,
  readBody = false,
  userAgent: string = USER_AGENT,
): Promise<Probe | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': userAgent, accept: 'text/html,*/*' },
    });

    let body = '';
    if (readBody && res.body) {
      body = await readCapped(res.body, MAX_BODY_BYTES);
    } else {
      try {
        await res.body?.cancel();
      } catch {
        /* the body may already be gone; the status is what we came for */
      }
    }

    return { status: res.status, headers: res.headers, finalUrl: res.url, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------ short links */

/**
 * Ask a shortener where a slug goes, without following it.
 *
 * `redirect: 'manual'` is the important part: it stops at the 3xx and hands us
 * the `Location` header, so we learn the destination without making the
 * shortener fetch (let alone download) a page we have not vetted yet. That is
 * both faster and far politer to a service we are about to probe a lot.
 */
async function resolveShortLink(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*' },
    });

    try {
      await res.body?.cancel();
    } catch {
      /* nothing to release */
    }

    // Only a redirect counts. A 200 is the shortener's own page — usually its
    // "not found" screen, and never somewhere we want to send anyone.
    if (res.status < 300 || res.status >= 400) return null;

    const location = res.headers.get('location');
    if (!location) return null;

    let target: URL;
    try {
      target = new URL(location, url);
    } catch {
      return null;
    }

    if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;

    // A shortener redirecting to itself is an interstitial or an error page,
    // not a destination. Nor do we want to land on another shortener.
    const host = target.hostname.replace(/^www\./, '');
    if (SHORTENER_HOSTS.has(host)) return null;

    // Some shorteners answer 3xx for a slug they have never seen, then send it
    // to their own "no such link" page. That is not a destination either.
    const destination = target.toString();
    if (isSentinelDestination(destination)) return null;

    return destination;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* -------------------------------------------------------- content gates */

/** Can this response be shown in a frame? */
export function isFrameable(headers: Headers): boolean {
  const xfo = headers.get('x-frame-options');
  if (xfo && /deny|sameorigin|allow-from/i.test(xfo)) return false;

  const csp = headers.get('content-security-policy');
  if (csp) {
    const match = /frame-ancestors([^;]*)/i.exec(csp);
    if (match) {
      const value = match[1].trim();
      if (value.length > 0 && !value.split(/\s+/).includes('*')) return false;
    }
  }
  return true;
}

/** Strip tags and squeeze whitespace, so text patterns see prose only. */
function textOf(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ');
}

/** The page's `<title>`, trimmed for display. */
export function extractTitle(body: string): string | undefined {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
  if (!match) return undefined;
  const title = textOf(match[1]).trim();
  return title.length > 0 ? title.slice(0, 120) : undefined;
}

/**
 * Phrases that only appear on a 403/404 page. Deliberately phrase-shaped
 * rather than "contains 404", so a blog post *about* 404s is not thrown away.
 */
const ERROR_PAGE_PATTERNS: readonly RegExp[] = [
  /\b404\s*(?:not\s+found|error)\b/i,
  /\b(?:error|http)\s*40[34]\b/i,
  /\b40[34]\s*(?:not\s+found|forbidden)\b/i,
  /\bpage\s+not\s+found\b/i,
  /\bpage\s+(?:cannot|can'?t)\s+be\s+found\b/i,
  /\bthe\s+page\s+you\s+(?:are\s+looking\s+for|requested)\b/i,
  /\bthis\s+page\s+(?:does\s+not|doesn'?t)\s+exist\b/i,
  /\bfile\s+not\s+found\b/i,
  /\b403\s+forbidden\b/i,
  /\baccess\s+(?:denied|forbidden)\b/i,
  /\byou\s+(?:do\s+not|don'?t)\s+have\s+permission\b/i,
];

/**
 * Does this page read as a 404/403 dressed up as a 200? Only the title and the
 * first heading are trusted: those are the parts an error page always gets
 * right, and a passing mention in body copy does not count.
 */
export function looksLikeErrorPage(body: string): boolean {
  const signals: string[] = [];
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
  if (title) signals.push(textOf(title[1]).trim());
  const heading = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(body);
  if (heading) signals.push(textOf(heading[1]).trim());
  if (signals.length === 0) return false;

  // An error page says it in a handful of words: "404 Not Found", "Access
  // Denied". An article *about* 404s has a long, chatty title ("How to Fix a
  // 404 Not Found Error in WordPress"), so length is the cheap discriminator
  // that keeps tutorials out of the net.
  const text = signals.filter((signal) => signal.length > 0 && signal.length <= 45).join(' — ');
  if (text.length === 0) return false;

  return ERROR_PAGE_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Phrases that only ever appear on a domain landing page. One of these is
 * enough on its own to condemn a page.
 */
const PARKING_STRONG: readonly string[] = [
  'buy this domain',
  'this domain is for sale',
  'this domain may be for sale',
  'the domain is for sale',
  'the domain name is for sale',
  'domain may be for sale on',
  'this domain is parked',
  'domain is parked',
  'this webpage was generated by the domain owner',
  'the owner of this website is',
  'this domain has expired',
  'future home of something quite cool',
  'apache2 ubuntu default page',
  'welcome to nginx',
  'buy this domain name',
  'lease this domain',
];

/**
 * Phrases that mean something on their own but also turn up in ordinary copy,
 * so two of them (or one plus a parking host) are needed.
 *
 * No entry may be a substring of another: one sentence would otherwise match
 * twice and pass the two-hit test on its own.
 */
const PARKING_WEAK: readonly string[] = [
  'domain for sale',
  'domain is for sale',
  'website is for sale',
  'parked domain',
  'domain parking',
  'parked free',
  'parked by',
  'courtesy of godaddy',
  'powered by godaddy',
  'inquire about this domain',
  'enquire about this domain',
  'interested in this domain',
  'make an offer',
  'domain broker',
  'renew your domain',
  'domain has expired',
  'placeholder page',
  'default web page',
  'it works!',
  // Holding pages: no broker, no offer, no site — just a squatter's note. These
  // travel in company (a page usually says two or three of them), which is why
  // they are weak rather than decisive.
  'privately held',
  'is not for sale',
  'registered since',
  'domain is held',
  'this domain is registered',
  'no website is configured',
];

/** Hosts whose whole business is parking or brokering domains. */
const PARKING_HOSTS: readonly string[] = [
  'sedo.com', 'sedoparking.com', 'afternic.com', 'dan.com', 'hugedomains.com',
  'godaddy.com', 'namecheap.com', 'parkingcrew.net', 'bodis.com', 'above.com',
  'sav.com', 'undeveloped.com', 'brandbucket.com', 'squadhelp.com',
  'domainmarket.com', 'buydomains.com', 'epik.com', 'dynadot.com',
  'porkbun.com', 'networksolutions.com', 'register.com', 'fabulous.com',
  'parklogic.com', 'domainnamesales.com', 'zeropark.com', 'internettraffic.com',
];

/**
 * Does this page look like a domain landing page?
 *
 * Three ways to be sure: the request ended up on a known parking service after
 * a redirect, a decisive phrase appears once, or two weaker phrases appear
 * together. Anything less and ordinary small websites start getting thrown
 * away, which is worse than the occasional parked page slipping through.
 *
 * The weak-phrase pair is what catches holding pages, which say things like
 * "privately held" and "not for sale" instead of offering the domain.
 */
export function looksParked(
  body: string,
  finalUrl: string,
  originalHost: string,
): boolean {
  try {
    const host = new URL(finalUrl).hostname.replace(/^www\./, '');
    if (host !== originalHost.replace(/^www\./, '') && PARKING_HOSTS.includes(host)) {
      return true;
    }
  } catch {
    /* an unparseable URL is not a proof of parking */
  }

  const text = textOf(body).toLowerCase();
  if (PARKING_STRONG.some((phrase) => text.includes(phrase))) return true;

  let weakHits = 0;
  for (const phrase of PARKING_WEAK) {
    if (text.includes(phrase)) {
      weakHits += 1;
      if (weakHits >= 2) return true;
    }
  }

  // One weak phrase plus the name of a parking service is enough.
  if (weakHits >= 1) {
    return PARKING_HOSTS.some((host) => text.includes(host));
  }
  return false;
}

/**
 * The signatures an auto-generated directory index leaves behind. Apache and
 * nginx autoindex both title the page `Index of /path`; Python's http.server
 * says `Directory listing for /path`; the Node `serve-index` middleware copies
 * Apache. Nothing else on the web titles a page that way, so the title and the
 * first heading are enough.
 */
const DIRECTORY_TITLE_PATTERNS: readonly RegExp[] = [
  /^index\s+of\s+\S/i,
  /^directory\s+listing\s+for\s+\S/i,
];

/**
 * Is this page an open directory listing? This is the positive counterpart to
 * the parking detector: instead of avoiding auto-generated pages, the user has
 * asked for them.
 */
export function looksLikeDirectoryListing(body: string): boolean {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
  const headingMatch = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(body);

  const title = titleMatch ? textOf(titleMatch[1]).trim() : '';
  const heading = headingMatch ? textOf(headingMatch[1]).trim() : '';

  if (DIRECTORY_TITLE_PATTERNS.some((re) => re.test(title) || re.test(heading))) {
    return true;
  }

  // A listing that forgot a heading still shows Apache's "Parent Directory"
  // row. Require a pile of links alongside it so an article mentioning the
  // phrase is not mistaken for a folder.
  const text = textOf(body).toLowerCase();
  if (text.includes('parent directory')) {
    const anchors = body.match(/<a\s/gi);
    if ((anchors?.length ?? 0) >= 5) return true;
  }

  return false;
}

/* ------------------------------------------------------------- checking */

/**
 * One candidate, whatever the source.
 *
 * Only the shortener source needs a step before the usual gates: turn the slug
 * into a destination, then judge the destination exactly as any other site.
 * That second half is what keeps the mode honest — a short link answering 301
 * says nothing about whether the far end is alive, and plenty of old links
 * point at sites that died years ago.
 */
async function checkCandidate(url: string, ctx: CheckContext): Promise<LiveSite | null> {
  if (ctx.source === 'archive') return checkArchived(url, ctx);
  if (ctx.source === 'resurrection') return checkResurrected(url, ctx);
  if (ctx.source === 'infra') return checkInfra(url, ctx);
  if (ctx.source === 'shadow') return checkShadow(url, ctx);
  if (ctx.source === 'github') return checkGitHub(url, ctx);
  if (ctx.source !== 'shortener') return checkUrl(url, ctx);

  const destination = await resolveShortLink(url);
  if (!destination) {
    ctx.tally.short += 1;
    return null;
  }

  const site = await checkUrl(destination, ctx);
  return site ? { ...site, shortUrl: url } : null;
}

/**
 * The archive source's one departure from the ordinary gates: the candidate is
 * the address the page *had*, so what is judged is its Wayback replay.
 *
 * That keeps the promise of the source — you are shown the page as it was, not
 * whatever the domain redirects to now, which for a 1998 free-host URL is
 * usually a registrar or a portal. The original address goes back into `url`
 * afterwards, so the URL bar and the `▾` menu name the page you are looking at,
 * and `embedUrl` carries the replay to the canvas.
 */
async function checkArchived(url: string, ctx: CheckContext): Promise<LiveSite | null> {
  const stamp = ctx.stamps.get(url);
  if (!stamp) return null;

  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }

  const replay = replayUrl(url, stamp);
  const site = await checkUrl(replay, ctx);
  if (!site) return null;

  return { ...site, domain: host, url, embedUrl: replay };
}

/**
 * The Webring Resurrection source's departure, and it is the archive's departure
 * plus a passenger.
 *
 * A candidate is the address a member site had while its ring was alive, and its
 * snapshot is already in `stamps` — the directory resolved it, so nothing has to
 * be asked of the Wayback API here. So the replay is judged exactly as an
 * archived site is, and afterwards the ring itself is attached, because the ring
 * is the point: the viewer needs its name and its roster to give the dead loop
 * back its navigation.
 */
async function checkResurrected(url: string, ctx: CheckContext): Promise<LiveSite | null> {
  const site = await checkArchived(url, ctx);
  if (!site) return null;
  const ring = ctx.rings.get(url);
  return ring ? { ...site, ring } : site;
}

/**
 * The infrastructure probe's one departure: the finding rides along with the
 * site.
 *
 * The candidate is an address or one of its neighbours, and the ordinary gates
 * still decide whether it renders; this only attaches the machinery behind it —
 * the address, the ports Shodan saw, the other domains on the same box — so the
 * viewer can show what was found rather than just the page that answered.
 */
async function checkInfra(url: string, ctx: CheckContext): Promise<LiveSite | null> {
  const site = await checkUrl(url, ctx);
  if (!site) return null;
  const finding = ctx.infra.get(url);
  return finding ? { ...site, infra: finding } : site;
}

/**
 * The Shadow Libraries source's one departure: the document rides along.
 *
 * The candidate is a document's address — a gateway link, an item's shelf, a
 * plain-text edition — and the ordinary gates still decide whether it renders.
 * This only attaches the payload: the title, the extension, and the direct link
 * to the hosting node, so the viewer can show what was drawn rather than merely
 * where it landed. The same trick the archive uses for stamps and the
 * infrastructure probe for findings, for the same reason: a URL cannot carry
 * metadata through the gate.
 */
async function checkShadow(url: string, ctx: CheckContext): Promise<LiveSite | null> {
  const site = await checkUrl(url, ctx);
  if (!site) return null;
  const asset = ctx.assets.get(url);
  return asset ? { ...site, asset } : site;
}

/**
 * The GitHub source's one departure, and it is the archive's departure again.
 *
 * The candidate is a repository's jsDelivr file listing, because that is the
 * only address a repository has that will render — github.com and
 * raw.githubusercontent.com both send `X-Frame-Options: deny`. So the listing
 * is what is judged, and afterwards `url` goes back to the repository's own
 * address, which is what the URL bar should say and what `OPEN ↗` should reach.
 * `embedUrl` carries the listing to the canvas.
 */
async function checkGitHub(url: string, ctx: CheckContext): Promise<LiveSite | null> {
  const repo = ctx.repos.get(url);
  if (!repo) return null;

  const site = await checkUrl(url, ctx);
  if (!site) return null;

  let host = 'github.com';
  try {
    host = new URL(repo.htmlUrl).hostname;
  } catch {
    /* keep the default rather than dropping a finding over a bad URL */
  }

  return { ...site, domain: host, url: repo.htmlUrl, embedUrl: site.url, repo };
}

/** The state one search shares across its probes. */
export interface CheckContext {
  source: Source;
  blockErrors: boolean;
  blockParking: boolean;
  directoryOnly: boolean;
  embed: boolean;
  tally: Tally;
  /** The first live-but-unframeable site, kept in case nothing better shows up. */
  fallback: LiveSite | null;
  /**
   * The archive source's capture stamps, keyed by URL, so a candidate that
   * survives the pool can be replayed from the exact snapshot it came from.
   */
  stamps: Map<string, string>;
  /**
   * A per-source User-Agent, when the default one is refused. Only the Gemini
   * gateway needs it: it rejects browser-like agents and accepts a plain one.
   */
  userAgent?: string;
  /** Force the Deep Subdirectory Hunt on every candidate. */
  deepen: boolean;
  /**
   * Open Directory Harvester only: hold every candidate to the strict
   * `Index of /` confession rather than the looser "looks like a listing" test.
   */
  requireIndexListing: boolean;
  /** The injectable RNG, shared with the deep explorer. */
  random: () => number;
  /**
   * The infrastructure findings, keyed by candidate URL — the same trick the
   * archive source uses for capture stamps, because the finding has to reach the
   * winner and a URL cannot carry it.
   */
  infra: Map<string, InfraFinding>;
  /**
   * The Shadow Libraries payloads, keyed by candidate URL — the same trick as
   * `stamps` and `infra`, because the document has to reach the winner and a
   * URL cannot carry it.
   */
  assets: Map<string, ShadowAsset>;
  /**
   * The GitHub repositories, keyed by the jsDelivr listing they are judged by —
   * the same trick again, because the repository has to reach the winner and the
   * candidate URL is a CDN address that says nothing about it.
   */
  repos: Map<string, RepoInfo>;
  /**
   * The Webring Resurrection rings, keyed by the member's original address — the
   * same trick once more, because the ring has to reach the winner and the
   * candidate URL is one member of it, saying nothing about the circle.
   */
  rings: Map<string, ResurrectedRing>;
}

/**
 * Sources the Deep Subdirectory Hunt leaves alone.
 *
 * The archive already draws uniformly from a host's whole tree — a wayback
 * query is `matchType=domain` (or `prefix`, when esoteric), so the front door is
 * not over-represented and there is no root to escape. The esoteric sources are
 * the same case by construction: they return a specific manuscript, book or
 * capsule, not a domain, and slicing their URLs apart would destroy the very
 * link that makes them useful. Everything else funnels through the explorer.
 */
const DEEPEN_EXEMPT: ReadonlySet<Source> = new Set<Source>([
  'archive',
  // The resurrection hands back one member of a ring — a specific page at a
  // specific address — exactly as the archive does, so there is no front door
  // to escape and slicing the URL would break the link to the snapshot.
  'resurrection',
  // The probe's whole output is the address-and-neighbours reveal; walking a
  // step further in would move off the server we just went to the trouble of
  // finding.
  'infra',
  'ia',
  'grimoire',
  'wayback',
  // Every live esoteric repository hands back a specific text or page rather
  // than a domain, so there is no front door to escape and no tree to slice.
  'hermetics',
  'alchemyweb',
  'alchemylab',
  'avesta',
  'iapsop',
  'yogabooks',
  'thelema',
  'kabbalah',
  'tarot',
  // A document's shelf or gateway link *is* the destination; there is no front
  // door to walk past, and splitting an item path would address a stray file.
  'shadow',
  // A repository's file listing is already its whole tree — the deep hunt would
  // only walk from the root of that tree into one file, which is the opposite of
  // the source's promise.
  'github',
  // The harvester is already *at* the deep end: its whole promise is a file
  // tree, and walking one step further in would hand back a file rather than a
  // listing, which the strict gate would then reject.
  'opendir',
  // A useless website *is* its front door — pointerpointer.com and endless.horse
  // have no tree to walk. Deepening a toy would replace the toy with a stray
  // asset path, so the deep hunt is switched off for the whole source.
  'fun',
]);

/**
 * Is this URL a site we are willing to send someone to? DNS first (cheap
 * reject), then HTTPS, then plain HTTP for hosts that never got a certificate,
 * then whichever content gates were asked for.
 */
export async function checkUrl(url: string, ctx: CheckContext): Promise<LiveSite | null> {
  // The Deep Subdirectory Hunt, applied at the one funnel every candidate passes
  // through, so it intercepts every source without any of them knowing about it.
  let resolved = url;
  if (ctx.deepen && !DEEPEN_EXEMPT.has(ctx.source)) {
    const wasRoot = isRootUrl(url);
    const deeper = await deepenToSubdirectory(url, { random: ctx.random });
    if (deeper) resolved = deeper;
    // The mode promises never to show a front door, so a root the explorer
    // could not get past is refused rather than rendered. A candidate that
    // arrived deep is always kept — it has already done what was asked.
    if (wasRoot && isRootUrl(resolved)) {
      ctx.tally.deep += 1;
      return null;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(resolved);
  } catch {
    return null;
  }

  const host = parsed.hostname;
  if (!(await hasDnsRecords(host))) {
    ctx.tally.dns += 1;
    return null;
  }

  const needBody =
    ctx.blockErrors || ctx.blockParking || ctx.directoryOnly || ctx.requireIndexListing;
  const schemes: readonly ('https' | 'http')[] =
    parsed.protocol === 'http:' ? ['http', 'https'] : ['https', 'http'];

  for (const scheme of schemes) {
    const target = `${scheme}://${parsed.host}${parsed.pathname}${parsed.search}`;
    const probe = await probeUrl(target, needBody, ctx.userAgent);

    // Nothing answered at all — no connection, no TLS. A host that only speaks
    // the other scheme is still worth a single try.
    if (!probe) continue;

    // It answered, just not with a 2xx. The other scheme will not do better,
    // and probing anyway would double the cost of every 404 — which matters a
    // great deal in directory mode, where 404s are the common case. Bail out
    // rather than retrying.
    if (probe.status < 200 || probe.status >= 300) {
      ctx.tally.http += 1;
      return null;
    }

    // The gates below all inspect the page we actually got, so a rejection is
    // final for this candidate rather than a reason to try another scheme.
    if (ctx.blockParking && probe.body && looksParked(probe.body, probe.finalUrl, host)) {
      ctx.tally.parking += 1;
      return null;
    }

    if (ctx.blockErrors && probe.body && looksLikeErrorPage(probe.body)) {
      ctx.tally.errorPage += 1;
      return null;
    }

    // The harvester's stricter test: the page has to say `Index of /` in its
    // title or its first heading, not merely look like a listing.
    if (ctx.requireIndexListing && !(probe.body && isIndexListing(probe.body))) {
      ctx.tally.directory += 1;
      return null;
    }

    if (ctx.directoryOnly && !(probe.body && looksLikeDirectoryListing(probe.body))) {
      ctx.tally.directory += 1;
      return null;
    }

    const frameable = isFrameable(probe.headers);
    const site: LiveSite = {
      domain: host,
      url: target,
      status: probe.status,
      scheme,
      frameable,
      source: ctx.source,
      title: probe.body ? extractTitle(probe.body) : undefined,
    };

    if (ctx.embed && !frameable) {
      ctx.tally.framing += 1;
      ctx.fallback = ctx.fallback ?? site;
      return null;
    }

    return site;
  }

  // Every scheme failed to connect.
  ctx.tally.http += 1;
  return null;
}

/* -------------------------------------------------------------- searching */

/**
 * Keep producing candidates until one of them answers.
 *
 * Candidates arrive in batches — invented domains for `construct`, a random
 * slice of the Common Crawl index for `commoncrawl` — but the pool is what
 * matters: a slot is refilled the moment a probe finishes, instead of waiting
 * for a whole batch to resolve. That is the difference between being limited by
 * the *slowest* candidate in a batch and being limited by throughput, which is
 * worth roughly three times the candidates per second when most of them are
 * going to be rejected anyway.
 *
 * If nothing frameable turns up but a live site was seen, that site is returned
 * anyway so the UI can explain itself rather than showing nothing.
 */
/** How many candidates one sweep may consider, by source and mode. */
function defaultAttempts(source: Source, directoryOnly: boolean): number {
  if (directoryOnly) return 600;
  if (source === 'shortener') return 300;
  // The fun pool is now several merged catalogues (a few thousand sites) plus
  // live random doors, so the sweep is given room to churn through them; a batch
  // that lands nowhere after this many is hitting a wall of framing blocks.
  if (source === 'fun') return 160;
  // Webring members are real, hand-picked sites; the list fetch is the only
  // slow part, and the probes themselves are ordinary HTTP.
  if (source === 'webring') return 120;
  // A subnet sweep walks a fifth of a /24 before anything is likely to answer;
  // dead addresses reject on the connection, so they are cheap to get through.
  if (source === 'subnet') return 160;
  // Every archive candidate is a database query at a strictly metered endpoint
  // plus a Wayback fetch, so the sweep is bounded by the buffer, not by probes.
  if (source === 'archive') return 120;
  // One draw already carries a whole ring's roster, and every candidate is a
  // Wayback replay that costs the Machine a redirect to resolve — so the sweep
  // is bounded by the replays, not by how many members exist.
  if (source === 'resurrection') return 160;
  // The esoteric text sources are drawn from an API or a hardcoded table, so one
  // batch is a full set of candidates; the fetch is the only cost.
  if (source === 'ia' || source === 'grimoire') return 120;
  // The Wayback source draws straight from a hand-harvested corpus and probes
  // the replays; the archive's redirect is the only latency.
  if (source === 'wayback') return 160;
  // The live esoteric repositories are known-good paths on occult archives, so
  // the batch is real candidates and the fetch is the only cost.
  if (isEsotericRepository(source)) return 160;
  // A Shadow Libraries batch is a handful of real documents; the cost is the
  // catalogue round trip, not the probe.
  if (source === 'shadow') return 120;
  // A GitHub batch is up to a hundred repositories from one query; the sweep is
  // bounded by probes, and jsDelivr answers them quickly.
  if (source === 'github') return 160;
  // A harvester batch mixes archive draws (urlscan, Lemmy), stale list entries,
  // guessed subdomains, guessed paths and bare addresses, and every one of them
  // is judged by a strict test, so the sweep is given room to churn — and the
  // room matters more now that the session memory refuses to repeat a URL *or a
  // host* it has already served.
  if (source === 'opendir') return 420;
  // Most random addresses are unknown to Shodan, and each batch is a few
  // findings plus their neighbours — but a finding can take a hundred lookups.
  if (source === 'infra') return 160;
  // Search batches come from a metered API, so the sweep is bounded by queries
  // rather than by probes: three queries is one batch, and a batch is enough.
  return source === 'brave' || source === 'mojeek' || source === 'obscura' ? 120 : 240;
}

/** How long one sweep may run, by source and mode. */
function defaultDeadline(source: Source, directoryOnly: boolean): number {
  if (source === 'commoncrawl') return directoryOnly ? 30_000 : 25_000;
  if (directoryOnly) return 20_000;
  // Search results are seconds of API latency plus ordinary probes. OBSCURA
  // pays that latency on every configured engine at once, in parallel, so its
  // wall clock is the same as one engine's.
  if (source === 'brave' || source === 'mojeek' || source === 'obscura') return 15_000;
  // Fun candidates come from an in-memory list, but the first sweep of the hour
  // pays for fetching and parsing several catalogues, and the live doors answer
  // with a redirect to be read. The rest are ordinary probes.
  if (source === 'fun') return 20_000;
  // Webring candidates come from an in-memory list too, but the first sweep of
  // the hour pays for fetching and parsing every ring.
  if (source === 'webring') return 15_000;
  // Subnet addresses are generated in memory; the probes are ordinary HTTP, and
  // a silent address costs only the timeout, not a lookup.
  if (source === 'subnet') return 15_000;
  // A CDX query is a multi-second round trip through the archive, and the first
  // sweep of a fresh date range pays for one.
  if (source === 'archive') return 25_000;
  // A resurrection candidate is an archive replay, which has to resolve through
  // the Machine before it answers; the roster itself is already in memory.
  if (source === 'resurrection') return 25_000;
  // The esoteric sources each make one metadata call before ordinary probes.
  if (source === 'ia' || source === 'grimoire') return 20_000;
  // The Wayback source probes archive replays, each of which costs the Machine a
  // redirect to resolve, so its candidates are slower to answer than a live page.
  if (source === 'wayback') return 25_000;
  // The live esoteric repositories are ordinary HTTP probes against old archives,
  // some of which can be slow to answer.
  if (isEsotericRepository(source)) return 20_000;
  // A Shadow Libraries batch pays for a catalogue search, then one metadata or
  // RDF round trip per candidate before any probe happens — and the archive's
  // shelf pages are slow to answer, so the probe phase needs room after it.
  if (source === 'shadow') return 25_000;
  // A GitHub batch may queue behind the search API's one-per-six-seconds pace,
  // then probes a CDN; the wait is the pace gate, not the request.
  if (source === 'github') return 25_000;
  // A harvester batch may pay for a urlscan query, a Lemmy sweep, a dork query,
  // several feed fetches, a Marginalia round trip and a crawl-slice lookup
  // before it has a single URL, then probes all of them.
  if (source === 'opendir') return 35_000;
  // The infrastructure probe's own budget is nine seconds inside a batch, so the
  // sweep has to be allowed to see it through and still probe the result.
  if (source === 'infra') return 30_000;
  // A short link costs two requests (resolve, then judge the destination) but
  // resolves often, so a sweep does not need to run long.
  return source === 'shortener' ? 12_000 : 15_000;
}

export async function findLiveSite(options: StumbleOptions = {}): Promise<FindResult> {
  const {
    source = 'construct',
    randomness = 35,
    blockErrors = true,
    blockParking = true,
    directoryOnly = false,
    embed = true,
    subnet = '',
    archiveFrom = 1996,
    archiveTo = 2005,
    esoteric = false,
    deepen = false,
    // Open directories are rare enough that the search is worth running wide.
    concurrency = directoryOnly ? 24 : 12,
    maxAttempts = defaultAttempts(source, directoryOnly),
    deadlineMs = defaultDeadline(source, directoryOnly),
    random = Math.random,
  } = options;

  const ctx: CheckContext = {
    source,
    blockErrors,
    blockParking,
    directoryOnly,
    embed,
    tally: { dns: 0, http: 0, framing: 0, errorPage: 0, parking: 0, directory: 0, short: 0, deep: 0 },
    fallback: null,
    stamps: new Map<string, string>(),
    deepen,
    requireIndexListing: source === 'opendir',
    random,
    infra: new Map<string, InfraFinding>(),
    assets: new Map<string, ShadowAsset>(),
    repos: new Map<string, RepoInfo>(),
    rings: new Map<string, ResurrectedRing>(),
  };

  const started = Date.now();
  const seen = new Set<string>();
  let attempts = 0;

  // The deep hunt pays for an extra homepage fetch (and sometimes a round of
  // door-knocks) on every front door it meets, so its sweeps are given a little
  // longer to spend. Deep candidates cost nothing extra — strategy C is strings.
  const budgetMs = deadlineMs + (deepen ? 8_000 : 0);

  const outOfBudget = (): boolean =>
    attempts >= maxAttempts || Date.now() - started >= budgetMs;

  /**
   * In directory mode, aim at the paths that accidentally become listings. The
   * root gets a look too: a misconfigured server can index right there.
   */
  const candidateFor = (domain: string): string => {
    if (!directoryOnly) return `https://${domain}`;
    if (random() < 0.25) return `https://${domain}/`;
    // The dictionary is the interception point named by the esoteric request:
    // the same prober, told to knock on `/grimoire/` and `/manuscripts/` rather
    // than `/wp-content/uploads/`.
    const paths = esoteric ? ESOTERIC_DIRECTORIES : DIRECTORY_PATHS;
    return `https://${domain}/${pick(paths, random)}/`;
  };

  /** Produce the next batch of candidate URLs. */
  const nextBatch = async (): Promise<string[]> => {
    if (source === 'commoncrawl') {
      const urls = await randomCrawlUrls({
        random,
        count: concurrency,
        directories: directoryOnly,
      });

      // Slices are random but not guaranteed distinct, and a repeat would spend
      // the whole budget re-probing the same handful of URLs. Filtering here
      // (rather than inside the sampler) means a repeated slice registers as an
      // empty batch and the search winds down instead of looping.
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    if (source === 'shortener') {
      const batch: string[] = [];
      for (let i = 0; i < concurrency; i += 1) {
        const { url } = randomShortUrl(random);
        if (seen.has(url)) continue;
        seen.add(url);
        batch.push(url);
      }
      return batch;
    }

    if (source === 'fun') {
      const urls = await randomUselessUrls({ random, count: concurrency });
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    if (source === 'webring') {
      const urls = await randomWebringUrls({ random, count: concurrency });
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    if (source === 'archive') {
      const hits = await randomArchivedSites({
        random,
        count: concurrency,
        from: archiveFrom,
        to: archiveTo,
        esoteric,
      });
      const fresh: string[] = [];
      for (const hit of hits) {
        if (seen.has(hit.url)) continue;
        seen.add(hit.url);
        // The stamp is the half of the record a URL cannot carry, so it travels
        // beside the queue rather than inside it.
        ctx.stamps.set(hit.url, hit.timestamp);
        fresh.push(hit.url);
      }
      return fresh;
    }

    if (source === 'resurrection') {
      // One ring per sweep, carrying its whole roster. The directory already
      // resolved every member to an exact snapshot, so the stamp goes straight
      // into `stamps` — the same half of the record a URL cannot carry that the
      // Archived Sites source assembles by hand — and the ring goes beside it,
      // because the circle is what the viewer is being handed.
      const draws = await randomResurrection({ random, count: concurrency });
      const fresh: string[] = [];
      for (const draw of draws) {
        const url = draw.member.url;
        if (seen.has(url)) continue;
        seen.add(url);
        ctx.stamps.set(url, draw.member.timestamp);
        ctx.rings.set(url, draw.ring);
        fresh.push(url);
      }
      return fresh;
    }

    if (source === 'subnet') {
      // Bare addresses, wrapped by `candidateFor` so Directory Mode asks the
      // same accidental paths here as it does of an invented domain.
      const ips = randomSubnetHosts({
        random,
        count: concurrency,
        baseline: parseBaseline(subnet),
      });
      const batch: string[] = [];
      for (const ip of ips) {
        const url = candidateFor(ip);
        if (seen.has(url)) continue;
        seen.add(url);
        batch.push(url);
      }
      return batch;
    }

    if (source === 'brave' || source === 'mojeek') {
      // Search results repeat across a sweep, and re-probing the same page is
      // wasted work — the pool would spend its budget on one unlucky query.
      const urls = await searchRandomUrls({ provider: source, random, count: concurrency, esoteric });
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    if (source === 'obscura') {
      // One query, every engine that has a key. Each batch draws a fresh phrase,
      // so a second round is a different question rather than the same answers
      // again; the union is deduped and ordered with the single-engine finds
      // first, and repeats inside one sweep are dropped like any other source.
      const urls = await searchObscuraUrls({ random, count: concurrency, esoteric });
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    if (source === 'infra') {
      // Each finding costs a several-lookup crawl, so a batch draws a few rather
      // than a dozen — but every finding is worth up to three candidates: the
      // address itself, followed by a couple of the sites sharing its hardware.
      const findings = await probeRandomInfrastructure({ random, count: 4, budgetMs: 9_000 });

      const fresh: string[] = [];
      for (const finding of findings) {
        const ipUrl = `http://${finding.ip}/`;
        if (!seen.has(ipUrl)) {
          seen.add(ipUrl);
          ctx.infra.set(ipUrl, finding);
          fresh.push(ipUrl);
        }
        // Two neighbours, drawn without replacement so one host is never queued
        // twice in the same batch.
        const pool = [...finding.neighbours];
        for (let n = 0; n < 2 && pool.length > 0; n += 1) {
          const host = pool.splice(Math.floor(random() * pool.length), 1)[0];
          const url = `https://${host}/`;
          if (seen.has(url)) continue;
          seen.add(url);
          ctx.infra.set(url, finding);
          fresh.push(url);
        }
      }
      return fresh;
    }

    if (source === 'ia') {
      const urls = await randomArchiveTexts({ random, count: concurrency });
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    if (source === 'grimoire') {
      const urls = randomGrimoireTexts({ random, count: concurrency });
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    if (source === 'wayback') {
      const urls = randomWaybackOccult({ random, count: concurrency });
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    // The live esoteric repositories: each is a distinct occult archive with its
    // own known-good paths, drawn by the registry in `esoteric.ts`.
    if (isEsotericRepository(source)) {
      const urls = randomEsotericRepositoryPaths(source, { random, count: concurrency });
      const fresh = urls.filter((url) => !seen.has(url));
      for (const url of fresh) seen.add(url);
      return fresh;
    }

    if (source === 'shadow') {
      // Three protocols, drawn per batch rather than fixed, so a session keeps
      // changing its methodology instead of hammering one catalogue: the
      // content-addressed web, the archive's file API, and the oldest open
      // library. The ranges overlap, so a batch can carry two at once.
      const roll = random();
      const jobs: Promise<ShadowAsset[]>[] = [];
      if (roll < 0.4) jobs.push(Promise.resolve(randomIpfsAssets({ random, count: concurrency })));
      if (roll >= 0.25 && roll < 0.7) {
        jobs.push(randomArchiveAssets({ random, count: concurrency }));
      }
      if (roll >= 0.6) {
        jobs.push(randomGutenbergAssets({ random, count: Math.max(2, Math.ceil(concurrency / 2)) }));
      }

      const batches = await Promise.all(jobs);
      const fresh: string[] = [];
      for (const batch of batches) {
        for (const asset of batch) {
          if (seen.has(asset.url)) continue;
          seen.add(asset.url);
          ctx.assets.set(asset.url, asset);
          fresh.push(asset.url);
        }
      }
      return fresh;
    }

    if (source === 'github') {
      // The draw is blind by construction: a concept, a query shape, a page and
      // a sort order are each picked at random, so the same concept does not
      // keep returning the same famous repository.
      const draws = await randomRepos({ random, count: concurrency });
      const fresh: string[] = [];
      for (const draw of draws) {
        if (seen.has(draw.embedUrl)) continue;
        seen.add(draw.embedUrl);
        ctx.repos.set(draw.embedUrl, draw.repo);
        fresh.push(draw.embedUrl);
      }
      return fresh;
    }

    if (source === 'opendir') {
      // Nine routes to a file server, mixed per batch rather than fixed, so a
      // sweep keeps changing its methodology instead of hammering one. The
      // thresholds overlap on purpose: a batch carries a different combination
      // each time, and the two in-memory probers are always in because they cost
      // no API quota and no network request until a candidate is probed.
      //
      // The two *archives* — urlscan and Lemmy — are the ones that changed the
      // character of the source: they are large, keyless pools of directories
      // that were already observed live, so a sweep spends far more of its
      // probes on real listings and far less on guesses that 404. urlscan is the
      // biggest, so it is in nearly every batch; Lemmy's own rate limits are
      // mild, so it is in most.
      const roll = random();
      const half = Math.max(4, Math.ceil(concurrency / 2));
      const jobs: Promise<string[]>[] = [];
      // Every route is wrapped so that one failing route cannot take the sweep
      // down with it. `Promise.all` rejects on the first rejection, and the
      // sweep treats a rejected batch as "exhausted" rather than "retry" — so a
      // single unhandled error inside one route would end a perfectly good sweep
      // before any of the other eight routes had offered a candidate. A route
      // that fails now contributes nothing and the rest carry on.
      const route = (job: Promise<string[]>): void => {
        jobs.push(job.catch(() => []));
      };
      // H. urlscan.io — the widest pool by far, so it is in *every* batch
      route(randomUrlscanDirectories({ random, count: concurrency }));
      // G. the Lemmy communities, the current home of the aggregation
      if (roll < 0.7) route(randomLemmyDirectories({ random, count: half }));
      // A. the dork — always available now, because Marginalia needs no key
      if (roll < 0.5) route(randomDorkUrls({ random, count: concurrency }));
      // B. the curated lists and feeds
      if (roll < 0.7) route(randomFeedUrls({ random, count: concurrency }));
      // C. and D. the two guesses about a host, always in: they are pure string
      // building, and between them they reach both halves of the same bet
      route(randomSubdomainProbes({ random, count: half }));
      route(randomPathProbes({ random, count: half }));
      // E. the crawl index's own directory-shaped URLs
      if (roll >= 0.45) route(randomCrawlDirectories({ random, count: half }));
      // F. raw addresses in the hosting blocks, for hosts with no inbound link
      if (roll >= 0.75) route(randomAddressProbes({ random, count: half }));

      // Overlap between the routes is fine: the strict gate throws away
      // anything that is not a real listing, and a duplicate costs a probe.
      const batches = await Promise.all(jobs);
      const fresh: string[] = [];
      for (const batch of batches) {
        for (const url of batch) {
          if (seen.has(url)) continue;
          seen.add(url);
          fresh.push(url);
        }
      }
      return fresh;
    }

    const batch: string[] = [];
    for (let i = 0; i < concurrency; i += 1) {
      let domain = randomDomain(random, WORDS, randomness);
      for (let guard = 0; guard < 5 && seen.has(domain); guard += 1) {
        domain = randomDomain(random, WORDS, randomness);
      }
      seen.add(domain);
      batch.push(candidateFor(domain));
    }
    return batch;
  };

  return new Promise<FindResult>((resolve) => {
    const queue: string[] = [];
    let inFlight = 0;
    let settled = false;
    let refilling = false;
    let exhausted = false;
    let emptyBatches = 0;

    // How many empty batches in a row before the sweep gives up.
    //
    // A crawl slice can come back empty transiently, so it is worth a few tries.
    // A search API returning nothing is not transient: it is rate limited or the
    // key is wrong, and retrying immediately is how a 1-query-per-second tier
    // turns one bad sweep into six rejected ones.
    //
    // The harvester gets more room than the others: a batch can come back empty
    // for a perfectly ordinary reason — every candidate in it was a guess that
    // 404'd, or a URL the memory had already served — and giving up after two of
    // those would make the source look broken when it is merely unlucky.
    const emptyBatchLimit =
      source === 'brave' || source === 'mojeek' || source === 'archive' || source === 'github'
        ? 1
        : source === 'ia' ||
            source === 'grimoire' ||
            source === 'resurrection' ||
            isEsotericRepository(source) ||
            source === 'shadow' ||
            source === 'infra'
          ? 2
          : source === 'opendir'
            ? 6
            : 4;

    const finish = (site: LiveSite | null): void => {
      if (settled) return;
      settled = true;
      resolve({
        site: site ?? ctx.fallback,
        attempts,
        ms: Date.now() - started,
        tally: ctx.tally,
      });
    };

    /** Pull the next batch into the queue, then pump again. */
    const refill = (): void => {
      if (refilling || exhausted || settled) return;
      refilling = true;

      const produced: Promise<string[] | null> = outOfBudget()
        ? Promise.resolve(null)
        : nextBatch();

      produced
        .then((batch) => {
          refilling = false;
          if (settled) return;

          if (batch === null) {
            exhausted = true;
            pump();
            return;
          }

          // A crawl slice can legitimately come back with nothing usable: an
          // empty block, or in directory mode a slice with no deep path. Only
          // give up after several in a row.
          if (batch.length === 0) {
            emptyBatches += 1;
            if (emptyBatches >= emptyBatchLimit) {
              exhausted = true;
              pump();
              return;
            }
            refill();
            return;
          }

          emptyBatches = 0;
          attempts += batch.length;
          queue.push(...batch);
          pump();
        })
        .catch(() => {
          refilling = false;
          exhausted = true;
          pump();
        });
    };

    /**
     * Fill every free slot, then ask for more work when the queue runs dry.
     * The loop matters: a single call has to be able to start a whole batch,
     * otherwise the pool silently runs one probe at a time.
     */
    const pump = (): void => {
      while (!settled && inFlight < concurrency && queue.length > 0) {
        // Checked per probe, not per batch, so a slow batch cannot run the
        // search far past its deadline. The queue is dropped too: leaving
        // unprobed candidates behind would make the "is the queue empty?"
        // check below believe work is still pending, and the search would
        // never resolve.
        if (outOfBudget()) {
          exhausted = true;
          queue.length = 0;
          break;
        }

        const url = queue.shift() as string;
        inFlight += 1;

      checkCandidate(url, ctx)
        .then((site) => {
            inFlight -= 1;
            if (settled) return;
            if (site) {
              finish(site);
              return;
            }
            pump();
          })
          .catch(() => {
            inFlight -= 1;
            if (!settled) pump();
          });
      }

      if (settled) return;
      if (queue.length > 0) return; // every slot is busy; wait for one
      if (refilling) return;
      if (!exhausted) {
        refill();
        return;
      }
      // Out of candidates: the answer is the best fallback, or nothing.
      if (inFlight === 0) finish(null);
    };

    pump();
  });
}
