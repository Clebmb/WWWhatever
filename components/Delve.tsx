'use client';

import { useState } from 'react';
import { Beam } from './Beam';
import { Crawler } from './Crawler';
import { Dangling } from './Dangling';
import { Favicon } from './Favicon';
import { ForumHole } from './ForumHole';
import { Mariana } from './Mariana';
import { Needle } from './Needle';
import { Noseo } from './Noseo';
import { OrphanHunter } from './OrphanHunter';
import { SixDegrees } from './SixDegrees';
import { Symbols } from './Symbols';
import { Wormhole } from './Wormhole';

/** The tools DELVE holds, in the order the spine lists them. */
type ToolId =
  | 'crawler'
  | 'beam'
  | 'dangling'
  | 'favicon'
  | 'mariana'
  | 'needle'
  | 'symbols'
  | 'noseo'
  | 'orphan'
  | 'six'
  | 'forum'
  | 'wormhole';

const TOOLS: readonly { id: ToolId; label: string; title: string }[] = [
  { id: 'crawler', label: 'CRAWLER', title: 'Every page, folder and link behind one address' },
  { id: 'beam', label: 'BEAM', title: 'Hostnames in the certificate logs that were never meant to be found' },
  { id: 'dangling', label: 'DANGLING', title: 'Dangling CNAMEs and subdomain-takeover candidates, report-only' },
  { id: 'favicon', label: 'FAVICON', title: 'Cluster the web by favicon hash — the same forgotten panel everywhere' },
  { id: 'mariana', label: 'MARIANA', title: 'Deep pagination into the far end of the index' },
  { id: 'needle', label: 'NEEDLE', title: 'Queries with only a handful of results — the pages almost nothing answers' },
  { id: 'symbols', label: 'SYMBOLS', title: 'Search combinations of unusual Unicode, ASCII art, emoticons and occult glyphs' },
  { id: 'noseo', label: 'NO SEO', title: 'Rank pages higher the less they are built for a search engine' },
  { id: 'orphan', label: 'ORPHAN HUNTER', title: 'Pages nothing links to and no engine has indexed' },
  { id: 'six', label: 'SIX DEGREES', title: 'The shortest link-path between two arbitrary sites' },
  { id: 'forum', label: 'FORUM HOLE', title: 'Down through tiny active forums, bridged by an unusual word' },
  { id: 'wormhole', label: 'WORMHOLE', title: 'Random but coherent tunnels through the web' },
];

interface DelveProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * DELVE — a section of the reliquary for rabbit holes, holding whole tools
 * rather than source pickers.
 *
 * Each tool is its own instrument with its own controls, its own button and its
 * own canvas; the spine down the left is the only thing they share, and it is
 * what makes room for the next one. The active tool decides what the rest of
 * the workspace looks like.
 */
export function Delve({ onStatus }: DelveProps) {
  const [tool, setTool] = useState<ToolId>('crawler');

  return (
    <>
      <aside className="panel delve__spine">
        <span className="delve__spine-title">DELVE</span>
        {TOOLS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`delve__spine-btn${tool === entry.id ? ' delve__spine-btn--on' : ''}`}
            aria-pressed={tool === entry.id}
            title={entry.title}
            onClick={() => setTool(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </aside>

      {tool === 'crawler' ? (
        <Crawler onStatus={onStatus} />
      ) : tool === 'beam' ? (
        <Beam onStatus={onStatus} />
      ) : tool === 'dangling' ? (
        <Dangling onStatus={onStatus} />
      ) : tool === 'favicon' ? (
        <Favicon onStatus={onStatus} />
      ) : tool === 'mariana' ? (
        <Mariana onStatus={onStatus} />
      ) : tool === 'needle' ? (
        <Needle onStatus={onStatus} />
      ) : tool === 'symbols' ? (
        <Symbols onStatus={onStatus} />
      ) : tool === 'noseo' ? (
        <Noseo onStatus={onStatus} />
      ) : tool === 'orphan' ? (
        <OrphanHunter onStatus={onStatus} />
      ) : tool === 'six' ? (
        <SixDegrees onStatus={onStatus} />
      ) : tool === 'forum' ? (
        <ForumHole onStatus={onStatus} />
      ) : (
        <Wormhole onStatus={onStatus} />
      )}
    </>
  );
}
