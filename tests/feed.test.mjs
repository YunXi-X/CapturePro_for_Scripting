import assert from 'node:assert/strict'
import test from 'node:test'
import { fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { repairBands, repairRegistration } from '../CapturePro/repair.ts'
import { makeFeed } from './feed-fixture.mjs'

const fallback = repairRegistration(registerOverlap, registerStretch)

function batch(options) {
  const { width, height, frames, ...truth } = makeFeed(options)
  const keys = frames.map(frame => fingerprint(width, height, frame))
  return { keys, height, ...truth }
}

function checkFeed({ keys, height, offsets, shifts, overlaps, top, end, icons, tabs }, reverse) {
  const { joins, reversed, bounds } = matchSequence(reverse ? keys.slice().reverse() : keys, fallback)
  assert.equal(reversed, reverse)
  assert.equal(joins.length, shifts.length)
  assert.ok(joins.every(join => join !== null), 'the fixed controls should at least support a provisional crop')
  const slices = planSlices(height, joins)
  assert.ok(Math.abs(bounds.end - end) <= 2, 'locate the translucent backing above the dock icons')
  assert.equal(slices.length, keys.length)
  assert.equal(slices[0].start, 0)
  assert.equal(slices.at(-1).end, height)
  for (const [i, join] of joins.entries()) {
    const label = 'pair ' + (i + 1) + '–' + (i + 2) + ', clear overlap ' + overlaps[i] + 'px'
    const upper = slices[i].end, lower = slices[i + 1].start
    if (overlaps[i] < 0) {
      assert.equal(join.review, true, label + ' requires review')
      // Padding around the fixed controls may survive the provisional crop.
      assert.ok(upper <= icons, label + ' kept a dock icon')
      assert.ok(lower >= tabs, label + ' kept a pinned tab')
      continue
    }
    assert.ok(!join.review, label + ' should be matched')
    assert.equal(join.shift, shifts[i], label)
    assert.equal(offsets[i] + upper, offsets[i + 1] + lower, label + ' lost or repeated page rows')
    assert.ok(upper <= end, label + ' cut through the translucent dock')
    assert.ok(lower >= top, label + ' cut through the sticky header')
  }
}

test('six card screens with two short overlaps, a pinned header and a raised dock', () => {
  const feed = batch()
  checkFeed(feed, false)
  checkFeed(feed, true)
})

test('dark three-column cards at a different aspect ratio and toolbar height', () => {
  checkFeed(batch({
    width: 540, height: 1080, dark: true, columns: 3, seed: 340,
    topRatio: .183, bottomRatio: .113,
  }), false)
})

test('the six-frame sample uses unmodified source pixels without model calls', () => {
  const feed = batch({ width: 540, height: 1080, dark: true, columns: 3, seed: 340,
    topRatio: .183, bottomRatio: .113, overlaps: [.25, .065, .18, .05, .20] })
  checkFeed(feed, false)
  const { bounds, joins } = matchSequence(feed.keys, fallback)
  assert.ok(joins.every(j => j.clear))
  const slices = planSlices(feed.height, joins)
  assert.equal(slices.reduce((n, s) => n + s.end - s.start, 0), 4076)
  const unexpected = () => assert.fail('verified seams should not require patch reads or inference')
  repairBands(feed.keys, bounds, slices, joins, unexpected, unexpected)
})

test('a missing screen in the middle does not disturb later single-column cards', () => {
  checkFeed(batch({
    width: 744, height: 1133, columns: 1, seed: 67,
    searchRatio: .08, topRatio: .14, bottomRatio: .078,
    overlaps: [.30, .20, -.25, .30, .09],
  }), false)
})

test('matching through the narrow transparent strip below the dock cannot bridge a gap', () => {
  // At these scroll distances the offset can be recovered exactly from the
  // bottom sliver, but using it as the seam would preserve the entire dock.
  checkFeed(batch({
    width: 540, height: 1080, dark: true, columns: 3, seed: 340,
    topRatio: .183, bottomRatio: .113,
    overlaps: [.18, -.02, .18, -.03, -.01],
  }), false)
})
