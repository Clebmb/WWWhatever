/**
 * esoteric — the occult corpus, and the sources that actually reach it.
 *
 * The ordinary sources look for *live* websites: invented names, crawl slices,
 * active webrings. Unlocking esoteric knowledge points the same machinery at the
 * older, quieter layer of the network where the real thing still sits — the
 * transcribed grimoires, the hand-kept text archives, the enciphered books, and
 * the dead sites the Wayback Machine still remembers.
 *
 * The section is deliberately narrow. Two earlier passes had it too wide: one
 * aimed at *scholarship about* the occult (classical libraries, museum objects,
 * open-access papers), and the next kept the adjacencies — Wikisource, Wikimedia
 * Commons, Open Library, the Met, the Wellcome, the generic Gemini small-web.
 * Those are general repositories that *sometimes* hold occult material; none of
 * them is an occult repository. They are gone. What is left is primary material a
 * practitioner would recognise, from sources that are only about the subject:
 *
 *   grimoire   the hand-verified corpus itself: the full texts of the Key of
 *              Solomon, the Goetia, Agrippa, Trithemius, John Dee, Bruno,
 *              Abramelin, the Picatrix and the Book of Soyga.
 *   ia         the Internet Archive's occult text collections, opened in the raw
 *              two-page reader.
 *   wayback    the resurrected dead, replayed from the archive: sacred-texts.com
 *              (grimoires, alchemy, the pagan and gnostic shelves) and
 *              hermetic.com's Hermeneuticon, neither of which will frame live.
 *   + the live repositories in `ESOTERIC_REPOSITORIES` — hermetics.org, the
 *     Alchemy Website, the Alchemy Lab, the Avesta, IAPSOP's occult periodicals,
 *     Yogebooks, Thelemapedia, Hermetic Kabbalah and Aeclectic Tarot. Each is a
 *     distinct archive, and each is its own source in the sidebar.
 *
 * Everything here is soft-failing, like the rest of the toolkit: a dead endpoint
 * or a missing field comes back as "no candidates this round" rather than an
 * error. Anything metered is paced behind a promise-chain gate.
 */

/** How long one request may take before it is abandoned (ms). */
const REQUEST_TIMEOUT_MS = 12_000;
/** The User-Agent we probe with. Some hosts 403 an empty agent. */
const USER_AGENT = 'Mozilla/5.0 (compatible; wwwhatever/0.1; +https://github.com/wwwhatever)';

/* ------------------------------------------------------------------ corpus */

/**
 * The genuine occult roots: the old, hand-kept text archives that hold primary
 * material rather than commentary on it. These predate the commercial web and
 * are mostly still standing. Every one of these answers and frames (verified).
 */
export const LEGACY_WEB_ROOTS = [
  'esotericarchives.com',
  'hermetics.org',
  'alchemywebsite.com',
  'alchemylab.com',
  'iapsop.com',
  'avesta.org',
  'yogebooks.com',
  'thelemapedia.org',
  'digital-brilliance.com',
  'aeclectic.net',
] as const;

/** Alias kept for callers that want the corpus by its descriptive name. */
export const GENUINE_OCCULT_ROOTS = LEGACY_WEB_ROOTS;

/**
 * The subject matter, as searchable words — the vocabulary a text dump is
 * indexed under, used for general search interception.
 */
export const HISTORICAL_META_KEYWORDS = [
  'grimoire',
  'goetia',
  'evocation',
  'necromancy',
  'alchemy',
  'hermeticism',
  'kabbalah',
  'theosophy',
  'thelema',
  'enochian',
  'demonology',
  'talisman',
] as const;

/* ------------------------------------------------------------ the lexicon */

/**
 * The lexicon: the subject drawn as several axes rather than one word list.
 *
 * A flat list of keywords runs dry after nine words, which is the "endless
 * supply" problem. Axes do not: a work, a figure, a practice, a tradition and a
 * symbol compose into tens of thousands of distinct research phrases, and every
 * one is a phrase somebody could actually search a text archive for.
 * `randomArcaneQuery` is the composition; these are the parts.
 */
export const ARCANE_TRADITIONS = [
  'hermeticism',
  'kabbalah',
  'gnosticism',
  'theosophy',
  'alchemy',
  'neoplatonism',
  'rosicrucianism',
  'freemasonry',
  'thelema',
  'goetia',
  'enochian magic',
  'solomonic magic',
  'grimoire tradition',
  'manichaeism',
  'mithraism',
  'orphism',
  'sufism',
  'tantra',
  'vedanta',
  'zoroastrianism',
  'catharism',
  'christian mysticism',
  'divination',
  'demonology',
  'angelology',
  'numerology',
  'astrology',
  'theurgy',
] as const;

/** The actual works — the grimoires and source texts themselves. */
export const ARCANE_WORKS = [
  'Key of Solomon',
  'Lesser Key of Solomon',
  'Goetia',
  'Book of Abramelin',
  'Picatrix',
  'Heptameron',
  'Arbatel',
  'Grimorium Verum',
  'Grand Grimoire',
  'Sworn Book of Honorius',
  'Three Books of Occult Philosophy',
  'Monas Hieroglyphica',
  'Amphitheatrum Sapientiae Aeternae',
  'Splendor Solis',
  'Rosarium Philosophorum',
  'Turba Philosophorum',
  'Book of Soyga',
  'Voynich manuscript',
  'Codex Gigas',
  'Ripley Scroll',
  'Nag Hammadi library',
  'Book of the Dead',
  'Sepher Yetzirah',
  'Zohar',
  'Pistis Sophia',
  'Corpus Hermeticum',
  'Emerald Tablet',
  'Kybalion',
  'Chaldean Oracles',
  'Orphic Hymns',
  'Greek Magical Papyri',
  'Book of the Law',
  'Transcendental Magic',
  'Isis Unveiled',
  'The Secret Doctrine',
  'De Occulta Philosophia',
  'Archidoxes of Magic',
  'Steganographia',
  'Almadel',
  'Testament of Solomon',
  'Mafteah Shelomoh',
  'The Long Lost Friend',
] as const;

