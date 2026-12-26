// The one seam into the session builder. Pure: it reads only its input and never mutates it.
// Nothing active on the date: the original session, untouched. Any error: a coarse, safe fallback,
// never the unprotected original.
import { LOWER_BODY_SESSIONS } from '../plan';
import { buildSessionCore, modsForType, type BuildInput, type SessionPlan } from '../engine/session';
import { filterSession, finish, kitOk, preBuild, stopPlan, TRAVEL_KIT } from './adapt';
import { constraintsOn, judge, type Ctx } from './constraints';
import { applyFills, weekPlan } from './fill';
import { remainingWeeks } from './phases';
import { preventionLines } from './prevention';
import { noSignals, provideSignals, type GoalSignals } from './signals';
import { goalLiftsOf } from './lifts';
// Registers the wellness signals (fills off on watch or flag, Today cards) and travel and gym context.
import './wellness';
import './mind';
import { smartTravelPlan, travelLine, tripOn } from './travel';
import { tagsFor } from './tags';

export type Core = (input: BuildInput) => SessionPlan;

/** Takes a build input and the original builder, returns the adjusted session. */
export function recoveryHook(input: BuildInput, core: Core): SessionPlan {
  const ctx = constraintsOn(input.date, input.data);
  if (!ctx) return core(input);
  try {
    return adapt(input, core, ctx);
  } catch {
    return coarse(input, core, ctx);
  }
}

function adapt(input: BuildInput, core: Core, ctx: Ctx): SessionPlan {
  if (ctx.stop) return stopPlan(input, core, ctx);
  const pre = preBuild(input, ctx);
  const smart = input.data.recovery?.settings.smartTravel === true;
  // Smart travel with a full gym on the trip: the normal session. Otherwise the hotel session, yoke first.
  const fullGymTrip = smart && pre.mods.travel && tripOn(input.date, input.data)?.kit === 'full';
  const built = core(fullGymTrip ? { ...pre, mods: { ...modsForType('Full'), type: pre.mods.type } } : pre);
  const plan = smart && pre.mods.travel && !fullGymTrip ? smartTravelPlan(built, input.date, input.data) : built;
  const kit = ctx.kit ?? (pre.mods.travel ? TRAVEL_KIT : null);
  const f = filterSession(plan, pre, ctx, kit);
  const week = weekPlan(input.date, input.data, core);
  // Two sessions the same day are enough: no extra goal sets on top.
  const filled = input.paired ? { plan: f.plan, added: 0 } : applyFills(f.plan, pre, ctx, week);
  return finish(filled.plan, ctx, f, filled.added);
}

/**
 * Whether fast interval work with an exercise is fine on a date: today's kit has it, and it touches no area
 * that is still recovering, in any phase, and no standing limit.
 */
export function intervalOk(name: string, input: Pick<BuildInput, 'date' | 'data' | 'mods'>): boolean {
  const ctx = constraintsOn(input.date, input.data);
  const kit = ctx?.kit ?? (input.mods.travel ? TRAVEL_KIT : null);
  if (kit && !kitOk(tagsFor(name), kit, input.data, name)) return false;
  if (!ctx) return true;
  const v = judge(name, ctx, { added: true });
  return v.ok && !v.rir && !v.ramp && !v.otherSide;
}

/** Hard intervals wait: a recovery block, an easier day after travel, or a paused area is on. */
export function intervalsWait(input: Pick<BuildInput, 'date' | 'data'>): string | null {
  const ctx = constraintsOn(input.date, input.data);
  if (ctx?.stop) return 'Training is paused until you are seen.';
  if (ctx?.block) return 'A recovery block is on: no hard intervals.';
  if (ctx?.ease) return `Easier day: ${ctx.ease}.`;
  return null;
}

const COARSE_NOTE = 'Injury rules could not run fully. Do not load the injured area. Open Recover.';

/** The fail-safe: upper body only on leg days with a leg injury, a stop on red flags, and a plain warning. */
function coarse(input: BuildInput, core: Core, ctx: Ctx): SessionPlan {
  try {
    if (ctx.stop || ctx.redFlag) return { ...stopPlan(input, core, { ...ctx, stop: ctx.stop ?? { tier: 'urgent-stop', why: ctx.redFlag ?? 'red flag', advice: 'Seek medical care.' } }) };
    const leg = !!input.code && LOWER_BODY_SESSIONS.includes(input.code) && ctx.lowerLimb;
    const plan = core(leg ? { ...input, mods: { ...input.mods, upper: true } } : input);
    return { ...plan, notes: [COARSE_NOTE, ...plan.notes] };
  } catch {
    const plan = core(input);
    return { ...plan, notes: [COARSE_NOTE, ...plan.notes] };
  }
}

/** What the engine tells the Goal Guardian for a date. */
function engineSignals(date: string, data: BuildInput['data']): GoalSignals {
  const ctx = constraintsOn(date, data);
  const prevention = preventionLines(date, data);
  const travel = travelLine(date, data);
  if (!ctx) return { ...noSignals(), prevention, tradeoffs: travel ? [travel] : [] };
  const week = weekPlan(date, data, buildSessionCore);
  const goal = new Set(goalLiftsOf(date, data));
  const pausedLifts = new Map([...week.pausedLifts].filter(([l]) => goal.has(l)));
  const tradeoffs: string[] = [];
  let fills = 0;
  for (const list of week.fills.values()) for (const f of list) fills += f.sets;
  if (week.paused.size) {
    const legs = [...week.paused.keys()].join(', ');
    tradeoffs.push(fills ? `${legs} rest this week so the injury can heal; ${fills} sets moved to goal priorities, yoke first.` : `${legs} rest this week so the injury can heal.`);
  }
  if (travel) tradeoffs.push(travel);
  if (ctx.block) tradeoffs.push(`Recovery block: lighter sessions now so fatigue clears. Pushing through it would cost more training later.`);
  const weeks = pausedLifts.size ? ctx.active.map(remainingWeeks).reduce<[number, number] | null>((a, b) => (!a ? b : [Math.max(a[0], b[0]), Math.max(a[1], b[1])]), null) : null;
  return {
    pausedMuscles: week.paused,
    pausedLifts,
    suspended: ctx.redFlag ? 'an open red flag' : ctx.block ? 'a recovery block is on' : ctx.noFill,
    redFlag: ctx.redFlag,
    tradeoffs,
    injuryWeeks: weeks,
    prevention,
  };
}

provideSignals(engineSignals);
