// What was trained stays what it was, whatever is logged or chosen later: a check-in, an injury, a trip, a healed area.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { RagnarokDB, useDatabase } from '../src/db/db';
import { loadData, patchDay, put, saveProfile } from '../src/db/store';
import { codeOf } from '../src/engine/compose';
import { addDays } from '../src/engine/dates';
import type { Checkin, Data, DayRecord, SessionType } from '../src/engine/model';
import { countedSessions, doneRows, loggedOn } from '../src/engine/record';
import { codesDone, dayFinished, sessionsOn, toDoOn, todayChoices, weekPair, type WeekChoice } from '../src/engine/schedule';
import type { PlannedExercise } from '../src/engine/session';
import { computeDay, wholeDay } from '../src/engine/today';
import { PLAN_START } from '../src/plan';
import type { ISODate } from '../src/plan/types';
import { weekVolume } from '../src/recovery/goal';
import { REGIONS } from '../src/recovery/model';
import { doneWeek, servedOn } from '../src/recovery/prevention';
import { addPastSecond, chooseSecond, chooseSession, chooseTime, finishSession, markFittedDone, pausePlan, removePastSecond, reopenSession, saveCheckin, setOverride, setTravel, syncReadiness, tickExercise, tickRounds } from '../src/state/actions';
import { GOOD, NEUTRAL_1RM, profile } from './helpers';

// The second block. Wednesday's GUARDIAN is missed and done on Thursday, with SPARTAN.
const MON = '2026-12-07';
const [WED, THU, FRI] = [2, 3, 4].map((i) => addDays(MON, i));
const view = (d: ISODate, data: Data) => computeDay(d, data, new Date(`${d}T08:00:00`));

let db: RagnarokDB;
afterEach(() => db?.close());

const now = async (d: ISODate = THU) => {
  const data = await loadData();
  return { data, v: view(d, data), day: data.days.get(d) as DayRecord };
};
/** What the screens do whenever a day changes. */
const seen = async (d: ISODate = THU) => {
  const { v } = await now(d);
  if (v.decision.readiness) await syncReadiness(v);
};

const MIDDLE = ['neck', 'chest', 'upper-back', 'lower-back', 'abdomen'];
const injury = (region: string, start: ISODate) => put('injuries', { id: 'i', region, side: MIDDLE.includes(region) ? 'midline' : 'left', start, type: 'muscle' } as never);
const pain = (n: number, more = {}) => put('injuryCheckins', { id: `ic:i:${THU}`, injuryId: 'i', date: THU, painRest: n, painWalk: n, painSession: n, ...more } as never);

/** Thursday morning, trained as planned until then but for Wednesday. `before`: an injury from last week. */
async function phone(before?: string) {
  db = new RagnarokDB(`kept-${Math.random()}`);
  useDatabase(db);
  await saveProfile(profile());
  await put('recoveryRecords', { id: 'settings', kind: 'settings', enabled: true });
  for (const [lift, kg] of Object.entries(NEUTRAL_1RM)) await put('maxes', { id: `m-${lift}`, date: '2026-10-18', lift, weightKg: kg, reps: 1, e1rm: kg, source: 'benchmark' } as never);
  if (before) {
    await injury(before, addDays(THU, -9));
    await pain(1);
  }
  for (let d = MON; d <= THU; d = addDays(d, 1)) {
    await patchDay(d, { checkin: GOOD });
    if (d < THU && d !== WED) await finishSession(d, (await now(d)).v.session, (await now(d)).v, 7, {});
    await seen(d);
  }
}

type Mode = 'ordinary' | 'mix' | 'short' | 'circuit';
async function planned(mode: Mode) {
  const { data, v } = await now();
  if (mode === 'mix') await chooseSecond(THU, weekPair(THU, 'GUARDIAN', THU, data, PLAN_START) as WeekChoice, v);
  if (mode === 'short') await chooseTime(THU, v, { min: 30, style: 'lifts' });
  if (mode === 'circuit') await chooseTime(THU, v, { min: 20, style: 'hiit' });
  return now();
}
const tickAll = async (rows: PlannedExercise[]) => {
  for (const e of rows) await tickExercise(THU, e, e.sets, 40);
};

