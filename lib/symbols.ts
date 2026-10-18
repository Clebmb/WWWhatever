/**
 * symbols — the Symbol Search: finding the pages the unusual characters live on.
 *
 * Some of the web is written in characters that are not words. Mathematical
 * notation, box-drawing tables, dingbats, occult sigils, astrological glyphs,
 * kaomoji, ASCII art, the uncommon punctuation nobody's keyboard has — these are
 * marks, not language, and the ordinary search box does not know what to do with
 * them: type a run of them into a small index and it answers with nothing at all.
 *
 * So this tool searches twice. First it composes a *combination* out of the
 * chosen families of symbols — the thing a person would actually want to ask
 * about — and puts it to the engines that will still take it, Brave among them.
 * Then, because a symbol query mostly surfaces the collectors rather than the
 * collections, it takes every address it found, fetches each page, and counts how
 * densely that page is written in the symbols it is looking for. What comes back
 * is ranked by that density: the pages where the marks actually cluster.
 *
 * The counting is deliberately fussy. A family's *composition* alphabet and its
 * *scoring* alphabet are not the same string: a kaomoji contains `o`, `.` and `*`
 * as much as it contains `◕` and `‿`, and counting those would make every page on
 * the web a symbol page. So each family carries a curated set of *marks* — only
 * the characters that actually signal the family — and ASCII art, whose marks are
 * arrangements rather than characters, is scored by matching its patterns.
 *
 * Each family also carries a few archives known to be full of it, so a search
 * still lands somewhere real when no engine will take a query made of glyphs.
 * Those are seeds, not answers: they are fetched and scored exactly like
 * everything the engines returned.
 *
 * Report-only: it reads public pages. It never sends a symbol anywhere.
 *
 * Server-only: it queries the search APIs and reads their keys from the
 * environment.
 */

import type { SymbolFamily, SymbolOutcome, SymbolPage } from './hunt';
import { providerReady, searchRawQuery } from './searchapi';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** How long the whole hunt may run. */
const DEADLINE_MS = 35_000;
/** How many pages to fetch and score. */
const MAX_CANDIDATES = 28;
/** Pages fetched at once. */
const FETCH_CONCURRENCY = 8;
/** A page that will not answer inside this is not worth scoring. */
const PAGE_TIMEOUT_MS = 7_000;
/** Only the first stretch of a page is scored — enough to judge the dress. */
const MAX_TEXT = 400_000;
/** A page must hold at least this many requested marks to be worth showing. */
const MIN_TOTAL = 3;
/** How many scored pages to hand back. */
const MAX_RESULTS = 24;
/** A matched ASCII-art pattern counts as this many marks. */
const PATTERN_WEIGHT = 3;

/** One family of unusual characters. */
interface Family {
  id: SymbolFamily;
  label: string;
  /** The characters the family can *compose* a combination from. */
  chars: string;
  /**
   * The characters that actually *score* the family — the distinctive marks,
   * with the ordinary ASCII a glyph happens to drag along stripped out. Defaults
   * to `chars` when the whole set is already unusual.
   */
  marks?: string;
  /** Arrangements to match instead of characters (ASCII art and emoticons). */
  patterns?: readonly string[];
  /**
   * The shortest run of marks that counts. Above 1, a stray glyph does not score
   * the family — only a genuine unbroken stretch of it does, which is how ASCII
   * art is told apart from ordinary punctuation.
   */
  minRun?: number;
  /** Recognisable combinations to search for, when the draw lands on this family. */
  combos: readonly string[];
  /** Archives known to be full of the family, so a search never comes back empty. */
  seeds: readonly string[];
}

/**
 * The families, in the order the tool lists them.
 *
 * Each carries the glyphs themselves (to compose and to score), a couple of
 * combinations a person would recognise, and the archives that hold the family in
 * bulk. The seeds are deliberately the *boring* ones — the Wikipedia article for
 * the Unicode block, the copy-paste tables, the art catalogues — because their
 * job is to guarantee the hunt touches something real; the engines are what make
 * it a search.
 */
