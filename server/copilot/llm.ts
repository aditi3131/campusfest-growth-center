// LLM copilot. Gemini (Google AI Studio, GEMINI_API_KEY) is the primary provider; Claude and
// OpenAI are also supported. Every request is grounded twice:
//   1. a compact JSON snapshot of the LIVE app state (forecast, actuals, bets, tripwires, budget,
//      tasks, dataset summary + limitations) is put in the system instruction, and
//   2. the deterministic offline analyst answers the same question first; its exact numbers,
//      calculations, guardrails and drafted proposals are handed to the model.
// The reply shows the model's concise prose, with the analyst's calculations, sources and
// limitations attached. Nothing is mutated here: proposals still need Confirm in the UI.
// On a missing key, rate limit or any error the offline analyst answers on its own.
import Anthropic from '@anthropic-ai/sdk';
import type { AppState, ChatMessage, CopilotContext, CopilotReply, Proposal } from '../../shared/types.js';
import type { Dataset } from '../dataset.js';
import { compactSnapshot, executeTool, TOOL_DEFS, type ToolDef } from './tools.js';
import { offlineAnswer } from './offline.js';

export type Provider = 'gemini' | 'anthropic' | 'openai';

export function detectProvider(): { provider: Provider | null; model: string | null } {
  const forced = (process.env.COPILOT_PROVIDER ?? '').toLowerCase().trim();
  if (forced === 'offline') return { provider: null, model: null };
  const has = (k: string) => !!process.env[k]?.trim();
  const pick: Provider | null =
    forced === 'gemini' || forced === 'anthropic' || forced === 'openai'
      ? (forced as Provider)
      : has('GEMINI_API_KEY')
        ? 'gemini'
        : has('ANTHROPIC_API_KEY')
          ? 'anthropic'
          : has('OPENAI_API_KEY')
            ? 'openai'
            : null;
  const model =
    pick === 'gemini'
      ? process.env.GEMINI_MODEL?.trim() || 'gemini-flash-lite-latest'
      : pick === 'anthropic'
        ? process.env.ANTHROPIC_MODEL?.trim() || 'claude-opus-5-5'
        : pick === 'openai'
          ? process.env.OPENAI_MODEL?.trim() || 'gpt-4.1-mini'
          : null;
  return { provider: pick, model };
}

/** Raised for HTTP 429 / quota errors so we can try a lighter model, then fall back offline. */
class RateLimitError extends Error {}
/** Raised when the model id is retired / unavailable to this key (HTTP 404): try the fallback model. */
class ModelUnavailableError extends Error {}

const GEMINI_TIMEOUT_MS = () => Number(process.env.GEMINI_TIMEOUT_MS) || 30000;

const SYSTEM = `You are the AI Growth Analyst & Copilot inside "CampusFest Growth Center", the command centre for growing ACTUAL attendance at CampusFest (Mumbai, mid-April weekend, ₹3,00,000 budget, 12-week campaign; last edition 2,050 attendees vs a 2,200 target; Base 2,874, Stretch 3,230).

You receive, on every request:
- LIVE_APP_SNAPSHOT: JSON computed from the app state at this moment (the user may have edited actuals, budgets, decisions or tasks). It overrides anything you remember.
- DETERMINISTIC_ANALYST: the in-app calculation engine's answer to the same question, with exact numbers, calculation lines, limitations and any drafted change proposals.

Rules (strict):
1. Every number you state must come from LIVE_APP_SNAPSHOT, DETERMINISTIC_ANALYST or a tool result. Never invent figures or use generic marketing benchmarks as evidence. If you compute something new, show the one-line formula.
2. Agree with the analyst's numbers. If you believe the analyst misread the question, call run_analyst with a sharper question or query_dataset; do not override exact figures by estimation.
3. Keep the analyst's guardrails: if it says the data cannot answer, say so plainly, name what is missing and offer the closest measurable proxy. Engagement → attendance links (brochure, hub, questions, email) are correlation, not cause, unless an A/B test says otherwise. Weeks 1–6 actuals are simulated (S) unless marked U.
4. Changes: never claim anything is applied. Drafted proposals from the analyst are shown to the user as Confirm / Dismiss cards automatically. If you want a different change, call propose_action (your proposals then replace the drafts). If the drafts would be wrong for this question, call withhold_drafted_proposals and say why.
5. Never add facts that are not in LIVE_APP_SNAPSHOT, DETERMINISTIC_ANALYST or a tool result (no assumed demographics, causes or benchmarks). If something is unknown, say it is unknown.
6. Style: plain markdown only (bold, bullets, small tables); no LaTeX or $…$ math. Answer first in 1–2 short sentences with the key number in **bold**, then at most 4 tight bullets or one small markdown table. No preamble, no methodology essay; the UI already shows the calculation lines and sources under your answer. Use ₹ with Indian digit grouping.`;

