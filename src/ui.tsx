// Small shared UI primitives.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Light, Provenance } from '../shared/types';

// ------------------------------------------------------------------ motion helpers

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

/** True when the OS asks for reduced motion; updates live if the setting changes. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(REDUCED_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(REDUCED_QUERY);
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/** Tweens a number toward `target` with requestAnimationFrame (instant when reduced motion is on). */
export function useTween(target: number, ms = 520): number {
  const reduced = useReducedMotion();
  const [v, setV] = useState(target);
  const from = useRef(target);
  const cur = useRef(target);
  useEffect(() => {
    if (reduced || !Number.isFinite(target) || !Number.isFinite(cur.current) || cur.current === target) {
      cur.current = target;
      setV(target);
      return;
    }
    from.current = cur.current;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const x = from.current + (target - from.current) * easeOutCubic(t);
      cur.current = x;
      setV(x);
      if (t < 1) raf = requestAnimationFrame(tick);
      else cur.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, reduced]);
  return v;
}

/** A number that glides to its new value when the model recalculates. */
export function Num({ value, fmt }: { value: number; fmt: (n: number) => string }) {
  const v = useTween(value);
  return (
    <span className="num-tween" aria-label={fmt(value)}>
      <span aria-hidden>{fmt(v)}</span>
    </span>
  );
}

const PROV_LABEL: Record<Provenance, string> = {
  D: 'Dataset — computed from Attendee Dataset.xlsx (deduplicated)',
  W: 'Web benchmark cited in the strategy deck',
  A: 'Modeled assumption (deck / README)',
  S: 'Simulated demo actual — editable',
  U: 'Entered or edited by a user',
};

/** Provenance tag. Hidden by default (CSS) and revealed on hover of a stat or with the "Sources" toggle. */
export function Prov({ k, always }: { k: Provenance; always?: boolean }) {
  return (
    <span className={`prov prov-${k} ${always ? 'always' : ''}`} title={PROV_LABEL[k]} aria-label={`Source: ${PROV_LABEL[k]}`}>
      {k}
    </span>
  );
}

export function LightBadge({ light, provisional }: { light: Light; provisional?: boolean }) {
  const icon = light === 'Scale' ? '▲' : light === 'Change' ? '◆' : light === 'Stop' ? '■' : '○';
  return (
    <span className={`light light-${light}`} title={provisional ? 'Provisional: projected to the tripwire week' : 'Read at the tripwire week'}>
      <span aria-hidden>{icon}</span> {light}
      {provisional && light !== 'Pending' ? <em>*</em> : null}
    </span>
  );
}

/** ⓘ button that opens a small popover on hover or click. Holds the explanations cards used to print inline. */
export function InfoTip({ children, align = 'left', label = 'More info' }: { children: ReactNode; align?: 'left' | 'right'; label?: string }) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const shown = open || hover;
  return (
    <span ref={ref} className={`info ${shown ? 'open' : ''}`} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button type="button" className="info-btn" aria-label={label} aria-expanded={shown} onClick={() => setOpen((o) => !o)}>
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="8" cy="4.9" r="0.95" fill="currentColor" />
          <path d="M8 7.2v4.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      {shown && (
        <span className={`info-pop ${align}`} role="tooltip">
          {children}
        </span>
      )}
    </span>
  );
}

