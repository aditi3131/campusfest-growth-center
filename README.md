# CampusFest Growth Center — Challenge A (Attendee Growth)

The command center for a 12-week campaign to a mid-April weekend festival in Mumbai on a **₹3,00,000** budget. It has three parts:

1. **An analytics dashboard**: measure and diagnose performance.
2. **A campaign and task manager**: support decisions and manage execution.
3. **An embedded AI Growth Analyst & Copilot**: answers from live app data, shows its math, proposes changes that apply only after you confirm, and says when the data can't answer.

Everything is recomputed from one model on every edit. That model is `shared/model.ts`. The dashboard and the copilot both call it, so they never disagree.

---

## 1. Run it

Requirements: Node 18+ (tested on Node 22).

```bash
cd campusfest-growth-center
npm install
npm run dev          # → http://localhost:5173  (API + UI on one port)
```

Other commands:

| Command | What it does |
|---|---|
| `npm test` | Self-test. Reconciles the dataset with the deck figures, checks the model and mutations, then runs about 35 copilot questions. |
| `npm run build` | Typecheck (`tsc --noEmit`) plus a production bundle (`dist/`; vendor code split into `react` and `charts` chunks, no size warnings). |
| `npm run lint` | ESLint (TypeScript + React hooks rules, `eslint.config.js`). |
| `npm run check` | Typecheck, lint, self-test and build in one go. |
| `npm run build:vercel` | `build` plus the Vercel Build Output (`.vercel/output/`): static site + one bundled API function with the dataset inside. |
| `npm start` | Serve the production build (run `npm run build` first). |

