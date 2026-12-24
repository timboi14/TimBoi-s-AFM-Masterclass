import { words } from './spoken-text';

// Gemini returns audio without word boundaries. Estimate them from voiced time,
// snapping plausible phrase breaks to real pauses. All offsets use media time.
export function wordFractions(text: string) {
  const tokens = words(text);
  let sum = 0;
  const starts = tokens.map(({ value }) => {
    const start = sum;
    const letters = value.replace(/[^\p{L}\p{N}]/gu, '');
    const syllables = letters.match(/[aeiouy]+/gi)?.length || 1;
    sum += /\d/.test(value)
      ? 1.2 + letters.length * 0.6 + Number(/[%$£]/.test(value))
      : /^[A-Z]{2,5}$/.test(letters)
        ? letters.length * 0.95
        : 0.5 +
          Math.min(6, syllables) * 0.56 +
          Math.min(13, letters.length) * 0.085;
    return start;
  });
  return starts.map((n) => n / sum);
}
export async function alignWords(
  blob: Blob,
  text: string,
  bars: number[] = [],
) {
  const estimates = wordFractions(text);
  if (!blob.type.includes('wav') || blob.size < 46) return estimates;
  const data = new DataView(await blob.arrayBuffer());
  if (data.getUint32(0) !== 0x52494646 || data.getUint16(34, true) !== 16)
    return estimates;
  const rate = data.getUint32(24, true),
    channels = data.getUint16(22, true);
  if (!rate || !channels) return estimates;
  let at = 12;
  while (at + 8 < data.byteLength && data.getUint32(at) !== 0x64617461) {
    const size = data.getUint32(at + 4, true);
    at += 8 + size + (size % 2);
  }
  at += 8;
  const step = Math.max(2, Math.round(rate * 0.012) * channels * 2);
  const energy: number[] = [];
  for (let i = at; i + step <= data.byteLength; i += step) {
    let peak = 0;
    for (let j = i; j < i + step; j += channels * 6)
      peak = Math.max(peak, Math.abs(data.getInt16(j, true)));
    energy.push(peak);
  }
  if (!energy.length) return estimates;
  const maximum = energy.reduce((a, b) => Math.max(a, b), 1);
  for (let i = 0; i < 60; i++) {
    const slice = energy.slice(
      Math.floor((i * energy.length) / 60),
      Math.floor(((i + 1) * energy.length) / 60),
    );
    const mean = slice.reduce((a, b) => a + b, 0) / (slice.length || 1);
    bars.push(Math.min(100, 7 + 135 * Math.sqrt(mean / maximum)));
  }
  const threshold = Math.max(
    100,
    energy.reduce((a, b) => Math.max(a, b), 0) * 0.026,
  );
  const speech: number[] = [];
  energy.forEach((peak, i) => {
    if (peak > threshold) speech.push(i);
  });
  if (speech.length < estimates.length) return estimates;
  const tokens = words(text);
  let previous = -1;
  return estimates.map((fraction, i) => {
    if (!i) return 0;
    const center = Math.floor(fraction * speech.length);
    const radius = Math.min(
      Math.floor((speech.length / tokens.length) * 0.48),
      18,
    );
    let best = center,
      cost = 0;
    for (
      let k = Math.max(previous + 1, 1, center - radius);
      k <= Math.min(center + radius, speech.length - 1);
      k++
    ) {
      const gap = speech[k] - speech[k - 1] - 1;
      const score =
        Math.min(gap, 12) * (/[.,;:?!]$/.test(tokens[i - 1].value) ? 2 : 1) -
        Math.abs(k - center);
      if (score > cost) {
        best = k;
        cost = score;
      }
    }
    previous = Math.min(Math.max(previous + 1, best), speech.length - 1);
    return speech[previous] / energy.length;
  });
}
