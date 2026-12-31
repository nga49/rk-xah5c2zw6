// One day fitted to real life: two sessions mixed into one, a session cut to the minutes available, or a
// circuit on the same muscles. Pure, and identity on every other day: the plan, its loads, sets and dates
// stay exactly as written.
//
// What goes in first when time is limited:
// 1. a 3RM test, then a physio's prescription;
// 2. in a Strength block, the lifts that carry strength (press, bench, pull-up, squat, shrug), 3 sets each: they
//    have one day a week;
// 3. whatever gives the week most per minute: sets a muscle would miss under the plan's rule (10+ sets, neck 8)
//    and its second day (2+ days). The yoke counts double, helping muscles half, and the plan's own order
//    breaks near-ties: what it puts first in a session matters most there;
// 4. rehab, the strength lifts' last sets, then everything else in the plan's order, finishers last.
//
// Pairs: two small exercises for different muscles, a set of each and then a rest, save most of one rest.
// Heavy lifts are never paired. Evidence, seen as abstracts and search summaries, not the full papers: pairing
// opposite muscles allowed more reps and pairing similar ones cut the volume done, with comparable long-term
// gains (Zhang et al., Sports Med 2025); pairing multi-joint lifts held back maximal strength somewhat
// (Iversen et al., J Strength Cond Res 2024); big two-sided lifts first when time is short, at least 4 weekly
// sets per muscle (Iversen et al., Sports Med 2021). The minutes, the order and weights above and the length of a
// mix are coaching heuristics.
import { HEAVY_SESSIONS, LIFTS, WEEKDAY_SESSIONS } from '../plan';
import type { ISODate, SessionCode } from '../plan/types';
import { tagsFor } from '../recovery/tags';
import { musclesOf, performedSets, type GoalMuscle } from '../recovery/volume';
import { circuitPlan, noCircuit } from './circuit';
import { live, type Fit } from './model';
import { codeOf, keptKey, namedRows } from './named';
import { weekNeed, worth, type Got, type Need } from './need';
import { dayFinished, pairName } from './schedule';
import { buildSession, buildSessionCore, type BuildInput, type PlannedExercise, type SessionPlan } from './session';
import { asTicked, keptRows, listOf, modsThen, ownList, reopened, withLost } from './trained';

export { codeOf };

/** Seconds and minutes for the rough session length. HEURISTIC: round gym numbers, with 10% for real life. */
export const PACE = { rep_s: 3.5, setup_s: 60, setupSecond_s: 45, ramp_s: 240, rampNext_s: 150, rampLight_s: 90, switch_s: 15, pairRest_s: 60, warmup_s: 120, test_s: 480, slack: 1.1, source: 'Coaching heuristic', evidence: 'heuristic' } as const;

/** Minutes for two sessions with no time given: 90, or a little longer when that closes the week. HEURISTIC. */
export const MIX_MIN = [90, 95, 100, 105] as const;
/** Up to this length the only warm-up is lighter sets of the first lift. */
const SHORT_MIN = 30;

export interface ServeInput extends BuildInput {
  /** Second session the same day. */
  extra?: SessionCode | null;
  fit?: Fit | null;
  /** The real today, when the day served is still ahead. */
  asOf?: ISODate;
}

// ---------------------------------------------------------------- one row

const EARLIER = 'Done earlier';
/** A row already done when a second session or a shorter time was chosen: listed, and it takes none of the time left. */
export const isEarlier = (e: PlannedExercise) => e.changes.includes(EARLIER);

/** A day that says stop: recovery, rest, or a warning sign. */
const stops = (p: SessionPlan) => !p.code || p.mods.recovery || p.mods.rest;

const isTest = (e: PlannedExercise) => e.role === 'test';
const isRx = (e: PlannedExercise) => e.key.startsWith('RX:');
const isRehab = (e: PlannedExercise) => e.key.startsWith('REHAB:');
/** The template's finishers, and the sled that closes the leg day under its own note. */
const isFinisher = (e: PlannedExercise) => e.role === 'finisher' || !!e.note?.startsWith('Finisher');
/** The lifts that carry strength, on the heavy days: press, bench, pull-up, squat and the shrug behind the yoke. */
const isHeavyLift = (e: PlannedExercise) => e.role === 'main' && !!e.lift && (!!LIFTS[e.lift].slot || e.lift === 'shrug') && HEAVY_SESSIONS.includes(codeOf(e.key) as SessionCode);

