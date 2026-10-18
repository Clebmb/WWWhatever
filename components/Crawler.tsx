'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  crawler,
  CRAWLER_DEFAULT_PAGES,
  CRAWLER_MAX_PAGES,
  CRAWLER_MIN_PAGES,
  type CrawlerKind,
  type CrawlerLink,
  type CrawlerOutcome,
} from '@/lib/hunt';

/** How each kind of address is named, and the tone it is drawn in. */
const KIND_LABEL: Record<CrawlerKind, string> = {
  page: 'PAGE',
  asset: 'FILE',
  feed: 'FEED',
};

/** Which directory holds a path — `/a/b/c` lives in `/a/b/`. */
function dirOf(pathname: string): string {
  const trimmed = pathname.endsWith('/') ? pathname : `${pathname}/`;
  const cut = trimmed.lastIndexOf('/', trimmed.length - 2);
  return cut <= 0 ? '/' : trimmed.slice(0, cut + 1);
}

function partsOf(url: string): { path: string; file: string } {
  try {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`;
    const file = u.pathname.slice(u.pathname.lastIndexOf('/') + 1) || u.hostname;
    return { path, file: decodeURIComponent(file) };
  } catch {
    return { path: url, file: url };
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

interface CrawlerProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * CRAWLER — the shape of a site, laid bare.
 *
 * The other tools hand back a handful of pages. This one opens a site up and
 * maps everything behind it: every internal link, child page, subfolder, feed
 * and file, grouped by the directory that holds it. It follows links hidden in
 * navigation menus and footers, and folds in the sitemap, so the result is the
 * whole structure rather than the part a single page advertises.
 */
export function Crawler({ onStatus }: CrawlerProps) {
  const [url, setUrl] = useState('');
  const [pages, setPages] = useState(CRAWLER_DEFAULT_PAGES);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<CrawlerOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<CrawlerLink | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(hostOf(opened.url));
    else if (running) onStatus(`crawling: ${url.trim() || '…'}`);
    else if (outcome) onStatus(`${outcome.host} — ${outcome.links.length} addresses`);
    else onStatus('');
  }, [onStatus, opened, running, outcome, url]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await crawler({ url, pages });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [url, pages]);

  // Group the discovered addresses by the directory that holds them.
  const groups = useMemo(() => {
    if (!outcome) return [] as { dir: string; items: CrawlerLink[] }[];
    const byDir = new Map<string, CrawlerLink[]>();
    for (const link of outcome.links) {
      let dir = '/';
      try {
        dir = dirOf(new URL(link.url).pathname);
      } catch {
        /* keep the root */
      }
      const bucket = byDir.get(dir) ?? [];
      bucket.push(link);
      byDir.set(dir, bucket);
    }
    return [...byDir.entries()]
      .map(([dir, items]) => ({ dir, items }))
      .sort((a, b) => a.dir.localeCompare(b.dir));
  }, [outcome]);

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">CRAWLER</p>
        <p className="hint hint--tight">
          Give it one address and it maps everything behind it — every internal
          link, child page, subfolder, feed and file, grouped by the directory
          that holds them.
        </p>

        <div className="divider" />

        <label className="delve__field">
          <span className="delve__field-name">ADDRESS</span>
          <input
            type="text"
            className="field__input"
            value={url}
            disabled={running}
            placeholder="example.com"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.repeat) {
                event.preventDefault();
                void run();
              }
            }}
          />
        </label>

        <label className="delve__field">
          <span className="delve__field-top">
            <span className="delve__field-name">PAGES</span>
            <span className="delve__field-value">{pages} read</span>
          </span>
          <input
            type="range"
            min={CRAWLER_MIN_PAGES}
            max={CRAWLER_MAX_PAGES}
            step={10}
            value={pages}
            disabled={running}
            aria-label="Pages to read"
            onChange={(event) => setPages(Number(event.target.value))}
          />
          <span className="hint hint--tight">
            How many pages it may open while mapping. More pages, deeper picture.
          </span>
        </label>

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'CRAWLING…' : 'CRAWL'}
        </button>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ STRUCTURE
              </button>
              <span className="delve__view-url" title={opened.url}>
                {opened.url}
              </span>
              <span className="delve__view-rank">{KIND_LABEL[opened.kind]}</span>
              <button type="button" className="btn btn--sm" onClick={() => setFrameKey((n) => n + 1)}>
                RELOAD
              </button>
              <a className="btn btn--sm" href={opened.url} target="_blank" rel="noopener noreferrer">
                OPEN ↗
              </a>
            </div>
            <div className="delve__view-stage">
              <iframe
                key={frameKey}
                className="delve__frame"
                src={opened.url}
                title={hostOf(opened.url)}
                loading="eager"
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              />
            </div>
          </div>
        ) : outcome ? (
          <div className="delve__results">
            <div className="delve__results-head">
              <span className="delve__results-query">{outcome.host || outcome.seed}</span>
              <span className="delve__results-meta">
                {outcome.links.length} addresses · {outcome.crawled} read ·{' '}
                {outcome.directories} dirs · {outcome.maxDepth} deep · {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            {outcome.external.length > 0 && (
              <div className="delve__engines-report">
                <span>OUTBOUND</span>
                {outcome.external.slice(0, 12).map((entry) => (
                  <span key={entry.host}>
                    {entry.host} <span className="delve__engine-report-n">{entry.count}</span>
                  </span>
                ))}
              </div>
            )}

            {outcome.note ? (
              <p className="delve__empty">{outcome.note}</p>
            ) : (
              <div className="delve__list">
                {groups.map((group) => (
                  <div key={group.dir}>
                    <div className="crawler__dir">
                      <span className="crawler__dir-path">{group.dir}</span>
                      <span className="crawler__dir-n">{group.items.length}</span>
                    </div>
                    {group.items.map((link) => {
                      const { path, file } = partsOf(link.url);
                      return (
                        <button
                          key={link.url}
                          type="button"
                          className="delve__result"
                          onClick={() => setOpened(link)}
                        >
                          <span className="delve__result-main">
                            <span className="delve__result-title">{link.title ?? file}</span>
                            <span className="delve__result-url">{path}</span>
                          </span>
                          <span className="crawler__badges">
                            {link.declared && <span className="crawler__kind crawler__kind--declared">SITEMAP</span>}
                            {link.crawled && <span className="crawler__kind crawler__kind--read">READ</span>}
                            <span className={`crawler__kind crawler__kind--${link.kind}`}>
                              {KIND_LABEL[link.kind]}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">CRAWLER</h2>
            <p className="hint">
              One address in, a whole site out. This follows every internal link
              it can reach — the child pages and subfolders, the navigation menus
              and footer links, the slugs and permalinks and deep paths — and
              reads the site&apos;s own sitemap as well, so addresses nothing
              links to still appear.
            </p>
            <p className="hint">
              What comes back is the site&apos;s <em>structure</em>: every internal
              URL, grouped by the directory that holds it, with the outbound hosts
              it points at. Click any address to stand on it.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
