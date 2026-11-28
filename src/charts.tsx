// Shared chart kit: an interactive legend that doubles as the hover readout (no floating tooltip over
// the data), series toggling and hover-highlighting, motion that respects reduced-motion, and
// common axis styling. Every chart in the app is a Recharts chart inside a ResponsiveContainer
// (ResizeObserver-driven), with explicit margins so axes and last tick labels never clip.
import { useCallback, useState, type CSSProperties, type ReactNode } from 'react';
import { useReducedMotion } from './ui';

export type SeriesKind = 'line' | 'dash' | 'dot' | 'bar' | 'band' | 'ref';

export interface SeriesDef {
  key: string;
  label: string;
  color: string;
  kind: SeriesKind;
  /** Reference items (thresholds) are shown but can't be toggled. */
  toggle?: boolean;
}

/** Hidden/hovered series state for one chart. */
export function useSeries() {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [hover, setHover] = useState<string | null>(null);
  const toggle = useCallback(
    (k: string) =>
      setHidden((h) => {
        const n = new Set(h);
        if (n.has(k)) n.delete(k);
        else n.add(k);
        return n;
      }),
    [],
  );
  return {
    hidden,
    hover,
    setHover,
    toggle,
    isHidden: (k: string) => hidden.has(k),
    /** Dim everything except the hovered series. */
    fade: (k: string) => (hover && hover !== k ? 0.15 : 1),
  };
}
export type SeriesCtl = ReturnType<typeof useSeries>;

/** Tracks the category under the pointer (Recharts activeLabel). */
export function useHover<T extends string | number>() {
  const [active, setActive] = useState<T | null>(null);
  return {
    active,
    handlers: {
      onMouseMove: (s: { activeLabel?: T | string | number } | null) => setActive(s && s.activeLabel !== undefined ? (s.activeLabel as T) : null),
      onMouseLeave: () => setActive(null),
    },
  };
}

/** Animation props for Recharts series: smooth updates, off when reduced motion is requested. */
export function useChartAnim() {
  const reduced = useReducedMotion();
  return { isAnimationActive: !reduced, animationDuration: 550, animationEasing: 'ease-out' as const };
}

export const axis = { tickLine: false, axisLine: false, tickMargin: 8 } as const;

/** Thin vertical crosshair (Tooltip `cursor`) and an invisible tooltip so Recharts still tracks hover. */
export const crosshair = { stroke: 'rgba(0,0,0,0.22)', strokeWidth: 1, strokeDasharray: '3 3' };
export const barCursor = { fill: 'rgba(0,0,0,0.04)' };
export const NoTooltip = () => null;

export function ChartLegend({ defs, ctl, values, title }: { defs: SeriesDef[]; ctl: SeriesCtl; values?: Record<string, ReactNode>; title?: ReactNode }) {
  return (
    <div className="chart-legend" role="group" aria-label="Chart series">
      {title !== undefined && <span className="cl-title">{title}</span>}
      {defs.map((d) => {
        const sw = <i className={`sw sw-${d.kind}`} style={{ '--c': d.color } as CSSProperties} aria-hidden />;
        const val = values?.[d.key];
        const body = (
          <>
            {sw}
            <span className="cl-label">{d.label}</span>
            {val !== undefined && val !== null && val !== '' && <b className="cl-val">{val}</b>}
          </>
        );
        if (d.toggle === false || d.kind === 'ref' || d.kind === 'band')
          return (
            <span key={d.key} className="cl-item static">
              {body}
            </span>
          );
        const off = ctl.isHidden(d.key);
        return (
          <button
            key={d.key}
            type="button"
            className={`cl-item ${off ? 'off' : ''}`}
            aria-pressed={!off}
            title={off ? `Show ${d.label}` : `Hide ${d.label}`}
            onClick={() => ctl.toggle(d.key)}
            onMouseEnter={() => !off && ctl.setHover(d.key)}
            onMouseLeave={() => ctl.setHover(null)}
            onFocus={() => !off && ctl.setHover(d.key)}
            onBlur={() => ctl.setHover(null)}
          >
            {body}
          </button>
        );
      })}
    </div>
  );
}

/** Evenly spaced round ticks from 0 to just above `max` (1-2-2.5-5 steps). */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const ticks: number[] = [];
  for (let v = 0; v < max + step * 0.001; v += step) ticks.push(+v.toFixed(6));
  if (ticks[ticks.length - 1] < max) ticks.push(+(ticks[ticks.length - 1] + step).toFixed(6));
  return ticks;
}
