// Days that do not go to plan: a second session the same day, or a session fitted to the minutes there are.
// Built from the app's own components and classes; nothing here changes how the other days look.
import { useMemo, useState } from 'react';
import { Play, Plus, Timer, Undo2, X } from 'lucide-react';
import { isEarlier } from '../engine/compose';
import { addDays, startOfWeek, weekday, weekdayName, weekdayShort } from '../engine/dates';
import { byTicks } from '../engine/record';
import type { Data } from '../engine/model';
import { lengths, preview, waysToSpend, withPair, type TimeChoice } from '../engine/options';
import { catchUp, codesDone, dayFinished, pairName, scheduledCode, scheduledExtra, secondChoices, sessionsOn, weekPair, type WeekChoice } from '../engine/schedule';
import type { PlannedExercise, SessionPlan } from '../engine/session';
import { computeDay, type DayView } from '../engine/today';
import { PLAN_START, SESSION_TONE } from '../plan';
import type { ISODate, SessionCode } from '../plan/types';
import { STATUS_TONE, weekOutlook, type MuscleWeek, type Part } from '../recovery/goal';
import { chooseSecond, chooseTime, dismiss, tickRounds, undoWeekChange } from '../state/actions';
import { startIntervals } from '../state/hooks';
import { Card, Chip, Seg, Sheet, Why, cx } from '../ui/kit';

export const doseText = (e: { sets: number; reps: number | string | null; work_s?: number; perSide?: boolean; loadNote?: string }) => {
  if (e.reps != null) return `${e.sets} × ${e.reps}${e.perSide ? ' /side' : ''}`;
  if (e.work_s && e.work_s >= 120) return `${e.sets} rounds`;
  return `${e.sets} sets`;
};

const at8 = (d: ISODate) => new Date(`${d}T08:00:00`);
const GOAL_WORD = { maintained: 'On track.', slowed: 'Goal slowed.', 'at-risk': 'Goal at risk.' } as const;

/** With the recovery module on: the week's verdict for the goal, then every muscle that ends it short. */
function Outlook({ goal, short }: { goal: Part; short: MuscleWeek[] }) {
  if (goal.status === 'not-judged') return null;
  // The goal line already names the worst of its own muscles. Two more by name, the others as a number.
  const rest = short.filter((v) => !goal.reason.startsWith(v.muscle));
  const named = rest.slice(0, 2).map((v) => (v.projected < v.target ? `${v.muscle} ${v.projected} of ${v.target} sets` : `${v.muscle} ${v.days} day of ${v.minDays}`));
  return (
    <>
      <div className="small" style={{ marginTop: 4, color: `var(--${STATUS_TONE[goal.status]})` }}>{GOAL_WORD[goal.status]} {goal.reason}</div>
      {rest.length > 0 && <div className="small muted" style={{ marginTop: 2 }}>{goal.status === 'maintained' ? 'Short this week' : 'Also short'}: {named.join(', ')}{rest.length > 2 ? ` and ${rest.length - 2} more` : ''}</div>}
    </>
  );
}

const outlook = (view: DayView, data: Data) => (data.recovery ? weekOutlook(view.date, data) : null);

// ---------------------------------------------------------------- the buttons on Train

/** Whether today can take a second session, or already has one. */
const canPair = (view: DayView) => {
  const s = view.session;
  return view.pos.status === 'active' && weekday(view.date) <= 5 && !!s.code && !s.mods.travel && !s.mods.recovery && !s.mods.rest;
};

