/**
 * POST|GET /api/symbols — one Symbol Search, for the Delve tab.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   mode      'draw' (compose a combination) or 'type' (use the one given)
 *   query     the combination, when mode is 'type'
 *   families  the families of symbols to search for (array on POST, comma on GET)
 *
 * Report-only: it queries the search APIs and reads public pages. It sends
 * nothing anywhere.
 *
 * Runs on the Node runtime: the search keys live in the environment.
 */

import { NextResponse } from 'next/server';
import { searchSymbols } from '@/lib/symbols';
import { SYMBOL_FAMILIES, type SymbolFamily } from '@/lib/hunt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const KNOWN = new Set<string>(SYMBOL_FAMILIES);

function toFamilies(value: unknown): SymbolFamily[] {
  const list = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,\s]+/)
      : [];
  return list
    .map((item) => String(item).trim())
    .filter((item): item is SymbolFamily => KNOWN.has(item));
}

async function hunt(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  let body: Record<string, unknown> = {};

  if (request.method === 'POST') {
    try {
      const parsed = (await request.json()) as unknown;
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      // Unlike the other Delve routes, this one's body carries the whole
      // question — the mode, the combination and the families. Quietly drawing a
      // random combination instead would answer a question nobody asked, so a
      // malformed body is reported as what it is.
      return NextResponse.json(
        {
          ok: false,
          query: '',
          mode: 'draw',
          families: [],
          pages: [],
          scanned: 0,
          engines: [],
          ms: 0,
          note: null,
          error: 'the request body was not valid JSON',
        },
        { status: 400 },
      );
    }
  }

  const rawMode = body.mode ?? searchParams.get('mode');
  const mode: 'draw' | 'type' = rawMode === 'type' ? 'type' : 'draw';
  const query = String(body.query ?? searchParams.get('query') ?? '').trim();
  const families = toFamilies(body.families ?? searchParams.get('families'));

  const outcome = await searchSymbols({ mode, query, families });

  return NextResponse.json({
    ok: outcome.error === undefined,
    query: outcome.query,
    mode: outcome.mode,
    families: outcome.families,
    pages: outcome.pages,
    scanned: outcome.scanned,
    engines: outcome.engines,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return hunt(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return hunt(request);
}
