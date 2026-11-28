// Applies a confirmed copilot proposal to the app state. Pure: returns a new state.
import type { AppState, BudgetMove, ChannelKey, DatasetFacts, Proposal, Task } from './types.js';
import { computeModel } from './model.js';
import { inr } from './format.js';

export const PRIMARY_CHANNEL: Record<string, ChannelKey | undefined> = {
  league: 'college_partners',
  ambassador: 'ambassadors',
  squad: 'referrals',
  hub: 'organic',
};

const uid = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function nextTaskId(state: AppState): string {
  const n = state.tasks.reduce((m, t) => Math.max(m, Number(t.id.replace(/\D/g, '')) || 0), 100);
  return `T-${n + 1}`;
}

export function moveBudget(state: AppState, from: ChannelKey, to: ChannelKey, amount: number, reason: string, kind: BudgetMove['kind'], betId?: string): number {
  const f = state.channels.find((c) => c.key === from);
  const t = state.channels.find((c) => c.key === to);
  if (!f || !t || from === to) throw new Error('Unknown channel for budget move');
  const amt = Math.max(0, Math.min(Math.round(amount), f.budget));
  if (amt <= 0) throw new Error(`Nothing to move: ${from} has ${inr(f.budget)}`);
  f.budget -= amt;
  t.budget += amt;
  state.budgetMoves.push({ id: uid('M'), at: new Date().toISOString(), from, to, amount: amt, reason, betId, kind });
  return amt;
}

export function applyProposal(input: AppState, p: Proposal, facts: DatasetFacts, actor: 'copilot' | 'user' = 'copilot'): { state: AppState; message: string } {
  const state: AppState = JSON.parse(JSON.stringify(input));
  const now = new Date().toISOString();
  let message = '';
  switch (p.kind) {
    case 'create_task': {
      const task: Task = { ...p.task, id: nextTaskId(state), createdBy: actor === 'copilot' ? 'copilot' : 'user', createdAt: now, updatedAt: now };
      state.tasks.push(task);
      message = `Created ${task.id} “${task.title}” for ${task.owner}, due ${task.due}.`;
      break;
    }
    case 'update_task': {
      const t = state.tasks.find((x) => x.id === p.taskId);
      if (!t) throw new Error(`Task ${p.taskId} not found`);
      Object.assign(t, p.patch, { updatedAt: now });
      message = `Updated ${t.id}: ${Object.entries(p.patch).map(([k, v]) => `${k} → ${v}`).join(', ')}.`;
      break;
    }
    case 'set_decision': {
      const bet = state.bets.find((b) => b.id === p.betId);
      if (!bet) throw new Error(`Bet ${p.betId} not found`);
      const prev = bet.decision;
      bet.decision = p.decision;
      bet.decisionNote = p.note;
      bet.decidedAt = now;
      const ch = PRIMARY_CHANNEL[bet.id];
      const m = computeModel(state, facts);
      if (p.decision === 'Scale' && ch && (p.moveAmount ?? 0) > 0) {
        const amt = moveBudget(state, 'paid_social', ch, Math.min(p.moveAmount!, m.budget.reserveAvailable), `Scale ${bet.name}`, 'scale_pull', bet.id);
        message = `${bet.name} → Scale; pulled ${inr(amt)} from the paid-social reserve.`;
      } else if (p.decision === 'Stop' && bet.channelKeys.length) {
        let returned = 0;
        for (const key of bet.channelKeys) {
          const plan = state.channels.find((c) => c.key === key)!;
          const last = facts.channels.find((c) => c.key === key)?.spend ?? 0;
          const extra = Math.max(0, plan.budget - last);
          if (extra > 0) returned += moveBudget(state, key, 'paid_social', extra, `Stop ${bet.name}: return extra`, 'stop_return', bet.id);
        }
        message = `${bet.name} → Stop; returned ${inr(returned)} extra to the reserve.`;
      } else if (p.decision === 'Stop' && bet.id === 'showup') {
        state.levers.depositEnabled = false;
        message = `${bet.name} → Stop deposit (WhatsApp + waitlist release continue).`;
      } else message = `${bet.name}: decision ${prev} → ${p.decision}.`;
      break;
    }
    case 'move_budget': {
      const amt = moveBudget(state, p.from, p.to, p.amount, p.reason, 'manual');
      message = `Moved ${inr(amt)} from ${p.from} to ${p.to}.`;
      break;
    }
    case 'log_kpi': {
      const bet = state.bets.find((b) => b.id === p.betId);
      if (!bet) throw new Error(`Bet ${p.betId} not found`);
      bet.kpi.actuals[p.week - 1] = p.value;
      bet.kpi.provenance = 'U';
      message = `Logged ${p.value} ${bet.kpi.unit} for ${bet.name}, week ${p.week}.`;
      break;
    }
    case 'set_lever': {
      state.levers[p.lever] = p.value;
      message = `${p.lever} → ${p.value ? 'on' : 'off'}.`;
      break;
    }
    case 'set_fest': {
      Object.assign(state.fest, p.patch);
      message = `Fest-day settings updated: ${Object.entries(p.patch).map(([k, v]) => `${k} → ${v}`).join(', ')}.`;
      break;
    }
  }
  state.updatedAt = now;
  state.activity.unshift({ id: uid('A'), at: now, actor, text: message });
  state.activity = state.activity.slice(0, 200);
  return { state, message };
}
