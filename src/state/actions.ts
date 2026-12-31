import { db } from '../db/db';
import { atomic, loadData, newId, now, patchDay, put, remove, setTask } from '../db/store';
import { codeOf, serveSession } from '../engine/compose';
import { addDays, startOfWeek } from '../engine/dates';
import { epley } from '../engine/formulas';
import type { InsightAction } from '../engine/insights';
import type { CardioType, Checkin, Data, DayRecord, Feel, Fit, Mark, ReadinessSnapshot, SessionType, WorkingWeight } from '../engine/model';
import { pairPatch } from '../engine/options';
import type { PlannedExercise, SessionPlan } from '../engine/session';
import { backInPlace, byTicks, doneRows, finishedRecord, isCounted, loggedOn, rowsAfterwards, setsSoFar, spelledOut, type DoneRow } from '../engine/record';
import { extrasFor, pairName, scheduledCode, scheduledExtra, swapFor, weekPair, withChoice, type WeekChoice } from '../engine/schedule';
import { computeDay, wholeDay, type DayView } from '../engine/today';
import { listOf, replanned, tickedAs, trainedAs, typeOn } from '../engine/trained';
import type { ISODate, LiftKey, SessionCode } from '../plan/types';
import { DAILY_CODE, PLAN_START } from '../plan';
import { takesLoad } from '../plan/exercises';
import { toast } from './hooks';

export async function saveCheckin(date: ISODate, c: Checkin): Promise<void> {
  const data = await loadData();
  const day = data.days.get(date);
  // The first check-in of a day already trained, on a phone that did not write its list down yet: that comes first.
  const list = day?.sessionDone && !listOf(day) && !day.checkin ? trainedAs(wholeDay(computeDay(date, data, new Date(`${date}T12:00:00`)), data)) : {};
  await patchDay(date, (d) => ({ checkin: c, override: null, ...replanned(d), ...list }));
}

export async function setOverride(date: ISODate, type: SessionType | null): Promise<void> {
  await patchDay(date, (d) => ({ override: type, ...replanned(d) }));
}

/** Keep the stored readiness snapshot in step with the engine, for history and charts. */
export async function syncReadiness(view: DayView): Promise<void> {
  const d = view.decision;
  if (!d.readiness) return;
  const day = await db.days.get(view.date);
  const snap: ReadinessSnapshot = { score: d.readiness.score, type: typeOn(day, view.code, d.type), reasons: [d.reason], overridden: d.overridden };
  const prev = day?.readiness;
  if (prev && prev.score === snap.score && prev.type === snap.type && prev.overridden === snap.overridden && prev.reasons[0] === snap.reasons[0]) return;
  await patchDay(view.date, { readiness: snap });
}

export const toggleTask = (date: ISODate, id: string, done: boolean) => setTask(date, id, done);

export async function setSteps(date: ISODate, steps: number | undefined): Promise<void> {
  await patchDay(date, { steps });
}

/** Adds to what is stored, not to what the screen shows: two quick taps are both counted. */
export async function addMobility(date: ISODate, minutes: number): Promise<void> {
  await patchDay(date, (d) => ({ mobilityMin: (d.mobilityMin ?? 0) + minutes }));
}

export async function toggleCode(date: ISODate, i: number): Promise<void> {
  await patchDay(date, (d) => {
    const code = [...(d.code ?? DAILY_CODE.map(() => false))];
    code[i] = !code[i];
    return { code };
  });
}

/** Today's weigh-in or waist: one body row per day, updated in place. */
export async function logBodyToday(date: ISODate, patch: { weightKg?: number; waistCm?: number }): Promise<void> {
  const rows = await db.body.where('date').equals(date).toArray();
  const row = rows.find((r) => !r.deleted && !r.bodyFatPct && !r.photoIds?.length);
  await put('body', { ...(row ?? { id: newId(), date }), ...patch });
}

export async function logCardio(date: ISODate, type: CardioType, minutes: number, feel: 'easy' | 'moderate' | 'hard' = 'easy', avgHr?: number): Promise<void> {
  await put('cardio', { id: newId(), date, type, minutes, feel, avgHr });
}

// ---------------------------------------------------------------- the session

/**
 * Sets ticked of an exercise. Back to none on a day still open leaves the row as if it was never touched; on a finished
 * one it says none was done. A second session added afterwards can be removed again: a correction to the first one stays.
 * `ex`: the exercise behind the key, kept with the tick.
 */
