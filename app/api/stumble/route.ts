/**
 * POST|GET /api/stumble — find one random live website.
 *
 * The route owns no state and caches nothing (bar the Common Crawl index id,
 * which lives in `lib/commoncrawl.ts`): every call is a fresh sweep. It runs on
 * the Node runtime because the liveness gate uses `node:dns`, and it reads the
 * Common Crawl index over the network.
 *
 * Options come from the sidebar, as JSON on POST or as query params on GET:
 *
 *   source        'commoncrawl' (default) | 'construct' | 'shortener' | 'fun' |
 *                 'webring' | 'subnet' | 'archive' | 'resurrection' |
 *                 'brave' | 'mojeek' | 'obscura' |
 *                 'ia' | 'grimoire' | 'wayback' | 'hermetics' | 'alchemyweb' |
 *                 'alchemylab' | 'avesta' | 'iapsop' | 'yogabooks' | 'thelema' |
 *                 'kabbalah' | 'tarot' |
 *                 'opendir' | 'infra' | 'shadow' | 'github'
 *   subnet        the subnet scanner's baseline IPv4 address or block
 *   archiveFrom   the archive source's date range, in years (default 1996)
 *   archiveTo     "                                            (default 2005)
 *   esoteric      the ESOTERIC tab is open: intercept the ordinary strategies
 *                 and enable every esoteric source
 *   deepen        force the Deep Subdirectory Hunt on every candidate, and never
 *                 render a front door
 *   randomness    0–100, constructed domains only
 *   blockErrors   skip pages that read as 403/404
 *   blockParking  skip domain-for-sale / parked landing pages
 *   directoryOnly only land on open directory listings
 *   embed         require the site to be iframe-able (default true)
 */

import { NextResponse } from 'next/server';
import { findLiveSite, type Source, type StumbleOptions } from '@/lib/stumble';
import { parseBaseline } from '@/lib/subnet';
import { PROVIDERS, providerProblem, providerReady, type SearchProvider } from '@/lib/searchapi';

/** The sources whose candidates come from a metered search API. */
function asSearchProvider(source: Source | undefined): SearchProvider | null {
  return source === 'brave' || source === 'mojeek' ? source : null;
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Generous, because a Common Crawl lookup is itself a multi-second request. */
export const maxDuration = 60;

/** Read a boolean from a query param or JSON body value. */
function readBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
  }
  return fallback;
}

/** Read a clamped integer from a query param or JSON body value. */
function readNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Turn the incoming request into validated `findLiveSite` options. */
async function readOptions(request: Request): Promise<StumbleOptions> {
  const { searchParams } = new URL(request.url);
  let body: Record<string, unknown> = {};

  if (request.method === 'POST') {
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      /* an empty body is fine: every option has a default */
    }
  }

  const requested = body.source ?? searchParams.get('source');
  const known: readonly Source[] = [
    'commoncrawl',
    'shortener',
    'fun',
    'webring',
    'subnet',
    'archive',
    'resurrection',
    'ia',
    'grimoire',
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
    'opendir',
    'infra',
    'shadow',
    'github',
    'brave',
    'mojeek',
    'obscura',
  ];
  const thisYear = new Date().getFullYear();
  const source: Source = known.find((candidate) => candidate === requested) ?? 'commoncrawl';

  return {
    source,
    randomness: readNumber(body.randomness ?? searchParams.get('randomness'), 35, 0, 100),
    blockErrors: readBool(body.blockErrors ?? searchParams.get('blockErrors'), true),
    blockParking: readBool(body.blockParking ?? searchParams.get('blockParking'), true),
    directoryOnly: readBool(body.directoryOnly ?? searchParams.get('directoryOnly'), false),
    subnet: String(body.subnet ?? searchParams.get('subnet') ?? '').trim(),
    archiveFrom: readNumber(body.archiveFrom ?? searchParams.get('archiveFrom'), 1996, 1996, thisYear),
    archiveTo: readNumber(body.archiveTo ?? searchParams.get('archiveTo'), 2005, 1996, thisYear),
    esoteric: readBool(body.esoteric ?? searchParams.get('esoteric'), false),
    deepen: readBool(body.deepen ?? searchParams.get('deepen'), false),
    embed: readBool(body.embed ?? searchParams.get('embed'), true),
  };
}

