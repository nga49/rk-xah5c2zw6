# Changelog

## Everything you did stays on record

Fixes first seen on a day with two sessions; most of them also concern ordinary days. The plan, its dates, loads and look do not change, and the golden fingerprints are the same.

**Two sessions**

- Finishing counts every session with something done of it. Before, one with less than half its sets ticked stayed open, and its own Finish button could not close it.
- When it is not clear (exercises skipped, or nothing of one session on the list), Finish asks what counts as done: both, or only one.
- A session that an injury leaves nothing of counts together with the other one, as it does on a day of its own.
- This week and the second-session sheet name the session still to do. When only the added one was done, they showed that one twice, as if the day were complete.
- A second session finished later on its own counts all the sets it asks then, not the fewer ones it had in the mix.

**Weights and sets, on any day**

- A weight can be typed at any moment: before the sets, between them, after the last one, or without ticking any. It is kept as it is typed and goes into the log once the exercise is done. Before, one typed after the last set, or before a set and followed by closing the app, was lost without a word.
- Taps that come faster than the screen are all stored: sets, protein, mobility, warm-up sets.
- The big tick marks every set, also when some were ticked before, and takes a mistake back.
- An iPhone can end the storage of an app it holds in the background. Taps were then lost until the app was opened again. The app now notices, loads itself again once, and says so if that does not help. The rest timer keeps running.

**A trained day stays as it was trained**

- Finish writes down the exercises with their sets. A check-in, an injury, a trip or a healed area logged later is for the next days: it no longer hides, renames or recounts what was done.
- Pausing the plan from a day already trained keeps that session on the day and in the week. The pause itself is the same as before.
- Halfway through, every set done stays with its exercise. What the day no longer asks for is under "Done earlier". When the day says stop, what was done can still be finished as it is.
- Reopen shows the same list again. A new check-in, type, second session or time chosen after that is followed for what is still to do.

**Putting a past day right**

- Today, a day in "Last 14 days", "Sets and weights": every exercise of that day, to tap the sets done and type the weights used.

**Data**

- New optional fields on a day only: `typed` (weights being typed) and `trained` (the exercises behind the ticks). No table or version change, nothing old is rewritten, and backups carry them.
- Days finished before this keep reading as they did.

## Two sessions in one day, and short days

Both are choices for one day. A day where neither is used is exactly the plan as before: the golden fingerprints did not change.

**Two sessions, mixed into one**

- Train has "Second session", and every day ahead in This week has "Add a second session". It lists the sessions still to do this week, best partner first, with the minutes, the days that follow, what no longer fits, any warning (legs two days running, two heavy sessions, a seventh lifting day) and, with the recovery module on, what it does for the week's goal.
- When a session of the week is lost and today is a Full day with good energy, a card offers today's session and the lost one together. It can be dismissed.
- The two become one list: big lifts first, small exercises for different muscles in pairs that share a rest, an exercise in both sessions done once. The standard mix is about 90 minutes, a little longer only when that closes the week, and keeps what the week still needs first; "All" gives both in full.
- Both count: This week, Goal Guardian (sets, days, consistency), the weekly review, trophies, readiness (hard leg days) and the Ask Claude pack. A second session trained on a past day can be added from Today, and taken back off.

**Short on time**

- "Short on time" asks for 20, 30 or 45 minutes (45, 60 or 75 for two sessions) and shows what to do first: a test or physio rows, the heavy lifts in a Strength block, then what the week still needs most per minute.
- Up to 30 minutes it also shows an interval circuit on the same muscles with light weights, with a clock for each round. A round counts as half a set in the weekly numbers (a cautious heuristic). No circuit on Light or Recovery days, during a recovery block, or when too few stations suit an injury or the day's pain answers.
- Each version shows what it leaves out and, with the recovery module on, what it does for the week's goal. "Full session" goes back at any time; sets already ticked always stay.

**Data**

