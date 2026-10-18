/**
 * resurrection — the Webring Resurrection source.
 *
 * A webring was a circle of hand-kept sites on one subject: each member carried
 * a little nav box with PREV, NEXT, LIST and RANDOM, and the ring's manager
 * hosted the loop. Between 1994 and the mid-2000s there were tens of thousands
 * of them — WebRing alone ran 80,000 rings on 1.5 million pages by January 2000
 * — and then the systems died. WebRing was sold three times and went dark on
 * 15 August 2020; RingSurf's links all 504'd by 2021; Bomis, Looplink, The Rail,
 * OneSeek's WebChains, MIMAnet, CrickRock, WebRingo and Alt-Webring are gone.
 * The rings were never switched off; the sites simply stopped loading, and the
 * circles are still out there, one dead link at a time.
 *
 * This source walks them again. The corpus is not harvested by querying the
 * Wayback Machine at run time — that endpoint rate limits hard (the Archived
 * Sites source paces itself to one query every six seconds because of it), and
 * a bare-year replay is worse than useless here: ask for a 2003 Geocities page
 * and the Machine will happily hand back the 2025 domain-squatter version. So
 * the corpus comes from a project that already did the excavation:
 *
 *   alt-webring.com, rebuilt in late 2025 by bad.download from content the
 *   Internet Archive preserved. It is a directory of 433 former Alt-Webring
 *   rings and 3,023 former member sites, and every member link on it is a
 *   fully-resolved Wayback snapshot URL — the exact capture, already chosen,
 *   already dated.
 *
 * That resolution is the gift. Each entry arrives as `<timestamp>/<original>`,
 * which is precisely the pair the Archived Sites source assembles by hand, so
 * this source can drop its candidates straight into the same replay machinery:
 * the address the page *had* goes in the URL bar, and the canvas loads the
 * snapshot through `replayUrl`, toolbar-free, exactly as an archived site does.
 *
 * What makes it a tool rather than a pile of URLs is that the ring survives the
 * trip. A sweep commits to one ring and carries the whole rosters with it — the
 * ring's name, its ringmaster's own description of it, and every member with the
 * name and blurb that member listed — so the viewer can offer the thing the ring
 * always offered: PREV, NEXT, RANDOM, and a list of every site in the circle.
 * Landing on the first member reconstructs the whole loop.
 *
 * A sweep draws from one ring rather than mixing rings, for the reason the
 * Webring Neighbor Jumper gives: a batch that samples several rings is a race
 * won by whichever ring has the fastest hosts, and the ring would stop being the
 * unit of the thing. Ring selection is weighted by the square root of the
 * member count, so a nine-member clown ring is not drowned by a 143-member
 * fiber-arts ring.
 *
 * The directory is fetched once an hour and cached, each fetch fails soft, and a
 * hand-baked snapshot of eight rings keeps the source alive if alt-webring.com
 * is ever unreachable — the same insurance the Webring Neighbor Jumper keeps,
 * with the same provenance: every URL below was taken from the directory.
 */

import { replayUrl } from './archive';

/** How long the parsed directory is trusted (ms). */
const LIST_TTL_MS = 60 * 60 * 1000;
/** Per-request timeout (ms). The directory is one large page. */
const REQUEST_TIMEOUT_MS = 25_000;
/** A ring this small is not worth a sweep. */
const MIN_MEMBERS = 3;
/** How much of any one description travels to the viewer. */
const DESC_LIMIT = 180;

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

/** Where the directory lives. Overridable so a fixture can stand in for a test. */
const DIRECTORY_URL = process.env.RESURRECTION_DIRECTORY_URL ?? 'https://alt-webring.com/';

/** One member of a ring: a dead site, and the snapshot that still holds it. */
export interface ResurrectedMember {
  /** The site's own title, as it was listed in the ring. */
  name: string;
  /** The address the site had while the ring was alive. */
  url: string;
  /**
   * When the snapshot was taken, `YYYYMMDDhhmmss`.
   *
   * `embedUrl` is built from this, so the pair is redundant — but the two have
   * different readers. The engine hands the stamp to the replay gate (the same
   * half of the record a URL cannot carry that Archived Sites assembles by
   * hand), and the viewer hands the finished `embedUrl` to an iframe when a
   * visitor walks the ring.
   */
  timestamp: string;
  /** The Wayback replay to load on the canvas, with no toolbar bolted on. */
  embedUrl: string;
  /** The member's own one-line blurb, as written by its webmaster. */
  description: string;
}

/** A ring, whole: its identity, its blurb, and its roster. */
export interface ResurrectedRing {
  /** Stable id, from the directory's own anchor (`ring-stl` → `stl`). */
  id: string;
  /** The ring's name, as its ringmaster typed it. */
  name: string;
  /** The ring's own description of itself. */
  description: string;
  /** The ring's archived front page, replayed. */
  homeEmbedUrl: string;
  /** Every member, in ring order. */
  members: ResurrectedMember[];
  /** Which member of the ring is on the canvas. */
  index: number;
}