export const tickSet = (date: ISODate, key: string, count: number, ex?: PlannedExercise): Promise<DayRecord> =>
  patchDay(date, (d) => {
    const write = (ticks: Record<string, number> | undefined) => {
      const out = { ...(ticks ?? {}), [key]: count };
      if (!count && !d.sessionDone) delete out[key];
      return out;
    };
    return { session: write(d.session), ...(count && ex ? tickedAs(d, ex) : {}), ...(d.before && codeOf(key) !== d.sessionCode2 ? { before: { ...d.before, session: write(d.before.session) } } : {}) };
  });

/** A circuit round: the same count on every station. */
export async function tickRounds(date: ISODate, keys: string[], rounds: number): Promise<void> {
  await patchDay(date, (d) => ({ session: { ...(d.session ?? {}), ...Object.fromEntries(keys.map((k) => [k, rounds])) } }));
}

/** The entries for an exercise on a date, the newest edit first, ones taken back included. */
const entriesOf = async (date: ISODate, name: string): Promise<WorkingWeight[]> =>
  (await db.weights.where('date').equals(date).toArray()).filter((w) => w.exercise === name).sort((a, b) => b.updatedAt - a.updatedAt);
const weightOf = async (date: ISODate, name: string): Promise<WorkingWeight | undefined> => (await entriesOf(date, name)).find((w) => !w.deleted);

/** The weight used for an exercise on a date: one entry, updated in place, also after it was taken back. Clean or Hard stays. */
export const logExercise = (date: ISODate, ex: PlannedExercise, kg: number, assumed = false): Promise<void> =>
  atomic(['weights'], async () => {
    const all = await entriesOf(date, ex.name);
    const row = all.find((w) => !w.deleted) ?? all[0];
    await put('weights', { ...(row ?? { id: newId() }), date, exercise: ex.name, kg, mark: assumed ? null : row?.mark ?? null, lift: ex.lift, reps: ex.repsTop ?? undefined, sets: ex.sets, assumed, deleted: false });
  });

export const unlogExercise = (date: ISODate, name: string): Promise<void> =>
  atomic(['weights'], async () => {
    for (const row of await entriesOf(date, name)) if (!row.deleted) await remove('weights', row.id);
  });

export const markExercise = (date: ISODate, name: string, mark: Mark | null): Promise<void> =>
  atomic(['weights'], async () => {
    const row = await weightOf(date, name);
    if (row) await put('weights', { ...row, mark });
  });

const typedWith = (name: string, kg: number | undefined) => (d: DayRecord): Partial<DayRecord> => {
  const typed = { ...(d.typed ?? {}) };
  if (kg == null) delete typed[name];
  else typed[name] = kg;
  return { typed };
};

/**
 * Sets done of an exercise, and with them the weight in its field (`kg`), in one step: ticks and weight always tell the
 * same story. All sets log it, on a finished day any set does; none takes it back, but the field keeps showing it.
 */
export const tickExercise = (date: ISODate, ex: PlannedExercise, sets: number, kg?: number): Promise<void> =>
  atomic(['days', 'weights'], async () => {
    const day = await tickSet(date, ex.key, sets, ex);
    const row = await weightOf(date, ex.name);
    if (sets) {
      if (kg != null && (!row || row.assumed) && isCounted(day, ex)) await logExercise(date, ex, kg);
    } else if (row) {
      if (!row.assumed && day.typed?.[ex.name] !== row.kg) await patchDay(date, typedWith(ex.name, row.kg));
      await unlogExercise(date, ex.name);
    }
  });

/**
 * The weight typed for an exercise. Kept with the day at once, whether its sets are ticked before or after; it goes into
 * the log when the exercise is done, straight away when it already is. None: back to nothing typed.
 */
export const keepWeight = (date: ISODate, ex: PlannedExercise, kg: number | undefined): Promise<void> =>
  atomic(['days', 'weights'], async () => {
    const day = await patchDay(date, typedWith(ex.name, kg));
    if (kg == null) await unlogExercise(date, ex.name);
    else if (isCounted(day, ex) || (await weightOf(date, ex.name))) await logExercise(date, ex, kg);
  });

