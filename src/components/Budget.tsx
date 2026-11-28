// Budget & Reserve: allocation vs cap, editable budgets and rate overrides, burn curve, reserve ledger.
import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axis, ChartLegend, crosshair, niceTicks, NoTooltip, useChartAnim, useHover, useSeries, type SeriesDef } from '../charts';
import { useApp } from '../store';
import { Card, Details, Num, NumInput, Prov, Segmented, Stat } from '../ui';
import { inr, int, pct } from '../../shared/format';
import type { ChannelKey } from '../../shared/types';

export default function Budget() {
  const { state, facts, model, update, applyProposal } = useApp();
  const b = model.budget;
  const [mv, setMv] = useState<{ from: ChannelKey; to: ChannelKey; amount: number }>({ from: 'paid_social', to: 'college_partners', amount: 10000 });
  const [msg, setMsg] = useState<string | null>(null);
  const [view, setView] = useState<'alloc' | 'rates'>('alloc');
  const burn = b.weeklyBurn.map((w) => ({ week: `W${w.week}`, Actual: w.week <= state.settings.currentWeek ? w.cum : null, Plan: Math.round(w.planCum) }));
  const series = useSeries();
  const hover = useHover<string>();
  const anim = useChartAnim();
  const BURN_DEFS: SeriesDef[] = [
    { key: 'Actual', label: 'Actual spend', color: 'var(--series-1)', kind: 'line' },
    { key: 'Plan', label: 'Plan', color: 'var(--ref)', kind: 'dash' },
    { key: 'cap', label: `Cap ${inr(b.cap, { compact: true })}`, color: 'var(--critical)', kind: 'ref' },
  ];
  const bw = hover.active ?? `W${state.settings.currentWeek}`;
  const brow = burn.find((x) => x.week === bw) ?? burn[0];
  const burnTicks = niceTicks(Math.max(b.cap, ...burn.map((x) => Math.max(x.Plan, x.Actual ?? 0))) * 1.04, 4);
  const burnValues = { Actual: brow.Actual == null ? '—' : inr(brow.Actual, { compact: true }), Plan: inr(brow.Plan, { compact: true }) };

  return (
    <>
      <div className="grid g4">
        <Stat label="Allocated" prov="A" value={<Num value={b.allocated} fmt={(n) => inr(n, { compact: true })} />} tone={b.overCap ? 'bad' : b.unallocated > 0 ? 'warn' : 'good'} toneLabel={b.overCap ? 'Over cap' : b.unallocated > 0 ? 'Unallocated' : 'Fully allocated'} sub={b.overCap ? `${inr(-b.unallocated)} over the ${inr(b.cap, { compact: true })} cap` : b.unallocated > 0 ? `${inr(b.unallocated)} of ${inr(b.cap, { compact: true })} free` : `of ${inr(b.cap, { compact: true })} cap`} />
        <Stat label="Spent to date" prov="S" value={<Num value={b.spentToDate} fmt={(n) => inr(n, { compact: true })} />} sub={`${pct(b.burnPct, 0)} of cap · plan ${inr(b.plannedBurnToDate, { compact: true })}`} tone={b.spentToDate > b.plannedBurnToDate * 1.15 ? 'warn' : undefined} toneLabel="Ahead of plan" />
        <Stat label="Flex reserve free" prov="A" value={<Num value={b.reserveAvailable} fmt={(n) => inr(n, { compact: true })} />} sub={`Paid social ${inr(b.reserveBudget, { compact: true })} − ${inr(b.reserveSpent, { compact: true })} spent`} info="Paid social is the flex reserve: a Scale decision pulls from it, a Stop returns a bet's extra budget to it." />
        <Stat label="Reserve moves" value={`${inr(b.pulls, { compact: true })} out`} sub={`${inr(b.returns, { compact: true })} returned · ${state.budgetMoves.length} moves`} />
      </div>

      <Card
        title="Allocation & rates"
        caption="Edit a budget or override a rate. Everything recalculates."
        right={
          <Segmented
            label="Table view"
            value={view}
            onChange={setView}
            options={[
              ['alloc', 'Allocation'],
              ['rates', 'Rates & ceilings'],
            ]}
          />
        }
      >
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              {view === 'alloc' ? (
                <tr>
                  <th>Line</th>
                  <th className="r">Budget ₹</th>
                  <th className="r">Regs</th>
                  <th className="r">Attendees</th>
                  <th className="r">₹ / attendee</th>
                  <th className="r">To fill demand</th>
                  <th className="r">Spent <Prov k="S" /></th>
                </tr>
              ) : (
                <tr>
                  <th>Line</th>
                  <th className="r">Last spend <Prov k="D" /></th>
                  <th className="r">₹ / reg</th>
                  <th className="r">Show-up</th>
                  <th className="r">Ceiling regs <Prov k="A" /></th>
                  <th className="r">KPI factor</th>
                </tr>
              )}
            </thead>
            <tbody>
              {model.channels.map((c) => {
                const plan = state.channels.find((x) => x.key === c.key)!;
                const f = facts.channels.find((x) => x.key === c.key)!;
                const bet = state.bets.find((x) => x.channelKeys.includes(c.key));
                const line = (
                  <td>
                    <b>{c.label}</b>
                    <span className="sub-cell">{c.key === 'paid_social' ? 'Flex reserve' : (bet?.name ?? (c.key === 'creators' ? 'Deprioritised (backup)' : '—'))}</span>
                  </td>
                );
                return view === 'alloc' ? (
                  <tr key={c.key} className={c.key === 'paid_social' ? 'hl' : ''}>
                    {line}
                    <td className="r">
                      <NumInput value={plan.budget} min={0} step={500} width={96} onCommit={(v) => update((d) => void (d.channels.find((x) => x.key === c.key)!.budget = v ?? 0), `${c.label} budget → ${inr(v ?? 0)}`)} />
                    </td>
                    <td className="r">{int(c.regs)}</td>
                    <td className="r">
                      <b>{int(c.attendees)}</b>
                    </td>
                    <td className="r">{c.budget ? inr(c.costPerAttendee) : '—'}</td>
                    <td className="r">{c.budgetToFill > 0 ? inr(c.budgetToFill) : <span className="muted small">{c.budget > 0 ? 'Capped' : '—'}</span>}</td>
                    <td className="r">{inr(b.spentByChannel[c.key] ?? 0, { compact: true })}</td>
                  </tr>
                ) : (
                  <tr key={c.key} className={c.key === 'paid_social' ? 'hl' : ''}>
                    {line}
                    <td className="r muted">{inr(c.lastSpend, { compact: true })}</td>
                    <td className="r">
                      <NumInput value={plan.costPerRegOverride ?? Math.round(f.costPerReg * 10) / 10} min={1} width={72} onCommit={(v) => update((d) => void (d.channels.find((x) => x.key === c.key)!.costPerRegOverride = v === null || Math.abs(v - f.costPerReg) < 0.05 ? null : v), `${c.label} ₹/reg override → ${v}`)} />{' '}
                      <Prov k={c.costPerRegSource} />
                    </td>
                    <td className="r">
                      <NumInput value={Math.round((plan.showUpOverride ?? f.showUp) * 1000) / 10} min={0} max={100} width={64} suffix="%" onCommit={(v) => update((d) => void (d.channels.find((x) => x.key === c.key)!.showUpOverride = v === null || Math.abs(v / 100 - f.showUp) < 0.0005 ? null : v / 100), `${c.label} show-up override → ${v}%`)} />{' '}
                      <Prov k={c.showUpSource} />
                    </td>
                    <td className="r">
                      <NumInput value={plan.ceiling} min={0} width={72} onCommit={(v) => update((d) => void (d.channels.find((x) => x.key === c.key)!.ceiling = v ?? 0), `${c.label} ceiling → ${v}`)} />
                    </td>
                    <td className="r">{c.betId ? c.perfFactor.toFixed(2) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              {view === 'alloc' ? (
                <tr>
                  <td>Total</td>
                  <td className={`r ${b.overCap ? 'pill-bad' : ''}`}>{inr(b.allocated)}</td>
                  <td className="r">{int(model.scenarios.live.registered)}</td>
                  <td className="r">{int(model.scenarios.live.channelAttendees)}</td>
                  <td colSpan={2} />
                  <td className="r">{inr(b.spentToDate, { compact: true })}</td>
                </tr>
              ) : (
                <tr>
                  <td>Total</td>
                  <td className="r">{inr(facts.funnel.spend, { compact: true })}</td>
                  <td colSpan={4} />
                </tr>
              )}
            </tfoot>
          </table>
        </div>
        <Details label="How registrations are computed">
          Regs = min(budget ÷ ₹/reg, ceiling × KPI factor). The KPI factor comes from each bet's tripwire projection (1.00 = on plan). A bet beating plan shows "to fill demand" ₹ that a Scale pull from the reserve can fund. A bet behind plan is demand-capped, so extra ₹ buys nothing. Overridden rates are tagged U.
        </Details>
      </Card>

      <Card title="Burn vs plan" caption="Cumulative spend against the plan curve and the ₹3L cap" sub="Plan = cap × last edition's cumulative spend curve. Actuals stop at the current week.">
        <ChartLegend defs={BURN_DEFS} ctl={series} values={burnValues} title={bw.replace('W', 'Week ')} />
        <div className="chart-box" style={{ height: 280 }}>
          <ResponsiveContainer>
            <LineChart data={burn} margin={{ top: 10, right: 18, bottom: 0, left: 4 }} {...hover.handlers}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="week" {...axis} interval="preserveStartEnd" minTickGap={14} />
              <YAxis {...axis} width={60} ticks={burnTicks} domain={[0, burnTicks[burnTicks.length - 1]]} tickFormatter={(v) => inr(v, { compact: true })} />
              <Tooltip content={<NoTooltip />} cursor={crosshair} />
              <ReferenceLine y={b.cap} stroke="var(--critical)" strokeDasharray="3 4" strokeOpacity={0.8} />
              <ReferenceLine x={`W${state.settings.currentWeek}`} stroke="var(--muted)" strokeDasharray="2 4" />
              <Line {...anim} hide={series.isHidden('Plan')} strokeOpacity={series.fade('Plan')} dataKey="Plan" stroke="var(--ref)" strokeDasharray="5 4" dot={false} strokeWidth={2} activeDot={{ r: 3.5 }} />
              <Line {...anim} hide={series.isHidden('Actual')} strokeOpacity={series.fade('Actual')} dataKey="Actual" stroke="var(--series-1)" strokeWidth={2.5} dot={{ r: 3.5, strokeWidth: 2, stroke: 'var(--surface)', fill: 'var(--series-1)' }} activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--surface)' }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Card>

        <Card title="Move budget" caption="Logged below with the reason" sub="Scale pulls from the ₹95k paid-social reserve; Stop sends a bet's extra back.">
          <div className="row">
            <select value={mv.from} onChange={(e) => setMv({ ...mv, from: e.target.value as ChannelKey })}>
              {model.channels.map((c) => (
                <option key={c.key} value={c.key}>
                  From {c.label} ({inr(c.budget, { compact: true })})
                </option>
              ))}
            </select>
            <select value={mv.to} onChange={(e) => setMv({ ...mv, to: e.target.value as ChannelKey })}>
              {model.channels.map((c) => (
                <option key={c.key} value={c.key}>
                  To {c.label}
                </option>
              ))}
            </select>
            <NumInput value={mv.amount} min={0} step={1000} width={84} onCommit={(v) => setMv({ ...mv, amount: v ?? 0 })} />
            <button
              className="btn primary"
              disabled={mv.from === mv.to || mv.amount <= 0}
              onClick={async () => {
                try {
                  setMsg(await applyProposal({ kind: 'move_budget', from: mv.from, to: mv.to, amount: mv.amount, reason: 'Manual move (Budget tab)', summary: '' }, 'user'));
                } catch (e) {
                  setMsg((e as Error).message);
                }
              }}
            >
              Move
            </button>
          </div>
          {msg && <div className="toast" style={{ marginTop: 12 }}>{msg}</div>}
          <table className="tbl" style={{ marginTop: 14 }}>
            <thead>
              <tr>
                <th>When</th>
                <th>Move</th>
                <th className="r">₹</th>
                <th>Why</th>
              </tr>
            </thead>
            <tbody>
              {[...state.budgetMoves].reverse().map((m) => (
                <tr key={m.id}>
                  <td className="small muted">{new Date(m.at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td className="small">
                    {model.channels.find((c) => c.key === m.from)?.label} → {model.channels.find((c) => c.key === m.to)?.label}
                  </td>
                  <td className="r">{int(m.amount)}</td>
                  <td className="small">
                    <span className="chip">{m.kind.replace('_', ' ')}</span> {m.reason}
                  </td>
                </tr>
              ))}
              {!state.budgetMoves.length && (
                <tr>
                  <td colSpan={4} className="muted small">
                    No moves yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>

      <Card title="Deprioritised & rejected" caption="From the strategy deck: why the money isn't there">
        <table className="tbl">
          <tbody>
            {[
              ['Creators ₹59k → ₹0', `Only ${pct(facts.channels.find((c) => c.key === 'creators')!.leadToAttend, 0)} of creator leads attended; ₹${int(facts.channels.find((c) => c.key === 'creators')!.costPerAttendee)}/attendee. Backup if a peer channel stalls.`, 'Deprioritise'],
              ['More paid reach', `₹${int(facts.channels.find((c) => c.key === 'paid_social')!.costPerAttendee)} per attendee, ${pct(facts.channels.find((c) => c.key === 'paid_social')!.showUp, 0)} show-up — kept only as the flex reserve.`, 'Reject'],
              ['More email', `${pct(facts.email.openRate, 0)} opened, show-up ${pct(facts.email.openedShowUp)} vs ${pct(facts.email.noEmailShowUp)} never emailed — no lift.`, 'Reject'],
              ['Junior colleges', 'Under-18 duty of care (policy, not data).', 'Deprioritise'],
              ['Day-2 push to Day-1 attendees', `${int(facts.days.both)} already came both days; adds visits, not new people.`, 'Reject'],
            ].map(([a, b2, c]) => (
              <tr key={a}>
                <td>
                  <b>{a}</b>
                </td>
                <td className="small muted">{b2}</td>
                <td>
                  <span className={`chip ${c === 'Reject' ? 'bad' : ''}`}>{c}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
