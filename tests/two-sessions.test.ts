// Two sessions on one day: the week it gives, how the two are mixed, what is stored, and how it counts everywhere.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { RagnarokDB, useDatabase } from '../src/db/db';
import { loadData, patchDay, put, saveProfile } from '../src/db/store';
import { canPair, codeOf, isEarlier, MIX_MIN } from '../src/engine/compose';
import { addDays, weekday } from '../src/engine/dates';
import type { Data, DayRecord } from '../src/engine/model';
import { withPair } from '../src/engine/options';
import { byTicks } from '../src/engine/record';
import { weekStats } from '../src/engine/review';
import { catchUp, codesDone, dayFinished, doneThisWeek, extrasFor, missedDayOffer, notDone, overlap, scheduledCode, scheduledExtra, secondChoices, sessionsOn, skippedThisWeek, todayChoices, toDoOn, weekPair, weekWith, withChoice, type WeekChoice } from '../src/engine/schedule';
import { computeDay } from '../src/engine/today';
import { trophies } from '../src/engine/trophies';
import { HEAVY_SESSIONS, LIFTS, PLAN_START } from '../src/plan';
import type { SessionCode } from '../src/plan/types';
import { guardian, weekGoalCheck, weekOutlook, weekVolume } from '../src/recovery/goal';
import { doneWeek } from '../src/recovery/prevention';
import { addPastSecond, chooseSecond, chooseSession, finishSession, markFittedDone, markSessionDone, removePastSecond, reopenSession, tickSet, undoWeekChange } from '../src/state/actions';
import { checkin, GOOD, makeData, profile, setDay } from './helpers';
import { moduleData } from './recovery-helpers';

// A plain training week of the second block, with no test week near.
const MON = '2026-12-07';
const [TUE, WED, THU, FRI, SAT, SUN] = [1, 2, 3, 4, 5, 6].map((i) => addDays(MON, i));
const PLAN: SessionCode[] = ['BLADES', 'LEVIATHAN', 'GUARDIAN', 'SPARTAN', 'DRAUPNIR', 'VALHALLA'];
const at = (d: string) => new Date(`${d}T08:00:00`);
const view = (d: string, data: Data) => computeDay(d, data, at(d));

/** The week trained as planned up to `today`, except the days in `missed`. The goal check is on. */
function week(today: string, missed: string[] = []): Data {
  const data = makeData();
  for (let d = MON; d < today; d = addDays(d, 1)) {
    checkin(data, d);
    if (!missed.includes(d)) setDay(data, d, { sessionDone: true, sessionCode: PLAN[weekday(d)] });
  }
  checkin(data, today);
  return moduleData({}, data);
}

const second = (on: string, code: SessionCode, today: string, data: Data) => weekPair(on, code, today, data, PLAN_START) as WeekChoice;

