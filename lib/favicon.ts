/**
 * favicon — the Favicon Census: clustering the web by the little icon a server
 * serves at its front door.
 *
 * The trick is old and it is Shodan's: a favicon is a file, a server hands the
 * same file to everyone who asks, and most operators never change it. So the
 * bytes of `/favicon.ico` are a fingerprint. Hash them and two machines that
 * serve identical bytes are running identical software — the same router panel,
 * the same forgotten CMS, the same unpatched appliance. Find one and you can ask
 * the index who else is presenting the same face.
 *
 * The hash is the one the whole industry already uses, so a number found here is
 * the number you paste into a search: the signed 32-bit MurmurHash3 of the
 * favicon's bytes, base64-encoded with the line breaks Python's `base64` module
 * inserts. It is reproduced here exactly, so the numbers line up.
 *
 * Two halves, one report:
 *
 *   1. The face      fetch the target's own favicon, hash it, and show it. This
 *                    is the fingerprint the census is about.
 *   2. The census    gather the names this domain has used — from the passive
 *                    DNS history and the certificate logs, plus the usual
 *                    suspects — fetch each one's favicon, and cluster the hosts
 *                    that serve the same bytes. A cluster is a set of hosts
 *                    running the same thing, which is the whole point.
 *
 * When a Shodan key is present, the same hash is also put to Shodan's own index
 * for the worldwide census — the hundreds of strangers on the other side of the
 * planet running the same panel. Without a key that half is simply skipped; the
 * local cluster is still the census, and still keyless.
 *
 * Report-only, like the rest of Delve: it reads public favicons and a public
 * index. It never probes a credential, never logs in, never touches a device.
 *
 * Server-only: it fetches across the web and reads the environment for the key.
 */

import type { FaviconCluster, FaviconHost, FaviconOutcome, FaviconWorldHost } from './hunt';
import { certificateNames } from './beam';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** How long the whole census may run. */
const DEADLINE_MS = 32_000;
/** How many hosts to fetch favicons from, at most. */
const MAX_HOSTS = 90;
/** Favicons fetched at once. */
const CONCURRENCY = 24;
/** A favicon is a small file; a server that stalls past this is skipped. */
const FAVICON_TIMEOUT_MS = 4_000;
/** The page is only fetched when no icon file is sitting at the root. */
const PAGE_TIMEOUT_MS = 4_000;
/**
 * The ceiling on all work for one host.
 *
 * A single host can otherwise stall the whole sweep: a favicon miss, a page
 * fetch, a declared-icon fetch and then the same again over http is four
 * timeouts in a row, and one such host in every wave would hold the batch back
 * forever. Racing the host's whole lookup against this bounds it instead, so a
 * dead name costs a few seconds and not the run.
 */
const PER_HOST_MS = 7_000;
/** A favicon larger than this is not a favicon. */
const MAX_ICON_BYTES = 512 * 1024;
/** Only icons under this make an inline preview, so the payload stays sane. */
const MAX_PREVIEW_BYTES = 64 * 1024;

const SHODAN_ROOT = (process.env.FAVICON_SHODAN_ROOT ?? 'https://api.shodan.io').replace(/\/$/, '');
const PASSIVE_ROOT = process.env.FAVICON_PASSIVEDNS_ROOT ?? 'https://api.hackertarget.com/hostsearch';

/**
 * Names almost every domain has, in case the historical sources have lost the
 * quiet ones. Kept short: a favicon sweep costs a real request per name, so this
 * is the usual-suspects list rather than an exhaustive dictionary.
 */
const COMMON_NAMES: readonly string[] = [
  'www', 'mail', 'api', 'app', 'dev', 'staging', 'test', 'portal', 'admin', 'blog',
  'shop', 'static', 'cdn', 'assets', 'docs', 'support', 'status', 'git', 'jenkins',
  'vpn', 'remote', 'beta', 'demo', 'old', 'new', 'm', 'cpanel', 'preview', 'sandbox',
];

/* ------------------------------------------------------------ murmurhash3 */

/**
 * MurmurHash3, x86 32-bit, exactly as `mmh3.hash` computes it.
 *
 * Written out rather than pulled from a package because this is the one number
 * the whole tool exists to produce and it has to match Shodan's to the bit. The
 * arithmetic is the canonical algorithm; `Math.imul` gives the 32-bit
 * multiplication the reference implementation relies on, and the result is
 * coerced back to a signed integer, which is what `mmh3.hash` returns.
 */