interface RunArgs {
  message: string;
  history: ChatMessage[];
  state: AppState;
  ds: Dataset;
  ctx: CopilotContext;
}

interface Grounding {
  analyst: CopilotReply;
  system: string;
}

/** Built once per request: the system prompt + snapshot + analyst answer. */
function ground(a: RunArgs): Grounding {
  const analyst = offlineAnswer(a.message, a.state, a.ds, a.ctx);
  const analystBlock = {
    intent: analyst.context.lastIntent,
    confidence: analyst.confidence,
    answer: analyst.text,
    calculations: analyst.calculations ?? [],
    limitations: analyst.limitations ?? [],
    sources: (analyst.sources ?? []).map((s) => `${s.kind}: ${s.label}`),
    draftedProposals: analyst.proposals ?? [],
  };
  const system = `${SYSTEM}\n\nLIVE_APP_SNAPSHOT:\n${JSON.stringify(compactSnapshot(a.state, a.ds))}\n\nDETERMINISTIC_ANALYST:\n${JSON.stringify(analystBlock)}`;
  return { analyst, system };
}

const WITHHOLD_TOOL: ToolDef = {
  name: 'withhold_drafted_proposals',
  description: "Do not show the analyst's drafted proposal cards for this answer (use when they don't fit the user's question).",
  parameters: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] },
};
const ALL_TOOLS = [...TOOL_DEFS, WITHHOLD_TOOL];

interface LoopState {
  proposals: Proposal[];
  trace: string[];
  withheld: boolean;
}

function runTool(name: string, input: Record<string, unknown>, a: RunArgs, ls: LoopState): unknown {
  ls.trace.push(`${name}(${JSON.stringify(input).slice(0, 120)})`);
  if (name === WITHHOLD_TOOL.name) {
    ls.withheld = true;
    return { status: 'drafted proposals will not be shown' };
  }
  return executeTool(name, input, a.state, a.ds, ls.proposals, a.ctx);
}

