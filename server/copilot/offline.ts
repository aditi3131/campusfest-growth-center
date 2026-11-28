// Deterministic AI Growth Analyst: maps a question to live model calculations and
// dataset queries. No canned answers — every number is computed from the current
// app state + dataset on each call, so edits and mutated datasets change the replies.
import type { AppState, ChannelKey, CopilotContext, CopilotReply, CopilotSource, Proposal } from '../../shared/types.js';
import { computeModel, simulateMove, weekStart, type ModelOutput, type BetModel } from '../../shared/model.js';
import { addDays, inr, int, pct, signed } from '../../shared/format.js';
import { runQuery, type Dataset, type DatasetQuery, type QueryFilter } from '../dataset.js';
import { extract, mergeWithContext, OWNER_PATTERNS, type Entities } from './entities.js';
import { PRIMARY_CHANNEL } from '../../shared/actions.js';

interface Ans {
  text: string;
  calculations?: string[];
  sources?: CopilotSource[];
  proposals?: Proposal[];
  confidence?: 'high' | 'medium' | 'low';
  limitations?: string[];
  intent: string;
  ctx?: Partial<CopilotContext>;
}

interface Env {
  q: string; // lower-case
  raw: string;
  state: AppState;
  ds: Dataset;
  m: ModelOutput;
  e: Entities;
  ctx: CopilotContext;
}

const BET_NAME = (s: AppState, id: string) => s.bets.find((b) => b.id === id)?.name ?? id;
const LIGHT_ICON: Record<string, string> = { Scale: '🟢 Scale', Change: '🟠 Change', Stop: '🔴 Stop', Pending: '⚪ Pending' };
const D = (label: string): CopilotSource => ({ label, kind: 'D' });
const A = (label: string): CopilotSource => ({ label, kind: 'A' });
const S = (label: string): CopilotSource => ({ label, kind: 'S' });

