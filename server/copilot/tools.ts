// Tools exposed to the LLM copilot. Every tool reads the live state/dataset at call time.
import type { AppState, ChannelKey, CopilotContext, Proposal } from '../../shared/types.js';
import { computeModel, simulateMove } from '../../shared/model.js';
import { runQuery, type Dataset, type DatasetQuery } from '../dataset.js';
import { offlineAnswer } from './offline.js';
import { OWNERS } from '../../shared/seed.js';

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema
}

const CHANNELS: ChannelKey[] = ['referrals', 'organic', 'college_partners', 'community', 'ambassadors', 'paid_social', 'creators'];

export const TOOL_DEFS: ToolDef[] = [
  {
    name: 'get_live_snapshot',
    description:
      'Live campaign state computed by the growth model right now: settings (current week, targets, cap), scenario funnels (last edition, status quo, base, stretch, live), run-rate forecast with calculations, every bet with tripwire light/KPI/calculations/contribution/budget, budget & reserve, experiments with verdicts, fest-day capacity, tasks and alerts. Call this first for any question about the current campaign.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_dataset_schema',
    description: 'Tables and fields available in the deduplicated Attendee Dataset (last edition), with meanings, plus headline dataset facts (funnel, channels, cohorts, gate, days).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'query_dataset',
    description:
      'Run a count/sum/avg/min/max/count_distinct query (optionally grouped) over one deduplicated dataset table. Tables: campaigns, daily_marketing, people, interactions, registrations, registration_history, checkins, targets. Use person_type="external" for attendee questions; attendance = checkins.verified_admission=true.',
    parameters: {
      type: 'object',
      properties: {
        table: { type: 'string' },
        where: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              field: { type: 'string' },
              op: { type: 'string', enum: ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'contains'] },
              value: {},
            },
            required: ['field', 'op', 'value'],
          },
        },
        groupBy: { type: 'string' },
        agg: { type: 'string', enum: ['count', 'count_distinct', 'sum', 'avg', 'min', 'max'] },
        field: { type: 'string' },
        limit: { type: 'number' },
      },
      required: ['table'],
    },
  },
  {
    name: 'simulate_budget_move',
    description: 'Simulate moving ₹amount between budget lines with the model\'s rates and ceilings. Does NOT change state. paid_social is the flex reserve.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', enum: CHANNELS },
        to: { type: 'string', enum: CHANNELS },
        amount: { type: 'number' },
      },
      required: ['from', 'to', 'amount'],
    },
  },
  {
    name: 'run_analyst',
    description: 'Ask the deterministic in-app analyst a focused question (it computes answers with exact calculations from live data). Useful for cross-checking numbers.',
    parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
  },
  {
    name: 'propose_action',
    description:
      'Propose ONE change for the user to confirm. NOTHING is applied until the user clicks Confirm. Fill only the fields for the chosen kind. create_task: task{title,owner,betId?,priority,due(YYYY-MM-DD),notes?}. update_task: taskId + patch{status|owner|due|priority|title|notes}. set_decision: betId + decision(Scale|Change|Stop|Pending) + moveAmount? (₹ pulled from the reserve on Scale) + note?. move_budget: from,to (channel keys) + amount + reason. log_kpi: betId + week(1-12) + value(number). set_lever: lever(depositEnabled|waitlistEnabled|idFixEnabled) + enabled(boolean). set_fest: patch{lanesPlanned|venueAreaM2|qrPassesIssued|idDeskStaffed}. Always include a one-line summary.',
    parameters: {
      type: 'object',
      properties: {
        proposal: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['create_task', 'update_task', 'set_decision', 'move_budget', 'log_kpi', 'set_lever', 'set_fest'] },
            summary: { type: 'string', description: 'One line shown on the confirmation card' },
            task: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                owner: { type: 'string' },
                betId: { type: 'string', description: 'league | showup | ambassador | squad | hub, or empty' },
                priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
                due: { type: 'string', description: 'YYYY-MM-DD' },
                notes: { type: 'string' },
              },
            },
            taskId: { type: 'string' },
            patch: {
              type: 'object',
              description: 'update_task: status/owner/due/priority/title/notes. set_fest: lanesPlanned/venueAreaM2/qrPassesIssued/idDeskStaffed.',
              properties: {
                status: { type: 'string', enum: ['To do', 'In progress', 'Blocked', 'Done'] },
                owner: { type: 'string' },
                due: { type: 'string' },
                priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
                title: { type: 'string' },
                notes: { type: 'string' },
                lanesPlanned: { type: 'number' },
                venueAreaM2: { type: 'number' },
                qrPassesIssued: { type: 'number' },
                idDeskStaffed: { type: 'boolean' },
              },
            },
            betId: { type: 'string' },
            decision: { type: 'string', enum: ['Scale', 'Change', 'Stop', 'Pending'] },
            moveAmount: { type: 'number' },
            note: { type: 'string' },
            from: { type: 'string', enum: CHANNELS },
            to: { type: 'string', enum: CHANNELS },
            amount: { type: 'number' },
            reason: { type: 'string' },
            week: { type: 'number' },
            value: { type: 'number', description: 'log_kpi value' },
            lever: { type: 'string', enum: ['depositEnabled', 'waitlistEnabled', 'idFixEnabled'] },
            enabled: { type: 'boolean', description: 'set_lever on/off' },
          },
          required: ['kind', 'summary'],
        },
      },
      required: ['proposal'],
    },
  },
];

