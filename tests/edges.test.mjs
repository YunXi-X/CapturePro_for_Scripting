import assert from 'node:assert/strict'
import test from 'node:test'
import { edgeShift, fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { outerEdges, protectEdges } from '../CapturePro/edges.ts'
import { fitWarps, repairBands, repairRegistration } from '../CapturePro/repair.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { makeEdgePair } from './edge-fixture.mjs'
import { makeFeed } from './feed-fixture.mjs'
import { makePair } from './distortion-fixture.mjs'

const fallback = repairRegistration(registerOverlap, registerStretch)
const noInference = () => assert.fail('a source-only splice must not run a repair model')

// Exercise the actual stitching plan. Compare the underlying RGBA pieces,
// before adding any UI or export markers at unconfirmed joins.
function render({ width, height, frames }, { reverse = false, trim = false, manual, onlySeams = false } = {}) {
  const stride = width * 4
  const images = reverse ? frames.slice().reverse() : frames.slice()
  const keys = images.map(img => fingerprint(width, height, img))
  const batch = matchSequence(keys, fallback)
  if (batch.reversed) {
    keys.reverse()
    images.reverse()
  }
  function read(i, start, end) {
    assert.ok(0 <= start && start < end && end <= height, 'valid source range')
    return images[i].subarray(start * stride, end * stride)
  }
  const base = manual ? fitWarps(keys, batch.bounds, [manual], read, noInference) : batch.joins
  const joins = protectEdges(keys, base, read, edgeShift)
  assert.ok(joins.every(Boolean), 'missing seam')
  const outer = trim ? outerEdges(keys, joins, batch.bounds, read) : undefined
  const slices = planSlices(height, joins, outer)
  const { bands } = repairBands(keys, batch.bounds, slices, joins, read, onlySeams ? undefined : noInference, onlySeams)
  const pieces = []
  for (const { index, start, end } of slices) {
    let pos = start
    for (const patch of bands[index]) {
      assert.ok(pos <= patch.start && patch.start < patch.end && patch.end <= end)
      if (patch.start > pos) pieces.push(read(index, pos, patch.start))
      pieces.push(patch.bytes)
      pos = patch.end
    }
    if (pos < end) pieces.push(read(index, pos, end))
  }
  return { pixels: Buffer.concat(pieces), joins }
}

function equalPixels(actual, expected) {
  assert.equal(actual.length, expected.length)
  if (!actual.equals(expected)) {
    assert.fail('unexpected RGBA byte at ' + actual.findIndex((byte, i) => byte !== expected[i]))
  }
}

// No clean reference exists for the outside controls. The entire shared
// region, however, must match the underlying page, including both labels.
function reference({ width, height, shift, a, b, clean }) {
  const stride = width * 4
  return Buffer.concat([
    a.subarray(0, shift * stride),
    clean.subarray(shift * stride, height * stride),
    b.subarray((height - shift) * stride),
  ])
}

for (const mode of ['split', 'glass']) for (const reverse of [false, true]) {
  const order = reverse ? 'newest first' : 'oldest first'
  test(mode + ': complementary controls preserve all shared pixels, ' + order, () => {
    const pair = makeEdgePair(mode)
    // Make alpha preservation observable for a pixel unique to each view.
    for (const [name, frame, offset] of [['onlyA', pair.a, 0], ['onlyB', pair.b, pair.shift]]) {
      const { x, z } = pair.markers[name]
      const p = 4 * ((pair.shift + z) * pair.width + x) + 3
      pair.clean[p] = frame[p - offset * pair.width * 4] = 191
    }
    const expected = reference(pair)
    for (const onlySeams of [false, true]) {
      const { joins, pixels } = render(pair, { reverse, onlySeams })
      assert.equal(joins[0].shift, pair.shift)
      assert.ok(!joins[0].review)
      equalPixels(pixels, expected)
    }
  })

  const gap = mode === 'glass' ? 'glass-gap' : 'gap'
  test(gap + ': a hidden intersection preserves both originals for review, ' + order, () => {
    const pair = makeEdgePair(gap)
    assert.ok(pair.visibility.includes(0))
    const expected = Buffer.concat([pair.a, pair.b])
    const { joins, pixels } = render(pair, { reverse })
    assert.equal(joins[0].review, true)
    equalPixels(pixels, expected)
  })
}

test('exact duplicates on either side of a split do not lose the seam', () => {
  const pair = makeEdgePair()
  const { a, b } = pair
  const expected = reference(pair)
  for (const frames of [[a, a, b], [a, b, b], [a, a, b, b]]) {
    equalPixels(render({ ...pair, frames }).pixels, expected)
  }
})

test('outer trimming preserves first-screen body before the sticky tabs and final rows below the dock', () => {
  const feed = makeFeed({ width: 540, height: 1080, dark: true, columns: 3, seed: 340,
    topRatio: .183, bottomRatio: .113, overlaps: [.25, .065, .18, .05, .20] })
  const { frames, width, height, search, end, shifts } = feed
  // Build from fixture geometry alone. Keep the first page to the start
  // of its dock, then continue from precisely the same page row.
  const expected = Buffer.concat(frames.map((img, i) => img.subarray(
    (i ? end - shifts[i - 1] : search) * width * 4, (i === frames.length - 1 ? height : end) * width * 4)))
  equalPixels(render(feed, { trim: true }).pixels, expected)
})

test('a narrow note outside the sampled columns prevents automatic duplicate removal', () => {
  const { width, height, a } = makePair()
  const marked = a.slice()
  for (let y = 311; y < 341; y++) {
    for (let x = 0; x < 10; x++) marked.set([170, 12, 57, 255], (y * width + x) * 4)
  }
  const frames = [marked, a]
  const expected = Buffer.concat(frames)
  const { joins, pixels } = render({ width, height, frames })
  assert.equal(joins[0].review, true)
  equalPixels(pixels, expected)
})

test('locked manual cuts preserve the chosen source and keep every page row exactly once', () => {
  const pair = makePair()
  const { a, b, width, shift } = pair
  // Distinguish which source supplied a row while the scroll remains fixed.
  const y = 470
  a.set([121, 12, 45, 255], y * width * 4)
  b.set([7, 158, 198, 255], (y - shift) * width * 4)
  for (const cut of [y - 1, y, y + 1]) {
    const manual = { cut, shift, manual: true }
    const expected = Buffer.concat([a.subarray(0, cut * width * 4), b.subarray((cut - shift) * width * 4)])
    const { pixels } = render({ ...pair, frames: [a, b] }, { manual })
    equalPixels(pixels, expected)
  }
})

test('a longer clear run below a floating button must not discard its unobstructed copy', () => {
  const pair = makePair()
  const frames = [pair.a, pair.b]
  for (const img of frames) {
    for (let y = 395; y < 433; y++) {
      for (let x = 65; x < 119; x++) img.set([24, 34, 51, 255], (y * pair.width + x) * 4)
    }
  }
  // Use the clean page only where both screens have body rows. The
  // lower button outside that overlap is visible in the original image.
  const { a, b, clean, bounds, shift, width } = pair
  const stride = width * 4
  const expected = Buffer.concat([
    a.subarray(0, (shift + bounds.top) * stride),
    clean.subarray((shift + bounds.top) * stride, bounds.end * stride),
    b.subarray((bounds.end - shift) * stride),
  ])
  equalPixels(render({ ...pair, frames }).pixels, expected)
})

test('a manual edit cannot silently remove the next unconfirmed seam and its marker', () => {
  assert.throws(() => planSlices(1000, [
    { cut: 1000, shift: 200, manual: true }, { cut: 800, shift: 700, review: true },
  ]), /未确认/)
})
