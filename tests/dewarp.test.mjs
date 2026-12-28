import assert from 'node:assert/strict'
import test from 'node:test'
import { detectViewport, fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { tryDewarp } from '../CapturePro/dewarp.ts'
import { fitWarps, repairBands, repairRegistration } from '../CapturePro/repair.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { makePair } from './distortion-fixture.mjs'

function setup(pair, reverse = false) {
  const { a, b, width, height } = pair
  const frames = reverse ? [b, a] : [a, b]
  const keys = frames.map(image => fingerprint(width, height, image))
  const read = (side, start, end) => {
    assert.ok(start >= 0 && start < end && end <= height)
    assert.ok((end - start) * width <= 600000)
    return frames[side].subarray(start * width * 4, end * width * 4)
  }
  return { keys, read, area: detectViewport(keys) }
}

function check(pair, knownBounds) {
  const { a, b, clean, width, shift } = pair
  const { keys, read, area } = setup(pair)
  const patch = tryDewarp(...keys, knownBounds ?? area, read)
  assert.ok(patch)
  assert.equal(patch.shift, shift)
  const { bytes, start, end, cut } = patch
  const stride = width * 4
  assert.equal(bytes.length, (end - start) * stride)
  assert.ok(cut > start + shift && cut < end + shift)
  // Compare against a splice at the very same (correct) displacement and
  // cut. Neither image used for estimation contains the original article.
  let before = 0, after = 0
  for (let j = 0; j < bytes.length; j++) {
    const i = (start + shift) * stride + j
    const raw = i < cut * stride ? a[i] : b[i - shift * stride]
    if (j % 4 === 3) assert.equal(bytes[j], 255)
    before += Math.abs(raw - clean[i])
    after += Math.abs(bytes[j] - clean[i])
  }
  assert.ok(before > 0 && after < 0.5 * before, `RGB absolute error ${before} → ${after}`)
  assert.deepEqual(bytes.subarray(0, stride), read(0, start + shift, start + shift + 1))
  assert.deepEqual(bytes.subarray(-stride), read(1, end - 1, end))
}

test('opposing waves improve with both inferred and supplied toolbar bounds', () => {
  const pair = makePair('wave')
  const a = pair.a.slice(), b = pair.b.slice()
  check(pair)
  check(pair, pair.bounds)
  assert.deepEqual(pair.a, a)
  assert.deepEqual(pair.b, b)
})

test('experimental plan preserves review and manual alignment when disabled', () => {
  const pair = makePair('wave')
  const { keys, read } = setup(pair)
  const fallback = repairRegistration(registerOverlap, registerStretch)
  const { joins, bounds } = matchSequence(keys, fallback)
  const original = joins.map(j => ({ ...j }))
  assert.equal(original[0].review, true)
  const aligned = fitWarps(keys, bounds, joins, read, tryDewarp)
  assert.deepEqual(joins, original)
  const [join] = aligned
  assert.equal(join.method, 'wave')
  assert.equal(join.shift, pair.shift)
  const slices = planSlices(pair.height, aligned)
  const fixes = repairBands(keys, bounds, slices, aligned, read)
  assert.equal(fixes.warped, 1)
  const [[first], [last]] = fixes.bands
  assert.equal(first.start, join.warp.start + join.shift)
  assert.equal(first.end, join.cut)
  assert.equal(last.start, join.cut - join.shift)
  assert.equal(last.end, join.warp.end)
  const merged = Buffer.concat([first.bytes, last.bytes])
  assert.ok(merged.equals(join.warp.bytes))
  const manual = [{ shift: 200, cut: 360, manual: true }]
  assert.deepEqual(fitWarps(keys, bounds, manual, () => assert.fail('manual seam'), tryDewarp), manual)
})

test('mirrored dark content at a different displacement', () => {
  const pair = makePair('wave')
  const stride = pair.width * 4, extra = 23
  for (const frame of [pair.a, pair.b, pair.clean]) {
    const pixels = new Uint32Array(frame.buffer)
    for (let i = 0; i < pixels.length; i += pair.width) pixels.subarray(i, i + pair.width).reverse()
    for (let i = 0; i < frame.length; i++) if (i % 4 !== 3) frame[i] = 255 - frame[i]
  }
  function pad(bytes, offset) {
    const output = new Uint8Array(bytes.length + extra * stride)
    output.set(bytes, offset * stride)
    return output
  }
  pair.a = pad(pair.a, extra)
  pair.b = pad(pair.b, 0)
  pair.clean = pad(pad(pair.clean, extra), 0)
  pair.height += extra
  pair.shift += extra
  check(pair, { top: pair.bounds.top, end: pair.bounds.end + extra })
})

test('rejects other distortion types and the wrong image order', () => {
  for (const mode of ['clean', 'blur', 'stretch', 'mixed', 'wave']) {
    const { keys, read, area } = setup(makePair(mode), mode === 'wave')
    assert.equal(tryDewarp(...keys, area, read), null, mode)
  }
})

test('no patch when the proposed join disagrees or its pixels are incomplete', () => {
  const { keys, read, area } = setup(makePair('wave'))
  assert.equal(tryDewarp(...keys, area, () => new Uint8Array()), null)
  const damaged = (side, s, e) => {
    const data = read(side, s, e).slice()
    if (side) data.fill(0, Math.floor(data.length * 0.48), Math.floor(data.length * 0.52))
    return data
  }
  assert.equal(tryDewarp(...keys, area, damaged), null)
  const oversized = keys.map(key => ({ ...key, width: 4096 }))
  assert.equal(tryDewarp(...oversized, area, () => assert.fail('unbounded read')), null)
})
