// Parses Attendee Dataset.xlsx into normalized, deduplicated tables and computes
// the dataset facts used by the dashboard, the model and the copilot.
import fs from 'node:fs';
import XLSX from 'xlsx';
import type { ChannelFacts, ChannelKey, CohortStat, DatasetFacts } from '../shared/types.js';

export type Row = Record<string, string | number | boolean | null>;

export interface Dataset {
  facts: DatasetFacts;
  tables: Record<string, Row[]>;
  schema: Record<string, { field: string; type: string; meaning: string }[]>;
}

const DAY_MS = 86400000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

export const CHANNEL_LABELS: Record<ChannelKey, string> = {
  referrals: 'Friends (referrals)',
  organic: 'Search visitors',
  college_partners: 'College clubs',
  community: 'Community groups',
  ambassadors: 'Ambassador peers',
  paid_social: 'Paid social (rest)',
  creators: 'Creator audiences',
};

const SHEETS = {
  readme: 'Read me',
  guide: 'Field guide',
  event: 'Event',
  targets: 'Targets',
  campaigns: 'Campaigns',
  daily: 'Daily Marketing',
  people: 'People',
  interactions: 'Interest and Engagement',
  registrations: 'Registrations',
  history: 'Registration History',
  checkins: 'Check-ins',
} as const;

/** IST wall-clock milliseconds (stored as if UTC) from an Excel serial or ISO text. */
function toIstMs(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return EXCEL_EPOCH + v * DAY_MS;
  if (v instanceof Date) return v.getTime() + 5.5 * 3600000;
  const s = String(v).trim();
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  // ISO with offset -> shift to IST wall clock. Bare date -> treat as IST date.
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(s)) return t + 5.5 * 3600000;
  return t;
}

function istIso(ms: number | null): string | null {
  if (ms === null) return null;
  const d = new Date(ms);
  return d.toISOString().slice(0, 16).replace('T', 'T') + '+05:30';
}
function istDate(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString().slice(0, 10);
}

function findSheet(wb: XLSX.WorkBook, name: string): XLSX.WorkSheet | undefined {
  const exact = wb.Sheets[name];
  if (exact) return exact;
  const key = wb.SheetNames.find((n) => n.trim().toLowerCase() === name.toLowerCase());
  return key ? wb.Sheets[key] : undefined;
}

function readSheet(wb: XLSX.WorkBook, name: string): Row[] {
  const ws = findSheet(wb, name);
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json<Row>(ws, { defval: null, raw: true });
  return rows
    .filter((r) => Object.values(r).some((v) => v !== null && v !== ''))
    .map((r) => {
      const o: Row = {};
      for (const [k, v] of Object.entries(r)) o[k.trim()] = typeof v === 'string' ? v.trim() : (v as Row[string]);
      return o;
    });
}

function dedup(rows: Row[], key: string): { rows: Row[]; removed: number } {
  const seen = new Map<string, Row>();
  const out: Row[] = [];
  for (const r of rows) {
    const id = r[key];
    if (id === null || id === undefined || id === '') {
      out.push(r);
      continue;
    }
    const k = String(id);
    if (seen.has(k)) continue;
    seen.set(k, r);
    out.push(r);
  }
  return { rows: out, removed: rows.length - out.length };
}

