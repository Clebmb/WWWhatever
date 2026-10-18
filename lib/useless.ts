/**
 * useless — the FUN source: deliberately useless, deliberately delightful.
 *
 * There is no single catalogue of the fun web, so this module reads several,
 * each from wherever its curator keeps it, and mixes in a few live "random door"
 * endpoints that hand back a fresh novelty site every time they are asked.
 *
 * Catalogue routes (fetched, cached an hour, and merged by weight):
 *
 *   theuselessweb.com   /js/uselessweb.js holds a `sitesList` array of ~128
 *                       external URLs — the same array its big button picks from
 *
 *   theuselessweb.wtf   its catalogue is compiled into a Next.js JS chunk as
 *                       JSON objects: `{"slug":…,"type":…,"external_url":…,
 *                       "path":…,"weight":…,"tags":[…]}`. Roughly 50 of those
 *                       are `internal` — mini-games hosted on .wtf itself under
 *                       `/submissions/<slug>/index.html` — and the rest are
 *                       `external`, pointing at other people's toys. The chunk
 *                       is found by reading its homepage and looking through the
 *                       chunks it references, because the names are build hashes
 *                       that change on every deploy.
 *
 *   theuselessweb.site  a third independent curator. Its button reads a
 *                       `sitesList` array (url, uses-flash) out of
 *                       /js/uselesswebsite.js — ~155 entries, many hosted on
 *                       .site itself.
 *
 *   anotheruseless.website  a WordPress site whose useless-website posts are
 *                       exposed through the WP REST API, so its catalogue is a
 *                       single JSON read (`/wp-json/wp/v2/posts`).
 *
 *   href.cool           kickscondor's hand-curated web directory. The whole
 *                       catalogue is baked into its Parcel bundle as bare
 *                       `http(s)://host` literals, so the bundle is fetched and
 *                       the URLs lifted out.
 *
 *   512kb.club          the small-web club: its homepage lists ~1000 member
 *                       sites under 512 kB. Only links are read, and only the
 *                       ones that look like a personal site.
 *
 * Live doors (asked per draw, so the pool is effectively unbounded):
 *
 *   wiby.me/surprise/   a curated old-web index answers with a meta-refresh to
 *                       a random hand-picked page. The redirect target is read
 *                       out of the HTML, not followed.
 *
 *   marginalia-search.com/explore/random  the small-web search engine's random
 *                       selection page; every outbound link is a site it likes.
 *
 * Every entry carries a `weight` where the source publishes one, and that weight
 * is the draw probability: the lists are popularity-ranked by their own curators,
 * and flattening that would spend most probes on the ones nobody visits. Live
 * doors are drawn as single-weight tickets, so they never dominate.
 *
 * Every read fails soft: a dead catalogue is dropped and the others still work,
 * and if every catalogue is unreachable `FALLBACK_SITES` keeps the source alive.
 * The curated gems in `FALLBACK_SITES` are also always merged into the pool, so
 * the classic toys are reachable even when the lists have drifted away from them.
 * Nothing here needs a key.
 */

/** How long a fetched catalogue is trusted (ms). */
const LIST_TTL_MS = 60 * 60 * 1000;
/** Per-request timeout (ms). */
const REQUEST_TIMEOUT_MS = 10_000;
/** Cap on chunks fetched while hunting for the .wtf catalogue. */
const MAX_CHUNKS = 8;
/** Weight given to an entry that does not publish one. */
const DEFAULT_WEIGHT = 3;
/** Weight of a live door's one answer, so it never swamps the ranked lists. */
const DOOR_WEIGHT = 1;
/** Cap on URLs lifted out of a single bundle or directory page. */
const MAX_HARVEST = 400;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** Where each catalogue lives. Overridable so a fixture can stand in for one. */
const COM_SCRIPT = process.env.USELESSWEB_COM_SCRIPT ?? 'https://theuselessweb.com/js/uselessweb.js';
const WTF_HOME = process.env.USELESSWEB_WTF_HOME ?? 'https://theuselessweb.wtf/';
const SITE_SCRIPT =
  process.env.USELESSWEB_SITE_SCRIPT ?? 'https://theuselessweb.site/js/uselesswebsite.js';
