import { HEAVY_SESSIONS, LOWER_BODY_SESSIONS, TEMPLATES, WEEKDAY_SESSIONS, ZONE2_MIN } from '../plan';
import type { ISODate, SessionCode } from '../plan/types';
import { addDays, startOfWeek, weekday, weekdayName } from './dates';
import type { Data, DayRecord, PlanEvent, SessionType } from './model';
import { live } from './model';
import { isPausedOn, pausesOf } from './position';
import type { CardioRx } from './session';

type SwapEvent = Extract<PlanEvent, { kind: 'swap' }>;

export function swapFor(weekStart: ISODate, data: Data): SwapEvent | undefined {
  const swaps = data.plan.filter((e): e is SwapEvent => e.kind === 'swap' && !e.deleted && e.weekStart === weekStart);
  return swaps.sort((a, b) => a.updatedAt - b.updatedAt).at(-1);
}

/** The session planned for a date, after any accepted swap. */
export function scheduledCode(date: ISODate, data: Data): SessionCode | null {
  const swap = swapFor(startOfWeek(date), data);
  if (swap && date in swap.map) return swap.map[date];
  return WEEKDAY_SESSIONS[weekday(date)];
}

/** Two sessions of one day by name, in the plan's order. */
export const pairName = (a: SessionCode, b: SessionCode) => [a, b].sort((x, y) => WEEKDAY_SESSIONS.indexOf(x) - WEEKDAY_SESSIONS.indexOf(y)).join(' + ');

const isLower = (c: SessionCode | null | undefined) => !!c && LOWER_BODY_SESSIONS.includes(c);
const done = (d: DayRecord | undefined) => !!d?.sessionDone && !d.deleted;

/** A second session planned for a date, back to back with the first, or null. A day finished the usual way had one. */
export function scheduledExtra(date: ISODate, data: Data): SessionCode | null {
  const extra = swapFor(startOfWeek(date), data)?.extra?.[date];
  if (!extra) return null;
  const rec = data.days.get(date);
  if (done(rec) && !rec?.exact) return null;
  const first = scheduledCode(date, data);
  return first && extra !== first ? extra : null;
}

/** Whether a date's second session is one the week already holds on another day: missed there, caught up here. */
export function isCatchUp(date: ISODate, data: Data): boolean {
  const extra = scheduledExtra(date, data);
  if (!extra) return false;
  return [0, 1, 2, 3, 4, 5].map((i) => addDays(startOfWeek(date), i)).some((d) => d !== date && scheduledCode(d, data) === extra);
}

/** The sessions a day holds: the plan's, or on a day with its own record the one done first, then the other. */
export function sessionsOn(date: ISODate, data: Data): { code: SessionCode | null; extra: SessionCode | null } {
  const code = scheduledCode(date, data);
  const extra = scheduledExtra(date, data);
  const rec = data.days.get(date);
  if (!done(rec) || !(rec?.exact || rec?.trained?.type) || !rec.sessionCode) return { code, extra };
  const other = extra ? [code, extra].find((c) => c !== rec.sessionCode) : null;
  return { code: rec.sessionCode, extra: rec.sessionCode2 ?? other ?? null };
}

/** The sessions done on a day: none, one, or two back to back. */
export function codesDone(date: ISODate, data: Data): SessionCode[] {
  const rec = data.days.get(date);
  if (!done(rec)) return [];
  const out: SessionCode[] = [];
  for (const c of [rec?.sessionCode ?? scheduledCode(date, data), rec?.sessionCode2]) if (c && !out.includes(c)) out.push(c);
  return out;
}

/** The day's training is finished: the session, and the second one when there is one. */
export const dayFinished = (day: DayRecord | undefined, second: SessionCode | null | undefined) => done(day) && (!second || !!day?.sessionCode2);

/** The sessions of a day still to do. */
export function toDoOn(date: ISODate, data: Data): SessionCode[] {
  const rec = data.days.get(date);
  if (done(rec) && !rec?.exact) return [];
  const { code, extra } = sessionsOn(date, data);
  const did = codesDone(date, data);
  return [code, extra].filter((c): c is SessionCode => !!c && !did.includes(c));
}

export interface SwapOffer {
  id: string;
  weekStart: ISODate;
  missed: SessionCode;
  missedOn: ISODate;
  map: Record<ISODate, SessionCode | null>;
  lines: string[];
}

