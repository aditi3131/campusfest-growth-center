// 1. Measure + 2. Diagnose: headline KPIs, funnel, alerts, channel/audience breakdown.
import { useState } from 'react';
import { useApp } from '../store';
import { Card, Stat, Prov, Bar, LightBadge, Details, Segmented, Num } from '../ui';
import { inr, int, pct, signed, lakh } from '../../shared/format';

const ALERT_ICON = { critical: '!', warning: '▲', good: '✓', info: 'i' } as const;

export default function Overview({ go }: { go: (tab: string) => void }) {
  const { state, facts, model } = useApp();
  const [chView, setChView] = useState<'last' | 'plan'>('last');
  const s = state.settings;
  const rr = model.runRate;
  const sc = model.scenarios;
  const planToDate = rr.planCumRegsToDate;
  const variance = planToDate ? rr.cumRegs / planToDate - 1 : 0;
  const actualProv = state.weekly.some((w) => w.provenance === 'U' && w.regsNone !== null) ? 'U' : 'S';
  const funnelSteps = ['impressions', 'identified', 'registered', 'attended'] as const;
  const maxF = { impressions: Math.max(sc.lastEdition.impressions, sc.stretch.impressions), identified: Math.max(sc.lastEdition.identified, sc.stretch.identified), registered: Math.max(sc.lastEdition.registered, sc.stretch.registered), attended: Math.max(sc.lastEdition.attended, sc.stretch.attended, s.stretchTarget) };
  const fmtStep = (k: (typeof funnelSteps)[number], v: number) => (k === 'impressions' ? lakh(v) : int(v));
  const alerts = model.alerts;

  return (
    <>
      <div className="grid g6">
        <Stat
          label="Run-rate forecast"
          prov={actualProv}
          value={<Num value={rr.forecast} fmt={int} />}
          tone={rr.forecast >= s.stretchTarget ? 'good' : rr.forecast >= s.baseTarget ? 'warn' : 'bad'}
          toneLabel={rr.forecast >= s.stretchTarget ? 'Stretch' : rr.forecast >= s.baseTarget ? 'Above base' : 'Below base'}
          sub={`${signed(rr.gapToStretch)} vs stretch ${int(s.stretchTarget)}`}
          info="Monday north star: expected attendees from registrations so far, plus remaining weeks at the current pace, lever extras and walk-ins."
        />
        <Stat label="Live model" prov="A" value={<Num value={sc.live.attended} fmt={int} />} sub={`Plan stretch ${int(sc.stretch.attended)}`} info="The channel model with every logged KPI, decision and budget edit applied." />
        <Stat label={`Registrations · wk 1–${rr.lastActualWeek || 0}`} prov={actualProv} value={<Num value={rr.cumRegs} fmt={int} />} tone={variance >= 0 ? 'good' : variance > -0.1 ? 'warn' : 'bad'} toneLabel={`${signed(variance * 100, 1)}%`} sub={`Plan ${int(planToDate)} · pace ${rr.pace.toFixed(2)}×`} />
        <Stat label="Show-up" prov="A" value={<Num value={sc.live.showUp} fmt={(n) => pct(n)} />} sub={`Last edition ${pct(facts.funnel.showUp)}`} />
        <Stat label="₹ per attendee" prov="A" value={<Num value={sc.live.costPerAttendee} fmt={(n) => inr(n)} />} sub={`Last edition ${inr(facts.funnel.costPerAttendee)}`} />
        <Stat
          label="Budget burn"
          prov={actualProv}
          value={<Num value={model.budget.burnPct} fmt={(n) => pct(n, 0)} />}
          tone={model.budget.overCap ? 'bad' : model.budget.spentToDate > model.budget.plannedBurnToDate * 1.15 ? 'warn' : undefined}
          toneLabel={model.budget.overCap ? 'Over cap' : 'Ahead of plan'}
          sub={`${inr(model.budget.spentToDate, { compact: true })} spent · ${inr(model.budget.reserveAvailable, { compact: true })} reserve`}
        />
      </div>

      <div className="grid g3">
        <Card title="Funnel" caption="Reach → attendance, last edition vs this plan" className="span2" sub="Last edition is computed from the deduplicated dataset. Base, Stretch and Live come from the channel model.">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th />
                  <th className="r">Last edition <Prov k="D" /></th>
                  <th className="r">Base</th>
                  <th className="r">Stretch</th>
                  <th className="r">Live</th>
                  <th style={{ width: '26%' }} className="hide-sm" />
                </tr>
              </thead>
              <tbody>
                {funnelSteps.map((k) => (
                  <tr key={k}>
                    <td style={{ textTransform: 'capitalize' }}>{k}</td>
                    <td className="r">{fmtStep(k, sc.lastEdition[k])}</td>
                    <td className="r muted">{fmtStep(k, sc.base[k])}</td>
                    <td className="r muted">{fmtStep(k, sc.stretch[k])}</td>
                    <td className="r">
                      <b>{fmtStep(k, sc.live[k])}</b>
                    </td>
                    <td className="hide-sm">
                      <Bar value={sc.live[k]} max={maxF[k]} marker={sc.lastEdition[k]} label={`Bar = live · marker = last edition ${int(sc.lastEdition[k])}`} />
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>Show-up</td>
                  <td className="r">{pct(sc.lastEdition.showUp)}</td>
                  <td className="r muted">{pct(sc.base.showUp)}</td>
                  <td className="r muted">{pct(sc.stretch.showUp)}</td>
                  <td className="r">
                    <b>{pct(sc.live.showUp)}</b>
                  </td>
                  <td className="hide-sm" />
                </tr>
                <tr>
                  <td>₹ / attendee</td>
                  <td className="r">{inr(sc.lastEdition.costPerAttendee)}</td>
                  <td className="r muted">{inr(sc.base.costPerAttendee)}</td>
                  <td className="r muted">{inr(sc.stretch.costPerAttendee)}</td>
                  <td className="r">
                    <b>{inr(sc.live.costPerAttendee)}</b>
                  </td>
                  <td className="hide-sm" />
                </tr>
              </tbody>
            </table>
          </div>
          <Details label="Method">
            <p className="note">
              Last edition: {int(facts.funnel.attended)} attendees vs a {int(s.lastEditionTarget)} target, {int(facts.funnel.walkIns)} of them walk-ins. Impressions are anonymous events, not people.
            </p>
            <div className="calc" style={{ marginTop: 8 }}>
              {`Base = Σ min(budget ÷ last-year ₹/reg, ceiling) × channel show-up + walk-ins\nStretch = Base + Show-up Engine (deposit −25% no-shows, waitlist release) + ID-check fix\nShow-up = (attended − walk-ins) ÷ registered\nLive levers: deposit ${signed(sc.live.depositLift)} · waitlist ${signed(sc.live.waitlistLift)} · ID fix ${signed(sc.live.idFixLift)}\nStatus quo at full cap: ${int(sc.statusQuo.attended)} attendees`}
            </div>
          </Details>
        </Card>

        <Card title="Bottlenecks" caption={`${alerts.length} live alert${alerts.length === 1 ? '' : 's'}`} right={<button className="btn sm ghost" onClick={() => go('tripwires')}>Tripwires</button>}>
          <div className="alert-list">
            {alerts.slice(0, 5).map((a, i) => (
              <div key={i} className={`alert-row ${a.severity}`}>
                <span className="ic" aria-label={a.severity}>{ALERT_ICON[a.severity]}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="a-title">{a.title}</div>
                  <div className="a-area">{a.area}</div>
                </div>
              </div>
            ))}
            {!alerts.length && <div className="empty">No alerts. Everything is on plan.</div>}
          </div>
          {alerts.length > 0 && (
            <Details label={alerts.length > 5 ? `All ${alerts.length} alerts with details` : 'Details'}>
              <div className="stack">
                {alerts.map((a, i) => (
                  <div key={i}>
                    <b style={{ color: 'var(--text)' }}>{a.title}</b>
                    <div className="tiny">{a.detail}</div>
                  </div>
                ))}
              </div>
            </Details>
          )}
        </Card>
      </div>

      <Card
        title="Channels & audiences"
        caption="Attribution = campaign recorded on the registration"
        right={
          <>
            <Segmented
              label="Channel view"
              value={chView}
              onChange={setChView}
              options={[
                ['last', 'Last edition'],
                ['plan', 'This plan'],
              ]}
            />
            <button className="btn sm ghost" onClick={() => go('budget')}>
              Edit budgets
            </button>
          </>
        }
      >
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              {chView === 'last' ? (
                <tr>
                  <th>Audience</th>
                  <th className="r">Spend <Prov k="D" /></th>
                  <th className="r">Registered</th>
                  <th className="r">Show-up</th>
                  <th className="r">₹ / reg</th>
                  <th className="r">₹ / attendee</th>
                  <th className="r">Lead → attend</th>
                  <th>Diagnosis</th>
                </tr>
              ) : (
                <tr>
                  <th>Audience</th>
                  <th className="r">Plan ₹ <Prov k="A" /></th>
                  <th className="r">Plan regs</th>
                  <th className="r">Plan attendees</th>
                  <th className="r">₹ / attendee</th>
                  <th>Diagnosis</th>
                </tr>
              )}
            </thead>
            <tbody>
              {facts.channels.map((c) => {
                const p = model.channels.find((x) => x.key === c.key)!;
                const diag = c.showUp < 0.6 ? 'Show-up bottleneck' : c.gateNeverVerified > 0 ? `${c.gateNeverVerified} lost at gate` : p.budget > 0 && !p.budgetLimited ? 'At demand cap' : p.budget === 0 ? 'Paused' : 'Budget-limited';
                const bad = diag === 'Show-up bottleneck' || diag.includes('gate');
                const who = (
                  <td>
                    <b>{c.label}</b>
                    <span className="sub-cell">{c.owner}</span>
                  </td>
                );
                const diagCell = (
                  <td>
                    <span className={`chip ${bad ? 'bad' : ''}`}>{diag}</span>
                  </td>
                );
                return chView === 'last' ? (
                  <tr key={c.key}>
                    {who}
                    <td className="r">{inr(c.spend, { compact: true })}</td>
                    <td className="r">{int(c.registered)}</td>
                    <td className="r">{pct(c.showUp)}</td>
                    <td className="r">{inr(c.costPerReg)}</td>
                    <td className="r">
                      <b>{inr(c.costPerAttendee)}</b>
                    </td>
                    <td className="r">{pct(c.leadToAttend, 0)}</td>
                    {diagCell}
                  </tr>
                ) : (
                  <tr key={c.key}>
                    {who}
                    <td className="r">{inr(p.budget, { compact: true })}</td>
                    <td className="r">{int(p.regs)}</td>
                    <td className="r">
                      <b>{int(p.attendees)}</b>
                    </td>
                    <td className="r">{p.budget ? inr(p.costPerAttendee) : '—'}</td>
                    {diagCell}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              {chView === 'last' ? (
                <tr>
                  <td>Total · +{int(facts.funnel.walkIns)} walk-ins</td>
                  <td className="r">{inr(facts.funnel.spend, { compact: true })}</td>
                  <td className="r">{int(facts.funnel.registered)}</td>
                  <td className="r">{pct(facts.funnel.showUp)}</td>
                  <td className="r">{inr(facts.funnel.spend / facts.funnel.registered)}</td>
                  <td className="r">{inr(facts.funnel.costPerAttendee)}</td>
                  <td className="r">{pct(facts.funnel.attended / facts.funnel.identified, 0)}</td>
                  <td />
                </tr>
              ) : (
                <tr>
                  <td>Total</td>
                  <td className="r">{inr(model.budget.allocated, { compact: true })}</td>
                  <td className="r">{int(sc.live.registered)}</td>
                  <td className="r">{int(sc.live.channelAttendees)}</td>
                  <td className="r">{inr(sc.live.costPerAttendee)}</td>
                  <td />
                </tr>
              )}
            </tfoot>
          </table>
        </div>
      </Card>

      <div className="grid g2">
        <Card title="Five bets" caption={`Week ${s.currentWeek} lights`} right={<button className="btn sm ghost" onClick={() => go('tripwires')}>Open</button>}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Bet</th>
                <th>Light</th>
                <th className="r">Plan</th>
                <th className="r">Live</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {model.bets.map((b) => (
                <tr key={b.bet.id}>
                  <td>
                    <b>{b.bet.name}</b>
                    <span className="sub-cell">{b.bet.owner}</span>
                  </td>
                  <td>
                    <LightBadge light={b.tripwire.light} provisional={b.tripwire.provisional} />
                  </td>
                  <td className="r muted">{signed(b.contributionPlan)}</td>
                  <td className="r">
                    <b>{signed(b.contributionLive)}</b>
                  </td>
                  <td className="small">{b.bet.decision}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Engagement cohorts" caption="Confirmed registrants, last edition" sub="Used as forecast odds. Engaged people self-select, so this is correlation, not cause.">
          <table className="tbl">
            <thead>
              <tr>
                <th>Cohort</th>
                <th className="r">People <Prov k="D" /></th>
                <th className="r">Show-up</th>
                <th style={{ width: '38%' }} />
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['No engagement', facts.cohortsConfirmed.none],
                  ['Brochure or question', facts.cohortsConfirmed.one],
                  ['Both', facts.cohortsConfirmed.both],
                ] as const
              ).map(([l, c]) => (
                <tr key={l}>
                  <td>{l}</td>
                  <td className="r">{int(c.n)}</td>
                  <td className="r">
                    <b>{pct(c.rate)}</b>
                  </td>
                  <td>
                    <Bar value={c.rate} max={1} tone="series3" label={`${int(c.attended)} of ${int(c.n)} attended`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Details label="Notes">
            Email: {pct(facts.email.openRate, 0)} opened, but openers showed up at {pct(facts.email.openedShowUp)} vs {pct(facts.email.noEmailShowUp)} for people never emailed, so no lift. The Hub bet needs a randomized test to prove cause.
          </Details>
        </Card>
      </div>
    </>
  );
}
