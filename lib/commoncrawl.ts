/**
 * commoncrawl — sample a genuinely unpredictable slice of the web.
 *
 * Common Crawl publishes a URL index for every monthly crawl. The index used to
 * be served by a query server at `index.commoncrawl.org`, which is gone: as of
 * the 2026 crawls the bucket itself is the API, over `https://data.commoncrawl.org`.
 * There is no query endpoint there — but there does not need to be, because the
 * index ships the two files needed to jump anywhere in it at random:
 *
 *   cc-index/collections/<crawl>/indexes/cluster.idx
 *     One line per URL *cluster* (a urlkey), tab-separated:
 *
 *       <urlkey> <timestamp> \t <cdx-file> \t <byte offset> \t <byte length> \t <line>
 *
 *   cc-index/collections/<crawl>/indexes/cdx-NNNNN.gz
 *     The records themselves, as concatenated gzip members of ~3000 CDXJ lines.
 *     Each offset in `cluster.idx` lands exactly on a member boundary, which is
 *     what makes a plain HTTP range request enough to read any later part of a
 *     900 MB file.
 *
 * So one draw costs two range requests and no index server:
 *
 *   1. pick a random byte window of `cluster.idx` and read one line from it,
 *      which names a cdx file and an offset
 *   2. range-request a chunk of that file from that offset
 *   3. inflate the gzip member there — a *partial* read, so it is inflated with
 *      `Z_SYNC_FLUSH` to accept a truncated tail rather than throwing
 *   4. keep one 200/text-html URL per host and hand the batch to the probes
 *
 * Measured: 300–600 ms per draw, 60–95 distinct hosts each. A window of
 * `cluster.idx` spans a narrow urlkey range, so a single draw's hosts tend to
 * share a prefix; the whole file is what is drawn from uniformly, so successive
 * draws land in unrelated parts of the URL space.
 *
 * Environment overrides exist for all three moving parts, so a mirror, another
 * crawl, or a local mock can stand in:
 *
 *   COMMON_CRAWL_ROOT          default https://data.commoncrawl.org
 *   COMMON_CRAWL_ID            pin a crawl id, skipping crawl discovery
 *   COMMON_CRAWL_COLLECTIONS   default <root>/cc-index/collections/index.html
 */

import { inflateRawSync, constants as zlibConstants } from 'node:zlib';

/** Where the crawl data lives. The bucket, over CloudFront, not an API host. */
const CC_ROOT = (process.env.COMMON_CRAWL_ROOT ?? 'https://data.commoncrawl.org').replace(/\/$/, '');
/** The per-crawl index listing, used to discover the newest crawl id. */
const COLLECTIONS_URL =
  process.env.COMMON_CRAWL_COLLECTIONS ?? `${CC_ROOT}/cc-index/collections/index.html`;
/** A pinned crawl id, for reproducible runs and for the tests. */
const PINNED_ID = process.env.COMMON_CRAWL_ID ?? '';

/** How long a discovered crawl id is trusted (ms). */
const INDEX_TTL_MS = 60 * 60 * 1000;
/** Bytes of `cluster.idx` to read per draw. ~50 cluster lines. */
const CLUSTER_WINDOW = 8 * 1024;
/** Extra bytes past the cluster's own length, to finish the gzip member. */
const MEMBER_SLACK = 150_000;
/** Never fetch more than this from a cdx file, however long the member looks. */
const MAX_MEMBER_BYTES = 900_000;
/** How many distinct hosts one batch may carry. */
const MAX_HOSTS = 60;
/** Draws per batch before giving up. */
const MAX_DRAWS = 3;
/** Per-request timeout (ms). */
const REQUEST_TIMEOUT_MS = 15_000;

const USER_AGENT =
  'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/**
 * Crawl ids to try if the listing cannot be read. Only a fallback: it ages, so
 * it is never preferred over discovery.
 */
const FALLBACK_IDS: readonly string[] = ['CC-MAIN-2026-39', 'CC-MAIN-2026-34', 'CC-MAIN-2026-30'];

/** Pick a random element. */
function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length) % items.length];
}

let indexCache: { id: string; at: number } | null = null;
const clusterSizes = new Map<string, number>();

/**
 * GET a URL and return the body as bytes, or null on any failure. Range headers
 * and the gzip paths need bytes, and every failure here is soft by design: the
 * caller treats a null as "no candidates this round" and simply tries again.
 */
