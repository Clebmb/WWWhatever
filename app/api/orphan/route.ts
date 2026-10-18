/**
 * POST|GET /api/orphan — one orphan hunt, for the Delve tab's Orphan Hunter.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   mode     'random' (the server draws a seed) | 'seed' (default)
 *   seed     the site to hunt within, when mode is 'seed'
 *   pages    how many pages of the site's link graph to walk (6–60, default 24)
 *   engines  which engines to ask whether they index an orphan (default: all)
 *
 * Runs on the Node runtime: it crawls the live web and reads search keys.
 */

import { NextResponse } from 'next/server';
import { MARIANA_ENGINES, type MarianaEngine } from '@/lib/hunt';
import { DEFAULT_PAGES, huntOrphans } from '@/lib/orphan';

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

async function hunt(request: Request): Promise<NextResponse> {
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

  const mode = (body.mode ?? searchParams.get('mode')) === 'random' ? 'random' : 'seed';
  const seed = String(body.seed ?? searchParams.get('seed') ?? '').trim();
  const pagesRaw = Number(body.pages ?? searchParams.get('pages') ?? DEFAULT_PAGES);
  const pages = Number.isFinite(pagesRaw) ? pagesRaw : DEFAULT_PAGES;
  const engines = readEngines(body.engines ?? searchParams.get('engines'));

  const outcome = await huntOrphans({ mode, seed, pages, engines });

  return NextResponse.json({
    ok: outcome.error === undefined,
    seed: outcome.seed,
    mode: outcome.mode,
    pagesCrawled: outcome.pagesCrawled,
    declared: outcome.declared,
    total: outcome.total,
    orphans: outcome.orphans,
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
