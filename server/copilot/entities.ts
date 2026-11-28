// Entity extraction for the offline analyst: bets, channels, owners, weeks, amounts.
import type { AppState, ChannelKey, CopilotContext } from '../../shared/types.js';

export interface Entities {
  betIds: string[];
  channels: ChannelKey[];
  owner?: string;
  week?: number;
  amount?: number;
  percent?: number;
  taskId?: string;
  festDay?: 'Day 1' | 'Day 2';
  decisionWord?: 'Scale' | 'Change' | 'Stop';
  fromChannel?: ChannelKey;
  toChannel?: ChannelKey;
  toBet?: string;
  fromReserve?: boolean;
}

const BET_PATTERNS: [string, RegExp][] = [
  ['league', /\b(competition league|league|club teams?|team sign-?ups?|bet ?#?1)\b/],
  ['showup', /\b(show-?up engine|engine|deposit|whatsapp|waitlist release|bet ?#?2)\b/],
  ['ambassador', /\b(ambassador league|ambassador|ambassadors|qr pass(es)?|verified pass(es)?|bet ?#?3)\b/],
  ['squad', /\b(squad pass|squads?|invite links?|bet ?#?4)\b/],
  ['hub', /\b(plan-?your-?fest|hub|faq|bet ?#?5)\b/],
];

const CHANNEL_PATTERNS: [ChannelKey, RegExp][] = [
  ['referrals', /\b(referrals?|friends|student referrals?)\b/],
  ['organic', /\b(organic|search( visitors)?|seo)\b/],
  ['college_partners', /\b(college partnerships?|college clubs?|clubs?|college partners?)\b/],
  ['community', /\b(community( groups?)?)\b/],
  ['ambassadors', /\b(campus ambassadors?|ambassador peers?|ambassadors?)\b/],
  ['paid_social', /\b(paid social|paid|social ads?|ads|meta|instagram ads?|reserve)\b/],
  ['creators', /\b(creators?|creator partners?|influencers?)\b/],
];

export const OWNER_PATTERNS: [string, RegExp][] = [
  ['Meera Iyer', /\b(meera|iyer)\b/],
  ['Arjun Verma', /\b(arjun|verma|a\. ?verma)\b/],
  ['Nisha Rao', /\b(nisha|rao|n\. ?rao)\b/],
  ['Dev Malhotra', /\b(dev|malhotra)\b/],
];

export function parseAmount(q: string): number | undefined {
  const m =
    q.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\s*(k|l|lakh|lac|thousand)?\b/i) ??
    q.match(/\b([\d,]+(?:\.\d+)?)\s*(k|l|lakh|lac|thousand)\b/i) ??
    q.match(/\b([\d,]+(?:\.\d+)?)\s*(?:rupees|inr)\b/i);
  if (!m) return undefined;
  let v = parseFloat(m[1].replace(/,/g, ''));
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === 'k' || unit === 'thousand') v *= 1000;
  if (unit === 'l' || unit === 'lakh' || unit === 'lac') v *= 100000;
  return Number.isFinite(v) ? Math.round(v) : undefined;
}

export function extract(raw: string, state: AppState): Entities {
  const q = raw.toLowerCase();
  const betIds = BET_PATTERNS.filter(([, re]) => re.test(q)).map(([id]) => id);
  // "ambassador" alone matches both bet and channel; that's intended.
  const channels = CHANNEL_PATTERNS.filter(([, re]) => re.test(q)).map(([k]) => k);
  const owner = OWNER_PATTERNS.find(([, re]) => re.test(q))?.[0];
  const wk = q.match(/\b(?:week|wk|w)\s?#?(\d{1,2})\b/);
  const week = wk ? Number(wk[1]) : undefined;
  const pc = q.match(/(\d+(?:\.\d+)?)\s?%/);
  const taskM = raw.match(/\bT-?(\d{3,})\b/i);
  const festDay = /\bday[\s-]?1\b|\bday one\b|\bsaturday\b/.test(q) ? 'Day 1' : /\bday[\s-]?2\b|\bday two\b|\bsunday\b/.test(q) ? 'Day 2' : undefined;
  const decisionWord = /\b(stop|kill|pause|shut down|cancel)\b/.test(q)
    ? 'Stop'
    : /\b(scale|double down|expand|boost)\b/.test(q)
      ? 'Scale'
      : /\b(change|tweak|adjust course|pivot)\b/.test(q)
        ? 'Change'
        : undefined;

  // from/to for budget moves
  let fromChannel: ChannelKey | undefined;
  let toChannel: ChannelKey | undefined;
  let toBet: string | undefined;
  const fromM = q.match(/\bfrom\s+(?:the\s+)?([a-z\- ]{3,40}?)(?=\s+(?:to|into|in|towards|for)\b|[?.!,]|$)/);
  const toM = q.match(/\b(?:to|into|towards|for)\s+(?:the\s+)?([a-z\- #0-9]{3,40}?)(?=\s+(?:from|and|so|if|in week|by)\b|[?.!,]|$)/);
  const chanOf = (s: string) => CHANNEL_PATTERNS.find(([, re]) => re.test(s))?.[0];
  const betOf = (s: string) => BET_PATTERNS.find(([, re]) => re.test(s))?.[0];
  if (fromM) fromChannel = /reserve/.test(fromM[1]) ? 'paid_social' : (chanOf(fromM[1]) ?? betToChannel(betOf(fromM[1])));
  if (toM) {
    toBet = betOf(toM[1]);
    toChannel = chanOf(toM[1]) ?? betToChannel(toBet);
    if (/reserve/.test(toM[1])) toChannel = 'paid_social';
  }
  return {
    betIds,
    channels,
    owner,
    week: week && week >= 1 && week <= 12 ? week : undefined,
    amount: parseAmount(raw),
    percent: pc ? Number(pc[1]) : undefined,
    taskId: taskM ? `T-${taskM[1]}` : undefined,
    festDay,
    decisionWord,
    fromChannel,
    toChannel,
    toBet,
    fromReserve: /\breserve\b/.test(q),
  };
  function betToChannel(b?: string): ChannelKey | undefined {
    return b === 'league' ? 'college_partners' : b === 'ambassador' ? 'ambassadors' : b === 'squad' ? 'referrals' : b === 'hub' ? 'organic' : undefined;
    void state;
  }
}

export function mergeWithContext(e: Entities, ctx: CopilotContext): Entities {
  // New explicit entities win; only fill the gaps, and never mix a stale channel into a new bet.
  const newSubject = e.betIds.length > 0 || e.channels.length > 0;
  return {
    ...e,
    betIds: e.betIds.length ? e.betIds : !newSubject && ctx.lastBetId ? [ctx.lastBetId] : [],
    channels: e.channels.length ? e.channels : !newSubject && ctx.lastChannel ? [ctx.lastChannel] : [],
    owner: e.owner ?? ctx.lastOwner,
    week: e.week ?? ctx.lastWeek,
  };
}