const check = (over: Partial<Checkin>) => () => saveCheckin(THU, { ...GOOD, ...over });
type Later = { act: () => Promise<unknown>; before?: string; type?: SessionType };
/** Everything that changes a day's plan. */
const LATER: Record<string, Later> = {
  'a check-in that says Moderate': { act: check({ sleepMin: 355, sleepScore: 75 }), type: 'Moderate' },
  'a check-in that says Light': { act: check({ sleepMin: 355, sleepScore: 65, energy: 3 }), type: 'Light' },
  'a check-in that says Recovery': { act: check({ sleepMin: 240, sleepScore: 30, energy: 1, stress: 5 }), type: 'Recovery' },
  'back pain 4': { act: check({ backPain: 4 }), type: 'Spine-sparing' },
  'back pain 7': { act: check({ backPain: 7 }), type: 'Recovery' },
  'knee pain 4': { act: check({ kneePain: 4 }), type: 'Knee-sparing' },
  'knee pain 7': { act: check({ kneePain: 7 }), type: 'Upper only' },
  'a type chosen by hand': { act: () => setOverride(THU, 'Light'), type: 'Light' },
  'travel mode': { act: () => setTravel(THU, true), type: 'Travel' },
  'the plan paused from today': { act: () => pausePlan(THU, 7) },
  'an early reload week': { act: () => put('plan', { id: 'r', kind: 'reload', date: THU, until: addDays(MON, 6) } as never) },
  'a warning sign': { act: async () => { await injury('calf', THU); await pain(6, { flags: ['chest-or-breath'] }); } },
  ...Object.fromEntries(REGIONS.flatMap((r): [string, Later][] => [
    [`a new injury: ${r}`, { act: async () => { await injury(r, THU); await pain(4); } }],
    [`an injury getting worse: ${r}`, { act: () => pain(8), before: r }],
    [`an injury healed: ${r}`, { act: () => put('recoveryRecords', { id: 'ev', kind: 'injuryEvent', injuryId: 'i', date: THU, event: 'cleared', status: 'cleared', by: 'owner' } as never), before: r }],
  ])),
};
const SOME = ['a check-in that says Moderate', 'a check-in that says Light', 'a check-in that says Recovery', 'back pain 4', 'knee pain 7', 'travel mode', 'a warning sign', 'a new injury: knee', 'an injury healed: calf', 'an early reload week', 'the plan paused from today'];

const list = (rows: PlannedExercise[]) => rows.map((e) => [e.key, e.name, e.sets]);
/** All that a finished day shows and counts. */
const facts = ({ data, v, day }: Awaited<ReturnType<typeof now>>) => ({
  title: v.session.title,
  task: v.tasks.training.find((t) => t.id === 'session')?.done,
  rows: list(v.session.exercises),
  whole: list(wholeDay(v, data).exercises),
  codes: codesDone(THU, data),
  finished: dayFinished(day, v.session.code2),
  week: doneWeek(MON, data),
  goal: weekVolume(FRI, data).map((m) => [m.muscle, m.performed]),
});

it('the check-ins used here give the types they are meant to', async () => {
  for (const [name, { act, type }] of Object.entries(LATER)) {
    if (!type) continue;
    await phone();
    await act();
    expect((await now()).v.decision.type, name).toBe(type);
    db.close();
  }
});

