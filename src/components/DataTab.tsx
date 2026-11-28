// Data & Assumptions: dataset inspection, dedup log, table browser, dataset upload/reload, assumptions register.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { Card, Details, Prov, PROV_NAMES } from '../ui';
import { int, pct } from '../../shared/format';
import type { Provenance } from '../../shared/types';

type Row = Record<string, unknown>;

export default function DataTab() {
  const { facts, tables, reloadDataset, uploadDataset, persistence, llm } = useApp();
  const [table, setTable] = useState('registrations');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/dataset/table/${table}?limit=100&q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((j) => {
        setRows(j.rows ?? []);
        setTotal(j.total ?? 0);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [table, q, facts.loadedAt]);

  const cols = rows[0] ? Object.keys(rows[0]) : (tables[table]?.fields ?? []);
  const assumptions: [string, string, Provenance][] = [
    ['Last edition attendees 2,050; registrations 2,800; identified 3,625; spend ₹2,74,000', 'Computed (dedup, external, admitted+verified)', 'D'],
    ['Channel ₹/registration and show-up rates', 'Last edition, by registration campaign', 'D'],
    ['Engagement cohorts 70% / 82% / 87%', 'Confirmed registrants × brochure/question', 'D'],
    ['ID-fix recovery 15.4% of ambassador attendees (60/390)', 'Never-verified ambassador gate arrivals', 'D'],
    ['Day-1 share 70%, peak hour 28% of Day 1 (18:00)', 'Check-in timestamps', 'D'],
    ['Plan budgets per channel (₹33.2k … ₹94.9k, creators ₹0)', 'Strategy deck slide 1', 'A'],
    ['Demand ceilings (612, 348, 970, 306, 756, 1,364, 468 regs)', 'Deck: best week × weeks active', 'A'],
    ['Tripwire bands & weeks (e.g. League wk 8 ≥336 / <156)', 'Deck slide 3', 'A'],
    ['Deposit cuts no-shows 25%', 'Web benchmark cited in the deck', 'W'],
    ['Waitlist release +36 attendees', 'Calibrated so Show-up Engine = +270 (deck)', 'A'],
    ['2 people/m², 660 people/h per lane', 'Web benchmarks cited in the deck', 'W'],
    ['Weeks 1–6 registrations, KPIs, spend, experiments', 'Simulated demo data — edit or clear', 'S'],
    ['Linear cost per registration up to the ceiling', 'No diminishing returns modelled below the cap', 'A'],
  ];

  return (
    <>
      <div className="grid g2">
        <Card
          title="Attendee Dataset"
          caption={`${facts.event.historyStart} → ${facts.event.historyEnd} · ${facts.event.timezone}`}
          sub={`${facts.event.name} · loaded ${new Date(facts.loadedAt).toLocaleString('en-IN')}. The pristine copy is never modified; uploads replace the active copy until Reset to baseline.`}
          right={
            <div className="row">
              <button className="btn sm" onClick={async () => { try { await reloadDataset(); setMsg('Re-read the active dataset.'); } catch (e) { setMsg((e as Error).message); } }}>
                Reload
              </button>
              <button className="btn sm primary" onClick={() => fileRef.current?.click()}>
                Upload .xlsx
              </button>
              <a className="btn sm" href="/api/dataset/download">
                Download
              </a>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    await uploadDataset(f);
                    setMsg(`Loaded ${f.name}. All dataset facts, rates and copilot answers now use it. "Reset to baseline" restores the original.`);
                  } catch (err) {
                    setMsg(`Upload rejected: ${(err as Error).message}`);
                  }
                  e.target.value = '';
                }}
              />
            </div>
          }
        >
          {msg && <div className={`toast ${/rejected|fail|error/i.test(msg) ? 'bad' : ''}`} style={{ marginBottom: 12 }}>{msg}</div>}
          <table className="tbl">
            <thead>
              <tr>
                <th>Sheet</th>
                <th className="r">Rows</th>
                <th className="r">After dedup</th>
                <th className="r">Duplicates removed</th>
              </tr>
            </thead>
            <tbody>
              {facts.sheets.map((s) => (
                <tr key={s.name}>
                  <td>{s.name}</td>
                  <td className="r">{int(s.rawRows)}</td>
                  <td className="r">{int(s.dedupRows)}</td>
                  <td className={`r ${s.duplicatesRemoved ? 'pill-bad' : ''}`}>{s.duplicatesRemoved}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Details label="Cleaning rules & key facts">
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>People: {Object.entries(facts.personTypes).map(([k, v]) => `${int(v)} ${k}`).join(', ')} — only external people count toward attendee targets.</li>
            <li>Attendance = admitted <b>and</b> verified check-ins, distinct person: {int(facts.funnel.attended)} ({int(facts.funnel.walkIns)} walk-ins without registration).</li>
            <li>Latest status per registration: {Object.entries(facts.finalStatus).map(([k, v]) => `${k} ${int(v)}`).join(', ')}.</li>
            <li>Check-ins: {facts.gate.deniedEvents} denied, {facts.gate.pendingEvents} pending/unverified events; {facts.gate.neverVerified} people never verified.</li>
            <li>Net spend ₹{int(facts.funnel.spend)} incl. vendor credits (negative ledger rows). Impressions/clicks/reach are anonymous events — not people.</li>
            <li>Targets: {facts.targets.map((t) => `${t.version} (${t.effectiveAt.slice(0, 10)}): ${int(t.visitorsGoal)} visitors, ₹${int(t.budget)}`).join(' → ')}.</li>
            <li>Identified form starters who completed a registration: {pct(facts.formCompletion.rate)}; brochure share of registrants {pct(facts.brochureShareOfRegistrants)}.</li>
          </ul>
          </Details>
        </Card>
        <Card title="Facts vs assumptions" caption="Every number carries one of these tags. Turn on Sources in the top bar to see them inline.">
          <div className="legend" style={{ marginBottom: 12 }}>
            {(['D', 'W', 'A', 'S', 'U'] as Provenance[]).map((k) => (
              <span key={k} className="row" style={{ gap: 6 }}>
                <Prov k={k} always /> {PROV_NAMES[k]}
              </span>
            ))}
          </div>
          <table className="tbl">
            <tbody>
              {assumptions.map(([a, b, k]) => (
                <tr key={a}>
                  <td style={{ width: 36 }}>
                    <Prov k={k} always />
                  </td>
                  <td>
                    {a}
                    <span className="sub-cell">{b}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <div className="grid g2">
        <Card title="Persistence" caption={persistence.label}>
          <div className="kv">
            <span className="k">Mode</span>
            <span className="v">
              <span className={`dot ${persistence.mode === 'supabase' ? 'good' : 'local'}`} /> {persistence.mode === 'supabase' ? 'Supabase (Postgres + Storage)' : persistence.mode === 'ephemeral' ? 'Serverless + browser backup' : 'Local file'}
            </span>
          </div>
          <p className="note" style={{ marginTop: 10 }}>{persistence.detail}</p>
          {persistence.mode !== 'supabase' && <Details label="Connect Supabase">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (or the NEXT_PUBLIC_ variants), run the SQL in README → Supabase, then restart. Reset to baseline works in every mode.</Details>}
        </Card>
        <Card title="Copilot engine" caption={llm.mode === 'llm' ? `${llm.provider} · ${llm.model}` : 'Offline analyst'}>
          <p className="note">
            {llm.mode === 'llm'
              ? 'Every question is sent with a compact JSON snapshot of the live app state and the offline analyst\'s exact answer. If the model is rate-limited or fails, the offline analyst answers on its own.'
              : 'Deterministic calculations over the live state and dataset. Set GEMINI_API_KEY (Google AI Studio) to add Gemini on top; the offline analyst stays as grounding and fallback.'}
          </p>
        </Card>
      </div>

      <Card
        title="Table browser"
        caption={`Showing ${Math.min(100, rows.length)} of ${int(total)} rows`}
        sub="Deduplicated, normalized rows (IST timestamps) with derived columns the copilot also queries."
        right={
          <div className="row">
            <select aria-label="Table" value={table} onChange={(e) => setTable(e.target.value)}>
              {Object.entries(tables).map(([t, v]) => (
                <option key={t} value={t}>
                  {t} ({int(v.rows)})
                </option>
              ))}
            </select>
            <input className="input" aria-label="Filter rows" placeholder="Filter rows" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        }
      >
        <div className="tbl-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table className="tbl">
            <thead>
              <tr>
                {cols.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {cols.map((c) => (
                    <td key={c} className="small" style={{ whiteSpace: 'nowrap' }}>
                      {String(r[c] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
