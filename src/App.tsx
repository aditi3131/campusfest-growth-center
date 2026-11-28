import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from './store';
import { int, fmtDate, signed } from '../shared/format';
import { InfoTip, Num, SourcesLegend } from './ui';
import Overview from './components/Overview';
import Forecast from './components/Forecast';
import Tripwires from './components/Tripwires';
import ExperimentLab from './components/ExperimentLab';
import Budget from './components/Budget';
import FestDay from './components/FestDay';
import Tasks from './components/Tasks';
import DataTab from './components/DataTab';
import Copilot from './components/Copilot';

const TABS = [
  ['overview', 'Overview', 'Where attendance stands this week'],
  ['forecast', 'Forecast', 'Run-rate forecast, levers and weekly actuals'],
  ['tripwires', 'Tripwires', 'Scale, change or stop each bet'],
  ['lab', 'Experiment Lab', 'What the tests actually prove'],
  ['budget', 'Budget & Reserve', '₹3,00,000 cap, ₹95k paid-social flex reserve'],
  ['fest', 'Fest-Day Room', 'Capacity, gate lanes and readiness'],
  ['tasks', 'Tasks', 'Owners, deadlines and status'],
  ['data', 'Data & Assumptions', 'Dataset inspection and every assumption'],
] as const;
type TabId = (typeof TABS)[number][0];

function readTab(): TabId {
  try {
    const h = window.location.hash.replace('#', '') as TabId;
    if (TABS.some(([id]) => id === h)) return h;
    const s = localStorage.getItem('cf-tab') as TabId | null;
    if (s && TABS.some(([id]) => id === s)) return s;
  } catch {
    /* storage unavailable */
  }
  return 'overview';
}

function readBool(key: string, dflt: boolean) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? dflt : v === '1';
  } catch {
    return dflt;
  }
}

export default function App() {
  const { state, model, update, saveStatus, saveError, reset, persistence, lastSyncedAt } = useApp();
  const [tab, setTab] = useState<TabId>(readTab);
  const [copilotOpen, setCopilotOpen] = useState(() => readBool('cf-copilot', false));
  const [sources, setSources] = useState(() => readBool('cf-sources', false));

  useEffect(() => {
    const onHash = () => setTab(readTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('cf-tab', tab);
      localStorage.setItem('cf-copilot', copilotOpen ? '1' : '0');
      localStorage.setItem('cf-sources', sources ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (window.location.hash !== '#' + tab) history.replaceState(null, '', '#' + tab);
  }, [tab, copilotOpen, sources]);
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);
  useEffect(() => {
    document.body.classList.toggle('show-sources', sources);
  }, [sources]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && copilotOpen && window.innerWidth < 1280) setCopilotOpen(false);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCopilotOpen(true);
        setTimeout(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus(), 50);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [copilotOpen]);

  const cw = state.settings.currentWeek;
  const rr = model.runRate;
  const meta = TABS.find(([id]) => id === tab)!;
  const pillText = saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Sync error' : persistence.label;
  const dotClass = saveStatus === 'saving' ? 'saving' : saveStatus === 'error' ? 'error' : persistence.mode === 'supabase' ? 'good' : 'local';
  const stopCount = model.bets.filter((b) => b.tripwire.light === 'Stop').length;

  // Sliding pill behind the active tab (measured, so it follows label widths and wrapping).
  const navRef = useRef<HTMLElement>(null);
  const [ind, setInd] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const el = nav.querySelector<HTMLElement>('.tab.active');
      if (el) setInd({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [tab]);

  return (
    <div className={`app ${copilotOpen ? 'cp-open' : ''}`}>
      <div className="main">
        <header className="topbar">
          <div className="topbar-row">
            <div className="brand">
              <div className="brand-mark" aria-hidden>
                CF
              </div>
              <div>
                <div className="brand-name">CampusFest Growth Center</div>
                <div className="brand-sub hide-sm hide-cp">Mumbai · ₹3,00,000 · 12 weeks</div>
              </div>
            </div>
            <div className="spacer" />
            <span className="status-pill hide-sm hide-cp" title="Run-rate forecast vs stretch target">
              Forecast <b><Num value={rr.forecast} fmt={int} /></b>
              <span className={rr.gapToStretch >= 0 ? 'pill-good' : 'muted'}>{signed(rr.gapToStretch)} vs stretch</span>
            </span>
            <select aria-label="Current week" value={cw} onChange={(e) => update((d) => void (d.settings.currentWeek = Number(e.target.value)), `Current week set to ${e.target.value}`)}>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  Week {i + 1} · {fmtDate(model.weekDates[i])}
                </option>
              ))}
            </select>
            <span className="status-pill" title={`${saveError ? `Last save failed: ${saveError}\n` : ''}${persistence.detail}${lastSyncedAt ? `\nLast synced ${new Date(lastSyncedAt).toLocaleTimeString('en-IN')}` : ''}`}>
              <span className={`dot ${dotClass}`} /> {pillText}
            </span>
            <button className={`btn sm ${sources ? 'on' : ''} hide-sm hide-cp`} aria-pressed={sources} onClick={() => setSources((s) => !s)} title="Show where every number comes from">
              Sources
            </button>
            <button
              className="btn sm danger"
              onClick={() => {
                if (confirm('Reset everything to the original dataset and strategy baseline? Your edits, tasks and decisions will be replaced.')) void reset();
              }}
            >
              Reset to baseline
            </button>
            <button className={`btn sm ${copilotOpen ? 'on' : 'primary'}`} aria-expanded={copilotOpen} onClick={() => setCopilotOpen((o) => !o)} title="AI Copilot (⌘K)">
              {copilotOpen ? 'Close Copilot' : '+ Copilot'}
            </button>
          </div>
          <div className="nav-row">
            <nav ref={navRef} className={`tabs ${ind ? 'has-ind' : ''}`} role="tablist" aria-label="Sections">
              {ind && <span className="tab-ind" aria-hidden style={{ width: ind.w, transform: `translateX(${ind.x}px)` }} />}
              {TABS.map(([id, label]) => (
                <button key={id} role="tab" aria-selected={tab === id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
                  {label}
                  {id === 'tripwires' && stopCount > 0 && <span className="tab-dot" aria-label={`${stopCount} bet(s) at Stop`} />}
                </button>
              ))}
            </nav>
          </div>
        </header>
        <main className="content">
          <div className="view" key={tab}>
          <div className="page-head">
            <div>
              <h1>{meta[1]}</h1>
              <p>{meta[2]}</p>
            </div>
            {sources && (
              <div className="row small muted">
                Source tags on <InfoTip align="right" label="Source legend">
                  <SourcesLegend />
                </InfoTip>
              </div>
            )}
          </div>
            {tab === 'overview' && <Overview go={(t) => setTab(t as TabId)} />}
            {tab === 'forecast' && <Forecast />}
            {tab === 'tripwires' && <Tripwires />}
            {tab === 'lab' && <ExperimentLab />}
            {tab === 'budget' && <Budget />}
            {tab === 'fest' && <FestDay />}
            {tab === 'tasks' && <Tasks />}
            {tab === 'data' && <DataTab />}
          </div>
        </main>
      </div>
      <Copilot open={copilotOpen} onClose={() => setCopilotOpen(false)} />
    </div>
  );
}