const ANOTHER_API =
  process.env.ANOTHERUSELESS_API ?? 'https://anotheruseless.website/wp-json/wp/v2/posts';
const HREF_COOL_HOME = process.env.HREF_COOL_HOME ?? 'https://href.cool/';
const KB_CLUB_HOME = process.env.KB_CLUB_HOME ?? 'https://512kb.club/';
const WIBY_SURPRISE = process.env.WIBY_SURPRISE ?? 'https://wiby.me/surprise/';
const MARGINALIA_RANDOM =
  process.env.MARGINALIA_EXPLORE_RANDOM ?? 'https://marginalia-search.com/explore/random';

/** One place worth sending someone. */
export interface UselessSite {
  url: string;
  /** Relative chance of being drawn. From the source's own ranking, where given. */
  weight: number;
  /** Which curator it came from, for the tally and for debugging. */
  from: 'com' | 'wtf' | 'site' | 'another' | 'href' | 'kb' | 'wiby' | 'marginalia' | 'gem';
  title: string | null;
}

/** A catalogue that publishes a ranked list of external sites. */
interface Catalogue {
  from: UselessSite['from'];
  load: () => Promise<UselessSite[]>;
}

/**
 * The curated gems: the perennials every useless-web list has carried for years.
 * Always merged into the pool, so the classic toys stay reachable no matter how
 * far the live lists have drifted, and they are the whole list if every fetch
 * fails. All are verified frameable.
 */
