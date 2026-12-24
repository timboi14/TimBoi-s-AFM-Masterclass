import { useEffect, useRef, useState } from 'react';

type Actions = {
  start: () => void;
  interrupt: () => void;
  command: (text: string) => void;
  error: (text: string) => void;
};

// Recognition runs only for an explicitly started session. Interim results
// pause playback early. Only a final, addressed request reaches the coach.
export function useHandsFree(actions: Actions) {
  const latest = useRef(actions);
  latest.current = actions;
  const active = useRef(false);
  const [status, setStatus] = useState('');
  const cleanup = useRef(() => {});
  function disable() {
    active.current = false;
    cleanup.current();
    setStatus('');
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) disable();
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      disable();
    };
  }, []);
  function enable() {
    const w = window as any;
    const Recognition = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Recognition) {
      latest.current.error(
        'Hands-free speech is unavailable in this browser. Try Chrome or use the player and keyboard.',
      );
      return;
    }
    disable();
    active.current = true;
    let rec: any,
      restart = 0,
      timeout = 0,
      failures = 0,
      awaiting = false,
      buffered = '',
      begun = false;
    const idle = () => setStatus('Listening for “Hey Tutor”');
    function dispatch() {
      const message = buffered.trim();
      buffered = '';
      awaiting = false;
      idle();
      latest.current.command(message || 'resume');
    }
    function receive(text: string, final: boolean) {
      const wake = /\b(?:hey|hi|okay|ok)[,\s]+(?:tutor|coach)\b[.,!? ]*/i.exec(
        text,
      );
      if (!wake && !awaiting) return;
      // A fresh wake phrase replaces an unfinished command, even during the silence delay.
      if (wake && awaiting && buffered) buffered = '';
      if (!awaiting) {
        awaiting = true;
        latest.current.interrupt();
      }
      const part = (
        wake ? text.slice(wake.index + wake[0].length) : text
      ).trim();
      if (final && part) buffered += ' ' + part;
      setStatus(
        (buffered + (final ? '' : ' ' + part)).trim() ||
          'Go ahead, ask your question…',
      );
      clearTimeout(timeout);
      timeout = window.setTimeout(dispatch, final && buffered ? 1050 : 9000);
    }
    function fail() {
      disable();
      latest.current.error(
        'Hands-free listening stopped. Check microphone access and your connection, then try again.',
      );
    }
    function listen() {
      if (!active.current) return;
      try {
        rec = new Recognition();
        rec.lang = 'en-GB';
        rec.continuous = true;
        rec.interimResults = true;
        const started = Date.now();
        rec.onstart = () => {
          if (!begun) {
            begun = true;
            idle();
            latest.current.start();
          }
        };
        rec.onresult = (e: any) => {
          failures = 0;
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const r = e.results[i];
            receive(r[0].transcript, r.isFinal);
          }
        };
        rec.onerror = (e: any) => {
          if (e.error !== 'no-speech' && e.error !== 'aborted') fail();
        };
        rec.onend = () => {
          if (!active.current) return;
          if (Date.now() - started < 1000) {
            if (++failures >= 3) {
              fail();
              return;
            }
          } else failures = 0;
          restart = window.setTimeout(listen, 250);
        };
        rec.start();
      } catch {
        fail();
      }
    }
    cleanup.current = () => {
      clearTimeout(timeout);
      clearTimeout(restart);
      if (rec) {
        rec.onstart = rec.onresult = rec.onend = rec.onerror = null;
        rec.abort();
      }
    };
    setStatus('Starting microphone…');
    listen();
  }
  return { active, status, enable, disable };
}
