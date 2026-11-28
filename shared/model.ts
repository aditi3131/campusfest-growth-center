// The growth model: one pure function from (app state + dataset facts) to every
// derived number in the app. The dashboard and the copilot both call computeModel,
// so an edit anywhere changes every view and every copilot answer consistently.
import type { AppState, Bet, ChannelKey, DatasetFacts, Decision, Experiment, Light, Provenance } from './types.js';
import { addDays } from './format.js';

export interface ChannelModel {
  key: ChannelKey;
  label: string;
  campaignName: string;
  owner: string;
  betId: string | null;
  budget: number;
  lastSpend: number;
  lastRegs: number;
  lastAttended: number;
  costPerReg: number;
  costPerRegSource: Provenance;
  showUp: number;
  showUpSource: Provenance;
  ceiling: number;
  perfFactor: number;
  demandCap: number;
  regs: number;
  attendees: number;
  noShows: number;
  identified: number;
  impressions: number;
  costPerAttendee: number;
  budgetLimited: boolean;
  headroomRegs: number;
  budgetToFill: number;
  costPerExtraAttendee: number; // ₹ per extra attendee at this channel's rates
}

export interface ScenarioFunnel {
  name: string;
  impressions: number;
  identified: number;
  registered: number;
  channelAttendees: number;
  depositLift: number;
  waitlistLift: number;
  idFixLift: number;
  walkIns: number;
  attended: number;
  showUp: number; // (attended - walkIns) / registered
  spend: number;
  costPerAttendee: number;
  channels: ChannelModel[];
}

export interface TripwireEval {
  betId: string;
  light: Light;
  provisional: boolean;
  cum: number;
  plannedToDate: number;
  projected: number;
  elapsedWeeks: number;
  totalWeeks: number;
  ratioToScale: number;
  perfFactor: number;
  planCurve: number[]; // cumulative plan, index 0 = week 1
  actualCurve: (number | null)[]; // cumulative actuals
  recommended: Decision;
  reason: string;
  flags: string[];
  calc: string[];
}

export interface BetModel {
  bet: Bet;
  tripwire: TripwireEval;
  totalBudget: number;
  lastYearBudget: number;
  extraBudget: number;
  contributionPlan: number;
  contributionLive: number;
  costPerExtraAttendee: number;
  ownerLoad: number; // bets owned by same owner
}

export interface ExperimentResult {
  id: string;
  rates: number[];
  diff: number;
  z: number;
  pValue: number;
  significant: boolean;
  requiredPerArm: number;
  passesThreshold: boolean | null;
  verdict: string;
  causal: boolean;
}

export interface RunRateWeek {
  week: number;
  start: string;
  lastYearCumAttended: number;
  basePath: number;
  stretchPath: number;
  planCumRegs: number;
  actualRegs: number | null;
  actualCumRegs: number | null;
  actualCumExpected: number | null; // Σ odds of registrants so far
  projection: number | null;
  provenance: Provenance | null;
}

export interface RunRate {
  weeks: RunRateWeek[];
  lastActualWeek: number;
  cumRegs: number;
  planCumRegsToDate: number;
  pace: number;
  odds: { none: number; one: number; both: number };
  mixOdds: number;
  lockedIn: number;
  projectedRegs: number;
  remainingRegs: number;
  leverExtras: number;
  walkIns: number;
  forecast: number;
  gapToStretch: number;
  gapToBase: number;
  calc: string[];
}

export interface BudgetModel {
  cap: number;
  allocated: number;
  unallocated: number;
  spentToDate: number;
  spentByChannel: Record<ChannelKey, number>;
  plannedBurnToDate: number;
  burnPct: number;
  reserveBudget: number;
  reserveSpent: number;
  reserveAvailable: number;
  pulls: number;
  returns: number;
  weeklyBurn: { week: number; spend: number; cum: number; planCum: number; lastYearCum: number }[];
  overCap: boolean;
}

export interface FestModel {
  forecast: number;
  busiestDay: number;
  areaNeeded: number;
  areaOk: boolean;
  peakHour: number;
  lanesNeeded: number;
  lanesOk: boolean;
  laneUtilization: number;
  qrIssued: number;
  qrVerified: number;
  qrVerifiedShare: number;
  qrThreshold: number;
  qrOk: boolean;
  readinessDone: number;
  readinessTotal: number;
}

export interface Alert {
  severity: 'critical' | 'warning' | 'info' | 'good';
  area: string;
  title: string;
  detail: string;
  betId?: string;
}

