// 4. Manage execution: kanban task board with filters, inline edits, drag-and-drop status.
import { useMemo, useState } from 'react';
import { useApp } from '../store';
import { Card, Details, Segmented } from '../ui';
import { addDays } from '../../shared/format';
import { OWNERS } from '../../shared/seed';
import { nextTaskId } from '../../shared/actions';
import type { Task, TaskStatus } from '../../shared/types';

const COLS: TaskStatus[] = ['To do', 'In progress', 'Blocked', 'Done'];

export default function Tasks() {
  const { state, model, update } = useApp();
  const [owner, setOwner] = useState('');
  const [betF, setBetF] = useState('');
  const [q, setQ] = useState('');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const today = model.weekDates[state.settings.currentWeek - 1];
  const [draft, setDraft] = useState({ title: '', owner: OWNERS[0], betId: '', priority: 'Medium' as Task['priority'], due: addDays(today, 7) });

  const list = useMemo(
    () =>
      state.tasks.filter(
        (t) =>
          (!owner || t.owner === owner) &&
          (!betF || (betF === 'none' ? !t.betId : t.betId === betF)) &&
          (!q || (t.title + ' ' + (t.notes ?? '')).toLowerCase().includes(q.toLowerCase())) &&
          (!onlyOverdue || (t.status !== 'Done' && t.due < today)),
      ),
    [state.tasks, owner, betF, q, onlyOverdue, today],
  );

  const patch = (id: string, p: Partial<Task>, note: string) =>
    update((d) => {
      const t = d.tasks.find((x) => x.id === id)!;
      Object.assign(t, p, { updatedAt: new Date().toISOString() });
    }, note);

  const add = () => {
    if (!draft.title.trim()) return;
    update((d) => {
      const now = new Date().toISOString();
      d.tasks.push({ id: nextTaskId(d), title: draft.title.trim(), owner: draft.owner, betId: draft.betId || null, status: 'To do', priority: draft.priority, due: draft.due, createdBy: 'user', createdAt: now, updatedAt: now });
    }, `Task created: ${draft.title}`);
    setDraft({ ...draft, title: '' });
  };

  const load = OWNERS.map((o) => ({ o, open: state.tasks.filter((t) => t.owner === o && t.status !== 'Done').length, overdue: state.tasks.filter((t) => t.owner === o && t.status !== 'Done' && t.due < today).length }));

  const activity = state.activity.slice(0, 60);
  const fmtWhen = (at: string) => new Date(at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' });
  const betName = (id: string | null) => state.bets.find((b) => b.id === id)?.name;

  return (
    <>
      <Card title="New task" caption={`Today is the Monday of week ${state.settings.currentWeek} (${today}). Overdue = open and due before today.`}>
        <div className="task-form">
          <label className="field">
            Task
            <input className="input" placeholder="What needs doing?" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && add()} />
          </label>
          <label className="field">
            Owner
            <select value={draft.owner} onChange={(e) => setDraft({ ...draft, owner: e.target.value })}>
              {OWNERS.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Bet
            <select value={draft.betId} onChange={(e) => setDraft({ ...draft, betId: e.target.value })}>
              <option value="">No bet</option>
              {state.bets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Priority
            <select value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value as Task['priority'] })}>
              <option>High</option>
              <option>Medium</option>
              <option>Low</option>
            </select>
          </label>
          <label className="field">
            Due
            <input type="date" className="input" value={draft.due} onChange={(e) => setDraft({ ...draft, due: e.target.value })} />
          </label>
          <button className="btn primary" style={{ minHeight: 34 }} onClick={add} disabled={!draft.title.trim()}>
            Add task
          </button>
        </div>
      </Card>

      <div className="toolbar">
        <input className="input" aria-label="Search tasks" placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 220 }} />
        <select aria-label="Owner filter" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">All owners</option>
          {OWNERS.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
        <select aria-label="Bet filter" value={betF} onChange={(e) => setBetF(e.target.value)}>
          <option value="">All bets</option>
          <option value="none">No bet</option>
          {state.bets.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <Segmented
          label="Overdue filter"
          value={onlyOverdue ? 'overdue' : 'all'}
          onChange={(v) => setOnlyOverdue(v === 'overdue')}
          options={[
            ['all', 'All'],
            ['overdue', 'Overdue'],
          ]}
        />
        <span className="spacer" />
        <div className="row" aria-label="Open tasks per owner">
          {load.map((l) => (
            <span key={l.o} className={`chip ${l.overdue ? 'bad' : ''}`} title={`${l.o}: ${l.open} open${l.overdue ? `, ${l.overdue} overdue` : ''}`}>
              {l.o.split(' ')[0]} {l.open}
              {l.overdue ? ` · ${l.overdue} late` : ''}
            </span>
          ))}
        </div>
      </div>

      <div className="kanban">
        {COLS.map((col) => {
          const items = list.filter((t) => t.status === col).sort((a, b) => a.due.localeCompare(b.due));
          return (
            <div
              key={col}
              className={`col ${overCol === col ? 'drop' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOverCol(col);
              }}
              onDragLeave={() => setOverCol(null)}
              onDrop={() => {
                if (dragId) {
                  const t = state.tasks.find((x) => x.id === dragId);
                  if (t && t.status !== col) patch(dragId, { status: col }, `${dragId} → ${col}`);
                }
                setDragId(null);
                setOverCol(null);
              }}
            >
              <div className="col-h">
                <span>{col}</span>
                <span className="count">{items.length}</span>
              </div>
              {items.map((t) => {
                const overdue = t.status !== 'Done' && t.due < today;
                return (
                  <div key={t.id} className={`task ${overdue ? 'overdue' : ''}`} draggable onDragStart={() => setDragId(t.id)}>
                    <div className="t-top">
                      <span className="task-id">{t.id}</span>
                      <span className={`prio prio-${t.priority}`}>{t.priority}</span>
                    </div>
                    <div className="t-title">{t.title}</div>
                    {t.notes && <div className="t-notes" title={t.notes}>{t.notes}</div>}
                    <div className="task-fields">
                      <label>
                        Owner
                        <select value={t.owner} onChange={(e) => patch(t.id, { owner: e.target.value }, `${t.id} reassigned to ${e.target.value}`)}>
                          {OWNERS.includes(t.owner) ? null : <option>{t.owner}</option>}
                          {OWNERS.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Due
                        <input type="date" className="input" value={t.due} onChange={(e) => patch(t.id, { due: e.target.value }, `${t.id} due → ${e.target.value}`)} />
                      </label>
                      <label>
                        Status
                        <select value={t.status} onChange={(e) => patch(t.id, { status: e.target.value as TaskStatus }, `${t.id} → ${e.target.value}`)}>
                          {COLS.map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Priority
                        <select value={t.priority} onChange={(e) => patch(t.id, { priority: e.target.value as Task['priority'] }, `${t.id} priority → ${e.target.value}`)}>
                          <option>High</option>
                          <option>Medium</option>
                          <option>Low</option>
                        </select>
                      </label>
                    </div>
                    <div className="task-foot">
                      {t.betId && <span className="chip">{betName(t.betId)}</span>}
                      {t.createdBy === 'copilot' && <span className="chip accent">✦ Copilot</span>}
                      {overdue && <span className="chip bad">Overdue</span>}
                      <span className="spacer" />
                      <button
                        className="btn sm danger"
                        aria-label={`Delete ${t.id}`}
                        onClick={() => {
                          if (confirm(`Delete ${t.id} “${t.title}”?`)) update((d) => void (d.tasks = d.tasks.filter((x) => x.id !== t.id)), `Deleted ${t.id}`);
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
              {!items.length && <div className="empty">Drop tasks here</div>}
            </div>
          );
        })}
      </div>

      <Card title="Activity" caption="Every edit, decision and copilot action">
        <div className="alert-list">
          {activity.slice(0, 6).map((a) => (
            <div key={a.id} className="kv">
              <span className="k">
                <span className={`chip ${a.actor === 'copilot' ? 'accent' : ''}`} style={{ marginRight: 8 }}>
                  {a.actor}
                </span>
                {a.text}
              </span>
              <span className="v tiny">{fmtWhen(a.at)}</span>
            </div>
          ))}
          {!activity.length && <div className="empty">No activity yet.</div>}
        </div>
        {activity.length > 6 && (
          <Details label={`Show ${activity.length - 6} earlier`}>
            {activity.slice(6).map((a) => (
              <div key={a.id} className="kv">
                <span className="k">
                  <span className="chip" style={{ marginRight: 8 }}>
                    {a.actor}
                  </span>
                  {a.text}
                </span>
                <span className="v tiny">{fmtWhen(a.at)}</span>
              </div>
            ))}
          </Details>
        )}
      </Card>
    </>
  );
}
