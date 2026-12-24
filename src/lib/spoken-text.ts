export type Turn = { who: string; text: string; table?: string };

export function parts(raw: string) {
  const text = raw.replace(/\s+/g, ' ').trim(),
    out: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + 620, text.length);
    if (end < text.length) {
      const piece = text.slice(start, end);
      const sentence = Math.max(
        ...['. ', '? ', '! '].map((x) => piece.lastIndexOf(x)),
      );
      const breakAt = sentence > 260 ? sentence : piece.lastIndexOf(' ');
      if (breakAt > 0) end = start + breakAt + 1;
      else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    out.push(text.slice(start, end).trim());
    start = end;
  }
  return out.filter(Boolean);
}

// Search the original question even when a podcast is the current track.
export function excerpts(source: Turn[], index: number, query: string) {
  const words = [
    ...new Set(query.toLowerCase().match(/[a-z0-9]+/g) || []),
  ].filter(
    (w) =>
      w.length >= 4 &&
      !/^(what|when|where|this|that|explain|from|with|would|does|have|about|please|could|page|question)$/.test(
        w,
      ),
  );
  const page = query.match(/\bpage\s+(\d+)/i)?.[1];
  const ranked = source
    .map((t, i) => {
      const text = (t.text + ' ' + (t.table || '')).toLowerCase();
      return {
        i,
        score:
          (page && t.who === 'Page ' + page ? 100 : 0) +
          words.filter((w) => text.includes(w)).length,
      };
    })
    .filter((v) => v.score)
    .sort((a, b) => b.score - a.score);
  const indices = new Set([
    index,
    index - 1,
    index + 1,
    ...ranked.slice(0, 6).map((v) => v.i),
    0,
    ...source
      .flatMap((t, i) =>
        /^Requirement/.test(t.who) || /required\s*:/i.test(t.text) ? [i] : [],
      )
      .slice(-3),
    source.length - 1,
  ]);
  for (let n = 2; n <= 10; n++) indices.add(index + n);
  let text = '';
  for (const i of indices) {
    const turn = source[i];
    if (!turn) continue;
    text +=
      '[' +
      turn.who +
      ', passage ' +
      (i + 1) +
      '] ' +
      turn.text +
      '\n' +
      (turn.table?.slice(0, 1250) || '') +
      '\n';
    if (text.length >= 6800) break;
  }
  return text.slice(0, 6800);
}

const noise =
  /^(?:(?:p\.)?\d*\s*kaplan\s+publishing\s*(?:p\.)?\d*|a[fp]m\s*:\s*advanced (financial|performance) management|(?:answers to )?practice questions\s*[-–—]\s*section [ab]\s*:\s*section \d+|page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|(?:www\.|https?:\/\/)\S+|(?:watermark|sample copy|confidential|not for resale|for personal use only)|(?:printed (?:for|by)|licensed to|downloaded (?:by|from)|copyright ©|©\s*(?:acca|kaplan))\b.*|[-–—_=]{3,})$/i;
function grid(line: string) {
  if ((line.match(/\|/g) || []).length >= 2 || /\S\t\S.*\t/.test(line))
    return true;
  if (
    /\b(?:required|marks?|calculate|advise|evaluate|discuss|explain)\b/i.test(
      line,
    )
  )
    return false;
  if (
    /(?:[$£€]\s+){1,}[$£€]$/.test(line) ||
    /\d[\d,.%)]*\s+(?:[–—-]|not given|n\/a)$/i.test(line) ||
    /\d+\s+\d+\s+not given$/i.test(line)
  )
    return true;
  const cells = line.split(/\s+/),
    numeric = cells.filter((c) => /^(?:[$£€%()0-9,.\-–]+|20[XW]\d)$/i.test(c));
  return (
    numeric.length >= 2 &&
    (numeric.length >= cells.length * 0.45 ||
      /(?:\d|[–—-])\s+[$£€(]?\d[\d,.%)]*\s*$/.test(line))
  );
}

// Keep table evidence beside its narrative. Never infer a column from a PDF line break.
export function readingTurns(raw: string, who: string): Turn[] {
  const lines = raw
    .replace(/KAPL\s*\nAN PUBLISHING/gi, 'Kaplan Publishing')
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter((x) => x && !noise.test(x.replace(/\s+/g, ' ')));
  const skip = new Set<number>();
  for (let i = 0; i < lines.length; ) {
    if (!grid(lines[i])) {
      i++;
      continue;
    }
    const start = i;
    while (i < lines.length && grid(lines[i])) i++;
    if (
      i - start < 2 &&
      !lines[start].includes('|') &&
      !lines[start].includes('\t')
    )
      continue;
    for (let k = start; k < i; k++) skip.add(k);
    if (
      i < lines.length &&
      /^[^.!?]{1,70}\s+[$£€]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(lines[i])
    )
      skip.add(i++);
    if (/^notes?:$/i.test(lines[i] || '')) {
      for (let j = i + 1; j < lines.length && /^\d{1,2}$/.test(lines[j]); j++)
        skip.add(j);
    }
    for (let k = start - 1; k >= 0 && k >= start - 2; k--) {
      if (
        !/^(year\b|note\s+(?!that\b|the\b|\d)|pat\s+dividends|(?:[$£€]0*\s*){2,}|.*\|.*\||.*\t.*\t)/i.test(
          lines[k],
        )
      )
        break;
      skip.add(k);
    }
  }
  const table = lines.filter((_, i) => skip.has(i)).join('\n');
  const clean = lines.filter((_, i) => !skip.has(i)).join(' ');
  const rows: Turn[] = parts(clean).map((text) => ({ who, text }));
  if (table) {
    if (!rows.length)
      rows.push({
        who,
        text: 'This section contains a table. Check the original for the figures.',
      });
    rows[0].table = table;
  }
  return rows;
}

export function words(text: string) {
  return Array.from(text.matchAll(/\S+/g), (m) => ({
    value: m[0],
    at: m.index!,
  }));
}
const normal = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function locate(turns: Turn[], pos: number, query: string) {
  const target = words(query)
    .map((w) => normal(w.value))
    .filter(Boolean);
  if (!target.length) return;
  for (let n = 0; n < turns.length; n++) {
    const i = (pos + n) % turns.length;
    const tokens = words(turns[i].text).filter((w) => normal(w.value));
    const match = tokens.findIndex((_, k) =>
      target.every(
        (t, j) => tokens[k + j] && normal(tokens[k + j].value) === t,
      ),
    );
    if (match >= 0) return { i, at: tokens[match].at };
  }
}
export function examContext(source: Turn[], first: number, last: number) {
  const selected = source.slice(first, last + 1);
  const required = source
    .filter(
      (t) =>
        /^Requirement/.test(t.who) ||
        /\brequired\s*:|\b(?:advise|recommend|evaluate|calculate|discuss|assess|explain)\b.{1,280}\bmarks?\b/i.test(
          t.text,
        ),
    )
    .slice(-4);
  const tables = selected
    .filter((t) => t.table)
    .map((t) => t.who + '\n' + t.table)
    .join('\n')
    .slice(0, 1900);
  return JSON.stringify({
    opening: source[0]?.text,
    requirement: required.map((t) => t.text),
    focus: selected.map((t) => t.who + ' — ' + t.text),
    tables,
    previous: source[first - 1]?.text,
  });
}
