/**
 * POST|GET /api/needle — one pass of the Needle, for the Delve tab.
 *
 * The tool searches for queries that almost nothing answers: it draws exact
 * phrases, asks a search engine how many pages match, and keeps only those that
 * come back with a handful — the result sets with no crowd to hide in.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   count   how many rare queries to keep (1–8, default 5)
 *   probes  how many phrases to try (1–48, default 30)
 *
 * Runs on the Node runtime so it can read the search key from the environment.
 */

import { NextResponse } from 'next/server';
import { findNeedles } from '@/lib/needle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function find(request: Request): Promise<NextResponse> {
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

  const rawCount = body.count ?? searchParams.get('count');
  const count = typeof rawCount === 'number' ? rawCount : Number.parseInt(String(rawCount ?? ''), 10);
  const rawProbes = body.probes ?? searchParams.get('probes');
  const probes =
    typeof rawProbes === 'number' ? rawProbes : Number.parseInt(String(rawProbes ?? ''), 10);

  const outcome = await findNeedles({
    count: Number.isFinite(count) ? count : undefined,
    probes: Number.isFinite(probes) ? probes : undefined,
  });

  return NextResponse.json({
    ok: outcome.error === undefined,
    needles: outcome.needles,
    probes: outcome.probes,
    matched: outcome.matched,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return find(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return find(request);
}
