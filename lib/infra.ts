/**
 * infra — the Raw Network Infrastructure Explorer.
 *
 * Everything else in the toolkit starts from a *name*: a domain, a search hit, a
 * crawl URL. This source starts from a *number* — an address with no name at
 * all — and works outward to find out what is actually sitting there and who
 * else is squatting on the same metal.
 *
 * Two keyless services carry the whole thing:
 *
 *   InternetDB    `https://internetdb.shodan.io/<ip>` — Shodan's free,
 *                 key-less summary of an address: the ports it saw open, the
 *                 hostnames it associates with it, its CPEs and known CVEs.
 *                 A 404 means Shodan has never seen the address, which is the
 *                 cheapest possible rejection.
 *   HackerTarget  `https://api.hackertarget.com/reverseiplookup/?q=<ip>` —
 *                 a plain-text list of every domain resolving to that address.
 *                 On shared hosting this is the interesting part: the sites you
 *                 would never guess are on the same box.
 *
 * The random address is drawn from the hosting blocks the subnet scanner already
 * knows (Scaleway, OVH, Hetzner, DigitalOcean, Linode, Vultr, Leaseweb) most of
 * the time, and uniformly from public space occasionally. That mix is deliberate:
 * those providers hand out cheap /16s full of half-forgotten servers, which is
 * exactly what this source is hunting, while the uniform draw keeps the result
 * from being predictable to anyone watching. Either way the address is checked
 * against the reserved and private ranges before it is used, so 10.x, 172.16–31,
 * 192.168.x and the rest can never come out of the generator.
 *
 * Both fetches are capped at two seconds. A sweep knocks on a lot of doors, and
 * a dead address must cost a moment rather than a stall.
 */

import { randomSubnetHosts } from './subnet';

/** Every request this module makes is abandoned after this long (ms). */
const REQUEST_TIMEOUT_MS = 2_000;
/** How many addresses are looked up at once. */
const WAVE = 8;
/** Hard ceiling on InternetDB lookups for one call. */
const MAX_LOOKUPS = 160;
/** Default wall-clock budget for one call (ms). */
const DEFAULT_BUDGET_MS = 10_000;
/** The web ports that make an address a candidate, per the brief. */
const WEB_PORTS = [80, 443] as const;
/** How often a uniform public draw is used instead of a known hosting block. */
const UNIFORM_SHARE = 0.2;
/** A registrable domain appearing more than this many times is a wildcard farm. */
const WILDCARD_LIMIT = 3;
/**
 * Above this many names, an address is a shared anycast or resolver, not a find.
 *
 * `1.1.1.1` has several hundred domains pointing at it — mostly wildcard DNS
 * accidents — and none of them is a neighbour worth revealing. A real shared
 * server has a handful. The brief asks for addresses with *unique* hostnames
 * attached, and a list of three hundred is the opposite of unique, so past this
 * count the reverse lookup is discarded and the curated InternetDB names stand
 * alone.
 */
const NEIGHBOUR_CAP = 25;
/** How long to stop calling HackerTarget after it says the quota is spent (ms). */
const QUOTA_COOLDOWN_MS = 10 * 60 * 1000;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwhatever/0.1; +https://github.com/wwwhatever)';

/** Base URLs, overridable so a fixture can stand in for a test. */
const INTERNETDB_ROOT = (process.env.INTERNETDB_ROOT ?? 'https://internetdb.shodan.io').replace(/\/$/, '');
const REVERSE_IP_ROOT = (
  process.env.HACKERTARGET_ROOT ?? 'https://api.hackertarget.com/reverseiplookup'
).replace(/\?.*$/, '');

/**
 * Hosts that are never a meaningful neighbour.
 *
 * Two kinds. The first is infrastructure so widely shared that finding it says
 * nothing — a Cloudflare or AWS address has thousands of tenants and the list of
 * them is not a discovery. The second is the parking and registrar industry:
 * domains listed for sale resolve to shared server space constantly, and naming
 * one is noise rather than a find.
 */
