/**
 * webring — the Webring Neighbor Jumper source.
 *
 * A webring is a loop of personal sites: each member links to the next, and the
 * ring's own front page usually lists every member. Unlike Common Crawl or a
 * search engine, a ring is *curated by hand*, which is exactly what makes it
 * good at surfacing the things a crawler buries — diaries, hobby pages, one-off
 * shrines to a single subject.
 *
 * There is no webring API, so the rings themselves are the data source. Each
 * one is a page we fetch and read links out of. Two kinds of page qualify:
 *
 *   real rings     the front page lists members (XXIIVV, Hotline, IndieWeb,
 *                  Geekring, Fediring, Muhokama, Bucketfish, The Forest)
 *   directories    curated catalogues of lightweight sites (Gossip's Web, the
 *                  1MB and 512KB clubs) and Neocities' own browse pages, which
 *                  are the closest thing the indie web has to a town square
 *
 * Every one of them is just HTML, so one extractor handles all of them: pull
 * the absolute links out, drop the ring's own host, drop the shared plumbing
 * (GitHub, Wikipedia, form endpoints, CDNs, feed files), normalise, dedupe.
 *
 * The draw is the loop the source is named for: pick a ring, pick a member,
 * repeat. Ring selection is weighted by the square root of its member count, so
 * a 900-member ring turns up more often than a 4-member one without the tiny
 * rings becoming unlucky draws you never see. Every ring is cached for an hour,
 * each fetch fails soft, and a static fallback keeps the source alive if the
 * whole open web is having a bad day. Nothing here needs a key.
 */

/** How long a fetched ring is trusted (ms). */
const LIST_TTL_MS = 60 * 60 * 1000;
/** Per-request timeout (ms). */
const REQUEST_TIMEOUT_MS = 11_000;
/** A ring with fewer real members than this is not worth including. */
const MIN_MEMBERS = 2;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** One ring, and where its member list lives. */
interface Ring {
  /** Stable key, also the stem of its env override. */
  id: string;
  /** Shown nowhere yet, but useful in logs and for the tally. */
  label: string;
  /** The page whose links are the members. */
  home: string;
}

/**
 * The rings. Ordered roughly by how much of the open web they cover, though the
 * ordering does not affect the draw — the weights do.
 */
const RINGS: readonly Ring[] = [
  { id: 'xxiivv', label: 'XXIIVV Webring', home: 'https://webring.xxiivv.com/' },
  { id: 'hotline', label: 'Hotline Webring', home: 'https://hotlinewebring.club/' },
  { id: 'indieweb', label: 'IndieWeb Webring', home: 'https://xn--sr8hvo.ws/' },
  { id: 'geekring', label: 'Geekring', home: 'https://geekring.net/' },
  { id: 'fediring', label: 'Fediring', home: 'https://fediring.net/' },
  { id: 'muhokama', label: 'Muhokama Ring', home: 'https://ring.muhokama.fun/' },
  { id: 'bucketfish', label: 'Bucketfish Webring', home: 'https://webring.bucketfish.me/' },
  { id: 'theforest', label: 'The Forest', home: 'https://theforest.link/' },
  { id: 'gossips', label: "Gossip's Web", home: 'https://gossipsweb.net/' },
  { id: 'onemb', label: '1MB Club', home: 'https://1mb.club/' },
  { id: 'halfmb', label: '512KB Club', home: 'https://512kb.club/' },
  // Neocities is not a ring but a host: its browse pages are a rotating shelf of
  // exactly the sites this source exists to find, so it is treated as one.
  { id: 'neocities', label: 'Neocities Browse', home: 'https://neocities.org/browse' },
];

/** A ring whose member list we actually have. */
interface LoadedRing {
  id: string;
  label: string;
  members: string[];
}

/**
 * The list to fall back on when every ring is unreachable. All of these were
 * members of the rings above, so the source still lands on the right kind of
 * page even with the network against us.
 */
export const FALLBACK_MEMBERS: readonly string[] = [
  'https://gabebw.com',
  'https://obsoletenerd.com',
  'https://harmless.monster',
  'https://system64.computer',
  'https://thebedroom.online',
  'https://meowf.fr',
  'https://mirabellier.com',
  'https://electro.pizza',
  'https://avanier.dev',
  'https://heracl.es',
  'https://ellugar.co',
  'https://kokorobot.ca',
  'https://wake.st',
  'https://ritualdust.com',
  'https://eli.li',
  'https://gosha.net',
  'https://opguides.info',
  'https://stagmare.neocities.org/pages/home',
  'https://doriantagonist.neocities.org/pages/home',
  'https://celcat.neocities.org/home',
];

