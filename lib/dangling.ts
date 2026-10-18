/**
 * dangling — historical DNS and dangling-CNAME detection, report-only.
 *
 * A subdomain takeover happens when a name still points at a service the owner
 * has stopped using: `blog.example.com` is a CNAME to `example.github.io`, the
 * GitHub Pages site is deleted, and the DNS record is never cleaned up. Anyone
 * who registers that GitHub username now answers on `blog.example.com`.
 *
 * This tool finds the *candidates* — nothing more. It does not claim a name, and
 * it never will: that crosses from reading public DNS into taking something that
 * is not yours. What it does is the reading half, and it is all public:
 *
 *   1. Historical names  passive DNS (HackerTarget's host search) and the
 *      certificate logs, both of which remember hostnames long after they stop
 *      working. A name that was secured in 2016 is still in the log.
 *   2. The plumbing      `node:dns` asks for the CNAME chain and the addresses,
 *      the same calls the stumbler's DNS gate makes.
 *   3. The tell          a CNAME into a known takeover-prone service — GitHub
 *      Pages, Heroku, S3, Netlify, Vercel, Azure, and the rest — whose target no
 *      longer resolves, or which answers with the service's own "unclaimed" page.
 *
 * Every finding is a lead to verify by hand, and the report says so.
 *
 * Server-only: it reads public DNS and the passive-DNS and certificate indexes.
 */

import { promises as dns } from 'node:dns';
import { certificateNames } from './beam';
import type { DanglingHost, DanglingOutcome, DanglingVerdict } from './hunt';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
/** How long the whole sweep may run. */
const DEADLINE_MS = 40_000;
/** A ceiling on how many names to resolve. */
const MAX_HOSTS = 400;
/** Names resolved at once. */
const CONCURRENCY = 24;
/** How long a single DNS answer may take. */
const DNS_TIMEOUT_MS = 6_000;
/** HTTP checks are the expensive part, so they are rationed. */
const MAX_FINGERPRINT_CHECKS = 15;
const HTTP_TIMEOUT_MS = 8_000;

const PASSIVE_ROOT = process.env.DANGLING_PASSIVEDNS_ROOT ?? 'https://api.hackertarget.com/hostsearch';

/**
 * Subdomains almost every domain has.
 *
 * Passive DNS and the logs only remember names that were *used*; a name that was
 * briefly pointed at a service and then forgotten may be in neither. Asking the
 * usual suspects directly costs one lookup each and catches the quiet ones.
 */
const COMMON_NAMES: readonly string[] = [
  'www', 'mail', 'smtp', 'webmail', 'api', 'app', 'dev', 'staging', 'stage', 'test',
  'portal', 'admin', 'blog', 'shop', 'store', 'cdn', 'static', 'assets', 'img', 'media',
  'vpn', 'remote', 'docs', 'support', 'help', 'status', 'git', 'gitlab', 'jenkins', 'ci',
  'build', 'db', 'sql', 'ftp', 'files', 'download', 'beta', 'demo', 'old', 'new',
  'm', 'mobile', 'ns1', 'ns2', 'autodiscover', 'cpanel', 'webdisk', 'preview', 'sandbox',
];

/** A hosting service whose forgotten subdomains are takeover-prone. */
interface Service {
  name: string;
  match: RegExp;
  /** The page the service serves when nothing is claimed, if it has one. */
  fingerprint: string | null;
}

/**
 * The services worth checking a CNAME against.
 *
 * These are the ones whose whole model is "point your own domain at us": the
 * destination is a name you control on their side, and if you stop controlling
 * it, the DNS record outlives the claim. The fingerprints are the strings those
 * services put on an unclaimed page.
 */