async function fetchBytes(
  url: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
  headers: Record<string, string> = {},
): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: '*/*', ...headers },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return null;
    }
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** GET a URL and return the body as text, or null on any failure. */
async function fetchText(
  url: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
  headers: Record<string, string> = {},
): Promise<string | null> {
  const body = await fetchBytes(url, timeoutMs, headers);
  return body === null ? null : body.toString('utf8');
}

/**
 * Inflate the gzip member beginning at offset 0 of `body`, tolerating a
 * truncated tail.
 *
 * `Z_SYNC_FLUSH` is the whole trick: a range request ends mid-stream almost by
 * definition, and `inflateRawSync` would throw on the missing end-of-stream
 * marker. Asking it to stop at the last flushed block instead returns everything
 * that arrived. The gzip *header* is variable-length (name, comment and extra
 * fields are optional) so it is walked rather than assumed to be 10 bytes.
 */
function inflateMember(body: Buffer): string | null {
  if (body.length < 18 || body[0] !== 0x1f || body[1] !== 0x8b || body[2] !== 0x08) return null;

  const flags = body[3];
  let at = 10;
  if (flags & 0x04) {
    if (at + 2 > body.length) return null;
    at += 2 + body.readUInt16LE(at);
  }
  if (flags & 0x08) {
    while (at < body.length && body[at] !== 0) at += 1;
    at += 1;
  }
  if (flags & 0x10) {
    while (at < body.length && body[at] !== 0) at += 1;
    at += 1;
  }
  if (flags & 0x02) at += 2;
  if (at >= body.length) return null;

  try {
    return inflateRawSync(body.subarray(at), {
      finishFlush: zlibConstants.Z_SYNC_FLUSH,
    }).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * The newest crawl id. Read from the collections listing rather than hardcoded:
 * the newest crawl rolls over every few weeks, and a stale id is indistinguishable
 * from a broken index. Cached for an hour.
 */
async function latestIndex(): Promise<string | null> {
  if (PINNED_ID) return PINNED_ID;

  if (indexCache && Date.now() - indexCache.at < INDEX_TTL_MS) return indexCache.id;

  const html = await fetchText(COLLECTIONS_URL, 10_000);
  if (html) {
    // The listing is ordered newest first, so the first match is the one we want.
    const match = /\/crawl-data\/(CC-MAIN-\d{4}-\d{2})\/cc-index\.paths\.gz/.exec(html);
    if (match) {
      indexCache = { id: match[1], at: Date.now() };
      return match[1];
    }
  }

  return indexCache?.id ?? FALLBACK_IDS[0] ?? null;
}

/** The index directory for a crawl. */
function indexRoot(index: string): string {
  return `${CC_ROOT}/cc-index/collections/${index}/indexes`;
}

/** How big `cluster.idx` is. Needed to aim a random range request at it. */
async function clusterSize(index: string): Promise<number> {
  const cached = clusterSizes.get(index);
  if (cached !== undefined) return cached;

  const url = `${indexRoot(index)}/cluster.idx`;
  let size = 0;
  try {
    const res = await fetch(url, { method: 'HEAD', headers: { 'user-agent': USER_AGENT } });
    if (res.ok) {
      const length = Number(res.headers.get('content-length'));
      if (Number.isFinite(length) && length > 0) size = length;
    }
  } catch {
    /* leave size at 0 and let the caller fall back */
  }

  // A wrong size is worse than none: it would aim every range request past the
  // end of the file and the crawl would silently never answer.
  if (size > 0) clusterSizes.set(index, size);
  return size;
}

/** One line of `cluster.idx`, as far as we care. */
interface ClusterLine {
  file: string;
  offset: number;
  length: number;
}

/** Parse a window of `cluster.idx` into usable lines. */
function parseClusterWindow(text: string): ClusterLine[] {
  const lines: ClusterLine[] = [];
  const rows = text.split('\n');
  // The first row is almost always a partial line from the middle of a record.
  for (let i = 1; i < rows.length; i += 1) {
    const parts = rows[i].split('\t');
    if (parts.length !== 5) continue;
    const [, file, offset, length] = parts;
    const offsetNumber = Number(offset);
    const lengthNumber = Number(length);
    if (!/^cdx-\d+\.gz$/.test(file)) continue;
    if (!Number.isFinite(offsetNumber) || !Number.isFinite(lengthNumber)) continue;
    lines.push({ file, offset: offsetNumber, length: lengthNumber });
  }
  return lines;
}

/** One CDXJ record, as far as we care. */
interface CrawlRecord {
  url?: unknown;
  status?: unknown;
  mime?: unknown;
  'mime-detected'?: unknown;
}

/**
 * Split a CDXJ member into records.
 *
 * Each line carries a leading `urlkey timestamp ` before its JSON object, so the
 * object is found by its brace rather than assumed to start the line.
 */
function parseRecords(text: string): CrawlRecord[] {
  const records: CrawlRecord[] = [];
  for (const line of text.split('\n')) {
    const at = line.indexOf('{');
    if (at < 0) continue;
    try {
      records.push(JSON.parse(line.slice(at)) as CrawlRecord);
    } catch {
      /* a truncated line, quite likely the last one */
    }
  }
  return records;
}

/**
 * Is this URL shaped like something inside a directory rather than a page?
 * A path ending in `/` that is not the root. It is only a hint — plenty of
 * section indexes end that way — so the caller still checks the page itself.
 */
function isDirectoryShaped(url: URL): boolean {
  return url.pathname.endsWith('/') && url.pathname !== '/';
}

/** Is this record a page a person could be dropped onto? */
function isBrowsable(record: CrawlRecord): record is CrawlRecord & { url: string } {
  if (typeof record.url !== 'string') return false;
  if (record.status !== '200' && record.status !== 200) return false;
  // Either signal is enough: `mime` is what the server claimed, `mime-detected`
  // what Common Crawl observed. A page that lies about its type still counts.
  const html = record.mime === 'text/html' || record['mime-detected'] === 'text/html';
  if (!html) return false;
  try {
    const parsed = new URL(record.url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** One random jump into the index: the records sitting at a random cluster. */
async function drawRecords(index: string, random: () => number): Promise<CrawlRecord[]> {
  const size = await clusterSize(index);
  if (size <= 0) return [];

  // Read a window of the cluster list, then jump to the member it names.
  const start = Math.floor(random() * Math.max(1, size - CLUSTER_WINDOW - 1));
  const cluster = await fetchText(`${indexRoot(index)}/cluster.idx`, REQUEST_TIMEOUT_MS, {
    range: `bytes=${start}-${start + CLUSTER_WINDOW - 1}`,
  });
  if (cluster === null) return [];

  const lines = parseClusterWindow(cluster);
  if (lines.length === 0) return [];

  const entry = pick(lines, random);
  const span = Math.min(entry.length + MEMBER_SLACK, MAX_MEMBER_BYTES);
  const body = await fetchBytes(`${indexRoot(index)}/${entry.file}`, REQUEST_TIMEOUT_MS, {
    range: `bytes=${entry.offset}-${entry.offset + span - 1}`,
  });
  if (!body) return [];

  const inflated = inflateMember(body);
  return inflated ? parseRecords(inflated) : [];
}

/**
 * Fetch a random slice of the newest crawl and return a handful of URLs, one per
 * host. Returns an empty array when the index is unreachable — the caller treats
 * that the same as "no live site in this batch".
 */
export async function randomCrawlUrls(
  options: { random?: () => number; count?: number; directories?: boolean } = {},
): Promise<string[]> {
  const { random = Math.random, count = 12, directories = false } = options;

  const index = await latestIndex();
  if (!index) return [];

  const urls: string[] = [];
  const hosts = new Set<string>();

  for (let draw = 0; draw < MAX_DRAWS && urls.length < count; draw += 1) {
    const records = await drawRecords(index, random);
    if (records.length === 0) continue;

    // Shuffle before selecting: a member holds thousands of records and they
    // arrive in urlkey order, so reading straight through would hand back one
    // alphabetical run of hosts every time.
    for (let i = records.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [records[i], records[j]] = [records[j], records[i]];
    }

    for (const record of records) {
      if (!isBrowsable(record)) continue;
      let parsed: URL;
      try {
        parsed = new URL(record.url);
      } catch {
        continue;
      }
      if (directories && !isDirectoryShaped(parsed)) continue;

      const host = parsed.hostname.replace(/^www\./, '');
      if (hosts.has(host)) continue;
      hosts.add(host);
      urls.push(record.url);
      if (urls.length >= Math.min(count, MAX_HOSTS)) break;
    }
  }

  return urls;
}