const FAMILIES: readonly Family[] = [
  {
    id: 'math',
    label: 'MATHEMATICAL NOTATION',
    chars: '∀∂∃∅∆∇∈∉∋∏∑−∗√∝∞∠∧∨∩∪∫∴∵∼≃≅≈≠≡≤≥≪≫⊂⊃⊆⊇⊕⊖⊗⊘⊙⊥⋅⋮⋯⌈⌉⌊⌋⌐⌙∓∔∖∣∥∦',
    combos: ['∀x∈ℝ', '∅∆∇∈∉', '∑∏∫√∞', '⊂⊃⊆⊇⊕⊗'],
    seeds: [
      'https://en.wikipedia.org/wiki/List_of_mathematical_symbols',
      'https://en.wikipedia.org/wiki/Mathematical_operators_and_symbols_in_Unicode',
      'https://www.compart.com/en/unicode/block/U%2B2200',
    ],
  },
  {
    id: 'arrows',
    label: 'ARROWS & DIRECTIONS',
    chars: '←↑→↓↔↕⇐⇑⇒⇓⇔⇕↖↗↘↙↩↪↺↻⟵⟶⟹⟸⇄⇅⇆⇇⇈⇉⇊⇋⇌↜↝↞↠↢↣↦↤↥↧↨➔➜➝➞➟➠➡➢➣➤➥➦➧',
    combos: ['←↑→↓↔↕', '⇒⇔⇐⇑⇓', '➔➜➝➡', '↺↻⟵⟶'],
    seeds: [
      'https://en.wikipedia.org/wiki/Arrow_(symbol)',
      'https://www.alt-codes.net/arrow_alt_codes.php',
      'https://www.compart.com/en/unicode/block/U%2B2190',
    ],
  },
  {
    id: 'geometric',
    label: 'GEOMETRIC SHAPES',
    chars: '■□▪▫▬▲▼◆◇○●◘◙◜◝◞◟◠◡◦◧◨◩◪◫◬◭◮◯⌂⌑⌒◈◉◊◌◍◎◐◑◒◓◔◕◖◗',
    combos: ['▲▼◆◇○●', '◈◉◎◐◑', '■□▪▫▬'],
    seeds: [
      'https://en.wikipedia.org/wiki/Geometric_Shapes',
      'https://www.alt-codes.net/geometric-shapes',
      'https://www.compart.com/en/unicode/block/U%2B25A0',
    ],
  },
  {
    id: 'box',
    label: 'BOX DRAWING',
    chars: '─│┌┐└┘├┤┬┴┼═║╔╗╚╝╠╣╦╩╬╪╫╒╓╕╖╘╙╛╜╞╟╡╢╤╥╧╨╴╵╶╷╸╹╺╻╼╽╾╿',
    combos: ['┌─┐││└─┘', '╔═╗║╚╝', '├┤┬┴┼', '╒╓╕╖╘╙╛╜'],
    seeds: [
      'https://en.wikipedia.org/wiki/Box-drawing_character',
      'https://www.compart.com/en/unicode/block/U%2B2500',
    ],
  },
  {
    id: 'dingbats',
    label: 'DINGBATS',
    chars: '✁✂✃✄✆✇✈✉✌✍✎✏✓✔✕✖✗✘✙✚✛✜✝✞✟✠✡✢✣✤✥✦✧✩✪✫✬✭✮✯✰✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿',
    combos: ['✦✧✩✪✫', '✈✉✌✍✎', '✓✔✕✖✗✘', '❀✿✾✽✼'],
    seeds: [
      'https://en.wikipedia.org/wiki/Dingbats_(Unicode_block)',
      'https://www.compart.com/en/unicode/block/U%2B2700',
    ],
  },
  {
    id: 'occult',
    label: 'OCCULT SIGILS',
    marks: '⛤⛥⛦⛧⛨⛩☯☮☥☨☩☪☫☬☭☠⚚⚛⚜⚝⚞⚟♰♱✙✚✛✝✞✟♁♃♇☿♀♂⯓⯔⯕⯖卐卍',
    chars: '⛤⛥⛦⛧⛨⛩☯☮☥☨☩☪☫☬☭☠⚚⚛⚜⚝⚞⚟♰♱✙✚✛✝✞✟♁♃♇☿♀♂⯓⯔⯕⯖卐卍',
    combos: ['⛤⛥⛦⛧', '☯☮☥☨', '⚚⚛⚜⚝', '♰♱✙✚'],
    seeds: [
      'https://en.wikipedia.org/wiki/Alchemical_symbol',
      'https://www.symbols.com/',
      'https://en.wikipedia.org/wiki/Sigil',
    ],
  },
  {
    id: 'astro',
    label: 'ASTROLOGY & PLANETS',
    chars: '☉☽☾♈♉♊♋♌♍♎♏♐♑♒♓♄♅♆♇☿♀♂♁⊕⊖⊗⚹⯓⯔⯕⯖⯗⯘',
    combos: ['☉☽☾♄♅♆', '♈♉♊♋♌♍', '♎♏♐♑♒♓', '☿♀♂⊕'],
    seeds: [
      'https://en.wikipedia.org/wiki/Astrological_symbols',
      'https://www.piliapp.com/symbol/zodiac/',
      'https://en.wikipedia.org/wiki/Planet_symbols',
    ],
  },
  {
    id: 'kaomoji',
    label: 'EMOTICONS & KAOMOJI',
    chars: "¯\\_(ツ)_/¯ ಠ_ಠ (╯°□°)╯︵ ┻━┻ (ﾉ◕ヮ◕)ﾉ*:･ﾟ✧ ☆*:.｡.o(≧▽≦)o.｡.:*☆ ヽ༼ຈل͜ຈ༽ﾉ ( ͡° ͜ʖ ͡°)",
    // Only the marks that *mean* kaomoji — the CJK strokes, the arcs, the
    // shading. The `o`, `.`, `*` and `_` that glue them together appear on every
    // page on the web and would count every one of them as a symbol page.
    marks: 'ツಠ╯□╰︵┻━┻づ｡◕‿‿◕ﾉヮ✧☆≧▽≦ヽ༼ຈل͜ຈ༽¯°ʖ͜͡⊙°̥',
    combos: ['( ͡° ͜ʖ ͡°)', '¯\\_(ツ)_/¯', '(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧', '(╯°□°)╯︵ ┻━┻', 'ಠ_ಠ', 'ヽ༼ຈل͜ຈ༽ﾉ'],
    seeds: [
      'https://textfac.es/',
      'https://www.piliapp.com/emoticon/lenny-face/',
      'https://fsymbols.com/emoticons/',
    ],
  },
  {
    id: 'ascii',
    label: 'ASCII ART',
    chars: '\\/|_-~^.,;:`\'"()[]{}<>=+',
    // Art is not one character but a stretch of them, so it scores only on runs
    // of the marks that make art — slashes, pipes, underscores, tildes — of at
    // least three. A stray `/` in prose counts for nothing.
    marks: '\\/|_~^',
    minRun: 3,
    patterns: [
      '(o.o)',
      '=^..^=',
      '(^_^)',
      '(^.^)',
      '\\m/',
      '\\o/',
      '^_^',
      '-_-',
      'T_T',
      '>_<',
      'o.O',
      'O.o',
      ':)',
      ':D',
      ';)',
      '<3',
      ':(',
      '¯\\_(ツ)_/¯',
      '<(^_^)>',
      '=^_^=',
    ],
    combos: ['(o.o)', '=^..^=', '<(^_^)>', '\\m/', '\\(^o^)/'],
    seeds: [
      'https://www.asciiart.eu/',
      'https://ascii.co.uk/art',
      'https://en.wikipedia.org/wiki/ASCII_art',
    ],
  },
  {
    id: 'punctuation',
    label: 'UNCOMMON PUNCTUATION',
    chars: '⁂†‡‽⁇⁈⁉※‼‥…′″‴‵‶‷‸‹›«»„‟❝❞❠¶§⸮ⸯ⁜⁝⁞⌘⌥⌦⌫⎈⎋⁁⁂⁃⁇',
    combos: ['⁂†‡‽', '‹›«»„‟', '❝❞❠⁜', '¶§⸮'],
    seeds: [
      'https://en.wikipedia.org/wiki/List_of_Unicode_characters',
      'https://en.wikipedia.org/wiki/Punctuation',
      'https://www.compart.com/en/unicode/block/U%2B2000',
    ],
  },
  {
    id: 'runic',
    label: 'RUNES',
    chars: 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚻᚾᛁᛃᛇᛈᛉᛊᛋᛏᛒᛖᛗᛚᛜᛞᛟᛥᛦᛧᛨᛩᛪ᛫᛬᛭',
    combos: ['ᚠᚢᚦᚨᚱᚲ', 'ᛁᛃᛇᛈᛉᛊ', 'ᛏᛒᛖᛗᛚᛜ', 'ᚦᚱᛁᛊ'],
    seeds: [
      'https://en.wikipedia.org/wiki/Runic_(Unicode_block)',
      'https://en.wikipedia.org/wiki/Runes',
    ],
  },
];

