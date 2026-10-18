/**
 * forumhole — the Forum Hole: down through the small forums, one thread at a
 * time, each hop chosen by a word the last thread could not stop using.
 *
 * The broad web is a handful of enormous sites answering every question the same
 * way. Beneath it is another web: thousands of tiny forums, each a few hundred
 * people who know one subject absurdly well — the typesetting forum, the
 * 3D-printing forum, the file-sync forum, the synth forum. They are active, they
 * are hand-made, and a search engine treats them as noise.
 *
 * This walks them. It picks one at random, opens a thread that was active this
 * week, and reads it — then lifts the *unusual* words out of what it read: the
 * jargon, the product names, the technical nouns a community uses without
 * explaining. That word becomes the bridge. It is put to a dozen other small
 * forums, and whichever one is actually discussing it opens the next thread. The
 * term that joins one community to the next is the whole shape of the thing: you
 * end up somewhere adjacent, having arrived by the word rather than the topic.
 *
 * Every forum here speaks the same machine-readable dialect — Discourse's
 * `/latest.json` and `/search.json`, both open without an account — which is why
 * a term can be carried between them at all. No key is needed anywhere, and none
 * of the broad-web search engines are consulted: the point is to search the small
 * forums instead.
 *
 * Report-only: it reads public threads and computes. It never posts, joins, or
 * logs in.
 *
 * Server-only: it reads the live forums.
 */

import type { ForumOutcome, ForumStop } from './hunt';
import { WORDS } from './words';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
const REQUEST_TIMEOUT_MS = 12_000;
/** How many communities the hole goes down by default. */
const DEFAULT_HOPS = 5;
const MAX_HOPS = 8;
/** How long the whole walk may run. */
const DEADLINE_MS = 45_000;
/** How many candidate topics to look at on a forum's latest list. */
const LATEST_POOL = 30;
/** How many posts of a thread are read for its text. */
const POSTS_READ = 8;
/** How much of a thread's text is kept. */
const MAX_TEXT = 9_000;
/** How many unusual terms to carry out of a thread. */
const TERMS_KEPT = 6;
/** How many bridge words to offer a hop before giving up on it. */
const BRIDGE_CANDIDATES = 4;
/** How many forums to ask about a word at once. */
const BRIDGE_PARALLEL = 8;

/** One small community, addressed the way its forum software answers. */
interface Forum {
  name: string;
  /** The host, e.g. `forum.typst.app`. */
  base: string;
  /** What the community is for, so a hop can say where it landed. */
  about: string;
}

/**
 * The small forums, by subject.
 *
 * Each runs Discourse, whose public JSON is what makes a cross-forum word
 * portable: the same term can be searched on every one of them and each answers
 * in the same shape. The list is deliberately spread across unrelated subjects —
 * typesetting, synths, file sync, aquariums-of-code — because the interesting
 * hop is the one between two communities that would never cite each other.
 */
const FORUMS: readonly Forum[] = [
  { name: 'ARDUINO', base: 'forum.arduino.cc', about: 'microcontrollers and electronics' },
  { name: 'KICAD', base: 'forum.kicad.info', about: 'printed-circuit design' },
  { name: 'FRITZING', base: 'forum.fritzing.org', about: 'breadboard electronics' },
  { name: 'LVGL', base: 'forum.lvgl.io', about: 'embedded interfaces' },
  { name: 'PARTICLE', base: 'community.particle.io', about: 'connected hardware' },
  { name: 'GLOWFORGE', base: 'community.glowforge.com', about: 'laser cutting' },
  { name: 'BAMBU LAB', base: 'forum.bambulab.com', about: '3D printing' },
  { name: '3D SLICER', base: 'discourse.slicer.org', about: 'medical imaging' },
  { name: 'SYNCTHING', base: 'forum.syncthing.net', about: 'file synchronisation' },
  { name: 'GODOT', base: 'forum.godotengine.org', about: 'game development' },
  { name: 'DEFOLD', base: 'forum.defold.com', about: 'game development' },
  { name: 'AUDACITY', base: 'forum.audacityteam.org', about: 'audio editing' },
  { name: 'HOME ASSISTANT', base: 'community.home-assistant.io', about: 'home automation' },
  { name: 'OPENHAB', base: 'community.openhab.org', about: 'home automation' },
  { name: 'BITWARDEN', base: 'community.bitwarden.com', about: 'password management' },
  { name: 'N8N', base: 'community.n8n.io', about: 'workflow automation' },
  { name: 'JULIA', base: 'discourse.julialang.org', about: 'scientific computing' },
  { name: 'TYPST', base: 'forum.typst.app', about: 'typesetting' },
  { name: 'LOGSEQ', base: 'discuss.logseq.com', about: 'note-taking' },
  { name: 'ANYTYPE', base: 'community.anytype.io', about: 'local-first notes' },
  { name: 'OBSIDIAN', base: 'forum.obsidian.md', about: 'plain-text notes' },
  { name: 'GRAFANA', base: 'community.grafana.com', about: 'monitoring dashboards' },
  { name: 'KEYBOARD MAESTRO', base: 'forum.keyboardmaestro.com', about: 'Mac automation' },
  { name: 'MANJARO', base: 'forum.manjaro.org', about: 'a Linux distribution' },
  { name: "LET'S ENCRYPT", base: 'community.letsencrypt.org', about: 'TLS certificates' },
  { name: 'WAPPLER', base: 'community.wappler.io', about: 'a web builder' },
  { name: 'ROON', base: 'community.roonlabs.com', about: 'music libraries' },
  { name: 'HOME ASSISTANT ESP', base: 'community.home-assistant.io', about: 'home automation' },
];