export const ARCANE_PRACTICES = [
  'scrying',
  'crystal gazing',
  'astral projection',
  'ceremonial magic',
  'invocation',
  'evocation',
  'divination',
  'geomancy',
  'hydromancy',
  'pyromancy',
  'necromancy',
  'oneiromancy',
  'tarot',
  'rune casting',
  'I Ching',
  'sigil magic',
  'talisman',
  'amulet',
  'phylactery',
  'transmutation',
  'spagyrics',
  'palingenesis',
  'distillation',
  'calcination',
  'putrefaction',
  'sublimation',
  'exorcism',
  'consecration',
  'binding',
  'banishing',
  'automatic writing',
  'mediumship',
  'levitation',
  'fascination',
  'bibliomancy',
] as const;

/** The real figures of the tradition, as authors and practitioners. */
export const ARCANE_FIGURES = [
  'Heinrich Cornelius Agrippa',
  'Paracelsus',
  'Johannes Trithemius',
  'John Dee',
  'Edward Kelley',
  'Roger Bacon',
  'Giordano Bruno',
  'Marsilio Ficino',
  'Pico della Mirandola',
  'Jakob Bohme',
  'Emanuel Swedenborg',
  'Helena Blavatsky',
  'Eliphas Levi',
  'Aleister Crowley',
  'Dion Fortune',
  'Fulcanelli',
  'Basil Valentine',
  'Michael Maier',
  'Robert Fludd',
  'Athanasius Kircher',
  'Giambattista della Porta',
  'Hermes Trismegistus',
  'Plotinus',
  'Iamblichus',
  'Proclus',
  'Porphyry',
  'Zosimos of Panopolis',
  'Cleopatra the Alchemist',
  'Maria the Jewess',
  'Jabir ibn Hayyan',
  'Al-Kindi',
  'Ibn Arabi',
  'Suhrawardi',
  'Israel Regardie',
  'Arthur Edward Waite',
  'S. L. MacGregor Mathers',
] as const;

export const ARCANE_SYMBOLS = [
  "philosopher's stone",
  'prima materia',
  'quinta essentia',
  'nigredo',
  'albedo',
  'rubedo',
  'citrinitas',
  'azoth',
  'ouroboros',
  'tree of life',
  'sephiroth',
  'tetragrammaton',
  'abraxas',
  'agathodaimon',
  'enochian',
  'shemhamphorasch',
  'squared circle',
  'union of opposites',
  'hermetic vessel',
  'athanor',
  'alembic',
  'retort',
  'cinnabar',
  'antimony',
  'lapis lazuli',
  'caduceus',
  'pentagram',
  'hexagram',
  'sigil of ameth',
  'seal of solomon',
] as const;

/** Subject headings, for the catalogues that index by controlled vocabulary. */
export const ARCANE_SUBJECTS = [
  'occultism',
  'alchemy',
  'hermeticism',
  'theosophy',
  'kabbalah',
  'gnosticism',
  'demonology',
  'magic',
  'witchcraft',
  'astrology',
  'divination',
  'tarot',
  'rosicrucians',
  'freemasonry',
  'spiritualism',
  'mysticism',
  'grimoires',
] as const;

/**
 * The research concepts, as one flat array — derived from the axes rather than
 * typed twice, so it is always in step with them.
 */
export const ARCANE_KEYWORDS: readonly string[] = [
  ...new Set<string>([
    ...ARCANE_TRADITIONS,
    ...ARCANE_WORKS,
    ...ARCANE_PRACTICES,
    ...ARCANE_FIGURES,
    ...ARCANE_SYMBOLS,
    ...ARCANE_SUBJECTS,
  ]),
];

/**
 * A research phrase, composed rather than drawn.
 *
 * The shapes are the ones an occultist would actually type: a figure and their
 * practice, a work on its own, a tradition and its symbol, a plain concept. Each
 * draw is a different corner of the subject, which keeps a long session from
 * circling the same nine words.
 */
export function randomArcaneQuery(random: () => number = Math.random): string {
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(random() * items.length) % items.length];

  const shape = random();
  if (shape < 0.22) return pick(ARCANE_WORKS);
  if (shape < 0.42) return `${pick(ARCANE_FIGURES)} ${pick(ARCANE_PRACTICES)}`;
  if (shape < 0.58) return `${pick(ARCANE_TRADITIONS)} ${pick(ARCANE_SYMBOLS)}`;
  if (shape < 0.7) return `"${pick(ARCANE_WORKS)}" ${pick(ARCANE_TRADITIONS)}`;
  if (shape < 0.82) return pick(ARCANE_SUBJECTS);
  if (shape < 0.92) return `${pick(ARCANE_SYMBOLS)} manuscript`;
  return pick(ARCANE_KEYWORDS);
}

/**
 * The brute-force dictionary for Directory Mode while esoteric knowledge is
 * unlocked: folder names that hold texts, rather than media.
 */
export const ESOTERIC_DIRECTORIES = [
  'grimoire',
  'grimoires',
  'texts',
  'text',
  'pdf',
  'pdfs',
  'occult',
  'manuscripts',
  'manuscript',
  'alchemy',
  'alchemical',
  'hermetica',
  'hermetic',
  'theosophy',
  'esoteric',
  'magick',
  'library',
  'libraries',
  'archive',
  'archives',
  'books',
  'book',
  'library/texts',
  'docs/texts',
] as const;

/* ------------------------------------------------- the grimoire corpus */

/**
 * The grimoire corpus: hand-verified full texts of the primary sources.
 *
 * Every URL below was checked to answer 200 and to frame. They are grouped by
 * the archive that hosts them and, within Twilit Grotto, by author, because that
 * is how the material is actually shelved. This is the heart of the rethink: the
 * `grimoire` source draws straight from this list, so a landing is the *Key of
 * Solomon* or the *Heptameron* rather than a search result about them.
 */
