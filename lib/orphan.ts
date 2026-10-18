/**
 * orphan — the inverse of a search engine.
 *
 * A search engine starts from links and ends at pages people point to. Orphan
 * Hunter starts from *declarations* — sitemaps, feeds, robots directives and
 * the marks a page puts on its own alternates — and then walks the site's own
 * link graph to see which of those declared addresses nothing actually links
 * to. What is left over is the dark forest: pages the site keeps but has
 * stopped showing anyone, and that the engines, which rank by links, were never
 * given a reason to find.
 *
 * The hunt runs in three passes:
 *
 *   1. Declarations  read robots.txt, recurse the sitemap index, and read the
 *                    feeds, collecting every same-origin page address the site
 *                    claims to have.
 *   2. The walk      breadth-first over the site's own <a href> links from the
 *                    seed, up to a page budget, recording everything that *is*
 *                    linked to.
 *   3. The residue   declared addresses minus linked addresses. Each candidate
 *                    is then probed for liveness, checked against robots.txt,
 *                    and put to the engines — one exact-URL query each — to see
 *                    whether any of them knows the page.
 *
 * Server-only: it reads keys from the environment and crawls the live web.
 */

import { providerKey, providerReady } from './searchapi';
import { randomWebringUrls } from './webring';
import { randomCrawlUrls } from './commoncrawl';
import {
  type MarianaEngine,
  type OrphanOutcome,
  type OrphanPage,
  type OrphanSource,
} from './hunt';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
const REQUEST_TIMEOUT_MS = 12_000;
/**
 * Declaration files are small and either there or not, so they get a shorter
 * leash than a page: a site that does not answer `robots.txt` in seven seconds
 * is not going to, and waiting twelve on each of a dozen well-known paths is
 * how a hunt turns into two minutes of nothing.
 */
const DECL_TIMEOUT_MS = 7_000;

/** How many pages the walk may read by default, and its bounds. */
export const DEFAULT_PAGES = 24;
export const MIN_PAGES = 6;
export const MAX_PAGES = 60;

/** How many link-bearing pages are fetched at once. */
const CRAWL_CONCURRENCY = 6;
/** How many liveness probes are in flight at once. */
const PROBE_CONCURRENCY = 8;

/** Caps, so a huge site cannot turn one hunt into a hundred requests. */
const MAX_DECLARED = 900;
const MAX_SITEMAP_DOCS = 12;
const SITEMAP_DEPTH = 3;
const MAX_PROBES = 24;
const MAX_INDEX_CHECKS = 6;
/** How many orphans are handed back to the UI. */
const SURFACE_LIMIT = 18;

/** The well-known places a site declares its pages, in the order tried. */
const SITEMAP_PATHS = ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml', '/sitemap.txt'];
const FEED_PATHS = ['/feed', '/rss.xml', '/atom.xml', '/index.xml', '/feed.xml'];

const MARGINALIA_API = process.env.MARGINALIA_API ?? 'https://api.marginalia.nu/public/search';
const MOJEEK_API = (process.env.MOJEEK_BASE_URL ?? 'https://api.mojeek.com').replace(/\/$/, '');
const BRAVE_API = (process.env.BRAVE_SEARCH_BASE_URL ?? 'https://api.search.brave.com').replace(/\/$/, '');

/** Is this engine usable for the index check? */
function engineReady(engine: MarianaEngine): boolean {
  if (engine === 'mojeek') return providerReady('mojeek');
  if (engine === 'brave') return providerReady('brave');
  // Marginalia is keyless; Right Dao and Wiby have no queryable index endpoint.
  return engine === 'marginalia';
}

