/**
 * POST|GET /api/sixdegrees — one link-path search, for the Delve tab.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   mode      'random' (the server draws both ends) | 'pair' (default)
 *   from, to  the two sites to connect, when mode is 'pair'
 *   maxHops   how many links the search may follow (2–6, default 4)
 *
 * Runs on the Node runtime: it crawls the live web.
 */

import { NextResponse } from 'next/server';
import { DEFAULT_MAX_HOPS, findSixDegrees } from '@/lib/sixdegrees';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function traverse(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  let body: Record<string, unknown> = {};

  if (request.method === 'POST') {
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      /* an empty body is fine: every option has a default */
    }
  }

  const mode = (body.mode ?? searchParams.get('mode')) === 'random' ? 'random' : 'pair';
  const from = String(body.from ?? searchParams.get('from') ?? '').trim();
  const to = String(body.to ?? searchParams.get('to') ?? '').trim();
  const hopsRaw = Number(body.maxHops ?? searchParams.get('maxHops') ?? DEFAULT_MAX_HOPS);
  const maxHops = Number.isFinite(hopsRaw) ? hopsRaw : DEFAULT_MAX_HOPS;

  const outcome = await findSixDegrees({ mode, from, to, maxHops });

  return NextResponse.json({
    ok: outcome.error === undefined,
    from: outcome.from,
    to: outcome.to,
    mode: outcome.mode,
    hops: outcome.hops,
    degrees: outcome.degrees,
    explored: outcome.explored,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return traverse(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return traverse(request);
}
