/**
 * noseo — the reverse-SEO instrument: rank pages higher the less they are built
 * for a search engine.
 *
 * Modern commercial pages are assembled to be *found*: a keyworded title with a
 * brand suffix, a meta description, an OpenGraph card, schema.org structured
 * data, three analytics scripts, a consent banner, and a framework that emits
 * all of it by default. A hand-made page has none of that, because nobody told
 * it to. This reads the markup and scores the second kind high: a weird title,
 * little metadata, no schema, no OpenGraph, no trackers, hardly any JavaScript,
 * and the oddities of HTML written by a person — an old doctype, a table used as
 * a layout, `<font>`, `<marquee>`, `<center>`.
 *
 * The score is a *weakness* score. High means the page is doing almost nothing to
 * court an index; low means it is doing a great deal. It is deliberately
 * unkind to nobody and corrects for nothing: it is a description of what the
 * markup contains, and every point it awards is one of the tells it found, named
 * in the result so the reader can disagree.
 *
 * Given one address it reads that page, follows its internal links once, scores
 * every page it reached, and ranks them — so a site's commercial front page and
 * its forgotten back pages sort themselves out by how little each one is dressed
 * for the machine.
 *
 * Report-only: it reads public pages and computes. Nothing is sent anywhere.
 *
 * Server-only: it crawls the live web.
 */

import type { NoseoOutcome, NoseoPage, NoseoSignal, NoseoVerdict } from './hunt';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
const REQUEST_TIMEOUT_MS = 10_000;
/** The seed plus this many of its internal links are scored. */
const MAX_LINKS = 16;
/** Pages fetched at once. */
const CONCURRENCY = 8;
/** A page nobody could read in this long is skipped. */
const DEADLINE_MS = 30_000;
/** Only the front of a page is scored; markup beyond this is not the design. */
const MAX_HTML = 600_000;
/** The baseline every page starts from — neutral, before any tell is counted. */
const BASELINE = 30;

const ASSET_EXT =
  /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|css|js|mjs|cjs|map|json|txt|pdf|zip|tar|gz|rar|7z|mp3|mp4|m4a|ogg|wav|webm|mov|avi|woff2?|ttf|otf|eot|wasm|csv|docx?|xlsx?|pptx?|rss|atom|xml)$/i;