const BOILERPLATE_HOSTS = [
  'cloudflare.com',
  'cloudflare.net',
  'amazonaws.com',
  'awsdns-',
  'googleusercontent.com',
  'google.com',
  'gstatic.com',
  'azure.com',
  'azurewebsites.net',
  'cloudapp.azure.com',
  'fastly.net',
  'akamai.net',
  'akamaiedge.net',
  'edgekey.net',
  'llnwd.net',
  'cloudfront.net',
  'herokudns.com',
  'herokussl.com',
  'netlify.app',
  'vercel.app',
  'github.io',
  'wordpress.com',
  'wixsite.com',
  'squarespace.com',
  'shopify.com',
  // Managed-hosting platforms: a `wordpress-…cloudwaysapps.com` hostname is the
  // landlord, not a neighbour, and these turn up constantly on shared addresses.
  'cloudwaysapps.com',
  'wpengine.com',
  'wpenginepowered.com',
  'kinsta.cloud',
  'pantheonsite.io',
  'flywheelsites.com',
  'myftpupload.com',
  'sg-host.com',
  'herokuapp.com',
  'pages.dev',
  'workers.dev',
  'onrender.com',
  'railway.app',
  'fly.dev',
  'tempurl.host',
  'wpmudev.host',
  'wpmudev.com',
  'glitch.me',
  'repl.co',
  'ondigitalocean.app',
  'azurestaticapps.net',
  'blogspot.com',
  'tumblr.com',
  'weebly.com',
  'webflow.io',
  'notion.site',
  'readthedocs.io',
  'gitbook.io',
  'sedoparking.com',
  'parkingcrew.net',
  'bodis.com',
  'afternic.com',
  'dan.com',
  'hugedomains.com',
  'namecheap.com',
  'godaddy.com',
  'sedo.com',
  'above.com',
  'parklogic.com',
  'registrar-servers.com',
  'expireddomains.net',
  'buydomains.com',
  'domainmarket.com',
  // Hosting providers' own reverse-DNS suffixes. They are informative about
  // *where* a server lives, but they are the landlord's name, not a neighbour.
  'vultrusercontent.com',
  'choopa.net',
  'linodeusercontent.com',
  'members.linode.com',
  'vps.ovh.net',
  'ovh.net',
  'kimsufi.com',
  'your-server.de',
  'hetzner.de',
  'scaleway.com',
  'online.net',
  'poneytelecom.eu',
  'digitalocean.com',
  'dropletusercontent.com',
  'leaseweb.com',
  'leaseweb.net',
] as const;

/** What the probe found on one address. */
export interface InfraFinding {
  /** The address itself. */
  ip: string;
  /** Every port Shodan's free index knows about, ascending. */
  ports: number[];
  /** The subset of those that serve the web. */
  webPorts: number[];
  /** Hostnames Shodan associates with the address. */
  hostnames: string[];
  /** Other domains resolving to the same address, wildcard noise removed. */
  neighbours: string[];
  /**
   * Which services actually contributed. `reverseIp` is false both when
   * HackerTarget did not answer and when it answered with so many names that the
   * address was judged too shared to have a neighbourhood worth showing.
   */
  sources: { internetdb: boolean; reverseIp: boolean };
}

/* ----------------------------------------------------------- address maths */

/** Is this dotted-quad a public, routable IPv4 address? */
export function isPublicIpv4(ip: string): boolean {
  const octets = ip.split('.');
  if (octets.length !== 4) return false;
  const nums = octets.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;

  const [a, b, c] = nums;
  // Anything not a plain unicast address: this network, loopback, link-local,
  // multicast and the reserved top of the space.
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  if (a === 169 && b === 254) return false; // link-local
  if (a === 172 && b >= 16 && b <= 31) return false; // private
  if (a === 192 && b === 168) return false; // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF protocol
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a === 255) return false;
  return true;
}

/** A random address in public space, or null if the draw was not usable. */
function uniformPublicIp(random: () => number): string | null {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    // 1–223: the unicast span. The reserved corners inside it are filtered below.
    const a = 1 + Math.floor(random() * 223);
    const b = Math.floor(random() * 256);
    const c = Math.floor(random() * 256);
    const d = 1 + Math.floor(random() * 254);
    const ip = `${a}.${b}.${c}.${d}`;
    if (isPublicIpv4(ip)) return ip;
  }
  return null;
}

/**
 * A random public IPv4 address.
 *
 * Mostly drawn from the known hosting blocks, because a uniform draw over the
 * whole space lands on unallocated air the overwhelming majority of the time and
 * the point of the exercise is to reach a *server*. The rest of the draws come
 * from anywhere public, which is what keeps the sequence from being predictable.
 * Either way the answer is checked, so a private or reserved address can never
 * leave this function.
 */
