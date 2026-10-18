# WWWHATEVER

A StumbleUpon-style random website finder. Press **WHATEVER** and the app finds
a website — an invented domain, a jump into the Common Crawl index, an invented
short link, a member of a hand-kept webring, an address walked out of a subnet,
or the results of a search for a random phrase — proves it is real and worth
visiting, and renders it in the page.

```
npm install
npm run dev      # http://localhost:3000
```

Thirteen sources, and only two of them have a key to get wrong (Brave and Mojeek,
which say which variable to set when theirs is missing; see
[.env.example](.env.example)). Two switches sit above the sources and change what
the rest of them do: **UNLOCK ESOTERIC KNOWLEDGE** re-points the ordinary
strategies at occult text archives and opens a dozen sources that are only about
the occult — the grimoire corpus, the Internet Archive's occult collections, the
dead sites the Wayback Machine remembers, and nine live occult archives
(hermetics.org, the Alchemy Website, the Alchemy Lab, the Avesta, IAPSOP,
Yogebooks, Thelemapedia, Hermetic Kabbalah, Aeclectic Tarot); **FORCE DEEP SUBDIRECTORY
HUNT** pushes every candidate off its front door and refuses to render a plain
homepage.

## The UI

The look is a DOM port of the in-canvas Phaser 4 framework in `UI/`, so the two
share one visual language rather than merely a vibe:

| Phaser (`UI/src`) | here |
| --- | --- |
| `styles/panels.ts` → `drawPanel` | `.panel` in `app/globals.css` — ink outline, wet-stone border, corner notches, violet ward trim, corner glints |
| `styles/panels.ts` → `drawInset` | `.inset` — the recessed well (URL bar, checkboxes, slider track) |
| `components/Button.ts` | `.btn` — normal / hover / pressed / disabled |
| `theme/palette.ts` → reliquary | the CSS custom properties in `:root` |

Dark by default; the palette is the framework's `reliquary` theme converted from
its packed `0xRRGGBB` colours to hex. Fonts, both from dafont and served out of
`public/fonts/`:

- **Dogica** (`dogica.ttf`) — the `WWWHATEVER` wordmark, top left.
- **Early GameBoy** (`early-gameboy.ttf`) — every button, including `WHATEVER`.

The top bar holds the wordmark on the left, the URL bar (`https://www.com` until
something is stumbled) through the middle, and the `WHATEVER` button on the
right. Below it: a retractable options rail, and the canvas the site renders in.

## How a stumble works

```
WHATEVER ──▶ POST /api/stumble ──▶ candidates ──▶ gates ──▶ iframe in the canvas
```

Everything happens in the page — no new tabs, no redirects. The endpoint returns
one verified site and the viewer renders it inline.

### The gates (`lib/stumble.ts`)

A candidate is only shown if it survives all of these, cheapest first:

1. **DNS** — `resolve4` + `resolve6`. An NXDOMAIN answer is instant and rejects
   most invented names, so no connection is ever opened to a host that does not
   exist.
2. **HTTP** — a `GET` with `redirect: 'follow'`; only a final `2xx` passes. A
   plain-HTTP retry covers hosts with no certificate.
3. **Embeddable** — the frame has to render, so a site sending
   `X-Frame-Options: SAMEORIGIN`/`DENY` or a restrictive `frame-ancestors` is
   skipped. (Roughly a quarter of live sites block this; if *nothing* frameable
   turns up, the best live site is returned anyway and the UI explains why.)
4. **Not an error page** — *Block 403/404*. Many sites answer 200 with a 404
   body, so the `<title>` and first `<h1>` are checked for the handful of words
   an error page uses. Long titles are ignored, which keeps articles *about*
   404s from being thrown away.
5. **Not a parked or holding page** — *Block Parking Pages*. A page that
   redirected to a known broker, contains a decisive "buy this domain" style
   phrase, or matches two weaker phrases together is rejected. The pair rule is
   what catches *holding* pages, which never offer the domain: they just say
   things like "privately held" and "is not for sale".
6. **Is a directory** — *Directory mode*. The inverse of the parking gate: the
   page has to be an auto-generated listing. See below.

A probe pool is kept saturated and the search resolves the *instant* the first
candidate passes, so one slow probe cannot hold up a win that already happened.
A slot is refilled the moment a probe finishes rather than when a whole batch
resolves, which is roughly three times the candidates per second when most of
them are going to be rejected.

### Directory mode

