// Two sessions and short days are extra fields on records the app already had. Nothing of them may get lost in a
// backup, a restore, a merge or an undo, and data from before them must read exactly as it did.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { DATA_TABLES, RagnarokDB, useDatabase } from '../src/db/db';
import type { BackupFile } from '../src/db/merge';
import { exportFile, loadData, mergeFile, patchDay, put, saveProfile, setClock, snapshot } from '../src/db/store';
import { addDays } from '../src/engine/dates';
import type { DayRecord } from '../src/engine/model';
import { notDone, scheduledExtra, weekPair, type WeekChoice } from '../src/engine/schedule';
import { computeDay, wholeDay } from '../src/engine/today';
import { PLAN_START } from '../src/plan';
import { takesLoad } from '../src/plan/exercises';
import type { SessionCode } from '../src/plan/types';
import { doneWeek } from '../src/recovery/prevention';
import { addSession, type MuscleCount } from '../src/recovery/volume';
import { addPastSecond, chooseSecond, chooseTime, finishSession, keepWeight, logExercise, tickRounds, tickSet, undoWeekChange } from '../src/state/actions';
import { GOOD, profile } from './helpers';

const MON = '2026-12-07';
const [TUE, WED, , FRI, SAT] = [1, 2, 3, 4, 5].map((i) => addDays(MON, i));
const PLAN: SessionCode[] = ['BLADES', 'LEVIATHAN', 'GUARDIAN', 'SPARTAN', 'DRAUPNIR', 'VALHALLA'];
const view = (d: string, data: Awaited<ReturnType<typeof loadData>>) => computeDay(d, data, new Date(`${d}T08:00:00`));

const open: RagnarokDB[] = [];
/** A new, empty phone. */
function phone() {
  const d = new RagnarokDB(`flex-${Math.random()}`);
  open.push(d);
  useDatabase(d);
  return d;
}
let t = Date.parse('2026-12-07T07:00:00Z');
const tick = () => setClock(() => (t += 1000));
afterEach(() => open.splice(0).forEach((d) => d.close()));

/** A week with one of everything: a circuit, a short day, a second session added afterwards, and two sessions today. */
async function busyWeek() {
  tick();
  await saveProfile(profile());
  await put('recoveryRecords', { id: 'settings', kind: 'settings', enabled: true });
  for (let i = 0; i < 6; i++) await patchDay(addDays(MON, i), { checkin: GOOD });
  const at = async (d: string) => { const data = await loadData(); return { data, v: view(d, data) }; };

  let { v } = await at(MON);
  await finishSession(MON, v.session, v, 8, {});

  await chooseTime(TUE, (await at(TUE)).v, { min: 20, style: 'hiit' });
  ({ v } = await at(TUE));
  await tickRounds(TUE, v.session.exercises.filter((e) => e.key.startsWith('HIIT:')).map((e) => e.key), 4);
  await finishSession(TUE, v.session, v, 9, {}, false);

  await chooseTime(WED, (await at(WED)).v, { min: 30, style: 'lifts' });
  ({ v } = await at(WED));
  await finishSession(WED, v.session, v, 6, {});

  ({ v } = await at(FRI));
  await finishSession(FRI, v.session, v, 7, {});
  await addPastSecond(FRI, 'SPARTAN', (await at(FRI)).v, SAT);

  const sat = await at(SAT);
  await chooseSecond(SAT, weekPair(SAT, 'LEVIATHAN', SAT, sat.data, PLAN_START) as WeekChoice, sat.v);
  ({ v } = await at(SAT));
  const [first, next] = v.session.exercises.filter((e) => takesLoad(e.equipment));
  await tickSet(SAT, first.key, 2, first);
  await logExercise(SAT, first, 42.5);
  // A weight typed for an exercise still to do.
  await keepWeight(SAT, next, 37.5);
}

