'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { dangling, type DanglingHost, type DanglingOutcome, type DanglingVerdict } from '@/lib/hunt';

/** How each verdict is named and drawn. */
const VERDICT_LABEL: Record<DanglingVerdict, string> = {
  dangling: 'CANDIDATE',
  service: 'SERVICE',
  external: 'CNAME',
  direct: 'DIRECT',
  dead: 'DEAD',
  error: 'ERROR',
};

interface DanglingProps {
  /** Report a one-line status up to the shell, for the top bar's URL slot. */
  onStatus?: (text: string) => void;
}

/**
 * DANGLING — historical DNS and dangling-CNAME detection, report-only.
 *
 * A subdomain takeover is a name that still points at a service nobody is using
 * any more. This finds those names and stops there: it reads public DNS, passive
 * DNS and the certificate logs, and it reports what it sees. It never registers
 * or claims a name — the finding is a lead for a human to verify, and calling it
 * anything else would be the other half of the crime.
 */
export function Dangling({ onStatus }: DanglingProps) {
  const [domain, setDomain] = useState('');
  const [onlyCandidates, setOnlyCandidates] = useState(false);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<DanglingOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<DanglingHost | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!onStatus) return;
    if (opened) onStatus(opened.host);
    else if (running) onStatus(`sweeping: ${domain.trim() || '…'}`);
    else if (outcome) onStatus(`${outcome.domain} — ${outcome.candidates} candidates`);
    else onStatus('');
  }, [onStatus, opened, running, outcome, domain]);

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    setOpened(null);

    const { outcome: result, error: failure } = await dangling({ domain });

    busy.current = false;
    setRunning(false);
    if (result) {
      setOutcome(result);
      setError(null);
    } else {
      setOutcome(null);
      setError(failure);
    }
  }, [domain]);

  const shown = outcome
    ? onlyCandidates
      ? outcome.hosts.filter((host) => host.verdict === 'dangling')
      : outcome.hosts
    : [];

  return (
    <>
      <aside className="panel delve__panel">
        <p className="delve__tool">DANGLING</p>
        <p className="hint hint--tight">
          Names that still point at a service nobody is using any more. It reads
          public DNS, passive DNS and the certificate logs — and reports. It never
          claims anything.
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

        <button type="button" className="btn delve__dive" disabled={running} onClick={() => void run()}>
          {running ? 'SWEEPING…' : 'SWEEP'}
        </button>

        <p className="hint hint--tight">
          Report-only. Every candidate is a lead to verify by hand, never a claim
          to take.
        </p>

        {error && <p className="delve__error">{error}</p>}
      </aside>

      <section className="panel delve__main">
        {opened ? (
          <div className="delve__view">
            <div className="delve__view-bar">
              <button type="button" className="btn btn--sm" onClick={() => setOpened(null)}>
                ◀ RECORDS
              </button>
              <span className="delve__view-url" title={opened.host}>
                {opened.host}
              </span>
              <span className="delve__view-rank">{VERDICT_LABEL[opened.verdict]}</span>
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
                {outcome.candidates} candidates · {outcome.checked} names ·{' '}
                {outcome.sources.join(' + ')} · {(outcome.ms / 1000).toFixed(1)}S
              </span>
            </div>

            {outcome.note ? (
              <p className="delve__empty">{outcome.note}</p>
            ) : (
              <>
                <div className="beam__bar">
                  <button
                    type="button"
                    className={`delve__mode${onlyCandidates ? ' delve__mode--on' : ''}`}
                    aria-pressed={onlyCandidates}
                    onClick={() => setOnlyCandidates((value) => !value)}
                  >
                    ONLY CANDIDATES
                  </button>
                  <span className="beam__count">report-only · verify before acting</span>
                </div>

                <div className="delve__list">
                  {shown.length === 0 && (
                    <p className="delve__empty">No takeover candidates here.</p>
                  )}
                  {shown.map((host) => (
                    <button key={host.host} type="button" className="delve__result" onClick={() => setOpened(host)}>
                      <span className="delve__result-main">
                        <span className="delve__result-title">{host.host}</span>
                        <span className="delve__result-url">{host.reason}</span>
                      </span>
                      <span className="beam__badges">
                        {host.service && <span className="beam__tag">{host.service}</span>}
                        <span className={`dangling__verdict dangling__verdict--${host.verdict}`}>
                          {VERDICT_LABEL[host.verdict]}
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
            <h2 className="delve__intro-title">DANGLING</h2>
            <p className="hint">
              A subdomain takeover starts with a leftover record: <code>blog.example.com</code>{' '}
              still CNAMEs to <code>example.github.io</code>, the Pages site is
              deleted, and the DNS is never cleaned up. Whoever takes that GitHub
              name answers on your domain.
            </p>
            <p className="hint">
              This finds those records. It gathers a domain&apos;s historical names
              from passive DNS and the certificate logs, resolves every CNAME with{' '}
              <code>node:dns</code>, and flags the ones pointing into
              takeover-prone services — GitHub Pages, Heroku, S3, Netlify, Vercel,
              Azure — whose target is gone or answers with its unclaimed page.
            </p>
            <p className="hint">
              <strong>Report-only.</strong> It never registers or claims a name.
              Every candidate is a lead to check by hand.
            </p>
          </div>
        )}
      </section>
    </>
  );
}
