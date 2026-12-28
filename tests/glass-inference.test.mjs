import assert from 'node:assert/strict'
import test from 'node:test'
import { edgeShift, matchSequence } from '../CapturePro/matching.ts'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { bridgeOcclusion } from '../CapturePro/occlusion.ts'
import { inferGlass } from '../CapturePro/glass.ts'
import { createCNN } from '../CapturePro/cnn.ts'
import { cnnWeights } from '../CapturePro/cnnWeights.ts'
import { softMargin } from '../CapturePro/model.ts'
import { makeGlassSequence } from './glass-inference-fixture.mjs'

function finish(job) {
  let step = job.next()
  while (!step.done) step = job.next()
  return step.value
}

function interval({ keys, joins, read }, i) {
  const band = bridgeOcclusion(keys, joins, i, read)
  assert.equal(band.rows, i === 1 ? 14 : 91)
  assert.equal(band.mask.length, band.rows*keys[0].width)
  assert.equal(band.kept + band.mask.reduce((s,n) => s+n, 0), band.mask.length)
  return band
}

// Compare only pixels the default stitcher could not retain. Counting the
// whole stitched image would obscure large errors within the narrow bands.
function error(data, truth, mask) {
  let sum = 0, count = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    for (let c = 4*i; c < 4*i+3; c++) sum += Math.abs(data[c]-truth[c])
    count += 3
  }
  return sum/count
}

test('original 10,023 weights operate on both measured intervals and leave verified pixels intact', t => {
  const sample = makeGlassSequence()
  const { keys, read, width, truth, ink, icon, inset } = sample
  const batch = matchSequence(keys)
  const verified = protectEdges(keys, batch.joins, read, edgeShift)
  const { joins } = stripBars(keys, verified, batch.bounds)
  assert.deepEqual(joins.map(j => j.gapShift ?? j.shift), sample.shifts)
  const model = createCNN(cnnWeights, softMargin)
  for (const i of [1, 4]) {
    const band = interval({ keys, joins, read }, i)
    const expected = truth(i), original = band.bytes.slice(), mask = band.mask.slice()
    const base = finish(inferGlass(band, keys, joins, i, read, { *tiles() { return false } }))
    assert.equal(base?.changed, 0)
    const result = finish(inferGlass(band, keys, joins, i, read, model))
    assert.ok(result?.changed > 0 && result.changed <= result.transmitted)
    assert.ok(result.transmitted <= mask.length-band.kept)
    assert.deepEqual(result.base, base.bytes)
    assert.equal(result.bytes.length, expected.length)
    assert.deepEqual(band.bytes, original)
    assert.deepEqual(band.mask, mask)
    assert.ok(band.kept >= (inset-1)*2*band.rows)
    let icons = 0, altered = 0
    for (let n = 0; n < width*band.rows; n++) {
      const p = 4*n
      assert.equal(result.bytes[p+3], 255)
      if (result.bytes[p] !== base.bytes[p] || result.bytes[p+1] !== base.bytes[p+1] ||
          result.bytes[p+2] !== base.bytes[p+2]) {
        assert.ok(mask[n] && !icon(n%width, Math.floor(n/width)), 'CNN operated on a fixed control or a verified pixel')
        altered++
      }
      if (!mask[n]) {
        for (let c = p; c < p+4; c++) assert.equal(result.bytes[c], expected[c])
      } else if (result.bytes[p] === ink[0] && result.bytes[p+1] === ink[1] && result.bytes[p+2] === ink[2]) {
        icons++
      }
    }
    assert.equal(result.changed, altered)
    assert.equal(icons, 0, 'stationary blue controls were copied into the document')
    const prior = error(original, expected, mask), after = error(result.bytes, expected, mask)
    const unfiltered = error(base.bytes, expected, mask)
    t.diagnostic(`${band.rows} rows, masked RGB MAE: regular ${prior.toFixed(2)}, glass only ${unfiltered.toFixed(2)}, glass + CNN ${after.toFixed(2)}. CNN changed ${result.changed} pixels.`)
    assert.ok(after < prior, 'masked RGB did not improve over the regular marker')
    assert.ok(after < unfiltered, 'CNN added no improvement on the known blurred strokes')
  }
})

