import assert from 'node:assert/strict'
import test from 'node:test'
import { fingerprint, matchPair, planSlices } from '../CapturePro/matching.ts'

const width = 360, height = 780
const top = 88, bottom = height - 72
const body = bottom - top

// Deterministic grayscale chat history. Vary line lengths, avatar positions and
// glyphs so a correct match requires more than lining up the message bubbles.
function chatHistory() {
  const page = new Uint8Array(width * height * 3).fill(238)
  let seed = 42
  const random = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n
  function fill(x, y, w, h, gray) {
    for (let row = y; row < y + h; row++) {
      const index = row * width + x
      page.fill(gray, index, index + w)
    }
  }
  for (let y = 8; y < height * 3 - 90;) {
    const sent = random(2)
    const lines = 1 + random(3), cols = 8 + random(10)
    const w = 14 * cols + 20, h = 19 * lines + 16
    const x = sent ? width - 56 - w : 56
    fill(sent ? width - 44 : 8, y, 36, 36, 45 + random(150))
    fill(x, y, w, h, sent ? 190 : 255)
    for (let line = 0; line < lines; line++) {
      const count = line === lines - 1 ? cols - random(6) : cols
      for (let col = 0; col < count; col++) {
        for (let stroke = 0; stroke < 7; stroke++) {
          fill(x + 10 + col * 14 + random(7), y + 10 + line * 19 + random(10), 5, 2, 36)
        }
      }
    }
    y += h + 10 + random(14)
  }
  return page
}

const history = chatHistory()

function screenshot(offset, { page = history, noise = 0 } = {}) {
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      let gray
      if (y < top) gray = y > 50 && y < 68 && x > 130 && x < 230 ? 20 : 248
      else if (y >= bottom) gray = y > height - 14 && x > 110 && x < 250 ? 8 : 248
      else gray = page[(offset + y - top) * width + x]
      const delta = (Math.imul(i, 2654435761) >>> 24) % (2 * noise + 1) - noise
      gray = Math.min(255, Math.max(0, gray + delta))
      pixels[4 * i] = pixels[4 * i + 1] = pixels[4 * i + 2] = gray
      pixels[4 * i + 3] = 255
    }
  }
  return pixels
}

function screen(offset, options) {
  return fingerprint(width, height, screenshot(offset, options))
}

function checkSeam(pair, shift) {
  assert.ok(pair, 'expected an unambiguous match')
  assert.equal(pair.shift, shift)
  assert.ok(Number.isInteger(pair.cut))
  assert.ok(pair.cut <= bottom, 'first screenshot must omit its toolbar')
  assert.ok(pair.cut - shift >= top, 'second screenshot must omit its header')
}

test('successive scrolls retain the content and only the outer bars', () => {
  const a = screen(0), b = screen(381), c = screen(822)
  const first = matchPair(a, b), second = matchPair(b, c)
  checkSeam(first, 381)
  checkSeam(second, 441)
  assert.ok(first.cut - first.shift < second.cut)
})

test('small final scroll and mild pixel noise', () => {
  checkSeam(matchPair(screen(450), screen(551, { noise: 3 })), 101)
})

test('duplicate screenshots contribute no extra rows', () => {
  assert.equal(matchPair(screen(103), screen(103))?.shift, 0)
})

test('reversed selection and disjoint screenshots do not match', () => {
  assert.equal(matchPair(screen(381), screen(0)), null)
  assert.equal(matchPair(screen(0), screen(body + 100)), null)
})

test('blank overlap between otherwise different pages is ambiguous', () => {
  const page = history.slice()
  page.fill(238, 370 * width, body * width)
  assert.equal(matchPair(screen(0, { page }), screen(370, { page })), null)
})

test('identical repeated list rows permit multiple offsets', () => {
  const page = history.map((_, i) => history[i % (97 * width)])
  assert.equal(matchPair(screen(0, { page }), screen(321, { page })), null)
})

test('every output row matches the original page, including across duplicates', () => {
  const offsets = [0, 0, 381, 381, 822, 923, 923]
  const frames = offsets.map(offset => screenshot(offset))
  const keys = frames.map(rgba => fingerprint(width, height, rgba))
  const joins = keys.slice(1).map((key, i) => matchPair(keys[i], key))
  const parts = planSlices(height, joins)
  const stride = 4 * width
  const pixels = Buffer.concat(parts.map(({ index, start, end }) =>
    frames[index].subarray(start * stride, end * stride)))
  assert.equal(pixels.length, (height + offsets.at(-1)) * stride)
  assert.deepEqual(pixels.subarray(0, top * stride), Buffer.from(frames[0].subarray(0, top * stride)))
  for (let i = 0; i < (body + offsets.at(-1)) * width; i++) {
    assert.equal(pixels[top * stride + 4 * i], history[i])
  }
  assert.deepEqual(pixels.subarray(-(height - bottom) * stride), Buffer.from(frames.at(-1).subarray(bottom * stride)))
})

test('rejects inconsistent manual cuts instead of saving a broken middle image', () => {
  assert.throws(() => planSlices(height, [{ shift: 50, cut: 520 }, { shift: 230, cut: 350 }]), /冲突/)
})

test('touching seams omit a redundant middle screen without losing rows', () => {
  const slices = planSlices(height, [{ shift: 5, cut: 408 }, { shift: 5, cut: 403 }])
  assert.deepEqual(slices, [
    { index: 0, start: 0, end: 408 },
    { index: 2, start: 398, end: height },
  ])
})

test('keeps pixel accuracy on a tall 1179 × 2556 screen with a changing clock', () => {
  const w = 1179, h = 2556
  function frame(offset) {
    const rgba = new Uint8Array(w * h * 4).fill(255)
    for (let y = 320; y < h - 264; y++) {
      const row = Math.floor((y + offset - 320) / 3) * width
      for (let x = 0; x < w; x++) {
        const value = history[row + Math.floor(x * width / w)]
        const i = (y * w + x) * 4
        rgba[i] = rgba[i + 1] = rgba[i + 2] = value
      }
    }
    if (offset) {
      for (let y = 51; y < 89; y++) rgba.fill(10, 4 * (y * w + 72), 4 * (y * w + 144))
    }
    return fingerprint(w, h, rgba)
  }
  const join = matchPair(frame(0), frame(1487))
  assert.equal(join?.shift, 1487)
  assert.ok(join.cut <= h - 264 && join.cut - join.shift >= 320)
})
