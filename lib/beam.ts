/**
 * beam — Certificate Transparency archaeology.
 *
 * Every TLS certificate a company ever issued is written to a public, append-only
 * log, and those logs cannot be edited or pruned: the whole point of CT is that a
 * mis-issued cert can never be quietly hidden. The side effect is an excavation
 * site. To get a certificate for `jenkins.internal.example.com` — or
 * `admin-staging.example.com`, or `deploy-2019.example.com` — the name has to be
 * published in cleartext, forever, for anyone to read.
 *
 * So this walks the logs for a domain and dredges up exactly those names: the
 * admin prefixes, the staging boxes, the CI servers, the databases, the VPN
 * endpoints, the things that were never meant to be found and often no longer
 * exist. It is not a search engine and not a port scan — it never touches the
 * target. Every name it reports was published, by the site's own certificate
 * authority, into a log anyone can query.
 *
 * No key is needed: crt.sh and Cert Spotter both answer the public logs for
 * free. crt.sh is the deeper index and Cert Spotter is the steadier one — crt.sh
 * 502s under load — so both are asked and the names are merged. Censys is read
 * too when its API credentials are present, for a third index.
 *
 * Server-only: it reads the public logs.
 */

import type { BeamHost, BeamOutcome } from './hunt';

const USER_AGENT = 'Mozilla/5.0 (compatible; wwwwhatever/0.1; +https://github.com/wwwhatever)';
/** crt.sh is slow and occasionally 502s; this is its patience. */
const REQUEST_TIMEOUT_MS = 25_000;
/** How long the whole dig may run. */
const DEADLINE_MS = 40_000;

/** How many Cert Spotter pages to walk before stopping. */
const CERTSPOTTER_PAGES = 4;
/** A ceiling on how many names we will carry. */
const MAX_HOSTS = 3_000;

/** Liveness probes: capped, short, and done several at once. */
const MAX_PROBES = 30;
const PROBE_CONCURRENCY = 8;
const PROBE_TIMEOUT_MS = 6_000;

const CRTSH_ROOT = process.env.BEAM_CRTSH_ROOT ?? 'https://crt.sh';
const CERTSPOTTER_ROOT = process.env.BEAM_CERTSPOTTER_ROOT ?? 'https://api.certspotter.com/v1';
const CENSYS_ROOT = process.env.BEAM_CENSYS_ROOT ?? 'https://search.censys.io/api/v2';

/** Which CT indexes this deployment can read right now. */
export function beamAvailability(): { crtsh: true; certspotter: true; censys: boolean } {
  return { crtsh: true, certspotter: true, censys: censysCredentials() !== null };
}

