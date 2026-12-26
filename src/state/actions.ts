import { db } from '../db/db';
import { loadData, newId, now, patchDay, put, remove, setTask } from '../db/store';
import { codeOf, serveSession } from '../engine/compose';
import { addDays, startOfWeek } from '../engine/dates';
import { epley } from '../engine/formulas';
import type { InsightAction } from '../engine/insights';
import type { CardioType, Checkin, Data, DayRecord, Feel, Fit, Mark, ReadinessSnapshot, SessionType } from '../engine/model';
import type { PlannedExercise, SessionPlan } from '../engine/session';
import { byTicks, doneRows, finishedRecord, loggedOn, rowsAfterwards, secondPatch, setsSoFar, spelledOut } from '../engine/record';
import { extrasFor, pairName, scheduledCode, scheduledExtra, swapFor, weekPair, type WeekChoice } from '../engine/schedule';
import { computeDay, type DayView } from '../engine/today';
import type { ISODate, LiftKey, SessionCode } from '../plan/types';
import { DAILY_CODE, PLAN_START } from '../plan';
import { toast } from './hooks';

export async function saveCheckin(date: ISODate, c: Checkin): Promise<void> {
  await patchDay(date, { checkin: c, override: null });
}

export async function setOverride(date: ISODate, type: SessionType | null): Promise<void> {
  await patchDay(date, { override: type });
}

/** Keep the stored readiness snapshot in step with the engine, for history and charts. */
export async function syncReadiness(view: DayView): Promise<void> {
  const d = view.decision;
  if (!d.readiness) return;
  const snap: ReadinessSnapshot = { score: d.readiness.score, type: d.type, reasons: [d.reason], overridden: d.overridden };
  const prev = (await db.days.get(view.date))?.readiness;
  if (prev && prev.score === snap.score && prev.type === snap.type && prev.overridden === snap.overridden && prev.reasons[0] === snap.reasons[0]) return;
  await patchDay(view.date, { readiness: snap });
}

export const toggleTask = (date: ISODate, id: string, done: boolean) => setTask(date, id, done);

export async function setSteps(date: ISODate, steps: number | undefined): Promise<void> {
  await patchDay(date, { steps });
}