/** Lowest priority first when a week has more sessions than days left. */
const DROP_ORDER: SessionCode[] = ['GUARDIAN', 'DRAUPNIR', 'VALHALLA', 'LEVIATHAN', 'BLADES', 'SPARTAN'];

/** Sessions done this week before `date` (or up to it, `withToday`), with the day each was done: a moved session counts where it was done. */
export function doneThisWeek(date: ISODate, data: Data, withToday = false): Map<SessionCode, ISODate> {
  const out = new Map<SessionCode, ISODate>();
  for (let d = startOfWeek(date); withToday ? d <= date : d < date; d = addDays(d, 1)) {
    for (const code of codesDone(d, data)) if (!out.has(code)) out.set(code, d);
  }
  return out;
}

/** Heavy sessions planned earlier this week that were not done on any day. */
function missedHeavy(date: ISODate, data: Data, planStart: ISODate, doneCodes: Map<SessionCode, ISODate>): { code: SessionCode; on: ISODate }[] {
  const weekStart = startOfWeek(date);
  const pauses = pausesOf(data.plan);
  const missed: { code: SessionCode; on: ISODate }[] = [];
  for (let i = 0; i < weekday(date); i++) {
    const d = addDays(weekStart, i);
    if (d < planStart || isPausedOn(d, pauses)) continue;
    for (const code of toDoOn(d, data)) {
      if (HEAVY_SESSIONS.includes(code) && !doneCodes.has(code) && !missed.some((m) => m.code === code)) missed.push({ code, on: d });
    }
  }
  return missed;
}

type Extras = Record<ISODate, SessionCode>;

/** Second sessions planned after `date` this week and not done yet, by day. */
function extrasAhead(date: ISODate, data: Data, doneCodes: Map<SessionCode, ISODate>): Extras {
  const out: Extras = {};
  for (let d = addDays(date, 1); d <= addDays(startOfWeek(date), 5); d = addDays(d, 1)) {
    const x = scheduledExtra(d, data);
    if (x && !doneCodes.has(x)) out[d] = x;
  }
  return out;
}

/** The second sessions a new week map keeps: days gone as they were, days ahead where they still make sense. */
export function extrasFor(date: ISODate, data: Data, map: Record<ISODate, SessionCode | null>): Extras {
  const weekStart = startOfWeek(date);
  const out: Extras = {};
  for (let d = weekStart; d < date; d = addDays(d, 1)) {
    const x = scheduledExtra(d, data);
    if (x) out[d] = x;
  }
  const ahead = Object.entries(map).filter(([d]) => d >= date).map(([, c]) => c);
  for (const [d, x] of Object.entries(extrasAhead(date, data, doneThisWeek(date, data, true)))) if (map[d] && !ahead.includes(x)) out[d] = x;
  return out;
}

/**
 * Lays the queued sessions over the days left this week: never two leg days in a row, never more than
 * 6 lifting days in 7. When there are more sessions than days, the lowest priority ones go first, never
 * those in `keep`. A day left free takes back a `spare` session (owed this week, dropped earlier), the most
 * valuable first. `extra` holds second sessions already set on some days. `first`, when given, is fixed on
 * the first day.
 */