- New optional fields only (`sessionCode2`, `fit`, `exact` and `before` on a day, `extra` on a week swap). No table or version change, nothing old is rewritten, and backups carry them as they are.
- On a day with two sessions or a short one, sets are saved one by one: Finish asks whether the exercises left unticked were done. Other days finish as before.
- The effort of such a day does not move the readiness thresholds, since it says little about a usual session.
- Goal Guardian now always measures a week against the plan's own six sessions. Before, dropping a session while rearranging the week also lowered the target.

**Fixes**

- Leaving a past day could show "Something went wrong" in browsers where scrolling returns a promise.
- In a week with a second session, the Friday and Saturday cardio lines name the session that is really on Saturday.

## Pick today's session; a slid week stays right

- A session done on another day of the week counts as done: it is never offered again as missed. The offer now suggests the session really missed.
- Train has "Pick another session" (and "Rearrange" on This week). It lists every session still to do this week, plus rest. Each choice shows the days that follow, what no longer fits, any warning (legs two days running, a seventh lifting day) and, with the recovery module on, whether every goal muscle still gets its weekly sets. One tap saves it; "Undo the last change to this week" goes back.
- The rest of the week is arranged by the same rules as the missed-session offer: heavy sessions first, never two leg days in a row, Sunday rest. A day left free takes back a session dropped earlier in the week.
- Rearranging keeps the days already gone, so a done session stays where it was done. This week shows each past day as done, "done Tue" (moved) or missed, and what was skipped.
- Goal Guardian counts a moved session where it was done, not as a miss.
- Test fixture: the simulated history now draws its accept-the-offer number every day. Golden fingerprints regenerated after checking, on one frozen history, that only the missed-session offer changed (15 of 621 days, each a session already done or a free day refilled).

## Fixes: pop-up sheets, missed sessions

- Pop-up sheets (session type, check-ins, finish session and others) open above the whole screen again. The screens' entrance animation had trapped them under the header, so the top choices could not be tapped.
- A heavy session missed earlier in the week now has its own card at the top of Train ("BLADES today?") for as long as it can be done. Closing the card on Today, or other cards taking its place there, no longer hides it.

## Fill in a past day

- Tap any day in the Last 14 days strip on Today to open it. You can add steps, mobility, cardio, weigh-in, habits, the daily code and the morning check-in for that day, and tick a session you trained but forgot to finish. Arrows move day by day; Back to today returns.
- Today shows a "Steps not logged" card when a day in the last week has no steps, with one button per day. It can be dismissed.
- Everything recalculates from the saved entries, so the strip, habit scores and averages update as soon as a day is filled in. A session ticked afterwards is marked done; no weights are invented for it.
- The build now minifies with Terser, set never to generate a short name that the privacy scan rejects.

## Injury and recovery module (feature branch, off by default)

- One switch in Settings; off gives the original plan exactly, proven by a fingerprint of every plan day taken before any change.
- Database version 2 adds new tables only; nothing existing is renamed, dropped or retyped. Old backups restore cleanly.
- Goal Guardian, injury log with daily check-ins, exercise tags, a symptom-driven adaptation engine with red flags and clinician restrictions on top, wellness and recovery blocks, Today banner and weekly review, prevention (warm-ups, load prompts, patterns, body map), rehab and return (physio prescriptions, conservative retest, clinician PDF), life context (Smart travel, gym profiles), mind and body (measurements, local-only photos, mindset, protein and calories mode).
- The Recover screen loads as its own file, only when opened.

## The Greek touch