/** Which engines Orphan Hunter will consult, given what is configured. */
export function orphanEngines(engines?: MarianaEngine[]): MarianaEngine[] {
  const wanted = engines && engines.length > 0 ? engines : (['marginalia', 'brave', 'mojeek'] as MarianaEngine[]);
  return wanted.filter(engineReady);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Brave and Mojeek both meter their APIs at roughly one query a second.
 *
 * The exact-URL checks are spaced here rather than trusted to whatever sleep the
 * caller happens to do, because a throttled call answers 429 — which would read
 * as "no engine knows this page" and quietly turn an indexed page into a false
 * dark one. One shared clock per engine keeps consecutive calls legal without
 * pacing anything else.
 */
const ENGINE_GAP_MS = 1_100;
const lastCall = new Map<MarianaEngine, number>();
async function engineGate(engine: MarianaEngine): Promise<void> {
  const wait = (lastCall.get(engine) ?? 0) + ENGINE_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall.set(engine, Date.now());
}

/**
 * The keyless Marginalia endpoint is a shared public key, and it is not always
 * up: when it is under load it simply does not answer. A short leash there
 * keeps one silent engine from spending the whole hunt's budget, since the
 * index checks run together and wait on the slowest of them.
 */
const INDEX_TIMEOUT_MS = 6_000;

/* ------------------------------------------------------------------- fetch */

/** Fetch text with a timeout, treating every failure as "nothing here". */
async function getText(url: string, accept = 'text/html,*/*', timeoutMs = REQUEST_TIMEOUT_MS): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept },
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

/** Probe a URL for liveness without reading its body. */
async function probe(url: string): Promise<{ status: number; html: boolean } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*' },
    });
    const type = res.headers.get('content-type') ?? '';
    const status = res.status;
    const html = type === '' || type.includes('text/html') || type.includes('application/xhtml');
    try {
      await res.body?.cancel();
    } catch {
      /* nothing to release */
    }
    return { status, html };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------- url helpers */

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

function originOf(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

function sameOrigin(raw: string, origin: string): boolean {
  const found = originOf(raw);
  return found !== null && found.toLowerCase() === origin.toLowerCase();
}

/** Is this declared address a page we would send someone to, or an asset? */
function isPageAddress(raw: string): boolean {
  try {
    const path = new URL(raw).pathname;
    if (path === '/' || path === '') return false;
    return !/\.(xml|txt|gz|zip|png|jpe?g|gif|svg|css|js|mjs|ico|webp|avif|woff2?|ttf|json|csv)$/i.test(path);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ parsing */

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

/** The document title, for a result label. */
function pageTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match ? decodeText(match[1]) : null;
}

/** Navigational links: the things that make a page reachable. */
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

/**
 * Declarations a page makes about its own siblings or alternates — addresses
 * that are stated, not linked. These are the quiet ones a crawler walking only
 * `<a href>` would never follow.
 */
function markupDeclarations(html: string, base: string): string[] {
  const out: string[] = [];
  const linkRe = /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(html)) !== null) {
    const relRe = /\brel\s*=\s*["']([^"']+)["']/i.exec(match[0]);
    const rel = relRe ? relRe[1].toLowerCase() : '';
    if (!/(canonical|alternate|next|prev|prefetch|prerender)/.test(rel)) continue;
    try {
      const url = new URL(match[1], base);
      if (url.protocol === 'http:' || url.protocol === 'https:') out.push(url.toString());
    } catch {
      /* ignore */
    }
  }
  const refreshRe = /<meta\b[^>]*http-equiv\s*=\s*["']refresh["'][^>]*content\s*=\s*["'][^"']*url=([^"';]+)/gi;
  while ((match = refreshRe.exec(html)) !== null) {
    try {
      const url = new URL(match[1].trim(), base);
      if (url.protocol === 'http:' || url.protocol === 'https:') out.push(url.toString());
    } catch {
      /* ignore */
    }
  }
  return out;
}

/** `<loc>` entries from a sitemap document. */
function sitemapLocs(xml: string): string[] {
  const out: string[] = [];
  const re = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) out.push(match[1].trim());
  return out;
}