export async function llmAnswer(args: RunArgs): Promise<CopilotReply> {
  const { provider, model } = detectProvider();
  if (!provider || !model) return offlineAnswer(args.message, args.state, args.ds, args.ctx);
  const g = ground(args);
  // Missing-data guardrail: when the deterministic analyst has established that the data cannot answer
  // (field not recorded, unobserved outcome, unsupported hypothetical), its reply is final. LLMs tend to
  // "helpfully" invent proxies here, so the model is not asked.
  if (g.analyst.context.lastIntent === 'unanswerable') {
    g.analyst.engine = 'offline analyst (data guardrail)';
    return g.analyst;
  }
  const ls: LoopState = { proposals: [], trace: [], withheld: false };
  let usedModel = model;
  let notice: string | undefined;
  try {
    let text: string;
    if (provider === 'gemini') {
      try {
        text = await runGemini(model, args, g, ls);
      } catch (e) {
        const fb = process.env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-3.1-flash-lite';
        const retryable = e instanceof RateLimitError || e instanceof ModelUnavailableError || (e as Error).name === 'TimeoutError';
        if (!retryable || fb === model) throw e;
        const why = e instanceof RateLimitError ? 'is rate-limited' : e instanceof ModelUnavailableError ? 'is unavailable for this key' : 'timed out';
        usedModel = fb;
        notice = `${model} ${why}; answered with ${fb}.`;
        ls.trace.push(`retry with ${fb}: ${model} ${why}`);
        text = await runGemini(fb, args, g, ls);
      }
    } else if (provider === 'anthropic') text = await runAnthropic(model, args, g, ls);
    else text = await runOpenAI(model, args, g, ls);
    if (!text.trim()) throw new Error('empty response');

    const proposals = ls.proposals.length ? ls.proposals : ls.withheld ? [] : (g.analyst.proposals ?? []);
    return {
      text,
      calculations: g.analyst.calculations,
      sources: g.analyst.sources,
      limitations: g.analyst.limitations,
      confidence: g.analyst.confidence ?? 'medium',
      proposals,
      engine: `${provider} · ${usedModel} + offline analyst`,
      toolTrace: ls.trace,
      notice,
      // Keep the analyst's follow-up context so the offline engine can continue the thread if the LLM drops out.
      context: { ...g.analyst.context, pendingProposals: proposals.length ? proposals : undefined },
    };
  } catch (err) {
    const r = g.analyst;
    const limited = err instanceof RateLimitError;
    const name = provider === 'gemini' ? 'Gemini' : provider === 'anthropic' ? 'Claude' : 'OpenAI';
    r.engine = 'offline analyst';
    r.notice = limited
      ? `${name} is rate-limited right now, so the offline analyst answered (exact figures, same data).`
      : (err as Error).name === 'TimeoutError'
        ? `${name} took too long, so the offline analyst answered.`
        : `${name} call failed (${(err as Error).message.slice(0, 140)}), so the offline analyst answered.`;
    console.warn(`[copilot] ${provider} failed → offline:`, (err as Error).message.slice(0, 300));
    return r;
  }
}

function historyMessages(h: ChatMessage[]) {
  return h.slice(-10).filter((m) => m.content?.trim());
}

// ------------------------------------------------------------------ Gemini (REST, v1beta generateContent)

type GeminiPart = { text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { name: string; args?: Record<string, unknown> }; functionResponse?: { name: string; response: unknown } };
type GeminiContent = { role: string; parts: GeminiPart[] };

/** Gemini's function schemas are an OpenAPI subset: strip unsupported keys, give untyped values a type. */
function geminiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(geminiSchema);
  if (s && typeof s === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s)) if (k !== 'additionalProperties' && k !== '$schema') o[k] = geminiSchema(v);
    if (o.type === undefined && Object.keys(o).length === 0) return { type: 'string' };
    return o;
  }
  return s;
}

async function runGemini(model: string, a: RunArgs, g: Grounding, ls: LoopState): Promise<string> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error('GEMINI_API_KEY is not set');
  const contents: GeminiContent[] = [];
  for (const m of historyMessages(a.history)) contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] });
  while (contents.length && contents[0].role !== 'user') contents.shift();
  contents.push({ role: 'user', parts: [{ text: a.message }] });
  const tools = [
    {
      functionDeclarations: ALL_TOOLS.map((t) => {
        const props = (t.parameters as { properties?: object }).properties ?? {};
        return { name: t.name, description: t.description, ...(Object.keys(props).length ? { parameters: geminiSchema(t.parameters) } : {}) };
      }),
    },
  ];
  const generationConfig: Record<string, unknown> = { temperature: 0.2, maxOutputTokens: 4096 };
  if (/^gemini-2\.5/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: /pro/.test(model) ? 2048 : 1024 };
  const base = (process.env.GEMINI_BASE_URL?.trim() || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');

  for (let i = 0; i < 8; i++) {
    const r = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: g.system }] }, contents, tools, generationConfig }),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS()),
    });
    if (!r.ok) {
      const body = (await r.text()).slice(0, 300);
      if (r.status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(body)) throw new RateLimitError(`Gemini 429: ${body}`);
      if (r.status === 404) throw new ModelUnavailableError(`Gemini 404 (${model}): ${body}`);
      throw new Error(`Gemini ${r.status}: ${body}`);
    }
    const j = (await r.json()) as { candidates?: { content?: GeminiContent; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
    if (j.promptFeedback?.blockReason) throw new Error(`Gemini blocked the prompt (${j.promptFeedback.blockReason})`);
    const cand = j.candidates?.[0];
    const content = cand?.content;
    if (!content?.parts?.length) throw new Error(`Gemini returned no content (${cand?.finishReason ?? 'unknown'})`);
    contents.push({ role: 'model', parts: content.parts });
    const calls = content.parts.filter((p) => p.functionCall);
    if (!calls.length) {
      const text = content.parts
        .filter((p) => !p.thought && p.text)
        .map((p) => p.text)
        .join('')
        .trim();
      if (cand?.finishReason === 'MAX_TOKENS' && text) return `${text}\n\n_(answer truncated)_`;
      return text;
    }
    const responses: GeminiPart[] = calls.map((p) => {
      const name = p.functionCall!.name;
      let out: unknown;
      try {
        out = runTool(name, p.functionCall!.args ?? {}, a, ls);
      } catch (e) {
        out = { error: (e as Error).message };
      }
      return { functionResponse: { name, response: { result: JSON.parse(JSON.stringify(out ?? null)) } } };
    });
    contents.push({ role: 'user', parts: responses });
  }
  return 'I hit the tool-call limit before finishing. Please narrow the question.';
}

