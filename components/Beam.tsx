'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { beam, type BeamHost, type BeamOutcome } from '@/lib/hunt';

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** A short, human date from an ISO timestamp. */
function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  const year = iso.slice(0, 4);
  const month = iso.slice(5, 7);
  return `${year}-${month}`;
}

interface BeamProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * BEAM — Certificate Transparency archaeology.
 *
 * Every certificate a site ever issued is in a public, permanent log, and it is
 * there in cleartext: to secure `jenkins.internal.example.com` you must first
 * publish that name for the whole world to read. This walks those logs for a
 * domain and lays out what it finds — the admin prefixes, the staging boxes, the
 * CI servers, the databases, the names that were never meant to be found and
 * often no longer answer.
 */
export function Beam({ onStatus }: BeamProps) {
  const [domain, setDomain] = useState('');
  const [probe, setProbe] = useState(true);
  const [onlyOdd, setOnlyOdd] = useState(false);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<BeamOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<BeamHost | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(opened.host);
    else if (running) onStatus(`excavating: ${domain.trim() || '…'}`);
    else if (outcome) onStatus(`${outcome.domain} — ${outcome.hosts.length} names`);
    else onStatus('');
  }, [onStatus, opened, running, outcome, domain]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await beam({ domain, probe });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [domain, probe]);

  const shown = outcome ? (onlyOdd ? outcome.hosts.filter((host) => host.tags.length > 0) : outcome.hosts) : [];

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">BEAM</p>
        <p className="hint hint--tight">
          Certificate logs are public and permanent, and they hold names in
          cleartext. Give it a domain and it dredges up the subdomains nobody
          meant to publish — staging boxes, admin panels, CI servers.
        </p>

        <div className="divider" />

        <label className="delve__field">
          <span className="delve__field-name">DOMAIN</span>
          <input
            type="text"
            className="field__input"
            value={domain}
            disabled={running}
            placeholder="example.com"
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setDomain(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.repeat) {
                event.preventDefault();
                void run();
              }
            }}
          />
        </label>

        <label className="delve__engine">
          <input
            type="checkbox"
            checked={probe}
            disabled={running}
            onChange={(event) => setProbe(event.target.checked)}
          />
          <span className="delve__engine-name">PROBE LIVENESS</span>
        </label>
        <span className="hint hint--tight">Ask each odd name whether it still answers. Off, the dig is read-only.</span>

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'EXCAVATING…' : 'EXCAVATE'}
        </button>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ NAMES
              </button>
              <span className="delve__view-url" title={opened.host}>
                {opened.host}
              </span>
              <span className="delve__view-rank">
                {opened.status !== null ? `${opened.scheme?.toUpperCase()} ${opened.status}` : 'UNPROBED'}
              </span>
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
              <span className="delve__results-query">{outcome.domain}</span>
              <span className="delve__results-meta">
                {outcome.hosts.length} names · {outcome.certs} certs ·{' '}
                {outcome.sources.length > 0 ? outcome.sources.join(' + ') : 'no log'} ·{' '}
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
                    className={`delve__mode${onlyOdd ? ' delve__mode--on' : ''}`}
                    aria-pressed={onlyOdd}
                    onClick={() => setOnlyOdd((value) => !value)}
                  >
                    ONLY THE ODD ONES
                  </button>
                  <span className="beam__count">
                    {outcome.probed > 0 ? `${outcome.live}/${outcome.probed} still answer` : 'liveness not probed'}
                  </span>
                </div>

                <div className="delve__list">
                  {shown.length === 0 && <p className="delve__empty">No names carry a tell-tale prefix here.</p>}
                  {shown.map((host) => (
                    <button
                      key={host.host}
                      type="button"
                      className="delve__result"
                      onClick={() => setOpened(host)}
                    >
                      <span className="delve__result-main">
                        <span className="delve__result-title">
                          {host.host.replace(new RegExp(`\\.${outcome.domain.replace(/\./g, '\\.')}$`), '')}
                          <span className="beam__suffix">.{outcome.domain}</span>
                        </span>
                        <span className="delve__result-url">
                          {shortDate(host.firstSeen) ? `first seen ${shortDate(host.firstSeen)} · ` : ''}
                          {host.certs} {host.certs === 1 ? 'cert' : 'certs'}
                          {host.wildcard ? ' · wildcard' : ''}
                        </span>
                      </span>
                      <span className="beam__badges">
                        {host.tags.slice(0, 4).map((tag) => (
                          <span key={tag} className="beam__tag">
                            {tag}
                          </span>
                        ))}
                        <span
                          className={`beam__status${
                            host.status !== null && host.status < 400 ? ' beam__status--live' : ''
                          }`}
                        >
                          {host.status !== null ? (host.status < 400 ? 'LIVE' : host.status) : ''}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="delve__intro">
            <h2 className="delve__intro-title">BEAM</h2>
            <p className="hint">
              Certificate Transparency is a public, append-only record of every TLS
              certificate ever issued — and a certificate for{' '}
              <em>jenkins.internal.example.com</em> puts that name in the log, in
              cleartext, forever. That is the dig: this reads the logs and surfaces
              the hostnames that were never meant to be found — admin panels,
              staging servers, CI boxes, databases, an <code>admin-</code> prefix
              someone forgot.
            </p>
            <p className="hint">
              It reads crt.sh and Cert Spotter, merges what they know, and ranks the
              names by how much they give themselves away. Turn on{' '}
              <strong>PROBE LIVENESS</strong> and it also knocks on each odd name to
              see which are still breathing. Click any name to stand on it.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