export function snapshot(state: AppState, ds: Dataset) {
  const m = computeModel(state, ds.facts);
  const sc = (s: (typeof m.scenarios)['base']) => ({
    name: s.name,
    impressions: Math.round(s.impressions),
    identified: Math.round(s.identified),
    registered: Math.round(s.registered),
    attended: Math.round(s.attended),
    showUp: +s.showUp.toFixed(4),
    costPerAttendee: Math.round(s.costPerAttendee),
    depositLift: Math.round(s.depositLift),
    waitlistLift: Math.round(s.waitlistLift),
    idFixLift: Math.round(s.idFixLift),
    walkIns: s.walkIns,
  });
  return {
    provenanceKey: 'D=dataset, W=web benchmark from deck, A=modeled assumption, S=simulated demo actual, U=user-entered',
    settings: state.settings,
    levers: state.levers,
    scenarios: Object.fromEntries(Object.entries(m.scenarios).map(([k, v]) => [k, sc(v)])),
    runRate: { forecast: Math.round(m.runRate.forecast), pace: +m.runRate.pace.toFixed(3), lastActualWeek: m.runRate.lastActualWeek, cumRegs: m.runRate.cumRegs, lockedIn: Math.round(m.runRate.lockedIn), calc: m.runRate.calc, actualsProvenance: [...new Set(state.weekly.filter((w) => w.regsNone !== null).map((w) => w.provenance))] },
    channels: m.channels.map((c) => ({ key: c.key, label: c.label, budget: c.budget, lastSpend: c.lastSpend, costPerReg: +c.costPerReg.toFixed(1), costPerRegSource: c.costPerRegSource, showUp: +c.showUp.toFixed(3), showUpSource: c.showUpSource, ceiling: c.ceiling, demandCap: Math.round(c.demandCap), regs: Math.round(c.regs), attendees: Math.round(c.attendees), budgetLimited: c.budgetLimited, budgetToFill: Math.round(c.budgetToFill), costPerExtraAttendee: Math.round(c.costPerExtraAttendee) })),
    bets: m.bets.map((b) => ({
      id: b.bet.id,
      rank: b.bet.rank,
      name: b.bet.name,
      owner: b.bet.owner,
      weeks: `${b.bet.startWeek}-${b.bet.endWeek}`,
      decision: b.bet.decision,
      kpi: { name: b.bet.kpi.name, tripwireWeek: b.bet.kpi.tripwireWeek, scaleAt: b.bet.kpi.scaleAt, changeAt: b.bet.kpi.changeAt, actuals: b.bet.kpi.actuals, provenance: b.bet.kpi.provenance },
      light: b.tripwire.light,
      provisional: b.tripwire.provisional,
      projected: Math.round(b.tripwire.projected),
      reason: b.tripwire.reason,
      flags: b.tripwire.flags,
      calc: b.tripwire.calc,
      contributionPlan: Math.round(b.contributionPlan),
      contributionLive: Math.round(b.contributionLive),
      totalBudget: b.totalBudget,
      extraBudget: b.extraBudget,
      risk: b.bet.risk,
      evidence: b.bet.evidence,
      scaleAction: b.bet.scaleAction,
      changeAction: b.bet.changeAction,
      stopAction: b.bet.stopAction,
    })),
    budget: { ...m.budget, weeklyBurn: undefined },
    experiments: state.experiments.map((x) => ({ ...x, result: m.experiments.find((r) => r.id === x.id) })),
    fest: m.fest,
    tasks: state.tasks,
    alerts: m.alerts,
    recentActivity: state.activity.slice(0, 10),
  };
}