/** Scripts whose whole purpose is to watch the visitor. */
const TRACKERS: readonly { name: string; test: RegExp }[] = [
  { name: 'Google Analytics', test: /google-analytics\.com|googletagmanager\.com|\bgtag\s*\(|\bga\s*\(\s*['"]|GTM-[A-Z0-9]+/i },
  { name: 'Google Ads', test: /googlesyndication|pagead2\.|adsbygoogle/i },
  { name: 'Facebook Pixel', test: /connect\.facebook\.net|\bfbq\s*\(|fbevents\.js/i },
  { name: 'Hotjar', test: /static\.hotjar\.com|\bhj\s*\(/i },
  { name: 'Segment', test: /cdn\.segment\.com|\bsegment\.io\b|api\.segment\.io/i },
  { name: 'Mixpanel', test: /cdn\.mxpnl\.com|mixpanel\.init/i },
  { name: 'Amplitude', test: /cdn\.amplitude\.com|amplitude\.getInstance/i },
  { name: 'Plausible', test: /plausible\.io/i },
  { name: 'Matomo', test: /matomo|piwik/i },
  { name: 'Yandex Metrica', test: /mc\.yandex\.ru|ym\s*\(/i },
  { name: 'HubSpot', test: /hs-scripts\.com|hubspot/i },
  { name: 'DoubleClick', test: /doubleclick\.net/i },
  { name: 'Microsoft Clarity', test: /clarity\.ms/i },
  { name: 'Cookie consent', test: /cookiebot|onetrust|iubenda|cookieconsent/i },
];

/** The deprecated tags a hand-written, long-lived page tends to keep. */
const OLD_TAGS: readonly { name: string; test: RegExp }[] = [
  { name: '<font>', test: /<font\b/gi },
  { name: '<center>', test: /<center\b/gi },
  { name: '<marquee>', test: /<marquee\b/gi },
  { name: '<blink>', test: /<blink\b/gi },
  { name: '<frameset>', test: /<frameset\b/gi },
  { name: '<applet>', test: /<applet\b/gi },
  { name: '<bgsound>', test: /<bgsound\b/gi },
  { name: '<big>', test: /<big\b/gi },
  { name: '<tt>', test: /<tt\b/gi },
  { name: '<strike>', test: /<strike\b/gi },
];

/** The frameworks/CMSs that emit SEO defaults whether the owner wants them or not. */
const FRAMEWORKS = /__NEXT_DATA__|__NUXT__|data-reactroot|data-react-helmet|wp-content|wp-includes|_next\/static|cdn\.shopify\.com|squarespace\.com|wixstatic\.com/i;

/* ------------------------------------------------------------------- parsing */

/** A single `<title>`, decoded enough to read. */
function pageTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return null;
  const text = match[1]
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 0 ? text : null;
}

function count(html: string, re: RegExp): number {
  const matches = html.match(re);
  return matches ? matches.length : 0;
}

/** Does any tag in the document satisfy the pattern? */
function hasMeta(html: string, attribute: 'name' | 'property', value: RegExp): boolean {
  const re = new RegExp(`<meta\\b[^>]*\\b${attribute}\\s*=\\s*["']?${value.source}`, 'i');
  return re.test(html);
}

/** Total bytes inside inline `<script>` blocks with no `src`. */
function inlineScriptBytes(html: string): number {
  let total = 0;
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    if (/\bsrc\s*=|<script\b[^>]*\/>/i.test(match[1])) continue;
    total += match[2].length;
  }
  return total;
}

/* ------------------------------------------------------------------- scoring */

/**
 * Score one page's SEO weakness.
 *
 * Every add is a tell that was found, named in `signals` so the score can be
 * read back to its evidence. Positive means "this is what a page nobody
 * optimised looks like"; negative means the opposite — a description, schema,
 * tracker or framework doing the courtship on the owner's behalf.
 */
function audit(html: string, url: string): { score: number; verdict: NoseoVerdict; signals: NoseoSignal[]; title: string | null } {
  const signals: NoseoSignal[] = [];
  const add = (points: number, text: string): void => {
    if (points !== 0) signals.push({ points, text });
  };

  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    /* keep the raw url as the label */
  }

  const title = pageTitle(html);

  // --- title -------------------------------------------------------------
  if (!title) {
    add(10, 'no <title> at all');
  } else {
    const length = title.length;
    if (length < 10) add(5, `title is only ${length} characters`);
    if (length > 90) add(4, `title runs to ${length} characters`);
    if (/[|·»–—]|\s-\s/.test(title)) add(-4, 'title carries a brand separator');
    if (/^(home|index|untitled|welcome|homepage|page|main)$/i.test(title) || title.toLowerCase() === host) {
      add(8, `title is the generic “${title}”`);
    }
    if (length > 12 && !/[a-z]/.test(title) && /[A-Z]/.test(title)) add(4, 'title is all caps');
    if (/[\u{1F000}-\u{1FAFF}\u{2190}-\u{2BFF}\u{2600}-\u{27BF}]/u.test(title)) add(4, 'title carries symbols or emoji');
    const words = title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
    const tally = new Map<string, number>();
    for (const word of words) tally.set(word, (tally.get(word) ?? 0) + 1);
    if ([...tally.values()].some((n) => n >= 3)) add(-5, 'title repeats a keyword');
    if (length >= 15 && length <= 70 && !/[|·»]/.test(title)) add(3, 'title reads like a person wrote it');
  }

  // --- metadata ----------------------------------------------------------
  if (hasMeta(html, 'name', /description/)) add(-5, 'has a meta description');
  else add(6, 'no meta description');
  if (hasMeta(html, 'name', /keywords/)) add(-2, 'has meta keywords');
  if (hasMeta(html, 'name', /viewport/)) add(-2, 'has a viewport tag');
  if (hasMeta(html, 'name', /robots/) && /noindex/i.test(html.slice(0, 4000))) add(3, 'asks robots not to index it');
  const metaCount = count(html, /<meta\b/gi);
  if (metaCount <= 1) add(5, `almost no <meta> tags (${metaCount})`);

  // --- OpenGraph / Twitter ----------------------------------------------
  const social =
    count(html, /<meta\b[^>]*property\s*=\s*["']og:/gi) +
    count(html, /<meta\b[^>]*name\s*=\s*["']twitter:/gi);
  if (social === 0) add(7, 'no OpenGraph or Twitter card');
  else add(-5, `has ${social} social-preview tag${social === 1 ? '' : 's'}`);

  // --- structured data ---------------------------------------------------
  const jsonLd = /<script\b[^>]*application\/ld\+json/i.test(html);
  const microdata = /\bitemtype\s*=\s*["']https?:\/\/schema\.org/i.test(html) || /\bitemscope\b/i.test(html);
  if (jsonLd) add(-7, 'has schema.org JSON-LD');
  if (microdata) add(-4, 'has schema.org microdata');
  if (!jsonLd && !microdata) add(5, 'no structured data at all');

  // --- trackers ----------------------------------------------------------
  const found = TRACKERS.filter((tracker) => tracker.test.test(html)).map((tracker) => tracker.name);
  if (found.length === 0) {
    add(8, 'no analytics or tracker scripts');
  } else {
    const penalty = Math.min(21, found.length * 7);
    add(-penalty, `runs ${found.length} tracker${found.length === 1 ? '' : 's'}: ${found.slice(0, 4).join(', ')}`);
  }

  // --- JavaScript --------------------------------------------------------
  const scripts = count(html, /<script\b/gi);
  if (scripts === 0) add(6, 'no JavaScript at all');
  else if (scripts <= 2) add(3, `only ${scripts} <script> tag${scripts === 1 ? '' : 's'}`);
  else if (scripts > 12) add(-7, `${scripts} <script> tags`);
  else if (scripts > 6) add(-3, `${scripts} <script> tags`);
  const inlineBytes = inlineScriptBytes(html);
  if (inlineBytes > 0 && inlineBytes < 2000) add(2, 'barely any inline JavaScript');
  else if (inlineBytes > 60_000) add(-4, 'a lot of inline JavaScript');
  if (FRAMEWORKS.test(html)) add(-6, 'built on a framework or CMS that ships SEO defaults');

  // --- HTML oddities -----------------------------------------------------
  if (/<!\s*doctype\s+html/i.test(html)) {
    // The modern one — nothing to say.
  } else if (/<!\s*doctype/i.test(html)) {
    add(3, 'an old DOCTYPE');
  } else {
    add(5, 'no DOCTYPE');
  }
  const oldFound = OLD_TAGS.filter((tag) => tag.test.test(html)).map((tag) => tag.name);
  if (oldFound.length > 0) add(Math.min(9, oldFound.length * 3), `old tags: ${oldFound.join(' ')}`);
  if (count(html, /<table\b/gi) >= 3) add(3, 'tables used as layout');
  if (count(html, /style\s*=\s*["']/gi) > 20) add(2, 'hand-written inline styles');
  const generator = /<meta\b[^>]*name\s*=\s*["']generator["'][^>]*content\s*=\s*["']([^"']+)/i.exec(html);
  if (generator) add(-4, `generator: ${generator[1].slice(0, 40)}`);
  if (!/<meta\b[^>]*charset/i.test(html) && !/encoding\s*=/i.test(html.slice(0, 200))) add(1, 'no charset declared');

  const total = signals.reduce((sum, signal) => sum + signal.points, 0);
  const score = Math.max(0, Math.min(100, BASELINE + total));

  const verdict: NoseoVerdict =
    score >= 65 ? 'handmade' : score >= 45 ? 'plain' : score >= 28 ? 'seo' : 'commercial';

  // Brightest tells first, then the courtship facts as a tail.
  signals.sort((a, b) => b.points - a.points);

  return { score, verdict, signals, title };
}

/* --------------------------------------------------------------------- fetch */

interface Fetched {
  url: string;
  html: string;
}

/**
 * The signatures of a page that is not the page — a bot wall, a challenge, a
 * consent interstitial. Scoring one of these would be worse than skipping it:
 * a bare challenge body looks exactly like a hand-made page to anything that
 * only counts what a normal page *lacks*, and it would report a CDN's robot
 * check as a find.
 */
const BLOCKED =
  /captcha|cf-challenge|cf-chl|cf-browser-verification|challenge-platform|turnstile|just a moment|attention required|access denied|are you a robot|pardon our interruption|incapsula|unusual traffic|checking your browser|enable javascript and cookies|request unsuccessful|bot detection|awswaf|gokuprops|awswafcookiedomainlist|ddos-guard|sucuri|mod_security/i;

async function getHtml(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,*/*;q=0.6' },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return null;
    }
    const type = res.headers.get('content-type') ?? '';
    if (type && !/html|xml|text/i.test(type)) return null;
    const body = await res.text();
    // Too small to be a page, or not marked up as one at all.
    if (body.length < 350) return null;
    if (!/<html|<!doctype|<head|<body|<meta|<title|<p\b|<div\b/i.test(body)) return null;
    // A challenge or consent wall, not the page itself.
    if (BLOCKED.test(body.slice(0, 4000))) return null;
    return body.slice(0, MAX_HTML);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Internal, page-like links on a page — the seed's own neighbourhood. */
function internalLinks(html: string, base: URL): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /<(?:a|area)\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const raw = match[1].trim();
    if (raw.startsWith('#')) continue;
    let url: URL;
    try {
      url = new URL(raw, base);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    if (url.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    url.hash = '';
    const tail = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
    if (ASSET_EXT.test(tail)) continue;
    if (/^\/(feed|rss|comments|wp-|cdn-cgi)\b/i.test(url.pathname)) continue;
    const key = url.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/* ------------------------------------------------------------------- the audit */

export async function auditSeoWeakness(options: { url?: string; deadlineMs?: number } = {}): Promise<
  NoseoOutcome & { error?: string }
> {
  const started = Date.now();
  const deadline = started + (options.deadlineMs ?? DEADLINE_MS);

  let seed = (options.url ?? '').trim();
  if (!seed) return empty('', started, 'give it an address to audit');
  if (!/^https?:\/\//i.test(seed)) seed = `https://${seed}`;

  let base: URL;
  try {
    base = new URL(seed);
  } catch {
    return empty(seed, started, `“${options.url ?? ''}” is not a web address`);
  }

  const seedHtml = await getHtml(base.toString());
  if (seedHtml === null) {
    return empty(base.toString(), started, `could not read ${base.hostname} — it may block crawlers`);
  }

  // The seed plus one step into its own links: enough to compare a site's pages
  // without turning the audit into a crawl.
  const links: string[] = [];
  const seen = new Set<string>([base.toString()]);
  for (const link of internalLinks(seedHtml, base)) {
    if (links.length >= MAX_LINKS) break;
    if (seen.has(link)) continue;
    seen.add(link);
    links.push(link);
  }

  const fetched: Fetched[] = [{ url: base.toString(), html: seedHtml }];
  for (let i = 0; i < links.length && Date.now() < deadline; i += CONCURRENCY) {
    const wave = links.slice(i, i + CONCURRENCY);
    const answers = await Promise.all(wave.map((url) => getHtml(url)));
    for (let j = 0; j < wave.length; j += 1) {
      const html = answers[j];
      if (html !== null) fetched.push({ url: wave[j], html });
    }
  }

  const pages: NoseoPage[] = fetched.map((page) => {
    const { score, verdict, signals, title } = audit(page.html, page.url);
    let host = page.url;
    try {
      host = new URL(page.url).hostname.replace(/^www\./, '');
    } catch {
      /* keep the raw url */
    }
    return { url: page.url, host, title, score, verdict, signals };
  });

  // Weakest SEO first — the hand-made pages lead.
  pages.sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));

  return {
    seed: base.toString(),
    pages,
    scanned: fetched.length,
    ms: Date.now() - started,
    note:
      pages.length === 0
        ? 'nothing could be read — the address may block crawlers'
        : pages.length === 1
          ? 'the seed links nowhere inside itself, so one page is all there is to rank'
          : undefined,
  };
}

function empty(seed: string, started: number, error: string): NoseoOutcome & { error: string } {
  return { seed, pages: [], scanned: 0, ms: Date.now() - started, error };
}