Ticking **Directory mode** asks for open directory listings — an `Index of /`
page — and nothing else. Detection is a title/heading check for
`Index of <path>` (Apache, nginx autoindex, Node's `serve-index`) and
`Directory listing for <path>` (Python's `http.server`), with a fallback for a
listing that forgot its heading but still shows Apache's `Parent Directory` row
above a pile of links.

Finding them takes a different search, not just a filter, because a random
host's root is almost never an open directory:

- **Constructed domains** are aimed at the paths that accidentally become one —
  `wp-content/uploads`, `files`, `backup`, `assets/images` and friends — with a
  look at the root too. Roughly 1000 candidates get tried in a sweep, and a hit
  turns up in maybe a third of them.
- **Common Crawl** draws only URLs whose path ends in `/` and is not the root,
  which is the shape of a directory rather than a page.

It is the slowest mode by some way: expect anything from a few seconds to half a
minute, which is why the hunting state shows a ticking clock and why directory
mode only runs two sweeps instead of three.

### The eleven sources

(The esoteric sources live in
[their own section](#unlock-esoteric-knowledge-libesotericts) below.)

**Construct Random Domain** (`lib/words.ts` + `randomDomain`) — one word from
the list plus a TLD, both chosen by the **Randomness** dial:

| Randomness | What comes out |
| --- | --- |
| 0 | a plain dictionary word on `.com` |
| ~35 | the odd compound or trailing digit, common TLDs |
| ~70 | welded two-word names, digits, a wider TLD pool |
| 100 | mostly invented letter/number strings, the long tail of TLDs |

The dial is a real gradient, not a mode switch: every branch scales its
probability by it. Here is the trade-off — the more entropy, the more
candidates are dead on arrival, so a high setting simply loops longer (the
REJECTED panel shows how many domains were tried and why the rest were thrown
away).

**Use Common Crawl** (`lib/commoncrawl.ts`) — jumps into the live Common Crawl
URL index instead of inventing anything.

The index used to be a query server at `index.commoncrawl.org`. That host is
gone — it accepts a connection and then never answers — and as of the 2026
crawls the bucket itself is the API, over `https://data.commoncrawl.org`. There
is no query endpoint there, and there does not need to be, because the index
ships the two files needed to jump anywhere in it:

1. `cluster.idx` holds one line per URL cluster —
   `<urlkey> <timestamp> \t <cdx-file> \t <offset> \t <length> \t <line>`
2. `cdx-NNNNN.gz` holds the records themselves, as concatenated gzip members of
   ~3000 CDXJ lines each, and every offset in `cluster.idx` lands exactly on a
   member boundary

That makes a random sample two range requests wide:

1. read a random 8 KB window of `cluster.idx` and take one line from it
2. range-request that offset in the cdx file it names
3. inflate the gzip member there — a *partial* read, so it is inflated with
   `Z_SYNC_FLUSH` to accept the truncated tail instead of throwing
4. keep one `200` / `text/html` URL per host, then run the gates above

Measured: **300–600 ms per draw, 60–95 distinct hosts**, no key, no query server.
A window of `cluster.idx` covers a narrow urlkey range, so one draw's hosts tend
to share a prefix; the whole file is what is drawn from uniformly, so successive
draws land in unrelated parts of the URL space.

Everything here is soft on failure — an unreachable bucket reads as "no
candidates this round", never a crash. `COMMON_CRAWL_ROOT`, `COMMON_CRAWL_ID`
and `COMMON_CRAWL_COLLECTIONS` point it at a mirror, pin a crawl, or stand a
mock in its place.

**URL Shorteners** (`lib/shorteners.ts`) — invents slugs for shorteners that
really exist and follows the ones that redirect somewhere:

1. pick a shortener (weighted by how often a random slug resolves), then invent
   a slug in that service's own alphabet and length
2. `GET` it with `redirect: 'manual'` and read the `Location` header — the
   shortener never fetches the destination for us, and nothing is downloaded
   before the destination has been vetted
3. a redirect to another shortener, or to nothing at all, is dropped; anything
   else is handed to the ordinary gates as if it were a fresh candidate

Only 301/302 counts. Plenty of services answer 200 for an unknown slug, and a
few — `buff.ly`, `rb.gy`, `rebrand.ly` — answer 302 to *every* slug, always to
the same landing page. Those are excluded on purpose: the list is picked from
measurement (see the header comment in `lib/shorteners.ts`), not from a listicle.

The slug is invented, so most attempts are dead ends; the sidebar's **DEAD SLUG**
counter shows how many. A hit is fast when it comes — a sweep usually lands in
under a second and a half.

**FUN** (`lib/useless.ts`) — silly sites, from the two curators of them. Neither
site offers an API, so each list is read out of where the site itself keeps it:

- `theuselessweb.com/js/uselessweb.js` holds a `sitesList` array of ~128 external
  URLs — the same array its big button picks from
- `theuselessweb.wtf` compiles its catalogue into a Next.js JS chunk as JSON
  objects. About 50 of them are `internal` mini-games hosted on `.wtf` itself
  under `/submissions/<slug>/index.html`, and the rest are `external`

Both reads are cached for an hour and fail soft, and both are scrapes — if either
site reshapes its data the list shrinks rather than the source breaking. Each
entry carries the curator's own `weight` where there is one, and that weight is
the draw probability: these lists are popularity-ranked by the people who keep
them, and flattening that would spend most of a sweep on the ones nobody visits.

FUN draws from an in-memory list, so a sweep is one of the fastest on offer —
40–110 ms in practice, landing on `theuselessweb.wtf/submissions/…` mini-games
and classics like `paint.toys`, `pointerpointer.com` and `eelslap.com`. The label
is an RGB-shifting rainbow, which is a gradient wider than the text, clipped to
the glyphs and sliding sideways. Under `prefers-reduced-motion` it keeps shifting
but slows to a stepped twelve seconds, so the colour changes without the travel.

**Brave Search API** and **Mojeek** (`lib/searchapi.ts`) — the randomness is in
the *query*, not the result. A random one-to-three word phrase is drawn from the
same word list the constructed-domain source uses, that phrase is searched, and
whatever comes back is a real page about something nobody chose deliberately. A
random result page is requested too (`offset` on Brave, `s` on Mojeek) so a
query does not always return its most obvious hits.

Both are keyed, and the sidebar knows it. `GET /api/sources` reports which keys
the server has; selecting a source without one shows a single compact line —
`NO API KEY DETECTED` with a `(?)` next to it — which opens the instructions only
when asked, so a missing key costs no vertical space on the options rail. The
warning appears for the *selected* source only, and says exactly which variable
to set and where. `POST /api/stumble` refuses a keyed source outright rather than
running a sweep destined to find nothing, and says the same thing.

Keys belong in `.env.local`, which `.gitignore` covers (`.env*`, with
`.env.example` un-ignored as the template). Next.js loads it automatically, so a
new key needs a dev-server restart and nothing else. The key is read server-side
only — never inlined into a client bundle — so it cannot be read out of the page
in a browser.

Two economies keep a sweep from eating a free tier. Refills run a small burst of
queries in parallel and keep what survives (Brave's free tier is roughly one
query per second, so of two parallel queries one usually answers), and unused
results go into a short-lived buffer, so the next batch draws from what was
already paid for instead of querying again. A provider answering nothing is not
retried — that is a rate limit or a bad key, and retrying is precisely how one
failed sweep becomes six rejected ones.

```bash
# assume both providers are configured
curl -X GET 'localhost:3000/api/stumble?source=brave'
# {"ok":true,"domain":"en.wikipedia.org","url":"https://en.wikipedia.org/wiki/Tulip",
#  "source":"brave","attempts":20,"ms":766}
```

Queries are paced at ~1.1 s apart per provider rather than fired in a burst:
Brave's free tier allows about one query per second and enforces it, so a burst
collects 429s and an empty sweep. The buffer usually means a sweep spends only
one or two queries.

**Webring Neighbor Jumper** (`lib/webring.ts`) — a random member of a random
hand-kept webring. A webring is a loop of personal sites curated by hand, which
is exactly what a crawler and a search engine are worst at surfacing, and no
ring offers an API — so the rings themselves are the data source.

Twelve lists are read, and they fall into three shapes:

| Kind | Rings |
| --- | --- |
| Real rings | XXIIVV, Hotline, IndieWeb, Geekring, Fediring, Muhokama, Bucketfish, The Forest |
| Directories | Gossip's Web, the 1MB Club, the 512KB Club |
| A host | Neocities' browse pages, including its `personal` tag |

All of them answer the same way — a list of absolute links — so one extractor
covers every ring: pull the links out, drop the ring's own host, drop the shared
plumbing (GitHub, Wikipedia, form endpoints, CDNs) and feed files, strip queries
and fragments, dedupe. A ring that redesigns its page keeps working as long as
it keeps its links.

One ring is drawn per sweep, weighted by the square root of its member count,
and the batch comes from that ring's members. Committing to a single ring is
both the honest reading of the idea and what keeps the results distributed: a
batch that mixed rings would be a race, and the race is won by whichever ring
has the fastest, most embeddable hosts — Neocities' one shared, cached domain
against a thousand unrelated ones. Without it the source quietly becomes
"Neocities, sometimes". A ring with fewer members than a batch is topped up from
the others, so a four-member ring still hands the engine a full pool.

Every ring is cached for an hour, each fetch is independent of the others (one
ring being down cannot take the rest with it), and a static fallback list keeps
the source alive if every ring is unreachable at once. No key, no crawl index.
Landings look like `maehat.neocities.org` (*mae_h | home*),
`obsoletenerd.com`, `ian.wold.guru` and `jarv.is` — homepages, diaries, and one
person's whole site about one thing.

**HTTP Subnet Scanner** (`lib/subnet.ts`) — walks the address space instead of
asking a namer to point at a host. Every other source starts from a name: a
registry, a crawler, a search index, a ring curator. This one starts from an
address and knocks on its neighbors, which is how you reach the server nobody
linked to — the box still serving a bare `Index of /`, the forgotten vhost, the
one-person site with no domain in front of it.

Give it a baseline (an address, or a block like `104.131.0.0/16`) and it scans
the adjacent addresses in that subnet; leave it empty and it picks a /24 out of a
known legacy hosting block — the /16s of Scaleway, OVH, Hetzner, DigitalOcean,
Linode, Vultr and Leaseweb, where a hundred thousand unrelated small sites share
a rack. Those blocks are *populated*; a uniform draw from the address space is
mostly silence.

It is asynchronous in the same way every other source is: addresses are
generated faster than they can be probed, and the probe pool keeps a dozen in
flight and resolves on the first that answers. Addresses are drawn
independently rather than walked in order, so a sweep that stops early — the
usual case — has still sampled the whole subnet rather than its bottom eighth,
and `.0` and `.255` are never drawn. A baseline wider than /24 is honoured by
choosing a random /24 inside it per address, so a whole provider's range still
walks one subnet at a time; a narrower one is rounded back up to the /24 that
contains it.

A raw server root is judged by the ordinary gates: the `<title>` is parsed and
shown like any other, framing and error pages are checked, and **Directory Mode**
asks it for the accidental listing paths it asks of an invented domain. A
baseline the scanner cannot read is a `400`, not a silent fallback. Measured:
**0.6–4 s a sweep**, mostly landing on default vhost pages (`Web Server's
Default Page`), logins (`GLPI - Authentification`) and untitled server roots.

**Archived Sites** (`lib/archive.ts`) — the Internet Archive's CDX API, pointed
at the web's first decade. The Wayback Machine remembers pages that exist
nowhere else, and it publishes the index of what it remembers; filtered to
`statuscode:200` and `text/html` and aimed at the free hosts of 1996–2005, that
index becomes a time machine.

The seed is the host. A random era host — Geocities, AOL Members, Angelfire,
Tripod, Fortune City, Virtual Avenue, EarthLink's personal web space — is queried
with a wildcard, `url=<host>/*` under `matchType=domain` (which covers its
subdomains too), inside a random three-month window of the chosen years. The
sidebar grows a **DATE RANGE**, two years, defaulting to 1996–2005.

What is drawn is the archive, not the surviving site, so the landing is the page
as it looked then: the candidate is replayed through the Wayback Machine with
the `id_` flag, which serves the archived bytes with no toolbar bolted on. The
bar keeps the page's original address (`http://www.pipeline.com/~annika/…`) and
the canvas renders the replay from it — `LiveSite.embedUrl` is the one field
that exists for this source, and `OPEN ↗` follows it too, so the button opens
what you are looking at rather than a 2004 address that now redirects to a
registrar. The ordinary gates still apply: the replay has to answer, be
frameable, and not read as an error page.

An index is not a curated thing, so the draw is filtered before it is offered.
The alphabet comes first, which on `members.aol.com` means a wall of
`%20`-prefixed directories; hosts are full of counters, CGI scripts, frame
navigation and their own marketing pages ("Virtual Avenue - Free Virtual Domain
Hosting" is a real capture, and nobody wants it). Query strings, `cgi-bin`,
stats, `nav`/`frames`/`apps` and image/script paths are dropped, and
subdomain-per-user hosts never return their own apex. The result is pages like
*Xmas1997*, *BUG JUICE*, *(hed) pe lyrics* and
`Index of /~andem/SITGRPH/` — the accidental directory listing from 2004 is
arguably the best thing this source finds.

The CDX endpoint rate limits hard and answers 429 within a couple of queries, so
queries are serialised behind a gate six seconds apart, results are buffered by
date range (one query serves many sweeps), and a 429 buys a 45-second cooldown
rather than a retry. When the buffer is dry and the index is still cross, the
sweep ends with a sentence saying so instead of pretending nothing was there.
`ARCHIVE_CDX_ROOT` and `ARCHIVE_REPLAY_ROOT` point both halves at a fixture.

**Open Directory Harvester** (`lib/directories.ts`) — finds raw `Index of /` file
servers without searching the web for a random word.

An open directory is a web server that never turned off its own file listing:
Apache's `Index of /` page, serving a raw tree of whatever sits on the disk. They
are the last unfiltered layer of the web — no templates, no analytics, no
editorial hand — and the engines either skip them deliberately or bury them, so
finding one normally means already knowing the dork.

**Nine routes**, mixed per batch rather than fixed, so a sweep keeps changing
its methodology instead of hammering one. The thresholds deliberately overlap —
a batch carries a different combination every time, and the two in-memory
probers are always in because they cost no API quota and no network request until
a candidate is probed. Two of the routes are *archives* of directories that were
already observed live, and they are what changed the character of the source:
a sweep now spends most of its probes on real listings instead of on guesses that
404.

| | Route | What it does |
| --- | --- | --- |
| H | **The scan archive** | urlscan.io — the public scan archive, whose keyless search API answers `page.title:"index of /"` directly. The widest pool by far: over ten thousand observed listings, each one a server seen live with the exact URL and title it served, and no guessing at all. A draw picks one of twenty title queries (the bare phrase, path variants like `/pub` and `/data`, and server-signature variants for Apache, nginx and IIS), so successive draws reach different machines *and* different software. In every batch |
| G | **The federated aggregation** | the Lemmy communities `opendirectories` and `datahoarder`, read across four instances in one JSON read each — the open-directory community's current home away from Reddit. Lemmy's API is keyless and not rate limited the way Reddit's feed is, so this is the live half of the aggregation |
| A | **The dork** | a keyword welded into one of nine strict `intitle:"index of /"` templates, fired through one of three engines. ~130 keywords, from `vintage-computing` and `textfiles` to `phenakistoscope` and `stereographs`; the templates range from the plain form to `"parent directory"`, the `Apache/` signature, `filetype:pdf` and the classic `"modified" "size"` |
| B | **The aggregations** | the curated public lists — a raw text dump of known directory URLs plus the r/opendirectories and r/DataHoarder Atom feeds, whose entries carry posted links inline. Plain text, so no key and no HTML parser; each feed is cached separately for an hour, so one rate-limited feed does not take the route down |
| C | **The subdomain prober** | hosts drawn from the Common Crawl index, knocked on at the 52 names file servers actually use — `files.`, `download.`, `mirror.`, `pkg.`, `warez`-shaped ones like `stuff.` and `oldstuff.`, and the panel defaults `webmail.` and `cpanel.` |
| D | **The deep-path prober** | the same hosts walked at the 37 *paths* a file server actually serves — `/files/`, `/downloads/`, `/pub/`, `/dist/`, `/roms/`, `/vault/` … — which reaches the sites whose DNS has exactly one A record and so can never be guessed by prefix |
| E | **The crawl slices** | URLs the Common Crawl index itself recorded as directory-shaped, i.e. ending in a slash and not a root. The least invented of the prober routes: no guess about a name, just the index's own record of the shape |
| F | **The address sweep** | random hosts inside the hosting blocks the subnet scanner knows, asked directly for a listing. The only route here that can reach a server with no inbound links at all |
| I | **The buckets** | public object-storage listings. Not implemented as a route of its own, but `isIndexListing` accepts an S3/GCS `<ListBucketResult>`, so the routes above can land on one |

**Three engines.** The dork route draws between Brave, Mojeek and **Marginalia** —
which needs no key at all and indexes a deliberately different web (small sites,
personal pages, old text), which is exactly where open directories live. So the
route now works with no keys whatsoever, and a deployment that has them gets
three pools of results instead of two.

Results are filtered against a blocklist of platforms that are never the answer
(`github.com`, `archive.org`, `sourceforge.net`, `blogspot.com`, …), and a
duplicate across the routes costs one probe and nothing else.

**The memory.** This is the part that matters most in practice. Every URL handed
out is remembered for the life of the process — and so is its **host** — and no
route will offer either again until the memory fills up and starts forgetting.
The URL cap is 20,000 and the host cap is 20,000, both large on purpose, because
they exist to stop *repetition*, not to exhaust the supply. The host half is what
stops `example.com/files/` reappearing after `example.com/downloads/` was shown,
which reads as a repeat to anyone watching. It does not matter how many routes a
source has if they all keep landing on the same three servers, and the memory is
what makes the difference between a source with nine routes and a source that
only ever shows you nine directories. It is per-process, so a restart starts it
over; `harvestMemorySize` and `resetHarvestMemory` are exported for tests.

**The confession.** Whatever the route, every candidate must answer the same
question before it is shown: does the response announce itself as a listing —
`Index of /` **or** `Directory listing` in its `<title>` or `<h1>`, an IIS
`[To Parent Directory]` marker, or an object-storage `<ListBucketResult>`. The
first phrase is Apache and lighttpd; the second is nginx's `autoindex`, Python's
`http.server` and IIS — the same confession in a different dialect, and excluding
it would throw away a large share of real file trees. The check lives in
`isIndexListing` and runs in the same `checkUrl` funnel every source uses, behind
a `requireIndexListing` flag set only for this source; a failure lands in the
`NOT A DIR` tally. Case is ignored, because the string is what matters and a
themed server may have re-cased it.

Nothing is filtered for *content*. A directory is served because it is a
directory, not because of what is in it: a misconfigured box holding private
scans is as valid an answer as a Linux mirror, and both face the same strict
structural gate rather than any screening on subject matter.

The harvester is also exempt from the Deep Subdirectory Hunt: it is already *at*
the deep end, and walking one step further would hand back a file rather than a
listing, which its own strict gate would then reject.
**The urlscan budget.** urlscan is metered: the anonymous search API allows **100
queries an hour**, so it cannot be asked per batch the way the other routes are.
Its answers are held in a buffer instead — one query brings back a hundred real
listings, the buffer serves them out across as many batches as they last, and the
API is asked again only when the buffer is low *and* at least forty seconds have
passed since the last query. That turns a hard ceiling into a steady stream of up
to ~9,000 directories an hour, while never tripping the limit. A 429 is not
retried: the hourly budget is spent when it is spent, and the other eight routes
carry the source until it resets. A free urlscan account raises the ceiling to
1,000 queries an hour — set `URLSCAN_API_KEY` to opt into it; without one
everything still works, just at the anonymous pace.

`OPEN_DIR_LIST_URL`, `OPENDIR_RSS_URL`, `MARGINALIA_API`, `URLSCAN_SEARCH`,
`URLSCAN_API_KEY` and `LEMMY_INSTANCE` each point one piece of the route set at a
fixture.

**Raw Infrastructure Probe** (`lib/infra.ts`) — starts from a *number* instead
of a name. Every other source is handed a domain, a search hit or a crawl URL;
this one draws a random public IPv4 address and works outward to find out what
is sitting on it and who else is squatting on the same metal.

Two key-less services carry it:

| | Service | What it gives |
| --- | --- | --- |
| A | **Shodan InternetDB** (`internetdb.shodan.io/<ip>`) | the free, key-less summary of an address: the ports Shodan saw open, the hostnames it associates with it, its CPEs and CVEs. A **404** means it has never seen the address, which is the cheapest possible rejection and the loop's exit condition |
| B | **HackerTarget** (`api.hackertarget.com/reverseiplookup/?q=<ip>`) | a plain-text list of every domain resolving to that address — the sites you would never guess share the box |

**The address.** Drawn from the hosting blocks the subnet scanner already knows
(Scaleway, OVH, Hetzner, DigitalOcean, Linode, Vultr, Leaseweb) most of the time,
and uniformly from public space occasionally. That mix is deliberate: those
providers hand out cheap `/16`s full of half-forgotten servers, which is exactly
what this is hunting, while the uniform draw keeps the sequence unpredictable.
Either way the result goes through `isPublicIpv4`, so `10.x`, `172.16–31`,
`192.168.x`, loopback, link-local, carrier-grade NAT, multicast and the TEST-NET
ranges can never come out of the generator — verified against 20 boundary
addresses and 300 draws.

**The loop.** Lookups run eight at a time rather than one, because the hit rate
on a random public address is low: most draws are simply unknown to Shodan, and a
sequential loop would spend its whole budget waiting on 404s. Every request is
capped at **two seconds**, so a silent address costs a moment rather than a
stall. Only an address that is live *and* serves port 80 or 443 is worth a
reverse-IP lookup, and only an address with a name attached to it — either
direction — is worth showing.

**Cleaning the neighbours** is the fiddly half. A reverse-IP response is up to
500 lines and much of it is not a neighbour at all:

- **wildcard DNS farms** — hundreds of synthetic subdomains under one operator's
  domain. A registrable domain appearing more than three times is discarded
  wholesale, which is the right trade for removing a hundred useless names.
- **anycast and resolver addresses** — `1.1.1.1` has several hundred domains on
  it and none of them is a lead. Past 25 names the whole reverse list is dropped
  and Shodan's curated hostnames stand alone; the brief asks for addresses with
  *unique* hostnames attached, and three hundred is the opposite of unique.
- **numbers-as-names** (`0000.ro`, `001114.cn`), `.arpa` plumbing, parking and
  registrar domains, and hosting platforms whose hostname is the landlord rather
  than a neighbour (`cloudflare.com`, `amazonaws.com`, `*.cloudwaysapps.com`,
  `*.vultrusercontent.com`, and a long list of the same).

The result is a handful of genuinely unrelated sites — `thevs.nz` next to
`thomas-tom-iverson-hall.com`, a vet clinic beside a roofing company — which is
the thing worth revealing. `INTERNETDB_ROOT` and `HACKERTARGET_ROOT` point both
services at a fixture.

**The reveal.** An address has no name to put in the URL bar, so the viewer
grows a strip above the canvas showing the **TARGET IP**, the **OPEN PORTS**
(Shodan's list, with the web ports picked out) and the **SERVER NEIGHBORS** as
clickable hosts. While the sweep runs, this source's wait is a terminal rather
than the usual note — the steps the pipeline is actually taking, in order, with
the real clock beside them.

### SHADOW LIBRARIES (`lib/shadow.ts`)

Every other source hands back a *page*. This one hands back a *document*: a book,
a scan, a manuscript — something with a title and a file extension, sitting on a
repository rather than a website. It is the same archaeology one layer further
down, where the catalogues are addressed by protocol instead of by hostname.

**The seed.** A research concept is drawn from a hardcoded array
(`RESEARCH_CONCEPTS` — `manuscript`, `cipher`, `grimoire`, `palimpsest`,
`incunabula`, `cosmogeny`, …), and that concept is what gets asked of the
catalogue. Which record comes back is the catalogue's business; which concept is
asked is the draw, and no two sweeps ask the same thing.

**The payload.** The record is unpacked into the three things a document has — a
**title**, an **extension** (`.pdf`, `.epub`, `.txt`), and a **direct link** to
the node that hosts it. That triple rides along with the site the way the raw
probe's finding does (a `Map` in the check context, keyed by candidate URL,
because a URL cannot carry metadata through the gate) and the viewer renders it
as a strip above the canvas: `TITLE`, `FORMAT`, `HELD ON`, `DIRECT LINK`.

**Three protocols**, drawn per batch rather than fixed, so a session keeps
changing its methodology — the ranges overlap, so a batch can carry two at once:

| Protocol | What it draws |
| --- | --- |
| **IPFS** (`IPFS_DOCUMENTS`) | a pool of known public **IPFS document hashes**, served through an HTTP gateway. A hash names the bytes rather than the host, so the link cannot rot while any node still holds them — and the draw rotates across gateways (`gateway.pinata.cloud`, `ipfs.filebase.io`, `4everland.io`), because the big ones answer 403 to automated requests and pinata rate limits after a burst (`IPFS_GATEWAY` narrows it to one) |
| **Internet Archive** | a concept finds an Open Library record, whose scanner identifier opens the archive's own metadata — and that is where the *file list* lives: `title.pdf`, `title.epub`, `title_djvu.txt`. The canvas shows the item's shelf (`/download/<id>/`); the reveal names the file and links it directly |
| **Project Gutenberg** | a book drawn by number, its title read from the catalogue's own RDF record, and its plain-text edition linked directly — the one format that always renders without a viewer |

All three are key-less, and both catalogue endpoints are overridable
(`OPENLIBRARY_API`, `IA_METADATA_ROOT`, `IA_DOWNLOAD_ROOT`, `IPFS_GATEWAY`,
`GUTENBERG_ROOT`), which is how a fixture stands in for them in a test.

**On the catalogues the request named.** `library.lol` no longer answers,
`annas-archive.org` does not resolve from here, and of the Library Genesis
mirrors that do resolve, `libgen.is`, `.rs`, `.st` and `.gs` refused the
connection while `.li`, `.vg`, `.la` and `.gl` returned empty or error payloads.
The architecture is the one that was specified — a research concept, a catalogue
query, a document unpacked into title, extension and link — but it is pointed at
the open half of the same idea, which answers reliably, keylessly and legally:
the IPFS network, the Internet Archive and Project Gutenberg.

### GITHUB (`lib/github.ts`)

The web archaeology idea, applied to where the web's source code ended up. GitHub
holds the dotfiles of strangers, the emulators for machines that no longer boot,
the demoscene intros, the archives of manuals nobody hosts any more — hundreds of
millions of public repositories, almost none of which will ever be linked to from
anywhere you would think to look.

**The blind draw.** A concept is picked from a hardcoded list
(`GITHUB_CONCEPTS` — `dotfiles`, `emulator`, `z80`, `abandonware`, `floppy`,
`microfiche`, …), and with it a *query shape* (a bare keyword, `in:name`,
`in:readme`, or `topic:`), a **page number** inside GitHub's thousand-result
window, and a **sort order** (recently updated, or relevance). Four random axes
from one word list is what keeps the same concept from returning the same famous
repository, and the shape matters: `emulator` is a relevance search, `emulator
in:name` finds repositories *called* that, `topic:emulator` finds the ones that
said so out loud.

**The economy.** The search API allows **ten unauthenticated requests a minute**,
so the source asks for a hundred results at a time and draws the batch from those,
shuffled, caching what is left for the next sweep under the query that produced
it — the same buffering the archive and search sources use, for a sharper reason.
A hundred-result query serves many sweeps; a one-request-per-sweep design would
spend the whole allowance in ten seconds. `GITHUB_TOKEN` is optional and raises
the ceiling to thirty a minute.

**What renders.** GitHub refuses to be framed: `github.com` sends
`X-Frame-Options: deny` and `frame-ancestors 'none'`, and so does
`raw.githubusercontent.com`, so neither the repository page nor its raw files can
ever appear in the canvas. What *can* is **jsDelivr**, the CDN that mirrors public
repositories and serves a browseable file listing at
`cdn.jsdelivr.net/gh/<owner>/<repo>@<branch>/` with no frame policy at all. So the
canvas shows the repository's file tree while the URL bar and `OPEN ↗` keep the
repository's own address — exactly the split Archived Sites uses between the page
as it was and the replay that renders, and the second source to use
`LiveSite.embedUrl`.

**The payload.** The record is unpacked into the five things the request asked
for — **name**, **owner**, **description**, **primary language** and the
**`html_url`** — plus the two numbers that say whether a project is alive or a
ruin: its stars and whether its owner archived it. It rides along with the site
in a `Map` keyed by candidate URL and the viewer renders it as a strip above the
canvas: `REPOSITORY`, `LANGUAGE`, `STARS`, `ARCHIVED`, `DESCRIPTION`.

### FORCE DEEP SUBDIRECTORY HUNT (`lib/deepen.ts`)

Every other source is happy to hand back a domain's front door, and a front door
is usually the least interesting page on a site: designed, maintained, and the
one a search engine always ranks. This toggle makes the toolkit refuse to stop
there.

`deepenToSubdirectory(baseUrl)` combines three strategies in a fixed order:

| | Strategy | What it does |
| --- | --- | --- |
| A | **Crawler fallback** | fetch the page and read its own internal `<a href>` links (same-host, assets and fragments dropped), then pick a relative path at random |
| B | **Common-word prober** | if the page offers nothing, knock on a dictionary of legacy folder names — `/archive`, `/old`, `/backup`, `/files`, `/hidden`, `/secret`, `/cgi-bin`, … — with `HEAD` and take whatever answers **200 or 403** |
| C | **URL splitter** | if the candidate is already deep, slice its own path and either go one folder deeper or one folder higher (a file's parent directory counts as higher), with no network at all |

Strategy C runs first, because it is free and because it keeps a sweep that draws
deep URLs from drifting back to front doors. A `null` result means the explorer
found nothing; the caller then decides what to do with an un-deepened candidate.

**Integration.** The explorer is applied inside `checkUrl` — the single funnel
that *every* source's candidates pass through — rather than being wired into each
source. Any module that produces a URL already goes through it, including any
added later, without that module knowing the feature exists. Whatever it returns
is still judged by the ordinary DNS / HTTP / content gates, so a dead path is
just a rejection.

**Refusing the front door.** With the toggle on, a candidate that *starts* at a
root and cannot be deepened is thrown away rather than rendered (counted in the
`NO SUBDIR` tally row), which is what makes the mode a hunt rather than a
preference. A candidate that arrives already deep is always kept.

**One deliberate exemption.** The `archive` source and the esoteric sources
bypass the explorer. The archive already draws uniformly from a host's whole tree
— `matchType=domain` for the era hosts, `matchType=prefix` in esoteric mode — so
front doors are not over-represented and there is no root to escape; the esoteric
sources return a specific book, manuscript or capsule, and slicing those URLs
apart would destroy the link that makes them useful.

`deepenToSubdirectory`, `splitPath`, `internalLinks`, `isRootUrl` and
`PROBE_PATHS` are all exported, so the explorer is testable without a live site.

### UNLOCK ESOTERIC KNOWLEDGE (`lib/esoteric.ts`)

The ordinary sources look for *live* websites. This switch points the same
machinery at the older, quieter layer where genuine occult knowledge still sits:
the transcribed grimoires, the hand-kept text archives, the digitised magical
manuscripts, and the dead sites the Wayback Machine still remembers.

This was reworked deliberately. The earlier version aimed at *scholarship about*
the occult — a classical library, museum objects, open-access papers — which is
knowledge adjacent to the subject rather than the subject itself. Every source is
now pointed at primary material a practitioner would recognise.

It is one switch with three effects.

**The corpus.** The hardcoded identifiers that name the territory live in
`lib/esoteric.ts`: the **occult roots** worth walking (`esotericarchives.com`,
`hermetics.org`, `alchemywebsite.com`, `alchemylab.com`, `iapsop.com`,
`avesta.org`, `yogebooks.com`, `thelemapedia.org`, `digital-brilliance.com`,
`aeclectic.net`), the **meta-keywords**
that describe the subject matter (`grimoire`, `goetia`, `evocation`, `necromancy`,
`alchemy`, `hermeticism`, `kabbalah`, `thelema`, `enochian`, …), the esoteric
**directory names** a prober should knock on (`/grimoire/`, `/texts/`, `/pdf/`,
`/occult/`, `/manuscripts/`, `/magick/`), and the **grimoire corpus** itself —
`GRIMOIRE_TEXTS`, seventy-odd hand-verified full texts of the primary sources.

**Strategy interception.** The switch changes what the *existing* sources do:

- **Archive CDX** stops sampling free hosts and loops the legacy roots instead,
  with `matchType=prefix` on the bare host, which walks the whole tree. Plain-text
  pages are permitted there, since that is what a text archive serves.
- **Directory Mode** swaps its dictionary for the esoteric directories above, so
  the same prober asks a host for `/grimoire/` rather than `/wp-content/uploads/`.
- **Brave and Mojeek** stop searching random dictionary words and query for
  public-domain occult text dumps instead (`site:archive.org alchemy`,
  `grimoire filetype:pdf`, `demonology grimoire`, …). Their result buffer is
  keyed by mode, so esoteric hits never leak into ordinary sweeps.

**The esoteric sources.** Three reach whole corpora; the rest are the live occult
archives in `ESOTERIC_REPOSITORIES`. The registry is the entire difference between
one source and the next, so adding an archive is a data entry rather than code.

| `Source` | What it draws |
| --- | --- |
| `grimoire` | the hand-verified grimoire corpus itself — the full texts of the Key of Solomon, the Goetia, Agrippa, Trithemius, John Dee, Bruno, Abramelin, the Picatrix and the Book of Soyga. No network needed: the corpus *is* the primary source, and every URL was checked to answer 200 and frame |
| `ia` | the Internet Archive's Advanced Search metadata API (`sort[]=random`) over the occult collections and subjects, opened in the raw two-page reader `details/<id>/mode/2up` |
| `wayback` | the resurrected dead: a hand-harvested corpus of ~150 real pages on hosts that will not frame live — `sacred-texts.com`'s grimoire, alchemical, pagan and gnostic shelves (`403` to every agent) and `hermetic.com`'s Hermeneuticon (a Cloudflare wall plus `X-Frame-Options`). Each is loaded as an archive replay named by a bare year, so the archive finds the nearest capture and no CDX query is ever made |
| `hermetics` | `hermetics.org` — the grimoire, alchemy, occult and Golden Dawn library shelves |
| `alchemyweb` | `alchemywebsite.com` — period alchemical texts, emblem plates and the virtual museum |
| `alchemylab` | `alchemylab.com` — alchemical theory, the chemical wedding, the Rosicrucian tracts |
| `avesta` | `avesta.org` — the Zoroastrian corpus: the Avesta, the Vendidad, the Yasna |
| `iapsop` | `iapsop.com` — the International Association for the Preservation of Spiritualist and Occult Periodicals |
| `yogabooks` | `yogebooks.com` — yoga and esoteric writings in translation |
| `thelema` | `thelemapedia.org` — the Thelemic wiki: Crowley, Babalon, Hadit, the Golden Dawn |
| `kabbalah` | `digital-brilliance.com` — Hermetic Kabbalah: the tree of life, gnosticism, ritual |
| `tarot` | `aeclectic.net` — the tarot corpus: card meanings, spreads and decks |

Every host in the registry was checked to answer *and* to frame, and every path was
harvested from the host's own index rather than guessed. `randomEsotericRepositoryPaths`
draws a host and a path and alternates the scheme; the ordinary DNS / HTTP / content
gates then judge the result, and all of them are exempt from the deep hunt — they
return one specific text or page, not a domain.

**What was removed, and why.** Two earlier passes had the section too wide. The
first aimed at *scholarship about* the occult; the second kept the adjacencies —
Wikisource, Wikimedia Commons, Open Library, the Met, the Wellcome Collection and
the generic Gemini small-web. Those are general repositories that *sometimes* hold
occult material; none of them is an occult repository. They are gone, along with
the catch-all `legacy` walk that guessed at their subdirectories. `lib/arcane.ts`,
`ARCANE_CATEGORIES`, `WELLCOME_QUERIES` and the Gemini capsule list went with them.
The `ARCANE_*` lexicon stays, because `randomArcaneQuery` still composes the
strategy-interception queries.

**Interface.** Switching it on re-lights the palette: the green and violet give
way to deep crimson and a muted violet by overriding the CSS custom properties on
the `.app--esoteric` wrapper, so every panel, button, caret and status dot picks
it up at once. The wordmark morphs into the **hollowetica** display face
(`public/fonts/hollowetica.ttf`, note the licence caveat in
`public/fonts/hollowetica-LICENSE.txt`), and both the wordmark and the
`UNLOCK ESOTERIC KNOWLEDGE` label glitch for about a second when selected — a
stepped, split-channel shadow on the `.app--glitch` wrapper. Under
`prefers-reduced-motion` the sliding is dropped and a stationary split shadow is
kept, so the tell survives without the shake.

No key to hand? `scripts/mock-search-api.mjs` answers both providers' real
shapes, and logs every request so the query parameters and the auth scheme can be
read off:

```bash
node scripts/mock-search-api.mjs 4173
BRAVE_SEARCH_BASE_URL=http://127.0.0.1:4173 BRAVE_SEARCH_API_KEY=test \
  PORT=3000 npm run dev
# pass --fail to make every search a 429 and watch the soft-failure path
```

```bash
curl -X POST localhost:3000/api/stumble
# {"ok":true,"domain":"pecan.com","url":"https://pecan.com/","status":200,
#  "frameable":true,"source":"construct","attempts":12,"ms":210,
#  "tally":{"dns":4,"http":0,"framing":0,"errorPage":0,"parking":0,
#  "directory":0,"short":0}}
```

Options are JSON on `POST` (or query params on `GET`): `source` (`construct`,
`commoncrawl`, `shortener`, `fun`, `webring`, `subnet`, `archive`, `ia`,
`grimoire`, `wayback`, `hermetics`, `alchemyweb`, `alchemylab`, `avesta`,
`iapsop`, `yogabooks`, `thelema`, `kabbalah`, `tarot`, `opendir`, `infra`,
`shadow`, `github`, `brave` or `mojeek`), `randomness`, `subnet` (an IPv4
baseline for the scanner),
`archiveFrom` / `archiveTo` (the
archive source's years), `esoteric` (unlock esoteric knowledge), `deepen` (force
the deep subdirectory hunt), `blockErrors`, `blockParking`, `directoryOnly`,
`embed`.

`GET /api/sources` reports which of those can actually run here:

```bash
curl -s localhost:3000/api/sources
# {"construct":true,"commoncrawl":true,"shortener":true,"fun":true,"webring":true,
#  "subnet":true,"archive":true,"ia":true,"grimoire":true,"wayback":true,
#  "hermetics":true,"alchemyweb":true,"alchemylab":true,"avesta":true,
#  "iapsop":true,"yogabooks":true,"thelema":true,"kabbalah":true,"tarot":true,
#  "opendir":true,"infra":true,"shadow":true,"github":true,
#  "search":{"brave":{"ready":false,"keyEnv":"BRAVE_SEARCH_API_KEY",...},
#            "mojeek":{"ready":false,"keyEnv":"MOJEEK_API_KEY",...}}}
```

A failed search still reports `attempts`, `ms` and `tally`, so the sidebar can
show what the gates threw away instead of an empty panel.

## The viewer

The site renders in a sandboxed iframe inside `.viewer__stage`. The sandbox
omits `allow-top-navigation` on purpose: a page can never framebust its way out
and take over the app. The bar above it carries the page title, the live URL
(plus the short link, when a shortener led there), the search stats (source,
domains tried, time, HTTP status) and `▾` `RELOAD` `OPEN ↗` buttons. The bar and
the buttons both follow `embedUrl` when a source sets one — two sources do:
Archived Sites, so the address on screen is the page's own while the canvas shows
the replay, and GitHub, so it is the repository's own while the canvas shows the
jsDelivr listing that will actually render.

The bar also grows a source-specific reveal when a source has something to
reveal: **`TARGET IP` / `OPEN PORTS` / `SERVER NEIGHBORS`** for the raw probe,
**`TITLE` / `FORMAT` / `HELD ON` / `DIRECT LINK`** for Shadow Libraries, where
the document is the point and the page it sits on is only the shelf, and
**`REPOSITORY` / `LANGUAGE` / `STARS` / `DESCRIPTION`** for GitHub, where the
repository's own page can never be the thing on screen.

`▾` lists the sites you have landed on, newest first, with the one on screen
marked; choosing one puts it back on the canvas.

### Getting back after you have clicked a link

If you follow a link inside an embedded site, the toolbar button changes from
`RELOAD` to `↩ BACK`, and pressing it restores the page you landed on.

The switch is driven by the frame's `load` event, which — unlike everything else
about a foreign document — is not blocked by the same-origin policy. The first
load is the landing; any load after it means the visitor went somewhere. That is
the whole signal: the event says *that* the frame moved, never *where* it went.

So `BACK` is a restore, not a history step. It re-navigates the frame to the
landed URL, which is what a visitor wants after wandering, but it cannot walk
backwards through the pages in between — and that is a platform limit rather than
an omission, shown in the table below. If you want true step-by-step history,
the browser's own back button does traverse subframe navigations, because those
live in the tab's joint session history. Only wwwhatever's canvas is blind to it.

### Why the canvas cannot offer in-site history

Browsers have back and forward arrows because they own the frames they render. A
page that embeds another site does not, and the platform makes that explicit.
Measured from inside wwwhatever, against a frame on another origin:

| Attempt | Result |
| --- | --- |
| `frame.contentWindow.location.href` (read) | `SecurityError` |
| `frame.contentWindow.history.length` | `SecurityError` |
| `frame.contentWindow.history.back()` | `SecurityError` |
| `frame.contentWindow.location.replace(url)` | works |
| `frame.contentWindow.location.href = url` | works, and adds a history entry |
| `window.history.back()` on this page, to reach the frame's | does nothing |

That last row is the one worth knowing: a parent's `history.back()` moves the
*top-level* document, not the frame, so using it as a back button does not walk
the embedded site — it walks out of the app. Earlier versions of this file tried
exactly that, and the failure mode was a page reload loop.

So the canvas cannot offer real in-site history: `↩ BACK` restores the landing
page and the `▾` menu walks between *stumbled* sites, but neither is a history
step through the pages you clicked. Sites are still swapped in with
`location.replace` rather than by assigning `src` — the one navigation primitive
that works cross-origin and leaves no entry behind, so a session of stumbling
does not pile up thirty dead pages behind the browser's own back button (which is
also what keeps the browser's back button useful for the frame navigations that
do get recorded).

## Layout

```
app/
  layout.tsx             root shell + metadata
  page.tsx               the home page
  globals.css            the ported visual language
  api/stumble/route.ts   Node-runtime endpoint (needs node:dns)
  api/sources/route.ts   which keyed sources this deployment can run
components/
  Stumbler.tsx           app shell: top bar + workspace
  Sidebar.tsx            retractable rail: sources, randomness, filters, stats
  Viewer.tsx             the canvas that embeds the landed site
lib/
  words.ts               the word list
  stumble.ts             candidate generation, gates, probe pool
  commoncrawl.ts         CDXJ index sampler (cluster.idx + range requests)
  shorteners.ts          the curated shortener list + slug invention
  useless.ts             the FUN source: the two useless-web lists
  webring.ts             the Webring Neighbor Jumper: twelve ring member lists
  subnet.ts              the HTTP Subnet Scanner: /24 addressing and baselines
  archive.ts             Archived Sites: the CDX index, buffered and paced
  deepen.ts              Deep Subdirectory Explorer: links, probes, path splitting
  directories.ts         Open Directory Harvester: nine routes + served-URL/host memory
  infra.ts               Raw Infrastructure Probe: InternetDB + reverse-IP
  shadow.ts              Shadow Libraries: concept seed, IPFS / archive / gutenberg
  github.ts              GitHub: blind repo draw + jsDelivr render target
  esoteric.ts            the occult corpus, the repository registry + the sources
  hunt.ts                client helper + settings types
  searchapi.ts           Brave + Mojeek: random query, buffered results
scripts/
  mock-search-api.mjs    stand-in for Brave and Mojeek, for testing
UI/                      the original Phaser 4.2.1 framework (reference only)
```

`UI/` is untouched and is not part of the build; `tsconfig.json` excludes it.
