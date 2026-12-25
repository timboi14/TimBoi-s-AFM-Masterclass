import { lazy, Suspense, useMemo, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Mic,
  Bookmark,
  Send,
  Headphones,
} from 'lucide-react';
import { teachBack } from '@/data/teach-back';
import { MODULES, SUBJECT } from '@/data/curriculum';
import { casePages, loadCatalogue, loadPages } from '@/lib/study-library';
import { recordEvent } from '@/lib/db/events';

import { useHandsFree } from '@/lib/useHandsFree';
import {
  parts,
  excerpts,
  readingTurns,
  locate,
  words,
  examContext,
  type Turn,
} from '@/lib/spoken-text';
const clock = (n: number) =>
  Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
const storage = 'tba_listen_' + SUBJECT;
const saved = () => {
  try {
    return JSON.parse(localStorage.getItem(storage) || '{}');
  } catch {
    return {};
  }
};
const save = (patch: object) => {
  try {
    localStorage.setItem(storage, JSON.stringify({ ...saved(), ...patch }));
  } catch {
    /* Playback can continue without storage. */
  }
};
import { alignWords, wordFractions } from '@/lib/word-timing';
const PdfFollow = lazy(() => import('./PdfFollow'));
const voices: Record<string, string> = {
  Kore: 'Firm',
  Puck: 'Upbeat',
  Sulafat: 'Warm',
  Charon: 'Informative',
  Aoede: 'Breezy',
  Gacrux: 'Mature',
  Achernar: 'Soft',
  Algieba: 'Smooth',
};
const tempos = [0.75, 0.9, 1, 1.15, 1.25, 1.5, 1.75, 2];
const speech = 'https://timboi14masterclass.vercel.app/api/speech';
export function Studio() {
  const [params, setParams] = useSearchParams();
  const chapter = Number(params.get('chapter') ?? saved().chapter ?? 0);
  const mod = MODULES[chapter] || MODULES[0],
    source = params.get('source'),
    page = Number(params.get('page') || 1);
  const practice = params.get('practice');
  const taskId = params.get('task');
  const evidence = useRef('');
  const [challenge, setChallenge] = useState('');
  const [reviews, setReviews] = useState<
    Record<
      string,
      {
        title: string;
        query: string;
        focus: string;
        reviewDue: number;
        updatedAt: number;
        passed: boolean;
      }
    >
  >(() => saved().reviews || {});
  useEffect(() => {
    const refresh = () => setReviews(saved().reviews || {});
    window.addEventListener('progress-received', refresh);
    return () => window.removeEventListener('progress-received', refresh);
  }, []);
  const due = Object.entries(reviews)
    .filter(([, v]) => v.reviewDue > 0)
    .sort((a, b) => a[1].reviewDue - b[1].reviewDue);
  const id = practice
    ? 'practice-' + practice
    : source
      ? source +
        '-' +
        page +
        '-' +
        params.get('end') +
        (taskId ? '-' + taskId : '')
      : mod.id;
  const exercise = !practice && !source ? teachBack[mod.id] : undefined;
  const [limit, showMore] = useState(100);
  const [title, setTitle] = useState(mod.title),
    [turns, setTurns] = useState<Turn[]>([]),
    [pos, setPos] = useState(0),
    [mode, setMode] = useState('Ready');
  const [prefs] = useState(() => saved().voices || {});
  const [host, setHost] = useState<string>(prefs.host || 'Puck');
  const [rate, speed] = useState<number>(prefs.speed || 0.9),
    [time, tick] = useState(0),
    [length, duration] = useState(0),
    [err, error] = useState(''),
    [ask, question] = useState(''),
    [chat, history] = useState<Turn[]>([]);
  const [mark, bookmark] = useState<number | null>(null),
    [listening, mic] = useState(false),
    [thinking, busy] = useState(false),
    [voice, choose] = useState<string>(prefs.tutor || 'Kore');
  const [direct, setDirect] = useState(false);
  const sound = useRef<HTMLAudioElement>(null),
    run = useRef(0),
    recognizer = useRef<any>(null),
    controller = useRef<AbortController | null>(null);
  const cache = useRef(new Map<string, string>()),
    base = useRef<Turn[]>([]),
    resume = useRef(0),
    activeRate = useRef(rate),
    reply = useRef(false),
    audioReq = useRef<AbortController | null>(null);

  const roles = useRef({ host, tutor: voice });
  roles.current = { host, tutor: voice };
  const preview = useRef('');
  const [shown, setShown] = useState('');
  const [line, setLine] = useState('');
  const voiceMenu = useRef<HTMLDetailsElement>(null);
  const peaks = useRef(new Map<string, number[]>());
  const [wave, setWave] = useState<number[]>([]);
  const timing = useRef(new Map<string, number[]>());
  const [active, highlight] = useState(-1);
  const [following, follow] = useState(true);
  const [pdfPath, setPdfPath] = useState('');
  const [showPdf, displayPdf] = useState(true);
  const spoken = useRef<HTMLParagraphElement>(null);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (focus)
      document
        .querySelector('.reader-focus')
        ?.scrollIntoView({ block: 'start' });
  }, [focus]);
  const replyJump = useRef<((at: number) => void) | null>(null);
  const [cut, setCut] = useState(0);
  const visibleText = line || turns[pos]?.text || '';
  const tokens = useMemo(() => words(visibleText), [visibleText]);
  useEffect(() => {
    const a = sound.current;
    if (!a || !tokens.length || !a.src) return;
    const first = Math.max(
      0,
      tokens.findIndex((t) => t.at >= cut),
    );
    const fallback = wordFractions(visibleText.slice(cut));
    let frame = 0,
      last = -1;
    const update = () => {
      const points = timing.current.get(a.src) || fallback;
      const progress = a.duration ? a.currentTime / a.duration : 0;
      let n = 0;
      while (n + 1 < points.length && points[n + 1] <= progress) n++;
      const at = tokens[first + n]?.at ?? cut;
      if (at !== last) {
        last = at;
        highlight(at);
      }
    };
    const cycle = () => {
      update();
      if (!a.paused) frame = requestAnimationFrame(cycle);
    };
    const begin = () => {
      cancelAnimationFrame(frame);
      cycle();
    };
    a.addEventListener('playing', begin);
    a.addEventListener('seeked', update);
    a.addEventListener('timeupdate', update);
    if (a.src) begin();
    return () => {
      cancelAnimationFrame(frame);
      a.removeEventListener('playing', begin);
      a.removeEventListener('seeked', update);
      a.removeEventListener('timeupdate', update);
    };
  }, [tokens, cut, mode, pos]);
  useEffect(() => {
    const el = spoken.current,
      word = el?.querySelector<HTMLElement>('.is-spoken');
    if (!el || !word || !following) return;
    const distance =
      word.getBoundingClientRect().top - el.getBoundingClientRect().top;
    if (distance < 12 || distance > el.clientHeight * 0.68)
      el.scrollTop += distance - el.clientHeight * 0.32;
  }, [active, pos, following, focus]);
  function tapWord(i: number, at: number) {
    follow(true);
    if (line && replyJump.current) {
      replyJump.current(at);
      return;
    }
    readFrom({ i, at });
  }
  function adjust(n: number) {
    activeRate.current = n;
    speed(n);
    sound.current!.playbackRate = n;
    save({ voices: { ...roles.current, speed: n } });
  }
  function selectVoice(role: string, value: string) {
    if (playing || mode === 'Paused') {
      hold();
      setMode('Paused');
    }
    const other = role === 'host' ? 'tutor' : 'host';
    const pair = { host, tutor: voice };
    if (pair[other] === value) pair[other] = role === 'host' ? host : voice;
    if (role === 'host') pair.host = value;
    else pair.tutor = value;
    setHost(pair.host);
    choose(pair.tutor);
    save({ voices: { ...pair, speed: rate } });
  }
  function sample(name: string) {
    if (preview.current === name) {
      stop();
      setMode('Paused');
      return;
    }
    hold();
    resumeAfter.current = false;
    void play(
      0,
      [
        {
          who: 'Sample',
          text: 'Before we calculate, let’s ask what this decision means for the business.',
        },
      ],
      true,
      false,
      0,
      name,
    );
  }
  const offset = useRef(0);
  const resumeAfter = useRef(false);
  const resumeAction = useRef(() => {});
  const lessonIndex = useRef(0);
  const [custom, setCustom] = useState('');
  const [draft, setDraft] = useState('');
  const [serial, setSerial] = useState(0);
  const temporary = !!custom && !source && !practice;
  const persist = (patch: object) => {
    if (!temporary) save(patch);
  };
  function cancelCoach() {
    controller.current?.abort();
    busy(false);
  }

  const [chosen, pick] = useState<{ i: number; at: number } | null>(null);

  const [guided, setGuided] = useState<boolean>(() => saved().guided !== false);
  const guidedOn = useRef(guided);
  const startAt = useRef(0);
  const sectionStart = useRef(0);
  const guideRequest = useRef<AbortController | null>(null);
  const [note, setNote] = useState('');
  const [guideError, setGuideError] = useState('');
  const [insight, showInsight] = useState(false);
  const reserve = useRef(false);
  const notes = useRef(new Map<string, string>());
  const finishGuide = useRef<null | (() => void)>(null);
  function guideSwitch(value: boolean) {
    guidedOn.current = value;
    setGuided(value);
    save({ guided: value });
    setGuideError('');
    if (!value) guideRequest.current?.abort();
  }
  function readFrom(target?: { i: number; at: number }) {
    if (!target) {
      hold();

      setMode('Paused');
      error(
        'Say “Hey Tutor, read from” followed by a few words, or tap a word in Now reading.',
      );
      return;
    }

    cancelCoach();
    pick(target);
    void play(target.i, turns, false, false, 0, '', target.at);
  }
  function findWord(query: string) {
    const target = locate(turns, pos, query);
    if (!target) {
      hold();
      error(
        'No match in this selection. Try a shorter phrase, tap the word or say “Hey Tutor, resume”.',
      );
      setMode('Paused');
      return;
    }
    readFrom(target);
  }
  async function guidance(start: number, end: number) {
    const key = start + '-' + end;
    if (notes.current.has(key)) return notes.current.get(key)!;
    if (reserve.current) {
      setGuideError(
        'Automatic insights paused to save coach requests for your questions.',
      );
      return '';
    }
    const c = new AbortController();
    guideRequest.current = c;
    try {
      const response = await fetch('/api/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: c.signal,
        body: JSON.stringify({
          studio: 'guide',
          paperName: title,
          paperSession: 'March 2027',
          paperContext: examContext(base.current, start, end),
          partRequirement:
            'Explain the focus in the context of this requirement.',
        }),
      });
      const left = response.headers.get('x-ratelimit-remaining');
      if (response.status === 429 || (left !== null && Number(left) <= 5))
        reserve.current = true;
      if (!response.ok) throw Error();
      const text = (await response.text()).trim();
      if (!text || text.length > 1100 || c.signal.aborted) throw Error();
      notes.current.set(key, text);
      return text;
    } catch {
      if (!c.signal.aborted)
        setGuideError('Exam guidance unavailable. Continuing with the text.');
      return '';
    }
  }

  const interruptedGuide = useRef<{
    next: () => void;
    text: string;
    time: number;
  } | null>(null);
  function hold() {
    const a = sound.current;
    if (finishGuide.current && line)
      interruptedGuide.current = {
        next: finishGuide.current,
        text: line,
        time: a?.currentTime || 0,
      };
    if (!reply.current && a?.src && a.readyState >= 1)
      offset.current = a.currentTime;
    cancelCoach();
    stop();
    setMode('Listening');
  }
  function continueLesson() {
    setChallenge('');
    cancelCoach();
    resumeAfter.current = false;
    const pendingGuide = interruptedGuide.current;
    if (pendingGuide) {
      interruptedGuide.current = null;
      if (!guidedOn.current) {
        pendingGuide.next();
        return;
      }
      void play(
        0,
        [{ who: 'Tutor', text: pendingGuide.text }],
        true,
        false,
        pendingGuide.time,
        '',
        0,
        pendingGuide.next,
      );
      return;
    }
    void play(
      lessonIndex.current,
      turns,
      false,
      false,
      offset.current,
      '',
      startAt.current,
    );
  }
  resumeAction.current = continueLesson;
  const hands = useHandsFree({
    error,
    start() {
      if (sound.current?.paused && mode !== 'Preparing voice…') toggle();
    },
    interrupt: hold,
    command(text) {
      const cmd = text
        .toLowerCase()
        .replace(/[.!?,]/g, '')
        .trim();

      const jumpWord = cmd.match(
        /^(?:please )?(?:read|start|continue)(?: reading)? from(?: (?:this word|the word|here|this phrase|the phrase))?(?:\s+(.+))?$/,
      );
      if (jumpWord && !/from (?:the )?beginning$/.test(cmd)) {
        if (jumpWord[1]) findWord(jumpWord[1]);
        else readFrom(chosen?.i === pos ? chosen : undefined);
        return;
      }
      if (
        /^(?:just read|read only|guided reading|exam mode|guide me)$/.test(cmd)
      ) {
        guideSwitch(!/^(?:just read|read only)$/.test(cmd));
        continueLesson();
        return;
      }

      if (
        /^(stop listening|stop hands free|turn off hands free|stop)$/.test(cmd)
      ) {
        hands.disable();
        setMode('Paused');
        return;
      }
      if (/^(slower|slow down|faster|speed up|normal speed)$/.test(cmd)) {
        const delta = cmd.startsWith('slow') ? -1 : 1;
        adjust(
          cmd === 'normal speed'
            ? 1
            : tempos[
                Math.max(
                  0,
                  Math.min(
                    tempos.length - 1,
                    tempos.indexOf(activeRate.current) + delta,
                  ),
                )
              ],
        );
        continueLesson();
        return;
      }
      if (/^(rewind|go back ten seconds|go back 10 seconds)$/.test(cmd)) {
        offset.current = Math.max(0, offset.current - 10);
        continueLesson();
        return;
      }
      if (/^(pause|wait|hold on)$/.test(cmd)) {
        setMode('Paused');
        return;
      }
      if (
        /^(resume|go on|continue|play|carry on|resume lesson|cancel|never mind)$/.test(
          cmd,
        )
      ) {
        continueLesson();
        return;
      }
      if (/^(repeat|repeat that|read that again|restart passage)$/.test(cmd)) {
        void play(pos);
        return;
      }
      if (/^(next|previous|back|next passage|previous passage)$/.test(cmd)) {
        void play(
          Math.max(
            0,
            Math.min(turns.length - 1, pos + (cmd.startsWith('next') ? 1 : -1)),
          ),
        );
        return;
      }
      const jump = cmd.match(/^(?:read |go to )?(page|passage) (\d+)$/);
      if (jump) {
        const i =
          jump[1] === 'page'
            ? base.current.findIndex((t) => t.who === 'Page ' + jump[2])
            : Number(jump[2]) - 1;
        if (i < 0 || i >= (jump[1] === 'page' ? base.current : turns).length) {
          error(
            'That section is outside the selection. Say “Hey Tutor, resume”.',
          );
          return;
        }
        if (jump[1] === 'page') {
          original(i);
          return;
        }
        void play(i);
        return;
      }
      if (
        /^(read (the )?(whole |full )?(question|paper|text|original)|start over|read from the beginning)$/.test(
          cmd,
        )
      ) {
        original(0);
        return;
      }
      if (
        /^(make|create|start|play) (a |the )?podcast$/.test(cmd) &&
        turns === base.current
      ) {
        void coach(true);
        return;
      }
      if (
        /^(challenge me|test me|quiz me|try again|review my weak spots)$/.test(
          cmd,
        )
      ) {
        if (cmd === 'review my weak spots' && due.length && due[0][0] !== id) {
          openReview(due[0][0], due[0][1].query);
          return;
        }
        void coach(false, 'Challenge me', true, true);
        return;
      }
      if (cmd === 'end challenge') {
        setChallenge('');
        continueLesson();
        return;
      }
      resumeAfter.current = !challenge;
      void coach(false, text, true);
    },
  });
  function original(i: number) {
    cancelCoach();
    stop();
    persist({ [id]: { position: i } });
    bookmark(null);
    setTurns(base.current);
    setPos(i);
    void play(i, base.current);
  }
  const pending = useRef(new Map<string, Promise<string>>());
  function clip(turn: Turn): Promise<string> {
    const speaker =
      turn.who === 'Sample'
        ? preview.current
        : turn.who === 'Host'
          ? roles.current.host
          : roles.current.tutor;
    const key = speaker + turn.text;
    const cached = cache.current.get(key);
    if (cached) return Promise.resolve(cached);
    const existing = pending.current.get(key);
    if (existing) return existing;
    const request = new AbortController();
    audioReq.current = request;
    const job = fetch(speech, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voice: speaker, text: turn.text }),
      signal: request.signal,
    })
      .then(async (res) => {
        if (!res.ok)
          throw Error(
            res.status === 429
              ? 'Google voice quota reached. The transcript remains available.'
              : 'Google voice is unavailable. Retry this passage or read along.',
          );
        const blob = await res.blob();
        const bars: number[] = [];
        const fractions = await alignWords(blob, turn.text, bars).catch(() =>
          wordFractions(turn.text),
        );
        request.signal.throwIfAborted();
        const url = URL.createObjectURL(blob);
        peaks.current.set(url, bars);
        timing.current.set(url, fractions);
        cache.current.set(key, url);
        if (cache.current.size > 18) {
          const oldest = cache.current.keys().next().value!;
          peaks.current.delete(cache.current.get(oldest)!);
          timing.current.delete(cache.current.get(oldest)!);
          URL.revokeObjectURL(cache.current.get(oldest)!);
          cache.current.delete(oldest);
        }
        return url;
      })
      .finally(() => {
        if (pending.current.get(key) === job) pending.current.delete(key);
      });
    pending.current.set(key, job);
    return job;
  }
  function stop(advance = false) {
    preview.current = '';
    setShown('');
    highlight(-1);
    replyJump.current = null;
    setLine('');
    guideRequest.current?.abort();
    finishGuide.current = null;
    showInsight(false);
    run.current++;
    if (!advance) {
      audioReq.current?.abort();
      pending.current.clear();
    }
    const a = sound.current;
    if (a) {
      a.onended = null;
      a.pause();
      a.removeAttribute('src');
      a.load();
    }
    setMode('Ready');
    tick(0);
    duration(0);
    reply.current = false;
  }
  function silence() {
    const rec = recognizer.current;
    recognizer.current = null;
    if (rec) {
      rec.onend = rec.onresult = rec.onerror = null;
      rec.abort();
    }
    mic(false);
  }
  function reset() {
    hands.disable();
    resumeAfter.current = false;
    offset.current = 0;
    stop();
    silence();
    controller.current?.abort();
    busy(false);
    history([]);
    setChallenge('');
    evidence.current = '';
    question('');
    error('');
  }
  useEffect(() => {
    let alive = true;
    reset();
    setPdfPath('');
    showMore(100);
    pick(null);

    setNote('');
    setGuideError('');
    notes.current.clear();
    interruptedGuide.current = null;
    startAt.current = 0;
    sectionStart.current = 0;
    setTurns([]);
    setTitle(source ? 'Opening source…' : mod.title);
    async function load() {
      let content: Turn[] = [
        {
          who: 'Host',
          text: 'Today we’re looking at ' + mod.title + '. ' + mod.prompts[0],
        },
        { who: 'Tutor', text: mod.teaching },
        {
          who: 'Host',
          text: 'Pause here. How would you explain that to a colleague without looking at your notes?',
        },
        { who: 'Tutor', text: mod.answer },
        { who: 'Host', text: mod.prompts[1] },
      ];
      if (temporary) {
        content = readingTurns(custom, 'Question');
        setTitle('Your question paper');
      }
      if (practice) {
        const { PRACTICE_SETS } = await import('@/data/practice');
        if (!alive) return;
        const set = PRACTICE_SETS.find((s) => s.id === practice);
        if (!set) throw Error('Open a valid practice question first.');
        setTitle(set.club + ' · ' + set.topic);
        content = [
          { who: 'Background', text: set.background },
          ...set.exhibits.map((e) => ({
            who: 'Exhibit ' + e.number,
            text: 'Exhibit ' + e.number + '. ' + e.title + '. ' + e.body,
          })),
          ...set.requirements.map((r, i) => ({
            who: 'Requirement ' + (i + 1),
            text:
              'Requirement ' +
              (i + 1) +
              '. ' +
              r.label +
              '. ' +
              r.marks +
              ' marks.',
          })),
        ].flatMap((t) => readingTurns(t.text, t.who));
      } else if (source) {
        const catalogue = await loadCatalogue();
        const doc = catalogue.documents.find((d) => d.id === source);
        if (!doc) throw Error('Open your books in the study room first.');
        const task = catalogue.tasks.find(
          (t) => t.id === taskId && t.source === doc.id,
        );
        const pages = casePages(doc, await loadPages(doc), task);
        if (!alive) return;
        if (task?.answerStart && task.answerEnd) {
          const answer = pages
            .filter(
              (p) => p.page >= task.answerStart! && p.page <= task.answerEnd!,
            )
            .map((p) => 'PDF ' + p.page + ' ' + p.text)
            .join('\n');
          const guide = answer.search(
            /(?:ACCA|Kaplan)\s*marking\s*(?:scheme|guide)/i,
          );
          evidence.current =
            '\nKit answer excerpt pp. ' +
            task.answerStart +
            '–' +
            task.answerEnd +
            ': ' +
            answer.slice(0, 1250) +
            (guide < 0
              ? ''
              : '\nScheme excerpt: ' + answer.slice(guide, guide + 2550));
        }
        if (doc.kind === 'pdf') setPdfPath(doc.original);
        const end = Math.min(doc.pages, Number(params.get('end') || page));
        setTitle((task?.title || doc.title) + ' · pp. ' + page + '–' + end);
        content = pages
          .filter((p) => p.page >= page && p.page <= end)
          .flatMap((p) => readingTurns(p.text, 'Page ' + p.page));
        if (!content.length)
          throw Error(
            'These pages contain no readable text. Open the original for diagrams or scans.',
          );
      }
      if (!alive) return;
      if (!content.length)
        throw Error('No readable text found. Check the original.');
      base.current = content;
      const state =
        temporary || params.has('original') ? {} : saved()[id] || {};
      const sequence = state.episode?.length ? state.episode : content;
      resume.current = state.originalPosition || 0;
      setLoadedId(id);
      setTurns(sequence);
      lessonIndex.current = Math.min(sequence.length - 1, state.position || 0);
      setPos(lessonIndex.current);
      bookmark(state.bookmark ?? null);
    }
    load().catch((e) => {
      if (alive) error(e.message);
    });
    const halt = () => {
      hands.disable();
      cancelCoach();
      stop();
      silence();
    };
    window.addEventListener('pagehide', halt);
    const oldStop = (e: Event) => {
      if ((e.target as Element)?.closest?.('[data-va="stop-all"]')) halt();
    };
    document.addEventListener('click', oldStop);
    return () => {
      alive = false;
      reset();
      window.removeEventListener('pagehide', halt);
      document.removeEventListener('click', oldStop);
      for (const u of cache.current.values()) URL.revokeObjectURL(u);
      peaks.current.clear();
      timing.current.clear();
      cache.current.clear();
    };
  }, [id, temporary, serial, params.get('original')]);
  function remember(i: number) {
    persist({ chapter, [id]: { ...saved()[id], position: i } });
  }
  async function play(
    i: number,
    sequence = turns,
    answer = false,
    advance = false,
    from = 0,
    sampleName = '',
    wordAt = 0,
    afterGuide?: () => void,
  ) {
    if (!sequence[i]) return;
    stop(advance);
    finishGuide.current = afterGuide || null;
    showInsight(!!afterGuide);
    preview.current = sampleName;
    setShown(sampleName);
    setCut(wordAt);
    highlight(wordAt);
    if (answer) {
      setLine(sequence[i].text);
      replyJump.current = (at) =>
        void play(i, sequence, true, false, 0, sampleName, at, afterGuide);
    }
    silence();
    error('');
    const token = run.current;
    const a = sound.current!;
    reply.current = answer;
    if (!answer) {
      if (!advance && from === 0) sectionStart.current = i;
      interruptedGuide.current = null;
      startAt.current = wordAt;
      if (!wordAt && advance) pick(null);

      lessonIndex.current = i;
      offset.current = from;
      resumeAfter.current = false;
      setPos(i);
      remember(i);
    }
    setMode('Preparing voice…');
    try {
      const url = await clip(
        wordAt
          ? { ...sequence[i], text: sequence[i].text.slice(wordAt) }
          : sequence[i],
      );
      if (run.current !== token) return;
      setWave(peaks.current.get(url) || []);
      a.src = url;
      if (from > 0) a.currentTime = from;
      a.playbackRate = afterGuide
        ? Math.min(1, activeRate.current)
        : activeRate.current;
      const boundary =
        !answer &&
        sequence === base.current &&
        (i - sectionStart.current >= 4 || i + 1 === sequence.length);
      let insightText: Promise<string> | undefined;
      const next = () => {
        if (i + 1 < sequence.length) {
          void play(i + 1, sequence, answer, true);
          return;
        }
        const finish = finishGuide.current;
        stop();
        if (finish) {
          finish();
          return;
        }
        if (sampleName) {
          setMode('Paused');
          return;
        }
        if (answer && resumeAfter.current && hands.active.current) {
          resumeAction.current();
          return;
        }
        setMode(answer ? 'Answer finished' : 'Finished');
        if (!answer) {
          remember(0);
          recordEvent('note_read', { ref: 'listen-' + id, minutes: 0 });
        }
      };
      a.onended = async () => {
        if (run.current !== token) return;
        if (boundary && guidedOn.current) {
          setMode('Preparing insight…');
          const text = await (insightText || guidance(sectionStart.current, i));
          if (run.current !== token) return;
          sectionStart.current = i + 1;
          if (text && guidedOn.current) {
            setNote(text);
            void play(0, [{ who: 'Tutor', text }], true, true, 0, '', 0, next);
            return;
          }
        }
        next();
      };
      await a.play();
      if (run.current === token) {
        setMode(
          sampleName ? 'Previewing' : answer ? 'Coach speaking' : 'Playing',
        );
        if (boundary && guidedOn.current) {
          insightText = guidance(sectionStart.current, i);
          void insightText.then((text) => {
            if (text && run.current === token && guidedOn.current)
              void clip({ who: 'Tutor', text }).catch(() => {});
          });
        } else if (sequence[i + 1]) void clip(sequence[i + 1]).catch(() => {});
      }
    } catch (e) {
      if (run.current === token) {
        if ((e as Error).name === 'NotAllowedError') {
          setMode('Paused');
          error('Press play to start audio on this device.');
        } else {
          stop();
          if (afterGuide) {
            setGuideError(
              'The spoken insight was unavailable. Its text is saved below.',
            );
            afterGuide();
            return;
          }
          error((e as Error).message);
        }
      }
    }
  }
  function toggle() {
    const a = sound.current!;
    if (mode === 'Preparing voice…' || mode === 'Preparing insight…') {
      stop();
      return;
    }
    if (!a.paused) {
      a.pause();
      setMode('Paused');
      return;
    }
    if (mode === 'Paused' && a.src) {
      error('');
      a.play()
        .then(() => setMode(reply.current ? 'Coach speaking' : 'Playing'))
        .catch(() => error('Try playing this passage again.'));
      return;
    }
    if (mode === 'Paused') {
      continueLesson();
      return;
    }
    void play(mode === 'Finished' ? 0 : pos);
  }
  function dictate() {
    hands.disable();
    if (listening) {
      recognizer.current?.stop();
      return;
    }
    const Rec =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!Rec) {
      error(
        'Voice input is unavailable here. Use keyboard dictation or type below.',
      );
      return;
    }
    stop();
    error('');
    const r = new Rec();
    recognizer.current = r;
    r.lang = 'en-GB';
    r.continuous = !direct;
    r.interimResults = false;
    r.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++)
        if (e.results[i].isFinal) {
          const text = e.results[i][0].transcript;
          if (direct && text.trim()) {
            void coach(false, (ask + ' ' + text).trim());
            return;
          }
          question((v) => (v + ' ' + text).trim());
        }
    };
    r.onerror = () =>
      error(
        'Dictation stopped. Check microphone permissions or type your question.',
      );
    r.onend = () => {
      mic(false);
      recognizer.current = null;
    };
    try {
      r.start();
      mic(true);
    } catch {
      silence();
      error('Could not start dictation.');
    }
  }
  const pendingReview = useRef('');
  const [loadedId, setLoadedId] = useState('');
  function openReview(key: string, query: string) {
    pendingReview.current = key;
    setParams(query);
  }
  useEffect(() => {
    if (loadedId === id && pendingReview.current === id && turns.length) {
      pendingReview.current = '';
      void coach(false, 'Challenge me', false, true);
    }
  }, [turns, id, loadedId]);
  async function coach(
    episode: boolean,
    spoken = ask,
    voiceRequest = false,
    start = false,
  ) {
    const testing = !episode && (start || !!challenge);
    if (testing) resumeAfter.current = false;
    if (episode) setChallenge('');
    if ((!voiceRequest && thinking) || (!episode && !spoken.trim())) return;
    silence();
    stop();
    error('');
    busy(true);
    const c = new AbortController();
    controller.current = c;
    const excerpt = excerpts(
      base.current,
      turns === base.current ? pos : resume.current,
      episode ? '' : spoken,
    );
    try {
      const r = await fetch('/api/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: c.signal,
        body: JSON.stringify({
          studio: testing ? 'challenge' : episode ? 'episode' : 'chat',
          paperName: title,
          paperSession: 'March 2027',
          paperContext: excerpt + (testing ? evidence.current : ''),
          partRequirement: testing
            ? JSON.stringify({
                task: start ? 'START' : 'CHECK',
                tutorExercise: !temporary && exercise ? exercise : undefined,
                previous: start ? reviews[id]?.focus : challenge,
                passage: turns[pos]?.text.slice(0, 900),
                answer: start ? '' : spoken.slice(0, 1800),
                prior: start
                  ? []
                  : chat.slice(-4).map((t) => t.text.slice(0, 400)),
              })
            : episode
              ? 'Make a discussion of this section.'
              : JSON.stringify({
                  history: chat
                    .slice(-6)
                    .map((t) => ({ ...t, text: t.text.slice(0, 500) })),
                  current: {
                    who: turns[pos]?.who,
                    text: turns[pos]?.text,
                    insight: note.slice(0, 450),
                  },
                  question: spoken.slice(0, 1600),
                }),
        }),
      });
      if (!r.ok)
        throw Error(
          r.status === 429
            ? 'Daily coach limit reached. You can still play the lesson.'
            : 'The AI coach is unavailable. Please retry.',
        );
      let text = (await r.text()).trim();
      if (c.signal.aborted) return;
      if (testing) {
        const match = text.match(
          /^(QUESTION|RETRY|CLEAR|UNCERTAIN)\s*\n([\s\S]+)$/,
        );
        if (!match || (start && match[1] === 'CLEAR'))
          throw Error('No reliable assessment returned. Try again.');
        const status = match[1];
        text = match[2].trim();
        const passed = status === 'CLEAR';
        setChallenge(passed || status === 'UNCERTAIN' ? '' : text);
        if (!temporary && status !== 'UNCERTAIN') {
          const now = Date.now();
          const prior = reviews[id];
          const retained =
            passed &&
            prior?.passed &&
            prior.reviewDue > 0 &&
            prior.reviewDue <= now;
          const query = new URLSearchParams(params);
          for (const name of [...query.keys()]) {
            if (!['tab','chapter','source','page','end','original','task','practice'].includes(name)) query.delete(name);
          }
          if (!practice && !source) query.set('chapter', String(chapter));
          const record = {
            title,
            query: query.toString(),
            updatedAt: now,
            passed: status === 'QUESTION' ? !!prior?.passed : passed,
            focus: (passed ? challenge : text).slice(0, 600),
            reviewDue: retained
              ? 0
              : passed
                ? now + 86400000
                : status === 'QUESTION' && prior?.reviewDue
                  ? prior.reviewDue
                  : now,
          };
          const next = { ...saved().reviews, [id]: record };
          save({ reviews: next });
          setReviews(next);
        }
      }
      if (!text) throw Error('No coach response. Try again.');
      if (episode) {
        const script = text.split(/\n+/).flatMap((line) => {
          const m = line.replace(/\*/g, '').match(/^\s*(Host|Tutor):\s*(.+)/i);
          return m
            ? parts(m[2]).map((text) => ({
                who: /host/i.test(m[1]) ? 'Host' : 'Tutor',
                text,
              }))
            : [];
        });
        if (script.length < 2)
          throw Error('The coach did not return a dialogue. Please retry.');
        resume.current = pos;
        persist({
          [id]: { episode: script, originalPosition: pos, position: 0 },
        });
        bookmark(null);
        setTurns(script);
        setPos(0);
        void play(0, script);
      } else {
        history((h) => [
          ...h,
          { who: 'You', text: spoken },
          { who: 'Tutor', text },
        ]);
        question('');
        void play(
          0,
          parts(text).map((text) => ({ who: 'Tutor', text })),
          true,
        );
      }
    } catch (e) {
      if (!c.signal.aborted) error((e as Error).message);
    } finally {
      if (!c.signal.aborted) busy(false);
    }
  }
  const current = turns[pos],
    playing =
      mode === 'Playing' ||
      mode === 'Previewing' ||
      mode === 'Coach speaking' ||
      mode === 'Preparing voice…' ||
      mode === 'Preparing insight…';
  return (
    <section className={focus ? 'studio reader-focus' : 'studio'}>
      <details className="source-pick ac-box">
        <summary>Change chapter · Open book · Paste question</summary>
        <div className="ac-line">
          <label>
            Choose a chapter
            <select
              value={source || practice || temporary ? 'source' : chapter}
              onChange={(e) => {
                setCustom('');
                setParams({ tab: 'listen', chapter: e.target.value });
              }}
            >
              {(source || practice || temporary) && (
                <option value="source">
                  {temporary
                    ? 'Pasted paper'
                    : practice
                      ? 'Practice question'
                      : 'Selected pages'}
                </option>
              )}
              {MODULES.map((m, i) => (
                <option key={m.id} value={i}>
                  {i + 1}. {m.title}
                </option>
              ))}
            </select>
          </label>
          <Link to="/study-room?tab=Sources">Listen from a book ↗</Link>
        </div>
        <details className="ac-box">
          <summary>Read a long question or pasted text</summary>
          <p>
            Paste the complete paper, including exhibits and requirements. This
            copy stays in this tab. Playback sends passages to Google. Asking a
            question shares relevant extracts with DeepSeek.
          </p>
          <textarea
            aria-label="Question paper text"
            placeholder="Paste your question here…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="ac-line">
            <button
              disabled={!draft.trim()}
              onClick={(e) => {
                setCustom(draft);
                setSerial((x) => x + 1);
                setParams({ tab: 'listen' });
                e.currentTarget.closest('details')!.open = false;
              }}
            >
              Load text
            </button>
            <button
              onClick={() => {
                setCustom('');
                setDraft('');
              }}
            >
              Clear text
            </button>
          </div>
        </details>
      </details>
      <div className="studio-grid">
        <div>
          <div className="ac-player">
            <small>
              <Headphones size={16} /> {SUBJECT} · {mode}
            </small>
            <h2>{title}</h2>
            <div className="speaker-line">
              <span>
                {shown ? 'Preview' : line ? 'Tutor' : current?.who || 'Lesson'}
              </span>
              {shown || (!line && current?.who === 'Host' ? host : voice)} ·{' '}
              {
                voices[
                  shown || (!line && current?.who === 'Host' ? host : voice)
                ]
              }
            </div>
            <div className="ac-wave" aria-hidden>
              {Array.from({ length: 60 }, (_, i) => (
                <i
                  key={i}
                  style={{
                    height: (wave[i] || 7) + '%',
                    background:
                      i / 60 < time / (length || 1) ? '#ffdb65' : '#61dcae',
                  }}
                />
              ))}
            </div>
            <audio
              ref={sound}
              onTimeUpdate={(e) => tick(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => duration(e.currentTarget.duration || 0)}
            />
            <input
              aria-label="Seek within passage"
              type="range"
              min="0"
              step=".1"
              max={length || 1}
              value={time}
              onChange={(e) => {
                if (length) sound.current!.currentTime = Number(e.target.value);
              }}
            />
            <div className="ac-line">
              <span>
                {clock(time)} / {clock(length)}
              </span>
              <span>
                Passage {current ? pos + 1 : 0} of {turns.length}
              </span>
            </div>
            <div className="controls">
              <button
                aria-label="Previous passage"
                disabled={!pos}
                onClick={() => play(pos - 1)}
              >
                <SkipBack />
              </button>
              <button
                className="jump"
                aria-label="Rewind 10 seconds"
                disabled={!length}
                onClick={() => {
                  sound.current!.currentTime = Math.max(0, time - 10);
                }}
              >
                −10
              </button>
              <button
                aria-label={playing ? 'Pause' : 'Play'}
                className="play"
                disabled={!current}
                onClick={toggle}
              >
                {playing ? <Pause /> : <Play />}
              </button>
              <button
                className="jump"
                aria-label="Forward 10 seconds"
                disabled={!length}
                onClick={() => {
                  sound.current!.currentTime = Math.min(length, time + 10);
                }}
              >
                +10
              </button>
              <button
                aria-label="Next passage"
                disabled={pos + 1 >= turns.length}
                onClick={() => play(pos + 1)}
              >
                <SkipForward />
              </button>
            </div>
            <div className="ac-line">
              <select
                aria-label="Playback speed"
                value={rate}
                onChange={(e) => {
                  adjust(Number(e.target.value));
                }}
              >
                {tempos.map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  const d = voiceMenu.current!;
                  d.open = !d.open;
                  if (d.open) d.scrollIntoView({ block: 'center' });
                }}
              >
                Voices
              </button>
              <button
                disabled={!current}
                onClick={() => {
                  bookmark(pos);
                  persist({ [id]: { ...saved()[id], bookmark: pos } });
                }}
              >
                <Bookmark size={16} /> Save spot
              </button>
            </div>
            <section className="hands-panel">
              <div className="ac-line">
                <button
                  className="hands-button"
                  aria-pressed={!!hands.status}
                  disabled={
                    !current || (!hands.status && (thinking || listening))
                  }
                  onClick={() => {
                    if (hands.active.current) {
                      hands.disable();
                      if (mode === 'Listening') setMode('Paused');
                    } else {
                      error('');
                      hands.enable();
                    }
                  }}
                >
                  <Mic size={17} />
                  {hands.status ? 'Stop hands-free' : 'Start hands-free'}
                </button>
                <strong role="status">
                  {hands.status || 'Say “Hey Tutor”'}
                </strong>
              </div>
              <p>
                Say <b>“Hey Tutor, explain that”</b> or ask your own question.
                The lesson resumes after the answer. Say “Hey Tutor” before each
                command or follow-up.
              </p>
              <details>
                <summary>Voice commands &amp; microphone privacy</summary>
                <p>
                  Try “pause”, “resume”, “slower”, “faster”, “rewind”, “repeat”,
                  “next passage”, “read from this word”, “just read”, “exam
                  mode”, “read the whole question”, “read page 12”, “create a
                  podcast” or “stop listening”. Use headphones and keep this tab
                  visible. Your browser’s speech service processes microphone
                  audio while enabled. Switching tabs turns listening off.
                </p>
              </details>
            </section>
          </div>
          {err && <p role="alert">{err}</p>}
          <section className="exam-guide">
            <div className="ac-line">
              <strong>Reading style</strong>
              <div className="guide-toggle">
                <button aria-pressed={guided} onClick={() => guideSwitch(true)}>
                  Exam guide
                </button>
                <button
                  aria-pressed={!guided}
                  onClick={() => guideSwitch(false)}
                >
                  Just read
                </button>
              </div>
            </div>
            <p>
              {guided
                ? 'Between sections, the tutor connects the facts to the requirement. Selected extracts go to DeepSeek for these notes.'
                : 'Read the text without extra explanations. Ask “Hey Tutor, why does that matter?” whenever you like.'}
            </p>
            {guideError && <p role="status">{guideError}</p>}
            {note && (
              <details>
                <summary>Latest exam insight</summary>
                <p>{note}</p>
              </details>
            )}
          </section>
          <details ref={voiceMenu} className="voice-menu ac-box">
            <summary>
              Voice studio · {voice} &amp; {host}
            </summary>
            <p>
              Choose a narrator for readings and explanations, then a second
              voice for podcast questions. Preview the same line to compare
              them.
            </p>
            {['Tutor', 'Host'].map((role, i) => (
              <div className="voice-row" key={role}>
                <label>
                  {i ? 'Podcast host' : 'Tutor & narrator'}
                  <select
                    aria-label={role + ' voice'}
                    value={i ? host : voice}
                    onChange={(e) =>
                      selectVoice(role.toLowerCase(), e.target.value)
                    }
                  >
                    {Object.entries(voices).map(([n, t]) => (
                      <option key={n} value={n}>
                        {n} · {t}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={thinking || listening}
                  onClick={() => sample(i ? host : voice)}
                >
                  {shown === (i ? host : voice) ? 'Stop' : 'Preview'}
                </button>
              </div>
            ))}
            <p>
              Previews use Google speech. Choosing the other speaker’s voice
              swaps the pair.
            </p>
          </details>
          <div className="ac-line">
            {turns === base.current ? (
              <button
                disabled={!current || thinking}
                onClick={() => coach(true)}
              >
                Create two-host podcast
              </button>
            ) : (
              <button
                onClick={() => {
                  cancelCoach();
                  stop();
                  lessonIndex.current = resume.current;
                  offset.current = 0;
                  persist({ [id]: { position: resume.current } });
                  bookmark(null);
                  setTurns(base.current);
                  setPos(resume.current);
                }}
              >
                Back to original
              </button>
            )}
            {mark !== null && mark < turns.length && (
              <button onClick={() => play(mark)}>Jump to {mark + 1}</button>
            )}
          </div>
          <p>
            Google voices use a shared daily allowance. Playback sends passages
            to Google. Podcasts and questions send relevant source extracts and
            conversation to DeepSeek. Dictation uses your browser’s speech
            service. Check AI explanations against the original.
          </p>
        </div>
        <div className="ac-box">
          <small>
            {line
              ? shown
                ? 'Voice preview'
                : insight
                  ? 'Exam insight'
                  : 'Tutor · Answer'
              : (current?.who || 'Lesson') + ' · Now reading'}
          </small>
          <div className="follow-tools">
            <button aria-pressed={following} onClick={() => follow(!following)}>
              {following ? 'Auto-scroll on' : 'Follow voice'}
            </button>
            {pdfPath && turns === base.current && (
              <button
                aria-pressed={showPdf}
                onClick={() => displayPdf(!showPdf)}
              >
                {showPdf ? 'Text only' : 'Show original'}
              </button>
            )}
            <button aria-pressed={focus} onClick={() => setFocus(!focus)}>
              {focus ? 'Exit focus' : 'Focus'}
            </button>
          </div>
          {pdfPath && showPdf && turns === base.current && current && (
            <Suspense fallback={<p>Loading original…</p>}>
              <PdfFollow
                key={pdfPath}
                path={pdfPath}
                page={Number(current.who.split(' ')[1])}
                turns={turns}
                pos={pos}
                active={line ? -1 : active}
                follow={following}
                onRead={(v) => {
                  follow(true);
                  readFrom(v);
                }}
              />
            </Suspense>
          )}
          <p className="spoken" ref={spoken} key={pos + '-' + line}>
            {tokens.map(({ value, at }, i) => (
              <span key={at}>
                {i ? ' ' : ''}
                <span
                  data-word={at}
                  role="button"
                  tabIndex={at === (active >= 0 ? active : 0) ? 0 : -1}
                  aria-current={active === at ? 'true' : undefined}
                  className={
                    active === at
                      ? 'is-spoken'
                      : !line &&
                          active < 0 &&
                          chosen?.i === pos &&
                          chosen.at === at
                        ? 'word-picked'
                        : ''
                  }
                  onClick={() => tapWord(pos, at)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      tapWord(pos, at);
                    }
                    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      const to = tokens[i + (e.key === 'ArrowRight' ? 1 : -1)];
                      if (to)
                        spoken.current
                          ?.querySelector<HTMLElement>(
                            '[data-word="' + to.at + '"]',
                          )
                          ?.focus();
                    }
                  }}
                >
                  {value}
                </span>
              </span>
            ))}
          </p>
          <p className="reader-hint">
            Tap a word to read from there. Highlight timing is estimated from
            the audio.
          </p>
          {!line && current && (
            <div className="word-panel">
              <label htmlFor="jump-phrase">Start at a word or phrase</label>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const phrase = String(
                    new FormData(e.currentTarget).get('phrase') || '',
                  );
                  if (phrase.trim()) findWord(phrase);
                  else readFrom(chosen?.i === pos ? chosen : undefined);
                }}
              >
                <input
                  id="jump-phrase"
                  name="phrase"
                  aria-label="Word or phrase"
                  placeholder="Type a phrase or tap a word above"
                  key={pos + '-' + chosen?.at}
                  defaultValue=""
                />
                <button type="submit">
                  Read from{' '}
                  {chosen?.i === pos
                    ? '“' + current.text.slice(chosen.at).split(/\s/)[0] + '”'
                    : 'here'}
                </button>
              </form>
              <p>
                Say “Hey Tutor, read from” and quote a few words. Tap any spoken
                word to jump straight to it.
              </p>
              {current.table && (
                <details>
                  <summary>
                    Table skipped in audio · View extracted data
                  </summary>
                  <pre>{current.table}</pre>
                  <p>Check column alignment against the original.</p>
                </details>
              )}
            </div>
          )}
          <h2>Ask your tutor</h2>
          {!temporary && exercise && (
            <details key={mod.id}>
              <summary>Practise offline · {mod.ref}</summary>
              <p>{exercise[0]}</p>
              <details>
                <summary>Check your reasoning</summary>
                <p>{exercise[1]}</p>
              </details>
            </details>
          )}
          <div className="ac-line">
            <button
              disabled={!current || thinking || listening}
              onClick={() =>
                challenge
                  ? setChallenge('')
                  : coach(false, 'Challenge me', false, true)
              }
            >
              {challenge ? 'End challenge' : 'Challenge me'}
            </button>
            {taskId && evidence.current && (
              <a
                href={
                  '/study-room?tab=Practice&task=' +
                  encodeURIComponent(taskId) +
                  '&page=' +
                  evidence.current.match(/pp\. (\d+)/)?.[1]
                }
              >
                Check kit answer ↗
              </a>
            )}
          </div>
          <p aria-live="polite">
            {challenge
              ? 'Explain your reasoning below or say “Hey Tutor” followed by your answer. Say “resume” to return to the lesson.'
              : reviews[id]?.passed
                ? reviews[id].reviewDue
                  ? 'Explained once · revisit after 24 hours.'
                  : 'Explained independently on two occasions.'
                : 'Say “Hey Tutor, challenge me” to practise explaining a decision.'}
          </p>
          <small>
            Challenges send your reasoning and relevant extracts, including
            available kit answers, to DeepSeek. Feedback is coaching, not an
            exam score.
          </small>
          {!!due.length && (
            <details>
              <summary>
                Review weak spots ·{' '}
                {due.filter(([, v]) => v.reviewDue <= Date.now()).length} due
              </summary>
              {due.map(([key, v]) => (
                <p key={key}>
                  <button
                    disabled={thinking || listening}
                    onClick={() =>
                      key === id
                        ? coach(false, 'Challenge me', false, true)
                        : openReview(key, v.query)
                    }
                  >
                    {v.title} ·{' '}
                    {v.reviewDue <= Date.now()
                      ? 'Retry'
                      : new Date(v.reviewDue).toLocaleString()}
                  </button>
                </p>
              ))}
            </details>
          )}
          <p>
            I can search the text of this selection, including the original
            behind a podcast. Ask about an exhibit, a page or a calculation.
          </p>
          <div
            className="chat-log"
            ref={(el) => {
              if (el) el.scrollTop = el.scrollHeight;
            }}
          >
            {' '}
            {chat.map((t, i) => (
              <p key={i}>
                <b>{t.who}</b> {t.text}
              </p>
            ))}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              style={{ width: 'auto' }}
              type="checkbox"
              disabled={listening || thinking}
              checked={direct}
              onChange={(e) => setDirect(e.target.checked)}
            />{' '}
            Send automatically when I finish speaking
          </label>
          <textarea
            aria-label="Ask your tutor"
            placeholder="Ask a question or explain your answer out loud…"
            value={ask}
            onChange={(e) => question(e.target.value)}
            onFocus={() => {
              if (playing) toggle();
            }}
          />
          <div className="ac-line">
            <button onClick={dictate} disabled={!current || thinking}>
              <Mic size={17} />
              {listening ? 'Stop dictation' : 'Dictate'}
            </button>
            <button
              disabled={thinking || !ask.trim() || !current || listening}
              onClick={() => coach(false)}
            >
              <Send size={16} /> Ask
            </button>
            {thinking && (
              <button
                onClick={() => {
                  controller.current?.abort();
                  busy(false);
                }}
              >
                Cancel
              </button>
            )}
          </div>
          {thinking && <p role="status">Your tutor is preparing a response…</p>}

          {chat.length > 0 && (
            <button onClick={continueLesson}>Resume lesson</button>
          )}
        </div>
      </div>
      <details className="ac-box">
        <summary>Full transcript · select a passage</summary>
        {turns.slice(0, Math.max(limit, pos + 30)).map((t, i) => (
          <button
            className="transcript"
            key={i}
            aria-pressed={pos === i}
            onClick={() => play(i)}
          >
            {i + 1}. {t.who} — {t.text}
          </button>
        ))}
        {turns.length > Math.max(limit, pos + 30) && (
          <button onClick={() => showMore(Math.max(limit, pos + 30) + 100)}>
            More passages
          </button>
        )}
      </details>
    </section>
  );
}