export interface ModelOutput {
  channels: ChannelModel[];
  scenarios: { lastEdition: ScenarioFunnel; statusQuo: ScenarioFunnel; base: ScenarioFunnel; stretch: ScenarioFunnel; live: ScenarioFunnel };
  bets: BetModel[];
  experiments: ExperimentResult[];
  runRate: RunRate;
  budget: BudgetModel;
  fest: FestModel;
  alerts: Alert[];
  walkIns: number;
  weekDates: string[];
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const r0 = (x: number) => Math.round(x);
const fmt = (x: number) => Math.round(x).toLocaleString('en-IN');
const p1 = (x: number) => `${(x * 100).toFixed(1)}%`;

export const BET_CHANNEL: Partial<Record<ChannelKey, string>> = {
  college_partners: 'league',
  ambassadors: 'ambassador',
  referrals: 'squad',
  organic: 'hub',
  community: 'hub',
};

// ------------------------------------------------------------------ experiments

function normCdf(x: number): number {
  // Abramowitz-Stegun approximation
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

export function twoProportion(n1: number, c1: number, n2: number, c2: number) {
  const pA = n1 ? c1 / n1 : 0;
  const pB = n2 ? c2 / n2 : 0;
  const pooled = n1 + n2 ? (c1 + c2) / (n1 + n2) : 0;
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / Math.max(n1, 1) + 1 / Math.max(n2, 1)));
  const z = se > 0 ? (pB - pA) / se : 0;
  const pValue = 2 * (1 - normCdf(Math.abs(z)));
  const delta = Math.abs(pB - pA) || 0.01;
  const requiredPerArm = Math.ceil((2 * Math.pow(1.96 + 0.84, 2) * pooled * (1 - pooled)) / (delta * delta));
  return { pA, pB, diff: pB - pA, z, pValue, significant: pValue < 0.05, requiredPerArm };
}

export function evaluateExperiment(e: Experiment): ExperimentResult {
  const rates = e.arms.map((a) => (a.n ? a.conversions / a.n : 0));
  if (e.design === 'ab' && e.arms.length >= 2) {
    const [a, b] = e.arms;
    const t = twoProportion(a.n, a.conversions, b.n, b.conversions);
    const passes = e.threshold !== undefined ? t.pB >= e.threshold : null;
    let verdict: string;
    if (a.n + b.n === 0) verdict = 'No data yet.';
    else if (e.threshold !== undefined)
      verdict = passes
        ? `${b.name} ${p1(t.pB)} clears the ${p1(e.threshold)} threshold (diff vs ${a.name} ${(t.diff * 100).toFixed(1)} pp, p=${t.pValue.toFixed(2)}).`
        : `${b.name} ${p1(t.pB)} is below the ${p1(e.threshold)} threshold → stop this arm.`;
    else
      verdict = t.significant
        ? `${t.diff > 0 ? b.name : a.name} wins (${(Math.abs(t.diff) * 100).toFixed(1)} pp, p=${t.pValue.toFixed(3)}).`
        : `Not enough evidence to call a winner (p=${t.pValue.toFixed(2)}); need ≈${fmt(t.requiredPerArm)} per arm to detect a ${(Math.abs(t.diff) * 100).toFixed(1)} pp gap — current ${fmt(Math.min(a.n, b.n))}.`;
    return { id: e.id, rates, diff: t.diff, z: t.z, pValue: t.pValue, significant: t.significant, requiredPerArm: t.requiredPerArm, passesThreshold: passes, verdict, causal: true };
  }
  if (e.design === 'pilot_vs_baseline') {
    const arm = e.arms[0];
    const weeks = Math.max(1, arm?.extra?.weeks ?? 1);
    const perWeek = (arm?.conversions ?? 0) / weeks;
    const base = e.baselineRate ?? 0;
    const lift = base ? perWeek / base - 1 : 0;
    const holdout = e.arms[1];
    const holdoutPerWeek = holdout ? holdout.conversions / Math.max(1, holdout.extra?.weeks ?? 1) : null;
    const verdict =
      `Pilot ${perWeek.toFixed(1)}/wk vs ${base}/wk baseline (${lift >= 0 ? '+' : ''}${(lift * 100).toFixed(0)}%)` +
      (holdoutPerWeek !== null ? `; holdout colleges ${holdoutPerWeek.toFixed(1)}/wk — difference is the overlap-adjusted lift.` : '.') +
      ' Pilot vs last-year baseline is not randomized: seasonality and the ambassador overlap can inflate it.';
    return { id: e.id, rates: [perWeek, holdoutPerWeek ?? 0], diff: lift, z: 0, pValue: NaN, significant: false, requiredPerArm: 0, passesThreshold: base ? perWeek >= base : null, verdict, causal: false };
  }
  // observational
  const [a, b] = e.arms;
  const t = a && b ? twoProportion(a.n, a.conversions, b.n, b.conversions) : null;
  return {
    id: e.id,
    rates,
    diff: t?.diff ?? 0,
    z: t?.z ?? 0,
    pValue: t?.pValue ?? NaN,
    significant: t?.significant ?? false,
    requiredPerArm: 0,
    passesThreshold: null,
    verdict: t
      ? `${b.name} ${p1(t.pB)} vs ${a.name} ${p1(t.pA)} (${(t.diff * 100).toFixed(1)} pp). Observational: people who choose to engage differ — correlation, not causation. Use a randomized hub prompt to test cause.`
      : 'No data.',
    causal: false,
  };
}

// ------------------------------------------------------------------ tripwires

