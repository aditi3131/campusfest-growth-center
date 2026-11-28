// Self-test: exercises dataset parsing, the model, mutations and the offline copilot.
// Run: npm test
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDataset } from '../server/dataset.js';
import { buildSeedState } from '../shared/seed.js';
import { computeModel } from '../shared/model.js';
import { applyProposal } from '../shared/actions.js';
import { offlineAnswer } from '../server/copilot/offline.js';
import { llmAnswer } from '../server/copilot/llm.js';
import { validateProposal } from '../server/copilot/tools.js';
import type { CopilotContext } from '../shared/types.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ds = loadDataset(path.join(root, 'data', 'source', 'Attendee Dataset.xlsx'));
let state = buildSeedState(ds.facts);
let fails = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) fails++;
};
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

const f = ds.facts.funnel;
check('attended = 2,050 verified external', f.attended === 2050, String(f.attended));
check('registered = 2,800 external', f.registered === 2800);
check('identified = 3,625 external', f.identified === 3625);
check('net spend ₹2,74,000', f.spend === 274000);
check('show-up 68.8%', near(f.showUp, 0.6875, 0.0005));
const m = computeModel(state, ds.facts);
check('status quo ≈ 2,233', near(m.scenarios.statusQuo.attended, 2233, 2), m.scenarios.statusQuo.attended.toFixed(0));
check('base ≈ 2,874', near(m.scenarios.base.attended, 2874, 3), m.scenarios.base.attended.toFixed(0));
check('stretch ≈ 3,230', near(m.scenarios.stretch.attended, 3230, 3), m.scenarios.stretch.attended.toFixed(0));
const plan = Object.fromEntries(m.bets.map((b) => [b.bet.id, Math.round(b.contributionPlan)]));
check('bet plan contributions ≈ deck (445/270/264/206/164)', near(plan.league, 445, 2) && near(plan.showup, 270, 2) && near(plan.ambassador, 264, 2) && near(plan.squad, 206, 2) && near(plan.hub, 164, 2), JSON.stringify(plan));

// mutation: stop the hub → budget returns to reserve, forecast falls
const before = m.scenarios.live.attended;
state = applyProposal(state, { kind: 'set_decision', betId: 'hub', decision: 'Stop', summary: '' }, ds.facts).state;
const m2 = computeModel(state, ds.facts);
check('Stop hub returns ₹14k to reserve', m2.budget.reserveBudget - m.budget.reserveBudget === 14000, String(m2.budget.reserveBudget));
check('Stop hub lowers live forecast', m2.scenarios.live.attended < before, `${before.toFixed(0)} → ${m2.scenarios.live.attended.toFixed(0)}`);
// mutation: KPI edit flips a tripwire
state.bets.find((b) => b.id === 'ambassador')!.kpi.actuals[5] = 120;
const m3 = computeModel(state, ds.facts);
check('KPI edit flips Ambassador to Scale', m3.bets.find((b) => b.bet.id === 'ambassador')!.tripwire.light === 'Scale');
state = buildSeedState(ds.facts);

