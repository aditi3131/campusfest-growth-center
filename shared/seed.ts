// Baseline state: the Part-1 strategy encoded as data, plus clearly-labelled
// simulated demo actuals for weeks 1–6 (provenance 'S'). "Reset" rebuilds this.
import type { AppState, Bet, ChannelKey, ChannelPlan, DatasetFacts, Experiment, Task, WeekActual } from './types.js';
import { addDays } from './format.js';

export const SCHEMA_VERSION = 3;

export const OWNERS = ['Meera Iyer', 'Arjun Verma', 'Nisha Rao', 'Dev Malhotra'];

/** Deck "Base budget" column (₹k) and ceilings (max registrations). Source: strategy deck slide 1. */
const DECK_CHANNELS: { key: ChannelKey; budget: number; ceiling: number }[] = [
  { key: 'referrals', budget: 33200, ceiling: 612 },
  { key: 'organic', budget: 19500, ceiling: 348 },
  { key: 'college_partners', budget: 66800, ceiling: 970 },
  { key: 'community', budget: 24500, ceiling: 306 },
  { key: 'ambassadors', budget: 61100, ceiling: 756 },
  { key: 'paid_social', budget: 94900, ceiling: 1364 },
  { key: 'creators', budget: 0, ceiling: 468 },
];

const arr = (vals: (number | null)[]) => {
  const a: (number | null)[] = Array(12).fill(null);
  vals.forEach((v, i) => (a[i] = v));
  return a;
};

