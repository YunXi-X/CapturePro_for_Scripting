import { makeNarrowPair } from './narrow-fixture.mjs'

// The header covers the top of the second view. The dock in the first
// covers the same page rows in the middle, but leaves both sides exposed.
// The two cards below the dock carry independent, moving color patterns.
export function makeGapOffsetPair({
  width = 390, height = 844, gap = 14, seed = 8711, dark = false,
  header = .145, footer = .102, tail = 24, exact = 12,
} = {}) {
  const pair = makeNarrowPair({
    width, height, seed, dark, header, footer, overlap: -gap,
    exposed: tail / height, blank: true,
  })
  const { page, frames: [upper, lower], shift, top, end, below } = pair
  if (gap <= 0 || gap > below - end || exact > tail || exact <= 0) throw new Error('Invalid gap geometry')
  const inset = Math.round(width * .05), stride = width * 4
  const random = n => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 8) % n
  const pitch = Math.max(4, Math.round(width / 58))
  for (let y = end; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = stride * y + x * 4
      const side = x < inset || x >= width - inset
      // Distinct marks in the exposed margins let us check preservation of
      // content overlooked by a full-width cut. Never draw on the dock itself.
      if (side || (y >= below && (x + (x < width / 2 ? 0 : 2)) % pitch < pitch / 3)) {
        page[p] = 15 + random(211)
        page[p + 1] = 25 + random(196)
        page[p + 2] = 35 + random(180)
      }
      if (!side && y < below) continue
      if (y - shift >= top) lower.set(page.subarray(p, p + 4), p - shift * stride)
      upper.set(page.subarray(p, p + 4), p)
      // Simulate a weak dock shadow followed by a shorter exact strip.
      if (y >= below && y < height - exact) {
        upper[p] = upper[p] >= 3 ? upper[p] - 3 : upper[p] + 3
      }
    }
  }
  return { ...pair, gap, exact, inset }
}
