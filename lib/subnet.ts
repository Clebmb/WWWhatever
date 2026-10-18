/**
 * subnet — the HTTP Subnet Scanner source.
 *
 * Every other source asks a namer to point at a host: a registry, a crawler, a
 * search engine, a ring curator. This one walks the address space directly. It
 * takes a baseline IPv4 address — or picks a /24 out of a known legacy hosting
 * block when handed nothing — and knocks on the adjacent addresses in that
 * subnet, which is how you find the server nobody linked to: the box still
 * serving a bare `Index of /`, the forgotten vhost, the one-person site with no
 * domain in front of it.
 *
 * The scanner is asynchronous in the same way every other source is: hosts are
 * generated faster than they can be probed, and `findLiveSite` keeps a pool of
 * probes in flight and resolves the instant one answers. So this module's whole
 * job is the *addressing* — which /24, which addresses in it. Liveness, the
 * `<title>`, framing, error and parking pages are the ordinary gates, which is
 * deliberate: a raw server root found by address is judged exactly as a crawl
 * result would be, and a personal directory listing is what Directory Mode
 * already asks for.
 *
 * Landings feed the same `▾` menu as everything else — the rabbit hole, in the
 * order you fell down it.
 */

/** How many addresses a single /24 offers, minus network and broadcast. */
const HOSTS_PER_SUBNET = 254;

/**
 * Where the scanner goes when the user names nothing.
 *
 * These are the /16s of the large shared-hosting providers — the places a
 * hundred thousand unrelated small sites share one rack. They are rich in the
 * exact thing this source is for, and unlike a truly uniform draw they are
 * *populated*: a random /24 of the address space is mostly silence.
 *
 * Only the block is claimed here, never a site: which address answers is what
 * the sweep is for. Override the whole list with `SUBNET_BLOCKS`.
 */
const DEFAULT_BLOCKS: readonly string[] = [
  // Scaleway / Online.net
  '51.15.0.0/16',
  '62.210.0.0/16',
  '163.172.0.0/16',
  // OVH
  '51.38.0.0/16',
  '51.75.0.0/16',
  '54.36.0.0/16',
  '137.74.0.0/16',
  '145.239.0.0/16',
  // Hetzner
  '5.9.0.0/16',
  '78.46.0.0/16',
  '88.99.0.0/16',
  '116.202.0.0/16',
  '138.201.0.0/16',
  '176.9.0.0/16',
  // DigitalOcean
  '104.131.0.0/16',
  '138.197.0.0/16',
  '159.203.0.0/16',
  '167.99.0.0/16',
  '178.62.0.0/16',
  // Linode
  '45.33.0.0/16',
  '45.56.0.0/16',
  '96.126.0.0/16',
  '139.162.0.0/16',
  '172.104.0.0/16',
  // Vultr
  '45.32.0.0/16',
  '45.63.0.0/16',
  '108.61.0.0/16',
  '149.28.0.0/16',
  '207.148.0.0/16',
  // Leaseweb
  '5.79.0.0/16',
  '37.48.0.0/16',
  '95.211.0.0/16',
];

/** An IPv4 block. `base` is the network address as a 32-bit integer. */
export interface Block {
  base: number;
  /** 8–32. Below 24 the scanner picks a /24 inside it, one per address. */
  prefix: number;
}

/** `a.b.c.d` to a 32-bit integer, or null if it is not an address. */
function ipToInt(text: string): number | null {
  const parts = text.trim().split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

/** The reverse. */
function intToIp(value: number): string {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.');
}

/**
 * A user-supplied baseline: an address, or an address with a `/prefix`.
 *
 * A bare address is treated as its /24 — the unit a scanner works in. A prefix
 * wider than /24 (a /16, a /8) is honoured by picking a random /24 inside it per
 * address, so pointing at a provider's whole range still walks one subnet at a
 * time. A prefix narrower than /24 is rounded back up to the /24 that contains
 * it, for the same reason. Returns null when the input is not IPv4 at all, so
 * the route can say so instead of silently scanning somewhere else.
 */
export function parseBaseline(value: string | null | undefined): Block | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;

  const [address, prefixText] = raw.split('/');
  const addressValue = ipToInt(address ?? '');
  if (addressValue === null) return null;

  let prefix = 32;
  if (prefixText !== undefined) {
    if (!/^\d{1,2}$/.test(prefixText.trim())) return null;
    prefix = Number(prefixText);
    // <8 would be a sixth of the internet; 32 is a single host, i.e. its /24.
    if (prefix < 8 || prefix > 32) return null;
  }

  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return { base: (addressValue & mask) >>> 0, prefix };
}

/** The configured blocks, or the built-in list. */
function blocks(): readonly string[] {
  const override = process.env.SUBNET_BLOCKS;
  if (!override) return DEFAULT_BLOCKS;
  return override.split(/[\s,]+/).filter(Boolean);
}

/** A random block, from the configured list. */
function pickBlock(random: () => number): Block {
  const list = blocks();
  for (let attempt = 0; attempt < 8 && list.length > 0; attempt += 1) {
    const index = Math.floor(random() * list.length) % list.length;
    const parsed = parseBaseline(list[index]);
    if (parsed) return parsed;
  }
  // Every entry was unusable — a bad override, most likely. Fall back to a
  // built-in block so the source keeps working instead of going quietly empty.
  return parseBaseline(DEFAULT_BLOCKS[0]) as Block;
}

/**
 * One address inside a block.
 *
 * Every address is drawn independently rather than by walking the subnet in
 * order, so a sweep that stops early — the usual case, because it resolves on
 * the first live host — has still sampled the whole subnet rather than its
 * bottom eighth. `.0` and `.255` are never drawn: they are the network and the
 * broadcast address, and no server lives there.
 */
function randomHostIn(block: Block, random: () => number): number {
  let network: number;
  if (block.prefix >= 24) {
    network = block.base & 0xffffff00;
  } else {
    // How many /24s this block holds, and which one we are in.
    const subnets = 2 ** (24 - block.prefix);
    network = (block.base + Math.floor(random() * subnets) * 256) >>> 0;
  }
  return (network + 1 + Math.floor(random() * HOSTS_PER_SUBNET)) >>> 0;
}

/**
 * Up to `count` addresses to knock on, as dotted-quad strings.
 *
 * A sweep is committed to one subnet, so its candidates are neighbors rather
 * than unrelated hosts — that is the scanner's whole idea, and it is also what
 * makes a hit legible in the REJECTED panel: a run of `NOT 2XX` from one block
 * is a quiet subnet, not bad luck.
 */
export function randomSubnetHosts(
  options: { random?: () => number; count?: number; baseline?: Block | null } = {},
): string[] {
  const { random = Math.random, count = 12, baseline = null } = options;
  const block = baseline ?? pickBlock(random);

  const hosts: string[] = [];
  const seen = new Set<number>();

  // The attempt cap matters for a narrow block: a /24 has 254 addresses, and a
  // batch wider than that would otherwise spin on the exhausted tail.
  for (let attempt = 0; attempt < count * 12 && hosts.length < count; attempt += 1) {
    const host = randomHostIn(block, random);
    if (seen.has(host)) continue;
    seen.add(host);
    hosts.push(intToIp(host));
  }

  return hosts;
}
