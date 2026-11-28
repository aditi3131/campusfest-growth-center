// 5. Embedded AI Growth Analyst & Copilot panel.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { Details, Markdown, Prov } from '../ui';
import type { CopilotContext, CopilotReply, Proposal } from '../../shared/types';

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  reply?: CopilotReply;
  proposalState?: ('pending' | 'applied' | 'dismissed' | 'error')[];
  proposalMsg?: string[];
}

const SUGGESTIONS = [
  'What is our forecast vs stretch?',
  'Why is the Ambassador tripwire amber?',
  'Draft the ID-desk task for Meera',
  'What if we move ₹20k from the reserve to the League?',
  'Does the brochure cause attendance?',
  'Compare the five bets',
  'What was the average age of attendees?',
];

const KEY = 'cf-copilot-chat-v1';

function load(): { msgs: Msg[]; ctx: CopilotContext } {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return { msgs: [], ctx: {} };
}

const KIND_LABEL: Record<Proposal['kind'], string> = {
  create_task: 'New task',
  update_task: 'Update task',
  set_decision: 'Bet decision',
  move_budget: 'Budget move',
  log_kpi: 'Log KPI',
  set_lever: 'Show-up lever',
  set_fest: 'Fest-day plan',
};

function describe(p: Proposal): string[] {
  switch (p.kind) {
    case 'create_task':
      return [`“${p.task.title}”`, `Owner ${p.task.owner} · due ${p.task.due} · ${p.task.priority}`, ...(p.task.notes ? [p.task.notes] : [])];
    case 'update_task':
      return [`${p.taskId}: ${Object.entries(p.patch).map(([k, v]) => `${k} → ${v}`).join(', ')}`];
    case 'set_decision':
      return [`${p.betId} → ${p.decision}${p.moveAmount ? ` · pull ₹${p.moveAmount.toLocaleString('en-IN')} from reserve` : ''}`, ...(p.note ? [p.note] : [])];
    case 'move_budget':
      return [`₹${p.amount.toLocaleString('en-IN')}: ${p.from} → ${p.to}`, p.reason];
    case 'log_kpi':
      return [`${p.betId} week ${p.week} = ${p.value}`];
    case 'set_lever':
      return [`${p.lever} → ${p.value ? 'on' : 'off'}`];
    case 'set_fest':
      return [Object.entries(p.patch).map(([k, v]) => `${k} → ${v}`).join(', ')];
  }
}

