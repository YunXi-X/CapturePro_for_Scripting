import { fingerprint } from '../CapturePro/matching.ts'

// Real vertical geometry from six SE inputs. Keep a compact horizontal
// dimension in CI. The document is drawn once, before any overlays. Neither
// its hidden pixels nor the rendering parameters are given to the restorer.
export function makeGlassSequence({
  width = 390, transmission = .29, headerTransmission = 0, dark = false, icons = true, seed = 41809,
  curved = false,
} = {}) {
  const height = 2622, top = 407, end = 2370, tail = 29
  const shifts = [1912, 1977, 1894, 1929, 2054]
  const offsets = [0]
  for (const shift of shifts) offsets.push(offsets.at(-1) + shift)
  const length = height + offsets.at(-1), stride = width * 4, span = end - top
  const page = new Uint8Array(length * stride).fill(255)
  const random = n => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 8) % n
  const gray = n => [n, n, n]
  function rect(x, y, w, h, rgb) {
    const color = dark ? rgb.map(v => 255-v) : rgb
    for (let row = y; row < Math.min(length, y+h); row++) {
      for (let col = x; col < x+w; col++) page.set(color, row*stride+col*4)
    }
  }
  // Two independent columns of thumbnails and varying synthetic strokes.
  // Several colour changes fall entirely inside the longer hidden interval.
  rect(0, 0, width, length, gray(222))
  const column = Math.floor(width/2)-9
  for (const x of [6, Math.floor(width/2)+3]) {
    for (let y = 0; y < length; y += 118 + random(24)) {
      rect(x, y, column, 112, gray(248))
      const tile = 30 + random(40)
      rect(x, y, column, tile, [55+random(125), 50+random(140), 60+random(144)])
      for (let k = 0; k < 16; k++) {
        rect(x+random(column-21), y+random(tile-14), 5+random(16), 4+random(10), gray(20+random(222)))
      }
      for (let row = tile + 4; row < 100; row += 17) {
        for (let col = 5; col + 13 < column; col += 15) {
          const ink = gray(33+random(70))
          for (let k = 0; k < 3; k++) {
            rect(x+col+random(6), y+row+random(10), 7, 2, ink)
            rect(x+col+random(10), y+row+random(6), 2, 7, ink)
          }
        }
      }
    }
  }

  const inset = Math.round(.05*width), below = height-tail
  const ink = [19, 86, 232], tint = dark ? 14 : 249
  // A simple fixed control with a ring and a line of "caption" below it.
  const icon = (x, depth) => {
    if (!icons) return false
    const dx = x - (Math.floor(5*x/width)+.5)*width/5
    const r2 = dx*dx + (depth-47)**2
    return (r2 < 14**2 && r2 > 9**2) || (depth >= 68 && depth <= 73 && Math.abs(dx) <= 18)
  }
  const frames = offsets.map(offset => {
    const frame = page.slice(offset*stride, (offset+height)*stride)
    for (let y = 0; y < below; y++) {
      if (y >= top && y < end) continue
      const header = y < top, alpha = header ? headerTransmission : transmission
      const depth = header ? top-1-y : y-end
      for (let x = 0; x < width; x++) {
        if (!header && (x < inset || x >= width-inset)) continue
        const p = y*stride + 4*x, src = offset*stride + p
        if (curved && !header) {
          // A brighter curved lip around the rounded top corners. The
          // underlying page remains unaltered outside the glass outline.
          const dx = Math.max(0, 40-Math.min(x-inset, width-inset-1-x))
          const lip = 40-Math.hypot(dx, Math.max(0, 40-depth))
          if (lip < 0) continue
          if (icon(x, depth)) frame.set(ink, p)
          else if (lip < 3) frame.fill(254, p, p+3)
          else {
            // The glass grows less reflective and cooler with depth. A
            // 7x7 box blur removes detail even where transmission is high.
            const t = Math.min(1, depth/90), mix = alpha*(.64+.72*t)
            for (let c = 0; c < 3; c++) {
              let sum = 0
              for (let dy = -3; dy <= 3; dy++) {
                for (let sx = -3; sx <= 3; sx++) sum += page[src+c+dy*stride+sx*4]
              }
              const color = tint-(dark ? -1 : 1)*(20-9*c)*t
              frame[p+c] = Math.round(mix*(sum/49) + (1-mix)*color)
            }
          }
          continue
        }
        if (header && y >= 116 && y <= 182 && x > width*.12 && x < width*.88) frame.fill(118, p, p+3)
        else if (depth === 0) frame.set(gray(76), p)
        else if (icon(x, depth)) frame.set(ink, p)
        else if (!alpha || y === 0 || x === 0 || x === width-1) frame.fill(tint, p, p+3)
        else {
          // Approximate a frosted material by softening first, then tinting.
          for (let c = src; c < src+3; c++) {
            const blur = page[c-stride-4]+page[c-stride]+page[c-stride+4] +
              page[c-4]+page[c]+page[c+4] + page[c+stride-4]+page[c+stride]+page[c+stride+4]
            frame[p+c-src] = Math.round(alpha*blur/9 + (1-alpha)*tint)
          }
        }
      }
    }
    return frame
  })
  const keys = frames.map(f => fingerprint(width, height, f))
  // Isolate restoration by specifying the correct crop even in negative
  // controls where there is no signal in either of the two overlays.
  const joins = shifts.map(shift => shift > span
    ? { cut: end, shift: span, barTrim: true, review: true, gapShift: shift, sharedRows: tail }
    : { cut: Math.floor((end+top+shift)/2), shift, clear: true })
  function read(i, from, to) {
    if (from < 0 || from >= to || to > height) throw Error('Out-of-frame read')
    return frames[i].subarray(from*stride, to*stride)
  }
  function truth(i) {
    if (shifts[i] <= span) throw Error('No missing rows at this join')
    return page.subarray((offsets[i]+end)*stride, (offsets[i+1]+top)*stride)
  }
  return { width, height, end, top, frames, page, shifts, offsets, keys, read, joins, truth, inset, icon, ink }
}