export function randomPublicIpv4(random: () => number = Math.random): string | null {
  if (random() < UNIFORM_SHARE) {
    const uniform = uniformPublicIp(random);
    if (uniform) return uniform;
  }
  const [fromBlocks] = randomSubnetHosts({ random, count: 1, baseline: null });
  if (fromBlocks && isPublicIpv4(fromBlocks)) return fromBlocks;
  return uniformPublicIp(random);
}

/* ------------------------------------------------------------------ parsing */

/** A `fetch` that never throws and never lingers. */
async function get(url: string, accept: string): Promise<{ status: number; body: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept },
    });
    const body = await res.text();
    return { status: res.status, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The registrable domain of a hostname: the last two labels, naively. */
function registrable(host: string): string {
  const parts = host.split('.');
  return parts.slice(-2).join('.');
}

/** Is this hostname worth showing as a neighbour? */
function usableHost(host: string): boolean {
  const clean = host.trim().toLowerCase().replace(/\.$/, '');
  if (clean.length === 0 || clean.length > 80) return false;
  // Reverse-DNS plumbing, not a website.
  if (clean.endsWith('.arpa')) return false;
  // Needs at least one dot and a believable TLD.
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(clean)) return false;
  const labels = clean.split('.');
  // A label of pure digits is an encoded address, not a name.
  if (/^\d+$/.test(labels[labels.length - 1] ?? '')) return false;
  // Numbers-as-names: `0000.ro`, `001114.cn`, `007109.xyz` are the signature of
  // wildcard DNS accidents, which are the bulk of a busy resolver's "neighbours".
  if (/^\d{3,}$/.test(labels[0] ?? '')) return false;
  // Absurdly long labels are wildcard garbage rather than names.
  if (labels.some((label) => label.length > 40)) return false;
  if (BOILERPLATE_HOSTS.some((bad) => clean === bad || clean.endsWith(`.${bad}`))) return false;
  return true;
}

/**
 * Turn a raw reverse-IP response into a neighbour list.
 *
 * The response is a plain-text newline list, but the list is not trustworthy by
 * itself: a wildcard DNS provider can point a hundred thousand subdomains at one
 * address, and several of them point at the same popular addresses, so a large
 * slice of any busy IP's "neighbours" is one operator's synthetic subdomains.
 *
 * That is what the counting pass is for. A real shared server has a handful of
 * distinct sites on it; a wildcard farm has dozens of names under one
 * registrable domain. So a registrable domain appearing more than
 * `WILDCARD_LIMIT` times is discarded wholesale — its one interesting name goes
 * with it, which is the right trade for removing a hundred useless ones.
 */
export function parseReverseIp(body: string): string[] {
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  // The service answers errors in the same plain text channel as data.
  if (lines.length === 0) return [];
  const first = lines[0].toLowerCase();
  if (/error|exceeded|quota|not found|no dns|api count|invalid|signup|blocked/.test(first) && lines.length < 3) {
    return [];
  }

  const counts = new Map<string, number>();
  const candidates: string[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const host = line.toLowerCase().replace(/\.$/, '');
    if (!usableHost(host)) continue;
    const reg = registrable(host);
    counts.set(reg, (counts.get(reg) ?? 0) + 1);
    if (seen.has(host)) continue;
    seen.add(host);
    candidates.push(host);
  }

  const kept = candidates.filter((host) => (counts.get(registrable(host)) ?? 0) <= WILDCARD_LIMIT);
  return kept.sort();
}

/** Clean InternetDB's own hostname list the same way, without the count pass. */
export function parseHostnames(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const host = value.toLowerCase().replace(/\.$/, '');
    if (!usableHost(host) || seen.has(host)) continue;
    seen.add(host);
    out.push(host);
  }
  return out.sort();
}

/* ------------------------------------------------------------------ probing */

/** A quota message, as opposed to a real answer. */
function looksQuota(body: string): boolean {
  return /error|exceeded|quota|api count|signup/i.test(body.slice(0, 200));
}

/** Result cache, so an address is only ever looked up once per process. */
const cache = new Map<string, InfraFinding | null>();
/** When HackerTarget has said the free quota is spent, stop asking for a while. */
let reverseIpBlockedUntil = 0;