/** Weights for exercises done but not logged yet: the one typed, or else (`assume`) the suggestion, marked as an assumption. */
async function fillWeights(date: ISODate, rows: PlannedExercise[], assume = true): Promise<void> {
  const typed = (await db.days.get(date))?.typed ?? {};
  for (const ex of rows) {
    if (ex.role === 'test' || (await weightOf(date, ex.name))) continue;
    const kg = takesLoad(ex.equipment) ? typed[ex.name] : undefined;
    if (kg != null) await logExercise(date, ex, kg);
    else if (assume && ex.load?.kg != null) await logExercise(date, ex, ex.load.kg, true);
  }
}

const withSets = (rows: DoneRow[]): PlannedExercise[] => rows.map(({ e, sets }) => ({ ...e, sets }));

/** The day's record and what was logged on it, straight from the database: the screen may be a tick behind. */
async function dayNow(date: ISODate) {
  const [day, weights, maxes] = await Promise.all([db.days.get(date), db.weights.where('date').equals(date).toArray(), db.maxes.where('date').equals(date).toArray()]);
  return { day, log: loggedOn(date, { weights, maxes }) };
}

/**
 * Finish: session done, feedback saved, untouched exercises assumed done at the suggestion. With two sessions, or
 * one fitted to the time, the sets are written down one by one instead: `rest` says whether rows left blank were done,
 * `did` which of the two sessions count (left out: every one that was trained). All of it is saved, or none of it.
 */
export async function finishSession(date: ISODate, plan: SessionPlan, view: DayView, rpe: number | undefined, lifts: Partial<Record<LiftKey, Feel>>, rest = true, did?: SessionCode[]): Promise<void> {
  const d = view.decision;
  const readiness: ReadinessSnapshot | undefined = d.readiness ? { score: d.readiness.score, type: d.type, reasons: [d.reason], overridden: d.overridden } : undefined;
  await atomic(['days', 'weights', 'maxes'], async () => {
    if (byTicks(plan)) {
      const { day, log } = await dayNow(date);
      const rows = doneRows(plan, day, log, rest);
      await fillWeights(date, withSets(rows));
      // After a second session the answers add to the first one's.
      await patchDay(date, (prev) => ({
        sessionDone: true,
        ...finishedRecord(plan, prev, rows, did),
        feedback: { rpe: rpe ?? (prev.sessionDone ? prev.feedback?.rpe : undefined), lifts: { ...(prev.sessionDone ? prev.feedback?.lifts : {}), ...lifts } },
        ...(readiness ? { readiness } : {}),
      }));
    } else {
      await fillWeights(date, plan.exercises);
      await patchDay(date, (prev) => ({ sessionDone: true, sessionCode: plan.code, ...trainedAs(plan, prev), feedback: { rpe, lifts }, ...(prev.fit ? { fit: null } : {}), ...(readiness ? { readiness } : {}) }));
    }
  });
  toast('Session saved');
}

/** A past session ticked off afterwards: marked done, with no weights or feedback invented. Weights typed on the day are logged. */
export const markSessionDone = (date: ISODate, code: SessionCode, plan?: SessionPlan): Promise<void> =>
  atomic(['days', 'weights'], async () => {
    if (plan) await fillWeights(date, plan.exercises, false);
    await patchDay(date, (prev) => ({ sessionDone: true, sessionCode: code, ...(plan ? trainedAs(plan, prev) : {}) }));
  });

/** The same for a past day with two sessions, or a short one: written down set by set. `did`: which of the two were done. */
export const markFittedDone = (date: ISODate, plan: SessionPlan, did: SessionCode[]): Promise<void> =>
  atomic(['days', 'weights', 'maxes'], async () => {
    const { day, log } = await dayNow(date);
    const rows = rowsAfterwards(plan, day, log, did);
    await fillWeights(date, withSets(rows), false);
    await patchDay(date, (prev) => ({ sessionDone: true, ...finishedRecord(plan, prev, rows, did) }));
  });

export async function reopenSession(date: ISODate): Promise<void> {
  await patchDay(date, (d) => ({ sessionDone: false, ...(d.exact ? { exact: false, sessionCode2: null } : {}) }));
}

// ---------------------------------------------------------------- two sessions, or a short one

const minutesWord = (min: number, style: Fit['style']) => (style === 'hiit' ? `${min} min circuit` : `${min} min session`);

/** The time there is today, or null for the session as planned. Sets already done take none of it. */
export async function chooseTime(date: ISODate, view: DayView, choice: Pick<Fit, 'min' | 'style'> | null): Promise<void> {
  const { day, log } = await dayNow(date);
  const had = setsSoFar(view.session, day, log);
  await patchDay(date, (d) => ({ fit: choice ? { ...choice, ...(Object.keys(had).length ? { had } : {}) } : null, ...replanned(d) }));
  toast(choice?.min != null ? `${minutesWord(choice.min, choice.style)} ready` : 'Back to the full session');
}

