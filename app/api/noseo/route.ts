/**
 * POST|GET /api/noseo — one No SEO audit, for the Delve tab.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   url  an address to audit (required)
 *
 * Report-only: it reads the seed and its internal links and scores how weakly
 * each page is built for search engines. It sends nothing anywhere.
 *
 * Runs on the Node runtime: it crawls the live web with the server's fetch.
 */

import { NextResponse } from 'next/server';
import { auditSeoWeakness } from '@/lib/noseo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function audit(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  let body: Record<string, unknown> = {};

  if (request.method === 'POST') {
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      /* an empty body is fine: the missing url is reported as such */
    }
  }

  const url = String(body.url ?? searchParams.get('url') ?? '').trim();

  const outcome = await auditSeoWeakness({ url });

  return NextResponse.json({
    ok: outcome.error === undefined,
    seed: outcome.seed,
    pages: outcome.pages,
    scanned: outcome.scanned,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return audit(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return audit(request);
}
