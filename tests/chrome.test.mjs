import assert from 'node:assert/strict'
import test from 'node:test'
import { detectViewport, edgeShift, fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { repairRegistration } from '../CapturePro/repair.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { makeChromeFeed } from './chrome-fixture.mjs'
import { makeEdgePair } from './edge-fixture.mjs'

const fallback = repairRegistration(registerOverlap, registerStretch)

function prepare({ width, height, frames }, reverse = false) {
  const keys = frames.map(img => fingerprint(width, height, img))
  const batch = matchSequence(reverse ? keys.slice().reverse() : keys, fallback)
  assert.equal(batch.reversed, reverse)
  const read = (i, start, end) => frames[i].subarray(start * width * 4, end * width * 4)
  const joins = protectEdges(keys, batch.joins, read, edgeShift)
  assert.ok(joins.every(Boolean))
  return { keys, joins, bounds: batch.bounds, read }
}

for (const dark of [false, true]) {
  test((dark ? 'dark' : 'light') + ' feed keeps only the first header and last dock unless outer cropping is requested', () => {
    const feed = makeChromeFeed({ dark })
    const { width, height, search, top, end, offsets, page } = feed
    const { keys, joins, bounds, read } = prepare(feed)
    const verified = { ...joins[2] }
    assert.equal(verified.shift, offsets[3] - offsets[2])
    assert.equal(verified.clear, true)
    assert.equal(joins.filter(j => j.raw).length, 4)

    const result = stripBars(keys, joins, bounds, { trimOuter: true })
    assert.deepEqual(result.joins[2], verified)
    assert.deepEqual(result.joins.map(j => !!j.review), [true, true, false, true, true])
    const slices = planSlices(height, result.joins, result)
    assert.equal(slices.length, offsets.length)
    for (const { index, start, end: stop } of slices) {
      if (index !== 3) assert.equal(start, index ? top : search, 'header cut in frame ' + index)
      if (index !== 2) assert.equal(stop, end, 'dock cut in frame ' + index)
    }
    // Independently reconstruct the expected visible content without the
    // UI. Take the third/fourth frame union once, regardless of seam choice.
    const actual = Buffer.concat(slices.map(s => read(s.index, s.start, s.end)))
    const expected = Buffer.concat([0, 1, 2, 4, 5].map(i => page.subarray(
      (offsets[i] + (i ? top : search)) * width * 4,
      (offsets[i === 2 ? 3 : i] + end) * width * 4)))
    assert.ok(actual.equals(expected), 'visible content changed or a toolbar survived')

    const standard = stripBars(keys, joins, bounds)
    assert.deepEqual(standard.joins, result.joins, 'outer cropping must not move any seam')
    const full = planSlices(height, standard.joins, standard)
    const pngRows = Buffer.concat(full.map(s => read(s.index, s.start, s.end)))
    assert.ok(pngRows.equals(Buffer.concat([read(0, 0, search), expected, read(5, end, height)])),
      'first clock, body, and last translucent dock must each appear exactly once')
  })
}

test('reverse input with duplicate first and last frames keeps one pair of outer bars', () => {
  const feed = makeChromeFeed()
  const { frames, height, end, top } = feed
  const { keys, joins, bounds, read } = prepare({ ...feed, frames: [frames[0], ...frames, frames.at(-1)] }, true)
  const bars = stripBars(keys, joins, bounds)
  const slices = planSlices(height, bars.joins, bars)
  assert.equal(slices.length, frames.length)
  const first = slices[0], last = slices.at(-1)
  assert.deepEqual(read(first.index, first.start, first.end), frames[0].subarray(0, end * feed.width * 4))
  assert.deepEqual(read(last.index, last.start, last.end), frames.at(-1).subarray(top * feed.width * 4))
  assert.equal(bars.joins.filter(j => j.barTrim && j.review).length, 4)
})

test('automatic trimming cannot replace an explicit crop or a manual request to keep both edges', () => {
  const feed = makeChromeFeed()
  const { keys, joins, bounds } = prepare(feed)
  joins[0] = { manual: true, cut: 674, shift: 574 }
  joins[4] = { manual: true, raw: true, review: true, cut: feed.height, shift: feed.height }
  const result = stripBars(keys, joins, bounds, { trimOuter: true })
  const slices = planSlices(feed.height, result.joins, result)
  assert.equal(slices[0].end, 674)
  assert.equal(slices[1].start, 100)
  assert.equal(slices[4].end, feed.height)
  assert.equal(slices[5].start, 0)
  assert.equal(result.joins[4].review, true)
})

test('a verified per-column seam survives automatic bar removal', () => {
  const pair = makeEdgePair('glass')
  const { keys, joins, bounds } = prepare(pair)
  assert.ok(joins[0].seam)
  const expected = { ...joins[0], seam: joins[0].seam.slice() }
  const result = stripBars(keys, joins, bounds, { trimOuter: true })
  assert.deepEqual(result.joins[0], expected)
})

for (const mode of ['gap', 'glass-gap']) {
  test(mode + ': a panel covering one side must not cut away either exposed label', () => {
    const pair = makeEdgePair(mode)
    const { keys, joins, bounds } = prepare(pair)
    const bars = stripBars(keys, joins, bounds, { trimOuter: true })
    assert.deepEqual(planSlices(pair.height, bars.joins, bars), [
      { index: 0, start: 0, end: pair.height }, { index: 1, start: 0, end: pair.height }
    ])
    assert.ok(bars.joins[0].raw)
  })
}

test('automatic cuts do not cross a manual seam beside a duplicate frame', () => {
  const feed = makeChromeFeed()
  const { keys, bounds, joins } = prepare(feed)
  keys.splice(2, 0, keys[1])
  joins.splice(1, 0, { shift: 0, cut: 0 })
  joins[2] = { shift: 50, cut: 78, manual: true }
  const bars = stripBars(keys, joins, bounds, { trimOuter: true })
  const slices = planSlices(feed.height, bars.joins, bars)
  assert.deepEqual(slices[1], { index: 2, start: 0, end: 78 })
  assert.equal(slices[2].start, 28)
  assert.equal(slices[0].end, feed.end)
})

test('trimming gaps and cropping the outer bars are independent and leave the input plan intact', () => {
  const feed = makeChromeFeed()
  const { keys, bounds, joins } = prepare(feed)
  const original = structuredClone(joins)
  for (const trimOuter of [false, true]) {
    const bars = stripBars(keys, joins, bounds, { trimOuter })
    const raw = stripBars(keys, joins, bounds, { trimOuter, trimGaps: false })
    assert.equal(bars.joins.filter(j => j.barTrim && j.review && !j.raw).length, 4)
    assert.deepEqual(raw.joins, original)
    for (const plan of [bars, raw]) {
      assert.equal(plan.top, trimOuter ? feed.search : 0)
      assert.equal(plan.end, trimOuter ? feed.end : feed.height)
    }
  }
  assert.deepEqual(joins, original)
  const untrimmed = planSlices(feed.height, joins)
  assert.deepEqual(untrimmed[0], { index: 0, start: 0, end: feed.height })
  assert.equal(untrimmed.at(-1).end, feed.height)
})

test('uniform margins without fixed controls are not proof of a toolbar', () => {
  const { width, height, page, offsets } = makeChromeFeed()
  const keys = offsets.map(offset => {
    const img = page.slice(offset * width * 4, (offset + height) * width * 4)
    img.fill(255, 0, 48 * width * 4)
    img.fill(255, (height - 50) * width * 4)
    return fingerprint(width, height, img)
  })
  const raw = keys.slice(1).map(() => ({ raw: true, review: true, cut: height, shift: height }))
  const result = stripBars(keys, raw, detectViewport(keys), { trimOuter: true })
  const slices = planSlices(height, result.joins, result)
  assert.deepEqual(slices, keys.map((_, index) => ({ index, start: 0, end: height })))
})
