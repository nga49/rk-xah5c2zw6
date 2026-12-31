import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { allDevice, loadData, type DeviceSettings } from '../db/store';
import { todayISO } from '../engine/dates';
import type { Data } from '../engine/model';
import { computeDay, type DayView } from '../engine/today';
import type { ISODate } from '../plan/types';

/** Everything in the database, re-read whenever a table changes. */
export function useData(): Data | undefined {
  return useLiveQuery(() => loadData(), []);
}

export function useDevice(): DeviceSettings | undefined {
  return useLiveQuery(() => allDevice(), []);
}

/** Today's local date. Rolls over at local midnight and when the app comes back to the screen. */
export function useToday(): { date: ISODate; now: Date } {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const id = setInterval(tick, 60_000);
    const vis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  return { date: todayISO(now), now };
}

export function useDay(data: Data | undefined, date: ISODate, now: Date): DayView | null {
  const hour = now.getHours();
  return useMemo(() => (data ? computeDay(date, data, now) : null), [data, date, hour]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Saves a value being typed or stepped a moment after its last change, or at once with `flush`. */
export function useSaveSoon<T>(save: (value: T) => void, ms = 700) {
  const latest = useRef(save);
  latest.current = save;
  const waiting = useRef<{ value: T; id: ReturnType<typeof setTimeout> } | null>(null);
  return useMemo(() => {
    const drop = () => {
      if (waiting.current) clearTimeout(waiting.current.id);
      waiting.current = null;
    };
    const flush = () => {
      const w = waiting.current;
      drop();
      if (w) latest.current(w.value);
    };
    const soon = (value: T) => {
      drop();
      waiting.current = { value, id: setTimeout(flush, ms) };
    };
    return { soon, flush, drop };
  }, [ms]);
}

/** Runs when this part of the screen goes away, or the app does: the last moment to save what is still being typed. */
export function useOnLeave(leave: () => void): void {
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    const go = () => latest.current();
    const onHide = () => {
      if (document.visibilityState === 'hidden') go();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', go);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', go);
      go();
    };
  }, []);
}

// ---------------------------------------------------------------- hash routes

const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
const readHash = () => window.location.hash.replace(/^#\/?/, '') || 'today';

export function useRoute(): string[] {
  const hash = useSyncExternalStore(subscribeHash, readHash, () => 'today');
  return hash.split('/');
}

export function go(path: string): void {
  window.location.hash = path.startsWith('#') ? path : `#/${path}`;
}

// ---------------------------------------------------------------- small global stores

function store<T>(initial: T) {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set: (v: T) => {
      value = v;
      subs.forEach((s) => s());
    },
    subscribe: (s: () => void) => {
      subs.add(s);
      return () => subs.delete(s);
    },
  };
}

const toastStore = store<{ text: string; id: number } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string): void {
  toastStore.set({ text, id: Date.now() });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastStore.set(null), 2600);
}
export const useToast = () => useSyncExternalStore(toastStore.subscribe, toastStore.get);

export interface Interval {
  seconds: number;
  title: string;
  label: string;
}
export interface RestTimer {
  endsAt: number;
  total: number;
  label: string;
  /** What this stretch is and what it says once over, when it is not a plain rest. */
  title?: string;
  over?: string;
  /** Interval circuits: the stretches after this one. */
  then?: Interval[];
}
const TIMER_KEY = 'ragnarok.timer';
/** The timer that was running when the app had to load itself again. */
function keptTimer(): RestTimer | null {
  try {
    const text = sessionStorage.getItem(TIMER_KEY);
    sessionStorage.removeItem(TIMER_KEY);
    return text ? (JSON.parse(text) as RestTimer) : null;
  } catch {
    return null;
  }
}
const timerStore = store<RestTimer | null>(keptTimer());
export function keepTimer(): void {
  const t = timerStore.get();
  if (t) sessionStorage.setItem(TIMER_KEY, JSON.stringify(t));
}
export function startRest(seconds: number, label: string, words: { title?: string; over?: string } = {}): void {
  if (seconds <= 0) return;
  timerStore.set({ endsAt: Date.now() + seconds * 1000, total: seconds, label, ...words });
}
/** Runs intervals one after the other, from `from` on: 40 s of work, 20 s to the next station. */
export function startIntervals([first, ...then]: Interval[], from = Date.now()): void {
  if (first) timerStore.set({ endsAt: from + first.seconds * 1000, total: first.seconds, label: first.label, title: first.title, over: 'Round over', then });
}
/** Moves to the interval running now. Counts from when each one ended, so a locked phone does not stretch the round. */
export function nextInterval(now = Date.now()): void {
  for (let t = timerStore.get(); t?.then?.length && t.endsAt <= now; t = timerStore.get()) startIntervals(t.then, t.endsAt);
}
export const stopRest = () => timerStore.set(null);
/** The stretch running now, outside a component. */
export const timerNow = () => timerStore.get();
export const useRest = () => useSyncExternalStore(timerStore.subscribe, timerStore.get);

const askStore = store<{ open: boolean; prompt?: string }>({ open: false });
export const openAsk = (prompt?: string) => askStore.set({ open: true, prompt });
export const closeAsk = () => askStore.set({ open: false });
export const useAsk = () => useSyncExternalStore(askStore.subscribe, askStore.get);

export { db };
