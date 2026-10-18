/**
 * github — the GitHub source.
 *
 * The web archaeology idea, applied to the place where the web's source code
 * ended up. GitHub holds the dotfiles of strangers, the emulators for machines
 * that no longer boot, the archives of manuals nobody hosts any more, the
 * half-finished toolkits of hobbyists who stopped in 2014 — hundreds of millions
 * of public repositories, almost none of which will ever be linked to from
 * anywhere you would think to look.
 *
 * The draw is deliberately blind. A concept is picked from a hardcoded list of
 * developer, archive and hobbyist words, a *search shape* is picked with it
 * (a bare keyword, `in:name`, `in:readme`, or a `topic:`), and a page number is
 * drawn inside GitHub's thousand-result window — so the same concept does not
 * keep returning the same famous repository. One query asks for a hundred
 * results and the batch is drawn from those, shuffled, so a single request serves
 * many sweeps. That economy is not an optimisation, it is a requirement: the
 * search API allows ten unauthenticated requests *per minute*, and a naive
 * one-request-per-sweep design would spend the whole allowance in ten seconds.
 * Setting `GITHUB_TOKEN` raises that ceiling.
 *
 * **What renders.** GitHub refuses to be framed — `github.com` sends
 * `X-Frame-Options: deny` and `frame-ancestors 'none'`, and so does
 * `raw.githubusercontent.com`, so neither the repository page nor the raw files
 * can ever appear in the canvas. What *can* is jsDelivr, the CDN that mirrors
 * public repositories and serves a browseable file listing at
 * `cdn.jsdelivr.net/gh/<owner>/<repo>@<branch>/` with no frame policy at all.
 * So the canvas shows the repository's file tree and the URL bar keeps the
 * repository's own address — the same split the archive source uses between the
 * page as it was and the replay that renders (see `LiveSite.embedUrl`), and the
 * reason `checkGitHub` exists.
 */

/** How long the drawn buffer is trusted (ms). */
const BUFFER_TTL_MS = 3 * 60 * 1000;
/**
 * Minimum gap between two search queries (ms).
 *
 * The unauthenticated search API allows ten requests a minute, so one every six
 * seconds is the honest pace. A token triples the allowance, but the gap is kept
 * anyway: the buffer means queries are rare, and being slow here costs nothing.
 */
const MIN_QUERY_INTERVAL_MS = 6_500;
/** How long to stop asking after the API says no (ms). */
const COOLDOWN_MS = 60_000;
/** How long one request may take before it is abandoned (ms). */
const REQUEST_TIMEOUT_MS = 15_000;
/** Results per query. Big, because queries are the scarce thing. */
const PER_QUERY = 100;

const USER_AGENT = 'wwhatever/0.1 (+https://github.com/wwwhatever)';

/** Base URLs, overridable so a fixture can stand in for a test. */
const GITHUB_API = (process.env.GITHUB_API ?? 'https://api.github.com').replace(/\/$/, '');
const JSDELIVR_ROOT = (process.env.JSDELIVR_ROOT ?? 'https://cdn.jsdelivr.net/gh').replace(
  /\/$/,
  '',
);
/** Optional: a token raises the search allowance from ten a minute to thirty. */
const GITHUB_TOKEN = process.env.GITHUB_TOKEN ?? '';

/**
 * The hardcoded concepts the draw is seeded from.
 *
 * Developer, archive and hobbyist words — the vocabulary of the niche project
 * rather than the famous one. `dotfiles` finds a stranger's configuration,
 * `emulator` finds a machine that no longer exists, `manual` finds a scanned
 * book that survived as a repository.
 */
export const GITHUB_CONCEPTS: readonly string[] = [
  'dotfiles',
  'awesome-list',
  'vintage',
  'scraping',
  'emulator',
  'archive',
  'parser',
  'notes',
  'toolkit',
  'retro',
  'cli',
  'tui',
  'converter',
  'z80',
  '6502',
  'commodore',
  'amiga',
  'atari',
  'bbc-micro',
  'text-adventure',
  'roguelike',
  'demoscene',
  'abandonware',
  'manual',
  'cookbook',
  'cheatsheet',
  'ascii-art',
  'firmware',
  'self-hosted',
  'homelab',
  'zettelkasten',
  'flashcard',
  'crawler',
  'minifier',
  'obfuscator',
  'scraper',
  'graphviz',
  'screenshot',
  'keyboard',
  'static-site',
  'markdown',
  'wiki',
  'bot',
  'inventory',
  'ledger',
  'transcription',
  'ocr',
  'photogrammetry',
  'cartridge',
  'floppy',
  'mainframe',
  'cobol',
  'fortran',
  'lisp',
  'forth',
  'assembler',
  'terminal',
  'glyphs',
  'typewriter',
  'microfiche',
];