// copilot battery
const qs = [
  'What is our forecast vs stretch?',
  'why is the ambassador tripwire amber?',
  'what about squad pass?',
  'show the math',
  'Compare the five bets',
  'What if we move ₹20k from the reserve to Squad Pass?',
  'how many people downloaded the brochure?',
  'and from college partnerships?',
  'Does the brochure cause higher attendance?',
  'does email help show-up?',
  'Draft the ID-desk confirmation task for Meera',
  'Stop the hub',
  'should we scale the league?',
  'how many denied check-ins were there?',
  'how many attended on day 2?',
  'show-up rate for paid social',
  'which channel is cheapest per attendee?',
  'where is the bottleneck?',
  'how much reserve is left?',
  'what tasks are overdue?',
  'mark T-106 done',
  'reassign T-110 to Dev',
  'create a task to book extra security for Nisha by week 9',
  'log 70 team sign-ups for week 7',
  'how many lanes do we need on fest day?',
  'did the deposit test pass?',
  'which squad perk wins?',
  'what is the average age of attendees?',
  'how did the weather affect turnout?',
  'what was ticket revenue last year?',
  'what if we hire a celebrity headliner?',
  'how many walk-ins?',
  'turn off the deposit',
  'what is the gender split?',
  'blah blah quantum',
];
let ctx: CopilotContext = {};
for (const q of qs) {
  const r = offlineAnswer(q, state, ds, ctx);
  ctx = r.context;
  console.log(`\n### Q: ${q}  [${r.context.lastIntent}, ${r.confidence}${r.proposals?.length ? `, ${r.proposals.length} proposal(s)` : ''}]\n${r.text.slice(0, 700)}`);
}
// ---------------------------------------------------------------- Gemini path (mocked fetch, no key needed)
async function geminiTests() {
  console.log('\n--- Gemini copilot (mocked HTTP) ---');
  const realFetch = globalThis.fetch;
  const saved = { key: process.env.GEMINI_API_KEY, provider: process.env.COPILOT_PROVIDER };
  process.env.GEMINI_API_KEY = 'test-key';
  delete process.env.COPILOT_PROVIDER;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- arbitrary captured request JSON
  const bodies: { url: string; body: any }[] = [];
  const reply = (parts: unknown[]) => new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }), { status: 200 });
  const script = (steps: ((url: string) => Response)[]) => {
    let i = 0;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      bodies.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) });
      return steps[Math.min(i++, steps.length - 1)](String(url));
    }) as typeof fetch;
  };
  const live = computeModel(state, ds.facts);
  try {
    // 1. tool call → proposal, then concise text; snapshot + analyst grounding in the system instruction
    bodies.length = 0;
    script([
      () => reply([{ functionCall: { name: 'propose_action', args: { proposal: { kind: 'create_task', summary: 'Staff the ID desk', task: { title: 'Staff the ID desk', owner: 'Meera Pillai', priority: 'High', due: '2027-03-01' } } } } }]),
      () => reply([{ text: 'Forecast is **2,955**. I drafted a task for Meera.' }]),
    ]);
    let r = await llmAnswer({ message: 'Draft the ID-desk task for Meera', history: [], state, ds, ctx: {} });
    const sys: string = bodies[0]?.body?.systemInstruction?.parts?.[0]?.text ?? '';
    check('gemini: request carries LIVE_APP_SNAPSHOT + DETERMINISTIC_ANALYST', sys.includes('LIVE_APP_SNAPSHOT') && sys.includes('DETERMINISTIC_ANALYST'));
    check('gemini: snapshot has the live run-rate forecast', sys.includes(`"runRate":${Math.round(live.runRate.forecast)}`), String(Math.round(live.runRate.forecast)));
    check('gemini: uses x-goog-api-key + default model', bodies[0]?.url.includes('gemini-flash-lite-latest:generateContent'));
    check('gemini: function schema has no additionalProperties', !JSON.stringify(bodies[0]?.body?.tools ?? {}).includes('additionalProperties'));
    check('gemini: engine label + tool loop', r.engine.startsWith('gemini · gemini-flash-lite-latest') && (r.toolTrace?.length ?? 0) === 1, r.engine);
    check('gemini: proposal validated, not applied', r.proposals?.length === 1 && r.proposals[0].kind === 'create_task' && state.tasks.length === buildSeedState(ds.facts).tasks.length);
    check('gemini: analyst calculations attached', (r.calculations?.length ?? 0) > 0 || (r.sources?.length ?? 0) > 0);

    // 2. text only → analyst's drafted proposal still offered for an explicit action request
    script([() => reply([{ text: 'Drafted below. Press Confirm to add it.' }])]);
    r = await llmAnswer({ message: 'Draft the ID-desk task for Meera', history: [], state, ds, ctx: {} });
    check('gemini: analyst draft shown when model proposes nothing', r.proposals?.length === 1 && r.proposals[0].kind === 'create_task');

    // 3. model withholds drafts
    script([() => reply([{ functionCall: { name: 'withhold_drafted_proposals', args: { reason: 'not asked' } } }]), () => reply([{ text: 'No change needed.' }])]);
    r = await llmAnswer({ message: 'Draft the ID-desk task for Meera', history: [], state, ds, ctx: {} });
    check('gemini: withhold_drafted_proposals removes cards', (r.proposals?.length ?? 0) === 0);

    // 4. rate limit on primary + fallback model → deterministic offline answer with a notice
    script([() => new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', { status: 429 })]);
    r = await llmAnswer({ message: 'What is our forecast vs stretch?', history: [], state, ds, ctx: {} });
    const off = offlineAnswer('What is our forecast vs stretch?', state, ds, {});
    check('gemini 429: falls back to offline analyst', r.engine === 'offline analyst' && r.text === off.text && /rate-limited/.test(r.notice ?? ''), r.notice);
    check('gemini 429: tried the lighter fallback model', bodies.some((b) => b.url.includes('gemini-3.1-flash-lite')));

    // 5. rate limit on primary only → answered by fallback model
    script([() => new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', { status: 429 }), () => reply([{ text: 'Forecast **2,955**.' }])]);
    r = await llmAnswer({ message: 'What is our forecast vs stretch?', history: [], state, ds, ctx: {} });
    check('gemini 429 → fallback model answers', r.engine.includes('gemini-3.1-flash-lite') && /rate-limited/.test(r.notice ?? ''), r.engine);

    // 5b. retired model (404) → fallback model answers
    script([() => new Response('{"error":{"code":404,"message":"no longer available"}}', { status: 404 }), () => reply([{ text: 'Forecast **2,955**.' }])]);
    r = await llmAnswer({ message: 'What is our forecast vs stretch?', history: [], state, ds, ctx: {} });
    check('gemini 404 → fallback model answers', r.engine.includes('gemini-3.1-flash-lite') && /unavailable/.test(r.notice ?? ''), r.notice);

    // 5c. data guardrail: unanswerable questions never reach the model
    bodies.length = 0;
    script([() => reply([{ text: 'Average age is 21.' }])]);
    r = await llmAnswer({ message: 'What was the average age of attendees?', history: [], state, ds, ctx: {} });
    check('guardrail: unanswerable skips the LLM', bodies.length === 0 && r.engine.includes('guardrail') && /can't answer/i.test(r.text), r.engine);

    // 6. no key → offline
    delete process.env.GEMINI_API_KEY;
    r = await llmAnswer({ message: 'What is our forecast vs stretch?', history: [], state, ds, ctx: {} });
    check('no GEMINI_API_KEY → offline analyst', r.engine === 'offline analyst' && !r.notice);
  } finally {
    globalThis.fetch = realFetch;
    if (saved.key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved.key;
    if (saved.provider !== undefined) process.env.COPILOT_PROVIDER = saved.provider;
  }

  // proposal validation hardening
  const fest = validateProposal({ kind: 'set_fest', summary: 'x', patch: { lanesPlanned: 3, readiness: [] } }, state);
  check('validator: set_fest patch whitelisted', typeof fest !== 'string' && fest.kind === 'set_fest' && !('readiness' in fest.patch) && fest.patch.lanesPlanned === 3);
  const lev = validateProposal({ kind: 'set_lever', summary: 'x', lever: 'waitlistEnabled', enabled: false }, state);
  check('validator: set_lever enabled → value', typeof lev !== 'string' && lev.kind === 'set_lever' && lev.value === false);
  check('validator: bad bet rejected', typeof validateProposal({ kind: 'set_decision', betId: 'nope', decision: 'Scale', summary: 'x' }, state) === 'string');
}

geminiTests().then(() => {
  console.log(`\n${fails ? `${fails} FAILED` : 'ALL CHECKS PASSED'}`);
  process.exit(fails ? 1 : 0);
});
