/**
 * Which webrings are still yielding members, and how many?
 *
 * Mirrors the extraction in `lib/webring.ts` (same noise hosts, same feed/asset
 * filter) so the number this prints is the number the source would draw from.
 * Run it when a landing looks stale — a ring that quietly starts returning a
 * login wall or a Cloudflare challenge shows up here as a collapse to zero.
 *
 *   node scripts/ring-probe.mjs
 */

const RINGS = [
  ['xxiivv', 'https://webring.xxiivv.com/'],
  ['hotline', 'https://hotlinewebring.club/'],
  ['indieweb', 'https://xn--sr8hvo.ws/'],
  ['geekring', 'https://geekring.net/'],
  ['fediring', 'https://fediring.net/'],
  ['muhokama', 'https://ring.muhokama.fun/'],
  ['bucketfish', 'https://webring.bucketfish.me/'],
  ['theforest', 'https://theforest.link/'],
  ['gossips', 'https://gossipsweb.net/'],
  ['onemb', 'https://1mb.club/'],
  ['halfmb', 'https://512kb.club/'],
  ['neocities', 'https://neocities.org/browse?page=3'],
];

/** Hosts that appear on every page without being members. Mirrors webring.ts. */
const NOISE_HOSTS = [
  'github.com', 'github.io', 'gitlab.com', 'codeberg.org', 'sr.ht',
  'wikipedia.org', 'wikimedia.org', 'twitter.com', 'x.com', 'youtube.com',
  'youtu.be', 'discord.gg', 'discord.com', 'facebook.com', 'instagram.com',
  'reddit.com', 'patreon.com', 'ko-fi.com', 'paypal.com', 'w3.org',
  'schema.org', 'google.com', 'gstatic.com', 'indieweb.org', 'microformats.org',
  'netlify.com', 'netlify.app', 'cloudflare.com', 'goatcounter.com', 'gc.zgo.at',
  'sg-form.com', 'are.na', 'creativecommons.org', 'mozilla.org', 'apple.com',
  'archive.org',
];

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';

const isNoise = (host) => NOISE_HOSTS.some((noise) => host === noise || host.endsWith(`.${noise}`));
const isAsset = (pathname) =>
  /\.(xml|rss|atom|css|js|json|png|jpe?g|gif|svg|ico|webp|woff2?)$/i.test(pathname) ||
  /\/(feed|rss|atom)(\/|$)/i.test(pathname);

/** The member links on one ring page, deduped exactly as the source does. */
function members(html, selfHost) {
  const self = selfHost.replace(/^www\./, '');
  const seen = new Set();
  for (const match of html.matchAll(/href\s*=\s*["']?(https?:\/\/[^"'\s>]+)/gi)) {
    let url;
    try {
      url = new URL(match[1]);
    } catch {
      continue;
    }
    const host = url.hostname.replace(/^www\./, '');
    if (host === self || isNoise(host) || isAsset(url.pathname)) continue;
    seen.add(`${url.origin}${url.pathname.replace(/\/+$/, '')}`.toLowerCase());
  }
  return [...seen];
}

let total = 0;

for (const [id, url] of RINGS) {
  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*' },
    });
    const html = await res.text();
    clearTimeout(timer);

    if (!res.ok) {
      process.stdout.write(`${id.padEnd(11)} HTTP ${res.status}  ${url}\n`);
      continue;
    }

    const found = members(html, new URL(res.url).hostname);
    total += found.length;
    process.stdout.write(
      `${id.padEnd(11)} ${String(found.length).padStart(4)} members  ${String(Date.now() - started).padStart(5)}ms  ${url}\n`,
    );
    if (found.length) process.stdout.write(`            ${found.slice(0, 4).join(', ')}\n`);
  } catch (error) {
    process.stdout.write(`${id.padEnd(11)} ERR ${error.name}  ${url}\n`);
  }
}

process.stdout.write(`\n${total} members across ${RINGS.length} rings\n`);