function setSeconds(e: PlannedExercise): number {
  if (e.work_s) return e.work_s;
  const text = typeof e.reps === 'string' ? e.reps : '';
  if (/\d\s*s\b/.test(text)) return Number(text.match(/\d+/)?.[0] ?? 30) * (e.perSide ? 2 : 1);
  const reps = /max/i.test(text) ? 20 : (e.repsTop ?? 10);
  // Both sides, or two movements in one row ("Neck Flexion + Extension").
  return reps * PACE.rep_s * (e.perSide || e.name.includes(' + ') ? 2 : 1);
}

/** Where a row goes in a mix of two sessions: heavy lifts, big exercises, small ones, trunk, rehab, finishers. */
function rank(e: PlannedExercise): number {
  if (isTest(e)) return 0;
  if (isHeavyLift(e)) return 1;
  if (isFinisher(e)) return 6;
  if (isRx(e) || isRehab(e)) return 5;
  const mu = musclesOf(e);
  if (mu.length && mu.every((m) => m === 'Core' || m === 'Neck' || m === 'Forearms')) return 4;
  const t = tagsFor(e.name);
  return t && t.primary.length + t.secondary.length >= 3 ? 2 : 3;
}

/** What the packer needs to know about a row, worked out once: it weighs thousands of combinations. */
interface Facts {
  code: SessionCode | null;
  rank: number;
  /** Place in its own session. */
  turn: number;
  legs: boolean;
  set_s: number;
  heavy: boolean;
  main: GoalMuscle[];
  helpers: GoalMuscle[];
}

const LEG_MUSCLES = new Set(['Quads', 'Glutes', 'Hamstrings', 'Calves']);
const known = new WeakMap<PlannedExercise, Facts>();

function facts(e: PlannedExercise): Facts {
  let f = known.get(e);
  if (!f) {
    const t = tagsFor(e.name);
    const main = [...new Set(musclesOf(e))];
    f = {
      code: codeOf(e.key),
      rank: rank(e),
      turn: Number(e.key.split(':').at(-1)) || 0,
      legs: (t?.primary ?? []).some((m) => LEG_MUSCLES.has(m)),
      set_s: setSeconds(e),
      heavy: isHeavyLift(e),
      main,
      helpers: ((t?.secondary ?? []) as GoalMuscle[]).filter((m) => !main.includes(m)),
    };
    known.set(e, f);
  }
  return f;
}

// ---------------------------------------------------------------- pairs

/** A row and the sets of it to do. */
interface Line {
  e: PlannedExercise;
  sets: number;
}

/** One exercise in the running order, or two that alternate. */
interface Group {
  a: Line;
  b?: Line;
}

const PORTABLE = new Set(['dumbbells', 'bodyweight', 'bands', 'bench']);

function pairable(e: PlannedExercise): boolean {
  return (e.role === 'accessory' || e.role === 'main') && !facts(e).heavy && !isRx(e) && !isRehab(e) && e.reps != null && !!tagsFor(e.name);
}

/** Two exercises that do not get in each other's way: different muscles, one free pair of hands, one spot in the gym. */
export function canPair(a: PlannedExercise, b: PlannedExercise): boolean {
  if (!pairable(a) || !pairable(b)) return false;
  const x = tagsFor(a.name);
  const y = tagsFor(b.name);
  if (!x || !y) return false;
  const pa = new Set<string>([...x.primary, ...a.muscles]);
  const pb = new Set<string>([...y.primary, ...b.muscles]);
  if ([...pa].some((m) => pb.has(m) || y.secondary.includes(m as never)) || [...pb].some((m) => x.secondary.includes(m as never))) return false;
  // Not two in a row on the grip, the lower back or the neck.
  if (x.moves.includes('grip') && y.moves.includes('grip')) return false;
  if ((['lower-back', 'neck'] as const).some((r) => x.regions.includes(r) && y.regions.includes(r))) return false;
  const portable = (t: typeof x) => t.kit.every((k) => PORTABLE.has(k));
  const cable = (t: typeof x) => t.kit.every((k) => k === 'cable');
  return portable(x) || portable(y) || (cable(x) && cable(y));
}