/** Second session and short on time, side by side. Nothing once the day is done and has its two sessions. */
export function DayOptions({ view, data, onSecond, onTime }: { view: DayView; data: Data; onSecond: () => void; onTime: () => void }) {
  const s = view.session;
  const day = data.days.get(view.date);
  if (!s.code || s.mods.recovery || s.mods.rest) return null;
  const finished = dayFinished(day, view.extra);
  const second = canPair(view) && !(finished && view.extra) && (!!view.extra || secondChoices(view.date, view.date, data, PLAN_START).length > 0);
  if (finished) return second ? <button className="btn block" onClick={onSecond}><Plus size={16} /> Add a second session</button> : null;
  return (
    <div className={second ? 'grid2' : undefined}>
      {second && <button className="btn block" onClick={onSecond}><Plus size={16} /> {view.extra ? 'Change second' : 'Second session'}</button>}
      <button className="btn block" onClick={onTime}><Timer size={16} /> {day?.fit ? 'Change time' : 'Short on time'}</button>
    </div>
  );
}

// ---------------------------------------------------------------- two sessions

export function SecondSheet({ view, data, on, onClose }: { view: DayView; data: Data; on: ISODate | null; onClose: () => void }) {
  return (
    <Sheet open={!!on} title={on && on !== view.date ? `Two sessions on ${weekdayName(on)}` : 'Two sessions today'} onClose={onClose}>
      {on && <SecondBody view={view} data={data} on={on} onClose={onClose} />}
    </Sheet>
  );
}

/** Where a session was meant to be this week, in a few words. */
function planned(code: SessionCode, on: ISODate, today: ISODate, data: Data): string {
  for (let d = startOfWeek(today); d <= addDays(startOfWeek(today), 5); d = addDays(d, 1)) {
    if (scheduledCode(d, data) !== code && (d === on || scheduledExtra(d, data) !== code)) continue;
    return d < today ? `Missed on ${weekdayName(d)}` : `Planned ${d === today ? 'today' : `on ${weekdayName(d)}`}`;
  }
  return 'Skipped so far this week';
}

/** How ready today is for two sessions, when it is not at its best. */
function caution(view: DayView): string | null {
  const c = view.checkin;
  if (!c) return 'No check-in yet. Do it first: two sessions need a good day.';
  if (view.decision.type !== 'Full') return `Today is ${view.decision.type}: two sessions suit a Full day better.`;
  return c.energy < 4 ? `Energy ${c.energy} of 5 today: one good session may serve you better.` : null;
}

