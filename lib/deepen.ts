/**
 * deepen — the Deep Subdirectory Explorer.
 *
 * Every other source in the toolkit is happy to hand back a domain's front door.
 * A homepage is usually the least interesting page on a site: it is the one that
 * was designed, the one that is still maintained, and the one that a search
 * engine will always rank. The archaeology is behind it — `/archive/`, `/old/`,
 * `/gallery/`, the directory someone forgot to take down in 2011.
 *
 * `deepenToSubdirectory` takes any candidate URL and pushes it one step off the
 * front door, combining three strategies in a fixed order:
 *
 *   A. Crawler fallback   — fetch the page and read its own internal `<a href>`
 *                           links, picking a relative one at random.
 *   B. Common-word prober — if the page offers nothing, knock on a dictionary of
 *                           legacy folder names with `HEAD` and take whatever
 *                           answers 200 or 403.
 *   C. URL splitter       — if the candidate is *already* deep, slice its own
 *                           path and either go one folder deeper or one folder
 *                           higher (a file's parent directory counts as higher).
 *
 * Nothing here bypasses the ordinary gates: whatever the explorer returns is
 * still handed to the same DNS / HTTP / content checks as any other candidate.
 * A dead path is just a rejection. And nothing here is expensive unless it has
 * to be — a candidate that is already deep needs no network at all, because
 * strategy C is pure string work.
 */

/** How long one fetch may take before it is abandoned (ms). */
const REQUEST_TIMEOUT_MS = 6_000;
/** How many bytes of a page we are willing to read while looking for links. */
const MAX_HTML_BYTES = 96 * 1024;
/** How many paths strategy B probes at once. */
const PROBE_CONCURRENCY = 6;
/** How many probe hits are enough to stop knocking (the rest is wasted work). */
const PROBE_ENOUGH = 3;
/** The User-Agent we knock with. Some hosts 403 an empty agent. */
const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/**
 * The legacy/hidden directory dictionary. Deliberately the *boring* names — the
 * folders that accumulate by accident on a real web server rather than the ones
 * a designer would ever link to.
 */
export const PROBE_PATHS: readonly string[] = [
  'archive',
  'archives',
  'old',
  'old_site',
  'backup',
  'backups',
  'files',
  'file',
  'hidden',
  'secret',
  'cgi-bin',
  'private',
  'docs',
  'documents',
  'uploads',
  'upload',
  'media',
  'gallery',
  'images',
  'pages',
  'pub',
  'data',
  'misc',
  'stuff',
  'tmp',
  'test',
  'dev',
  'beta',
  'include',
  'lib',
  'src',
  'web',
  'site',
  'content',
  'assets',
  'static',
  'download',
  'downloads',
  'manual',
  'texts',
] as const;

/** Extensions that are assets rather than pages. A link to one is not a place. */
const ASSET_RE =
  /\.(css|js|mjs|json|png|jpe?g|gif|svg|webp|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|ogg|wav|avi|mov|zip|gz|tgz|bz2|7z|rar|exe|dmg|iso|swf|class)$/i;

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

/** Compare two hostnames, treating `www.` as noise. */
function sameHost(a: string, b: string): boolean {
  return a.toLowerCase().replace(/^www\./, '') === b.toLowerCase().replace(/^www\./, '');
}

/** Is this URL the root of its host — i.e. the front door? */
export function isRootUrl(url: string): boolean {
  try {
    return new URL(url).pathname.replace(/\/+$/, '') === '';
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------- strategy A */

/**
 * Every internal link on a page, as absolute URLs.
 *
 * A regex over `href` rather than a DOM parse: this only ever has to be good
 * enough to find *a* path to walk into, and it is running on arbitrary 2006
 * markup that a parser would reject. Same-host only — an outbound link is not a
 * subdirectory of this site.
 */
export function internalLinks(html: string, base: URL): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const re = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const href = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!href) continue;
    // Not navigations: fragments, scripts, schemes we cannot fetch.
    if (/^(#|mailto:|javascript:|tel:|data:|about:)/i.test(href)) continue;

    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    if (!sameHost(resolved.hostname, base.hostname)) continue;

    resolved.hash = '';
    const path = resolved.pathname.replace(/\/+$/, '');
    // The front door is exactly what we are trying to get away from.
    if (path === '') continue;
    // A stylesheet is not a place to stand.
    if (ASSET_RE.test(resolved.pathname)) continue;

    const key = resolved.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(key);
  }

  return found;
}

/* ------------------------------------------------------------- strategy B */

/** One `HEAD`, with a `GET` retry for servers that refuse `HEAD`. */
async function knocksOn(url: string): Promise<boolean> {
  const attempt = async (method: 'HEAD' | 'GET'): Promise<number | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method,
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'user-agent': USER_AGENT, accept: '*/*' },
      });
      // Never read the body: this is a door-knock, not a visit.
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return res.status;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const status = await attempt('HEAD');
  if (status === 405 || status === 501) return false;
  if (status === null) {
    const retry = await attempt('GET');
    return retry === 200 || retry === 403;
  }
  // 403 counts: the folder exists, it just will not show us. That is still a
  // discovered subdirectory, and it is the classic `/backup/` answer.
  return status === 200 || status === 403;
}

