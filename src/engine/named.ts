// Rows the plan cannot rebuild from its templates: circuit stations, and goal sets kept from a session that was
// finished before a second one joined the day. The exercise's name is in the key, so the ticks alone bring them back.
import { tagsFor } from '../recovery/tags';
import type { PlannedExercise } from './session';

/**
 * A circuit round counts for half a working set in the weekly numbers. HEURISTIC and deliberately cautious:
 * no trial comparing interval circuits with normal sets for muscle was found.
 */
export const ROUND_COUNTS = 0.5;

export const stationKey = (name: string) => `HIIT:${name}`;
/** Goal sets of a finished session, stored by name: the goal plan of the week may change later, the record must not. */
export const keptKey = (name: string) => `DID:${name}`;

/** The named rows among a day's ticks, with the sets done. */
export function namedRows(ticks: Record<string, number> | undefined): PlannedExercise[] {
  return Object.entries(ticks ?? {}).filter(([key, n]) => n > 0 && /^(HIIT|DID):/.test(key)).map(([key, sets]) => {
    const round = key.startsWith('HIIT:');
    const name = key.slice(key.indexOf(':') + 1);
    return {
      key,
      name,
      originalName: name,
      sets,
      reps: round ? '40 s' : null,
      repsTop: null,
      rest_s: round ? 20 : 60,
      muscles: [...(tagsFor(name)?.primary ?? [])],
      role: 'accessory' as const,
      equipment: 'none' as const,
      rir: '2',
      load: null,
      changes: [],
      ...(round ? { counts: ROUND_COUNTS } : {}),
    };
  });
}