export async function setMobility(date: ISODate, minutes: number | undefined): Promise<void> {
  await patchDay(date, { mobilityMin: minutes });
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

export async function tickSet(date: ISODate, key: string, count: number): Promise<void> {
  await patchDay(date, (d) => ({ session: { ...(d.session ?? {}), [key]: count } }));
}

/** A circuit round: the same count on every station. */
export async function tickRounds(date: ISODate, keys: string[], rounds: number): Promise<void> {
  await patchDay(date, (d) => ({ session: { ...(d.session ?? {}), ...Object.fromEntries(keys.map((k) => [k, rounds])) } }));
}

/** Ticking an exercise saves the weight used (pre-filled with the suggestion). */
export async function logExercise(date: ISODate, ex: PlannedExercise, kg: number, mark: Mark | null = null, assumed = false): Promise<void> {
  const existing = (await db.weights.where('date').equals(date).toArray()).find((w) => !w.deleted && w.exercise === ex.name);
  await put('weights', { ...(existing ?? { id: newId() }), date, exercise: ex.name, kg, mark, lift: ex.lift, reps: ex.repsTop ?? undefined, sets: ex.sets, assumed, deleted: false });
}

export async function unlogExercise(date: ISODate, name: string): Promise<void> {
  const existing = (await db.weights.where('date').equals(date).toArray()).find((w) => !w.deleted && w.exercise === name);
  if (existing) await remove('weights', existing.id);
}

export async function markExercise(date: ISODate, name: string, mark: Mark | null): Promise<void> {
  const existing = (await db.weights.where('date').equals(date).toArray()).find((w) => !w.deleted && w.exercise === name);
  if (existing) await put('weights', { ...existing, mark });
}

/** Untouched exercises get the suggested weight, as an assumption. */
async function assumeWeights(date: ISODate, rows: PlannedExercise[]): Promise<void> {
  const logged = new Set((await db.weights.where('date').equals(date).toArray()).filter((w) => !w.deleted).map((w) => w.exercise));
  for (const ex of rows) {
    if (ex.role === 'test' || logged.has(ex.name) || ex.load?.kg == null) continue;
    await logExercise(date, ex, ex.load.kg, null, true);
  }
}

/** The day's record and what was logged on it, straight from the database: the screen may be a tick behind. */
async function dayNow(date: ISODate) {
  const [day, weights, maxes] = await Promise.all([db.days.get(date), db.weights.where('date').equals(date).toArray(), db.maxes.where('date').equals(date).toArray()]);
  return { day, log: loggedOn(date, { weights, maxes }) };
}

/**
 * Finish: session done, feedback saved, untouched exercises assumed done at the suggestion. With two sessions, or
 * one fitted to the time, the sets are written down one by one instead: `rest` says whether rows left blank were done.
 */
export async function finishSession(date: ISODate, plan: SessionPlan, view: DayView, rpe: number | undefined, lifts: Partial<Record<LiftKey, Feel>>, rest = true): Promise<void> {
  const d = view.decision;
  const readiness: ReadinessSnapshot | undefined = d.readiness ? { score: d.readiness.score, type: d.type, reasons: [d.reason], overridden: d.overridden } : undefined;
  if (byTicks(plan)) {
    const { day, log } = await dayNow(date);
    const rows = doneRows(plan, day, log, rest);
    await assumeWeights(date, rows.map(({ e, sets }) => ({ ...e, sets })));
    // After a second session the answers add to the first one's.
    await patchDay(date, (prev) => ({
      sessionDone: true,
      ...finishedRecord(plan, prev, rows),
      feedback: { rpe: rpe ?? (prev.sessionDone ? prev.feedback?.rpe : undefined), lifts: { ...(prev.sessionDone ? prev.feedback?.lifts : {}), ...lifts } },
      ...(readiness ? { readiness } : {}),
    }));
  } else {
    await assumeWeights(date, plan.exercises);
    await patchDay(date, (prev) => ({ sessionDone: true, sessionCode: plan.code, feedback: { rpe, lifts }, ...(prev.fit ? { fit: null } : {}), ...(readiness ? { readiness } : {}) }));
  }
  toast('Session saved');
}

/** A past session ticked off afterwards: marked done, with no weights or feedback invented. */
export async function markSessionDone(date: ISODate, code: SessionCode): Promise<void> {
  await patchDay(date, { sessionDone: true, sessionCode: code });
}

/** The same for a past day with two sessions, or a short one: written down set by set. `did`: which of the two were done. */
export async function markFittedDone(date: ISODate, plan: SessionPlan, did: SessionCode[]): Promise<void> {
  const { day, log } = await dayNow(date);
  await patchDay(date, (prev) => ({ sessionDone: true, ...finishedRecord(plan, prev, rowsAfterwards(plan, day, log, did), did) }));
}

export async function reopenSession(date: ISODate): Promise<void> {
  await patchDay(date, (d) => ({ sessionDone: false, ...(d.exact ? { exact: false, sessionCode2: null } : {}) }));
}

// ---------------------------------------------------------------- two sessions, or a short one

const minutesWord = (min: number, style: Fit['style']) => (style === 'hiit' ? `${min} min circuit` : `${min} min session`);

/** The time there is today, or null for the session as planned. Sets already done take none of it. */
export async function chooseTime(date: ISODate, view: DayView, choice: Pick<Fit, 'min' | 'style'> | null): Promise<void> {
  const { day, log } = await dayNow(date);
  const had = setsSoFar(view.session, day, log);
  await patchDay(date, { fit: choice ? { ...choice, ...(Object.keys(had).length ? { had } : {}) } : null });
  toast(choice?.min != null ? `${minutesWord(choice.min, choice.style)} ready` : 'Back to the full session');
}

/** A second session on a day of this week, another one instead, or none again. */
export async function chooseSecond(on: ISODate, choice: WeekChoice, view: DayView): Promise<void> {
  if (on === view.date) {
    const { day, log } = await dayNow(on);
    const patch = secondPatch(view.session, day, log, choice.second);
    if (Object.keys(patch).length) await patchDay(on, patch);
  }
  await saveWeek(view.date, choice, choice.second ? `${choice.code} and ${choice.second}` : `Only ${choice.code}`);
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
  const session = { ...first };
  for (const e of both.exercises) if (codeOf(e.key) === second) session[e.key] = e.sets;
  await patchDay(date, { session, exact: true, sessionCode: code, sessionCode2: second, before: { session: day.session, exact: day.exact, fit: day.fit } });
  const week = startOfWeek(date) === startOfWeek(today) ? weekPair(date, second, today, data, PLAN_START) : null;
  if (week) await saveWeek(today, week, `${week.code} and ${second}`);
  toast(`${second} added`);
}

/** Takes a second session added afterwards back off a past day: the day is again exactly as it was. */
export async function removePastSecond(date: ISODate, today: ISODate): Promise<void> {
  const day = await db.days.get(date);
  if (!day?.before) return;
  await patchDay(date, { session: day.before.session, exact: day.before.exact, fit: day.before.fit, sessionCode2: null, before: null });
  const data = await loadData();
  const week = swapFor(startOfWeek(date), data)?.extra?.[date] ? weekPair(date, null, today, data, PLAN_START) : null;
  if (week) await saveWeek(today, week, `Only ${week.code}`);
  toast(`${day.sessionCode2} removed`);
}

export async function setTravel(date: ISODate, on: boolean): Promise<void> {
  await patchDay(date, { travelMode: on });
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
    const patch = secondPatch(computeDay(d, before, new Date(`${d}T08:00:00`)).session, day, loggedOn(d, before), now ?? undefined);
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