/** Words that carry no subject: the English glue plus the request's own vocabulary. */
const STOPWORDS = new Set<string>([
  'about', 'after', 'again', 'against', 'almost', 'along', 'already', 'also', 'although',
  'always', 'among', 'another', 'anyone', 'anything', 'around', 'because', 'become', 'before',
  'begin', 'being', 'below', 'better', 'between', 'both', 'cannot', 'could', 'does', 'doing',
  'done', 'down', 'during', 'each', 'either', 'else', 'enough', 'even', 'ever', 'every',
  'everything', 'except', 'first', 'found', 'from', 'further', 'give', 'goes', 'going',
  'gone', 'good', 'got', 'have', 'having', 'here', 'hers', 'herself', 'himself', 'however',
  'into', 'itself', 'just', 'keep', 'know', 'last', 'later', 'least', 'less', 'like',
  'likely', 'little', 'look', 'looking', 'made', 'make', 'many', 'maybe', 'mean', 'might',
  'more', 'most', 'much', 'must', 'myself', 'need', 'never', 'new', 'next', 'nothing',
  'often', 'once', 'only', 'other', 'others', 'ought', 'ours', 'ourselves', 'over', 'own',
  'perhaps', 'please', 'pretty', 'probably', 'problem', 'quite', 'rather', 'really',
  'right', 'said', 'same', 'seem', 'seen', 'several', 'should', 'since', 'some', 'someone',
  'something', 'sometimes', 'still', 'such', 'sure', 'take', 'than', 'that', 'their',
  'them', 'themselves', 'then', 'there', 'these', 'they', 'thing', 'think', 'this', 'those',
  'though', 'through', 'thus', 'time', 'together', 'took', 'toward', 'under', 'until',
  'upon', 'used', 'using', 'very', 'want', 'well', 'were', 'what', 'whatever', 'when',
  'where', 'whether', 'which', 'while', 'whose', 'will', 'with', 'within', 'without',
  'would', 'your', 'yourself', 'thread', 'post', 'posts', 'forum', 'topic', 'reply',
  'thanks', 'thank', 'help', 'issue', 'question', 'anyone', 'someone', 'everyone', 'people',
]);

/** The common words from the domain generator, as a fast lookup. */
const COMMON = new Set(WORDS.map((word) => word.toLowerCase()));

/* ------------------------------------------------------------------ network */

async function getJson(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return null;
    }
    return (await res.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
}

/* -------------------------------------------------------------- discourse */

interface TopicRef {
  id: number;
  title: string;
  posts: number;
  /** Pinned announcements are not a community talking; they are a sign on the door. */
  pinned: boolean;
}

/** The forum's most recently active topics, from its own latest feed. */
async function latestTopics(base: string): Promise<TopicRef[]> {
  const json = await getJson(`https://${base}/latest.json`);
  const topics = field(field(json, 'topic_list'), 'topics');
  if (!Array.isArray(topics)) return [];
  const out: TopicRef[] = [];
  for (const topic of topics.slice(0, LATEST_POOL)) {
    const id = field(topic, 'id');
    const title = field(topic, 'title');
    if (typeof id !== 'number' || typeof title !== 'string') continue;
    out.push({
      id,
      title,
      posts: typeof field(topic, 'posts_count') === 'number' ? (field(topic, 'posts_count') as number) : 0,
      pinned: field(topic, 'pinned') === true || field(topic, 'pinned_globally') === true,
    });
  }
  return out;
}

/** Search one forum for a term, and return the topics it is actually discussed in. */
async function searchTopics(base: string, term: string): Promise<TopicRef[]> {
  const json = await getJson(`https://${base}/search.json?q=${encodeURIComponent(term)}`);
  const topics = field(json, 'topics');
  if (!Array.isArray(topics)) return [];
  const out: TopicRef[] = [];
  for (const topic of topics) {
    const id = field(topic, 'id');
    const title = field(topic, 'title');
    if (typeof id !== 'number' || typeof title !== 'string') continue;
    out.push({ id, title, posts: 0, pinned: false });
  }
  return out;
}