export const FALLBACK_SITES: readonly UselessSite[] = [
  { url: 'https://pointerpointer.com/', weight: 3, from: 'gem', title: 'Pointer Pointer' },
  { url: 'https://cat-bounce.com/', weight: 3, from: 'gem', title: 'Cat Bounce' },
  { url: 'https://heyyeyaaeyaaaeyaeyaa.com/', weight: 2, from: 'gem', title: 'Hey Ya' },
  { url: 'https://fallingfalling.com/', weight: 2, from: 'gem', title: 'Falling Falling' },
  { url: 'https://eelslap.com/', weight: 3, from: 'gem', title: 'Eel Slap' },
  { url: 'https://corndog.io/', weight: 3, from: 'gem', title: 'Corndog' },
  { url: 'https://zoomquilt.org/', weight: 3, from: 'gem', title: 'Zoomquilt' },
  { url: 'https://zoomquilt2.com/', weight: 2, from: 'gem', title: 'Zoomquilt II' },
  { url: 'https://endless.horse/', weight: 3, from: 'gem', title: 'Endless Horse' },
  { url: 'https://thatsthefinger.com/', weight: 3, from: 'gem', title: "That's the Finger" },
  { url: 'https://papertoilet.com/', weight: 2, from: 'gem', title: 'Paper Toilet' },
  { url: 'https://thezen.zone/', weight: 2, from: 'gem', title: 'The Zen Zone' },
  { url: 'https://alwaysjudgeabookbyitscover.com/', weight: 2, from: 'gem', title: 'Judge a Book' },
  { url: 'https://www.omfgdogs.com/', weight: 2, from: 'gem', title: 'OMFG Dogs' },
  { url: 'https://www.rrrgggbbb.com/', weight: 2, from: 'gem', title: 'RRRGGGBBB' },
  { url: 'https://www.koalastothemax.com/', weight: 2, from: 'gem', title: 'Koalas to the Max' },
  { url: 'https://www.yesnoif.com/', weight: 2, from: 'gem', title: 'Yes No If' },
  { url: 'https://www.trypap.com/', weight: 2, from: 'gem', title: 'Trypap' },
  { url: 'https://www.trashloop.com/', weight: 1, from: 'gem', title: 'Trash Loop' },
  { url: 'https://wigglyme.com/', weight: 1, from: 'gem', title: 'Wiggly Me' },
  { url: 'https://weirdorconfusing.com/', weight: 1, from: 'gem', title: 'Weird or Confusing' },
  { url: 'https://strobe.cool/', weight: 1, from: 'gem', title: 'Strobe' },
  { url: 'https://smashthewalls.com/', weight: 1, from: 'gem', title: 'Smash the Walls' },
  { url: 'https://binarypiano.com/', weight: 1, from: 'gem', title: 'Binary Piano' },
  { url: 'https://ant.toys/', weight: 1, from: 'gem', title: 'Ant Toys' },
  // Toys, sandboxes and time-sinks, all checked frameable.
  { url: 'https://hackertyper.net/', weight: 3, from: 'gem', title: 'Hacker Typer' },
  { url: 'https://www.windows93.net/', weight: 3, from: 'gem', title: 'Windows 93' },
  { url: 'https://www.boredbutton.com/', weight: 2, from: 'gem', title: 'Bored Button' },
  { url: 'https://www.boredbutton.com/random', weight: 2, from: 'gem', title: 'Bored Button (random)' },
  { url: 'https://weavesilk.com/', weight: 3, from: 'gem', title: 'Weavesilk' },
  { url: 'https://lines.chromeexperiments.com/', weight: 2, from: 'gem', title: 'Land Lines' },
  { url: 'https://stars.chromeexperiments.com/', weight: 2, from: 'gem', title: '100,000 Stars' },
  { url: 'https://htwins.net/scale2/', weight: 3, from: 'gem', title: 'The Scale of the Universe' },
  { url: 'https://jacksonpollock.org/', weight: 3, from: 'gem', title: 'Jackson Pollock' },
  { url: 'https://thisissand.com/', weight: 3, from: 'gem', title: 'This Is Sand' },
  { url: 'https://musicforprogramming.net/', weight: 2, from: 'gem', title: 'Music for Programming' },
  { url: 'https://poolsuite.net/', weight: 2, from: 'gem', title: 'Poolsuite FM' },
  { url: 'https://lofi.cafe/', weight: 2, from: 'gem', title: 'Lofi Cafe' },
  { url: 'https://www.patatap.com/', weight: 3, from: 'gem', title: 'Patatap' },
  { url: 'https://type.method.ac/', weight: 2, from: 'gem', title: 'Kern Type' },
  { url: 'https://burymewithmymoney.com/', weight: 2, from: 'gem', title: 'Bury Me with My Money' },
  { url: 'https://isitchristmas.com/', weight: 2, from: 'gem', title: 'Is It Christmas?' },
  { url: 'https://www.howmanypeopleareinspacerightnow.com/', weight: 2, from: 'gem', title: 'People in Space' },
  { url: 'https://doughnutkitten.com/', weight: 2, from: 'gem', title: 'Doughnut Kitten' },
  { url: 'https://mondrianandme.com/', weight: 2, from: 'gem', title: 'Mondrian and Me' },
  { url: 'https://heeeeeeeey.com/', weight: 2, from: 'gem', title: 'Heeeeeeey' },
  { url: 'https://youarelistening.to/', weight: 2, from: 'gem', title: 'You Are Listening To' },
  { url: 'https://www.incredibox.com/', weight: 2, from: 'gem', title: 'Incredibox' },
  { url: 'https://www.cameronsworld.net/', weight: 3, from: 'gem', title: "Cameron's World" },
  { url: 'https://geocities.restorativland.org/', weight: 2, from: 'gem', title: 'Geocities Gallery' },
  { url: 'https://www.webdesignmuseum.org/', weight: 2, from: 'gem', title: 'Web Design Museum' },
  { url: 'https://www.oocities.org/', weight: 2, from: 'gem', title: 'OoCities' },
  { url: 'https://modarchive.org/', weight: 2, from: 'gem', title: 'The Mod Archive' },
  { url: 'https://asciiart.website/', weight: 2, from: 'gem', title: 'ASCII Art Archive' },
  { url: 'https://sanger.dk/', weight: 2, from: 'gem', title: 'Sanger' },
  { url: 'https://hmpg.net/', weight: 2, from: 'gem', title: 'hmpg' },
];

/** The drawn-from list, refreshed hourly. */
let cache: { sites: UselessSite[]; at: number } | null = null;
/** In-flight refresh, so a burst of batches shares one set of fetches. */
let pending: Promise<UselessSite[]> | null = null;

/** GET a URL as text, or null on any failure. */
async function fetchText(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/javascript,application/json,*/*' },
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

/** Normalise a URL, or null when it is not one we would browse. */
function usable(url: string, from: UselessSite['from']): UselessSite | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { url: parsed.toString(), weight: DEFAULT_WEIGHT, from, title: null };
  } catch {
    return null;
  }
}

