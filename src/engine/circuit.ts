// An interval circuit on the same muscles as the day's session, for days when the lifts do not fit.
// Dumbbells, a bench, a band and bodyweight, so one spot in the gym (or a hotel room) is enough. Library
// exercises only, light and controlled: weights used here are not logged, so they never touch the lifts' progress.
import { intervalOk, intervalsWait } from '../recovery/hook';
import { tagsFor, type ExerciseTags } from '../recovery/tags';
import type { SessionCode } from '../plan/types';
import { musclesOf, type GoalMuscle } from '../recovery/volume';
import { historyFor } from './loads';
import { ROUND_COUNTS, stationKey } from './named';
import { worth, type Got, type Need } from './need';
import type { BuildInput, Mods, PlannedExercise, SessionPlan } from './session';
import { unitsOf } from './units';

/** 40 s of work, 20 s to the next station, after a short warm-up. HEURISTIC: common interval practice, not a validated protocol. */
export const CIRCUIT = { warmup_min: 4, work_s: 40, rest_s: 20, maxMin: 30, minStations: 3, maxRounds: 6, load: 0.5, rir: '2', source: 'Coaching heuristic', evidence: 'heuristic' } as const;

/** Stations per session, in running order. The last ones step in when kit, pain or an injury rules one out. */
export const STATIONS: Record<SessionCode, string[]> = {
  BLADES: ['Seated Dumbbell Shoulder Press', 'Push-up', 'Dumbbell Lateral Raise', 'Dumbbell Skull Crusher', 'Pike Push-up', 'Band Lateral Raise', 'Band Pull-apart'],
  LEVIATHAN: ['Chest Supported Dumbbell Row', 'Seated Dumbbell Shrug', 'Incline Reverse Fly', 'Dumbbell Hammer Curl', 'Inverted Row', 'Backpack or Band Row', 'Band Shrug', 'Band Face Pull'],
  GUARDIAN: ["Farmer's Carry", 'Dead Bug', 'Suitcase Carry', 'Side Plank with Reach Under', 'Bird Dog', 'Side Plank'],
  SPARTAN: ['Goblet Squat', '45° Back Extension', 'Single-leg Calf Raise', 'Rear-foot-elevated Split Squat', 'Sled Push', 'Single-leg Romanian Deadlift'],
  DRAUPNIR: ['Dumbbell Lateral Raise', 'Incline Dumbbell Bench Press', 'Incline Reverse Fly', 'Dumbbell Skull Crusher', 'Seated Dumbbell Shrug', 'Push-up', 'Band Lateral Raise', 'Band Face Pull', 'Band Shrug'],
  VALHALLA: ['Goblet Squat', 'Chest Supported Dumbbell Row', '45° Back Extension', 'Incline Reverse Fly', 'Single-leg Calf Raise', 'Dumbbell Curl', 'Rear-foot-elevated Split Squat', 'Backpack or Band Row', 'Single-leg Romanian Deadlift'],
};

const LEGS = ['Quads', 'Glutes', 'Hamstrings', 'Calves'];

/** The day's pain rules, applied to a station by what it demands. */
function painOk(tg: ExerciseTags, m: Mods): boolean {
  if (m.spine && !(tg.spinalLoad === 'none' || (tg.spinalLoad === 'low' && tg.supported))) return false;
  if (m.spine && tg.moves.some((mv) => mv === 'hinge' || mv === 'squat' || mv === 'lunge' || mv === 'carry')) return false;
  if (m.knee && !(tg.kneeFlexion === 'none' || tg.kneeFlexion === 'shallow')) return false;
  if (m.upper && tg.primary.some((p) => LEGS.includes(p))) return false;
  return true;
}

const allowed = (code: SessionCode, input: BuildInput): string[] => STATIONS[code].filter((n) => {
  const tg = tagsFor(n);
  return !!tg && painOk(tg, input.mods) && intervalOk(n, input);
});

/** Why there is no circuit today, or null when there is one. */
export function noCircuit(code: SessionCode, input: BuildInput): string | null {
  const m = input.mods;
  if (m.recovery || m.rest) return 'No hard work today.';
  if (m.intensity === 'light') return 'Readiness is Light: short, lighter lifts suit today better.';
  const wait = intervalsWait(input);
  if (wait) return wait;
  return allowed(code, input).length < CIRCUIT.minStations ? 'Too few exercises are safe at speed today.' : null;
}