const SERVICES: readonly Service[] = [
  { name: 'GitHub Pages', match: /(^|\.)github\.io$/i, fingerprint: "There isn't a GitHub Pages site here" },
  { name: 'Heroku', match: /(^|\.)(herokuapp\.com|herokudns\.com)$/i, fingerprint: 'No such app' },
  { name: 'Amazon S3', match: /(^|\.)s3([.-][a-z0-9-]+)?\.amazonaws\.com$/i, fingerprint: 'NoSuchBucket' },
  { name: 'Amazon CloudFront', match: /(^|\.)cloudfront\.net$/i, fingerprint: 'Bad request' },
  { name: 'Azure App Service', match: /(^|\.)azurewebsites\.net$/i, fingerprint: '404 Web Site not found' },
  { name: 'Azure', match: /(^|\.)cloudapp\.(azure\.com|net)$/i, fingerprint: null },
  { name: 'Azure Traffic Manager', match: /(^|\.)trafficmanager\.net$/i, fingerprint: null },
  { name: 'Azure Blob', match: /(^|\.)blob\.core\.windows\.net$/i, fingerprint: null },
  { name: 'Netlify', match: /(^|\.)netlify\.(app|com)$/i, fingerprint: 'Not Found' },
  { name: 'Vercel', match: /(^|\.)(vercel\.app|now\.sh)$/i, fingerprint: '404: NOT_FOUND' },
  { name: 'Cloudflare Pages', match: /(^|\.)pages\.dev$/i, fingerprint: 'Not Found' },
  { name: 'Surge', match: /(^|\.)surge\.sh$/i, fingerprint: 'project not found' },
  { name: 'Bitbucket', match: /(^|\.)bitbucket\.io$/i, fingerprint: 'Repository not found' },
  { name: 'Read the Docs', match: /(^|\.)readthedocs\.io$/i, fingerprint: 'unknown to Read the Docs' },
  { name: 'Ghost', match: /(^|\.)ghost\.io$/i, fingerprint: 'Domain does not exist' },
  { name: 'WordPress', match: /(^|\.)wordpress\.com$/i, fingerprint: 'Do you want to register' },
  { name: 'Tumblr', match: /(^|\.)tumblr\.com$/i, fingerprint: "There's nothing here" },
  { name: 'Zendesk', match: /(^|\.)zendesk\.com$/i, fingerprint: 'Help Center Closed' },
  { name: 'Statuspage', match: /(^|\.)statuspage\.io$/i, fingerprint: null },
  { name: 'Fastly', match: /(^|\.)fastly\.net$/i, fingerprint: 'Fastly error: unknown domain' },
  { name: 'Pantheon', match: /(^|\.)pantheonsite\.io$/i, fingerprint: null },
  { name: 'WP Engine', match: /(^|\.)wpengine\.com$/i, fingerprint: null },
  { name: 'Webflow', match: /(^|\.)webflow\.io$/i, fingerprint: null },
  { name: 'Unbounce', match: /(^|\.)unbounce\.com$/i, fingerprint: null },
  { name: 'Agile CRM', match: /(^|\.)agilecrm\.com$/i, fingerprint: null },
  { name: 'Teamtailor', match: /(^|\.)teamtailor\.com$/i, fingerprint: null },
  { name: 'UserVoice', match: /(^|\.)uservoice\.com$/i, fingerprint: null },
  { name: 'Helpjuice', match: /(^|\.)helpjuice\.com$/i, fingerprint: null },
  { name: 'Firebase', match: /(^|\.)firebaseapp\.com$/i, fingerprint: null },
  { name: 'Google App Engine', match: /(^|\.)appspot\.com$/i, fingerprint: null },
  { name: 'Google Cloud Functions', match: /(^|\.)cloudfunctions\.net$/i, fingerprint: null },
  { name: 'Google Cloud Run', match: /(^|\.)run\.app$/i, fingerprint: null },
  { name: 'DigitalOcean App Platform', match: /(^|\.)ondigitalocean\.app$/i, fingerprint: null },
  { name: 'Fly.io', match: /(^|\.)fly\.dev$/i, fingerprint: null },
  { name: 'Render', match: /(^|\.)onrender\.com$/i, fingerprint: null },
  { name: 'Railway', match: /(^|\.)railway\.app$/i, fingerprint: null },
  { name: 'Glitch', match: /(^|\.)glitch\.me$/i, fingerprint: null },
  { name: 'Replit', match: /(^|\.)repl\.co$/i, fingerprint: null },
  { name: 'Shopify', match: /(^|\.)myshopify\.com$/i, fingerprint: null },
  { name: 'Squarespace', match: /(^|\.)squarespace\.com$/i, fingerprint: null },
  { name: 'Wix', match: /(^|\.)wixsite\.com$/i, fingerprint: null },
];

