/** A share as a CSS percentage, at most three decimals: 0.5 → "50%", 5/9 → "55.556%". */
export function pct(share: number): string {
  return `${Math.round(share * 100_000) / 1000}%`;
}

/** The centre of a 3×3 grid cell (1–9, left to right, top to bottom), as CSS percentages. */
export function cellCentre(cell: number): { left: string; top: string } {
  const i = cell - 1;
  return { left: pct(((i % 3) + 0.5) / 3), top: pct((Math.floor(i / 3) + 0.5) / 3) };
}