/**
 * The most useful thing we can say about a miss. `attempts` separates "the
 * index never answered" from "it answered and every candidate was rejected",
 * which are very different problems for the user.
 */
function errorFor(options: StumbleOptions, attempts: number): string {
  if (options.source === 'commoncrawl') {
    return attempts === 0
      ? 'the crawl index is unreachable right now — try again, or switch to CONSTRUCT RANDOM DOMAIN'
      : 'nothing in those crawl slices was usable — try again';
  }
  if (options.source === 'shortener') {
    return 'every slug we invented was already taken — try again';
  }
  if (options.source === 'fun') {
    return attempts === 0
      ? 'neither useless-web list could be reached — try again'
      : 'every silly site in that draw refused to be framed — try again';
  }
  if (options.source === 'webring') {
    return attempts === 0
      ? 'no webring could be reached right now — try again'
      : 'every neighbor in that draw refused to be framed — try again';
  }
  if (options.source === 'subnet') {
    return options.directoryOnly
      ? 'no open directory answered in that subnet — try again'
      : 'every address in that subnet was silent — try again, or name another baseline';
  }
  if (options.source === 'archive') {
    if (attempts === 0) {
      return 'the wayback index did not answer — it rate limits hard, so wait a moment and try again';
    }
    return options.esoteric
      ? 'nothing under those text roots would render — try again'
      : 'nothing in that stretch of the archive would render — try again, or widen the years';
  }
  if (options.source === 'resurrection') {
    if (attempts === 0) {
      return 'no ring could be reached — the directory may be down, and every ring in the draw came back empty; try again';
    }
    return 'every member of that ring has rotted away — try again for another circle';
  }
  if (options.source === 'ia') {
    return attempts === 0
      ? 'the internet archive metadata API did not answer — try again'
      : 'none of those records would open in the reader — try again';
  }
  if (options.source === 'grimoire') {
    return 'the grimoire corpus did not answer — try again';
  }
  // The live esoteric repositories share a shape: a known-good path on a real
  // occult archive, so a miss is nearly always the host itself.
  if (
    options.source === 'hermetics' ||
    options.source === 'alchemyweb' ||
    options.source === 'alchemylab' ||
    options.source === 'avesta' ||
    options.source === 'iapsop' ||
    options.source === 'yogabooks' ||
    options.source === 'thelema' ||
    options.source === 'kabbalah' ||
    options.source === 'tarot'
  ) {
    return attempts === 0
      ? 'that occult archive did not answer — try again'
      : 'every page in that draw refused to be framed — try again';
  }
  if (options.source === 'wayback') {
    return attempts === 0
      ? 'the archive did not answer — try again'
      : 'nothing under those occult sections would render — try again';
  }
  if (options.source === 'opendir') {
    return attempts === 0
      ? 'no route to a file server answered — the feeds and the crawl index may both be down; try again'
      : 'every server in that draw refused to show a file tree — try again';
  }
  if (options.source === 'infra') {
    return attempts === 0
      ? 'the address space was empty this time — every draw was either unknown to shodan or served no web port'
      : 'every address with a name attached refused to render — try again';
  }
  if (options.source === 'shadow') {
    return attempts === 0
      ? 'the catalogues did not answer — the archive, gutenberg and the ipfs gateway all stayed silent; try again'
      : 'every document in that draw refused to render — try again';
  }
  if (options.source === 'github') {
    return attempts === 0
      ? 'the search api returned nothing — it allows ten queries a minute, so wait a moment, or set GITHUB_TOKEN'
      : 'every repository in that draw failed to render — try again';
  }
  if (options.source === 'obscura') {
    if (!providerReady('brave') && !providerReady('mojeek')) {
      return 'OBSCURA has no engine to ask — set BRAVE_SEARCH_API_KEY or MOJEEK_API_KEY in .env.local and restart';
    }
    return attempts === 0
      ? 'no results came back from the engines — the keys may be rate limited or wrong'
      : 'nothing in that merged draw would render — try again';
  }
  const search = asSearchProvider(options.source);
  if (search) {
    const problem = providerProblem(search);
    if (problem) return `${PROVIDERS[search].label}: ${problem}`;
    return attempts === 0
      ? `no results came back from ${PROVIDERS[search].host} — the key may be rate limited or wrong`
      : `nothing in those search results would render — try again`;
  }
  if (options.deepen) {
    return attempts === 0
      ? 'nothing answered to deepen — try again'
      : 'every front door refused to open any further — try again, or turn the deep hunt off';
  }
  return options.directoryOnly
    ? 'no open directory turned up this time — try again'
    : 'no live site answered the door — try again';
}

