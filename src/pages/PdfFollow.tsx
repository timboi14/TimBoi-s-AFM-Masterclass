import { useEffect, useRef, useState } from 'react';
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { readFile } from '@/lib/study-library';
import { words, type Turn } from '@/lib/spoken-text';
GlobalWorkerOptions.workerSrc = worker;

type Box = { x: number; y: number; w: number; h: number; value: string };
type Anchor = Box & { i: number; at: number };
const clean = (word: string) =>
  word
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
// Match normalized runs on each physical page, tolerating PDF ligatures,
// split words, print headers and unspoken table rows.
function anchors(boxes: Box[], turns: Turn[], page: number) {
  let text = '';
  const ranges = boxes.map((b) => {
    const start = text.length;
    text += clean(b.value);
    return { start, end: text.length };
  });
  const tokens = turns
    .flatMap((t, i) =>
      t.who === 'Page ' + page
        ? words(t.text).map((w) => ({ ...w, i, key: clean(w.value) }))
        : [],
    )
    .filter((w) => w.key);
  let cursor = 0,
    b = 0;
  const result: Anchor[] = [];
  for (let j = 0; j < tokens.length; j++) {
    const { i, at, key } = tokens[j];
    let start = -1;
    for (const count of [5, 3, 2, 1]) {
      const phrase = tokens
        .slice(j, j + count)
        .map((t) => t.key)
        .join('');
      start = text.indexOf(phrase, cursor);
      if (start >= 0 && (count > 1 || start - cursor < 35 || key.length >= 6))
        break;
      start = -1;
    }
    if (start < 0) continue;
    cursor = start + key.length;
    while (b < boxes.length && ranges[b].end <= start) b++;
    for (let k = b; k < boxes.length && ranges[k].start < cursor; k++) {
      const box = boxes[k],
        range = ranges[k],
        size = range.end - range.start;
      if (!size) continue;
      const left = Math.max(0, start - range.start) / size,
        right = Math.min(size, cursor - range.start) / size;
      result.push({
        ...box,
        x: box.x + box.w * left,
        w: box.w * (right - left),
        i,
        at,
      });
    }
  }
  return result;
}

export default function PdfFollow({
  path,
  page,
  turns,
  pos,
  active,
  onRead,
  follow,
}: {
  path: string;
  page: number;
  turns: Turn[];
  pos: number;
  active: number;
  onRead: (v: { i: number; at: number }) => void;
  follow: boolean;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [spots, setSpots] = useState<Anchor[]>([]);
  const [msg, message] = useState('Opening original…');
  const canvas = useRef<HTMLCanvasElement>(null),
    frame = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100);
  useEffect(() => {
    let alive = true,
      job: ReturnType<typeof getDocument> | undefined;
    (async () => {
      const data = await (await readFile(path)).arrayBuffer();
      if (!alive) return;
      job = getDocument({ data, useSystemFonts: true });
      const doc = await job.promise;
      if (alive) setPdf(doc);
    })().catch(() => {
      if (alive)
        message('Cannot display the PDF. Use Text to follow the reading.');
    });
    return () => {
      alive = false;
      void job?.destroy();
    };
  }, [path]);
  useEffect(() => {
    if (!pdf) return;
    let alive = true,
      cancel = () => {};
    setSpots([]);
    message('Loading page ' + page + '…');
    (async () => {
      const sheet = await pdf.getPage(page);
      if (!alive) return;
      const view = sheet.getViewport({ scale: 1 });
      const pixels = sheet.getViewport({
        scale: Math.min(2.6, 1900 / Math.max(view.width, view.height)),
      });
      const output = canvas.current!;
      output.width = pixels.width;
      output.height = pixels.height;
      const render = sheet.render({ canvas: output, viewport: pixels });
      cancel = () => render.cancel();
      const [content] = await Promise.all([
        sheet.getTextContent(),
        render.promise,
      ]);
      if (!alive) return;
      const ctx = document.createElement('canvas').getContext('2d')!;
      const boxes: Box[] = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim() || !item.width) continue;
        const [x, y] = view.convertToViewportPoint(
          item.transform[4],
          item.transform[5],
        );
        const style = content.styles[item.fontName];
        const h =
          item.height || Math.hypot(item.transform[2], item.transform[3]);
        ctx.font = h + 'px ' + (style?.fontFamily || 'sans-serif');
        const scale = item.width / (ctx.measureText(item.str).width || 1);
        for (const { at, value } of words(item.str)) {
          const left = ctx.measureText(item.str.slice(0, at)).width * scale;
          const width = ctx.measureText(value).width * scale;
          boxes.push({
            x: ((x + left) * 100) / view.width,
            y: ((y - h * (style?.ascent || 0.84)) * 100) / view.height,
            w: (width * 100) / view.width,
            h: (h * 110) / view.height,
            value,
          });
        }
      }
      const hits = anchors(boxes, turns, page);
      setSpots(hits);
      message(
        hits.length
          ? ''
          : 'No matching PDF text on this page. Use Text to follow along.',
      );
      sheet.cleanup();
    })().catch(() => {
      if (alive) message('Page unavailable. Use Text to follow along.');
    });
    return () => {
      alive = false;
      cancel();
    };
  }, [pdf, page, turns]);
  useEffect(() => {
    const parent = frame.current;
    if (!parent || !follow) return;
    const current = parent.querySelector<HTMLElement>('[data-active="true"]');
    if (!current) return;
    const r = current.getBoundingClientRect(),
      f = parent.getBoundingClientRect();
    const dy = r.top - f.top,
      dx = r.left - f.left;
    if (
      dy < f.height * 0.16 ||
      dy > f.height * 0.68 ||
      dx < 6 ||
      dx + r.width > f.width - 8
    ) {
      parent.scrollBy({
        top: dy - f.height * 0.34,
        left: dx < 6 || dx + r.width > f.width - 8 ? dx - f.width * 0.35 : 0,
        behavior: 'instant',
      });
    }
  }, [spots, pos, active, follow, zoom]);
  return (
    <div className="paper-reader">
      <div className="paper-toolbar">
        <b>Original · p. {page}</b>
        <button
          aria-label="Zoom out"
          disabled={zoom <= 100}
          onClick={() => setZoom(zoom - 25)}
        >
          −
        </button>
        {zoom}%
        <button
          aria-label="Zoom in"
          disabled={zoom >= 250}
          onClick={() => setZoom(zoom + 25)}
        >
          +
        </button>
      </div>
      {msg && <p role="status">{msg}</p>}
      <div className="paper-frame" ref={frame}>
        <div className="paper-page" style={{ width: zoom + '%' }}>
          <canvas ref={canvas} aria-label={'Original page ' + page} />
          {spots.map((s, k) => (
            <span
              key={k}
              className="pdf-word"
              data-active={s.i === pos && s.at === active}
              data-at={s.at}
              data-passage={s.i}
              style={{
                left: s.x + '%',
                top: s.y + '%',
                width: s.w + '%',
                height: s.h + '%',
              }}
              onClick={() => onRead({ i: s.i, at: s.at })}
              title={s.value}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