function SecondBody({ view, data, on, onClose }: { view: DayView; data: Data; on: ISODate; onClose: () => void }) {
  const current = sessionsOn(on, data).extra;
  const options = useMemo(() => {
    const alone = current ? weekPair(on, null, view.date, data, PLAN_START) : null;
    return [...secondChoices(on, view.date, data, PLAN_START), ...(alone ? [alone] : [])].map((c) => {
      const next = withPair(view, data, on, c);
      const day = computeDay(on, next, at8(view.date));
      return {
        c,
        minutes: c.second ? day.session.minutes : undefined,
        week: outlook(view, next),
        // The plan's own rule for legs that worked hard lately: say what it takes out of this pair.
        legsOut: c.second && day.decision.type === 'Upper only' && view.decision.type !== 'Upper only' ? day.decision.reason.toLowerCase() : '',
        restToday: on !== view.date && !!view.code && !c.map[view.date],
      };
    });
  }, [view, data, on, current]);
  const weekStart = startOfWeek(view.date);
  const changed = data.plan.some((e) => e.kind === 'swap' && !e.deleted && e.weekStart === weekStart);
  const note = on === view.date ? caution(view) : null;
  const first = codesDone(on, data)[0];
  const best = options.find((o) => o.c.second && !o.c.warning && !o.legsOut)?.c.second;
  return (
    <div className="stack">
      <div className="small muted">
        {first ? `${first} is done and stays as it is; the second one comes after it.` : 'The two become one session: heavy lifts first, small exercises in pairs that share a rest, nothing done twice.'} Both count for the week and the goal.
      </div>
      {note && <div className="small" style={{ color: 'var(--gold)' }}>{note}</div>}
      {options.length === 0 && <div className="small muted">Every session of this week is done.</div>}
      {options.map(({ c, minutes, week, legsOut, restToday }) => (
        <button key={c.second ?? 'one'} className={cx('choice', !!c.second && c.second === current && 'now')} aria-label={c.second ? `Add ${c.second}` : `Only ${c.code}`} onClick={() => void (c.second && c.second === current ? Promise.resolve() : chooseSecond(on, c, view)).then(onClose)}>
          <div className="row between">
            <div className="row" style={{ gap: 8 }}>
              {c.second ? <Chip tone={SESSION_TONE[c.second]} solid={c.second === current}>{c.second}</Chip> : <Chip plain>One session</Chip>}
              <span className="small muted">{c.second ? planned(c.second, on, view.date, data) : `Only ${c.code}`}</span>
            </div>
            <span className="tiny">{c.second && c.second === current ? 'Chosen' : c.second && c.second === best ? 'Suggested' : ''}</span>
          </div>
          {minutes != null && <div className="small" style={{ marginTop: 6 }}>{first ? 'About' : `With ${c.code}: about`} {minutes} min</div>}
          {c.rest.length > 0 && <div className="small" style={{ marginTop: minutes != null ? 2 : 6 }}>{restToday ? 'Rest today, then' : 'Then'} {c.rest.map((r) => `${weekdayShort(r.date)} ${r.code ?? 'rest'}${r.second ? ` + ${r.second}` : ''}`).join(' · ')}</div>}
          {c.skipped.length > 0 && <div className="small muted" style={{ marginTop: 2 }}>Skips {c.skipped.join(', ')}</div>}
          {(c.warning || legsOut) && <div className="small" style={{ marginTop: 2, color: 'var(--ember)' }}>{c.warning ?? `Leg exercises left out: ${legsOut}.`}{c.warning && legsOut ? ' Leg exercises are left out.' : ''}</div>}
          {week && <Outlook {...week} />}
        </button>
      ))}
      {changed && (
        <button className="link-btn row" style={{ gap: 4 }} onClick={() => void undoWeekChange(weekStart).then(onClose)}>
          <Undo2 size={14} /> Undo the last change to this week
        </button>
      )}
    </div>
  );
}

/** The pair that would catch up a session this week loses, when today is up to it: Full, rested, not travelling. */
export function useCatchUp(view: DayView, data: Data): WeekChoice | null {
  return useMemo(() => {
    if (!canPair(view) || view.decision.type !== 'Full' || (view.checkin?.energy ?? 0) < 4) return null;
    return catchUp(view.date, data, PLAN_START);
  }, [view, data]);
}

/** Energy to spare and a session lost this week: both today, with what that does for the week. */
export function CatchUpCard({ view, data }: { view: DayView; data: Data }) {
  const c = useCatchUp(view, data);
  const second = c?.second;
  const id = `catchup:${view.date}:${second}`;
  const show = !!c && !!second && !view.offer && !data.dismissed.has(id);
  const info = useMemo(() => {
    if (!show || !c) return null;
    const next = withPair(view, data, view.date, c);
    return { minutes: computeDay(view.date, next, at8(view.date)).session.minutes, now: outlook(view, data), then: outlook(view, next) };
  }, [show, c, view, data]);
  if (!show || !c?.code || !second || !info) return null;
  return (
    <Card tone="moss" toned>
      <div className="row between" style={{ alignItems: 'flex-start' }}>
        <div className="grow">
          <div style={{ fontWeight: 700 }}>{pairName(c.code, second)} today?</div>
          <div className="small muted" style={{ marginTop: 2 }}>{planned(second, view.date, view.date, data)}. You have the energy today: mixed into one session of about {info.minutes} min, both count.</div>
        </div>
        <button className="icon-btn" aria-label="Dismiss" onClick={() => void dismiss(id, view.date)} style={{ margin: '-10px -10px 0 0' }}>
          <X size={18} />
        </button>
      </div>
      {info.now && info.now.goal.status !== 'maintained' && <div className="small muted" style={{ marginTop: 4 }}>Without it: {info.now.goal.reason}</div>}
      {info.then && <Outlook {...info.then} />}
      <button className="btn primary block" style={{ marginTop: 10 }} onClick={() => void chooseSecond(view.date, c, view)}>
        Do both today
      </button>
    </Card>
  );
}