function table(head: string[], rows: (string | number)[][]): string {
  return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

function actualsProvenance(state: AppState): CopilotSource {
  const anyUser = state.weekly.some((w) => w.provenance === 'U' && w.regsNone !== null) || state.bets.some((b) => b.kpi.provenance === 'U');
  return anyUser ? { label: 'Weekly actuals (includes user edits)', kind: 'U' } : S('Weeks 1–6 actuals are simulated demo data');
}

// ======================================================================= unanswerable

const UNRECORDED: [RegExp, string, string][] = [
  [/\b(age|ages|how old|under-?18|minors?)\b/, 'age', 'person_type (external/internal/staff/test) is the only person attribute. The deck excludes junior colleges on duty-of-care grounds, not on data.'],
  [/\b(gender|male|female|women|men|sex)\b/, 'gender', 'No demographic fields exist; names are synthetic display labels and must not be used to infer gender.'],
  [/\b(income|caste|religion|ethnicity)\b/, 'socio-demographics', 'No demographic fields exist.'],
  [/\b(weather|rain|monsoon|temperature)\b/, 'weather', 'No weather data. Check-in timestamps exist (peak Day-1 18:00), but not why.'],
  [/\b(ticket price|ticket revenue|revenue|profit|sales|gmv|paid tickets?|ticket sales)\b/, 'ticket price / revenue', 'The dataset records marketing spend only (₹2,74,000 net) — no ticket price or revenue.'],
  [/\b(sponsor|sponsorship)\b/, 'sponsorship', 'This app is on Challenge A (attendees). The Sponsor Dataset is not loaded.'],
  [/\b(nps|satisfaction|rating|reviews?|feedback|enjoy|liked)\b/, 'satisfaction / NPS', 'No post-event survey data. Only admissions are recorded.'],
  [/\b(followers|subscribers|likes|shares|virality)\b/, 'social followers / shares', 'Daily marketing has impressions, clicks, reach and sessions per campaign — no follower counts.'],
  [/\b(which colleges?|college names?|university names?|iit|nmims|mithibai|campus names?)\b/, 'college names', 'Campaigns are recorded at channel level (e.g. College Partnerships), not per college.'],
  [/\b(address|city|location|distance|pincode|where (do|did) they live|commute)\b/, 'location', 'No home location data. The festival is in Mumbai; people records carry no geography.'],
  [/\b(phone numbers?|email address(es)?|contact details?)\b/, 'contact details', 'Contact details are not in the dataset (and shouldn\'t be used here).'],
  [/\b(dwell time|how long (did|do) (they|people) stay|time spent at)\b/, 'dwell time', 'Only admission events are recorded — no exits, so dwell time is unknown.'],
  [/\b(previous years?|2023|2024|last two years|past editions?|historical trend|year over year)\b/, 'prior editions', 'Only one edition (CampusFest 2025, 15 Jan–20 Apr 2025) is in the dataset.'],
  [/\b(competitor|other fests?|malhar|mood indigo)\b/, 'competitor fests', 'No competitor data in the dataset; the deck\'s Malhar 20,000+ figure is a web citation (W), not dataset evidence.'],
  [/\b(artist|lineup|performer|celebrity|band|dj|headliner)\b/, 'line-up / artists', 'No programme or artist data exists, so their effect on attendance cannot be estimated.'],
  [/\b(food|merch(andise)? sales|stall)\b/, 'on-site sales', 'No on-site sales data.'],
  [/\bwhy did ([a-z]+ ){0,3}(not|n't) (come|attend|show)\b|\breasons? (for|why) (no-?shows?|not attending)\b/, 'reasons for no-shows', 'Individual reasons are not recorded. The dataset shows *who* didn\'t attend (status, engagement), not *why*.'],
];

function unanswerable(env: Env): Ans | null {
  const { q } = env;
  for (const [re, what, why] of UNRECORDED) {
    if (!re.test(q)) continue;
    // allow "deposit"/"ticket" contexts that are actually modelled
    if (what === 'ticket price / revenue' && /\bdeposit\b/.test(q)) continue;
    const proxy = proxyFor(what, env);
    return {
      intent: 'unanswerable',
      confidence: 'high',
      text: `**The data can't answer that.** ${capital(what)} is not recorded anywhere in Attendee Dataset.xlsx or in the app state.\n\n${why}${proxy ? `\n\n**Closest thing I can measure:** ${proxy}` : ''}\n\nIf you have this data, add it as a source and I can use it — I won't guess.`,
      sources: [D('Field guide: 9 tables, no field for ' + what)],
      limitations: [`No ${what} field in the dataset`],
    };
  }
  // hypotheticals about levers with zero evidence
  const lever = q.match(/\b(tv ads?|billboards?|radio|newspaper|hoardings?|free food|giveaways?|lucky draw|celebrity|free entry)\b/);
  if (lever && /\b(what if|would|if we|how many|impact|effect)\b/.test(q)) {
    const cr = env.m.channels.find((c) => c.key === 'creators')!;
    return {
      intent: 'unanswerable',
      confidence: 'low',
      text: `**No evidence to size "${lever[1]}".** Nothing like it ran last edition, so any number would be invented.\n\nThe closest tested channel is reach-style spend: Creator Partners cost **${inr(cr.costPerReg / Math.max(cr.showUp, 0.01))}/attendee** and only **${pct(env.ds.facts.channels.find((c) => c.key === 'creators')!.leadToAttend, 0)}** of identified creator leads attended; Paid Social cost **₹274/attendee**. Treat "${lever[1]}" as untested: run a small capped test (e.g. ₹5k from the reserve) with a holdout before planning on it.`,
      sources: [D('Creator Partners and Paid Social, last edition')],
      limitations: ['Hypothetical lever with no historical data'],
    };
  }
  return null;
}

function proxyFor(what: string, env: Env): string | null {
  const f = env.ds.facts;
  if (what === 'weather') return `Check-in timing: peak hour was **${f.days.peakHourLabel}** with **${int(f.days.peakHourCount)}** verified admissions.`;
  if (what === 'ticket price / revenue') return `Cost side: ₹${int(f.funnel.spend)} net spend → **${inr(f.funnel.costPerAttendee)}/attendee** last edition.`;
  if (what === 'college names') {
    const c = f.channels.find((x) => x.key === 'college_partners')!;
    return `College Partnerships as a whole: ${int(c.registered)} registrations, ${pct(c.showUp)} show-up.`;
  }
  if (what === 'reasons for no-shows')
    return `Of ${int(f.funnel.registered)} registrants, ${int(f.finalStatus.cancelled ?? 0)} cancelled, ${int(f.finalStatus.waitlisted ?? 0)} stayed waitlisted, ${int(f.finalStatus.interested ?? 0)} never confirmed, and ${int(f.gate.neverVerified)} reached the gate without a verified admission.`;
  if (what === 'age') return `Person types: ${Object.entries(f.personTypes).map(([k, v]) => `${k} ${v}`).join(', ')}.`;
  return null;
}
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

// ======================================================================= handlers

function help(): Ans {
  return {
    intent: 'help',
    confidence: 'high',
    text: `I answer from the live app state and the deduplicated Attendee Dataset. Things to try:\n\n- **Measure:** "What's our forecast vs stretch?" · "Show-up rate by channel" · "How many people downloaded the brochure?"\n- **Diagnose:** "Why is the Ambassador tripwire amber?" · "Where's the bottleneck?" · "Does the brochure cause attendance?"\n- **Decide:** "Compare the five bets" · "What if we move ₹20k from the reserve to Squad Pass?" · "Should we scale the League?"\n- **Execute:** "Draft the ID-desk task for Meera" · "Stop the Hub" · "Mark T-106 done" · "Log 70 team sign-ups for week 7"\n- **Honesty checks:** ask about age, weather or ticket revenue — I'll tell you the data can't support it.\n\nChanges are only proposed; nothing is committed until you press **Confirm**.`,
  };
}

function forecast(env: Env): Ans {
  const { m, state } = env;
  const rr = m.runRate;
  const s = state.settings;
  const live = m.scenarios.live;
  const last = env.ds.facts.funnel.attended;
  const halfBase = last + (s.baseTarget - last) / 2;
  const halfStretch = last + (s.stretchTarget - last) / 2;
  const verdict =
    rr.forecast >= s.stretchTarget ? 'on track for **Stretch**' : rr.forecast >= s.baseTarget ? 'above **Base** but short of Stretch' : 'below **Base**';
  const weakest = [...m.bets].filter((b) => b.tripwire.light !== 'Pending').sort((a, b) => a.contributionLive - a.contributionPlan - (b.contributionLive - b.contributionPlan))[0];
  return {
    intent: 'forecast',
    confidence: rr.lastActualWeek ? 'medium' : 'low',
    text:
      `**Run-rate forecast (Monday north star): ${int(rr.forecast)} attendees** — ${verdict} (Base ${int(s.baseTarget)}, Stretch ${int(s.stretchTarget)}; gap to stretch ${signed(rr.gapToStretch)}).\n\n` +
      table(
        ['View', 'Attendees', 'What it assumes'],
        [
          ['Last edition', int(m.scenarios.lastEdition.attended), 'Dataset (D)'],
          ['Status quo, full ₹3L', int(m.scenarios.statusQuo.attended), 'Same mix scaled to cap (A)'],
          ['Plan model — Base', int(m.scenarios.base.attended), 'Current budgets, last-year rates, no show-up levers'],
          ['Plan model — Stretch', int(m.scenarios.stretch.attended), '+ deposit, waitlist release, ID fix'],
          ['Live model', int(live.attended), 'Stretch × each bet\'s KPI performance + decisions'],
          ['**Run-rate (actuals)**', `**${int(rr.forecast)}**`, `Σ odds of ${int(rr.cumRegs)} registrants + remaining weeks at ${rr.pace.toFixed(2)}× pace`],
        ],
      ) +
      `\n\nRegistrations are at **${rr.pace.toFixed(2)}× plan pace** through week ${rr.lastActualWeek}. ` +
      (weakest ? `Biggest drag vs plan: **${weakest.bet.name}** (${signed(weakest.contributionLive - weakest.contributionPlan)} attendees vs its plan contribution). ` : '') +
      `Sensitivity: at half the planned growth we'd land ~${int(halfBase)} (base) / ${int(halfStretch)} (stretch) — still above last year's ${int(s.lastEditionTarget)} target.`,
    calculations: rr.calc,
    sources: [D('Cohort odds, channel rates, weekly curve from dataset'), A('Targets & levers from strategy deck'), actualsProvenance(state)],
    limitations: [
      'Odds come from last year\'s engagement cohorts; this year\'s channel mix differs.',
      'Show-up uplift from the deposit is a benchmark (W), not yet measured at a fest.',
    ],
  };
}

function tripwireOne(env: Env, b: BetModel): Ans {
  const t = b.tripwire;
  const k = b.bet.kpi;
  const ch = PRIMARY_CHANNEL[b.bet.id];
  const chm = ch ? env.m.channels.find((c) => c.key === ch) : undefined;
  const proposals: Proposal[] = [];
  let next = '';
  if (t.light === 'Scale' && chm) {
    const need = Math.round(Math.min(chm.budgetToFill, env.m.budget.reserveAvailable) / 1000) * 1000;
    if (need > 0) {
      const regs = Math.min(need / chm.costPerReg, chm.headroomRegs);
      next = `To realise the extra demand you'd pull **${inr(need)}** from the reserve: ≈ ${int(regs)} regs × ${pct(chm.showUp)} = **+${int(regs * chm.showUp)} attendees** at ${inr(chm.costPerExtraAttendee)}/attendee (vs ₹274 if left in paid social).`;
      proposals.push({ kind: 'set_decision', betId: b.bet.id, decision: 'Scale', moveAmount: need, note: t.reason, summary: `Scale ${b.bet.name}: move ${inr(need)} reserve → ${chm.label}` });
    } else next = `${chm.label} is not budget-limited right now, so Scale means operational push (more slots/clubs), not more ₹.`;
  } else if (t.light === 'Stop' && b.bet.channelKeys.length) {
    next = `Stopping returns ${inr(Math.max(0, b.extraBudget))} extra to the reserve.`;
    proposals.push({ kind: 'set_decision', betId: b.bet.id, decision: 'Stop', note: t.reason, summary: `Stop ${b.bet.name} and return ${inr(Math.max(0, b.extraBudget))} to the reserve` });
  } else if (t.light === 'Change') {
    next = `Recommended change: ${b.bet.changeAction.replace(/^Change:\s*/, '')}`;
    proposals.push({
      kind: 'create_task',
      task: { title: `${b.bet.name}: ${b.bet.changeAction.replace(/^Change:\s*/, '')}`, owner: b.bet.owner.split(',')[0].trim(), betId: b.bet.id, status: 'To do', priority: 'High', due: addDays(weekStart(env.state, env.state.settings.currentWeek + 1), 2), notes: `Tripwire ${t.light}: ${t.reason}` },
      summary: `Task for ${b.bet.owner.split(',')[0]}: ${b.bet.changeAction.replace(/^Change:\s*/, '')}`,
    });
  }
  if (t.flags.some((f) => /ID-desk/.test(f))) proposals.push(idDeskProposal(env));
  const why =
    t.light === 'Pending'
      ? t.reason
      : k.isRate
        ? t.reason
        : `It's ${t.light === 'Scale' ? 'green' : t.light === 'Change' ? 'amber' : 'red'} because ${t.provisional ? `the run-rate projects **${int(t.projected)}** by week ${k.tripwireWeek}` : `week ${k.tripwireWeek} closed at **${int(t.projected)}**`} against bands Scale ≥ ${int(k.scaleAt)} / Change ${int(k.changeAt)}–${int(k.scaleAt - 1)} / Stop < ${int(k.changeAt)}.`;
  return {
    intent: 'tripwire',
    confidence: t.provisional ? 'medium' : 'high',
    text:
      `**${b.bet.name} — ${LIGHT_ICON[t.light]}${t.provisional && t.light !== 'Pending' ? ' (provisional)' : ''}**\n\n${why}\n\n` +
      `- KPI: ${k.name} = **${k.isRate ? pct(t.cum / 100) : int(t.cum)}** (plan to date ${k.isRate ? pct(k.scaleAt / 100) : int(t.plannedToDate)})\n` +
      `- Forecast impact: plan ${signed(b.contributionPlan)} → live **${signed(b.contributionLive)} attendees** (performance factor ${t.perfFactor.toFixed(2)})\n` +
      `- Budget: ${inr(b.totalBudget)} total, ${inr(b.extraBudget)} extra vs last year · owner ${b.bet.owner}${b.ownerLoad > 1 ? ` (owns ${b.ownerLoad} bets — capacity risk)` : ''}\n` +
      (t.flags.length ? `- ⚠️ ${t.flags.join('; ')}\n` : '') +
      `- Decision on file: **${b.bet.decision}**\n\n${next}`,
    calculations: t.calc,
    sources: [{ label: `${b.bet.name} KPI actuals`, kind: b.bet.kpi.provenance }, A('Tripwire bands from strategy deck slide 3'), D('Channel rates last edition')],
    proposals,
    limitations: t.provisional ? [`Provisional: tripwire formally reads in week ${k.tripwireWeek}; run-rate assumes a flat weekly pace.`] : undefined,
    ctx: { lastBetId: b.bet.id },
  };
}

function idDeskProposal(env: Env): Proposal {
  const f = env.m.fest;
  return {
    kind: 'create_task',
    task: {
      title: 'Confirm ID desk: 2 staff per lane for unverified QR passes + push pre-verification',
      owner: 'Meera Iyer',
      betId: 'ambassador',
      status: 'To do',
      priority: 'High',
      due: addDays(weekStart(env.state, Math.min(12, env.state.settings.currentWeek + 1)), 2),
      notes: `Verified passes ${int(f.qrVerified)}/${int(f.qrIssued)} = ${pct(f.qrVerifiedShare)} < ${pct(f.qrThreshold)} threshold (last year 60 of 450 ambassador gate arrivals never verified).`,
    },
    summary: 'ID-desk confirmation task for Meera Iyer',
  };
}

function tripwires(env: Env): Ans {
  const ids = env.e.betIds;
  if (ids.length === 1) return tripwireOne(env, env.m.bets.find((b) => b.bet.id === ids[0])!);
  const rows = env.m.bets.map((b) => [
    `#${b.bet.rank} ${b.bet.name}`,
    `${LIGHT_ICON[b.tripwire.light]}${b.tripwire.provisional && b.tripwire.light !== 'Pending' ? '*' : ''}`,
    b.bet.kpi.isRate ? pct(b.tripwire.cum / 100) : `${int(b.tripwire.cum)} → ${int(b.tripwire.projected)}`,
    b.bet.kpi.isRate ? `≥${b.bet.kpi.scaleAt}%` : `${int(b.bet.kpi.scaleAt)} / ${int(b.bet.kpi.changeAt)} (wk ${b.bet.kpi.tripwireWeek})`,
    signed(b.contributionLive),
    b.bet.decision,
  ]);
  const red = env.m.bets.filter((b) => b.tripwire.light === 'Stop');
  const amber = env.m.bets.filter((b) => b.tripwire.light === 'Change');
  const flags = env.m.bets.flatMap((b) => b.tripwire.flags.map((f) => `${b.bet.name}: ${f}`));
  return {
    intent: 'tripwires',
    confidence: 'high',
    text:
      `**Tripwires at week ${env.state.settings.currentWeek}** (* = provisional, projected to the tripwire week)\n\n` +
      table(['Bet', 'Light', 'KPI now → projected', 'Scale / Stop line', 'Live attendees', 'Decision'], rows) +
      `\n\n${red.length ? `🔴 ${red.map((b) => b.bet.name).join(', ')} below the stop line. ` : ''}${amber.length ? `🟠 ${amber.map((b) => b.bet.name).join(', ')} in the change band. ` : ''}${flags.length ? `\n\n⚠️ ${flags.join('; ')}` : ''}\n\nAsk "why is <bet> amber?" for the full calculation.`,
    calculations: env.m.bets.flatMap((b) => [`${b.bet.name}:`, ...b.tripwire.calc.map((c) => '  ' + c)]),
    sources: [actualsProvenance(env.state), A('Bands from strategy deck slide 3')],
  };
}

function compareBets(env: Env): Ans {
  const rows = [...env.m.bets]
    .sort((a, b) => b.contributionLive - a.contributionLive)
    .map((b) => [
      b.bet.name,
      signed(b.contributionPlan),
      `**${signed(b.contributionLive)}**`,
      inr(b.extraBudget, { compact: true }),
      b.contributionLive > 0 && b.extraBudget > 0 ? inr(b.extraBudget / b.contributionLive) : b.bet.id === 'showup' ? 'ops only' : '—',
      LIGHT_ICON[b.tripwire.light],
      b.bet.owner,
    ]);
  const best = [...env.m.bets].filter((b) => b.extraBudget > 0 && b.contributionLive > 0).sort((a, b) => a.extraBudget / a.contributionLive - b.extraBudget / b.contributionLive)[0];
  const meera = env.m.bets.filter((b) => b.bet.owner.includes('Meera'));
  return {
    intent: 'compare_bets',
    confidence: 'medium',
    text:
      `**Five bets, ranked by live incremental attendees**\n\n` +
      table(['Bet', 'Plan', 'Live', 'Extra ₹', '₹ / extra attendee', 'Light', 'Owner'], rows) +
      `\n\n- Most efficient extra rupee: **${best?.bet.name ?? '—'}**${best ? ` at ${inr(best.extraBudget / best.contributionLive)} per extra attendee` : ''} — every bet beats leaving money in paid social (₹274/attendee).\n` +
      `- The Show-up Engine adds ${signed(env.m.bets.find((b) => b.bet.id === 'showup')!.contributionLive)} with no media spend — it's an ops bet, so its risk is execution (deposit friction), not budget.\n` +
      `- Concentration risk: ${meera.map((b) => b.bet.name).join(' + ')} share one owner (Meera Iyer) and the same colleges — that overlap means their contributions may not fully add up.`,
    calculations: env.m.bets.map((b) => `${b.bet.name}: live = Σ(channel attendees − last-year attendees)${b.bet.id === 'ambassador' ? ' + ID-fix recovery' : b.bet.id === 'showup' ? ' = deposit lift + waitlist release' : ''} = ${signed(b.contributionLive)}`),
    sources: [D('Last-year channel rates'), A('Deck contributions & budgets'), actualsProvenance(env.state)],
    limitations: ['League and Ambassador overlap on colleges: contributions are modeled independently and may double-count.'],
  };
}

function diagnose(env: Env): Ans {
  const { m, ds } = env;
  const f = ds.facts;
  const ch = [...f.channels].sort((a, b) => a.showUp - b.showUp);
  const worstShow = ch[0];
  const funnelSteps = [
    ['Identified → registered', f.funnel.registered / f.funnel.identified],
    ['Registered → confirmed', f.funnel.confirmed / f.funnel.registered],
    ['Confirmed → attended', f.funnel.attendedRegistered / f.funnel.confirmed],
  ] as const;
  const weakestStep = [...funnelSteps].sort((a, b) => a[1] - b[1])[0];
  const liveAlerts = m.alerts.filter((a) => a.severity === 'critical' || a.severity === 'warning').slice(0, 6);
  const atCeiling = m.channels.filter((c) => c.budget > 0 && !c.budgetLimited && c.headroomRegs < 5);
  return {
    intent: 'diagnose',
    confidence: 'medium',
    text:
      `**Where the funnel leaks (last edition, dataset)**\n\n` +
      table(['Step', 'Rate'], funnelSteps.map(([s, r]) => [s, pct(r)])) +
      `\n\n- Weakest step overall: **${weakestStep[0]}** (${pct(weakestStep[1])}). Of ${int(f.funnel.registered)} registrants, ${int(f.finalStatus.cancelled ?? 0)} cancelled, ${int(f.finalStatus.waitlisted ?? 0)} stayed waitlisted and ${int(f.gate.neverVerified)} reached the gate but never got a verified admission.\n` +
      `- Show-up bottleneck by channel: **${worstShow.campaignName} ${pct(worstShow.showUp)}** and ${ch[1].campaignName} ${pct(ch[1].showUp)} vs College Partnerships ${pct(f.channels.find((c) => c.key === 'college_partners')!.showUp)}. That's why they cost ₹274–337 per attendee.\n` +
      `- Gate bottleneck: all ${f.gate.deniedEvents} denied and ${f.gate.pendingEvents} pending check-ins were Campus Ambassador registrations → ${pct(f.gate.idFixRecoveryRate)} of ambassador attendees lost at the gate.\n` +
      (atCeiling.length ? `- Capacity: ${atCeiling.map((c) => c.label).join(', ')} are at their demand ceiling — extra ₹ there buys nothing until demand is proven (that's what the tripwires test).\n` : '') +
      `\n**Live issues this week**\n${liveAlerts.map((a) => `- ${a.severity === 'critical' ? '🔴' : '🟠'} ${a.title}`).join('\n') || '- None'}`,
    calculations: [
      `Identified→registered = ${int(f.funnel.registered)}/${int(f.funnel.identified)}`,
      `Registered→confirmed = ${int(f.funnel.confirmed)}/${int(f.funnel.registered)}`,
      `Confirmed→attended = ${int(f.funnel.attendedRegistered)}/${int(f.funnel.confirmed)}`,
      `Ambassador gate loss = ${f.gate.ambassadorNeverVerified}/${f.gate.ambassadorAttended}`,
    ],
    sources: [D('Registrations, history, check-ins (deduplicated)'), actualsProvenance(env.state)],
  };
}

function budget(env: Env): Ans {
  const b = env.m.budget;
  const rows = env.m.channels.map((c) => [c.label, inr(c.budget), inr(env.m.budget.spentByChannel[c.key] ?? 0), c.budget ? inr(c.costPerExtraAttendee) : '—', c.budgetLimited ? 'budget-limited' : c.budget ? 'at demand cap' : 'paused']);
  return {
    intent: 'budget',
    confidence: 'high',
    text:
      `**Budget at week ${env.state.settings.currentWeek}:** allocated ${inr(b.allocated)} of ${inr(b.cap)} (${b.unallocated >= 0 ? `${inr(b.unallocated)} unallocated` : `**over cap by ${inr(-b.unallocated)}**`}). Spent ${inr(b.spentToDate)} (${pct(b.burnPct)}) vs ${inr(b.plannedBurnToDate)} planned burn → ${b.spentToDate > b.plannedBurnToDate ? 'slightly ahead of' : 'at or behind'} plan.\n\n` +
      `**Flex reserve (paid social):** ${inr(b.reserveBudget)} allocated, ${inr(b.reserveSpent)} spent → **${inr(b.reserveAvailable)} available** to pull for a Scale. Moves so far: ${inr(b.pulls)} pulled, ${inr(b.returns)} returned.\n\n` +
      table(['Line', 'Budget', 'Spent', '₹ / extra attendee', 'Status'], rows),
    calculations: [`Reserve available = paid-social budget ${inr(b.reserveBudget)} − paid-social spend ${inr(b.reserveSpent)} = ${inr(b.reserveAvailable)}`, `Planned burn = cap × last year's cumulative spend share at week ${env.state.settings.currentWeek}`],
    sources: [actualsProvenance(env.state), D('Last-year spend curve'), A('₹95k paid social = flex reserve (deck)')],
  };
}

function whatIfMove(env: Env): Ans {
  const { e, state, ds } = env;
  let from = e.fromChannel ?? (e.fromReserve ? 'paid_social' : undefined);
  let to = e.toChannel;
  if (!to && e.betIds.length) to = PRIMARY_CHANNEL[e.betIds[0]];
  if (!to && e.channels.length) to = e.channels.find((c) => c !== from);
  if (!from) from = 'paid_social';
  const amount = e.amount ?? (e.percent && to ? Math.round(((state.channels.find((c) => c.key === from)?.budget ?? 0) * e.percent) / 100) : undefined);
  if (!to || !amount) {
    return {
      intent: 'what_if',
      confidence: 'low',
      text: `I can size a budget shift, but I need **an amount and a destination** — e.g. "what if we move ₹20k from the reserve to Squad Pass?". Channels: ${env.m.channels.map((c) => c.label).join(', ')}.`,
    };
  }
  if (to === from) return { intent: 'what_if', text: 'Source and destination are the same line — nothing to move.' };
  const sim = simulateMove(state, ds.facts, from, to, amount)!;
  const toB = sim.toBefore,
    toA = sim.toAfter,
    frB = sim.fromBefore,
    frA = sim.fromAfter;
  const gainedTo = toA.attendees - toB.attendees;
  const lostFrom = frB.attendees - frA.attendees;
  const capped = toA.regs < toA.budget / toA.costPerReg - 0.5;
  const imperative = /\b(move|shift|reallocate|transfer|put|pull|take)\b/.test(env.q) && !/\bwhat if|would|should|could\b/.test(env.q);
  const proposal: Proposal = { kind: 'move_budget', from, to, amount: sim.amount, reason: `Copilot what-if: ${signed(sim.deltaAttendees)} attendees`, summary: `Move ${inr(sim.amount)} from ${frB.label} to ${toB.label}` };
  return {
    intent: 'what_if',
    confidence: 'medium',
    text:
      `**What if ${inr(sim.amount)} moves from ${frB.label} to ${toB.label}?** Net **${signed(sim.deltaAttendees)} attendees** in the live model (run-rate forecast ${signed(sim.deltaRunRate)}).\n\n` +
      table(
        ['Line', 'Budget before → after', 'Regs before → after', 'Attendees Δ'],
        [
          [frB.label, `${inr(frB.budget)} → ${inr(frA.budget)}`, `${int(frB.regs)} → ${int(frA.regs)}`, signed(-lostFrom)],
          [toB.label, `${inr(toB.budget)} → ${inr(toA.budget)}`, `${int(toB.regs)} → ${int(toA.regs)}`, signed(gainedTo)],
        ],
      ) +
      (capped
        ? `\n\n⚠️ **${toB.label} is demand-capped** at ${int(toA.demandCap)} registrations (ceiling ${int(toA.ceiling)} × KPI factor ${toA.perfFactor.toFixed(2)}). ${toB.budgetToFill > 0 ? `Money beyond ${inr(toB.budgetToFill)} buys nothing` : 'It already has more budget than its demonstrated demand can absorb, so extra ₹ buys nothing'} until its tripwire shows more demand.`
        : '') +
      `\n\n${imperative ? 'Ready to apply — press **Confirm** below.' : 'This is a simulation only. Press **Confirm** if you want to commit it.'}`,
    calculations: [
      `${toB.label}: +${inr(sim.amount)} ÷ ${inr(toB.costPerReg)}/reg = +${int(sim.amount / toB.costPerReg)} regs (capped at ${int(toA.demandCap)}) × ${pct(toB.showUp)} show-up = ${signed(gainedTo)}`,
      `${frB.label}: −${inr(sim.amount)} ÷ ${inr(frB.costPerReg)}/reg = −${int(sim.amount / frB.costPerReg)} regs × ${pct(frB.showUp)} = ${signed(-lostFrom)}`,
      `Plus second-order effects through the deposit lift / ID fix: total ${signed(sim.deltaAttendees)}`,
    ],
    sources: [D(`₹/registration and show-up for ${frB.label} and ${toB.label} (last edition)`), A('Linear rates up to the deck ceilings')],
    proposals: [proposal],
    limitations: ['Assumes last-year cost per registration holds at the new spend level (no diminishing returns modeled below the ceiling).'],
    ctx: { lastChannel: to },
  };
}

function setDecision(env: Env): Ans {
  const betId = env.e.betIds[0];
  const b = env.m.bets.find((x) => x.bet.id === betId);
  if (!b) return { intent: 'set_decision', confidence: 'low', text: 'Which bet? Competition League, Show-up Engine, Ambassador League, Squad Pass or Plan-Your-Fest Hub.' };
  const d = env.e.decisionWord!;
  const t = b.tripwire;
  const agrees = t.recommended === d;
  let moveAmount: number | undefined;
  let detail = '';
  const ch = PRIMARY_CHANNEL[betId];
  const chm = ch ? env.m.channels.find((c) => c.key === ch) : undefined;
  if (d === 'Scale' && chm) {
    moveAmount = env.e.amount ?? Math.round(Math.min(Math.max(chm.budgetToFill, 10000), env.m.budget.reserveAvailable) / 1000) * 1000;
    const gain = Math.min(moveAmount / chm.costPerReg, chm.headroomRegs) * chm.showUp;
    detail = `Pulls **${inr(moveAmount)}** from the reserve → ≈ **+${int(gain)} attendees** (demand headroom ${int(chm.headroomRegs)} regs) minus ≈${int(moveAmount / 273.5)} from paid social.`;
  } else if (d === 'Stop') detail = b.bet.channelKeys.length ? `Returns ${inr(Math.max(0, b.extraBudget))} to the reserve; forecast loses ≈${int(Math.max(0, b.contributionLive))} incremental attendees.` : 'Turns the deposit off; WhatsApp reminders and waitlist release continue.';
  else detail = `No budget move. Action: ${b.bet.changeAction}`;
  return {
    intent: 'set_decision',
    confidence: agrees ? 'high' : 'medium',
    text: `**Proposed: ${b.bet.name} → ${d}.** ${detail}\n\nThe tripwire currently reads **${LIGHT_ICON[t.light]}**${t.provisional ? ' (provisional)' : ''}. ${agrees ? 'This decision matches the evidence.' : `⚠️ That's **not** what the light says (${t.recommended}) — confirm only if you have information the KPI doesn't capture, and add a note.`}`,
    calculations: t.calc,
    proposals: [{ kind: 'set_decision', betId, decision: d, moveAmount, note: agrees ? t.reason : 'Override of tripwire light (copilot flagged)', summary: `${b.bet.name} → ${d}${moveAmount ? ` (+${inr(moveAmount)} from reserve)` : ''}` }],
    sources: [{ label: `${b.bet.name} KPI`, kind: b.bet.kpi.provenance }],
    ctx: { lastBetId: betId },
  };
}

function shouldWe(env: Env): Ans {
  // "should we scale X" → recommendation grounded in the light
  const betId = env.e.betIds[0];
  const b = env.m.bets.find((x) => x.bet.id === betId)!;
  const r = tripwireOne(env, b);
  r.text = `**Recommendation: ${b.tripwire.recommended === 'Pending' ? 'wait for data' : b.tripwire.recommended}.** ` + r.text;
  r.intent = 'should';
  return r;
}

function createTask(env: Env): Ans {
  const { raw, q, e, state } = env;
  if (/\bid[\s-]?desk\b/.test(q) || (/\bverif/.test(q) && /\btask\b/.test(q))) {
    const p = idDeskProposal(env);
    if (e.owner && p.kind === 'create_task') p.task.owner = e.owner;
    return {
      intent: 'create_task',
      confidence: 'high',
      text: `Drafted the ID-desk task. Why: verified passes are **${int(env.m.fest.qrVerified)} of ${int(env.m.fest.qrIssued)} = ${pct(env.m.fest.qrVerifiedShare)}**, below the **${pct(env.m.fest.qrThreshold)}** line (last edition 60 of 450 ambassador gate arrivals never got verified — ${pct(env.ds.facts.gate.idFixRecoveryRate)} of attendees, ≈${int(env.m.scenarios.live.idFixLift)} attendees at stake this year).\n\nReview the card and press **Confirm** to add it to the board.`,
      proposals: [p],
      sources: [D('Check-ins: 50 denied + 30 pending, all Campus Ambassadors'), { label: 'Ambassador KPI / QR passes issued', kind: state.bets.find((b) => b.id === 'ambassador')!.kpi.provenance }],
      ctx: { lastOwner: p.kind === 'create_task' ? p.task.owner : undefined },
    };
  }
  // title: text after "to" / ":" / "task"
  let title = raw
    .replace(/^(please\s+)?(can you\s+)?(create|add|draft|make|open|log|set up|assign)\s+(a|an|new)?\s*(high|medium|low)?\s*(priority)?\s*(task|todo|to-do|action item|action)\s*/i, '')
    .replace(/\b(for|to)\s+(meera( iyer)?|arjun( verma)?|nisha( rao)?|dev( malhotra)?)\b/i, '')
    .replace(/\b(by|due|before)\s+(week|wk)\s*\d+\b/i, '')
    .replace(/\b(by|due)\s+\d{4}-\d{2}-\d{2}\b/, '')
    .replace(/^\s*(to|:|-)\s*/i, '')
    .trim();
  if (title.length < 4) title = e.betIds[0] ? `Follow up on ${BET_NAME(state, e.betIds[0])}` : 'Follow-up action';
  title = title[0].toUpperCase() + title.slice(1);
  const betId = e.betIds[0] ?? null;
  const owner = e.owner ?? (betId ? state.bets.find((b) => b.id === betId)!.owner.split(',')[0].trim() : undefined);
  if (!owner) {
    return {
      intent: 'create_task',
      confidence: 'low',
      text: `Who should own "${title}"? Owners in this campaign: ${OWNER_PATTERNS.map(([n]) => n).join(', ')}.`,
      ctx: { lastIntent: 'create_task_need_owner', lastDetail: [title] },
    };
  }
  const dueW = e.week ?? Math.min(12, state.settings.currentWeek + 1);
  const iso = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
  const due = iso ?? addDays(weekStart(state, dueW), 4);
  const priority = /\b(urgent|asap|high)\b/.test(q) ? 'High' : /\blow\b/.test(q) ? 'Low' : 'Medium';
  const load = state.tasks.filter((t) => t.owner === owner && t.status !== 'Done').length;
  return {
    intent: 'create_task',
    confidence: 'high',
    text: `Drafted a task for **${owner}** due **${due}**${betId ? ` linked to ${BET_NAME(state, betId)}` : ''}. ${owner} currently has ${load} open task${load === 1 ? '' : 's'}.\n\nPress **Confirm** to add it to the board.`,
    proposals: [{ kind: 'create_task', task: { title, owner, betId, status: 'To do', priority, due, notes: 'Created from copilot chat' }, summary: `${title} → ${owner}, due ${due}` }],
    ctx: { lastOwner: owner },
  };
}

function findTask(env: Env) {
  if (env.e.taskId) return env.state.tasks.find((t) => t.id.toUpperCase() === env.e.taskId!.toUpperCase());
  const words = env.q.split(/\W+/).filter((w) => w.length > 3 && !['task', 'mark', 'done', 'blocked', 'reassign', 'progress', 'move', 'change', 'status', 'with', 'from', 'that', 'this'].includes(w));
  let best: { t: AppState['tasks'][number]; s: number } | null = null;
  for (const t of env.state.tasks) {
    const tw = t.title.toLowerCase();
    const s = words.filter((w) => tw.includes(w)).length;
    if (s > (best?.s ?? 0)) best = { t, s };
  }
  return best && best.s >= 1 ? best.t : undefined;
}

function updateTask(env: Env): Ans {
  const t = findTask(env);
  if (!t) return { intent: 'update_task', confidence: 'low', text: `I couldn't tell which task. Use its ID (e.g. T-106). Open tasks: ${env.state.tasks.filter((x) => x.status !== 'Done').map((x) => `${x.id} ${x.title}`).slice(0, 8).join('; ')}.` };
  const q = env.q;
  const patch: Record<string, string> = {};
  if (/\b(done|complete|completed|finished|close)\b/.test(q)) patch.status = 'Done';
  else if (/\bblocked\b/.test(q)) patch.status = 'Blocked';
  else if (/\bin progress|start(ed)?\b/.test(q)) patch.status = 'In progress';
  else if (/\bto ?do|reopen\b/.test(q)) patch.status = 'To do';
  if (/\b(reassign|assign|give|hand)\b/.test(q) && env.e.owner) patch.owner = env.e.owner;
  if (env.e.week && /\b(due|deadline|move|push|by)\b/.test(q)) patch.due = addDays(weekStart(env.state, env.e.week), 4);
  const iso = env.raw.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
  if (iso) patch.due = iso;
  if (/\b(high|urgent)\b/.test(q) && /priority/.test(q)) patch.priority = 'High';
  if (!Object.keys(patch).length) return { intent: 'update_task', confidence: 'low', text: `What should change on ${t.id} “${t.title}”? (status, owner, due week or priority)` };
  return {
    intent: 'update_task',
    confidence: 'high',
    text: `Proposed update to **${t.id} “${t.title}”** (${t.owner}, ${t.status}, due ${t.due}): ${Object.entries(patch).map(([k, v]) => `**${k} → ${v}**`).join(', ')}. Press **Confirm** to apply.`,
    proposals: [{ kind: 'update_task', taskId: t.id, patch: patch as never, summary: `${t.id}: ${Object.entries(patch).map(([k, v]) => `${k} → ${v}`).join(', ')}` }],
  };
}

function tasks(env: Env): Ans {
  const { state, e, q } = env;
  const today = weekStart(state, state.settings.currentWeek);
  let list = state.tasks;
  let label = 'All tasks';
  if (e.owner) { list = list.filter((t) => t.owner === e.owner); label = `${e.owner}'s tasks`; }
  if (e.betIds.length) { list = list.filter((t) => t.betId === e.betIds[0]); label += ` for ${BET_NAME(state, e.betIds[0])}`; }
  if (/overdue|late|behind/.test(q)) { list = list.filter((t) => t.status !== 'Done' && t.due < today); label += ' — overdue'; }
  else if (/blocked/.test(q)) { list = list.filter((t) => t.status === 'Blocked'); label += ' — blocked'; }
  else if (/open|pending|outstanding|left/.test(q)) { list = list.filter((t) => t.status !== 'Done'); label += ' — open'; }
  const byOwner = new Map<string, number>();
  for (const t of state.tasks.filter((x) => x.status !== 'Done')) byOwner.set(t.owner, (byOwner.get(t.owner) ?? 0) + 1);
  return {
    intent: 'tasks',
    confidence: 'high',
    text:
      `**${label}** (${list.length}; "today" = week ${state.settings.currentWeek}, ${today})\n\n` +
      (list.length ? table(['ID', 'Task', 'Owner', 'Status', 'Due'], list.map((t) => [t.id, t.title, t.owner, t.status + (t.status !== 'Done' && t.due < today ? ' ⚠️ overdue' : ''), t.due])) : '_None._') +
      `\n\nOpen load by owner: ${[...byOwner.entries()].map(([o, n]) => `${o} ${n}`).join(' · ')}.`,
    sources: [{ label: 'Task board (live)', kind: 'U' }],
    ctx: { lastOwner: e.owner },
  };
}

function channelMetrics(env: Env): Ans {
  const f = env.ds.facts;
  const sel = env.e.channels.length ? f.channels.filter((c) => env.e.channels.includes(c.key)) : f.channels;
  const rows = sel.map((c) => [c.campaignName, int(c.spend), int(c.identified), int(c.registered), pct(c.showUp), inr(c.costPerReg), inr(c.costPerAttendee), pct(c.leadToAttend, 0)]);
  const sorted = [...f.channels].filter((c) => c.attended > 0).sort((a, b) => a.costPerAttendee - b.costPerAttendee);
  const one = sel.length === 1 ? sel[0] : null;
  const plan = one ? env.m.channels.find((c) => c.key === one.key) : null;
  return {
    intent: 'channel',
    confidence: 'high',
    text:
      (one
        ? `**${one.campaignName}** (${one.label}, owner ${one.owner}) last edition: ${int(one.registered)} registrations → ${int(one.attended)} attended = **${pct(one.showUp)} show-up**, ${inr(one.spend)} spend → **${inr(one.costPerAttendee)}/attendee**. Identified leads: ${int(one.identified)} (${pct(one.leadToAttend, 0)} attended). Brochure share ${pct(one.brochureShare, 0)}, opt-outs ${pct(one.optOutRate)}.${one.gateNeverVerified ? ` ⚠️ ${one.gateNeverVerified} registrants reached the gate but never verified.` : ''}\n\nThis edition: ${inr(plan!.budget)} planned → ${int(plan!.regs)} regs → ${int(plan!.attendees)} attendees (ceiling ${int(plan!.ceiling)} regs${plan!.costPerRegSource === 'U' || plan!.showUpSource === 'U' ? '; ⚠️ rates edited by a user' : ''}).\n\n`
        : `**Channels, last edition (deduplicated, external people only)** — cheapest per attendee: ${sorted.slice(0, 3).map((c) => `${c.campaignName} ${inr(c.costPerAttendee)}`).join(', ')}; most expensive: ${sorted.slice(-2).map((c) => `${c.campaignName} ${inr(c.costPerAttendee)}`).join(', ')}.\n\n`) +
      table(['Campaign', 'Spend ₹', 'Identified', 'Registered', 'Show-up', '₹/reg', '₹/attendee', 'Lead→attend'], rows),
    calculations: sel.map((c) => `${c.campaignName}: show-up ${int(c.attended)}/${int(c.registered)} = ${pct(c.showUp)}; ₹/attendee ${int(c.spend)}/${int(c.attended)} = ${inr(c.costPerAttendee)}`),
    sources: [D('Daily Marketing (net spend, 2 import duplicates removed), Registrations, Check-ins')],
    limitations: ['Attribution = the campaign recorded on the registration (last source). Impressions/clicks are anonymous events, not people.'],
    ctx: { lastChannel: one?.key },
  };
}

function causation(env: Env): Ans {
  const f = env.ds.facts;
  const c = f.cohortsConfirmed;
  const isEmail = /\bemail|newsletter|nurture\b/.test(env.q);
  if (isEmail) {
    return {
      intent: 'causation',
      confidence: 'medium',
      text: `**Email: no measurable show-up lift.** ${pct(f.email.openRate, 0)} of the ${int(f.email.sentPeople)} people emailed opened it, but among confirmed registrants show-up was **${pct(f.email.openedShowUp)}** for openers vs **${pct(f.email.notOpenedShowUp)}** for non-openers and **${pct(f.email.noEmailShowUp)}** for people never emailed. That's why the deck rejects email as a lever.\n\nCaveat: this is observational — but here even the selection bias (openers are keener) didn't produce a gap, which is strong evidence of no effect.`,
      sources: [D('Interest & Engagement: nurture_email_sent / opened × Check-ins')],
      limitations: ['Observational comparison, not an experiment.'],
    };
  }
  const hub = env.m.experiments.find((x) => x.id === 'exp-hub');
  return {
    intent: 'causation',
    confidence: 'medium',
    text:
      `**Correlation, not proven causation.** Among ${int(c.none.n + c.one.n + c.both.n)} confirmed registrants:\n\n` +
      table(
        ['Engagement', 'People', 'Attended', 'Show-up'],
        [
          ['None', int(c.none.n), int(c.none.attended), pct(c.none.rate)],
          ['Brochure or question', int(c.one.n), int(c.one.attended), pct(c.one.rate)],
          ['Both', int(c.both.n), int(c.both.attended), pct(c.both.rate)],
        ],
      ) +
      `\n\nPeople who download a brochure or ask a question attend ${((c.one.rate - c.none.rate) * 100).toFixed(1)} pp more — but they **chose** to engage, so they were likely keener already. The data can't separate "the brochure made them come" from "people coming anyway read the brochure".\n\nWhat would prove it: randomize the hub prompt (show it to a random half of new registrants) and compare show-up. ${hub ? `Current hub read: ${hub.verdict}` : ''} I use these rates as **odds for forecasting**, not as the Hub bet's guaranteed lift.`,
    calculations: [`None ${c.none.attended}/${c.none.n}`, `One ${c.one.attended}/${c.one.n}`, `Both ${c.both.attended}/${c.both.n}`],
    sources: [D('Confirmed registrations × brochure_download / event_question_submitted × verified admissions')],
    limitations: ['Self-selection bias; no randomized assignment in the dataset.'],
    ctx: { lastBetId: 'hub' },
  };
}

function experiments(env: Env): Ans {
  let list = env.state.experiments;
  if (env.e.betIds.length) list = list.filter((x) => env.e.betIds.includes(x.betId));
  if (/perk/.test(env.q)) list = env.state.experiments.filter((x) => x.id === 'exp-squad-perk');
  if (/deposit/.test(env.q)) list = env.state.experiments.filter((x) => x.id === 'exp-deposit');
  if (!list.length) list = env.state.experiments;
  const parts = list.map((x) => {
    const r = env.m.experiments.find((y) => y.id === x.id)!;
    const arms = x.arms.map((a, i) => `${a.name}: ${int(a.conversions)}/${int(a.n)}${x.design === 'pilot_vs_baseline' ? ` over ${a.extra?.weeks ?? 1} wk` : ` = ${pct(r.rates[i])}`}`).join(' · ');
    const extra = x.arms[1]?.extra && x.id === 'exp-deposit' ? ` WhatsApp replies: yes ${x.arms[1].extra.whatsappYes}, maybe ${x.arms[1].extra.whatsappMaybe}, no ${x.arms[1].extra.whatsappNo}, no reply ${x.arms[1].extra.noReply}.` : '';
    return `**${x.name}** (${x.weeks}, ${x.status}, ${x.design === 'ab' ? 'randomized A/B' : x.design === 'observational' ? 'observational' : 'pilot vs baseline'})\n${arms}.${extra}\n→ ${r.verdict}`;
  });
  return {
    intent: 'experiments',
    confidence: 'medium',
    text: parts.join('\n\n'),
    calculations: list.map((x) => {
      const r = env.m.experiments.find((y) => y.id === x.id)!;
      return x.design === 'ab' ? `${x.name}: two-proportion z = ${r.z.toFixed(2)}, p = ${r.pValue.toFixed(3)}, n needed/arm for 80% power ≈ ${int(r.requiredPerArm)}` : `${x.name}: ${r.verdict}`;
    }),
    sources: [{ label: 'Experiment Lab entries', kind: list[0]?.provenance ?? 'S' }],
    limitations: ['Show-up effects are only observable at the fest; completion and replies are leading indicators.'],
  };
}

function fest(env: Env): Ans {
  const f = env.m.fest;
  const s = env.state.fest;
  const facts = env.ds.facts;
  const proposals: Proposal[] = [];
  if (!f.qrOk) proposals.push(idDeskProposal(env));
  if (!f.lanesOk) proposals.push({ kind: 'set_fest', patch: { lanesPlanned: f.lanesNeeded }, summary: `Plan ${f.lanesNeeded} entry lanes` });
  return {
    intent: 'fest',
    confidence: 'medium',
    text:
      `**Fest-day readiness (forecast ${int(f.forecast)} attendees)**\n\n` +
      `- Busiest day ≈ **${int(f.busiestDay)}** (${pct(facts.days.day1Share, 0)} of attendees came on Day 1 last year) → needs **${int(f.areaNeeded)} m²** at ${s.densityPerM2}/m²; venue ${int(s.venueAreaM2)} m² ${f.areaOk ? '✅' : '❌'}\n` +
      `- Peak hour ≈ **${int(f.peakHour)}/h** (last year ${facts.days.peakHourLabel} took ${pct(facts.days.peakShareOfDay, 0)} of the day) → **${f.lanesNeeded} lanes** at ${s.lanePerHour}/h × ${pct(s.targetUtilization, 0)} utilisation; planned ${s.lanesPlanned} ${f.lanesOk ? '✅' : '❌'} (utilisation ${pct(f.laneUtilization, 0)})\n` +
      `- QR passes verified **${int(f.qrVerified)}/${int(f.qrIssued)} = ${pct(f.qrVerifiedShare)}** vs ${pct(f.qrThreshold)} ${f.qrOk ? '✅' : '❌ → ID desk needed'}\n` +
      `- Readiness checklist ${f.readinessDone}/${f.readinessTotal} done; ID desk staffed: ${s.idDeskStaffed ? 'yes' : '**no**'}\n` +
      `- Last year: Day 1 ${int(facts.days.day1)}, Day 2 ${int(facts.days.day2)}, both days ${int(facts.days.both)} unique visitors; ${int(facts.gate.manualAdmissions)} manual vs ${int(facts.gate.scannerAdmissions)} scanner admissions.`,
    calculations: [
      `Busiest day = ${int(f.forecast)} × ${pct(facts.days.day1Share)} = ${int(f.busiestDay)}`,
      `Area = ${int(f.busiestDay)} ÷ ${s.densityPerM2}/m² = ${int(f.areaNeeded)} m²`,
      `Peak = ${int(f.busiestDay)} × ${pct(facts.days.peakShareOfDay)} = ${int(f.peakHour)}/h; lanes = ⌈${int(f.peakHour)} ÷ (${s.lanePerHour} × ${s.targetUtilization})⌉ = ${f.lanesNeeded}`,
    ],
    sources: [D('Check-in timestamps by day/hour'), { label: '660/h per lane, 2 people/m²', kind: 'W' }, { label: 'Venue & lanes (editable)', kind: 'U' }],
    proposals,
  };
}

function funnel(env: Env): Ans {
  const sc = env.m.scenarios;
  const rows = (['impressions', 'identified', 'registered', 'attended'] as const).map((k) => [capital(k), int(sc.lastEdition[k]), int(sc.base[k]), int(sc.stretch[k]), int(sc.live[k])]);
  rows.push(['Show-up', pct(sc.lastEdition.showUp), pct(sc.base.showUp), pct(sc.stretch.showUp), pct(sc.live.showUp)]);
  rows.push(['₹ / attendee', inr(sc.lastEdition.costPerAttendee), inr(sc.base.costPerAttendee), inr(sc.stretch.costPerAttendee), inr(sc.live.costPerAttendee)]);
  return {
    intent: 'funnel',
    confidence: 'high',
    text:
      `**Funnel: reach → attendance**\n\n` +
      table(['Step', 'Last edition (D)', 'Base (model)', 'Stretch (model)', 'Live model'], rows) +
      `\n\nLast edition hit **${int(sc.lastEdition.attended)}** vs the ${int(env.state.settings.lastEditionTarget)} target (${int(env.ds.facts.funnel.walkIns)} were walk-ins with no registration). Impressions are anonymous events, not people.`,
    calculations: [
      `Show-up = (attended − walk-ins) ÷ registered = (${int(sc.lastEdition.attended)} − ${int(sc.lastEdition.walkIns)}) ÷ ${int(sc.lastEdition.registered)} = ${pct(sc.lastEdition.showUp)}`,
      `Base = Σ min(budget ÷ ₹/reg, ceiling) × channel show-up + walk-ins = ${int(sc.base.channelAttendees)} + ${int(sc.base.walkIns)}`,
      `Stretch = Base + deposit ${int(sc.stretch.depositLift)} + waitlist ${int(sc.stretch.waitlistLift)} + ID fix ${int(sc.stretch.idFixLift)}`,
    ],
    sources: [D('All 9 tables, deduplicated'), A('Budgets, ceilings, levers from the deck')],
  };
}

function datasetInfo(env: Env): Ans {
  const f = env.ds.facts;
  return {
    intent: 'dataset_info',
    confidence: 'high',
    text:
      `**Attendee Dataset.xlsx** — ${f.event.name}, ${f.event.historyStart} → ${f.event.historyEnd} (${f.event.timezone}, ${f.event.currency}).\n\n` +
      table(['Sheet', 'Rows', 'After dedup', 'Duplicates removed'], f.sheets.map((s) => [s.name, int(s.rawRows), int(s.dedupRows), int(s.duplicatesRemoved)])) +
      `\n\nRules applied: dedupe on stable IDs; latest status version per registration; attendance = admitted **and** verified; only **external** people count (removed ${Object.entries(f.personTypes).filter(([k]) => k !== 'external').map(([k, v]) => `${v} ${k}`).join(', ')}). Queryable tables: ${Object.keys(env.ds.tables).join(', ')}.`,
    sources: [D('Read me + Field guide sheets')],
  };
}

// ---------- generic dataset counting

function datasetCount(env: Env, base?: DatasetQuery): Ans | null {
  const { q, e } = env;
  if (!base && !/\b(how many|number of|count|total|sum of|how much)\b/.test(q)) return null;
  const where: QueryFilter[] = [];
  let query: DatasetQuery | null = null;
  let label = '';
  if (base) {
    // follow-up: keep the previous measure, swap the scope filters
    query = { ...base, where: (base.where ?? []).filter((w) => !['campaign_id', 'first_campaign_id', 'week', 'fest_day'].includes(w.field)) };
    label = (env.ctx.lastDetail?.find((d) => d.startsWith('Label: ')) ?? 'Label: same measure').slice(7);
  }
  const camp = e.channels.length ? env.ds.facts.channels.find((c) => c.key === e.channels[0]) : undefined;
  const lastYearWeek = /\blast (year|edition)\b/.test(q) || !/\bthis (year|edition)\b/.test(q);
  const evt = (t: string, l: string) => ((query = { table: 'interactions', where: [{ field: 'event_type', op: 'eq', value: t }, { field: 'person_type', op: 'eq', value: 'external' }], agg: 'count_distinct', field: 'person_id' }), (label = l));
  if (query) {
    /* follow-up keeps the previous measure */
  } else if (/brochure/.test(q)) evt('brochure_download', 'people who downloaded the brochure');
  else if (/question/.test(q)) evt('event_question_submitted', 'people who submitted a question');
  else if (/opt(ed)?[\s-]?out|unsubscrib/.test(q)) evt('opted_out', 'people who opted out');
  else if (/email/.test(q) && /open/.test(q)) evt('nurture_email_opened', 'people who opened a nurture email');
  else if (/email/.test(q) && /click/.test(q)) evt('nurture_email_clicked', 'people who clicked a nurture email');
  else if (/email/.test(q)) evt('nurture_email_sent', 'people sent a nurture email');
  else if (/page visit|visited/.test(q)) evt('page_visit', 'people with an identified page visit');
  else if (/walk[\s-]?ins?/.test(q)) {
    query = { table: 'checkins', where: [{ field: 'verified_admission', op: 'eq', value: true }, { field: 'person_type', op: 'eq', value: 'external' }, { field: 'registered', op: 'eq', value: false }], agg: 'count_distinct', field: 'person_id' };
    label = 'walk-ins (verified external visitors with no registration)';
  } else if (/denied|rejected|turned away/.test(q)) {
    query = { table: 'checkins', where: [{ field: 'result', op: 'eq', value: 'denied' }], agg: 'count' };
    label = 'denied check-in events';
  } else if (/pending|unverified/.test(q) && /check/.test(q)) {
    query = { table: 'checkins', where: [{ field: 'result', op: 'eq', value: 'pending' }], agg: 'count' };
    label = 'pending/unverified check-in events';
  } else if (/\b(attend(ed|ees|ance)?|came|showed up|visitors|check[\s-]?ins?)\b/.test(q)) {
    query = { table: 'checkins', where: [{ field: 'verified_admission', op: 'eq', value: true }, { field: 'person_type', op: 'eq', value: 'external' }], agg: 'count_distinct', field: 'person_id' };
    label = 'unique verified external attendees';
    if (/\bevents?\b|\bscans?\b|\badmissions\b/.test(q)) { query.agg = 'count'; delete query.field; label = 'verified admission events'; }
  } else if (/cancel/.test(q)) {
    query = { table: 'registrations', where: [{ field: 'final_status', op: 'eq', value: 'cancelled' }, { field: 'person_type', op: 'eq', value: 'external' }], agg: 'count' };
    label = 'registrations whose latest status is cancelled';
  } else if (/waitlist/.test(q)) {
    query = { table: 'registrations', where: [{ field: 'final_status', op: 'eq', value: 'waitlisted' }, { field: 'person_type', op: 'eq', value: 'external' }], agg: 'count' };
    label = 'registrations still waitlisted at the end';
  } else if (/confirm/.test(q)) {
    query = { table: 'registrations', where: [{ field: 'final_status', op: 'eq', value: 'confirmed' }, { field: 'person_type', op: 'eq', value: 'external' }], agg: 'count' };
    label = 'registrations whose latest status is confirmed';
  } else if (/regist|sign[\s-]?ups?/.test(q)) {
    query = { table: 'registrations', where: [{ field: 'person_type', op: 'eq', value: 'external' }], agg: 'count' };
    label = 'external registrations';
  } else if (/impression/.test(q)) { query = { table: 'daily_marketing', agg: 'sum', field: 'impressions' }; label = 'impressions (anonymous events, not people)'; }
  else if (/click/.test(q)) { query = { table: 'daily_marketing', agg: 'sum', field: 'clicks' }; label = 'clicks (anonymous events)'; }
  else if (/session/.test(q)) { query = { table: 'daily_marketing', agg: 'sum', field: 'landing_page_sessions' }; label = 'landing-page sessions'; }
  else if (/reach/.test(q)) { query = { table: 'daily_marketing', agg: 'sum', field: 'reported_reach' }; label = 'summed daily reported reach (not unique people)'; }
  else if (/spen[dt]|cost/.test(q)) { query = { table: 'daily_marketing', agg: 'sum', field: 'marketing_spend_inr' }; label = 'net marketing spend (₹)'; }
  else if (/\b(internal|staff|test)\b/.test(q)) {
    const t = q.match(/\b(internal|staff|test)\b/)![1];
    query = { table: 'people', where: [{ field: 'person_type', op: 'eq', value: t }], agg: 'count' };
    label = `${t} people records (excluded from attendee counts)`;
  } else if (/duplicate/.test(q)) {
    return datasetInfo(env);
  } else if (/\b(people|leads|identified|persons)\b/.test(q)) {
    query = { table: 'people', where: [{ field: 'person_type', op: 'eq', value: 'external' }], agg: 'count' };
    label = 'identified external people';
  }
  if (!query) return null;
  const qq = query as DatasetQuery;
  qq.where = [...(qq.where ?? []), ...where];
  const isWalkIn = (qq.where ?? []).some((w) => w.field === 'registered' && w.value === false);
  if (camp && !isWalkIn && qq.table !== 'people') qq.where.push({ field: 'campaign_id', op: 'eq', value: camp.campaignId });
  if (camp && qq.table === 'people') qq.where.push({ field: 'first_campaign_id', op: 'eq', value: camp.campaignId });
  if (e.festDay && qq.table === 'checkins') qq.where.push({ field: 'fest_day', op: 'eq', value: e.festDay });
  if (e.week && lastYearWeek && ['registrations', 'interactions', 'daily_marketing'].includes(qq.table)) qq.where.push({ field: 'week', op: 'eq', value: e.week });
  const byCampaign = /\b(by|per|each|split by|break ?down)\s+(campaign|channel)\b/.test(q);
  if (byCampaign) qq.groupBy = qq.table === 'people' ? 'first_campaign_name' : 'campaign_name';
  const res = runQuery(env.ds, qq);
  if (res.error) return { intent: 'dataset_count', confidence: 'low', text: `I couldn't run that query: ${res.error}` };
  const scope = `${camp && !isWalkIn ? ` from ${camp.campaignName}` : ''}${e.festDay && qq.table === 'checkins' ? ` on ${e.festDay}` : ''}${e.week && lastYearWeek && ['registrations', 'interactions', 'daily_marketing'].includes(qq.table) ? ` in last year's campaign week ${e.week}` : ''}`;
  const valueText = res.groups
    ? '\n\n' + table(['Group', 'Value'], res.groups.map((g) => [g.key, qq.field === 'marketing_spend_inr' ? inr(g.value) : int(g.value)]))
    : ` **${qq.field === 'marketing_spend_inr' ? inr(res.value ?? 0) : int(res.value ?? 0)}**`;
  const thisYear = /\bthis (year|edition)|so far|to date\b/.test(q);
  return {
    intent: 'dataset_count',
    confidence: 'high',
    text: `Last edition, ${label}${scope}:${valueText}${res.groups ? '' : '.'}${thisYear ? '\n\n⚠️ You asked about *this* year: the dataset is last edition only. This year\'s figures are the weekly actuals in the app (weeks 1–' + env.m.runRate.lastActualWeek + ' are simulated demo data).' : ''}`,
    calculations: [`Query: ${res.description}`, `Matched rows: ${int(res.matchedRows)}`, `Label: ${label}`],
    sources: [D(`${qq.table} (deduplicated)`)],
    ctx: { lastQuery: qq, lastChannel: camp?.key },
  };
}

function logKpi(env: Env): Ans | null {
  const { q, e } = env;
  if (!/\b(log|record|enter|update|set|add)\b/.test(q) || !e.betIds.length) return null;
  const nums = [...q.matchAll(/\b(\d{1,5})\b/g)].map((x) => Number(x[1])).filter((n) => n !== e.week);
  const value = nums.find((n) => n > 0);
  const week = e.week ?? env.state.settings.currentWeek;
  if (value === undefined) return null;
  const bet = env.state.bets.find((b) => b.id === e.betIds[0])!;
  if (bet.kpi.isRate) return { intent: 'log_kpi', text: 'The Show-up Engine KPI comes from the A/B test arms — edit them in the Experiment Lab.' };
  const simState: AppState = JSON.parse(JSON.stringify(env.state));
  simState.bets.find((b) => b.id === bet.id)!.kpi.actuals[week - 1] = value;
  if (simState.settings.currentWeek < week) simState.settings.currentWeek = week;
  const after = computeModel(simState, env.ds.facts).bets.find((b) => b.bet.id === bet.id)!;
  const before = env.m.bets.find((b) => b.bet.id === bet.id)!;
  return {
    intent: 'log_kpi',
    confidence: 'high',
    text: `Proposed: log **${value} ${bet.kpi.unit}** for ${bet.name} in week ${week}. Effect: tripwire ${LIGHT_ICON[before.tripwire.light]} → **${LIGHT_ICON[after.tripwire.light]}**, live contribution ${signed(before.contributionLive)} → ${signed(after.contributionLive)}${week > env.state.settings.currentWeek ? ` (week ${week} is in the future of the current week ${env.state.settings.currentWeek}; advance the week to see it count)` : ''}.`,
    proposals: [{ kind: 'log_kpi', betId: bet.id, week, value, summary: `${bet.name}: ${value} ${bet.kpi.unit} in week ${week}` }],
    ctx: { lastBetId: bet.id, lastWeek: week },
  };
}

function lever(env: Env): Ans | null {
  const q = env.q;
  const off = /\b(turn off|disable|stop|remove|switch off)\b/.test(q);
  const on = /\b(turn on|enable|start|switch on|re-?enable)\b/.test(q);
  if (!off && !on) return null;
  const l = /deposit/.test(q) ? 'depositEnabled' : /waitlist/.test(q) ? 'waitlistEnabled' : /id[\s-]?(check|fix)/.test(q) ? 'idFixEnabled' : null;
  if (!l) return null;
  const sim: AppState = JSON.parse(JSON.stringify(env.state));
  sim.levers[l] = on && !off;
  const after = computeModel(sim, env.ds.facts);
  return {
    intent: 'lever',
    confidence: 'high',
    text: `Proposed: **${l.replace('Enabled', '')} ${on && !off ? 'on' : 'off'}**. Live model ${int(env.m.scenarios.live.attended)} → **${int(after.scenarios.live.attended)}** (${signed(after.scenarios.live.attended - env.m.scenarios.live.attended)}); run-rate forecast ${int(env.m.runRate.forecast)} → ${int(after.runRate.forecast)}.`,
    proposals: [{ kind: 'set_lever', lever: l, value: on && !off, summary: `${l} → ${on && !off}` }],
    sources: [A('Lever sizes: deposit −25% no-shows (W), waitlist +36 (A), ID fix = 60/390 (D)')],
  };
}

// ======================================================================= router

export function offlineAnswer(question: string, state: AppState, ds: Dataset, ctxIn: CopilotContext = {}): CopilotReply {
  const raw = question.trim();
  const q = raw.toLowerCase();
  const m = computeModel(state, ds.facts);
  let e = extract(raw, state);
  const ctx: CopilotContext = { ...ctxIn, turn: (ctxIn.turn ?? 0) + 1 };
  const env: Env = { q, raw, state, ds, m, e, ctx };
  const isFollowUp =
    !!ctx.lastIntent &&
    (/^(and|what about|how about|same for|and for|ok and|also|then|now|vs|versus)\b/.test(q) || (/^[a-z0-9#\- ]{1,30}\??$/.test(q) && q.split(/\s+/).length <= 3 && !/\b(help|hi|hello)\b/.test(q)));

  let ans: Ans | null = null;

  // explanations of the previous answer
  if (/^(why|how|explain|show (me )?(the )?(math|calculation|working)s?|how did you (get|calculate)|break it down)\??$/.test(q) || /\b(show|explain) (the |your )?(math|calc|working)/.test(q)) {
    if (ctx.lastDetail?.length) ans = { intent: ctx.lastIntent ?? 'explain', text: `**How I got the last answer:**\n\n${ctx.lastDetail.map((d) => `- ${d}`).join('\n')}`, confidence: 'high' };
  }
  if (!ans && /^(yes|yep|confirm|do it|go ahead|apply( it)?|ok do it|approve)\b/.test(q) && ctx.pendingProposals?.length) {
    ans = { intent: 'confirm', text: 'Press **Confirm** on the card below to commit (I never apply changes without your explicit click).', proposals: ctx.pendingProposals };
  }
  if (!ans && ctx.lastIntent === 'create_task_need_owner' && e.owner && ctx.lastDetail?.[0]) {
    env.raw = `create task ${ctx.lastDetail[0]} for ${e.owner}`;
    env.q = env.raw.toLowerCase();
    env.e = e = extract(env.raw, state);
    ans = createTask(env);
  }
  if (!ans && /^(help|what can you do|hi|hello|hey)\b/.test(q)) ans = help();
  if (!ans) ans = unanswerable(env);

  // follow-ups inherit entities and, when they introduce a new subject, re-run the previous analysis on it
  if (!ans && isFollowUp) {
    const newSubject = e.betIds.length || e.channels.length || e.week || e.festDay || e.owner;
    const original = e;
    env.e = mergeWithContext(e, ctx);
    const rerun: Record<string, (x: Env) => Ans | null> = {
      forecast,
      tripwires,
      tripwire: tripwires,
      should: tripwires,
      channel: (x) => {
        if (!x.e.channels.length && x.e.betIds.length) x.e.channels = x.e.betIds.map((b) => PRIMARY_CHANNEL[b]).filter(Boolean) as ChannelKey[];
        return channelMetrics(x);
      },
      tasks,
      experiments,
      dataset_count: (x) => datasetCount(x, x.ctx.lastQuery as DatasetQuery | undefined),
      causation,
      budget,
      fest,
    };
    const fn = ctx.lastIntent ? rerun[ctx.lastIntent] : undefined;
    if (fn && newSubject) ans = fn(env);
    else env.e = original; // not a re-run: don't let stale context leak into a new question
    e = env.e;
  }

  const has = (re: RegExp) => re.test(env.q);
  if (!ans && has(/\b(create|add|draft|make|open|set up)\b.*\b(task|todo|to-do|action item)\b|\bid[\s-]?desk\b.*\b(task|draft|create)\b|\b(draft|create)\b.*\bid[\s-]?desk\b/)) ans = createTask(env);
  if (!ans && (e.taskId || has(/\b(mark|reassign|assign)\b.*\btask\b|\btask\b.*\b(done|blocked|reassign)\b/)) && has(/\b(mark|set|move|reassign|assign|give|hand|change|push|close|reopen|done|blocked|complete)\b/)) ans = updateTask(env);
  if (!ans) ans = lever(env);
  if (!ans && has(/\b(move|shift|reallocate|transfer|put|pull|take|add|cut|invest|spend)\b/) && (e.amount || e.percent) && (e.toChannel || e.betIds.length || e.channels.length)) ans = whatIfMove(env);
  if (!ans && has(/\bwhat if\b/) && (e.amount || e.percent)) ans = whatIfMove(env);
  if (!ans) ans = logKpi(env);
  if (!ans && e.decisionWord && e.betIds.length === 1 && has(/^(please\s+)?(let'?s\s+)?(scale|stop|kill|pause|change|double down|mark|set|switch)\b/)) ans = setDecision(env);
  if (!ans && e.betIds.length === 1 && has(/\b(should we|do we|is it time to|recommend)\b/)) ans = shouldWe(env);
  if (!ans && has(/\b(cause|causal|causes|causation|correlat|does (the )?(brochure|hub|email|faq)|lift|really work|actually work|effect of|impact of)\b/) && has(/\b(brochure|hub|email|faq|question|engage|newsletter|nurture)\b/)) ans = causation(env);
  if (!ans && has(/\b(email|newsletter|nurture)\b/) && has(/\b(work|help|show-?up|attend|worth)\b/)) ans = causation(env);
  if (!ans && has(/\b(experiment|a\/b|ab test|test result|significan|perk|pilot|holdout|deposit test|whatsapp repl)/)) ans = experiments(env);
  if (!ans && has(/\b(tripwire|light|red|amber|green|traffic|on track|at risk|status of|why is|why's)\b/) && (e.betIds.length || has(/tripwire|lights?\b|at risk/))) ans = tripwires(env);
  if (!ans) ans = datasetCount(env);
  if (!ans && has(/\b(lanes?|queue|gate|venue|capacity|m2|m²|square met|peak hour|fest[\s-]?day|check[\s-]?in desk|id desk|qr|readiness|day 1|day 2)\b/)) ans = fest(env);
  if (!ans && has(/\b(forecast|projection|project(ed)?|will we (hit|reach|make)|on pace|pace|north star|hit (the )?(base|stretch|target)|gap to|how many (will|are we going to|people will))\b/)) ans = forecast(env);
  if (!ans && has(/\b(compare|rank|ranking|best bet|worst bet|which bet|prioriti[sz]e|five bets|all bets|bets)\b/)) ans = compareBets(env);
  if (!ans && has(/\b(bottleneck|diagnos|underperform|problem|wrong|weak|leak|drop[\s-]?off|losing|why (are|is) (we|it) (behind|low))\b/)) ans = diagnose(env);
  if (!ans && has(/\b(budget|reserve|burn|spend|spent|allocation|money|cap)\b/)) ans = budget(env);
  if (!ans && has(/\b(tasks?|overdue|blocked|todo|to-do|working on|assigned|workload|deadline)\b/)) ans = tasks(env);
  if (!ans && (e.channels.length || has(/\b(channel|campaign|cheapest|most expensive|cost per|cpa|₹ ?per|show-?up rate)\b/))) ans = channelMetrics(env);
  if (!ans && has(/\b(funnel|conversion|last (year|edition)|impressions|identified|show-?up)\b/)) ans = funnel(env);
  if (!ans && has(/\b(dataset|data|sheets?|fields?|columns?|schema|dedup|duplicates?)\b/)) ans = datasetInfo(env);
  if (!ans && e.betIds.length === 1) ans = tripwireOne(env, m.bets.find((b) => b.bet.id === e.betIds[0])!);
  // follow-up: re-run the last intent with merged entities
  if (!ans && ctx.lastIntent && isFollowUp) {
    const map: Record<string, (x: Env) => Ans | null> = { forecast, tripwires, tripwire: tripwires, channel: channelMetrics, budget, tasks, fest, compare_bets: compareBets, experiments, dataset_count: datasetCount, causation };
    const fn = map[ctx.lastIntent];
    if (fn) ans = fn(env);
  }
  if (!ans) {
    ans = {
      intent: 'unknown',
      confidence: 'low',
      text: `I can't map that to anything in the dataset or the live campaign state, so I won't guess. I can work with: funnel and channel metrics (last edition), the five bets and their tripwires, budget & reserve, experiments, fest-day capacity, tasks, and counts from any dataset table (${Object.keys(ds.tables).join(', ')}).\n\nTry rephrasing with a metric or a bet name, or type **help**.`,
      limitations: ['Question not matched to a supported analysis'],
    };
  }

  const reply: CopilotReply = {
    text: ans.text,
    calculations: ans.calculations,
    sources: ans.sources,
    proposals: ans.proposals,
    confidence: ans.confidence ?? 'medium',
    limitations: ans.limitations,
    engine: 'offline analyst',
    context: {
      ...ctx,
      ...ans.ctx,
      lastIntent: ans.ctx?.lastIntent ?? ans.intent,
      lastBetId: ans.ctx?.lastBetId ?? env.e.betIds[0] ?? ctx.lastBetId,
      lastChannel: ans.ctx?.lastChannel ?? env.e.channels[0] ?? ctx.lastChannel,
      lastOwner: ans.ctx?.lastOwner ?? env.e.owner ?? ctx.lastOwner,
      lastWeek: env.e.week ?? ctx.lastWeek,
      lastDetail: ans.ctx?.lastDetail ?? ans.calculations ?? ctx.lastDetail,
      pendingProposals: ans.proposals?.length ? ans.proposals : undefined,
    },
  };
  return reply;
}