function serviceFor(host: string): Service | null {
  return SERVICES.find((service) => service.match.test(host)) ?? null;
}

/* ------------------------------------------------------------------ network */

/** Race a DNS promise against a timeout, since `node:dns` has no per-call one. */
function raceDns<T>(promise: Promise<T>, ms = DNS_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error('dns timeout') as Error & { code?: string };
      error.code = 'ETIMEOUT';
      reject(error);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error as Error);
      },
    );
  });
}

function codeOf(error: unknown): string {
  return error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : 'EUNKNOWN';
}

async function fetchText(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,text/plain,*/*' },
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

/* --------------------------------------------------------------- the gather */

/** Names from passive DNS: HackerTarget's host search answers `host,ip` lines. */
async function passiveNames(domain: string): Promise<string[]> {
  const body = await fetchText(`${PASSIVE_ROOT}?q=${encodeURIComponent(domain)}`);
  if (!body) return [];
  // Errors and quota messages come back as prose, not CSV; only take real rows.
  if (/error|quota|too many|api count/i.test(body) && !body.includes(',')) return [];
  const names: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const host = line.split(',')[0]?.trim().toLowerCase();
    if (host && host.endsWith(`.${domain}`) && /^[a-z0-9.-]+$/.test(host)) names.push(host);
  }
  return names;
}

/* ------------------------------------------------------------------ analysis */

interface DnsLookup {
  cname: string[];
  addresses: string[];
  error: string | null;
}

/** The CNAME chain and the addresses behind a name, via the same calls the stumbler makes. */
async function lookup(host: string): Promise<DnsLookup> {
  const out: DnsLookup = { cname: [], addresses: [], error: null };

  try {
    out.cname = (await raceDns(dns.resolveCname(host))).map((name) => name.toLowerCase().replace(/\.$/, ''));
  } catch {
    /* ENODATA is the common case: no CNAME at all */
  }

  let addressError: string | null = null;
  try {
    out.addresses = await raceDns(dns.resolve4(host));
  } catch (error) {
    addressError = codeOf(error);
  }
  if (out.addresses.length === 0) {
    try {
      out.addresses = await raceDns(dns.resolve6(host));
      addressError = null;
    } catch (error) {
      if (addressError === null) addressError = codeOf(error);
    }
  }

  if (out.addresses.length === 0 && out.cname.length === 0) out.error = addressError;
  return out;
}

/** Does a CNAME target still exist on its own? */
async function targetExists(target: string): Promise<boolean> {
  try {
    const addrs = await raceDns(dns.resolve4(target));
    if (addrs.length > 0) return true;
  } catch {
    /* fall through to v6 */
  }
  try {
    const addrs = await raceDns(dns.resolve6(target));
    return addrs.length > 0;
  } catch {
    return false;
  }
}

/** Does the host answer with its service's "unclaimed" page? */
async function unclaimedPage(host: string, fingerprint: string): Promise<boolean> {
  const body = await fetchText(`https://${host}/`);
  if (!body) return false;
  return body.toLowerCase().includes(fingerprint.toLowerCase());
}