- Two worlds, as in the story the look draws on: a Spartan's Greek past carried into the Norse North.
- Greek key (meander) everywhere it frames: a thin frieze under the header, and the dividers now set the name in runes (ᚱᚨᚷᚾᚨᚱᛟᚲ, Ragnarok in Elder Futhark) between two Greek key bands.
- Panels have Greek fret corners in gold leaf instead of plain brackets.
- A gold laurel wreath, the Greek prize for victory, around the Omega on the welcome and lock screens, and on every earned trophy and personal record.
- The Mind tab opens under the Delphic maxim ΓΝΩΘΙ ΣΕΑΥΤΟΝ, "know thyself", set in GFS Didot (Greek Font Society, open font licence, Greek letters only, about 7 KB).
- The fjord painting now has weathered Doric columns on the shore: two standing under a broken entablature, one snapped, one fallen drum, lit by the ember glow.
- All drawn from scratch; no game artwork, logos or names used.

## Forged iron: the Norse look

- A dark Norse look in the spirit of the old-gods era of the war-god games, drawn from scratch: no game names, logos, characters or artwork are used.
- Warm soot and carved stone instead of cool slate, with a light film grain. Blood red is the one accent for actions and the emblem, gold only as trim. The five meaning colours (frost, ember, gold, moss, ash) keep their roles, so readiness, pillars and seasons read exactly as before.
- Panels are framed like carved stone with small gold corner brackets. Section titles carry a rune in a diamond and a gold rule. Inputs, steppers and set tiles are recessed; buttons are forged, with a short press.
- Readiness shows as a rune stone glowing in its colour (icon, word and colour, never colour alone). The session name sits on a dark banner lit by its tone.
- Welcome and lock screens: an original painted fjord at dusk, the Omega over the horizon, embers rising (hidden when Reduce Motion is on). The same landscape sits dimly behind every screen.
- Screens settle in with a short rise; the active tab is marked in blood red with a gold diamond.
- Easier to use: the Ask Claude button is now a small round button that covers far less of the screen; switching tabs opens the new tab at its top; disabled buttons look clearly disabled.
- Text contrast checked against WCAG AA (body text 7:1 and up, buttons 4.5:1 and up).
- Art is generated by `npm run art` (seeded, about 16 KB) and cached for offline use like the rest of the app. App icons redrawn on the warm stone.

## Kilos and pounds

- A **kg | lb** switch in the header, on every screen, one tap. It is also in Settings → Gym and on the first setup screen.
- Everything is still stored in kilos; only what is shown and typed changes, so no data moves and switching back gives the same numbers.
- In pounds, loads round to plates you can actually load: 5 lb steps on barbells, cables and machines, 2.5 lb for added load on a belt, 10 lb on the sled, dumbbells at 2.5 or 5 lb (setting). A clean W5 offers +5 lb instead of +2.5 kg.
- Converted: Train loads and badges, why-this-load text, the weigh-in, rep max and body forms, standards and their targets, Stats charts and records, trophies, insights, the weekly review, calorie trend reasons and the Ask Claude context pack.
- Height and waist stay in centimetres.
- Tests: unit conversion and plate rounding (6 unit tests), and two browser tests (switch converts live; setup in pounds stores kilos).

## Emblem: rustic Omega

- At the owner's request the emblem is now a rustic Omega: chiseled, forged ember-red iron with hammered facets, an embossed bevel, dents, grain and cracks glowing like hot iron, on dark stone with an ember glow. It replaces the axe and blades.
- An original drawing of the Greek letter, not a copy of any game logo. Header mark, favicon and the 180, 192 and 512 px icons regenerated with `npm run icons`.

## M8: Ask Claude, polish, accessibility, README

- Ask Claude: quick prompts or free text, a compact plain-text context pack (safety line first, profile from the phone), copied to the clipboard, then claude.ai opens. Nothing is sent by the app.
- Accessibility: labels on every control, icon plus word for every session type, 44 px tap targets, reduced motion, no horizontal scroll (checked by a browser test on each screen).
- A label wrapping button groups named only the first button; fixed with a group field.
- Light days with back pain apply the stricter of the two load rules once (60% of usual), not both.
- README: deploy, private repository and token, iPhone install, restore.
- Browser tests on an iPhone-sized viewport: setup, Full / Light / Recovery check-ins, set and weight logging with clean or hard, finishing with feedback, Ask Claude clipboard, offline start, robots and manifest.

