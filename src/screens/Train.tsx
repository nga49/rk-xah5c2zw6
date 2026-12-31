import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Pause, Plane, Plus, Shuffle, Undo2 } from 'lucide-react';
import type { ScreenProps } from '../App';
import { addDays, diffDays, formatShort, startOfWeek, weekday, weekdayName, weekdayShort } from '../engine/dates';
import { e1rmFor } from '../engine/loads';
import { unitsOf } from '../engine/units';
import { isEarlier, serveSession } from '../engine/compose';
import type { Data, Feel, Mark } from '../engine/model';
import { live } from '../engine/model';
import { getPosition, pausesOf } from '../engine/position';
import { blankRows, byTicks, countedSessions, doneRows, loggedOn } from '../engine/record';
import { codesDone, dayFinished, doneThisWeek, pairName, scheduledCode, sessionsOn, skippedThisWeek, todayChoices, withChoice, type WeekChoice } from '../engine/schedule';
import { dayTemplate, modsForType, type PlannedExercise, type SessionPlan } from '../engine/session';
import { wholeDay, type DayView } from '../engine/today';
import { hasSessions } from '../engine/trained';
import { BLOCKS, HEAVY_SESSIONS, LIFTS, PHASE_LABEL, PHASE_TONE, PLAN_START, SESSION_TONE, TPL_LABEL, TPL_TONE } from '../plan';
import { BACK_RESET, MOBILITY_DAILY } from '../plan/content';
import { takesLoad } from '../plan/exercises';
import type { ISODate, LiftKey, SessionCode } from '../plan/types';
import { addMobility, applyAction, chooseSecond, chooseSession, finishSession, keepWeight, logCardio, markExercise, pausePlan, reopenSession, resumePlan, setTravel, tickExercise, undoWeekChange } from '../state/actions';
import { go, startRest, stopRest, useOnLeave, useSaveSoon } from '../state/hooks';
import { Card, Chip, Fold, NumInput, Seg, Sheet, SectionTitle, Tick, Toggle, Why, cx } from '../ui/kit';
import { CatchUpCard, DayOptions, doseText, loggingNote, Rounds, SecondSheet, TimeSheet, useCatchUp } from './flex';
import { DecisionBadge, InsightCard } from './parts';
import { STATUS_TONE, weekGoalCheck } from '../recovery/goal';
import { RecoveryTrainSlot } from '../recovery/ui/slots';

const restText = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `0:${String(s).padStart(2, '0')}`);

