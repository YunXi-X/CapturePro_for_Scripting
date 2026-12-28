// Run the same matching/cropping plan on supplied PNGs without an iOS runtime.
// The host only decodes/encodes pixels; FFmpeg is not a dependency on iPhone.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { bridgeOcclusion } from '../CapturePro/occlusion.ts'
import { inferDock } from '../CapturePro/glass.ts'
import { edgeShift, fingerprint, gapMarker, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { fitWarps, repairBands, repairRegistration } from '../CapturePro/repair.ts'
import { tryDewarp } from '../CapturePro/dewarp.ts'
import { createBandModel, softMargin } from '../CapturePro/model.ts'
import { repairWeights } from '../CapturePro/weights.ts'
import { dockWeights } from '../CapturePro/dockWeights.ts'
import { createCNN, createConvolution } from '../CapturePro/cnn.ts'
import { cnnWeights } from '../CapturePro/cnnWeights.ts'
import { encodePNG } from '../CapturePro/png.ts'

const cnn = process.argv[2] === '--cnn'
const model = cnn || process.argv[2] === '--model'
const repair = model || process.argv[2] === '--repair'
const [output, ...paths] = process.argv.slice(repair ? 3 : 2)
if (!output || paths.length < 2 || paths.length > 8) {
  throw new Error('Usage: node --experimental-strip-types tests/preview.mjs [--repair|--model|--cnn] output.png input1.png input2.png ...')
}

const frames = paths.map(path => {
  const source = readFileSync(path)
  if (source.toString('ascii', 1, 4) !== 'PNG') throw new Error('Expected PNG input')
  const w = source.readUInt32BE(16), h = source.readUInt32BE(20)
  if (w * h * paths.length > 40_000_000) throw new Error('Input too large')
  const bytes = execFileSync('ffmpeg', [
    '-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1',
  ], { input: source, maxBuffer: w * h * 4 + 1024 })
  return { key: fingerprint(w, h, bytes), bytes }
})
const { width, height } = frames[0].key
if (frames.some(f => f.key.width !== width || f.key.height !== height)) throw new Error('Sizes differ')
const { bounds, joins: base, reversed } = matchSequence(frames.map(f => f.key),
  repair ? repairRegistration(registerOverlap, registerStretch) : undefined)
if (reversed) frames.reverse()
const stride = width * 4
const keys = frames.map(f => f.key)
const read = (i, s, e) => frames[i].bytes.subarray(s * stride, e * stride)
const aligned = model ? fitWarps(keys, bounds, base, read, tryDewarp) : base
const verified = protectEdges(keys, aligned, read, edgeShift)
if (verified.includes(null)) throw new Error('Needs manual alignment')
const bars = stripBars(keys, verified, bounds, {
  trimOuter: process.env.CAPTURE_TRIM_OUTER === '1',
  trimGaps: process.env.CAPTURE_KEEP_BARS !== '1',
})
const { joins } = bars
const slices = planSlices(height, joins, bars)
console.log({ bounds, reversed, slices, joins: joins.map(j => ({ ...j, seam: j.seam?.length, warp: j.warp?.bytes.length })) })
if (joins.some(j => j.review)) console.warn('Preview only. Unverified seams may omit or repeat content.')
const patches = frames.map(() => [])
const cnnModel = cnn ? createCNN(cnnWeights, softMargin) : null
const dockModel = cnnModel && { convolve:createConvolution(dockWeights), deblur:cnnModel }
if (repair || joins.some(j => j.seam)) {
  const run = cnnModel ?? createBandModel(repairWeights)
  let modelMs = 0
  const { bands, ...stats } = repairBands(keys, bounds, slices, joins, read, model ? (...args) => {
    const start = performance.now()
    const changed = run(...args)
    modelMs += performance.now() - start
    return changed
  } : undefined, !repair)
  console.log({ ...stats, ...(model && { model: cnn ? 'CNN' : 'MLP', modelMs: +modelMs.toFixed(2) }) })
  bands.forEach((group, i) => {
    for (const band of group) {
      const png = encodePNG(width, band.bytes.length / stride, band.bytes)
      const decoded = execFileSync('ffmpeg', [
        '-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1',
      ], { input: png, maxBuffer: band.bytes.length + 1024 })
      patches[i].push({ ...band, bytes: decoded })
    }
  })
}
const raw = Buffer.concat(slices.flatMap(({ index, start, end }, i) => {
  const { bytes, key } = frames[index]
  const pieces = []
  for (const band of patches[index]) {
    pieces.push(bytes.subarray(start * stride, band.start * stride), band.bytes)
    start = band.end
  }
  pieces.push(bytes.subarray(start * stride, end * stride))
  if (!joins[index]?.review) return pieces
  const bridge = slices[i+1]?.index === index+1 && bridgeOcclusion(keys, joins, index, read, repair)
  if (bridge) {
    console.log('Aligned gap', index+1, { rows: bridge.rows, kept: bridge.kept, background: bridge.background })
    if (dockModel) {
      const job = inferDock(bridge, keys, joins, index, read, dockModel)
      let step = job.next()
      while (!step.done) step = job.next()
      if (step.value) {
        const { bytes, transmitted, changed, ms } = step.value
        console.log('Estimated band', index+1, { model: step.value.specialized ? 'dock' : transmitted ? 'deblur' : 'interpolation', transmitted, changed, ms })
        return [...pieces, bytes]
      }
    }
    return [...pieces, bridge.bytes]
  }
  const { diameter: d, height: rows, dark } = gapMarker(key, end)
  const gap = Buffer.alloc(rows * stride, dark ? Buffer.from([0, 0, 0, 255]) : 255)
  for (let i = -1; i <= 1; i++) {
    const cx = Math.round(width / 2) + 2 * i * d
    for (let y = 2 * d; y < 3 * d; y++) {
      for (let x = Math.floor(cx - d / 2); x < cx + d / 2; x++) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - rows / 2) ** 2 <= d * d / 4) {
          gap.writeUInt32BE(0x888888ff, y * stride + x * 4)
        }
      }
    }
  }
  return [...pieces, gap]
}))
const size = width + 'x' + raw.length / stride
execFileSync('ffmpeg', [
  '-n', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', size, '-i', 'pipe:0',
  '-frames:v', '1', '-update', '1', output,
], { input: raw })
console.log('Saved', output, size)
