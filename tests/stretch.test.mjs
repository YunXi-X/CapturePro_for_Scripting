import assert from 'node:assert/strict'
import test from 'node:test'
import { makePair } from './distortion-fixture.mjs'
import { detectViewport, fingerprint } from '../CapturePro/matching.ts'
import { registerStretch } from '../CapturePro/stretch.ts'

const { width, height, bounds, a, b } = makePair('stretch')
const stride = width * 4
const key = image => fingerprint(width, height, image)
const upper = key(a), lower = key(b)

test('local stretch cut preserves five identical rows on both sides', () => {
  for (const view of [bounds, detectViewport([upper, lower])]) {
    const join = registerStretch(upper, lower, view)
    assert.ok(join)
    const y = join.cut, z = y - join.shift
    assert.ok(y + 2 < view.end && z - 2 >= view.top)
    assert.deepEqual(a.subarray((y - 2) * stride, (y + 3) * stride),
      b.subarray((z - 2) * stride, (z + 3) * stride))
  }
})

test('a rigid translation, a duplicate and a reverse scroll are not stretch matches', () => {
  const rigid = makePair()
  assert.equal(registerStretch(key(rigid.a), key(rigid.b), bounds), null)
  assert.equal(registerStretch(upper, upper, bounds), null)
  assert.equal(registerStretch(lower, upper, bounds), null)
})

test('rejects unrelated rows, repeated content and discontinuous offsets', () => {
  const noise = new Uint8Array(b.length)
  let seed = 89
  for (let i = 0; i < noise.length; i++) noise[i] = (seed = Math.imul(seed, 1664525) + 1013904223) >>> 24
  assert.equal(registerStretch(upper, key(noise), bounds), null)
  const repeated = a.slice()
  for (let y = bounds.top; y < bounds.end; y++) {
    const row = 368 + y % 71
    repeated.set(a.subarray(row * stride, (row + 1) * stride), y * stride)
  }
  assert.equal(registerStretch(key(repeated), lower, bounds), null)
  const reordered = b.slice()
  reordered.set(b.subarray(220 * stride, 255 * stride), 150 * stride)
  reordered.set(b.subarray(150 * stride, 185 * stride), 220 * stride)
  assert.equal(registerStretch(upper, key(reordered), bounds), null)
})