/** Entry links from an RSS or Atom feed. */
function feedLinks(xml: string, base: string): string[] {
  const out: string[] = [];
  for (const tag of ['link', 'guid', 'id']) {
    const re = new RegExp(`<${tag}\\b[^>]*>\\s*(https?:[^<\\s]+)\\s*</${tag}>`, 'gi');
    let match: RegExpExecArray | null;
    while ((match = re.exec(xml)) !== null) out.push(match[1].trim());
  }
  // Atom's `<link href="…"/>` form carries the address in an attribute.
  const attrRe = /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(xml)) !== null) {
    try {
      const url = new URL(match[1], base);
      if (url.protocol === 'http:' || url.protocol === 'https:') out.push(url.toString());
    } catch {
      /* ignore */
    }
  }
  return out;
}

/* -------------------------------------------------------------- robots.txt */

interface Robots {
  sitemaps: string[];
  disallow: string[];
}

function parseRobots(text: string | null): Robots {
  const sitemaps: string[] = [];
  const disallow: string[] = [];
  if (!text) return { sitemaps, disallow };
  for (const line of text.split(/\r?\n/)) {
    const set = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
    if (set) {
      sitemaps.push(set[1]);
      continue;
    }
    const block = /^\s*disallow\s*:\s*(\S+)/i.exec(line);
    if (block) {
      const path = block[1];
      if (path && path !== '/') disallow.push(path);
    }
  }
  return { sitemaps, disallow };
}

function robotsBlocks(url: string, disallow: string[]): boolean {
  if (disallow.length === 0) return false;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  return disallow.some((prefix) => path.startsWith(prefix));
}

/* -------------------------------------------------------------- declarations */

/** Recurse a sitemap (or sitemap index) into the page addresses it lists. */
async function readSitemap(url: string, origin: string, depth: number, budget: { left: number }): Promise<string[]> {
  if (budget.left <= 0 || depth > SITEMAP_DEPTH) return [];
  budget.left -= 1;
  // `.txt` sitemaps are one address per line; `.xml` ones carry `<loc>`.
  const text = await getText(url, 'application/xml,text/xml,text/plain,*/*', DECL_TIMEOUT_MS);
  if (text === null) return [];
  const locs = /<loc>/i.test(text)
    ? sitemapLocs(text)
    : text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^https?:\/\//i.test(line));

  const pages: string[] = [];
  const children: string[] = [];
  for (const loc of locs) {
    if (/\.xml(\.gz)?$/i.test(loc)) children.push(loc);
    else pages.push(loc);
  }

  if (children.length > 0 && depth < SITEMAP_DEPTH) {
    for (const child of children.slice(0, 6)) {
      pages.push(...(await readSitemap(child, origin, depth + 1, budget)));
    }
  }
  return pages;
}

/** Every declaration a site makes about its own pages, by source. */
async function collectDeclarations(
  origin: string,
  deadline: number,
): Promise<{ declared: Map<string, OrphanSource>; robots: Robots }> {
  const declared = new Map<string, OrphanSource>();
  const add = (raw: string, source: OrphanSource): void => {
    if (!sameOrigin(raw, origin) || !isPageAddress(raw)) return;
    const key = normalize(raw);
    // Sitemap beats feed beats robots; markup is the weakest claim of all.
    if (!declared.has(key)) declared.set(key, source);
  };
  const outOfTime = (): boolean => Date.now() >= deadline;

  const robots = parseRobots(await getText(`${origin}/robots.txt`, 'text/plain,*/*', DECL_TIMEOUT_MS));

  // Sitemaps: whatever robots points at first, then the well-known paths. The
  // first root that yields any pages wins and the rest are skipped.
  const roots = [...robots.sitemaps.map((s) => (s.startsWith('http') ? s : `${origin}${s}`))];
  for (const path of SITEMAP_PATHS) roots.push(`${origin}${path}`);
  for (const root of roots.slice(0, 3)) {
    if (outOfTime()) break;
    const budget = { left: MAX_SITEMAP_DOCS };
    const pages = await readSitemap(root, origin, 0, budget);
    if (pages.length > 0) {
      for (const page of pages) add(page, 'sitemap');
      break;
    }
    if (declared.size >= MAX_DECLARED) break;
  }

  // Feeds: post permalinks, declared but not necessarily linked.
  for (const path of FEED_PATHS) {
    if (outOfTime() || declared.size >= MAX_DECLARED) break;
    const xml = await getText(`${origin}${path}`, 'application/rss+xml,application/atom+xml,application/xml,*/*', DECL_TIMEOUT_MS);
    if (xml === null) continue;
    const links = feedLinks(xml, `${origin}${path}`);
    if (links.length === 0) continue;
    for (const link of links) add(link, 'feed');
  }

  return { declared, robots };
}