/** A new muscle with every station while there are any, the ones the week needs most first, in running order. */
function pick(names: string[], n: number, rounds: number, need: Need): string[] {
  const got: Got = {};
  const out = new Set<string>();
  const main = (name: string) => (tagsFor(name) as ExerciseTags).primary as GoalMuscle[];
  const sets = Math.floor(rounds * ROUND_COUNTS);
  while (out.size < Math.min(n, names.length)) {
    const score = (name: string) => (main(name).some((m) => !(m in got)) ? 100 : 0) + worth(main(name), sets, need, got) - names.indexOf(name) * 0.001;
    const best = names.filter((x) => !out.has(x)).reduce((a, b) => (score(b) > score(a) ? b : a));
    out.add(best);
    for (const m of main(best)) got[m] = (got[m] ?? 0) + sets;
  }
  return names.filter((x) => out.has(x));
}

function station(name: string, rounds: number, input: BuildInput): PlannedExercise {
  const tg = tagsFor(name) as ExerciseTags;
  const u = unitsOf(input.data.profile);
  const last = historyFor(name, input.data.weights, input.date).at(-1);
  return {
    key: stationKey(name),
    name,
    originalName: name,
    sets: rounds,
    reps: `${CIRCUIT.work_s} s`,
    repsTop: null,
    rest_s: CIRCUIT.rest_s,
    muscles: [...tg.primary],
    role: 'accessory',
    // No weight field: a light interval weight must not become the lift's "last used".
    equipment: 'none',
    rir: CIRCUIT.rir,
    load: null,
    loadNote: tg.kit.includes('dumbbells') ? (last ? `about ${u.w(u.roundFor(last.kg * CIRCUIT.load, 'dumbbell'))}` : 'Light dumbbells') : undefined,
    note: tg.unilateral ? 'Switch sides halfway.' : undefined,
    changes: [],
    counts: ROUND_COUNTS,
  };
}

/** The circuit for the minutes available, in place of the lifts of `base`. `closer`: an exercise done on its own after it. */
export function circuitPlan(base: SessionPlan, code: SessionCode, minutes: number, input: BuildInput, need: Need, closer?: { e: PlannedExercise; minutes: number }): SessionPlan {
  const time = Math.min(CIRCUIT.maxMin, minutes) - (closer?.minutes ?? 0);
  // The muscles of the day's session; anything else only when too few of those are safe today.
  const own = new Set(base.exercises.flatMap(musclesOf));
  const all = allowed(code, input);
  const same = all.filter((n) => (tagsFor(n) as ExerciseTags).primary.some((m) => own.has(m as GoalMuscle)));
  const options = same.length >= CIRCUIT.minStations ? same : all;
  const stations = Math.min(options.length, minutes >= 30 ? 5 : 4);
  const perRound = (stations * (CIRCUIT.work_s + CIRCUIT.rest_s)) / 60;
  const fit = Math.floor((time - CIRCUIT.warmup_min) / perRound) - (input.mods.intensity === 'moderate' ? 1 : 0);
  const rounds = Math.max(2, Math.min(CIRCUIT.maxRounds, fit));
  const names = pick(options, stations, rounds, need);
  const total = Math.round(CIRCUIT.warmup_min + rounds * perRound + (closer?.minutes ?? 0));
  return {
    ...base,
    kind: `HIIT circuit · ${total} min`,
    focus: `${rounds} rounds of ${names.length}: ${CIRCUIT.work_s} s work, ${CIRCUIT.rest_s} s to the next. Warm up ${CIRCUIT.warmup_min} min first.${closer ? ' Neck last, slowly.' : ''}`,
    exercises: [...names.map((n) => station(n, rounds, input)), ...(closer ? [closer.e] : [])],
    skipped: [],
    notes: ['Light and controlled. Stop each round 2 reps before failure.'],
    feedbackLifts: [],
    minutes: total,
    circuit: { work_s: CIRCUIT.work_s, rest_s: CIRCUIT.rest_s, rounds },
  };
}
