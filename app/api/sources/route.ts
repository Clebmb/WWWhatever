/**
 * GET /api/sources — which pickers this deployment can actually run.
 *
 * Keyed sources are the reason this exists: a missing `BRAVE_SEARCH_API_KEY`
 * should grey out one radio button in the sidebar and say what to set, rather
 * than being discovered when a hunt fails ten seconds later. The keys themselves
 * never leave the server — this reports presence, never values.
 */

import { NextResponse } from 'next/server';
import { PROVIDERS, providerReady, type SearchProvider } from '@/lib/searchapi';
import { marianaAvailability } from '@/lib/mariana';
import { beamAvailability } from '@/lib/beam';
import { faviconAvailability } from '@/lib/favicon';
import { needleAvailability } from '@/lib/needle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<NextResponse> {
  const search: Record<string, { ready: boolean; keyEnv: string; signup: string }> = {};
  for (const provider of Object.keys(PROVIDERS) as SearchProvider[]) {
    const info = PROVIDERS[provider];
    search[provider] = {
      ready: providerReady(provider),
      keyEnv: info.keyEnv[0],
      signup: info.signup,
    };
  }

  return NextResponse.json({
    // The keyless sources: they always work, unless the machine is offline.
    construct: true,
    commoncrawl: true,
    shortener: true,
    fun: true,
    webring: true,
    subnet: true,
    archive: true,
    // The resurrection is keyless as well: it reads one public directory of dead
    // webrings and replays snapshots the directory already resolved.
    resurrection: true,
    // The esoteric sources need no key either: they read a public metadata API,
    // a hand-verified corpus, the Wayback Machine, and live occult archives.
    ia: true,
    grimoire: true,
    wayback: true,
    // The live occult repositories: each is a known-good path on a real esoteric
    // archive that answers and frames without an account.
    hermetics: true,
    alchemyweb: true,
    alchemylab: true,
    avesta: true,
    iapsop: true,
    yogabooks: true,
    thelema: true,
    kabbalah: true,
    tarot: true,
    // The harvester needs no key of its own. Its dork route borrows whichever
    // search key is configured, and its feed and prober routes need none at all.
    opendir: true,
    // Keyless too: Shodan's free InternetDB and HackerTarget's reverse-IP
    // lookup both answer without an account.
    infra: true,
    // Keyless: the IPFS gateway, the Internet Archive's file API and Project
    // Gutenberg all serve their catalogues and documents without a key.
    shadow: true,
    // Keyless too — GitHub's search API answers without a token, at ten queries
    // a minute. `GITHUB_TOKEN` is optional and only raises that ceiling.
    github: true,
    // OBSCURA is ready whenever at least one of the search engines it merges
    // is: it is a combination of the keyed sources, not a keyed source itself.
    obscura: providerReady('brave') || providerReady('mojeek'),
    // The Mariana tool's engines: the keyless three always run, the keyed two
    // only when their key is present.
    mariana: marianaAvailability(),
    // Beam reads the public certificate logs: crt.sh and Cert Spotter need no
    // key, Censys only runs when its two credentials are set.
    beam: beamAvailability(),
    // The Favicon Census fetches public favicons keylessly; only its worldwide
    // (Shodan) half needs `SHODAN_API_KEY`.
    favicon: faviconAvailability(),
    // The Needle counts a query's results, so it needs a keyed engine —
    // whichever of Brave or Mojeek is configured.
    needle: needleAvailability(),
    search,
  });
}
