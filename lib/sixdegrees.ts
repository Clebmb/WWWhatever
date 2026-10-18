/**
 * sixdegrees — the shortest link-path between two sites.
 *
 * Every other source in this drawer picks a site; this one picks a *distance*.
 * It takes two arbitrary addresses and walks out from the first, link by link,
 * across as much of the web as it can afford to read, until it steps onto the
 * second. What it hands back is the chain itself — each hop a page the previous
 * one actually links to — so the web reads as a graph you can traverse rather
 * than a slot machine you pull.
 *
 * The search is a plain breadth-first walk from the source, because that is the
 * one that finds the fewest hops: the first time a link lands on the target's
 * host, the path behind it is as short as any. Two things stop it wandering
 * forever — a page budget for the whole walk, and a per-host cap so a single
 * enormous site cannot swallow the frontier.
 *
 * Server-only: it crawls the live web.
 */

import { randomWebringUrls } from './webring';
import { randomCrawlUrls } from './commoncrawl';
import type { SixDegreesHop, SixDegreesOutcome } from './hunt';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
const REQUEST_TIMEOUT_MS = 10_000;

/** How many hops to search by default, and the bounds the tool lets it be set to. */
export const DEFAULT_MAX_HOPS = 4;
export const MIN_MAX_HOPS = 2;
export const MAX_MAX_HOPS = 6;

/** The whole walk's page budget: the crawl stops the moment this is read. */
const MAX_PAGES = 400;
/** Pages read at once. */
const CONCURRENCY = 10;
/** How many pages of any one host the walk will read before moving on. */
const PER_HOST_CAP = 16;
/** A well-known dead end: a page with no outbound links worth following. */
const DEAD_HOSTS = new Set(['facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com']);

/* --------------------------------------------------------------- url helpers */