export const GRIMOIRE_TEXTS: readonly string[] = [
  // Twilit Grotto — Joseph H. Peterson's esotericarchives.com, the single best
  // public-domain grimoire library on the web.
  'https://www.esotericarchives.com/esoteric.htm',
  'https://www.esotericarchives.com/sitemap.htm',
  // Solomon: the Keys, the Goetia, the Lemegeton, the Testament.
  'https://www.esotericarchives.com/solomon/ksol.htm',
  'https://www.esotericarchives.com/solomon/ksol2.htm',
  'https://www.esotericarchives.com/solomon/ksol3.htm',
  'https://www.esotericarchives.com/solomon/ksol4.htm',
  'https://www.esotericarchives.com/solomon/goetia.htm',
  'https://www.esotericarchives.com/solomon/lemegeton.htm',
  'https://www.esotericarchives.com/solomon/heptamer.htm',
  'https://www.esotericarchives.com/solomon/arbatel.htm',
  'https://www.esotericarchives.com/solomon/almadel.htm',
  'https://www.esotericarchives.com/solomon/gv_bi.htm',
  'https://www.esotericarchives.com/solomon/testamen.htm',
  'https://www.esotericarchives.com/solomon/mes49.htm',
  'https://www.esotericarchives.com/solomon/ad36674.htm',
  'https://www.esotericarchives.com/solomon/sl3847.htm',
  'https://www.esotericarchives.com/gollancz/mafteahs.htm',
  // Agrippa — the Three Books of Occult Philosophy, in full.
  'https://www.esotericarchives.com/agrippa/op1.htm',
  'https://www.esotericarchives.com/agrippa/op2.htm',
  'https://www.esotericarchives.com/agrippa/op3.htm',
  'https://www.esotericarchives.com/agrippa/agrippa4.htm',
  // Trithemius — the Steganographia and the Polygraphia.
  'https://www.esotericarchives.com/tritheim/index.html',
  'https://www.esotericarchives.com/tritheim/tritem.htm',
  'https://www.esotericarchives.com/tritheim/stegano.htm',
  'https://www.esotericarchives.com/tritheim/steg4.htm',
  'https://www.esotericarchives.com/tritheim/stegano3.htm',
  'https://www.esotericarchives.com/tritheim/trchryst.htm',
  'https://www.esotericarchives.com/tritheim/8quest.htm',
  // John Dee — the Enochian diaries, the Monas Hieroglyphica, the Heptarchia.
  'https://www.esotericarchives.com/dee/index.html',
  'https://www.esotericarchives.com/dee/sl3188.htm',
  'https://www.esotericarchives.com/dee/sl3189.htm',
  'https://www.esotericarchives.com/dee/angelix.htm',
  'https://www.esotericarchives.com/dee/chm.htm',
  'https://www.esotericarchives.com/dee/hm.htm',
  'https://www.esotericarchives.com/dee/monad.htm',
  'https://www.esotericarchives.com/dee/tubaven.htm',
  'https://www.esotericarchives.com/dee/invocat.htm',
  'https://www.esotericarchives.com/dee/holytab.htm',
  'https://www.esotericarchives.com/dee/tfr/tfr.htm',
  // Giordano Bruno — memory, magic and the shadow.
  'https://www.esotericarchives.com/bruno/umbris.htm',
  'https://www.esotericarchives.com/bruno/arsmemor.htm',
  'https://www.esotericarchives.com/bruno/circaeus.htm',
  'https://www.esotericarchives.com/bruno/trigint.htm',
  'https://www.esotericarchives.com/bruno/furori.htm',
  'https://www.esotericarchives.com/bruno/magia.htm',
  'https://www.esotericarchives.com/bruno/theses.htm',
  // Kircher, the Book of Soyga, the Picatrix, the Necronomicon's own history.
  'https://www.esotericarchives.com/kircher/cabala.htm',
  'https://www.esotericarchives.com/kircher/ovum.htm',
  'https://www.esotericarchives.com/kircher/goddess.htm',
  'https://www.esotericarchives.com/abramelin/abramelin.htm',
  'https://www.esotericarchives.com/picatrix.htm',
  'https://www.esotericarchives.com/necronom/josten.htm',
  'https://www.esotericarchives.com/moses/egyptian.htm',
  'https://www.esotericarchives.com/soyga/Book_of_Soyga_8x10.pdf',
  'https://www.esotericarchives.com/gohory/de_usu_et_mysteriis_notarum_liber.pdf',
  // hermetics.org — the library index and its grimoiric shelves.
  'https://www.hermetics.org/library.html',
  'https://www.hermetics.org/ebooks.html',
  'https://www.hermetics.org/articles.html',
  'https://www.hermetics.org/library/Library_Grimoires.html',
  'https://www.hermetics.org/library/Link-Library_Grimoires.html',
  'https://www.hermetics.org/library/Link-Library_Alchemy.html',
  'https://www.hermetics.org/library/Link-Library_Occult.html',
  'https://www.hermetics.org/library/Link-Library_Magic.html',
  'https://www.hermetics.org/library/Link-Library_Golden_Dawn.html',
  'https://www.hermetics.org/library/Link-Library_Renaissance_Magic.html',
  'https://www.hermetics.org/library/Link-Library_Theosophy_Anthroposophy.html',
  // The alchemy website — period texts, emblem plates and the virtual museum.
  'https://www.alchemywebsite.com/texts.html',
  'https://www.alchemywebsite.com/texts_16th.html',
  'https://www.alchemywebsite.com/texts_17th.html',
  'https://www.alchemywebsite.com/texts_18th.html',
  'https://www.alchemywebsite.com/texts_practical.html',
  'https://www.alchemywebsite.com/texts_philosophical.html',
  'https://www.alchemywebsite.com/images_emblems.html',
  'https://www.alchemywebsite.com/emblems.html',
  'https://www.alchemywebsite.com/Splendor_Solis_art_project.html',
  'https://www.alchemywebsite.com/virtual_museum/floorplan.html',
  'https://www.alchemywebsite.com/rosicros.html',
] as const;

/* --------------------------------------------------- the live repositories */

/**
 * The live esoteric repositories: distinct occult archives that still answer,
 * each with a handful of known-deep paths to knock on. Every host here was
 * checked to answer *and* to frame, and every path was harvested from the host's
 * own index rather than guessed.
 *
 * Each entry is its own source, so a draw from `iapsop` is always a spiritualist
 * periodical and a draw from `thelema` is always the Thelemic wiki.
 * `randomEsotericRepositoryPaths` does the drawing; the registry is the whole
 * difference between one source and the next.
 */
export interface EsotericRepository {
  /** One or more hosts, each with the deep paths known to answer. */
  readonly hosts: readonly { host: string; paths: readonly string[] }[];
}