**Optional: Gemini copilot.** Copy `.env.example` to `.env` and set `GEMINI_API_KEY` (from [Google AI Studio](https://aistudio.google.com/apikey)). The default model is `gemini-flash-lite-latest` (fast on the free tier; `gemini-flash-latest` is stronger but took over 40 s per call when tested); change it with `GEMINI_MODEL`. Claude (`ANTHROPIC_API_KEY`) and OpenAI (`OPENAI_API_KEY`) also work and are used only when no Gemini key is set. With no key, the copilot runs as the deterministic **offline analyst**, which is fully functional. `COPILOT_PROVIDER=offline` forces offline mode.

**Optional: Supabase persistence.** Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (or the `NEXT_PUBLIC_` names) and run `supabase/schema.sql` once. See [section 8](#8-deploy-vercel--supabase--gemini-all-free-tiers).

**Persistence modes.** The pill in the top bar shows which one is active. Hover it for details.

| Pill | When | Where edits go |
|---|---|---|
| **Supabase Synced** | Supabase env vars set and the table reachable | Postgres row `campusfest_state` (jsonb) + uploaded datasets in Storage. Shared across sessions and devices; other tabs pull changes on focus and every 30 s |
| **Local Mode** | No Supabase env vars, or Supabase unreachable (the reason is in the tooltip) | `data/state.json`, atomic writes, debounced 350 ms. Survives reloads and restarts |
| **Local Mode** (serverless) | Deployed on Vercel without Supabase | The browser's localStorage backup plus the function instance. The browser sends its state with copilot and action requests, so nothing is lost between instances on that device |

Every edit is also mirrored to the browser's localStorage. The app never crashes for lack of Supabase; it just runs in Local Mode.

**Reset.** The **Reset to baseline** button rebuilds the state from the strategy baseline and restores the original dataset, in every mode. In Supabase mode it overwrites the shared row and clears uploaded datasets. It also clears this browser's backup.

### Project layout

```
data/source/Attendee Dataset.xlsx   pristine copy (never modified)
data/active/…                       working copy (replaced by "Upload mutated .xlsx")
server/dataset.ts                   xlsx → deduplicated tables + dataset facts + generic query engine
server/app.ts                       REST API + runtime (persistence selection, dataset versions); shared by both entries
server/index.ts                     long-running server: API + Vite middleware (dev) / static dist (prod)
server/vercel.ts                    Vercel function entry (same Express app), bundled by scripts/build-vercel.mjs
scripts/build-vercel.mjs, vercel.json  Build Output API v3: .vercel/output/{static, functions/api.func, config.json}
server/supabase.ts                  Supabase Postgres + Storage persistence
server/store.ts                     local file persistence, dataset staging/restore, state validation
supabase/schema.sql                 table, RLS policies and Storage bucket
server/copilot/offline.ts           deterministic analyst (intent router + live calculations)
server/copilot/llm.ts               Gemini (primary) / Claude / OpenAI, grounded by snapshot + analyst
server/copilot/tools.ts             compact live snapshot, tool definitions, proposal validation
shared/model.ts                     the growth model (funnels, tripwires, run-rate, budget, fest-day, alerts)
shared/seed.ts                      Part-1 strategy encoded as data + simulated weeks 1–6
shared/actions.ts                   applies a confirmed proposal (task, decision, budget move, KPI, lever)
src/                                React UI (8 tabs + copilot drawer); design tokens + motion in src/styles.css
src/charts.tsx                      chart kit: legend-as-readout, series toggle/highlight, motion, nice ticks
DESIGN_SYSTEM.md                    tokens, components and patterns of the Apple-like UI
scripts/selftest.ts                 npm test
```

**Tech stack:**

- **Frontend:** TypeScript, React 18, Vite 6, Recharts.
- **Server:** Express 4. SheetJS (`xlsx`) parses the dataset.
- **Copilot:** Gemini `generateContent` REST API (no SDK needed); `@anthropic-ai/sdk` 1.14 for Claude; OpenAI REST.
- **Storage:** Supabase (`@supabase/supabase-js` 2.118) when configured, otherwise a JSON file. Nothing to install for local use.
- **Hosting:** any Node host, or Vercel (static `dist/` + one serverless function).

---

## 2. Dataset inspection (`Attendee Dataset.xlsx`)

The workbook has 11 sheets: Read me, Field guide, Event, Targets, Campaigns, Daily Marketing, People, Interest and Engagement, Registrations, Registration History and Check-ins. It covers CampusFest 2025 (12–13 Apr 2025) with records from 15 Jan to 20 Apr 2025, in IST and INR. All records are synthetic.

| Sheet | Raw rows | After dedup | Notes |
|---|---:|---:|---|
| Daily Marketing | 483 | 481 | 2 import copies. 2 vendor-credit rows (−₹2,000, −₹500). Platforms: link analytics / paid / ledger adjustment |
| People | 3,685 | 3,685 | 3,625 external · 40 internal · 10 staff · 10 test. Touch: 3,500 campaign, 125 walk-in |
| Interest and Engagement | 11,650 | 11,650 | page_visit, brochure_download, registration_start, question, 3 email events, opted_out |
| Registrations | 2,840 | 2,840 | 2,800 external (40 internal) |
| Registration History | 5,911 | 5,907 | 4 import copies. Latest version per registration wins |
| Check-ins | 3,390 | 3,370 | 20 import copies. 50 denied + 30 pending, all Campus Ambassadors |

**Rules applied, all taken from the Read me / Field guide:**

- **Dedup.** Rows that repeat a stable ID (`activity_id`, `history_id`, `event_id`, …) are counted once.
- **Status.** A registration's status is its **latest** history version.
- **Attendance.** A person counts as attended only with a check-in that is `admitted` **and** `verified`. Each external person counts once, so manual and scanner overlaps don't double count.
- **Scope.** Only **external** people count toward attendee targets.
- **Attribution.** Uses the campaign on the registration.
- **Anonymous events.** Impressions, clicks, reach and sessions are anonymous events, never people.
- **Timestamps.** Excel serials are converted to IST wall-clock time.

**Last edition, reconciled with the deck (dataset-derived, `D`):**

| Metric | Value | How it's computed |
|---|---:|---|
| Impressions | 10.3 L | Σ daily impressions (events) |
| Identified | 3,625 | External people |
| Registered | 2,800 | External people with a registration |
| Confirmed | 2,500 | Latest status = confirmed. The rest: 183 cancelled, 88 waitlisted, 29 interested |
| Attended | **2,050** | Distinct external verified admissions. 125 are walk-ins without a registration |
| Show-up | **68.8%** | (2,050 − 125) ÷ 2,800 |
| Net spend | ₹2,74,000 | ₹134 per attendee. The approved budget was ₹3,00,000 (revised plan, 15 Mar). The visitor target was 2,200 |

| Channel (deck label) | Spend | Regs | Attended | Show-up | ₹/reg | ₹/attendee |
|---|---:|---:|---:|---:|---:|---:|
| Student Referrals (Friends) | 19,000 | 350 | 275 | 78.6% | 54 | **69** |
| Organic Search (Search visitors) | 14,000 | 250 | 195 | 78.0% | 56 | **72** |
| College Partnerships (College clubs) | 31,000 | 450 | 385 | 85.6% | 69 | **81** |
| Community Groups | 16,000 | 200 | 165 | 82.5% | 80 | **97** |
| Campus Ambassadors (Ambassador peers) | 42,000 | 520 | 390 | 75.0% | 81 | **108** |
| Paid Social | 93,000 | 680 | 340 | 50.0% | 137 | **274** |
| Creator Partners | 59,000 | 350 | 175 | 50.0% | 169 | **337** |

**Other facts the model uses:**

- **Engagement cohorts (confirmed registrants):**
  - No brochure or question: 70.0% attended (1,084 people).
  - Brochure or question: 81.9% (1,297).
  - Both: 87.4% (119).
  - Across *all* registrations the rates are 61.2% / 74.2% / 81.3%. The run-rate forecast uses these as its odds.
- **Email:** 70.9% of the people emailed opened it. Show-up was 77.2% for openers, 77.1% for non-openers and 76.9% for people never emailed, so email shows no lift.
- **Gate:**
  - 2,110 external people attempted entry; 60 were never verified.
  - All 60 were Ambassador registrants: 60 of 450 ambassador gate arrivals. That gives a **verified share of 86.7%** and an **ID-fix recovery of 15.4%** (60 ÷ 390 attended).
- **Days:**
  - Day 1: 1,430 visitors (69.8% of all attendees). Day 2: 1,345. 725 came on both days.
  - The peak was **Day 1 at 18:00, with 400 admissions** (28% of Day 1).
- **Form completion:** 91.1% of identified form starters registered (2,800 of 3,075). 53.5% of registrants downloaded the brochure. 229 people opted out.

**Edge cases handled:**

- Duplicate import rows.
- Negative ledger credits.
- People with several admission events, including manual and scanner overlap.
- Unattributed walk-ins (empty campaign ID).
- Internal, staff and test people.
- Re-confirmations after a cancellation.
- Sheet names that differ in case, and stray spaces in sheet or column names, in an uploaded file.
- An uploaded file that isn't the Attendee format. It is rejected with an error and the active dataset is kept.

---

## 3. The model: sourced figures vs assumptions

Every number in the UI carries a provenance tag:

| Tag | Meaning |
|---|---|
| **D** | Computed from the dataset |
| **W** | Web benchmark cited in the deck |
| **A** | Modeled assumption |
| **S** | Simulated demo actual |
| **U** | Edited by a user |

The **Data & Assumptions** tab lists all of them.

### Funnel and scenarios (`computeModel`)

For each channel *c*, with budget *B*, last-year ₹/registration *k*, show-up *s* and deck ceiling *C*:

```
regs_c      = min(B_c / k_c , C_c × f_bet)          f_bet = bet KPI performance factor (1.00 = on plan)
attendees_c = regs_c × s_c
identified  = Σ regs_c × (identified/reg)_c + walk-ins
impressions = Σ regs_c × (impressions/reg)_c
```

| Scenario | Formula | Result |
|---|---|---:|
| Last edition (D) | dataset | 2,050 |
| Status quo (A) | (2,050 − 125) × 300k/274k + 125 | **2,233** |
| Base (A) | Σ channel attendees at deck budgets + 125 walk-ins | **2,874** (show-up 74.6%, ₹104/att) |
| Stretch (A) | Base + deposit + waitlist + ID fix | **3,230** (show-up 84.2%, ₹93/att) |
| Live (A + S/U) | Stretch, with each bet's KPI factor and decisions applied | changes as you edit |

**Stretch levers:**

| Lever | Calculation | Attendees |
|---|---|---:|
| Deposit | Cuts no-shows 25% (W): 0.25 × 937 no-shows | +234 |
| Waitlist release | A, calibrated so the Show-up Engine totals +270. Last edition: 88 stayed waitlisted | +36 |
| ID-check fix | 15.4% (D) of ambassador attendees | +87 |

**Deck budgets** (₹k, A): Friends 33.2 · Search 19.5 · Clubs 66.8 · Community 24.5 · Ambassadors 61.1 · Paid social 94.9 · Creators 0 = **₹3,00,000**.

**Deck ceilings** (registrations, A): 612 · 348 · 970 · 306 · 756 · 1,364 · 468.

**Bet contributions reproduce the deck:**

| Bet | Contribution | Calculation |
|---|---:|---|
| League | **+445** | 830 − 385 |
| Show-up Engine | **+270** | 234 + 36 |
| Ambassador League | **+264** | 177 + 87 ID fix |
| Squad Pass | **+206** | |
| Hub | **+164** | |

The Stretch total is 2,050 + 1,180, net of the cuts: creators −175, paid social +7.

**₹ per extra attendee:**

| Bet | Calculation | ₹ per extra attendee |
|---|---|---:|
| League | 36k ÷ 445 | 81 |
| Ambassador League | 19k ÷ 264 | 72 |
| Squad Pass | 14k ÷ 206 | 69 |
| Hub | 14k ÷ 164 | 85 |

Paid social is ₹274 per attendee, which is why it serves as the **flex reserve**.

### Capacity (Fest-Day Room)

```
busiest day = forecast × 69.8% (D)          → ≈2,250 at stretch
area        = busiest ÷ 2 people/m² (W)     → ≥1,130 m²
peak hour   = busiest × 28.0% (D)           → ≈630/h
lanes       = ⌈peak ÷ (660/h per lane (W) × 80% target utilisation (A))⌉ = 2
```

### Run-rate forecast (the Monday north star)

```
locked-in   = Σ weekly regs × cohort odds (none / brochure-or-question / both; deposit-adjusted when on)
pace        = actual cumulative regs ÷ plan cumulative regs
              (plan curve = live-model regs × last year's weekly cumulative share, D)
remaining   = (plan total − plan to date) × pace × mix odds
forecast    = locked-in + remaining + waitlist/ID-fix extras + walk-ins
```

### Tripwires: prioritization and Scale / Change / Stop

**Framework:** extra attendees → evidence (D or W) → ₹ per extra attendee, with owner load and overlap as tie-breaks.

Each bet's KPI is tracked against a linear plan that reaches the Scale line at the tripwire week. Before that week the light is **provisional**: the run-rate is projected to the tripwire week.

| Bet | KPI | Tripwire | Scale | Change | Stop |
|---|---|---|---|---|---|
| 1 Competition League (Meera Iyer, wk 2–12) | Team sign-ups | wk 8 | ≥ 336 | 156–335 → earlier team deadline | < 156 |
| 2 Show-up Engine (ops, wk 1–12) | Deposit-arm form completion (A/B wk 1–3) | wk 3 | ≥ 85.4% | — | < 85.4% → stop deposit (WhatsApp + waitlist stay) |
| 3 Ambassador League (Meera Iyer, wk 1–12) | Pre-verified QR passes | wk 6 | ≥ 353 | 243–352 | < 243. Also: verified share < 86.7% → ID desk |
| 4 Squad Pass (Dev Malhotra, wk 4–12) | Squad sign-ups | wk 8 | ≥ 205 | 117–204 → switch perk A vs B | < 117 |
| 5 Plan-Your-Fest Hub (A. Verma, N. Rao, wk 1–12) | Hub → sign-ups | wk 6 | ≥ 278 | 191–277 → rewrite content | < 191 |

**Effect on the forecast:**

- **Performance factor.** Each bet gets a factor = projected KPI ÷ Scale line, clamped to 0.3–1.5. It scales that channel's **demand ceiling**:
  - A bet beating plan becomes *budget-limited*. The "To fill demand" ₹ shows how much a Scale pull from the reserve should be.
  - A bet behind plan is *demand-capped*. More ₹ buys nothing.
- **Scale** moves ₹ from paid social (the ₹95k reserve) to the bet's channel.
- **Stop** returns the bet's extra (budget − last-year spend) to the reserve.
- **Change** is an operational fix. The copilot drafts it as a task.

**Deprioritised and rejected:**

- **Creators:** ₹59k → ₹0. Only 36% of creator leads attended. Kept as a backup.
- **More paid reach:** rejected at ₹274 per attendee.
- **Email:** rejected; no show-up lift.
- **Junior colleges:** deprioritised for under-18 duty of care.
- **Day-2 push to Day-1 attendees:** rejected; it adds visits, not new people.

The Budget tab shows all of these.

### Simulated data (S)

The campaign runs 25 Jan – 18 Apr 2027 (fest on 17–18 Apr), so no real "this year" data exists. Some data is seeded as simulated, editable demo actuals, tagged **S**:

- Weeks 1–6: registrations by cohort, spend, KPIs.
- Experiment arms.
- 11 tasks.

The current week is set to 6, so several tripwires read. "Clear actuals" removes the simulated weeks, and any edit flips a value's tag to **U**.

---

## 4. App features

| Tab | Measure / Diagnose / Decide / Execute |
|---|---|
| **Overview** | KPI strip (run-rate forecast vs Base/Stretch, live model, regs vs plan, show-up, ₹/attendee, burn). Funnel table for last / base / stretch / live. Live **bottleneck and variance alerts**. Channel and audience breakdown with diagnosis. Bets at a glance. Engagement cohorts |
| **Forecast** | Weekly trajectory vs last year, Base path, Stretch path, actuals and projection. Run-rate math. Show-up lever toggles. **Editable weekly actuals** with variance |
| **Tripwires** | Per-bet KPI curve with Scale/Change/Stop bands. Editable weekly KPI. Decision buttons: Scale prompts for an amount to pull, Stop returns the extra. Calculation, evidence and risk |
| **Experiment Lab** | Deposit A/B with 85.4% threshold and WhatsApp yes/maybe/no replies. Squad perk A vs B (two-proportion z-test, required n). League pilot vs baseline with holdout. Hub (observational, labelled not causal). All arms editable |
| **Budget & Reserve** | Allocation vs cap. Editable budgets and **rate overrides** (₹/reg, show-up, ceiling). KPI factor, "to fill demand". Burn vs plan. Manual budget moves and ledger. Deprioritised list |
| **Fest-Day Room** | Area, peak hour, lanes, QR verification gauge, ID desk. Day-1 / Day-2 readiness checklist. Hourly arrivals profile |
| **Tasks** | Kanban (drag between columns). Create, filter (owner, bet, search, overdue), reassign, status, due date, delete. Owner load. Activity log |
| **Data & Assumptions** | Sheet and dedup stats. Facts-vs-assumptions register. Table browser over the normalized tables. **Upload a mutated .xlsx**, reload from disk, download the active file |

The header has the **current week** selector (drives "to date", the tripwires and overdue checks), the persistence pill, a **Sources** toggle, **Reset to baseline** and **+ Copilot** (also ⌘K / Ctrl+K).

**Design (Apple-like, see `DESIGN_SYSTEM.md`).**

- **Canvas and type:** a light `#F5F5F7` canvas with white grouped cards, hairlines and soft shadows. The system font stack, with `tabular-nums` on every figure.
- **Less text on screen:**
  - Methodology, formulas and notes sit in **Formula / Details / Notes** accordions or ⓘ popovers.
  - Wide tables split into views with segmented controls: Overview channels (*Last edition / This plan*), Forecast actuals (*Registrations / Spend & reach*), Budget (*Allocation / Rates & ceilings*).
- **Motion:** tab switches fade and slide in, a pill slides behind the active tab, headline numbers count to new values, bars and gauges resize with `transform`, accordions expand smoothly, and the Copilot drawer glides. All of it turns off under `prefers-reduced-motion: reduce`.
- **Charts:** there are no floating tooltips over the data. Each chart has a legend that doubles as the hover readout (the hovered week or hour and every series value, in tabular figures), with a thin crosshair. Click a legend item to hide or show its series; hover to highlight it. Threshold lines (Scale, Stop, Cap) appear as legend entries instead of labels on the plot. Y axes use evenly spaced round ticks.
- **Provenance tags:** D/W/A/S/U are hidden by default. Hover a KPI tile to see its tag, or turn on **Sources** to show them everywhere. The legend is in Data & Assumptions.

---

## 5. The AI Growth Analyst & Copilot

**Offline analyst** (`server/copilot/offline.ts`). It is deterministic and has no canned replies. Each question goes through this pipeline:

1. Extract entities: bet, channel, owner, week, ₹ amount, %, task ID, fest day, from/to.
2. Route to one of about 25 analyses, for example:
   - Forecast, tripwires, why-is-it-amber, compare bets, diagnose bottlenecks.
   - Budget and reserve, what-if budget moves.
   - Causation (brochure, email), experiments, fest-day, tasks, funnel, channel metrics.
   - Dataset counts through a generic query engine over the 8 normalized tables.
3. Run `computeModel` on the **current** state and dataset.
4. Answer with the math, sources (provenance tags), a confidence level, limitations and **proposals**.

**Multi-turn.** A context object carries the last intent, bet, channel, owner, week and query:

- "what about squad pass?" re-runs the last analysis on a new subject.
- "and from college partnerships?" re-scopes the last dataset count.
- "show the math" returns the previous calculation lines.
- "yes" / "confirm" applies a single pending proposal.

**LLM mode** (`server/copilot/llm.ts`). Gemini is the primary provider; Claude and OpenAI use the same path. Every request is **grounded twice**:

1. **Live snapshot.** A compact JSON snapshot of the live app state (about 3k tokens, `compactSnapshot` in `tools.ts`) goes into the system instruction. It holds:
   - the run-rate forecast with its calculation lines;
   - weekly actuals with their source tags;
   - each bet's light, KPI, projection, decision and budget;
   - budget and reserve, channels, levers, experiment verdicts and fest-day sizing;
   - every task;
   - a last-edition dataset summary and the known **limitations**.
2. **Deterministic answer.** The offline analyst answers the same question first. Its exact numbers, calculation lines, guardrails (can't-answer, correlation vs causation, simulated data) and drafted proposals are handed to the model as `DETERMINISTIC_ANALYST`.

The model writes the **concise answer**: one or two sentences, then at most four bullets. The reply attaches the analyst's calculation lines, sources and limitations; these show under *Show calculations*. Tools are still available for deeper digging:

| Tool | What it does |
|---|---|
| `get_live_snapshot` | The full live model and state |
| `get_dataset_schema` | Tables and fields |
| `query_dataset` | Filters, group-by and aggregates over the deduplicated tables |
| `simulate_budget_move` | Sizes a budget shift without changing state |
| `run_analyst` | Re-asks the offline engine a sharper question |
| `propose_action` | Validates a change and only *proposes* it (strict schema; unknown fields are dropped) |
| `withhold_drafted_proposals` | Suppresses the analyst's drafted cards when they don't fit |

**Proposals.** If the model proposes nothing, the analyst's drafted proposal cards are shown. For example, "Draft the ID-desk task for Meera" always yields a card. Either way, nothing changes until **Confirm**.

**Data guardrail.** When the analyst determines the data cannot answer (age, gender, revenue, weather, unsupported hypotheticals), its reply is returned as-is and the LLM is not called; in live testing Gemini otherwise tended to invent a proxy fact.

**Fallback.**

- On HTTP 429, a quota error, a retired model (404) or a timeout, the app retries once with `GEMINI_FALLBACK_MODEL` (default `gemini-3.1-flash-lite`). Each call times out after 30 s (`GEMINI_TIMEOUT_MS`).
- If that also fails, or there's any other error or no key, the offline analyst answers on its own, with the same exact figures.
- A one-line notice says what happened. The follow-up context is the analyst's, so the thread continues even if the LLM drops out.

**Action safety.** Changes are always returned as proposal cards. Nothing is written until **Confirm** is clicked; the server validates and applies via `POST /api/actions/apply`. The change is then logged in the activity feed and every view updates.

### How to test it

1. **Grounded Q&A + math:** "What is our forecast vs stretch?" → open *Show calculations*. "How many people downloaded the brochure?" → 1,818. "and from college partnerships?" → 403. "How many attended on day 2?" → 1,345.
2. **Diagnosis:** "Why is the Ambassador tripwire amber?" (317 vs 353 / 243, verified 85.2% < 86.7%). "Where's the bottleneck?" "Compare the five bets."
3. **Decisions with sizing:** "What if we move ₹20k from the reserve to Squad Pass?" The answer is net *negative*: Squad is demand-capped at KPI factor 0.61, and the copilot says so. "Should we scale the league?" sizes the reserve pull to the demand gap.
4. **Action with confirmation (the complete workflow):**
   - Ask "Draft the ID-desk task for Meera" and press **Confirm**. T-112 appears on the Tasks board.
   - Also try: "Stop the hub" (the copilot warns that the light says Change), "Mark T-106 done", "Reassign T-110 to Dev", "Log 70 team sign-ups for week 7", "Turn off the deposit".
5. **Follow-ups:** "why is the ambassador tripwire amber?" → "what about squad pass?" → "show the math".
6. **Mutated data:**
   - Edit Ambassador week 6 to 110 in Tripwires. The light turns Scale and the header forecast moves. Ask again and the copilot cites 373 (U).
   - Or change a budget or show-up override in Budget & Reserve.
   - Or upload a changed workbook in *Data & Assumptions*. Tested: doubling Paid Social spend and removing its Day-2 check-ins → the copilot reports 35.3% show-up, ₹775 per attendee, and a last edition of 1,950.
7. **Unanswerable / insufficient evidence:**
   - "What was the average age?" / "gender split?" / "ticket revenue?" / "how did the weather affect turnout?" → *data can't answer*, plus the closest measurable proxy.
   - "What if we hire a celebrity headliner?" → no evidence to size it.
   - "Does the brochure cause attendance?" → correlation, not causation, plus how to test it.
   - Gibberish → it declines to guess.

`npm test` runs all of the above headlessly, plus the Gemini path against a **mocked** HTTP API. It checks:

- the snapshot and analyst grounding in the request;
- the function schema;
- the tool loop and proposal validation;
- drafted proposals and withholding;
- the 429 → lighter model → offline fallback chain;
- the no-key path.

---

## 6. Known limitations

- **One edition of history.** All rates are from 2025. Channel economics are assumed linear up to the deck ceilings, with no diminishing returns below them. The ceilings come from the deck (A), not the dataset.
- **Cohort odds are correlational.** They are used as forecast odds, not as proof of the Hub's lift.
- **Waitlist +36 is calibrated, not measured.** The 25% deposit effect is a web benchmark.
- **League and Ambassador overlap.** They target the same colleges and are modelled independently, so the copilot flags possible double counting.
- **Weeks 1–6 are simulated.** The A/B, pilot and observational numbers are demo data.
- **The offline analyst is intent-based.** It covers the campaign's domain broadly, and it says it can't map a question rather than guess. Open-ended phrasing works best with an LLM key.
- **Not run against live services.** No Gemini, Claude or OpenAI key and no Supabase project were available in this environment.
  - The Gemini request/response handling is covered by mocked tests (`npm test`).
  - The Supabase fallback paths were tested: unreachable project → Local Mode, and serverless without Supabase.
  - The Supabase read/write and Storage calls use standard `supabase-js` APIs but have not been exercised against a real project.
  - The Vercel deployment config has not been deployed.
- **No auth; last write wins.** The demo RLS policies let anyone with the anon key edit the shared row. Use `SUPABASE_SERVICE_ROLE_KEY` (server-only) or Supabase Auth for real use. There is no concurrent-edit merging. Copilot chat history is kept in the browser's localStorage.
- **`xlsx` 0.18.5 has open advisories** (prototype pollution and ReDoS when parsing untrusted workbooks). npm has no fixed release. SheetJS publishes fixes only on its own CDN; switch with `npm i https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` and re-run `npm test`. Until then, only upload workbooks you trust. Express was upgraded to 4.22.3, which clears its body-parser, path-to-regexp and qs advisories.
- **Serverless without Supabase is per-device.** The browser holds the state. Uploaded datasets live only on the function instance that received them.
- **Spend entry.** Weekly spend entered as a total is split across lines by budget share.

## 7. Tools used

| Area | Tools |
|---|---|
| Code | TypeScript, React, Vite, Express, Recharts, SheetJS `xlsx` 0.18.5, `@anthropic-ai/sdk`, `tsx` |
| Data inspection | SheetJS scripts plus PyMuPDF (to read the assignment and strategy PDFs) |
| Build | Claude Code (Claude Opus 5.5) |
| Styling | Hand-written CSS design tokens (Apple HIG-inspired, light). Chart series colours pass a colour-vision-deficiency and contrast check against white |

The model numbers were verified against the deck by `npm test`.

## 8. Deploy: Vercel + Supabase + Gemini (all free tiers)

### Supabase (free)

1. Create a project at [supabase.com](https://supabase.com). Wait for it to finish provisioning.
2. Open **SQL Editor → New query**, paste `supabase/schema.sql`, and **Run**. It creates:
   - the `campusfest_state` table (`id`, `state jsonb`, `schema_version`, `dataset_version`, `updated_at`) with table grants for `anon`/`service_role` and RLS policies;
   - the private `campusfest-datasets` Storage bucket.
3. In **Project Settings → API**, copy the **Project URL** and the **anon public** key.
4. For local use, put them in `.env`, then run `npm run dev`. The pill should read **Supabase Synced**, and the first request seeds the baseline row.
   ```
   VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```

Optional settings:

- `SUPABASE_SERVICE_ROLE_KEY` (server-only) to drop the open anon policies.
- `CAMPUSFEST_WORKSPACE` to keep several independent boards in one table.

<details><summary>Schema (same as <code>supabase/schema.sql</code>)</summary>

```sql
create table if not exists public.campusfest_state (
  id text primary key,
  state jsonb not null,
  schema_version int not null,
  dataset_version text,
  updated_at timestamptz not null default now()
);
alter table public.campusfest_state enable row level security;
-- newer projects don't auto-grant new public tables to the API roles (else: permission denied, 42501)
grant usage on schema public to anon, service_role;
grant select, insert, update on public.campusfest_state to anon;
grant all on public.campusfest_state to service_role;
create policy "campusfest_state anon select" on public.campusfest_state for select to anon using (true);
create policy "campusfest_state anon insert" on public.campusfest_state for insert to anon with check (true);
create policy "campusfest_state anon update" on public.campusfest_state for update to anon using (true) with check (true);

insert into storage.buckets (id, name, public) values ('campusfest-datasets', 'campusfest-datasets', false)
on conflict (id) do nothing;
create policy "campusfest datasets select" on storage.objects for select to anon using (bucket_id = 'campusfest-datasets');
create policy "campusfest datasets insert" on storage.objects for insert to anon with check (bucket_id = 'campusfest-datasets');
create policy "campusfest datasets update" on storage.objects for update to anon using (bucket_id = 'campusfest-datasets');
create policy "campusfest datasets delete" on storage.objects for delete to anon using (bucket_id = 'campusfest-datasets');
```
</details>

### Gemini (Google AI Studio, free tier)

1. Open [aistudio.google.com/apikey](https://aistudio.google.com/apikey), then **Create API key**.
2. Set `GEMINI_API_KEY=...` in `.env` (locally) or in Vercel's environment variables.
3. Restart. The copilot header shows **Gemini · gemini-flash-lite-latest**. Ask "What is our forecast vs stretch?" and open *Show calculations*. The footer reads `gemini · gemini-flash-lite-latest + offline analyst`.

Free-tier rate limits are low. When they hit, you'll see the fallback notice and either the lighter model or the offline analyst answers.

### Vercel (free Hobby plan): deployment checklist

**How the build works.** `vercel.json` runs `npm run build:vercel`. That typechecks, builds the SPA, then uses esbuild to write a [Build Output API v3](https://vercel.com/docs/build-output-api/v3) directory:

| Output | Contents |
|---|---|
| `.vercel/output/static/` | The Vite site (hashed `assets/*`, cached for a year) |
| `.vercel/output/functions/api.func/` | `index.mjs`: the whole Express API with every dependency inlined (about 5.4 MB), plus `data/source/Attendee Dataset.xlsx` copied beside it. The dataset never depends on repository paths at runtime |
| `.vercel/output/config.json` | Routes: `/api/*` → the function; static files; everything else → `index.html` (SPA fallback) |

Nothing secret is in the client bundle: the browser only calls `/api/*`, and every key is read by the function at runtime. `npm run build:vercel` was verified locally by running the bundled function **outside the repo**:

- With no env: Local Mode and the offline analyst.
- With Supabase and Gemini env: Supabase Synced, and Gemini answering.

**Checklist**

1. **Supabase** (once): run `supabase/schema.sql` in the SQL Editor (see above). Copy the Project URL and the anon / publishable key.
2. **Gemini** (optional): create a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
3. **Git push.** Commit the `campusfest-growth-center` folder, **including** `data/source/Attendee Dataset.xlsx`, and push it to GitHub. Don't commit these (they're in `.gitignore`):
   - `.env`, `.vercel/` and `dist/`;
   - `data/state.json` and `data/active/`.
4. **Import in Vercel.** **Add New → Project** → pick the repo.
   - **Root Directory:** `campusfest-growth-center`, if the repo root is the assignment folder.
   - **Framework preset:** "Other". `vercel.json` already sets the install command (`npm ci`) and the build command (`npm run build:vercel`).
   - **Output Directory:** leave empty. The Build Output API is detected automatically.
   - **Node.js version:** 20 or 22 (Settings → General).
5. **Environment variables.** In Settings → Environment Variables, enable each for Production and Preview:

   | Name | Value | Notes |
   |---|---|---|
   | `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` | or `NEXT_PUBLIC_SUPABASE_URL` |
   | `VITE_SUPABASE_ANON_KEY` | anon / publishable key | or `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
   | `GEMINI_API_KEY` | AI Studio key | secret, used only by the function |
   | `GEMINI_MODEL` | `gemini-flash-lite-latest` | optional |
   | `SUPABASE_SERVICE_ROLE_KEY` | service role key | optional, secret: lets you drop the open anon policies |

   If you add the Supabase integration from the Vercel Marketplace, it creates the `NEXT_PUBLIC_SUPABASE_*` names, which the app also reads.
6. **Deploy.** Redeploy whenever you change env vars; they are read at function cold start.
7. **Post-deploy smoke test**, replacing `<app>` with your deployment URL:
   ```bash
   curl -s https://<app>/api/health
   ```
   - [ ] `persistence.label` is `Supabase Synced` (not `Local Mode`; if it is, `persistence.detail` says why) and `llm.provider` is `gemini`.
   - [ ] The site loads, all 8 tabs render, and charts draw. Hover a chart to see the readout.
   - [ ] Edit a weekly actual or budget, reload, and open the site on another device: the edit is there.
   - [ ] In the Copilot, "What is our forecast vs stretch?" footer reads `gemini · … + offline analyst`. "Draft the ID-desk task for Meera" → **Confirm** → T-112 appears on Tasks.
   - [ ] In Data & Assumptions, **Upload .xlsx** with a workbook under 4.5 MB (Vercel's request limit; the dataset is 1.5 MB). Then **Reset to baseline** restores 11 tasks and the original dataset.
8. **Troubleshooting**
   - **"Local Mode" after deploy:** the env var names are misspelled, the vars aren't enabled for this environment, there was no redeploy after adding them, or `schema.sql` was not run. A `42501` error means the table grants are missing.
   - **Copilot shows "offline analyst" with a notice:** read the notice. Usually the free-tier rate limit or a retired model; set `GEMINI_MODEL`.
   - **500 "Startup failed":** check the function logs (Vercel → Deployments → Functions). The dataset must be in the repo.

### Offline testing (no keys, no network)

```bash
npm install
npm test        # model reconciliation, mutations, ~35 offline copilot questions, mocked Gemini path
npm run build   # typecheck + production bundle
npm run dev     # Local Mode + offline analyst at http://localhost:5173
```

In the browser:

1. Confirm the pill reads **Local Mode**.
2. Edit something, for example a budget or a weekly actual, then reload. The edit persists.
3. Ask the copilot to "Draft the ID-desk task for Meera" and **Confirm**. T-112 appears on Tasks.
4. Press **Reset to baseline**.

To simulate the fallbacks:

- **Unreachable Supabase:** start with `VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_ANON_KEY=x npm run dev`. The pill stays **Local Mode** and the tooltip gives the reason.
- **Serverless mode:** start with `VERCEL=1 npm run dev`.