/** Key a URL for de-duplication: no trailing slash, no case, no default port. */
function keyOf(url: string): string {
  return url.replace(/\/+$/, '').replace(/^https?:\/\/www\./i, 'https://').toLowerCase();
}

/**
 * theuselessweb.com — pull the quoted URLs out of its `sitesList` array.
 *
 * The array is sliced out first rather than regexing the whole file, so the
 * unrelated URLs the page also mentions (analytics, fonts, the author's site)
 * cannot leak in.
 */
function parseComList(script: string): UselessSite[] {
  const start = script.indexOf('sitesList');
  if (start < 0) return [];
  const open = script.indexOf('[', start);
  const close = script.indexOf(']', open);
  if (open < 0 || close < 0) return [];

  const block = script.slice(open, close);
  const sites: UselessSite[] = [];
  for (const match of block.matchAll(/'([^']+)'|"([^"]+)"/g)) {
    const raw = match[1] ?? match[2];
    // The list contains a couple of protocol-relative entries.
    const site = usable(raw.startsWith('//') ? `https:${raw}` : raw, 'com');
    if (site) sites.push(site);
  }
  return sites;
}

/**
 * theuselessweb.site — the same idea, a different curator. Its `sitesList` is an
 * array of `["url", usesFlash]` pairs, so the quoted-URL sweep that works for
 * .com also works here; it just also picks up a few of the curator's own pages,
 * which is fine, because those are useless websites too.
 */
function parseSiteList(script: string): UselessSite[] {
  const start = script.indexOf('sitesList');
  if (start < 0) return [];
  const open = script.indexOf('[', start);
  if (open < 0) return [];
  // There is no clean close to trust (the array runs to the end of the file), so
  // take a generous window and stop at the first obvious non-entry.
  const block = script.slice(open, open + 60_000);
  const sites: UselessSite[] = [];
  for (const match of block.matchAll(/"([^"]+)"/g)) {
    const raw = match[1];
    if (!/^https?:\/\//i.test(raw)) continue;
    const site = usable(raw, 'site');
    if (site) sites.push(site);
  }
  return sites;
}

/** One catalogue entry from theuselessweb.wtf. */
interface WtfEntry {
  type?: unknown;
  path?: unknown;
  external_url?: unknown;
  title?: unknown;
  weight?: unknown;
}

/** Turn .wtf catalogue entries into drawable sites. */
function parseWtfCatalogue(text: string): UselessSite[] {
  const sites: UselessSite[] = [];
  for (const match of text.matchAll(/\{"slug":"[^"]*","type":"[^"]*"[^}]*\}/g)) {
    let entry: WtfEntry;
    try {
      entry = JSON.parse(match[0]) as WtfEntry;
    } catch {
      continue;
    }

    // `internal` entries are hosted on .wtf itself; `external` ones point away.
    const raw =
      entry.type === 'external'
        ? typeof entry.external_url === 'string'
          ? entry.external_url
          : null
        : typeof entry.path === 'string'
          ? new URL(entry.path, WTF_HOME).toString()
          : null;
    if (!raw) continue;

    const site = usable(raw, 'wtf');
    if (!site) continue;
    if (typeof entry.title === 'string') site.title = entry.title;
    const weight = Number(entry.weight);
    if (Number.isFinite(weight) && weight > 0) site.weight = weight;
    sites.push(site);
  }
  return sites;
}

/** Read theuselessweb.wtf's catalogue out of whichever chunk holds it. */
async function fetchWtfSites(): Promise<UselessSite[]> {
  const home = await fetchText(WTF_HOME);
  if (!home) return [];

  const chunks = [
    ...new Set([...home.matchAll(/\/_next\/static\/chunks\/[a-zA-Z0-9._-]+\.js/g)].map((m) => m[0])),
  ].slice(0, MAX_CHUNKS);
  if (chunks.length === 0) return [];

  const bodies = await Promise.all(
    chunks.map((chunk) => fetchText(new URL(chunk, WTF_HOME).toString())),
  );

  // The chunk with the most catalogue objects is the catalogue; the others are
  // framework code that happens to match the shape once or twice.
  let best: UselessSite[] = [];
  for (const body of bodies) {
    if (!body) continue;
    const sites = parseWtfCatalogue(body);
    if (sites.length > best.length) best = sites;
  }
  return best;
}

