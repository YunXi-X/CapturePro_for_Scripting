// Run node --experimental-strip-types tests/layouts.mjs [--details] [--seed=N] [--check].
// Synthetic screenshot pairs. All dimensions, scrolls and occlusion bounds
// come from the renderer. The matcher sees only fingerprints of RGBA images.
import assert from 'node:assert/strict'
import { protectEdges } from '../CapturePro/edges.ts'
import { edgeShift, fingerprint, matchSequence } from '../CapturePro/matching.ts'
import { registerOverlap } from '../CapturePro/registration.ts'
import { registerStretch } from '../CapturePro/stretch.ts'
import { repairRegistration } from '../CapturePro/repair.ts'

const fallback = repairRegistration(registerOverlap, registerStretch)
const layouts = ['article', 'chat', 'list', 'photo', 'settings']
// Fraction of a regular viewport scrolled, plus 0–12 percentage points.
const rates = { short: 0.12, long: 0.77, glass: 0.63, floating: 0.39, changing: 0.49 }
const scenarios = Object.keys(rates)
const details = process.argv.includes('--details')
const baseSeed = Number(process.argv.find(arg => arg.startsWith('--seed='))?.slice(7) ?? 13871)
assert.ok(Number.isSafeInteger(baseSeed))
function dice(seed) {
  return n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n
}

// Draw at a nominal 375-point width. The scroll itself uses physical
// pixels, including odd offsets on 2x screens. Paint luminance first.
function canvas(w, height, data = new Uint8Array(w * height).fill(248)) {
  const px = n => Math.round(n * w / 375)
  function rect(x, y, width, rows, shade) {
    const left = Math.max(0, px(x)), right = Math.min(w, px(x + width))
    const end = Math.min(height, px(y + rows))
    for (let i = Math.max(0, px(y)); i < end; i++) data.fill(shade, i*w + left, i*w + right)
  }
  function text(x, y, width, rng, ink = 32) {
    for (let p = x; p + 9 < x + width; p += 9 + rng(4)) {
      if (rng(11) === 0) continue
      for (let j = 0; j < 3; j++) {
        rect(p + rng(4), y + rng(11), 5 + rng(2), 1 + rng(2), ink)
        rect(p + rng(8), y + rng(5), 1 + rng(2), 6 + rng(2), ink)
      }
    }
  }
  return { data, px, rect, text }
}

function page(w, h, kind, seed) {
  const rng = dice(seed), { data, px, rect, text } = canvas(w, 2*h)
  let row = 0
  for (let y = 0; px(y) < 2*h; row++) {
    if (kind === 'article') {
      text(18, y + 6, 108 + rng(204), rng)
      y += 36
      for (let n = 3 + rng(6); n > 0; n--, y += 23) {
        text(18, y, n === 1 ? 50 + rng(235) : 340, rng, 55)
      }
      y += 16
    } else if (kind === 'chat') {
      const right = rng(2), lines = 1 + rng(4), width = 98 + rng(154)
      const left = right ? 320 - width : 55
      rect(right ? 328 : 12, y, 35, 35, 40 + rng(165))
      rect(left, y, width, 20*lines + 13, right ? 187 : 231)
      for (let n = 0; n < lines; n++) {
        text(left + 10, y + 10 + n*20, width - 20 - rng(n + 1 === lines ? width/2 : 6), rng)
      }
      y += 20*lines + 24 + rng(21)
    } else if (kind === 'list') {
      rect(16, y + 10, 58, 58, 42 + rng(163))
      for (let j = 0; j < 9; j++) rect(17 + rng(44), y + 11 + rng(44), 12, 12, rng(256))
      text(88, y + 14, 80 + rng(140), rng)
      text(88, y + 42, 50 + rng(140), rng, 124)
      rect(302, y + 26, 55, 25, 203)
      rect(88, y + 77, 287, 1, 192)
      y += 78
    } else if (kind === 'photo') {
      // Continuous textures overlaid with geometric details and a caption.
      const depth = 135 + rng(110), phase = rng(80)
      for (let v = px(y); v < Math.min(2*h, px(y + depth)); v++) {
        const t = 120 + 50 * Math.sin(v / px(11) + phase)
        for (let x = 0; x < w; x++) {
          data[v*w + x] = t + 48*Math.sin(x / px(29) + v / px(43)) + rng(15)
        }
      }
      for (let n = 0; n < 32; n++) rect(rng(320), y + rng(depth - 44), 5 + rng(51), 3 + rng(41), rng(255))
      text(14, y + depth + 14, 100 + rng(242), rng)
      y += depth + 42
    } else {
      // Sparse, mostly uniform settings cells, with repeating switch shapes.
      if (row % 5 === 0) {
        text(25, y + 18, 56 + rng(94), rng, 132)
        y += 40
      }
      rect(15, y, 345, 49, 234)
      rect(27, y + 11, 26, 26, 54 + rng(167))
      text(65, y + 18, 45 + rng(85), rng)
      const on = rng(2)
      rect(296, y + 12, 49, 25, on ? 100 : 184)
      rect(298 + on*24, y + 14, 21, 21, 249)
      rect(65, y + 48, 295, 1, 208)
      y += 49
    }
  }
  return data
}