/**
 * Hosts that appear all over these pages without being members: the plumbing
 * every site shares. Matching any of these as a suffix keeps the members list
 * from filling with GitHub profiles and form endpoints the ring itself links
 * to.
 */
const NOISE_HOSTS: readonly string[] = [
  'github.com',
  'github.io',
  'gitlab.com',
  'codeberg.org',
  'sr.ht',
  'wikipedia.org',
  'wikimedia.org',
  'twitter.com',
  'x.com',
  'youtube.com',
  'youtu.be',
  'discord.gg',
  'discord.com',
  'facebook.com',
  'instagram.com',
  'reddit.com',
  'patreon.com',
  'ko-fi.com',
  'paypal.com',
  'w3.org',
  'schema.org',
  'google.com',
  'gstatic.com',
  'indieweb.org',
  'microformats.org',
  'netlify.com',
  'netlify.app',
  'cloudflare.com',
  'goatcounter.com',
  'gc.zgo.at',
  'sg-form.com',
  'are.na',
  'creativecommons.org',
  'mozilla.org',
  'apple.com',
  'archive.org',
];

/** The list, refreshed hourly. */
let cache: { rings: LoadedRing[]; at: number } | null = null;
/** In-flight refresh, so a burst of sweeps shares one set of fetches. */
let pending: Promise<LoadedRing[]> | null = null;

/** Is this host shared plumbing rather than a member? */
function isNoise(host: string): boolean {
  return NOISE_HOSTS.some((noise) => host === noise || host.endsWith(`.${noise}`));
}