export function Train({ data, view, route }: ScreenProps) {
  const { session } = view;
  const [pauseOpen, setPauseOpen] = useState(route[1] === 'pause');
  const [pickOpen, setPickOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  /** The day the second-session sheet is open for. */
  const [secondOn, setSecondOn] = useState<ISODate | null>(null);
  const day = data.days.get(view.date);
  // With two sessions planned, the second one is changed or taken off first.
  const canPick = view.pos.status === 'active' && weekday(view.date) <= 5 && !day?.sessionDone && !view.extra;
  // The missed-session offer has its own card below, so it never drops out or stays closed.
  const sessionInsights = view.insights.filter((i) => (i.area === 'session' || i.area === 'safety') && i.id !== view.offer?.id);
  const adjustments = useMemo(() => {
    const out: string[] = [];
    for (const lift of session.feedbackLifts) {
      const info = e1rmFor(lift, view.date, data);
      for (const a of info?.adjustments ?? []) out.push(`${LIFTS[lift].short} ${a.pct > 0 ? '+' : ''}${a.pct}%: ${a.reason}`);
    }
    return out;
  }, [data, session.feedbackLifts, view.date]);

  return (
    <div className="stack">
      <DecisionBadge view={view} />
      <MissedSession view={view} data={data} />
      <CatchUpCard view={view} data={data} />
      {sessionInsights.slice(0, 3).map((i) => (
        <InsightCard key={i.id} insight={i} date={view.date} />
      ))}

      <BlockCard view={view} />

      <Card>
        <Toggle on={!!day?.travelMode} onChange={(v) => void setTravel(view.date, v)} tone="gold" label="Travel mode today" sub="Hotel session. The plan does not move." />
        <div className="row between" style={{ marginTop: 4 }}>
          <div>
            <div style={{ fontWeight: 600 }}>Pause plan</div>
            <div className="tiny muted">Illness, travel week, life. The map slides.</div>
          </div>
          <button className="btn small" onClick={() => setPauseOpen(true)}>
            <Pause size={16} /> Pause
          </button>
        </div>
      </Card>

      {canPick && (
        <button className="btn block" onClick={() => setPickOpen(true)}>
          <Shuffle size={16} /> Pick another session
        </button>
      )}
      <DayOptions view={view} data={data} onSecond={() => setSecondOn(view.date)} onTime={() => setTimeOpen(true)} />
      <SessionCard view={view} data={data} />

      {adjustments.length > 0 && (
        <Card tone="moss" tint>
          <div className="label">Adjusted from your feedback</div>
          <div className="chips" style={{ marginTop: 6 }}>
            {adjustments.map((a) => (
              <Chip key={a} tone="moss">{a}</Chip>
            ))}
          </div>
        </Card>
      )}

      <CardioMobility view={view} data={data} />
      <RestOfWeek view={view} data={data} onPick={canPick ? () => setPickOpen(true) : undefined} onSecond={setSecondOn} />
      <NextBlock view={view} />
      <SessionPicker view={view} data={data} open={pickOpen} onClose={() => setPickOpen(false)} />
      <SecondSheet view={view} data={data} on={secondOn} onClose={() => setSecondOn(null)} />
      <TimeSheet view={view} data={data} open={timeOpen} onClose={() => setTimeOpen(false)} />
      <PauseSheet open={pauseOpen} onClose={() => { setPauseOpen(false); if (route[1] === 'pause') go('train'); }} data={data} date={view.date} />
    </div>
  );
}

function BlockCard({ view }: { view: DayView }) {
  const { pos } = view;
  const b = pos.block;
  return (
    <Card tone={TPL_TONE[pos.tpl]} toned>
      <div className="row between" style={{ alignItems: 'flex-start' }}>
        <div>
          <div className="label">Block {b.code} · Year {pos.year}</div>
          <div className="big" style={{ fontSize: 28, marginTop: 4 }}>{b.name}</div>
          <div className="small muted" style={{ marginTop: 4 }}>{formatShort(pos.blockStart)} → {formatShort(pos.blockEnd)}</div>
        </div>
        <div className="center">
          <div className="num" style={{ fontSize: 30 }}>W{pos.week}</div>
          <div className="tiny muted">of {b.weeks}</div>
        </div>
      </div>
      <div className="chips" style={{ marginTop: 10 }}>
        <Chip tone={TPL_TONE[pos.tpl]} solid>{TPL_LABEL[pos.tpl]}</Chip>
        <Chip tone={PHASE_TONE[b.phase]}>{PHASE_LABEL[b.phase]}</Chip>
        <Chip plain>{pos.weekType.name}</Chip>
        <Chip tone="ember">RIR {pos.weekType.rir}</Chip>
        {b.test && <Chip tone="gold">3RM test W6</Chip>}
      </div>
    </Card>
  );
}

function SessionCard({ view, data }: { view: DayView; data: Data }) {
  const s = view.session;
  const day = data.days.get(view.date);
  const [finishing, setFinishing] = useState(false);
  if (!s.code || s.mods.recovery) {
    return (
      <Card tone={s.tone} toned>
        <div className="label">{s.kind}</div>
        <div className="big" style={{ fontSize: 28, marginTop: 4 }}>{s.title}</div>
        <div className="small muted" style={{ marginTop: 6 }}>{s.focus}</div>
        {s.notes.length > 0 && (
          <ul className="small" style={{ margin: '10px 0 0', paddingLeft: 18 }}>
            {s.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
      </Card>
    );
  }
  const doneCount = s.exercises.filter((e) => isDone(e, view.date, data)).length;
  const finished = dayFinished(day, s.code2);
  // A finished day written down set by set is a record: Reopen changes it.
  const locked = finished && !!day?.exact;
  const row = (ex: PlannedExercise) => <ExerciseRow key={`${view.date}:${ex.key}:${data.profile?.units ?? 'kg'}`} ex={ex} date={view.date} data={data} locked={locked} />;
  const earlier = s.exercises.filter(isEarlier);
  return (
    <section className="section" aria-label="Today's session" style={{ marginTop: 6 }}>
      <Card className="flat">
        <div className={cx('band', `t-${s.tone}`)}>
          <div>
            <div className="k">{weekdayName(view.date)} · {s.kind}</div>
            <div className="n">{s.title}</div>
          </div>
          <div style={{ textAlign: 'right', ...(s.code2 ? { flexShrink: 0 } : {}) }}>
            <div className="k">{doneCount}/{s.exercises.length}{s.code2 ? '' : ' done'}</div>
            <div className="k">{s.exercises.reduce((n, e) => n + e.sets, 0)} sets</div>
          </div>
        </div>
        <div style={{ padding: '10px 14px 4px' }} className="small muted">
          {s.focus}
          {s.notes.map((n) => <div key={n} style={{ color: 'var(--gold)', marginTop: 4 }}>{n}</div>)}
        </div>
        <Rounds plan={s} data={data} locked={locked} />
        {s.exercises.filter((e) => !isEarlier(e)).map(row)}
        {earlier.length > 0 && (
          <div className="ex">
            <Fold title={<span className="small muted">Done earlier · {earlier.length} exercise{earlier.length === 1 ? '' : 's'}</span>}>{earlier.map(row)}</Fold>
          </div>
        )}
        {s.skipped.length > 0 && (
          <div className="ex skipped">
            <div className="label">Skipped today</div>
            {s.skipped.map((k) => (
              <div key={k.name} className="small">{k.name} · <span className="muted">{k.why}</span></div>
            ))}
          </div>
        )}
        <div style={{ padding: 14 }}>
          {day?.sessionDone && (
            <div className="row between">
              <Chip tone="moss"><Check size={14} /> {finished ? (s.code2 ? 'Both sessions done' : 'Session done') : `${day.sessionCode} done`}{day.feedback?.rpe ? ` · RPE ${day.feedback.rpe}` : ''}</Chip>
              <button className="link-btn" onClick={() => void reopenSession(view.date)}>Reopen</button>
            </div>
          )}
          {!finished && (
            <button className="btn primary block" style={day?.sessionDone ? { marginTop: 10 } : undefined} onClick={() => {
              // A weight still being typed is saved first.
              (document.activeElement as HTMLElement | null)?.blur();
              setFinishing(true);
            }}>
              <Check size={18} /> {day?.sessionDone ? `Finish ${s.code2}` : 'Finish session'}
            </button>
          )}
          <div className="tiny muted center" style={{ marginTop: 8 }}>{locked ? 'Saved set by set. Weights can still be changed; Reopen to change the sets.' : loggingNote(s)}</div>
        </div>
      </Card>
      <FeedbackSheet key={`${view.date}:${byTicks(s) ? !!day?.sessionDone : 'plan'}`} open={finishing} onClose={() => setFinishing(false)} plan={s} view={view} data={data} />
    </section>
  );
}

/** A day gone, exercise by exercise: the sets done and the weights used. Every change is saved as it is made. */
export function PastSets({ view, data }: { view: DayView; data: Data }) {
  const plan = useMemo(() => wholeDay(view, data), [view, data]);
  const units = data.profile?.units ?? 'kg';
  return (
    <Card className="flat">
      <div className="ex" style={{ paddingBlock: 6 }}>
        <Fold title={<span className="small">Sets and weights <span className="muted">· {plan.exercises.length} exercises</span></span>}>
          <div className="small muted" style={{ paddingBottom: 12 }}>Something missing or wrong? Tap the sets you did and type the weight you used. It is saved straight away.</div>
          <div style={{ margin: '0 -16px' }}>
            {plan.exercises.map((ex) => <ExerciseRow key={`${view.date}:${ex.key}:${units}`} ex={ex} date={view.date} data={data} past />)}
          </div>
        </Fold>
      </div>
    </Card>
  );
}

/** The weight stored for an exercise on a date, the newest edit first. `assumed` ones were filled in at Finish. */
const weightOn = (name: string, date: ISODate, data: Data) => live(data.weights).filter((w) => w.date === date && w.exercise === name).sort((a, b) => b.updatedAt - a.updatedAt)[0];
const isDone = (ex: PlannedExercise, date: ISODate, data: Data) => {
  const w = weightOn(ex.name, date, data);
  return (!!w && !w.assumed) || (data.days.get(date)?.session?.[ex.key] ?? 0) >= ex.sets;
};

/** `locked`: a finished day written down set by set. `past`: a day gone, put right afterwards; only what was done is shown. */
function ExerciseRow({ ex, date, data, locked, past }: { ex: PlannedExercise; date: ISODate; data: Data; locked?: boolean; past?: boolean }) {
  const day = data.days.get(date);
  const weight = weightOn(ex.name, date, data);
  const logged = weight && !weight.assumed ? weight : undefined;
  // Ticked as a whole, without its sets: all of them were done. So are the exercises left blank on a day finished the usual way.
  const setsDone = day?.session?.[ex.key] ?? (logged || (past && day?.sessionDone && !day.exact) ? ex.sets : 0);
  const hasLoad = takesLoad(ex.equipment) && ex.role !== 'test';
  // The field shows the chosen unit; logs are stored in kg.
  const u = unitsOf(data.profile);
  const step = u.step(ex.equipment);
  const suggested = ex.load?.kg != null ? u.show(ex.load.kg) : undefined;
  /** What was used or typed on this day, in kg. Without either the field holds the suggestion, or nothing on a day gone. */
  const kept = logged?.kg ?? day?.typed?.[ex.name] ?? weight?.kg;
  const stored = kept != null ? u.show(kept) : past ? undefined : suggested;
  /** What is being typed, until it is saved: null when nothing is, undefined while the field is empty. */
  const [typing, setTyping] = useState<number | null | undefined>(null);
  const shown = typing === null ? stored : typing;
  useEffect(() => {
    if (typing != null && typing === stored) setTyping(null);
  }, [typing, stored]);
  /** The weight from before this edit, to go back to when the field is left empty; and whether part of the edit was saved. */
  const before = useRef<{ kg?: number; saved: boolean }>({ saved: false });
  const save = useSaveSoon((v: number) => {
    before.current.saved = true;
    void keepWeight(date, ex, u.fromDisplay(v));
  });
  const type = (v: number | undefined) => {
    setTyping(v);
    if (v == null) save.drop();
    else save.soon(v);
  };
  const leave = () => {
    save.flush();
    if (typing !== undefined) return;
    setTyping(null);
    if (before.current.saved) void keepWeight(date, ex, before.current.kg);
  };
  useOnLeave(leave);
  const stepBy = (by: number) => {
    // On a day gone with no weight yet, the first tap fills in what the plan suggested.
    type(shown == null && past && suggested != null ? suggested : Math.max(0, Math.round(((shown ?? suggested ?? 0) + by) * 100) / 100));
    save.flush();
  };
  const done = !!logged || setsDone >= ex.sets;
  const tone = ex.role === 'test' ? 'ember' : ex.role === 'finisher' ? 'gold' : undefined;

  const setSets = (n: number) => void tickExercise(date, ex, n, hasLoad && shown != null ? u.fromDisplay(shown) : undefined);
  const tickSetAt = (i: number) => {
    const next = setsDone > i ? i : i + 1;
    setSets(next);
    if (next > setsDone && !past) {
      // First half of a pair: straight to its partner. Second half: rest, then back. Sets left over are done alone.
      const p = ex.pair;
      const lead = p?.tag.endsWith('1');
      if (p && lead && next <= p.sets) startRest(ex.rest_s, p.with, { title: 'Switch to', over: 'Now' });
      else if (p && !lead && next < p.sets) startRest(ex.rest_s, `Then ${p.with}`);
      else if (next < ex.sets) startRest(p?.alone_s ?? ex.rest_s, `${ex.name} · set ${next} of ${ex.sets}`);
    }
  };
  const mark = (m: Mark) => void markExercise(date, ex.name, logged?.mark === m ? null : m);

  return (
    <div className={cx('ex', done && 'done', tone && `t-${tone}`)}>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <Tick on={done} label={`${ex.name} done`} tone={tone ?? 'moss'} onChange={(on) => setSets(on ? ex.sets : 0)} disabled={locked} />
        <div className="grow">
          <div className="name">{ex.name}</div>
          {ex.originalName !== ex.name && <div className="orig">Garmin: {ex.originalName}</div>}
        </div>
        <div>
          <div className="dose">{doseText(ex)}</div>
          {!past && <div className="rest">{ex.rest_s ? `Rest ${restText(ex.rest_s)}` : ex.restNote ?? ''}</div>}
        </div>
      </div>
      {!past && ex.pair && <div className="small"><span className="muted">{ex.pair.tag} · alternate with</span> {ex.pair.with}</div>}
      {!past && (
        <div className="chips">
          {ex.role !== 'test' && ex.role !== 'finisher' && <Chip tone="ember">RIR {ex.rir}</Chip>}
          {ex.loadNote && <Chip plain>{ex.loadNote}</Chip>}
          {ex.role === 'finisher' && <Chip tone="gold">Finisher</Chip>}
          {ex.conditional && <Chip tone="gold">{ex.conditional}</Chip>}
          {ex.changes.map((c) => <Chip key={c} tone="frost">{c}</Chip>)}
        </div>
      )}
      {!past && ex.note && <div className="small muted">{ex.note}</div>}
      {(hasLoad || (!past && ex.load?.kg != null)) && (
        <div className="loadrow">
          {hasLoad && (
            <div className="kg">
              <button aria-label="Lighter" onClick={() => stepBy(-step)}>
                <Minus size={18} />
              </button>
              <NumInput value={shown} onChange={type} onFocus={() => { before.current = { kg: kept, saved: false }; }} onBlur={leave} label={`${ex.name} weight`} placeholder={u.label} />
              <button aria-label="Heavier" onClick={() => stepBy(step)}>
                <Plus size={18} />
              </button>
            </div>
          )}
          <span className="tiny muted">{ex.load?.added ? `${u.label} added` : u.label}</span>
          {!hasLoad && ex.load?.kg != null && <span className="num">{u.w(ex.load.kg)}</span>}
          {!past && ex.load?.badgeText && (
            <Chip tone={ex.load.badge === 'up' ? 'moss' : ex.load.badge === 'down' ? 'ember' : 'gold'} title={ex.load.badgeReason}>
              {ex.load.badgeText}
            </Chip>
          )}
          {!past && ex.load?.badge === 'hold' && !ex.load.badgeText && <Chip tone="gold">Hold</Chip>}
          {!past && ex.load?.badgeReason && <span className="tiny muted">{ex.load.badgeReason}</span>}
        </div>
      )}
      {!past && ex.load && ex.load.why.length > 0 && <Why lines={ex.load.why} label="Why this load?" />}
      {!past && <RecoveryTrainSlot data={data} date={date} ex={ex} />}
      {ex.sets > 1 && !locked && (
        <div className="sets" role="group" aria-label="Sets">
          {Array.from({ length: ex.sets }, (_, i) => (
            <button key={i} className={cx('setdot', i < setsDone && 'on')} aria-pressed={i < setsDone} aria-label={`Set ${i + 1}`} onClick={() => tickSetAt(i)}>
              {i + 1}
            </button>
          ))}
        </div>
      )}
      {hasLoad && logged && (
        <div className="marks">
          <button className="btn small clean" aria-pressed={logged.mark === 'clean'} onClick={() => mark('clean')}>
            Clean
          </button>
          <button className="btn small hard" aria-pressed={logged.mark === 'hard'} onClick={() => mark('hard')}>
            Hard
          </button>
        </div>
      )}
    </div>
  );
}

const FEELS: { value: Feel; label: string }[] = [
  { value: 'easy', label: 'Easy' },
  { value: 'right', label: 'Right' },
  { value: 'hard', label: 'Hard' },
];

function FeedbackSheet({ open, onClose, plan, view, data }: { open: boolean; onClose: () => void; plan: SessionPlan; view: DayView; data: Data }) {
  const day = data.days.get(view.date);
  // After a Reopen the answers given before are still there.
  const [rpe, setRpe] = useState<number | undefined>(day?.feedback?.rpe);
  const [lifts, setLifts] = useState<Partial<Record<LiftKey, Feel>>>(day?.feedback?.lifts ?? {});
  // Two sessions or a short one: only some exercises ticked, so ask about the others instead of guessing.
  const [rest, setRest] = useState<'did' | 'skipped' | undefined>();
  /** Which of two sessions count, when it is said by hand. */
  const [count, setCount] = useState<'both' | SessionCode | undefined>();
  const log = loggedOn(view.date, data);
  const blank = byTicks(plan) ? blankRows(plan, day, log) : [];
  // Nothing ticked all day, or nothing of the second session: all of it counts, as on any other day.
  const none = blank.length > 0 && blank.length === plan.exercises.filter((e) => e.role !== 'test' && !(day?.sessionDone && isEarlier(e))).length;
  const ask = blank.length > 0 && !none;
  const both = [plan.code, plan.code2].filter((c): c is SessionCode => !!c);
  // With the first one finished before, this button finishes the other one.
  const trained = day?.sessionDone ? both : countedSessions(plan, day, doneRows(plan, day, log, !ask || rest === 'did'));
  const did = count === 'both' ? both : count ? [count] : trained;
  const still = both.find((c) => !did.includes(c));
  // Asked when one of the two may stay open: exercises were skipped, or nothing of it was on the list.
  const askCount = both.length > 1 && !day?.sessionDone && (ask ? rest === 'skipped' : trained.length < both.length);
  return (
    <Sheet open={open} title="How was it?" onClose={onClose}>
      <div className="stack">
        {ask && (
          <div>
            <div className="label" style={{ marginBottom: 6 }}>Not ticked</div>
            <div className="small muted" style={{ marginBottom: 6 }}>{blank.map((e) => e.name).join(' · ')}</div>
            <Seg label="Exercises not ticked" tone="moss" value={rest} onChange={setRest} options={[{ value: 'did', label: 'Did them' }, { value: 'skipped', label: 'Skipped them' }]} />
          </div>
        )}
        {askCount && (
          <div>
            <div className="label" style={{ marginBottom: 6 }}>Counts as done</div>
            <Seg label="Sessions that count as done" tone="moss" value={still ? did[0] : 'both'} onChange={setCount} options={[{ value: 'both', label: 'Both' }, ...both.map((c) => ({ value: c, label: c, aria: `Only ${c}` }))]} />
            {still && <div className="tiny muted" style={{ marginTop: 6 }}>{still} stays open: finish it later today or on another day.</div>}
          </div>
        )}
        {none && <div className="small muted">Nothing ticked: all of it counts as done, at the weights shown.</div>}
        <div>
          <div className="label" style={{ marginBottom: 6 }}>Session effort · RPE</div>
          <Seg label="Session RPE, 1 to 10" tone={rpe != null && rpe >= 9 ? 'ember' : 'frost'} wrap value={rpe} onChange={setRpe} options={Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: i + 1 }))} />
        </div>
        {plan.feedbackLifts.map((l) => (
          <div key={l}>
            <div className="label" style={{ marginBottom: 6 }}>{LIFTS[l].short} at RIR {view.pos.weekType.rir}</div>
            <Seg label={`${LIFTS[l].short} felt`} tone="moss" value={lifts[l]} onChange={(v) => setLifts({ ...lifts, [l]: v })} options={FEELS} />
          </div>
        ))}
        <button
          className="btn primary block"
          disabled={ask && !rest}
          onClick={async () => {
            await finishSession(view.date, plan, view, rpe, lifts, !ask || rest === 'did', did);
            if (byTicks(plan)) stopRest();
            onClose();
          }}
        >
          Save
        </button>
        <div className="tiny muted center">Easy twice raises that lift 2.5%. Hard twice lowers it.</div>
      </div>
    </Sheet>
  );
}

function CardioMobility({ view, data }: { view: DayView; data: Data }) {
  const s = view.session;
  const day = data.days.get(view.date);
  const routine = s.mobility.routine === 'backReset' ? BACK_RESET : MOBILITY_DAILY;
  const warning = (routine as { warning?: string }).warning;
  const cardioToday = live(data.cardio).filter((c) => c.date === view.date).reduce((n, c) => n + c.minutes, 0);
  return (
    <section className="section">
      <SectionTitle>Cardio and mobility</SectionTitle>
      {[...s.cardio, ...(view.cardio.rx ? [view.cardio.rx] : [])].map((rx) => (
        <Card key={rx.id} tone="frost" toned>
          <div className="row between">
            <div>
              <div style={{ fontWeight: 700 }}>{rx.label}</div>
              <div className="tiny muted">{rx.optional ? 'Optional · ' : ''}{rx.why ?? 'Talk-test pace: you can still talk in full sentences.'}</div>
            </div>
            <Chip tone={cardioToday >= rx.minutes ? 'moss' : 'frost'}>{cardioToday}/{rx.minutes} min</Chip>
          </div>
          {cardioToday < rx.minutes && (
            <button className="btn small frost" style={{ marginTop: 8 }} onClick={() => void logCardio(view.date, rx.kind === 'walk' ? 'walk' : 'incline walk', rx.minutes - cardioToday, 'easy')}>
              Log {rx.minutes - cardioToday} min done
            </button>
          )}
        </Card>
      ))}
      <Card tone="moss" toned>
        <div className="row between">
          <div>
            <div style={{ fontWeight: 700 }}>{routine.title} · {routine.minutes} min</div>
            {warning && <div className="tiny" style={{ color: 'var(--gold)' }}>{warning}</div>}
          </div>
          <button className="btn small" onClick={() => void addMobility(view.date, routine.minutes)}>
            <Check size={14} /> {day?.mobilityMin ?? 0} min
          </button>
        </div>
        <ul className="small" style={{ margin: '10px 0 0', paddingLeft: 18 }}>
          {routine.drills.map((d) => (
            <li key={d.name}>{d.name} <span className="muted">{d.dose}</span></li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

/** A heavy session missed earlier this week, offered in place of today's for as long as it can be, or next to it on a good day. */
function MissedSession({ view, data }: { view: DayView; data: Data }) {
  const o = view.offer;
  const pair = useCatchUp(view, data);
  if (!o) return null;
  const both = pair?.second === o.missed ? pair : null;
  return (
    <Card tone="frost" toned>
      <div style={{ fontWeight: 700 }}>{o.missed} today?</div>
      <div className="small muted" style={{ marginTop: 2 }}>Missed on {weekdayName(o.missedOn)}. Do it today instead of {view.code}; {o.lines.length ? 'the rest of the week slides.' : 'the rest of the week stays as planned.'}</div>
      {o.lines.length > 0 && <ul className="small steps-list">{o.lines.map((l) => <li key={l}>{l}</li>)}</ul>}
      <button className="btn primary block" style={{ marginTop: 10 }} onClick={() => void applyAction({ kind: 'acceptSwap', offer: o }, view.date)}>
        Do {o.missed} today
      </button>
      {both?.code && (
        <button className="btn block" style={{ marginTop: 8 }} onClick={() => void chooseSecond(view.date, both, view)}>
          Do both: {pairName(both.code, o.missed)}
        </button>
      )}
    </Card>
  );
}

function RestOfWeek({ view, data, onPick, onSecond }: { view: DayView; data: Data; onPick?: () => void; onSecond: (on: ISODate) => void }) {
  const days = useMemo(() => {
    const start = startOfWeek(view.date);
    const doneCodes = doneThisWeek(view.date, data, true);
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(start, i);
      const pos = getPosition(d, data.plan);
      const rec = data.days.get(d);
      const done = !!rec?.sessionDone;
      const held = hasSessions(pos, rec);
      const planned = held ? scheduledCode(d, data) : null;
      // A day already trained shows what was done there; a past day not trained says where its session went.
      const code = done ? (rec?.sessionCode ?? planned) : planned;
      const extra = held ? sessionsOn(d, data).extra : null;
      const plan = code ? serveSession({ date: d, code, extra, fit: rec?.fit, asOf: view.date, pos, mods: modsForType('Full'), data }) : null;
      const did = codesDone(d, data);
      const left = [code, extra].filter((c): c is SessionCode => !!c && !did.includes(c));
      const lost = d < view.date ? left.filter((c) => !doneCodes.has(c)) : [];
      return {
        d, code, extra, plan,
        done: done && !left.length,
        movedTo: d < view.date && left.length && !lost.length ? doneCodes.get(left[0]) : undefined,
        missed: !lost.length ? '' : did.length ? `${lost[0]} missed` : 'missed',
        half: d === view.date && did.length && left.length ? `${did[0]} done` : '',
        canAdd: d > view.date && i <= 5 && !!code && !rec?.travelMode,
      };
    });
  }, [data, view.date]);
  // A missed session still on offer for today is not skipped yet.
  const skipped = useMemo(() => skippedThisWeek(view.date, data, PLAN_START).filter((c) => c !== view.offer?.missed), [data, view.date, view.offer]);
  return (
    <section className="section">
      <SectionTitle right={onPick && <button className="link-btn" onClick={onPick}>Rearrange</button>}>This week</SectionTitle>
      <Card>
        {days.map(({ d, code, extra, plan, done, movedTo, missed, half, canAdd }) => (
          <Fold
            key={d}
            title={
              <div className={cx('row', !!extra && 'wrap')}>
                <span className="tiny muted" style={{ width: 30 }}>{weekdayShort(d)}</span>
                {code ? <Chip tone={SESSION_TONE[code]} solid={d === view.date}>{code}</Chip> : <Chip plain>Rest · walk</Chip>}
                {extra && <Chip tone={SESSION_TONE[extra]} solid={d === view.date}>{extra}</Chip>}
                {plan && !extra && <span className="tiny muted">{plan.kind}</span>}
                {done && <Check size={14} color="var(--moss)" aria-label="done" />}
                {movedTo && <span className="tiny muted">done {weekdayShort(movedTo)}</span>}
                {missed && <span className="tiny" style={{ color: 'var(--ember)' }}>{missed}</span>}
                {half && <span className="tiny muted">{half}</span>}
              </div>
            }
          >
            {plan ? (
              <ul className="small" style={{ margin: '0 0 10px', paddingLeft: 18 }}>
                {plan.exercises.map((e) => (
                  <li key={e.key}>{e.name} <span className="muted">{doseText(e)}</span></li>
                ))}
              </ul>
            ) : (
              <div className="small muted" style={{ paddingBottom: 10 }}>Walk only.</div>
            )}
            {canAdd && (
              <button className="link-btn row" style={{ gap: 4, marginBottom: 8 }} onClick={() => onSecond(d)}>
                <Plus size={14} /> {extra ? 'Change the second session' : 'Add a second session'}
              </button>
            )}
          </Fold>
        ))}
        {skipped.length > 0 && <div className="small muted" style={{ padding: '10px 0 4px' }}>Skipped this week: {skipped.join(', ')}</div>}
      </Card>
    </section>
  );
}

/** Today's session by hand: what is still owed this week, each with the week that would follow and its effect on the goal. */
function SessionPicker({ view, data, open, onClose }: { view: DayView; data: Data; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} title="Pick today's session" onClose={onClose}>
      {open && <PickerBody view={view} data={data} onClose={onClose} />}
    </Sheet>
  );
}

function PickerBody({ view, data, onClose }: { view: DayView; data: Data; onClose: () => void }) {
  const { choices, done } = useMemo(() => todayChoices(view.date, data, PLAN_START), [view.date, data]);
  // With the recovery module on, each choice is checked against the weekly set floors behind the goal.
  const goal = useMemo(() => (data.recovery ? new Map(choices.map((c) => [c.code, weekGoalCheck(view.date, withChoice(data, view.date, c))])) : null), [choices, data, view.date]);
  const weekStart = startOfWeek(view.date);
  const changed = data.plan.some((e) => e.kind === 'swap' && !e.deleted && e.weekStart === weekStart);
  const pick = async (c: WeekChoice) => {
    if (c.code !== view.code) await chooseSession(view.date, c);
    onClose();
  };
  return (
    <div className="stack">
      <div className="small muted">Still to do this week. Pick one and the rest of the week falls in behind it: never two leg days in a row, Sunday stays a rest day.</div>
      {choices.map((c) => {
        const g = goal?.get(c.code);
        const heavy = c.skipped.filter((x) => HEAVY_SESSIONS.includes(x));
        const tag = c.code === view.code ? 'Planned' : c.code && c.code === view.offer?.missed ? 'Suggested' : '';
        return (
          <button key={c.code ?? 'rest'} className={cx('choice', c.code === view.code && 'now')} aria-label={c.code ? `Do ${c.code} today` : 'Rest today'} onClick={() => void pick(c)}>
            <div className="row between">
              <div className="row" style={{ gap: 8 }}>
                {c.code ? <Chip tone={SESSION_TONE[c.code]} solid={c.code === view.code}>{c.code}</Chip> : <Chip plain>Rest today</Chip>}
                <span className="small muted">{c.code ? dayTemplate(c.code, view.pos.tpl).day.kind : 'The week slides'}</span>
              </div>
              {tag && <span className="tiny">{tag}</span>}
            </div>
            {c.rest.length > 0 && <div className="small" style={{ marginTop: 6 }}>Then {c.rest.map((r) => `${weekdayShort(r.date)} ${r.code ?? 'rest'}`).join(' · ')}</div>}
            {c.skipped.length > 0 && <div className="small muted" style={{ marginTop: 2 }}>Skips {c.skipped.join(', ')}</div>}
            {c.warning && <div className="small" style={{ marginTop: 2, color: 'var(--ember)' }}>{c.warning}</div>}
            {g && g.status !== 'not-judged' ? (
              <div className="small" style={{ marginTop: 2, color: `var(--${STATUS_TONE[g.status]})` }}>{g.status === 'maintained' ? 'On track.' : g.status === 'slowed' ? 'Goal slowed.' : 'Goal at risk.'} {g.reason}</div>
            ) : heavy.length > 0 ? (
              <div className="small" style={{ marginTop: 2, color: 'var(--gold)' }}>Skips a heavy session: {heavy.join(', ')} waits until next week.</div>
            ) : null}
          </button>
        );
      })}
      {done.size > 0 && <div className="small muted">Done this week: {[...done].map(([c, d]) => `${c} (${weekdayShort(d)})`).join(', ')}</div>}
      {changed && (
        <button className="link-btn row" style={{ gap: 4 }} onClick={() => void undoWeekChange(weekStart).then(onClose)}>
          <Undo2 size={14} /> Undo the last change to this week
        </button>
      )}
    </div>
  );
}

function NextBlock({ view }: { view: DayView }) {
  const next = BLOCKS[view.pos.blockIndex + 1];
  if (!next) return null;
  const codes = ['BLADES', 'LEVIATHAN', 'GUARDIAN', 'SPARTAN', 'DRAUPNIR', 'VALHALLA'] as const;
  const inDays = diffDays(addDays(view.pos.blockEnd, 1), view.date);
  return (
    <section className="section">
      <SectionTitle>Next block</SectionTitle>
      <Card tone={TPL_TONE[next.tpl]} toned>
        <Fold
          title={
            <div>
              <div style={{ fontWeight: 700 }}>{next.code} {next.name}</div>
              <div className="chips" style={{ marginTop: 4 }}>
                <Chip tone={TPL_TONE[next.tpl]}>{TPL_LABEL[next.tpl]}</Chip>
                <Chip tone={PHASE_TONE[next.phase]}>{PHASE_LABEL[next.phase]}</Chip>
                <Chip plain>in {inDays} days</Chip>
              </div>
            </div>
          }
        >
          <div className="stack tight" style={{ paddingBottom: 6 }}>
            {codes.map((c) => {
              const { day } = dayTemplate(c, next.tpl);
              return (
                <div key={c} className="row small">
                  <Chip tone={SESSION_TONE[c]}>{c}</Chip>
                  <span className="muted">{day.kind}</span>
                </div>
              );
            })}
            <div className="tiny muted">{next.kcal.toLocaleString('en-US')} kcal · P {next.p} · F {next.f} · C {next.c}</div>
          </div>
        </Fold>
      </Card>
    </section>
  );
}

function PauseSheet({ open, onClose, data, date }: { open: boolean; onClose: () => void; data: Data; date: ISODate }) {
  const [days, setDays] = useState<number | undefined>(7);
  const pauses = data.plan.filter((e): e is Extract<typeof e, { kind: 'pause' }> => e.kind === 'pause' && !e.deleted).sort((a, b) => (a.date < b.date ? 1 : -1));
  const active = pauses.find((p) => date >= p.date && diffDays(date, p.date) < p.days);
  const total = pausesOf(data.plan).reduce((s, p) => s + p.days, 0);
  return (
    <Sheet open={open} title="Pause plan" onClose={onClose}>
      <div className="stack">
        <div className="small muted">Every future block and season moves by the days you pause. Whole weeks keep blocks starting on Monday.</div>
        {active ? (
          <Card tone="gold" tint>
            <div style={{ fontWeight: 700 }}>Paused since {formatShort(active.date)} for {active.days} days</div>
            <button className="btn block" style={{ marginTop: 10 }} onClick={() => void resumePlan(active.id, active.date, date).then(onClose)}>
              Resume today
            </button>
          </Card>
        ) : (
          <>
            <Seg label="Days to pause" tone="gold" value={days} onChange={setDays} options={[3, 7, 14, 21].map((v) => ({ value: v, label: `${v} d` }))} />
            <NumInput value={days} onChange={setDays} unit="days" label="Days to pause" />
            <button className="btn primary block" disabled={!days || days < 1 || days > 90} onClick={() => void pausePlan(date, days as number).then(onClose)}>
              <Plane size={16} /> Pause {days ?? ''} days from today
            </button>
          </>
        )}
        <div className="tiny muted">Total paused so far: {total} days.</div>
      </div>
    </Sheet>
  );
}

