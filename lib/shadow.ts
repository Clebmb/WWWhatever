/**
 * shadow — the Shadow Libraries source.
 *
 * Every other source in this project hands back a *page*. This one hands back a
 * *document*: a book, a scan, a manuscript, a file with a title and an
 * extension, sitting on a repository rather than a website. It is the same
 * archaeology, one layer further down — the catalogues that hold the things
 * nobody links to any more, addressed by protocol instead of by hostname.
 *
 * It works the way the request described. A research concept is drawn from a
 * hardcoded list, that concept is put to a repository catalogue, and the record
 * that comes back is unpacked into the three things a document has — a
 * **title**, an **extension** (`.pdf`, `.epub`, `.txt`), and a **direct link**
 * to the node that hosts it. That triple travels with the site, like the
 * infrastructure probe's finding does, and the viewer shows it as the reveal.
 *
 * Three protocols, drawn per batch so a session keeps changing its methodology:
 *
 *   ipfs        the content-addressed web. A draw from a pool of known public
 *               IPFS document hashes, served through an HTTP gateway — the same
 *               bytes, addressed by what they *are* rather than where they sit,
 *               so the link cannot rot as long as one node still holds them
 *   archive     the Internet Archive's file API. A concept finds a record, the
 *               record's metadata enumerates its files, and the scan itself is
 *               named — `.pdf`, `.epub`, or the OCR'd `.txt`. The canvas shows
 *               the item's shelf; the reveal names the file
 *   gutenberg   the oldest open library. A book drawn by number, its title read
 *               from the catalogue's own RDF, and its plain-text edition linked
 *               directly — the one format that always renders
 *
 * A note on the catalogues named in the request. `library.lol` no longer
 * answers, `annas-archive.org` does not resolve from here, and the Library
 * Genesis mirrors that do answer (`libgen.is`, `.rs`, `.st`, `.gs`) refused the
 * connection while `.li`, `.vg`, `.la` and `.gl` returned empty or refused
 * payloads. What does answer — reliably, keylessly, and legally — is the open
 * half of the same idea: the IPFS network, the Internet Archive, and Project
 * Gutenberg. The architecture below is the one that was asked for; only the
 * repository endpoints differ, and every one of them is overridable so a
 * different catalogue can be dropped in without touching the pipeline.
 */

/** How long one request may take before it is abandoned (ms). */
const REQUEST_TIMEOUT_MS = 12_000;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** Base URLs, overridable so a fixture can stand in for a test. */
/**
 * The public IPFS gateways, tried in rotation.
 *
 * A public gateway is a courtesy rather than a service, and the big ones are
 * firm about it: `ipfs.io`, `dweb.link`, `w3s.link` and `gateway.ipfs.io` all
 * answer 403 to automated requests from here, and pinata's free tier starts
 * returning 429 after a burst. The draw therefore spreads one batch across the
 * gateways that still answer instead of pinning the source to a single host,
 * where one rate limit would take the whole source down. Setting `IPFS_GATEWAY`
 * narrows it to that one host, which is what a fixture wants.
 */
const IPFS_GATEWAYS: readonly string[] = process.env.IPFS_GATEWAY
  ? [process.env.IPFS_GATEWAY.replace(/\/$/, '')]
  : ['https://gateway.pinata.cloud', 'https://ipfs.filebase.io', 'https://4everland.io'];
const IA_METADATA_ROOT = (process.env.IA_METADATA_ROOT ?? 'https://archive.org/metadata').replace(
  /\/$/,
  '',
);
const IA_DOWNLOAD_ROOT = (process.env.IA_DOWNLOAD_ROOT ?? 'https://archive.org/download').replace(
  /\/$/,
  '',
);
const OPENLIBRARY_API =
  process.env.OPENLIBRARY_API ?? 'https://openlibrary.org/search.json';
const GUTENBERG_ROOT = (process.env.GUTENBERG_ROOT ?? 'https://www.gutenberg.org').replace(
  /\/$/,
  '',
);

/**
 * The hardcoded research concepts the draw is seeded from.
 *
 * These are the words a catalogue answers to when you are looking for the kind
 * of document this source exists to find: the forgotten, the fragmentary, the
 * encoded. Deliberately broad — a *concept* rather than a subject heading — so
 * the same list reaches a manuscript, a cipher monograph and a cosmology.
 */