const num = (v: unknown) => (typeof v === 'number' ? v : v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

function channelKeyFromCampaign(channel: string, name: string): ChannelKey {
  const c = (channel || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (c.includes('referral') || n.includes('referral')) return 'referrals';
  if (c.includes('organic') || n.includes('search')) return 'organic';
  if (c.includes('college') || n.includes('college')) return 'college_partners';
  if (c.includes('community') || n.includes('community')) return 'community';
  if (c.includes('ambassador') || n.includes('ambassador')) return 'ambassadors';
  if (c.includes('paid') || n.includes('paid')) return 'paid_social';
  return 'creators';
}

export function loadDataset(file: string): Dataset {
  if (!fs.existsSync(file)) throw new Error(`Dataset not found at ${file}`);
  const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer' });

  const sheetsInfo: DatasetFacts['sheets'] = [];
  const take = (name: string, key?: string) => {
    const raw = readSheet(wb, name);
    const d = key ? dedup(raw, key) : { rows: raw, removed: 0 };
    sheetsInfo.push({ name, rawRows: raw.length, dedupRows: d.rows.length, duplicatesRemoved: d.removed });
    return d.rows;
  };

  const guide = readSheet(wb, SHEETS.guide);
  const eventRows = take(SHEETS.event);
  const targetRows = take(SHEETS.targets);
  const campaigns = take(SHEETS.campaigns, 'campaign_id');
  const daily = take(SHEETS.daily, 'activity_id');
  const people = take(SHEETS.people, 'person_id');
  const interactions = take(SHEETS.interactions, 'interaction_id');
  const registrations = take(SHEETS.registrations, 'registration_id');
  const history = take(SHEETS.history, 'history_id');
  const checkins = take(SHEETS.checkins, 'event_id');

  const ev = eventRows[0] ?? {};
  const historyStartMs = toIstMs(ev.history_start) ?? EXCEL_EPOCH + 45672 * DAY_MS;
  const eventStartMs = toIstMs(ev.event_starts_at) ?? EXCEL_EPOCH + 45759.4167 * DAY_MS;
  const day1 = istDate(eventStartMs)!;
  const weekOf = (ms: number | null) => (ms === null ? null : Math.floor((ms - historyStartMs) / (7 * DAY_MS)) + 1);
  const week12 = (ms: number | null) => {
    const w = weekOf(ms);
    return w === null ? null : Math.max(1, Math.min(12, w));
  };

  // ---------- identity
  const personType = new Map<string, string>();
  for (const p of people) personType.set(str(p.person_id), str(p.person_type) || 'external');
  const isExternal = (pid: unknown) => (personType.get(str(pid)) ?? 'external') === 'external';

  // ---------- latest status per registration
  const latest = new Map<string, Row>();
  const latestMs = new Map<string, number>();
  for (const h of history) {
    const id = str(h.registration_id);
    const t = toIstMs(h.effective_at) ?? 0;
    if (!latest.has(id) || t >= (latestMs.get(id) ?? -Infinity)) {
      latest.set(id, h);
      latestMs.set(id, t);
    }
  }

  // ---------- attendance (admitted + verified, external)
  const attended = new Set<string>();
  const attemptedExt = new Set<string>();
  const day1Set = new Set<string>();
  const day2Set = new Set<string>();
  const hourCounts = new Map<string, number>();
  let deniedEvents = 0;
  let pendingEvents = 0;
  let manualAdmissions = 0;
  let scannerAdmissions = 0;
  for (const c of checkins) {
    const pid = str(c.person_id);
    if (!isExternal(pid)) continue;
    attemptedExt.add(pid);
    const result = str(c.result).toLowerCase();
    const ver = str(c.verification).toLowerCase();
    if (result === 'denied') deniedEvents++;
    if (result === 'pending') pendingEvents++;
    if (result === 'admitted' && ver === 'verified') {
      attended.add(pid);
      if (str(c.source).toLowerCase() === 'manual') manualAdmissions++;
      else scannerAdmissions++;
      const ms = toIstMs(c.occurred_at);
      if (ms !== null) {
        const d = istDate(ms)!;
        (d === day1 ? day1Set : day2Set).add(pid);
        const hk = `${d === day1 ? 'Day 1' : 'Day 2'} ${String(new Date(ms).getUTCHours()).padStart(2, '0')}:00`;
        hourCounts.set(hk, (hourCounts.get(hk) ?? 0) + 1);
      }
    }
  }

  // ---------- engagement sets
  const byType = (t: string) => new Set(interactions.filter((i) => str(i.event_type) === t).map((i) => str(i.person_id)));
  const brochure = byType('brochure_download');
  const question = byType('event_question_submitted');
  const emailSent = byType('nurture_email_sent');
  const emailOpened = byType('nurture_email_opened');
  const optedOut = byType('opted_out');
  const regStarters = byType('registration_start');

  const extRegs = registrations.filter((r) => isExternal(r.person_id));
  const regPeople = new Set(extRegs.map((r) => str(r.person_id)));

  const cohort = (regs: Row[]) => {
    const mk = (): CohortStat => ({ n: 0, attended: 0, rate: 0 });
    const res = { none: mk(), one: mk(), both: mk() };
    for (const r of regs) {
      const p = str(r.person_id);
      const b = brochure.has(p);
      const q = question.has(p);
      const k = b && q ? 'both' : b || q ? 'one' : 'none';
      res[k].n++;
      if (attended.has(p)) res[k].attended++;
    }
    for (const k of ['none', 'one', 'both'] as const) res[k].rate = ratio(res[k].attended, res[k].n);
    return res;
  };
  const confirmedRegs = extRegs.filter((r) => str(latest.get(str(r.registration_id))?.status) === 'confirmed');

  // ---------- channels
  const channels: ChannelFacts[] = campaigns.map((c) => {
    const cid = str(c.campaign_id);
    const key = channelKeyFromCampaign(str(c.channel), str(c.campaign_name));
    const d = daily.filter((r) => str(r.campaign_id) === cid);
    const regs = extRegs.filter((r) => str(r.campaign_id) === cid);
    const ident = people.filter((p) => isExternal(p.person_id) && str(p.first_campaign_id) === cid);
    const identSet = new Set(ident.map((p) => str(p.person_id)));
    const status = (s: string) => regs.filter((r) => str(latest.get(str(r.registration_id))?.status) === s).length;
    const att = regs.filter((r) => attended.has(str(r.person_id))).length;
    const spend = d.reduce((s, r) => s + num(r.marketing_spend_inr), 0);
    const weekly = Array(12).fill(0) as number[];
    for (const r of regs) {
      const w = week12(toIstMs(r.registered_at));
      if (w) weekly[w - 1]++;
    }
    const regSet = new Set(regs.map((r) => str(r.person_id)));
    const tried = [...regSet].filter((p) => attemptedExt.has(p));
    const camChecks = checkins.filter((x) => str(x.campaign_id) === cid && isExternal(x.person_id));
    const emailSentHere = [...identSet].filter((p) => emailSent.has(p)).length;
    const impressions = d.reduce((s, r) => s + num(r.impressions), 0);
    return {
      key,
      campaignId: cid,
      campaignName: str(c.campaign_name),
      label: CHANNEL_LABELS[key],
      owner: str(c.owner_name),
      spend,
      impressions,
      clicks: d.reduce((s, r) => s + num(r.clicks), 0),
      sessions: d.reduce((s, r) => s + num(r.landing_page_sessions), 0),
      regStartsAnon: d.reduce((s, r) => s + num(r.registration_starts), 0),
      reach: d.reduce((s, r) => s + num(r.reported_reach), 0),
      identified: ident.length,
      registered: regs.length,
      confirmed: status('confirmed'),
      cancelled: status('cancelled'),
      waitlisted: status('waitlisted'),
      attended: att,
      showUp: ratio(att, regs.length),
      costPerReg: ratio(spend, regs.length),
      costPerAttendee: ratio(spend, att),
      identifiedPerReg: ratio(ident.length, regs.length),
      impressionsPerReg: ratio(impressions, regs.length),
      leadToAttend: ratio(att, ident.length),
      brochureShare: ratio([...regSet].filter((p) => brochure.has(p)).length, regs.length),
      emailOpenRate: ratio([...identSet].filter((p) => emailOpened.has(p)).length, emailSentHere),
      optOutRate: ratio([...identSet].filter((p) => optedOut.has(p)).length, ident.length),
      gateNeverVerified: tried.filter((p) => !attended.has(p)).length,
      deniedEvents: camChecks.filter((x) => str(x.result) === 'denied').length,
      pendingEvents: camChecks.filter((x) => str(x.result) === 'pending').length,
      weeklyRegs: weekly,
      bestWeek: Math.max(0, ...weekly),
      activeWeeks: weekly.filter((x) => x > 0).length,
    };
  });

  const order: ChannelKey[] = ['referrals', 'organic', 'college_partners', 'community', 'ambassadors', 'paid_social', 'creators'];
  channels.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));

  // ---------- totals
  const extPeople = people.filter((p) => isExternal(p.person_id));
  const attendedRegistered = [...attended].filter((p) => regPeople.has(p)).length;
  const walkIns = attended.size - attendedRegistered;
  const spend = daily.reduce((s, r) => s + num(r.marketing_spend_inr), 0);
  const count = (rows: Row[], f: (r: Row) => string) =>
    rows.reduce<Record<string, number>>((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {});

  const finalStatus = count(
    extRegs.map((r) => latest.get(str(r.registration_id)) ?? { status: 'unknown' }),
    (h) => str(h.status) || 'unknown',
  );

  const amb = channels.find((c) => c.key === 'ambassadors');
  const ambAtt = amb?.attended ?? 0;
  const ambNever = amb?.gateNeverVerified ?? 0;

  // ---------- last year's weekly curve
  const lastYearWeekly: DatasetFacts['lastYearWeekly'] = [];
  const wRegs = Array(12).fill(0) as number[];
  const wAtt = Array(12).fill(0) as number[];
  const wSpend = Array(12).fill(0) as number[];
  for (const r of extRegs) {
    const w = week12(toIstMs(r.registered_at));
    if (!w) continue;
    wRegs[w - 1]++;
    if (attended.has(str(r.person_id))) wAtt[w - 1]++;
  }
  for (const r of daily) {
    const w = week12(toIstMs(r.activity_date));
    if (w) wSpend[w - 1] += num(r.marketing_spend_inr);
  }
  let cr = 0,
    ca = 0,
    cs = 0;
  for (let i = 0; i < 12; i++) {
    cr += wRegs[i];
    ca += wAtt[i];
    cs += wSpend[i];
    lastYearWeekly.push({ week: i + 1, regs: wRegs[i], attendedFromRegs: wAtt[i], spend: wSpend[i], cumRegs: cr, cumAttended: ca, cumSpend: cs });
  }

  let peakLabel = '';
  let peak = 0;
  for (const [k, v] of hourCounts) if (v > peak) { peak = v; peakLabel = k; }
  const peakDaySize = peakLabel.startsWith('Day 1') ? day1Set.size : day2Set.size;

  const starters = [...regStarters].filter((p) => isExternal(p));
  const completedStarts = starters.filter((p) => regPeople.has(p)).length;
  const sentExt = [...emailSent].filter((p) => isExternal(p));
  const openedExt = [...emailOpened].filter((p) => isExternal(p));
  const confirmedSet = new Set(confirmedRegs.map((r) => str(r.person_id)));
  const showOf = (set: string[]) => ratio(set.filter((p) => attended.has(p)).length, set.length);

  const facts: DatasetFacts = {
    loadedAt: new Date().toISOString(),
    sourceFile: file,
    sheets: sheetsInfo,
    event: {
      name: str(ev.event_name) || 'CampusFest 2025',
      startsAt: istIso(eventStartMs) ?? '',
      endsAt: istIso(toIstMs(ev.event_ends_at)) ?? '',
      historyStart: istDate(historyStartMs) ?? '',
      historyEnd: istDate(toIstMs(ev.history_end)) ?? '',
      timezone: str(ev.timezone) || 'Asia/Kolkata',
      currency: str(ev.currency) || 'INR',
    },
    targets: targetRows.map((t) => ({
      effectiveAt: istIso(toIstMs(t.effective_at)) ?? '',
      version: str(t.target_version),
      identifiedGoal: num(t.identified_external_people_goal),
      registrationGoal: num(t.registration_goal),
      visitorsGoal: num(t.unique_external_visitors_goal),
      budget: num(t.marketing_budget_inr),
    })),
    personTypes: count(people, (p) => str(p.person_type)),
    touchSources: count(extPeople, (p) => str(p.first_touch_source)),
    funnel: {
      impressions: daily.reduce((s, r) => s + num(r.impressions), 0),
      clicks: daily.reduce((s, r) => s + num(r.clicks), 0),
      sessions: daily.reduce((s, r) => s + num(r.landing_page_sessions), 0),
      regStartsAnon: daily.reduce((s, r) => s + num(r.registration_starts), 0),
      identified: extPeople.length,
      registered: regPeople.size,
      confirmed: confirmedSet.size,
      attended: attended.size,
      attendedRegistered,
      walkIns,
      showUp: ratio(attendedRegistered, regPeople.size),
      spend,
      costPerAttendee: ratio(spend, attended.size),
    },
    finalStatus,
    channels,
    cohortsConfirmed: cohort(confirmedRegs),
    cohortsAllRegs: cohort(extRegs),
    email: {
      sentPeople: sentExt.length,
      openedPeople: openedExt.length,
      openRate: ratio(openedExt.length, sentExt.length),
      openedShowUp: showOf([...confirmedSet].filter((p) => emailOpened.has(p))),
      notOpenedShowUp: showOf([...confirmedSet].filter((p) => emailSent.has(p) && !emailOpened.has(p))),
      noEmailShowUp: showOf([...confirmedSet].filter((p) => !emailSent.has(p))),
    },
    formCompletion: { starters: starters.length, completed: completedStarts, rate: ratio(completedStarts, starters.length) },
    brochureShareOfRegistrants: ratio([...regPeople].filter((p) => brochure.has(p)).length, regPeople.size),
    optOuts: [...optedOut].filter((p) => isExternal(p)).length,
    gate: {
      attemptedPeople: attemptedExt.size,
      verifiedPeople: attended.size,
      neverVerified: [...attemptedExt].filter((p) => !attended.has(p)).length,
      deniedEvents,
      pendingEvents,
      manualAdmissions,
      scannerAdmissions,
      ambassadorAttended: ambAtt,
      ambassadorNeverVerified: ambNever,
      ambassadorVerifiedShare: ratio(ambAtt, ambAtt + ambNever),
      idFixRecoveryRate: ratio(ambNever, ambAtt),
    },
    days: {
      day1: day1Set.size,
      day2: day2Set.size,
      both: [...day1Set].filter((p) => day2Set.has(p)).length,
      day1Share: ratio(day1Set.size, attended.size),
      peakHourCount: peak,
      peakHourLabel: peakLabel,
      peakShareOfDay: ratio(peak, peakDaySize),
      hourly: [...hourCounts.entries()]
        .map(([k, v]) => ({ day: k.slice(0, 5), hour: Number(k.slice(6, 8)), count: v }))
        .sort((a, b) => a.day.localeCompare(b.day) || a.hour - b.hour),
    },
    lastYearWeekly,
  };

  // ---------- normalized query tables (with helpful derived columns)
  const regById = new Map(extRegs.map((r) => [str(r.registration_id), r]));
  const tables: Record<string, Row[]> = {
    campaigns: campaigns.map((c) => ({ ...c, channel_key: channelKeyFromCampaign(str(c.channel), str(c.campaign_name)) })),
    daily_marketing: daily.map((r) => ({
      ...r,
      activity_date: istDate(toIstMs(r.activity_date)),
      week: weekOf(toIstMs(r.activity_date)),
    })),
    people: people.map((p) => ({
      ...p,
      first_seen_at: istIso(toIstMs(p.first_seen_at)),
      registered: regPeople.has(str(p.person_id)),
      attended: attended.has(str(p.person_id)),
      brochure_download: brochure.has(str(p.person_id)),
      question_submitted: question.has(str(p.person_id)),
      opted_out: optedOut.has(str(p.person_id)),
    })),
    interactions: interactions.map((i) => ({
      ...i,
      occurred_at: istIso(toIstMs(i.occurred_at)),
      week: weekOf(toIstMs(i.occurred_at)),
      person_type: personType.get(str(i.person_id)) ?? null,
    })),
    registrations: registrations.map((r) => ({
      ...r,
      registered_at: istIso(toIstMs(r.registered_at)),
      week: weekOf(toIstMs(r.registered_at)),
      person_type: personType.get(str(r.person_id)) ?? null,
      final_status: str(latest.get(str(r.registration_id))?.status) || null,
      attended: attended.has(str(r.person_id)),
      brochure_download: brochure.has(str(r.person_id)),
      question_submitted: question.has(str(r.person_id)),
    })),
    registration_history: history.map((h) => ({ ...h, effective_at: istIso(toIstMs(h.effective_at)), week: weekOf(toIstMs(h.effective_at)) })),
    checkins: checkins.map((c) => {
      const ms = toIstMs(c.occurred_at);
      return {
        ...c,
        occurred_at: istIso(ms),
        fest_day: ms === null ? null : istDate(ms) === day1 ? 'Day 1' : 'Day 2',
        hour: ms === null ? null : new Date(ms).getUTCHours(),
        person_type: personType.get(str(c.person_id)) ?? null,
        verified_admission: str(c.result) === 'admitted' && str(c.verification) === 'verified',
        registered: regById.has(str(c.registration_id)),
      };
    }),
    targets: targetRows.map((t) => ({ ...t, effective_at: istIso(toIstMs(t.effective_at)) })),
  };

  const tableForCsv: Record<string, string> = {
    'event.csv': 'event',
    'targets.csv': 'targets',
    'campaigns.csv': 'campaigns',
    'campaign_daily.csv': 'daily_marketing',
    'people.csv': 'people',
    'lead_interactions.csv': 'interactions',
    'registrations.csv': 'registrations',
    'registration_history.csv': 'registration_history',
    'checkins.csv': 'checkins',
  };
  const schema: Dataset['schema'] = {};
  for (const g of guide) {
    const t = tableForCsv[str(g.source_table)] ?? str(g.source_table);
    (schema[t] ??= []).push({ field: str(g.field), type: str(g.data_type), meaning: str(g.meaning) });
  }
  const derived: Record<string, string[]> = {
    daily_marketing: ['week'],
    people: ['registered', 'attended', 'brochure_download', 'question_submitted', 'opted_out'],
    interactions: ['week', 'person_type'],
    registrations: ['week', 'person_type', 'final_status', 'attended', 'brochure_download', 'question_submitted'],
    registration_history: ['week'],
    checkins: ['fest_day', 'hour', 'person_type', 'verified_admission', 'registered'],
    campaigns: ['channel_key'],
  };
  for (const [t, fields] of Object.entries(derived))
    for (const f of fields) (schema[t] ??= []).push({ field: f, type: 'derived', meaning: 'Derived by the app (see README)' });

  return { facts, tables, schema };
}

// ---------------------------------------------------------------- generic query

export interface QueryFilter {
  field: string;
  op: 'eq' | 'neq' | 'in' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains';
  value: unknown;
}
export interface DatasetQuery {
  table: string;
  where?: QueryFilter[];
  groupBy?: string;
  agg?: 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max';
  field?: string; // for sum/avg/min/max/count_distinct
  limit?: number;
}
export interface QueryResult {
  table: string;
  matchedRows: number;
  value?: number;
  groups?: { key: string; value: number }[];
  sample?: Row[];
  error?: string;
  description: string;
}

export function runQuery(ds: Dataset, q: DatasetQuery): QueryResult {
  const rows = ds.tables[q.table];
  if (!rows) return { table: q.table, matchedRows: 0, error: `Unknown table "${q.table}". Tables: ${Object.keys(ds.tables).join(', ')}`, description: '' };
  const fields = new Set(Object.keys(rows[0] ?? {}));
  for (const f of [...(q.where ?? []).map((w) => w.field), q.groupBy, q.field].filter(Boolean) as string[])
    if (!fields.has(f))
      return { table: q.table, matchedRows: 0, error: `Field "${f}" does not exist in ${q.table}. Available: ${[...fields].join(', ')}`, description: '' };

  const test = (r: Row, w: QueryFilter) => {
    const v = r[w.field];
    const cmp = (a: unknown, b: unknown) => {
      const na = Number(a),
        nb = Number(b);
      return !Number.isNaN(na) && !Number.isNaN(nb) && a !== null && a !== '' ? na - nb : String(a ?? '').localeCompare(String(b ?? ''));
    };
    switch (w.op) {
      case 'eq':
        return String(v ?? '').toLowerCase() === String(w.value ?? '').toLowerCase();
      case 'neq':
        return String(v ?? '').toLowerCase() !== String(w.value ?? '').toLowerCase();
      case 'in':
        return Array.isArray(w.value) && w.value.map((x) => String(x).toLowerCase()).includes(String(v ?? '').toLowerCase());
      case 'contains':
        return String(v ?? '').toLowerCase().includes(String(w.value ?? '').toLowerCase());
      case 'gt':
        return cmp(v, w.value) > 0;
      case 'gte':
        return cmp(v, w.value) >= 0;
      case 'lt':
        return cmp(v, w.value) < 0;
      case 'lte':
        return cmp(v, w.value) <= 0;
    }
  };
  const matched = rows.filter((r) => (q.where ?? []).every((w) => test(r, w)));
  const agg = q.agg ?? 'count';
  const reduce = (rs: Row[]): number => {
    if (agg === 'count') return rs.length;
    const f = q.field!;
    if (agg === 'count_distinct') return new Set(rs.map((r) => String(r[f]))).size;
    const vals = rs.map((r) => Number(r[f])).filter((x) => !Number.isNaN(x));
    if (agg === 'sum') return vals.reduce((a, b) => a + b, 0);
    if (agg === 'avg') return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    if (agg === 'min') return vals.length ? Math.min(...vals) : 0;
    return vals.length ? Math.max(...vals) : 0;
  };
  if ((agg !== 'count') && !q.field) return { table: q.table, matchedRows: matched.length, error: `agg "${agg}" needs a field`, description: '' };
  const desc = `${agg}${q.field ? `(${q.field})` : ''} from ${q.table}${(q.where ?? []).length ? ' where ' + q.where!.map((w) => `${w.field} ${w.op} ${JSON.stringify(w.value)}`).join(' and ') : ''}${q.groupBy ? ` grouped by ${q.groupBy}` : ''}`;
  if (q.groupBy) {
    const g = new Map<string, Row[]>();
    for (const r of matched) {
      const k = String(r[q.groupBy] ?? '(blank)');
      if (!g.has(k)) g.set(k, []);
      g.get(k)!.push(r);
    }
    const groups = [...g.entries()].map(([key, rs]) => ({ key, value: reduce(rs) })).sort((a, b) => b.value - a.value);
    return { table: q.table, matchedRows: matched.length, groups: groups.slice(0, q.limit ?? 50), description: desc };
  }
  return { table: q.table, matchedRows: matched.length, value: reduce(matched), sample: matched.slice(0, Math.min(q.limit ?? 3, 10)), description: desc };
}