/** Strip a Discourse `cooked` post down to its words. */
function plainText(html: string): string {
  return html
    .replace(/<pre\b[\s\S]*?<\/pre>/gi, ' ')
    .replace(/<code\b[\s\S]*?<\/code>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Thread {
  title: string;
  text: string;
  url: string;
}

/** Read one thread: its title and the text of its opening posts. */
async function readThread(base: string, id: number): Promise<Thread | null> {
  const json = await getJson(`https://${base}/t/${id}.json`);
  if (json === null) return null;
  const title = field(json, 'title');
  const posts = field(field(json, 'post_stream'), 'posts');
  if (!Array.isArray(posts)) return null;

  const parts: string[] = [];
  for (const post of posts.slice(0, POSTS_READ)) {
    const cooked = field(post, 'cooked');
    if (typeof cooked === 'string') parts.push(plainText(cooked));
  }
  const text = parts.join('\n').slice(0, MAX_TEXT);
  if (text.length < 40) return null;

  return { title: typeof title === 'string' ? title : `topic ${id}`, text, url: `https://${base}/t/${id}` };
}

/* ------------------------------------------------------------------- terms */

interface ScoredTerm {
  term: string;
  score: number;
  /** True when the term is a plain word, safe to carry to another forum. */
  plain: boolean;
}

/**
 * Lift the unusual words out of a thread.
 *
 * "Unusual" is measured against everything a word could be: the ordinary English
 * of the domain generator, the glue words of a forum post, and the words the
 * thread itself leans on. What survives is the vocabulary a community assumes you
 * already know — the product names, the jargon, the nouns nobody defines — and
 * those are the ones worth carrying to a stranger.
 */
function extractTerms(text: string, excluded: Set<string>): ScoredTerm[] {
  const counts = new Map<string, { shown: string; n: number }>();
  const tokens = text.match(/[A-Za-z][A-Za-z0-9'’-]{3,}/g) ?? [];
  for (const rawToken of tokens) {
    // A trailing apostrophe is the word's neighbour in the sentence, not part of it.
    const token = rawToken.replace(/['’]+$/, '');
    const lower = token.toLowerCase().replace(/['’]s$/, '');
    if (lower.length < 5 || lower.length > 24) continue;
    if (COMMON.has(lower) || STOPWORDS.has(lower) || excluded.has(lower)) continue;
    // Adverbs are prose, not the vocabulary a community assumes you know.
    if (lower.endsWith('ly')) continue;
    if (/^\d/.test(lower)) continue;
    const entry = counts.get(lower);
    if (entry) entry.n += 1;
    else counts.set(lower, { shown: token, n: 1 });
  }

  const scored: ScoredTerm[] = [];
  for (const [lower, { shown, n }] of counts) {
    let score = Math.min(12, lower.length);
    // Rare in this thread means specific to it — the more telling kind of word.
    if (n <= 2) score += 6;
    if (n === 1) score += 3;
    // A word that is one of the plain words a domain generator would pick is
    // ordinary; a word that is not is a lead.
    const jargon = /[A-Z]/.test(shown.slice(1)) || /[0-9]/.test(shown) || /[-’']/.test(shown);
    if (jargon) score += 4;
    // A word longer than six letters that nobody bothered to shorten is often
    // the technical one.
    if (lower.length >= 8) score += 2;
    const plain = /^[a-z]{5,15}$/.test(lower);
    scored.push({ term: shown, score, plain });
  }

  // Dedupe case-insensitively, keep the brightest.
  scored.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term));
  return scored;
}

/**
 * The bridge words to try, oddest first.
 *
 * A single bridge is a gamble: carry the most specific word in a thread and no
 * other forum has ever used it, so the walk stops at one. So several are offered
 * in order — the plain words a stranger could plausibly also know lead, and the
 * longest, most specific ones follow — and the hop is whichever one a community
 * will actually answer for.
 */
function bridgeCandidates(terms: ScoredTerm[]): string[] {
  const plain = terms.filter((entry) => entry.plain);
  const rest = terms.filter((entry) => !entry.plain);
  const ordered = [...plain, ...rest];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of ordered) {
    const key = entry.term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry.term);
    if (out.length >= BRIDGE_CANDIDATES) break;
  }
  return out;
}

/* -------------------------------------------------------------------- walk */

function hostOf(base: string): string {
  return base.replace(/^www\./, '');
}

/**
 * Pick one topic at random from a forum's latest.
 *
 * Pinned announcements are dropped first — a welcome post is the forum's sign on
 * the door, not the forum talking — and threads with replies are preferred, so
 * there is an actual conversation to read.
 */
function pickTopic(topics: TopicRef[]): TopicRef | null {
  const open = topics.filter((topic) => !topic.pinned);
  const alive = open.filter((topic) => topic.posts >= 3);
  const pool = alive.length > 0 ? alive : open.length > 0 ? open : topics;
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A built stop, and the words this thread could carry onward. */
interface Built {
  stop: ForumStop;
  /** The bridge words to offer the next hop, oddest first. */
  bridges: string[];
}

/** Build one stop from a forum and a thread, recording the word that led here. */
function buildStop(forum: Forum, thread: Thread, via: 'seed' | 'search', bridgeInto: string | null): Built {
  const excluded = new Set([
    ...forum.name.toLowerCase().split(/[^a-z]+/),
    ...hostOf(forum.base).split('.'),
  ]);
  const scored = extractTerms(`${thread.title}. ${thread.text}`, excluded);
  const bridges = bridgeCandidates(scored);
  return {
    stop: {
      via,
      forum: forum.name,
      about: forum.about,
      host: hostOf(forum.base),
      title: thread.title,
      url: thread.url,
      terms: scored.slice(0, TERMS_KEPT).map((entry) => entry.term),
      excerpt: thread.text.replace(/\s+/g, ' ').slice(0, 220),
      // The word that led *into* this stop, so a hop reads as "arrived by …".
      bridge: bridgeInto,
    },
    bridges,
  };
}

/**
 * Walk the hole.
 *
 * A seed forum is drawn and its latest thread read; the oddest word in it becomes
 * the bridge, and the bridge is put to the other forums until one is actually
 * discussing it — that forum's matching thread is the next stop, and the word
 * that carried you there is recorded with it. When no forum answers a bridge, the
 * walk simply ends: the hole has a bottom, and pretending otherwise would be a
 * lie about the web.
 */
export async function walkForumHole(options: { hops?: number; deadlineMs?: number } = {}): Promise<
  ForumOutcome & { error?: string }
> {
  const started = Date.now();
  const deadline = started + (options.deadlineMs ?? DEADLINE_MS);
  const hops = Math.min(MAX_HOPS, Math.max(1, options.hops ?? DEFAULT_HOPS));

  // --- the seed: a random forum whose latest feed answers ---
  let seedForum: Forum | null = null;
  let seedThread: Thread | null = null;
  for (const forum of shuffled(FORUMS)) {
    if (Date.now() >= deadline) break;
    const topic = pickTopic(await latestTopics(forum.base));
    if (!topic) continue;
    const thread = await readThread(forum.base, topic.id);
    if (!thread) continue;
    seedForum = forum;
    seedThread = thread;
    break;
  }

  if (!seedForum || !seedThread) {
    return {
      stops: [],
      hops: 0,
      ms: Date.now() - started,
      error: 'no forum would open — the small forums may all be unreachable from here',
    };
  }

  const visited = new Set<string>([seedForum.base]);
  const stops: ForumStop[] = [];
  const seed = buildStop(seedForum, seedThread, 'seed', null);
  stops.push(seed.stop);
  let pending = seed.bridges;

  // --- the walk: carry a bridge word to the next community ---
  while (stops.length < hops && pending.length > 0 && Date.now() < deadline) {
    let landed: { forum: Forum; thread: Thread; bridge: string } | null = null;

    // Offer each bridge word in turn to the forums not yet visited, several at
    // once — a word that no community answers for is simply passed over.
    for (const bridge of pending) {
      if (landed || Date.now() >= deadline) break;
      const targets = shuffled(FORUMS.filter((forum) => !visited.has(forum.base))).slice(
        0,
        BRIDGE_PARALLEL,
      );
      const found = await Promise.all(
        targets.map(async (forum) => {
          const topic = (await searchTopics(forum.base, bridge))[0];
          return topic ? { forum, topic } : null;
        }),
      );
      const hit = found.find((entry): entry is { forum: Forum; topic: TopicRef } => entry !== null);
      if (!hit) continue;
      const thread = await readThread(hit.forum.base, hit.topic.id);
      if (thread) landed = { forum: hit.forum, thread, bridge };
    }

    if (!landed) break;

    visited.add(landed.forum.base);
    const built = buildStop(landed.forum, landed.thread, 'search', landed.bridge);
    stops.push(built.stop);
    pending = built.bridges;
  }

  return {
    stops,
    hops: stops.length,
    ms: Date.now() - started,
    note:
      stops.length === 1
        ? 'the hole did not go deeper — nothing bridged to another community this time'
        : undefined,
  };
}

/** How many distinct communities the tool draws from, for the intro copy. */
export function forumCount(): number {
  return new Set(FORUMS.map((forum) => forum.base)).size;
}