describe('finished, then something is logged', () => {
  const finish = async (mode: Mode, how: 'ticked' | 'some' | 'blank') => {
    const { v } = await planned(mode);
    const rows = v.session.exercises;
    if (mode === 'circuit') await tickRounds(THU, rows.filter((e) => e.key.startsWith('HIIT:')).map((e) => e.key), 3);
    else if (how === 'ticked') await tickAll(rows);
    // Every other one, and something of both sessions.
    else if (how === 'some') await tickAll(rows.filter((e, i) => i % 2 === 0 || rows.findIndex((x) => codeOf(x.key) === codeOf(e.key)) === i));
    const next = await now();
    await finishSession(THU, next.v.session, next.v, 7, {}, how !== 'some');
    await seen();
    return now();
  };

  it.each([['mix', Object.keys(LATER)], ['ordinary', Object.keys(LATER)], ['short', SOME], ['circuit', SOME.filter((n) => !LATER[n].before)]] as [Mode, string[]][])('%s: the same exercises, sets, weeks and sessions', async (mode, names) => {
    for (const name of names) {
      const { act, before } = LATER[name];
      await phone(before);
      // Blank rows of a day finished the usual way count as done, so its list matters most.
      const done = facts(await finish(mode, mode === 'ordinary' ? 'blank' : 'some'));
      expect(done.rows.length, name).toBeGreaterThan(1);
      await act();
      await seen();
      expect(facts(await now()), name).toEqual(done);
      db.close();
    }
  }, 60_000);

  it('opened again and finished again, it is the same day', async () => {
    for (const mode of ['mix', 'ordinary', 'short', 'circuit'] as Mode[]) for (const name of SOME) {
      const { act, before } = LATER[name];
      // No circuits with a leg injury.
      if (mode === 'circuit' && before) continue;
      await phone(before);
      const done = facts(await finish(mode, 'ticked'));
      await act();
      await seen();
      await reopenSession(THU);
      await seen();
      const { v } = await now();
      await finishSession(THU, v.session, v, 7, {}, false);
      const again = facts(await now());
      expect({ ...again, rows: [...again.rows].sort(), whole: 0, title: 0 }, `${mode}, ${name}`).toEqual({ ...done, rows: [...done.rows].sort(), whole: 0, title: 0 });
      db.close();
    }
  }, 60_000);

  it('opened again, a new check-in counts for what is still to do, and what was done stays', async () => {
    await phone();
    await finish('ordinary', 'some');
    await reopenSession(THU);
    expect((await now()).v.session.mods.type).toBe('Full');
    await check({ backPain: 4 })();
    const { v, day } = await now();
    expect(v.session.mods.type).toBe('Spine-sparing');
    for (const { key, name, sets } of day.trained?.rows ?? []) if (day.session?.[key]) expect(v.session.exercises.find((e) => e.key === key), name).toMatchObject({ name, sets });
  });

  it('a second session added to it afterwards and removed again leaves it as it was', async () => {
    for (const name of ['back pain 4', 'a new injury: knee', 'travel mode']) {
      await phone();
      const done = facts(await finish('ordinary', 'some'));
      await LATER[name].act();
      await patchDay(FRI, { checkin: GOOD });
      await addPastSecond(THU, 'GUARDIAN', (await now()).v, FRI);
      const both = await now();
      expect([...codesDone(THU, both.data)].sort(), name).toEqual(['GUARDIAN', 'SPARTAN']);
      const all = both.v.session.exercises;
      for (const [key, , sets] of done.rows) expect(all.find((e) => e.key === key)?.sets, name).toBe(sets);
      expect(all.filter((e) => codeOf(e.key) === 'GUARDIAN').length, name).toBeGreaterThan(2);
      await removePastSecond(THU, FRI);
      expect(facts(await now()), name).toEqual(done);
      db.close();
    }
  });

  it('writes down the type of the day, and every exercise offered with its sets', async () => {
    await phone();
    const { v } = await planned('mix');
    await tickExercise(THU, v.session.exercises[0], 1, 50);
    await finishSession(THU, v.session, v, 7, {}, false);
    const { day } = await now();
    expect(day.trained).toEqual({ type: 'Full', rows: v.session.exercises.map(({ key, name, sets }) => ({ key, name, sets })) });
  });
});