export function evaluateTripwire(bet: Bet, state: AppState, facts: DatasetFacts, expResults: ExperimentResult[]): TripwireEval {
  const cw = state.settings.currentWeek;
  const k = bet.kpi;
  const flags: string[] = [];
  const calc: string[] = [];

  // Show-up Engine: KPI is the deposit arm's form completion from the A/B test.
  if (k.isRate) {
    const exp = state.experiments.find((e) => e.betId === bet.id && e.design === 'ab');
    const res = exp ? expResults.find((r) => r.id === exp.id) : undefined;
    const treat = exp?.arms[1];
    const has = !!treat && treat.n > 0;
    const rate = has ? treat!.conversions / treat!.n : 0;
    const thr = k.scaleAt / 100;
    const light: Light = !has ? 'Pending' : rate >= thr ? 'Scale' : 'Stop';
    const provisional = has && (cw < k.tripwireWeek || exp?.status !== 'Complete');
    calc.push(`Deposit-arm completion = ${fmt(treat?.conversions ?? 0)} ÷ ${fmt(treat?.n ?? 0)} = ${p1(rate)}`);
    calc.push(`Threshold ≥ ${p1(thr)} (deck). Dataset baseline completion last year = ${p1(facts.formCompletion.rate)} (${fmt(facts.formCompletion.completed)}/${fmt(facts.formCompletion.starters)} identified form starters).`);
    if (res) calc.push(`vs control: ${res.verdict}`);
    return {
      betId: bet.id,
      light,
      provisional,
      cum: rate * 100,
      plannedToDate: k.scaleAt,
      projected: rate * 100,
      elapsedWeeks: Math.min(cw, k.tripwireWeek),
      totalWeeks: k.tripwireWeek,
      ratioToScale: thr ? rate / thr : 0,
      perfFactor: light === 'Stop' ? 0 : 1,
      planCurve: Array(12).fill(k.scaleAt),
      actualCurve: Array(12).fill(null),
      recommended: light === 'Pending' ? 'Pending' : light,
      reason: !has
        ? 'No A/B data yet.'
        : light === 'Scale'
          ? `Deposit arm completes at ${p1(rate)} ≥ ${p1(thr)}: keep the deposit and roll WhatsApp reminders to all registrants.`
          : `Deposit arm completes at ${p1(rate)} < ${p1(thr)}: stop the deposit (keep WhatsApp + waitlist release).`,
      flags,
      calc,
    };
  }

  const start = bet.startWeek;
  const trip = k.tripwireWeek;
  const totalWeeks = trip - start + 1;
  const planCurve: number[] = [];
  const slope = k.scaleAt / totalWeeks;
  for (let w = 1; w <= 12; w++) planCurve.push(w < start ? 0 : r0(slope * (w - start + 1)));
  const actualCurve: (number | null)[] = [];
  let cum = 0;
  let lastWithData = 0;
  for (let w = 1; w <= 12; w++) {
    const v = k.actuals[w - 1];
    if (w <= cw && v !== null && v !== undefined) {
      cum += v;
      lastWithData = w;
      actualCurve.push(cum);
    } else actualCurve.push(w <= cw && w >= start && lastWithData ? cum : null);
  }
  const cumAtTrip = actualCurve.slice(0, trip).reduce<number>((m, v) => (v !== null ? v : m), 0);
  const elapsed = clamp(Math.min(cw, trip) - start + 1, 0, totalWeeks);
  if (cw < start || lastWithData === 0) {
    return {
      betId: bet.id,
      light: 'Pending',
      provisional: true,
      cum: 0,
      plannedToDate: elapsed > 0 ? planCurve[Math.min(cw, 12) - 1] : 0,
      projected: 0,
      elapsedWeeks: elapsed,
      totalWeeks,
      ratioToScale: 0,
      perfFactor: 1,
      planCurve,
      actualCurve,
      recommended: 'Pending',
      reason: cw < start ? `Starts in week ${start}; tripwire reads in week ${trip}.` : 'No KPI actuals logged yet.',
      flags,
      calc: [`Plan: reach ${fmt(k.scaleAt)} ${k.unit} by week ${trip} (≈${slope.toFixed(1)}/wk from week ${start}).`],
    };
  }
  const provisional = cw < trip;
  const runWeeks = clamp(Math.min(lastWithData, trip) - start + 1, 1, totalWeeks);
  const cumForProj = provisional ? cum : cumAtTrip;
  const projected = provisional ? (cumForProj / runWeeks) * totalWeeks : cumAtTrip;
  const light: Light = projected >= k.scaleAt ? 'Scale' : projected >= k.changeAt ? 'Change' : 'Stop';
  const plannedToDate = planCurve[Math.min(cw, 12) - 1] ?? 0;
  const ratioToScale = projected / k.scaleAt;
  calc.push(`Cumulative ${k.unit} through week ${Math.min(lastWithData, provisional ? cw : trip)} = ${fmt(cumForProj)} (plan to date ${fmt(plannedToDate)}).`);
  if (provisional)
    calc.push(`Run-rate projection to week ${trip} = ${fmt(cumForProj)} ÷ ${runWeeks} wk × ${totalWeeks} wk = ${fmt(projected)}.`);
  calc.push(`Bands: Scale ≥ ${fmt(k.scaleAt)} · Change ${fmt(k.changeAt)}–${fmt(k.scaleAt - 1)} · Stop < ${fmt(k.changeAt)} → ${light}.`);
  calc.push(`Performance factor for the forecast = ${fmt(projected)} ÷ ${fmt(k.scaleAt)} = ${ratioToScale.toFixed(2)} (clamped 0.3–1.5).`);

  if (bet.id === 'ambassador') {
    const issued = state.fest.qrPassesIssued;
    const share = issued > 0 ? cum / issued : 0;
    const thr = facts.gate.ambassadorVerifiedShare;
    calc.push(`Verified passes ${fmt(cum)} ÷ issued ${fmt(issued)} = ${p1(share)} vs ${p1(thr)} threshold (last year's ambassador verified share: ${facts.gate.ambassadorAttended}/(${facts.gate.ambassadorAttended}+${facts.gate.ambassadorNeverVerified})).`);
    if (issued > 0 && share < thr) flags.push(`Verified share ${p1(share)} < ${p1(thr)} → ID-desk action`);
  }
  const bandReason =
    light === 'Scale' ? bet.scaleAction : light === 'Change' ? bet.changeAction : bet.stopAction;
  return {
    betId: bet.id,
    light,
    provisional,
    cum: cumForProj,
    plannedToDate,
    projected,
    elapsedWeeks: elapsed,
    totalWeeks,
    ratioToScale,
    perfFactor: clamp(ratioToScale, 0.3, 1.5),
    planCurve,
    actualCurve,
    recommended: light,
    reason: `${provisional ? 'Tracking' : 'Read'} ${light}: ${fmt(projected)} ${provisional ? 'projected' : 'actual'} vs ${fmt(k.scaleAt)} scale / ${fmt(k.changeAt)} stop line. ${bandReason}`,
    flags,
    calc,
  };
}