async function stumble(request: Request): Promise<NextResponse> {
  const options = await readOptions(request);

  // Fail loudly and early when a search source has no key. Running the sweep
  // anyway would spend a minute returning "no live site" for a problem the user
  // can fix in ten seconds.
  // A baseline the scanner cannot read is worth saying out loud: silently
  // falling back to a known block would look like the address was ignored.
  if (options.source === 'subnet' && options.subnet && !parseBaseline(options.subnet)) {
    return NextResponse.json(
      {
        ok: false,
        error: `“${options.subnet}” is not an IPv4 address or block — try something like 104.131.0.0/16`,
      },
      { status: 400 },
    );
  }

  // A date range that runs backwards has to be said out loud: clamping it would
  // look like the years were ignored.
  const fromYear = options.archiveFrom ?? 1996;
  const toYear = options.archiveTo ?? 2005;
  if (options.source === 'archive' && fromYear > toYear) {
    return NextResponse.json(
      {
        ok: false,
        error: `the range ${fromYear}–${toYear} runs backwards — put the earlier year first`,
      },
      { status: 400 },
    );
  }

  const wanted = asSearchProvider(options.source);
  if (wanted) {
    const problem = providerProblem(wanted);
    if (problem) {
      return NextResponse.json({ ok: false, error: `${PROVIDERS[wanted].label}: ${problem}` }, { status: 400 });
    }
  }

  // OBSCURA needs at least one engine to merge. Saying so up front beats a
  // minute-long sweep that can only ever return "no live site".
  if (options.source === 'obscura' && !providerReady('brave') && !providerReady('mojeek')) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'OBSCURA needs a search key — set BRAVE_SEARCH_API_KEY or MOJEEK_API_KEY in .env.local and restart',
      },
      { status: 400 },
    );
  }

  const { site, attempts, ms, tally } = await findLiveSite(options);

  if (!site) {
    return NextResponse.json(
      {
        ok: false,
        error: errorFor(options, attempts),
        attempts,
        ms,
        tally,
      },
      { status: 404 },
    );
  }

  return NextResponse.json({
    ok: true,
    domain: site.domain,
    url: site.url,
    status: site.status,
    scheme: site.scheme,
    frameable: site.frameable,
    source: site.source,
    title: site.title ?? null,
    shortUrl: site.shortUrl ?? null,
    embedUrl: site.embedUrl ?? null,
    infra: site.infra ?? null,
    asset: site.asset ?? null,
    repo: site.repo ?? null,
    ring: site.ring ?? null,
    attempts,
    ms,
    tally,
  });
}

export async function GET(request: Request) {
  return stumble(request);
}

export async function POST(request: Request) {
  return stumble(request);
}