describe('halfway through, then something is logged', () => {
  it.each(['mix', 'ordinary'] as Mode[])('%s: every set done stays with its exercise, once, and the day can be finished', async (mode) => {
    for (const [name, { act, before }] of Object.entries(LATER)) {
      await phone(before);
      const { v } = await planned(mode);
      const some = v.session.exercises.filter((_, i) => i % 2 === 0);
      await tickAll(some);
      const week = doneWeek(MON, (await now()).data);
      const codes = [...new Set(some.map((e) => codeOf(e.key)).filter(Boolean))].sort();
      await act();
      await seen();
      const half = await now();
      const has = (rows: PlannedExercise[]) => some.map((e) => rows.filter((x) => x.name === e.name).map((x) => [x.key, Math.min(x.sets, half.day.session?.[x.key] ?? 0)]));
      const want = some.map((e) => [[e.key, e.sets]]);
      expect(has(half.v.session.exercises), name).toEqual(want);
      expect(doneWeek(MON, half.data), name).toEqual(week);
      await finishSession(THU, half.v.session, half.v, 7, {}, false);
      const done = await now();
      expect(done.v.session.exercises.filter((e) => some.some((x) => x.name === e.name)), name).toHaveLength(some.length);
      expect(dayFinished(done.day, null), name).toBe(true);
      if (mode === 'mix') expect(codesDone(THU, done.data), name).toEqual(expect.arrayContaining(codes));
      else expect(codesDone(THU, done.data), name).toEqual(['SPARTAN']);
      db.close();
    }
  }, 60_000);

  it('another session chosen after a few sets: they stay on the day', async () => {
    await phone();
    const { v, data } = await planned('ordinary');
    const [a, b] = v.session.exercises;
    await tickExercise(THU, a, a.sets, 80);
    await tickExercise(THU, b, 1, 60);
    const week = doneWeek(MON, (await now()).data);
    await chooseSession(THU, todayChoices(THU, data, PLAN_START).choices.find((c) => c.code === 'GUARDIAN') as WeekChoice);
    const next = await now();
    expect(next.v.session.code).toBe('GUARDIAN');
    expect(list(next.v.session.exercises)).toEqual(expect.arrayContaining([[a.key, a.name, a.sets], [b.key, b.name, 1]]));
    expect(doneWeek(MON, next.data)).toEqual(week);
  });

  it('an easier version is only for the sets still to do', async () => {
    await phone();
    const { v } = await planned('ordinary');
    const squat = v.session.exercises[0];
    await tickExercise(THU, squat, squat.sets - 1, 80);
    await LATER['back pain 4'].act();
    const { v: after } = await now();
    expect(after.session.exercises.find((e) => e.key === squat.key)).toMatchObject({ name: squat.name, sets: squat.sets - 1 });
    const easier = after.session.exercises.find((e) => e.key === `REC:${squat.key}`) as PlannedExercise;
    expect(easier.name).not.toBe(squat.name);
    expect(easier.sets).toBe(1);
    await tickExercise(THU, easier, 1, 100);
    const { data, day } = await now();
    expect(day.session).toMatchObject({ [squat.key]: squat.sets - 1, [easier.key]: 1 });
    expect(data.weights.filter((w) => w.date === THU && w.exercise === easier.name)).toMatchObject([{ kg: 100 }]);
  });
});

describe('a mix with an injury that leaves nothing of one session', () => {
  it.each(['quad', 'knee'])('%s: finishing counts both, as it does on a day of its own', async (region) => {
    await phone(region);
    const { v, data, day } = await planned('mix');
    expect(v.session.exercises.some((e) => codeOf(e.key) === 'SPARTAN')).toBe(false);
    expect(v.session.empty).toEqual(['SPARTAN']);
    const g = v.session.exercises.find((e) => codeOf(e.key) === 'GUARDIAN') as PlannedExercise;
    // Nothing ticked yet: the sheet has nothing to ask.
    expect(countedSessions(v.session, day, doneRows(v.session, day, loggedOn(THU, data), true))).toHaveLength(2);
    await tickExercise(THU, g, 1);
    const next = await now();
    await finishSession(THU, next.v.session, next.v, 7, {}, false);
    const done = await now();
    expect([...codesDone(THU, done.data)].sort()).toEqual(['GUARDIAN', 'SPARTAN']);
    expect(toDoOn(THU, done.data)).toEqual([]);
  });

  it('one only left out for time is not empty: it stays open', async () => {
    await phone();
    const { v } = await planned('mix');
    expect(v.session.empty).toBeUndefined();
  });
});

