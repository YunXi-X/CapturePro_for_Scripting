// Exercise the command-line stitching pipeline on the same synthetic pairs
// as the iPhone bundle. Never use a previous export as the reference image.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makePair } from './distortion-fixture.mjs'
import { encodePNG } from '../CapturePro/png.ts'

const root = mkdtempSync(join(tmpdir(), 'capture-demo-'))
const files = [], scores = []
try {
  for (const name of ['blur', 'strong', 'wave']) {
    const { a, b, clean, width, height, shared } = makePair(name)
    mkdirSync(join(root, name))
    const paths = [a, b].map((pixels, i) => {
      const file = name + '/' + (i + 1) + '.png'
      files.push(file)
      writeFileSync(join(root, file), encodePNG(width, height, pixels))
      return join(root, file)
    })
    for (const mode of ['--repair', '--model', '--cnn']) {
      if (name === 'wave' && mode === '--repair') continue
      const out = join(root, name + mode + '.png')
      execFileSync(process.execPath, ['--experimental-strip-types', 'tests/preview.mjs', mode, out, ...paths],
        { stdio: 'inherit', env: { ...process.env, CAPTURE_KEEP_BARS: '1', CAPTURE_TRIM_OUTER: '0' } })
      const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out,
        '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], { maxBuffer: clean.length + 1024 })
      assert.equal(pixels.length, clean.length, name + ' output size')
      // Both copies of this interval were distorted by the fixture.
      const { start: first, end: last } = shared
      let error = 0
      for (let p = first * width * 4; p < last * width * 4; p++) {
        if (p % 4 !== 3) error += Math.abs(pixels[p] - clean[p])
      }
      scores.push({ name, mode, rows: last - first, MAE: +(error / ((last-first) * width * 3)).toFixed(3) })
    }
  }
  console.table(scores)
  mkdirSync('dist', { recursive: true })
  writeFileSync('dist/CapturePro-samples.zip', execFileSync('zip', ['-Xq', '-', ...files],
    { cwd: root, maxBuffer: 5_000_000 }))
} finally {
  rmSync(root, { recursive: true, force: true })
}
