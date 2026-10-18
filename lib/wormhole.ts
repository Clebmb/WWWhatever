/**
 * wormhole — random tunnels that go somewhere.
 *
 * Every other source picks a page; this one picks a *journey*. It begins at a
 * random Wikipedia article, steps out through the personal homepage that
 * article cites, drops into a webring, lands next door on Neocities, and ends
 * in an archived Geocities page — five stations that belong to the same
 * lineage, the way one curious click leads to another rather than to a slot
 * machine's next pull.
 *
 * The chain is built one hop at a time, and each hop is dug *out of the page
 * before it* wherever the page allows it: the homepage comes from the article's
 * own external links, the ring from a ring link the homepage still carries, the
 * Neocities neighbour from a Neocities link it points at. When a page offers
 * nothing to follow, the tunnel falls back to the curated versions of that
 * station — a genuinely dead webring from the resurrection directory, a
 * Neocities shelf page, an era Geocities capture from the archive — so the
 * journey always completes instead of stopping at a dead end.
 *
 * Server-only: it reads the live web.
 */

import { replayUrl, replayUrlNearest } from './archive';
import { randomResurrection, type ResurrectionDraw } from './resurrection';
import type { WormholeOutcome, WormholeStop } from './hunt';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
const REQUEST_TIMEOUT_MS = 11_000;
/** Liveness probes are speculative, so they get a much shorter leash. */
const PROBE_TIMEOUT_MS = 6_000;
/** The whole dig may run this long before it gives up on the deeper stations. */
const DEADLINE_MS = 32_000;

/** The Wikipedia endpoint that hands back a random article summary. */
const WIKI_RANDOM = process.env.WIKIPEDIA_RANDOM_URL ?? 'https://en.wikipedia.org/api/rest_v1/page/random/summary';
/** Where Neocities lists its sites. */
const NEOCITIES_BROWSE = process.env.NEOCITIES_BROWSE_URL ?? 'https://neocities.org/browse';

/** The rings this project already knows by name, for spotting a ring in the wild. */
const KNOWN_RING_HOSTS: readonly string[] = [
  'webring.xxiivv.com',
  'hotlinewebring.club',
  'xn--sr8hvo.ws',
  'geekring.net',
  'fediring.net',
  'ring.muhokama.fun',
  'webring.bucketfish.me',
  'theforest.link',
  'webring.org',
  'ringsurf.com',
  'alt-webring.com',
];

/** Hosts that turn up in every citation list without being a personal homepage. */
const NOISE_HOSTS: readonly string[] = [
  'wikipedia.org',
  'wikimedia.org',
  'wikidata.org',
  'archive.org',
  'web.archive.org',
  'doi.org',
  'dx.doi.org',
  'jstor.org',
  'books.google.com',
  'google.com',
  'google.co.uk',
  'twitter.com',
  'x.com',
  'facebook.com',
  'instagram.com',
  'youtube.com',
  'youtu.be',
  'linkedin.com',
  'reddit.com',
  'pinterest.com',
  'amazon.com',
  'apple.com',
  'microsoft.com',
  'paypal.com',
  'patreon.com',
  'creativecommons.org',
  'ncbi.nlm.nih.gov',
  'pubmed.ncbi.nlm.nih.gov',
  'sciencedirect.com',
  'springer.com',
  'springerlink.com',
  'nature.com',
  'wiley.com',
  'tandfonline.com',
  'sagepub.com',
  'cambridge.org',
  'oup.com',
  'academia.edu',
  'researchgate.net',
  'semanticscholar.org',
  'arxiv.org',
  'bbc.co.uk',
  'bbc.com',
  'nytimes.com',
  'theguardian.com',
  'cnn.com',
  'reuters.com',
  'bloomberg.com',
  'wsj.com',
  'washingtonpost.com',
  'imdb.com',
  'spotify.com',
  'bit.ly',
  't.co',
  'goo.gl',
];

/* --------------------------------------------------------------- url helpers */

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

function isNoise(host: string): boolean {
  return NOISE_HOSTS.some((noise) => host === noise || host.endsWith(`.${noise}`));
}

