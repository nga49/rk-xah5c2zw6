// Twenty, thirty or forty-five minutes: what stays in, what a circuit gives, and what is stored.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { RagnarokDB, useDatabase } from '../src/db/db';
import { loadData, patchDay, put, saveProfile } from '../src/db/store';
import { CIRCUIT, STATIONS } from '../src/engine/circuit';
import { isEarlier, sessionMinutes, weekWorth } from '../src/engine/compose';
import { addDays, weekday } from '../src/engine/dates';
import type { Data, DayRecord } from '../src/engine/model';
import { ROUND_COUNTS } from '../src/engine/named';
import { weekNeed } from '../src/engine/need';
import { lengths, preview, waysToSpend, type TimeChoice } from '../src/engine/options';
import { byTicks } from '../src/engine/record';
import type { PlannedExercise } from '../src/engine/session';
import { computeDay } from '../src/engine/today';
import { LIFTS } from '../src/plan';
import type { SessionCode } from '../src/plan/types';
import { weekGoalCheck, weekOutlook, weekVolume } from '../src/recovery/goal';
import { doneWeek, servedOn } from '../src/recovery/prevention';
import { tagsFor } from '../src/recovery/tags';
import { musclesOf } from '../src/recovery/volume';
import { chooseTime, finishSession, reopenSession, tickRounds, tickSet } from '../src/state/actions';
import { nextInterval, startIntervals, stopRest, timerNow as timer, type RestTimer } from '../src/state/hooks';
import { checkin, GOOD, makeData, profile, setDay } from './helpers';
import { injury, moduleData } from './recovery-helpers';

const PLAN: SessionCode[] = ['BLADES', 'LEVIATHAN', 'GUARDIAN', 'SPARTAN', 'DRAUPNIR', 'VALHALLA'];
const MON = '2026-12-07';
/** Two Strength weeks and two Volume weeks, a year apart. */
const MONDAYS = [MON, '2027-04-12', '2027-01-18', '2027-11-01'];
const at = (d: string) => new Date(`${d}T08:00:00`);
const view = (d: string, data: Data) => computeDay(d, data, at(d));

/** The week trained as planned up to `today`, except the days in `missed`. The goal check is on. */
function week(today: string, missed: string[] = []): Data {
  const data = makeData();
  for (let d = addDays(today, -weekday(today)); d < today; d = addDays(d, 1)) {
    checkin(data, d);
    if (!missed.includes(d)) setDay(data, d, { sessionDone: true, sessionCode: PLAN[weekday(d)] });
  }
  checkin(data, today);
  return moduleData({}, data);
}

/** Every session of the plan in four different weeks. */
const DAYS = MONDAYS.flatMap((monday) => PLAN.map((code, i) => ({ code, date: addDays(monday, i) })));
const short = (date: string, min: number, style: 'lifts' | 'hiit' = 'lifts', data = week(date)): TimeChoice => preview(view(date, data), data, { min, style });
const strength = (e: PlannedExercise) => e.role === 'main' && !!e.lift && (!!LIFTS[e.lift].slot || e.lift === 'shrug');
const sets = (rows: PlannedExercise[]) => rows.reduce((n, e) => n + e.sets, 0);