/** A second session on a day of this week, another one instead, or none again. */
export async function chooseSecond(on: ISODate, choice: WeekChoice, view: DayView): Promise<void> {
  const data = await loadData();
  const patch = on === view.date ? pairPatch(on, view.session, data, withChoice(data, view.date, choice), choice.second) : {};
  await atomic(['days', 'plan'], async () => {
    if (Object.keys(patch).length) await patchDay(on, patch);
    await saveWeek(view.date, choice, choice.second ? `${choice.code} and ${choice.second}` : `Only ${choice.code}`);
  });
  toast(choice.second && choice.code ? `${pairName(choice.code, choice.second)} set` : `Only ${choice.code} again`);
}

/** A second session trained on a day already gone: both written down set by set, no weights invented, and no longer planned later this week. */
export async function addPastSecond(date: ISODate, second: SessionCode, past: DayView, today: ISODate): Promise<void> {
  const data = await loadData();
  const day = data.days.get(date);
  const code = day?.sessionCode ?? past.code;
  if (!day?.sessionDone || !code) return;
  const own = { date, code, pos: past.pos, mods: past.session.mods, data };
  const first = day.exact ? (day.session ?? {}) : spelledOut(code === past.code ? past.session : serveSession(own), day);
  const both = serveSession({ ...own, extra: second, fit: { min: null, style: 'lifts' }, data: { ...data, days: new Map(data.days).set(date, { ...day, session: first, exact: true }) } });
  const mine = both.exercises.filter((e) => codeOf(e.key) === second);
  // Sets of it that were ticked on the day are the record; with none, all of it was done.
  const session = { ...(backInPlace(mine, { ...day, session: first }).session ?? first) };
  if (!mine.some((e) => session[e.key] > 0)) for (const e of mine) session[e.key] = e.sets;
  // The list of both: the first one's as it was, and the second's.
  const { trained } = trainedAs({ ...both, exercises: [...wholeDay(past, data).exercises, ...mine] }, day);
  const week = startOfWeek(date) === startOfWeek(today) ? weekPair(date, second, today, data, PLAN_START) : null;
  await atomic(['days', 'weights', 'plan'], async () => {
    await patchDay(date, { session, exact: true, sessionCode: code, sessionCode2: second, trained, before: { session: day.session, exact: day.exact, fit: day.fit, trained: day.trained } });
    await fillWeights(date, withSets(mine.map((e) => ({ e, sets: session[e.key] ?? 0 })).filter((r) => r.sets > 0)), false);
    if (week) await saveWeek(today, week, `${week.code} and ${second}`);
  });
  toast(`${second} added`);
}

/** Takes a second session added afterwards back off a past day: the day is again exactly as it was. */
export async function removePastSecond(date: ISODate, today: ISODate): Promise<void> {
  const day = await db.days.get(date);
  if (!day?.before) return;
  await patchDay(date, { ...day.before, sessionCode2: null, before: null });
  const data = await loadData();
  const week = swapFor(startOfWeek(date), data)?.extra?.[date] ? weekPair(date, null, today, data, PLAN_START) : null;
  if (week) await saveWeek(today, week, `Only ${week.code}`);
  toast(`${day.sessionCode2} removed`);
}

export async function setTravel(date: ISODate, on: boolean): Promise<void> {
  await patchDay(date, (d) => ({ travelMode: on, ...replanned(d) }));
}

export async function pausePlan(date: ISODate, days: number): Promise<void> {
  await put('plan', { id: newId(), kind: 'pause', date, days });
  toast(`Plan paused ${days} days. The map slides.`);
}

/** End a pause early: keep only the days already used. */
export async function resumePlan(id: string, start: ISODate, today: ISODate): Promise<void> {
  const used = Math.max(0, Math.round((Date.parse(today) - Date.parse(start)) / 86400000));
  const row = await db.plan.get(id);
  if (!row || row.kind !== 'pause') return;
  if (used === 0) await remove('plan', id);
  else await put('plan', { ...row, days: used });
  toast('Plan resumed');
}

// ---------------------------------------------------------------- the week

