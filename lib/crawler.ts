/**
 * crawler — the shape of a site, laid bare.
 *
 * A webpage is a doorway; this walks through it and maps everything behind it.
 * Starting from one address it follows every internal link it finds — the
 * subpages and child pages, the navigation menus, the deep links buried in
 * footers and sidebars — and records each one with the path it sits at, the
 * directory it lives in, and whether it is a page, a folder, an asset or a
 * feed. It reads the site's own sitemap and robots file too, so addresses the
 * markup never links to still make the map.
 *
 * What comes back is not a page but a structure: every internal URL, grouped by
 * the directory that holds it. Server-only: it crawls the live web.
 */

import type { CrawlerKind, CrawlerLink, CrawlerOutcome } from './hunt';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
const REQUEST_TIMEOUT_MS = 10_000;

/** How many pages to read by default, and the bounds the tool lets it be set to. */
export const DEFAULT_PAGES = 80;
export const MIN_PAGES = 20;
export const MAX_PAGES = 300;

/** Pages read at once. */
const CRAWL_CONCURRENCY = 8;
/** A hard ceiling on how many addresses we will record for one site. */
const MAX_DISCOVERED = 2_500;
/** Sitemap recursion caps. */
const MAX_SITEMAP_DOCS = 20;
const SITEMAP_DEPTH = 3;
/** How far the crawl may run before it stops reading pages. */
const DEADLINE_MS = 40_000;

const SITEMAP_PATHS = ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml', '/sitemap.txt'];

/** Extensions that are not pages, and how they are named in the map. */
const FEED_EXT = /\.(rss|atom|xml)$/i;
const ASSET_EXT =
  /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|css|js|mjs|cjs|map|json|txt|pdf|zip|tar|gz|tgz|rar|7z|mp3|mp4|m4a|ogg|wav|webm|mov|avi|woff2?|ttf|otf|eot|wasm|csv|docx?|xlsx?|pptx?|dmg|exe|apk|epub)$/i;

/* --------------------------------------------------------------- url helpers */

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

function hostOf(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** How many path segments a URL sits under — its nesting depth. */
function pathDepth(pathname: string): number {
  return pathname.split('/').filter(Boolean).length;
}

/** Which directory holds this path — `/a/b/c` lives in `/a/b/`. */
function dirOf(pathname: string): string {
  const trimmed = pathname.endsWith('/') ? pathname : `${pathname}/`;
  const cut = trimmed.lastIndexOf('/', trimmed.length - 2);
  return cut <= 0 ? '/' : trimmed.slice(0, cut + 1);
}

/**
 * Classify an address by what its last segment is.
 *
 * Extension is the only reliable tell: plenty of ordinary pages end in a slash
 * (`/airfoil/`), so a trailing slash is a *location* — captured by the directory
 * grouping — not a kind. Feeds and files are leaves; everything else is a page.
 */
function kindOf(raw: string): CrawlerKind {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'page';
  }
  const tail = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
  if (FEED_EXT.test(tail)) return 'feed';
  if (ASSET_EXT.test(tail)) return 'asset';
  return 'page';
}

