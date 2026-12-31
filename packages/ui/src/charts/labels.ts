/**
 * Moves label positions apart so neighbours are at least `gap` apart, keeping their order and staying between `top`
 * and `bottom`. Positions that already have room don't move. Returned in the order given.
 */
export function spreadLabels(
  ys: number[],
  { gap, top, bottom }: { gap: number; top: number; bottom: number },
): number[] {
  const order = ys.map((_, i) => i).sort((a, b) => ys[a]! - ys[b]! || a - b)
  const out = [...ys]
  let min = top
  for (const i of order) {
    out[i] = Math.max(out[i]!, min)
    min = out[i]! + gap
  }
  let max = bottom
  for (const i of order.reverse()) {
    out[i] = Math.min(out[i]!, max)
    max = out[i]! - gap
  }
  return out
}
