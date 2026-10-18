/**
 * hunt — the client half of the stumble flow.
 *
 * The server does the searching; this module carries the sidebar's settings
 * over the wire, retries when a sweep comes back empty, and normalises the
 * answer into the shape the UI renders.
 */

import type { InfraFinding } from './infra';
import type { ShadowAsset } from './shadow';
import type { RepoInfo } from './github';
import type { ResurrectedRing } from './resurrection';

/** Which picker produced a site. Mirrors `Source` in `lib/stumble.ts`. */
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
  | 'brave'
  | 'mojeek'
  | 'obscura';

/**
 * The three sections of the app, as tabs.
 *
 * DEFAULT is the open web as it is now; ESOTERIC is the same live web re-lit —
 * the ordinary strategies re-pointed at occult text archives, with the vault of
 * esoteric sources added on top; LEGACY is the archived web as it was. They are
 * separate because each wants different controls — the archived sources have a
 * date range and no use for directory mode or the deep hunt — and because "find
 * me a random page from 1998" is a different errand from "find me something on
 * the web right now", not a setting on the same dial.
 */
export type Tab = 'default' | 'esoteric' | 'legacy' | 'delve';

/** Every tab, in the order the dropdown lists them. */
export const TABS: readonly Tab[] = ['default', 'esoteric', 'legacy', 'delve'];

/**
 * Which sources each tab offers. The tab switch is the only thing that changes
 * this list; the ESOTERIC tab is the DEFAULT list with the vault added on top,
 * because it is the same machine pointed at occult material rather than a
 * different machine.
 */
export const TAB_SOURCES: Record<Tab, readonly Source[]> = {
  default: [
    'commoncrawl',
    'construct',
    'shortener',
    'fun',
    'webring',
    'subnet',
    'opendir',
    'infra',
    'shadow',
    'github',
    'brave',
    'mojeek',
    'obscura',
  ],
  esoteric: [
    'commoncrawl',
    'construct',
    'shortener',
    'fun',
    'webring',
    'subnet',
    'opendir',
    'infra',
    'shadow',
    'github',
    'brave',
    'mojeek',
    'obscura',
    'grimoire',
    'ia',
    'wayback',
    'hermetics',
    'alchemyweb',
    'alchemylab',
    'avesta',
    'iapsop',
    'yogabooks',
    'thelema',
    'kabbalah',
    'tarot',
  ],
  legacy: ['archive', 'resurrection'],
  // DELVE is not a source picker: it holds whole tools of its own, so it
  // contributes no sources and never runs the ordinary stumble flow.
  delve: [],
};

/** What each tab falls back to when its remembered source is not its own. */
export const TAB_DEFAULT_SOURCE: Record<Tab, Source> = {
  default: 'commoncrawl',
  esoteric: 'grimoire',
  legacy: 'archive',
  // Unused: DELVE owns its own tools and never calls the stumble flow.
  delve: 'commoncrawl',
};

/** The tab's own name, for the dropdown and the button. */
export const TAB_LABEL: Record<Tab, string> = {
  default: 'DEFAULT',
  esoteric: 'ESOTERIC',
  legacy: 'LEGACY',
  delve: 'DELVE',
};

/* ------------------------------------------------------------- orphan hunter */

/** Where an orphan page's address was declared — never navigated to. */
export type OrphanSource = 'sitemap' | 'feed' | 'robots' | 'markup';

/** One page the link graph forgot. */
export interface OrphanPage {
  url: string;
  title: string | null;
  status: number;
  /** How the address was declared: a sitemap, a feed, robots, or page markup. */
  declaredBy: OrphanSource;
  /** Engines that returned the exact page when asked for it. */
  indexedBy: MarianaEngine[];
  /** True when no engine we asked knew the page. */
  dark: boolean;
  /** True when the site's own robots.txt forbids crawlers from the page. */
  robotsBlocked: boolean;
}

/** Everything one Orphan Hunter run produced. */
export interface OrphanOutcome {
  seed: string;
  mode: 'random' | 'seed';
  /** Pages the crawler actually walked. */
  pagesCrawled: number;
  /** Declared addresses found, before filtering. */
  declared: number;
  /** Live orphans found, before the surfaced sample was cut. */
  total: number;
  orphans: OrphanPage[];
  ms: number;
  /** A result worth stating when the hunt found nothing — not a failure. */
  note?: string;
}

/**
 * Run one Orphan Hunter run. Like Mariana this is a tool, not a stumble: it
 * returns the pages it found for the tool's own UI rather than one site.
 */
