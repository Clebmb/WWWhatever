/**
 * POST|GET /api/beam — one Certificate Transparency dig, for the Delve tab.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   domain  the domain to excavate (required)
 *   probe   whether to check which hosts still answer (default true)
 *
 * Runs on the Node runtime: it reads the public certificate logs.
 */

import { NextResponse } from 'next/server';
import { digBeam } from '@/lib/beam';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function excavate(request: Request): Promise<NextResponse> {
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

  const domain = String(body.domain ?? searchParams.get('domain') ?? '').trim();
  const probeRaw = body.probe ?? searchParams.get('probe');
  const probe = probeRaw === undefined || probeRaw === null ? undefined : probeRaw !== false && probeRaw !== 'false';

  const outcome = await digBeam({ domain, probe });

  return NextResponse.json({
    ok: outcome.error === undefined,
    domain: outcome.domain,
    certs: outcome.certs,
    hosts: outcome.hosts,
    sources: outcome.sources,
    probed: outcome.probed,
    live: outcome.live,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return excavate(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return excavate(request);
}