/* -------------------------------------------------------------------- crawl */

interface Walk {
  crawled: Set<string>;
  linked: Set<string>;
  titles: Map<string, string | null>;
  markup: string[];
  pages: number;
}

/** Breadth-first over the site's own links, up to the page budget. */
async function walkGraph(origin: string, seed: string, maxPages: number, deadline: number): Promise<Walk> {
  const crawled = new Set<string>();
  const linked = new Set<string>();
  const titles = new Map<string, string | null>();
  const markup: string[] = [];
  const queued = new Set<string>([normalize(seed)]);

  let queue: string[] = [seed];
  let pages = 0;

  while (queue.length > 0 && pages < maxPages && Date.now() < deadline) {
    const batch = queue.splice(0, CRAWL_CONCURRENCY);
    const htmls = await Promise.all(batch.map((url) => getText(url)));

    for (let i = 0; i < batch.length; i += 1) {
      const html = htmls[i];
      const key = normalize(batch[i]);
      if (html === null || crawled.has(key)) continue;
      crawled.add(key);
      titles.set(key, pageTitle(html));
      pages += 1;

      for (const raw of markupDeclarations(html, batch[i])) {
        if (sameOrigin(raw, origin) && isPageAddress(raw)) markup.push(raw);
      }

      for (const href of anchors(html, batch[i])) {
        if (!sameOrigin(href, origin)) continue;
        const hrefKey = normalize(href);
        linked.add(hrefKey);
        if (!crawled.has(hrefKey) && !queued.has(hrefKey) && isPageAddress(href)) {
          queued.add(hrefKey);
          queue.push(href);
        }
      }
    }

    // Keep the frontier bounded on very large sites.
    if (queue.length > 24) queue = queue.slice(0, 24);
  }

  return { crawled, linked, titles, markup, pages };
}

/* -------------------------------------------------------------- index check */

/** Ask one engine whether it knows this exact page. */
async function engineKnows(engine: MarianaEngine, url: string): Promise<boolean> {
  const query = url;
  const wanted = normalize(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INDEX_TIMEOUT_MS);
  try {
    let endpoint: string;
    const headers: Record<string, string> = { 'user-agent': USER_AGENT, accept: 'application/json' };

    if (engine === 'marginalia') {
      endpoint = `${MARGINALIA_API}/${encodeURIComponent(query)}?count=10`;
    } else if (engine === 'mojeek') {
      const key = providerKey('mojeek');
      if (!key) return false;
      await engineGate('mojeek');
      endpoint = `${MOJEEK_API}/search?q=${encodeURIComponent(query)}&api_key=${encodeURIComponent(key)}&fmt=json&t=10`;
    } else {
      const key = providerKey('brave');
      if (!key) return false;
      await engineGate('brave');
      endpoint =
        `${BRAVE_API}/res/v1/web/search?q=${encodeURIComponent(query)}` +
        `&count=20&offset=0&safesearch=off&text_decorations=false`;
      headers['x-subscription-token'] = key;
    }

    const res = await fetch(endpoint, { signal: controller.signal, headers });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return false;
    }
    const json = (await res.json()) as unknown;
    const urls = resultUrls(engine, json);
    return urls.some((found) => normalize(found) === wanted);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Pull result URLs out of whichever engine's JSON shape we were handed. */
function resultUrls(engine: MarianaEngine, json: unknown): string[] {
  if (!json || typeof json !== 'object') return [];
  const root = json as Record<string, unknown>;
  let list: unknown;
  if (engine === 'marginalia') list = root.results;
  else if (engine === 'mojeek') list = (root.response as Record<string, unknown> | undefined)?.results;
  else list = (root.web as Record<string, unknown> | undefined)?.results;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const url = (item as Record<string, unknown>).url;
    if (typeof url === 'string') out.push(url);
  }
  return out;
}

