// Tripwires: per-bet KPI curve vs plan with Scale/Change/Stop bands, weekly KPI entry and decisions.
import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axis, ChartLegend, crosshair, niceTicks, NoTooltip, useChartAnim, useHover, useSeries, type SeriesDef } from '../charts';
import { useApp } from '../store';
import { Card, Details, InfoTip, LightBadge, NumInput, Prov, Segmented } from '../ui';
import { inr, int, pct, signed } from '../../shared/format';
import type { BetModel } from '../../shared/model';
import type { Decision } from '../../shared/types';
import { PRIMARY_CHANNEL } from '../../shared/actions';

export default function Tripwires() {
  const { model } = useApp();
  return (
    <>
      <div className="legend">
        <span className="light light-Scale">▲ Scale</span>
        <span className="light light-Change">◆ Change</span>
        <span className="light light-Stop">■ Stop</span>
        <InfoTip label="How lights work">
          <b>Scale</b>: at or above the scale line, pull from the reserve. <b>Change</b>: between the lines, adjust the play. <b>Stop</b>: below the stop line, return the extra ₹. <b>*</b> means provisional: the run-rate projected to the tripwire week.
        </InfoTip>
      </div>
      <div className="grid g2">
        {model.bets.map((b) => (
          <BetCard key={b.bet.id} b={b} />
        ))}
      </div>
    </>
  );
}

