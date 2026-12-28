import assert from 'node:assert/strict'
import test from 'node:test'
import { createCNN, createConvolution } from '../CapturePro/cnn.ts'
import { cnnWeights } from '../CapturePro/cnnWeights.ts'
import { softMargin } from '../CapturePro/model.ts'

const newModel = () => createCNN(cnnWeights, softMargin)
const packed = (w, h) => Float32Array.from({ length: w * h * 9 }, (_, i) => ((i * 37 + 11) % 256) / 127.5 - 1)

test('all output channels match the NumPy forward pass on the exported weights', () => {
  // Reference printed by tools/train-cnn.py after rounding parameters for export.
  const reference = [
    -0.04848503, -0.11146871, 0.07239412, 0.02735841, -0.02321114, -0.03090093,
    0.00042778, 0.07554454, 0.10715005, 0.08969144, -0.05724672, -0.0724332,
    0.06355903, -0.04099883, -0.03363233, 0.13219848, -0.06835742, -0.12421617,
    -0.01533369, -0.06108918, -0.00796018, 0.03081806, -0.01472712, 0.03538461,
    0.03069255, -0.03102695, -0.05717272, -0.03759995, -0.03678872, 0.04006887,
    0.02360967, 0.00098349, 0.01386095, 0.04445499, 0.04686104, 0.00650086
  ]
  assert.equal(cnnWeights.length, 10023)
  const actual = createConvolution(cnnWeights)(packed(8, 8), 8, 8).slice(0, 36)
  reference.forEach((v, i) => assert.ok(Math.abs(v - actual[i]) < 1e-6, 'output ' + i))
})

test('sparse convolution matches dense cells after a different tile reuses the buffers', () => {
  const convolve = createConvolution(cnnWeights)
  const w = 30, h = 18, input = packed(w, h)
  const demand = new Uint8Array((w - 6) * (h - 6))
  const dense = convolve(input, w, h).slice(0, demand.length * 9)
  // Poison intermediate values so missed dependencies cannot pass by chance.
  convolve(new Float32Array(input.length).fill(NaN), w, h)
  const selected = [0, 23, 113, 264, 287]
  for (const cell of selected) demand[cell] = 1
  const sparse = convolve(input, w, h, demand)
  for (const cell of selected) {
    const start = cell * 9
    assert.deepEqual(sparse.subarray(start, start + 9), dense.subarray(start, start + 9))
  }
})

function texture(w, h, seed = 2) {
  const bytes = new Uint8Array(w * h * 4).fill(255)
  for (let p = 0; p < bytes.length; p += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    bytes.fill(64 + (seed >>> 25), p, p + 3)
  }
  return bytes
}

test('odd right and bottom edges agree with a single tile across both boundaries', () => {
  const w = 77, h = 41, source = texture(w, h)
  const out = source.slice()
  assert.equal(newModel()(source, out, w, new Uint8Array(w * h).fill(1)), true)
  // Move the 72x36 tile junction inside a single crop. Keep 3x3 packing in
  // phase and leave room for both the 9px convolution halo and the Laplacian.
  const crop = new Uint8Array(23 * 23 * 4)
  for (let y = 18; y < h; y++) {
    crop.set(source.subarray((y * w + 54) * 4, (y + 1) * w * 4), (y - 18) * 23 * 4)
  }
  const ref = crop.slice()
  assert.equal(newModel()(crop, ref, 23, new Uint8Array(23 * 23).fill(1)), true)
  for (let y = 32; y < h; y++) {
    const end = (y + 1) * w * 4, refEnd = (y - 18 + 1) * 23 * 4
    assert.deepEqual(out.subarray(end - 36, end), ref.subarray(refEnd - 36, refEnd))
  }
  assert.notEqual(out.at(-4), source.at(-4))
})

test('cancelling after a tile leaves later rows untouched and the next sparse job clean', () => {
  const w = 77, h = 41, model = newModel()
  const first = texture(w, h, 7), partial = first.slice()
  const all = new Uint8Array(w * h).fill(1)
  const job = model.tiles(first, partial, w, all)
  assert.equal(job.next().done, false)
  job.return(false)
  assert.notDeepEqual(partial, first)
  assert.deepEqual(partial.subarray(36 * w * 4), first.subarray(36 * w * 4))
  const source = texture(w, h)
  for (let i = 0; i < w * h; i += 13) source[4 * i + 3] = 92
  const before = source.slice(), dense = source.slice(), out = source.slice()
  const mask = Uint8Array.from(all, (_, i) => Number(i % 91 === 0 || i % 179 === 0 || i === w * h - 1))
  assert.equal(newModel()(source, dense, w, all), true)
  assert.equal(model(source, out, w, mask), true)
  assert.deepEqual(source, before)
  for (let i = 0; i < source.length; i++) {
    const allowed = i % 4 !== 3 && mask[i >> 2] && source[i | 3] === 255
    assert.equal(out[i], allowed ? dense[i] : source[i])
    assert.ok(Math.abs(out[i] - source[i]) <= 60)
  }
})

test('a partial last cell respects the detected margin and flat interior pixels', () => {
  const w = 19, h = 17, src = texture(w, h)
  for (let y = 1; y < 8; y++) {
    for (let x = 3; x < 11; x++) src.fill(113, 4 * (y * w + x), 4 * (y * w + x) + 3)
  }
  const model = createCNN(cnnWeights, () => 8)
  const out = src.slice()
  assert.equal(model(src, out, w), true)
  assert.deepEqual(out.subarray(w * 8 * 4), src.subarray(w * 8 * 4))
  for (let y = 2; y < 7; y++) {
    const p = 4 * (y * w + 4)
    assert.deepEqual(out.subarray(p, p + 24), src.subarray(p, p + 24))
  }
})

test('flat pixels, empty masks and oversized inputs bypass inference', () => {
  const model = newModel(), flat = new Uint8Array(256 * 4).fill(255)
  const out = flat.slice()
  assert.equal(model(flat, out, 16, new Uint8Array(256).fill(1)), false)
  assert.deepEqual(out, flat)
  const src = texture(16, 16), copy = src.slice()
  assert.equal(model(src, copy, 16, new Uint8Array(256)), false)
  assert.equal(model(src, copy, 16, new Uint8Array(255)), false)
  assert.deepEqual(copy, src)
  const large = new Uint8Array(601 * 1000 * 4)
  assert.equal(model(large, large.slice(), 1000), false)
  assert.throws(() => createConvolution(cnnWeights.subarray(1)), /参数/)
})
