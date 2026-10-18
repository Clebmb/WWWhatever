/**
 * POST|GET /api/forumhole — one walk down the Forum Hole, for the Delve tab.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   hops  how many tiny communities to visit (1–8, default 5)
 *
 * Report-only: it reads public forum threads and carries a word between them. It
 * never posts, joins, or logs in. No API key is used anywhere.
 *
 * Runs on the Node runtime: it reads the live forums with the server's fetch.
 */

import { NextResponse } from 'next/server';
import { walkForumHole } from '@/lib/forumhole';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function walk(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  let body: Record<string, unknown> = {};

  if (request.method === 'POST') {
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      /* an empty body is fine: the walk has a default depth */
    }
  }

  const rawHops = body.hops ?? searchParams.get('hops');
  const hops = typeof rawHops === 'number' ? rawHops : Number.parseInt(String(rawHops ?? ''), 10);

  const outcome = await walkForumHole({ hops: Number.isFinite(hops) ? hops : undefined });

  return NextResponse.json({
    ok: outcome.error === undefined,
    stops: outcome.stops,
    hops: outcome.hops,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return walk(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return walk(request);
}
