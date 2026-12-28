import assert from 'node:assert/strict'
import test from 'node:test'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { edgeShift, fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { repairRegistration } from '../CapturePro/repair.ts'
import { makeNarrowPair } from './narrow-fixture.mjs'

const fallback = repairRegistration(registerOverlap, registerStretch)

function stitch({ frames, width, height }, { reverse = false, trimOuter } = {}) {
  const stride = 4 * width
  const keys = frames.map(f => fingerprint(width, height, f))
  const batch = matchSequence(reverse ? keys.slice().reverse() : keys, fallback)
  assert.equal(batch.reversed, reverse)
  const read = (i, start, stop) => frames[i].subarray(start * stride, stop * stride)
  const checked = protectEdges(keys, batch.joins, read, edgeShift)
  assert.ok(checked[0], 'expected a match or an explicitly marked gap')
  const bars = stripBars(keys, checked, batch.bounds, { trimOuter })
  const slices = planSlices(height, bars.joins, bars)
  assert.equal(slices.length, 2)
  const data = Buffer.concat(slices.map(s => read(s.index, s.start, s.end)))
  return { join: bars.joins[0], slices, data }
}

test('default output preserves original outer bars for both an 8-row overlap and an 8-row gap', () => {
  for (const overlap of [8, -8]) {
    const pair = makeNarrowPair({ overlap })
    const { frames, top, end, shift, page, width } = pair
    const stride = width * 4
    const { join, data } = stitch(pair)
    if (overlap > 0) {
      assert.equal(join.narrowRows, overlap)
      assert.equal(join.shift, shift)
      assert.ok(data.equals(Buffer.concat([
        frames[0].subarray(0, top * stride),
        page.subarray(top * stride, (shift + end) * stride),
        frames[1].subarray(end * stride),
      ])))
    } else {
      assert.ok(join.review && join.barTrim)
      assert.ok(data.equals(Buffer.concat([
        frames[0].subarray(0, end * stride), frames[1].subarray(top * stride),
      ])))
    }
  }
})

test('a narrow overlap alone can establish reverse selection order', () => {
  const sample = makeNarrowPair({ width: 750, height: 1334, sparse: true, overlap: 26 })
  const { data, join } = stitch(sample, { reverse: true, trimOuter: true })
  assert.equal(join.shift, sample.shift)
  assert.ok(join.clear && join.narrowRows > 0)
  assert.ok(data.equals(sample.page.subarray(sample.top * sample.width * 4,
    (sample.shift + sample.end) * sample.width * 4)))
})

test('a sliver repeated elsewhere in the lower screenshot cannot identify the scroll', () => {
  const sample = makeNarrowPair({ blank: true })
  const { width, frames, below } = sample
  frames[1].set(frames[0].subarray(below * width * 4), 4 * width * 410)
  assert.ok(stitch(sample).join.review)
})

test('slight tint below the dock can locate a cut, but never changes the output pixels', () => {
  const sample = makeNarrowPair({ blank: true, overlap: 9 })
  const { frames, width, below, page, top, shift, end } = sample
  for (let p = below * width * 4; p < frames[0].length; p += 4) {
    frames[0][p] -= 3
    frames[0][p + 1] -= 2
  }
  const { join, data } = stitch(sample, { trimOuter: true })
  assert.equal(join.narrowRows, 9)
  assert.equal(join.shift, shift)
  assert.ok(data.equals(page.subarray(top * width * 4, (end + shift) * width * 4)))
})

test('a tiny color difference at the cut or an alpha difference below the dock still blocks automatic cutting', () => {
  for (const alpha of [false, true]) {
    const sample = makeNarrowPair({ blank: true })
    const { frames, width, below, height, end, overlap } = sample
    for (let y = alpha ? below : end - overlap; y < (alpha ? height : end); y++) {
      frames[0][4 * width * y + (alpha ? 3 : 0)]--
    }
    assert.ok(stitch(sample).join.review)
  }
})

for (const area of ['overlap', 'tail']) {
  test('full-width verification detects a conflict outside fingerprint columns in the ' + area, () => {
    const sample = makeNarrowPair()
    const { frames, width, height, below, end, overlap } = sample
    const start = area === 'tail' ? below : end - overlap
    for (let y = start; y < (area === 'tail' ? height : end); y++) {
      frames[0][4 * width * y] ^= 0xff
    }
    assert.ok(stitch(sample).join.review)
  })
}

test('repeating lines at multiple resolutions do not expand the dock into the page', () => {
  for (const [width, height] of [[390, 844], [540, 1080], [750, 1334], [900, 1980], [1206, 2622]]) {
    for (const params of [{ overlap: 9, blank: true }, { overlap: 26, sparse: true },
      { overlap: 16 }, { overlap: -12 }, { overlap: -14, blank: true }]) {
      const sample = makeNarrowPair({ width, height, ...params })
      const { join, slices, data } = stitch(sample, { trimOuter: true })
      const { page, top, end, shift, overlap } = sample
      assert.equal(slices[0].start, top)
      assert.equal(slices[1].end, end)
      if (overlap > 0) {
        assert.equal(join.shift, shift)
        assert.ok(join.clear)
        assert.ok(data.equals(page.subarray(top * width * 4, (shift + end) * width * 4)))
      } else {
        assert.ok(join.review)
        assert.equal(slices[0].end, end)
        assert.equal(slices[1].start, top)
      }
    }
  }
})

test('a glyph touching one edge of a fixed rule does not leave the other edge in the output', () => {
  const sizes = [[384, 812], [428, 926], [640, 1136], [480, 1000], [660, 1440]]
  for (let t = 0; t < 60; t++) {
    const [width, height] = sizes[t % sizes.length]
    for (const overlap of [6 + t % 21, -4 - t % 37]) {
      const pair = makeNarrowPair({
        width, height, overlap, columns: t % 3 + 1, blank: t % 4 < 2, dark: t % 2 === 1,
        header: .09 + .009 * (t % 12), footer: .083 + .011 * (t % 6),
        exposed: .022 + .004 * (t % 5), seed: 812337 + 11 * t,
      })
      const { top, end, shift, page } = pair
      const { join, data, slices } = stitch(pair, { trimOuter: true })
      assert.equal(slices[0].start, top)
      assert.equal(slices[1].end, end)
      if (overlap < 0) {
        assert.ok(join.review)
        assert.equal(slices[0].end, end)
        assert.equal(slices[1].start, top)
      } else {
        assert.ok(!join.review && join.shift === shift)
        assert.ok(data.equals(page.subarray(top * width * 4, (shift + end) * width * 4)))
      }
    }
  }
})

const three = { width: 540, height: 1080, columns: 3, dark: true, header: .179, footer: .127, exposed: .031 }
const article = { width: 750, height: 1334, columns: 1, header: .127, footer: .108, exposed: .022, seed: 963 }
for (const [label, options] of [
  ['two columns with only the tops of letters in common', { overlap: 8 }],
  ['three columns of solid card margins', { ...three, blank: true, seed: 734, overlap: 9 }],
  ['single-column article', { ...article, overlap: 16 }],
  ['sparse text below the dock and a title on just one side', { ...three, sparse: true, seed: 9, overlap: 18 }],
]) {
  test('narrow clear overlap: ' + label, () => {
    const pair = makeNarrowPair(options)
    const { width, page, top, end, shift } = pair
    const { join, slices, data } = stitch(pair, { trimOuter: true })
    assert.ok(!join.review && !join.manual, 'expected automatic alignment')
    assert.equal(join.shift, shift, 'must estimate the physical displacement exactly')
    assert.ok(slices[0].end <= end, 'a cut below the dock includes the dock')
    assert.ok(slices[1].start >= top, 'the sticky header is still visible')
    const expected = page.subarray(top * width * 4, (shift + end) * width * 4)
    assert.ok(data.equals(expected), 'visible text, spacing, or color differs from the continuous page')
  })
}

for (const options of [{ overlap: -8 }, { ...three, blank: true, seed: 734, overlap: -18 }]) {
  test('matching strip below the dock cannot hide a real gap of ' + -options.overlap + ' rows', () => {
    const pair = makeNarrowPair(options)
    const { frames, width, height, below, page, top, end, shift } = pair
    const stride = width * 4
    const footer = Buffer.from(frames[0].subarray(below * stride))
    assert.ok(footer.equals(frames[1].subarray((below - shift) * stride, (height - shift) * stride)))
    const { join, data } = stitch(pair, { trimOuter: true })
    assert.equal(join.review, true, 'the output must still carry a gap marker')
    const visible = Buffer.concat([0, shift].map(offset =>
      page.subarray((offset + top) * stride, (offset + end) * stride)))
    assert.ok(data.equals(visible), 'keep both visible sides without the overlay or fabricated rows')
  })
}