function murmur3_32(bytes: Uint8Array, seed = 0): number {
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  let h1 = seed >>> 0;
  const len = bytes.length;
  const blocks = Math.floor(len / 4);

  for (let i = 0; i < blocks; i += 1) {
    const i4 = i * 4;
    let k1 = (bytes[i4] | (bytes[i4 + 1] << 8) | (bytes[i4 + 2] << 16) | (bytes[i4 + 3] << 24)) >>> 0;
    k1 = Math.imul(k1, c1) >>> 0;
    k1 = ((k1 << 15) | (k1 >>> 17)) >>> 0;
    k1 = Math.imul(k1, c2) >>> 0;
    h1 = (h1 ^ k1) >>> 0;
    h1 = ((h1 << 13) | (h1 >>> 19)) >>> 0;
    h1 = (Math.imul(h1, 5) + 0xe6546b64) >>> 0;
  }

  let k1 = 0;
  const tail = blocks * 4;
  switch (len & 3) {
    case 3:
      k1 ^= bytes[tail + 2] << 16;
    // falls through
    case 2:
      k1 ^= bytes[tail + 1] << 8;
    // falls through
    case 1:
      k1 ^= bytes[tail];
      k1 = Math.imul(k1, c1) >>> 0;
      k1 = ((k1 << 15) | (k1 >>> 17)) >>> 0;
      k1 = Math.imul(k1, c2) >>> 0;
      h1 = (h1 ^ k1) >>> 0;
  }

  h1 = (h1 ^ len) >>> 0;
  h1 ^= h1 >>> 16;
  h1 = Math.imul(h1, 0x85ebca6b) >>> 0;
  h1 ^= h1 >>> 13;
  h1 = Math.imul(h1, 0xc2b2ae35) >>> 0;
  h1 ^= h1 >>> 16;
  return h1 | 0;
}

/**
 * The exact bytes Shodan hashes: the favicon base64-encoded the way Python's
 * `base64` module encodes it, which is to say wrapped at 76 columns with a
 * trailing newline. The line breaks are part of the input, so they are part of
 * the hash — omit them and every number this tool prints would be wrong.
 */