test('cancelling tiled enhancement does not alter either screenshot, the regular preview or the next run', () => {
  const sample = makeGlassSequence({ dark:true })
  const { keys, joins, read, end, top } = sample
  const band = interval(sample, 4), original = band.bytes.slice(), mask = band.mask.slice()
  const lower = read(5, top-band.rows, top), upper = read(4, end, end+band.rows)
  const a = upper.slice(), b = lower.slice()
  const model = createCNN(cnnWeights, softMargin)
  let tiles = 0
  const cancellable = {
    *tiles(...args) {
      for (const step of model.tiles(...args)) {
        tiles++
        yield step
      }
    }
  }
  const job = inferGlass(band, keys, joins, 4, read, cancellable)
  while (!tiles) assert.equal(job.next().done, false)
  assert.equal(tiles, 1)
  job.return(null)
  assert.deepEqual(band.bytes, original)
  assert.deepEqual(band.mask, mask)
  const actual = finish(inferGlass(band, keys, joins, 4, read, model))
  const fresh = finish(inferGlass(band, keys, joins, 4, read, createCNN(cnnWeights, softMargin)))
  assert.ok(actual?.changed > 0)
  assert.deepEqual(actual.bytes, fresh.bytes)
  assert.deepEqual(upper, a)
  assert.deepEqual(lower, b)
})

test('opaque bars and their fixed icons do not supply CNN evidence', () => {
  const sample = makeGlassSequence({ transmission:0, headerTransmission:0 })
  const { keys, joins, read } = sample
  const never = { *tiles() { assert.fail('opaque panels must bypass the model') } }
  for (const i of [1, 4]) {
    const band = interval(sample, i), original = band.bytes.slice()
    const result = finish(inferGlass(band, keys, joins, i, read, never))
    assert.equal(result, null)
    assert.deepEqual(band.bytes, original)
  }
})

test('a short flat gutter can be filled without attributing interpolation to the CNN', () => {
  const sample = makeGlassSequence({ transmission:0, headerTransmission:0 })
  const { keys, joins, read, end, top } = sample
  const band = interval(sample, 1)
  const uniform = (i, start, stop) => {
    const pixels = read(i, start, stop)
    if ((i === 1 && stop === end) || (i === 2 && start === top)) {
      return new Uint8Array(pixels.length).fill(255)
    }
    return pixels
  }
  const never = { *tiles() { assert.fail('interpolated colours are not observed detail') } }
  const result = finish(inferGlass(band, keys, joins, 1, uniform, never))
  assert.ok(result?.softened)
  assert.equal(result.transmitted, 0)
  assert.equal(result.changed, 0)
  assert.equal(result.ms, 0)
  assert.deepEqual(result.bytes, result.base)
  for (let n=0; n<band.mask.length; n++) {
    if (!band.mask[n]) assert.deepEqual(result.bytes.subarray(n*4,n*4+4), band.bytes.subarray(n*4,n*4+4))
  }
})

test('the next screenshot can supply the visible signal through its header alone', () => {
  const sample = makeGlassSequence({ transmission:0, headerTransmission:.27 })
  const { keys, joins, read, truth } = sample
  const band = interval(sample, 4)
  const result = finish(inferGlass(band, keys, joins, 4, read, createCNN(cnnWeights, softMargin)))
  assert.ok(result?.changed > 0)
  assert.ok(error(result.bytes, truth(4), band.mask) < error(band.bytes, truth(4), band.mask))
})

test('a curved 7x7-blurred dock with a bright rim and varying colour preserves exposed pixels', t => {
  const sample = makeGlassSequence({ curved:true })
  const { keys, joins, read, truth, width, inset, icon } = sample
  const band = interval(sample, 4), expected = truth(4)
  // The corners expose more of the underlying image than the straight sides.
  assert.ok(band.kept > (inset-1)*2*band.rows)
  const result = finish(inferGlass(band, keys, joins, 4, read, createCNN(cnnWeights, softMargin)))
  assert.ok(result?.transmitted > 0 && result.changed > 0)
  assert.ok(result.changed <= result.transmitted && Number.isFinite(result.ms))
  for (const data of [result.base, result.bytes]) {
    assert.equal(data.length, expected.length)
    assert.ok(data.every(Number.isFinite))
    for (let n = 0; n < band.mask.length; n++) {
      const p = 4*n
      assert.equal(data[p+3], 255)
      if (!band.mask[n]) {
        for (let c = p; c < p+3; c++) assert.equal(data[c], expected[c])
      } else if (icon(n%width, Math.floor(n/width))) {
        for (let c = p; c < p+3; c++) assert.equal(data[c], result.base[c])
      }
    }
  }
  const scores = [band.bytes, result.base, result.bytes].map(bytes => error(bytes, expected, band.mask).toFixed(2))
  t.diagnostic(`Curved dock RGB MAE in masked pixels, regular / glass only / glass + CNN: ${scores.join(' / ')}`)
})

test('unchecked or edited seams skip reconstruction without reading any image data', () => {
  const sample = makeGlassSequence()
  const band = interval(sample, 1)
  const never = () => assert.fail('invalid seam should require no pixel reads')
  for (const override of [{ manual:true }, { raw:true }, { barTrim:false }, { gapShift:undefined }, { gapShift:2054 }]) {
    const joins = sample.joins.slice()
    joins[1] = { ...joins[1], ...override }
    assert.equal(finish(inferGlass(band, sample.keys, joins, 1, never, { tiles:never })), null)
  }
})
