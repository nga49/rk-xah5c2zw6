# Ragnarok: build plan

A private, offline-first training and mindset companion for one person. Installable PWA, hosted free on GitHub Pages, data on the phone with an automatic backup to a private GitHub repository.

## Architecture

| Layer | Choice | Why |
|---|---|---|
| UI | React 19.1 + TypeScript 5.9, Vite 7 | Brief default; typed engine shared by UI and tests |
| Routing | Hash routes (`#/today`, `#/train`, ...) | No 404s on a GitHub Pages subpath |
| Storage | IndexedDB through Dexie 4.0 (`dexie-react-hooks` for live queries) | Local source of truth, every record has `updatedAt` |
| Engine | Pure functions in `src/engine`, no React, no DB | Deterministic, offline, unit-tested, explains itself |
| Charts | Small hand-written SVG components | One y-axis, tap for values, no extra dependency |
| Fonts | `@fontsource` packages bundled by Vite | Self-hosted Cinzel, Hanken Grotesk, Noto Sans Runic |
| Offline | Hand-written service worker, precache list injected at build time | Same strategy as the existing apps: network first for the page, cache fallback |
| Hosting | GitHub Pages from `.github/workflows/pages.yml` | Copied from the existing app repo, plus `npm ci`, tests, build and the privacy scan |
| Backup | GitHub REST contents API from the browser, fine-grained token for one private repo | Verified: CORS allowed from any origin; token needs Contents read and write |

Nothing personal ships in the code: profile, injuries, benchmarks, body numbers, logs and the token are typed in on the phone. The build fails if `163.6`, `L4` or `hernia` appear in the output. The repository name is unremarkable, pages are `noindex`, `robots.txt` disallows everything, and a Content-Security-Policy only allows the GitHub API as an outside host.

## Engine (src/engine)

Everything is derived from raw logs on each render, so state never drifts and every number can say why.

- `dates`: local calendar dates as `YYYY-MM-DD`, day arithmetic in UTC to dodge DST.
- `position` (5.1): pause shift (`planDate = date - sum(min(N, date - pauseStart))`), block, week, week type, RIR, template, season, road week.
- `formulas` (5.2): Epley, load for target, rounding, lean mass, FFMI, weekly average.
- `session`: template for the day, yearly main-lift rotation, accessory rotation, week type and phase modifiers, session-type modifiers (Full, Moderate, Light, Spine-sparing, Knee-sparing, Upper only, Recovery, Travel), 3RM tests.
- `loads` (5.4): e1RM per lift (test, else benchmark, else 90% of the previous variation), feedback adjustments, percentage tables, load for target.
- `progression`: accessory +step after 2 clean, hold after 1 hard, drop 5% after 2 hard; main lift hold after hard.
- `readiness` (5.3, 5.3b): score with deductions, personal 28-day baselines after 14 days, bounded calibration, pain rules, bands.
- `schedule` (5.3): missed heavy day, recovery on a heavy day, early reload, load management across the week.
- `compose`, `need`, `circuit`, `options`, `record`, `named`: a day fitted to real life (see "Two sessions and short days").
- `tasks` (5.6), `nutrition` (5.5), `insights` (5.7, priority order), `trophies` (5.9), `audit` (6.3), `context` (Ask Claude pack).

## Data model (IndexedDB, all records `{ id, updatedAt, deleted? }`)

| Table | Key | Content |
|---|---|---|
| `profile` | `me` | name, height, birth year, goal, injuries, rules, start date, units, PIN hash and salt, gym options, dumbbell step, calibration reset date |
| `days` | date | check-in, readiness snapshot, override, tasks, steps, mobility, session sets and the exercises behind them, weights being typed, second session, time chosen, travel mode, feedback (RPE, main lift feel), notes |
| `cardio` | uuid | date, type, minutes, avg HR, feel |
| `maxes` | uuid | date, lift, kg, reps, e1RM, source `test` or `benchmark` |
| `body` | uuid | date, weight, body fat and source, waist, photo ids |
| `standards` | uuid | date, standard, value |
| `weights` | uuid | date, exercise, kg, mark `clean` / `hard` / none |
| `reviews` | week start | three answers, stats snapshot, suggestion |
| `seasonScores` | season:habit | score 1 to 10 |
| `kcalAdjust` | uuid | block code, offset, date, reason |
| `plan` | uuid | pauses, early reloads, schedule swaps (with second sessions), lift variation and +2.5 kg choices |
| `dismissed` | insight id | dismissed insight cards |
| `photos` | uuid | small JPEG (in the backup only when small) |
| `device` | key | never backed up: GitHub user, repo, token, last backup, pending flag |