// ---------------------------------------------------------------- short on time

export function TimeSheet({ view, data, open, onClose }: { view: DayView; data: Data; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} title="How long do you have?" onClose={onClose}>
      {open && <TimeBody view={view} data={data} onClose={onClose} />}
    </Sheet>
  );
}

const how = (strength: boolean) => [
  `First a test or physio exercises${strength ? ', then the heavy lifts that carry your strength, 3 sets each' : ''}.`,
  'Then what gives the week most per minute: muscles still short of 10 sets (neck 8) or of their second day.',
  'Small exercises for different muscles are paired, so two share one rest.',
  'The minutes are an estimate.',
];

function TimeBody({ view, data, onClose }: { view: DayView; data: Data; onClose: () => void }) {
  const fit = data.days.get(view.date)?.fit;
  const { times, full, mix } = useMemo(() => lengths(view, data), [view, data]);
  // For two sessions the standard mix and everything sit next to the lengths.
  const options = [
    ...times.map((m) => ({ value: String(m), label: `${m} min` })),
    ...(mix ? [{ value: 'mix', label: 'Mix' }, { value: 'all', label: 'All' }] : []),
  ];
  const [pick, setPick] = useState(view.extra && fit && fit.min == null ? 'all' : String(fit?.min ?? (view.extra ? 'mix' : 30)));
  const value = options.some((o) => o.value === pick) ? pick : view.extra ? 'mix' : options[0]?.value;
  const { ways, noCircuit } = useMemo(() => {
    if (!value) return { ways: [] as TimeChoice[], noCircuit: null };
    if (value === 'mix') return { ways: [mix as TimeChoice], noCircuit: null };
    if (value === 'all') return { ways: [full], noCircuit: null };
    return waysToSpend(view, data, Number(value));
  }, [value, view, data, full, mix]);
  const choose = (w: TimeChoice) => void chooseTime(view.date, view, w.fit).then(onClose);
  const isNow = (w: TimeChoice) => (w.fit ? !!fit && fit.min === w.fit.min && fit.style === w.fit.style : !fit);
  const under = Object.values(data.days.get(view.date)?.session ?? {}).some((n) => n > 0);
  // A week already short with the whole session: say so, or the short versions would take the blame.
  const whole = useMemo(() => outlook(view, (mix ?? full).data)?.goal, [view, mix, full]);
  if (!options.length) return <div className="small muted">What is left today takes under 20 minutes: finish it as planned.</div>;
  return (
    <div className="stack">
      <Seg label="Minutes you have" value={value} onChange={setPick} options={options} />
      <div className="small muted">{under ? 'For what is left: sets already done stay. ' : ''}Tap a version to train it.</div>
      {whole && whole.status !== 'maintained' && whole.status !== 'not-judged' && value !== 'mix' && value !== 'all' && (
        <div className="small muted">{mix ? 'The standard mix' : 'The full session'} ends short this week too: {whole.reason}</div>
      )}
      {ways.map((w, i) => (
        <WayCard key={w.fit?.style ?? 'mix'} way={w} view={view} tag={ways.length > 1 && i === 0 ? 'Suggested' : ''} now={isNow(w)} onChoose={() => choose(w)} />
      ))}
      {noCircuit && <div className="small muted">No circuit today. {noCircuit}</div>}
      {!view.extra && fit && (
        <button className="choice" aria-label="Back to the full session" onClick={() => choose(preview(view, data, null))}>
          <div className="row" style={{ gap: 8 }}>
            <Chip plain>Full session</Chip>
            <span className="small muted">about {full.minutes} min</span>
          </div>
        </button>
      )}
      <Why label="How is this chosen?" lines={how(view.pos.tpl === 'S')} />
    </div>
  );
}