function arrange(data: Data, days: ISODate[], queued: SessionCode[], keep: SessionCode[], spare: SessionCode[], extra: Extras, first?: SessionCode | null): { map: Record<ISODate, SessionCode | null>; left: SessionCode[] } {
  const open = first === undefined ? days : days.slice(1);
  let queue = [...queued];
  const dropped: SessionCode[] = [];
  while (queue.length > open.length) {
    const victim = DROP_ORDER.find((c) => queue.includes(c) && !keep.includes(c)) ?? queue[queue.length - 1];
    queue = queue.filter((c, i) => !(c === victim && i === queue.lastIndexOf(victim)));
    dropped.push(victim);
  }

  const map: Record<ISODate, SessionCode | null> = {};
  if (first !== undefined) map[days[0]] = first;
  const trained = (d: ISODate): SessionCode[] => (d in map ? [map[d], extra[d]].filter((c): c is SessionCode => !!c) : codesDone(d, data));
  const legs = (d: ISODate) => trained(d).some(isLower);
  const liftingIn6 = (d: ISODate) => [1, 2, 3, 4, 5, 6].filter((i) => trained(addDays(d, -i)).length).length;
  for (const d of open) {
    if (liftingIn6(d) >= 6) { map[d] = null; continue; }
    let pick = queue.findIndex((c) => !(isLower(c) && (legs(addDays(d, -1)) || isLower(extra[d]))));
    if (pick === -1) {
      const alt = dropped.findIndex((c) => !isLower(c));
      if (alt !== -1) { queue.unshift(dropped.splice(alt, 1)[0]); pick = 0; }
    }
    if (pick === -1) { map[d] = null; continue; }
    map[d] = queue.splice(pick, 1)[0];
  }
  for (const d of open) {
    if (map[d] !== null || liftingIn6(d) >= 6) continue;
    const back = [...spare].sort((a, b) => DROP_ORDER.indexOf(b) - DROP_ORDER.indexOf(a))
      .find((c) => !Object.values(map).includes(c) && !(isLower(c) && (legs(addDays(d, -1)) || legs(addDays(d, 1)) || isLower(extra[d]))));
    // A day left with only its second session keeps that one.
    if (back ?? extra[d]) map[d] = back ?? extra[d];
  }
  const left = [...queue, ...dropped].filter((c) => !Object.values(map).includes(c));
  return { map, left };
}

/**
 * Missed heavy day (5.3): if Monday, Tuesday or Thursday's session was not done on any day this week
 * (missed or a Recovery day), offer it in place of today's session. The rest of the week slides; never
 * two leg days in a row, never more than 6 lifting days in 7, Sunday stays a rest day.
 */
export function missedDayOffer(date: ISODate, data: Data, todayType: SessionType | null, planStart: ISODate): SwapOffer | null {
  if (todayType !== 'Full' && todayType !== 'Moderate') return null;
  const wd = weekday(date);
  // A day with two sessions is full already.
  if (wd > 5 || scheduledExtra(date, data)) return null;
  const weekStart = startOfWeek(date);
  const doneCodes = doneThisWeek(date, data);
  const extra = extrasAhead(date, data, doneCodes);
  const second = new Set(Object.values(extra));
  const missed = missedHeavy(date, data, planStart, doneCodes).filter((m) => !second.has(m.code));
  if (!missed.length) return null;

  const days: ISODate[] = [];
  for (let i = wd; i <= 5; i++) days.push(addDays(weekStart, i));
  const planned = days.map((d) => scheduledCode(d, data)).filter((c): c is SessionCode => !!c && !doneCodes.has(c) && !second.has(c));
  const queue: SessionCode[] = [...missed.map((m) => m.code), ...planned.filter((c) => !missed.some((m) => m.code === c))];
  const spare = weekSessions(date, data, planStart).filter((c) => !doneCodes.has(c) && !queue.includes(c) && !second.has(c));
  const { map, left } = arrange(data, days, queue, missed.map((m) => m.code), spare, extra);
  if (map[date] === scheduledCode(date, data)) return null;

  const first = missed[0];
  const lines: string[] = [];
  for (const d of days.slice(1)) {
    const was = scheduledCode(d, data);
    if (map[d] !== was) lines.push(`${weekdayName(d)}: ${map[d] ?? 'rest'}`);
  }
  if (left.length) lines.push(`Skipped this week: ${[...new Set(left)].join(', ')}`);
  return { id: `swap:${date}:${first.code}`, weekStart, missed: first.code, missedOn: first.on, map, lines };
}

/** One way to do a day: that session (or rest), a second one with it or not, and the week that follows. */
export interface WeekChoice {
  code: SessionCode | null;
  /** The second session, back to back with the first. */
  second?: SessionCode;
  /** The whole week from Monday, ready to save as a swap: days already gone keep what they had. */
  map: Record<ISODate, SessionCode | null>;
  /** Second sessions by day, saved with the map. */
  extra: Extras;
  /** The days after today, in order. */
  rest: { date: ISODate; code: SessionCode | null; second?: SessionCode }[];
  /** Sessions of this week that no longer fit. */
  skipped: SessionCode[];
  warning: string | null;
}

/** The sessions of this week, from the plan as written, on days the plan is running. */
function weekSessions(date: ISODate, data: Data, planStart: ISODate): SessionCode[] {
  const weekStart = startOfWeek(date);
  const pauses = pausesOf(data.plan);
  const out: SessionCode[] = [];
  for (let i = 0; i <= 5; i++) {
    const d = addDays(weekStart, i);
    const code = WEEKDAY_SESSIONS[i];
    if (code && d >= planStart && !isPausedOn(d, pauses)) out.push(code);
  }
  return out;
}