export const RESEARCH_CONCEPTS: readonly string[] = [
  'manuscript',
  'cipher',
  'forgotten',
  'chronicle',
  'grimoire',
  'cosmology',
  'astral',
  'fragment',
  'apocrypha',
  'bestiary',
  'almanac',
  'cryptography',
  'cartography',
  'emblem',
  'herbal',
  'alchemy',
  'divination',
  'astronomy',
  'antiquities',
  'palimpsest',
  'incunabula',
  'cosmography',
  'liturgy',
  'necrology',
  'runes',
  'hieroglyph',
  'theurgy',
  'demonology',
  'cosmogeny',
  'esoterica',
  'occult',
  'symbolism',
  'mythology',
  'folklore',
  'gnostic',
  'hermetic',
  'divination',
  'prophecy',
  'sigil',
  'talisman',
  'chronicle',
  'travelogue',
  'naturalism',
  'antiphonary',
];

/**
 * A document, unpacked.
 *
 * The three fields the request asked for, plus the protocol that served it. This
 * is the payload that travels from the sampler, through the gates, to the
 * viewer's reveal strip.
 */
export interface ShadowAsset {
  /** The record's title, as the catalogue gives it. */
  title: string;
  /** The file's extension, without the dot: `pdf`, `epub`, `txt`, `html`. */
  extension: string;
  /**
   * What the canvas loads. For a document whose raw bytes are served with a
   * type the browser will not render inline, this is the shelf it sits on
   * rather than the file itself.
   */
  url: string;
  /** The direct link to the document on its hosting node. */
  fileUrl: string;
  /** Which protocol served it: `IPFS GATEWAY`, `INTERNET ARCHIVE`, `PROJECT GUTENBERG`. */
  protocol: string;
}

/** Pick a random element. */
function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length) % items.length];
}

/** Fisher–Yates, in place. */
function shuffle<T>(items: T[], random: () => number): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/**
 * A promise-chain gate, one lane per host.
 *
 * The Internet Archive's metadata API and Project Gutenberg are both
 * donation-funded and both answer slowly under a burst; serialising per host
 * costs a few hundred milliseconds and keeps a sweep from arriving as a flood.
 */
const gates = new Map<string, Promise<void>>();
const lastCallAt = new Map<string, number>();

async function pace(lane: string, minIntervalMs: number): Promise<void> {
  const previous = gates.get(lane) ?? Promise.resolve();
  const mine = previous.then(async () => {
    const last = lastCallAt.get(lane) ?? 0;
    const wait = minIntervalMs - (Date.now() - last);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCallAt.set(lane, Date.now());
  });
  gates.set(lane, mine.catch(() => undefined));
  await mine;
}