function bets(): Bet[] {
  return [
    {
      id: 'league',
      rank: 1,
      name: 'Competition League',
      concept: 'Club teams compete and bring supporters; group sign-ups attend at ~86%.',
      owner: 'Meera Iyer',
      startWeek: 2,
      endWeek: 12,
      channelKeys: ['college_partners'],
      plannedAttendees: 445,
      plannedTotalBudget: 67000,
      plannedExtraBudget: 36000,
      call: 'Double down',
      evidence: 'D: College Partnerships show-up 85.6% (385/450), ₹81/attendee',
      test: "Pilot weeks 2–4 vs last year's 45 sign-ups/week; holdout colleges for overlap with Ambassadors.",
      risk: 'Clubs commit late; overlaps with Ambassador League on the same colleges.',
      scaleAction: 'Scale: pull from the ₹95k paid-social reserve to fund more club slots.',
      changeAction: 'Change: bring the team-registration deadline forward.',
      stopAction: 'Stop: return the +₹36k extra to the reserve; keep baseline college outreach.',
      kpi: {
        name: 'Team sign-ups (cumulative)',
        unit: 'team sign-ups',
        tripwireWeek: 8,
        scaleAt: 336,
        changeAt: 156,
        actuals: arr([null, 30, 52, 61, 58, 66]),
        provenance: 'S',
      },
      decision: 'Pending',
    },
    {
      id: 'showup',
      rank: 2,
      name: 'Show-up Engine',
      concept: 'Refundable/nominal deposit, two-way WhatsApp reminders, instant waitlist release, ID-check fix.',
      owner: 'Dev Malhotra',
      startWeek: 1,
      endWeek: 12,
      channelKeys: [],
      plannedAttendees: 270,
      plannedTotalBudget: 0,
      plannedExtraBudget: 0,
      call: 'Test first',
      evidence: 'W: deposits cut no-shows ~25%; D: 88 waitlisted registrations never admitted last year',
      test: 'A/B weeks 1–3: WhatsApp + deposit vs email + no deposit. KPI: form completion, then show-up.',
      risk: 'The deposit may deter sign-ups (watch form completion).',
      scaleAction: 'Scale: keep the deposit, roll WhatsApp reminders to every registrant; Day-1 night nudge to no-shows.',
      changeAction: 'Change: lower the deposit to a nominal amount.',
      stopAction: 'Stop the deposit; keep WhatsApp reminders and waitlist release.',
      kpi: {
        name: 'Deposit-arm form completion',
        unit: '% completion',
        tripwireWeek: 3,
        scaleAt: 85.4,
        changeAt: 85.4,
        isRate: true,
        actuals: Array(12).fill(null),
        provenance: 'S',
      },
      decision: 'Pending',
    },
    {
      id: 'ambassador',
      rank: 3,
      name: 'Ambassador League',
      concept: 'Pay ambassadors per verified check-in; QR passes fix the 13% gate rejections.',
      owner: 'Meera Iyer',
      startWeek: 1,
      endWeek: 12,
      channelKeys: ['ambassadors'],
      plannedAttendees: 264,
      plannedTotalBudget: 61000,
      plannedExtraBudget: 19000,
      call: 'Double down',
      evidence: 'D: 60 of 450 ambassador registrants who came to the gate never got a verified admission (50 denied, 30 pending events)',
      test: 'Passes pre-verified by week 10; vs best 63 registrations/week.',
      risk: 'Same owner as #1; 13% turned away again if ID checks are not fixed.',
      scaleAction: 'Scale: add ambassadors on more campuses, funded from the reserve.',
      changeAction: 'Change: raise per-check-in payout and push pre-verification.',
      stopAction: 'Stop: return the +₹19k extra; revert to last year\'s ambassador spend.',
      kpi: {
        name: 'Pre-verified QR passes (cumulative)',
        unit: 'verified passes',
        tripwireWeek: 6,
        scaleAt: 353,
        changeAt: 243,
        actuals: arr([38, 52, 55, 60, 58, 54]),
        provenance: 'S',
      },
      decision: 'Pending',
    },
    {
      id: 'squad',
      rank: 4,
      name: 'Squad Pass',
      concept: 'Invite link per registration; squads of 4 get a fast lane.',
      owner: 'Dev Malhotra',
      startWeek: 4,
      endWeek: 12,
      channelKeys: ['referrals'],
      plannedAttendees: 206,
      plannedTotalBudget: 33000,
      plannedExtraBudget: 14000,
      call: 'Scale',
      evidence: 'D: Student Referrals ₹69/attendee, 78.6% show-up',
      test: 'Invites per registrant; invite → sign-up rate; perk A vs perk B.',
      risk: 'Needs momentum from bets #1–#3 first.',
      scaleAction: 'Scale: extend fast-lane perk to squads of 3; fund from reserve.',
      changeAction: 'Change: switch to the winning perk (A vs B) once the test reads.',
      stopAction: 'Stop: return the +₹14k extra to the reserve.',
      kpi: {
        name: 'Squad sign-ups (cumulative)',
        unit: 'squad sign-ups',
        tripwireWeek: 8,
        scaleAt: 205,
        changeAt: 117,
        actuals: arr([null, null, null, 18, 26, 31]),
        provenance: 'S',
      },
      decision: 'Pending',
    },
    {
      id: 'hub',
      rank: 5,
      name: 'Plan-Your-Fest Hub',
      concept: 'FAQ, schedule and brochure in one hub; takers attend ~82% vs 70%.',
      owner: 'Arjun Verma, Nisha Rao',
      startWeek: 1,
      endWeek: 12,
      channelKeys: ['organic', 'community'],
      plannedAttendees: 164,
      plannedTotalBudget: 44000,
      plannedExtraBudget: 14000,
      call: 'Scale',
      evidence: 'D: confirmed registrants with a brochure or question attended 81.9% vs 70.0% with none (correlation)',
      test: 'Hub visit → sign-up; downloads per registrant. Randomize the hub prompt to test cause.',
      risk: 'Correlation, not cause: engaged people were already more likely to come.',
      scaleAction: 'Scale: promote the hub in every confirmation message.',
      changeAction: 'Change: rewrite hub content (schedule first, FAQ second).',
      stopAction: 'Stop: return the +₹14k extra to the reserve.',
      kpi: {
        name: 'Hub → sign-ups (cumulative)',
        unit: 'hub sign-ups',
        tripwireWeek: 6,
        scaleAt: 278,
        changeAt: 191,
        actuals: arr([22, 35, 41, 48, 52, 47]),
        provenance: 'S',
      },
      decision: 'Pending',
    },
  ];
}

