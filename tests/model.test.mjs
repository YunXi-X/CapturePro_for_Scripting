import assert from 'node:assert/strict'
import test from 'node:test'
import { makePair } from './distortion-fixture.mjs'
import { fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { fitWarps, repairBands, repairRegistration } from '../CapturePro/repair.ts'
import { tryDewarp } from '../CapturePro/dewarp.ts'
import { createBandModel, softMargin } from '../CapturePro/model.ts'
import { repairWeights } from '../CapturePro/weights.ts'
import { createCNN } from '../CapturePro/cnn.ts'
import { cnnWeights } from '../CapturePro/cnnWeights.ts'

const fallback = repairRegistration(registerOverlap, registerStretch)
const model = createBandModel(repairWeights)
const cnn = createCNN(cnnWeights, softMargin)

function evaluate(pair, experiment, gap = false, network = model) {
  const { a, b, width, height } = pair
  const stride = width * 4
  const keys = [a, b].map(p => fingerprint(width, height, p))
  const read = (i, s, e) => [a, b][i].subarray(s * stride, e * stride)
  const batch = gap ? {
    bounds: pair.bounds,
    joins: [{ shift: pair.bounds.end - pair.bounds.top, cut: pair.bounds.end, review: true }]
  } : matchSequence(keys, fallback)
  const joins = experiment ? fitWarps(keys, batch.bounds, batch.joins, read, tryDewarp) : batch.joins
  const slices = planSlices(height, joins)
  const fixes = repairBands(keys, batch.bounds, slices, joins, read, experiment ? network : undefined)
  const pixels = Buffer.concat(slices.flatMap(({ index, start, end }) => {
    const parts = []
    for (const band of fixes.bands[index]) {
      assert.ok(start <= band.start && band.start < band.end && band.end <= end)
      parts.push(read(index, start, band.start), band.bytes)
      start = band.end
    }
    return [...parts, read(index, start, end)]
  }))
  return { fixes, pixels, join: joins[0] }
}

function mae(a, b) {
  assert.equal(a.length, b.length)
  let error = 0
  for (let i = 0; i < a.length; i++) {
    if (i % 4 !== 3) error += Math.abs(a[i] - b[i])
  }
  return error / (a.length * 0.75)
}

test('ML reduces shared blur versus the existing repair on unseen light and dark glyphs', t => {
  const pair = makePair('blur')
  const stride = 4 * pair.width
  const middle = bytes => bytes.subarray(pair.shared.start * stride, pair.shared.end * stride)
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      for (const frame of [pair.a, pair.b, pair.clean]) {
        for (let i = 0; i < frame.length; i++) if (i % 4 !== 3) frame[i] = 255 - frame[i]
      }
    }
    const a = pair.a.slice(), b = pair.b.slice()
    const baseline = evaluate(pair, false), result = evaluate(pair, true), conv = evaluate(pair, true, false, cnn)
    assert.deepEqual(pair.a, a)
    assert.deepEqual(pair.b, b)
    assert.equal(result.pixels.length, pair.clean.length)
    assert.equal(result.fixes.inferred, 1)
    assert.deepEqual(result.join, baseline.join)
    const ref = middle(pair.clean)
    const before = mae(middle(baseline.pixels), ref), after = mae(middle(result.pixels), ref)
    const convError = mae(middle(conv.pixels), ref)
    t.diagnostic(`${theme} RGB MAE regular ${before.toFixed(2)}, MLP ${after.toFixed(2)}, CNN ${convError.toFixed(2)}`)
    assert.equal(conv.fixes.inferred, 1)
    assert.deepEqual(conv.join, baseline.join)
    assert.ok(convError > 0 && convError < after * 0.9)
    assert.ok(conv.pixels.subarray(0, 430 * stride).equals(baseline.pixels.subarray(0, 430 * stride)))
    assert.ok(conv.pixels.subarray(510 * stride).equals(baseline.pixels.subarray(510 * stride)))
    assert.ok(after > 0 && after < before * 0.8)
    assert.ok(result.pixels.subarray(0, 430 * stride).equals(baseline.pixels.subarray(0, 430 * stride)))
    assert.ok(result.pixels.subarray(510 * stride).equals(baseline.pixels.subarray(510 * stride)))
  }
})