Deletes are soft (`deleted: true`) so a restore or merge never brings a deleted record back. Merge rule: per record, the newer `updatedAt` wins.

## Backup

`backup/latest.json` is written 2 minutes after the last change, on open when the last backup is over 12 hours old, and when the app is hidden with pending changes. The first backup of each month also writes `backup/monthly/YYYY-MM.json`. Restore reads `latest.json` and merges per record. Manual export and import use the same JSON.

## Choices the brief left open (cheap to change)

- **Pauses and weekdays.** Blocks and seasons slide by exactly N days; the session still follows the real weekday. Quick picks are whole weeks so blocks keep starting on Mondays.
- **Volume weeks.** "+1 set" on trap and delt exercises in W3 and W4 only; W5 is as written with RIR 1 (isolation may reach 0).
- **Review W2 to W4.** Volume template at normal sets, RIR 2.
- **3RM test.** "Work up to a heavy 3, stop when speed drops, 1 rep in reserve": never a grind on a spine-loaded lift. e1RM uses the plain Epley formula, which is conservative here.
- **2 hard marks.** Drop 5% and round to the nearest available weight, but always at least one step down (otherwise 14 kg dumbbells would round back to 14).
- **Main lifts and hard marks.** One hard mark holds the load; two "hard" main-lift feelings in a row lower the working e1RM 2.5% (5.3b).
- **Baselines (5.3b.1).** After 14 days: sleep 60+ min under the 28-day average, sleep score 10+ under, resting HR 5+ over (when the 7-day rule did not already fire), Body Battery 15+ under: 5 points each.
- **Calibration (5.3b.3).** After 8 weeks, each week: a session felt better than predicted when the score was under the Full line but RPE was 7 or less and the main lift felt easy or right; worse when the day was Full but RPE 9+ or the main lift felt hard. Two or more one way and none the other moves the thresholds one point, within plus or minus 5.
- **Radiating pain, numbness or weakness** is a check-in toggle: Recovery and the doctor or osteopath card.
- **Template load notes.** Percentages are kept; the static "about X kg" parts are removed from the public code because they reveal the benchmarks. The app shows the real number computed on the phone.
- **Ask Claude.** Copies the pack and opens `claude.ai/new`. The `?q=` prefill is undocumented and would put health details in a URL, so it is not used.

## Milestones

1. Hosting copied from the existing app, project setup, design tokens, emblem, PWA shell, navigation, Pages workflow.
2. Plan engine (5.1, 5.2, 5.4, 5.6), tests 1 to 6, 12, 14, 15.
3. Check-in, readiness, session types, intelligence layer (5.3, 5.3b), tests 7 to 11, 13 and the 5.3b unit tests.
4. Today and Train: loads, one-tap logging, rest timer, cardio and mobility, travel mode, pause plan.
5. Mind: seasons, habits, road, ladder, Sunday and season reviews, reference cards.
6. Log and Stats with charts and trophies.
7. Storage, automatic GitHub backup and restore, export and import, PIN, tests 16 and 17.
8. Ask Claude, polish, accessibility, iPhone viewport test, README.

## Two sessions and short days