// ------------------------------------------------------------------ scenarios

interface ScenarioOpts {
  name: string;
  perf: Record<string, number>; // betId -> factor (1 = plan)
  stopped: Set<string>;
  deposit: boolean;
  waitlist: boolean;
  idFix: boolean;
}

function scenario(state: AppState, facts: DatasetFacts, o: ScenarioOpts, walkIns: number): ScenarioFunnel {
  const channels: ChannelModel[] = state.channels.map((plan) => {
    const f = facts.channels.find((c) => c.key === plan.key);
    const costPerReg = plan.costPerRegOverride ?? f?.costPerReg ?? 100;
    const showUp = plan.showUpOverride ?? f?.showUp ?? 0.7;
    const betId = BET_CHANNEL[plan.key] ?? null;
    const lastRegs = f?.registered ?? 0;
    const perf = betId ? (o.perf[betId] ?? 1) : 1;
    const stopped = betId ? o.stopped.has(betId) : false;
    const demandCap = stopped ? Math.min(plan.ceiling, lastRegs) : plan.ceiling * perf;
    const budgetRegs = costPerReg > 0 ? plan.budget / costPerReg : 0;
    const regs = Math.max(0, Math.min(budgetRegs, demandCap));
    const attendees = regs * showUp;
    return {
      key: plan.key,
      label: f?.label ?? plan.key,
      campaignName: f?.campaignName ?? plan.key,
      owner: f?.owner ?? '',
      betId,
      budget: plan.budget,
      lastSpend: f?.spend ?? 0,
      lastRegs,
      lastAttended: f?.attended ?? 0,
      costPerReg,
      costPerRegSource: plan.costPerRegOverride != null ? 'U' : 'D',
      showUp,
      showUpSource: plan.showUpOverride != null ? 'U' : 'D',
      ceiling: plan.ceiling,
      perfFactor: perf,
      demandCap,
      regs,
      attendees,
      noShows: regs - attendees,
      identified: regs * (f?.identifiedPerReg ?? 1.2),
      impressions: regs * (f?.impressionsPerReg ?? 250),
      costPerAttendee: attendees > 0 ? plan.budget / attendees : 0,
      budgetLimited: budgetRegs < demandCap - 0.5,
      headroomRegs: Math.max(0, demandCap - regs),
      budgetToFill: Math.max(0, demandCap * costPerReg - plan.budget),
      costPerExtraAttendee: showUp > 0 ? costPerReg / showUp : Infinity,
    };
  });
  const registered = channels.reduce((s, c) => s + c.regs, 0);
  const channelAttendees = channels.reduce((s, c) => s + c.attendees, 0);
  const noShows = channels.reduce((s, c) => s + c.noShows, 0);
  const depositLift = o.deposit ? noShows * state.levers.depositNoShowCut : 0;
  const waitlistLift = o.waitlist ? state.levers.waitlistAttendees : 0;
  const amb = channels.find((c) => c.key === 'ambassadors');
  const idFixLift = o.idFix && amb ? amb.attendees * facts.gate.idFixRecoveryRate : 0;
  const attended = channelAttendees + depositLift + waitlistLift + idFixLift + walkIns;
  const spend = channels.reduce((s, c) => s + c.budget, 0);
  return {
    name: o.name,
    impressions: channels.reduce((s, c) => s + c.impressions, 0),
    identified: channels.reduce((s, c) => s + c.identified, 0) + walkIns,
    registered,
    channelAttendees,
    depositLift,
    waitlistLift,
    idFixLift,
    walkIns,
    attended,
    showUp: registered > 0 ? (attended - walkIns) / registered : 0,
    spend,
    costPerAttendee: attended > 0 ? spend / attended : 0,
    channels,
  };
}