/* ------------------------------------------------------------------- the hunt */

/**
 * Draw a seed site to hunt within, when the caller did not name one.
 *
 * A seed has to be both reachable and willing to declare its pages, and it is
 * cheaper to reject a bad draw here than to crawl it and come back empty a
 * minute later. Common Crawl slices are real pages from real sites (and many
 * are the CMS-ish kind that publish sitemaps and feeds); the webring's members
 * are old, hand-made sites, live but often silent about their own pages. Up to
 * three draws are tried, each checked with a single request.
 *
 * The walk always starts from the site's root rather than the page we happened
 * to draw: the hunt is over the whole origin, and a deep permalink whose root
 * has moved on would give us a graph with no tree under it.
 */
async function randomSeed(random: () => number): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const urls =
      random() < 0.6
        ? await randomCrawlUrls({ random, count: 3, directories: false }).catch(() => [])
        : await randomWebringUrls({ random, count: 2 }).catch(() => []);
    if (urls.length === 0) continue;
    const url = urls[Math.floor(random() * urls.length) % urls.length];
    const origin = originOf(url);
    if (!origin) continue;
    const root = `${origin}/`;
    const answer = await probe(root);
    if (answer && answer.status < 400 && answer.html) return root;
  }
  return null;
}

/**
 * One Orphan Hunter run: pick (or take) a seed, read what the site declares,
 * walk what it links to, and keep the residue that is still alive.
 */