/** GET a URL as text, or null on any failure. */
async function fetchText(url: string): Promise<string | null> {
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

/** A link that is really a feed, a stylesheet, or an image, not a site. */
function isAsset(pathname: string): boolean {
  if (/\.(xml|rss|atom|css|js|json|png|jpe?g|gif|svg|ico|webp|woff2?)$/i.test(pathname)) return true;
  return /\/(feed|rss|atom)(\/|$)/i.test(pathname);
}

/**
 * Every member link on a ring page.
 *
 * One extractor covers all twelve rings because they all answer the same way:
 * a list of absolute hrefs. What separates members from furniture is filtered
 * here rather than in a per-ring parser, so a ring that redesigns its page
 * keeps working as long as it keeps its links.
 */
function extractMembers(html: string, selfHost: string): string[] {
  const self = selfHost.replace(/^www\./, '');
  const members: string[] = [];
  const seen = new Set<string>();

  for (const match of html.matchAll(/href\s*=\s*["']?(https?:\/\/[^"'\s>]+)/gi)) {
    let url: URL;
    try {
      url = new URL(match[1]);
    } catch {
      continue;
    }
    const host = url.hostname.replace(/^www\./, '');
    // The ring's own host holds its nav (previous/next/about) — never a member.
    if (host === self) continue;
    if (isNoise(host)) continue;
    if (isAsset(url.pathname)) continue;

    // Drop the query and the fragment, and normalise the trailing slash, so the
    // same site listed two ways in one ring is one member.
    const normalized = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    members.push(normalized);
  }

  return members;
}

/**
 * Which Neocities shelf to read. The plain browse is the most varied; the
 * personal tag is the one most likely to hold a diary, so it gets a real share
 * of draws rather than being an afterthought.
 */
function neocitiesUrl(random: () => number): string {
  const page = 1 + Math.floor(random() * 12);
  const personal = random() < 0.3;
  return `https://neocities.org/browse?${personal ? 'tag=personal&' : ''}page=${page}`;
}

/** Where a ring's list lives this time, honouring its env override. */
function ringUrl(ring: Ring, random: () => number): string {
  const override = process.env[`WEBRING_${ring.id.toUpperCase()}_URL`];
  if (override) return override;
  if (ring.id === 'neocities') return neocitiesUrl(random);
  return ring.home;
}

/** Fetch and parse one ring, or null if it yields nothing usable. */
async function loadRing(ring: Ring, random: () => number): Promise<LoadedRing | null> {
  const url = ringUrl(ring, random);
  const html = await fetchText(url);
  if (!html) return null;

  let selfHost: string;
  try {
    selfHost = new URL(url).hostname;
  } catch {
    return null;
  }

  const members = extractMembers(html, selfHost);
  if (members.length < MIN_MEMBERS) return null;
  return { id: ring.id, label: ring.label, members };
}

/** Freshen every ring, once, however many callers ask at the same time. */
async function refresh(random: () => number): Promise<LoadedRing[]> {
  // allSettled rather than all: one ring being down must not take the rest with
  // it — that is the whole point of having twelve of them.
  const settled = await Promise.allSettled(RINGS.map((ring) => loadRing(ring, random)));

  const rings: LoadedRing[] = [];
  for (const result of settled) {
    if (result.status === 'fulfilled' && result.value) rings.push(result.value);
  }
  return rings;
}

/** The rings, from cache or freshly fetched. */
async function rings(random: () => number): Promise<LoadedRing[]> {
  if (cache && Date.now() - cache.at < LIST_TTL_MS) return cache.rings;
  if (pending) return pending;

  pending = refresh(random)
    .then((fresh) => {
      // Only cache a real answer: caching a total failure would retire the
      // source for an hour because of one bad minute on someone else's server.
      if (fresh.length > 0) cache = { rings: fresh, at: Date.now() };
      return fresh;
    })
    .finally(() => {
      pending = null;
    });

  return pending;
}

/** The rings to draw from, or a single synthetic one over the fallback list. */
async function drawableRings(random: () => number): Promise<LoadedRing[]> {
  const loaded = await rings(random);
  if (loaded.length > 0) return loaded;
  return [{ id: 'fallback', label: 'Fallback', members: [...FALLBACK_MEMBERS] }];
}

/** Fisher–Yates, in place. */
function shuffle(items: string[], random: () => number): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/**
 * Pick one ring, by weight.
 *
 * Weights are `sqrt(memberCount)` rather than `memberCount`. A straight member
 * count would make the draw a random member of the union — fine in principle,
 * but the size differences here are enormous, and the square root keeps size as
 * a lean without letting a nine-hundred-member ring drown out a four-member one.
 */
function pickRing(rings: LoadedRing[], random: () => number): LoadedRing {
  const total = rings.reduce((sum, ring) => sum + Math.sqrt(ring.members.length), 0);
  let ticket = random() * total;
  for (const ring of rings) {
    ticket -= Math.sqrt(ring.members.length);
    if (ticket <= 0) return ring;
  }
  return rings[rings.length - 1];
}

/**
 * The loop the source is named for: one random ring, then its neighbors.
 *
 * A sweep is committed to a single ring rather than mixing rings within one
 * batch. That is the honest reading of the idea, and it is also what keeps the
 * result distributed: a batch of twelve members drawn ring-by-ring is a race,
 * and the batch is won by whichever ring has the fastest, most embeddable
 * hosts. Neocities would win that race almost every time — one shared, cached
 * domain against a thousand unrelated ones — and the source would quietly
 * become "Neocities, sometimes". One ring per sweep gives every ring the same
 * odds as the draw says it should have.
 *
 * A ring smaller than a batch is topped up from the other rings, so a four-
 * member ring still hands the engine a full pool instead of a fifth of one.
 *
 * Shuffled before returning: probes start in queue order, so without this a
 * short ring would always offer the same member first and land on it twice.
 */
export async function randomWebringUrls(
  options: { random?: () => number; count?: number } = {},
): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const rings = await drawableRings(random);
  if (rings.length === 0) return [];

  const urls: string[] = [];
  const taken = new Set<string>();

  const takeFrom = (ring: LoadedRing, limit: number): void => {
    // Draw without replacement, with an attempt cap so a nearly-drained ring
    // cannot spin on the tail.
    for (let attempt = 0; attempt < limit * 6 && urls.length < limit; attempt += 1) {
      const index = Math.floor(random() * ring.members.length) % ring.members.length;
      const member = ring.members[index];
      const key = member.toLowerCase();
      if (taken.has(key)) continue;
      taken.add(key);
      urls.push(member);
    }
  };

  const primary = pickRing(rings, random);
  takeFrom(primary, count);

  // Too small to fill the batch? Top up from every member no ring has given us
  // yet, so a four-member ring still hands the engine a full pool rather than a
  // fifth of one. Only tiny rings reach here, so this topping-up cannot become
  // the batch's character.
  if (urls.length < count) {
    const pool: string[] = [];
    for (const ring of rings) {
      for (const member of ring.members) {
        if (!taken.has(member.toLowerCase())) pool.push(member);
      }
    }
    for (let attempt = 0; attempt < count * 4 && urls.length < count && pool.length > 0; attempt += 1) {
      const index = Math.floor(random() * pool.length) % pool.length;
      const member = pool.splice(index, 1)[0];
      const key = member.toLowerCase();
      if (taken.has(key)) continue;
      taken.add(key);
      urls.push(member);
    }
  }

  shuffle(urls, random);
  return urls;
}