function hashInput(bytes: Uint8Array): Uint8Array {
  const b64 = Buffer.from(bytes).toString('base64');
  if (b64.length === 0) return Buffer.alloc(0);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

/** The fingerprint: signed mmh3 of the newline-broken base64 favicon. */
export function faviconHash(bytes: Uint8Array): number {
  return murmur3_32(hashInput(bytes));
}

/* ------------------------------------------------------------------ network */

/** A fetch that returns bytes, never throws, and never lingers. */
async function fetchBytes(
  url: string,
  timeoutMs: number,
): Promise<{ status: number; bytes: Uint8Array; contentType: string | null } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'image/*,text/html;q=0.8,*/*;q=0.5' },
    });
    const buffer = await res.arrayBuffer();
    return {
      status: res.status,
      bytes: new Uint8Array(buffer),
      contentType: res.headers.get('content-type'),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A fetch of text, for the HTML that names the icon and for passive DNS. */
async function fetchText(url: string, timeoutMs: number): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,text/plain,*/*' },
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

/** Is this response plausibly an icon, and not an HTML error dressed as one? */
function looksLikeIcon(icon: { status: number; bytes: Uint8Array; contentType: string | null }): boolean {
  if (icon.status !== 200) return false;
  if (icon.bytes.length === 0 || icon.bytes.length > MAX_ICON_BYTES) return false;
  const type = (icon.contentType ?? '').toLowerCase();
  if (type.includes('text/html')) return false;
  return true;
}

/**
 * Find a host's declared icon in its HTML.
 *
 * Most servers answer `/favicon.ico` directly, so this is only consulted when
 * that misses — which is exactly the case where the icon is a non-standard file
 * the page names itself (`<link rel="icon" href="/assets/logo.png">`).
 */
function declaredIcon(html: string, base: URL): string | null {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const link of links) {
    if (!/rel\s*=\s*["']?[^"'>]*icon[^"'>]*["']?/i.test(link)) continue;
    const href = link.match(/href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s">]+))/i);
    const value = href?.[1] ?? href?.[2] ?? href?.[3];
    if (!value) continue;
    try {
      return new URL(value, base).toString();
    } catch {
      /* a malformed href is simply skipped */
    }
  }
  return null;
}

/** An inline data URL for the icon, when it is small enough to carry. */
function previewOf(bytes: Uint8Array, contentType: string | null): string | null {
  if (bytes.length === 0 || bytes.length > MAX_PREVIEW_BYTES) return null;
  const type = contentType && contentType.startsWith('image/') ? contentType.split(';')[0] : 'image/x-icon';
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
}

/** A fetched favicon, with the bytes still in hand for the preview. */
interface FetchedFavicon {
  host: FaviconHost;
  preview: string | null;
}

/** Resolve with null when a promise has not settled inside `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** One host over one scheme: the icon at the root, or the one the page names. */
async function tryOrigin(host: string, origin: string): Promise<FetchedFavicon | null> {
  const root = await fetchBytes(`${origin}/favicon.ico`, FAVICON_TIMEOUT_MS);
  if (root && looksLikeIcon(root)) {
    return build(host, root.bytes, root.contentType, `${origin}/favicon.ico`);
  }

  // No icon at the root: the page may name one somewhere else.
  const html = await fetchText(`${origin}/`, PAGE_TIMEOUT_MS);
  if (!html) return null;
  const declared = declaredIcon(html, new URL(`${origin}/`));
  if (!declared) return null;
  const icon = await fetchBytes(declared, FAVICON_TIMEOUT_MS);
  return icon && looksLikeIcon(icon) ? build(host, icon.bytes, icon.contentType, declared) : null;
}

/**
 * A host's favicon, wherever it keeps it, with the fingerprint of its bytes.
 *
 * https is tried first and http only when https produced nothing at all, which
 * keeps a plain-http box reachable without doubling the cost of every https host.
 * The whole lookup is raced against `PER_HOST_MS`, so one silent name costs a few
 * seconds instead of holding up the whole wave behind it.
 */
async function faviconFor(host: string): Promise<FetchedFavicon | null> {
  return withTimeout(uncappedFaviconFor(host), PER_HOST_MS);
}

async function uncappedFaviconFor(host: string): Promise<FetchedFavicon | null> {
  const https = await tryOrigin(host, `https://${host}`);
  if (https) return https;
  return tryOrigin(host, `http://${host}`);
}

function build(host: string, bytes: Uint8Array, contentType: string | null, iconUrl: string): FetchedFavicon {
  return {
    host: {
      host,
      hash: faviconHash(bytes),
      bytes: bytes.length,
      contentType: contentType ?? null,
      iconUrl,
    },
    preview: previewOf(bytes, contentType),
  };
}

/* ------------------------------------------------------------- name gather */

/** The registrable domain of a host: the last two labels, naively. */
function registrable(host: string): string {
  const parts = host.split('.');
  return parts.length > 2 ? parts.slice(-2).join('.') : host;
}

/** Names from passive DNS: HackerTarget's host search answers `host,ip` lines. */
async function passiveNames(domain: string): Promise<string[]> {
  const body = await fetchText(`${PASSIVE_ROOT}?q=${encodeURIComponent(domain)}`, PAGE_TIMEOUT_MS);
  if (!body) return [];
  if (/error|quota|too many|api count/i.test(body) && !body.includes(',')) return [];
  const names: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const host = line.split(',')[0]?.trim().toLowerCase();
    if (host && host.endsWith(`.${domain}`) && /^[a-z0-9.-]+$/.test(host)) names.push(host);
  }
  return names;
}

/* ------------------------------------------------------------------ shodan */

function shodanKey(): string | null {
  const key = process.env.SHODAN_API_KEY;
  return key && key.trim().length > 0 ? key.trim() : null;
}

/** Whether this deployment can run the worldwide census. */
export function faviconAvailability(): { shodan: boolean } {
  return { shodan: shodanKey() !== null };
}

/**
 * Ask Shodan who else serves this favicon hash — the global census.
 *
 * One query, the seed hash only: the point is to see the strangers running the
 * same face, and Shodan's free tier is metered at a query a second, so a query
 * per cluster would spend the quota to say the same thing twice.
 */
async function shodanCensus(hash: number, key: string): Promise<FaviconWorldHost[]> {
  const url = `${SHODAN_ROOT}/shodan/host/search?key=${encodeURIComponent(key)}&query=${encodeURIComponent(
    `http.favicon.hash:${hash}`,
  )}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as { matches?: unknown };
    if (!Array.isArray(data.matches)) return [];
    const out: FaviconWorldHost[] = [];
    for (const row of data.matches) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const ip = typeof r.ip_str === 'string' ? r.ip_str : null;
      if (!ip) continue;
      out.push({
        ip,
        port: typeof r.port === 'number' ? r.port : 0,
        hostnames: Array.isArray(r.hostnames)
          ? r.hostnames.filter((h): h is string => typeof h === 'string')
          : [],
        product: typeof r.product === 'string' ? r.product : null,
        org: typeof r.org === 'string' ? r.org : null,
        os: typeof r.os === 'string' ? r.os : null,
      });
      if (out.length >= 50) break;
    }
    return out;
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ census */

export async function digFavicon(options: { target?: string; deadlineMs?: number } = {}): Promise<
  FaviconOutcome & { error?: string }
> {
  const started = Date.now();
  const deadline = started + (options.deadlineMs ?? DEADLINE_MS);

  const raw = (options.target ?? '').trim();
  if (!raw) return empty('', started, 'give the census a target — a domain or a URL');

  let host: string;
  try {
    host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return empty(raw, started, `“${raw}” is not a domain`);
  }
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) {
    return empty(raw, started, `“${raw}” is not a domain`);
  }

  const domain = registrable(host);

  // The face: the target's own favicon is the fingerprint everything hangs on.
  const seed = await faviconFor(host);

  // The census: every name this domain has used, plus the usual suspects.
  const [passive, fromCerts] = await Promise.all([
    passiveNames(domain).catch(() => []),
    certificateNames(domain).catch(() => []),
  ]);
  const sources: string[] = [];
  if (passive.length > 0) sources.push('passive dns');
  if (fromCerts.length > 0) sources.push('certificate logs');
  sources.push('common names');

  const names = new Set<string>();
  for (const name of [...passive, ...fromCerts]) {
    if ((name.endsWith(`.${domain}`) || name === domain) && /^[a-z0-9.-]+$/.test(name)) names.add(name);
  }
  for (const name of COMMON_NAMES) names.add(`${name}.${domain}`);

  const candidates = [...names].sort().slice(0, MAX_HOSTS);

  // Fetch the favicons in waves, keeping only the hosts that had one.
  const found: FetchedFavicon[] = [];
  let probed = 0;
  for (let i = 0; i < candidates.length && Date.now() < deadline; i += CONCURRENCY) {
    const wave = candidates.slice(i, i + CONCURRENCY);
    probed += wave.length;
    const results = await Promise.all(wave.map((name) => faviconFor(name)));
    for (const result of results) if (result) found.push(result);
  }

  // Cluster by hash: identical bytes mean the same software behind the door.
  const byHash = new Map<number, FetchedFavicon[]>();
  for (const entry of found) {
    const list = byHash.get(entry.host.hash);
    if (list) list.push(entry);
    else byHash.set(entry.host.hash, [entry]);
  }

  // The worldwide census, when a key is present: the seed's hash only.
  const key = shodanKey();
  const worldByHash = new Map<number, FaviconWorldHost[]>();
  if (key && seed && Date.now() < deadline) {
    worldByHash.set(seed.host.hash, await shodanCensus(seed.host.hash, key));
  }

  const clusters: FaviconCluster[] = [...byHash.entries()].map(([hash, entries]) => ({
    hash,
    hosts: entries.map((entry) => entry.host).sort((a, b) => a.host.localeCompare(b.host)),
    world: worldByHash.get(hash) ?? [],
    seed: seed !== null && hash === seed.host.hash,
    preview: entries[0]?.preview ?? null,
  }));

  // The seed's icon may be served on the seed host alone; make sure its cluster
  // exists even then, so the fingerprint always has somewhere to live.
  if (seed && !clusters.some((cluster) => cluster.seed)) {
    clusters.unshift({
      hash: seed.host.hash,
      hosts: [seed.host],
      world: worldByHash.get(seed.host.hash) ?? [],
      seed: true,
      preview: seed.preview,
    });
  }

  // The seed's own cluster first, then the biggest — a big cluster of identical
  // strangers is the finding, so size is the ranking that matters.
  clusters.sort(
    (a, b) => Number(b.seed) - Number(a.seed) || b.hosts.length - a.hosts.length || a.hash - b.hash,
  );

  return {
    target: host,
    seed: seed?.host ?? null,
    clusters,
    probed,
    found: found.length,
    sources,
    shodan: key !== null,
    ms: Date.now() - started,
    note:
      found.length === 0
        ? `no favicons answered under ${domain}`
        : seed === null
          ? `could not fetch a favicon from ${host} — it may serve none`
          : undefined,
  };
}

function empty(target: string, started: number, error: string): FaviconOutcome & { error: string } {
  return {
    target,
    seed: null,
    clusters: [],
    probed: 0,
    found: 0,
    sources: [],
    shodan: false,
    ms: Date.now() - started,
    error,
  };
}
