import assert from 'node:assert/strict'
import test from 'node:test'
import { bridgeGap, fingerprint, matchPair, matchSequence, planSlices } from '../CapturePro/matching.ts'

const w = 750, h = 1334
const list = { top: 128, bottom: 98 }
const article = { top: 172, bottom: 132, dark: true }

// Draw varying pseudo-glyphs, either in two-line list items with thumbnails
// or as continuous article text. One repeated item makes the list ambiguous.
function content({ dark, repeat }) {
  const page = new Uint8Array(w * h * 3).fill(246)
  let seed = 137
  const rand = n => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 8) % n
  function rect(x, y, width, height, value) {
    for (let r = y; r < y + height; r++) {
      const i = r * w + x
      page.fill(value, i, i + width)
    }
  }
  function line(x, y, length, ink) {
    for (let col = 0; col < length; col++) {
      for (let i = 0; i < 9; i++) {
        rect(x + col * 31 + rand(16), y + rand(21), 11, 4, ink)
      }
    }
  }
  for (let y = 0; y < 3 * h; y += dark ? 49 : 114) {
    if (dark) {
      line(34, y + 10, rand(6) ? 22 : 5 + rand(14), 30)
    } else {
      if (repeat) seed = 137
      rect(30, y + 16, 82, 82, 52 + rand(150))
      line(138, y + 19, 6 + rand(12), 26)
      line(138, y + 63, 8 + rand(11), 116)
      rect(138, y + 113, w - 138, 1, 194)
    }
  }
  return page
}

function render({ top, bottom, dark }, page, scroll) {
  const pixels = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const source = (scroll + y) * w + x
      let value = page[source]
      if (y < top || y >= h - bottom) {
        // Blur and tint the scrolling layer beneath fixed titles and icons.
        let sum = 0
        for (const dy of [-6, 0, 6]) for (const dx of [-6, 0, 6]) {
          sum += page[source + dy * w + dx] ?? 246
        }
        value = Math.round(0.32 * sum / 9 + 0.68 * 252)
        if (y > 58 && y < 94 && x > 285 && x < 465) value = 27
        if (y > h - 74 && y < h - 34 && Math.abs(x % 150 - 75) < 19) value = 65
      }
      const i = 4 * (y * w + x)
      pixels[i] = pixels[i + 1] = pixels[i + 2] = dark ? 255 - value : value
      pixels[i + 3] = 255
    }
  }
  return fingerprint(w, h, pixels)
}

function checkScrolls(ui, offsets) {
  const page = content(ui)
  const frames = offsets.map(s => render(ui, page, s))
  for (let i = 1; i < offsets.length; i++) {
    const shift = offsets[i] - offsets[i - 1]
    const pair = matchPair(frames[i - 1], frames[i])
    assert.equal(pair?.shift, shift, `scroll by ${shift} px`)
    assert.ok(Number.isInteger(pair.cut))
    assert.ok(pair.cut <= h - ui.bottom, 'upper image must end before the toolbar')
    assert.ok(pair.cut - shift >= ui.top, 'lower image must begin after the header')
  }
}

test('four list screenshots with translucent navigation and tab bars', () => {
  checkScrolls(list, [0, 582, 1359, 2020])
})

test('48 clear rows remain between two frosted bars after a large scroll', () => {
  checkScrolls(list, [0, h - list.top - list.bottom - 48])
})

test('dark article with taller controls and continuous text', () => {
  checkScrolls(article, [0, 715, 1071])
})

test('no clear overlap, even if content shows through the controls', () => {
  const page = content(list)
  const first = render(list, page, 0)
  for (const offset of [1150, 1527]) {
    assert.equal(matchPair(first, render(list, page, offset)), null)
  }
})

test('translucent controls do not resolve ambiguous periodic items', () => {
  const page = content({ ...list, repeat: true })
  assert.equal(matchPair(render(list, page, 0), render(list, page, 649)), null)
})

test('newest first, partially obscured content, and adding a missing middle frame', () => {
  const page = content(list)
  const [a, b, mid, c] = [0, 570, 1140, 1720].map(s => render(list, page, s))
  const { reversed, joins, bounds } = matchSequence([c, b, a])
  assert.equal(reversed, true)
  assert.equal(joins[0].shift, 570)
  assert.equal(joins[1]?.review, true)
  assert.equal(joins[1].cut, bounds.end)
  assert.equal(joins[1].cut - joins[1].shift, bounds.top)
  assert.equal(bridgeGap(b, a, c, bounds), null)
  const bridge = bridgeGap(b, mid, c, bounds)
  assert.deepEqual(bridge.map(j => j.shift), [570, 580])
  const pieces = planSlices(h, [joins[0], ...bridge])
  assert.equal(pieces.reduce((n, s) => n + s.end - s.start, 0), h + 1720)
  const trimmed = planSlices(h, [joins[0], ...bridge], bounds)
  assert.equal(trimmed[0].start, bounds.top)
  assert.equal(trimmed.at(-1).end, bounds.end)
})