const partners = new WeakMap<PlannedExercise, WeakMap<PlannedExercise, boolean>>();

function pairs(a: PlannedExercise, b: PlannedExercise): boolean {
  let of = partners.get(a);
  if (!of) partners.set(a, (of = new WeakMap()));
  let ok = of.get(b);
  if (ok === undefined) of.set(b, (ok = canPair(a, b)));
  return ok;
}

/** The running order: the plan's for one session, big exercises first for two. */
function inOrder<T extends { e: PlannedExercise }>(rows: T[], mixed: boolean): T[] {
  if (!mixed) return rows;
  const place = new Map(rows.map((r, i) => [r, i]));
  return [...rows].sort((a, b) => facts(a.e).rank - facts(b.e).rank || facts(a.e).turn - facts(b.e).turn || (place.get(a) as number) - (place.get(b) as number));
}

/** Pairs side by side, each exercise with the best partner further down the list: the other session, the other half of the body, the same number of sets. */
function pairUp(rows: Line[]): Group[] {
  const used = new Set<Line>();
  const out: Group[] = [];
  rows.forEach((a, i) => {
    if (used.has(a)) return;
    let best: Line | undefined;
    let bestScore = -Infinity;
    const x = facts(a.e);
    for (let j = i + 1; a.sets > 1 && j < rows.length; j++) {
      const b = rows[j];
      if (b.sets < 2 || used.has(b) || !pairs(a.e, b.e)) continue;
      const y = facts(b.e);
      const score = (x.code !== y.code ? 3 : 0) + (x.legs !== y.legs ? 1 : 0) - 1.5 * Math.abs(a.sets - b.sets) - Math.abs(x.rank - y.rank) - j * 0.01;
      if (score > bestScore) { bestScore = score; best = b; }
    }
    if (best) used.add(best);
    out.push(best ? { a, b: best } : { a });
  });
  return out;
}

const letter = (i: number) => String.fromCharCode(65 + (i % 26));

/** Rows ready to show: pairs labelled A1 and A2, with the short switch and the shared rest. */
function labelled(groups: Group[], show: (l: Line) => PlannedExercise): PlannedExercise[] {
  let n = 0;
  return groups.flatMap(({ a, b }) => {
    if (!b) return [show(a)];
    const l = letter(n++);
    return [
      { ...show(a), rest_s: PACE.switch_s, pair: { tag: `${l}1`, with: b.e.name, sets: b.sets, alone_s: a.e.rest_s } },
      { ...show(b), rest_s: PACE.pairRest_s, pair: { tag: `${l}2`, with: a.e.name, sets: a.sets, alone_s: b.e.rest_s } },
    ];
  });
}

// ---------------------------------------------------------------- how long it takes

function groupSeconds({ a, b }: Group, firstLift: boolean): number {
  if (isTest(a.e)) return PACE.test_s;
  const x = facts(a.e);
  const setup = x.heavy ? (firstLift ? PACE.ramp_s : PACE.rampNext_s) : a.e.role === 'main' ? PACE.rampLight_s : PACE.setup_s;
  if (!b) return setup + a.sets * x.set_s + (a.sets - 1) * a.e.rest_s;
  const both = Math.min(a.sets, b.sets);
  const more = a.sets > b.sets ? a : b;
  return setup + PACE.setupSecond_s + both * (x.set_s + PACE.switch_s + facts(b.e).set_s) + (both - 1) * PACE.pairRest_s + Math.abs(a.sets - b.sets) * (facts(more.e).set_s + more.e.rest_s);
}

function minutesOf(groups: Group[], warmup: boolean): number {
  let s = warmup ? PACE.warmup_s : 0;
  let ramped = false;
  for (const g of groups) {
    s += groupSeconds(g, !ramped);
    if (facts(g.a.e).heavy || isTest(g.a.e)) ramped = true;
  }
  return (s * PACE.slack) / 60;
}