function censysCredentials(): string | null {
  const id = process.env.CENSYS_API_ID;
  const secret = process.env.CENSYS_API_SECRET;
  if (!id || !secret) return null;
  return `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;
}

/* --------------------------------------------------------------------- fetch */

interface FetchResult {
  status: number;
  body: string;
  link: string | null;
}

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<FetchResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: 'application/json,text/plain,*/*', ...headers },
    });
    const link = res.headers.get('link');
    const body = await res.text();
    return { status: res.status, body, link };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------- crt.sh */

interface CertName {
  /** A stable key for the certificate, so a name is not counted twice. */
  key: string;
  names: string[];
  notBefore: string | null;
}

/** Split crt.sh's newline-joined `name_value`, plus the common name. */
function splitNames(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split('\n')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0);
}

async function fromCrtSh(domain: string): Promise<CertName[]> {
  const url = `${CRTSH_ROOT}/?q=${encodeURIComponent(`%.${domain}`)}&output=json`;
  // crt.sh is a shared, overloaded public service: ask twice, then give up.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetchText(url);
    if (!res || res.status !== 200) {
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1_500));
      continue;
    }
    const json = parseJson(res.body);
    if (!Array.isArray(json)) continue;

    const certs: CertName[] = [];
    for (const row of json) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const names = [
        ...new Set([...splitNames(r.name_value), ...splitNames(r.common_name)]),
      ];
      if (names.length === 0) continue;
      const key = `crt:${String(r.id ?? `${r.serial_number ?? ''}-${r.not_before ?? ''}`)}`;
      certs.push({ key, names, notBefore: typeof r.not_before === 'string' ? r.not_before : null });
    }
    return certs;
  }
  return [];
}

/* ------------------------------------------------------------- cert spotter */

async function fromCertSpotter(domain: string): Promise<CertName[]> {
  const certs: CertName[] = [];
  let url: string | null =
    `${CERTSPOTTER_ROOT}/issuances?domain=${encodeURIComponent(domain)}` +
    `&include_subdomains=true&expand=dns_names`;

  for (let page = 0; page < CERTSPOTTER_PAGES && url; page += 1) {
    const res = await fetchText(url);
    if (!res || res.status !== 200) break;
    const json = parseJson(res.body);
    if (!Array.isArray(json)) break;

    for (const row of json) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const raw = Array.isArray(r.dns_names) ? r.dns_names : [];
      const names = [...new Set(raw.filter((n): n is string => typeof n === 'string').map((n) => n.toLowerCase()))];
      if (names.length === 0) continue;
      certs.push({
        key: `cs:${String(r.id ?? r.cert_sha256 ?? names.join(','))}`,
        names,
        notBefore: typeof r.not_before === 'string' ? r.not_before : null,
      });
    }

    // Cert Spotter paginates with a `Link: <...>; rel="next"` header.
    const link = res.link ?? '';
    const next = /<([^>]+)>\s*;\s*rel="next"/i.exec(link);
    url = next ? next[1] : null;
  }

  return certs;
}

/* ------------------------------------------------------------------- censys */

async function fromCensys(domain: string): Promise<CertName[]> {
  const auth = censysCredentials();
  if (!auth) return [];
  const url = `${CENSYS_ROOT}/certificates/search?q=${encodeURIComponent(`names:${domain} AND parsed.names:${domain}`)}&per_page=100`;
  const res = await fetchText(url, { authorization: auth });
  if (!res || res.status !== 200) return [];
  const json = parseJson(res.body);
  const result = (json as { result?: { hits?: unknown } } | null)?.result;
  const hits = result?.hits;
  if (!Array.isArray(hits)) return [];

  const certs: CertName[] = [];
  for (const hit of hits) {
    if (!hit || typeof hit !== 'object') continue;
    const h = hit as Record<string, unknown>;
    const raw = Array.isArray(h.names) ? h.names : [];
    const names = [...new Set(raw.filter((n): n is string => typeof n === 'string').map((n) => n.toLowerCase()))];
    if (names.length === 0) continue;
    certs.push({ key: `censys:${String(h.fingerprint_sha256 ?? names.join(','))}`, names, notBefore: null });
  }
  return certs;
}

/**
 * Every hostname the certificate logs hold for a domain.
 *
 * Exposed because the logs are the best *historical* record of a domain's
 * subdomains — a name that was secured in 2016 is in the log whether or not it
 * exists now — and the Dangling tool reads exactly that to find its candidates.
 */
export async function certificateNames(domain: string): Promise<string[]> {
  const results = await Promise.all([
    fromCrtSh(domain).catch(() => []),
    fromCertSpotter(domain).catch(() => []),
    fromCensys(domain).catch(() => []),
  ]);
  const names = new Set<string>();
  for (const cert of results.flat()) {
    for (const name of cert.names) {
      if (!name.startsWith('*.') && !name.includes('*') && !name.includes(' ')) names.add(name);
    }
  }
  return [...names];
}

/* --------------------------------------------------------------- derivation */

/**
 * The words that give a name away.
 *
 * A certificate log is a list of every hostname a company ever secured, and the
 * interesting ones announce themselves: an `admin-` prefix, a `staging` box, a
 * `jenkins` that should be behind the VPN. These rules do not decide whether a
 * host exists — they decide whether it is the *kind* of name worth showing first.
 */
const TAG_RULES: readonly { tag: string; match: RegExp }[] = [
  { tag: 'admin', match: /(^|[-.])(admin|administrator|manage|manager|mgmt|console|cpanel|portal|panel)([-.]|$)/ },
  { tag: 'dashboard', match: /(^|[-.])(dashboard|webmin|plesk|whm|grafana|kibana)([-.]|$)/ },
  { tag: 'staging', match: /(^|[-.])(staging|stage|stg|preprod|pre-prod|uat|beta)([-.]|$)/ },
  { tag: 'dev', match: /(^|[-.])(dev|devel|develop|development|local|sandbox|nightly)([-.]|$)/ },
  { tag: 'test', match: /(^|[-.])(test|testing|qa|integration|demo)([-.]|$)/ },
  { tag: 'internal', match: /(^|[-.])(internal|intranet|intra|corp|private|hidden|secret|secure)([-.]|$)/ },
  { tag: 'ci', match: /(^|[-.])(jenkins|hudson|bamboo|teamcity|drone|buildkite|circleci|ci|cd|build|buildbot)([-.]|$)/ },
  { tag: 'vcs', match: /(^|[-.])(git|gitlab|github|gitea|gogs|bitbucket|svn|hg|repo|gerrit)([-.]|$)/ },
  { tag: 'db', match: /(^|[-.])(db|database|sql|mysql|postgres|postgresql|mongo|mongodb|redis|elastic|elasticsearch|cassandra|oracle|mssql|maria)([-.]|$)/ },
  { tag: 'dbadmin', match: /(phpmyadmin|adminer|pma|phppgadmin|myadmin)/ },
  { tag: 'vpn', match: /(^|[-.])(vpn|openvpn|wireguard|remote|rdp|citrix|anyconnect|proxy)([-.]|$)/ },
  { tag: 'backup', match: /(^|[-.])(backup|backups|bak|old|legacy|archive|copy|tmp|temp|deprecated)([-.]|$)/ },
  { tag: 'api', match: /(^|[-.])(api|apis|graphql|gateway)([-.]|$)/ },
  { tag: 'monitor', match: /(^|[-.])(nagios|zabbix|prometheus|monitor|monitoring|status|metrics|sentry)([-.]|$)/ },
  { tag: 'auth', match: /(^|[-.])(sso|auth|login|oauth|idp|ldap|keycloak|adfs)([-.]|$)/ },
  { tag: 'files', match: /(^|[-.])(ftp|sftp|files|storage|share|nas|nextcloud|owncloud|s3)([-.]|$)/ },
  { tag: 'mail', match: /(^|[-.])(mail|smtp|imap|pop|webmail|mx|email|exchange|autodiscover)([-.]|$)/ },
];

/** Tags for a hostname, in rule order. */
function tagsOf(host: string): string[] {
  const tags: string[] = [];
  for (const rule of TAG_RULES) {
    if (rule.match.test(host)) tags.push(rule.tag);
  }
  return tags;
}

/** Does a certificate's wildcard (`*.example.com`) cover this host? */
function wildcardCovers(pattern: string, host: string): boolean {
  if (!pattern.startsWith('*.')) return false;
  const rest = pattern.slice(2);
  if (!host.endsWith(`.${rest}`)) return false;
  return host.slice(0, host.length - rest.length - 1).indexOf('.') === -1;
}

/* ------------------------------------------------------------------- probing */

/** Try HTTPS then HTTP, briefly, and report what answered. */
async function probe(host: string): Promise<{ status: number; scheme: 'https' | 'http' } | null> {
  for (const scheme of ['https', 'http'] as const) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(`${scheme}://${host}/`, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'user-agent': USER_AGENT },
      });
      const status = res.status;
      try {
        await res.body?.cancel();
      } catch {
        /* nothing to release */
      }
      return { status, scheme };
    } catch {
      /* try the next scheme */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/* -------------------------------------------------------------------- the dig */

export async function digBeam(options: { domain?: string; probe?: boolean; deadlineMs?: number } = {}): Promise<
  BeamOutcome & { error?: string }
> {
  const started = Date.now();
  const deadline = started + (options.deadlineMs ?? DEADLINE_MS);
  const shouldProbe = options.probe !== false;

  let domain = (options.domain ?? '').trim().toLowerCase();
  if (!domain) return empty('', started, 'give Beam a domain to excavate');
  // Strip a scheme, a path, and a leading www so a pasted URL still works.
  domain = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) {
    return empty(domain, started, `“${options.domain ?? ''}” is not a domain`);
  }

  // Ask every index we can, in parallel; each fails soft.
  const [crtSh, certSpotter, censys] = await Promise.all([
    fromCrtSh(domain).catch(() => []),
    fromCertSpotter(domain).catch(() => []),
    fromCensys(domain).catch(() => []),
  ]);

  const sources: string[] = [];
  if (crtSh.length > 0) sources.push('crt.sh');
  if (certSpotter.length > 0) sources.push('cert spotter');
  if (censys.length > 0) sources.push('censys');

  const certs = [...crtSh, ...certSpotter, ...censys];

  // Fold the certificates into per-host records: how many certs named it, when
  // it first appeared, and whether a wildcard covers it.
  interface Accum {
    certKeys: Set<string>;
    firstSeen: string | null;
    wildcard: boolean;
  }
  const byHost = new Map<string, Accum>();
  const wildcards: string[] = [];

  const touch = (host: string): Accum => {
    let acc = byHost.get(host);
    if (!acc) {
      acc = { certKeys: new Set(), firstSeen: null, wildcard: false };
      byHost.set(host, acc);
    }
    return acc;
  };

  for (const cert of certs) {
    for (const name of cert.names) {
      if (name.startsWith('*.')) {
        wildcards.push(name);
        continue;
      }
      // Only names inside this domain, and never the bare apex — the point is
      // what is underneath it.
      if (name === domain) continue;
      if (!name.endsWith(`.${domain}`)) continue;
      if (name.includes('*') || name.includes(' ')) continue;
      if (byHost.size >= MAX_HOSTS && !byHost.has(name)) continue;
      const acc = touch(name);
      acc.certKeys.add(cert.key);
      if (cert.notBefore && (!acc.firstSeen || cert.notBefore < acc.firstSeen)) {
        acc.firstSeen = cert.notBefore;
      }
    }
  }

  // Apply wildcard coverage after all names are known.
  for (const [host] of byHost) {
    if (wildcards.some((pattern) => wildcardCovers(pattern, host))) touch(host).wildcard = true;
  }

  let hosts: BeamHost[] = [...byHost.entries()].map(([host, acc]) => ({
    host,
    // Tags are read from the part *under* the domain, never the whole name:
    // otherwise the domain's own labels tag everything, and every host under
    // `gitlab.com` would read as a `git` server because `gitlab` is a label.
    tags: tagsOf(host.endsWith(`.${domain}`) ? host.slice(0, host.length - domain.length - 1) : host),
    wildcard: acc.wildcard,
    certs: acc.certKeys.size,
    firstSeen: acc.firstSeen,
    status: null,
    scheme: null,
  }));

  // The odd ones first: more tags, then alphabetical.
  hosts.sort((a, b) => b.tags.length - a.tags.length || a.host.localeCompare(b.host));

  // Liveness for the most interesting names only, so the tool stays a quick dig.
  let probed = 0;
  let live = 0;
  if (shouldProbe) {
    const targets = hosts.filter((host) => host.tags.length > 0).slice(0, MAX_PROBES);
    for (let i = 0; i < targets.length && Date.now() < deadline; i += PROBE_CONCURRENCY) {
      const batch = targets.slice(i, i + PROBE_CONCURRENCY);
      const answers = await Promise.all(batch.map((host) => probe(host.host)));
      for (let j = 0; j < batch.length; j += 1) {
        probed += 1;
        const answer = answers[j];
        if (answer) {
          batch[j].status = answer.status;
          batch[j].scheme = answer.scheme;
          // "Still answering" counts any reply at all — a 403 is a server that
          // knows it is being asked, which is itself the interesting fact.
          live += 1;
        }
      }
    }
  }

  return {
    domain,
    certs: certs.length,
    hosts,
    sources,
    probed,
    live,
    ms: Date.now() - started,
    note:
      hosts.length === 0
        ? sources.length === 0
          ? 'no certificate log answered — try again in a moment'
          : `the logs hold no subdomains under ${domain}`
        : undefined,
  };
}

function empty(domain: string, started: number, error: string): BeamOutcome & { error: string } {
  return { domain, certs: 0, hosts: [], sources: [], probed: 0, live: 0, ms: Date.now() - started, error };
}