const daysAfter = (date: ISODate): ISODate[] => {
  const out: ISODate[] = [];
  for (let d = addDays(date, 1); d <= addDays(startOfWeek(date), 5); d = addDays(d, 1)) out.push(d);
  return out;
};

type WeekMap = Record<ISODate, SessionCode | null>;

/** The choice as the screens and the save action need it, from the finished week map and its second sessions. */
function choiceOf(on: ISODate, today: ISODate, data: Data, planStart: ISODate, map: WeekMap, extra: Extras): WeekChoice {
  const doneCodes = doneThisWeek(today, data, true);
  const ahead = [today, ...daysAfter(today)].flatMap((d) => [map[d], extra[d]]);
  const skipped = weekSessions(today, data, planStart).filter((c) => !doneCodes.has(c) && !ahead.includes(c));
  const pair = [map[on], extra[on]].filter((c): c is SessionCode => !!c);
  const legsOn = (d: ISODate) => (d < today ? codesDone(d, data) : [map[d], extra[d]]).find(isLower);
  const legsBefore = legsOn(addDays(on, -1));
  const legsAfter = extra[on] ? legsOn(addDays(on, 1)) : undefined;
  const lifted = [1, 2, 3, 4, 5, 6].filter((i) => done(data.days.get(addDays(on, -i)))).length;
  let warning: string | null = null;
  if (pair.length && lifted >= 6) warning = 'Seventh lifting day in a row: a rest day is wiser.';
  else if (pair.some(isLower) && legsBefore) warning = `Legs again: ${legsBefore} ${on > today ? 'is the day before, so leg exercises may drop out' : 'was yesterday'}.`;
  else if (pair.some(isLower) && legsAfter) warning = `Legs again the day after: ${legsAfter}.`;
  else if (pair.length === 2 && pair.every(isLower)) warning = 'Both train legs: better on two different days.';
  else if (pair.length === 2 && pair.every((c) => HEAVY_SESSIONS.includes(c))) warning = 'Two heavy sessions: only on a very good day.';
  return {
    code: map[on] ?? null,
    ...(extra[on] ? { second: extra[on] } : {}),
    map,
    extra,
    rest: daysAfter(today).map((d) => ({ date: d, code: map[d] ?? null, ...(extra[d] ? { second: extra[d] } : {}) })),
    skipped,
    warning,
  };
}

/** Today as `first` (a session, or null for rest), and the rest of the week arranged by the same rules as the missed-day offer. */
export function weekWith(date: ISODate, data: Data, first: SessionCode | null, planStart: ISODate): WeekChoice | null {
  if (weekday(date) > 5) return null;
  const doneCodes = doneThisWeek(date, data);
  const extra: Extras = Object.fromEntries(Object.entries(extrasAhead(date, data, doneCodes)).filter(([, c]) => c !== first));
  const free = (c: SessionCode) => !doneCodes.has(c) && c !== first && !Object.values(extra).includes(c);
  const missed = missedHeavy(date, data, planStart, doneCodes).map((m) => m.code).filter(free);
  const days = [date, ...daysAfter(date)];
  const planned = days.map((d) => scheduledCode(d, data)).filter((c): c is SessionCode => !!c && free(c) && !missed.includes(c));
  const queue = [...missed, ...planned];
  const spare = weekSessions(date, data, planStart).filter((c) => free(c) && !queue.includes(c));
  const { map } = arrange(data, days, queue, missed, spare, extra, first);

  const full: WeekMap = {};
  for (let d = startOfWeek(date); d < date; d = addDays(d, 1)) full[d] = scheduledCode(d, data);
  Object.assign(full, map);
  return choiceOf(date, date, data, planStart, full, extrasFor(date, data, full));
}

/**
 * A second session on a day of this week (one gone, today or a later one), or `second` null to go back to one.
 * Nothing else moves: the day the session came from is freed. A free day ahead then takes a session still owed
 * this week, the most valuable first, never legs next to legs.
 */
