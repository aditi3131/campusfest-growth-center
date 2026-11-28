// Forecast tab: weekly trajectory vs last year / Base / Stretch, run-rate math, weekly actuals editor, levers.
import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axis, ChartLegend, crosshair, NoTooltip, useChartAnim, useHover, useSeries, type SeriesDef } from '../charts';
import { useApp } from '../store';
import { Card, Details, Formula, Num, NumInput, Prov, Segmented, Toggle } from '../ui';
import { fmtDate, inr, int, pct, signed } from '../../shared/format';
import type { ChannelKey } from '../../shared/types';

export default function Forecast() {
  const { state, facts, model, update } = useApp();
  const [view, setView] = useState<'regs' | 'reach'>('regs');
  const rr = model.runRate;
  const s = state.settings;
  const cw = s.currentWeek;
  const data = rr.weeks.map((w) => ({
    week: `W${w.week}`,
    'Last year': Math.round(w.lastYearCumAttended),
    'Base path': Math.round(w.basePath),
    'Stretch path': Math.round(w.stretchPath),
    Actual: w.actualCumExpected === null ? null : Math.round(w.actualCumExpected),
    Projection: w.projection === null ? null : Math.round(w.projection),
  }));
  const series = useSeries();
  const hover = useHover<string>();
  const anim = useChartAnim();
  const DEFS: SeriesDef[] = [
    { key: 'Actual', label: 'Actual', color: 'var(--series-1)', kind: 'line' },
    { key: 'Projection', label: 'Projection', color: 'var(--series-1)', kind: 'dash' },
    { key: 'Stretch path', label: 'Stretch path', color: 'var(--series-2)', kind: 'dash' },
    { key: 'Base path', label: 'Base path', color: 'var(--series-3)', kind: 'dash' },
    { key: 'Last year', label: 'Last year', color: 'var(--ref)', kind: 'dot' },
  ];
  // Readout: hovered week, else the current week.
  const readWeek = hover.active ?? `W${cw}`;
  const readRow = data.find((d) => d.week === readWeek) ?? data[cw - 1];
  const readIdx = Number(readWeek.slice(1)) - 1;
  const readValues = Object.fromEntries(DEFS.map((d) => [d.key, readRow[d.key as keyof typeof readRow] === null ? '—' : int(readRow[d.key as keyof typeof readRow] as number)]));
  const budgetShare = (k: ChannelKey) => {
    const tot = state.channels.reduce((a, c) => a + c.budget, 0);
    return tot ? (state.channels.find((c) => c.key === k)?.budget ?? 0) / tot : 0;
  };

  const setSpendTotal = (week: number, total: number | null) =>
    update((d) => {
      const w = d.weekly.find((x) => x.week === week)!;
      const spend: Partial<Record<ChannelKey, number>> = {};
      if (total !== null) for (const c of d.channels) if (c.budget > 0) spend[c.key] = Math.round(total * budgetShare(c.key));
      w.spend = spend;
      w.provenance = 'U';
    }, `Week ${week} spend set to ${total === null ? 'blank' : inr(total)}`);

  return (
    <>
      <div className="grid g3">
        <Card
          className="span2"
          title="Weekly trajectory"
          caption="Expected attendees from registrations so far"
          sub={`Cumulative Σ(registrations × show-up odds). Walk-ins (+${int(rr.walkIns)}) and lever extras are added at the fest, so week 12 sits below the target line.`}
        >
          <ChartLegend defs={DEFS} ctl={series} values={readValues} title={`Week ${readIdx + 1} · ${fmtDate(model.weekDates[readIdx])}`} />
          <div className="chart-box" style={{ height: 320 }}>
            <ResponsiveContainer>
              <LineChart data={data} margin={{ top: 8, right: 18, bottom: 0, left: 4 }} {...hover.handlers}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="week" {...axis} interval="preserveStartEnd" minTickGap={14} />
                <YAxis {...axis} width={52} tickCount={5} tickFormatter={(v) => int(v)} />
                <Tooltip content={<NoTooltip />} cursor={crosshair} />
                <ReferenceLine x={`W${cw}`} stroke="var(--muted)" strokeDasharray="2 4" label={{ value: 'Now', fontSize: 11, fill: 'var(--muted)', position: 'insideTopLeft', offset: 6 }} />
                <Line {...anim} hide={series.isHidden('Last year')} strokeOpacity={series.fade('Last year')} type="monotone" dataKey="Last year" stroke="var(--ref)" strokeWidth={2} dot={false} strokeDasharray="2 4" activeDot={false} />
                <Line {...anim} hide={series.isHidden('Base path')} strokeOpacity={series.fade('Base path')} type="monotone" dataKey="Base path" stroke="var(--series-3)" strokeWidth={2} dot={false} strokeDasharray="6 4" activeDot={{ r: 3.5 }} />
                <Line {...anim} hide={series.isHidden('Stretch path')} strokeOpacity={series.fade('Stretch path')} type="monotone" dataKey="Stretch path" stroke="var(--series-2)" strokeWidth={2} dot={false} strokeDasharray="6 4" activeDot={{ r: 3.5 }} />
                <Line {...anim} hide={series.isHidden('Projection')} strokeOpacity={series.fade('Projection')} type="monotone" dataKey="Projection" stroke="var(--series-1)" strokeWidth={2} dot={false} strokeDasharray="4 4" connectNulls activeDot={{ r: 3.5 }} />
                <Line {...anim} hide={series.isHidden('Actual')} strokeOpacity={series.fade('Actual')} type="monotone" dataKey="Actual" stroke="var(--series-1)" strokeWidth={2.5} dot={{ r: 3.5, strokeWidth: 2, stroke: 'var(--surface)', fill: 'var(--series-1)' }} activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--surface)' }} connectNulls={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Monday north star" caption="Run-rate forecast">
          <div className="hero-num"><Num value={rr.forecast} fmt={int} /></div>
          <div className="stack" style={{ marginTop: 18 }}>
            <div className="kv">
              <span className="k">Base {int(s.baseTarget)}</span>
              <span className={`v ${rr.gapToBase >= 0 ? 'pill-good' : 'pill-bad'}`}>{signed(rr.gapToBase)}</span>
            </div>
            <div className="kv">
              <span className="k">Stretch {int(s.stretchTarget)}</span>
              <span className={`v ${rr.gapToStretch >= 0 ? 'pill-good' : 'pill-bad'}`}>{signed(rr.gapToStretch)}</span>
            </div>
            <div className="kv">
              <span className="k">Pace vs plan</span>
              <span className="v">{rr.pace.toFixed(2)}×</span>
            </div>
          </div>
          <Formula lines={rr.calc}>
            <p className="note" style={{ marginTop: 8 }}>
              Odds per registrant <Prov k="D" />: none {pct(facts.cohortsAllRegs.none.rate)}, one {pct(facts.cohortsAllRegs.one.rate)}, both {pct(facts.cohortsAllRegs.both.rate)}{state.levers.depositEnabled ? ', adjusted for the deposit' : ''}.
            </p>
          </Formula>
        </Card>
      </div>

      <Card title="Show-up levers" caption="Stretch levers; tripwires can switch them off" sub="Example: the deposit stops if registration completion falls below 85.4% in the deposit test.">
        <div className="grid g3">
          <div className="group stack">
            <Toggle checked={state.levers.depositEnabled} onChange={(v) => update((d) => void (d.levers.depositEnabled = v), `Deposit lever ${v ? 'on' : 'off'}`)} label={<b>Refundable deposit</b>} />
            <div className="row small muted" style={{ justifyContent: 'space-between' }}>
              <span>
                No-show cut <Prov k="W" />
              </span>
              <NumInput value={Math.round(state.levers.depositNoShowCut * 100)} min={0} max={80} width={56} suffix="%" onCommit={(v) => update((d) => void (d.levers.depositNoShowCut = (v ?? 0) / 100), 'Deposit no-show cut edited')} />
            </div>
            <div className="small">
              <b>{signed(model.scenarios.live.depositLift)}</b> <span className="muted">attendees</span>
            </div>
          </div>
          <div className="group stack">
            <Toggle checked={state.levers.waitlistEnabled} onChange={(v) => update((d) => void (d.levers.waitlistEnabled = v), `Waitlist release ${v ? 'on' : 'off'}`)} label={<b>Instant waitlist release</b>} />
            <div className="row small muted" style={{ justifyContent: 'space-between' }}>
              <span>
                Recovered attendees <Prov k="A" />
              </span>
              <NumInput value={state.levers.waitlistAttendees} min={0} width={56} onCommit={(v) => update((d) => void (d.levers.waitlistAttendees = v ?? 0), 'Waitlist lever size edited')} />
            </div>
            <div className="small muted">Last edition {int(facts.finalStatus.waitlisted ?? 0)} stayed waitlisted <Prov k="D" /></div>
          </div>
          <div className="group stack">
            <Toggle checked={state.levers.idFixEnabled} onChange={(v) => update((d) => void (d.levers.idFixEnabled = v), `ID-check fix ${v ? 'on' : 'off'}`)} label={<b>QR / ID-check fix</b>} />
            <div className="small muted">
              Recovers {pct(facts.gate.idFixRecoveryRate)} of ambassador attendees <Prov k="D" />
            </div>
            <div className="small">
              <b>{signed(model.scenarios.live.idFixLift)}</b> <span className="muted">attendees · {facts.gate.ambassadorNeverVerified}/{facts.gate.ambassadorAttended} never verified</span>
            </div>
          </div>
        </div>
      </Card>

      <Card
        title="Weekly actuals"
        caption="Enter each Monday. Every edit recalculates the forecast, tripwires and fest-day sizing."
        right={
          <div className="row">
            <Segmented
              label="Columns"
              value={view}
              onChange={setView}
              options={[
                ['regs', 'Registrations'],
                ['reach', 'Spend & reach'],
              ]}
            />
            <button
              className="btn sm"
              onClick={() => {
                if (confirm('Clear all weekly registration and spend actuals? (Bet KPIs are kept.)'))
                  update((d) => {
                    for (const w of d.weekly) Object.assign(w, { regsNone: null, regsOne: null, regsBoth: null, spend: {}, identified: null, impressions: null, provenance: 'U' });
                  }, 'Cleared weekly actuals');
              }}
            >
              Clear actuals
            </button>
          </div>
        }
      >
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              {view === 'regs' ? (
                <tr>
                  <th>Week</th>
                  <th className="r">No engagement</th>
                  <th className="r">Brochure / question</th>
                  <th className="r">Both</th>
                  <th className="r">Total</th>
                  <th className="r">Plan · cum</th>
                  <th className="r">Actual · cum</th>
                  <th className="r">Variance</th>
                  <th />
                </tr>
              ) : (
                <tr>
                  <th>Week</th>
                  <th className="r">Spend ₹</th>
                  <th className="r">Identified</th>
                  <th className="r">Impressions</th>
                  <th />
                </tr>
              )}
            </thead>
            <tbody>
              {state.weekly.map((w) => {
                const r = rr.weeks[w.week - 1];
                const tot = (w.regsNone ?? 0) + (w.regsOne ?? 0) + (w.regsBoth ?? 0);
                const has = w.regsNone !== null;
                const v = r.actualCumRegs !== null && r.planCumRegs > 0 ? r.actualCumRegs / r.planCumRegs - 1 : null;
                const spend = Object.values(w.spend).reduce<number>((a, b) => a + (b ?? 0), 0);
                const future = w.week > cw;
                const set = (field: 'regsNone' | 'regsOne' | 'regsBoth' | 'identified' | 'impressions') => (val: number | null) =>
                  update((d) => {
                    const x = d.weekly.find((y) => y.week === w.week)!;
                    x[field] = val;
                    if (field.startsWith('regs') && val !== null) {
                      x.regsNone ??= 0;
                      x.regsOne ??= 0;
                      x.regsBoth ??= 0;
                    }
                    x.provenance = 'U';
                  }, `Week ${w.week} ${field} → ${val}`);
                const weekCell = (
                  <td>
                    <b>W{w.week}</b>
                    <span className="sub-cell">{fmtDate(model.weekDates[w.week - 1])}</span>
                  </td>
                );
                const srcCell = <td>{has ? <Prov k={w.provenance} /> : null}</td>;
                return view === 'regs' ? (
                  <tr key={w.week} className={w.week === cw ? 'hl' : ''} style={future ? { opacity: 0.55 } : undefined}>
                    {weekCell}
                    <td className="r"><NumInput value={w.regsNone} min={0} onCommit={set('regsNone')} width={72} /></td>
                    <td className="r"><NumInput value={w.regsOne} min={0} onCommit={set('regsOne')} width={72} /></td>
                    <td className="r"><NumInput value={w.regsBoth} min={0} onCommit={set('regsBoth')} width={64} /></td>
                    <td className="r">{has ? <b>{int(tot)}</b> : '—'}</td>
                    <td className="r muted">{int(r.planCumRegs)}</td>
                    <td className="r">{r.actualCumRegs === null ? '—' : int(r.actualCumRegs)}</td>
                    <td className={`r ${v === null ? '' : v >= 0 ? 'pill-good' : 'pill-bad'}`}>{v === null ? '—' : `${signed(v * 100, 1)}%`}</td>
                    {srcCell}
                  </tr>
                ) : (
                  <tr key={w.week} className={w.week === cw ? 'hl' : ''} style={future ? { opacity: 0.55 } : undefined}>
                    {weekCell}
                    <td className="r"><NumInput value={spend || (has ? 0 : null)} min={0} onCommit={(val) => setSpendTotal(w.week, val)} width={96} /></td>
                    <td className="r"><NumInput value={w.identified} min={0} onCommit={set('identified')} width={80} /></td>
                    <td className="r"><NumInput value={w.impressions} min={0} onCommit={set('impressions')} width={96} /></td>
                    {srcCell}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Details label="Notes">
          Plan curve = live-model registrations × last edition's cumulative registration share by week <Prov k="D" />. Weeks after the current week ({cw}) are ignored until you advance the week. A weekly spend total is split across lines by budget share.
        </Details>
      </Card>
    </>
  );
}