/** What a day's session gives the week, by the same measure that packs it. Compares two ways to spend the same minutes. */
export function weekWorth(plan: SessionPlan, need: Need): number {
  const got: Got = {};
  for (const e of plan.exercises) for (const m of isTest(e) ? [] : facts(e).main) got[m] = (got[m] ?? 0) + Math.floor(e.sets * (e.counts ?? 1));
  return (Object.entries(got) as [GoalMuscle, number][]).reduce((v, [m, n]) => v + worth([m], n, need, {}), 0);
}

/** Rough length of a list of exercises done one after the other, in minutes. */
export const sessionMinutes = (rows: PlannedExercise[]): number => Math.round(minutesOf(rows.map((e) => ({ a: { e, sets: e.sets } })), true));

// ---------------------------------------------------------------- what fits

interface Item extends Line {
  full: number;
  /** Sets already done when the time was chosen: kept, and they cost no time. */
  had: number;
  /** Place in its own session: 1 for the first exercise, down to 0 for the last. */
  lead: number;
}

/** What is left to do, as lines. */
const left = (items: Item[]): Line[] => items.filter((it) => it.sets > it.had).map((it) => ({ e: it.e, sets: it.sets - it.had }));

/** Sets per muscle this day gives, counted the way the weekly numbers are. */
function counted(items: Item[]): Got {
  const got: Got = {};
  for (const { e, sets } of items) {
    if (!sets || isTest(e)) continue;
    const n = Math.floor(sets * (e.counts ?? 1));
    for (const m of facts(e).main) got[m] = (got[m] ?? 0) + n;
  }
  return got;
}

/** HEURISTIC weights: helping muscles and finishers count half, the first exercise of a session half as much again as the last. */
const VALUE = { helper: 0.5, finisher: 0.5, first: 0.5 } as const;

/** Weekly value of `n` more sets of an exercise. Helping muscles speak for starting it, not for one more set. */
function gain(it: Item, n: number, need: Need, got: Got): number {
  const f = facts(it.e);
  const v = worth(f.main, n, need, got) + (it.sets ? 0 : VALUE.helper * worth(f.helpers, n, need, got));
  return v * (isFinisher(it.e) ? VALUE.finisher : 1 + VALUE.first * it.lead);
}

/** A strength lift is worth doing from 3 sets, anything else from 2. */
const LEAST = { heavy: 3, other: 2 } as const;

