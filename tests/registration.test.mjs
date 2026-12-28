import assert from 'node:assert/strict'
import test from 'node:test'
import { detectViewport, fingerprint } from '../CapturePro/matching.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { makePair } from './distortion-fixture.mjs'

function pair(mode) {
  const { width, height, a, b, shift, bounds } = makePair(mode)
  const keys = [a, b].map(rgba => fingerprint(width, height, rgba))
  return { keys, shift, bounds }
}

for (const mode of ['clean', 'blur', 'mixed']) {
  test(`registration finds exact displacement for ${mode} with fixed or inferred bars`, () => {
    const { keys, shift, bounds } = pair(mode)
    for (const area of [bounds, detectViewport(keys)]) {
      const join = registerOverlap(...keys, area)
      assert.equal(join?.shift, shift)
      assert.ok(join.cut <= bounds.end && join.cut - shift >= bounds.top)
      assert.ok(Number.isInteger(join.cut))
    }
    assert.equal(registerOverlap(keys[1], keys[0], bounds), null)
  })
}

test('a varying warp cannot justify a single rigid translation', () => {
  for (const mode of ['wave', 'stretch']) {
    const { keys, bounds } = pair(mode)
    assert.equal(registerOverlap(...keys, bounds), null)
    assert.equal(registerOverlap(...keys, detectViewport(keys)), null)
  }
})

test('unrelated regions, identical frames and repetitive tiles are ambiguous', () => {
  const { width, height, clean, bounds } = makePair()
  const from = (start, period, phase = 0) => {
    const rgba = new Uint8Array(width * height * 4)
    const stride = width * 4
    for (let y = 0; y < height; y++) {
      const row = start + (y + phase) % period
      rgba.set(clean.subarray(row * stride, (row + 1) * stride), y * stride)
    }
    return fingerprint(width, height, rgba)
  }
  const a = from(0, height)
  assert.equal(registerOverlap(a, a, bounds), null)
  assert.equal(registerOverlap(a, from(700, 202), bounds), null)
  assert.equal(registerOverlap(from(0, 96), from(0, 96, 31), bounds), null)
})