## M7: storage, backup, export, PIN

- IndexedDB through Dexie; every record has `updatedAt`; deletes are soft so restores never bring them back.
- Automatic backup to `backup/latest.json` (2 minutes after a change, on open after 12 hours, on close with pending changes), monthly copy, restore with per-record merge, export and import JSON.
- A change during an upload now gets its own upload right after (found by the backup test).
- Optional 4-digit PIN, PBKDF2-hashed, asked on open and after 5 minutes away.
- Tests: acceptance 16 (mocked GitHub API) and 17 (build scan, also run in the deploy workflow).

## M6: Log and Stats

- Log: activity (several cardio entries a day), sleep for any past day, rep max with "Due" highlighting, body with photos, standards; every history list edits and deletes.
- Stats: road progress, weight 7-day average against the plan line with phase bands, body fat and lean mass with FFMI, e1RM per lift, working weight per exercise, records, standards, check-in heatmap, habits by season, sleep, activity, readiness against the session served, trophies.

## M5: Mind

- Season card with the "When X, I do Y" line, every active habit with this week's dots, the road, the practice ladder, the reference cards.
- Sunday review with the week's stats, the engine's suggestion and "Copy my week for Claude"; season scores with the under-6 flag.

## M4: Today and Train

- Today: position line, check-in with the badge and one-line reason, tasks with inline inputs (steps ring, weigh-in, waist, cardio, mobility, daily code), eat today, up to 3 insight cards, 14-day streak.
- Train: session-type badge with "Use the full session anyway", block card, the session with pre-filled weights, up / hold / down badges with reasons, set dots that start the rest timer, clean or hard, finish with RPE and main-lift feel, cardio and mobility with a log button, travel mode, pause plan, the week, the next block.

## M3: readiness and the intelligence layer

- Readiness score with every deduction from 5.3, personal 28-day baselines after 14 days, and a bounded calibration (plus or minus 5, one point a week, after 8 weeks, resettable).
- Pain rules override the score: Recovery, Upper only, Spine-sparing, Knee-sparing. Overrides never go above what a pain rule allows. Doctor or osteopath card after two days of back pain 5+ or pain down the leg.
- Session feedback loop: easy twice +2.5% e1RM, hard twice -2.5%, RPE 9+ on a Full day starts the next session of that type at Moderate loads.
- Missed heavy day offers that slide the week (never two leg days in a row, max 6 lifting days in 7), early reload, sleep pattern, steps, cardio balance, look-ahead, plateau, clean-W5 +2.5 kg, 14-day calorie trend, habit adherence and the no-stacking rule.
- Insight cards ranked: safety, session, nutrition, habits.
- Tests: acceptance 7 to 11, 12a, 13; 5.3b items 2, 3 (bounds), 4 and 7.

## M2: plan engine

- Plan data from the brief (36 blocks, 20 seasons, both templates, rotations), extracted verbatim. Static "about X kg" load notes removed because they reveal the benchmarks; percentages kept.
- Position with pauses (the map slides), week types and RIR, yearly main-lift rotation, accessory rotation, phase and week modifiers.
- Suggested loads: percentage tables, load for target, weighted pull-up from bodyweight, variations from 90% of the previous lift.
- Daily task schedule for training and mind, block-start tasks, rep-max tests.
- Tests: acceptance 1 to 6, 12, 14, 15. Test 12 runs on neutral numbers in the repository and on the real numbers from a local, git-ignored fixture.

## M1: setup

- Hosting copied from the existing app repository: GitHub Pages from an Actions workflow on every push to `main`, with tests, build and the privacy scan added.
- Vite, React, TypeScript with pinned versions. Original emblem (bearded axe, two curved blades, a chain) rendered to the PWA icons.
- Manifest, service worker with a build-time precache list, `noindex`, `robots.txt`, Content-Security-Policy.