/** Compact, structured live snapshot sent with EVERY LLM request (~3–5k tokens). */
export function compactSnapshot(state: AppState, ds: Dataset) {
  const m = computeModel(state, ds.facts);
  const f = ds.facts;
  const s = state.settings;
  const rr = m.runRate;
  const r = Math.round;
  const p3 = (x: number) => +x.toFixed(3);
  return {
    asOf: { currentWeek: s.currentWeek, weekStarts: m.weekDates[s.currentWeek - 1], festDates: '2027-04-17/18', stateUpdatedAt: state.updatedAt },
    targets: { lastEditionAttended: f.funnel.attended, lastEditionTarget: s.lastEditionTarget, statusQuo: r(m.scenarios.statusQuo.attended), base: s.baseTarget, stretch: s.stretchTarget, budgetCap: m.budget.cap },
    forecast: {
      runRate: r(rr.forecast),
      gapToBase: r(rr.gapToBase),
      gapToStretch: r(rr.gapToStretch),
      liveModel: r(m.scenarios.live.attended),
      liveShowUp: p3(m.scenarios.live.showUp),
      liveCostPerAttendee: r(m.scenarios.live.costPerAttendee),
      registrationsToDate: rr.cumRegs,
      planRegistrationsToDate: r(rr.planCumRegsToDate),
      pace: p3(rr.pace),
      lastActualWeek: rr.lastActualWeek,
      calc: rr.calc,
    },
    weeklyActuals: state.weekly
      .filter((w) => w.regsNone !== null)
      .map((w) => ({ week: w.week, regs: (w.regsNone ?? 0) + (w.regsOne ?? 0) + (w.regsBoth ?? 0), noEngagement: w.regsNone, brochureOrQuestion: w.regsOne, both: w.regsBoth, spend: Object.values(w.spend).reduce<number>((a, b) => a + (b ?? 0), 0), source: w.provenance })),
    bets: m.bets.map((b) => ({
      id: b.bet.id,
      name: b.bet.name,
      owner: b.bet.owner,
      weeks: `${b.bet.startWeek}-${b.bet.endWeek}`,
      decision: b.bet.decision,
      light: b.tripwire.light,
      recommended: b.tripwire.recommended,
      provisional: b.tripwire.provisional,
      kpi: b.bet.kpi.name,
      kpiToDate: r(b.tripwire.cum),
      projectedAtTripwire: r(b.tripwire.projected),
      tripwireWeek: b.bet.kpi.tripwireWeek,
      scaleAt: b.bet.kpi.scaleAt,
      stopBelow: b.bet.kpi.changeAt,
      kpiSource: b.bet.kpi.provenance,
      attendeesPlan: r(b.contributionPlan),
      attendeesLive: r(b.contributionLive),
      budget: b.totalBudget,
      extraBudget: b.extraBudget,
      reason: b.tripwire.reason,
      flags: b.tripwire.flags,
    })),
    budget: { cap: m.budget.cap, allocated: m.budget.allocated, unallocated: m.budget.unallocated, overCap: m.budget.overCap, spentToDate: r(m.budget.spentToDate), plannedBurnToDate: r(m.budget.plannedBurnToDate), reserve: { line: 'paid_social', budget: m.budget.reserveBudget, spent: r(m.budget.reserveSpent), available: r(m.budget.reserveAvailable) }, pulls: m.budget.pulls, returns: m.budget.returns, recentMoves: state.budgetMoves.slice(-5) },
    channels: m.channels.map((c) => ({ key: c.key, label: c.label, budget: c.budget, costPerReg: +c.costPerReg.toFixed(1), showUp: p3(c.showUp), ceilingRegs: c.ceiling, regs: r(c.regs), attendees: r(c.attendees), costPerAttendee: r(c.costPerAttendee), budgetLimited: c.budgetLimited, budgetToFillDemand: r(c.budgetToFill) })),
    levers: state.levers,
    experiments: state.experiments.map((x) => {
      const res = m.experiments.find((y) => y.id === x.id);
      return { id: x.id, name: x.name, design: x.design, status: x.status, verdict: res?.verdict, significant: res?.significant, causalEvidence: res?.causal, pValue: res && Number.isFinite(res.pValue) ? +res.pValue.toFixed(4) : null, source: x.provenance };
    }),
    festDay: { forecast: r(m.fest.forecast), busiestDay: r(m.fest.busiestDay), areaNeededM2: r(m.fest.areaNeeded), venueM2: state.fest.venueAreaM2, areaOk: m.fest.areaOk, peakPerHour: r(m.fest.peakHour), lanesNeeded: m.fest.lanesNeeded, lanesPlanned: state.fest.lanesPlanned, qrVerifiedShare: p3(m.fest.qrVerifiedShare), qrThreshold: m.fest.qrThreshold, idDeskStaffed: state.fest.idDeskStaffed, readiness: `${m.fest.readinessDone}/${m.fest.readinessTotal}` },
    tasks: state.tasks.map((t) => ({ id: t.id, title: t.title, owner: t.owner, status: t.status, priority: t.priority, due: t.due, betId: t.betId })),
    alerts: m.alerts.slice(0, 8).map((a) => `${a.severity} · ${a.area}: ${a.title}`),
    lastEditionDataset: {
      funnel: { identified: f.funnel.identified, registered: f.funnel.registered, attended: f.funnel.attended, walkIns: f.funnel.walkIns, showUp: p3(f.funnel.showUp), spend: f.funnel.spend, costPerAttendee: r(f.funnel.costPerAttendee) },
      engagementCohortsConfirmed: { none: { n: f.cohortsConfirmed.none.n, rate: p3(f.cohortsConfirmed.none.rate) }, brochureOrQuestion: { n: f.cohortsConfirmed.one.n, rate: p3(f.cohortsConfirmed.one.rate) }, both: { n: f.cohortsConfirmed.both.n, rate: p3(f.cohortsConfirmed.both.rate) } },
      email: { openRate: p3(f.email.openRate), openedShowUp: p3(f.email.openedShowUp), neverEmailedShowUp: p3(f.email.noEmailShowUp) },
      gate: { neverVerified: f.gate.neverVerified, ambassadorNeverVerified: f.gate.ambassadorNeverVerified, ambassadorAttended: f.gate.ambassadorAttended },
      days: { day1: f.days.day1, day2: f.days.day2, both: f.days.both, peakHour: f.days.peakHourLabel },
      tables: Object.keys(ds.tables),
    },
    limitations: [
      'Weeks 1–6 actuals, bet KPIs and experiment counts are SIMULATED demo data (source S) unless marked U (user-entered).',
      'This-year outcomes (who will attend) are not observed yet; the forecast is a model, not a measurement.',
      'Engagement → attendance links (brochure, questions, hub, email) are correlational unless a randomized A/B test in the Experiment Lab says otherwise.',
      'The dataset has no age, gender, income or satisfaction fields; channel ceilings and deposit/waitlist effects are deck assumptions (A) or web benchmarks (W).',
      'Attendance = admitted AND verified check-ins of distinct external people; impressions are anonymous events, not people.',
    ],
  };
}