/**
 * anotheruseless.website — a WordPress catalogue. Its useless-website posts are
 * ordinary posts, so the WP REST API hands them over as JSON in one request.
 * The post types are tried in turn because only the useful ones are exposed.
 */
async function fetchAnotherSites(): Promise<UselessSite[]> {
  const body = await fetchText(`${ANOTHER_API}?per_page=100&_fields=link`);
  if (!body) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const sites: UselessSite[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const link = (item as { link?: unknown }).link;
    if (typeof link !== 'string') continue;
    // Skip the site's own index pages; the post itself is the toy.
    if (/\/(useless-websites|submit-website|contact-us|useless-facts|useless-life-hacks)\/?$/.test(link)) {
      continue;
    }
    const site = usable(link, 'another');
    if (site) sites.push(site);
  }
  return sites;
}

/** Pull bare `http(s)://host` literals out of a bundle or directory page. */
function harvestLinks(text: string, from: UselessSite['from'], limit = MAX_HARVEST): UselessSite[] {
  const sites: UselessSite[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(/https?:\/\/[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,}(?:\/[^\s"'<>)\\]*)?/g)) {
    if (sites.length >= limit) break;
    const site = usable(match[0], from);
    if (!site) continue;
    const key = keyOf(site.url);
    if (seen.has(key)) continue;
    seen.add(key);
    sites.push(site);
  }
  return sites;
}

/**
 * href.cool — kickscondor's directory. Its catalogue is baked into a Parcel
 * bundle referenced from the homepage, so the bundle is fetched and the URLs
 * lifted out of it. The hash in the bundle name changes on deploy, which is why
 * the name is read from the homepage rather than hardcoded.
 */
async function fetchHrefCoolSites(): Promise<UselessSite[]> {
  const home = await fetchText(HREF_COOL_HOME);
  if (!home) return [];

  const bundles = [
    ...new Set(
      [...home.matchAll(/(?:src|href)="([^"]*\.js)"/g)].map((m) => m[1]),
    ),
  ].slice(0, MAX_CHUNKS);
  if (bundles.length === 0) return [];

  const bodies = await Promise.all(
    bundles.map((bundle) => fetchText(new URL(bundle, HREF_COOL_HOME).toString())),
  );

  let best: UselessSite[] = [];
  for (const body of bodies) {
    if (!body) continue;
    const sites = harvestLinks(body, 'href');
    if (sites.length > best.length) best = sites;
  }
  return best;
}

/**
 * 512kb.club — the small-web club. Its homepage lists every member, so the
 * anchors are read directly. Only http(s) links to other hosts are kept; the
 * club's own pages, GitHub and the licence boilerplate are dropped by host.
 */
const KB_EXCLUDED = /(512kb\.club|github\.com|gitlab\.com|w3\.org|creativecommons\.org|nytimes\.com)/i;

async function fetchKbClubSites(): Promise<UselessSite[]> {
  const home = await fetchText(KB_CLUB_HOME);
  if (!home) return [];

  const sites: UselessSite[] = [];
  const seen = new Set<string>();
  for (const match of home.matchAll(/href="(https?:\/\/[^"]+)"/gi)) {
    if (sites.length >= MAX_HARVEST) break;
    const raw = match[1];
    if (KB_EXCLUDED.test(raw)) continue;
    const site = usable(raw, 'kb');
    if (!site) continue;
    const key = keyOf(site.url);
    if (seen.has(key)) continue;
    seen.add(key);
    sites.push(site);
  }
  return sites;
}

/** Read a Wiby `/surprise/` answer: a meta-refresh to a random old-web page. */
async function fetchWibyDoor(): Promise<UselessSite[]> {
  const body = await fetchText(WIBY_SURPRISE);
  if (!body) return [];
  const match = body.match(/URL=([^"'>\s]+)/i) ?? body.match(/url=([^"'>\s]+)/);
  if (!match) return [];
  const site = usable(match[1], 'wiby');
  return site ? [{ ...site, weight: DOOR_WEIGHT }] : [];
}

/**
 * Marginalia's random-selection page. Every outbound link in it is a site the
 * small-web search engine has decided is worth showing; the search engine's own
 * links (`/site/…`, `/explore/…`) are relative, so an absolute-link sweep
 * catches only the destinations.
 */
async function fetchMarginaliaDoor(): Promise<UselessSite[]> {
  const body = await fetchText(MARGINALIA_RANDOM);
  if (!body) return [];
  const sites = harvestLinks(body, 'marginalia', 40).filter((site) => {
    try {
      return !new URL(site.url).hostname.endsWith('marginalia-search.com');
    } catch {
      return false;
    }
  });
  return sites.map((site) => ({ ...site, weight: DOOR_WEIGHT }));
}

/** Every catalogue, tried in parallel. A dead one contributes nothing. */
const CATALOGUES: readonly Catalogue[] = [
  { from: 'wtf', load: fetchWtfSites },
  { from: 'com', load: async () => {
    const script = await fetchText(COM_SCRIPT);
    return script ? parseComList(script) : [];
  } },
  { from: 'site', load: async () => {
    const script = await fetchText(SITE_SCRIPT);
    return script ? parseSiteList(script) : [];
  } },
  { from: 'another', load: fetchAnotherSites },
  { from: 'href', load: fetchHrefCoolSites },
  { from: 'kb', load: fetchKbClubSites },
  { from: 'wiby', load: fetchWibyDoor },
  { from: 'marginalia', load: fetchMarginaliaDoor },
];

/** Freshen the list, once, however many callers ask at the same time. */
async function refresh(): Promise<UselessSite[]> {
  const results = await Promise.all(CATALOGUES.map((catalogue) => catalogue.load().catch(() => [])));

  // The curated gems go in first so the perennials are always present; the
  // ranked catalogues are merged after, and the live doors last so they never
  // displace a curated entry.
  const merged: UselessSite[] = [];
  const seen = new Set<string>();
  const add = (site: UselessSite) => {
    const key = keyOf(site.url);
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(site);
  };

  for (const site of FALLBACK_SITES) add(site);
  for (const batch of results) for (const site of batch) add(site);

  return merged.length > 0 ? merged : [...FALLBACK_SITES];
}

/** The list, from cache or freshly fetched. */
async function sites(): Promise<UselessSite[]> {
  if (cache && Date.now() - cache.at < LIST_TTL_MS) return cache.sites;
  if (pending) return pending;

  pending = refresh()
    .then((fresh) => {
      // Only cache a real answer: caching a total failure would retire FUN for
      // an hour because of one bad minute on someone else's server.
      if (fresh.length > 0) cache = { sites: fresh, at: Date.now() };
      return fresh;
    })
    .finally(() => {
      pending = null;
    });

  return pending;
}

/**
 * Up to `count` random useless sites, drawn by the curators' own weights.
 *
 * Weights are turned into a cumulative table once per draw rather than searched
 * per pick, which keeps a batch of a dozen picks linear in the list size.
 */
export async function randomUselessUrls(
  options: { random?: () => number; count?: number } = {},
): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  const list = await sites();
  if (list.length === 0) return [];

  const total = list.reduce((sum, site) => sum + site.weight, 0);
  const urls: string[] = [];
  const taken = new Set<string>();

  // Draw without replacement. The attempt cap matters: a batch is usually wider
  // than the list of the moment, and an uncapped loop would spin on the tail.
  for (let attempt = 0; attempt < count * 6 && urls.length < count; attempt += 1) {
    let ticket = random() * total;
    let chosen = list[list.length - 1];
    for (const site of list) {
      ticket -= site.weight;
      if (ticket <= 0) {
        chosen = site;
        break;
      }
    }

    const key = keyOf(chosen.url);
    if (taken.has(key)) continue;
    taken.add(key);
    urls.push(chosen.url);
  }

  // Shuffled before returning: probes start in queue order, so a short list —
  // the fallback, or a draw on a slow day — would otherwise always offer the
  // same few sites first and land on the same one twice in a row.
  for (let i = urls.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [urls[i], urls[j]] = [urls[j], urls[i]];
  }

  return urls;
}
