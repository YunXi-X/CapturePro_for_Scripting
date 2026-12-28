import assert from 'node:assert/strict'
import test from 'node:test'
import { protectEdges } from '../CapturePro/edges.ts'
import { edgeShift, fingerprint, matchSequence } from '../CapturePro/matching.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { repairRegistration } from '../CapturePro/repair.ts'
import { registerStretch } from '../CapturePro/stretch.ts'

const width = 360, height = 720, top = 72, end = 648
const fallback = repairRegistration(registerOverlap, registerStretch)
function align(frames) {
  const keys = frames.map(p => fingerprint(width, height, p))
  const batch = matchSequence(keys, fallback)
  if (batch.reversed) { keys.reverse(); frames = frames.slice().reverse() }
  const joins = protectEdges(keys, batch.joins,
    (i,s,e) => frames[i].subarray(s*width*4, e*width*4), edgeShift)
  return { ...batch, joins }
}

function random(seed) {
  return n => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 8) % n
}

// Six visible products, all using the same thumbnail, price and button layout.
// Card identities follow the page, including when only part of a card is visible.
function catalog(seed, offset = 0, { ad, repeat, sponsorSeed = 783 } = {}) {
  const page = new Uint8Array(width * height).fill(247)
  function rect(x, y, w, h, gray) {
    for (let row = Math.max(0, y); row < Math.min(height, y + h); row++) {
      const start = row * width + x
      page.fill(gray, start, start + w)
    }
  }
  for (let k = Math.floor(offset / 96); top + k * 96 - offset < end; k++) {
    const y = top + k * 96 - offset
    const rand = random(seed + 1031 * (repeat ? k % 2 : k))
    rect(8, y + 3, 344, 90, 255)
    rect(16, y + 12, 72, 72, 110 + rand(110))
    for (let j = 0; j < 25; j++) {
      rect(16 + rand(55), y + 12 + rand(55), 4 + rand(14), 4 + rand(14), rand(240))
    }
    for (let line = 0; line < 3; line++) {
      const count = line === 2 ? 3 + rand(4) : 10 + rand(8)
      for (let col = 0; col < count; col++) {
        for (let stroke = 0; stroke < 6; stroke++) {
          rect(102 + col * 13 + rand(7), y + 14 + line * 25 + rand(10), 5, 2, line === 1 ? 110 : 34)
        }
      }
    }
    rect(276, y + 60, 62, 19, 83)
    if (k === ad) {
      const sponsor = random(sponsorSeed)
      rect(0, y, width, 96, 53)
      for (let j = 0; j < 90; j++) {
        rect(10 + sponsor(310), y + 8 + sponsor(65), 6 + sponsor(22), 5 + sponsor(10), 95 + sponsor(160))
      }
    }
  }
  // Shared search field, navigation bar and four fixed tabs.
  rect(0, 0, width, top, 230)
  rect(30, 19, 300, 35, 255)
  rect(51, 31, 101, 10, 136)
  rect(0, end, width, height - end, 230)
  for (let x = 32; x < width; x += 90) rect(x, end + 18, 26, 25, 75)
  const pixels = new Uint8Array(page.length * 4).fill(255)
  for (let i = 0; i < page.length; i++) pixels.fill(page[i], 4 * i, 4 * i + 3)
  return pixels
}

function unconfirmed(frames) {
  const { joins } = align(frames)
  assert.equal(joins.length, frames.length - 1)
  for (const join of joins) assert.ok(join === null || join.review === true, JSON.stringify(join))
}

test('different search results share controls and product layout but no items', () => {
  unconfirmed([catalog(32), catalog(801, 41)])
})

// The ad occupies exactly the same pixels in both versions of the lower
// frame. Only the product details around it distinguish a real scroll.
for (const offset of [0, 80]) {
  const shift = 3 * 96 + offset
  test(`an isolated ad cannot override conflicting products at ${shift}px`, () => {
    unconfirmed([catalog(32, 0, { ad: 4 }), catalog(801, offset, { ad: 1 })])
  })
  test(`a shared ad surrounded by matching products confirms a ${shift}px scroll`, () => {
    const batch = align([0, shift].map(y => catalog(32, y, { ad: 4 })))
    assert.equal(batch.reversed, false)
    assert.equal(batch.joins[0]?.shift, shift)
    assert.ok(!batch.joins[0].review)
  })
}

test('alternating product cards leave multiple plausible forward and reverse offsets', () => {
  unconfirmed([0, 229].map(y => catalog(15, y, { repeat: true })))
})

// Exercise the row correlation and local strip fallback paths as well.
// Set CAPTURE_STRESS=1 for 816 scene pairs and their positive controls.
test('all matching paths check for conflicts outside a shared banner', () => {
  const stress = process.env.CAPTURE_STRESS === '1'
  const phases = stress ? [0,1,6,12,23,34,44,51,60,67,70,75,80,83,88,92,95] : [0,44,95]
  for (let j = 0; j < (stress ? 16 : 1); j++) {
    const seed = 113 + 97*j, other = 2077 + 7381*j
    for (const mode of [0, 1, 2]) {
      const sponsorSeed = mode ? 1721 + 987*j : 783
      const ad = mode === 2 ? 5 : 4, start = mode === 2 ? 36 + j*7 % 60 : 0
      const first = catalog(seed, start, { ad, sponsorSeed })
      for (const offset of phases) {
        const position = (ad - 1)*96 + offset
        unconfirmed([first, catalog(other, offset, { ad: 1, sponsorSeed })])
        const { reversed, joins: [join] } = align([first, catalog(seed, position, { ad, sponsorSeed })])
        assert.ok(!reversed && !join?.review && join?.shift === position - start)
      }
    }
  }
})

test('interleaving two halves of a valid scroll sequence leaves no adjacent overlap', () => {
  const frames = [0, 349, 698, 1047].map(y => catalog(123, y))
  unconfirmed([frames[2], frames[0], frames[3], frames[1]])
})

test('the same catalog in order preserves a real scroll even when cards are cut off', () => {
  const batch = align([0, 349, 698, 1047].map(y => catalog(123, y)))
  assert.equal(batch.reversed, false)
  for (const join of batch.joins) {
    assert.equal(join?.shift, 349)
    assert.ok(!join.review && join.cut <= end && join.cut - join.shift >= top)
  }
})

test('unrelated full-screen landscapes with horizons at different heights', () => {
  function landscape(seed, horizon) {
    const rand = random(seed), image = new Uint8Array(width * height * 4).fill(255)
    let ridge = horizon
    for (let x = 0; x < width; x++) {
      ridge += rand(9) - 4
      for (let y = 0; y < height; y++) {
        const i = 4 * (y * width + x)
        const light = y < ridge ? 150 + Math.floor(65 * y / ridge) : 30 + rand(75)
        image[i] = light
        image[i + 1] = light + rand(30)
        image[i + 2] = y < ridge ? 240 : light - 15
      }
    }
    return image
  }
  unconfirmed([landscape(82, 418), landscape(954, 277)])
})
