// Supabase (Postgres + Storage) persistence. One row per workspace holds the whole app state as
// jsonb plus the version of the active dataset; uploaded datasets live in a Storage bucket.
// Env (any of the aliases works): VITE_SUPABASE_URL | NEXT_PUBLIC_SUPABASE_URL | SUPABASE_URL,
// VITE_SUPABASE_ANON_KEY | NEXT_PUBLIC_SUPABASE_ANON_KEY | SUPABASE_ANON_KEY,
// optional SUPABASE_SERVICE_ROLE_KEY (server-only, bypasses RLS), SUPABASE_TABLE, SUPABASE_BUCKET, CAMPUSFEST_WORKSPACE.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppState } from '../shared/types.js';

export interface RemoteRow {
  state: AppState | null;
  datasetVersion: string | null;
  updatedAt: string | null;
}

const env = (...keys: string[]) => keys.map((k) => process.env[k]?.trim()).find((v) => !!v) ?? '';

export function supabaseConfig() {
  const url = env('VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = env('VITE_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY');
  return {
    url,
    key: serviceKey || anonKey,
    keyKind: serviceKey ? 'service role' : 'anon',
    table: env('SUPABASE_TABLE') || 'campusfest_state',
    bucket: env('SUPABASE_BUCKET') || 'campusfest-datasets',
    workspace: env('CAMPUSFEST_WORKSPACE') || 'default',
    configured: !!url && !!(serviceKey || anonKey),
  };
}

export class SupabaseStore {
  private db: SupabaseClient;
  readonly cfg = supabaseConfig();

  constructor() {
    this.db = createClient(this.cfg.url, this.cfg.key, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  get host() {
    try {
      return new URL(this.cfg.url).host;
    } catch {
      return this.cfg.url;
    }
  }

  /** Throws with a readable message if the table is missing or the key can't read it. */
  async probe() {
    const { error } = await this.db.from(this.cfg.table).select('id').limit(1);
    if (error) throw new Error(`${error.message}${error.code ? ` (${error.code})` : ''}`);
  }

  async read(): Promise<RemoteRow | null> {
    const { data, error } = await this.db.from(this.cfg.table).select('state, dataset_version, updated_at').eq('id', this.cfg.workspace).maybeSingle();
    if (error) throw new Error(`Supabase read failed: ${error.message}`);
    if (!data) return null;
    return { state: (data.state ?? null) as AppState | null, datasetVersion: (data.dataset_version ?? null) as string | null, updatedAt: (data.updated_at ?? null) as string | null };
  }

  async write(state: AppState, datasetVersion: string | null) {
    const { error } = await this.db.from(this.cfg.table).upsert({ id: this.cfg.workspace, state, schema_version: state.schemaVersion, dataset_version: datasetVersion, updated_at: new Date().toISOString() });
    if (error) throw new Error(`Supabase write failed: ${error.message}`);
  }

  private objectPath(version: string) {
    return `${this.cfg.workspace}/${version}.xlsx`;
  }

  async putDataset(buf: Buffer): Promise<string> {
    const version = String(Date.now());
    const { error } = await this.db.storage.from(this.cfg.bucket).upload(this.objectPath(version), buf, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', upsert: true });
    if (error) throw new Error(`Supabase Storage upload failed (${error.message}). Create the "${this.cfg.bucket}" bucket and its policies from the SQL in README → Supabase.`);
    return version;
  }

  async getDataset(version: string): Promise<Buffer> {
    const { data, error } = await this.db.storage.from(this.cfg.bucket).download(this.objectPath(version));
    if (error || !data) throw new Error(`Supabase Storage download failed: ${error?.message ?? 'no data'}`);
    return Buffer.from(await data.arrayBuffer());
  }

  /** Best effort: remove uploaded datasets for this workspace (used by Reset to baseline). */
  async clearDatasets() {
    const { data } = await this.db.storage.from(this.cfg.bucket).list(this.cfg.workspace, { limit: 100 });
    const paths = (data ?? []).map((f) => `${this.cfg.workspace}/${f.name}`);
    if (paths.length) await this.db.storage.from(this.cfg.bucket).remove(paths);
  }
}
