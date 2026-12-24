import { useEffect, useRef, useState } from 'react';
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
import { MODULES, SUBJECT } from '@/data/curriculum';
import { loadCatalogue, loadPages } from '@/lib/study-library';
import { recordEvent } from '@/lib/db/events';

type Turn = { who: string; text: string };
const parts = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .match(/.{1,620}(?:[.!?](?=\s|$)|\s|$)/g)
    ?.map((x) => x.trim())
    .filter(Boolean) || [];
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
const speech = 'https://timboi14masterclass.vercel.app/api/speech';
export function Studio() {
  const [params, setParams] = useSearchParams();
  const chapter = Number(params.get('chapter') ?? saved().chapter ?? 0);
  const mod = MODULES[chapter] || MODULES[0],
    source = params.get('source'),
    page = Number(params.get('page') || 1);
  const id = source ? source + '-' + page + '-' + params.get('end') : mod.id;
  const [limit, showMore] = useState(100);
  const [title, setTitle] = useState(mod.title),
    [turns, setTurns] = useState<Turn[]>([]),
    [pos, setPos] = useState(0),
    [mode, setMode] = useState('Ready');
  const [rate, speed] = useState(1),
    [time, tick] = useState(0),
    [length, duration] = useState(0),
    [err, error] = useState(''),
    [ask, question] = useState(''),
    [chat, history] = useState<Turn[]>([]);
  const [mark, bookmark] = useState<number | null>(null),
    [listening, mic] = useState(false),
    [thinking, busy] = useState(false),
    [voice, choose] = useState('Kore');
  const [direct, setDirect] = useState(false);
  const sound = useRef<HTMLAudioElement>(null),
    run = useRef(0),
    recognizer = useRef<any>(null),
    controller = useRef<AbortController | null>(null);
  const cache = useRef(new Map<string, string>()),
    base = useRef<Turn[]>([]),
    resume = useRef(0),
    activeRate = useRef(1),
    reply = useRef(false),
    audioReq = useRef<AbortController | null>(null);
  const pending = useRef(new Map<string, Promise<string>>());
  function clip(turn: Turn): Promise<string> {
    const speaker =
      turn.who === 'Host' ? (voice === 'Puck' ? 'Aoede' : 'Puck') : voice;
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
        request.signal.throwIfAborted();
        const url = URL.createObjectURL(blob);
        cache.current.set(key, url);
        if (cache.current.size > 18) {
          const oldest = cache.current.keys().next().value!;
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
    stop();
    silence();
    controller.current?.abort();
    busy(false);
    history([]);
    question('');
    error('');
  }
  useEffect(() => {
    let alive = true;
    reset();
    showMore(100);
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
      if (source) {
        const doc = (await loadCatalogue()).documents.find(
          (d) => d.id === source,
        );
        if (!doc) throw Error('Open your books in the study room first.');
        const pages = await loadPages(doc);
        if (!alive) return;
        const end = Math.min(doc.pages, Number(params.get('end') || page));
        setTitle(doc.title + ' · pp. ' + page + '–' + end);
        content = pages
          .filter((p) => p.page >= page && p.page <= end)
          .flatMap((p) =>
            parts(p.text).map((text) => ({ who: 'Page ' + p.page, text })),
          );
        if (!content.length)
          throw Error(
            'These pages contain no readable text. Open the original for diagrams or scans.',
          );
      }
      if (!alive) return;
      base.current = content;
      const state = saved()[id] || {};
      const sequence = state.episode?.length ? state.episode : content;
      resume.current = state.originalPosition || 0;
      setTurns(sequence);
      setPos(Math.min(sequence.length - 1, state.position || 0));
      bookmark(state.bookmark ?? null);
    }
    load().catch((e) => {
      if (alive) error(e.message);
    });
    const halt = () => {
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
      cache.current.clear();
    };
  }, [id]);
  function remember(i: number) {
    save({ chapter, [id]: { ...saved()[id], position: i } });
  }
  async function play(
    i: number,
    sequence = turns,
    answer = false,
    advance = false,
  ) {
    if (!sequence[i]) return;
    stop(advance);
    silence();
    error('');
    const token = run.current;
    const a = sound.current!;
    reply.current = answer;
    if (!answer) {
      setPos(i);
      remember(i);
    }
    setMode('Preparing voice…');
    try {
      const url = await clip(sequence[i]);
      if (run.current !== token) return;
      a.src = url;
      a.playbackRate = activeRate.current;
      a.onended = () => {
        if (run.current !== token) return;
        if (i + 1 < sequence.length) void play(i + 1, sequence, answer, true);
        else {
          stop();
          setMode(answer ? 'Answer finished' : 'Finished');
          if (!answer) {
            remember(0);
            recordEvent('note_read', { ref: 'listen-' + id, minutes: 0 });
          }
        }
      };
      await a.play();
      if (run.current === token) {
        setMode(answer ? 'Coach speaking' : 'Playing');
        if (sequence[i + 1]) void clip(sequence[i + 1]).catch(() => {});
      }
    } catch (e) {
      if (run.current === token) {
        if ((e as Error).name === 'NotAllowedError') {
          setMode('Paused');
          error('Press play to start audio on this device.');
        } else {
          stop();
          error((e as Error).message);
        }
      }
    }
  }
  function toggle() {
    const a = sound.current!;
    if (mode === 'Preparing voice…') {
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
    void play(mode === 'Finished' ? 0 : pos);
  }
  function dictate() {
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
  async function coach(episode: boolean, spoken = ask) {
    if (thinking || (!episode && !spoken.trim())) return;
    silence();
    stop();
    error('');
    busy(true);
    const c = new AbortController();
    controller.current = c;
    const context = episode ? base.current : turns;
    const excerpt = context
      .slice(Math.max(0, pos - 2), pos + 9)
      .map((t) => t.text)
      .join(' ')
      .slice(0, 6500);
    try {
      const r = await fetch('/api/coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: c.signal,
        body: JSON.stringify({
          studio: episode ? 'episode' : 'chat',
          paperName: title,
          paperSession: 'March 2027',
          paperContext: excerpt,
          partRequirement: episode
            ? 'Make a discussion of this section.'
            : JSON.stringify({
                history: chat.slice(-6),
                current: turns[pos],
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
      const text = (await r.text()).trim();
      if (c.signal.aborted) return;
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
        save({ [id]: { episode: script, originalPosition: pos, position: 0 } });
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
      mode === 'Coach speaking' ||
      mode === 'Preparing voice…';
  return (
    <section className="studio">
      <div className="ac-line">
        <label>
          Choose a chapter
          <select
            value={source ? 'source' : chapter}
            onChange={(e) => {
              setParams({ tab: 'listen', chapter: e.target.value });
            }}
          >
            {source && <option value="source">Selected pages</option>}
            {MODULES.map((m, i) => (
              <option key={m.id} value={i}>
                {i + 1}. {m.title}
              </option>
            ))}
          </select>
        </label>
        <Link to="/study-room?tab=Sources">Listen from a book ↗</Link>
      </div>
      <div className="studio-grid">
        <div>
          <div className="ac-player">
            <small>
              <Headphones size={16} /> {SUBJECT} · {mode}
            </small>
            <h2>{title}</h2>
            <div className="ac-wave" aria-hidden>
              {Array.from({ length: 60 }, (_, i) => (
                <i
                  key={i}
                  style={{
                    height:
                      12 +
                      Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.28)) * 85 +
                      '%',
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
                aria-label={playing ? 'Pause' : 'Play'}
                className="play"
                disabled={!current}
                onClick={toggle}
              >
                {playing ? <Pause /> : <Play />}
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
                  activeRate.current = Number(e.target.value);
                  speed(activeRate.current);
                  sound.current!.playbackRate = activeRate.current;
                }}
              >
                {[0.75, 1, 1.15, 1.25, 1.5, 1.75, 2].map((n) => (
                  <option key={n} value={n}>
                    {n}×
                  </option>
                ))}
              </select>
              <select
                aria-label="Tutor voice"
                value={voice}
                onChange={(e) => {
                  choose(e.target.value);
                  stop();
                }}
              >
                {['Kore', 'Aoede', 'Charon', 'Puck'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <button
                disabled={!current}
                onClick={() => {
                  bookmark(pos);
                  save({ [id]: { ...saved()[id], bookmark: pos } });
                }}
              >
                <Bookmark size={16} /> Save spot
              </button>
            </div>
          </div>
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
                  stop();
                  save({ [id]: { position: resume.current } });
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
            Playback sends the spoken passage to Google. Podcasts and questions
            send the current excerpt and conversation to DeepSeek. Dictation
            uses your browser’s speech service. Check AI explanations against
            the original.
          </p>
        </div>
        <div className="ac-box">
          <small>{current?.who} · Now reading</small>
          <p className="spoken">{current?.text}</p>
          <h2>Ask your tutor</h2>
          {chat.map((t, i) => (
            <p key={i}>
              <b>{t.who}</b> {t.text}
            </p>
          ))}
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
          {err && <p role="alert">{err}</p>}
          {chat.length > 0 && (
            <button onClick={() => play(pos)}>Resume lesson</button>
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
