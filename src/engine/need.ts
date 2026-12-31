// What the week still needs from one day, per muscle: the plan's own rule (every muscle on 2+ days with 10+
// sets, neck 8) minus what the other days give. It decides which exercises stay when time is short.
// Days gone count what was really done, days ahead what is planned: later logs never change a day afterwards.
import { WEEKDAY_SESSIONS } from '../plan';
import type { ISODate, SessionCode } from '../plan/types';
import { servedOn } from '../recovery/prevention';
import { addSession, FLOOR, floorFor, GOAL_MUSCLES, performedSets, YOKE, type GoalMuscle, type MuscleCount } from '../recovery/volume';
import { addDays, startOfWeek } from './dates';
import type { Data } from './model';
import { getPosition } from './position';
import { dayFinished, scheduledCode, scheduledExtra } from './schedule';
import { buildSession, buildSessionCore, modsForType } from './session';
import { hasSessions } from './trained';

export interface Need {
  /** Weekly target per muscle: the rule, or the plan's own total in an easier week. */
  target: Map<GoalMuscle, number>;
  /** Sets this day should give so the week reaches its target. */
  sets: Map<GoalMuscle, number>;
  /** Muscles trained on fewer than 2 days without this one. */
  day: Set<GoalMuscle>;
}

/** Sets per muscle one day gives. */
export type Got = Partial<Record<GoalMuscle, number>>;

/** HEURISTIC weights: a second day is worth 3 sets, the yoke counts double. */
const VALUE = { day: 0.3, yoke: 2 } as const;

/** What `n` more sets for these muscles give the week: the share of their missing sets, and their second day. */
export function worth(muscles: readonly GoalMuscle[], n: number, need: Need, got: Got): number {
  let v = 0;
  for (const m of muscles) {
    const target = need.target.get(m);
    if (!target) continue;
    const g = got[m] ?? 0;
    const missing = Math.max(0, (need.sets.get(m) ?? 0) - g);
    v += (YOKE.includes(m) ? VALUE.yoke : 1) * (Math.min(missing, n) / target + (need.day.has(m) && !g ? VALUE.day : 0));
  }
  return v;
}

const memo = new WeakMap<Data, Map<string, Need>>();

/** `asOf`: the real today, when looking at a day further ahead. The days in between are still to come. */
export function weekNeed(date: ISODate, data: Data, asOf: ISODate = date): Need {
  let m = memo.get(data);
  if (!m) memo.set(data, (m = new Map()));
  const key = `${date}|${asOf}`;
  const hit = m.get(key);
  if (hit) return hit;
  const need = compute(date, data, asOf);
  m.set(key, need);
  return need;
}

function compute(date: ISODate, data: Data, asOf: ISODate): Need {
  const monday = startOfWeek(date);
  const written: MuscleCount = {};
  const other: MuscleCount = {};
  for (let i = 0; i <= 5; i++) {
    const d = addDays(monday, i);
    const pos = getPosition(d, data.plan);
    if (!hasSessions(pos, data.days.get(d))) continue;
    const code = WEEKDAY_SESSIONS[i];
    if (code) addSession(written, buildSessionCore({ date: d, code, pos, mods: modsForType('Full'), data }).exercises);
    if (d === date) continue;
    const day = data.days.get(d);
    if (d < asOf || (d < date && dayFinished(day, scheduledExtra(d, data)))) {
      if (day) addSession(other, servedOn(d, data), (e) => performedSets(day, e));
      continue;
    }
    const mods = modsForType(day?.travelMode ? 'Travel' : 'Full');
    const codes = [scheduledCode(d, data), scheduledExtra(d, data)].filter((c): c is SessionCode => !!c);
    addSession(other, codes.flatMap((c) => buildSession({ date: d, code: c, pos, mods, data, paired: codes.length > 1 }).exercises));
  }
  const target = new Map<GoalMuscle, number>();
  const sets = new Map<GoalMuscle, number>();
  const day = new Set<GoalMuscle>();
  for (const mu of GOAL_MUSCLES) {
    const w = written[mu] ?? { sets: 0, days: 0 };
    const o = other[mu] ?? { sets: 0, days: 0 };
    const t = Math.min(floorFor(mu), w.sets);
    if (!t) continue;
    target.set(mu, t);
    sets.set(mu, Math.max(0, t - o.sets));
    if (o.days < Math.min(FLOOR.days, w.days)) day.add(mu);
  }
  return { target, sets, day };
}