async function classify(
  host: string,
  lookupResult: DnsLookup,
  budget: { left: number },
): Promise<DanglingHost> {
  const base = { host, cname: lookupResult.cname, addresses: lookupResult.addresses };
  const service = serviceFor(lookupResult.cname[0] ?? host);

  // Nothing resolves anywhere: a name that has quietly gone away.
  if (lookupResult.addresses.length === 0 && lookupResult.cname.length === 0) {
    const verdict: DanglingVerdict = lookupResult.error === 'ENOTFOUND' ? 'dead' : 'error';
    return {
      ...base,
      verdict,
      service: null,
      reason:
        lookupResult.error === 'ENOTFOUND'
          ? 'the name does not resolve — no address, no CNAME'
          : `DNS did not answer (${lookupResult.error ?? 'unknown error'})`,
    };
  }

  if (lookupResult.cname.length > 0 && service) {
    const target = lookupResult.cname[0];
    // The target is gone outright: the strongest, cleanest kind of dangling.
    if (!(await targetExists(target))) {
      return {
        ...base,
        verdict: 'dangling',
        service: service.name,
        reason: `CNAME → ${target} (${service.name}), and that target no longer resolves`,
      };
    }
    // The target exists, but if the service serves its "unclaimed" page the name
    // is pointing at a claim nobody holds.
    if (service.fingerprint && budget.left > 0) {
      budget.left -= 1;
      if (await unclaimedPage(host, service.fingerprint)) {
        return {
          ...base,
          verdict: 'dangling',
          service: service.name,
          reason: `${service.name} answers with its unclaimed page — the name it points at is free`,
        };
      }
    }
    return {
      ...base,
      verdict: 'service',
      service: service.name,
      reason: `CNAME → ${target} (${service.name}), still resolving`,
    };
  }

  if (lookupResult.cname.length > 0) {
    return {
      ...base,
      verdict: 'external',
      service: null,
      reason: `CNAME → ${lookupResult.cname.join(' → ')}`,
    };
  }

  return {
    ...base,
    verdict: 'direct',
    service: null,
    reason: `points straight at ${lookupResult.addresses.slice(0, 2).join(', ')}`,
  };
}

/* -------------------------------------------------------------------- the dig */

export async function digDangling(options: { domain?: string; deadlineMs?: number } = {}): Promise<
  DanglingOutcome & { error?: string }
> {
  const started = Date.now();
  const deadline = started + (options.deadlineMs ?? DEADLINE_MS);

  let domain = (options.domain ?? '').trim().toLowerCase();
  if (!domain) return empty('', started, 'give Dangling a domain to sweep');
  domain = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
    return empty(domain, started, `“${options.domain ?? ''}” is not a domain`);
  }

  // Gather the names from every historical source, plus the usual suspects.
  const [passive, fromCerts] = await Promise.all([
    passiveNames(domain).catch(() => []),
    certificateNames(domain).catch(() => []),
  ]);
  const sources: string[] = [];
  if (passive.length > 0) sources.push('passive dns');
  if (fromCerts.length > 0) sources.push('certificate logs');
  sources.push('common names');

  const names = new Set<string>();
  for (const name of [...passive, ...fromCerts]) {
    if (name.endsWith(`.${domain}`) && name !== domain) names.add(name);
  }
  for (const name of COMMON_NAMES) names.add(`${name}.${domain}`);

  const candidates = [...names].slice(0, MAX_HOSTS);

  // Resolve them in waves.
  const hosts: DanglingHost[] = [];
  const budget = { left: MAX_FINGERPRINT_CHECKS };
  for (let i = 0; i < candidates.length && Date.now() < deadline; i += CONCURRENCY) {
    const wave = candidates.slice(i, i + CONCURRENCY);
    const lookups = await Promise.all(wave.map((host) => lookup(host)));
    const classified = await Promise.all(wave.map((host, index) => classify(host, lookups[index], budget)));
    hosts.push(...classified);
  }

  // Candidates first, then the merely interesting, then the rest.
  const rank: Record<DanglingVerdict, number> = {
    dangling: 0,
    service: 1,
    external: 2,
    direct: 3,
    dead: 4,
    error: 5,
  };
  hosts.sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.host.localeCompare(b.host));

  const dangling = hosts.filter((host) => host.verdict === 'dangling').length;

  return {
    domain,
    checked: hosts.length,
    candidates: dangling,
    hosts,
    sources,
    ms: Date.now() - started,
    note:
      hosts.length === 0
        ? 'could not resolve anything under that domain — check the spelling'
        : dangling === 0
          ? 'nothing dangles here, so far as public DNS can see'
          : undefined,
  };
}

function empty(domain: string, started: number, error: string): DanglingOutcome & { error: string } {
  return { domain, checked: 0, candidates: 0, hosts: [], sources: [], ms: Date.now() - started, error };
}

/** Exposed so the tool can name a host's service without duplicating the list. */
export function danglingServiceFor(host: string): string | null {
  return serviceFor(host)?.name ?? null;
}