/** The family table, keyed by id. */
const FAMILY_BY_ID = new Map(FAMILIES.map((family) => [family.id, family]));

/** The characters that score a family: its marks, or its whole alphabet. */
function marksOf(family: Family): string {
  return family.marks ?? family.chars;
}

/** Mark lookup sets, built once per family. */
const MARK_SETS: Record<string, Set<string>> = Object.fromEntries(
  FAMILIES.map((family) => [family.id, new Set([...marksOf(family)])]),
);

/** The families the tool offers, in order. */
export function symbolFamilies(): readonly SymbolFamily[] {
  return FAMILIES.map((family) => family.id);
}

/**
 * Compose a combination out of the chosen families.
 *
 * One or two families are drawn and each contributes either one of its own
 * recognisable combinations or a fresh run of its glyphs. That is the "search
 * combinations of unusual symbols" half in its plainest form: the query is made
 * of the marks themselves, so it is the combinatorics of the symbol space being
 * explored, not a word list.
 */
function compose(families: SymbolFamily[], random: () => number): string {
  const pool = families
    .map((id) => FAMILY_BY_ID.get(id))
    .filter((family): family is Family => family !== undefined);
  if (pool.length === 0) return '( ͡° ͜ʖ ͡°)';

  const count = Math.min(pool.length, 1 + Math.floor(random() * 2));
  const chosen: Family[] = [];
  for (let i = 0; i < count; i += 1) {
    const family = pool[Math.floor(random() * pool.length) % pool.length];
    if (family && !chosen.includes(family)) chosen.push(family);
  }

  const parts: string[] = [];
  for (const family of chosen.length > 0 ? chosen : [pool[0]]) {
    if (random() < 0.6 && family.combos.length > 0) {
      parts.push(family.combos[Math.floor(random() * family.combos.length)]!);
    } else {
      const glyphs = [...family.chars];
      const run: string[] = [];
      const length = 3 + Math.floor(random() * 3);
      for (let i = 0; i < length; i += 1) {
        run.push(glyphs[Math.floor(random() * glyphs.length)] ?? '✦');
      }
      parts.push(run.join(''));
    }
  }
  return parts.join(' ');
}