describe('a second session: the week it gives', () => {
  it('a missed Friday joins Saturday, and nothing else moves', () => {
    const data = week(SAT, [FRI]);
    const c = secondChoices(SAT, SAT, data, PLAN_START)[0];
    expect([c.code, c.second, c.warning]).toEqual(['VALHALLA', 'DRAUPNIR', null]);
    expect(c.skipped).toEqual([]);
    const next = withChoice(data, SAT, c);
    expect(sessionsOn(SAT, next)).toEqual({ code: 'VALHALLA', extra: 'DRAUPNIR' });
    expect(view(SAT, next).extra).toBe('DRAUPNIR');
    for (let i = 0; i < 5; i++) expect(scheduledCode(addDays(MON, i), next)).toBe(PLAN[i]);
    expect(skippedThisWeek(SAT, data, PLAN_START)).toEqual(['DRAUPNIR']);
    expect(skippedThisWeek(SAT, next, PLAN_START)).toEqual([]);
  });

  it('is suggested as a catch-up only for a pair that trains different muscles, never two heavy ones or legs twice', () => {
    expect(catchUp(SAT, week(SAT, [FRI]), PLAN_START)?.second).toBe('DRAUPNIR');
    // BLADES and DRAUPNIR both push: each would lose its own day.
    expect(overlap('BLADES', 'DRAUPNIR')).toBeGreaterThan(0.5);
    expect(catchUp(FRI, week(FRI, [MON]), PLAN_START)).toBeNull();
    // SPARTAN missed, VALHALLA today: legs twice.
    expect(catchUp(SAT, week(SAT, [THU]), PLAN_START)).toBeNull();
    expect(catchUp(TUE, week(TUE, [MON]), PLAN_START)).toBeNull();
    expect(catchUp(SAT, week(SAT), PLAN_START)).toBeNull();
  });

  it('never offers a session already done this week', () => {
    const data = week(SAT, [WED, FRI]);
    expect(secondChoices(SAT, SAT, data, PLAN_START).map((c) => c.second)).toEqual(['DRAUPNIR', 'GUARDIAN']);
    expect(secondChoices(SAT, SAT, week(SAT), PLAN_START)).toEqual([]);
  });

  it('two sessions later this week free the day the second one came from', () => {
    const data = week(TUE);
    const c = second(FRI, 'VALHALLA', TUE, data);
    expect(c.map).toMatchObject({ [TUE]: 'LEVIATHAN', [FRI]: 'DRAUPNIR', [SAT]: null });
    expect(c.extra).toEqual({ [FRI]: 'VALHALLA' });
    const next = withChoice(data, TUE, c);
    expect(toDoOn(FRI, next)).toEqual(['DRAUPNIR', 'VALHALLA']);
    expect(view(SAT, next).code).toBeNull();
    expect(skippedThisWeek(TUE, next, PLAN_START)).toEqual([]);
  });

  it('a freed day takes back a session the week still owes, never legs next to legs', () => {
    // BLADES was missed; VALHALLA moves to Friday, so Saturday is free for it.
    const c = second(FRI, 'VALHALLA', TUE, week(TUE, [MON]));
    expect(c.map[SAT]).toBe('BLADES');
    // SPARTAN was missed and Friday now trains legs: Saturday stays free.
    const legs = second(FRI, 'VALHALLA', FRI, week(FRI, [THU]));
    expect(legs.map[SAT]).toBeNull();
    expect(legs.skipped).toEqual(['SPARTAN']);
  });

  it('says what is unwise about a pair', () => {
    expect(second(FRI, 'VALHALLA', FRI, week(FRI)).warning).toBe('Legs again: SPARTAN was yesterday.');
    expect(second(SAT, 'SPARTAN', SAT, week(SAT, [THU])).warning).toBe('Both train legs: better on two different days.');
    expect(second(TUE, 'BLADES', TUE, week(TUE, [MON])).warning).toBe('Two heavy sessions: only on a very good day.');
    expect(second(FRI, 'SPARTAN', FRI, week(FRI, [THU])).warning).toBe('Legs again the day after: VALHALLA.');
    expect(second(SAT, 'DRAUPNIR', SAT, week(SAT, [FRI])).warning).toBeNull();
  });

  it('going back to one session gives the week its other days back', () => {
    const data = week(TUE);
    const both = withChoice(data, TUE, second(FRI, 'VALHALLA', TUE, data));
    const one = weekPair(FRI, null, TUE, both, PLAN_START) as WeekChoice;
    expect(one.extra).toEqual({});
    expect(one.map).toEqual(Object.fromEntries(PLAN.map((c, i) => [addDays(MON, i), c])));
  });

  it('rearranging the rest of the week keeps a second session set further ahead', () => {
    const data = week(TUE, [MON]);
    const both = withChoice(data, TUE, second(FRI, 'VALHALLA', TUE, data));
    const c = weekWith(TUE, both, 'BLADES', PLAN_START) as WeekChoice;
    expect(c.extra[FRI]).toBe('VALHALLA');
    expect([...Object.values(c.map), ...Object.values(c.extra)].filter((x) => x === 'VALHALLA')).toHaveLength(1);
    // Picking that very session for today takes it off Friday.
    expect(weekWith(TUE, both, 'VALHALLA', PLAN_START)?.extra).toEqual({});
    expect(extrasFor(TUE, both, { ...c.map, [FRI]: null })).toEqual({});
  });

  it('the missed-session offer leaves a doubled day alone, and stops once the pair holds the missed one', () => {
    const data = week(WED, [TUE]);
    expect(missedDayOffer(WED, data, 'Full', PLAN_START)?.missed).toBe('LEVIATHAN');
    const both = withChoice(data, WED, second(WED, 'LEVIATHAN', WED, data));
    expect(missedDayOffer(WED, both, 'Full', PLAN_START)).toBeNull();
    const later = withChoice(data, WED, second(FRI, 'LEVIATHAN', WED, data));
    expect(missedDayOffer(WED, later, 'Full', PLAN_START)).toBeNull();
  });

  it('a session done as the second of a day is done: not missed, not owed, not offered', () => {
    const data = week(SAT, [WED]);
    setDay(data, FRI, { sessionDone: true, sessionCode: 'DRAUPNIR', sessionCode2: 'GUARDIAN', exact: true, session: { 'DRAUPNIR:0': 4, 'GUARDIAN:0': 3 } });
    expect(codesDone(FRI, data)).toEqual(['DRAUPNIR', 'GUARDIAN']);
    expect(doneThisWeek(SAT, data).get('GUARDIAN')).toBe(FRI);
    expect(notDone(SAT, data, PLAN_START)).toEqual(['VALHALLA']);
    expect(todayChoices(SAT, data, PLAN_START).choices.map((c) => c.code)).toEqual(['VALHALLA', null]);
  });

  it('is not possible on a Sunday or in another week', () => {
    expect(weekPair(SUN, 'DRAUPNIR', SUN, week(SUN, [FRI]), PLAN_START)).toBeNull();
    expect(weekPair(addDays(MON, 7), 'DRAUPNIR', SAT, week(SAT, [FRI]), PLAN_START)).toBeNull();
    expect(weekPair(SAT, 'VALHALLA', SAT, week(SAT, [FRI]), PLAN_START)).toBeNull();
  });
});

