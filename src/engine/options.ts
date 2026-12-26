// What Train offers on a day that does not go to plan: a second session, or the lengths that make sense when time
// is short, each with the lifts to put first or a circuit on the same muscles. Pure previews: nothing is saved
// until one is chosen, and choosing it stores exactly what was shown.
import { HEAVY_SESSIONS } from '../plan';
import type { ISODate, SessionCode } from '../plan/types';
import { CIRCUIT, noCircuit } from './circuit';
import { MIX_MIN, sessionMinutes, weekWorth } from './compose';
import type { Data, DayRecord, Fit } from './model';
import { weekNeed } from './need';
import { loggedOn, secondPatch, setsSoFar } from './record';
import { withChoice, type WeekChoice } from './schedule';
import type { SessionPlan } from './session';
import { computeDay, type DayView } from './today';

/** Minutes on offer: for one session, and for two (next to the standard mix and everything). */
export const TIMES = { one: [20, 30, 45], two: [45, 60, 75] } as const;

const withDay = (data: Data, date: ISODate, patch: Partial<DayRecord>): Data => ({ ...data, days: new Map(data.days).set(date, { ...(data.days.get(date) ?? { id: date, updatedAt: 0 }), ...patch }) });

/** The data as it would be with this length chosen. */
export const withFit = (data: Data, date: ISODate, fit: Fit | null): Data => withDay(data, date, { fit });

/** The data as it would be with this week chosen, second session included. */
export function withPair(view: DayView, data: Data, on: ISODate, choice: WeekChoice): Data {
  const next = withChoice(data, view.date, choice);
  return on === view.date ? withDay(next, on, secondPatch(view.session, data.days.get(on), loggedOn(on, data), choice.second)) : next;
}

export interface TimeChoice {
  /** What choosing it saves; null is the session as planned (two sessions: the standard mix). */
  fit: Pick<Fit, 'min' | 'style'> | null;
  plan: SessionPlan;
  /** The data with it chosen, for the goal check. */
  data: Data;
  /** Minutes it takes, less what is already done. */
  minutes: number;
}

/** One way to spend the time, worked out. */
export function preview(view: DayView, data: Data, fit: TimeChoice['fit']): TimeChoice {
  const had = setsSoFar(view.session, data.days.get(view.date), loggedOn(view.date, data));
  const next = withFit(data, view.date, fit ? { ...fit, ...(Object.keys(had).length ? { had } : {}) } : null);
  const { session } = computeDay(view.date, next, new Date(`${view.date}T08:00:00`));
  const left = session.exercises.map((e) => ({ ...e, sets: e.sets - (had[e.key] ?? 0) })).filter((e) => e.sets > 0);
  return { fit, plan: session, data: next, minutes: session.minutes ?? (left.length ? sessionMinutes(left) : 0) };
}

/** The lengths to pick from, shortest first, never one the whole session already fits in. */
export function lengths(view: DayView, data: Data): { times: number[]; full: TimeChoice; mix?: TimeChoice } {
  const full = preview(view, data, view.extra ? { min: null, style: 'lifts' } : null);
  const times = (view.extra ? TIMES.two : TIMES.one).filter((m) => m < full.minutes);
  if (!view.extra) return { times, full };
  // The standard mix, or its minutes for what is left once some of it is done.
  const under = Object.keys(setsSoFar(view.session, data.days.get(view.date), loggedOn(view.date, data))).length > 0;
  return { times, full, mix: preview(view, data, under ? { min: MIX_MIN[0], style: 'lifts' } : null) };
}

/** The lifts for a length, and a circuit when one fits the day, the better one for this week first. */
export function waysToSpend(view: DayView, data: Data, min: number): { ways: TimeChoice[]; noCircuit: string | null } {
  const lifts = preview(view, data, { min, style: 'lifts' });
  const code = view.session.code as SessionCode;
  if (view.extra || min > CIRCUIT.maxMin) return { ways: [lifts], noCircuit: null };
  const why = noCircuit(code, { date: view.date, code, pos: view.pos, mods: view.session.mods, data });
  if (why) return { ways: [lifts], noCircuit: why };
  const hiit = preview(view, data, { min, style: 'hiit' });
  // Heavy days are for the lifts that carry strength. On the others, whatever gives the week more.
  const need = weekNeed(view.date, data);
  const first = !HEAVY_SESSIONS.includes(code) && weekWorth(hiit.plan, need) > weekWorth(lifts.plan, need) + 1e-9 ? hiit : lifts;
  return { ways: first === hiit ? [hiit, lifts] : [lifts, hiit], noCircuit: null };
}