/** Ask InternetDB about one address. Null when Shodan has never seen it. */
async function internetDb(ip: string): Promise<{ ports: number[]; hostnames: string[] } | null> {
  const res = await get(`${INTERNETDB_ROOT}/${ip}`, 'application/json');
  if (!res || res.status !== 200) return null;
  try {
    const parsed = JSON.parse(res.body) as { ports?: unknown; hostnames?: unknown };
    const ports = Array.isArray(parsed.ports)
      ? parsed.ports.filter((p): p is number => typeof p === 'number').sort((a, b) => a - b)
      : [];
    return { ports, hostnames: parseHostnames(parsed.hostnames) };
  } catch {
    return null;
  }
}

/** Ask HackerTarget who else resolves to this address. */
async function reverseIp(ip: string): Promise<string[]> {
  if (Date.now() < reverseIpBlockedUntil) return [];
  const res = await get(`${REVERSE_IP_ROOT}/?q=${encodeURIComponent(ip)}`, 'text/plain');
  if (!res) return [];
  if (res.status !== 200) return [];
  if (looksQuota(res.body) && !res.body.includes('\n')) {
    reverseIpBlockedUntil = Date.now() + QUOTA_COOLDOWN_MS;
    return [];
  }
  return parseReverseIp(res.body);
}

/** One address' full record, or null when there is nothing there. */
async function inspect(ip: string): Promise<InfraFinding | null> {
  const cached = cache.get(ip);
  if (cached !== undefined) return cached;

  const shodan = await internetDb(ip);
  // A 404 from InternetDB is the fast rejection the whole design leans on.
  if (!shodan) {
    cache.set(ip, null);
    return null;
  }

  const webPorts = shodan.ports.filter((port) => (WEB_PORTS as readonly number[]).includes(port));
  if (webPorts.length === 0) {
    cache.set(ip, null);
    return null;
  }

  // Only now is a reverse-IP lookup worth its quota: an address that serves the
  // web and that Shodan has actually seen.
  const reverse = await reverseIp(ip);
  // Too many names means too many tenants: an anycast address or a public
  // resolver, where every entry is an accident rather than a lead.
  const neighbours = reverse.length > NEIGHBOUR_CAP ? [] : reverse;
  const finding: InfraFinding = {
    ip,
    ports: shodan.ports,
    webPorts,
    hostnames: shodan.hostnames,
    neighbours,
    sources: { internetdb: true, reverseIp: neighbours.length > 0 },
  };


  // An address with a web port but no name attached to it in either direction is
  // technically live and completely uninteresting — nothing to reveal.
  if (finding.neighbours.length === 0 && finding.hostnames.length === 0) {
    cache.set(ip, null);
    return null;
  }

  cache.set(ip, finding);
  return finding;
}

/**
 * Knock on random public addresses until enough live, named servers turn up.
 *
 * Lookups run in waves rather than one at a time: the hit rate is low — most
 * addresses are simply unknown to Shodan — so a sequential loop would spend its
 * whole budget waiting on 404s. Eight at a time turns a ten-second crawl into a
 * one-second one, and the two-second cap means a silent address costs a moment
 * instead of the wave.
 */
export async function probeRandomInfrastructure(options: {
  random?: () => number;
  count?: number;
  budgetMs?: number;
} = {}): Promise<InfraFinding[]> {
  const { random = Math.random, count = 4, budgetMs = DEFAULT_BUDGET_MS } = options;

  const findings: InfraFinding[] = [];
  const tried = new Set<string>();
  const started = Date.now();
  let lookups = 0;

  while (
    findings.length < count &&
    lookups < MAX_LOOKUPS &&
    Date.now() - started < budgetMs
  ) {
    const wave: string[] = [];
    while (wave.length < WAVE && lookups + wave.length < MAX_LOOKUPS) {
      const ip = randomPublicIpv4(random);
      if (!ip || tried.has(ip)) continue;
      tried.add(ip);
      wave.push(ip);
    }
    if (wave.length === 0) break;
    lookups += wave.length;

    const results = await Promise.all(wave.map((ip) => inspect(ip)));
    for (const finding of results) {
      if (!finding) continue;
      findings.push(finding);
      if (findings.length >= count) break;
    }

    // A wave that returned nothing at all is a signal about the address space,
    // but not a reason to stop before the budget is spent.
    if (Date.now() - started >= budgetMs) break;
  }

  return findings;
}

/** Clear the per-process caches. Used by tests; harmless in production. */
export function resetInfraCache(): void {
  cache.clear();
  reverseIpBlockedUntil = 0;
}
