// What a day stores when its ticks are the whole record: two sessions, one shortened to the time, or a circuit.
// On every other day finishing works as it always did: rows left blank count as done at the suggestion.
import type { ISODate, LiftKey, SessionCode } from '../plan/types';
import { performedSets } from '../recovery/volume';
import { codeOf, MIX_MIN } from './compose';
import type { Data, DayRecord } from './model';
import { live } from './model';
import { keptKey } from './named';
import type { PlannedExercise, SessionPlan } from './session';

/** Two sessions, a shortened one or a circuit: what was done is written down set by set. */
export const byTicks = (plan: SessionPlan): boolean => !!plan.code2 || plan.minutes != null;

/** What was logged on a date besides ticks: weights by exercise (not the assumed ones), and rep-max tests by lift. */
export interface LoggedOn {
  weights: Set<string>;
  tests: Set<LiftKey>;
}

export function loggedOn(date: ISODate, data: Pick<Data, 'weights' | 'maxes'>): LoggedOn {
  return {
    weights: new Set(live(data.weights).filter((w) => w.date === date && !w.assumed).map((w) => w.exercise)),
    tests: new Set(live(data.maxes).filter((m) => m.date === date && m.source === 'test').map((m) => m.lift)),
  };
}

export interface DoneRow {
  e: PlannedExercise;
  sets: number;
}

/** Sets done for a row so far: its ticks, or all of them once its weight or its test was logged. */
function soFar(e: PlannedExercise, day: DayRecord | undefined, log: LoggedOn): number {
  const ticks = day?.session?.[e.key] ?? 0;
  if (ticks) return ticks;
  return (e.role === 'test' ? !!e.lift && log.tests.has(e.lift) : log.weights.has(e.name)) ? e.sets : 0;
}

/** Rows with something done. `rest`: the rows left blank were done too. */
export function doneRows(plan: SessionPlan, day: DayRecord | undefined, log: LoggedOn, rest = false): DoneRow[] {
  return plan.exercises.map((e) => ({ e, sets: soFar(e, day, log) || (rest && e.role !== 'test' ? e.sets : 0) })).filter((r) => r.sets > 0);
}

/** Exercises with nothing ticked or logged yet. */
export const blankRows = (plan: SessionPlan, day: DayRecord | undefined, log: LoggedOn): PlannedExercise[] =>
  plan.exercises.filter((e) => e.role !== 'test' && !soFar(e, day, log));

/** Sets done so far, per exercise key: what a newly chosen time does not have to cover. */
export const setsSoFar = (plan: SessionPlan, day: DayRecord | undefined, log: LoggedOn): Record<string, number> =>
  Object.fromEntries(doneRows(plan, day, log).map(({ e, sets }) => [e.key, sets]));

/** A day's ticks with these rows written in. Goal sets are kept by name: the week's goal plan may change later, the record must not. */
function written(day: DayRecord | undefined, rows: DoneRow[], byName: (e: PlannedExercise) => boolean = (e) => e.key.startsWith('GOAL:')): Record<string, number> {
  const out = { ...(day?.session ?? {}) };
  for (const { e, sets } of rows) {
    if (!byName(e)) out[e.key] = sets;
    else {
      out[keptKey(e.name)] = sets;
      out[e.key] = 0;
    }
  }
  return out;
}

/** The ticks of a day finished the usual way, spelled out, before a second session joins it. The weekly numbers stay the same. */
export const spelledOut = (plan: SessionPlan, day: DayRecord): Record<string, number> =>
  written(day, plan.exercises.map((e) => ({ e, sets: performedSets(day, e) })).filter((r) => r.sets > 0));

/**
 * What a day stores when a second session joins it, changes (`second`) or leaves (none). What was already done is
 * written down first, set by set, so nothing is lost whichever way the week goes; it takes none of the time left.
 */
export function secondPatch(plan: SessionPlan, day: DayRecord | undefined, log: LoggedOn, second: SessionCode | undefined): Partial<DayRecord> {
  const gone = plan.code2 && plan.code2 !== second ? plan.code2 : null;
  const patch: Partial<DayRecord> = {};
  // What was done of a session that leaves stays, kept by exercise name.
  const kept = gone ? doneRows(plan, day, log).filter(({ e }) => codeOf(e.key) === gone) : [];
  if (day?.sessionDone && !day.exact) Object.assign(patch, { session: spelledOut(plan, day), exact: true });
  else if (kept.length) patch.session = written(day, kept, () => true);
  const now = { ...(day ?? { id: plan.date, updatedAt: 0 }), ...patch };
  const had = second && !day?.sessionDone ? setsSoFar(plan, now, log) : {};
  if (Object.keys(had).length) patch.fit = { min: MIX_MIN[0], style: 'lifts', had };
  else if (day?.fit) patch.fit = null;
  return patch;
}

/** Rows for a day ticked off afterwards. A session named in `did` is what was ticked of it, or all of it when nothing was. */
export function rowsAfterwards(plan: SessionPlan, day: DayRecord | undefined, log: LoggedOn, did: SessionCode[]): DoneRow[] {
  const some = new Map(doneRows(plan, day, log).map((r) => [r.e, r]));
  const started = new Set([...some.keys()].map((e) => codeOf(e.key)));
  const inFull = (e: PlannedExercise) => {
    const c = codeOf(e.key);
    return c ? did.includes(c) && !started.has(c) : !some.size;
  };
  return doneRows(plan, day, log, true).filter(({ e }) => some.has(e) || inFull(e));
}

/** A session of two counts as done from half of its sets. */
export const DONE_SHARE = 0.5;

/** What finishing stores: the sets, and which of the day's sessions count as done (`did`: said outright, for a day gone). */
export function finishedRecord(plan: SessionPlan, day: DayRecord | undefined, rows: DoneRow[], did: SessionCode[] = []): Pick<DayRecord, 'session' | 'sessionCode' | 'sessionCode2' | 'exact'> {
  const share = (c: SessionCode) => {
    const all = plan.exercises.filter((e) => e.role !== 'test' && codeOf(e.key) === c).reduce((n, e) => n + e.sets, 0);
    const mine = rows.filter(({ e }) => e.role !== 'test' && codeOf(e.key) === c).reduce((n, r) => n + r.sets, 0);
    return all ? mine / all : 0;
  };
  const before = day?.sessionDone ? [day.sessionCode, day.sessionCode2] : [];
  const codes = [plan.code, plan.code2].filter((c): c is SessionCode => !!c);
  let done = codes.length > 1 ? codes.filter((c) => before.includes(c) || did.includes(c) || (!did.length && share(c) >= DONE_SHARE)) : codes;
  // Too little of either: the one trained most is the day's session.
  if (!done.length) done = [codes.reduce((a, b) => (share(b) > share(a) ? b : a))];
  return { session: written(day, rows), sessionCode: done[0] ?? null, sessionCode2: done[1] ?? null, exact: true };
}