function pack(items: Item[], budget: number, need: Need, mixed: boolean, strength: boolean): void {
  for (const it of items) it.sets = it.had;
  const order = inOrder(items, mixed);
  const cost = () => minutesOf(pairUp(left(order)), budget > SHORT_MIN);
  const add = (it: Item, n: number): boolean => {
    const before = it.sets;
    it.sets = Math.min(it.full, before + n);
    if (it.sets === before) return false;
    if (cost() <= budget) return true;
    it.sets = before;
    return false;
  };
  const open = (it: Item): boolean => add(it, 3) || (it.full >= LEAST.other && add(it, LEAST.other));
  /** Sets worth adding in one go: one more, or a new exercise with 3 or 2. */
  const steps = (it: Item): number[] => (it.sets ? [1] : [3, 2]).map((n) => Math.min(it.full, it.sets + n)).filter((to, i, all) => to > it.sets && (it.sets > 0 || to >= Math.min(LEAST.other, it.full)) && all.indexOf(to) === i);
  const pool = items.filter((it) => !isTest(it.e) && !isRx(it.e) && !isRehab(it.e));
  /** Lifts that go first whatever the week says: only where strength is the block's aim. */
  const first = (it: Item) => strength && facts(it.e).heavy;

  /** The most weekly value per minute next, until nothing the week still needs fits. */
  const fill = () => {
    for (;;) {
      const got = counted(items);
      const now = cost();
      let best: { it: Item; to: number } | undefined;
      let bestRate = 0;
      for (const it of pool) {
        const from = it.sets;
        for (const to of steps(it)) {
          const value = gain(it, to - from, need, got);
          if (!value) continue;
          it.sets = to;
          const more = cost() - now;
          it.sets = from;
          const rate = now + more <= budget ? value / Math.max(0.25, more) : 0;
          if (rate > bestRate + 1e-9) { best = { it, to }; bestRate = rate; }
        }
      }
      if (!best) return;
      best.it.sets = best.to;
    }
  };

  /** One trade: sets the week can do without, for sets it still needs. */
  const trade = (): boolean => {
    let best: { out: Item; keep: number; it: Item; to: number } | undefined;
    let bestWin = 0.02;
    for (const out of pool) {
      const from = out.sets;
      const least = first(out) ? LEAST.heavy : LEAST.other;
      for (const keep of new Set([from - 1 >= least ? from - 1 : 0, 0])) {
        if (!from || keep < out.had || (first(out) && keep < least)) continue;
        out.sets = keep;
        const got = counted(items);
        const loss = gain(out, from - keep, need, got);
        for (const it of pool) {
          if (it === out) continue;
          const was = it.sets;
          for (const to of steps(it)) {
            const win = gain(it, to - was, need, got) - loss;
            if (win <= bestWin + 1e-9) continue;
            it.sets = to;
            if (cost() <= budget) { best = { out, keep, it, to }; bestWin = win; }
            it.sets = was;
          }
        }
        out.sets = from;
      }
    }
    if (!best) return false;
    best.out.sets = best.keep;
    best.it.sets = best.to;
    return true;
  };

  for (const it of items) if (isTest(it.e) || isRx(it.e)) add(it, it.full);
  const heavy = pool.filter(first);
  for (const it of heavy) if (it.sets < LEAST.heavy) open(it);
  fill();
  for (let i = 0; i < 30 && trade(); i++) fill();

  for (const it of items) if (isRehab(it.e)) add(it, it.full);
  for (const it of heavy) while (add(it, 1));
  const rest = pool.filter((it) => !first(it));
  for (const it of rest.filter((x) => !isFinisher(x.e))) if (!it.sets) open(it);
  for (const it of rest.filter((x) => !isFinisher(x.e) && x.sets)) while (add(it, 1));
  // Finishers close the day: all of one session's, at most one after two sessions.
  let closers = 0;
  for (const it of rest.filter((x) => isFinisher(x.e))) if (it.sets || !mixed || !closers) closers += it.sets || add(it, it.full) ? 1 : 0;
}

const packed = new Map<string, number[]>();

/** `pack`, remembered by content: the same day is asked for again on every tick. */
function choose(items: Item[], budget: number, need: Need, mixed: boolean, strength: boolean): void {
  const key = JSON.stringify([budget, mixed, strength, items.map(({ e, full, had }) => [e.key, e.name, e.role, e.reps, e.repsTop, e.perSide, e.work_s, e.rest_s, facts(e).main, full, had]), [...need.target], [...need.sets], [...need.day]]);
  const hit = packed.get(key);
  if (hit) {
    items.forEach((it, i) => { it.sets = hit[i]; });
    return;
  }
  pack(items, budget, need, mixed, strength);
  if (packed.size > 200) packed.clear();
  packed.set(key, items.map((it) => it.sets));
}

/** Whether the day gives the week everything two full sessions would. */
function closes(items: Item[], need: Need): boolean {
  const got = counted(items);
  const all = counted(items.map((it) => ({ ...it, sets: it.full })));
  return [...need.sets].every(([m, n]) => (got[m] ?? 0) >= Math.min(n, all[m] ?? 0)) && [...need.day].every((m) => !!got[m] || !all[m]);
}

/** Why an exercise was left out, in terms of the week. */
function whyLeft(e: PlannedExercise, need: Need, got: Got, mixed: boolean): string {
  if (isTest(e)) return 'Moves to the next Full day';
  if (isRehab(e) || isRx(e)) return 'Rehab: do it later today, at home if you can';
  const mine = facts(e).main;
  const short = mine.map((m) => [m, (need.sets.get(m) ?? 0) - (got[m] ?? 0)] as const).filter(([, n]) => n > 0);
  if (short.length) return short.map(([m, n]) => `${m} ends ${n} set${n === 1 ? '' : 's'} short this week`).join(', ');
  const once = mine.filter((m) => need.day.has(m) && !got[m]);
  if (once.length) return `${once.join(' and ')}: enough sets, but one day this week instead of two`;
  if (isFinisher(e)) return mixed ? 'Finisher: two sessions are enough' : 'Finisher: only when there is time';
  return 'The rest of the week covers it';
}