function isAsset(pathname: string): boolean {
  return /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|json|xml|rss|atom|pdf|zip|gz|mp3|mp4|webm|woff2?|ttf)$/i.test(
    pathname,
  );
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

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  const text = await getText(url, 'application/json');
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function alive(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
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

/* -------------------------------------------------------------------- parsing */

function decodeText(raw: string): string {
  return raw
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
}

function pageTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = match ? decodeText(match[1]) : '';
  return title.length > 0 ? title : null;
}

/** Every absolute http(s) link on a page, deduped. */
function linksOn(html: string, base: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /<(?:a|area|link)\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    try {
      const url = new URL(match[1], base);
      url.hash = '';
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      const key = url.toString().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(url.toString());
    } catch {
      /* a malformed href is not a link */
    }
  }
  return out;
}

/* ------------------------------------------------------------------- stations */

/** A random Wikipedia article, as a starting point. */
async function randomArticle(random: () => number): Promise<{ title: string; url: string; extract: string } | null> {
  // Two tries: the REST endpoint occasionally hands back a summary with no page.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const json = await getJson(`${WIKI_RANDOM}?_=${Math.floor(random() * 1e9)}`);
    if (!json) continue;
    const title = typeof json.title === 'string' ? json.title : '';
    const content = json.content_urls as { desktop?: { page?: string } } | undefined;
    const url = content?.desktop?.page ?? '';
    if (!title || !url) continue;
    const extract = typeof json.extract === 'string' ? json.extract : '';
    return { title, url, extract };
  }
  return null;
}

/** The citation links on an article: what it points out at. */
function candidateHomepages(html: string, articleHost: string): string[] {
  const out: string[] = [];
  for (const href of linksOn(html, 'https://en.wikipedia.org/')) {
    const host = hostOf(href);
    if (!host) continue;
    if (host === articleHost || host.endsWith('.wikipedia.org')) continue;
    if (isNoise(host)) continue;
    try {
      if (isAsset(new URL(href).pathname)) continue;
    } catch {
      continue;
    }
    out.push(href);
  }
  return out;
}

/** A ring the page still carries, if it names one this project knows. */
function ringOn(html: string, base: string): string | null {
  for (const href of linksOn(html, base)) {
    const host = hostOf(href);
    if (!host) continue;
    if (KNOWN_RING_HOSTS.some((known) => host === known || host.endsWith(`.${known}`))) return href;
    if (/webring|web-ring|\bringsurf\b/i.test(host) || /webring|web-ring/i.test(href)) return href;
  }
  return null;
}

/** A Neocities neighbour the page points at. */
function neocitiesOn(html: string, base: string): string | null {
  for (const href of linksOn(html, base)) {
    const host = hostOf(href);
    if (host && host !== 'neocities.org' && host.endsWith('.neocities.org')) return href;
  }
  return null;
}

/**
 * The era hosts that *were* the web's free neighbourhoods.
 *
 * The far end of the tunnel is meant to be an ancestor, so a link on the page
 * to any of these is a better ending than a fresh random capture — it is the
 * tunnel pointing at its own history.
 */
const ERA_HOSTS: readonly string[] = [
  'geocities.com',
  'angelfire.com',
  'tripod.com',
  'members.aol.com',
  'hometown.aol.com',
  'fortunecity.com',
  'xoom.com',
  '50megs.com',
  'homestead.com',
  'expage.com',
  'freewebs.com',
  'brinkster.com',
  'nbci.com',
  'crosswinds.net',
  'virtualave.net',
  'spaceports.com',
];

/**
 * Two Geocities pages with captures confirmed at the stamps below.
 *
 * The resurrection directory is overwhelmingly era-host members, but a ring of
 * blogspot-era quilting sites has none — so when a draw finds no Geocities at
 * all, the tunnel still ends where it promised to. Verified through the Wayback
 * Machine, so the replay is known to load.
 */
const ERA_FALLBACK: readonly { url: string; timestamp: string }[] = [
  { url: 'http://geocities.com/moonwindstarsky', timestamp: '20060502105641' },
  { url: 'http://www.geocities.com/iamananka/index2.html', timestamp: '20060502105743' },
];

/** An archived-era page the current page still links to, if any. */
function eraOn(html: string, base: string): { url: string; host: string } | null {
  for (const href of linksOn(html, base)) {
    const host = hostOf(href);
    if (!host) continue;
    const era = ERA_HOSTS.find((candidate) => host === candidate || host.endsWith(`.${candidate}`));
    if (era) return { url: href, host: era };
  }
  return null;
}