- **Identity rule**: `serveSession` (`compose.ts`) returns `buildSession` untouched unless the day has a second session, a chosen length or named rows. New fields on `DayView`, `SessionPlan` and `PlannedExercise` are absent when unused, so the golden fingerprints prove that every other day is the same.
- **Stored**: only choices and ticks. A second session is `extra` on the week's swap event; the length is `fit` on the day; a finished day stores its sets (`exact: true`, `sessionCode`, `sessionCode2`) and its list (see below). Until then the mix is computed again on each render.
- **Selection** (`need.ts`, `compose.ts`): what the week still needs per muscle (target minus what the other days give, plus the second day), then the most value per estimated minute. It never depends on today's ticks, so the list holds still while training; ticked rows always stay in.
- **Pairs**: only small exercises for different muscles that can share a spot. Heavy lifts are never paired. In a Strength block they also go in first.
- **Circuit** (`circuit.ts`): stations are library exercises checked against the day's pain rules, injuries and kit. Rows are named in their key (`HIIT:<exercise>`), so the ticks alone bring them back; their weights are never logged.
- **Counting**: a round is half a set (`counts`); a day with `exact` counts ticks only. Finishing counts every session with something done of it (`countedSessions`); one that an injury leaves nothing of (`SessionPlan.empty`) goes with the other. When exercises were skipped the sheet asks. `sessionsOn` is the one place that says which two sessions a day holds, whichever was done first.
- **Heuristics, not evidence**: minutes per exercise, the packing weights, about 90 minutes for a mix (up to 105 when that closes the week), half a set per round. They are named as such in the code.
- **Module link**: these files read the exercise-to-muscle table and the set counter in `src/recovery` whether the module is on or off; they are listed by name in `tests/recovery-guards.test.ts`.

## What a day keeps (`trained.ts`)

- **A tick is a key and a number; `trained.rows` says what it stood for**: the exercise and the sets asked, stored with the tick. When the plan changes halfway, a key now used by another exercise gives way (`asTicked`: the new row becomes `REC:<key>`) and an exercise no longer on the list comes back as "Done earlier" (`withLost`).
- **Finish stores the whole list and the day's type** (`trained.type`). From then on the day is read from it (`keptRows`), whatever is logged later. Reopened, it is the same list (`ownList`) until a new check-in, type, session or time is chosen (`replanned`).
- **Days without a list** (finished before it existed) are rebuilt from the plan as before. Those written down set by set also keep every ticked set and exercise.
- **Paused from a day already trained**: that day keeps its sessions (`hasSessions`); the pause and its dates are as before.
- **Weights**: `typed` on the day holds what was typed, by exercise. It becomes a row in `weights` when the exercise is done. Fields save after 0.7 s, on blur, on leaving the screen and when the app goes to the background (`useSaveSoon`, `useOnLeave`).
- **Writes**: anything that reads before it writes runs in one transaction (`atomic`, `patchDay`), so fast taps cannot overwrite each other.
- **Storage that stops answering** (`guard.ts`; WebKit can end it while an app is in the background, reproduced in WebKitGTK, not on a phone): checked when the app is shown again, when the database closes and after a failed write; one reload, then a message.
- Tests: `kept.test.ts` logs every kind of change halfway and after Finish and compares the day; `saving.test.ts` covers taps, weights and storage.

## Injury and recovery module (src/recovery, off by default)

- **Seams**: `buildSession` wraps the original builder (`buildSessionCore`) and calls `recoveryHook` only when module data is loaded; `computeDay` asks `recoveryDay` for a day adapter (badge, swap card, tests, tasks, insights), which is null when nothing applies. With the switch off, `Data.recovery` is never set, so both are identity.
- **Data**: Dexie version 2 adds `injuries`, `injuryCheckins`, `wellnessCheckins`, `recoveryRecords` (one store for every other kind, readers ignore unknown kinds) and the device-only `localPhotos` (never backed up). Phase, status and clearance are derived from append-only `injuryEvent` records.
- **Engine**: `constraints.ts` decides per date what each exercise may do (red-flag tiers, clinician and physio blocks, phase rules, long-term limits, gym kit); `adapt.ts` protects rows, adds easier versions, rehab or physio rows and the return ramp; `fill.ts` redistributes spare capacity, yoke first; `phases.ts` moves phases on symptoms; `rules.ts` names each rule's source or marks it a heuristic.
- **Extension points**: `registry.ts` lets wellness, travel and mind-and-body plug context and Today cards in without import cycles.
- **Proofs**: golden fingerprint of the original engine, module-on-nothing-active equals golden, frozen v1 migration harness, seam and privacy guards, phone-width e2e.
