// Client store: holds app state + dataset facts, recomputes the model on every change,
// and persists through the API (debounced PUT). The server writes to Supabase when configured,
// otherwise to a local file. Every edit is also mirrored to localStorage as a backup so an
// ephemeral (serverless, no Supabase) deployment never loses this browser's work.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppState, DatasetFacts, PersistInfo, Proposal } from '../shared/types';
import { computeModel, type ModelOutput } from '../shared/model';

export interface LlmInfo {
  provider: string | null;
  model: string | null;
  mode: 'llm' | 'offline';
}

type Tables = Record<string, { rows: number; fields: string[] }>;

interface Ctx {
  state: AppState;
  facts: DatasetFacts;
  model: ModelOutput;
  tables: Tables;
  llm: LlmInfo;
  persistence: PersistInfo;
  saveStatus: 'saved' | 'saving' | 'error';
  saveError?: string;
  lastSyncedAt: string | null;
  update: (fn: (draft: AppState) => void, note?: string) => void;
  applyProposal: (p: Proposal, actor?: 'copilot' | 'user') => Promise<string>;
  flush: () => Promise<void>;
  reset: () => Promise<void>;
  reloadDataset: () => Promise<void>;
  uploadDataset: (file: File) => Promise<void>;
  /** Extra request fields the copilot must send (the browser's state in ephemeral mode). */
  stateEnvelope: () => { state?: AppState };
}

interface Boot {
  state: AppState;
  facts: DatasetFacts;
  tables: Tables;
  llm: LlmInfo;
  persistence: PersistInfo;
}

const AppCtx = createContext<Ctx | null>(null);
const BACKUP_KEY = 'cf-state-backup-v1';

export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `HTTP ${r.status}`);
  return body as T;
}