/**
 * Bound a stage by the deadline.
 *
 * The resurrection directory is a two-megabyte page and the CDX endpoint is
 * metered; either can stall. Racing them against the clock keeps one slow stage
 * from eating the whole dig's budget — the answer is dropped, and the next
 * station carries on.
 */
function within<T>(promise: Promise<T>, deadline: number, fallback: T): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.resolve(fallback);
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), remaining)),
  ]);
}

/** A site from Neocities' own browse shelf, when the page offers none. */
async function neocitiesNeighbour(random: () => number): Promise<{ url: string; title: string | null } | null> {
  const page = 1 + Math.floor(random() * 12);
  const personal = random() < 0.4;
  const browse = `${NEOCITIES_BROWSE}?${personal ? 'tag=personal&' : ''}page=${page}`;
  const html = await getText(browse);
  if (!html) return null;
  const members = linksOn(html, browse).filter((href) => {
    const host = hostOf(href);
    return host !== null && host !== 'neocities.org' && host.endsWith('.neocities.org');
  });
  if (members.length === 0) return null;
  const pick = members[Math.floor(random() * members.length) % members.length];
  return { url: pick, title: null };
}

/* ------------------------------------------------------------------- the dig */

/**
 * Dig one tunnel.
 *
 * Stations are laid down in order, each one leaning on the last where it can
 * and falling back to a curated draw where it cannot. A station that cannot be
 * built at all is simply skipped, so a partial tunnel is still a tunnel.
 */
export async function digWormhole(options: { random?: () => number; deadlineMs?: number } = {}): Promise<
  WormholeOutcome & { error?: string }