/** Collapsed-by-default accordion for formulas, methodology and notes. Height animates via grid rows. */
export function Details({ label = 'Details', children, open: initial = false, className = '' }: { label?: ReactNode; children: ReactNode; open?: boolean; className?: string }) {
  const [open, setOpen] = useState(initial);
  const id = useId();
  return (
    <div className={`disclosure ${open ? 'open' : ''} ${className}`}>
      <button type="button" className="disclosure-sum" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span className="chev" aria-hidden />
        {label}
      </button>
      <div className="disclosure-wrap" id={id} role="region" aria-hidden={!open} ref={(el) => el?.toggleAttribute('inert', !open)}>
        <div className="disclosure-inner">
          <div className="disclosure-body">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** Formula accordion: monospace calculation lines. */
export function Formula({ lines, label = 'Formula', children }: { lines?: string[] | string; label?: string; children?: ReactNode }) {
  return (
    <Details label={label}>
      {lines !== undefined && <div className="calc">{Array.isArray(lines) ? lines.join('\n') : lines}</div>}
      {children}
    </Details>
  );
}

/** Apple-style segmented control. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (T | readonly [T, ReactNode])[]; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const [v, l] = Array.isArray(o) ? (o as readonly [T, ReactNode]) : [o as T, o as ReactNode];
        return (
          <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? `sel sel-${v}` : ''} onClick={() => onChange(v)}>
            {l}
          </button>
        );
      })}
    </div>
  );
}

export const PROV_NAMES: Record<Provenance, string> = { D: 'Dataset', W: 'Web benchmark', A: 'Assumption', S: 'Simulated', U: 'User-edited' };

export function SourcesLegend() {
  return (
    <div className="legend-pop">
      {(['D', 'W', 'A', 'S', 'U'] as Provenance[]).map((k) => (
        <div key={k}>
          <span className={`prov always prov-${k}`}>{k}</span>
          <span>
            <b>{PROV_NAMES[k]}</b> <span className="muted">· {PROV_LABEL[k].split(' — ')[1] ?? PROV_LABEL[k]}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function Card({ title, sub, caption, right, children, className = '' }: { title?: ReactNode; sub?: ReactNode; caption?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <header className="card-h">
          <div style={{ minWidth: 0 }}>
            <div className="card-t">
              {title && <h3>{title}</h3>}
              {sub && <InfoTip>{sub}</InfoTip>}
            </div>
            {caption && <div className="caption">{caption}</div>}
          </div>
          {right && <div className="row">{right}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

const TONE_LABEL = { good: 'On track', warn: 'Watch', bad: 'Behind' } as const;

export function Stat({ label, value, sub, prov, tone, toneLabel, info }: { label: string; value: ReactNode; sub?: ReactNode; prov?: Provenance; tone?: 'good' | 'warn' | 'bad'; toneLabel?: string; info?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-l">
        <span>{label}</span>
        {info && <InfoTip>{info}</InfoTip>}
        {tone && <span className={`tone tone-${tone}`}>{toneLabel ?? TONE_LABEL[tone]}</span>}
      </div>
      <div className="stat-v">{value}</div>
      {sub && <div className="stat-s">{sub}</div>}
      {prov && <Prov k={prov} />}
    </div>
  );
}

/** Number input that commits on blur / Enter so typing doesn't thrash the model. */
export function NumInput({ value, onCommit, step = 1, min, max, width = 80, placeholder, suffix, disabled }: { value: number | null | undefined; onCommit: (v: number | null) => void; step?: number; min?: number; max?: number; width?: number; placeholder?: string; suffix?: string; disabled?: boolean }) {
  const [v, setV] = useState(value === null || value === undefined ? '' : String(value));
  useEffect(() => setV(value === null || value === undefined ? '' : String(value)), [value]);
  const commit = () => {
    if (v.trim() === '') return onCommit(null);
    let n = Number(v.replace(/,/g, ''));
    if (!Number.isFinite(n)) return setV(value == null ? '' : String(value));
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    if (n !== value) onCommit(n);
    else setV(String(n));
  };
  return (
    <span className="num-wrap">
      <input
        className="num"
        style={{ width }}
        inputMode="decimal"
        value={v}
        step={step}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setV(value == null ? '' : String(value));
        }}
      />
      {suffix && <span className="suffix">{suffix}</span>}
    </span>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" aria-hidden />
      <span>{label}</span>
    </label>
  );
}

export function Bar({ value, max, tone = 'series1', marker, label }: { value: number; max: number; tone?: string; marker?: number; label?: string }) {
  const w = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  const m = marker !== undefined && max > 0 ? Math.max(0, Math.min(100, (marker / max) * 100)) : null;
  return (
    <div className="bar" title={label} role="img" aria-label={label}>
      <div className={`bar-fill bg-${tone}`} style={{ transform: `scaleX(${w / 100})` }} />
      {m !== null && <div className="bar-marker" style={{ left: `${m}%` }} />}
    </div>
  );
}

/** Minimal markdown renderer for copilot replies: tables, lists, bold, italics, code. */
export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  const inline = (s: string): ReactNode[] => {
    const parts: ReactNode[] = [];
    const re = /(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_|\*[^*]+\*)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      if (m.index > last) parts.push(s.slice(last, m.index));
      const t = m[0];
      if (t.startsWith('**')) parts.push(<strong key={key++}>{t.slice(2, -2)}</strong>);
      else if (t.startsWith('`')) parts.push(<code key={key++}>{t.slice(1, -1)}</code>);
      else parts.push(<em key={key++}>{t.slice(1, -1)}</em>);
      last = m.index + t.length;
    }
    if (last < s.length) parts.push(s.slice(last));
    return parts;
  };
  while (i < lines.length) {
    const l = lines[i];
    if (l.trim().startsWith('|') && lines[i + 1]?.trim().match(/^\|[\s:|-]+\|$/)) {
      const head = l.split('|').slice(1, -1).map((c) => c.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(lines[i++].split('|').slice(1, -1).map((c) => c.trim()));
      out.push(
        <div className="md-table-wrap" key={key++}>
          <table className="md-table">
            <thead>
              <tr>{head.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*] /.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*] /.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*] /, ''));
      out.push(<ul key={key++}>{items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>);
      continue;
    }
    if (/^\s*\d+\. /.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\. /.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\. /, ''));
      out.push(<ol key={key++}>{items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ol>);
      continue;
    }
    if (/^#{1,4} /.test(l)) {
      out.push(<p key={key++} className="md-h">{inline(l.replace(/^#+ /, ''))}</p>);
      i++;
      continue;
    }
    if (l.trim() === '') {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== '' && !lines[i].trim().startsWith('|') && !/^\s*([-*]|\d+\.) /.test(lines[i])) para.push(lines[i++]);
    out.push(<p key={key++}>{inline(para.join(' '))}</p>);
  }
  return <div className="md">{out}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
