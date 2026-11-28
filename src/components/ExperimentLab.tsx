// Experiment Lab: each test's arms vs threshold, significance and a plain-language verdict.
import { useApp } from '../store';
import { Bar, Card, Details, InfoTip, NumInput, Prov } from '../ui';
import { int, pct } from '../../shared/format';
import type { Experiment } from '../../shared/types';

export default function ExperimentLab() {
  const { state, model, update } = useApp();
  return (
    <>
      <div className="legend">
        <span className="chip good">Randomized A/B: can show cause</span>
        <span className="chip">Pilot / observational: correlation only</span>
        <InfoTip label="About verdicts">The copilot uses these verdicts and calls a winner only when the result is statistically significant (two-proportion z-test, 80% power for the required sample).</InfoTip>
      </div>
      <div className="grid g2">
        {state.experiments.map((x) => {
          const r = model.experiments.find((y) => y.id === x.id)!;
          const bet = state.bets.find((b) => b.id === x.betId);
          const maxRate = Math.max(...r.rates, x.threshold ?? 0, 0.0001);
          const set = (fn: (e: Experiment) => void, note: string) =>
            update((d) => {
              const e = d.experiments.find((y) => y.id === x.id)!;
              fn(e);
              e.provenance = 'U';
            }, note);
          return (
            <Card
              key={x.id}
              title={
                <>
                  {x.name} <Prov k={x.provenance} />
                </>
              }
              caption={`${bet?.name ?? ''} · ${x.weeks} · ${x.design === 'ab' ? 'Randomized A/B' : x.design === 'observational' ? 'Observational' : 'Pilot vs baseline'}`}
              right={
                <select value={x.status} onChange={(e) => set((y) => void (y.status = e.target.value as Experiment['status']), `${x.name} status → ${e.target.value}`)}>
                  <option>Planned</option>
                  <option>Running</option>
                  <option>Complete</option>
                </select>
              }
            >
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Arm</th>
                    <th className="r">{x.design === 'pilot_vs_baseline' ? 'Units' : 'Exposed (n)'}</th>
                    <th className="r">{x.design === 'pilot_vs_baseline' ? 'Sign-ups' : 'Converted'}</th>
                    {x.design === 'pilot_vs_baseline' && <th className="r">Weeks</th>}
                    <th className="r">{x.design === 'pilot_vs_baseline' ? 'Per week' : 'Rate'}</th>
                    <th style={{ width: '30%' }} />
                  </tr>
                </thead>
                <tbody>
                  {x.arms.map((a, i) => (
                    <tr key={i}>
                      <td>{a.name}</td>
                      <td className="r">
                        <NumInput value={a.n} min={0} width={64} onCommit={(v) => set((y) => void (y.arms[i].n = v ?? 0), `${x.name}: ${a.name} n → ${v}`)} />
                      </td>
                      <td className="r">
                        <NumInput value={a.conversions} min={0} width={64} onCommit={(v) => set((y) => void (y.arms[i].conversions = v ?? 0), `${x.name}: ${a.name} conversions → ${v}`)} />
                      </td>
                      {x.design === 'pilot_vs_baseline' && (
                        <td className="r">
                          <NumInput value={a.extra?.weeks ?? 1} min={1} width={44} onCommit={(v) => set((y) => void (y.arms[i].extra = { ...(y.arms[i].extra ?? {}), weeks: v ?? 1 }), `${x.name}: weeks → ${v}`)} />
                        </td>
                      )}
                      <td className="r">
                        <b>{x.design === 'pilot_vs_baseline' ? r.rates[i].toFixed(1) : pct(r.rates[i])}</b>
                      </td>
                      <td>{x.design !== 'pilot_vs_baseline' && <Bar value={r.rates[i]} max={maxRate * 1.1} marker={x.threshold} tone={i === 0 ? 'ref' : 'series1'} label={x.threshold ? `Marker = ${pct(x.threshold)} threshold` : undefined} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {x.id === 'exp-deposit' && x.arms[1]?.extra && (
                <div className="row small" style={{ marginTop: 14, gap: 12 }}>
                  <span className="muted">WhatsApp replies</span>
                  {(['whatsappYes', 'whatsappMaybe', 'whatsappNo', 'noReply'] as const).map((key) => (
                    <span key={key} className="row" style={{ gap: 3 }}>
                      {key.replace('whatsapp', '').replace('noReply', 'no reply')}
                      <NumInput value={x.arms[1].extra?.[key] ?? 0} min={0} width={50} onCommit={(v) => set((y) => void (y.arms[1].extra = { ...(y.arms[1].extra ?? {}), [key]: v ?? 0 }), `WhatsApp ${key} → ${v}`)} />
                    </span>
                  ))}
                </div>
              )}
              {x.design === 'pilot_vs_baseline' && (
                <div className="row small" style={{ marginTop: 14 }}>
                  <span className="muted">Baseline per week</span>
                  <NumInput value={x.baselineRate ?? 0} min={0} width={56} onCommit={(v) => set((y) => void (y.baselineRate = v ?? 0), `${x.name} baseline → ${v}`)} /> <Prov k="D" />
                </div>
              )}
              <div className={`verdict ${r.causal ? (r.passesThreshold === false ? 'Stop' : r.significant || r.passesThreshold ? 'Scale' : 'Pending') : 'Change'}`} style={{ marginTop: 16 }}>
                <span className="ic" aria-hidden>
                  {r.causal ? '∑' : '≈'}
                </span>
                <div>
                  {r.verdict}
                  {x.design === 'ab' && (
                    <div className="tiny muted" style={{ marginTop: 2 }}>
                      z {r.z.toFixed(2)} · p {Number.isFinite(r.pValue) ? r.pValue.toFixed(3) : '—'} · n/arm for 80% power ≈ {int(r.requiredPerArm)}
                    </div>
                  )}
                </div>
              </div>
              <Details label="Hypothesis & notes">
                <p className="note">{x.hypothesis}</p>
                {x.notes && <p className="note" style={{ marginTop: 6 }}>{x.notes}</p>}
              </Details>
            </Card>
          );
        })}
      </div>
    </>
  );
}
