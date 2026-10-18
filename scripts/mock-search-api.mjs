/**
 * A stand-in for Brave and Mojeek, so the search sources can be exercised end to
 * end without spending API quota (or owning a key at all).
 *
 * Run it, then point the app at it:
 *
 *   node scripts/mock-search-api.mjs 4173
 *   BRAVE_SEARCH_BASE_URL=http://127.0.0.1:4173 \
 *   BRAVE_SEARCH_API_KEY=test \
 *   MOJEEK_BASE_URL=http://127.0.0.1:4173 \
 *   MOJEEK_API_KEY=test \
 *   PORT=3000 npm run dev
 *
 * It answers both providers' real shapes, and logs every request so the query
 * parameters and the auth header can be checked by eye. Pass `--fail` to make
 * every search a 429, which is how the "no candidates" path is tested.
 */

import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4173);
const fail = process.argv.includes('--fail');
/** Port the mock pretends to be. */
const base = `http://127.0.0.1:${port}`;

/** Real, live, embeddable pages — so a mocked sweep can still land on one. */
const CANDIDATES = [
  'https://example.com/',
  'https://news.ycombinator.com/',
  'https://httpbin.org/html',
  'https://en.wikipedia.org/wiki/Special:Random',
];

/** Build a Brave-shaped response. */
function brave(query, count) {
  return {
    type: 'search',
    web: {
      type: 'search',
      results: CANDIDATES.slice(0, count).map((url, index) => ({
        title: `${query} #${index}`,
        url,
        description: `a result for ${query}`,
      })),
    },
  };
}

/** Build a Mojeek-shaped response. */
function mojeek(query, count) {
  return {
    response: {
      status: 'OK',
      head: { query, return: count },
      results: CANDIDATES.slice(0, count).map((url, index) => ({
        url,
        title: `${query} #${index}`,
        desc: `a result for ${query}`,
      })),
    },
  };
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', base);
  const query = url.searchParams.get('q') ?? '';
  const key = req.headers['x-subscription-token'] ?? url.searchParams.get('api_key') ?? '(none)';
  const count = Number(url.searchParams.get('count') ?? url.searchParams.get('t') ?? 20);

  process.stdout.write(
    `${req.method} ${url.pathname} q=${JSON.stringify(query)} key=${key} ` +
      `count=${count} offset=${url.searchParams.get('offset') ?? url.searchParams.get('s') ?? '-'}\n`,
  );

  if (fail) {
    res.writeHead(429, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'rate limited' }));
    return;
  }

  // Brave authenticates with a header, Mojeek with a query parameter. That is
  // what actually distinguishes them (their paths are /res/v1/web/search and
  // /search, which no substring test separates cleanly).
  const braveLike = req.headers['x-subscription-token'] !== undefined;
  const body = braveLike ? brave(query, count) : mojeek(query, count);
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`mock search API on ${base}${fail ? ' (failing)' : ''}\n`);
});