describe('two sessions mixed into one', () => {
  const data = week(SAT, [FRI]);
  const both = withPair(view(SAT, data), data, SAT, second(SAT, 'DRAUPNIR', SAT, data));
  const s = view(SAT, both).session;

  it('puts the week back on track in about an hour and a half, with nothing done twice', () => {
    expect(weekGoalCheck(SAT, data).status).not.toBe('maintained');
    expect(weekGoalCheck(SAT, both).status).toBe('maintained');
    expect(s.title).toBe('DRAUPNIR + VALHALLA');
    expect(s.code2).toBe('DRAUPNIR');
    expect(s.minutes).toBeGreaterThan(60);
    expect(s.minutes).toBeLessThanOrEqual(MIX_MIN.at(-1) as number);
    const names = s.exercises.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(s.exercises.map((e) => codeOf(e.key)))).toEqual(new Set(['DRAUPNIR', 'VALHALLA']));
    // What is left out is named, with the reason.
    expect(s.skipped.length).toBeGreaterThan(0);
    for (const x of s.skipped) expect(x.why).toBeTruthy();
  });

  it('pairs only exercises that do not tire each other, and never a heavy lift', () => {
    const by = new Map(s.exercises.map((e) => [e.name, e]));
    const paired = s.exercises.filter((e) => e.pair);
    expect(paired.length).toBeGreaterThanOrEqual(6);
    for (const e of paired) {
      const other = by.get(e.pair?.with as string);
      expect(other?.pair?.with, e.name).toBe(e.name);
      expect(canPair(e, other as typeof e), `${e.name} with ${other?.name}`).toBe(true);
      expect(e.muscles.some((m) => other?.muscles.includes(m)), e.name).toBe(false);
    }
  });

  it('holds still while sets are ticked, and never drops one that was', () => {
    const order = s.exercises.map((e) => `${e.key} ${e.sets}`);
    const ticked = { ...both, days: new Map(both.days) };
    for (const e of s.exercises.slice(0, 5)) {
      const day = ticked.days.get(SAT) as DayRecord;
      ticked.days.set(SAT, { ...day, session: { ...(day.session ?? {}), [e.key]: e.sets } });
      expect(view(SAT, { ...ticked }).session.exercises.map((x) => `${x.key} ${x.sets}`)).toEqual(order);
    }
  });

  it('every pair of the week can be mixed: two sessions in the plan\'s own weeks, in every block', () => {
    for (const monday of ['2026-11-02', MON, '2027-01-18', '2027-03-01']) {
      const sat = addDays(monday, 5);
      const base = makeData();
      checkin(base, sat);
      for (const c of secondChoices(sat, sat, moduleData({}, base), PLAN_START)) {
        const plan = view(sat, withChoice(moduleData({}, base), sat, c)).session;
        const label = `${sat} ${c.second}`;
        expect(plan.code2, label).toBe(c.second);
        expect(plan.minutes, label).toBeLessThanOrEqual(MIX_MIN.at(-1) as number);
        expect(new Set(plan.exercises.map((e) => codeOf(e.key))).size, label).toBe(2);
        for (const e of plan.exercises) {
          expect(e.sets, `${label} ${e.name}`).toBeGreaterThan(0);
          const strength = e.role === 'main' && e.lift && (LIFTS[e.lift].slot || e.lift === 'shrug') && HEAVY_SESSIONS.includes(codeOf(e.key) as SessionCode);
          if (strength) expect(e.pair, `${label} ${e.name}`).toBeUndefined();
        }
      }
    }
  });

  it('is one session on a travel, recovery or rest day', () => {
    for (const patch of [{ travelMode: true }, { override: 'Recovery' as const }]) {
      const d = { ...both, days: new Map(both.days) };
      d.days.set(SAT, { ...(d.days.get(SAT) as DayRecord), ...patch });
      const p = view(SAT, d).session;
      expect(p.code2, JSON.stringify(patch)).toBeUndefined();
      expect(p.minutes).toBeUndefined();
    }
  });

  it('a plan without second sessions has no trace of any of this', () => {
    for (let d = MON; d <= SUN; d = addDays(d, 1)) {
      const v = view(d, week(d));
      expect('extra' in v).toBe(false);
      for (const k of ['code2', 'minutes', 'circuit']) expect(k in v.session, `${d} ${k}`).toBe(false);
      expect(v.session.exercises.some((e) => 'pair' in e || 'counts' in e)).toBe(false);
      expect(byTicks(v.session)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------- saved, finished, undone

describe('saving two sessions', () => {
  let db: RagnarokDB;
  afterEach(() => db?.close());

  /** The same week in a real database. */
  async function stored(today: string, missed: string[] = []) {
    db = new RagnarokDB(`two-${Math.random()}`);
    useDatabase(db);
    await saveProfile(profile());
    await put('recoveryRecords', { id: 'settings', kind: 'settings', enabled: true });
    for (let d = MON; d < today; d = addDays(d, 1)) await patchDay(d, { checkin: GOOD, ...(missed.includes(d) ? {} : { sessionDone: true, sessionCode: PLAN[weekday(d)] }) });
    await patchDay(today, { checkin: GOOD });
  }
  const now = async (d: string) => {
    const data = await loadData();
    return { data, v: view(d, data), day: data.days.get(d) as DayRecord };
  };
  const setsOf = (data: Data) => doneWeek(MON, data);
  const add = async (on: string, code: SessionCode, today: string) => {
    const { data, v } = await now(today);
    await chooseSecond(on, second(on, code, today, data), v);
  };

  it('what the sheet showed is what is saved', async () => {
    await stored(SAT, [FRI]);
    const { data, v } = await now(SAT);
    const c = second(SAT, 'DRAUPNIR', SAT, data);
    const shown = view(SAT, withPair(v, data, SAT, c)).session;
    await chooseSecond(SAT, c, v);
    expect((await now(SAT)).v.session).toEqual(shown);
  });

  it('nothing ticked, finished: both sessions count, and the week closes', async () => {
    await stored(SAT, [FRI]);
    await add(SAT, 'DRAUPNIR', SAT);
    const { v } = await now(SAT);
    await finishSession(SAT, v.session, v, 8, {});
    const { data, day } = await now(SAT);
    expect(day).toMatchObject({ sessionDone: true, sessionCode: 'VALHALLA', sessionCode2: 'DRAUPNIR', exact: true });
    expect(dayFinished(day, 'DRAUPNIR')).toBe(true);
    expect(weekGoalCheck(SAT, data).status).toBe('maintained');
    expect(weekStats(SUN, data)).toMatchObject({ sessions: 6, planned: 6 });
    expect(notDone(SAT, data, PLAN_START)).toEqual([]);
    expect(guardian(SUN, data).parts.consistency.reason).toMatch(/^6 of \d+ sessions/);
    // The day keeps its list, and its numbers do not move when it is looked at again later.
    const before = JSON.stringify(setsOf(data));
    await put('weights', { id: 'later', date: addDays(SAT, 2), exercise: 'Arnold Press', kg: 20 } as never);
    expect(JSON.stringify(setsOf((await now(SAT)).data))).toBe(before);
  });

  it('only what was ticked counts when the rest was skipped', async () => {
    await stored(SAT, [FRI]);
    await add(SAT, 'DRAUPNIR', SAT);
    const { v } = await now(SAT);
    const mine = v.session.exercises.filter((e) => codeOf(e.key) === 'VALHALLA');
    for (const e of mine) await tickSet(SAT, e.key, e.sets);
    await finishSession(SAT, v.session, v, 7, {}, false);
    const { data, day } = await now(SAT);
    // DRAUPNIR was not trained, so it is not marked done.
    expect(day.sessionCode).toBe('VALHALLA');
    expect(day.sessionCode2 ?? null).toBeNull();
    expect(notDone(SAT, data, PLAN_START)).toEqual(['DRAUPNIR']);
    // The list: what was done, and DRAUPNIR still there for later today.
    const { exercises } = view(SAT, data).session;
    const total = (rows: typeof exercises) => rows.reduce((n, e) => n + e.sets, 0);
    expect(total(exercises.filter(isEarlier))).toBe(total(mine));
    expect(exercises.filter((e) => !isEarlier(e)).every((e) => codeOf(e.key) === 'DRAUPNIR')).toBe(true);
    // The week's numbers: only what was done.
    const only = week(SAT, [FRI]);
    setDay(only, SAT, { sessionDone: true, sessionCode: 'VALHALLA', exact: true, session: Object.fromEntries(mine.map((e) => [e.key, e.sets])) });
    expect(setsOf(data)).toEqual(setsOf(only));
  });

  it('a second session after a finished first one leaves the first one\'s numbers alone', async () => {
    await stored(FRI);
    const first = await now(FRI);
    await finishSession(FRI, first.v.session, first.v, 7, { ohp: 'easy' } as never);
    const done = await now(FRI);
    const count = setsOf(done.data);
    await add(FRI, 'VALHALLA', FRI);
    const joined = await now(FRI);
    expect(setsOf(joined.data)).toEqual(count);
    expect(joined.v.session.exercises.filter((e) => !isEarlier(e)).every((e) => codeOf(e.key) === 'VALHALLA')).toBe(true);
    expect(dayFinished(joined.day, 'VALHALLA')).toBe(false);
    await finishSession(FRI, joined.v.session, joined.v, 9, {});
    const both = await now(FRI);
    expect(both.day).toMatchObject({ sessionCode: 'DRAUPNIR', sessionCode2: 'VALHALLA', feedback: { rpe: 9, lifts: { ohp: 'easy' } } });
    const after = setsOf(both.data);
    for (const [m, c] of Object.entries(count)) expect(after[m as keyof typeof after]?.sets, m).toBeGreaterThanOrEqual(c.sets);
  });

  it('taking the second session away keeps the sets already done of it', async () => {
    await stored(SAT, [FRI]);
    await add(SAT, 'DRAUPNIR', SAT);
    const { v } = await now(SAT);
    const e = v.session.exercises.find((x) => codeOf(x.key) === 'DRAUPNIR') as (typeof v.session.exercises)[number];
    await tickSet(SAT, e.key, 2);
    const before = await now(SAT);
    await chooseSecond(SAT, weekPair(SAT, null, SAT, before.data, PLAN_START) as WeekChoice, before.v);
    const { data, v: one } = await now(SAT);
    expect(one.extra).toBeUndefined();
    expect(one.session.exercises.find((x) => x.name === e.name)).toMatchObject({ sets: 2, key: `DID:${e.name}` });
    expect(setsOf(data)).toEqual(setsOf(before.data));
  });

  it('undo brings back the week before, and keeps the sets already done', async () => {
    await stored(SAT, [FRI]);
    const plain = await now(SAT);
    await add(SAT, 'DRAUPNIR', SAT);
    await undoWeekChange(MON);
    const undone = await now(SAT);
    expect(undone.v.session).toEqual(plain.v.session);
    expect(scheduledExtra(SAT, undone.data)).toBeNull();

    await add(SAT, 'DRAUPNIR', SAT);
    const { v } = await now(SAT);
    const e = v.session.exercises.find((x) => codeOf(x.key) === 'DRAUPNIR') as (typeof v.session.exercises)[number];
    await tickSet(SAT, e.key, 3);
    const ticked = await now(SAT);
    await undoWeekChange(MON);
    const after = await now(SAT);
    expect(after.v.extra).toBeUndefined();
    expect(setsOf(after.data)).toEqual(setsOf(ticked.data));
  });

  it('one session changed for another keeps today\'s sets in the time that is left', async () => {
    await stored(SAT, [WED, FRI]);
    const { v } = await now(SAT);
    const e = v.session.exercises[0];
    await tickSet(SAT, e.key, 2);
    await add(SAT, 'DRAUPNIR', SAT);
    const both = await now(SAT);
    expect(both.day.fit).toEqual({ min: MIX_MIN[0], style: 'lifts', had: { [e.key]: 2 } });
    expect(both.v.session.exercises.find((x) => x.key === e.key)?.sets).toBeGreaterThanOrEqual(2);
    await add(SAT, 'GUARDIAN', SAT);
    const other = await now(SAT);
    expect(other.v.extra).toBe('GUARDIAN');
    expect(other.day.session?.[e.key]).toBe(2);
  });

  it('reopened, it is two sessions to do again, with every tick in place', async () => {
    await stored(SAT, [FRI]);
    await add(SAT, 'DRAUPNIR', SAT);
    const { v } = await now(SAT);
    await finishSession(SAT, v.session, v, 8, {});
    const ticks = (await now(SAT)).day.session;
    await reopenSession(SAT);
    const { data, v: again, day } = await now(SAT);
    expect(day.session).toEqual(ticks);
    expect(day.sessionDone).toBe(false);
    expect(again.extra).toBe('DRAUPNIR');
    expect(toDoOn(SAT, data)).toEqual(['VALHALLA', 'DRAUPNIR']);
  });

  it('picking another session for today keeps a second one planned further ahead', async () => {
    await stored(TUE, [MON]);
    await add(FRI, 'VALHALLA', TUE);
    const { data } = await now(TUE);
    await chooseSession(TUE, weekWith(TUE, data, 'BLADES', PLAN_START) as WeekChoice);
    const { data: next } = await now(TUE);
    expect(sessionsOn(TUE, next).code).toBe('BLADES');
    expect(scheduledExtra(FRI, next)).toBe('VALHALLA');
  });

  it('a day gone: a second session is added set by set, and taken back exactly', async () => {
    await stored(SAT, [WED]);
    const before = await now(FRI);
    const own = JSON.parse(JSON.stringify(before.day));
    await addPastSecond(FRI, 'GUARDIAN', before.v, SAT);
    const both = await now(FRI);
    expect(both.day).toMatchObject({ sessionCode: 'DRAUPNIR', sessionCode2: 'GUARDIAN', exact: true });
    expect(both.v.decision).toEqual(before.v.decision);
    expect(notDone(FRI, both.data, PLAN_START)).toEqual(['VALHALLA']);
    // DRAUPNIR counts exactly what it did before.
    const was = setsOf(before.data);
    const is = setsOf(both.data);
    for (const m of ['Chest', 'Side delts', 'Triceps'] as const) expect(is[m]?.sets, m).toBe(was[m]?.sets);
    expect(is.Core?.sets ?? 0).toBeGreaterThan(was.Core?.sets ?? 0);
    await removePastSecond(FRI, SAT);
    const back = await now(FRI);
    expect(setsOf(back.data)).toEqual(was);
    for (const k of ['session', 'exact', 'fit', 'sessionCode', 'sessionDone', 'checkin'] as const) expect(back.day[k], k).toEqual(own[k]);
    expect(back.day.sessionCode2).toBeNull();
  });

  it('a planned double ticked off afterwards: only the one that was done', async () => {
    await stored(FRI);
    await add(FRI, 'VALHALLA', FRI);
    const { v } = await now(FRI);
    await markFittedDone(FRI, v.session, ['DRAUPNIR']);
    const { data, day } = await now(FRI);
    expect(codesDone(FRI, data)).toEqual(['DRAUPNIR']);
    expect(Object.keys(day.session ?? {}).every((k) => k.startsWith('DRAUPNIR'))).toBe(true);
    expect(notDone(FRI, data, PLAN_START)).toEqual(['VALHALLA']);
    await markFittedDone(FRI, v.session, ['DRAUPNIR', 'VALHALLA']);
    expect(codesDone(FRI, (await now(FRI)).data)).toEqual(['DRAUPNIR', 'VALHALLA']);
  });

  it('a normal day is stored exactly as it always was', async () => {
    await stored(FRI);
    const { v } = await now(FRI);
    await finishSession(FRI, v.session, v, 7, {});
    const { day } = await now(FRI);
    for (const k of ['exact', 'fit', 'before', 'sessionCode2', 'session'] as const) expect(day[k], k).toBeUndefined();
    await markSessionDone(SAT, 'VALHALLA');
    expect(Object.keys((await now(SAT)).day).sort()).toEqual(['deleted', 'id', 'sessionCode', 'sessionDone', 'updatedAt']);
  });
});

// ---------------------------------------------------------------- everywhere it counts

describe('two sessions count as two', () => {
  const doubled = (): Data => {
    const data = week(SUN, [WED, FRI]);
    setDay(data, THU, { sessionDone: true, sessionCode: 'SPARTAN', sessionCode2: 'GUARDIAN', exact: true });
    setDay(data, SAT, { sessionDone: true, sessionCode: 'VALHALLA', sessionCode2: 'DRAUPNIR', exact: true });
    return data;
  };

  it('in the weekly review, the full-week trophy and the goal\'s consistency', () => {
    const data = doubled();
    expect(weekStats(SUN, data)).toMatchObject({ sessions: 6, planned: 6 });
    expect(trophies(addDays(SUN, 1), data).find((t) => t.id === 'fullweek')?.on).toBe(SUN);
    // Exactly what the same week gives with every session on its own day.
    expect(guardian(SUN, data).parts.consistency).toEqual(guardian(SUN, week(SUN)).parts.consistency);
    const one = week(SUN, [WED, FRI]);
    expect(weekStats(SUN, one)).toMatchObject({ sessions: 4, planned: 6 });
    expect(guardian(SUN, one).parts.consistency.reason).toMatch(/^4 of \d+ sessions/);
    expect(trophies(addDays(SUN, 1), one).find((t) => t.id === 'fullweek')?.on).toBeNull();
  });

  it('the week is always measured against the plan\'s own six sessions', () => {
    const target = (data: Data) => Object.fromEntries(weekVolume(SAT, data).map((m) => [m.muscle, m.target]));
    const plain = target(week(SAT));
    const data = week(SAT, [FRI]);
    expect(target(data)).toEqual(plain);
    expect(target(withChoice(data, SAT, second(SAT, 'DRAUPNIR', SAT, data)))).toEqual(plain);
    // A session dropped while rearranging does not lower the bar either.
    expect(target(withChoice(data, SAT, weekWith(SAT, data, null, PLAN_START) as WeekChoice))).toEqual(plain);
    expect(weekOutlook(SAT, withChoice(data, SAT, weekWith(SAT, data, null, PLAN_START) as WeekChoice)).goal.status).not.toBe('maintained');
  });

  it('the Saturday cardio line names the session that is really there', () => {
    const label = (data: Data) => view(SAT, data).tasks.training.find((t) => t.id === 'cardio:balance')?.label;
    const data = week(SAT);
    expect(label(data)).toMatch(/after VALHALLA$/);
    const friday = week(FRI);
    const moved = withChoice(friday, FRI, second(FRI, 'VALHALLA', FRI, friday));
    checkin(moved, SAT);
    expect(label(moved)).toMatch(/^Easy cardio \d+ min$/);
    expect(view(FRI, moved).insights.find((i) => i.id.startsWith('cardio:'))?.body).toBe('Add it easy on Saturday, or walk it on Sunday.');
    expect(view(FRI, friday).insights.find((i) => i.id.startsWith('cardio:'))?.body).toBe('Add it easy after VALHALLA on Saturday, or walk it on Sunday.');
  });
});