function lastEdition(facts: DatasetFacts): ScenarioFunnel {
  const f = facts.funnel;
  return {
    name: 'Last edition (dataset)',
    impressions: f.impressions,
    identified: f.identified,
    registered: f.registered,
    channelAttendees: f.attendedRegistered,
    depositLift: 0,
    waitlistLift: 0,
    idFixLift: 0,
    walkIns: f.walkIns,
    attended: f.attended,
    showUp: f.showUp,
    spend: f.spend,
    costPerAttendee: f.costPerAttendee,
    channels: [],
  };
}

function statusQuo(facts: DatasetFacts, cap: number): ScenarioFunnel {
  const f = facts.funnel;
  const k = f.spend > 0 ? cap / f.spend : 1;
  const att = f.attendedRegistered * k + f.walkIns;
  return {
    name: 'Status quo (same mix, full cap)',
    impressions: f.impressions * k,
    identified: (f.identified - f.walkIns) * k + f.walkIns,
    registered: f.registered * k,
    channelAttendees: f.attendedRegistered * k,
    depositLift: 0,
    waitlistLift: 0,
    idFixLift: 0,
    walkIns: f.walkIns,
    attended: att,
    showUp: f.showUp,
    spend: cap,
    costPerAttendee: cap / att,
    channels: [],
  };
}

// ------------------------------------------------------------------ main

export function weekStart(state: AppState, week: number): string {
  return addDays(state.settings.campaignStart, (week - 1) * 7);
}