/** The host, lowercased and stripped of a leading `www.`. */
function hostOf(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function originOf(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/** A comparable form: lowercased host, no fragment, no trailing slash. */
function normalize(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = '';
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.origin.toLowerCase()}${path}${url.search}`;
  } catch {
    return raw;
  }
}

/* -------------------------------------------------------------------- parsing */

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

function pageTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match ? decodeText(match[1]) : null;
}

/** Navigational links: the things a path is made of. */
function anchors(html: string, base: string): string[] {
  const out: string[] = [];
  const re = /<(?:a|area)\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    try {
      const url = new URL(match[1], base);
      url.hash = '';
      if (url.protocol === 'http:' || url.protocol === 'https:') out.push(url.toString());
    } catch {
      /* a malformed href is not a link */
    }
  }
  return out;
}

/* --------------------------------------------------------------------- fetch */

async function getText(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*' },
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

/** A liveness probe that does not read the body. */
async function alive(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*' },
    });
    const type = res.headers.get('content-type') ?? '';
    const html = type === '' || type.includes('text/html') || type.includes('application/xhtml');
    try {
      await res.body?.cancel();
    } catch {
      /* nothing to release */
    }
    return res.status < 400 && html;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/* --------------------------------------------------------------- the search */

interface Node {
  url: string;
  depth: number;
  /** The normalized URL of the page we arrived from, or null at the source. */
  prev: string | null;
  title: string | null;
}

/**
 * Walk out from `fromRoot` looking for `toHost`, breadth-first, and return the
 * chain of pages that leads there — or null if the budget ran out first.
 */
async function walk(
  fromRoot: string,
  toHost: string,
  maxHops: number,
  deadline: number,
): Promise<{ nodes: Node[]; explored: number }> {
  const seen = new Map<string, Node>();
  const hostCount = new Map<string, number>();
  const root: Node = { url: fromRoot, depth: 0, prev: null, title: null };
  seen.set(normalize(fromRoot), root);
  const queue: Node[] = [root];

  let explored = 0;
  let found: Node | null = null;

  while (queue.length > 0 && explored < MAX_PAGES && Date.now() < deadline && !found) {
    const batch = queue.splice(0, CONCURRENCY);
    const htmls = await Promise.all(batch.map((node) => getText(node.url)));

    for (let i = 0; i < batch.length; i += 1) {
      const node = batch[i];
      const html = htmls[i];
      if (html === null) continue;
      explored += 1;

      node.title = pageTitle(html) ?? node.title;
      const host = hostOf(node.url);
      if (host) hostCount.set(host, (hostCount.get(host) ?? 0) + 1);

      if (node.depth >= maxHops) continue;

      for (const href of anchors(html, node.url)) {
        const hrefHost = hostOf(href);
        if (!hrefHost) continue;

        // The moment a link points at the target's host, we have the path.
        if (hrefHost === toHost) {
          found = { url: href, depth: node.depth + 1, prev: normalize(node.url), title: null };
          break;
        }

        const key = normalize(href);
        if (seen.has(key)) continue;
        // Do not let one huge site swallow the whole frontier.
        if (DEAD_HOSTS.has(hrefHost)) continue;
        if ((hostCount.get(hrefHost) ?? 0) >= PER_HOST_CAP) continue;

        const child: Node = { url: href, depth: node.depth + 1, prev: normalize(node.url), title: null };
        seen.set(key, child);
        queue.push(child);
      }

      if (found) break;
    }
  }

  if (!found) return { nodes: [], explored };

  // Rebuild the chain back from the target to the source.
  const nodes: Node[] = [];
  let cursor: Node | undefined = found;
  while (cursor) {
    nodes.unshift(cursor);
    cursor = cursor.prev ? seen.get(cursor.prev) : undefined;
  }
  return { nodes, explored };
}

/* --------------------------------------------------------------- random ends */

/**
 * Draw two unrelated sites to connect, with the same liveness test the Orphan
 * Hunter uses on its seeds. Common Crawl gives real, ordinary sites; the
 * webring gives the old hand-made ones.
 */
async function randomPair(random: () => number, deadline: number): Promise<{ from: string; to: string } | null> {
  const origins: string[] = [];
  const seen = new Set<string>();
  while (origins.length < 2 && Date.now() < deadline) {
    const urls =
      random() < 0.6
        ? await randomCrawlUrls({ random, count: 4, directories: false }).catch(() => [])
        : await randomWebringUrls({ random, count: 3 }).catch(() => []);
    if (urls.length === 0) break;
    const url = urls[Math.floor(random() * urls.length) % urls.length];
    const origin = originOf(url);
    if (!origin) continue;
    const host = hostOf(origin);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    if (await alive(`${origin}/`)) origins.push(`${origin}/`);
  }
  if (origins.length < 2) return null;
  return { from: origins[0], to: origins[1] };
}

/* ------------------------------------------------------------------- the run */

/**
 * Find the shortest link-path between two sites.
 *
 * Both ends are reduced to their origin: a degree is a step between sites, not
 * between pages, and a host's front door is where the walk starts.
 */
export async function findSixDegrees(options: {
  mode?: 'random' | 'pair';
  from?: string;
  to?: string;
  maxHops?: number;
  random?: () => number;
  deadlineMs?: number;
} = {}): Promise<SixDegreesOutcome & { error?: string }> {
  const {
    mode = 'pair',
    maxHops: wantedHops = DEFAULT_MAX_HOPS,
    random = Math.random,
    deadlineMs = 30_000,
  } = options;

  const started = Date.now();
  const deadline = started + deadlineMs;
  const maxHops = Math.min(MAX_MAX_HOPS, Math.max(MIN_MAX_HOPS, wantedHops));

  let fromRaw = (options.from ?? '').trim();
  let toRaw = (options.to ?? '').trim();

  if (mode === 'random' || fromRaw.length === 0 || toRaw.length === 0) {
    const drawn = await randomPair(random, deadline);
    if (!drawn) {
      return empty(mode, '', '', started, deadline, 'could not draw two live sites to connect — give it a pair of addresses');
    }
    // In random mode the draw wins outright; in pair mode it only fills gaps.
    if (mode === 'random' || fromRaw.length === 0) fromRaw = drawn.from;
    if (mode === 'random' || toRaw.length === 0) toRaw = drawn.to;
  }

  if (!/^https?:\/\//i.test(fromRaw)) fromRaw = `https://${fromRaw}`;
  if (!/^https?:\/\//i.test(toRaw)) toRaw = `https://${toRaw}`;

  const fromOrigin = originOf(fromRaw);
  const toOrigin = originOf(toRaw);
  if (!fromOrigin) return empty(mode, fromRaw, toRaw, started, deadline, `“${options.from ?? ''}” is not a web address`);
  if (!toOrigin) return empty(mode, fromRaw, toRaw, started, deadline, `“${options.to ?? ''}” is not a web address`);

  const fromRoot = `${fromOrigin}/`;
  const toRoot = `${toOrigin}/`;
  const fromHost = hostOf(fromRoot);
  const toHost = hostOf(toRoot);

  // Same site: nothing to traverse.
  if (fromHost === toHost) {
    const title = await getText(fromRoot).then((html) => (html ? pageTitle(html) : null));
    return {
      from: fromRoot,
      to: toRoot,
      mode,
      hops: [{ url: fromRoot, title }],
      degrees: 0,
      explored: 0,
      ms: Date.now() - started,
    };
  }

  const { nodes, explored } = await walk(fromRoot, toHost!, maxHops, deadline);

  if (nodes.length === 0) {
    return {
      from: fromRoot,
      to: toRoot,
      mode,
      hops: [],
      degrees: -1,
      explored,
      ms: Date.now() - started,
      note:
        explored === 0
          ? 'neither end would answer — try two sites that are up'
          : `no chain under ${maxHops} hops within the ${explored} pages we could read — ask for more hops, or a pair closer together`,
    };
  }

  // The target itself was never read (we only saw a link to it); give it a title.
  const last = nodes[nodes.length - 1];
  last.title = await getText(last.url).then((html) => (html ? pageTitle(html) : null));

  const hops: SixDegreesHop[] = nodes.map((node) => ({ url: node.url, title: node.title }));
  return {
    from: fromRoot,
    to: toRoot,
    mode,
    hops,
    degrees: hops.length - 1,
    explored,
    ms: Date.now() - started,
  };
}

/** An empty outcome, uniformly shaped, for the failure paths. */
function empty(
  mode: 'random' | 'pair',
  from: string,
  to: string,
  started: number,
  _deadline: number,
  error: string,
): SixDegreesOutcome & { error: string } {
  return { from, to, mode, hops: [], degrees: -1, explored: 0, ms: Date.now() - started, error };
}
