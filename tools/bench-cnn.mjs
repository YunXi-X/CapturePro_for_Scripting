// macOS, Node 22.13+ and Command Line Tools:
// node --experimental-strip-types tools/bench-cnn.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blurTask } from '../tests/cnn-demo.mjs'

// Both engines generate identical synthetic pairs before the timed region.
// Alternate model order. Rendering and scoring are outside the timing.
function benchmark() {
  const models = [
    { name: 'MLP', predict: createBandModel(repairWeights), params: repairWeights.length },
    { name: 'CNN', predict: createCNN(cnnWeights, softMargin), params: cnnWeights.length }
  ]
  const results = []
  for (const mode of ['blur', 'strong']) for (const dark of [false, true]) {
    const { run, pixels, mae } = blurTask(mode, dark)
    const base = pixels(run())
    const trials = models.map(model => ({ ...model, times: [] }))
    for (let i = -2; i < 5; i++) {
      for (const trial of i % 2 ? trials.slice().reverse() : trials) {
        const start = now()
        const result = run(trial.predict)
        const elapsed = now() - start
        if (result.inferred !== 1) throw Error(trial.name + ' skipped ' + mode)
        if (i < 0) continue
        trial.times.push(elapsed)
        const output = pixels(result)
        let hash = 2166136261, changed = 0
        for (let p = 0; p < output.length; p++) {
          if (p % 4 === 3 && output[p] !== base[p]) throw Error('Alpha changed')
          if (output[p] !== base[p]) changed++
          hash = Math.imul(hash ^ output[p], 16777619)
        }
        if (!changed || (i && hash !== trial.hash)) throw Error('Invalid or unstable output')
        trial.hash = hash
        trial.mae = mae(output)
      }
    }
    for (const trial of trials) {
      results.push({ mode, dark, model: trial.name, params: trial.params,
        regular: mae(base), mae: trial.mae, hash: trial.hash >>> 0,
        ms: +trial.times.sort((a, b) => a - b)[2].toFixed(2) })
    }
  }
  return JSON.stringify(results)
}

const root = fileURLToPath(new URL('../', import.meta.url))
const modules = ['matching', 'edges', 'registration', 'stretch', 'repair', 'model', 'weights', 'cnn', 'cnnWeights']
const files = modules.map(name => 'CapturePro/' + name + '.ts').concat('tests/distortion-fixture.mjs')
const source = files.map(file => readFileSync(join(root, file), 'utf8')).join('\n')
const code = stripTypeScriptTypes(source).replace(/^export /gm, '')
const program = `(function() { "use strict";\n${code}\n${blurTask}\nreturn (${benchmark})() })()`
const dir = mkdtempSync(join(tmpdir(), 'capture-cnn-'))
try {
  const exe = join(dir, 'jsc-bench')
  execFileSync('clang', ['-O2', '-framework', 'JavaScriptCore', join(root, 'tools/jsc-bench.c'), '-o', exe])
  const node = JSON.parse(Function('now', 'return ' + program)(performance.now.bind(performance)))
  const jsc = JSON.parse(execFileSync(exe, { input: program, encoding: 'utf8' }))
  const checks = rows => rows.map(({ ms, ...row }) => row)
  assert.deepEqual(checks(jsc), checks(node), 'Different results in JavaScriptCore and Node')
  console.log(cpus()[0].model, process.version, 'repairBands median (2 warmups, 5 runs), RGB MAE on 60 shared rows')
  console.table(node.map(({ ms, ...row }, i) => ({ ...row, Node_ms: ms, JSC_ms: jsc[i].ms })))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