function readBackup(): AppState | null {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    return raw ? (JSON.parse(raw) as AppState) : null;
  } catch {
    return null;
  }
}
function writeBackup(s: AppState | null) {
  try {
    if (s) localStorage.setItem(BACKUP_KEY, JSON.stringify(s));
    else localStorage.removeItem(BACKUP_KEY);
  } catch {
    /* storage full or blocked: the server copy still exists */
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<Ctx['saveStatus']>('saved');
  const [saveError, setSaveError] = useState<string>();
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const pending = useRef<AppState | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const latest = useRef<Boot | null>(null);
  latest.current = boot;

  const push = useCallback(async () => {
    const s = pending.current;
    if (!s) return;
    pending.current = null;
    setSaveStatus('saving');
    try {
      await json('/api/state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(s) });
      setSaveStatus(pending.current ? 'saving' : 'saved');
      setSaveError(undefined);
      setLastSyncedAt(new Date().toISOString());
    } catch (e) {
      setSaveStatus('error');
      setSaveError((e as Error).message);
    }
  }, []);

  // Boot: load from the API; in ephemeral mode prefer this browser's newer backup.
  useEffect(() => {
    json<Boot>('/api/bootstrap')
      .then(async (b) => {
        const backup = readBackup();
        if (b.persistence.mode === 'ephemeral' && backup && backup.schemaVersion === b.state.schemaVersion && backup.updatedAt > b.state.updatedAt) {
          b = { ...b, state: backup };
          pending.current = backup;
          void push();
        }
        setBoot(b);
        setLastSyncedAt(new Date().toISOString());
      })
      .catch((e) => setErr(String(e.message)));
  }, [push]);

  // Cross-device sync: when the tab regains focus, pull newer state from Supabase.
  useEffect(() => {
    const pull = async () => {
      const b = latest.current;
      if (!b || b.persistence.mode !== 'supabase' || document.visibilityState !== 'visible') return;
      if (pending.current || inflight.current || timer.current) return;
      try {
        const r = await json<{ state: AppState }>('/api/state');
        setLastSyncedAt(new Date().toISOString());
        if (pending.current || timer.current) return;
        setBoot((cur) => (cur && r.state.updatedAt > cur.state.updatedAt ? { ...cur, state: r.state } : cur));
      } catch {
        /* offline for a moment: keep local state */
      }
    };
    const onVis = () => void pull();
    window.addEventListener('focus', onVis);
    document.addEventListener('visibilitychange', onVis);
    const iv = window.setInterval(pull, 30000);
    return () => {
      window.removeEventListener('focus', onVis);
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(iv);
    };
  }, []);

  const flush = useCallback(async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (inflight.current) await inflight.current;
    if (pending.current) {
      inflight.current = push();
      await inflight.current;
      inflight.current = null;
    }
  }, [push]);

  const update = useCallback(
    (fn: (draft: AppState) => void, note?: string) => {
      setBoot((b) => {
        if (!b) return b;
        const draft: AppState = structuredClone(b.state);
        fn(draft);
        draft.updatedAt = new Date().toISOString();
        if (note) {
          draft.activity.unshift({ id: `A-${Date.now()}`, at: draft.updatedAt, actor: 'user', text: note });
          draft.activity = draft.activity.slice(0, 200);
        }
        pending.current = draft;
        writeBackup(draft);
        setSaveStatus('saving');
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          timer.current = null;
          inflight.current = push().finally(() => (inflight.current = null));
        }, 350);
        return { ...b, state: draft };
      });
    },
    [push],
  );

  const stateEnvelope = useCallback(() => {
    const b = latest.current;
    return b && b.persistence.mode === 'ephemeral' ? { state: b.state } : {};
  }, []);

  const applyProposal = useCallback(
    async (p: Proposal, actor: 'copilot' | 'user' = 'copilot') => {
      await flush();
      const out = await json<{ state: AppState; message: string }>('/api/actions/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proposal: p, actor, ...stateEnvelope() }) });
      writeBackup(out.state);
      setBoot((b) => (b ? { ...b, state: out.state } : b));
      setLastSyncedAt(new Date().toISOString());
      return out.message;
    },
    [flush, stateEnvelope],
  );

  const reset = useCallback(async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    const out = await json<{ state: AppState; facts: DatasetFacts; tables: Tables }>('/api/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    writeBackup(null);
    setBoot((b) => (b ? { ...b, state: out.state, facts: out.facts, tables: out.tables } : b));
    setSaveStatus('saved');
    setSaveError(undefined);
    setLastSyncedAt(new Date().toISOString());
  }, []);

  const reloadDataset = useCallback(async () => {
    const out = await json<{ facts: DatasetFacts; tables: Tables }>('/api/dataset/reload', { method: 'POST' });
    setBoot((b) => (b ? { ...b, facts: out.facts, tables: out.tables } : b));
  }, []);

  const uploadDataset = useCallback(async (file: File) => {
    const out = await json<{ facts: DatasetFacts; tables: Tables }>('/api/dataset/upload', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: await file.arrayBuffer() });
    setBoot((b) => (b ? { ...b, facts: out.facts, tables: out.tables } : b));
  }, []);

  const model = useMemo(() => (boot ? computeModel(boot.state, boot.facts) : null), [boot]);

  if (err)
    return (
      <div className="boot-error">
        <h2 style={{ margin: '0 0 6px', color: 'var(--text)' }}>Couldn't reach the Growth Center API</h2>
        {err}. Is the server running (<code>npm run dev</code>)?
      </div>
    );
  if (!boot || !model) return <div className="boot-loading">Loading CampusFest Growth Center…</div>;

  return (
    <AppCtx.Provider value={{ state: boot.state, facts: boot.facts, model, tables: boot.tables, llm: boot.llm, persistence: boot.persistence, saveStatus, saveError, lastSyncedAt, update, applyProposal, flush, reset, reloadDataset, uploadDataset, stateEnvelope }}>
      {children}
    </AppCtx.Provider>
  );
}