/** What the days already gone this week were planned as, so a new swap keeps them (only the latest swap counts). */
function daysGone(weekStart: ISODate, date: ISODate, data: Data): Record<ISODate, SessionCode | null> {
  const out: Record<ISODate, SessionCode | null> = {};
  for (let d = weekStart; d < date; d = addDays(d, 1)) out[d] = scheduledCode(d, data);
  return out;
}

/** The whole week as one swap, second sessions included. */
async function saveWeek(date: ISODate, choice: WeekChoice, reason: string): Promise<void> {
  await put('plan', { id: newId(), kind: 'swap', date, weekStart: startOfWeek(date), map: choice.map, ...(Object.keys(choice.extra).length ? { extra: choice.extra } : {}), reason });
}

/** Today's session picked by hand: the whole week is saved as one swap. */
export async function chooseSession(date: ISODate, choice: WeekChoice): Promise<void> {
  await saveWeek(date, choice, choice.code ? `Chose ${choice.code}` : 'Rest today');
  toast(choice.code ? `${choice.code} today. The week is rearranged.` : 'Rest today. The week is rearranged.');
}

/** Back to the week as it was before its last change. */
export async function undoWeekChange(weekStart: ISODate): Promise<void> {
  const swaps = (await db.plan.toArray()).filter((e) => e.kind === 'swap' && !e.deleted && e.weekStart === weekStart).sort((a, b) => a.updatedAt - b.updatedAt);
  const last = swaps.at(-1);
  if (last?.kind !== 'swap') return;
  const before = await loadData();
  await remove('plan', last.id);
  const after = await loadData();
  // A second session that leaves with the change: what was ticked of it stays, and the length chosen for two goes.
  for (const [d, second] of Object.entries(last.extra ?? {})) {
    const day = before.days.get(d);
    const now = scheduledExtra(d, after);
    if (!day || day.sessionCode2 || now === second) continue;
    const patch = pairPatch(d, computeDay(d, before, new Date(`${d}T08:00:00`)).session, before, after, now ?? undefined);
    if (Object.keys(patch).length) await patchDay(d, patch);
  }
  toast('Last change undone');
}

// ---------------------------------------------------------------- insight cards

export async function dismiss(id: string, date: ISODate): Promise<void> {
  await put('dismissed', { id, date });
}

export async function applyAction(a: InsightAction, date: ISODate): Promise<void> {
  switch (a.kind) {
    case 'applyKcal':
      await put('kcalAdjust', { id: newId(), block: a.block, offsetKcal: a.offset, date, reason: a.reason, sourceId: a.sourceId });
      toast(`${a.offset > 0 ? '+' : ''}${a.offset} kcal applied. Update Yazio.`);
      break;
    case 'startReload':
      await put('plan', { id: newId(), kind: 'reload', date: a.from, until: a.until });
      toast('Reload until Sunday');
      break;
    case 'acceptSwap':
      {
        const data = await loadData();
        const map = { ...daysGone(a.offer.weekStart, date, data), ...a.offer.map };
        const extra = extrasFor(date, data, map);
        await put('plan', { id: newId(), kind: 'swap', date, weekStart: a.offer.weekStart, map, ...(Object.keys(extra).length ? { extra } : {}), reason: `Missed ${a.offer.missed}` });
      }
      toast(`${a.offer.missed} today`);
      break;
    case 'acceptVariant':
      await put('plan', { id: newId(), kind: 'variant', date, slot: a.slot, lift: a.lift, fromBlock: a.fromBlock });
      toast('Variation set for the next block');
      break;
    case 'acceptOffset':
      await put('plan', { id: newId(), kind: 'liftOffset', date, lift: a.lift, kg: a.kg, fromBlock: a.fromBlock });
      toast('+2.5 kg next block');
      break;
    case 'startHabit':
      await dismiss(a.id, date);
      break;
    case 'open':
      window.location.hash = a.href;
      break;
  }
}

// ---------------------------------------------------------------- logs

export async function logMax(date: ISODate, lift: LiftKey, weightKg: number, reps: number, bodyweightKg?: number, source: 'test' | 'benchmark' = 'test', id = newId()): Promise<void> {
  const total = bodyweightKg != null ? weightKg + bodyweightKg : weightKg;
  await put('maxes', { id, date, lift, weightKg, reps, bodyweightKg, e1rm: epley(total, reps), source });
}

export async function saveDayPatch(date: ISODate, patch: Partial<DayRecord>): Promise<void> {
  await patchDay(date, patch);
}

export const yesterday = (d: ISODate) => addDays(d, -1);
export const stamp = () => now();
