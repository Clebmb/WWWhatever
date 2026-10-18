'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { favicon, type FaviconCluster, type FaviconHost, type FaviconOutcome } from '@/lib/hunt';

/** A short byte size. */
function shortBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/** The host part of an icon URL, for the row's second line. */
function shortType(contentType: string | null): string {
  if (!contentType) return 'icon';
  return contentType.split(';')[0].replace('image/', '');
}

interface FaviconProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * FAVICON CENSUS — cluster the web by favicon hash.
 *
 * A favicon is a file every server hands out, most operators never change, and
 * identical bytes mean identical software. Hash the icon (the signed MurmurHash3
 * of its base64, the number Shodan already uses) and two machines presenting the
 * same face are the same machine underneath — the same router panel, the same
 * forgotten CMS, the same unpatched appliance nobody remembers installing.
 *
 * This fetches the target's icon for its fingerprint, then gathers the names the
 * domain has used and clusters them by hash: a cluster is a set of hosts running
 * the same thing. With a Shodan key it also asks the world who else serves the
 * same face. Report-only — it reads public files and never touches a device.
 */
export function Favicon({ onStatus }: FaviconProps) {
  const [target, setTarget] = useState('');
  const [onlyClusters, setOnlyClusters] = useState(false);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<FaviconOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<FaviconHost | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(opened.host);
    else if (running) onStatus(`census: ${target.trim() || '…'}`);
    else if (outcome) onStatus(`${outcome.target} — ${outcome.clusters.length} clusters`);
    else onStatus('');
  }, [onStatus, opened, running, outcome, target]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await favicon({ target });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [target]);

  const shown: FaviconCluster[] = outcome
    ? onlyClusters
      ? outcome.clusters.filter((cluster) => cluster.hosts.length > 1 || cluster.world.length > 0)
      : outcome.clusters
    : [];

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">FAVICON CENSUS</p>
        <p className="hint hint--tight">
          Every server hands out a favicon, most never change it, and the same
          bytes mean the same software. This fingerprints a target&apos;s icon and
          clusters every host that serves the same one.
        </p>

        <div className="divider" />

        <label className="delve__field">
          <span className="delve__field-name">TARGET</span>
          <input
            type="text"
            className="field__input"
            value={target}
            disabled={running}
            placeholder="example.com"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setTarget(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.repeat) {
                event.preventDefault();
                void run();
              }
            }}
          />
        </label>

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'CENSUS…' : 'TAKE CENSUS'}
        </button>

        <p className="hint hint--tight">
          Report-only. It reads public favicons and a public index — never a
          credential, never a device.
        </p>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ CENSUS
              </button>
              <span className="delve__view-url" title={opened.host}>
                {opened.host}
              </span>
              <span className="delve__view-rank">{opened.hash}</span>
              <button type="button" className="btn btn--sm" onClick={() => setFrameKey((n) => n + 1)}>
                RELOAD
              </button>
              <a
                className="btn btn--sm"
                href={`https://${opened.host}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                OPEN ↗
              </a>
            </div>
            <div className="delve__view-stage">
              <iframe
                key={frameKey}
                className="delve__frame"
                src={`https://${opened.host}`}
                title={opened.host}
                loading="eager"
                referrerPolicy="no-referrer"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              />
            </div>
          </div>
        ) : outcome ? (
          <div className="delve__results">
            <div className="delve__results-head">
              <span className="delve__results-query">{outcome.target}</span>
              <span className="delve__results-meta">
                {outcome.clusters.length} clusters · {outcome.found}/{outcome.probed} icons ·{' '}
                {outcome.sources.length > 0 ? outcome.sources.join(' + ') : 'no names'} ·{' '}
                {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            {outcome.note ? (
              <p className="delve__empty">{outcome.note}</p>
            ) : (
              <>
                <div className="beam__bar">
                  <button
                    type="button"
                    className={`delve__mode${onlyClusters ? ' delve__mode--on' : ''}`}
                    aria-pressed={onlyClusters}
                    onClick={() => setOnlyClusters((value) => !value)}
                  >
                    CLUSTERS ONLY
                  </button>
                  <span className="beam__count">
                    {outcome.shodan
                      ? 'worldwide census on'
                      : 'no SHODAN_API_KEY — worldwide census off'}
                  </span>
                </div>

                <div className="delve__list">
                  {shown.length === 0 && (
                    <p className="delve__empty">
                      Nothing shares a favicon here — every host wears its own face.
                    </p>
                  )}
                  {shown.map((cluster) => (
                    <div key={cluster.hash} className="favicon__cluster">
                      <div className="favicon__cluster-head">
                        {cluster.preview ? (
                          <img className="favicon__preview" src={cluster.preview} alt="" />
                        ) : (
                          <span className="favicon__preview favicon__preview--blank" />
                        )}
                        <span className="favicon__hash">{cluster.hash}</span>
                        <span className="favicon__count">
                          {cluster.hosts.length} {cluster.hosts.length === 1 ? 'host' : 'hosts'}
                          {cluster.world.length > 0 ? ` · ${cluster.world.length} worldwide` : ''}
                        </span>
                        {cluster.seed && <span className="favicon__seed-tag">SEED</span>}
                      </div>

                      {cluster.hosts.map((host) => (
                        <button
                          key={host.host}
                          type="button"
                          className="delve__result"
                          onClick={() => setOpened(host)}
                        >
                          <span className="delve__result-main">
                            <span className="delve__result-title">{host.host}</span>
                            <span className="delve__result-url">
                              {shortType(host.contentType)} · {shortBytes(host.bytes)}
                            </span>
                          </span>
                          <span className="beam__badges">
                            <span className="favicon__hash favicon__hash--sm">{host.hash}</span>
                          </span>
                        </button>
                      ))}

                      {cluster.world.length > 0 && (
                        <div className="favicon__world">
                          <span className="favicon__world-title">worldwide, per Shodan</span>
                          {cluster.world.slice(0, 12).map((match) => (
                            <span key={`${match.ip}:${match.port}`} className="favicon__world-row">
                              <span className="favicon__world-ip">
                                {match.ip}:{match.port}
                              </span>
                              <span className="favicon__world-note">
                                {match.product ?? match.os ?? match.hostnames[0] ?? ''}
                                {match.org ? ` · ${match.org}` : ''}
                              </span>
                            </span>
                          ))}
                          {cluster.world.length > 12 && (
                            <span className="favicon__world-more">
                              +{cluster.world.length - 12} more
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">FAVICON CENSUS</h2>
            <p className="hint">
              Every web server serves a favicon, and almost nobody changes it. Hash
              that little file and you have a fingerprint of the software behind the
              door: two hosts serving identical bytes are the same thing inside —
              the same router panel, the same forgotten CMS, the same unpatched
              appliance. It is an old trick, and it is Shodan&apos;s.
            </p>
            <p className="hint">
              This fetches the target&apos;s icon for its fingerprint — the signed
              MurmurHash3 of the base64 favicon, the exact number you would paste
              into a search — then gathers the names the domain has used and
              clusters them by hash. A cluster is a set of hosts running the same
              software. With <code>SHODAN_API_KEY</code> set it also asks the world
              who else wears the same face. Click any host to stand on it.
            </p>
            <p className="hint">
              <strong>Report-only.</strong> It reads public files and a public
              index. It never logs in and never touches a device.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