describe('the second of two sessions, finished on its own', () => {
  /** GUARDIAN trained out of the mix, SPARTAN skipped from the first exercise to the last. */
  const half = async () => {
    await phone();
    const { v } = await planned('mix');
    await tickAll(v.session.exercises.filter((e) => codeOf(e.key) === 'GUARDIAN'));
    await finishSession(THU, v.session, v, 7, {}, false);
    const open = await now();
    expect(sessionsOn(THU, open.data)).toEqual({ code: 'GUARDIAN', extra: 'SPARTAN' });
    expect(toDoOn(THU, open.data)).toEqual(['SPARTAN']);
    const asked = open.v.session.exercises.filter((e) => codeOf(e.key) === 'SPARTAN');
    const mixed = new Map(v.session.exercises.map((e) => [e.key, e.sets]));
    // With the evening to itself it asks for more than it did in the mix.
    expect(asked.some((e) => mixed.has(e.key) && e.sets > (mixed.get(e.key) as number))).toBe(true);
    return { v: open.v, asked };
  };
  const ways: Record<string, (v: Awaited<ReturnType<typeof half>>) => Promise<unknown>> = {
    'every set ticked': async ({ asked }) => { await tickAll(asked); const { v } = await now(); await finishSession(THU, v.session, v, 7, {}, false); },
    'nothing ticked, all of it done': ({ v }) => finishSession(THU, v.session, v, 7, {}),
    'said on the day itself afterwards': ({ v }) => markFittedDone(THU, v.session, ['GUARDIAN', 'SPARTAN']),
  };
  for (const [name, finish] of Object.entries(ways)) {
    it(`counts every set it asked: ${name}`, async () => {
      const open = await half();
      await finish(open);
      const { data, v, day } = await now();
      expect(codesDone(THU, data).sort()).toEqual(['GUARDIAN', 'SPARTAN']);
      expect(v.tasks.training.find((t) => t.id === 'session')?.done).toBe(true);
      const sets = (rows: PlannedExercise[]) => new Map(rows.map((e) => [e.key, e.sets]));
      const [shown, whole, served] = [sets(v.session.exercises), sets(wholeDay(v, data).exercises), sets(servedOn(THU, data))];
      for (const e of open.asked) {
        expect(day.session?.[e.key], e.name).toBe(e.sets);
        expect([shown.get(e.key), whole.get(e.key), served.get(e.key)], e.name).toEqual([e.sets, e.sets, e.sets]);
      }
    });
  }
});

describe('days saved before the list was kept', () => {
  /** The same day as the version before stored it. */
  const older = (d: ISODate) => patchDay(d, (day) => { delete day.trained; return {}; });

  it('two sessions: every set ticked is still shown and counted', async () => {
    for (const [name, { act }] of Object.entries(LATER).filter(([n]) => !LATER[n].before)) {
      await phone();
      const { v } = await planned('mix');
      await tickAll(v.session.exercises);
      await finishSession(THU, v.session, v, 7, {});
      await older(THU);
      const done = facts(await now());
      await act();
      await seen();
      const { rows, ...rest } = facts(await now());
      const { rows: before, ...was } = done;
      expect(rows.map(([key, , sets]) => [key, sets]).sort(), name).toEqual(before.map(([key, , sets]) => [key, sets]).sort());
      expect({ title: rest.title, codes: rest.codes, finished: rest.finished, task: rest.task }, name).toEqual({ title: was.title, codes: was.codes, finished: was.finished, task: was.task });
      db.close();
    }
  }, 60_000);

  it('the first check-in of a day already trained does not change it', async () => {
    await phone();
    const { v } = await planned('ordinary');
    await patchDay(THU, { checkin: undefined, readiness: undefined });
    await tickAll(v.session.exercises.slice(0, 2));
    await finishSession(THU, (await now()).v.session, (await now()).v, 7, {});
    await older(THU);
    const done = facts(await now());
    await check({ backPain: 7 })();
    await seen();
    expect(facts(await now())).toEqual(done);
  });
});
