import assert from 'node:assert/strict'
import test from 'node:test'
import { makePair } from './distortion-fixture.mjs'
import { fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { repairBands, repairRegistration, locateTail } from '../CapturePro/repair.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'

const fallback = repairRegistration(registerOverlap, registerStretch)

function run(mode) {
  const { a, b, clean, bounds, width, height } = makePair(mode)
  const stride = width * 4
  const keys = [a, b].map(rgba => fingerprint(width, height, rgba))
  const batch = matchSequence(keys, fallback)
  const slices = planSlices(height, batch.joins)
  const read = (i, s, e) => [a, b][i].subarray(s * stride, e * stride)
  const fixes = repairBands(keys, batch.bounds, slices, batch.joins, read)
  const output = Buffer.concat(slices.flatMap(({ index, start, end }) => {
    const parts = []
    for (const patch of fixes.bands[index]) {
      assert.ok(patch.start >= start && patch.end <= end)
      parts.push(read(index, start, patch.start), patch.bytes)
      start = patch.end
    }
    return [...parts, read(index, start, end)]
  }))
  function compareBody() {
    assert.equal(output.length, clean.length)
    const top = bounds.top * stride
    const end = clean.length - (height - bounds.end) * stride
    assert.ok(output.subarray(top, end).equals(clean.subarray(top, end)))
    assert.ok(output.subarray(0, top).equals(a.subarray(0, top)))
    assert.ok(output.subarray(end).equals(b.subarray(bounds.end * stride)))
  }
  return { compareBody, fixes, join: batch.joins[0], output }
}

test('undamaged screenshots bypass repair without changing pixels', () => {
  const { compareBody, fixes } = run('clean')
  assert.deepEqual(fixes.bands, [[], []])
  compareBody()
})

test('opposite distorted columns recover from complementary pixels', () => {
  const { compareBody, fixes, join } = run('mixed')
  assert.equal(join.method, 'strips')
  assert.equal(fixes.fused, 1)
  compareBody()
})

test('bounded sharpening reduces error on the shared blur without claiming exact recovery', () => {
  const { a, b, clean, width } = makePair('blur')
  const { output, join, fixes } = run('blur')
  assert.equal(fixes.enhanced, 1)
  const stride = width * 4
  let before = 0, after = 0
  for (let i = 440 * stride; i < 500 * stride; i++) {
    const original = i < join.cut * stride ? a[i] : b[i - join.shift * stride]
    before += Math.abs(clean[i] - original)
    after += Math.abs(clean[i] - output[i])
  }
  assert.ok(after > 0 && after < before)
})

test('repeated scanlines in two opposing stretch ramps are removed only once', () => {
  const { compareBody, fixes, join } = run('stretch')
  assert.equal(join.method, 'stretch')
  assert.equal(fixes.corrected, 1)
  compareBody()
})

test('ambiguous two-dimensional wave stays unconfirmed', () => {
  const { fixes, join } = run('wave')
  assert.ok(join === null || join.review)
  assert.deepEqual(fixes.bands, [[], []])
})

test('a dim strip supplies detail without making an occluded gap disappear', () => {
  const { a, b, width, height, bounds } = makePair()
  const stride = width * 4, scroll = 540
  const first = bounds.top + scroll
  for (let y = first; y < height; y++) {
    for (let i = y * stride; i < (y + 1) * stride; i++) {
      if (i % 4 === 3) continue
      const source = i - scroll * stride
      a[i] = 255 - Math.round((255 - b[source]) * 0.28)
      b[source] = 255 - Math.round((255 - b[source]) * 0.58)
    }
  }
  const keys = [a, b].map(p => fingerprint(width, height, p))
  assert.equal(locateTail(...keys, bounds), scroll)
  const joins = [{ cut: bounds.end, shift: bounds.end - bounds.top, review: true }]
  const slices = planSlices(height, joins)
  const fixes = repairBands(keys, bounds, slices, joins, (i, s, e) => [a, b][i].subarray(s * stride, e * stride))
  assert.equal(joins[0].review, true)
  assert.equal(fixes.enhanced, 1)
  const [patch] = fixes.bands[1]
  assert.equal(patch.start, bounds.top)
  assert.equal(patch.bytes.length, (patch.end - patch.start) * stride)
  assert.ok(patch.bytes.some((v, i) => v < b[patch.start * stride + i]))
  assert.ok(patch.bytes.every((v, i) => i % 4 !== 3 || v === 255))
})