/** Only pages are worth reading; assets and feeds are leaves. */
function isCrawlable(kind: CrawlerKind): boolean {
  return kind === 'page';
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

interface Anchor {
  href: string;
  /** True when the link names a fragment on the page it sits on. */
  fragment: boolean;
}

/** Every navigational link on a page: the raw material of the structure. */
function anchors(html: string, base: string): Anchor[] {
  const out: Anchor[] = [];
  const re = /<(?:a|area)\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const raw = match[1].trim();
    if (raw.startsWith('#')) {
      out.push({ href: new URL(base).toString(), fragment: true });
      continue;
    }
    try {
      const url = new URL(raw, base);
      url.hash = '';
      if (url.protocol === 'http:' || url.protocol === 'https:') out.push({ href: url.toString(), fragment: false });
    } catch {
      /* a malformed href is not a link */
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

/* --------------------------------------------------------------------- fetch */

async function getText(url: string, accept = 'text/html,*/*'): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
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

/* -------------------------------------------------------------- declarations */

/** Recurse a sitemap (or sitemap index) into the addresses it lists. */
async function readSitemap(url: string, depth: number, budget: { left: number }): Promise<string[]> {
  if (budget.left <= 0 || depth > SITEMAP_DEPTH) return [];
  budget.left -= 1;
  const text = await getText(url, 'application/xml,text/xml,text/plain,*/*');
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
    for (const child of children.slice(0, 8)) pages.push(...(await readSitemap(child, depth + 1, budget)));
  }
  return pages;
}

/* ------------------------------------------------------------------- the crawl */

/**
 * Map one site's structure.
 *
 * The seed is reduced to its origin so the map covers the whole site rather
 * than one branch of it, then a breadth-first walk reads pages and records
 * every address it finds: internal ones become rows in the map, external ones
 * become the outbound tally. The site's own sitemap is folded in at the end, so
 * pages nothing links to still appear.
 */
export async function crawlSite(options: {
  url?: string;
  pages?: number;
  deadlineMs?: number;
} = {}): Promise<CrawlerOutcome & { error?: string }> {
  const { pages: wantedPages = DEFAULT_PAGES, deadlineMs = DEADLINE_MS } = options;

  const started = Date.now();
  const deadline = started + deadlineMs;
  const maxPages = Math.min(MAX_PAGES, Math.max(MIN_PAGES, wantedPages));

  let seed = (options.url ?? '').trim();
  if (!seed) return empty('', started, 'give the crawler an address to map');
  if (!/^https?:\/\//i.test(seed)) seed = `https://${seed}`;

  const origin = originOf(seed);
  if (!origin) return empty(seed, started, `“${options.url ?? ''}” is not a web address`);
  const host = hostOf(origin) ?? '';

  const links = new Map<string, CrawlerLink>();
  const external = new Map<string, number>();
  const queued = new Set<string>();
  let anchorsSeen = 0;
  let crawled = 0;

  const record = (raw: string, title: string | null, declared: boolean): CrawlerLink | null => {
    if (links.size >= MAX_DISCOVERED) return null;
    const key = normalize(raw);
    let url = raw;
    try {
      url = new URL(raw).toString();
    } catch {
      return null;
    }
    const existing = links.get(key);
    if (existing) {
      // Links are recorded before the sitemap, so an entry that already exists
      // was linked: it is not "declared only", and the sitemap does not change
      // that. Keep the boolean as the first sighting left it.
      if (title && !existing.title) existing.title = title;
      return existing;
    }
    const kind = kindOf(url);
    const entry: CrawlerLink = {
      url,
      title,
      depth: pathDepth(new URL(url).pathname),
      kind,
      crawled: false,
      declared,
    };
    links.set(key, entry);
    return entry;
  };

  // Read robots.txt for a sitemap pointer, then fall back to the well-known paths.
  const robots = await getText(`${origin}/robots.txt`, 'text/plain,*/*');
  const roots: string[] = [];
  if (robots) {
    for (const line of robots.split(/\r?\n/)) {
      const set = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
      if (set) roots.push(set[1].startsWith('http') ? set[1] : `${origin}${set[1]}`);
    }
  }
  for (const path of SITEMAP_PATHS) roots.push(`${origin}${path}`);

  const root = `${origin}/`;
  record(root, null, false);
  queued.add(normalize(root));
  const queue: string[] = [root];

  while (queue.length > 0 && crawled < maxPages && Date.now() < deadline) {
    const batch = queue.splice(0, CRAWL_CONCURRENCY);
    const htmls = await Promise.all(batch.map((url) => getText(url)));

    for (let i = 0; i < batch.length; i += 1) {
      const html = htmls[i];
      if (html === null) continue;
      crawled += 1;
      const key = normalize(batch[i]);
      const self = links.get(key);
      if (self) {
        self.crawled = true;
        self.title = pageTitle(html) ?? self.title;
      }

      for (const { href, fragment } of anchors(html, batch[i])) {
        if (fragment) {
          anchorsSeen += 1;
          continue;
        }
        const found = originOf(href);
        if (!found) continue;

        if (found.toLowerCase() !== origin.toLowerCase()) {
          // An outbound hyperlink: not part of the structure, but worth tallying.
          const fh = hostOf(href);
          if (fh) external.set(fh, (external.get(fh) ?? 0) + 1);
          continue;
        }

        const entry = record(href, null, false);
        if (!entry) continue;
        if (!isCrawlable(entry.kind)) continue;
        const hrefKey = normalize(href);
        if (queued.has(hrefKey)) continue;
        if (queue.length + crawled >= MAX_DISCOVERED) continue;
        queued.add(hrefKey);
        queue.push(href);
      }
    }
  }

  // Fold in the sitemap: declared addresses the markup never linked to.
  const budget = { left: MAX_SITEMAP_DOCS };
  for (const sitemapRoot of roots.slice(0, 4)) {
    if (Date.now() >= deadline) break;
    const locs = await readSitemap(sitemapRoot, 0, budget);
    if (locs.length === 0) continue;
    for (const loc of locs) {
      if (originOf(loc)?.toLowerCase() !== origin.toLowerCase()) continue;
      record(loc, null, true);
    }
    break; // the first sitemap that yields anything is the site's index
  }

  const all = [...links.values()].sort((a, b) => a.url.localeCompare(b.url));
  const directories = new Set<string>();
  for (const entry of all) {
    try {
      directories.add(dirOf(new URL(entry.url).pathname));
    } catch {
      /* ignore */
    }
  }
  const maxDepth = all.reduce((max, entry) => Math.max(max, entry.depth), 0);
  const externalList = [...external.entries()]
    .map(([h, count]) => ({ host: h, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);
  const truncated = links.size >= MAX_DISCOVERED;

  return {
    seed: root,
    host,
    links: all,
    crawled,
    directories: directories.size,
    maxDepth,
    external: externalList,
    anchors: anchorsSeen,
    ms: Date.now() - started,
    note:
      all.length <= 1
        ? 'the front door would not open, or it links nowhere inside the site'
        : truncated
          ? `this site is larger than one map — the first ${MAX_DISCOVERED} addresses are shown`
          : undefined,
  };
}

/** An empty outcome, uniformly shaped, for the failure paths. */
function empty(seed: string, started: number, error: string): CrawlerOutcome & { error: string } {
  return {
    seed,
    host: '',
    links: [],
    crawled: 0,
    directories: 0,
    maxDepth: 0,
    external: [],
    anchors: 0,
    ms: Date.now() - started,
    error,
  };
}