function BetCard({ b }: { b: BetModel }) {
  const { state, facts, model, update, applyProposal } = useApp();
  const [msg, setMsg] = useState<string | null>(null);
  const k = b.bet.kpi;
  const t = b.tripwire;
  const cw = state.settings.currentWeek;
  const ch = PRIMARY_CHANNEL[b.bet.id];
  const chm = ch ? model.channels.find((c) => c.key === ch) : undefined;
  const suggestedPull = chm ? Math.round(Math.min(Math.max(chm.budgetToFill, 10000), model.budget.reserveAvailable) / 1000) * 1000 : 0;
  const data = Array.from({ length: 12 }, (_, i) => ({ week: i + 1, Plan: t.planCurve[i] || null, Actual: t.actualCurve[i] }));

  const decide = async (d: Decision) => {
    let moveAmount: number | undefined;
    if (d === 'Scale' && chm) {
      const v = prompt(`Scale ${b.bet.name}: how much to pull from the paid-social reserve (₹${int(model.budget.reserveAvailable)} available)?\nSuggested: ${int(suggestedPull)} (fills the demand gap at ${inr(chm.costPerReg)}/reg).`, String(suggestedPull));
      if (v === null) return;
      moveAmount = Math.max(0, Number(v.replace(/[,₹\s]/g, '')) || 0);
    }
    if (d === 'Stop' && !confirm(`Stop ${b.bet.name}? ${b.bet.channelKeys.length ? `Returns ${inr(Math.max(0, b.extraBudget))} extra to the reserve.` : 'Turns the deposit off.'}`)) return;
    try {
      const m = await applyProposal({ kind: 'set_decision', betId: b.bet.id, decision: d, moveAmount, note: `Set from Tripwires tab (light was ${t.light})`, summary: '' }, 'user');
      setMsg(m);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const kpiLabel = k.isRate ? 'Deposit-arm completion' : k.name;
  const series = useSeries();
  const hover = useHover<number>();
  const anim = useChartAnim();
  const DEFS: SeriesDef[] = [
    { key: 'Actual', label: 'Actual', color: 'var(--series-1)', kind: 'line' },
    { key: 'Plan', label: 'Plan', color: 'var(--ref)', kind: 'dash' },
    { key: 'scale', label: `Scale ≥ ${int(k.scaleAt)}`, color: 'var(--good)', kind: 'ref' },
    { key: 'stop', label: `Stop < ${int(k.changeAt)}`, color: 'var(--critical)', kind: 'ref' },
  ];
  const rw = hover.active ?? Math.min(cw, 12);
  const row = data[rw - 1];
  const readValues = { Actual: row?.Actual == null ? '—' : int(row.Actual), Plan: row?.Plan == null ? '—' : int(row.Plan) };
  const yMax = Math.max(k.scaleAt * 1.25, ...data.map((d) => Math.max(d.Plan ?? 0, d.Actual ?? 0)) , (t.projected || 0) * 1.05);
  const yTicks = niceTicks(yMax, 4);
  const yTop = yTicks[yTicks.length - 1];
  return (
    <Card className="bet-card">
      <div className="bet-head">
        <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', gap: 12 }}>
          <div className="bet-rank">{b.bet.rank}</div>
          <div>
            <h3>{b.bet.name}</h3>
            <div className="small muted">
              {b.bet.owner} · weeks {b.bet.startWeek}–{b.bet.endWeek}
            </div>
          </div>
        </div>
        <LightBadge light={t.light} provisional={t.provisional} />
      </div>

      <div className="metric-row">
        <div>
          <div className="m-l" title={kpiLabel}>
            {kpiLabel} <Prov k={k.provenance} />
          </div>
          <div className="m-v">
            {k.isRate ? pct(t.cum / 100) : int(t.cum)}
            {!k.isRate && t.provisional && t.light !== 'Pending' && <span className="small muted" style={{ fontWeight: 500 }}> → {int(t.projected)}</span>}
          </div>
        </div>
        <div>
          <div className="m-l">Tripwire · wk {k.tripwireWeek}</div>
          <div className="m-v">{k.isRate ? `≥ ${k.scaleAt}%` : `${int(k.scaleAt)} / ${int(k.changeAt)}`}</div>
        </div>
        <div>
          <div className="m-l">Attendees plan → live</div>
          <div className="m-v">
            {signed(b.contributionPlan)} → {signed(b.contributionLive)}
          </div>
        </div>
        <div>
          <div className="m-l">Budget · extra</div>
          <div className="m-v">{b.bet.channelKeys.length ? `${inr(b.totalBudget, { compact: true })} · ${inr(b.extraBudget, { compact: true })}` : 'Ops only'}</div>
        </div>
      </div>

      {!k.isRate ? (
        <>
          <div>
            <ChartLegend defs={DEFS} ctl={series} values={readValues} title={`Week ${rw}`} />
            <div className="chart-box" style={{ height: 200 }}>
              <ResponsiveContainer>
                <LineChart data={data} margin={{ top: 6, right: 14, bottom: 0, left: 0 }} {...hover.handlers}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="week" {...axis} type="number" domain={[1, 12]} ticks={[1, 3, 5, 7, 9, 12]} tickFormatter={(w) => `W${w}`} />
                  <YAxis {...axis} width={44} ticks={yTicks} domain={[0, yTop]} allowDecimals={false} />
                  <Tooltip content={<NoTooltip />} cursor={crosshair} />
                  <ReferenceArea x1={k.tripwireWeek - 0.3} x2={k.tripwireWeek + 0.3} y1={k.scaleAt} y2={yTop} fill="var(--good-fill)" fillOpacity={0.12} ifOverflow="hidden" />
                  <ReferenceArea x1={k.tripwireWeek - 0.3} x2={k.tripwireWeek + 0.3} y1={k.changeAt} y2={k.scaleAt} fill="var(--warn-fill)" fillOpacity={0.14} />
                  <ReferenceArea x1={k.tripwireWeek - 0.3} x2={k.tripwireWeek + 0.3} y1={0} y2={k.changeAt} fill="var(--bad-fill)" fillOpacity={0.1} />
                  <ReferenceLine x={cw} stroke="var(--muted)" strokeDasharray="2 4" />
                  <ReferenceLine y={k.scaleAt} stroke="var(--good)" strokeDasharray="4 3" strokeOpacity={0.8} />
                  <ReferenceLine y={k.changeAt} stroke="var(--critical)" strokeDasharray="4 3" strokeOpacity={0.8} />
                  <Line {...anim} hide={series.isHidden('Plan')} strokeOpacity={series.fade('Plan')} dataKey="Plan" stroke="var(--ref)" strokeDasharray="5 4" dot={false} strokeWidth={2} activeDot={{ r: 3.5 }} />
                  <Line {...anim} hide={series.isHidden('Actual')} strokeOpacity={series.fade('Actual')} dataKey="Actual" stroke="var(--series-1)" strokeWidth={2.5} dot={{ r: 3.5, strokeWidth: 2, stroke: 'var(--surface)', fill: 'var(--series-1)' }} activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--surface)' }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <div className="tiny muted" style={{ marginBottom: 6 }}>
              Weekly {k.unit}
            </div>
            <div className="kpi-inputs">
              {Array.from({ length: 12 }, (_, i) => (
                <label key={i} className={i + 1 > cw ? 'future' : ''}>
                  W{i + 1}
                  <NumInput
                    value={k.actuals[i]}
                    min={0}
                    width={40}
                    disabled={i + 1 < b.bet.startWeek}
                    onCommit={(v) =>
                      update((d) => {
                        const bet = d.bets.find((x) => x.id === b.bet.id)!;
                        bet.kpi.actuals[i] = v;
                        bet.kpi.provenance = 'U';
                      }, `${b.bet.name} week ${i + 1} KPI → ${v}`)
                    }
                  />
                </label>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="group small">
          Read from the A/B test in the <b>Experiment Lab</b>: {pct(t.cum / 100)} completion vs the {k.scaleAt}% threshold <Prov k="A" />. Last edition {pct(facts.formCompletion.rate)} of form starters completed <Prov k="D" />.
        </div>
      )}

      <div className={`verdict ${t.light}`}>
        <span className="ic" aria-hidden>
          {t.light === 'Scale' ? '▲' : t.light === 'Change' ? '◆' : t.light === 'Stop' ? '■' : 'i'}
        </span>
        <div>
          {t.reason}
          {t.flags.length > 0 && (
            <div className="row" style={{ marginTop: 6 }}>
              {t.flags.map((f) => (
                <span key={f} className="chip bad">
                  {f}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="decision-row">
        <Segmented<Decision> label={`Decision for ${b.bet.name}`} value={b.bet.decision} options={['Pending', 'Scale', 'Change', 'Stop']} onChange={(d) => b.bet.decision !== d && decide(d)} />
        {t.recommended !== 'Pending' && t.recommended !== b.bet.decision && <span className="tiny muted">Light suggests {t.recommended}</span>}
      </div>
      {msg && <div className="toast">{msg}</div>}
      <Details label="Formula & evidence" className="bare">
        <div className="calc">
          {t.calc.join('\n')}
          {b.ownerLoad > 1 ? `\nOwner load: ${b.bet.owner} owns ${b.ownerLoad} bets.` : ''}
        </div>
        <div className="stack" style={{ marginTop: 10 }}>
          <div><b style={{ color: 'var(--text)' }}>Concept</b> · {b.bet.concept}</div>
          <div><b style={{ color: 'var(--text)' }}>Deck call</b> · {b.bet.call}</div>
          <div><b style={{ color: 'var(--text)' }}>Evidence</b> · {b.bet.evidence}</div>
          <div><b style={{ color: 'var(--text)' }}>Test</b> · {b.bet.test}</div>
          <div><b style={{ color: 'var(--text)' }}>Risk</b> · {b.bet.risk}</div>
        </div>
      </Details>
    </Card>
  );
}