describe('short on time: the lifts', () => {
  it('fits the minutes, with exercises and sets taken from the plan and nothing invented', () => {
    for (const { code, date } of DAYS) {
      const full = view(date, week(date)).session;
      const own = new Map(full.exercises.map((e) => [e.key, e]));
      for (const min of [20, 30, 45]) {
        const label = `${date} ${code} ${min}`;
        const { plan } = short(date, min);
        if (!byTicks(plan)) { expect(sessionMinutes(plan.exercises), label).toBeLessThanOrEqual(min); continue; }
        expect(plan.minutes, label).toBeLessThanOrEqual(min);
        expect(plan.minutes, label).toBeGreaterThan(min * 0.7);
        for (const e of plan.exercises) {
          const was = own.get(e.key) as PlannedExercise;
          expect(was?.name, `${label} ${e.name}`).toBe(e.name);
          expect(e.sets, `${label} ${e.name}`).toBeLessThanOrEqual(was.sets);
          expect([e.reps, e.load?.kg], `${label} ${e.name}`).toEqual([was.reps, was.load?.kg]);
          expect(e.sets, `${label} ${e.name}`).toBeGreaterThanOrEqual(Math.min(2, was.sets));
        }
        // Every exercise is either in or named as left out, with why.
        const left = new Set(plan.skipped.map((s) => s.name));
        for (const e of full.exercises) expect(plan.exercises.some((x) => x.name === e.name) || left.has(e.name), `${label} ${e.name}`).toBe(true);
      }
    }
  });

  it('keeps the lifts that carry strength on the heavy days of a Strength block, 3 sets or more', () => {
    const heavy = DAYS.filter((d) => ['BLADES', 'LEVIATHAN', 'SPARTAN'].includes(d.code) && view(d.date, week(d.date)).pos.tpl === 'S');
    expect(heavy).toHaveLength(6);
    for (const { code, date } of heavy) {
      const first = view(date, week(date)).session.exercises.find(strength) as PlannedExercise;
      for (const min of [20, 30, 45]) {
        const kept = short(date, min).plan.exercises.find((e) => e.key === first.key);
        expect(kept?.sets, `${date} ${code} ${min} ${first.name}`).toBeGreaterThanOrEqual(3);
        expect(kept?.pair, `${code} ${first.name}`).toBeUndefined();
      }
    }
  });

  it('serves the week better than doing the session from the top until time runs out', () => {
    const lost: string[] = [];
    let better = 0;
    for (const { code, date } of DAYS) for (const missed of [[], [addDays(date, -1)]]) for (const min of [20, 30, 45]) {
      const data = week(date, missed);
      const { session } = view(date, data);
      const top: PlannedExercise[] = [];
      for (const e of session.exercises) if (sessionMinutes([...top, e]) <= min) top.push(e);
      const need = weekNeed(date, data);
      const mine = weekWorth(short(date, min, 'lifts', data).plan, need);
      const theirs = weekWorth({ ...session, exercises: top }, need);
      if (mine > theirs + 0.01) better += 1;
      if (mine < theirs - 0.01) lost.push(`${date} ${code} ${min} ${missed.length}: ${mine.toFixed(2)} < ${theirs.toFixed(2)}`);
    }
    expect(lost).toEqual([]);
    expect(better).toBeGreaterThan(60);
  });

  it('puts first what the week would miss', () => {
    // Wednesday to Saturday on 20 minutes, after a week with LEVIATHAN missed: more back and rear delts than otherwise.
    const sat = addDays(MON, 5);
    const pull = (d: Data) => short(sat, 30, 'lifts', d).plan.exercises.filter((e) => musclesOf(e).some((m) => ['Back', 'Rear delts', 'Biceps', 'Traps'].includes(m)));
    expect(sets(pull(week(sat, [addDays(MON, 1)])))).toBeGreaterThan(sets(pull(week(sat, [addDays(MON, 3)]))));
  });

  it('three quarters of an hour keeps every goal muscle on its numbers in the Strength weeks', () => {
    for (let i = 0; i < 6; i++) {
      const date = addDays(MON, i);
      expect(weekGoalCheck(date, short(date, 45).data).status, PLAN[i]).toBe('maintained');
    }
  });

  it('a test week keeps its 3RM test in half an hour', () => {
    const date = '2027-01-04';
    const data = week(date);
    const tests = view(date, data).session.exercises.filter((e) => e.role === 'test');
    expect(tests.length).toBeGreaterThan(0);
    const { plan } = short(date, 30, 'lifts', data);
    expect(plan.exercises.some((e) => e.role === 'test')).toBe(true);
    expect(plan.minutes).toBeLessThanOrEqual(30);
  });

  it('offers only lengths shorter than the session itself', () => {
    for (const { date } of DAYS) {
      const data = week(date);
      const { times, full, mix } = lengths(view(date, data), data);
      expect(mix).toBeUndefined();
      expect(times.every((m) => m < full.minutes)).toBe(true);
      expect(times).toContain(20);
    }
  });

  it('is absent from a day with no time chosen', () => {
    for (const { date } of DAYS.slice(0, 6)) {
      const data = week(date);
      const plain = view(date, data).session;
      expect(plain.minutes).toBeUndefined();
      const none = { ...data, days: new Map(data.days) };
      none.days.set(date, { ...(data.days.get(date) as DayRecord), fit: null });
      expect(view(date, none).session).toEqual(plain);
    }
  });
});