function experiments(): Experiment[] {
  return [
    {
      id: 'exp-deposit',
      betId: 'showup',
      name: 'Deposit + WhatsApp vs email + no deposit',
      hypothesis: 'A ₹99 refundable deposit with two-way WhatsApp reminders cuts no-shows without dropping form completion below 85.4%.',
      design: 'ab',
      weeks: 'Weeks 1–3',
      metric: 'Form completion (completed ÷ started)',
      threshold: 0.854,
      arms: [
        { name: 'Control: email, no deposit', n: 610, conversions: 538 },
        { name: 'Treatment: WhatsApp + deposit', n: 598, conversions: 516, extra: { whatsappYes: 312, whatsappMaybe: 104, whatsappNo: 41, noReply: 59 } },
      ],
      status: 'Complete',
      notes: 'Show-up effect is only measurable at the fest; WhatsApp yes/maybe/no replies are the leading indicator.',
      provenance: 'S',
    },
    {
      id: 'exp-squad-perk',
      betId: 'squad',
      name: 'Squad perk A (fast lane) vs B (merch pack)',
      hypothesis: 'A fast-lane perk drives more invite → sign-up conversions than a merch pack.',
      design: 'ab',
      weeks: 'Weeks 4–8',
      metric: 'Invite → sign-up rate',
      arms: [
        { name: 'Perk A: fast lane', n: 410, conversions: 46 },
        { name: 'Perk B: merch pack', n: 395, conversions: 38 },
      ],
      status: 'Running',
      provenance: 'S',
    },
    {
      id: 'exp-league-pilot',
      betId: 'league',
      name: 'League pilot colleges vs last-year baseline',
      hypothesis: 'Competition-league colleges beat last year\'s 45 sign-ups/week.',
      design: 'pilot_vs_baseline',
      weeks: 'Weeks 2–4',
      metric: 'Team sign-ups per week',
      baselineRate: 45,
      arms: [
        { name: 'Pilot colleges (6)', n: 6, conversions: 143, extra: { weeks: 3 } },
        { name: 'Holdout colleges (4)', n: 4, conversions: 84, extra: { weeks: 3 } },
      ],
      status: 'Complete',
      notes: 'Holdout colleges get ambassador outreach only — the gap isolates league lift from the ambassador overlap.',
      provenance: 'S',
    },
    {
      id: 'exp-hub',
      betId: 'hub',
      name: 'Hub visitors vs non-visitors (observational)',
      hypothesis: 'Hub visitors register and attend at higher rates.',
      design: 'observational',
      weeks: 'Weeks 1–6',
      metric: 'Identified → registration',
      arms: [
        { name: 'Did not visit hub', n: 1460, conversions: 1065 },
        { name: 'Visited hub', n: 410, conversions: 318 },
      ],
      status: 'Running',
      notes: 'Self-selected: cannot be read as causal.',
      provenance: 'S',
    },
  ];
}

function weekly(state: { channels: ChannelPlan[] }): WeekActual[] {
  // Simulated demo actuals for weeks 1–6 (labelled 'S'). Weeks 7–12 empty.
  const regs: [number, number, number][] = [
    [3, 4, 1],
    [22, 35, 5],
    [62, 102, 14],
    [100, 163, 23],
    [129, 210, 29],
    [124, 201, 28],
  ];
  const spendShare = [0.01, 0.04, 0.075, 0.085, 0.12, 0.08];
  const out: WeekActual[] = [];
  for (let w = 1; w <= 12; w++) {
    const r = regs[w - 1];
    const spend: WeekActual['spend'] = {};
    if (r) for (const c of state.channels) if (c.budget > 0) spend[c.key] = Math.round((c.budget * spendShare[w - 1]) / 100) * 100;
    out.push({
      week: w,
      regsNone: r ? r[0] : null,
      regsOne: r ? r[1] : null,
      regsBoth: r ? r[2] : null,
      spend,
      identified: r ? Math.round((r[0] + r[1] + r[2]) * 1.24) : null,
      impressions: r ? Math.round((r[0] + r[1] + r[2]) * 318) : null,
      provenance: r ? 'S' : 'U',
    });
  }
  return out;
}

