export type Turn = { who: string; text: string };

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
      const text = t.text.toLowerCase();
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
    source.length - 1,
  ]);
  for (let n = 2; n <= 10; n++) indices.add(index + n);
  let text = '';
  for (const i of indices) {
    const turn = source[i];
    if (!turn) continue;
    text += '[' + turn.who + ', passage ' + (i + 1) + '] ' + turn.text + '\n';
    if (text.length >= 6800) break;
  }
  return text.slice(0, 6800);
}