/** Knock on the dictionary until enough paths answer, then take one at random. */
async function probePaths(base: URL, random: () => number): Promise<string | null> {
  const candidates = [...PROBE_PATHS];
  shuffle(candidates, random);
  const accepted: string[] = [];
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < candidates.length && accepted.length < PROBE_ENOUGH) {
      const name = candidates[cursor];
      cursor += 1;
      const url = `${base.origin}/${name}/`;
      if (await knocksOn(url)) accepted.push(url);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(PROBE_CONCURRENCY, candidates.length) }, () => worker()),
  );

  return accepted.length > 0 ? pick(accepted, random) : null;
}

/* ------------------------------------------------------------- strategy C */

/**
 * Reshape a path we already have: one folder deeper, or one folder higher.
 *
 * "Higher" on a file means its parent directory, which is the move that turns
 * `/gallery/index.html` back into `/gallery/` — and from there the prober can
 * walk further in. Directory-ish URLs are a coin-flip between the two, so a
 * source that keeps returning the same deep page still drifts somewhere new.
 */
export function splitPath(base: URL, random: () => number): string | null {
  const segments = base.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  const last = segments[segments.length - 1];
  const looksLikeFile = /\.[a-z0-9]{1,8}$/i.test(last) && !ASSET_RE.test(last);

  let next: string[];
  if (looksLikeFile || random() < 0.5) {
    next = segments.slice(0, -1); // one folder higher
  } else {
    next = [...segments, pick(PROBE_PATHS, random)]; // one folder deeper
  }

  if (next.length === 0) return null; // collapsed to the front door; not useful
  const url = new URL(base.toString());
  url.pathname = `/${next.join('/')}/`;
  url.search = '';
  url.hash = '';
  return url.toString();
}

/* ---------------------------------------------------------------- the door */

/** Fetch a page's HTML, capped, or null if it will not come. */
async function fetchHtml(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*' },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return null;
    }

    const reader = res.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < MAX_HTML_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      size += value.byteLength;
    }
    try {
      await reader.cancel();
    } catch {
      /* already gone */
    }

    const out = new Uint8Array(Math.min(size, MAX_HTML_BYTES));
    let offset = 0;
    for (const chunk of chunks) {
      if (offset >= out.length) break;
      const room = out.length - offset;
      out.set(chunk.byteLength <= room ? chunk : chunk.subarray(0, room), offset);
      offset += Math.min(chunk.byteLength, room);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(out);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Push a candidate one step off the front door.
 *
 * Returns a URL that is deeper (or differently shaped) than the one handed in,
 * or `null` when there is nothing to be found — a page with no internal links
 * and a dictionary that answered nothing. The caller decides what to do with a
 * `null`; this function never throws and never blocks for long.
 */
export async function deepenToSubdirectory(
  baseUrl: string,
  options: { random?: () => number } = {},
): Promise<string | null> {
  const { random = Math.random } = options;

  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return null;
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') return null;
  base.hash = '';

  // Strategy C first: a path we already hold costs nothing to reshape, and it
  // keeps a sweep that draws deep URLs from drifting back to front doors.
  if (!isRootUrl(base.toString())) {
    const reshaped = splitPath(base, random);
    if (reshaped) return reshaped;
  }

  // Strategy A: read the page and trust its own navigation.
  let html = await fetchHtml(base.toString());
  // Plenty of the sites worth digging through never got a certificate. If the
  // https door did not open, try the other one before giving up — otherwise the
  // deep hunt would quietly reject every http-only host it drew.
  if (!html && base.protocol === 'https:') {
    const plain = new URL(base.toString());
    plain.protocol = 'http:';
    html = await fetchHtml(plain.toString());
    if (html) base = plain;
  }

  if (html) {
    const links = internalLinks(html, base);
    if (links.length > 0) return pick(links, random);
  }

  // Strategy B: nothing worth following, so start knocking.
  return probePaths(base, random);
}