> {
  const { random = Math.random, deadlineMs = DEADLINE_MS } = options;
  const started = Date.now();
  const deadline = started + deadlineMs;
  const outOfTime = (): boolean => Date.now() >= deadline;

  const stops: WormholeStop[] = [];

  // 1. The mouth of the tunnel: a random article.
  const article = await randomArticle(random);
  if (!article) {
    return { topic: '', stops: [], ms: Date.now() - started, error: 'could not reach Wikipedia to open a tunnel' };
  }
  stops.push({
    kind: 'wikipedia',
    title: article.title,
    url: article.url,
    embedUrl: article.url,
    note: article.extract ? article.extract.slice(0, 160) : 'the tunnel opens on a random article',
  });

  // 2. Out through a homepage the article cites, and keep its markup for the
  //    later stations to read.
  let homepageHtml: string | null = null;
  let homepageUrl = '';
  if (!outOfTime()) {
    const articleHtml = await getText(article.url);
    if (articleHtml) {
      const articleHost = hostOf(article.url) ?? 'en.wikipedia.org';
      const candidates = candidateHomepages(articleHtml, articleHost).slice(0, 4);
      // Prefer a citation that still answers — a dead link is a poor station.
      // One parallel batch: four probes cost the same as the slowest of them.
      let alivePick: string | null = null;
      if (candidates.length > 0) {
        const checks = await Promise.all(candidates.map((href) => alive(href)));
        alivePick = candidates.find((_, index) => checks[index]) ?? null;
      }
      const chosen = alivePick ?? candidates[0] ?? null;
      if (chosen) {
        homepageUrl = chosen;
        homepageHtml = alivePick ? await getText(chosen) : null;
        stops.push({
          kind: 'homepage',
          title: homepageHtml ? pageTitle(homepageHtml) ?? originOf(chosen) ?? chosen : originOf(chosen) ?? chosen,
          url: chosen,
          embedUrl: chosen,
          note: alivePick ? `cited by “${article.title}”` : `cited by “${article.title}” — though it no longer answers`,
        });
      }
    }
  }

  // 3. A webring: the one the homepage still carries, or a genuinely dead one.
  //    The resurrection draw is kept whole — its members are themselves era
  //    pages, which is where the tunnel's far end comes from.
  let resurrectionDraws: ResurrectionDraw[] = [];
  let ringMemberUrl = '';
  if (!outOfTime()) {
    const carried = homepageHtml ? ringOn(homepageHtml, homepageUrl) : null;
    if (carried) {
      stops.push({
        kind: 'webring',
        title: hostOf(carried) ?? carried,
        url: carried,
        embedUrl: carried,
        note: 'a ring the homepage still carries',
      });
    } else {
      resurrectionDraws = await within(randomResurrection({ random, count: 6 }), deadline, []);
      const draw = resurrectionDraws[0];
      if (draw) {
        const member = draw.member;
        ringMemberUrl = member.url;
        stops.push({
          kind: 'webring',
          title: draw.ring.name,
          url: member.url,
          embedUrl: member.embedUrl,
          note: `a ring that died — “${draw.ring.name}”, still archived`,
        });
      }
    }
  }

  // 4. Next door on Neocities.
  if (!outOfTime()) {
    const linked = homepageHtml ? neocitiesOn(homepageHtml, homepageUrl) : null;
    if (linked) {
      stops.push({
        kind: 'neocities',
        title: hostOf(linked) ?? linked,
        url: linked,
        embedUrl: linked,
        note: 'a Neocities neighbour it points at',
      });
    } else {
      const neighbour = await neocitiesNeighbour(random);
      if (neighbour) {
        stops.push({
          kind: 'neocities',
          title: neighbour.title ?? hostOf(neighbour.url) ?? neighbour.url,
          url: neighbour.url,
          embedUrl: neighbour.url,
          note: 'next door on the Neocities shelf',
        });
      }
    }
  }

  // 5. The far end: an archived Geocities page, the ancestor of it all.
  //    Two ways in: a link the page itself still keeps to an era host (no
  //    lookup at all, and the tunnel is literally pointing at its own history),
  //    or an era member of a dead ring — a real capture stamp, already in hand
  //    from a directory this project caches, so no metered CDX query is spent.
  if (!outOfTime()) {
    const era = homepageHtml ? eraOn(homepageHtml, homepageUrl) : null;
    let stop: WormholeStop | null = null;

    if (era) {
      const year = 1996 + Math.floor(random() * 10);
      stop = {
        kind: 'archive',
        title: era.host,
        url: era.url,
        embedUrl: replayUrlNearest(era.url, year),
        note: `a ${era.host.replace(/\.com$/, '')} page the old web still points at, replayed from ${year}`,
      };
    }

    if (!stop) {
      const isEra = (url: string): string | null => {
        const host = hostOf(url);
        if (!host) return null;
        return ERA_HOSTS.find((candidate) => host === candidate || host.endsWith(`.${candidate}`)) ?? null;
      };
      const eraIn = (draws: ResurrectionDraw[]): ResurrectionDraw | null =>
        draws.find((d) => d.member.url !== ringMemberUrl && isEra(d.member.url) === 'geocities.com') ??
        draws.find((d) => d.member.url !== ringMemberUrl && isEra(d.member.url) !== null) ??
        null;

      // Each resurrection draw commits to one ring, and some rings are all
      // blogspot; a few draws will land on one that remembers Geocities. The
      // directory is cached, so an extra draw costs no network.
      let eraMember = eraIn(resurrectionDraws);
      for (let attempt = 0; attempt < 2 && !eraMember && !outOfTime(); attempt += 1) {
        eraMember = eraIn(await within(randomResurrection({ random, count: 12 }), deadline, []));
      }

      if (eraMember) {
        const eraHost = isEra(eraMember.member.url) ?? eraMember.member.url;
        stop = {
          kind: 'archive',
          title: eraHost,
          url: eraMember.member.url,
          embedUrl: eraMember.member.embedUrl,
          note: `a ${eraHost.replace(/\.com$/, '')} page a dead ring still holds, frozen ${eraMember.member.timestamp.slice(0, 4)}`,
        };
      } else {
        const pick = ERA_FALLBACK[Math.floor(random() * ERA_FALLBACK.length) % ERA_FALLBACK.length];
        stop = {
          kind: 'archive',
          title: 'geocities.com',
          url: pick.url,
          embedUrl: replayUrl(pick.url, pick.timestamp),
          note: `an archived Geocities page, frozen ${pick.timestamp.slice(0, 4)}`,
        };
      }
    }

    if (stop) stops.push(stop);
  }

  return {
    topic: article.title,
    stops,
    ms: Date.now() - started,
    note: stops.length < 4 ? 'the tunnel came out short — some stations would not answer' : undefined,
  };
}