function screen(w, h, dark, doc, offset, style, second) {
  const { data, px, rect, text } = canvas(w, h, doc.slice(w*offset, w*(offset+h)))
  const height = h * 375 / w
  const changing = style === 'changing'
  const header = changing && second ? 141 : 85
  const bottom = height - (changing && !second ? 116 : 73)
  const glass = style === 'glass' || changing
  // The glass tint follows the scrolling page. A translucent bar still
  // counts as an obstruction, even if text is visible through it.
  for (const [start, stop] of [[0, px(header)], [px(bottom), h]]) {
    if (!glass) data.fill(237, start*w, stop*w)
    else for (let i = start*w; i < stop*w; i++) {
      const p = offset*w + i
      const under = (doc[p] + doc[Math.max(0, p - 3*w)] + doc[p + 3*w]) / 3
      data[i] = 167 + under * 0.32
    }
  }
  text(19, 11, 53, dice(20), 41)
  rect(309, 13, 43, 10, 39)
  text(121, 48, 141, dice(33))
  rect(18, 46, 12, 18, 72)
  for (let x = 25; x < 374; x += 76) rect(x, bottom + 13, 22, 22, 74)
  rect(123, height - 10, 129, 4, 36)
  if (changing) {
    const y = second ? 86 : bottom + 43
    rect(14, y, 347, 43, 173)
    text(23, y + 15, 185, dice(second ? 71 : 81))
  }
  let end = bottom
  if (style === 'floating') {
    end = bottom - 143
    rect(291, end, 65, 65, 72)
    rect(305, end + 30, 37, 5, 244)
    rect(321, end + 14, 5, 37, 244)
  }
  const rgba = new Uint8Array(4*w*h)
  for (let i = 0; i < data.length; i++) {
    rgba[4*i] = rgba[4*i+1] = rgba[4*i+2] = dark ? 255 - data[i] : data[i]
    rgba[4*i+3] = 255
  }
  return { rgba, key: fingerprint(w, h, rgba), start: px(header), end: px(end) }
}

const cases = []
function check(layout, style, w, h, dark, a, b, shift) {
  const { reversed, joins } = matchSequence([a.key, b.key], fallback)
  const pair = reversed ? [b,a] : [a,b]
  const [join] = protectEdges(pair.map(p => p.key), joins,
    (i,s,e) => pair[i].rgba.subarray(s*w*4,e*w*4), edgeShift)
  const id = [layout, style, w + 'x' + h, dark ? 'dark' : 'light'].join('/')
  const confirmed = join && !join.review
  const actual = confirmed ? (reversed ? -join.shift : join.shift) : null
  // A valid internal seam removes the first frame's trailing controls and
  // the next frame's leading controls. The outside controls remain intact.
  const min = b.start + shift, max = a.end
  if (shift !== null) assert.ok(min <= max, id + ' has no unobstructed cut')
  const outcome = shift === null ? (confirmed ? 'falseAccept' : 'rejected')
    : !confirmed ? 'abstain' : actual !== shift ? 'wrong'
      : !Number.isInteger(join.cut) || join.cut < min || join.cut > max ? 'unsafe' : 'safe'
  cases.push({ layout, style, outcome })
  if (details) console.log(id, 'expected', shift ?? 'reject', 'actual', actual ?? 'review',
    'cut', join?.cut ?? '-', 'safe range', shift === null ? '-' : [min, max], outcome)
}

for (const [w,h] of [[375,812], [750,1334]]) {
  for (const dark of [false,true]) {
    for (const [index, kind] of layouts.entries()) {
      const seed = baseSeed + index*197 + w*3 + Number(dark)
      const doc = page(w, h, kind, seed)
      const rng = dice(seed)
      const span = h - Math.round(w/375 * 158)
      for (const style of scenarios) {
        const shift = Math.round((rates[style] + rng(121)/1000) * span)
        const frame = d => screen(w, h, dark, doc, d, style, d !== 0)
        check(kind, style, w, h, dark, frame(0), frame(shift), shift)
      }
      // Same UI and layout, independent documents. No valid shift exists.
      const other = page(w, h, kind, seed+49437)
      check(kind, 'unrelated', w, h, dark, screen(w,h,dark,doc,0,'glass',false),
        screen(w,h,dark,other,Math.round(span*0.37),'glass',true), null)
      if (kind === 'list' || kind === 'settings') {
        // Repeat exactly one cell. Many translations are indistinguishable.
        const period = (kind === 'list' ? 78 : 49) * w/375
        const repeated = new Uint8Array(doc.length)
        const start = kind === 'list' ? 0 : 40 * w/375
        const tile = doc.subarray(start*w, (start+period)*w)
        for (let y = 0; y < 2*h; y += period) repeated.set(tile.subarray(0, (2*h-y)*w), y*w)
        const frame = d => screen(w,h,dark,repeated,d,'short',d !== 0)
        check(kind, 'periodic', w, h, dark, frame(0), frame(Math.round(period*2.4)), null)
      }
    }
  }
}

function summary(group) {
  const count = outcome => group.filter(c => c.outcome === outcome).length
  const safe = count('safe'), unsafe = count('unsafe')
  return { n: group.length, exact: safe+unsafe, safe, unsafe, abstain: count('abstain'),
    wrong: count('wrong'), rejected: count('rejected'), falseAccept: count('falseAccept') }
}
const positive = cases.filter(c => scenarios.includes(c.style))
console.table(Object.fromEntries([
  ...layouts.map(layout => [layout, summary(positive.filter(c => c.layout === layout))]),
  ...scenarios.map(style => [style, summary(positive.filter(c => c.style === style))]),
  ['positive', summary(positive)],
  ...['unrelated','periodic'].map(style => [style, summary(cases.filter(c => c.style === style))]),
]))
if (process.argv.includes('--check')) {
  for (const item of cases) {
    assert.ok(['safe', 'rejected', 'abstain'].includes(item.outcome), JSON.stringify(item))
  }
  assert.ok(summary(positive).safe >= 95, 'too few unambiguous matches')
}