export function computeModel(state: AppState, facts: DatasetFacts): ModelOutput {
  const walkIns = state.settings.walkInsOverride ?? facts.funnel.walkIns;
  const experiments = state.experiments.map(evaluateExperiment);
  const tripwires = state.bets.map((b) => evaluateTripwire(b, state, facts, experiments));

  const stopped = new Set(state.bets.filter((b) => b.decision === 'Stop').map((b) => b.id));
  const perf: Record<string, number> = {};
  for (const t of tripwires) perf[t.betId] = t.perfFactor;

  const engineTrip = tripwires.find((t) => t.betId === 'showup');
  // Stopping the Show-up Engine stops the deposit; WhatsApp + waitlist release stay (deck: "or stop deposit").
  const depositLive =
    state.levers.depositEnabled && !stopped.has('showup') && engineTrip?.light !== 'Stop';
  const waitlistLive = state.levers.waitlistEnabled;
  const idFixLive = state.levers.idFixEnabled && !stopped.has('ambassador');

  const base = scenario(state, facts, { name: 'Base (plan, no show-up levers)', perf: {}, stopped: new Set(), deposit: false, waitlist: false, idFix: false }, walkIns);
  const stretch = scenario(state, facts, { name: 'Stretch (plan + show-up levers)', perf: {}, stopped: new Set(), deposit: true, waitlist: true, idFix: true }, walkIns);
  const live = scenario(state, facts, { name: 'Live model (KPIs + decisions)', perf, stopped, deposit: depositLive, waitlist: waitlistLive, idFix: idFixLive }, walkIns);

  // ---- bets
  const ownerCount = new Map<string, number>();
  for (const b of state.bets) for (const o of b.owner.split(/,\s*/)) ownerCount.set(o, (ownerCount.get(o) ?? 0) + 1);
  const bets: BetModel[] = state.bets.map((bet) => {
    const trip = tripwires.find((t) => t.betId === bet.id)!;
    const chLive = live.channels.filter((c) => bet.channelKeys.includes(c.key));
    const chPlan = stretch.channels.filter((c) => bet.channelKeys.includes(c.key));
    const totalBudget = chLive.reduce((s, c) => s + c.budget, 0);
    const lastYearBudget = chLive.reduce((s, c) => s + c.lastSpend, 0);
    let contributionPlan = chPlan.reduce((s, c) => s + c.attendees - c.lastAttended, 0);
    let contributionLive = chLive.reduce((s, c) => s + c.attendees - c.lastAttended, 0);
    if (bet.id === 'ambassador') {
      contributionPlan += stretch.idFixLift;
      contributionLive += live.idFixLift;
    }
    if (bet.id === 'showup') {
      contributionPlan = stretch.depositLift + stretch.waitlistLift;
      contributionLive = live.depositLift + live.waitlistLift;
    }
    const extraBudget = totalBudget - lastYearBudget;
    return {
      bet,
      tripwire: trip,
      totalBudget,
      lastYearBudget,
      extraBudget,
      contributionPlan,
      contributionLive,
      costPerExtraAttendee: contributionLive > 0 && extraBudget > 0 ? extraBudget / contributionLive : 0,
      ownerLoad: Math.max(...bet.owner.split(/,\s*/).map((o) => ownerCount.get(o) ?? 1)),
    };
  });

  // ---- run-rate forecast (Monday north star)
  const ly = facts.lastYearWeekly;
  const lyTotalRegs = ly[ly.length - 1]?.cumRegs || 1;
  const lyTotalAtt = ly[ly.length - 1]?.cumAttended || 1;
  const cut = depositLive ? state.levers.depositNoShowCut : 0;
  const adj = (p: number) => 1 - (1 - p) * (1 - cut);
  const odds = {
    none: adj(facts.cohortsAllRegs.none.rate),
    one: adj(facts.cohortsAllRegs.one.rate),
    both: adj(facts.cohortsAllRegs.both.rate),
  };
  const targetRegs = live.registered;
  const cw = state.settings.currentWeek;
  let cumRegs = 0;
  let locked = 0;
  let lastActualWeek = 0;
  const weeks: RunRateWeek[] = [];
  const baseRegAtt = state.settings.baseTarget - walkIns;
  const stretchRegAtt = state.settings.stretchTarget - walkIns;
  for (let w = 1; w <= 12; w++) {
    const a = state.weekly.find((x) => x.week === w);
    const has = !!a && w <= cw && (a.regsNone ?? null) !== null;
    let actualRegs: number | null = null;
    if (has) {
      const n = a!.regsNone ?? 0,
        o1 = a!.regsOne ?? 0,
        b = a!.regsBoth ?? 0;
      actualRegs = n + o1 + b;
      cumRegs += actualRegs;
      locked += n * odds.none + o1 * odds.one + b * odds.both;
      lastActualWeek = w;
    }
    const share = (ly[w - 1]?.cumRegs ?? lyTotalRegs) / lyTotalRegs;
    const shareAtt = (ly[w - 1]?.cumAttended ?? lyTotalAtt) / lyTotalAtt;
    weeks.push({
      week: w,
      start: weekStart(state, w),
      lastYearCumAttended: ly[w - 1]?.cumAttended ?? 0,
      basePath: baseRegAtt * shareAtt,
      stretchPath: stretchRegAtt * shareAtt,
      planCumRegs: targetRegs * share,
      actualRegs,
      actualCumRegs: has ? cumRegs : null,
      actualCumExpected: has ? locked : null,
      projection: null,
      provenance: has ? a!.provenance : null,
    });
  }
  const planToDate = lastActualWeek ? weeks[lastActualWeek - 1].planCumRegs : 0;
  const pace = planToDate > 0 ? cumRegs / planToDate : 1;
  const mixOdds = cumRegs > 0 ? locked / cumRegs : live.channelAttendees / Math.max(1, live.registered);
  const remainingRegs = Math.max(0, targetRegs - planToDate) * pace;
  const projectedRegs = cumRegs + remainingRegs;
  const leverExtras = (live.waitlistLift + live.idFixLift) * (lastActualWeek ? pace : 1);
  const forecast = locked + remainingRegs * mixOdds + leverExtras + walkIns;
  // projection line
  for (const wk of weeks) {
    if (wk.week < lastActualWeek) continue;
    if (wk.week === lastActualWeek) {
      wk.projection = locked;
      continue;
    }
    const regsBy = cumRegs + Math.max(0, wk.planCumRegs - planToDate) * pace;
    wk.projection = locked + (regsBy - cumRegs) * mixOdds;
  }
  const runCalc = [
    `Registrations logged weeks 1–${lastActualWeek || 0}: ${fmt(cumRegs)} vs plan ${fmt(planToDate)} → pace ${pace.toFixed(2)}×`,
    `Odds per registrant (dataset, all registrations by engagement${cut ? `, deposit cuts no-shows ${p1(cut)}` : ''}): none ${p1(odds.none)} · brochure-or-question ${p1(odds.one)} · both ${p1(odds.both)}`,
    `Locked-in expected attendees = Σ regs × odds = ${fmt(locked)} (mix odds ${p1(mixOdds)})`,
    `Remaining regs = (plan ${fmt(targetRegs)} − ${fmt(planToDate)}) × pace ${pace.toFixed(2)} = ${fmt(remainingRegs)} → × ${p1(mixOdds)} = ${fmt(remainingRegs * mixOdds)}`,
    `+ waitlist release & ID-fix ${fmt(leverExtras)} + walk-ins ${fmt(walkIns)} = forecast ${fmt(forecast)}`,
  ];
  const runRate: RunRate = {
    weeks,
    lastActualWeek,
    cumRegs,
    planCumRegsToDate: planToDate,
    pace,
    odds,
    mixOdds,
    lockedIn: locked,
    projectedRegs,
    remainingRegs,
    leverExtras,
    walkIns,
    forecast,
    gapToStretch: forecast - state.settings.stretchTarget,
    gapToBase: forecast - state.settings.baseTarget,
    calc: runCalc,
  };

  // ---- budget
  const spentByChannel = {} as Record<ChannelKey, number>;
  for (const c of state.channels) spentByChannel[c.key] = 0;
  const weeklyBurn: BudgetModel['weeklyBurn'] = [];
  let cumSpend = 0;
  const lyTotalSpend = ly[ly.length - 1]?.cumSpend || 1;
  for (let w = 1; w <= 12; w++) {
    const a = state.weekly.find((x) => x.week === w);
    let s = 0;
    if (a && w <= cw) for (const [k, v] of Object.entries(a.spend)) {
      s += v ?? 0;
      spentByChannel[k as ChannelKey] = (spentByChannel[k as ChannelKey] ?? 0) + (v ?? 0);
    }
    cumSpend += s;
    weeklyBurn.push({ week: w, spend: s, cum: cumSpend, planCum: (state.settings.budgetCap * (ly[w - 1]?.cumSpend ?? 0)) / lyTotalSpend, lastYearCum: ly[w - 1]?.cumSpend ?? 0 });
  }
  const allocated = state.channels.reduce((s, c) => s + c.budget, 0);
  const reserve = state.channels.find((c) => c.key === 'paid_social');
  const reserveBudget = reserve?.budget ?? 0;
  const reserveSpent = spentByChannel.paid_social ?? 0;
  const budget: BudgetModel = {
    cap: state.settings.budgetCap,
    allocated,
    unallocated: state.settings.budgetCap - allocated,
    spentToDate: cumSpend,
    spentByChannel,
    plannedBurnToDate: weeklyBurn[Math.max(0, Math.min(cw, 12) - 1)]?.planCum ?? 0,
    burnPct: cumSpend / state.settings.budgetCap,
    reserveBudget,
    reserveSpent,
    reserveAvailable: reserveBudget - reserveSpent,
    pulls: state.budgetMoves.filter((m) => m.from === 'paid_social').reduce((s, m) => s + m.amount, 0),
    returns: state.budgetMoves.filter((m) => m.to === 'paid_social').reduce((s, m) => s + m.amount, 0),
    weeklyBurn,
    overCap: allocated > state.settings.budgetCap,
  };

  // ---- fest day
  const fs = state.fest;
  const festForecast = runRate.lastActualWeek ? runRate.forecast : live.attended;
  const busiestDay = festForecast * facts.days.day1Share;
  const peakHour = busiestDay * facts.days.peakShareOfDay;
  const lanesNeeded = Math.max(1, Math.ceil(peakHour / (fs.lanePerHour * fs.targetUtilization)));
  const ambBet = state.bets.find((b) => b.id === 'ambassador');
  const qrVerified = ambBet ? ambBet.kpi.actuals.slice(0, cw).reduce<number>((s, v) => s + (v ?? 0), 0) : 0;
  const qrShare = fs.qrPassesIssued > 0 ? qrVerified / fs.qrPassesIssued : 0;
  const fest: FestModel = {
    forecast: festForecast,
    busiestDay,
    areaNeeded: busiestDay / fs.densityPerM2,
    areaOk: fs.venueAreaM2 >= busiestDay / fs.densityPerM2,
    peakHour,
    lanesNeeded,
    lanesOk: fs.lanesPlanned >= lanesNeeded,
    laneUtilization: peakHour / (fs.lanePerHour * Math.max(1, fs.lanesPlanned)),
    qrIssued: fs.qrPassesIssued,
    qrVerified,
    qrVerifiedShare: qrShare,
    qrThreshold: facts.gate.ambassadorVerifiedShare,
    qrOk: fs.qrPassesIssued === 0 || qrShare >= facts.gate.ambassadorVerifiedShare,
    readinessDone: fs.readiness.filter((r) => r.done).length,
    readinessTotal: fs.readiness.length,
  };

  // ---- alerts
  const alerts: Alert[] = [];
  if (runRate.lastActualWeek) {
    const sev = runRate.forecast < state.settings.baseTarget ? 'critical' : runRate.forecast < state.settings.stretchTarget ? 'warning' : 'good';
    alerts.push({
      severity: sev,
      area: 'Forecast',
      title: `Run-rate forecast ${fmt(runRate.forecast)} vs stretch ${fmt(state.settings.stretchTarget)} (${runRate.gapToStretch >= 0 ? '+' : ''}${fmt(runRate.gapToStretch)})`,
      detail: `Registrations at ${pace.toFixed(2)}× plan pace through week ${runRate.lastActualWeek}. Base ${fmt(state.settings.baseTarget)} gap ${runRate.gapToBase >= 0 ? '+' : ''}${fmt(runRate.gapToBase)}.`,
    });
  }
  for (const b of bets) {
    const t = b.tripwire;
    if (t.light === 'Stop')
      alerts.push({ severity: 'critical', area: 'Tripwires', title: `${b.bet.name}: ${t.provisional ? 'tracking' : 'read'} STOP`, detail: t.reason, betId: b.bet.id });
    else if (t.light === 'Change')
      alerts.push({ severity: 'warning', area: 'Tripwires', title: `${b.bet.name}: ${t.provisional ? 'tracking' : 'read'} CHANGE`, detail: t.reason, betId: b.bet.id });
    for (const fl of t.flags) alerts.push({ severity: 'warning', area: 'Fest-day', title: `${b.bet.name}: ${fl}`, detail: 'Draft an ID-desk task (copilot can do it with your confirmation).', betId: b.bet.id });
    if (t.recommended !== 'Pending' && b.bet.decision !== 'Pending' && b.bet.decision !== t.recommended && !t.provisional)
      alerts.push({ severity: 'info', area: 'Decisions', title: `${b.bet.name}: decision ${b.bet.decision} differs from light ${t.recommended}`, detail: 'Either log the rationale or re-decide.', betId: b.bet.id });
  }
  if (budget.overCap) alerts.push({ severity: 'critical', area: 'Budget', title: `Allocated ₹${fmt(allocated)} exceeds the ₹${fmt(budget.cap)} cap`, detail: 'Return funds to the reserve or cut a line.' });
  if (budget.spentToDate > budget.plannedBurnToDate * 1.15 && budget.spentToDate > 0)
    alerts.push({ severity: 'warning', area: 'Budget', title: `Burn ahead of plan: ₹${fmt(budget.spentToDate)} vs ₹${fmt(budget.plannedBurnToDate)}`, detail: 'Spending faster than last year\'s curve scaled to the cap.' });
  for (const c of live.channels) {
    if (c.budget > 0 && c.showUp < 0.6)
      alerts.push({ severity: 'info', area: 'Diagnose', title: `${c.label}: show-up bottleneck (${p1(c.showUp)})`, detail: `₹${fmt(c.costPerExtraAttendee)} per extra attendee vs ≤₹110 for peer channels — keep it as the flex reserve, not a growth lever.` });
  }
  if (!fest.lanesOk) alerts.push({ severity: 'warning', area: 'Fest-day', title: `Gate lanes: ${fs.lanesPlanned} planned, ${lanesNeeded} needed`, detail: `Peak ≈${fmt(peakHour)}/h at ${p1(fs.targetUtilization)} target utilisation of ${fs.lanePerHour}/h per lane.` });
  if (!fest.areaOk) alerts.push({ severity: 'warning', area: 'Fest-day', title: `Venue ${fmt(fs.venueAreaM2)} m² < ${fmt(fest.areaNeeded)} m² needed`, detail: `Busiest day ≈${fmt(busiestDay)} at ${fs.densityPerM2}/m².` });
  const today = weekStart(state, cw);
  const overdue = state.tasks.filter((t) => t.status !== 'Done' && t.due < today);
  if (overdue.length) alerts.push({ severity: 'warning', area: 'Execution', title: `${overdue.length} overdue task${overdue.length > 1 ? 's' : ''}`, detail: overdue.slice(0, 3).map((t) => `${t.title} (${t.owner})`).join('; ') });
  const blocked = state.tasks.filter((t) => t.status === 'Blocked');
  if (blocked.length) alerts.push({ severity: 'warning', area: 'Execution', title: `${blocked.length} blocked task${blocked.length > 1 ? 's' : ''}`, detail: blocked.map((t) => `${t.title} (${t.owner})`).join('; ') });

  const order = { critical: 0, warning: 1, info: 2, good: 3 };
  alerts.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    channels: live.channels,
    scenarios: { lastEdition: lastEdition(facts), statusQuo: statusQuo(facts, state.settings.budgetCap), base, stretch, live },
    bets,
    experiments,
    runRate,
    budget,
    fest,
    alerts,
    walkIns,
    weekDates: Array.from({ length: 12 }, (_, i) => weekStart(state, i + 1)),
  };
}

/** Simulate moving ₹amount from one channel to another under current rates. */
export function simulateMove(state: AppState, facts: DatasetFacts, from: ChannelKey, to: ChannelKey, amount: number) {
  const before = computeModel(state, facts);
  const next: AppState = JSON.parse(JSON.stringify(state));
  const f = next.channels.find((c) => c.key === from);
  const t = next.channels.find((c) => c.key === to);
  if (!f || !t) return null;
  const amt = Math.min(amount, f.budget);
  f.budget -= amt;
  t.budget += amt;
  const after = computeModel(next, facts);
  const cb = (m: ModelOutput, k: ChannelKey) => m.channels.find((c) => c.key === k)!;
  return {
    amount: amt,
    before,
    after,
    fromBefore: cb(before, from),
    fromAfter: cb(after, from),
    toBefore: cb(before, to),
    toAfter: cb(after, to),
    deltaAttendees: after.scenarios.live.attended - before.scenarios.live.attended,
    deltaRunRate: after.runRate.forecast - before.runRate.forecast,
  };
}
