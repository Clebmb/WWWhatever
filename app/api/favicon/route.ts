/**
 * POST|GET /api/favicon — one favicon census, for the Delve tab.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   target  a domain or URL to census (required)
 *
 * Report-only: it fetches public favicons, computes the Shodan-style fingerprint
 * of each, clusters the hosts that serve the same bytes, and — when a
 * `SHODAN_API_KEY` is set — asks Shodan's index who else serves the same face.
 * It never registers, logs in, or probes a credential.
 *
 * Runs on the Node runtime: it uses `Buffer` for the base64 the hash is taken
 * over.
 */

import { NextResponse } from 'next/server';
import { digFavicon } from '@/lib/favicon';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function census(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  let body: Record<string, unknown> = {};

  if (request.method === 'POST') {
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      /* an empty body is fine: the target has a default message */
    }
  }

  const target = String(body.target ?? searchParams.get('target') ?? '').trim();

  const outcome = await digFavicon({ target });

  return NextResponse.json({
    ok: outcome.error === undefined,
    target: outcome.target,
    seed: outcome.seed,
    clusters: outcome.clusters,
    probed: outcome.probed,
    found: outcome.found,
    sources: outcome.sources,
    shodan: outcome.shodan,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return census(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return census(request);
}