export async function orphanHunter(request: {
  mode: 'random' | 'seed';
  seed?: string;
  pages?: number;
  engines?: MarianaEngine[];
}): Promise<{ outcome: OrphanOutcome | null; error: string | null }> {
  try {
    const res = await fetch('/api/orphan', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as OrphanOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          seed: data.seed,
          mode: data.mode,
          pagesCrawled: data.pagesCrawled ?? 0,
          declared: data.declared ?? 0,
          total: data.total ?? 0,
          orphans: data.orphans ?? [],
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the hunt came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the hunt service — try again' };
  }
}

/* ------------------------------------------------------------------- crawler */

/** What a discovered address is: a page, an asset or a feed. */
export type CrawlerKind = 'page' | 'asset' | 'feed';

/** One address in a site's structure. */
export interface CrawlerLink {
  url: string;
  title: string | null;
  /** How many path segments deep it sits — the site's own nesting. */
  depth: number;
  kind: CrawlerKind;
  /** True once the crawler actually read the page. */
  crawled: boolean;
  /** True when it came from the sitemap rather than from a link. */
  declared: boolean;
}

/** Everything one crawl produced: the whole shape of a site. */
export interface CrawlerOutcome {
  seed: string;
  host: string;
  /** Every internal address found, sorted by URL. */
  links: CrawlerLink[];
  /** How many pages were actually read. */
  crawled: number;
  /** Distinct directories holding addresses. */
  directories: number;
  maxDepth: number;
  /** Outbound hosts and how many links point at each. */
  external: { host: string; count: number }[];
  /** Same-page fragment links seen across the crawl. */
  anchors: number;
  ms: number;
  note?: string;
}

/** The page budget the tool lets a crawl be set to. */
export const CRAWLER_DEFAULT_PAGES = 80;
export const CRAWLER_MIN_PAGES = 20;
export const CRAWLER_MAX_PAGES = 300;

/**
 * Map one site's structure. Like the other Delve tools this returns its findings
 * for the tool's own UI rather than a single site to frame.
 */
export async function crawler(request: {
  url?: string;
  pages?: number;
}): Promise<{ outcome: CrawlerOutcome | null; error: string | null }> {
  try {
    const res = await fetch('/api/crawler', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as CrawlerOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          seed: data.seed,
          host: data.host,
          links: data.links ?? [],
          crawled: data.crawled ?? 0,
          directories: data.directories ?? 0,
          maxDepth: data.maxDepth ?? 0,
          external: data.external ?? [],
          anchors: data.anchors ?? 0,
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the crawl came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the crawl service — try again' };
  }
}

/* ---------------------------------------------------------------- six degrees */

/** One page on a traversal path. */
export interface SixDegreesHop {
  url: string;
  title: string | null;
}

/** Everything one Six Degrees run produced. */
export interface SixDegreesOutcome {
  from: string;
  to: string;
  mode: 'random' | 'pair';
  /** The chain: hops[0] is the source, the last hop is the target. */
  hops: SixDegreesHop[];
  /** Links followed between the two ends; -1 when no path was found. */
  degrees: number;
  /** Pages the walk actually read while searching. */
  explored: number;
  ms: number;
  /** A result worth stating when no path was found — not a failure. */
  note?: string;
}

/** The hop bounds the tool lets the search range over. */
export const SIX_DEGREES_DEFAULT_HOPS = 4;
export const SIX_DEGREES_MIN_HOPS = 2;
export const SIX_DEGREES_MAX_HOPS = 6;

/**
 * Walk one shortest link-path. Like Mariana and Orphan Hunter this is a tool,
 * not a stumble: it returns the chain for the tool's own UI.
 */
export async function sixDegrees(request: {
  mode: 'random' | 'pair';
  from?: string;
  to?: string;
  maxHops?: number;
}): Promise<{ outcome: SixDegreesOutcome | null; error: string | null }> {
  try {
    const res = await fetch('/api/sixdegrees', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as SixDegreesOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          from: data.from,
          to: data.to,
          mode: data.mode,
          hops: data.hops ?? [],
          degrees: data.degrees ?? -1,
          explored: data.explored ?? 0,
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the walk came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the traversal service — try again' };
  }
}

/* ------------------------------------------------------------------ wormhole */

/** Where a stop sits in the tunnel's lineage. */
export type WormholeKind = 'wikipedia' | 'homepage' | 'webring' | 'neocities' | 'archive';

/** One station on a tunnel: a page, and how the tunnel reached it. */
export interface WormholeStop {
  kind: WormholeKind;
  title: string;
  /** The address to show — the page's own, even for an archived capture. */
  url: string;
  /** What the canvas loads (a Wayback replay for archived stations). */
  embedUrl: string;
  /** The line that joins this station to the last. */
  note: string;
}

/** One whole tunnel. */
export interface WormholeOutcome {
  /** The Wikipedia article the tunnel opened on. */
  topic: string;
  stops: WormholeStop[];
  ms: number;
  note?: string;
}

/**
 * Dig one tunnel. Like the other Delve tools it is a journey rather than a
 * stumble, so it returns its stations for the tool's own UI.
 */
export async function wormhole(): Promise<{ outcome: WormholeOutcome | null; error: string | null }> {
  try {
    const res = await fetch('/api/wormhole', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const data = (await res.json()) as WormholeOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          topic: data.topic ?? '',
          stops: data.stops ?? [],
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the tunnel collapsed' };
  } catch {
    return { outcome: null, error: 'could not reach the tunnel service — try again' };
  }
}

/* --------------------------------------------------------------------- beam */

/** One hostname dredged out of the certificate logs. */
export interface BeamHost {
  host: string;
  /** The give-away words in the name: admin, staging, jenkins, db… */
  tags: string[];
  /** True when only a wildcard certificate covers it. */
  wildcard: boolean;
  /** How many distinct certificates named it. */
  certs: number;
  /** The earliest certificate sighting, an ISO timestamp. */
  firstSeen: string | null;
  /** The HTTP status it answered with, when probed. */
  status: number | null;
  scheme: 'https' | 'http' | null;
}

/** Everything one excavation produced. */
export interface BeamOutcome {
  domain: string;
  /** Certificates read across every index. */
  certs: number;
  /** Every subdomain found, the oddest first. */
  hosts: BeamHost[];
  /** Which logs answered. */
  sources: string[];
  /** How many hosts were probed for liveness. */
  probed: number;
  /** How many of those answered at all, whatever the status. */
  live: number;
  ms: number;
  note?: string;
}

/**
 * Excavate one domain's certificate logs. Like the other Delve tools this is a
 * dig rather than a stumble: it returns its findings for the tool's own UI.
 */
export async function beam(request: {
  domain?: string;
  probe?: boolean;
}): Promise<{ outcome: BeamOutcome | null; error: string | null }> {
  try {
    const res = await fetch('/api/beam', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as BeamOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          domain: data.domain,
          certs: data.certs ?? 0,
          hosts: data.hosts ?? [],
          sources: data.sources ?? [],
          probed: data.probed ?? 0,
          live: data.live ?? 0,
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the excavation came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the beam service — try again' };
  }
}

/* ----------------------------------------------------------------- dangling */

/** What the DNS plumbing made of one subdomain. */
export type DanglingVerdict =
  /** Points at a takeover-prone service whose target is gone or unclaimed. */
  | 'dangling'
  /** Points at such a service, but the target still answers. */
  | 'service'
  /** A CNAME somewhere ordinary. */
  | 'external'
  /** Resolves straight to addresses. */
  | 'direct'
  /** The name does not resolve at all. */
  | 'dead'
  /** DNS gave an answer we could not use. */
  | 'error';

/** One subdomain, and what its records say. */
export interface DanglingHost {
  host: string;
  verdict: DanglingVerdict;
  /** The CNAME chain, lowercased. */
  cname: string[];
  addresses: string[];
  /** The takeover-prone service the CNAME lands on, if any. */
  service: string | null;
  /** Why it got this verdict, in plain words. */
  reason: string;
}

/** Everything one sweep produced. */
export interface DanglingOutcome {
  domain: string;
  /** How many names were resolved. */
  checked: number;
  /** How many came back as takeover candidates. */
  candidates: number;
  hosts: DanglingHost[];
  sources: string[];
  ms: number;
  note?: string;
}

/**
 * Sweep one domain for dangling CNAMEs. Report-only by design: it reads public
 * DNS and never claims anything.
 */
export async function dangling(request: { domain?: string }): Promise<{
  outcome: DanglingOutcome | null;
  error: string | null;
}> {
  try {
    const res = await fetch('/api/dangling', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as DanglingOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          domain: data.domain,
          checked: data.checked ?? 0,
          candidates: data.candidates ?? 0,
          hosts: data.hosts ?? [],
          sources: data.sources ?? [],
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the sweep came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the dangling service — try again' };
  }
}

/* ------------------------------------------------------------------ favicon */

/** One host that served a favicon, and the identity of its bytes. */
export interface FaviconHost {
  host: string;
  /** The Shodan-style fingerprint: signed mmh3 of the newline-broken base64. */
  hash: number;
  /** How many bytes the favicon file was. */
  bytes: number;
  /** The content type the server sent, if any. */
  contentType: string | null;
  /** Where the icon was actually fetched from. */
  iconUrl: string;
}

/** One worldwide match from Shodan, when a key is present. */
export interface FaviconWorldHost {
  ip: string;
  port: number;
  hostnames: string[];
  product: string | null;
  org: string | null;
  os: string | null;
}

/** One cluster of hosts that all serve the same favicon bytes. */
export interface FaviconCluster {
  hash: number;
  /** The hosts we found ourselves serving this icon. */
  hosts: FaviconHost[];
  /** Shodan's worldwide matches for this hash, when a key is present. */
  world: FaviconWorldHost[];
  /** True when this is the seed's own favicon hash. */
  seed: boolean;
  /** A preview of the icon itself, as a data URL, when we have the bytes. */
  preview: string | null;
}

/** Everything one census produced. */
export interface FaviconOutcome {
  /** The host the census was aimed at. */
  target: string;
  /** The target's own favicon record, if it had one. */
  seed: FaviconHost | null;
  /** All clusters, the seed's own first, then by size. */
  clusters: FaviconCluster[];
  /** How many hosts we tried to fetch a favicon from. */
  probed: number;
  /** How many actually had a favicon. */
  found: number;
  /** Which historical sources supplied names. */
  sources: string[];
  /** Whether a Shodan key was available and the worldwide census ran. */
  shodan: boolean;
  ms: number;
  /** A result worth stating when the census found nothing — not a failure. */
  note?: string;
}

/**
 * Run one favicon census. Like the other Delve tools this returns its findings
 * for the tool's own UI rather than a single site to frame.
 */
export async function favicon(request: { target?: string }): Promise<{
  outcome: FaviconOutcome | null;
  error: string | null;
}> {
  try {
    const res = await fetch('/api/favicon', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as FaviconOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          target: data.target,
          seed: data.seed ?? null,
          clusters: data.clusters ?? [],
          probed: data.probed ?? 0,
          found: data.found ?? 0,
          sources: data.sources ?? [],
          shodan: data.shodan ?? false,
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the census came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the census service — try again' };
  }
}

/* ----------------------------------------------------------------- forum */

/** One community the Forum Hole landed on. */
export interface ForumStop {
  /** The seed forum was drawn at random; the rest were reached by a bridge word. */
  via: 'seed' | 'search';
  /** The community's name, e.g. TYPST. */
  forum: string;
  /** What the community is for. */
  about: string;
  host: string;
  /** The thread's title. */
  title: string;
  url: string;
  /** The unusual words lifted out of the thread. */
  terms: string[];
  /** A short excerpt from the opening post. */
  excerpt: string;
  /** The word that led *into* this stop; null for the seed. */
  bridge: string | null;
}

/** Everything one walk down the hole produced. */
export interface ForumOutcome {
  stops: ForumStop[];
  /** How many communities were landed on. */
  hops: number;
  ms: number;
  note?: string;
}

/**
 * Walk one Forum Hole. Like the other Delve tools this returns its findings for
 * the tool's own UI rather than a single site to frame.
 */
export async function forumHole(request: { hops?: number } = {}): Promise<{
  outcome: ForumOutcome | null;
  error: string | null;
}> {
  try {
    const res = await fetch('/api/forumhole', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as ForumOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          stops: data.stops ?? [],
          hops: data.hops ?? 0,
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the hole came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the forum service — try again' };
  }
}

/* ------------------------------------------------------------------- needle */

/** One page at the end of a needle query. */
export interface NeedlePage {
  url: string;
  title: string | null;
  /** The bare host, for a label. */
  host: string;
}

/**
 * The result-count window that makes a query a needle: fewer than this and the
 * phrase is simply dead, more and it is merely obscure. Three to twenty.
 */
export const NEEDLE_MIN = 3;
export const NEEDLE_MAX = 20;

/** One rare query and the few pages it actually matches. */
export interface Needle {
  phrase: string;
  count: number;
  provider: 'brave' | 'mojeek';
  pages: NeedlePage[];
}

/** Everything one pass of the Needle produced. */
export interface NeedleOutcome {
  needles: Needle[];
  /** How many phrases were tried. */
  probes: number;
  /** How many of them were rare enough to keep. */
  matched: number;
  ms: number;
  note?: string;
}

/**
 * Run one pass of the Needle. Like the other Delve tools this returns its
 * findings for the tool's own UI rather than a single site to frame.
 */
export async function needle(request: { count?: number; probes?: number } = {}): Promise<{
  outcome: NeedleOutcome | null;
  error: string | null;
}> {
  try {
    const res = await fetch('/api/needle', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as NeedleOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          needles: data.needles ?? [],
          probes: data.probes ?? 0,
          matched: data.matched ?? 0,
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the needle came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the search service — try again' };
  }
}

/* -------------------------------------------------------------------- noseo */

/** How hand-made a page reads, from the SEO-weakness score. */
export type NoseoVerdict = 'handmade' | 'plain' | 'seo' | 'commercial';

/** How each verdict is named in the tool. */
export const NOSEO_VERDICT_LABEL: Record<NoseoVerdict, string> = {
  handmade: 'HAND-MADE',
  plain: 'PLAIN',
  seo: 'SEO-AWARE',
  commercial: 'COMMERCIAL',
};

/** One tell the audit found, and what it was worth. */
export interface NoseoSignal {
  /** Positive means "a page nobody optimised"; negative, the opposite. */
  points: number;
  text: string;
}

/** One scored page. */
export interface NoseoPage {
  url: string;
  host: string;
  title: string | null;
  /** 0–100, higher meaning weaker SEO / more hand-made. */
  score: number;
  verdict: NoseoVerdict;
  /** The tells, brightest first. */
  signals: NoseoSignal[];
}

/** Everything one audit produced. */
export interface NoseoOutcome {
  seed: string;
  /** The pages, weakest SEO first. */
  pages: NoseoPage[];
  /** How many pages were read and scored. */
  scanned: number;
  ms: number;
  note?: string;
}

/**
 * Run one No SEO audit. Like the other Delve tools this returns its findings for
 * the tool's own UI rather than a single site to frame.
 */
export async function noseo(request: { url?: string }): Promise<{
  outcome: NoseoOutcome | null;
  error: string | null;
}> {
  try {
    const res = await fetch('/api/noseo', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as NoseoOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          seed: data.seed,
          pages: data.pages ?? [],
          scanned: data.scanned ?? 0,
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the audit came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the audit service — try again' };
  }
}

/* ------------------------------------------------------------------ symbols */

/** The families of unusual characters the Symbol Search draws from. */
export type SymbolFamily =
  | 'math'
  | 'arrows'
  | 'geometric'
  | 'box'
  | 'dingbats'
  | 'occult'
  | 'astro'
  | 'kaomoji'
  | 'ascii'
  | 'punctuation'
  | 'runic';

/** Every family, in the order the tool lists them. */
export const SYMBOL_FAMILIES: readonly SymbolFamily[] = [
  'math',
  'arrows',
  'geometric',
  'box',
  'dingbats',
  'occult',
  'astro',
  'kaomoji',
  'ascii',
  'punctuation',
  'runic',
];

/** How each family is named in the tool. */
export const SYMBOL_FAMILY_INFO: Record<SymbolFamily, { id: SymbolFamily; label: string; glyph: string }> = {
  math: { id: 'math', label: 'MATHEMATICAL', glyph: '∀∃∑∫∞' },
  arrows: { id: 'arrows', label: 'ARROWS', glyph: '←↑→⇔⟹' },
  geometric: { id: 'geometric', label: 'GEOMETRIC', glyph: '▲▼◆○●' },
  box: { id: 'box', label: 'BOX DRAWING', glyph: '┌─┤┼╔╝' },
  dingbats: { id: 'dingbats', label: 'DINGBATS', glyph: '✦✧✈✓✿' },
  occult: { id: 'occult', label: 'OCCULT SIGILS', glyph: '⛤☯☥⚛♱' },
  astro: { id: 'astro', label: 'ASTROLOGY', glyph: '☉☽♈♄☿' },
  kaomoji: { id: 'kaomoji', label: 'EMOTICONS', glyph: '(ツ)(͡°͜ʖ͡°)' },
  ascii: { id: 'ascii', label: 'ASCII ART', glyph: '\\/>_^' },
  punctuation: { id: 'punctuation', label: 'PUNCTUATION', glyph: '⁂†‡‽«»' },
  runic: { id: 'runic', label: 'RUNES', glyph: 'ᚠᚢᚦᛁᛊ' },
};

/** One page the hunt scored, and how densely it is written in the marks. */
export interface SymbolPage {
  url: string;
  title: string | null;
  host: string;
  /** How many glyphs from the chosen families the page held. */
  total: number;
  /** Per-family counts, only the families that appeared. */
  counts: { family: SymbolFamily; count: number }[];
  /** A contiguous run of the symbols lifted from the page. */
  sample: string;
  /** Where the page came from: an engine's name, or `archive`. */
  via: string;
}

/** Everything one Symbol Search produced. */
export interface SymbolOutcome {
  /** The combination that was searched for. */
  query: string;
  mode: 'draw' | 'type';
  /** The families that were searched for. */
  families: SymbolFamily[];
  /** The pages, densest first. */
  pages: SymbolPage[];
  /** How many candidate pages were fetched and scored. */
  scanned: number;
  /** Which search engines contributed addresses. */
  engines: string[];
  ms: number;
  /** A result worth stating when nothing was found — not a failure. */
  note?: string;
}

/**
 * Run one Symbol Search. Like the other Delve tools this returns its findings for
 * the tool's own UI rather than a single site to frame.
 */
export async function symbolSearch(request: {
  mode: 'draw' | 'type';
  query?: string;
  families: SymbolFamily[];
}): Promise<{ outcome: SymbolOutcome | null; error: string | null }> {
  try {
    const res = await fetch('/api/symbols', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as SymbolOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          query: data.query,
          mode: data.mode,
          families: data.families ?? [],
          pages: data.pages ?? [],
          scanned: data.scanned ?? 0,
          engines: data.engines ?? [],
          ms: data.ms ?? 0,
          note: data.note,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the hunt came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the symbol service — try again' };
  }
}

/* ------------------------------------------------------------------ mariana */

/**
 * The engines Mariana paginates, in the order the tool lists them.
 *
 * Kept here rather than in `lib/mariana.ts` because that module reads the
 * environment for keys and must stay server-side; the browser only needs the
 * names and labels.
 */
export type MarianaEngine = 'marginalia' | 'mojeek' | 'rightdao' | 'wiby' | 'brave';

export const MARIANA_ENGINES: readonly MarianaEngine[] = [
  'marginalia',
  'mojeek',
  'rightdao',
  'wiby',
  'brave',
];

/** How each engine is named and addressed in the tool. */
export interface MarianaEngineInfo {
  id: MarianaEngine;
  label: string;
  host: string;
  /** True when the engine needs an API key before it can be queried. */
  keyed: boolean;
  /** Where to get a key, for the keyed engines. */
  signup?: string;
}

/** The default dive depth, and the bounds the tool lets it be dragged to. */
export const MARIANA_DEFAULT_DEPTH = 300;
export const MARIANA_MIN_DEPTH = 100;
export const MARIANA_MAX_DEPTH = 500;

/** Where the ordinary web ends and the deep stuff begins, for the tool's UI. */
export const MARIANA_DEEP_START = 100;

/** How each engine is named and addressed in the tool. */
export const MARIANA_ENGINE_INFO: Record<MarianaEngine, MarianaEngineInfo> = {
  marginalia: { id: 'marginalia', label: 'MARGINALIA', host: 'api.marginalia.nu', keyed: false },
  mojeek: {
    id: 'mojeek',
    label: 'MOJEEK',
    host: 'api.mojeek.com',
    keyed: true,
    signup: 'https://www.mojeek.com/services/search/web-search-api/',
  },
  rightdao: { id: 'rightdao', label: 'RIGHT DAO', host: 'rightdao.com', keyed: false },
  wiby: { id: 'wiby', label: 'WIBY', host: 'wiby.me', keyed: false },
  brave: {
    id: 'brave',
    label: 'BRAVE',
    host: 'api.search.brave.com',
    keyed: true,
    signup: 'https://brave.com/search/api/',
  },
};

/** One page Mariana brought back from one engine. */
export interface MarianaResult {
  url: string;
  title: string | null;
  engine: MarianaEngine;
  /** 1-based position within that engine's own result list. */
  rank: number;
}

/** What one engine managed during a dive. */
export interface MarianaEngineReport {
  engine: MarianaEngine;
  /** Pages actually fetched. */
  pages: number;
  /** Results kept from this engine. */
  found: number;
  /** How deep the engine got, in results. */
  reached: number;
  /** Set when the engine could not be used at all. */
  skipped: 'no-key' | 'unreachable' | null;
}

/** Everything one Mariana dive produced. */
export interface MarianaOutcome {
  query: string;
  mode: 'random' | 'search';
  depth: number;
  results: MarianaResult[];
  engines: MarianaEngineReport[];
  ms: number;
}

/**
 * Run one Mariana dive. Unlike `hunt`, this does not turn candidates into a
 * single site — it is a search tool, and returns the whole deep result set for
 * the tool's own UI to render.
 */
export async function mariana(request: {
  mode: 'random' | 'search';
  query?: string;
  depth?: number;
  engines?: MarianaEngine[];
}): Promise<{ outcome: MarianaOutcome | null; error: string | null }> {
  try {
    const res = await fetch('/api/mariana', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await res.json()) as MarianaOutcome & { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      return {
        outcome: {
          query: data.query,
          mode: data.mode,
          depth: data.depth,
          results: data.results ?? [],
          engines: data.engines ?? [],
          ms: data.ms ?? 0,
        },
        error: null,
      };
    }
    return { outcome: null, error: data.error ?? 'the dive came back empty' };
  } catch {
    return { outcome: null, error: 'could not reach the dive service — try again' };
  }
}

/**
 * How each source is named in the chrome. Shared so the viewer's stat line and
 * the collection's sort-by-source menu speak the same words.
 */
export const SOURCE_LABEL: Record<Source, string> = {
  construct: 'CONSTRUCTED',
  resurrection: 'RESURRECTION',
  commoncrawl: 'CRAWL',
  shortener: 'SHORTENED',
  fun: 'FUN',
  webring: 'WEBRING',
  subnet: 'SUBNET',
  archive: 'ARCHIVE',
  ia: 'IA OCCULT',
  grimoire: 'GRIMOIRE',
  wayback: 'WAYBACK OCCULT',
  hermetics: 'HERMETICS',
  alchemyweb: 'ALCHEMY WEB',
  alchemylab: 'ALCHEMY LAB',
  avesta: 'AVESTA',
  iapsop: 'PERIODICALS',
  yogabooks: 'YOGABOOKS',
  thelema: 'THELEMAPEDIA',
  kabbalah: 'KABBALAH',
  tarot: 'TAROT',
  opendir: 'OPENDIR',
  infra: 'RAW INFRA',
  shadow: 'SHADOW LIB',
  github: 'GITHUB',
  brave: 'BRAVE',
  mojeek: 'MOJEEK',
  obscura: 'OBSCURA',
};

/** Everything the sidebar can change. */
export interface StumbleSettings {
  /** Which section of the app is open. */
  tab: Tab;
  source: Source;
  /** 0–100. Only used by the constructed-domain picker. */
  randomness: number;
  /** Skip pages that read as 403/404. */
  blockErrors: boolean;
  /** Skip domain-for-sale / parked landing pages. */
  blockParking: boolean;
  /** Only land on open directory listings. */
  directoryOnly: boolean;
  /**
   * The subnet scanner's baseline, as typed: an IPv4 address or block. Empty
   * means the scanner picks a known legacy hosting block itself.
   */
  subnet: string;
  /** The archive source's date range, in years. Defaults to 1996–2005. */
  archiveFrom: number;
  archiveTo: number;
  /**
   * FORCE DEEP SUBDIRECTORY HUNT. Pushes every candidate off its front door and
   * refuses to render a plain homepage.
   */
  deepen: boolean;
}

/** Whether a keyed source can run, and how to make it run. */
export interface SourceStatus {
  ready: boolean;
  /** The environment variable to set, when it is not. */
  keyEnv: string;
  /** Where to get a key. */
  signup: string;
}

/** What `GET /api/sources` answers with. */
export interface SourceAvailability {
  construct: boolean;
  commoncrawl: boolean;
  shortener: boolean;
  fun: boolean;
  webring: boolean;
  subnet: boolean;
  archive: boolean;
  resurrection: boolean;
  ia: boolean;
  grimoire: boolean;
  wayback: boolean;
  hermetics: boolean;
  alchemyweb: boolean;
  alchemylab: boolean;
  avesta: boolean;
  iapsop: boolean;
  yogabooks: boolean;
  thelema: boolean;
  kabbalah: boolean;
  tarot: boolean;
  opendir: boolean;
  infra: boolean;
  shadow: boolean;
  github: boolean;
  /** OBSCURA is ready when at least one of the search engines it merges is. */
  obscura: boolean;
  /** Which Mariana engines can run right now (keyed ones need a key). */
  mariana: Record<MarianaEngine, boolean>;
  /** Which certificate-transparency indexes Beam can read. */
  beam: { crtsh: boolean; certspotter: boolean; censys: boolean };
  /** Whether the Favicon Census can run its worldwide (Shodan) half. */
  favicon: { shodan: boolean };
  /** The Needle needs a keyed search engine to count results with. */
  needle: boolean;
  search: Record<'brave' | 'mojeek', SourceStatus>;
}

/**
 * Ask the server which sources are configured. Never throws: an unreachable
 * answer is treated as "assume everything works" so the sidebar does not grey
 * itself out because one fetch failed.
 */
export async function fetchAvailability(): Promise<SourceAvailability | null> {
  try {
    const res = await fetch('/api/sources', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as SourceAvailability;
  } catch {
    return null;
  }
}

/** The defaults a fresh page starts with. */
export const DEFAULT_SETTINGS: StumbleSettings = {
  tab: 'default',
  source: 'commoncrawl',
  randomness: 35,
  blockErrors: true,
  blockParking: true,
  directoryOnly: false,
  subnet: '',
  archiveFrom: 1996,
  archiveTo: 2005,
  deepen: false,
};

/** Why candidates were rejected during a search. */
export interface Tally {
  dns: number;
  http: number;
  framing: number;
  errorPage: number;
  parking: number;
  directory: number;
  /** Shortener only: slugs that never redirected anywhere. */
  short: number;
  /** Deep hunt only: a front door that could not be deepened. */
  deep: number;
}

/** A site we landed on, shaped for the UI. */
export interface Landed {
  domain: string;
  url: string;
  status: number;
  scheme: string;
  /** False when the site refuses to be embedded; the UI says so. */
  frameable: boolean;
  source: Source;
  title: string | null;
  /** Shortener only: the invented short link that led here. */
  shortUrl: string | null;
  /**
   * Where the canvas actually loads the page, when that is not `url` — the
   * archive source shows a Wayback replay under the page's original address.
   */
  embedUrl: string | null;
  /**
   * The infrastructure probe's reveal: the hosting address, the ports Shodan saw
   * open there, and the other domains on the same server.
   */
  infra: InfraFinding | null;
  /**
   * Shadow Libraries only: the document that was drawn — its title, its
   * extension, and a direct link to the node that hosts it.
   */
  asset: ShadowAsset | null;
  /** GitHub only: the repository that was drawn, and its own address. */
  repo: RepoInfo | null;
  /**
   * Webring Resurrection only: the ring the site belonged to, with its whole
   * roster — which is what lets the viewer walk the ring rather than just show
   * one member of it.
   */
  ring: ResurrectedRing | null;
  attempts: number;
  ms: number;
  tally: Tally | null;
}

/**
 * A stable identity for a landed site, so a collection of them can be deduped.
 * The replay URL is used when there is one — an archived page and its original
 * address are the same find, and two rings can share a member.
 */
export function siteKey(site: Landed): string {
  return site.embedUrl ?? site.url;
}

/** What `POST /api/stumble` answers with. */
interface StumblePayload {
  ok: boolean;
  domain?: string;
  url?: string;
  status?: number;
  scheme?: string;
  frameable?: boolean;
  source?: Source;
  title?: string | null;
  shortUrl?: string | null;
  embedUrl?: string | null;
  infra?: InfraFinding | null;
  asset?: ShadowAsset | null;
  repo?: RepoInfo | null;
  ring?: ResurrectedRing | null;
  attempts?: number;
  ms?: number;
  tally?: Tally;
  error?: string;
}

/** What one call to `hunt` produced, success or not. */
export interface HuntOutcome {
  site: Landed | null;
  attempts: number;
  ms: number;
  /** Rejection counts, reported even when nothing was found. */
  tally: Tally | null;
  error: string | null;
}

/**
 * How many whole sweeps to run before giving up.
 *
 * A Common Crawl round trip is seconds of index lookup plus probing, so one is
 * enough. Invented domains are near-instant, so a couple of retries are cheap
 * insurance. Directory mode is the opposite case: a single sweep already tries
 * hundreds of candidates and takes tens of seconds, so a third round would mean
 * a minute of waiting for a marginal gain.
 *
 * Shortener sweeps sit in between: most invented slugs do not exist, so a
 * second sweep is worth it, but each one costs a real request per slug.
 *
 * Search sweeps are metered — every sweep is another burst of API queries — but
 * a second round usually costs nothing, because the server buffers the results
 * the first round did not use. One round is not worth the risk of an empty
 * answer; three would start burning quota.
 */
function roundsFor(settings: StumbleSettings): number {
  if (settings.source === 'commoncrawl') return 1;
  if (settings.source === 'shortener') return 2;
  if (
    settings.source === 'brave' ||
    settings.source === 'mojeek' ||
    settings.source === 'obscura'
  ) {
    return 2;
  }
  // The fun pool merges several catalogues and refreshes live doors every draw,
  // so a second sweep is a different set of sites rather than the same ones
  // again — the fetch is warmed after the first round.
  if (settings.source === 'fun') return 2;
  // A webring draw is large, so a second sweep is a different set of members
  // rather than the same ones again — worth it, and cheap after the first
  // sweep has warmed the ring cache.
  if (settings.source === 'webring') return 2;
  // A subnet sweep samples addresses, so a second round is simply more of the
  // same /24 — no fetch to warm, no quota to spend.
  if (settings.source === 'subnet') return 2;
  // One archive sweep already draws on a metered index; a second is another CDX
  // query, and the buffer behind it makes a retry cheap only if it is still
  // warm. One round, unless the sweep came back empty.
  if (settings.source === 'archive') return 1;
  // A resurrection sweep commits to one ring, so a second round is a different
  // ring rather than the same members again — and a ring whose members have all
  // rotted away should not end the errand.
  if (settings.source === 'resurrection') return 2;
  // The esoteric text sources fetch a fresh set of candidates each round, so a
  // second sweep is more of the archive rather than the same few pages again.
  if (
    settings.source === 'ia' ||
    settings.source === 'grimoire' ||
    settings.source === 'wayback' ||
    settings.source === 'hermetics' ||
    settings.source === 'alchemyweb' ||
    settings.source === 'alchemylab' ||
    settings.source === 'avesta' ||
    settings.source === 'iapsop' ||
    settings.source === 'yogabooks' ||
    settings.source === 'thelema' ||
    settings.source === 'kabbalah' ||
    settings.source === 'tarot'
  ) {
    return 2;
  }
  // Each harvester round draws a fresh mix of routes — and the two archives
  // (urlscan, Lemmy) hand back a fresh page of real listings each time — so more
  // rounds are more directories rather than the same stale list again.
  if (settings.source === 'opendir') return 3;
  // An infrastructure batch draws new addresses every time, so a second round is
  // a different neighbourhood rather than the same one again.
  if (settings.source === 'infra') return 2;
  // A Shadow Libraries round draws a fresh concept and a fresh protocol, so a
  // second sweep is different documents rather than the same shelf again.
  if (settings.source === 'shadow') return 2;
  // A GitHub sweep already drew a hundred repositories from its query and will
  // draw the rest from the buffer, so a second pass costs no API quota and is a
  // different set of repositories rather than the same ones again.
  if (settings.source === 'github') return 2;
  return settings.directoryOnly ? 2 : 3;
}

/**
 * Ask the server for one random live site. Never throws for a plain miss: a
 * failed search still carries the rejection counts, so the sidebar can show
 * what the gates threw away rather than an empty panel.
 */
export async function hunt(settings: StumbleSettings): Promise<HuntOutcome> {
  let attempts = 0;
  let ms = 0;
  let tally: Tally | null = null;
  let error: string | null = 'no live site answered the door — try again';

  try {
    for (let round = 0; round < roundsFor(settings); round += 1) {
      const res = await fetch('/api/stumble', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          source: settings.source,
          tab: settings.tab,
          randomness: settings.randomness,
          blockErrors: settings.blockErrors,
          blockParking: settings.blockParking,
          directoryOnly: settings.directoryOnly,
          subnet: settings.subnet,
          archiveFrom: settings.archiveFrom,
          archiveTo: settings.archiveTo,
          // ESOTERIC is a tab now, not a switch: the server still wants to know
          // whether the ordinary strategies should be aimed at occult material.
          esoteric: settings.tab === 'esoteric',
          deepen: settings.deepen,
          embed: true,
        }),
      });

      const data = (await res.json()) as StumblePayload;
      attempts += data.attempts ?? 0;
      ms += data.ms ?? 0;
      if (data.tally) tally = accumulate(tally, data.tally);
      if (data.error) error = data.error;

      if (res.ok && data.ok && data.domain && data.url) {
        return {
          site: {
            domain: data.domain,
            url: data.url,
            status: data.status ?? 200,
            scheme: data.scheme ?? 'https',
            frameable: data.frameable ?? true,
            source: data.source ?? settings.source,
            title: data.title ?? null,
            shortUrl: data.shortUrl ?? null,
            embedUrl: data.embedUrl ?? null,
            infra: data.infra ?? null,
            asset: data.asset ?? null,
            repo: data.repo ?? null,
            ring: data.ring ?? null,
            attempts,
            ms,
            tally,
          },
          attempts,
          ms,
          tally,
          error: null,
        };
      }
    }
  } catch {
    // The request itself failed (offline, server restarting, bad JSON).
    error = 'could not reach the stumble service — try again';
  }

  return { site: null, attempts, ms, tally, error };
}

/** Add two tallies together, for accumulating across retries. */
function accumulate(into: Tally | null, add: Tally): Tally {
  if (!into) return { ...add };
  return {
    dns: into.dns + add.dns,
    http: into.http + add.http,
    framing: into.framing + add.framing,
    errorPage: into.errorPage + add.errorPage,
    parking: into.parking + add.parking,
    directory: into.directory + add.directory,
    short: into.short + add.short,
    deep: into.deep + add.deep,
  };
}
