// Shared types for CampusFest Growth Center (client + server).

/** Provenance tag shown next to every number.
 * D = computed from Attendee Dataset.xlsx (deduplicated)
 * W = web-cited benchmark from the strategy deck
 * A = modeled assumption (strategy deck / README)
 * S = simulated demo actual (seeded for this campaign, editable)
 * U = entered or edited by a user in the app */
export type Provenance = 'D' | 'W' | 'A' | 'S' | 'U';

export type ChannelKey =
  | 'referrals'
  | 'organic'
  | 'college_partners'
  | 'community'
  | 'ambassadors'
  | 'paid_social'
  | 'creators';

export type Light = 'Scale' | 'Change' | 'Stop' | 'Pending';
export type Decision = 'Pending' | 'Scale' | 'Change' | 'Stop';

// ---------------------------------------------------------------- dataset facts

export interface ChannelFacts {
  key: ChannelKey;
  campaignId: string;
  campaignName: string;
  label: string; // audience label used in the strategy deck
  owner: string;
  spend: number;
  impressions: number;
  clicks: number;
  sessions: number;
  regStartsAnon: number;
  reach: number;
  identified: number; // external people whose first campaign is this one
  registered: number; // external registrations attributed to the campaign
  confirmed: number; // latest status = confirmed
  cancelled: number;
  waitlisted: number;
  attended: number; // registered external people with a verified admission
  showUp: number; // attended / registered
  costPerReg: number;
  costPerAttendee: number;
  identifiedPerReg: number;
  impressionsPerReg: number;
  leadToAttend: number; // attended / identified
  brochureShare: number; // registrants who downloaded the brochure
  emailOpenRate: number;
  optOutRate: number; // opted-out people / identified
  gateNeverVerified: number; // registered people who tried to enter but never got a verified admission
  deniedEvents: number;
  pendingEvents: number;
  weeklyRegs: number[]; // index 0 = week 1 ... index 11 = week 12 (week 13 folded into 12)
  bestWeek: number;
  activeWeeks: number;
}

export interface CohortStat {
  n: number;
  attended: number;
  rate: number;
}

export interface DatasetFacts {
  loadedAt: string;
  sourceFile: string;
  sheets: { name: string; rawRows: number; dedupRows: number; duplicatesRemoved: number }[];
  event: { name: string; startsAt: string; endsAt: string; historyStart: string; historyEnd: string; timezone: string; currency: string };
  targets: { effectiveAt: string; version: string; identifiedGoal: number; registrationGoal: number; visitorsGoal: number; budget: number }[];
  personTypes: Record<string, number>;
  touchSources: Record<string, number>;
  funnel: {
    impressions: number;
    clicks: number;
    sessions: number;
    regStartsAnon: number;
    identified: number;
    registered: number;
    confirmed: number;
    attended: number;
    attendedRegistered: number;
    walkIns: number;
    showUp: number; // attendedRegistered / registered
    spend: number;
    costPerAttendee: number;
  };
  finalStatus: Record<string, number>;
  channels: ChannelFacts[];
  cohortsConfirmed: { none: CohortStat; one: CohortStat; both: CohortStat };
  cohortsAllRegs: { none: CohortStat; one: CohortStat; both: CohortStat };
  email: { sentPeople: number; openedPeople: number; openRate: number; openedShowUp: number; notOpenedShowUp: number; noEmailShowUp: number };
  formCompletion: { starters: number; completed: number; rate: number };
  brochureShareOfRegistrants: number;
  optOuts: number;
  gate: {
    attemptedPeople: number;
    verifiedPeople: number;
    neverVerified: number;
    deniedEvents: number;
    pendingEvents: number;
    manualAdmissions: number;
    scannerAdmissions: number;
    ambassadorAttended: number;
    ambassadorNeverVerified: number;
    ambassadorVerifiedShare: number; // attended / (attended + never verified)
    idFixRecoveryRate: number; // never verified / attended
  };
  days: { day1: number; day2: number; both: number; day1Share: number; peakHourCount: number; peakHourLabel: string; peakShareOfDay: number; hourly: { day: string; hour: number; count: number }[] };
  lastYearWeekly: { week: number; regs: number; attendedFromRegs: number; spend: number; cumRegs: number; cumAttended: number; cumSpend: number }[];
}

// ---------------------------------------------------------------- app state

export interface ChannelPlan {
  key: ChannelKey;
  budget: number; // planned ₹ for this edition
  ceiling: number; // max registrations (deck: best week × weeks active)
  costPerRegOverride?: number | null;
  showUpOverride?: number | null; // 0..1
  note?: string;
}

export interface BetKpi {
  name: string;
  unit: string;
  tripwireWeek: number;
  scaleAt: number;
  changeAt: number; // Change band lower bound; below = Stop
  isRate?: boolean; // KPI expressed as % (Show-up Engine)
  actuals: (number | null)[]; // weekly increments, index 0 = week 1
  provenance: Provenance;
}

export interface Bet {
  id: string;
  rank: number;
  name: string;
  concept: string;
  owner: string;
  startWeek: number;
  endWeek: number;
  channelKeys: ChannelKey[];
  plannedAttendees: number; // deck incremental contribution
  plannedTotalBudget: number; // deck ₹ total
  plannedExtraBudget: number; // deck ₹ extra vs last year
  call: string; // deck call: Double down / Test first / Scale
  evidence: string;
  test: string;
  risk: string;
  scaleAction: string;
  changeAction: string;
  stopAction: string;
  kpi: BetKpi;
  decision: Decision;
  decisionNote?: string;
  decidedAt?: string;
}