describe('short on time: the circuit', () => {
  const circuits = DAYS.map(({ code, date }) => ({ code, date, data: week(date) }));

  it('trains the muscles of the day in the minutes there are, on exercises the library knows', () => {
    for (const { code, date, data } of circuits) {
      const own = new Set(view(date, data).session.exercises.flatMap(musclesOf));
      for (const min of [20, 30]) {
        const { plan } = short(date, min, 'hiit', data);
        const label = `${date} ${code} ${min}`;
        expect(plan.circuit, label).toMatchObject({ work_s: 40, rest_s: 20 });
        expect(plan.minutes, label).toBeLessThanOrEqual(min);
        const stations = plan.exercises.filter((e) => e.key.startsWith('HIIT:'));
        expect(stations.length, label).toBeGreaterThanOrEqual(CIRCUIT.minStations);
        for (const s of stations) {
          expect(STATIONS[code], label).toContain(s.name);
          expect(tagsFor(s.name), s.name).toBeTruthy();
          expect(musclesOf(s).some((m) => own.has(m)), `${label} ${s.name}`).toBe(true);
          expect(s.counts, s.name).toBe(ROUND_COUNTS);
          expect(s.load, s.name).toBeNull();
        }
      }
    }
  });

  it('counts a round as half a set, never more', () => {
    const date = addDays(MON, 4);
    const { data, plan } = short(date, 20, 'hiit');
    const vol = weekVolume(date, data);
    // The same day with nothing trained.
    const none = { ...data, days: new Map(data.days) };
    none.days.set(date, { ...(data.days.get(date) as DayRecord), sessionDone: true, sessionCode: 'DRAUPNIR', exact: true, session: {} });
    const without = weekVolume(date, none);
    for (const s of plan.exercises) for (const m of musclesOf(s)) {
      const got = (vol.find((v) => v.muscle === m)?.projected ?? 0) - (without.find((v) => v.muscle === m)?.projected ?? 0);
      const rounds = plan.exercises.filter((e) => musclesOf(e).includes(m)).reduce((n, e) => n + e.sets, 0);
      expect(got, m).toBeLessThanOrEqual(Math.ceil(rounds * ROUND_COUNTS));
      expect(got, m).toBeGreaterThan(0);
    }
  });

  it('leaves out what a painful back or knee should not do at speed', () => {
    let seen = 0;
    for (let i = 0; i < 6; i++) {
      const date = addDays(MON, i);
      const back = week(date);
      checkin(back, date, { backPain: 3 });
      const v = view(date, back);
      if (!v.session.mods.spine) continue;
      const w = waysToSpend(v, back, 30);
      const hiit = w.ways.find((x) => x.plan.circuit);
      expect(!!hiit || !!w.noCircuit, PLAN[i]).toBe(true);
      for (const s of hiit?.plan.exercises.filter((e) => e.key.startsWith('HIIT:')) ?? []) {
        const t = tagsFor(s.name);
        seen += 1;
        expect(t?.moves.some((m) => ['hinge', 'squat', 'lunge', 'carry'].includes(m)), s.name).toBe(false);
        expect(t?.spinalLoad === 'none' || (t?.spinalLoad === 'low' && t.supported), s.name).toBe(true);
      }
    }
    expect(seen).toBeGreaterThan(8);
    const thu = addDays(MON, 3);
    const knee = week(thu);
    checkin(knee, thu, { kneePain: 4 });
    expect(view(thu, knee).session.mods.knee).toBe(true);
    const w = waysToSpend(view(thu, knee), knee, 30);
    for (const s of w.ways.find((x) => x.plan.circuit)?.plan.exercises.filter((e) => e.key.startsWith('HIIT:')) ?? []) expect(['none', 'shallow'], s.name).toContain(tagsFor(s.name)?.kneeFlexion);
  });

  it('is not offered on a Light day, during an injury that rules it out, or for 45 minutes', () => {
    const date = addDays(MON, 4);
    const data = week(date);
    setDay(data, date, { override: 'Light' });
    const light = waysToSpend(view(date, data), data, 20);
    expect(light.ways).toHaveLength(1);
    expect(light.noCircuit).toMatch(/Light/);
    expect(waysToSpend(view(date, week(date)), week(date), 45).ways).toHaveLength(1);
    const hurt = { ...week(date) };
    hurt.recovery = { ...(hurt.recovery as NonNullable<Data['recovery']>), injuries: [injury({ region: 'shoulder', side: 'left', start: date, severity: 6 } as never)] };
    const shoulder = waysToSpend(view(date, hurt), hurt, 20);
    const names = shoulder.ways.find((x) => x.plan.circuit)?.plan.exercises.map((e) => e.name) ?? [];
    expect(!!shoulder.noCircuit || names.every((n) => !tagsFor(n)?.regions.includes('shoulder'))).toBe(true);
  });

  it('closes with the neck when there is half an hour and the week needs it', () => {
    const wed = addDays(MON, 2);
    const { plan } = short(wed, 30, 'hiit');
    const last = plan.exercises.at(-1) as PlannedExercise;
    expect(musclesOf(last)).toContain('Neck');
    expect(last.counts).toBeUndefined();
    expect(short(wed, 20, 'hiit').plan.exercises.some((e) => musclesOf(e).includes('Neck'))).toBe(false);
  });

  it('the better way for this week comes first; on a heavy day that is always the lifts', () => {
    for (const { code, date, data } of circuits) for (const min of [20, 30]) {
      const { ways } = waysToSpend(view(date, data), data, min);
      const need = weekNeed(date, data);
      if (['BLADES', 'LEVIATHAN', 'SPARTAN'].includes(code)) expect(ways[0].fit?.style, `${code} ${min}`).toBe('lifts');
      else if (ways[1]) expect(weekWorth(ways[0].plan, need), `${code} ${min}`).toBeGreaterThanOrEqual(weekWorth(ways[1].plan, need));
    }
  });
});

