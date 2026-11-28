// CampusFest Growth Center API. Shared by the long-running dev/prod server (server/index.ts)
// and the Vercel serverless function (api/index.ts).
//
// Persistence, in order of preference:
//   1. Supabase: state row in Postgres + uploaded datasets in Storage ("Supabase Synced")
//   2. Local file: data/state.json + data/active/ ("Local Mode")
//   3. Ephemeral: serverless /tmp with no Supabase; the browser keeps a local backup and sends
//      its state with copilot/action requests so every instance sees the latest edits ("Local Mode")
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDataset, runQuery, type Dataset, type DatasetQuery } from './dataset.js';
import { FileStore, validateState } from './store.js';
import { SupabaseStore, supabaseConfig } from './supabase.js';
import { applyProposal } from '../shared/actions.js';
import { buildSeedState, SCHEMA_VERSION } from '../shared/seed.js';
import { llmAnswer, detectProvider } from './copilot/llm.js';
import { validateProposal } from './copilot/tools.js';
import type { AppState, ChatMessage, CopilotContext, PersistInfo } from '../shared/types.js';

const SOURCE_REL = path.join('data', 'source', 'Attendee Dataset.xlsx');

/**
 * Folder that contains data/source/Attendee Dataset.xlsx:
 * APP_ROOT override → next to this file (the bundled Vercel function ships the dataset beside index.mjs)
 * → the repository root (dev / `npm start`) → the working directory.
 */
export function findRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [process.env.APP_ROOT, here, path.resolve(here, '..'), process.cwd(), path.resolve(here, '..', '..')].filter(Boolean) as string[];
  const hit = candidates.find((c) => fs.existsSync(path.join(c, SOURCE_REL)));
  if (!hit && !process.env.DATASET_PATH) throw new Error(`Attendee Dataset not found (looked for ${SOURCE_REL} under: ${candidates.join(', ')}). Set DATASET_PATH or APP_ROOT.`);
  return hit ?? path.resolve(here, '..');
}