describe('backup and restore', () => {
  it('a new phone gets every field back, and shows the same week', async () => {
    phone();
    await busyWeek();
    const before = await snapshot();
    const days = Object.fromEntries(before.days.map((d) => [d.id, d]));
    // The file really holds one of each.
    expect(days[TUE]).toMatchObject({ exact: true, fit: { min: 20, style: 'hiit' } });
    expect(days[WED]).toMatchObject({ exact: true, fit: { min: 30, style: 'lifts' } });
    expect(days[FRI]).toMatchObject({ exact: true, sessionCode: 'DRAUPNIR', sessionCode2: 'SPARTAN' });
    expect(days[FRI].before).toBeTruthy();
    // The list each day was finished with, what a set ticked so far stands for, and a weight typed before its sets.
    for (const d of [MON, TUE, WED, FRI]) expect(days[d].trained, d).toMatchObject({ type: 'Full', rows: expect.arrayContaining([expect.objectContaining({ key: expect.any(String), name: expect.any(String), sets: expect.any(Number) })]) });
    expect(days[SAT].trained?.type).toBeUndefined();
    expect(days[SAT].trained?.rows).toHaveLength(1);
    expect(Object.values(days[SAT].typed ?? {})).toContain(37.5);
    expect(before.plan.some((e) => e.kind === 'swap' && e.extra?.[SAT] === 'LEVIATHAN')).toBe(true);
    const shown = await loadData();
    // As it travels: text, written and read again.
    const file = JSON.parse(JSON.stringify(await exportFile())) as BackupFile;

    phone();
    await mergeFile(file);
    const after = await snapshot();
    for (const table of DATA_TABLES) expect(after[table], table).toEqual(before[table]);
    const restored = await loadData();
    for (let i = 0; i < 7; i++) {
      const d = addDays(MON, i);
      expect(view(d, restored).session, d).toEqual(view(d, shown).session);
      expect(wholeDay(view(d, restored), restored), d).toEqual(wholeDay(view(d, shown), shown));
    }
    expect(doneWeek(MON, restored)).toEqual(doneWeek(MON, shown));
    expect(scheduledExtra(SAT, restored)).toBe('LEVIATHAN');
  });

  it('merging an older backup of the same phone takes nothing away', async () => {
    phone();
    tick();
    await saveProfile(profile());
    for (let i = 0; i < 6; i++) await patchDay(addDays(MON, i), { checkin: GOOD });
    const old = JSON.parse(JSON.stringify(await exportFile())) as BackupFile;
    await busyWeek();
    const now = await snapshot();
    expect(await mergeFile(old)).toBe(0);
    expect(await snapshot()).toEqual(now);
  });

  it('an undone week stays undone after a merge with a copy that still had it', async () => {
    phone();
    await busyWeek();
    const file = JSON.parse(JSON.stringify(await exportFile())) as BackupFile;
    await undoWeekChange(MON);
    const undone = await loadData();
    expect(scheduledExtra(SAT, undone)).toBeNull();
    await mergeFile(file);
    const merged = await loadData();
    expect(scheduledExtra(SAT, merged)).toBeNull();
    // The two sets done of the session that left are still in the week.
    expect(doneWeek(MON, merged)).toEqual(doneWeek(MON, undone));
  });
});

describe('data from before two sessions and short days', () => {
  it('reads as it always did: no second session, no length, the same numbers', async () => {
    phone();
    tick();
    await saveProfile(profile());
    const ticked: Record<string, number> = { 'BLADES:0': 4, 'BLADES:1': 2 };
    // Records exactly as the earlier version wrote them.
    for (let i = 0; i < 5; i++) await patchDay(addDays(MON, i), { checkin: GOOD, sessionDone: i !== 4, ...(i !== 4 ? { sessionCode: PLAN[i], feedback: { rpe: 7, lifts: {} } } : {}) });
    await patchDay(MON, { session: { ...ticked } });
    await put('plan', { id: 's', kind: 'swap', date: FRI, weekStart: MON, map: { [FRI]: 'VALHALLA', [SAT]: 'DRAUPNIR' }, reason: 'earlier version' });
    const data = await loadData();
    for (let i = 0; i < 6; i++) {
      const v = view(addDays(MON, i), data);
      expect(v.extra, v.date).toBeUndefined();
      expect(v.session.code2, v.date).toBeUndefined();
      expect(v.session.minutes, v.date).toBeUndefined();
    }
    expect(view(FRI, data).code).toBe('VALHALLA');
    expect(notDone(MON, data, PLAN_START)).toEqual(['DRAUPNIR', 'VALHALLA']);
    // Ticked sets count as ticked, the rows left blank count as done: the rule for a session finished the usual way.
    const count: MuscleCount = {};
    const monday = view(MON, data).session.exercises;
    expect(monday.length).toBeGreaterThan(3);
    addSession(count, monday, (e) => ticked[e.key] ?? e.sets);
    expect(doneWeek(MON, { ...data, days: new Map([[MON, data.days.get(MON) as DayRecord]]) })).toEqual(count);
    const file = await exportFile();
    expect(JSON.stringify(file)).not.toMatch(/"(exact|fit|before|sessionCode2|extra)"/);
  });
});