export function weekPair(on: ISODate, second: SessionCode | null, today: ISODate, data: Data, planStart: ISODate): WeekChoice | null {
  if (weekday(on) > 5 || startOfWeek(on) !== startOfWeek(today)) return null;
  const map: WeekMap = {};
  const extra: Extras = {};
  for (let i = 0; i <= 5; i++) {
    const d = addDays(startOfWeek(today), i);
    map[d] = scheduledCode(d, data);
    const x = scheduledExtra(d, data);
    if (x) extra[d] = x;
  }
  const first = codesDone(on, data)[0] ?? map[on];
  if (!first || first === second) return null;
  const ahead = [today, ...daysAfter(today)];
  if (second) {
    for (const d of ahead) {
      if (extra[d] === second) delete extra[d];
      if (map[d] !== second || codesDone(d, data).includes(second)) continue;
      map[d] = extra[d] ?? null;
      delete extra[d];
    }
  }
  map[on] = first;
  delete extra[on];
  if (second) extra[on] = second;

  const trained = (d: ISODate) => (d < today ? codesDone(d, data) : [map[d], extra[d]].filter((c): c is SessionCode => !!c));
  const doneCodes = doneThisWeek(today, data, true);
  const planned = ahead.flatMap(trained);
  const owed = weekSessions(today, data, planStart).filter((c) => !doneCodes.has(c) && !planned.includes(c)).sort((a, b) => DROP_ORDER.indexOf(b) - DROP_ORDER.indexOf(a));
  for (const d of daysAfter(today)) {
    if (map[d] || [1, 2, 3, 4, 5, 6].filter((i) => trained(addDays(d, -i)).length).length >= 6) continue;
    const at = owed.findIndex((c) => !(isLower(c) && (trained(addDays(d, -1)).some(isLower) || trained(addDays(d, 1)).some(isLower))));
    if (at !== -1) map[d] = owed.splice(at, 1)[0];
  }
  return choiceOf(on, today, data, planStart, map, extra);
}

/** Share of the smaller session's muscles that the other one trains too (0 to 1), from the plan's templates. */
export function overlap(a: SessionCode, b: SessionCode): number {
  const of = (c: SessionCode) => new Set((TEMPLATES.strength.find((d) => d.code === c)?.exercises ?? []).filter((e) => !e.finisher).flatMap((e) => e.muscles));
  const [x, y] = [of(a), of(b)];
  return [...x].filter((m) => y.has(m)).length / Math.max(1, Math.min(x.size, y.size));
}

/** Every session still owed this week that could join the one on a day, best partner first, with the week each would give. */
export function secondChoices(on: ISODate, today: ISODate, data: Data, planStart: ISODate): WeekChoice[] {
  const doneCodes = doneThisWeek(today, data, true);
  const gone = new Set(skippedThisWeek(today, data, planStart));
  const score = (c: WeekChoice) => (c.warning ? 4 : 0) + 2 * overlap(c.code as SessionCode, c.second as SessionCode) - (gone.has(c.second as SessionCode) ? 1 : 0);
  return weekSessions(today, data, planStart)
    .filter((c) => !doneCodes.has(c))
    .map((c) => weekPair(on, c, today, data, planStart))
    .filter((c): c is WeekChoice => !!c?.second)
    .sort((a, b) => score(a) - score(b));
}

/**
 * Catch up a session this week would lose, together with today's: only a pair that trains different muscles
 * (so each still gets its two days), with no leg clash, not two heavy ones, and no seventh day in a row.
 */
export function catchUp(date: ISODate, data: Data, planStart: ISODate): WeekChoice | null {
  if (weekday(date) > 5 || scheduledExtra(date, data) || done(data.days.get(date))) return null;
  const lost = skippedThisWeek(date, data, planStart);
  return secondChoices(date, date, data, planStart).find((c) => lost.includes(c.second as SessionCode) && !c.warning && overlap(c.code as SessionCode, c.second as SessionCode) <= 0.5) ?? null;
}

/** Every session still owed this week, as a choice for today, plus rest. Sessions done this week are not offered again. */
export function todayChoices(date: ISODate, data: Data, planStart: ISODate): { choices: WeekChoice[]; done: Map<SessionCode, ISODate> } {
  const doneCodes = doneThisWeek(date, data);
  const owed = weekSessions(date, data, planStart).filter((c) => !doneCodes.has(c));
  const today = scheduledCode(date, data);
  const order = [...(today && owed.includes(today) ? [today] : []), ...owed.filter((c) => c !== today)];
  const choices = [...order, null].map((c) => weekWith(date, data, c, planStart)).filter((c): c is WeekChoice => !!c);
  return { choices, done: doneCodes };
}