export const ESOTERIC_REPOSITORIES = {
  hermetics: {
    hosts: [
      {
        host: 'hermetics.org',
        paths: [
          '/library.html',
          '/ebooks.html',
          '/articles.html',
          '/home.html',
          '/library/Library_Grimoires.html',
          '/library/Link-Library_Grimoires.html',
          '/library/Link-Library_Alchemy.html',
          '/library/Link-Library_Occult.html',
          '/library/Link-Library_Magic.html',
          '/library/Link-Library_Golden_Dawn.html',
          '/library/Link-Library_Renaissance_Magic.html',
          '/library/Link-Library_Theosophy_Anthroposophy.html',
        ],
      },
    ],
  },
  alchemyweb: {
    hosts: [
      {
        host: 'alchemywebsite.com',
        paths: [
          '/texts.html',
          '/texts_16th.html',
          '/texts_17th.html',
          '/texts_18th.html',
          '/texts_practical.html',
          '/texts_philosophical.html',
          '/images_emblems.html',
          '/emblems.html',
          '/Splendor_Solis_art_project.html',
          '/virtual_museum/floorplan.html',
          '/rosicros.html',
          '/bosch',
        ],
      },
    ],
  },
  alchemylab: {
    hosts: [
      {
        host: 'alchemylab.com',
        paths: [
          '/alchemical_theory.htm',
          '/alchemy_FAQ.htm',
          '/alchemists_books.htm',
          '/alchemists_prayer.htm',
          '/arcana.htm',
          '/axioms.htm',
          '/calcination.htm',
          '/chronology_of_alchemy.htm',
          '/chemical_wedding_rosenkruetz.htm',
          '/christian_rosenkreutz.htm',
          '/apollonius.htm',
          '/bacon.htm',
          '/First_Cause.htm',
          '/Quantum_Will.htm',
        ],
      },
    ],
  },
  avesta: {
    hosts: [
      {
        host: 'avesta.org',
        paths: [
          '/afrin/asb.htm',
          '/alang.htm',
          '/angels.html',
          '/antia/index.html',
          '/avdict/index.html',
          '/vendidad/',
          '/yasna/',
          '/ka/',
          '/visperad/visperad.htm',
        ],
      },
    ],
  },
  iapsop: {
    hosts: [
      {
        host: 'iapsop.com',
        paths: [
          '/archive/materials/index.html',
          '/archive/materials/banner_of_light/index.html',
          '/archive/materials/buddhist_ray/index.html',
          '/archive/materials/communitys_journal/index.html',
          '/archive/materials/etudes_traditionnelles/index.html',
          '/archive/materials/gallery_of_spirit_art/index.html',
          '/archive/materials/harmony/index.html',
          '/archive/materials/human_nature/index.html',
          '/archive/materials/initiates/index.html',
          '/archive/materials/initiation/index.html',
          '/archive/materials/kingdom_of_heaven/index.html',
          '/archive/materials/la_gnose/index.html',
          '/about.html',
        ],
      },
    ],
  },
  yogabooks: {
    hosts: [
      {
        host: 'yogebooks.com',
        paths: [
          '/writings.html',
          '/ibooks.html',
          '/authors.html',
          '/translations.html',
          '/new.html',
          '/info.html',
          '/links.html',
        ],
      },
    ],
  },
  thelema: {
    hosts: [
      {
        host: 'thelemapedia.org',
        paths: [
          '/index.php/Aleister_Crowley',
          '/index.php/Alchemy',
          '/index.php/Astrology',
          '/index.php/Babalon',
          '/index.php/Body_of_Light',
          '/index.php/Concepts_in_Thelema',
          '/index.php/Ecclesia_Gnostica_Catholica',
          '/index.php/Esoteric_Organizations',
          '/index.php/Freemasonry',
          '/index.php/Gnostic_Saints',
          '/index.php/Godforms',
          '/index.php/Hadit',
          '/index.php/Hermetic_Order_of_the_Golden_Dawn',
          '/index.php/Agape',
        ],
      },
    ],
  },
  kabbalah: {
    hosts: [
      {
        host: 'digital-brilliance.com',
        paths: [
          '/wp/',
          '/wp/category/kabbalah/',
          '/wp/category/gnosticism/',
          '/wp/category/ritual-and-magic/',
          '/wp/category/tarot/',
          '/wp/category/publications/',
          '/wp/category/literature/',
        ],
      },
    ],
  },
  tarot: {
    hosts: [
      {
        host: 'aeclectic.net',
        paths: [
          '/tarot/',
          '/tarot/cards/list.shtml',
          '/tarot/cards/oracles.shtml',
          '/tarot/best-decks/',
          '/tarot/books/',
          '/tarot/courses/',
        ],
      },
    ],
  },
} as const satisfies Record<string, EsotericRepository>;

/** The repository ids, in the order the vault lists them. */
export type EsotericRepositoryId = keyof typeof ESOTERIC_REPOSITORIES;

/** Is this a source id the registry knows how to draw from? */
export function isEsotericRepository(id: string): id is EsotericRepositoryId {
  return Object.prototype.hasOwnProperty.call(ESOTERIC_REPOSITORIES, id);
}

/**
 * Deep URLs from one live esoteric repository.
 *
 * A host is picked, then a path from its known-good list — and the scheme is
 * alternated, because a few of these archives answer on both and a host that
 * only speaks the older one should still be reachable.
 */
