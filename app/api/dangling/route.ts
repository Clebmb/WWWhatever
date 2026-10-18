/**
 * POST|GET /api/dangling — one dangling-CNAME sweep, for the Delve tab.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   domain  the domain to sweep (required)
 *
 * Report-only: it reads public DNS and the passive-DNS and certificate indexes
 * and returns candidates. It never registers or claims a name.
 *
 * Runs on the Node runtime: it uses `node:dns`.
 */

import { NextResponse } from 'next/server';
import { digDangling } from '@/lib/dangling';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function sweep(request: Request): Promise<NextResponse> {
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

  const outcome = await digDangling({ domain });

  return NextResponse.json({
    ok: outcome.error === undefined,
    domain: outcome.domain,
    checked: outcome.checked,
    candidates: outcome.candidates,
    hosts: outcome.hosts,
    sources: outcome.sources,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return sweep(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return sweep(request);
}