/** One draw: a ring, and the member of it that was picked this time. */
export interface ResurrectionDraw {
  ring: ResurrectedRing;
  member: ResurrectedMember;
}

/* ------------------------------------------------------------- the parser */

/** The member's blurb, when one follows its link closely enough to belong to it. */
const SITE_DESCRIPTION = /<span class="site-description">([\s\S]*?)<\/span>/g;
/** How far after a member link its own blurb may start. */
const DESC_WINDOW = 600;

/** HTML to a single readable line. */
function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&rsquo;/gi, '\u2019')
    .replace(/&lsquo;/gi, '\u2018')
    .replace(/&ldquo;/gi, '\u201c')
    .replace(/&rdquo;/gi, '\u201d')
    .replace(/&mdash;/gi, '\u2014')
    .replace(/&ndash;/gi, '\u2013')
    .replace(/&hellip;/gi, '\u2026')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cut a description to something a strip can hold. */
function clip(value: string): string {
  if (value.length <= DESC_LIMIT) return value;
  return `${value.slice(0, DESC_LIMIT - 1).trimEnd()}\u2026`;
}

/**
 * A directory replay URL back to its two useful halves: when, and where.
 *
 * The directory lists members as `https://web.archive.org/web/<stamp>/<original>`,
 * sometimes with a Wayback modifier (`if_`, `cs_`, `js_`) between the stamp and
 * the address. What this source wants is the pair, because the replay it serves
 * is rebuilt through `replayUrl` — the same toolbar-free form the Archived Sites
 * source uses, and the same env override.
 */
function unwrap(href: string): { timestamp: string; url: string } | null {
  const match = /^https?:\/\/web\.archive\.org\/web\/(\d{14})(?:[a-z_]{0,4})?\/(https?:\/\/.+)$/.exec(
    href,
  );
  if (!match) return null;
  return { timestamp: match[1], url: match[2].replace(/&amp;/g, '&') };
}

