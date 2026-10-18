/**
 * POST|GET /api/mariana — one deep dive, for the Delve tab's Mariana tool.
 *
 * Unlike `/api/stumble`, this does not hand back a single site; it returns the
 * whole deep result set from every engine it could reach, for the tool's own UI
 * to render as results. Options come as JSON on POST or query params on GET:
 *
 *   mode     'random' (the server picks a query) | 'search' (default)
 *   query    the words to walk down, when mode is 'search'
 *   depth    how deep to walk, in results (100–500, default 300)
 *   engines  which engines to ask (default: all of them)
 *
 * Runs on the Node runtime so it can read the search keys from the environment.
 */

import { NextResponse } from 'next/server';
import { MARIANA_ENGINES, MARIANA_DEFAULT_DEPTH, type MarianaEngine } from '@/lib/hunt';
import { searchMariana } from '@/lib/mariana';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function readEngines(value: unknown): MarianaEngine[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const picked = value.filter(
    (engine): engine is MarianaEngine => MARIANA_ENGINES.includes(engine as MarianaEngine),
  );
  return picked.length > 0 ? picked : undefined;
}

async function dive(request: Request): Promise<NextResponse> {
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

  const mode = (body.mode ?? searchParams.get('mode')) === 'random' ? 'random' : 'search';
  const query = String(body.query ?? searchParams.get('query') ?? '').trim();
  const depthRaw = Number(body.depth ?? searchParams.get('depth') ?? MARIANA_DEFAULT_DEPTH);
  const depth = Number.isFinite(depthRaw) ? depthRaw : MARIANA_DEFAULT_DEPTH;
  const engines = readEngines(body.engines ?? searchParams.get('engines'));

  const outcome = await searchMariana({ mode, query, depth, engines });

  return NextResponse.json({
    ok: outcome.error === undefined,
    query: outcome.query,
    mode: outcome.mode,
    depth: outcome.depth,
    results: outcome.results,
    engines: outcome.engines,
    ms: outcome.ms,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return dive(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return dive(request);
}
