// Fest-Day Room: capacity, gate lanes, QR/ID verification and Day-1/Day-2 readiness.
import { Bar as RBar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axis, barCursor, ChartLegend, NoTooltip, useChartAnim, useHover, useSeries, type SeriesDef } from '../charts';
import { useApp } from '../store';
import { Card, Formula, Num, NumInput, Prov, Stat, Toggle } from '../ui';
import { int, pct } from '../../shared/format';
import type { ReadinessItem } from '../../shared/types';
import { OWNERS } from '../../shared/seed';

export default function FestDay() {
  const { state, facts, model, update } = useApp();
  const f = model.fest;
  const fs = state.fest;
  const hours = [...new Set(facts.days.hourly.map((h) => h.hour))].sort((a, b) => a - b);
  const scale = f.forecast / Math.max(1, facts.funnel.attended);
  const hourly = hours.map((h) => ({
    hour: `${String(h).padStart(2, '0')}:00`,
    'Day 1 last year': facts.days.hourly.find((x) => x.day === 'Day 1' && x.hour === h)?.count ?? 0,
    'Day 2 last year': facts.days.hourly.find((x) => x.day === 'Day 2' && x.hour === h)?.count ?? 0,
    'Day 1 forecast': Math.round((facts.days.hourly.find((x) => x.day === 'Day 1' && x.hour === h)?.count ?? 0) * scale),
  }));
  const series = useSeries();
  const hover = useHover<string>();
  const anim = useChartAnim();
  const HOUR_DEFS: SeriesDef[] = [
    { key: 'Day 1 last year', label: 'Day 1 last year', color: 'var(--series-1)', kind: 'bar' },
    { key: 'Day 2 last year', label: 'Day 2 last year', color: 'var(--series-2)', kind: 'bar' },
    { key: 'Day 1 forecast', label: 'Day 1 forecast', color: 'var(--series-3)', kind: 'bar' },
  ];
  const peakRow = hourly.reduce((a, b) => (b['Day 1 forecast'] > a['Day 1 forecast'] ? b : a), hourly[0]);
  const hr = hourly.find((h) => h.hour === hover.active) ?? peakRow;
  const hourValues = hr ? Object.fromEntries(HOUR_DEFS.map((d) => [d.key, int(hr[d.key as keyof typeof hr] as number)])) : {};
  const setFest = (fn: (d: typeof fs) => void, note: string) => update((d) => fn(d.fest), note);
  const verifiedColor = f.qrOk ? 'var(--good)' : 'var(--critical)';

  return (
    <>
      <div className="grid g4">
        <Stat label="Busiest day" prov="A" value={<Num value={f.busiestDay} fmt={int} />} sub={`${pct(facts.days.day1Share, 0)} of ${int(f.forecast)} forecast`} info="Day 1 took this share of unique visitors last edition." />
        <Stat label="Floor area needed" prov="W" value={<Num value={f.areaNeeded} fmt={(n) => `${int(n)} m²`} />} tone={f.areaOk ? 'good' : 'bad'} toneLabel={f.areaOk ? 'Fits' : 'Too small'} sub={`Venue ${int(fs.venueAreaM2)} m²`} />
        <Stat label="Peak hour" prov="D" value={<Num value={f.peakHour} fmt={(n) => `${int(n)}/h`} />} tone={f.lanesOk ? 'good' : 'bad'} toneLabel={f.lanesOk ? 'Lanes OK' : 'Add lanes'} sub={`${f.lanesNeeded} lanes needed · ${fs.lanesPlanned} planned`} />
        <Stat label="QR passes verified" prov="S" value={<Num value={f.qrVerifiedShare} fmt={(n) => pct(n)} />} tone={f.qrOk ? 'good' : 'bad'} toneLabel={f.qrOk ? 'Above bar' : 'Below bar'} sub={`${int(f.qrVerified)} of ${int(f.qrIssued)} · bar ${pct(f.qrThreshold)}`} />
      </div>

      <div className="grid g3">
        <Card title="Capacity & lanes" caption="Sizing reruns against the live forecast">
          <table className="tbl">
            <tbody>
              <tr>
                <td>Venue floor area</td>
                <td className="r">
                  <NumInput value={fs.venueAreaM2} min={0} step={50} width={80} suffix="m²" onCommit={(v) => setFest((d) => void (d.venueAreaM2 = v ?? 0), `Venue area → ${v} m²`)} /> <Prov k="U" />
                </td>
              </tr>
              <tr>
                <td>Density</td>
                <td className="r">
                  <NumInput value={fs.densityPerM2} min={0.5} step={0.5} width={56} suffix="/m²" onCommit={(v) => setFest((d) => void (d.densityPerM2 = v ?? 2), `Density → ${v}`)} /> <Prov k="W" />
                </td>
              </tr>
              <tr>
                <td>Entry lanes planned</td>
                <td className="r">
                  <NumInput value={fs.lanesPlanned} min={1} width={56} onCommit={(v) => setFest((d) => void (d.lanesPlanned = v ?? 1), `Lanes → ${v}`)} />
                </td>
              </tr>
              <tr>
                <td>Throughput per lane</td>
                <td className="r">
                  <NumInput value={fs.lanePerHour} min={1} width={64} suffix="/h" onCommit={(v) => setFest((d) => void (d.lanePerHour = v ?? 660), `Lane throughput → ${v}`)} /> <Prov k="W" />
                </td>
              </tr>
              <tr>
                <td>Target utilisation</td>
                <td className="r">
                  <NumInput value={Math.round(fs.targetUtilization * 100)} min={10} max={100} width={56} suffix="%" onCommit={(v) => setFest((d) => void (d.targetUtilization = (v ?? 80) / 100), `Target utilisation → ${v}%`)} /> <Prov k="A" />
                </td>
              </tr>
            </tbody>
          </table>
          <Formula lines={`Busiest day = ${int(f.forecast)} × ${pct(facts.days.day1Share)} = ${int(f.busiestDay)}\nArea = ${int(f.busiestDay)} ÷ ${fs.densityPerM2} = ${int(f.areaNeeded)} m²\nPeak = busiest × ${pct(facts.days.peakShareOfDay)} (${facts.days.peakHourLabel} share) = ${int(f.peakHour)}/h\nLanes = ⌈${int(f.peakHour)} ÷ (${fs.lanePerHour} × ${fs.targetUtilization})⌉ = ${f.lanesNeeded}`} />
        </Card>

        <Card title="QR / ID check-in" caption="Pre-verified passes ÷ issued" sub={`Last edition every denied (${facts.gate.deniedEvents}) and pending (${facts.gate.pendingEvents}) check-in was an ambassador registration.`}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span className="stat-v" style={{ marginTop: 0, color: verifiedColor }}>{pct(f.qrVerifiedShare)}</span>
            <span className="small muted">bar {pct(f.qrThreshold)}</span>
          </div>
          <div className="gauge" style={{ margin: '10px 0 16px' }} role="img" aria-label={`${pct(f.qrVerifiedShare)} verified vs ${pct(f.qrThreshold)} threshold`}>
            <div className="gauge-fill" style={{ transform: `scaleX(${Math.min(1, f.qrVerifiedShare)})`, background: verifiedColor }} />
            <div className="thr" style={{ left: `${f.qrThreshold * 100}%` }} title={`Threshold ${pct(f.qrThreshold)}`} />
          </div>
          <table className="tbl">
            <tbody>
              <tr>
                <td>QR passes issued</td>
                <td className="r">
                  <NumInput value={fs.qrPassesIssued} min={0} width={72} onCommit={(v) => setFest((d) => void (d.qrPassesIssued = v ?? 0), `QR passes issued → ${v}`)} />
                </td>
              </tr>
              <tr>
                <td>ID desk staffed</td>
                <td className="r">
                  <Toggle checked={fs.idDeskStaffed} onChange={(v) => setFest((d) => void (d.idDeskStaffed = v), `ID desk staffed → ${v}`)} label={fs.idDeskStaffed ? 'Yes' : 'No'} />
                </td>
              </tr>
              <tr>
                <td>Last edition gate</td>
                <td className="r small">
                  {int(facts.gate.attemptedPeople)} tried · {int(facts.gate.verifiedPeople)} verified · {int(facts.gate.neverVerified)} never
                </td>
              </tr>
              <tr>
                <td>Manual vs scanner admissions</td>
                <td className="r small">
                  {int(facts.gate.manualAdmissions)} / {int(facts.gate.scannerAdmissions)}
                </td>
              </tr>
            </tbody>
          </table>
          {!f.qrOk && (
            <div className="alert alert-warning small" style={{ marginTop: 12 }}>
              <span className="ic">▲</span>
              <div>Below the bar: staff the ID desk and push pre-verification.</div>
            </div>
          )}
        </Card>

        <Card title="Readiness" caption={`${f.readinessDone} of ${f.readinessTotal} done · Day 1 / Day 2 operations`}>
          {fs.readiness.map((r) => (
            <div key={r.id} className={`check ${r.done ? 'done' : ''}`}>
              <input type="checkbox" checked={r.done} onChange={(e) => setFest((d) => void (d.readiness.find((x) => x.id === r.id)!.done = e.target.checked), `Readiness "${r.item}" → ${e.target.checked ? 'done' : 'open'}`)} />
              <span className="chip">{r.day}</span>
              <span className="item small" style={{ flex: 1 }}>
                {r.item}
              </span>
              <select value={r.owner} onChange={(e) => setFest((d) => void (d.readiness.find((x) => x.id === r.id)!.owner = e.target.value), `Readiness owner → ${e.target.value}`)} aria-label="Owner" style={{ maxWidth: 130 }}>
                {OWNERS.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </div>
          ))}
          <button
            className="btn sm ghost"
            style={{ marginTop: 10 }}
            onClick={() => {
              const item = prompt('New readiness item');
              if (!item) return;
              setFest((d) => void d.readiness.push({ id: `R${Date.now()}`, day: 'Both' as ReadinessItem['day'], item, owner: OWNERS[0], done: false }), `Added readiness item "${item}"`);
            }}
          >
            + Add item
          </button>
        </Card>
      </div>

      <Card title="Arrivals by hour" caption={`Last edition peak ${facts.days.peakHourLabel} · ${int(facts.days.peakHourCount)} admissions`} sub={`Verified admissions last edition (dataset), and Day 1 scaled to the forecast (×${scale.toFixed(2)}). Day 1 ${int(facts.days.day1)}, Day 2 ${int(facts.days.day2)} unique visitors; ${int(facts.days.both)} came both days.`}>
        <ChartLegend defs={HOUR_DEFS} ctl={series} values={hourValues} title={hr ? `${hr.hour}${hover.active ? '' : ' · peak'}` : ''} />
        <div className="chart-box" style={{ height: 260 }}>
          <ResponsiveContainer>
            <BarChart data={hourly} margin={{ top: 6, right: 12, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%" {...hover.handlers}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="hour" {...axis} interval="preserveStartEnd" minTickGap={18} />
              <YAxis {...axis} width={44} tickCount={5} allowDecimals={false} />
              <Tooltip content={<NoTooltip />} cursor={barCursor} />
              {HOUR_DEFS.map((d) => (
                <RBar key={d.key} {...anim} dataKey={d.key} fill={d.color} fillOpacity={series.fade(d.key)} hide={series.isHidden(d.key)} radius={[4, 4, 0, 0]} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </>
  );
}