export function loadEnvFile(p: string) {
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    let v = m[2];
    const q = v.match(/^(["'])(.*)\1(\s+#.*)?$/);
    if (q) v = q[2]; // quoted value: keep as-is, drop a trailing comment
    else v = v.replace(/\s+#.*$/, '').trim(); // unquoted: strip inline comment
    process.env[m[1]] = v;
  }
}

export class Runtime {
  ds!: Dataset;
  dsVersion: string | null = null; // null = pristine source dataset
  state!: AppState;
  info!: PersistInfo;
  private lastSync = 0;

  private constructor(
    readonly root: string,
    readonly files: FileStore,
    private remote: SupabaseStore | null,
  ) {}

  static async create(root: string): Promise<Runtime> {
    const serverless = !!process.env.VERCEL || !!process.env.AWS_LAMBDA_FUNCTION_NAME;
    const dataDir = process.env.DATA_DIR ?? (serverless ? path.join(os.tmpdir(), 'campusfest') : path.join(root, 'data'));
    const files = new FileStore({ dataDir, sourceDataset: process.env.DATASET_PATH ?? path.join(root, SOURCE_REL) });

    let remote: SupabaseStore | null = null;
    let remoteError = '';
    const cfg = supabaseConfig();
    if (cfg.configured) {
      try {
        remote = new SupabaseStore();
        await remote.probe();
      } catch (e) {
        remoteError = (e as Error).message;
        remote = null;
        console.warn(`[supabase] configured but unavailable, falling back to local persistence: ${remoteError}`);
      }
    }

    const rt = new Runtime(root, files, remote);
    if (remote) {
      files.restoreDataset();
      rt.ds = loadDataset(files.activeDataset);
      rt.state = buildSeedState(rt.ds.facts);
      rt.info = { mode: 'supabase', label: 'Supabase Synced', detail: `Postgres table "${remote.cfg.table}" (workspace "${remote.cfg.workspace}") on ${remote.host}, ${remote.cfg.keyKind} key. Edits sync across sessions and devices.` };
      await rt.sync(true);
    } else {
      rt.ds = loadDataset(files.activeDataset);
      rt.state = files.readState() ?? buildSeedState(rt.ds.facts);
      files.writeState(rt.state);
      const why = remoteError ? `Supabase is configured but unreachable (${remoteError}). ` : 'Supabase env vars not set. ';
      rt.info = serverless
        ? { mode: 'ephemeral', label: 'Local Mode', detail: `${why}Saved in this browser (local storage) and the serverless instance; add Supabase to share edits across devices.` }
        : { mode: 'local', label: 'Local Mode', detail: `${why}Saved to ${path.relative(root, files.statePath) || files.statePath} on this machine.` };
    }
    return rt;
  }

  get mode() {
    return this.info.mode;
  }

  /** Pull the latest state (and dataset version) from Supabase; throttled to once a second. */
  async sync(force = false) {
    if (!this.remote) return;
    if (!force && Date.now() - this.lastSync < 1000) return;
    this.lastSync = Date.now();
    const row = await this.remote.read();
    if (!row) {
      await this.remote.write(this.state, this.dsVersion);
      return;
    }
    if (row.datasetVersion !== this.dsVersion) await this.useDatasetVersion(row.datasetVersion);
    if (row.state && validateState(row.state) === null) this.state = row.state;
    else {
      console.warn('[supabase] stored state missing or from another schema version, reseeding');
      this.state = buildSeedState(this.ds.facts);
      await this.remote.write(this.state, this.dsVersion);
    }
  }

  private async useDatasetVersion(v: string | null) {
    if (v === null) this.files.restoreDataset();
    else this.files.writeActiveDataset(await this.remote!.getDataset(v));
    this.ds = loadDataset(this.files.activeDataset);
    this.dsVersion = v;
  }

  async saveState(s: AppState) {
    this.state = s;
    if (this.remote) {
      await this.remote.write(s, this.dsVersion);
      this.lastSync = Date.now();
    } else this.files.writeState(s);
  }

  async uploadDataset(buf: Buffer) {
    const tmp = this.files.stageDataset(buf);
    try {
      const next = loadDataset(tmp);
      if (!next.facts.channels.length || next.facts.funnel.registered === 0) throw new Error('No campaigns or registrations found. Is this the Attendee Dataset format?');
      const version = this.remote ? await this.remote.putDataset(buf) : null;
      this.files.commitDataset(tmp);
      this.ds = loadDataset(this.files.activeDataset);
      if (this.remote) {
        this.dsVersion = version;
        await this.remote.write(this.state, version);
      }
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  async reloadDataset() {
    if (this.remote) await this.sync(true);
    this.ds = loadDataset(this.files.activeDataset);
  }

  async reset(resetDataset: boolean) {
    if (resetDataset) {
      this.files.restoreDataset();
      this.ds = loadDataset(this.files.activeDataset);
      this.dsVersion = null;
      if (this.remote) await this.remote.clearDatasets().catch((e) => console.warn('[supabase] could not clear datasets:', (e as Error).message));
    }
    await this.saveState(buildSeedState(this.ds.facts));
  }

  /** In ephemeral mode the browser is the source of truth; accept its copy when valid. */
  stateFrom(body: unknown): AppState {
    const s = (body as { state?: unknown } | undefined)?.state;
    if (this.mode === 'ephemeral' && s && validateState(s) === null) this.state = s as AppState;
    return this.state;
  }
}

const llmInfo = () => {
  const d = detectProvider();
  return { provider: d.provider, model: d.model, mode: d.provider ? 'llm' : 'offline' };
};

type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;
const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req, res)).catch(next);

export async function createApp(root = findRoot()) {
  const rt = await Runtime.create(root);
  console.log(`[data] ${rt.ds.facts.funnel.attended} attendees, ${rt.ds.facts.funnel.registered} registrations · persistence: ${rt.info.label} (${rt.mode})`);

  const app = express();
  app.use('/api', express.json({ limit: '5mb' }));

  const tablesInfo = () => Object.fromEntries(Object.entries(rt.ds.tables).map(([k, v]) => [k, { rows: v.length, fields: Object.keys(v[0] ?? {}) }]));

  app.get(
    '/api/bootstrap',
    h(async (_req, res) => {
      await rt.sync();
      res.json({ state: rt.state, facts: rt.ds.facts, tables: tablesInfo(), llm: llmInfo(), persistence: rt.info });
    }),
  );

  app.get(
    '/api/state',
    h(async (_req, res) => {
      await rt.sync(true);
      res.json({ state: rt.state, datasetLoadedAt: rt.ds.facts.loadedAt });
    }),
  );

  app.put(
    '/api/state',
    h(async (req, res) => {
      const err = validateState(req.body);
      if (err) return res.status(400).json({ error: err });
      const next = { ...(req.body as AppState), updatedAt: new Date().toISOString() };
      await rt.saveState(next);
      res.json({ ok: true, updatedAt: next.updatedAt });
    }),
  );

  app.post(
    '/api/reset',
    h(async (req, res) => {
      await rt.reset(req.body?.dataset !== false);
      res.json({ state: rt.state, facts: rt.ds.facts, tables: tablesInfo() });
    }),
  );

  app.post(
    '/api/dataset/reload',
    h(async (_req, res) => {
      await rt.reloadDataset();
      res.json({ facts: rt.ds.facts, tables: tablesInfo() });
    }),
  );

  app.post(
    '/api/dataset/upload',
    express.raw({ type: () => true, limit: '25mb' }),
    h(async (req, res) => {
      const buf = req.body as Buffer;
      if (!buf?.length) return res.status(400).json({ error: 'empty upload' });
      try {
        await rt.uploadDataset(buf);
      } catch (e) {
        return res.status(400).json({ error: (e as Error).message });
      }
      res.json({ facts: rt.ds.facts, tables: tablesInfo() });
    }),
  );

  app.get(
    '/api/dataset/download',
    h(async (_req, res) => {
      await rt.sync();
      res.download(rt.files.activeDataset, 'Attendee Dataset (active).xlsx');
    }),
  );

  app.post(
    '/api/dataset/query',
    h(async (req, res) => {
      await rt.sync();
      res.json(runQuery(rt.ds, req.body as DatasetQuery));
    }),
  );

  app.get(
    '/api/dataset/table/:name',
    h(async (req, res) => {
      await rt.sync();
      const rows = rt.ds.tables[req.params.name];
      if (!rows) return res.status(404).json({ error: 'unknown table' });
      const limit = Math.min(Number(req.query.limit ?? 200), 5000);
      const offset = Number(req.query.offset ?? 0);
      const q = String(req.query.q ?? '').toLowerCase();
      const filtered = q ? rows.filter((r) => Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q))) : rows;
      res.json({ total: filtered.length, rows: filtered.slice(offset, offset + limit) });
    }),
  );

  app.post(
    '/api/copilot',
    h(async (req, res) => {
      const { message, history, context } = req.body as { message: string; history?: ChatMessage[]; context?: CopilotContext };
      if (!message?.trim()) return res.status(400).json({ error: 'message required' });
      await rt.sync(true);
      const state = rt.stateFrom(req.body);
      const reply = await llmAnswer({ message, history: history ?? [], state, ds: rt.ds, ctx: context ?? {} });
      res.json(reply);
    }),
  );

  app.post(
    '/api/actions/apply',
    h(async (req, res) => {
      await rt.sync(true);
      const base = rt.stateFrom(req.body);
      const v = validateProposal(req.body?.proposal, base);
      if (typeof v === 'string') return res.status(400).json({ error: v });
      let out;
      try {
        out = applyProposal(base, v, rt.ds.facts, req.body?.actor === 'user' ? 'user' : 'copilot');
      } catch (e) {
        return res.status(400).json({ error: (e as Error).message });
      }
      await rt.saveState(out.state);
      res.json(out);
    }),
  );

  app.get('/api/health', (_req, res) => res.json({ ok: true, llm: llmInfo(), persistence: rt.info, schemaVersion: SCHEMA_VERSION, stateUpdatedAt: rt.state.updatedAt, dataset: rt.ds.facts.loadedAt }));

  app.use('/api', (err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[api]', err.message);
    res.status(500).json({ error: err.message });
  });

  return { app, rt };
}