export function randomEsotericRepositoryPaths(
  id: EsotericRepositoryId,
  options: { random?: () => number; count?: number } = {},
): string[] {
  const { random = Math.random, count = 12 } = options;
  // Widened deliberately: the registry's entries are `as const` tuples, and the
  // draw only needs the interface, not each host's exact literal type.
  const hosts: EsotericRepository['hosts'] = ESOTERIC_REPOSITORIES[id].hosts;
  const urls: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count * 3 && urls.length < count; i += 1) {
    const chosen = pick(hosts, random);
    const scheme = random() < 0.5 ? 'https' : 'http';
    const url = `${scheme}://${chosen.host}${pick(chosen.paths, random)}`;
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

/**
 * The Internet Archive collections and subjects worth drawing a random book
 * from. The Advanced Search API takes these as Lucene queries; `sort=random`
 * does the drawing, so a query on thousands of rows returns an arbitrary record
 * — and `mode/2up` opens it in the raw two-page reader.
 */
export const IA_OCCULT_COLLECTIONS = [
  'collection:folkscanomy_occult',
  'subject:"occultism"',
  'subject:"alchemy"',
  'subject:"grimoire"',
  'subject:"hermeticism"',
  'subject:"demonology"',
  'subject:"kabbalah"',
  'subject:"theosophy"',
  'subject:"magick"',
  'title:("key of solomon")',
  'title:("lesser key")',
  'title:("goetia")',
  'title:("grimoire")',
  'title:("picatrix")',
  'title:("corpus hermeticum")',
  'title:("zohar")',
  'title:("kybalion")',
  'title:("nag hammadi")',
  'collection:opensource AND subject:"magic"',
  'collection:opensource AND subject:"alchemy"',
] as const;

/**
 * The dead-but-resurrectable: real pages on hosts that refuse to be framed live
 * and render perfectly from the Wayback Machine.
 *
 * sacred-texts.com answers `403` to every agent, and hermetic.com — now a
 * Cloudflare-guarded DokuWiki — sends `X-Frame-Options: SAMEORIGIN`. Both hold
 * primary material the live web keeps behind a wall: the whole grimoire shelf,
 * the alchemical corpus, the Hermetic Library's encyclopedia. Every URL below
 * was harvested from the sections' own archived indexes, so it is a real page
 * rather than a guess, and the loader in `randomWaybackOccult` names each one by
 * a bare year, letting the archive find the nearest capture. There is no CDX
 * query anywhere in this source, which keeps it clear of the strict rate limit
 * that endpoint imposes.
 */
export const WAYBACK_ARCHIVE_TEXTS: readonly { url: string; label: string }[] = [
  /* sacred-texts.com — the Grimoires shelf. */
  { url: 'https://sacred-texts.com/grim/index.htm', label: 'Grimoires' },
  { url: 'https://sacred-texts.com/grim/kos/index.htm', label: 'The Key of Solomon the King' },
  { url: 'https://sacred-texts.com/grim/lks/index.htm', label: 'The Lesser Key of Solomon' },
  { url: 'https://sacred-texts.com/grim/abr/index.htm', label: 'The Book of the Sacred Magic of Abramelin the Mage' },
  { url: 'https://sacred-texts.com/grim/bcm/index.htm', label: 'The Book of Ceremonial Magic' },
  { url: 'https://sacred-texts.com/grim/magus/index.htm', label: 'The Magus' },
  { url: 'https://sacred-texts.com/grim/moses6/index.htm', label: 'The Sixth Book of Moses' },
  { url: 'https://sacred-texts.com/grim/moses7/index.htm', label: 'The Seventh Book of Moses' },
  /* sacred-texts.com — Esoteric and Occult. */
  { url: 'https://sacred-texts.com/eso/index.htm', label: 'Esoteric and Occult' },
  { url: 'https://sacred-texts.com/eso/pym/index.htm', label: 'The Divine Pymander of Hermes Trismegistus' },
  { url: 'https://sacred-texts.com/eso/vow/index.htm', label: 'The Virgin of the World' },
  { url: 'https://sacred-texts.com/eso/isi/index.htm', label: 'The Isiac Tablet of Cardinal Bembo' },
  { url: 'https://sacred-texts.com/eso/ldjb/index.htm', label: 'The Life and Doctrines of Jacob Boehme' },
  { url: 'https://sacred-texts.com/eso/coz/index.htm', label: 'The Chaldean Oracles of Zoroaster' },
  { url: 'https://sacred-texts.com/eso/cc/index.htm', label: 'Cosmic Consciousness' },
  { url: 'https://sacred-texts.com/eso/sob/index.htm', label: 'The Science of Breath' },
  { url: 'https://sacred-texts.com/eso/ryo/index.htm', label: 'Raja Yoga' },
  { url: 'https://sacred-texts.com/eso/goal/index.htm', label: 'The Goal of Life' },
  { url: 'https://sacred-texts.com/eso/cuts/index.htm', label: 'The Cloud Upon the Sanctuary' },
  { url: 'https://sacred-texts.com/eso/theo/index.htm', label: 'Theosophy' },
  { url: 'https://sacred-texts.com/eso/nop/index.htm', label: 'Numbers: Their Occult Power and Mystic Virtues' },
  { url: 'https://sacred-texts.com/eso/kyb/index.htm', label: 'The Kybalion' },
  { url: 'https://sacred-texts.com/eso/sat/index.htm', label: 'The Signature of All Things' },
  { url: 'https://sacred-texts.com/eso/cjb/index.htm', label: 'The Confessions of Jacob Boehme' },
  { url: 'https://sacred-texts.com/eso/pnm/index.htm', label: 'The Philosophy of Natural Magic' },
  { url: 'https://sacred-texts.com/eso/cdg/index.htm', label: 'Comte de Gabalis' },
  { url: 'https://sacred-texts.com/eso/wota/index.htm', label: 'Wisdom of the Ages' },
  { url: 'https://sacred-texts.com/eso/htaq/index.htm', label: 'Hidden Treasures of the Ancient Qabalah' },
  { url: 'https://sacred-texts.com/eso/osi/index.htm', label: 'Occult Science in India' },
  { url: 'https://sacred-texts.com/eso/tha/index.htm', label: 'The Human Atmosphere' },
  { url: 'https://sacred-texts.com/eso/moq/index.htm', label: 'Mysteries of the Qabalah' },
  { url: 'https://sacred-texts.com/eso/levi/phs/index.htm', label: 'Paradoxes of the Highest Science' },
  { url: 'https://sacred-texts.com/eso/to/index.htm', label: 'Tertium Organum' },
  { url: 'https://sacred-texts.com/eso/sta/index.htm', label: 'The Secret Teachings of All Ages' },
  { url: 'https://sacred-texts.com/eso/twp/index.htm', label: 'The Way of Power' },
  { url: 'https://sacred-texts.com/eso/mht/index.htm', label: 'The Most Holy Trinosophia' },
  { url: 'https://sacred-texts.com/eso/um/index.htm', label: 'Unveiled Mysteries' },
  { url: 'https://sacred-texts.com/eso/khw/index.htm', label: 'Knowledge of the Higher Worlds and Its Attainment' },
  { url: 'https://sacred-texts.com/eso/wsl/index.htm', label: 'A Wanderer in the Spirit Lands' },
  { url: 'https://sacred-texts.com/eso/jlgi/index.htm', label: 'Jesus, the Last Great Initiate' },
  { url: 'https://sacred-texts.com/eso/dsc/index.htm', label: 'Yoga Lessons for Developing Spiritual Consciousness' },
  { url: 'https://sacred-texts.com/eso/cota/index.htm', label: 'The Consciousness of the Atom' },
  { url: 'https://sacred-texts.com/eso/ihas/index.htm', label: 'Initiation, Human and Solar' },
  { url: 'https://sacred-texts.com/eso/aww/index.htm', label: 'The Art of Worldly Wisdom' },
  { url: 'https://sacred-texts.com/eso/chaos/index.htm', label: 'Chaos Magic Archives' },
  { url: 'https://sacred-texts.com/eso/pridisc.htm', label: 'The Principia Discordia' },
  { url: 'https://sacred-texts.com/eso/taz.htm', label: 'The Temporary Autonomous Zone' },
  { url: 'https://sacred-texts.com/eso/enoch/index.htm', label: 'Enochian Magic Archives' },
  { url: 'https://sacred-texts.com/eso/enoch/callench.htm', label: 'The Calls of Enoch' },
  { url: 'https://sacred-texts.com/eso/ros/index.htm', label: 'Rosicrucian Texts' },
  { url: 'https://sacred-texts.com/eso/topy/topymani.htm', label: 'The TOPY Manifesto' },
  { url: 'https://sacred-texts.com/eso/topy/black.htm', label: 'Thee Sigils Book' },
  /* sacred-texts.com — the Alchemical corpus, the deepest shelf of all. */
  { url: 'https://sacred-texts.com/alc/index.htm', label: 'Alchemy' },
  { url: 'https://sacred-texts.com/alc/hermmuse/index.htm', label: 'The Hermetic Museum' },
  { url: 'https://sacred-texts.com/alc/hm1/index.htm', label: 'The Hermetic Museum, Volume I' },
  { url: 'https://sacred-texts.com/alc/hm2/index.htm', label: 'The Hermetic Museum, Volume II' },
  { url: 'https://sacred-texts.com/alc/emerald.htm', label: 'The Emerald Tablet of Hermes' },
  { url: 'https://sacred-texts.com/alc/goldtrac.htm', label: 'The Golden Tractate of Hermes Trismegistus' },
  { url: 'https://sacred-texts.com/alc/hortulan.htm', label: "Hortulanus' Commentary on the Emerald Tablet" },
  { url: 'https://sacred-texts.com/alc/turba.htm', label: 'The Turba Philosophorum' },
  { url: 'https://sacred-texts.com/alc/turba2.htm', label: 'The Turba Philosophorum, Part II' },
  { url: 'https://sacred-texts.com/alc/harcanum.htm', label: 'The Hermetic Arcanum' },
  { url: 'https://sacred-texts.com/alc/mirror.htm', label: 'The Mirror of Alchemy' },
  { url: 'https://sacred-texts.com/alc/eudoxus.htm', label: 'The Six Keys of Eudoxus' },
  { url: 'https://sacred-texts.com/alc/antimony.htm', label: 'The Triumphal Chariot of Antimony' },
  { url: 'https://sacred-texts.com/alc/catena1.htm', label: 'The Golden Chain of Homer' },
  { url: 'https://sacred-texts.com/alc/emerglor.htm', label: 'The Glory of the World' },
  { url: 'https://sacred-texts.com/alc/coelum.htm', label: 'Coelum Philosophorum' },
  { url: 'https://sacred-texts.com/alc/maryprof.htm', label: 'Mary the Prophetess' },
  { url: 'https://sacred-texts.com/alc/mass.htm', label: 'An Alchemical Mass' },
  { url: 'https://sacred-texts.com/alc/kellystn.htm', label: 'The Stone of the Philosophers' },
  { url: 'https://sacred-texts.com/alc/rbacon2.htm', label: 'Roger Bacon on the Tincture and Oil of Antimony' },
  { url: 'https://sacred-texts.com/alc/paracel1.htm', label: 'Paracelsus: The Treasure of Treasures for Alchemists' },
  { url: 'https://sacred-texts.com/alc/paracel2.htm', label: 'Paracelsus: The Book Concerning the Tincture of the Philosophers' },
  { url: 'https://sacred-texts.com/alc/paracel3.htm', label: 'Paracelsus: The Aurora of the Philosophers' },
  { url: 'https://sacred-texts.com/alc/tschoudy.htm', label: 'Alchemical Catechism' },
  { url: 'https://sacred-texts.com/alc/arr/index.htm', label: 'Alchemy Rediscovered and Restored' },
  { url: 'https://sacred-texts.com/alc/cc/index.htm', label: 'Collectanea Chemica' },
  { url: 'https://sacred-texts.com/alc/philadel.htm', label: 'On the Philadelphian Gold' },
  { url: 'https://sacred-texts.com/alc/freher.htm', label: 'Freher on the Philosophical Work' },
  /* sacred-texts.com — Astrology. */
  { url: 'https://sacred-texts.com/astro/index.htm', label: 'Astrology' },
  { url: 'https://sacred-texts.com/astro/ptb/index.htm', label: "Ptolemy's Tetrabiblos" },
  { url: 'https://sacred-texts.com/astro/aia/index.htm', label: 'An Introduction to Astrology' },
  { url: 'https://sacred-texts.com/astro/ml/index.htm', label: 'Moon Lore' },
  { url: 'https://sacred-texts.com/astro/sb/index.htm', label: 'Solar Biology' },
  { url: 'https://sacred-texts.com/astro/hba/index.htm', label: 'The Hindu Book of Astrology' },
  { url: 'https://sacred-texts.com/astro/argr/index.htm', label: 'Astrology and Religion Among the Greeks and Romans' },
  { url: 'https://sacred-texts.com/astro/slaa/index.htm', label: 'Sun Lore of All Ages' },
  { url: 'https://sacred-texts.com/astro/how/index.htm', label: 'Harmonies of the World' },
  /* sacred-texts.com — Tarot. */
  { url: 'https://sacred-texts.com/tarot/index.htm', label: 'Tarot' },
  { url: 'https://sacred-texts.com/tarot/pkt/index.htm', label: 'The Pictorial Key to the Tarot' },
  { url: 'https://sacred-texts.com/tarot/tob/index.htm', label: 'The Tarot of the Bohemians' },
  { url: 'https://sacred-texts.com/tarot/mathers/index.htm', label: 'The Tarot, by S. L. MacGregor Mathers' },
  { url: 'https://sacred-texts.com/tarot/sot/index.htm', label: 'The Symbolism of the Tarot' },
  { url: 'https://sacred-texts.com/tarot/gbt/index.htm', label: 'General Book of the Tarot' },
  { url: 'https://sacred-texts.com/tarot/ftc/index.htm', label: 'Fortune-Telling by Cards' },
  /* sacred-texts.com — Neopaganism, Wicca and the witch trials. */
  { url: 'https://sacred-texts.com/pag/index.htm', label: 'Neopaganism and Wicca' },
  { url: 'https://sacred-texts.com/pag/aradia/index.htm', label: 'Aradia, or the Gospel of the Witches' },
  { url: 'https://sacred-texts.com/pag/gbos/index.htm', label: 'The Gardnerian Book of Shadows' },
  { url: 'https://sacred-texts.com/pag/gardner.htm', label: 'The Books of Gerald Gardner' },
  { url: 'https://sacred-texts.com/pag/twg.htm', label: 'The White Goddess' },
  { url: 'https://sacred-texts.com/pag/murray.htm', label: 'The Works of Margaret Murray' },
  { url: 'https://sacred-texts.com/pag/wcwe/index.htm', label: 'The Witch-Cult in Western Europe' },
  { url: 'https://sacred-texts.com/pag/frazer/index.htm', label: 'The Golden Bough' },
  { url: 'https://sacred-texts.com/pag/gsft/index.htm', label: 'Gypsy Sorcery and Fortune Telling' },
  { url: 'https://sacred-texts.com/pag/scott/index.htm', label: 'Letters on Demonology and Witchcraft' },
  { url: 'https://sacred-texts.com/pag/sor/index.htm', label: 'The Sorceress' },
  { url: 'https://sacred-texts.com/pag/mm/index.htm', label: 'The Malleus Maleficarum' },
  { url: 'https://sacred-texts.com/pag/kjd/index.htm', label: 'Daemonologie, by King James I' },
  { url: 'https://sacred-texts.com/pag/idr/index.htm', label: 'Irish Druids and Old Irish Religions' },
  { url: 'https://sacred-texts.com/pag/motd/motd.htm', label: 'The Veil of Isis, or Mysteries of the Druids' },
  { url: 'https://sacred-texts.com/pag/boh/index.htm', label: "The Book of Hallowe'en" },
  { url: 'https://sacred-texts.com/pag/iwd/index.htm', label: 'Irish Witchcraft and Demonology' },
  { url: 'https://sacred-texts.com/pag/ppr/index.htm', label: 'Pagan Prayers' },
  /* sacred-texts.com — Demonology, and Gnosticism. */
  { url: 'https://sacred-texts.com/evil/index.htm', label: 'Demonology' },
  { url: 'https://sacred-texts.com/evil/hod/index.htm', label: 'The History of the Devil' },
  { url: 'https://sacred-texts.com/evil/tee/index.htm', label: 'The Evil Eye' },
  { url: 'https://sacred-texts.com/evil/dwf/index.htm', label: 'Devil Worship in France' },
  { url: 'https://sacred-texts.com/evil/dol/index.htm', label: 'The Devils of Loudun' },
  { url: 'https://sacred-texts.com/gno/index.htm', label: 'Gnosticism' },
  { url: 'https://sacred-texts.com/gno/fff/index.htm', label: 'Fragments of a Faith Forgotten' },
  { url: 'https://sacred-texts.com/gno/gar/index.htm', label: 'The Gnostics and Their Remains' },
  { url: 'https://sacred-texts.com/gno/th1/index.htm', label: 'Thrice-Greatest Hermes, Volume I' },
  { url: 'https://sacred-texts.com/gno/th2/index.htm', label: 'Thrice-Greatest Hermes, Volume II' },
  { url: 'https://sacred-texts.com/gno/th3/index.htm', label: 'Thrice-Greatest Hermes, Volume III' },
  /* hermetic.com — the Hermetic Library, now a walled DokuWiki. */
  { url: 'https://hermetic.com/hermeneuticon/index', label: 'The Hermeneuticon' },
  { url: 'https://hermetic.com/hermeneuticon/abrahadabra', label: 'Abrahadabra' },
  { url: 'https://hermetic.com/hermeneuticon/abramelin', label: 'Abramelin' },
  { url: 'https://hermetic.com/hermeneuticon/abu-mashar', label: "Abu Ma'shar" },
  { url: 'https://hermetic.com/hermeneuticon/ath-vel-via-vitae', label: 'ATh vel Via Vitae' },
  { url: 'https://hermetic.com/hermeneuticon/michael-maier', label: 'Michael Maier' },
  { url: 'https://hermetic.com/hermeneuticon/heinrich-khunrath', label: 'Heinrich Khunrath' },
  { url: 'https://hermetic.com/hermeneuticon/pythagoras-of-samos', label: 'Pythagoras of Samos' },
  { url: 'https://hermetic.com/hermeneuticon/oil-of-abramelin', label: 'Oil of Abramelin' },
  { url: 'https://hermetic.com/hermeneuticon/abramelin-incense', label: 'Abramelin Incense' },
  { url: 'https://hermetic.com/hermeneuticon/lamashtu', label: 'Lamashtu' },
  { url: 'https://hermetic.com/hermeneuticon/rose-edith-kelly', label: 'Rose Edith Kelly' },
  { url: 'https://hermetic.com/hermeneuticon/leah-hirsig', label: 'Leah Hirsig' },
  { url: 'https://hermetic.com/hermeneuticon/saints-of-ecclesia-gnostica-catholica', label: 'Saints of Ecclesia Gnostica Catholica' },
  { url: 'https://hermetic.com/hermeneuticon/frederick-v-the-elector-palatine', label: 'Frederick V, the Elector Palatine' },
  { url: 'https://hermetic.com/figures/index', label: 'Figures of the Tradition' },
  { url: 'https://hermetic.com/fundamentals/index', label: 'Fundamentals' },
  { url: 'https://hermetic.com/fraternity/index', label: 'Fraternity' },
  { url: 'https://hermetic.com/reflections/index', label: 'Reflections' },
  { url: 'https://hermetic.com/concordance/index', label: 'Concordance' },
  { url: 'https://hermetic.com/serapeion/at-daggers-drawn', label: 'At Daggers Drawn' },
  { url: 'https://hermetic.com/sabazius/pythagoras', label: 'Sabazius on Pythagoras' },
  { url: 'https://hermetic.com/hubert/the-wild-hunt-of-the-untersberg', label: 'The Wild Hunt of the Untersberg' },
  { url: 'https://hermetic.com/crowley/astrology/your-place-among-the-stars/moon-in-capricorn', label: 'Crowley — Moon in Capricorn' },
] as const;

/* ---------------------------------------------------------------- plumbing */

/** Base URLs, overridable so a fixture can stand in for a test. */
const IA_SEARCH_ROOT = (process.env.IA_SEARCH_ROOT ?? 'https://archive.org/advancedsearch.php').replace(/\?$/, '');
const IA_DETAILS_ROOT = (process.env.IA_DETAILS_ROOT ?? 'https://archive.org/details').replace(/\/$/, '');
const WAYBACK_REPLAY_ROOT = (
  process.env.WAYBACK_REPLAY_ROOT ?? 'https://web.archive.org/web'
).replace(/\/$/, '');
/**
 * The snapshot the replay names. A bare year is not a specific capture — the
 * archive resolves it to the nearest one that exists — which is what makes the
 * corpus below work without querying the CDX index at all.
 */
const WAYBACK_SNAPSHOT = (process.env.WAYBACK_SNAPSHOT ?? '2024').replace(/^\/+|\/+$/g, '');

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
 * A promise-chain gate, one lane per endpoint, plus a per-lane cooldown.
 *
 * The metadata APIs here are generous but not unlimited, and a burst of sweeps
 * would otherwise arrive as a burst of requests. Serialising per host costs a
 * few hundred milliseconds and keeps every source polite enough to stay
 * available — the Internet Archive's own APIs in particular answer a burst with
 * a `429` within seconds.
 */
const gates = new Map<string, Promise<void>>();
const lastCallAt = new Map<string, number>();
const cooldownUntil = new Map<string, number>();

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

/** A `fetch` that never throws: returns the response, or null on any failure. */
async function get(
  url: string,
  lane: string,
  minIntervalMs: number,
  accept: string,
): Promise<Response | null> {
  if (Date.now() < (cooldownUntil.get(lane) ?? 0)) return null;
  await pace(lane, minIntervalMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': USER_AGENT, accept },
    });
    if (!res.ok) {
      // A 429 is the endpoint saying "later" — the whole lane waits, so a burst
      // of sweeps cannot turn one rate limit into a run of them.
      if (res.status === 429) cooldownUntil.set(lane, Date.now() + 45_000);
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return null;
    }
    return res;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A JSON `fetch` that never throws. */
async function getJson(url: string, lane: string, minIntervalMs: number): Promise<unknown | null> {
  const res = await get(url, lane, minIntervalMs, 'application/json');
  if (!res) return null;
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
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

/* ----------------------------------------------------- strategy interception */

/**
 * A search query aimed at public-domain text dumps rather than the open web.
 *
 * Used when "general networks" (Brave, Mojeek) are intercepted: instead of a
 * random dictionary word, the query names a genuine occult subject and points at
 * the places that actually hold the material — the Internet Archive and the
 * legacy text roots themselves.
 */
export function randomEsotericQuery(random: () => number): string {
  const keyword =
    random() < 0.5 ? pick(HISTORICAL_META_KEYWORDS, random) : randomArcaneQuery(random);
  const shape = random();
  if (shape < 0.35) return `site:archive.org ${keyword}`;
  if (shape < 0.6) return `${keyword} (filetype:pdf OR filetype:txt)`;
  if (shape < 0.8) return `${keyword} grimoire`;
  return `${keyword} ${pick(LEGACY_WEB_ROOTS, random)}`;
}

/* ------------------------------------------------------- A: Internet Archive */

/**
 * Random books from the Internet Archive's occult text collections.
 *
 * `sort[]=random` is the drawing: the Advanced Search API pages a Lucene index,
 * and asking it to sort randomly means the record that comes back is an
 * arbitrary row. Each identifier is opened in the raw two-page reader,
 * `mode/2up`, which renders without the site chrome.
 */
export async function randomArchiveTexts(options: {
  random?: () => number;
  count?: number;
} = {}): Promise<string[]> {
  const { random = Math.random, count = 12 } = options;

  // Oversample: a record may be missing its identifier, or duplicate one already
  // drawn, so ask for more rows than we need and trim to `count`.
  const wanted = Math.min(100, Math.max(10, count * 3));
  const params = new URLSearchParams();
  params.set('q', pick(IA_OCCULT_COLLECTIONS, random));
  params.append('fl[]', 'identifier');
  params.set('rows', String(wanted));
  params.set('page', '1');
  params.set('output', 'json');
  params.append('sort[]', 'random');

  const json = await getJson(`${IA_SEARCH_ROOT}?${params}`, 'ia', 1_500);
  const docs = arr(obj(json)?.response, 'docs');

  const urls: string[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    const identifier = str(doc, 'identifier');
    if (!identifier) continue;
    // Identifiers are path segments; anything odd would make a broken reader URL.
    if (!/^[A-Za-z0-9._-]+$/.test(identifier)) continue;
    const url = `${IA_DETAILS_ROOT}/${identifier}/mode/2up`;
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }

  shuffle(urls, random);
  return urls.slice(0, count);
}

/* --------------------------------------------------------- B: grimoire corpus */

/**
 * The primary sources themselves, drawn straight from `GRIMOIRE_TEXTS`.
 *
 * This is the one source that needs no network at all: the corpus is the
 * hand-verified full texts of the grimoire tradition, so a draw is guaranteed to
 * be genuine occult knowledge rather than a search result that might be about
 * it. The ordinary gates still decide whether it renders, which keeps the source
 * honest if a host ever moves.
 */
export function randomGrimoireTexts(options: { random?: () => number; count?: number } = {}): string[] {
  const { random = Math.random, count = 12 } = options;
  const pool = [...GRIMOIRE_TEXTS];
  shuffle(pool, random);
  return pool.slice(0, count);
}

/* ---------------------------------------------------- E: the Wayback dead */

/**
 * Pages from occult hosts the live web will not frame, replayed from the archive.
 *
 * The corpus is harvested by hand (see `WAYBACK_ARCHIVE_TEXTS`), so this source
 * needs no index query at all: it draws a page, and hands back the archive's
 * replay of it. Naming the capture by a bare year lets the archive find the
 * nearest snapshot, which sidesteps the CDX endpoint's strict rate limit
 * entirely — the old implementation queried it and answered `429` far more often
 * than it answered with pages. Landing inside the replay, the reader can walk the
 * whole book: the archived pages keep their own internal links.
 */
export function randomWaybackOccult(options: { random?: () => number; count?: number } = {}): string[] {
  const { random = Math.random, count = 12 } = options;
  const pool = [...WAYBACK_ARCHIVE_TEXTS];
  shuffle(pool, random);
  return pool.slice(0, count).map((page) => `${WAYBACK_REPLAY_ROOT}/${WAYBACK_SNAPSHOT}/${page.url}`);
}