export default function Copilot({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { llm, flush, applyProposal, stateEnvelope } = useApp();
  const init = useRef(load());
  const [msgs, setMsgs] = useState<Msg[]>(init.current.msgs);
  const [ctx, setCtx] = useState<CopilotContext>(init.current.ctx);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ msgs: msgs.slice(-40), ctx }));
    } catch {
      /* ignore */
    }
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
  }, [msgs, ctx, open, busy]);

  const confirmProposal = async (msgId: string, idx: number) => {
    const m = msgs.find((x) => x.id === msgId);
    const p = m?.reply?.proposals?.[idx];
    if (!p) return;
    try {
      const text = await applyProposal(p, 'copilot');
      setMsgs((ms) => ms.map((x) => (x.id === msgId ? { ...x, proposalState: x.proposalState!.map((s, i) => (i === idx ? 'applied' : s)), proposalMsg: x.proposalMsg!.map((s, i) => (i === idx ? text : s)) } : x)));
      setCtx((c) => ({ ...c, pendingProposals: undefined }));
    } catch (e) {
      setMsgs((ms) => ms.map((x) => (x.id === msgId ? { ...x, proposalState: x.proposalState!.map((s, i) => (i === idx ? 'error' : s)), proposalMsg: x.proposalMsg!.map((s, i) => (i === idx ? (e as Error).message : s)) } : x)));
    }
  };
  const dismiss = (msgId: string, idx: number) => setMsgs((ms) => ms.map((x) => (x.id === msgId ? { ...x, proposalState: x.proposalState!.map((s, i) => (i === idx ? 'dismissed' : s)) } : x)));

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    setInput('');
    // Typed confirmation of a single pending proposal is an explicit user approval.
    const lastA = [...msgs].reverse().find((m) => m.role === 'assistant');
    const pendingIdx = lastA?.proposalState?.map((s, i) => (s === 'pending' ? i : -1)).filter((i) => i >= 0) ?? [];
    if (/^(yes|yep|confirm|do it|go ahead|apply( it)?|approve)[.! ]*$/i.test(t) && lastA && pendingIdx.length === 1) {
      setMsgs((ms) => [...ms, { id: `u${Date.now()}`, role: 'user', text: t }]);
      await confirmProposal(lastA.id, pendingIdx[0]);
      setMsgs((ms) => [...ms, { id: `a${Date.now()}`, role: 'assistant', text: `Done — ${lastA.reply!.proposals![pendingIdx[0]].summary}. The dashboard has been updated.` }]);
      return;
    }
    const userMsg: Msg = { id: `u${Date.now()}`, role: 'user', text: t };
    setMsgs((ms) => [...ms, userMsg]);
    setBusy(true);
    try {
      await flush(); // make sure the server sees the latest edits
      const history = msgs.slice(-10).map((m) => ({ role: m.role, content: m.text }));
      const r = await fetch('/api/copilot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: t, history, context: ctx, ...stateEnvelope() }) });
      const reply = (await r.json()) as CopilotReply & { error?: string };
      if (!r.ok) throw new Error(reply.error ?? `HTTP ${r.status}`);
      setCtx(reply.context ?? {});
      setMsgs((ms) => [...ms, { id: `a${Date.now()}`, role: 'assistant', text: reply.text, reply, proposalState: (reply.proposals ?? []).map(() => 'pending'), proposalMsg: (reply.proposals ?? []).map(() => '') }]);
    } catch (e) {
      setMsgs((ms) => [...ms, { id: `a${Date.now()}`, role: 'assistant', text: `⚠️ Copilot error: ${(e as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  };

  const engineLabel = llm.mode === 'llm' ? `${llm.provider === 'gemini' ? 'Gemini' : llm.provider === 'anthropic' ? 'Claude' : 'OpenAI'} · ${llm.model}` : 'Offline analyst';

  return (
    <aside className={`copilot ${open ? 'open' : ''}`} aria-label="AI Growth Copilot" aria-hidden={!open}>
      <div className="cp-head">
        <span className="brand-mark" style={{ width: 28, height: 28, fontSize: 13 }} aria-hidden>
          ✦
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>Copilot</h2>
          <div className="cp-engine" title={llm.mode === 'llm' ? 'Grounded in a live app snapshot and the deterministic analyst; falls back offline on errors' : 'Deterministic calculations over live data. Set GEMINI_API_KEY to add Gemini.'}>
            <span className={`dot ${llm.mode === 'llm' ? 'good' : 'local'}`} /> {engineLabel}
          </div>
        </div>
        <button className="btn sm" title="Clear conversation" onClick={() => { setMsgs([]); setCtx({}); }}>
          Clear
        </button>
        <button className="btn sm icon" onClick={onClose} aria-label="Close copilot">
          ✕
        </button>
      </div>
      <div className="cp-body" ref={bodyRef}>
        {!msgs.length && (
          <div className="welcome">
            <h3>Ask about this campaign</h3>
            <p>Answers use the live dashboard and the deduplicated dataset. Changes appear as cards and only apply when you press Confirm.</p>
          </div>
        )}
        {msgs.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            {m.role === 'user' ? (
              m.text
            ) : (
              <>
                {m.reply?.notice && <div className="tiny muted" style={{ marginBottom: 8 }}>{m.reply.notice}</div>}
                <Markdown text={m.text} />
                {m.reply?.proposals?.map((p, i) => (
                  <div key={i} className={`proposal ${m.proposalState?.[i] ?? ''}`}>
                    <div className="p-kind">{m.proposalState?.[i] === 'applied' ? 'Applied' : 'Proposed'} · {KIND_LABEL[p.kind]}</div>
                    <div className="p-sum">{p.summary}</div>
                    <div className="p-lines">
                      {describe(p).map((d, j) => (
                        <div key={j}>{d}</div>
                      ))}
                    </div>
                    {m.proposalState?.[i] === 'pending' && (
                      <div className="p-actions">
                        <button className="btn sm" onClick={() => dismiss(m.id, i)}>
                          Dismiss
                        </button>
                        <button className="btn sm primary" onClick={() => confirmProposal(m.id, i)}>
                          Confirm
                        </button>
                      </div>
                    )}
                    {m.proposalState?.[i] === 'applied' && <div className="tiny pill-good">✓ {m.proposalMsg?.[i]}</div>}
                    {m.proposalState?.[i] === 'dismissed' && <div className="tiny muted">Dismissed. Nothing changed.</div>}
                    {m.proposalState?.[i] === 'error' && <div className="tiny pill-bad">Couldn't apply: {m.proposalMsg?.[i]}</div>}
                  </div>
                ))}
                {(!!m.reply?.calculations?.length || !!m.reply?.limitations?.length) && (
                  <Details label="Show calculations">
                    {!!m.reply?.calculations?.length && <div className="calc">{m.reply.calculations.filter((c) => !c.startsWith('Label: ')).join('\n')}</div>}
                    {!!m.reply?.limitations?.length && (
                      <p className="tiny" style={{ margin: '8px 0 0' }}>
                        <b>Limits:</b> {m.reply.limitations.join(' · ')}
                      </p>
                    )}
                  </Details>
                )}
                {m.reply && (
                  <div className="msg-meta">
                    {m.reply.sources?.slice(0, 4).map((s, i) => (
                      <span key={i} className="chip" title={s.label}>
                        <Prov k={s.kind} always /> {s.label.length > 28 ? s.label.slice(0, 27) + '…' : s.label}
                      </span>
                    ))}
                    <span title={m.reply.toolTrace?.join('\n')}>
                      {m.reply.engine}
                      {m.reply.confidence ? ` · ${m.reply.confidence} confidence` : ''}
                      {m.reply.toolTrace?.length ? ` · ${m.reply.toolTrace.length} tool calls` : ''}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {busy && (
          <div className="msg assistant" style={{ alignSelf: 'flex-start' }}>
            <span className="typing" aria-label="Thinking">
              <span />
              <span />
              <span />
            </span>
          </div>
        )}
      </div>
      <div className="cp-foot">
        <div className="suggest">
          {SUGGESTIONS.filter((s) => !msgs.some((m) => m.text === s)).map((s) => (
            <button key={s} onClick={() => send(s)}>
              {s}
            </button>
          ))}
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <textarea
            rows={1}
            value={input}
            aria-label="Message the copilot"
            placeholder="Ask about the funnel, bets, budget, tasks…"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send(input);
              }
            }}
          />
          <button className="btn primary" disabled={busy || !input.trim()} aria-label="Send">
            ↑
          </button>
        </form>
      </div>
    </aside>
  );
}
