/**
 * shorteners — the base URLs the URL-shortener source brute-forces.
 *
 * The idea is to invent a slug, ask a shortener what it points at, and follow
 * whatever comes back. That only works if the service distinguishes a real slug
 * from a made-up one, so this list is curated from measurement rather than
 * guessed. Every entry below was probed with random slugs and passed three
 * tests:
 *
 *   1. an unknown slug fails, rather than resolving to something
 *   2. a known slug answers 3xx with a `Location`
 *   3. those `Location`s are *different sites*, not one fallback page
 *
 * Test 3 is the one that matters most and the one that is easy to get wrong.
 * `buff.ly` answers 302 to every slug — all of them to `https://buffer.com/`.
 * `adf.ly` and `q.gs` do the same thing, six slugs out of six, to
 * `publisher.linkvertise.com`; `bc.vc` sends everything to `bcvcgo.xyz`; and
 * `4fun.tw` redirects every slug to itself. Including any of them would make
 * every candidate look live while sending everyone to the same page, so they are
 * deliberately absent.
 *
 * A shortener can also be honest and still be useless: `tinyurl.com` answered
 * 403 to *every* request while this list was being measured, including known-good
 * slugs — it rate-limits a burst like ours at the IP, so it would burn a third of
 * the sweep on blocks. It is left out for now, not because it is broken.
 *
 * Also absent, and why:
 *   t.ly, cutt.ly, tiny.cc, s.id, v.gd, u.to, lnkd.in, t.co   always 404 or 403
 *   clck.ru, x.gd, cl.ly, d.pr, qps.ru, mcaf.ee               serve 200 for anything
 *   rb.gy, shorturl.at (short slugs), rebrand.ly              answer 403 to a bot
 *   chg.pn, po.st, bit.do, soo.gd, ur.ly, u.bb                hosts are gone
 *
 * The slug lengths are the ones each service actually issues, and length is not
 * a detail: `urlz.fr` resolves 3-character slugs and almost nothing longer,
 * `bit.ly` resolves 4-character slugs five times as often as 5, `ow.ly` answers
 * 6-character slugs with its own error page rather than a destination, and
 * `tinyurl.com` resolved 5-character slugs far more often than 8.
 */

/** The alphabets shorteners issue slugs from. */
const CHARSETS = {
  /** Lowercase-and-digits, as TinyURL issues. */
  lower: 'abcdefghijklmnopqrstuvwxyz0123456789',
  /** Mixed case, as Bitly and friends issue. */
  alnum: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
} as const;

/** One shortener we are willing to brute-force. */
export interface Shortener {
  /** Short id, used in tally labels and debugging. */
  id: string;
  /** The bare host, for display and for spotting self-redirects. */
  host: string;
  /** The URL that a slug gets appended to. */
  base: string;
  /** The slug lengths this service issues, in the order we try them. */
  lengths: readonly number[];
  /** Which alphabet its slugs draw from. */
  charset: keyof typeof CHARSETS;
  /** Relative chance of being picked. Weighted by measured hit rate. */
  weight: number;
}

/**
 * The live list, weighted by how often a random slug actually resolves.
 * `ow.ly` carries the load — 19 of 20 random slugs led somewhere distinct — with
 * `is.gd` (7/8) behind it.
 */
export const SHORTENERS: readonly Shortener[] = [
  { id: 'owly', host: 'ow.ly', base: 'https://ow.ly/', lengths: [4, 5, 7], charset: 'alnum', weight: 5 },
  { id: 'isgd', host: 'is.gd', base: 'https://is.gd/', lengths: [4, 5], charset: 'alnum', weight: 4 },
  { id: 'urlz', host: 'urlz.fr', base: 'https://urlz.fr/', lengths: [3, 4], charset: 'alnum', weight: 3 },
  { id: 'bitly', host: 'bit.ly', base: 'https://bit.ly/', lengths: [4, 5], charset: 'alnum', weight: 3 },
  { id: 'surlli', host: 'surl.li', base: 'https://surl.li/', lengths: [4, 5], charset: 'alnum', weight: 2 },
];

/** Every host we short-circuit on, so a redirect back to one is never followed. */
export const SHORTENER_HOSTS: ReadonlySet<string> = new Set(
  SHORTENERS.map((shortener) => shortener.host),
);

/**
 * Destinations that mean "no such slug", even though the shortener answered 3xx.
 *
 * This is the sentinel trap. `ow.ly` does not 404 an unknown slug: it redirects
 * it to `hootsuite.com/error/lost-owly`. A naive check calls that a hit, and the
 * user then lands on a dead-link notice that passed every other gate, because it
 * is a real 200 on a real site. Anything recognised here counts as a miss.
 */
const SENTINELS: readonly { host: string; pathPrefix: string }[] = [
  { host: 'hootsuite.com', pathPrefix: '/error/lost-owly' },
];

/** Names that a shortener's "not found" redirect lands on. */
const SENTINEL_HOSTS: ReadonlySet<string> = new Set(SENTINELS.map((s) => s.host));

/** Is this destination a shortener's polite way of saying the slug is dead? */
export function isSentinelDestination(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    if (!SENTINEL_HOSTS.has(host)) return false;
    return SENTINELS.some((s) => s.host === host && parsed.pathname.startsWith(s.pathPrefix));
  } catch {
    return false;
  }
}

const TOTAL_WEIGHT = SHORTENERS.reduce((sum, shortener) => sum + shortener.weight, 0);

/** Pick a shortener, favouring the ones that actually resolve. */
function pickShortener(random: () => number): Shortener {
  let ticket = random() * TOTAL_WEIGHT;
  for (const shortener of SHORTENERS) {
    ticket -= shortener.weight;
    if (ticket <= 0) return shortener;
  }
  return SHORTENERS[0];
}

/** A random slug in the service's own format. */
export function randomSlug(shortener: Shortener, random: () => number = Math.random): string {
  const pool = CHARSETS[shortener.charset];
  const length = shortener.lengths[Math.floor(random() * shortener.lengths.length) % shortener.lengths.length];
  let slug = '';
  for (let i = 0; i < length; i += 1) {
    slug += pool[Math.floor(random() * pool.length) % pool.length];
  }
  return slug;
}

/** A complete short URL that nobody has ever created, most likely. */
export function randomShortUrl(
  random: () => number = Math.random,
): { shortener: Shortener; url: string } {
  const shortener = pickShortener(random);
  return { shortener, url: shortener.base + randomSlug(shortener, random) };
}