const TASK_PATCH_KEYS = ['status', 'owner', 'due', 'priority', 'title', 'notes'];
const FEST_PATCH_KEYS = ['lanesPlanned', 'venueAreaM2', 'qrPassesIssued', 'idDeskStaffed'];
const pickKeys = (o: unknown, keys: string[]) => Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>).filter(([k, v]) => keys.includes(k) && v !== undefined && v !== null && v !== ''));
/** Map "Meera" / "meera iyer" onto a known owner; keep unknown names as typed. */
const normOwner = (o: unknown) => {
  const s = String(o ?? '').trim();
  return OWNERS.find((x) => x.toLowerCase() === s.toLowerCase()) ?? OWNERS.find((x) => x.split(' ')[0].toLowerCase() === s.split(' ')[0].toLowerCase()) ?? s;
};
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Validates and normalizes a proposal from the LLM or the UI. Returns an error string if unusable. */
export function validateProposal(p: unknown, state: AppState): Proposal | string {
  if (!p || typeof p !== 'object') return 'proposal must be an object';
  const o = { ...(p as Record<string, unknown>) };
  const kinds = ['create_task', 'update_task', 'set_decision', 'move_budget', 'log_kpi', 'set_lever', 'set_fest'];
  if (!kinds.includes(String(o.kind))) return `unknown kind ${o.kind}`;
  if (!o.summary) o.summary = String(o.kind);
  switch (o.kind) {
    case 'create_task': {
      const t = { ...((o.task ?? {}) as Record<string, unknown>) };
      if (!t.title || !t.owner) return 'create_task needs task.title and task.owner';
      t.status = ['To do', 'In progress', 'Blocked', 'Done'].includes(String(t.status)) ? t.status : 'To do';
      t.priority = ['High', 'Medium', 'Low'].includes(String(t.priority)) ? t.priority : 'Medium';
      t.due = isDate(t.due) ? t.due : state.settings.campaignStart;
      t.betId = state.bets.some((b) => b.id === t.betId) ? t.betId : null;
      t.owner = normOwner(t.owner);
      o.task = t;
      break;
    }
    case 'update_task': {
      if (!state.tasks.some((t) => t.id === o.taskId)) return `unknown taskId ${o.taskId}`;
      o.patch = pickKeys(o.patch, TASK_PATCH_KEYS);
      if ((o.patch as { owner?: unknown }).owner) (o.patch as { owner: string }).owner = normOwner((o.patch as { owner: unknown }).owner);
      if (!Object.keys(o.patch as object).length) return 'update_task needs a patch (status, owner, due, priority, title or notes)';
      break;
    }
    case 'set_decision':
      if (!state.bets.some((b) => b.id === o.betId)) return `unknown betId ${o.betId}`;
      if (!['Scale', 'Change', 'Stop', 'Pending'].includes(String(o.decision))) return `unknown decision ${o.decision}`;
      if (o.moveAmount !== undefined && o.moveAmount !== null) o.moveAmount = Math.max(0, Number(o.moveAmount) || 0);
      break;
    case 'move_budget':
      if (!CHANNELS.includes(o.from as ChannelKey) || !CHANNELS.includes(o.to as ChannelKey) || o.from === o.to || !(Number(o.amount) > 0)) return 'move_budget needs valid from/to/amount';
      o.amount = Number(o.amount);
      o.reason ??= 'Copilot proposal';
      break;
    case 'log_kpi':
      if (!state.bets.some((b) => b.id === o.betId) || !(Number(o.week) >= 1 && Number(o.week) <= 12) || !Number.isFinite(Number(o.value))) return 'log_kpi needs betId, week 1-12 and a numeric value';
      o.week = Number(o.week);
      o.value = Number(o.value);
      break;
    case 'set_lever': {
      if (!['depositEnabled', 'waitlistEnabled', 'idFixEnabled'].includes(String(o.lever))) return `unknown lever ${o.lever}`;
      const raw = o.enabled ?? o.value;
      o.value = raw === true || raw === 'true' || raw === 1 || raw === 'on';
      delete o.enabled;
      break;
    }
    case 'set_fest':
      o.patch = pickKeys(o.patch, FEST_PATCH_KEYS);
      if (!Object.keys(o.patch as object).length) return 'set_fest needs lanesPlanned, venueAreaM2, qrPassesIssued or idDeskStaffed';
      break;
  }
  return o as unknown as Proposal;
}