const ENTRY_MARK = '<div class="webring-entry">';
const HEADER = /<div class="webring-header" id="ring-([^"]+)">\s*<h3>\s*<a href="([^"]+)"[\s\S]{0,200}?>([\s\S]*?)<\/a>/;
const RING_DESCRIPTION = /<p class="webring-description">([\s\S]*?)<\/p>/;
const MEMBER =
  /<a href="(https?:\/\/web\.archive\.org\/web\/\d{14}[^"]*)"[^>]*data-cabin-event="main-site-[^"]*"[^>]*>([\s\S]*?)<\/a>/g;

/**
 * The whole directory, as rings.
 *
 * Split first, then parse each block on its own: the directory is one 2 MB page
 * of 433 entries, and regexes scoped to a single entry cannot wander into the
 * next one. Rings that resolve to nothing (`not every entry has a link to
 * browse`) are dropped rather than shipped as empty draws.
 */
export function parseDirectory(html: string): ResurrectedRing[] {
  const rings: ResurrectedRing[] = [];

  for (const block of html.split(ENTRY_MARK).slice(1)) {
    const header = HEADER.exec(block);
    if (!header) continue;

    const id = header[1];
    const home = unwrap(header[2]);
    const name = text(header[3]);
    const description = RING_DESCRIPTION.exec(block);

    const members: ResurrectedMember[] = [];
    const seen = new Set<string>();
    MEMBER.lastIndex = 0;

    for (let match = MEMBER.exec(block); match; match = MEMBER.exec(block)) {
      const resolved = unwrap(match[1]);
      if (!resolved) continue;
      if (seen.has(resolved.url)) continue;
      seen.add(resolved.url);

      // The blurb belongs to whichever link precedes it, so it is only claimed
      // when it starts before the next member link could plausibly begin.
      SITE_DESCRIPTION.lastIndex = match.index + match[0].length;
      const blurb = SITE_DESCRIPTION.exec(block);
      const owns =
        blurb !== null && blurb.index - (match.index + match[0].length) < DESC_WINDOW;

      members.push({
        name: clip(text(match[2])) || resolved.url,
        url: resolved.url,
        timestamp: resolved.timestamp,
        embedUrl: replayUrl(resolved.url, resolved.timestamp),
        description: owns ? clip(text(blurb[1])) : '',
      });
    }

    if (members.length < MIN_MEMBERS) continue;

    rings.push({
      id,
      name: name || id,
      description: clip(text(description?.[1] ?? '')),
      homeEmbedUrl: home ? replayUrl(home.url, home.timestamp) : members[0].embedUrl,
      members,
      index: 0,
    });
  }

  return rings;
}

/* -------------------------------------------------------------- the loader */

/**
 * A hand-baked snapshot of the directory, for when alt-webring.com is down.
 *
 * Same provenance as everything else here — every URL was taken from the
 * directory, which took it from the Internet Archive. Eight rings rather than
 * four hundred and thirty-three: enough that the source still behaves like
 * itself with no network, small enough to keep in the repo.
 */
/** The baked snapshot: eight rings, every URL taken from the directory. */
const FALLBACK_RINGS: readonly ResurrectedRing[] = [
  {
    id: "124",
    name: "Clowns",
    description: "The CLOWN WebRing connects Clowns, Clowns, & more Clowns! The Web Ring is an inter-connected list of sites related to Clowns. If you are looking for Clowns this is the place to go ",
    homeEmbedUrl: `${replayUrl("http://webrings.bendall.de/clowns.html", "20140101081626")}`,
    members: [
      {
        name: "BrightSpot - Home of BrightEyes the Clown",
        url: "http://www.brighteyestheclown.com/",
        timestamp: "20070315055336",
        embedUrl: `${replayUrl("http://www.brighteyestheclown.com/", "20070315055336")}`,
        description: "Clowning and stuff",
      },
      {
        name: "The Circus Community",
        url: "http://circus.bendall.de/",
        timestamp: "20101212063641",
        embedUrl: `${replayUrl("http://circus.bendall.de/", "20101212063641")}`,
        description: "The CIRCUS COMMUNITY Ring connects Circuses Worldwide (including Youth Circuses,) Circus Web Pages, Makers of Circus Equipment and Circus Enthusiasts. Circus Schools and Museums ar",
      },
      {
        name: "A Circus Week",
        url: "http://circus1950.fortunecity.com/",
        timestamp: "20101213154534",
        embedUrl: `${replayUrl("http://circus1950.fortunecity.com/", "20101213154534")}`,
        description: "I was on holiday, many years ago. Three weeks holiday, it was, (!) and I had no idea what I was going to do, Someting, obviously",
      },
      {
        name: "Clown School + Costume and Supplies",
        url: "http://www.clowning4christ.com/",
        timestamp: "20101213154346",
        embedUrl: `${replayUrl("http://www.clowning4christ.com/", "20101213154346")}`,
        description: "Clown schools for the beginner as well as the advanced clown. If you want training at it best, come see us - And - Clown Costumes and Clown Supplies.",
      },
      {
        name: "LaughingStock Productions",
        url: "http://www.clowns4all.com/lsplinks.html",
        timestamp: "20090109112534",
        embedUrl: `${replayUrl("http://www.clowns4all.com/lsplinks.html", "20090109112534")}`,
        description: "A clown for North Central Indiana and South Western Michigan.",
      },
      {
        name: "Houstons Clown",
        url: "http://www.houstonsclown.com/",
        timestamp: "20101213154641",
        embedUrl: `${replayUrl("http://www.houstonsclown.com/", "20101213154641")}`,
        description: "Houstons Clown provides clowns, face-painters, balloon twisters, magicians, and theme party characters for birthdays and all other special events in need of quality childrens enter",
      },
      {
        name: "Clown Town",
        url: "http://totallyrings.yolasite.com/caringwomen.php",
        timestamp: "20101019223926",
        embedUrl: `${replayUrl("http://totallyrings.yolasite.com/caringwomen.php", "20101019223926")}`,
        description: "New site Dedicated to Clowns",
      },
    ],
    index: 0,
  },
  {
    id: "997",
    name: "Rise Against Terrible Schools",
    description: "Anti-school ring. An attempt to link together the many different people from all over the world who are either trying to do something to change schools for the better, or help peop",
    homeEmbedUrl: `${replayUrl("http://www.school-survival.net/network/", "20140101081626")}`,
    members: [
      {
        name: "Unschooling",
        url: "http://geocities.com/moonwindstarsky",
        timestamp: "20060502105641",
        embedUrl: `${replayUrl("http://geocities.com/moonwindstarsky", "20060502105641")}`,
        description: "anything unschooling",
      },
      {
        name: "Ami's Anti-School Zone",
        url: "http://www.geocities.com/iamananka/index2.html",
        timestamp: "20060502105743",
        embedUrl: `${replayUrl("http://www.geocities.com/iamananka/index2.html", "20060502105743")}`,
        description: "My one great mission in this life is to help as many kids as possible find a legal, non-violent way out of public school. Kids know school is bad - they have to deal with it almost",
      },
      {
        name: "Defendyoursites",
        url: "http://defendyoursites.tripod.com/",
        timestamp: "20111112083752",
        embedUrl: `${replayUrl("http://defendyoursites.tripod.com/", "20111112083752")}`,
        description: "We provide information and resources on how to maintain a blog or website safe from the censorship of schools and also how to safely (free from school retaliation) protest any scho",
      },
      {
        name: "Big Happy Learnin' Place",
        url: "http://bighappylearninplace.blogspot.com/",
        timestamp: "20111112090525",
        embedUrl: `${replayUrl("http://bighappylearninplace.blogspot.com/", "20111112090525")}`,
        description: "A satirical blog which questions the school system through \"life lessons\", quotations about education, and by promoting homeschooling and unschooling.",
      },
      {
        name: "Launchpad",
        url: "http://www.launchpadmovement.com/",
        timestamp: "20101213061846",
        embedUrl: `${replayUrl("http://www.launchpadmovement.com/", "20101213061846")}`,
        description: "We are a group devoted to fighting for youth rights and fighting to stop the oppression put upon the youth in todays world.",
      },
      {
        name: "Carmentin Valley",
        url: "http://www.carmenrao.com/",
        timestamp: "20060502105652",
        embedUrl: `${replayUrl("http://www.carmenrao.com/", "20060502105652")}`,
        description: "A website created by a high school senior that was kicked out of school for going on a stage and politely, and eloquently telling people how he was stepped on in school.",
      },
      {
        name: "RATS Network",
        url: "http://www.school-survival.net/network",
        timestamp: "20111112083137",
        embedUrl: `${replayUrl("http://www.school-survival.net/network", "20111112083137")}`,
        description: "Rise Against Terrible Schools headquarters.",
      },
      {
        name: "STUDENTS OF FREEDOM",
        url: "http://www.freewebs.com/studentsoffreedom/",
        timestamp: "20111112083043",
        embedUrl: `${replayUrl("http://www.freewebs.com/studentsoffreedom/", "20111112083043")}`,
        description: "The S.O.F. is a non-profit organization that is dedicated to helping students get treated as equalls, or to help ighten or even elimanate punisments for unreasonable school rules.",
      },
      {
        name: "Scared of School",
        url: "http://www.scared-of-school.tk/",
        timestamp: "20111112084220",
        embedUrl: `${replayUrl("http://www.scared-of-school.tk/", "20111112084220")}`,
        description: "Site for those who have experienced school phobia/a fear of school or who have had to refuse to attend school. Gives advice on alternative education, bullying, anxiety etc.",
      },
      {
        name: "School Survival",
        url: "http://www.school-survival.net/",
        timestamp: "20111112085906",
        embedUrl: `${replayUrl("http://www.school-survival.net/", "20111112085906")}`,
        description: "Anti-school site featuring discussions on school issues, articles, protesting guides, news on youth rights issues and a directory of links to related resources.",
      },
    ],
    index: 0,
  },
  {
    id: "666",
    name: "(Dutch) Rock Coverbands Webring",
    description: "Een webring voor nederlandse Rock coverbands.",
    homeEmbedUrl: `${replayUrl("http://www.shinbone.nl/webring/webring.html", "20140101081626")}`,
    members: [
      {
        name: "Dr. Phil - The band",
        url: "http://www.drphil-theband.nl/",
        timestamp: "20111112211702",
        embedUrl: `${replayUrl("http://www.drphil-theband.nl/", "20111112211702")}`,
        description: "Powerrock met een groovy en strakke beat",
      },
      {
        name: "Federal Offence rock coverband",
        url: "http://www.federaloffence.com/Links.htm",
        timestamp: "20101213073218",
        embedUrl: `${replayUrl("http://www.federaloffence.com/Links.htm", "20101213073218")}`,
        description: "Federal Offence, de no-nonsense rock coverband uit Noord-Brabant. herkenbaar, onverwacht, met soms een knipoog naar een ander genre zowel stevig als soms gevoelig, maar altijd gesp",
      },
      {
        name: "Ironic Maiden",
        url: "http://www.ironicmaiden.nl/",
        timestamp: "20101213073550",
        embedUrl: `${replayUrl("http://www.ironicmaiden.nl/", "20101213073550")}`,
        description: "De NL Iron Maiden tribute",
      },
      {
        name: "Shinbone",
        url: "http://www.shinbone.nl/index.html",
        timestamp: "20101213073434",
        embedUrl: `${replayUrl("http://www.shinbone.nl/index.html", "20101213073434")}`,
        description: "Classic Power Rock",
      },
    ],
    index: 0,
  },
  {
    id: "airnav",
    name: "Air Navigation \"Hobby\"",
    description: "Hobbie Air navigation sites, AirNav, SBS, Air radio all welcome. Hobbie Air Navigation suppliers also welcome",
    homeEmbedUrl: `${replayUrl("http://www.g0hwc.com/airnav_webring.html", "20140101081626")}`,
    members: [
      {
        name: "AIRNAV LIVE NORTH WALES",
        url: "http://www.qsl.net/2w1fjz/airnav.html",
        timestamp: "20111112144700",
        embedUrl: `${replayUrl("http://www.qsl.net/2w1fjz/airnav.html", "20111112144700")}`,
        description: "Radio Ham Call 2W1FJZ. Active on SSTV DRM & SSTV on 80/ 40mtrs Weather Sat downloading pictures.",
      },
      {
        name: "Airnav Live Huntingdon",
        url: "http://tinyurl.com/y4nxfgk",
        timestamp: "20111112144528",
        embedUrl: `${replayUrl("http://tinyurl.com/y4nxfgk", "20111112144528")}`,
        description: "Airnav site in Huntingdon, Cambridgeshire",
      },
      {
        name: "AirNav Live Clacton",
        url: "http://www.g0hwc.com/airnav.html",
        timestamp: "20111112145838",
        embedUrl: `${replayUrl("http://www.g0hwc.com/airnav.html", "20111112145838")}`,
        description: "Live images from my AirNav Radar box",
      },
      {
        name: "G0tys AirNav and Radio",
        url: "http://www.g0tys.co.uk/Airnav.html",
        timestamp: "20111112151934",
        embedUrl: `${replayUrl("http://www.g0tys.co.uk/Airnav.html", "20111112151934")}`,
        description: "Hi my name is steve i am a radio ham and enjoy the airnav system",
      },
      {
        name: "airnav",
        url: "http://www.gw0mmb.co.uk/gw0mmbdrm.html",
        timestamp: "20101025171216",
        embedUrl: `${replayUrl("http://www.gw0mmb.co.uk/gw0mmbdrm.html", "20101025171216")}`,
        description: "airnav llangollen n/wales",
      },
      {
        name: "AirNav Radar Warrington",
        url: "http://www.m0xdj.gofreeserve.com/index.php?p=1_2_Live-Aircraft-Radar",
        timestamp: "20111112143934",
        embedUrl: `${replayUrl("http://www.m0xdj.gofreeserve.com/index.php?p=1_2_Live-Aircraft-Radar", "20111112143934")}`,
        description: "Live Radar based in Warrington Cheshire Covering Liverpool and Manchester",
      },
      {
        name: "Rod Bearden's RadarBox - Lancashire",
        url: "http://rodb.gofreeserve.com/RadarBox/RadarBox.htm",
        timestamp: "20111112144807",
        embedUrl: `${replayUrl("http://rodb.gofreeserve.com/RadarBox/RadarBox.htm", "20111112144807")}`,
        description: "Usually shows live air traffic over North-West England when I'm online, but I tour the world regularly, so you might see live traffic anywhere in the world!",
      },
    ],
    index: 0,
  },
  {
    id: "Angelic",
    name: "Angelic Reflections",
    description: "This ring is for sites that have any inspiration, angels, miracles, a special talent of some kind, etc...{;}Basically anything BUT No sites with porno, nudity, violence, bac langua",
    homeEmbedUrl: `${replayUrl("http://blueopossum.homestead.com/index1.html", "20120430075623")}`,
    members: [
      {
        name: "Angelic Reflections",
        url: "http://blueopossum.homestead.com/index1.html",
        timestamp: "20101212065938",
        embedUrl: `${replayUrl("http://blueopossum.homestead.com/index1.html", "20101212065938")}`,
        description: "This ring is for sites that have any inspiration, angels, miracles, a special talent of some kind, etc...{;}Basically anything BUT No sites with porno, nudity, violence, bac langua",
      },
      {
        name: "My Gardening Help Pages",
        url: "http://opossumsal.homestead.com/index4.html",
        timestamp: "20101212070804",
        embedUrl: `${replayUrl("http://opossumsal.homestead.com/index4.html", "20101212070804")}`,
        description: "Contains gardening tips that have been sent to me over the years by friends and family. Check in often because I'm always adding new articles.",
      },
      {
        name: "Free Animated Gifs",
        url: "http://opossumsal.homestead.com/index11.html",
        timestamp: "20111112204312",
        embedUrl: `${replayUrl("http://opossumsal.homestead.com/index11.html", "20111112204312")}`,
        description: "Here you will find an odd assortment of animated gifs. I am always getting graphics of one sort or another from family and friends. These are just the ones I've used on my pages fr",
      },
      {
        name: "The Voice of Melody",
        url: "http://iam.homewithgod.com/glimpsesofgod/melody.htm",
        timestamp: "20101212070157",
        embedUrl: `${replayUrl("http://iam.homewithgod.com/glimpsesofgod/melody.htm", "20101212070157")}`,
        description: "A teaching tool for creating New Psalms and Songs, complete with illustrated examples; Kingdom Living! Let us learn to sing like angels!",
      },
      {
        name: "My Daily Paintings by Marcella Paliekara",
        url: "http://dailypaintingsbmp.blogspot.com/",
        timestamp: "20101212070031",
        embedUrl: `${replayUrl("http://dailypaintingsbmp.blogspot.com/", "20101212070031")}`,
        description: "I offer small daily works of art for sale. My work is spiritual in nature and inspiring. I have also included uplifting true stories and way to use art for healing.",
      },
      {
        name: "Angel Graphics",
        url: "http://oscomps.homestead.com/Angels/A1.html",
        timestamp: "20111112211120",
        embedUrl: `${replayUrl("http://oscomps.homestead.com/Angels/A1.html", "20111112211120")}`,
        description: "A nice collection of free angel graphics for you. ENJOY!",
      },
      {
        name: "Angels Are Everywhere",
        url: "http://www.opossumsal.com/Angels/Angels.html",
        timestamp: "20111112210526",
        embedUrl: `${replayUrl("http://www.opossumsal.com/Angels/Angels.html", "20111112210526")}`,
        description: "A collection of articles, stories, poetry, crafts, etc. on angels.",
      },
      {
        name: "Spiritual Poetry",
        url: "http://opossumsal.homestead.com/spiritual.html",
        timestamp: "20101212070308",
        embedUrl: `${replayUrl("http://opossumsal.homestead.com/spiritual.html", "20101212070308")}`,
        description: "This is a collection of spiritual poetry that has been sent to me by family and friends over the years. I hope you find something you like.",
      },
      {
        name: "My Favorite Prayers And Blessings",
        url: "http://www.homestead.com/opossumsal/prayers.html",
        timestamp: "20101212070533",
        embedUrl: `${replayUrl("http://www.homestead.com/opossumsal/prayers.html", "20101212070533")}`,
        description: "A growing collection of prayers and blessings.",
      },
      {
        name: "My Spiritual Section",
        url: "http://www.homestead.com/opossumsal/index3.html",
        timestamp: "20101212065912",
        embedUrl: `${replayUrl("http://www.homestead.com/opossumsal/index3.html", "20101212065912")}`,
        description: "These are my spiritaul pages. They contain some of my favorite sites and lots of my favorite prayers.",
      },
    ],
    index: 0,
  },
  {
    id: "AnimalSpirit",
    name: "Animal Spirit",
    description: "Dedicated to the animals of the earth and the Native American's Spiritual connection to them",
    homeEmbedUrl: `${replayUrl("http://blueopossum.homestead.com/AnimalSpirit.html", "20120430075623")}`,
    members: [
      {
        name: "Animal Spirit",
        url: "http://blueopossum.homestead.com/AnimalSpirit.html",
        timestamp: "20120128113316",
        embedUrl: `${replayUrl("http://blueopossum.homestead.com/AnimalSpirit.html", "20120128113316")}`,
        description: "Dedicated to the animals of the earth and the Native American's Spiritual connection to them",
      },
      {
        name: "ANIMAL Teachers",
        url: "http://funkman.org/animal/main/webrings.html",
        timestamp: "20120128113115",
        embedUrl: `${replayUrl("http://funkman.org/animal/main/webrings.html", "20120128113115")}`,
        description: "Animals can teach people many things. Come and learn from the animals. Remember Animals of the Road come part of the way. Animals of the Heart with you always stay.",
      },
      {
        name: "Welcome To My Bird Page",
        url: "http://birdboysplace.com/",
        timestamp: "20111112121919",
        embedUrl: `${replayUrl("http://birdboysplace.com/", "20111112121919")}`,
        description: "A site filled with stories, jokes and information on birds.",
      },
      {
        name: "My Dog Page",
        url: "http://www.opossumsal.com/Rings/Dogrings1.html",
        timestamp: "20120128111136",
        embedUrl: `${replayUrl("http://www.opossumsal.com/Rings/Dogrings1.html", "20120128111136")}`,
        description: "A growing collection of articles, jokes and stories about dogs.",
      },
      {
        name: "The Opossum",
        url: "http://www.opossumsal.com/index12.html",
        timestamp: "20120128113409",
        embedUrl: `${replayUrl("http://www.opossumsal.com/index12.html", "20120128113409")}`,
        description: "This page is dedicated to one of my favorite animals The Opossum!",
      },
      {
        name: "American Indian Horses",
        url: "http://blueopossum.homestead.com/Animals/American.html",
        timestamp: "20120128110019",
        embedUrl: `${replayUrl("http://blueopossum.homestead.com/Animals/American.html", "20120128110019")}`,
        description: "American Indian Horse is defined by the American Indian Horse Registry as being from Spanish Barb, Arabian, Mustang, or Foundation Appaloosa breeds.",
      },
      {
        name: "Top Animal Loving Sites",
        url: "http://osspirit.homestead.com/Topsites/animal.html",
        timestamp: "20120128110511",
        embedUrl: `${replayUrl("http://osspirit.homestead.com/Topsites/animal.html", "20120128110511")}`,
        description: "If you have a site, ring, top site or business about animals (wild or tame), this is the top site for you.",
      },
      {
        name: "My Wolf Page",
        url: "http://www.opossumsal.com/Rings/wolfrings.html",
        timestamp: "20120128111803",
        embedUrl: `${replayUrl("http://www.opossumsal.com/Rings/wolfrings.html", "20120128111803")}`,
        description: "This page is dedicated to the WOLF! It contains a collection of articles about the wolf and links to other similar sites. I'll be adding more as I go along.",
      },
    ],
    index: 0,
  },
  {
    id: "1963",
    name: "Garden Of Friendship Graphics Webring",
    description: "The Garden of Friendship's Graphics Webring is open to all Garden Members who have graphics available for use on their website. This could be through background sets, gifts, callin",
    homeEmbedUrl: `${replayUrl("http://www.gardenoffriendship.org", "20140101081626")}`,
    members: [
      {
        name: "Ann's GOF Dedication Pages",
        url: "http://www.cumbrianlass.co.uk/",
        timestamp: "20111112110603",
        embedUrl: `${replayUrl("http://www.cumbrianlass.co.uk/", "20111112110603")}`,
        description: "GOF dedication pages with a little bit of everything.",
      },
      {
        name: "Whispering Wyllows Graphics",
        url: "http://www.whisperingwyllows.me.uk/",
        timestamp: "20111112103305",
        embedUrl: `${replayUrl("http://www.whisperingwyllows.me.uk/", "20111112103305")}`,
        description: "These are linkware websets.",
      },
      {
        name: "Deb's Wacky World",
        url: "http://www.angelfire.com/oh/Debi316",
        timestamp: "20101213040952",
        embedUrl: `${replayUrl("http://www.angelfire.com/oh/Debi316", "20101213040952")}`,
        description: "My personal site about family, pets, photography, recipes, animals, graphics, adoptables, awards and more.",
      },
      {
        name: "Simply Deelightful",
        url: "http://www.simplydeelightful.net/",
        timestamp: "20111112110645",
        embedUrl: `${replayUrl("http://www.simplydeelightful.net/", "20111112110645")}`,
        description: "Adoptions, Websets, Sigtags, Globes, Quilt Squares and more",
      },
      {
        name: "Garden Of Friendship Graphics",
        url: "http://www.gardenoffriendship.org/",
        timestamp: "20111112102709",
        embedUrl: `${replayUrl("http://www.gardenoffriendship.org/", "20111112102709")}`,
        description: "Graphics available for use on websites. Background sets, gifts, calling cards, sig tags, snowglobes, etc.",
      },
      {
        name: "Crystal Cloud Graphics",
        url: "http://graphics.elysiumgates.com/",
        timestamp: "20100917095826",
        embedUrl: `${replayUrl("http://graphics.elysiumgates.com/", "20100917095826")}`,
        description: "Free web sets, animations and clip art with religious and spiritual themes for personal sites.",
      },
      {
        name: "Tag R Us",
        url: "http://www.pamellasplace.net/",
        timestamp: "20101213041303",
        embedUrl: `${replayUrl("http://www.pamellasplace.net/", "20101213041303")}`,
        description: "Plase I put my tags..",
      },
    ],
    index: 0,
  },
  {
    id: "AlaskanQuilters",
    name: "Alaskan Quilters Blog Ring",
    description: "Quilters in the state of Alaska (USA) who blog about their quilting and life in The Great Land!",
    homeEmbedUrl: `${replayUrl("http://alaskanquilters.blogspot.com/", "20140101081626")}`,
    members: [
      {
        name: "Bits: Bountiful Ideas To Share",
        url: "http://roxanestoner.blogspot.com/",
        timestamp: "20120125073610",
        embedUrl: `${replayUrl("http://roxanestoner.blogspot.com/", "20120125073610")}`,
        description: "Life's adventures of a french fiber artist living in Alaska and who escapes it once in a while.",
      },
      {
        name: "Our Little Finch Flock Family",
        url: "http://littlefinchflockfamily.blogspot.com/",
        timestamp: "20120124092728",
        embedUrl: `${replayUrl("http://littlefinchflockfamily.blogspot.com/", "20120124092728")}`,
        description: "Our Finch Flock in Alaska",
      },
      {
        name: "WedeWorks",
        url: "http://wwwjudywedemeyer.blogspot.com/",
        timestamp: "20120124121606",
        embedUrl: `${replayUrl("http://wwwjudywedemeyer.blogspot.com/", "20120124121606")}`,
        description: "Creative works (primarily art quilts) and photography by Alaskan Artist Judy Wedemeyer.",
      },
      {
        name: "Something for Sophie",
        url: "http://somethingforsophie.blogspot.com/",
        timestamp: "20120125062458",
        embedUrl: `${replayUrl("http://somethingforsophie.blogspot.com/", "20120125062458")}`,
        description: "Sewing, quilting and crafting in Southeast Alaska",
      },
      {
        name: "Nancy Dobson",
        url: "http://www.nancydobson.blogspot.com/",
        timestamp: "20120125052147",
        embedUrl: `${replayUrl("http://www.nancydobson.blogspot.com/", "20120125052147")}`,
        description: "Art Quilter",
      },
      {
        name: "Main Site",
        url: "http://alaskanquilters.blogspot.com/",
        timestamp: "20120125053118",
        embedUrl: `${replayUrl("http://alaskanquilters.blogspot.com/", "20120125053118")}`,
        description: "Entry Portal for the ring",
      },
      {
        name: "Rebecca's Quilts and Things",
        url: "http://www.rebecca0669.blogspot.com/",
        timestamp: "20120125053128",
        embedUrl: `${replayUrl("http://www.rebecca0669.blogspot.com/", "20120125053128")}`,
        description: "Quilts and things about my life",
      },
      {
        name: "Sarah Raffuse",
        url: "http://sarahraffuse.blogspot.com/",
        timestamp: "20120124091712",
        embedUrl: `${replayUrl("http://sarahraffuse.blogspot.com/", "20120124091712")}`,
        description: "Quilt book co-author living in Anchorage",
      },
      {
        name: "Crazy Crazy Life",
        url: "http://crazystokes.blogspot.com/",
        timestamp: "20120125073615",
        embedUrl: `${replayUrl("http://crazystokes.blogspot.com/", "20120125073615")}`,
        description: "Window into my crazy life - with kids, pets, work, hubby, and hobbies.",
      },
    ],
    index: 0,
  },
];

/** A fresh copy, so a draw can set `index` without touching the constant. */
function fallbackRings(): ResurrectedRing[] {
  return FALLBACK_RINGS.map((ring) => ({
    ...ring,
    members: ring.members.map((member) => ({ ...member })),
  }));
}

/** The parsed directory, refreshed hourly. */
let cache: { rings: ResurrectedRing[]; at: number } | null = null;
/** In-flight refresh, so a burst of sweeps shares one fetch. */
let pending: Promise<ResurrectedRing[]> | null = null;

/** GET the directory, or null on any failure. */
async function fetchDirectory(): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(DIRECTORY_URL, {
      signal: controller.signal,
      redirect: 'follow',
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
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The directory, from cache or freshly fetched. */
async function directory(): Promise<ResurrectedRing[]> {
  if (cache && Date.now() - cache.at < LIST_TTL_MS) return cache.rings;
  if (pending) return pending;

  pending = fetchDirectory()
    .then((html) => {
      const fresh = html ? parseDirectory(html) : [];
      // Only cache a real answer: caching a bad minute at alt-webring would
      // retire the source for an hour over someone else's outage.
      if (fresh.length > 0) cache = { rings: fresh, at: Date.now() };
      return fresh;
    })
    .finally(() => {
      pending = null;
    });

  return pending;
}

/** The rings to draw from, or the baked snapshot. */
async function drawableRings(): Promise<ResurrectedRing[]> {
  const loaded = await directory();
  const usable = loaded.filter((ring) => ring.members.length >= MIN_MEMBERS);
  if (usable.length > 0) return usable;
  return fallbackRings();
}

/* ------------------------------------------------------------------ the draw */

/** Fisher–Yates, in place. */
function shuffle<T>(items: T[], random: () => number): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/**
 * Pick one ring, by weight.
 *
 * `sqrt(memberCount)`, exactly as the Webring Neighbor Jumper does it and for
 * the same reason: the rosters here run from three sites to a hundred and
 * forty-three, and a straight member count would quietly turn the source into
 * "the largest handful of rings, occasionally a small one".
 */
function pickRing(rings: ResurrectedRing[], random: () => number): ResurrectedRing {
  const total = rings.reduce((sum, ring) => sum + Math.sqrt(ring.members.length), 0);
  let ticket = random() * total;
  for (const ring of rings) {
    ticket -= Math.sqrt(ring.members.length);
    if (ticket <= 0) return ring;
  }
  return rings[rings.length - 1];
}

/**
 * One ring, and up to `count` of its members.
 *
 * Every draw carries the whole ring — roster and all — because the ring is the
 * thing being resurrected: the viewer needs its name, its blurb, and every
 * member to offer PREV, NEXT, RANDOM and the list. `index` is the member's real
 * position in the ring, not its position in this batch, so the nav box counts
 * the way the original one did.
 */
export async function randomResurrection(
  options: { random?: () => number; count?: number } = {},
): Promise<ResurrectionDraw[]> {
  const { random = Math.random, count = 12 } = options;

  const rings = await drawableRings();
  if (rings.length === 0) return [];

  const ring = pickRing(rings, random);
  const order = ring.members.map((_, index) => index);
  shuffle(order, random);

  return order.slice(0, count).map((index) => ({
    ring: { ...ring, index },
    member: ring.members[index],
  }));
}