test('the synthetic strong blur sample aligns and exercises both restoration models', () => {
  const pair = makePair('strong')
  const { shared, width, shift, clean } = pair
  const region = image => image.subarray(shared.start * width * 4, shared.end * width * 4)
  const baseline = evaluate(pair, false)
  const error = result => mae(region(result.pixels), region(clean))
  assert.equal(baseline.join.shift, shift)
  for (const network of [model, cnn]) {
    const result = evaluate(pair, true, false, network)
    assert.deepEqual(result.join, baseline.join)
    assert.equal(result.fixes.inferred, 1)
    assert.equal(result.pixels.length, clean.length)
    assert.ok(error(result) < error(baseline))
  }
})

test('a dim, blurred tail can be enhanced but its gap remains unconfirmed', () => {
  const pair = makePair('clean')
  const { width, height, a, b, bounds } = pair
  const stride = 4 * width, scroll = 540
  const original = b.slice()
  for (let y = bounds.top; y < height - scroll; y++) {
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 3; k++) {
        const p = y * stride + x * 4 + k
        let sum = 0
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const col = Math.max(0, Math.min(width - 1, x + dx))
          sum += 255 - original[Math.max(bounds.top, y + dy) * stride + 4 * col + k]
        }
        a[p + scroll * stride] = 255 - Math.round(0.32 * sum / 9)
        b[p] = 255 - Math.round(0.65 * sum / 9)
      }
    }
  }
  const baseline = evaluate(pair, false, true), result = evaluate(pair, true, true)
  assert.equal(result.fixes.inferred, 1)
  assert.equal(result.join.review, true)
  assert.equal(result.fixes.warped, 0)
  assert.equal(result.pixels.length, baseline.pixels.length)
  const region = arr => arr.subarray(bounds.end * stride, (bounds.end + 30) * stride)
  const ref = original.subarray(bounds.top * stride, (bounds.top + 30) * stride)
  assert.ok(mae(region(result.pixels), ref) < mae(region(baseline.pixels), ref))
})

test('preserve already correct pixels, complementary donors and proven stretch repairs', () => {
  for (const mode of ['clean', 'mixed', 'stretch']) {
    const pair = makePair(mode)
    const baseline = evaluate(pair, false), result = evaluate(pair, true)
    assert.equal(result.fixes.inferred, 0)
    assert.equal(result.fixes.warped, 0)
    assert.deepEqual(result.pixels, baseline.pixels)
  }
})

test('model respects flat and sharp margins, alpha, mask and area limit', () => {
  const { a, width, height } = makePair('clean')
  const out = a.slice()
  assert.equal(model(a, out, width), false)
  assert.equal(model(a, out, width, new Uint8Array(width * height)), false)
  assert.deepEqual(out, a)
  const flat = new Uint8Array(256 * 4).fill(160)
  assert.equal(model(flat, flat.slice(), 16), false)
  const large = new Uint8Array(601 * 1000 * 4)
  assert.equal(model(large, large.slice(), 1000), false)
  const { b } = makePair('blur')
  for (let i = 3; i < b.length; i += 20) b[i] = 123
  const copy = b.slice()
  assert.equal(model(b, copy, width, new Uint8Array(width * height).fill(1)), true)
  for (let i = 0; i < b.length; i += 4) {
    assert.equal(b[i + 3], copy[i + 3])
    for (let c = i; c < i + 3; c++) assert.ok(Math.abs(b[c] - copy[c]) <= (b[i + 3] === 255 ? 60 : 0))
  }
})

test('zeroing the trained weights removes the learned contribution', () => {
  const { a, width, height } = makePair('blur')
  const copy = a.slice()
  const zero = createBandModel(new Float32Array(repairWeights.length))
  assert.equal(zero(a, copy, width, new Uint8Array(width * height).fill(1)), false)
  assert.deepEqual(copy, a)
})