export async function huntOrphans(options: {
  mode?: 'random' | 'seed';
  seed?: string;
  pages?: number;
  engines?: MarianaEngine[];
  random?: () => number;
  deadlineMs?: number;
} = {}): Promise<OrphanOutcome & { error?: string }> {
  const {
    mode = 'seed',
    pages = DEFAULT_PAGES,
    engines,
    random = Math.random,
    deadlineMs = 50_000,
  } = options;

  const started = Date.now();
  const deadline = started + deadlineMs;
  const maxPages = Math.min(MAX_PAGES, Math.max(MIN_PAGES, pages));

  // Resolve the seed into a bare origin to hunt within.
  let seedUrl = (options.seed ?? '').trim();
  if (mode === 'random' || seedUrl.length === 0) {
    const drawn = await randomSeed(random);
    if (!drawn) {
      return { seed: '', mode, pagesCrawled: 0, declared: 0, total: 0, orphans: [], ms: Date.now() - started, error: 'could not draw a site to hunt within — try a seed of your own' };
    }
    seedUrl = drawn;
  } else if (!/^https?:\/\//i.test(seedUrl)) {
    seedUrl = `https://${seedUrl}`;
  }

  const origin = originOf(seedUrl);
  if (!origin) {
    return { seed: seedUrl, mode, pagesCrawled: 0, declared: 0, total: 0, orphans: [], ms: Date.now() - started, error: `“${options.seed ?? ''}” is not a web address` };
  }

  // 1 + 2 together: declarations and the walk are independent, so run them at
  // once. The seed page is read by the walk; declarations are separate files.
  const [{ declared, robots }, walk] = await Promise.all([
    collectDeclarations(origin, deadline),
    walkGraph(origin, seedUrl, maxPages, deadline),
  ]);

  // Markup declarations join the pile, at the weakest precedence.
  for (const raw of walk.markup) {
    const key = normalize(raw);
    if (!declared.has(key)) declared.set(key, 'markup');
  }

  // 3: the residue — declared, but not linked, and not a page we walked.
  const orphanKeys: string[] = [];
  const sourceOf = new Map<string, OrphanSource>();
  for (const [key, source] of declared) {
    if (walk.linked.has(key) || walk.crawled.has(key) || key === normalize(seedUrl)) continue;
    orphanKeys.push(key);
    sourceOf.set(key, source);
  }

  // Probe for liveness, in small parallel batches, up to the probe budget.
  const candidates = orphanKeys.slice(0, MAX_PROBES);
  const live: { key: string; status: number; title: string | null }[] = [];
  for (let i = 0; i < candidates.length; i += PROBE_CONCURRENCY) {
    if (Date.now() >= deadline) break;
    const batch = candidates.slice(i, i + PROBE_CONCURRENCY);
    const answers = await Promise.all(batch.map((key) => probe(key)));
    for (let j = 0; j < batch.length; j += 1) {
      const answer = answers[j];
      if (!answer || answer.status !== 200 || !answer.html) continue;
      live.push({ key: batch[j], status: answer.status, title: walk.titles.get(batch[j]) ?? null });
    }
  }

  // Index check: the engines are the *search* half of the claim. Only the first
  // few are put to them, to keep a hunt bounded, and they are asked in parallel
  // so a slow engine costs the hunt once rather than once per candidate. The
  // metered engines (Brave, Mojeek) are chained and paced by their own gate.
  const enginesToAsk = orphanEngines(engines);
  const indexedCache = new Map<string, MarianaEngine[]>();
  const targets = live.slice(0, MAX_INDEX_CHECKS);
  for (const target of targets) indexedCache.set(target.key, []);

  let meteredQueue: Promise<void> = Promise.resolve();
  const jobs: Promise<void>[] = [];
  for (const target of targets) {
    if (Date.now() >= deadline) break;
    for (const engine of enginesToAsk) {
      const ask = async (): Promise<void> => {
        if (await engineKnows(engine, target.key)) {
          indexedCache.get(target.key)?.push(engine);
        }
      };
      if (engine === 'brave' || engine === 'mojeek') meteredQueue = meteredQueue.then(ask);
      else jobs.push(ask());
    }
  }
  await Promise.all([...jobs, meteredQueue]);

  const orphans: OrphanPage[] = live.slice(0, SURFACE_LIMIT).map((entry) => {
    const indexedBy = indexedCache.get(entry.key);
    const robotsBlocked = robotsBlocks(entry.key, robots.disallow);
    return {
      url: entry.key,
      title: entry.title,
      status: entry.status,
      declaredBy: sourceOf.get(entry.key) ?? 'markup',
      indexedBy: indexedBy ?? [],
      // A page is "dark" when it was checked and no engine knew it. Pages we did
      // not get to check are reported as unindexed-by-us rather than dark.
      dark: indexedBy !== undefined && indexedBy.length === 0,
      robotsBlocked,
    };
  });

  // Finding nothing is a result, not a failure: the hunt ran, the site simply
  // links to everything it declares. Only the early returns above are errors.
  const note =
    orphans.length === 0
      ? declared.size === 0
        ? 'that site declares no pages — no sitemap, no feed, nothing to compare against'
        : 'nothing was left unlinked and alive — the link graph covers everything it declares'
      : undefined;

  return {
    seed: seedUrl,
    mode,
    pagesCrawled: walk.pages,
    declared: declared.size,
    total: live.length,
    orphans,
    ms: Date.now() - started,
    note,
  };
}

/** Exposed for the tool's own labels. */
export { normalize as orphanNormalize };
