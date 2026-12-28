const width = 360, height = 680, shift = 260
const top = 80, end = 600, depth = 160, stride = width * 4

function rect(image, x, y, w, h, color) {
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) image.set(color, j * stride + i * 4)
  }
}

// Two independently typeset columns with different thumbnails and pseudo-glyphs.
function article() {
  const image = new Uint8Array(stride * (height + shift)).fill(255)
  let seed = 1387
  const rand = n => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 8) % n
  for (const x of [8, 188]) {
    for (let y = 7; y + 66 < height + shift; y += 70 + rand(8)) {
      const color = [rand(175), 40 + rand(125), 70 + rand(168)]
      rect(image, x, y, 34, 34, color)
      for (let k = 0; k < 9; k++) rect(image, x + rand(27), y + rand(27), 7, 7, [239, 245, 238])
      for (let row = 0; row < 4; row++) {
        const left = row < 2 ? 40 : 0
        const count = Math.floor((164 - left) / 12) - rand(3)
        const ink = row ? [80, 87, 91] : [22, 26, 34]
        for (let col = 0; col < count; col++) {
          const px = x + left + col * 12, py = y + row * 16
          for (let k = 0; k < 3; k++) {
            rect(image, px + rand(4), py + rand(10), 6, 2, ink)
            rect(image, px + rand(9), py + rand(5), 2, 7, ink)
          }
        }
      }
      rect(image, x, y + 65, 164, 1, [192, 201, 208])
    }
  }
  return image
}

// a[340..600) and b[80..340) show the same article. Distort the last 160
// rows of a and the first 160 of b, leaving 60 rows with two damaged copies.
// In mixed mode only a's right and b's left column are damaged.
export function makePair(mode = 'clean') {
  if (!['clean', 'blur', 'strong', 'wave', 'stretch', 'mixed'].includes(mode)) throw new Error(mode)
  const clean = article()
  function screen(offset) {
    const out = clean.slice(offset * stride, (offset + height) * stride)
    for (const y of [0, end]) rect(out, 0, y, width, 80, [24, 34, 51])
    rect(out, 118, 33, 124, 14, [241, 244, 250])
    for (let x = 34; x < width; x += 72) rect(out, x, 627, 21, 21, [164, 202, 239])
    if (mode === 'clean') return out

    const mixed = mode === 'mixed'
    for (let p = 0; p < depth; p++) {
      const y = offset ? top + p : end - 1 - p
      const t = 1 - p / depth
      // Different blur strengths prevent two identical soft copies from
      // passing as a clean match in the stronger restoration demo.
      const r = mode === 'strong' ? (offset ? 2 : 1) + Math.floor(2 * t)
        : mode === 'blur' ? 1 + Math.floor(3 * t) : mixed ? 1 : 0
      const stretch = mode === 'stretch' || (mixed && offset)
      for (let x = 0; x < width; x++) {
        if (mixed && (offset ? x >= 174 : x < 186)) continue
        const wave = mode === 'wave' || (mixed && !offset)
        const sx = x + (wave ? Math.round(6 * t * Math.cos(y / 11)) : 0)
        const dy = stretch ? (offset ? 1 : -1) * 14 * t : wave ? 8 * t * Math.sin(x / 19) : 0
        const sy = offset + y + Math.round(dy)
        for (let c = 0; c < 3; c++) {
          let sum = 0
          for (let j = sy - r; j <= sy + r; j++) {
            for (let i = sx - r; i <= sx + r; i++) {
              sum += clean[j * stride + 4 * Math.max(0, Math.min(width - 1, i)) + c]
            }
          }
          out[y * stride + 4 * x + c] = Math.round(sum / (2 * r + 1) ** 2)
        }
      }
    }
    return out
  }
  const shared = { start: end - depth, end: shift + top + depth }
  return { width, height, shift, bounds: { top, end }, shared, a: screen(0), b: screen(shift), clean }
}
