// Local file persistence: app state in <dataDir>/state.json (atomic writes),
// active dataset in <dataDir>/active/ (pristine copy kept read-only in data/source/).
import fs from 'node:fs';
import path from 'node:path';
import type { AppState } from '../shared/types.js';
import { SCHEMA_VERSION } from '../shared/seed.js';

export class FileStore {
  readonly dataDir: string;
  readonly statePath: string;
  readonly sourceDataset: string;
  readonly activeDataset: string;

  constructor(opts: { dataDir: string; sourceDataset: string }) {
    this.dataDir = opts.dataDir;
    this.statePath = process.env.STATE_PATH ?? path.join(this.dataDir, 'state.json');
    this.sourceDataset = opts.sourceDataset;
    this.activeDataset = path.join(this.dataDir, 'active', 'Attendee Dataset.xlsx');
    fs.mkdirSync(path.dirname(this.activeDataset), { recursive: true });
    if (!fs.existsSync(this.activeDataset)) this.restoreDataset();
  }

  restoreDataset() {
    fs.mkdirSync(path.dirname(this.activeDataset), { recursive: true });
    fs.copyFileSync(this.sourceDataset, this.activeDataset);
  }

  /** Stage an upload next to the active file; commit only after it parses. */
  stageDataset(buf: Buffer) {
    const tmp = this.activeDataset + '.upload';
    fs.writeFileSync(tmp, buf);
    return tmp;
  }

  commitDataset(tmp: string) {
    fs.renameSync(tmp, this.activeDataset);
  }

  writeActiveDataset(buf: Buffer) {
    const tmp = this.stageDataset(buf);
    this.commitDataset(tmp);
  }

  readState(): AppState | null {
    try {
      if (!fs.existsSync(this.statePath)) return null;
      const s = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as AppState;
      if (s.schemaVersion === SCHEMA_VERSION) return s;
      console.warn(`[store] state schema ${s.schemaVersion} ≠ ${SCHEMA_VERSION}; reseeding (old file kept as state.bak.json)`);
      fs.copyFileSync(this.statePath, this.statePath.replace(/\.json$/, '.bak.json'));
    } catch (e) {
      console.warn('[store] could not read state, reseeding:', (e as Error).message);
    }
    return null;
  }

  writeState(state: AppState) {
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const tmp = this.statePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
    fs.renameSync(tmp, this.statePath);
  }
}

/** Light structural validation so a bad PUT can't corrupt saved state. */
export function validateState(s: unknown): string | null {
  if (!s || typeof s !== 'object') return 'state must be an object';
  const o = s as Record<string, unknown>;
  for (const k of ['settings', 'channels', 'bets', 'levers', 'weekly', 'experiments', 'tasks', 'budgetMoves', 'fest'])
    if (!(k in o)) return `missing ${k}`;
  if (!Array.isArray(o.channels) || !Array.isArray(o.bets) || !Array.isArray(o.tasks)) return 'channels/bets/tasks must be arrays';
  for (const c of o.channels as { budget: unknown }[]) if (typeof c.budget !== 'number' || !Number.isFinite(c.budget) || c.budget < 0) return 'channel budgets must be non-negative numbers';
  const cw = (o.settings as { currentWeek?: unknown }).currentWeek;
  if (typeof cw !== 'number' || cw < 1 || cw > 12) return 'currentWeek must be 1–12';
  if ((o as { schemaVersion?: unknown }).schemaVersion !== SCHEMA_VERSION) return `schemaVersion must be ${SCHEMA_VERSION}`;
  return null;
}
