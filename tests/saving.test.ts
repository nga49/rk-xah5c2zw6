// What is ticked and typed is what is saved: in any order, however quickly, and also when a day is put right later.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RagnarokDB, useDatabase } from '../src/db/db';
import { guardStorage } from '../src/db/guard';
import { loadData, onChange, patchDay, put, saveProfile, setTask } from '../src/db/store';
import { codeOf } from '../src/engine/compose';
import { addDays, weekday } from '../src/engine/dates';
import type { Data, DayRecord } from '../src/engine/model';
import { countedSessions, doneRows, finishedRecord, loggedOn } from '../src/engine/record';
import { weekStats } from '../src/engine/review';
import { codesDone, dayFinished, notDone, scheduledCode, toDoOn, weekPair, withChoice, type WeekChoice } from '../src/engine/schedule';
import type { PlannedExercise } from '../src/engine/session';
import { computeDay, wholeDay } from '../src/engine/today';
import { unitsOf } from '../src/engine/units';
import { PLAN_START } from '../src/plan';
import { takesLoad } from '../src/plan/exercises';
import type { LiftKey, SessionCode } from '../src/plan/types';
import { addProtein, tickWarmup } from '../src/recovery/actions';
import { proteinOn } from '../src/recovery/fuel';
import { doneWeek, suggestRamp, warmupFor } from '../src/recovery/prevention';
import { addMobility, addPastSecond, chooseSecond, chooseTime, finishSession, keepWeight, markExercise, markFittedDone, markSessionDone, removePastSecond, reopenSession, setSteps, tickExercise, tickSet } from '../src/state/actions';
import { checkin, GOOD, makeData, NEUTRAL_1RM, profile, test3rm } from './helpers';

// A plain training week of the second block. Wednesday's GUARDIAN is missed and done on Thursday, with SPARTAN.
const MON = '2026-12-07';
const [WED, THU, FRI, SUN] = [2, 3, 4, 6].map((i) => addDays(MON, i));
const PLAN: SessionCode[] = ['BLADES', 'LEVIATHAN', 'GUARDIAN', 'SPARTAN', 'DRAUPNIR', 'VALHALLA'];
const view = (d: string, data: Data) => computeDay(d, data, new Date(`${d}T08:00:00`));

let db: RagnarokDB;
afterEach(() => db?.close());

/** A phone with this week trained as planned up to `today`, except the days in `missed`. */
async function phone(today: string, missed: string[] = []) {
  db = new RagnarokDB(`saving-${Math.random()}`);
  useDatabase(db);
  await saveProfile(profile());
  await put('recoveryRecords', { id: 'settings', kind: 'settings', enabled: true });
  for (const [lift, kg] of Object.entries(NEUTRAL_1RM)) await put('maxes', { id: `m-${lift}`, date: '2026-10-18', lift, weightKg: kg, reps: 1, e1rm: kg, source: 'benchmark' } as never);
  for (let d = MON; d < today; d = addDays(d, 1)) await patchDay(d, { checkin: GOOD, ...(missed.includes(d) ? {} : { sessionDone: true, sessionCode: PLAN[weekday(d)] }) });
  await patchDay(today, { checkin: GOOD });
}
const now = async (d: string) => {
  const data = await loadData();
  return { data, v: view(d, data), day: data.days.get(d) as DayRecord };
};
/** Adds a second session to a day of this week. */
async function join(on: string, code: SessionCode) {
  const { data, v } = await now(on);
  await chooseSecond(on, weekPair(on, code, on, data, PLAN_START) as WeekChoice, v);
  return now(on);
}
const mix = async () => {
  await phone(THU, [WED]);
  return join(THU, 'GUARDIAN');
};
const of = (rows: PlannedExercise[], code: SessionCode) => rows.filter((e) => codeOf(e.key) === code);
const loaded = (e: PlannedExercise) => takesLoad(e.equipment) && e.role !== 'test';
const shown = (e: PlannedExercise) => (loaded(e) ? e.load?.kg ?? undefined : undefined);
const logOf = (data: Data, d: string, name: string) => data.weights.filter((w) => !w.deleted && w.date === d && w.exercise === name);
const setsOf = (data: Data) => doneWeek(MON, data);

