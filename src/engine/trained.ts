// What was done is a record. A check-in, an injury, a trip or a healed area logged later changes the plan, never the
// sets already done: every tick keeps the exercise it was made for, and Finish writes the session's whole list down.
import type { SessionCode } from '../plan/types';
import type { DayRecord, SessionType, Trained } from './model';
import { codeOf, keptKey, rowByName } from './named';
import type { Position } from './position';
import { buildSessionCore, modsForType, type BuildInput, type Mods, type PlannedExercise, type SessionPlan } from './session';

/** The session's list as it was finished. None on a day still open, or finished before lists were kept. */
export const listOf = (day: DayRecord | undefined): Trained | null => (day?.sessionDone && day.trained?.type ? day.trained : null);

/** A day has sessions while the plan runs. When it is paused from a day already trained, that day keeps what was done on it. */
export const hasSessions = (pos: Position, day: DayRecord | undefined): boolean =>
  pos.status === 'active' || (pos.status === 'paused' && (!!day?.trained?.type || (!!day?.sessionDone && !!day.exact) || (!!day?.trained && Object.values(day.session ?? {}).some((n) => n > 0))));

/** What a tick stands for, kept with it: the exercise, and the sets asked. */
export function tickedAs(day: DayRecord, { key, name, sets }: PlannedExercise): Pick<DayRecord, 'trained'> {
  const rows = day.trained?.rows ?? [];
  const was = rows.find((r) => r.key === key);
  if (was && was.name === name && was.sets >= sets) return {};
  const row = { key, name, sets };
  return { trained: { ...day.trained, rows: was ? rows.map((r) => (r === was ? row : r)) : [...rows, row] } };
}

/**
 * What finishing writes down. The second of two sessions, finished later, joins the list of the first: with the sets it
 * asks then, on its own, not the ones it had in the mix.
 */
export function trainedAs(plan: SessionPlan, day?: DayRecord): Pick<DayRecord, 'trained'> {
  const before = listOf(day);
  const now = plan.exercises.map(({ key, name, sets }) => ({ key, name, sets }));
  const latest = (r: Trained['rows'][number]) => {
    const n = now.find((x) => x.key === r.key);
    return n && (!day?.session?.[r.key] || (n.name === r.name && n.sets > r.sets)) ? n : r;
  };
  const rows = [...(before?.rows ?? []).map(latest), ...now.filter((r) => !before?.rows.some((x) => x.key === r.key))];
  return rows.length ? { trained: { type: before?.type ?? plan.mods.type, rows } } : {};
}

/** Trained and opened again to put something right: until another type or session is chosen, it is the day it was. */
export const reopened = (day: DayRecord | undefined, code: SessionCode | null): boolean =>
  !!day?.trained?.type && !day.sessionDone && !!code && (day.sessionCode === code || day.trained.rows.some((r) => codeOf(r.key) === code));

/** For a day opened again: from here on it follows what is said about it. What was ticked keeps its exercise. */
export const replanned = (day: DayRecord | undefined): Pick<DayRecord, 'trained'> => (day?.trained?.type && !day.sessionDone ? { trained: { rows: day.trained.rows } } : {});

/** The type a trained day has, whatever was logged since. */
export const typeOn = (day: DayRecord | undefined, code: SessionCode | null, now: SessionType): SessionType =>
  (listOf(day) || reopened(day, code) ? day?.trained?.type : null) ?? now;

/** The rules a trained day's list was made with. Days from before the list was kept: never a rest or a recovery day. */
export function modsThen(day: DayRecord | undefined, now: Mods): Mods {
  const type = day?.trained?.type ?? (now.recovery || now.rest || now.travel ? 'Full' : now.type);
  return type === now.type ? now : modsForType(type);
}

/** The plan's own rows for these keys, with no injury applied: as the day's type gives them, then as written. */
function planRows(own: BuildInput, keys: string[]): PlannedExercise[] {
  const codes = [...new Set(keys.map(codeOf))].filter((c): c is SessionCode => !!c);
  return [own.mods, modsForType('Full')].flatMap((mods) => codes.flatMap((code) => buildSessionCore({ ...own, code, mods, tests: [] }).exercises));
}

