import assert from 'node:assert/strict'
import test from 'node:test'
import { edgeShift, fingerprint, matchSequence } from '../CapturePro/matching.ts'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { repairRegistration } from '../CapturePro/repair.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { makeGapOffsetPair } from './gap-offset-fixture.mjs'

const fallback = repairRegistration(registerOverlap, registerStretch)

function measure({ frames, width, height }, { reverse = false, repair = false } = {}) {
  const keys = frames.map(frame => fingerprint(width, height, frame))
  const batch = matchSequence(reverse ? keys.slice().reverse() : keys, repair ? fallback : undefined)
  assert.equal(batch.reversed, reverse)
  const read = (i, from, to) => {
    assert.ok(from >= 0 && to > from && to <= height)
    return frames[i].subarray(from * width * 4, to * width * 4)
  }
  const [join] = protectEdges(keys, batch.joins, read, edgeShift)
  return { join, keys, bounds: batch.bounds }
}

// Synthetic screens reproduce the measured dimensions, offsets and shadow
// depth on the SE. No input image or expected shift comes from the matcher.
const large = { width: 1206, height: 2622, header: 407 / 2622, footer: 252 / 2622, tail: 61, exact: 29 }
for (const [label, options, expected] of [
  ['short gap', { ...large, gap: 14 }, 1977],
  ['tall gap', { ...large, gap: 91, seed: 9937 }, 2054],
  ['one missing row', { gap: 1 }, 637],
  ['dark cards', { width: 540, height: 1180, gap: 29, dark: true }, 918],
]) {
  test('a verified strip measures page motion while retaining both raw edges: ' + label, () => {
    const pair = makeGapOffsetPair(options)
    const { height, top, end, gap, exact } = pair
    const { join, keys, bounds } = measure(pair, { repair: height === 2622 })
    assert.equal(join.gapShift, expected)
    assert.equal(join.sharedRows, exact)
    assert.ok(join.review && join.raw && !join.clear)
    assert.equal(join.cut, height)
    assert.equal(join.shift, height)
    const [cropped] = stripBars(keys, [join], bounds).joins
    assert.equal(cropped.cut, end)
    assert.equal(cropped.cut - cropped.shift, top)
    assert.equal(cropped.gapShift - cropped.shift, gap)
    assert.ok(cropped.review && !cropped.clear)
    assert.deepEqual(stripBars(keys, [join], bounds, { trimGaps: false }).joins, [join])
  })
}

test('a verified gap can recover the order of two images when selected newest first', () => {
  const pair = makeGapOffsetPair()
  const { join } = measure(pair, { reverse: true, repair: true })
  assert.equal(join.gapShift, pair.shift)
  assert.ok(join.review && join.raw)
})

function unverified(pair) {
  for (const repair of [false, true]) {
    const { join } = measure(pair, { repair })
    assert.equal(join?.gapShift, undefined)
    assert.equal(join?.sharedRows, undefined)
    assert.ok(!join || (join.review && !join.clear), 'ambiguous evidence produced a cut')
  }
}

for (const i of [0, 1]) {
  test('the same textured strip elsewhere in image ' + (i + 1) + ' makes the offset ambiguous', () => {
    const pair = makeGapOffsetPair()
    const { width, frames, below } = pair
    frames[i].set(frames[0].subarray(below * width * 4), 431 * width * 4)
    unverified(pair)
  })
}

for (const channel of [0, 3]) {
  test('full-width comparison rejects a conflict missed by row fingerprints in channel ' + channel, () => {
    const pair = makeGapOffsetPair()
    const { width, height, below, frames } = pair
    for (let y = below; y < height; y++) {
      const p = y * width * 4 + channel
      frames[0][p] ^= channel === 3 ? 1 : 128
    }
    unverified(pair)
  })
}

test('left and right cards suggesting different offsets cannot establish a single scroll', () => {
  const pair = makeGapOffsetPair()
  const { frames: [, lower], shift, below, height, width } = pair
  const stride = 4 * width
  for (let z = below - shift; z < height - shift; z++) {
    const p = z * stride + stride / 2
    lower.copyWithin(p, p + 4 * stride, p + 4 * stride + stride / 2)
  }
  unverified(pair)
})

for (const kind of ['flat', 'horizontal rules', 'one tiny icon', 'three detailed rows']) {
  test('insufficient shared detail below the dock: ' + kind, () => {
    const pair = makeGapOffsetPair()
    const { frames: [a, b], width, height, below, shift } = pair
    for (let y = below; y < height; y++) {
      if (kind === 'three detailed rows' && y >= height - 3) continue
      for (let x = 0; x < width; x++) {
        if (kind === 'one tiny icon' && x >= 36 && x < 46) continue
        const p = (y * width + x) * 4
        const value = kind === 'horizontal rules' && y % 4 === 0 ? 11 : 205
        for (let c = 0; c < 3; c++) a[p + c] = b[p + c - shift * width * 4] = value
      }
    }
    unverified(pair)
  })
}

test('unrelated documents in the same fixed UI have no measurable gap offset', () => {
  const pair = makeGapOffsetPair()
  pair.frames[1] = makeGapOffsetPair({ seed: 987 }).frames[1]
  unverified(pair)
})

test('a shared banner below the dock cannot override conflicting motion at the margins', () => {
  const pair = makeGapOffsetPair()
  const { width, below, shift, frames } = pair
  frames[1] = makeGapOffsetPair({ seed: 987 }).frames[1]
  frames[1].set(frames[0].subarray(below * width * 4), (below - shift) * width * 4)
  unverified(pair)
})