function tasks(start: string): Task[] {
  const now = new Date().toISOString();
  const d = (w: number, day = 4) => addDays(start, (w - 1) * 7 + day);
  const t = (id: string, title: string, owner: string, betId: string | null, status: Task['status'], priority: Task['priority'], due: string, notes = ''): Task => ({
    id,
    title,
    owner,
    betId,
    status,
    priority,
    due,
    notes,
    createdBy: 'seed',
    createdAt: now,
    updatedAt: now,
  });
  return [
    t('T-101', 'Sign 10 college clubs for the Competition League pilot', 'Meera Iyer', 'league', 'Done', 'High', d(2)),
    t('T-102', 'Publish league rules + team registration form', 'Meera Iyer', 'league', 'In progress', 'High', d(5)),
    t('T-103', 'Set up WhatsApp two-way reminder flow (yes/maybe/no)', 'Dev Malhotra', 'showup', 'Done', 'High', d(1)),
    t('T-104', 'Configure ₹99 refundable deposit at checkout (A/B)', 'Dev Malhotra', 'showup', 'Done', 'High', d(1)),
    t('T-105', 'Issue QR passes to ambassador registrants', 'Meera Iyer', 'ambassador', 'In progress', 'High', d(6)),
    t('T-106', 'Define per-verified-check-in payout for ambassadors', 'Meera Iyer', 'ambassador', 'Blocked', 'Medium', d(5), 'Waiting on finance sign-off for payout tiers.'),
    t('T-107', 'Launch Squad Pass invite links on confirmation page', 'Dev Malhotra', 'squad', 'Done', 'Medium', d(4)),
    t('T-108', 'Ship Plan-Your-Fest hub: FAQ + schedule + brochure', 'Arjun Verma', 'hub', 'Done', 'Medium', d(1)),
    t('T-109', 'Promote hub in community groups (no over-contacting opt-outs)', 'Nisha Rao', 'hub', 'In progress', 'Medium', d(7)),
    t('T-110', 'Book venue ≥1,130 m² and 2 entry lanes', 'Arjun Verma', null, 'To do', 'High', d(8)),
    t('T-111', 'Pause creator spend; keep 2 creators as warm backup', 'Nisha Rao', null, 'Done', 'Low', d(1)),
  ];
}

export function buildSeedState(facts: DatasetFacts): AppState {
  const campaignStart = '2027-01-25'; // Monday of week 1 → fest weekend 17–18 April 2027
  const channels: ChannelPlan[] = DECK_CHANNELS.map((c) => ({ key: c.key, budget: c.budget, ceiling: c.ceiling, costPerRegOverride: null, showUpOverride: null }));
  const s = { channels };
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: now,
    settings: {
      currentWeek: 6,
      budgetCap: 300000,
      baseTarget: 2874,
      stretchTarget: 3230,
      lastEditionAttended: facts.funnel.attended,
      lastEditionTarget: facts.targets[facts.targets.length - 1]?.visitorsGoal ?? 2200,
      campaignStart,
      festDay1: '2027-04-17',
      festDay2: '2027-04-18',
      walkInsOverride: null,
    },
    channels,
    bets: bets(),
    levers: { depositEnabled: true, depositNoShowCut: 0.25, waitlistEnabled: true, waitlistAttendees: 36, idFixEnabled: true },
    weekly: weekly(s),
    experiments: experiments(),
    tasks: tasks(campaignStart),
    budgetMoves: [],
    fest: {
      venueAreaM2: 1200,
      densityPerM2: 2,
      lanesPlanned: 2,
      lanePerHour: 660,
      targetUtilization: 0.8,
      qrPassesIssued: 372,
      idDeskStaffed: false,
      readiness: [
        { id: 'R1', day: 'Both', item: 'QR scanner app tested on 4 devices per lane', owner: 'Dev Malhotra', done: true },
        { id: 'R2', day: 'Both', item: 'ID desk staffed for unverified passes (2 people per lane)', owner: 'Meera Iyer', done: false },
        { id: 'R3', day: 'Day 1', item: 'Squad fast lane signage + marshal', owner: 'Dev Malhotra', done: false },
        { id: 'R4', day: 'Day 1', item: 'Peak 18:00 surge plan (2nd lane opens at 17:30)', owner: 'Arjun Verma', done: false },
        { id: 'R5', day: 'Day 1', item: 'Day-1 night WhatsApp nudge to no-shows', owner: 'Dev Malhotra', done: false },
        { id: 'R6', day: 'Day 2', item: 'Waitlist instant-release for Day-2 cancellations', owner: 'Dev Malhotra', done: false },
        { id: 'R7', day: 'Day 2', item: 'Competition finals schedule shared with clubs', owner: 'Meera Iyer', done: false },
      ],
    },
    activity: [{ id: 'A0', at: now, actor: 'system', text: 'Baseline loaded from Attendee Dataset.xlsx + strategy deck (weeks 1–6 are simulated demo actuals).' }],
  };
}
