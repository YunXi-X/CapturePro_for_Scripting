// Run from the project root on macOS with FFmpeg and drawtext:
// node --experimental-strip-types tests/cnn-demo.mjs
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createBandModel, softMargin } from '../CapturePro/model.ts'
import { repairWeights } from '../CapturePro/weights.ts'
import { createCNN } from '../CapturePro/cnn.ts'
import { cnnWeights } from '../CapturePro/cnnWeights.ts'
import { edgeShift, fingerprint, matchSequence, planSlices } from '../CapturePro/matching.ts'
import { protectEdges, stripBars } from '../CapturePro/edges.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { repairBands, repairRegistration } from '../CapturePro/repair.ts'
import { makePair } from './distortion-fixture.mjs'

// Shared with the two-engine benchmark. Keep this function free of Node APIs.
// Compare only the 60 rows where neither screenshot has a sharp copy.
export function blurTask(mode, dark) {
  const { a, b, clean, width, height, shift, shared } = makePair(mode)
  if (dark) for (const image of [a, b, clean]) {
    for (let p = 0; p < image.length; p++) if (p % 4 !== 3) image[p] = 255 - image[p]
  }
  const stride = width * 4
  const read = (i, start, end) => (i ? b : a).subarray(start * stride, end * stride)
  const keys = [a, b].map(pixels => fingerprint(width, height, pixels))
  const { bounds, joins } = matchSequence(keys, repairRegistration(registerOverlap, registerStretch))
  const bars = stripBars(keys, protectEdges(keys, joins, read, edgeShift), bounds)
  if (bars.joins[0]?.shift !== shift) throw Error('Unexpected alignment for ' + mode)
  const slices = planSlices(height, bars.joins, bars)
  const run = model => repairBands(keys, bounds, slices, bars.joins, read, model)
  const crop = image => image.subarray(shared.start * stride, shared.end * stride)
  const truth = crop(clean)
  function pixels(result) {
    const page = new Uint8Array(clean.length)
    for (const { index, start, end } of slices) {
      const offset = index * shift
      page.set(read(index, start, end), (offset + start) * stride)
      for (const band of result.bands[index]) page.set(band.bytes, (offset + band.start) * stride)
    }
    return crop(page)
  }
  function mae(out) {
    let sum = 0
    for (let p = 0; p < truth.length; p++) {
      if (p % 4 !== 3) sum += Math.abs(out[p] - truth[p])
    }
    return +(sum / (truth.length * .75)).toFixed(3)
  }
  return { width, input: crop(a), truth, run, pixels, mae }
}

function render() {
  const mlp = createBandModel(repairWeights), cnn = createCNN(cnnWeights, softMargin)
  const titles = ['上图模糊区域', '常规修复', 'MLP 修复', 'CNN 修复', '清晰底图']
  const gap = 8, left = 76, span = 180, rows = 60, header = 34
  const width = left + (span + gap) * titles.length, height = header + 4 * (rows + gap)
  const canvas = Buffer.alloc(width * height * 4, Buffer.from([22, 30, 43, 255]))
  const filters = ['scale=iw*2:ih*2:flags=neighbor']
  function label(text, x, y, color = 'white') {
    filters.push('drawtext=fontfile=/System/Library/Fonts/STHeiti Medium.ttc:' +
      `text=${text}:x=${2*x}-text_w/2:y=${2*y}-text_h/2:fontsize=23:fontcolor=${color}`)
  }
  const metrics = []
  const column = i => left + i * (span + gap)
  titles.forEach((name, i) => label(name, column(i) + span/2, header/2, i === 3 ? '0x78edd8' : 'white'))
  for (const mode of ['blur', 'strong']) for (const dark of [false, true]) {
    const task = blurTask(mode, dark)
    const views = [task.input, ...[undefined, mlp, cnn].map(model => {
      const result = task.run(model)
      if (model && result.inferred !== 1) throw Error('Model skipped ' + mode)
      return task.pixels(result)
    }), task.truth]
    const y = header + metrics.length * (rows + gap)
    label((mode === 'blur' ? '轻' : '重') + (dark ? ' · 深色' : ' · 浅色'), left/2, y + rows/2)
    for (const [i, view] of views.entries()) for (let row = 0; row < rows; row++) {
      const p = row * task.width * 4
      canvas.set(view.subarray(p, p + span * 4), 4 * ((y + row) * width + column(i)))
    }
    metrics.push({ mode, dark, regular: task.mae(views[1]), MLP: task.mae(views[2]), CNN: task.mae(views[3]) })
  }
  console.log('RGB MAE over all 60 damaged rows. The image shows the left column at 2x.')
  console.table(metrics)
  mkdirSync('dist', { recursive: true })
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba',
    '-s', width + 'x' + height, '-i', 'pipe:0', '-vf', filters.join(','),
    '-frames:v', '1', '-update', '1', 'dist/CapturePro-cnn.png'], { input: canvas })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) render()