/**
 * The shapes a query can take.
 *
 * The same concept means something different in each: `emulator` on its own is
 * a relevance search, `emulator in:name` finds repositories *called* that,
 * `emulator in:readme` finds the ones that merely mention it, and `topic:emulator`
 * finds the ones that said so out loud. Picking one at random is most of what
 * keeps a small word list from returning a predictable handful of repositories.
 */
const QUERY_SHAPES: readonly ((concept: string) => string)[] = [
  (concept) => concept,
  (concept) => `${concept} in:name`,
  (concept) => `${concept} in:readme`,
  (concept) => `topic:${concept}`,
];

/** The largest page GitHub will answer for with `per_page=100` (1000 results). */
const MAX_PAGE = 10;

/**
 * A repository, unpacked.
 *
 * The payload the request asked for — name, owner, description, primary
 * language, and the canonical `html_url` — plus the two numbers that say whether
 * a project is alive or a ruin.
 */
export interface RepoInfo {
  /** `owner/name`, the short form GitHub uses. */
  fullName: string;
  owner: string;
  name: string;
  description: string | null;
  language: string | null;
  /** The repository's own address on github.com. */
  htmlUrl: string;
  /** Stars, as a rough measure of whether anyone ever found it. */
  stars: number;
  /** When it was last pushed to, as an ISO date. */
  pushedAt: string | null;
  /** Abandoned by its owner, and all the more interesting for it. */
  archived: boolean;
}