/** A `fetch` that never throws: returns null on any failure. */
async function getJson(url: string, lane: string, minIntervalMs: number): Promise<unknown | null> {
  const text = await getText(url, lane, minIntervalMs);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** A `fetch` that never throws: returns null on any failure. */
async function getText(
  url: string,
  lane: string,
  minIntervalMs: number,
  accept = '*/*',
): Promise<string | null> {
  await pace(lane, minIntervalMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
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

/** Read a value off an unknown object. */
function obj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/** Read a string field off an unknown object. */
function str(value: unknown, key: string): string | null {
  const found = obj(value)?.[key];
  return typeof found === 'string' ? found : null;
}

/** Read an array field off an unknown object. */
function arr(value: unknown, key: string): unknown[] {
  const found = obj(value)?.[key];
  return Array.isArray(found) ? found : [];
}

/** Up to `count` distinct assets, in random order. */
function tidy(assets: ShadowAsset[], count: number, random: () => number): ShadowAsset[] {
  const out: ShadowAsset[] = [];
  const seen = new Set<string>();
  for (const asset of assets) {
    if (!asset.url || seen.has(asset.url)) continue;
    seen.add(asset.url);
    out.push(asset);
  }
  shuffle(out, random);
  return out.slice(0, count);
}

/* ----------------------------------------------------- IPFS (content-addressed) */

/**
 * A document on the content-addressed web.
 *
 * A hash is an address that cannot rot: it names the bytes, so any node that
 * still holds them can serve them, through any gateway, forever. The pool below
 * is deliberately explicit — "a pool of known open distributed IPFS document
 * hashes", as the request put it — and every entry is checked through the
 * gateway before it is added, because a hash with no node behind it is a link
 * to nothing. Add to it freely: the draw reads the whole list.
 */
interface IpfsDocument {
  /** The content identifier. */
  cid: string;
  /** What the document is called. */
  title: string;
  /** Its file extension. */
  extension: string;
  /** Research concepts this document answers to. */
  tags: readonly string[];
}

const IPFS_DOCUMENTS: readonly IpfsDocument[] = [
  {
    cid: 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG',
    title: 'The IPFS quick-start directory',
    extension: 'html',
    tags: ['fragment', 'archive'],
  },
  {
    cid: 'QmZ4tDuvesekSs4qM5ZBKpXiZGun7S2CYtEZRB3DYXkjGx',
    title: 'A content-addressed note',
    extension: 'txt',
    tags: ['fragment', 'forgotten'],
  },
  {
    cid: 'QmT78zSuBmuS4z925WZfrqQ1qHaJ56DQaTfyMUF7F8ff5o',
    title: 'The first text added to IPFS',
    extension: 'txt',
    tags: ['chronicle', 'forgotten'],
  },
  {
    cid: 'QmWATWQ7fVPP2EFGu71UkfnqhYXDYH566qy47CnJDgvs8u',
    title: 'A pinned relic',
    extension: 'txt',
    tags: ['palimpsest', 'fragment'],
  },
  {
    cid: 'QmS4ustL54uo8FzR9455qaxZwuMiUhyvMcX9Ba8nUH4uVv',
    title: 'About the distributed web',
    extension: 'html',
    tags: ['cipher', 'esoterica'],
  },
  {
    cid: 'QmTkzDwWqPbnAh5YiV5VwcTLnGdwSNsNTn2aDxdXBFca7D',
    title: 'A page served without a server',
    extension: 'html',
    tags: ['astral', 'cosmology'],
  },
  {
    cid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    title: 'A photograph of the known world',
    extension: 'jpg',
    tags: ['cosmography', 'cartography'],
  },
  {
    cid: 'QmbWqxBEKC3P8tqsKc98xmWNzrzDtRLMiMPL8wBuTGsMnR',
    title: 'An untitled plate',
    extension: 'jpg',
    tags: ['emblem', 'symbolism'],
  },
];

/** Where a document lives, through one of the gateways. */
function gatewayUrl(gateway: string, cid: string): string {
  return `${gateway}/ipfs/${cid}`;
}

/**
 * Draw from the hash pool.
 *
 * A concept first, then the documents that answer to it — falling back to the
 * whole pool when nothing does, because a small pool should not starve a sweep.
 * Links are the gateway form: the same bytes, over HTTP, so the canvas can load
 * them.
 */
export function randomIpfsAssets(options: { random?: () => number; count?: number } = {}): ShadowAsset[] {
  const { random = Math.random, count = 12 } = options;
  const concept = pick(RESEARCH_CONCEPTS, random);

  const matching = IPFS_DOCUMENTS.filter((doc) => doc.tags.includes(concept));
  const pool = matching.length > 0 ? matching : IPFS_DOCUMENTS;

  // One gateway per document, drawn rather than fixed, so a batch arrives
  // spread across hosts and a single one going quiet only costs its share.
  const assets: ShadowAsset[] = [];
  for (const doc of pool) {
    const url = gatewayUrl(pick(IPFS_GATEWAYS, random), doc.cid);
    assets.push({
      title: doc.title,
      extension: doc.extension,
      url,
      fileUrl: url,
      protocol: 'IPFS GATEWAY',
    });
  }
  return tidy(assets, count, random);
}

/* --------------------------------------------- Internet Archive (open-access) */

/** The extensions worth naming in a reveal. Anything else is furniture. */
const DOCUMENT_EXTENSIONS = ['pdf', 'epub', 'txt'] as const;

/** Suffixes that mark a locked or derived copy rather than the readable one. */
const UNREADABLE = /(_encrypted|_lcp|_bw|_chocr|_hocr|_djvu\.xml|_scandata)/i;

/** The extension of a file name, lowercased and without the dot. */
function extensionOf(name: string): string | null {
  const match = /\.([A-Za-z0-9]{2,5})$/.exec(name.trim());
  return match ? match[1].toLowerCase() : null;
}

/**
 * A scanned document from the Internet Archive.
 *
 * Two steps, because the archive keeps the record and the files apart: Open
 * Library turns a research concept into a catalogue entry, and the entry's
 * scanner identifier opens the archive's own metadata, which is where the *file
 * list* lives — `title.pdf`, `title.epub`, `title_djvu.txt`.
 *
 * What is rendered is the item's shelf (`/download/<id>/`), not the file. The
 * archive serves raw file downloads only to browsers it recognises, so the
 * direct link would be a coin toss in the canvas; the shelf always renders, and
 * it names every file beside its size. The reveal still gives the direct link,
 * which is the point of the payload — a link you can keep.
 */
export async function randomArchiveAssets(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<ShadowAsset[]> {
  const { random = Math.random, count = 12 } = options;
  const concept = pick(RESEARCH_CONCEPTS, random);

  const searchParams = new URLSearchParams({
    q: concept,
    fields: 'key,title,ia',
    limit: '50',
  });
  const search = await getJson(`${OPENLIBRARY_API}?${searchParams}`, 'openlibrary', 700);

  // Candidate identifiers, shuffled so the draw is not always the first hit —
  // Open Library returns its results in relevance order, and the top record for
  // a broad concept is the same one every time.
  const identifiers: string[] = [];
  for (const doc of arr(search, 'docs')) {
    for (const identifier of arr(doc, 'ia')) {
      if (typeof identifier === 'string' && /^[A-Za-z0-9._-]+$/.test(identifier)) {
        identifiers.push(identifier);
      }
    }
  }
  shuffle(identifiers, random);
  if (identifiers.length === 0) return [];

  const assets: ShadowAsset[] = [];
  // A handful of looks, not fifty: each is a metadata round trip, and every one
  // of them is time the sweep is not spending probing the results. Five items
  // is a batch; a sixth costs a gate its deadline for no extra choice.
  for (const identifier of identifiers.slice(0, Math.max(2, Math.min(5, count)))) {
    const metadata = await getJson(`${IA_METADATA_ROOT}/${identifier}`, 'ia-metadata', 700);
    if (!metadata) continue;

    const title = str(obj(metadata)?.metadata, 'title') ?? identifier;
    const files = arr(metadata, 'files');

    const readable: { name: string; extension: string }[] = [];
    for (const file of files) {
      const name = str(file, 'name');
      if (!name || UNREADABLE.test(name)) continue;
      const extension = extensionOf(name);
      if (!extension) continue;
      if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(extension)) continue;
      readable.push({ name, extension });
    }

    if (readable.length === 0) continue;
    // Prefer the plain text: it is the one that renders as readable type in a
    // frame, and the one small enough to actually arrive.
    const chosen =
      readable.find((file) => file.extension === 'txt') ?? pick(readable, random);

    assets.push({
      title,
      extension: chosen.extension,
      url: `${IA_DOWNLOAD_ROOT}/${identifier}/`,
      fileUrl: `${IA_DOWNLOAD_ROOT}/${identifier}/${encodeURIComponent(chosen.name)}`,
      protocol: 'INTERNET ARCHIVE',
    });
  }

  return tidy(assets, count, random);
}

/* --------------------------------------------- Project Gutenberg (open-access) */

/** The highest book number worth drawing: beyond this most draws are 404s. */
const GUTENBERG_MAX_ID = 76_000;
/**
 * How many numbers to try before giving the route up for this round.
 *
 * Each miss is a 404 round trip, and each hit costs one more request for the
 * record — so this is a budget as much as a count, and it is why the route is
 * drawn alongside the others rather than run on its own.
 */
const GUTENBERG_LOOKUPS = 5;

/** Decode the handful of XML entities that turn up in catalogue metadata. */
function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };
  return value.replace(/&(#x?[0-9A-Fa-f]+|[a-z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return named[body.toLowerCase()] ?? whole;
  });
}

/** The title out of a Gutenberg RDF record, or null. */
function rdfTitle(xml: string): string | null {
  const match = /<dcterms:title>([\s\S]*?)<\/dcterms:title>/i.exec(xml);
  if (!match) return null;
  const raw = decodeEntities(match[1].replace(/<[^>]*>/g, ''));
  // Catalogue titles are often two lines — a title and its subtitle — and some
  // records keep a trailing carriage return from the RDF. Both flatten here.
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * A book from the oldest open library.
 *
 * Gutenberg has no search-free random endpoint, but it does not need one: the
 * books are numbered, the catalogue is dense, and its RDF record is keyed by the
 * same number — so a *draw* is a number, and the record answers with the title.
 * The plain-text edition is then linked directly, which is the point: a text
 * file is the one document type that needs no viewer, plugin or good behaviour
 * from the canvas to render.
 */
export async function randomGutenbergAssets(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<ShadowAsset[]> {
  const { random = Math.random, count = 12 } = options;
  const assets: ShadowAsset[] = [];

  for (let attempt = 0; attempt < GUTENBERG_LOOKUPS && assets.length < count; attempt += 1) {
    const id = 1 + Math.floor(random() * GUTENBERG_MAX_ID);
    const rdf = await getText(
      `${GUTENBERG_ROOT}/cache/epub/${id}/pg${id}.rdf`,
      'gutenberg',
      700,
      'application/rdf+xml',
    );
    if (!rdf) continue;

    const title = rdfTitle(rdf);
    if (!title) continue;

    // The `.txt` edition is the one that always exists when the record does.
    const url = `${GUTENBERG_ROOT}/cache/epub/${id}/pg${id}.txt`;
    assets.push({
      title,
      extension: 'txt',
      url,
      fileUrl: url,
      protocol: 'PROJECT GUTENBERG',
    });
  }

  return tidy(assets, count, random);
}
