import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  Headphones,
  ChartNoAxesColumn,
  ArrowUpRight,
  Download,
} from 'lucide-react';
import { SUBJECT } from '@/data/curriculum';
import { outline } from '@/data/study-outline';
import { outline as partner } from '@/data/other-outline';
import {
  buildPlan,
  DEFAULT_PLANNER,
  downloadCalendar,
  readProgress,
  readPlanner,
  savePlanner,
  taskState,
  localDate,
  type PlannerSettings,
  type Progress,
} from '@/lib/study-library';
import { getEvents, STUDY_TYPES, useEvents } from '@/lib/db/events';
import { partnerState, syncNow } from '@/lib/progress-sync';
import { Studio } from './Studio';

const sites = {
  AFM: 'https://timboi14masterclass.vercel.app',
  APM: 'https://apm-masterclass.vercel.app',
};
const papers = ['AFM', 'APM'] as const;
const other = SUBJECT === 'APM' ? 'AFM' : 'APM';
const tabs = [
  ['plan', 'Planner', CalendarDays],
  ['progress', 'Progress', ChartNoAxesColumn],
  ['listen', 'Listen & ask', Headphones],
] as const;
const fmt = (date: string) =>
  new Date(date + 'T12:00:00').toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
const hours = (minutes: number) => Math.round(minutes / 6) / 10;
type Partner = {
  progress: Progress;
  settings: Partial<PlannerSettings>;
  events: ReturnType<typeof getEvents>;
};
export function Academy() {
  const [params, set] = useSearchParams(),
    tab = params.get('tab') || 'plan';
  const [remote, setRemote] = useState<Partner | null>(null),
    [notice, msg] = useState('Checking linked progress…'),
    [week, setWeek] = useState(0);
  const [version, refresh] = useState(0);
  const events = useEvents();
  useEffect(() => {
    let active = true;
    const load = () =>
      partnerState()
        .then((v) => {
          if (active) {
            setRemote(v);
            msg(
              v
                ? ''
                : 'Reconnect both subjects once in Settings to see your other paper’s progress. Until then its plan uses defaults.',
            );
          }
        })
        .catch(() => {
          if (active)
            msg(
              'Could not refresh the other paper. Showing its last available plan or defaults.',
            );
        });
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 60000);
    const update = () => refresh((x) => x + 1);
    window.addEventListener('progress-received', update);
    window.addEventListener('focus', load);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', load);
      window.removeEventListener('progress-received', update);
    };
  }, []);
  const now = new Date(),
    start = new Date(now);
  start.setDate(now.getDate() + week * 7);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return localDate(d);
  });
  const rows = papers.map((s) => {
    const home = s === SUBJECT,
      known = home || !!remote;
    const tasks = (home ? outline : partner).filter(
      (t) => t.status === 'current',
    );
    const progress = home ? readProgress() : remote?.progress || {};
    const settings = home
      ? readPlanner()
      : {
          ...DEFAULT_PLANNER,
          examDate: s === 'AFM' ? '2027-03-05' : '2027-03-03',
          ...remote?.settings,
        };
    const plan = buildPlan(tasks, progress, settings, now, s);
    const list = (home ? events : remote?.events || []).filter((e) =>
      STUDY_TYPES.has(e.type),
    );
    const questions = tasks.filter((t) => t.kind === 'practice'),
      attempted = questions.filter((t) => progress[t.id]?.attempts?.length);
    const marks = attempted.flatMap((t) => progress[t.id].attempts);
    const total = marks.reduce((a, m) => a + m.available, 0);
    return {
      s,
      known,
      settings,
      plan,
      list,
      questions,
      attempted,
      marks,
      progress,
      base: home ? '' : sites[s],
      score: total
        ? Math.round((100 * marks.reduce((a, m) => a + m.score, 0)) / total) +
          '%'
        : '—',
      read: tasks.filter((t) => progress[t.id]?.read).length,
      reading: tasks.length - questions.length,
      due: questions.filter((t) => taskState(t, progress) === 'due'),
      secure: questions.filter((t) => taskState(t, progress) === 'secure')
        .length,
    };
  });
  const slots = rows
    .flatMap((r) =>
      r.plan.slots.map((v) => ({ ...v, subject: r.s, base: r.base })),
    )
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const all = rows.flatMap((r) => r.list);
  async function edit(s: string, form: HTMLFormElement) {
    const f = new FormData(form),
      values = {
        weekdayMinutes: Number(f.get('weekdayMinutes')),
        saturdayMinutes: Number(f.get('saturdayMinutes')),
        sundayMinutes: Number(f.get('sundayMinutes')),
        eveningStart: String(f.get('eveningStart')),
        examDate: String(f.get('examDate')),
      };
    try {
      if (s === SUBJECT) {
        savePlanner(values);
        refresh(version + 1);
        void syncNow();
      } else setRemote(await partnerState(values));
      msg(s + ' timetable saved.');
    } catch {
      msg('Could not save. Refresh to check for edits on another device.');
    }
  }
  return (
    <div className={tab === 'listen' ? 'ac studio-page' : 'ac'} data-va-skip>
      <header>
        <div>
          <small>ACCA / March 2027</small>
          <h1>
            {tab === 'listen' ? 'Listening room' : 'Both papers'}
            <span>.</span>
          </h1>
        </div>
        <a href={sites[other] + '/academy?tab=' + tab}>
          Switch to {other} <ArrowUpRight size={16} />
        </a>
      </header>
      <nav>
        {tabs.map(([id, label, Icon]) => (
          <button
            key={id}
            aria-pressed={tab === id}
            onClick={() => set({ tab: id })}
          >
            <Icon size={18} />
            {label}
          </button>
        ))}
      </nav>
      {tab === 'listen' ? (
        <Studio />
      ) : (
        <>
          {notice && (
            <p role="status">
              {notice}{' '}
              {!remote && <Link to="/settings#sync">Sync settings ↗</Link>}
            </p>
          )}
          <div className="ac-pair">
            {rows.map((r) => (
              <article key={r.s} className={'ac-card ' + r.s}>
                <small>
                  {r.s} /{' '}
                  {r.s === 'AFM'
                    ? 'Financial management'
                    : 'Performance management'}
                </small>
                <h2>
                  {r.known ? r.attempted.length : '—'}{' '}
                  <span>/ {r.questions.length} questions attempted</span>
                </h2>
                <progress max={r.questions.length} value={r.attempted.length} />
                <p>
                  {r.known
                    ? r.read +
                      ' readings complete · ' +
                      r.due.length +
                      ' retests due'
                    : 'Progress not connected'}
                </p>
                <a href={r.base + '/study-room'}>Open {r.s} study room ↗</a>
              </article>
            ))}
          </div>
          {tab === 'progress' ? (
            <>
              <h2>Study activity</h2>
              <p>
                {new Set(all.map((e) => e.day)).size} active days ·{' '}
                {hours(all.reduce((n, e) => n + (e.minutes || 0), 0))} logged
                hours across connected papers
              </p>
              <div className="ac-pair">
                {rows.map((r) => (
                  <article className="ac-box" key={r.s}>
                    <h2>{r.s}</h2>
                    {r.known ? (
                      <>
                        <p>
                          {r.marks.length} kit attempts · {r.score} of available
                          marks earned · {r.secure} secure
                        </p>
                        <p>
                          {r.read} of {r.reading} reading blocks complete
                        </p>
                        <progress max={r.reading} value={r.read} />
                        <h3>Last 14 days</h3>
                        <div className="ac-bars">
                          {Array.from({ length: 14 }, (_, i) => {
                            const d = new Date();
                            d.setDate(d.getDate() - 13 + i);
                            const count = r.list.filter(
                              (e) => e.day === localDate(d),
                            ).length;
                            return (
                              <i
                                key={i}
                                title={
                                  fmt(localDate(d)) +
                                  ' · ' +
                                  count +
                                  ' activities'
                                }
                                style={{
                                  height: Math.min(100, 6 + count * 12) + '%',
                                  opacity: count ? 1 : 0.15,
                                }}
                              />
                            );
                          })}
                        </div>
                        <h3>Due for review</h3>
                        {r.due.length ? (
                          r.due.map((t) => (
                            <a
                              className="ac-row"
                              key={t.id}
                              href={
                                r.base + '/study-room?tab=Practice&task=' + t.id
                              }
                            >
                              {t.title} ↗
                            </a>
                          ))
                        ) : (
                          <p>No kit retests due.</p>
                        )}
                      </>
                    ) : (
                      <Link to="/settings#sync">Connect progress</Link>
                    )}
                  </article>
                ))}
              </div>
              <p>
                Kit scores use saved marks across all attempts. Secure means at
                least 70% on two separate days and no overdue review. The bars
                count logged study activities.
              </p>
            </>
          ) : (
            <>
              <div className="ac-line">
                <h2>
                  {fmt(days[0])} – {fmt(days[6])}
                </h2>
                <button onClick={() => downloadCalendar(slots, 'AFM-APM')}>
                  <Download size={16} /> Both calendars
                </button>
              </div>
              <div className="ac-line">
                <button disabled={!week} onClick={() => setWeek(week - 1)}>
                  ← Earlier
                </button>
                <button onClick={() => setWeek(0)}>Today</button>
                <button
                  disabled={!slots.some((v) => v.date > days[6])}
                  onClick={() => setWeek(week + 1)}
                >
                  Later →
                </button>
              </div>
              <div className="ac-box">
                {days.map((day) => (
                  <div className="ac-day" key={day}>
                    <b>{fmt(day)}</b>
                    <div>
                      {slots
                        .filter((v) => v.date === day)
                        .map((slot) => (
                          <div className="ac-slot" key={slot.subject}>
                            <small>
                              {slot.subject} · {slot.start} · {slot.minutes} min
                            </small>
                            {slot.tasks.length
                              ? slot.tasks.map((a, i) => (
                                  <a
                                    key={i}
                                    href={
                                      slot.base +
                                      '/study-room?tab=' +
                                      (a.task.kind === 'practice'
                                        ? 'Practice'
                                        : 'Learn') +
                                      '&task=' +
                                      a.task.id
                                    }
                                  >
                                    {a.continuation ? 'Continue · ' : ''}
                                    {a.task.title} · {a.minutes} min ↗
                                  </a>
                                ))
                              : 'Review buffer'}
                          </div>
                        ))}
                      {!slots.some((v) => v.date === day) && <span>Free</span>}
                    </div>
                  </div>
                ))}
              </div>
              <h2>Time before the exams</h2>
              <p>
                Work 07:00–18:00 · Friday off · Times in Gaborone. Each estimate
                includes queued work and currently due reviews.
              </p>
              <div className="ac-pair">
                {rows.map((r) => (
                  <details className="ac-box" key={r.s}>
                    <summary>
                      {r.s} · {hours(r.plan.required)} h queued /{' '}
                      {hours(r.plan.capacity)} h available · Edit
                    </summary>
                    <form
                      key={JSON.stringify(r.settings)}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void edit(r.s, e.currentTarget);
                      }}
                    >
                      {Object.entries(r.settings).map(([k, v]) => (
                        <label key={k}>
                          {
                            (
                              {
                                examDate: 'Exam date',
                                eveningStart: 'Weeknight start',
                                weekdayMinutes: 'Weeknight minutes',
                                saturdayMinutes: 'Saturday minutes',
                                sundayMinutes: 'Sunday minutes',
                              } as Record<string, string>
                            )[k]
                          }
                          <input
                            required
                            name={k}
                            type={
                              k === 'examDate'
                                ? 'date'
                                : k === 'eveningStart'
                                  ? 'time'
                                  : 'number'
                            }
                            min={
                              k === 'eveningStart'
                                ? '19:00'
                                : k === 'examDate'
                                  ? undefined
                                  : 0
                            }
                            max={
                              k === 'eveningStart'
                                ? '21:00'
                                : k === 'examDate'
                                  ? undefined
                                  : k === 'weekdayMinutes'
                                    ? 120
                                    : 240
                            }
                            defaultValue={v}
                          />
                        </label>
                      ))}
                      <button disabled={!r.known}>Save {r.s} timetable</button>
                    </form>
                  </details>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