describe('saving a short day', () => {
  let db: RagnarokDB;
  afterEach(() => db?.close());

  async function stored(today: string) {
    db = new RagnarokDB(`short-${Math.random()}`);
    useDatabase(db);
    await saveProfile(profile());
    await put('recoveryRecords', { id: 'settings', kind: 'settings', enabled: true });
    for (let d = MON; d < today; d = addDays(d, 1)) await patchDay(d, { checkin: GOOD, sessionDone: true, sessionCode: PLAN[weekday(d)] });
    await patchDay(today, { checkin: GOOD });
  }
  const now = async (d: string) => {
    const data = await loadData();
    return { data, v: view(d, data), day: data.days.get(d) as DayRecord };
  };
  const FRI = addDays(MON, 4);
  const pick = async (d: string, min: number, style: 'lifts' | 'hiit') => { const { v } = await now(d); await chooseTime(d, v, { min, style }); };

  it('what the sheet showed is what is saved, and the full session comes back with one tap', async () => {
    await stored(FRI);
    const plain = await now(FRI);
    for (const style of ['lifts', 'hiit'] as const) {
      const shown = preview((await now(FRI)).v, (await now(FRI)).data, { min: 20, style }).plan;
      await pick(FRI, 20, style);
      expect((await now(FRI)).v.session).toEqual(shown);
    }
    await chooseTime(FRI, (await now(FRI)).v, null);
    expect((await now(FRI)).v.session).toEqual(plain.v.session);
  });

  it('finished, it counts what was done and nothing more', async () => {
    await stored(FRI);
    await pick(FRI, 20, 'lifts');
    const { v } = await now(FRI);
    expect(byTicks(v.session)).toBe(true);
    await finishSession(FRI, v.session, v, 8, {});
    const { data, day, v: after } = await now(FRI);
    expect(day).toMatchObject({ sessionDone: true, sessionCode: 'DRAUPNIR', exact: true, fit: { min: 20, style: 'lifts' } });
    expect(day.sessionCode2 ?? null).toBeNull();
    expect(sets(after.session.exercises)).toBe(sets(v.session.exercises));
    // Only the weights of what was done are assumed.
    const names = new Set(v.session.exercises.map((e) => e.name));
    for (const w of data.weights.filter((x) => x.date === FRI)) expect(names.has(w.exercise), w.exercise).toBe(true);
    // The goal check says the same before and after finishing.
    expect(weekOutlook(FRI, data).goal).toEqual(weekOutlook(FRI, (await now(FRI)).data).goal);
  });

  it('rows left out on purpose are not counted', async () => {
    await stored(FRI);
    await pick(FRI, 30, 'lifts');
    const { v } = await now(FRI);
    const [first, ...others] = v.session.exercises;
    expect(others.length).toBeGreaterThan(1);
    await tickSet(FRI, first.key, first.sets);
    await finishSession(FRI, v.session, v, undefined, {}, false);
    const { data } = await now(FRI);
    expect(view(FRI, data).session.exercises.map((e) => [e.key, e.sets])).toEqual([[first.key, first.sets]]);
    const count = doneWeek(MON, data);
    const before = doneWeek(MON, { ...data, days: new Map([...data.days].filter(([d]) => d !== FRI)) });
    const more = Object.entries(count).reduce((n, [m, c]) => n + c.sets - (before[m as keyof typeof before]?.sets ?? 0), 0);
    expect(more).toBe(first.sets * new Set(musclesOf(first)).size);
  });

  it('circuit rounds are stored, count half, and never touch the lifts\' weights', async () => {
    await stored(FRI);
    await pick(FRI, 20, 'hiit');
    const { v, data: before } = await now(FRI);
    const keys = v.session.exercises.filter((e) => e.key.startsWith('HIIT:')).map((e) => e.key);
    await tickRounds(FRI, keys, 3);
    await finishSession(FRI, v.session, v, 9, {}, false);
    const { data, day } = await now(FRI);
    for (const k of keys) expect(day.session?.[k]).toBe(3);
    expect(data.weights).toEqual(before.weights);
    expect(servedOn(FRI, data).filter((e) => e.key.startsWith('HIIT:')).map((e) => e.sets)).toEqual(keys.map(() => 3));
    const first = v.session.exercises[0];
    const m = musclesOf(first)[0];
    const same = v.session.exercises.filter((e) => musclesOf(e).includes(m)).length;
    const without = doneWeek(MON, { ...data, days: new Map([...data.days].filter(([d]) => d !== FRI)) });
    expect((doneWeek(MON, data)[m]?.sets ?? 0) - (without[m]?.sets ?? 0)).toBe(same * Math.floor(3 * ROUND_COUNTS));
  });

  it('time that runs short halfway: the sets already done stay and take none of it', async () => {
    await stored(FRI);
    const { v } = await now(FRI);
    const [a, b] = v.session.exercises;
    await tickSet(FRI, a.key, a.sets);
    await tickSet(FRI, b.key, 1);
    await pick(FRI, 20, 'lifts');
    const { day, v: cut } = await now(FRI);
    expect(day.fit?.had).toEqual({ [a.key]: a.sets, [b.key]: 1 });
    const kept = cut.session.exercises.find((e) => e.key === a.key) as PlannedExercise;
    expect(isEarlier(kept)).toBe(true);
    expect(kept.sets).toBe(a.sets);
    expect(cut.session.minutes).toBeLessThanOrEqual(20);
    expect(cut.session.exercises.length).toBeGreaterThan(2);
    // And into a circuit: still there.
    await pick(FRI, 20, 'hiit');
    const { v: hiit, data } = await now(FRI);
    expect(hiit.session.exercises.find((e) => e.key === a.key)?.sets).toBe(a.sets);
    await finishSession(FRI, hiit.session, hiit, 8, {});
    const done = await now(FRI);
    expect(done.day.session?.[a.key]).toBe(a.sets);
    expect(doneWeek(MON, done.data)[musclesOf(a)[0]]?.sets).toBeGreaterThanOrEqual(doneWeek(MON, data)[musclesOf(a)[0]]?.sets ?? 0);
  });

  it('a weight logged on an exercise keeps it in, whatever the time', async () => {
    await stored(FRI);
    const { v } = await now(FRI);
    const last = v.session.exercises.at(-1) as PlannedExercise;
    await put('weights', { id: 'w', date: FRI, exercise: last.name, kg: 20, mark: null } as never);
    await pick(FRI, 20, 'lifts');
    expect((await now(FRI)).v.session.exercises.some((e) => e.name === last.name)).toBe(true);
  });

  it('reopened, the short session is there again with its ticks', async () => {
    await stored(FRI);
    await pick(FRI, 20, 'lifts');
    const { v } = await now(FRI);
    await finishSession(FRI, v.session, v, 8, {});
    const { day } = await now(FRI);
    await reopenSession(FRI);
    const again = await now(FRI);
    expect(again.day.session).toEqual(day.session);
    expect(again.day.fit).toEqual(day.fit);
    expect(again.v.session.exercises.map((e) => e.key)).toEqual(v.session.exercises.map((e) => e.key));
  });

  it('back to the plan and finished the usual way, it is a usual day', async () => {
    await stored(FRI);
    await pick(FRI, 20, 'lifts');
    await chooseTime(FRI, (await now(FRI)).v, null);
    const { v } = await now(FRI);
    await finishSession(FRI, v.session, v, 8, {});
    const { day, data } = await now(FRI);
    expect(day.exact).toBeUndefined();
    expect(day.fit ?? null).toBeNull();
    const usual = week(addDays(MON, 5));
    expect(doneWeek(MON, data)).toEqual(doneWeek(MON, usual));
  });
});

describe('the interval clock', () => {
  it('runs on real time, so a locked phone comes back to the right station', () => {
    const stretch = (seconds: number, title: string, label: string) => ({ seconds, title, label });
    const plan = ['A', 'B', 'C'].flatMap((l, i, all) => [stretch(40, 'Work', l), ...(all[i + 1] ? [stretch(20, 'Next', all[i + 1])] : [])]);
    const running = () => timer() as RestTimer;
    startIntervals(plan, 1_000_000);
    expect(running()).toMatchObject({ label: 'A', title: 'Work', total: 40, endsAt: 1_040_000 });
    nextInterval(1_039_000);
    expect(running().label).toBe('A');
    nextInterval(1_040_000);
    expect(running()).toMatchObject({ label: 'B', title: 'Next', endsAt: 1_060_000 });
    // Phone locked for a while: straight to the station that is on now, ending when it would have.
    nextInterval(1_125_000);
    expect(running()).toMatchObject({ label: 'C', title: 'Work', endsAt: 1_160_000 });
    nextInterval(1_999_000);
    expect(running()).toMatchObject({ label: 'C', endsAt: 1_160_000, over: 'Round over' });
    stopRest();
    expect(timer()).toBeNull();
  });
});
