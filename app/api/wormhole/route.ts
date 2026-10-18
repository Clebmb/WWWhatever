/**
 * POST|GET /api/wormhole — dig one coherent tunnel, for the Delve tab.
 *
 * Takes no options: every station is drawn. Runs on the Node runtime, since it
 * reads the live web and the archive and reaction directories.
 */

import { NextResponse } from 'next/server';
import { digWormhole } from '@/lib/wormhole';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function dig(): Promise<NextResponse> {
  const outcome = await digWormhole();

  return NextResponse.json({
    ok: outcome.error === undefined,
    topic: outcome.topic,
    stops: outcome.stops,
    ms: outcome.ms,
    note: outcome.note ?? null,
    error: outcome.error ?? null,
  });
}

export async function GET(): Promise<NextResponse> {
  return dig();
}

export async function POST(): Promise<NextResponse> {
  return dig();
}