/** The data as it would be with this choice saved, for previews. */
export function withChoice(data: Data, date: ISODate, choice: WeekChoice): Data {
  return { ...data, plan: [...data.plan, { id: 'preview', kind: 'swap', date, weekStart: startOfWeek(date), map: choice.map, extra: choice.extra, reason: 'preview', updatedAt: Number.MAX_SAFE_INTEGER }] };
}

/** Sessions of this week neither done nor still on the schedule. */
export function skippedThisWeek(date: ISODate, data: Data, planStart: ISODate): SessionCode[] {
  const doneCodes = doneThisWeek(date, data, true);
  const ahead = new Set<SessionCode>();
  for (let d = date; d <= addDays(startOfWeek(date), 5); d = addDays(d, 1)) for (const c of toDoOn(d, data)) ahead.add(c);
  return weekSessions(date, data, planStart).filter((c) => !doneCodes.has(c) && !ahead.has(c));
}

/** Sessions of a week that were not done on any of its days: what a second session on a day gone can have been. */
export function notDone(date: ISODate, data: Data, planStart: ISODate): SessionCode[] {
  const doneCodes = doneThisWeek(addDays(startOfWeek(date), 6), data, true);
  return weekSessions(date, data, planStart).filter((c) => !doneCodes.has(c));
}

/** 3 or more Light or Recovery days in the last 7 (today included). */
export function easyDaysInLast7(date: ISODate, data: Data, todayType: SessionType | null): number {
  let n = todayType === 'Light' || todayType === 'Recovery' ? 1 : 0;
  for (let i = 1; i < 7; i++) {
    const t = data.days.get(addDays(date, -i))?.readiness?.type;
    if (t === 'Light' || t === 'Recovery') n += 1;
  }
  return n;
}

/** Yesterday's steps under 6,000 (only when they were entered). */
export function walkAfterLunch(date: ISODate, data: Data): boolean {
  const steps = data.days.get(addDays(date, -1))?.steps;
  return steps != null && steps < 6000;
}

export interface CardioBalance {
  planned: number;
  done: number;
  missing: number;
  rx: CardioRx | null;
}

/** What Saturday's easy cardio follows: VALHALLA, or what a week with a second session left on that day (maybe nothing). */
export function beforeCardio(date: ISODate, data: Data): string {
  const sat = addDays(startOfWeek(date), 5);
  const doubled = Object.keys(swapFor(startOfWeek(date), data)?.extra ?? {}).length > 0;
  const on = doubled ? [scheduledCode(sat, data), scheduledExtra(sat, data)] : ['VALHALLA'];
  const after = on.includes('VALHALLA') ? 'VALHALLA' : on[0];
  return after ? ` after ${after}` : '';
}

/** From Friday, suggest the week's missing easy minutes for Saturday (after VALHALLA) or a Sunday walk. Never hard cardio. */
export function cardioBalance(date: ISODate, data: Data, year: number, recoveryWednesday: boolean): CardioBalance {
  const wd = weekday(date);
  const weekStart = startOfWeek(date);
  const planned = recoveryWednesday ? 0 : ZONE2_MIN[Math.min(4, year)];
  const doneMin = live(data.cardio).filter((c) => c.date >= weekStart && c.date <= date && c.feel !== 'hard').reduce((s, c) => s + c.minutes, 0);
  const allMin = live(data.cardio).filter((c) => c.date >= weekStart && c.date <= date).reduce((s, c) => s + c.minutes, 0);
  const missing = Math.max(0, planned - allMin);
  let rx: CardioRx | null = null;
  if (missing >= 10 && wd === 5) rx = { id: 'cardio:balance', label: `Easy cardio ${missing} min${beforeCardio(date, data)}`, minutes: missing, kind: 'easy', why: 'Weekly cardio short' };
  if (missing >= 10 && wd === 6) rx = { id: 'cardio:balance', label: `Walk ${missing} min`, minutes: missing, kind: 'walk', why: 'Weekly cardio short' };
  return { planned, done: doneMin, missing, rx };
}

/** End of the current plan week, for an early reload (the rest of this week). */
export function endOfWeek(date: ISODate): ISODate {
  return addDays(startOfWeek(date), 6);
}
