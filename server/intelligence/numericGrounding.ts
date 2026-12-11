/**
 * Numeric grounding for LLM text ("no fake numbers").
 *
 * An AI narrative may only quote price-like numbers that exist in the data the engine gave it.
 * A number counts as price-like when it is written with a "$" in front, or when it is above 100 and
 * is not a percentage. Small integers (periods, counts, %-values, timeframes) are not checked: they
 * are too ambiguous to judge and are not what makes a fabricated trade plan dangerous.
 */

const NUM_RE = /(\$\s?)?(\d[\d.,]*\d|\d)(\s?[kK]\b)?(\s?%)?/g;

/** All plausible readings of a written number (handles 83,509.03 · 83.509,03 · 83.509 · 1,25 · 83.5k). */
export function readNumberVariants(raw: string, kSuffix = false): number[] {
  const out = new Set<number>();
  const push = (s: string) => {
    const v = Number(s);
    if (Number.isFinite(v)) out.add(kSuffix ? v * 1000 : v);
  };
  const hasDot = raw.includes('.');
  const hasComma = raw.includes(',');
  if (hasDot && hasComma) {
    const lastDot = raw.lastIndexOf('.');
    const lastComma = raw.lastIndexOf(',');
    if (lastDot > lastComma) push(raw.replace(/,/g, ''));
    else push(raw.replace(/\./g, '').replace(',', '.'));
  } else if (hasComma) {
    push(raw.replace(/,/g, '')); // thousands
    if ((raw.match(/,/g) || []).length === 1) push(raw.replace(',', '.')); // decimal comma
  } else if (hasDot) {
    if ((raw.match(/\./g) || []).length === 1) push(raw); // decimal dot
    push(raw.replace(/\./g, '')); // thousands dot (TR)
  } else {
    push(raw);
  }
  return [...out];
}

/** Every number that appears in the reference data (prompt text or JSON snapshot). */
export function collectReferenceNumbers(source: string): number[] {
  const refs: number[] = [];
  for (const m of source.matchAll(NUM_RE)) {
    refs.push(...readNumberVariants(m[2], Boolean(m[3])));
  }
  return refs;
}

export interface GroundingResult {
  ok: boolean;
  /** Price-like numbers in the text that match nothing in the reference data (as written). */
  ungrounded: string[];
}

/**
 * Checks price-like numbers in `text` against `references`. A number is grounded when some
 * reference is within `relTol` (default 0.6 %) — enough for rounding, not for inventing a level.
 */
export function checkNumericGrounding(text: string, references: number[], relTol = 0.006): GroundingResult {
  const ungrounded: string[] = [];
  for (const m of text.matchAll(NUM_RE)) {
    const dollar = Boolean(m[1]);
    const isPct = Boolean(m[4]) || text.slice(Math.max(0, (m.index ?? 0) - 1), m.index ?? 0) === '%';
    if (isPct) continue;
    const variants = readNumberVariants(m[2], Boolean(m[3]));
    if (variants.length === 0) continue;
    const priceLike = dollar || variants.every((v) => v > 100);
    if (!priceLike) continue;
    // Years and similar calendar numbers are not prices
    if (!dollar && variants.some((v) => Number.isInteger(v) && v >= 1990 && v <= 2100) && !m[2].match(/[.,]/)) continue;
    const grounded = variants.some((v) =>
      references.some((r) => (r === 0 ? Math.abs(v) < 1e-12 : Math.abs(v - r) / Math.abs(r) <= relTol))
    );
    if (!grounded) ungrounded.push(m[0].trim());
  }
  return { ok: ungrounded.length === 0, ungrounded: [...new Set(ungrounded)].slice(0, 8) };
}