export interface WeekActual {
  week: number;
  regsNone: number | null; // new registrations with no engagement
  regsOne: number | null; // brochure OR question
  regsBoth: number | null; // brochure AND question
  spend: Partial<Record<ChannelKey, number>>;
  identified: number | null;
  impressions: number | null;
  provenance: Provenance;
}

export interface ExperimentArm {
  name: string;
  n: number; // exposed / attempts
  conversions: number;
  extra?: Record<string, number>;
}

export interface Experiment {
  id: string;
  betId: string;
  name: string;
  hypothesis: string;
  design: 'ab' | 'pilot_vs_baseline' | 'observational';
  weeks: string;
  metric: string;
  threshold?: number; // e.g. 0.854 completion
  baselineRate?: number; // for pilot_vs_baseline (per-week baseline)
  arms: ExperimentArm[];
  status: 'Planned' | 'Running' | 'Complete';
  notes?: string;
  provenance: Provenance;
}

export type TaskStatus = 'To do' | 'In progress' | 'Blocked' | 'Done';

export interface Task {
  id: string;
  title: string;
  owner: string;
  betId?: string | null;
  status: TaskStatus;
  priority: 'High' | 'Medium' | 'Low';
  due: string; // YYYY-MM-DD
  notes?: string;
  createdBy: 'seed' | 'user' | 'copilot';
  createdAt: string;
  updatedAt: string;
}

export interface BudgetMove {
  id: string;
  at: string;
  from: ChannelKey;
  to: ChannelKey;
  amount: number;
  reason: string;
  betId?: string;
  kind: 'scale_pull' | 'stop_return' | 'manual';
}

export interface ReadinessItem {
  id: string;
  day: 'Day 1' | 'Day 2' | 'Both';
  item: string;
  owner: string;
  done: boolean;
}

export interface FestState {
  venueAreaM2: number;
  densityPerM2: number;
  lanesPlanned: number;
  lanePerHour: number;
  targetUtilization: number;
  qrPassesIssued: number;
  idDeskStaffed: boolean;
  readiness: ReadinessItem[];
}

export interface LeverState {
  depositEnabled: boolean;
  depositNoShowCut: number; // 0.25
  waitlistEnabled: boolean;
  waitlistAttendees: number; // 36
  idFixEnabled: boolean;
}

export interface ActivityEntry {
  id: string;
  at: string;
  actor: 'user' | 'copilot' | 'system';
  text: string;
}

export interface AppState {
  schemaVersion: number;
  updatedAt: string;
  settings: {
    currentWeek: number;
    budgetCap: number;
    baseTarget: number;
    stretchTarget: number;
    lastEditionAttended: number;
    lastEditionTarget: number;
    campaignStart: string; // Monday of week 1
    festDay1: string;
    festDay2: string;
    walkInsOverride?: number | null;
  };
  channels: ChannelPlan[];
  bets: Bet[];
  levers: LeverState;
  weekly: WeekActual[];
  experiments: Experiment[];
  tasks: Task[];
  budgetMoves: BudgetMove[];
  fest: FestState;
  activity: ActivityEntry[];
}

// ---------------------------------------------------------------- copilot

export type Proposal =
  | { kind: 'create_task'; task: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'>; summary: string }
  | { kind: 'update_task'; taskId: string; patch: Partial<Pick<Task, 'status' | 'owner' | 'due' | 'priority' | 'title' | 'notes'>>; summary: string }
  | { kind: 'set_decision'; betId: string; decision: Decision; moveAmount?: number; note?: string; summary: string }
  | { kind: 'move_budget'; from: ChannelKey; to: ChannelKey; amount: number; reason: string; summary: string }
  | { kind: 'log_kpi'; betId: string; week: number; value: number; summary: string }
  | { kind: 'set_lever'; lever: 'depositEnabled' | 'waitlistEnabled' | 'idFixEnabled'; value: boolean; summary: string }
  | { kind: 'set_fest'; patch: Partial<Pick<FestState, 'lanesPlanned' | 'venueAreaM2' | 'idDeskStaffed' | 'qrPassesIssued'>>; summary: string };

export interface CopilotContext {
  lastIntent?: string;
  lastBetId?: string;
  lastChannel?: ChannelKey;
  lastOwner?: string;
  lastWeek?: number;
  lastQuery?: unknown;
  lastDetail?: string[];
  pendingProposals?: Proposal[];
  turn?: number;
}

export interface CopilotSource {
  label: string;
  kind: Provenance;
}

export interface CopilotReply {
  text: string;
  calculations?: string[];
  sources?: CopilotSource[];
  proposals?: Proposal[];
  confidence?: 'high' | 'medium' | 'low';
  limitations?: string[];
  engine: string;
  context: CopilotContext;
  toolTrace?: string[];
  /** One-line status shown above the answer, e.g. "Gemini rate-limited, answered by the offline analyst". */
  notice?: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Where edits are persisted (shown as the status pill in the top bar). */
export interface PersistInfo {
  mode: 'supabase' | 'local' | 'ephemeral';
  label: 'Supabase Synced' | 'Local Mode';
  detail: string;
}