// ---------------------------------------------------------------- the day's session

type Ticks = Record<string, number>;

/** The same exercise twice in one session (a knee-friendly swap can do that): once is enough here. Ticked rows always stay. */
const once = (rows: PlannedExercise[], ticks: Ticks): PlannedExercise[] => rows.filter((e, i) => ticks[e.key] > 0 || rows.findIndex((o) => o.name === e.name) === i);

/** Two adapted sessions as one list: the same exercise in both is done once, with the larger number of sets, under the key that has its ticks. */
function union(a: SessionPlan, b: SessionPlan, ticks: Ticks): PlannedExercise[] {
  // The heavier session leads, otherwise the plan's own order.
  const heavyB = HEAVY_SESSIONS.includes(b.code as SessionCode) && !HEAVY_SESSIONS.includes(a.code as SessionCode);
  const [x, y] = heavyB || (WEEKDAY_SESSIONS.indexOf(b.code) < WEEKDAY_SESSIONS.indexOf(a.code) && !HEAVY_SESSIONS.includes(a.code as SessionCode)) ? [b, a] : [a, b];
  const out = once(x.exercises, ticks);
  const mine = out.length;
  for (const e of once(y.exercises, ticks)) {
    const at = out.slice(0, mine).findIndex((o) => o.name === e.name);
    const o = out[at];
    if (!o || (ticks[o.key] > 0 && ticks[e.key] > 0)) out.push(e);
    else out[at] = { ...(ticks[e.key] > 0 ? e : o), sets: Math.max(o.sets, e.sets), changes: [...o.changes, 'In both sessions: done once'] };
  }
  return out;
}

/**
 * The session served on a day. With no second session and no time limit this is the plan's session untouched.
 * The selection never depends on today's ticks, so it holds still while you train; whatever was ticked outside it
 * always stays in, so nothing done is ever lost from the week's numbers. A day that is finished is a record: it stays
 * what it was, whatever is logged later.
 */