function WayCard({ way, view, tag, now, onChoose }: { way: TimeChoice; view: DayView; tag: string; now: boolean; onChoose: () => void }) {
  const { plan, data, minutes } = way;
  const week = useMemo(() => outlook(view, data), [view, data]);
  const hiit = !!plan.circuit;
  const todo = plan.exercises.filter((e) => !isEarlier(e));
  const label = hiit ? 'HIIT circuit' : view.extra ? 'Two sessions' : 'Lifts';
  return (
    <button className={cx('choice', now && 'now')} aria-label={`${label}, about ${minutes} min`} onClick={onChoose}>
      <div className="row between">
        <div className="row" style={{ gap: 8 }}>
          <Chip tone={hiit ? 'ember' : 'frost'} solid={now}>{label}</Chip>
          <span className="small muted">about {minutes} min · {plan.circuit ? `${plan.circuit.rounds} rounds` : `${todo.reduce((n, e) => n + e.sets, 0)} sets`}</span>
        </div>
        <span className="tiny">{now ? 'Chosen' : tag}</span>
      </div>
      <div className="small" style={{ marginTop: 6 }}>
        {todo.map((e) => (
          <div key={e.key}>{e.pair && <span className="muted">{e.pair.tag} </span>}{e.name} <span className="muted">{doseText(e)}</span></div>
        ))}
      </div>
      {hiit && <div className="small muted" style={{ marginTop: 4 }}>Same muscles, light weights. A round counts as half a set.</div>}
      {plan.skipped.length > 0 && <div className="small muted" style={{ marginTop: 4 }}>Leaves out {plan.skipped.map((s) => s.name).join(' · ')}</div>}
      {week && <Outlook {...week} />}
    </button>
  );
}

// ---------------------------------------------------------------- in the session card

/** The rounds of a circuit: one tap ticks every station, one button runs the clock for a round. */
export function Rounds({ plan, data, locked }: { plan: SessionPlan; data: Data; locked: boolean }) {
  const c = plan.circuit;
  if (!c) return null;
  const stations = plan.exercises.filter((e) => e.key.startsWith('HIIT:') && !isEarlier(e));
  const ticks = data.days.get(plan.date)?.session ?? {};
  const did = Math.min(...stations.map((e) => ticks[e.key] ?? 0));
  const round = (names: PlannedExercise[]) => names.flatMap((e, i) => [
    { seconds: c.work_s, title: 'Work', label: e.name },
    ...(i < names.length - 1 ? [{ seconds: c.rest_s, title: 'Next', label: names[i + 1].name }] : []),
  ]);
  if (locked) return null;
  return (
    <div className="ex">
      <div className="row between">
        <div className="name">{did < c.rounds ? `Round ${did + 1} of ${c.rounds}` : 'All rounds done'}</div>
        {did < c.rounds && (
          <button className="btn small" onClick={() => startIntervals(round(stations))}>
            <Play size={14} /> Start the clock
          </button>
        )}
      </div>
      <div className="sets" role="group" aria-label="Rounds">
        {Array.from({ length: c.rounds }, (_, i) => (
          <button key={i} className={cx('setdot', i < did && 'on')} aria-pressed={i < did} aria-label={`Round ${i + 1}`} onClick={() => void tickRounds(plan.date, stations.map((e) => e.key), did > i ? i : i + 1)}>
            {i + 1}
          </button>
        ))}
      </div>
      <div className="tiny muted">Tap a round when it is done, or tick the exercises one by one.</div>
    </div>
  );
}

/** What the footer of the session card says about logging. */
export const loggingNote = (plan: SessionPlan) => (byTicks(plan)
  ? 'Logging is never required. If you tick only some exercises, Finish asks about the others.'
  : 'Logging is never required. Skipped exercises count at the suggested weight.');