/** The list written down at Finish, for these sessions. `rows`: the same day as the plan gives it now. */
export function keptRows(own: BuildInput, rows: PlannedExercise[], codes: (SessionCode | null)[]): PlannedExercise[] | null {
  const day = own.data.days.get(own.date);
  if (!day?.trained?.type) return null;
  const ticks = day.session ?? {};
  // Not the goal sets counted by name already, nor a session that joined the day and left it.
  const kept = day.trained.rows.filter((r) => !(r.key.startsWith('GOAL:') && ticks[keptKey(r.name)]) && (!codeOf(r.key) || codes.includes(codeOf(r.key)) || ticks[r.key] > 0));
  let plan: PlannedExercise[] | undefined;
  return kept.map((r) => {
    const same = (e: PlannedExercise) => e.key === r.key && e.name === r.name;
    const e = rows.find(same) ?? (plan ??= planRows(own, kept.map((k) => k.key))).find(same) ?? rowByName(r.key, r.name, r.sets);
    return { ...e, sets: r.sets };
  });
}

/**
 * A day opened again, from the list the plan gives now: what it had, less what an injury rules out since, and nothing
 * the plan would add. A session that joined it comes in full.
 */
export function ownList(day: DayRecord | undefined, rows: PlannedExercise[]): PlannedExercise[] {
  const kept = day?.trained?.rows ?? [];
  const codes = kept.map((r) => codeOf(r.key));
  return rows.flatMap((e) => {
    const was = kept.find((r) => r.key === e.key && r.name === e.name);
    if (was) return [was.sets === e.sets ? e : { ...e, sets: was.sets }];
    const code = codeOf(e.key);
    return day?.session?.[e.key] || (code && !codes.includes(code)) ? [e] : [];
  });
}

/**
 * A key belongs to the exercise it was ticked for, with the sets asked then. One that took its place is a row of its
 * own. On a finished day written down set by set, before the exercises were kept, the ticks alone say how many sets.
 */
export function asTicked(day: DayRecord | undefined, rows: PlannedExercise[]): PlannedExercise[] {
  return rows.map((e) => {
    const n = day?.session?.[e.key] ?? 0;
    const was = n > 0 ? day?.trained?.rows.find((r) => r.key === e.key) : undefined;
    if (was && was.name !== e.name) return { ...e, key: `REC:${e.key}` };
    const did = was ? Math.min(n, was.sets) : day?.sessionDone && day.exact ? n : 0;
    return did > e.sets ? { ...e, sets: did } : e;
  });
}

/** An easier version stands in for the sets still to do, not for the ones done before. */
const easierLeft = (rows: PlannedExercise[], ticks: Record<string, number>): PlannedExercise[] =>
  rows.flatMap((e) => {
    const did = e.key.startsWith('REC:') ? (ticks[e.key.slice(4)] ?? 0) : 0;
    const sets = did ? Math.max(e.sets - did, ticks[e.key] ?? 0) : e.sets;
    return sets === e.sets ? [e] : sets > 0 ? [{ ...e, sets }] : [];
  });

/**
 * A day's list, and the exercises with sets ticked that it no longer has because something was logged or chosen after
 * them. A day finished without its list only has its own session to go by.
 */
export function withLost(own: BuildInput, rows: PlannedExercise[]): { rows: PlannedExercise[]; lost: PlannedExercise[] } {
  const day = own.data.days.get(own.date);
  const ticks = day?.session ?? {};
  const free = !day?.sessionDone || !!day.exact || !!listOf(day);
  const gone = Object.entries(ticks).filter(([k, n]) => n > 0 && !/^(HIIT|DID):/.test(k) && !rows.some((e) => e.key === k) && (free || codeOf(k) === own.code)).map(([k]) => k);
  if (!gone.length) return { rows, lost: [] };
  const plan = planRows(own, gone);
  const list = [...rows];
  const lost: PlannedExercise[] = [];
  for (const k of gone) {
    const was = day?.trained?.rows.find((r) => r.key === k);
    const e = plan.find((x) => x.key === k && (!was || x.name === was.name)) ?? (was && rowByName(k, was.name, was.sets));
    if (!e) continue;
    const sets = was?.sets ?? e.sets;
    // Still on the list under another key: the same exercise is one row, with its ticks.
    const at = list.findIndex((x) => x.name === e.name && !ticks[x.key]);
    if (at < 0) lost.push({ ...e, sets });
    else list[at] = { ...list[at], key: k, sets: Math.max(list[at].sets, sets) };
  }
  return { rows: listOf(day) ? list : easierLeft(list, ticks), lost };
}