export function serveSession(input: ServeInput): SessionPlan {
  const { extra: wanted, fit, asOf, ...given } = input;
  const day = given.data.days.get(given.date);
  const ticks = day?.session ?? {};
  const named = namedRows(ticks);
  const again = reopened(day, given.code);
  const then = modsThen(day, given.mods);
  /** Told to stop with sets done already: they are the session, still to be finished. */
  const halt = given.code && !day?.sessionDone && Object.entries(ticks).some(([k, n]) => n > 0 && (codeOf(k) || k.startsWith('HIIT:'))) ? buildSession({ ...given, mods: again ? then : given.mods }) : null;
  const halted = !!halt && stops(halt);
  const m = again || halted || (!!wanted && dayFinished(day, wanted)) ? then : given.mods;
  // One hotel session, one recovery day: nothing to double there, unless both were trained already.
  const begun = !!wanted && (dayFinished(day, wanted) || Object.entries(ticks).some(([k, n]) => n > 0 && codeOf(k) === wanted));
  const extra = !given.code || m.recovery || m.rest || (m.travel && !begun) ? null : (wanted ?? null);
  /** A day with its own record: the list it was finished with, or the ticks that are all of it. */
  const recorded = halted || (dayFinished(day, extra) && (!!day?.exact || !!listOf(day)));
  const own = { ...given, mods: recorded || again ? then : given.mods };
  /** The plan's session, with every tick on the exercise it was made for. Opened again, it is the list it was. */
  const plan = (input: BuildInput): SessionPlan => {
    const p = buildSession(input);
    const exercises = asTicked(day, p.exercises);
    return { ...p, exercises: again ? ownList(day, exercises) : exercises };
  };
  const earlier = (e: PlannedExercise, sets: number): PlannedExercise => ({ ...e, sets, changes: [...e.changes, EARLIER] });
  const asDone = (list: PlannedExercise[]) => list.map((e) => earlier(e, Math.min(e.sets, ticks[e.key])));
  const notIn = (skipped: SessionPlan['skipped'], list: PlannedExercise[]) => skipped.filter((s) => !list.some((e) => e.name === s.name));
  if (!extra && fit?.min == null && !recorded && !named.length) {
    const p = plan(own);
    if (stops(p)) return p;
    const { rows, lost } = withLost(own, p.exercises);
    return { ...p, exercises: [...rows, ...asDone(lost)], skipped: notIn(p.skipped, lost) };
  }

  const built = plan(extra ? { ...own, paired: true } : own);
  // A day that says stop, once trained, is still what was trained.
  const base = recorded && stops(built) ? buildSessionCore(own) : built;
  if (!base.code || stops(base)) return base;
  const second = extra ? plan({ ...own, code: extra, tests: [], paired: true }) : null;
  // The first session was finished before the second joined: its record stands, only the second is still to do.
  const second2do = !!second && !!day?.sessionDone;
  const first = (second2do && keptRows({ ...own, mods: then }, base.exercises, [base.code])?.filter((e) => codeOf(e.key) !== extra)) || base.exercises;
  // Goal sets kept by name replace the week's fill for the same exercise.
  const listed = (second ? union({ ...base, exercises: first }, second, ticks) : fit?.min != null ? once(first, ticks) : first).filter((e) => !(e.key.startsWith('GOAL:') && ticks[keptKey(e.name)]));
  const { rows, lost } = withLost(own, (recorded && keptRows(own, listed, [base.code, extra])) || listed);
  const empty = second ? [base.code, second.code as SessionCode].filter((c) => !rows.some((e) => codeOf(e.key) === c)) : [];
  const shape: SessionPlan = second
    ? {
        ...base,
        title: pairName(base.code, extra as SessionCode),
        kind: 'Two sessions, mixed',
        focus: 'Two sessions as one: big lifts first, nothing done twice.',
        skipped: [...base.skipped, ...second.skipped].filter((x, i, all) => all.findIndex((y) => y.name === x.name) === i && !rows.some((e) => e.name === x.name)),
        notes: [...new Set([...base.notes, ...second.notes])],
        feedbackLifts: [...new Set([...base.feedbackLifts, ...second.feedbackLifts])],
        code2: extra as SessionCode,
        ...(empty.length ? { empty } : {}),
      }
    : base;

  if (recorded) {
    const all = [...rows, ...lost];
    all.push(...named.filter((e) => !all.some((x) => x.key === e.key)));
    // Finished the usual way: the whole session, with nothing it holds called left out.
    if (!day?.exact && !halted) return { ...shape, exercises: all, skipped: notIn(shape.skipped, all) };
    const done = all.filter((e) => (ticks[e.key] ?? 0) > 0).map((e) => ({ ...e, sets: Math.min(e.sets, ticks[e.key]) }));
    if (halted) return { ...shape, focus: 'No more lifting today. What you did stays: finish the session as it is.', exercises: done, skipped: [], feedbackLifts: [], notes: halt.notes, cardio: halt.cardio, mobility: halt.mobility };
    const short: Partial<SessionPlan> = second || fit?.min == null ? {}
      : fit.style === 'hiit' && done.some((e) => e.key.startsWith('HIIT:')) ? { kind: 'HIIT circuit', focus: 'Light weights, in rounds. A round counts as half a set.' }
        : { kind: `${shape.kind} · short` };
    return { ...shape, ...short, exercises: done, skipped: [], feedbackLifts: [] };
  }

  const logged = new Set(live(own.data.weights).filter((w) => w.date === own.date && !w.assumed).map((w) => w.exercise));
  /** With whatever else was done today: rows the list no longer has, and rows kept by name. */
  const withNamed = (list: PlannedExercise[]) => [...list, ...asDone(lost), ...named.filter((e) => !list.some((x) => x.key === e.key)).map((e) => earlier(e, e.sets))];

  const need = weekNeed(own.date, own.data, asOf);
  if (!second && fit?.style === 'hiit' && fit.min != null && !noCircuit(base.code, own)) {
    // The neck has no place in a circuit: with half an hour its own sets close the session, when the week needs them.
    const neck = fit.min >= SHORT_MIN ? rows.find((e) => facts(e).main.includes('Neck') && worth(['Neck'], e.sets, need, {}) > 0) : undefined;
    const c = circuitPlan(base, base.code, fit.min, own, need, neck && { e: neck, minutes: minutesOf([{ a: { e: neck, sets: neck.sets } }], false) });
    c.skipped = rows.filter((e) => isTest(e) || isRx(e) || isRehab(e)).map((e) => ({ name: e.name, why: whyLeft(e, need, {}, false) }));
    const before = rows.filter((e) => e !== neck && ((ticks[e.key] ?? 0) > 0 || logged.has(e.name))).map((e) => earlier(e, Math.min(e.sets, ticks[e.key] || e.sets)));
    return { ...c, exercises: withNamed([...c.exercises, ...before]) };
  }

  const had = (e: PlannedExercise) => (second2do && codeOf(e.key) !== extra ? Math.min(e.sets, performedSets(day, e)) : Math.min(e.sets, fit?.had?.[e.key] ?? 0));
  const lead = (e: PlannedExercise) => {
    const mine = rows.filter((x) => codeOf(x.key) === codeOf(e.key));
    return mine.length > 1 ? 1 - mine.indexOf(e) / (mine.length - 1) : 1;
  };
  const items: Item[] = rows.map((e) => ({ e, full: second2do && codeOf(e.key) !== extra ? had(e) : e.sets, sets: had(e), had: had(e), lead: lead(e) }));
  const budgets: readonly (number | null)[] = second && !fit ? MIX_MIN : [fit?.min ?? null];
  const budget = budgets[0];
  // One session that fits as written, or no limit at all: nothing to choose. Cut to the time once, it stays a short one.
  if (!second && !(again && budget != null) && (budget == null || sessionMinutes(items.filter((it) => it.full > it.had).map((it) => ({ ...it.e, sets: it.full - it.had }))) <= budget)) return { ...base, exercises: withNamed(rows) };

  const strength = own.pos.tpl === 'S';
  if (budget == null) for (const it of items) it.sets = it.full;
  else {
    // Two sessions: the shortest standard length that closes the week, or the first one when none does.
    const enough = budgets.find((b) => { choose(items, b as number, need, !!second, strength); return closes(items, need); });
    if (enough == null) choose(items, budget, need, !!second, strength);
  }
  for (const it of items) {
    const t = ticks[it.e.key] ?? 0;
    if (t) it.sets = Math.max(it.sets, Math.min(it.e.sets, t));
    else if (!it.sets && it.full && logged.has(it.e.name)) it.sets = it.full;
  }

  const got = counted(items);
  const by = new Map(items.map((it) => [it.e, it]));
  const show = ({ e }: Line): PlannedExercise => {
    const { sets } = by.get(e) as Item;
    return { ...e, sets, changes: sets < e.sets ? [...e.changes, `${sets} of ${e.sets} sets`] : e.changes };
  };
  const groups = pairUp(left(inOrder(items, !!second)));
  const minutes = Math.round(minutesOf(groups, !(budget != null && budget <= SHORT_MIN)));
  const lifts = new Set(items.filter((it) => it.sets > it.had && it.e.role === 'main').map((it) => it.e.lift));
  const exercises = withNamed([...labelled(groups, show), ...items.filter((it) => it.sets && it.sets <= it.had).map((it) => earlier(it.e, it.sets))]);
  return {
    ...shape,
    kind: second ? `${second2do ? 'Second session' : 'Two sessions, mixed'} · about ${minutes} min` : `${shape.kind} · about ${minutes} min`,
    focus: groups.some((g) => g.b) ? 'Pairs share one rest: a set of A1, a set of A2, then rest.' : shape.focus,
    exercises,
    skipped: [...notIn(shape.skipped, exercises), ...items.filter((it) => !it.sets && it.full > 0).map((it) => ({ name: it.e.name, why: whyLeft(it.e, need, got, !!second) }))],
    feedbackLifts: shape.feedbackLifts.filter((l) => lifts.has(l)),
    minutes,
  };
}