// ------------------------------------------------------------------ Anthropic (official SDK)

async function runAnthropic(model: string, a: RunArgs, g: Grounding, ls: LoopState): Promise<string> {
  const client = new Anthropic();
  const tools: Anthropic.Beta.Messages.BetaTool[] = ALL_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Beta.Messages.BetaTool['input_schema'],
  }));
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
    ...historyMessages(a.history).map((m) => ({ role: m.role, content: m.content }) as Anthropic.Beta.Messages.BetaMessageParam),
    { role: 'user', content: a.message },
  ];
  while (messages.length && messages[0].role !== 'user') messages.shift();
  for (let i = 0; i < 8; i++) {
    let res;
    try {
      res = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        system: g.system,
        tools,
        messages,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) throw new RateLimitError((e as Error).message);
      throw e;
    }
    if (res.stop_reason === 'refusal') return 'The model declined to answer this request. Try rephrasing.';
    messages.push({ role: 'assistant', content: res.content });
    const uses = res.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || !uses.length) {
      return res.content
        .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
    }
    const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = uses.map((u) => {
      try {
        const out = runTool(u.name, (u.input ?? {}) as Record<string, unknown>, a, ls);
        return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out).slice(0, 60000) };
      } catch (e) {
        return { type: 'tool_result', tool_use_id: u.id, content: String((e as Error).message), is_error: true };
      }
    });
    messages.push({ role: 'user', content: results });
  }
  return 'I hit the tool-call limit before finishing. Please narrow the question.';
}

// ------------------------------------------------------------------ OpenAI (REST)

async function runOpenAI(model: string, a: RunArgs, g: Grounding, ls: LoopState): Promise<string> {
  type Msg = { role: string; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]; tool_call_id?: string };
  const messages: Msg[] = [{ role: 'system', content: g.system }, ...historyMessages(a.history).map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: a.message }];
  const tools = ALL_TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  for (let i = 0; i < 8; i++) {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model, messages, tools }),
    });
    if (r.status === 429) throw new RateLimitError(`OpenAI 429: ${(await r.text()).slice(0, 200)}`);
    if (!r.ok) throw new Error(`OpenAI ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { choices: { message: Msg; finish_reason: string }[] };
    const msg = j.choices[0].message;
    messages.push(msg);
    if (!msg.tool_calls?.length) return (msg.content ?? '').trim();
    for (const c of msg.tool_calls) {
      let input: Record<string, unknown> = {};
      try {
        input = JSON.parse(c.function.arguments || '{}');
      } catch {
        /* keep empty */
      }
      let out: unknown;
      try {
        out = runTool(c.function.name, input, a, ls);
      } catch (e) {
        out = { error: (e as Error).message };
      }
      messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(out).slice(0, 60000) });
    }
  }
  return 'I hit the tool-call limit before finishing.';
}