/** One draw: the repository, and where the canvas can actually load it. */
export interface RepoDraw {
  repo: RepoInfo;
  /** The jsDelivr file listing — the only surface of a repo that frames. */
  embedUrl: string;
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

/** Read a string field off an unknown object. */
function str(value: unknown, key: string): string | null {
  if (!value || typeof value !== 'object') return null;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === 'string' ? found : null;
}

/** Read a number field off an unknown object. */
function num(value: unknown, key: string): number {
  if (!value || typeof value !== 'object') return 0;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === 'number' && Number.isFinite(found) ? found : 0;
}

/** Read a boolean field off an unknown object. */
function bool(value: unknown, key: string): boolean {
  if (!value || typeof value !== 'object') return false;
  return (value as Record<string, unknown>)[key] === true;
}

/** Where the canvas loads a repository from. */
export function jsdelivrUrl(fullName: string, branch: string): string {
  return `${JSDELIVR_ROOT}/${fullName}@${branch}/`;
}

/** Turn one search result into a draw, or null if it is not usable. */
function toDraw(item: unknown): RepoDraw | null {
  const fullName = str(item, 'full_name');
  const htmlUrl = str(item, 'html_url');
  if (!fullName || !htmlUrl) return null;
  // A repository with no files is a repository with nothing to look at, and
  // jsDelivr answers 404 for it.
  if (num(item, 'size') <= 0) return null;
  if (bool(item, 'fork')) return null;
  // No language *and* no description means there is nothing to read and nothing
  // to show — the shape of an automated or throwaway repository. Search is full
  // of them, and a hundred results can afford to skip them.
  if (!str(item, 'language') && !str(item, 'description')) return null;

  // The API nests the login one level down, in `owner.login`.
  const owner =
    str(item && typeof item === 'object' ? (item as Record<string, unknown>).owner : null, 'login') ??
    fullName.split('/')[0];
  const branch = str(item, 'default_branch') ?? 'main';

  return {
    repo: {
      fullName,
      owner,
      name: str(item, 'name') ?? fullName.split('/')[1] ?? fullName,
      description: str(item, 'description'),
      language: str(item, 'language'),
      htmlUrl,
      stars: num(item, 'stargazers_count'),
      pushedAt: str(item, 'pushed_at'),
      archived: bool(item, 'archived'),
    },
    embedUrl: jsdelivrUrl(fullName, branch),
  };
}

/** The drawn-from buffer, keyed by the query it came from. */
const buffers = new Map<string, { draws: RepoDraw[]; at: number }>();

/** Promise-chain gate, so two batches never query the API at once. */
let gate: Promise<void> = Promise.resolve();
let lastCallAt = 0;
/**
 * When the API says "later", this is how much later. Both limits are hard —
 * ten search queries a minute — so the polite thing is to stop asking rather
 * than to keep trying and lengthen the penalty. The buffer covers the gap.
 */
let blockedUntil = 0;

/** Wait until the API may be called again. */
async function pace(): Promise<void> {
  const previous = gate;
  const mine = previous.then(async () => {
    const wait = MIN_QUERY_INTERVAL_MS - (Date.now() - lastCallAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCallAt = Date.now();
  });
  gate = mine.catch(() => undefined);
  await mine;
}

/** One search query. Returns whatever usable draws it found. */
async function queryRepos(query: string, page: number, sort: string | null): Promise<RepoDraw[]> {
  if (Date.now() < blockedUntil) return [];

  const params = new URLSearchParams({
    q: query,
    per_page: String(PER_QUERY),
    page: String(page),
  });
  if (sort) {
    params.set('sort', sort);
    params.set('order', 'desc');
  }

  await pace();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      'user-agent': USER_AGENT,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    };
    if (GITHUB_TOKEN) headers.authorization = `Bearer ${GITHUB_TOKEN}`;

    const res = await fetch(`${GITHUB_API}/search/repositories?${params}`, {
      signal: controller.signal,
      headers,
    });

    if (!res.ok) {
      // 403 and 429 are the rate limiter, not a bad query. The reset header
      // says when to come back; a minute is the floor.
      if (res.status === 403 || res.status === 429) {
        const retry = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
        const reset = Number.parseInt(res.headers.get('x-ratelimit-reset') ?? '', 10);
        const until = Number.isFinite(retry)
          ? Date.now() + retry * 1_000
          : Number.isFinite(reset)
            ? reset * 1_000
            : Date.now() + COOLDOWN_MS;
        blockedUntil = Math.max(blockedUntil, until);
      }
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return [];
    }

    const json = (await res.json()) as unknown;
    const items =
      json && typeof json === 'object'
        ? (json as Record<string, unknown>).items
        : undefined;
    if (!Array.isArray(items)) return [];

    const draws: RepoDraw[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const draw = toDraw(item);
      if (!draw || seen.has(draw.repo.fullName)) continue;
      seen.add(draw.repo.fullName);
      draws.push(draw);
    }
    return draws;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** A fresh set of repositories, from a random concept, shape, sort and page. */
async function refill(random: () => number): Promise<{ key: string; draws: RepoDraw[] }> {
  const concept = pick(GITHUB_CONCEPTS, random);
  const shape = pick(QUERY_SHAPES, random);
  // Ask for closed forks only: a fork is somebody else's repository with a
  // different name on it, which is the opposite of finding something.
  const query = `${shape(concept)} fork:false`;
  const page = 1 + Math.floor(random() * MAX_PAGE);
  // `sort=updated` finds what is alive; no sort at all is GitHub's relevance
  // ranking, which finds what the concept is *about*. Both are useful, and the
  // coin toss between them is another axis of unpredictability.
  const sort = random() < 0.5 ? 'updated' : null;

  const draws = await queryRepos(query, page, sort);
  return { key: `${query}|${page}|${sort ?? 'best'}`, draws };
}

/**
 * Up to `count` repositories, drawn blind.
 *
 * Served from a buffer keyed by the query that produced it, the same economy the
 * archive and search sources use and for a sharper reason: the search API allows
 * ten requests a minute, so a hundred-result query has to serve many sweeps or
 * the source spends its whole allowance in seconds. A batch consumes a handful
 * and the rest stays cached.
 */
export async function randomRepos(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<RepoDraw[]> {
  const { random = Math.random, count = 12 } = options;

  // Reuse whatever a previous query left over before spending another request,
  // and drop any buffer that has gone stale on the way past.
  let key: string | null = null;
  let pool: RepoDraw[] = [];
  let stamp = 0;
  for (const [bufferedKey, buffered] of buffers) {
    if (Date.now() - buffered.at > BUFFER_TTL_MS || buffered.draws.length === 0) {
      buffers.delete(bufferedKey);
      continue;
    }
    key = bufferedKey;
    pool = buffered.draws;
    stamp = buffered.at;
    break;
  }

  // Refill only when the buffer is nearly dry. The handful of leftovers is
  // discarded rather than merged: a fresh query returns a hundred, so carrying
  // four stale draws across keys buys nothing and muddles the bookkeeping.
  if (pool.length < Math.max(8, count)) {
    const fresh = await refill(random);
    // Only cache a real answer: caching a rate-limit miss would retire the
    // source for the whole TTL because of one bad minute at the API.
    if (fresh.draws.length > 0) {
      key = fresh.key;
      pool = fresh.draws;
      stamp = Date.now();
      buffers.set(key, { draws: pool, at: stamp });
    }
  }

  if (pool.length === 0 || key === null) return [];

  shuffle(pool, random);
  const picked = pool.slice(0, count);
  const leftover = pool.slice(count);

  // What is left stays cached under the key it was gathered for, and the entry
  // is dropped once it is drained.
  if (leftover.length > 0) buffers.set(key, { draws: leftover, at: stamp || Date.now() });
  else buffers.delete(key);

  return picked;
}