/* ------------------------------------------------------------------ network */

async function getText(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*;q=0.5' },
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

/** Strip a page down to readable text: no scripts, no styles, no tags. */
function readable(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/* --------------------------------------------------------------- collecting */

interface Candidate {
  url: string;
  title: string | null;
  via: string;
}

/** A scored page, carrying the density the ranking sorts on. */
interface ScoredPage extends SymbolPage {
  density: number;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function absolute(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Gather candidate pages for one combination.
 *
 * The engines that will take a symbol query come first — Brave can be asked, and
 * Mojeek when it has a key — but they are only as good as their willingness to
 * index a run of glyphs, which is uneven. So every chosen family also contributes
 * its own archives, which are known to be full of it, and those are what keep the
 * hunt from returning nothing at all. Everything gathered is scored the same way;
 * nothing is trusted for having come from a seed.
 */
async function collect(
  query: string,
  families: SymbolFamily[],
  random: () => number,
): Promise<{ candidates: Candidate[]; engines: string[] }> {
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  const engines: string[] = [];

  const push = (raw: string, title: string | null, via: string): void => {
    const url = absolute(raw);
    if (!url) return;
    const host = hostOf(url);
    if (seen.has(host)) return;
    seen.add(host);
    candidates.push({ url, title, via });
  };

  // The engine half. Paced by the shared gate, and soft on every failure.
  const providers = (['brave', 'mojeek'] as const).filter(providerReady);
  const engineUrls = await Promise.all(
    providers.map(async (provider) => ({
      provider,
      urls: await searchRawQuery({ provider, query, random }).catch(() => []),
    })),
  );
  for (const answer of engineUrls) {
    if (answer.urls.length > 0) engines.push(answer.provider);
    for (const url of answer.urls) push(url, null, answer.provider);
  }

  // The archive half: each chosen family's own known-full-of-it pages.
  const chosenFamilies = families
    .map((id) => FAMILY_BY_ID.get(id))
    .filter((family): family is Family => family !== undefined);
  for (const family of chosenFamilies) {
    for (const seed of family.seeds) push(seed, family.label, 'archive');
  }

  return { candidates: candidates.slice(0, MAX_CANDIDATES), engines };
}

/* ---------------------------------------------------------------- the score */

/** Count non-overlapping occurrences of each pattern, summed. */
function countPatterns(text: string, patterns: readonly string[]): { total: number; first: string | null } {
  let total = 0;
  let first: string | null = null;
  for (const pattern of patterns) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(pattern, from);
      if (at < 0) break;
      total += 1;
      if (first === null) first = pattern;
      from = at + pattern.length;
    }
  }
  return { total, first };
}

/**
 * Score one page against the chosen families.
 *
 * Characters count only when they are in a family's *marks* — the distinctive
 * glyphs — so ordinary prose scores nothing. ASCII art, whose marks are
 * arrangements, contributes its matched patterns instead, weighted so a few real
 * emoticons outweigh a page that merely happens to hold a stray glyph. The sample
 * is the longest unbroken run of marks on the page: the proof, in the page's own
 * hand, that it is written in these symbols.
 */
/** Escape the characters that mean something inside a regex character class. */
function classEscape(chars: string): string {
  return chars.replace(/[\^\]\\[-]/g, '\\$&');
}

function score(
  text: string,
  families: SymbolFamily[],
): { total: number; counts: { family: SymbolFamily; count: number }[]; sample: string } {
  const counts = new Map<SymbolFamily, number>();
  for (const family of families) counts.set(family, 0);

  // Three ways of scoring, decided by the family: single glyphs, unbroken runs of
  // glyphs, or arrangements. Most families are the first; ASCII art is the other
  // two at once.
  const simple = new Set<string>();
  const runs: Family[] = [];
  const patternFamilies: Family[] = [];
  for (const id of families) {
    const family = FAMILY_BY_ID.get(id);
    if (!family) continue;
    if (family.patterns && family.patterns.length > 0) patternFamilies.push(family);
    if ((family.minRun ?? 1) > 1) runs.push(family);
    else for (const char of MARK_SETS[id] ?? []) simple.add(char);
  }

  let total = 0;
  let best = '';

  // Single-character families: an ordinary density count over the page.
  if (simple.size > 0) {
    let run = '';
    for (const char of text) {
      if (simple.has(char)) {
        total += 1;
        run += char;
        if (run.length > best.length) best = run;
        for (const id of families) {
          if ((FAMILY_BY_ID.get(id)?.minRun ?? 1) === 1 && MARK_SETS[id]?.has(char)) {
            counts.set(id, (counts.get(id) ?? 0) + 1);
          }
        }
        if (run.length > 160) break;
      } else {
        run = '';
      }
      if (total > 20_000) break;
    }
  }

  // Run families (ASCII art): only an unbroken stretch of the marks counts, so a
  // stray slash in prose scores nothing while `\_/` and `~~~~~` do.
  for (const family of runs) {
    const min = family.minRun ?? 2;
    const re = new RegExp(`[${classEscape(marksOf(family))}]{${min},}`, 'g');
    let match: RegExpExecArray | null;
    let guard = 0;
    while ((match = re.exec(text)) !== null && guard < 5_000) {
      guard += 1;
      total += match[0].length;
      counts.set(family.id, (counts.get(family.id) ?? 0) + match[0].length);
      if (match[0].length > best.length) best = match[0];
      if (match[0].length === 0) re.lastIndex += 1;
    }
  }

  // Pattern families: arrangements rather than characters.
  let firstPattern: string | null = null;
  for (const family of patternFamilies) {
    const { total: hits, first } = countPatterns(text, family.patterns!);
    if (hits > 0) {
      const weighted = hits * PATTERN_WEIGHT;
      total += weighted;
      counts.set(family.id, (counts.get(family.id) ?? 0) + weighted);
      if (firstPattern === null) firstPattern = first;
    }
  }

  const found = [...counts.entries()]
    .filter(([, count]) => count > 0)
    .map(([family, count]) => ({ family, count }))
    .sort((a, b) => b.count - a.count);

  // A page found only by its arrangements has no character run to show; name the
  // pattern that caught it instead, so the row still proves itself.
  const sample = best.length >= 2 ? best : (firstPattern ?? best);

  return { total, counts: found, sample };
}

/* ------------------------------------------------------------------- the hunt */

export async function searchSymbols(options: {
  mode?: 'draw' | 'type';
  query?: string;
  families?: SymbolFamily[];
  random?: () => number;
  deadlineMs?: number;
} = {}): Promise<SymbolOutcome & { error?: string }> {
  const started = Date.now();
  const {
    mode = 'draw',
    families: requested,
    random = Math.random,
    deadlineMs = DEADLINE_MS,
  } = options;
  const deadline = started + deadlineMs;

  const families = (requested && requested.length > 0 ? requested : symbolFamilies()).filter((id) =>
    FAMILY_BY_ID.has(id),
  );
  if (families.length === 0) {
    return {
      query: '',
      mode,
      families: [],
      pages: [],
      scanned: 0,
      engines: [],
      ms: Date.now() - started,
      error: 'choose at least one family of symbols to search for',
    };
  }

  const query = mode === 'type' ? (options.query ?? '').trim() : compose(families, random);
  if (query.length === 0) {
    return {
      query: '',
      mode,
      families,
      pages: [],
      scanned: 0,
      engines: [],
      ms: Date.now() - started,
      error: 'type a combination of symbols to search for',
    };
  }

  const { candidates, engines } = await collect(query, families, random);

  // Fetch and score in waves, bounded by the deadline.
  const pages: ScoredPage[] = [];
  let scanned = 0;
  for (let i = 0; i < candidates.length && Date.now() < deadline; i += FETCH_CONCURRENCY) {
    const wave = candidates.slice(i, i + FETCH_CONCURRENCY);
    scanned += wave.length;
    const scored = await Promise.all(
      wave.map(async (candidate): Promise<ScoredPage | null> => {
        const html = await getText(candidate.url);
        if (html === null) return null;
        const text = readable(html.slice(0, MAX_TEXT));
        const { total, counts, sample } = score(text, families);
        if (total < MIN_TOTAL) return null;
        return {
          url: candidate.url,
          title: candidate.title,
          host: hostOf(candidate.url),
          total,
          counts,
          sample: sample.slice(0, 140),
          via: candidate.via,
          density: (total / Math.max(1, text.length)) * 1000,
        };
      }),
    );
    for (const page of scored) if (page) pages.push(page);
  }

  // Densest first: a page written in the marks beats a page that merely mentions
  // them, which is the whole reason for scoring rather than trusting the engine.
  pages.sort((a, b) => b.density - a.density || b.total - a.total);

  const results: SymbolPage[] = pages.slice(0, MAX_RESULTS).map((page) => ({
    url: page.url,
    title: page.title,
    host: page.host,
    total: page.total,
    counts: page.counts,
    sample: page.sample,
    via: page.via,
  }));

  return {
    query,
    mode,
    families,
    pages: results,
    scanned,
    engines,
    ms: Date.now() - started,
    note:
      results.length === 0
        ? 'nothing answered with those symbols — try another family, or fewer at once'
        : undefined,
  };
}
