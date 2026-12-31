// Writes for the recovery module. Typed so the module can only ever write its own tables.
import { db } from '../db/db';
import { atomic, newId, put, remove } from '../db/store';
import type { ISODate } from '../plan/types';
import { proteinId } from './fuel';
import type { Injury, InjuryCheckin, RecordKind, RecordOf, RecoveryRecord, SettingsRecord, WarmupSet, WellnessCheckin } from './model';
import { SETTINGS_ID } from './model';
import { warmupId } from './prevention';

export type RecoveryTable = 'injuries' | 'injuryCheckins' | 'wellnessCheckins' | 'recoveryRecords';

type Draft<T> = Omit<T, 'updatedAt' | 'id'> & { id?: string; updatedAt?: number };

export async function saveSettings(patch: Partial<Omit<SettingsRecord, 'id' | 'kind' | 'updatedAt'>>): Promise<void> {
  const prev = await db.recoveryRecords.get(SETTINGS_ID);
  const base: SettingsRecord = prev && prev.kind === 'settings' ? prev : { id: SETTINGS_ID, kind: 'settings', enabled: false, updatedAt: 0 };
  await put('recoveryRecords', { ...base, ...patch, id: SETTINGS_ID, kind: 'settings', deleted: false });
}

export const setModuleEnabled = (enabled: boolean) => saveSettings({ enabled });

export async function saveInjury(row: Draft<Injury>): Promise<Injury> {
  return put('injuries', { ...row, id: row.id ?? newId(), deleted: false }) as Promise<Injury>;
}

export const deleteInjury = (id: string) => remove('injuries', id);

export async function saveInjuryCheckin(row: Omit<InjuryCheckin, 'updatedAt' | 'id'>): Promise<void> {
  await put('injuryCheckins', { ...row, id: `ic:${row.injuryId}:${row.date}`, deleted: false });
}

export async function saveWellness(row: Omit<WellnessCheckin, 'updatedAt' | 'id'>): Promise<void> {
  await put('wellnessCheckins', { ...row, id: `wc:${row.date}`, deleted: false });
}

/** Add or update a record of any kind. Append-only kinds (events) get a fresh id. */
export async function saveRecord<K extends RecordKind>(row: Draft<RecordOf<K>>): Promise<RecordOf<K>> {
  return put('recoveryRecords', { ...(row as object), id: row.id ?? newId(), deleted: false } as RecoveryRecord) as Promise<RecordOf<K>>;
}

export const deleteRecord = (id: string) => remove('recoveryRecords', id);

/** Protein eaten, added to what is stored for the day: quick taps are all counted. */
export const addProtein = (date: ISODate, grams: number): Promise<void> =>
  atomic(['recoveryRecords'], async () => {
    const row = await db.recoveryRecords.get(proteinId(date));
    const eaten = row?.kind === 'protein' && !row.deleted ? row.grams : 0;
    await saveRecord<'protein'>({ id: proteinId(date), kind: 'protein', date, grams: Math.max(0, eaten + grams) });
  });

/** One warm-up set ticked or unticked, on the ramp stored for this work weight, or on `ramp` when there is none yet. */
export const tickWarmup = (date: ISODate, exercise: string, workKg: number, ramp: WarmupSet[], i: number, on: boolean): Promise<void> =>
  atomic(['recoveryRecords'], async () => {
    const row = await db.recoveryRecords.get(warmupId(date, exercise));
    const sets = row?.kind === 'warmup' && !row.deleted && row.workKg === workKg ? row.sets : ramp;
    await saveRecord<'warmup'>({ id: warmupId(date, exercise), kind: 'warmup', date, exercise, workKg, sets: sets.map((s, k) => (k === i ? { ...s, done: on } : s)) });
  });

// ---------------------------------------------------------------- local-only photos (never backed up)

export async function saveLocalPhoto(date: string, view: 'front' | 'side' | 'back' | 'other', dataUrl: string): Promise<void> {
  await db.localPhotos.put({ id: newId(), date, view, dataUrl, bytes: Math.round((dataUrl.length * 3) / 4), updatedAt: Date.now() });
}

export async function deleteLocalPhoto(id: string): Promise<void> {
  await db.localPhotos.delete(id);
}
