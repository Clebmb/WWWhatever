'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { siteKey, SOURCE_LABEL, type Landed, type Source } from '@/lib/hunt';

/** The two ways the list can be read: as a timeline, or grouped by source. */
type SortMode = 'recent' | 'source';

interface CollectionProps {
  /** Every site gathered this session, oldest first. */
  sites: Landed[];
  /** Identity of the site currently on the canvas, so it can be marked. */
  currentKey: string | null;
  /** Bring a collected site back to the canvas. */
  onPick: (site: Landed) => void;
}

/**
 * The collection: a small button that opens everything gathered so far.
 *
 * wwwhatever is a machine for stumbling, and a session of it leaves a pile of
 * sites behind — some of which are worth keeping hold of. This is how you get
 * back to one without hoping the random space returns it. The list can be read
 * as a timeline (RECENT) or grouped by the picker that found each site (BY
 * SOURCE), and narrowed to a single source with the chips; picking an entry
 * puts it straight back on the canvas.
 */
export function Collection({ sites, currentKey, onPick }: CollectionProps) {
  const [open, setOpen] = useState(false);
  const [sort, setSort] = useState<SortMode>('recent');
  const [filter, setFilter] = useState<'all' | Source>('all');
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Close on a click anywhere else, and on Escape — a menu that opens in the
  // chrome has to be as easy to dismiss as it is to open.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // A filter that names a source no longer present (all its entries gone) would
  // leave a permanently empty list, so fall back to ALL when that happens.
  useEffect(() => {
    if (filter !== 'all' && !sites.some((site) => site.source === filter)) setFilter('all');
  }, [sites, filter]);

  // Newest first: both modes read in that order.
  const newestFirst = useMemo(() => [...sites].reverse(), [sites]);

  const counts = useMemo(() => {
    const map = new Map<Source, number>();
    for (const site of sites) map.set(site.source, (map.get(site.source) ?? 0) + 1);
    return map;
  }, [sites]);

  // The sources present, busiest first — this is both the chip order and the
  // group order under BY SOURCE.
  const sources = useMemo(
    () =>
      [...counts.keys()].sort(
        (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || SOURCE_LABEL[a].localeCompare(SOURCE_LABEL[b]),
      ),
    [counts],
  );

  const visible = useMemo(
    () => (filter === 'all' ? newestFirst : newestFirst.filter((site) => site.source === filter)),
    [newestFirst, filter],
  );

  // Grouped by source, in the same busiest-first order as the chips (not the
  // order sources happen to appear in the timeline), with each group's own
  // entries still newest first.
  const groups = useMemo(() => {
    if (sort !== 'source') return null;
    const bySource = new Map<Source, Landed[]>();
    for (const site of visible) {
      const list = bySource.get(site.source);
      if (list) list.push(site);
      else bySource.set(site.source, [site]);
    }
    return sources
      .map((source) => [source, bySource.get(source)] as const)
      .filter((entry): entry is readonly [Source, Landed[]] => entry[1] !== undefined);
  }, [sort, visible, sources]);

  const pick = (site: Landed) => {
    setOpen(false);
    onPick(site);
  };

  return (
    <div className="collection" ref={rootRef}>
      <button
        type="button"
        className={`btn btn--sm collection__trigger${open ? ' collection__trigger--on' : ''}`}
        aria-expanded={open}
        aria-haspopup="menu"
        title={`Every site collected this session (${sites.length})`}
        onClick={() => setOpen((value) => !value)}
      >
        ▾ <span className="collection__trigger-word">COLLECTED</span>
        <span className="collection__badge">{sites.length}</span>
      </button>

      {open && (
        <div className="collection__menu">
          <div className="collection__head">
            <span className="collection__title">COLLECTED SITES</span>
            <span className="collection__total">
              {visible.length}
              {filter !== 'all' && <span className="collection__total-of"> / {sites.length}</span>}
            </span>
          </div>

          <div className="collection__sort" role="group" aria-label="Sort collected sites">
            <button
              type="button"
              className={`collection__mode${sort === 'recent' ? ' collection__mode--on' : ''}`}
              aria-pressed={sort === 'recent'}
              title="Newest first"
              onClick={() => setSort('recent')}
            >
              RECENT
            </button>
            <button
              type="button"
              className={`collection__mode${sort === 'source' ? ' collection__mode--on' : ''}`}
              aria-pressed={sort === 'source'}
              title="Grouped by the picker that found each site"
              onClick={() => setSort('source')}
            >
              BY SOURCE
            </button>
          </div>

          <div className="collection__filters" role="group" aria-label="Filter by source">
            <button
              type="button"
              className={`collection__chip${filter === 'all' ? ' collection__chip--on' : ''}`}
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              ALL <span className="collection__chip-n">{sites.length}</span>
            </button>
            {sources.map((source) => (
              <button
                key={source}
                type="button"
                className={`collection__chip${filter === source ? ' collection__chip--on' : ''}`}
                aria-pressed={filter === source}
                onClick={() => setFilter(source)}
              >
                {SOURCE_LABEL[source]} <span className="collection__chip-n">{counts.get(source)}</span>
              </button>
            ))}
          </div>

          <div className="collection__list" role="menu" aria-label="Collected sites">
            {visible.length === 0 && (
              <p className="collection__empty">nothing here yet — press WHATEVER and it will pile up.</p>
            )}

            {sort === 'recent'
              ? visible.map((site) => (
                  <CollectionItem
                    key={siteKey(site)}
                    site={site}
                    here={siteKey(site) === currentKey}
                    showSource
                    onPick={pick}
                  />
                ))
              : groups?.map(([source, list]) => (
                  <div className="collection__group" key={source}>
                    <p className="collection__group-head">
                      {SOURCE_LABEL[source]} <span className="collection__chip-n">{list.length}</span>
                    </p>
                    {list.map((site) => (
                      <CollectionItem
                        key={siteKey(site)}
                        site={site}
                        here={siteKey(site) === currentKey}
                        onPick={pick}
                      />
                    ))}
                  </div>
                ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface CollectionItemProps {
  site: Landed;
  /** True when this site is the one on the canvas. */
  here: boolean;
  /** Show the source as a tag — redundant when the list is grouped by source. */
  showSource?: boolean;
  onPick: (site: Landed) => void;
}

function CollectionItem({ site, here, showSource, onPick }: CollectionItemProps) {
  const title = site.title ?? site.domain;
  return (
    <button
      type="button"
      role="menuitem"
      className={`collection__item${here ? ' collection__item--here' : ''}`}
      title={`${title} — ${site.url}`}
      onClick={() => onPick(site)}
    >
      <span className="collection__item-main">
        <span className="collection__item-title">{title}</span>
        <span className="collection__item-domain">{site.domain}</span>
      </span>
      {showSource && <span className="collection__item-source">{SOURCE_LABEL[site.source]}</span>}
      {here && (
        <span className="collection__item-here" aria-label="On the canvas">
          ▸
        </span>
      )}
    </button>
  );
}