// ---------------------------------------------------------------- which sessions count

describe('which sessions a finished mix counts', () => {
  const pairs = PLAN.flatMap((a, i) => PLAN.filter((b) => b !== a).map((b) => ({ on: addDays(MON, i), a, b })));

  /** The day `a` is planned on, nothing done before it, `b` added, and then trained as `train` says. */
  async function trained({ on, b }: (typeof pairs)[number], train: (rows: PlannedExercise[], v: ReturnType<typeof view>) => Promise<void>) {
    await phone(on, PLAN.map((_, i) => addDays(MON, i)));
    const { v } = await join(on, b);
    await train(v.session.exercises, v);
    return now(on);
  }

  it('every pair, ticked in full, in part or not at all: both, on every count', async () => {
    const ways: Record<string, Parameters<typeof trained>[1]> = {
      full: async (rows, v) => { await Promise.all(rows.map((e) => tickExercise(v.date, e, e.sets, shown(e)))); await finishSession(v.date, v.session, v, 7, {}); },
      // One dot for each exercise, or for one exercise of each session only: it was trained.
      'one set each': async (rows, v) => { await Promise.all(rows.map((e) => tickExercise(v.date, e, 1, shown(e)))); await finishSession(v.date, v.session, v, 7, {}, false); },
      'one exercise each': async (rows, v) => {
        for (const c of [v.session.code, v.session.code2] as SessionCode[]) await tickExercise(v.date, of(rows, c)[0], 1);
        await finishSession(v.date, v.session, v, 7, {}, false);
      },
      nothing: async (_, v) => { await finishSession(v.date, v.session, v, 7, {}); },
    };
    for (const pair of pairs) {
      for (const [way, train] of Object.entries(ways)) {
        const { data, v, day } = await trained(pair, train);
        const what = `${pair.a} + ${pair.b}, ${way}`;
        expect([...codesDone(pair.on, data)].sort(), what).toEqual([pair.a, pair.b].sort());
        expect(dayFinished(day, v.session.code2), what).toBe(true);
        expect(toDoOn(pair.on, data), what).toEqual([]);
        expect(notDone(pair.on, data, PLAN_START), what).not.toContain(pair.b);
        expect(weekStats(SUN, data).sessions, what).toBe(2);
        expect(v.tasks.training.find((t) => t.id === 'session')?.done, what).toBe(true);
        db.close();
      }
    }
  }, 60_000);

  it('one with nothing done stays open, and finishing it later adds it', async () => {
    let { v, day, data } = await mix();
    for (const e of of(v.session.exercises, 'SPARTAN')) await tickExercise(THU, e, e.sets, shown(e));
    await finishSession(THU, v.session, v, 7, { squat: 'easy' }, false);
    ({ v, day, data } = await now(THU));
    expect(codesDone(THU, data)).toEqual(['SPARTAN']);
    expect(toDoOn(THU, data)).toEqual(['GUARDIAN']);
    expect(dayFinished(day, 'GUARDIAN')).toBe(false);
    // Finish GUARDIAN: whatever was done of it, this button is about that one.
    await tickExercise(THU, of(v.session.exercises, 'GUARDIAN')[0], 1);
    ({ v } = await now(THU));
    await finishSession(THU, v.session, v, 8, {}, false, ['SPARTAN', 'GUARDIAN']);
    ({ day, data } = await now(THU));
    expect([...codesDone(THU, data)].sort()).toEqual(['GUARDIAN', 'SPARTAN']);
    expect(day.feedback).toEqual({ rpe: 8, lifts: { squat: 'easy' } });
  });

  it('said by hand, it is what was said, and every set stays', async () => {
    let { v, day, data } = await mix();
    const [s] = of(v.session.exercises, 'SPARTAN');
    const [g] = of(v.session.exercises, 'GUARDIAN');
    await tickExercise(THU, s, s.sets, shown(s));
    await tickExercise(THU, g, 1);
    await finishSession(THU, v.session, v, 7, {}, false, ['SPARTAN']);
    ({ day, data } = await now(THU));
    expect(codesDone(THU, data)).toEqual(['SPARTAN']);
    expect(day.session).toMatchObject({ [s.key]: s.sets, [g.key]: 1 });
    expect(toDoOn(THU, data)).toEqual(['GUARDIAN']);
    // A session finished before is never taken back by a later answer.
    ({ v } = await now(THU));
    await finishSession(THU, v.session, v, 7, {}, false, ['GUARDIAN']);
    expect([...codesDone(THU, (await now(THU)).data)].sort()).toEqual(['GUARDIAN', 'SPARTAN']);
  });

  it('one left out for time is not marked done unless that is said; a rep-max test that was done is the day\'s own session', () => {
    // Test week, a short mix: the tests and what the week needs most fill the time.
    const left: string[] = [];
    let tests = 0;
    for (let i = 0; i < 6; i++) {
      const on = addDays('2027-01-04', i);
      for (const b of PLAN) {
        for (const tested of [false, true]) {
          const data = makeData();
          checkin(data, on);
          const choice = weekPair(on, b, on, data, PLAN_START);
          if (!choice?.second) continue;
          const next = withChoice(data, on, choice);
          next.days = new Map(next.days).set(on, { ...(next.days.get(on) as DayRecord), fit: { min: 45, style: 'lifts' } });
          const todo = view(on, next).session.exercises.filter((e) => e.role === 'test' && e.lift);
          if (tested) next.maxes = [...next.maxes, ...todo.map((e) => test3rm(e.lift as LiftKey, 100, on))];
          const plan = view(on, next).session;
          const day = next.days.get(on);
          const codes = [plan.code, plan.code2] as SessionCode[];
          const what = `${codes.join(' + ')}${tested ? ', tested' : ''}`;
          const rows = doneRows(plan, day, loggedOn(on, next), true);
          const here = new Set(rows.map(({ e }) => (e.role === 'test' ? plan.code : codeOf(e.key))));
          expect(countedSessions(plan, day, rows), what).toEqual(codes.filter((c) => here.has(c)));
          if (tested && todo.length) {
            tests += 1;
            expect(countedSessions(plan, day, rows), what).toContain(plan.code);
          }
          const open = codes.find((c) => !here.has(c));
          if (!open) continue;
          left.push(what);
          const saved = finishedRecord(plan, day, rows);
          expect([saved.sessionCode, saved.sessionCode2], what).not.toContain(open);
          expect(finishedRecord(plan, day, rows, codes), what).toMatchObject({ sessionCode: codes[0], sessionCode2: codes[1] });
        }
      }
    }
    expect(left.length).toBeGreaterThan(0);
    expect(tests).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- weights

describe('a weight typed for an exercise', () => {
  const KG = 62.5;
  /** An ordinary day, and the mixed one. */
  const days: [string, () => Promise<Awaited<ReturnType<typeof now>>>][] = [
    ['an ordinary day', async () => { await phone(THU); return now(THU); }],
    ['a mix of two', mix],
  ];
  const row = (v: ReturnType<typeof view>) => v.session.exercises.find((e) => loaded(e) && e.load?.kg != null && e.sets > 2) as PlannedExercise;

  it.each(days)('%s: saved whether it is typed before the sets, between two of them or after the last', async (_, start) => {
    const orders: Record<string, (d: string, e: PlannedExercise) => Promise<void>> = {
      before: async (d, e) => { await keepWeight(d, e, KG); for (let i = 1; i <= e.sets; i++) await tickExercise(d, e, i, KG); },
      between: async (d, e) => { await tickExercise(d, e, 1, shown(e)); await keepWeight(d, e, KG); for (let i = 2; i <= e.sets; i++) await tickExercise(d, e, i, KG); },
      after: async (d, e) => { for (let i = 1; i <= e.sets; i++) await tickExercise(d, e, i, shown(e)); await keepWeight(d, e, KG); },
      'after, with some sets missing': async (d, e) => { await tickExercise(d, e, e.sets - 1, shown(e)); await keepWeight(d, e, KG); },
      'and no set ticked': async (d, e) => { await keepWeight(d, e, KG); },
      'once the day is finished': async () => undefined,
    };
    for (const [order, train] of Object.entries(orders)) {
      const { v } = await start();
      const e = row(v);
      expect(shown(e)).not.toBe(KG);
      await train(v.date, e);
      await finishSession(v.date, (await now(v.date)).v.session, v, 7, {}, true);
      if (order === 'once the day is finished') await keepWeight(v.date, e, KG);
      const { data } = await now(v.date);
      expect(logOf(data, v.date, e.name), order).toMatchObject([{ kg: KG, assumed: false, mark: null }]);
      // The others: the suggestion, marked as an assumption.
      const other = v.session.exercises.find((x) => x.name !== e.name && loaded(x) && x.load?.kg != null) as PlannedExercise;
      expect(logOf(data, v.date, other.name), order).toMatchObject([{ kg: other.load?.kg, assumed: true }]);
      db.close();
    }
  }, 30_000);

  it('is what the next session builds on, in whatever order it was typed', async () => {
    /** An accessory done at 40 kg last week, trained today as `train` says, and what it is given a week later. */
    const next = async (train: (d: string, e: PlannedExercise) => Promise<void>) => {
      await phone(THU);
      const name = 'Seated Leg Curl';
      await put('weights', { id: 'last', date: addDays(THU, -7), exercise: name, kg: 40, mark: null });
      const { v } = await now(THU);
      const e = v.session.exercises.find((x) => x.name === name) as PlannedExercise;
      await train(THU, e);
      await finishSession(THU, v.session, v, 7, {});
      const { data } = await now(THU);
      const later = view(addDays(THU, 7), data).session.exercises.find((x) => x.name === name) as PlannedExercise;
      db.close();
      return { was: e.load?.kg as number, is: later.load?.kg as number };
    };
    const heavy = (e: PlannedExercise) => (e.load?.kg as number) + 10;
    const before = await next(async (d, e) => { await keepWeight(d, e, heavy(e)); await tickExercise(d, e, e.sets, heavy(e)); });
    const after = await next(async (d, e) => { await tickExercise(d, e, e.sets, shown(e)); await keepWeight(d, e, heavy(e)); });
    const never = await next(async (d, e) => { await tickExercise(d, e, e.sets, shown(e)); });
    expect(after).toEqual(before);
    expect(after.is).toBeGreaterThanOrEqual(after.was + 10);
    expect(never.is).toBeLessThan(after.is);
  });

  it('typed but skipped: not in the log, and still in its field', async () => {
    const { v } = await mix();
    const e = row(v);
    const [g] = of(v.session.exercises, 'GUARDIAN');
    await keepWeight(THU, e, KG);
    await tickExercise(THU, g, g.sets, shown(g));
    await finishSession(THU, v.session, v, 7, {}, false);
    const { data, day } = await now(THU);
    expect(logOf(data, THU, e.name)).toEqual([]);
    expect(day.typed).toEqual({ [e.name]: KG });
  });

  it('sets ticked by mistake can be taken back, with the weight and Clean or Hard still there when they return', async () => {
    const { v } = await mix();
    const e = row(v);
    await tickExercise(THU, e, e.sets, KG);
    await markExercise(THU, e.name, 'hard');
    await tickExercise(THU, e, 0, KG);
    let { data, day } = await now(THU);
    expect(logOf(data, THU, e.name)).toEqual([]);
    // As if it was never touched, but for the weight that was used.
    expect(day.session).toEqual({});
    expect(day.typed).toEqual({ [e.name]: KG });
    await tickExercise(THU, e, e.sets, KG);
    ({ data, day } = await now(THU));
    expect(logOf(data, THU, e.name)).toMatchObject([{ kg: KG, mark: 'hard', assumed: false }]);
    expect(data.weights.filter((w) => w.date === THU && w.exercise === e.name)).toHaveLength(1);
    // The last set only: three done, the weight stays.
    await tickExercise(THU, e, e.sets - 1, KG);
    ({ data, day } = await now(THU));
    expect(day.session).toEqual({ [e.key]: e.sets - 1 });
    expect(logOf(data, THU, e.name)).toMatchObject([{ kg: KG }]);
    // Typed and emptied again: back to nothing typed.
    await keepWeight(THU, e, undefined);
    ({ data, day } = await now(THU));
    expect(day.typed).toEqual({});
    expect(logOf(data, THU, e.name)).toEqual([]);
  });

  it('a finished day keeps a set count of none as none, on an ordinary day too', async () => {
    await phone(THU);
    const { v } = await now(THU);
    await finishSession(THU, v.session, v, 7, {});
    const e = row(v);
    const before = setsOf((await now(THU)).data);
    await tickExercise(THU, e, 0);
    const { data, day } = await now(THU);
    expect(day.session).toEqual({ [e.key]: 0 });
    expect(logOf(data, THU, e.name)).toEqual([]);
    expect(setsOf(data)).not.toEqual(before);
    await tickExercise(THU, e, e.sets, KG);
    expect(setsOf((await now(THU)).data)).toEqual(before);
  });
});

// ---------------------------------------------------------------- quick taps

describe('quick taps', () => {
  it('every set of every exercise is stored when they are all tapped at once', async () => {
    const { v } = await mix();
    const rows = v.session.exercises;
    let heard = 0;
    const off = onChange(() => { heard += 1; });
    await Promise.all([
      ...rows.flatMap((e) => Array.from({ length: e.sets }, (_, i) => tickExercise(THU, e, i + 1, shown(e)))),
      setSteps(THU, 9000),
      setTask(THU, 'habit', true),
      addMobility(THU, 10),
      addMobility(THU, 15),
      addProtein(THU, 20),
      addProtein(THU, 30),
      addProtein(THU, 40),
    ]);
    off();
    const { data, day } = await now(THU);
    expect(day.session).toEqual(Object.fromEntries(rows.map((e) => [e.key, e.sets])));
    expect(day).toMatchObject({ steps: 9000, mobilityMin: 25, tasks: { habit: true } });
    expect(proteinOn(THU, data)).toBe(90);
    for (const e of rows.filter((x) => shown(x) != null)) expect(logOf(data, THU, e.name), e.name).toHaveLength(1);
    // The backup hears of every one of them.
    expect(heard).toBeGreaterThanOrEqual(rows.reduce((n, e) => n + e.sets, 0));
    await finishSession(THU, v.session, v, 8, {});
    expect(weekStats(SUN, (await now(THU)).data).sessions).toBe(4);
  });

  it('warm-up sets too', async () => {
    await phone(THU);
    const ramp = suggestRamp(100, 'barbell', unitsOf(profile()));
    expect(ramp.length).toBeGreaterThan(2);
    await Promise.all(ramp.map((_, i) => tickWarmup(THU, 'Barbell Back Squat', 100, ramp, i, true)));
    const { data } = await now(THU);
    expect(warmupFor(THU, 'Barbell Back Squat', data)?.sets.map((s) => s.done)).toEqual(ramp.map(() => true));
  });
});

// ---------------------------------------------------------------- put right afterwards

describe('a day put right afterwards', () => {
  const sum = (day: DayRecord, code: SessionCode) => Object.entries(day.session ?? {}).filter(([k]) => codeOf(k) === code).reduce((n, [, x]) => n + x, 0);

  /** What the app used to save for less than half of the second one: its sets, but only the first one done. */
  async function oldRecord() {
    const { v } = await mix();
    for (const e of of(v.session.exercises, 'SPARTAN')) await tickExercise(THU, e, e.sets, shown(e));
    const some = of(v.session.exercises, 'GUARDIAN').slice(0, 2);
    for (const e of some) await tickExercise(THU, e, e.sets, shown(e));
    await finishSession(THU, v.session, v, 7, { squat: 'right' }, false, ['SPARTAN']);
    return { plan: v.session, some };
  }

  it('the same day: finishing the other one is enough', async () => {
    const { plan, some } = await oldRecord();
    const { v } = await now(THU);
    await finishSession(THU, v.session, v, undefined, {}, false, ['SPARTAN', 'GUARDIAN']);
    const { data, day } = await now(THU);
    expect([...codesDone(THU, data)].sort()).toEqual(['GUARDIAN', 'SPARTAN']);
    expect(sum(day, 'GUARDIAN')).toBe(some.reduce((n, e) => n + e.sets, 0));
    expect(sum(day, 'SPARTAN')).toBe(of(plan.exercises, 'SPARTAN').reduce((n, e) => n + e.sets, 0));
    expect(day.feedback).toEqual({ rpe: 7, lifts: { squat: 'right' } });
  });

  it('a day later: both count, every exercise can still be ticked and its weight typed', async () => {
    const { plan, some } = await oldRecord();
    await patchDay(FRI, { checkin: GOOD });
    let { v, data, day } = await now(THU);
    await markFittedDone(THU, v.session, ['SPARTAN', 'GUARDIAN']);
    ({ v, data, day } = await now(THU));
    expect([...codesDone(THU, data)].sort()).toEqual(['GUARDIAN', 'SPARTAN']);
    expect(sum(day, 'GUARDIAN')).toBe(some.reduce((n, e) => n + e.sets, 0));
    // The record lists what was done; to put it right, everything the day offered is there.
    const all = wholeDay(v, data).exercises;
    expect(all.map((e) => e.name).sort()).toEqual(plan.exercises.map((e) => e.name).sort());
    expect(v.session.exercises.length).toBeLessThan(all.length);
    const missing = of(all, 'GUARDIAN').filter((e) => !some.some((x) => x.name === e.name));
    for (const e of missing) await tickExercise(THU, e, e.sets, loaded(e) ? 40 : undefined);
    const first = of(all, 'SPARTAN').find((e) => loaded(e)) as PlannedExercise;
    await keepWeight(THU, first, 90);
    ({ v, data, day } = await now(THU));
    expect(sum(day, 'GUARDIAN')).toBe(of(plan.exercises, 'GUARDIAN').reduce((n, e) => n + e.sets, 0));
    for (const e of missing.filter(loaded)) expect(logOf(data, THU, e.name), e.name).toMatchObject([{ kg: 40, assumed: false }]);
    expect(logOf(data, THU, first.name)).toMatchObject([{ kg: 90, assumed: false }]);
    expect(v.session.exercises).toHaveLength(all.length);
    expect(weekStats(SUN, data).sessions).toBe(4);
    // Put right, the week is what it would have been.
    db.close();
    const { v: again } = await mix();
    for (const e of again.session.exercises) await tickExercise(THU, e, e.sets, shown(e));
    await finishSession(THU, again.session, again, 7, {});
    expect(setsOf(data)).toEqual(setsOf((await now(THU)).data));
  });

  it('a session gone and added again as a second one counts once', async () => {
    const { some } = await oldRecord();
    const { v, data } = await now(THU);
    const count = setsOf(data);
    // Taken out of the week: its sets stay, by exercise name.
    await chooseSecond(THU, weekPair(THU, null, THU, data, PLAN_START) as WeekChoice, v);
    const alone = await now(THU);
    expect(codesDone(THU, alone.data)).toEqual(['SPARTAN']);
    expect(setsOf(alone.data)).toEqual(count);
    await patchDay(FRI, { checkin: GOOD });
    await addPastSecond(THU, 'GUARDIAN', (await now(THU)).v, FRI);
    const { data: both, day } = await now(THU);
    expect([...codesDone(THU, both)].sort()).toEqual(['GUARDIAN', 'SPARTAN']);
    expect(Object.entries(day.session ?? {}).filter(([k, n]) => k.startsWith('DID:') && n > 0)).toEqual([]);
    expect(sum(day, 'GUARDIAN')).toBe(some.reduce((n, e) => n + e.sets, 0));
    expect(setsOf(both)).toEqual(count);
  });

  it('joined again the same day, its sets are back in their own rows', async () => {
    const { v } = await mix();
    const [g, h] = of(v.session.exercises, 'GUARDIAN');
    await tickExercise(THU, g, g.sets, shown(g));
    await tickExercise(THU, h, 1, shown(h));
    const count = setsOf((await now(THU)).data);
    const ticked = await now(THU);
    await chooseSecond(THU, weekPair(THU, null, THU, ticked.data, PLAN_START) as WeekChoice, ticked.v);
    expect(setsOf((await now(THU)).data)).toEqual(count);
    const { data, day, v: back } = await join(THU, 'GUARDIAN');
    expect(day.session).toMatchObject({ [g.key]: g.sets, [h.key]: 1 });
    expect(back.session.exercises.filter((e) => e.name === g.name || e.name === h.name)).toHaveLength(2);
    expect(setsOf(data)).toEqual(count);
  });

  it('a correction to the first session stays when the added one is removed', async () => {
    await phone(FRI, [WED]);
    await addPastSecond(THU, 'GUARDIAN', (await now(THU)).v, FRI);
    const { v, data } = await now(THU);
    const s = of(wholeDay(v, data).exercises, 'SPARTAN')[1];
    await tickExercise(THU, s, 1);
    await removePastSecond(THU, FRI);
    const { data: left, day } = await now(THU);
    expect(codesDone(THU, left)).toEqual(['SPARTAN']);
    expect(day.session).toEqual({ [s.key]: 1 });
  });

  it('ticked off afterwards: weights typed that day are logged, and none is invented', async () => {
    for (const way of ['ordinary', 'short'] as const) {
      await phone(THU);
      if (way === 'short') await chooseTime(THU, (await now(THU)).v, { min: 30, style: 'lifts' });
      const { v } = await now(THU);
      const e = v.session.exercises.find((x) => loaded(x) && x.load?.kg != null) as PlannedExercise;
      await keepWeight(THU, e, 55);
      if (way === 'short') await markFittedDone(THU, v.session, ['SPARTAN']);
      else await markSessionDone(THU, 'SPARTAN', v.session);
      const { data } = await now(THU);
      expect(data.weights.filter((w) => w.date === THU && !w.deleted), way).toMatchObject([{ exercise: e.name, kg: 55, assumed: false }]);
      expect(codesDone(THU, data)).toEqual(['SPARTAN']);
      db.close();
    }
  });

  it('reopened, nothing is lost: ticks, weights and answers', async () => {
    const { v } = await mix();
    await tickExercise(THU, v.session.exercises[0], 2, 50);
    await finishSession(THU, v.session, v, 9, { squat: 'easy' });
    const done = await now(THU);
    await reopenSession(THU);
    const { data, day } = await now(THU);
    expect(day).toMatchObject({ sessionDone: false, session: done.day.session, feedback: { rpe: 9, lifts: { squat: 'easy' } } });
    expect(data.weights).toEqual(done.data.weights);
    expect(scheduledCode(THU, data)).toBe('SPARTAN');
    expect(toDoOn(THU, data).sort()).toEqual(['GUARDIAN', 'SPARTAN']);
  });

  it('a tick left as none before the day is finished is no tick', async () => {
    await phone(FRI);
    const { v } = await now(FRI);
    await tickSet(FRI, v.session.exercises[0].key, 2);
    await tickSet(FRI, v.session.exercises[0].key, 0);
    expect((await now(FRI)).day.session).toEqual({});
  });
});

// ---------------------------------------------------------------- storage that went away

describe('storage that stopped answering', () => {
  function screen() {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    const kept = new Map<string, string>();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    return { doc, win };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it('loads the app again when it comes back to the screen or a save fails, once, then says so', async () => {
    await phone(THU);
    const { doc, win } = screen();
    const reload = vi.fn();
    const stuck = vi.fn();
    const off = guardStorage(reload, stuck);
    // Everything answers: nothing happens, whatever else went wrong.
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('unhandledrejection'));
    await settle();
    expect(reload).not.toHaveBeenCalled();
    db.close();
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(reload).not.toHaveBeenCalled();
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    win.dispatchEvent(new Event('unhandledrejection'));
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    // Still nothing right after: no endless loading.
    win.dispatchEvent(new Event('unhandledrejection'));
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(stuck).toHaveBeenCalledTimes(1);
    off();
    win.dispatchEvent(new Event('unhandledrejection'));
    await settle();
    expect(stuck).toHaveBeenCalledTimes(1);
  });

  it('the rest timer goes on after the app loaded itself again', async () => {
    screen();
    vi.resetModules();
    const first = await import('../src/state/hooks');
    first.startRest(90, 'Barbell Back Squat · set 2 of 4');
    const running = first.timerNow();
    first.keepTimer();
    vi.resetModules();
    const again = await import('../src/state/hooks');
    expect(again.timerNow()).toEqual(running);
    vi.resetModules();
    expect((await import('../src/state/hooks')).timerNow()).toBeNull();
  });
});