export function executeTool(name: string, input: Record<string, unknown>, state: AppState, ds: Dataset, proposals: Proposal[], ctx: CopilotContext): unknown {
  switch (name) {
    case 'get_live_snapshot':
      return snapshot(state, ds);
    case 'get_dataset_schema': {
      const { channels, lastYearWeekly, ...facts } = ds.facts;
      return { tables: Object.fromEntries(Object.entries(ds.tables).map(([t, rows]) => [t, { rows: rows.length, fields: Object.keys(rows[0] ?? {}) }])), fieldGuide: ds.schema, facts, channels, lastYearWeekly };
    }
    case 'query_dataset':
      return runQuery(ds, input as unknown as DatasetQuery);
    case 'simulate_budget_move': {
      const sim = simulateMove(state, ds.facts, input.from as ChannelKey, input.to as ChannelKey, Number(input.amount));
      if (!sim) return { error: 'unknown channel' };
      return {
        amountMoved: sim.amount,
        deltaLiveAttendees: Math.round(sim.deltaAttendees),
        deltaRunRateForecast: Math.round(sim.deltaRunRate),
        from: { label: sim.fromBefore.label, budget: [sim.fromBefore.budget, sim.fromAfter.budget], regs: [Math.round(sim.fromBefore.regs), Math.round(sim.fromAfter.regs)], attendees: [Math.round(sim.fromBefore.attendees), Math.round(sim.fromAfter.attendees)] },
        to: { label: sim.toBefore.label, budget: [sim.toBefore.budget, sim.toAfter.budget], regs: [Math.round(sim.toBefore.regs), Math.round(sim.toAfter.regs)], attendees: [Math.round(sim.toBefore.attendees), Math.round(sim.toAfter.attendees)], demandCap: Math.round(sim.toAfter.demandCap), costPerReg: sim.toBefore.costPerReg, showUp: sim.toBefore.showUp },
      };
    }
    case 'run_analyst': {
      const r = offlineAnswer(String(input.question ?? ''), state, ds, ctx);
      return { text: r.text, calculations: r.calculations, limitations: r.limitations, suggestedProposals: r.proposals };
    }
    case 'propose_action': {
      const v = validateProposal(input.proposal, state);
      if (typeof v === 'string') return { error: v };
      proposals.push(v);
      return { status: 'proposed — shown to the user with a Confirm button; NOT applied yet' };
    }
  }
  return { error: `unknown tool ${name}` };
}
