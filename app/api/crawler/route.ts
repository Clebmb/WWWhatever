/**
 * POST|GET /api/crawler — one site-structure crawl, for the Delve tab.
 *
 * Options come as JSON on POST or query params on GET:
 *
 *   url    the page to map (required)
 *   pages  how many pages to read while mapping (20–300, default 80)
 *
 * Runs on the Node runtime: it crawls the live web.
 */

import { NextResponse } from 'next/server';
import { crawlSite, DEFAULT_PAGES } from '@/lib/crawler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function map(request: Request): Promise<NextResponse> {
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

  const url = String(body.url ?? searchParams.get('url') ?? '').trim();
  const pagesRaw = Number(body.pages ?? searchParams.get('pages') ?? DEFAULT_PAGES);
  const pages = Number.isFinite(pagesRaw) ? pagesRaw : DEFAULT_PAGES;

  const outcome = await crawlSite({ url, pages });

  return NextResponse.json({
    ok: outcome.error === undefined,
    seed: outcome.seed,
    host: outcome.host,
    links: outcome.links,
    crawled: outcome.crawled,
    directories: outcome.directories,
    maxDepth: outcome.maxDepth,
    external: outcome.external,
    anchors: outcome.anchors,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(request: Request): Promise<NextResponse> {
  return map(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return map(request);
}
