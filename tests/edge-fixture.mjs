// A and B show the same page, with the same two screen-fixed controls.
// Page row shift+z is visible at y=shift+z in A and y=z in B.
// A control covers the left half at the top and the right half at the bottom.
// In 'split' no horizontal cut works, but every pixel has a clear source.
// In 'gap' the raised, wider controls have a genuinely hidden intersection.
export function makeEdgePair(mode = 'split') {
  if (!['split', 'glass', 'gap', 'glass-gap'].includes(mode)) throw new Error('Unknown edge fixture')
  const gap = mode.endsWith('gap')
  const width = 360, height = 680, shift = 504, overlap = height - shift
  const stride = width * 4
  const clean = new Uint8Array(stride * (height + shift)).fill(255)
  function rect(bytes, x, y, w, h, rgb) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) bytes.set(rgb, row * stride + col * 4)
    }
  }

  // Staggered rows of small, distinct glyph-like marks on a light page.
  let seed = 3749
  const rand = n => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 8) % n
  for (let x = 9; x < width - 10; x += 13) {
    for (let y = 4 + rand(8); y < height + shift - 13; y += 17) {
      const ink = [20 + rand(95), 40 + rand(100), 70 + rand(120)]
      for (let j = 0; j < 4; j++) {
        rect(clean, x + rand(8), y + rand(5), 2, 8, ink)
        rect(clean, x + rand(4), y + rand(11), 6, 2, ink)
      }
    }
  }

  // The labels A and B occupy the same rows. A single full-width seam
  // necessarily discards part of at least one label. X is a negative control.
  const markers = {}
  function label(name, x, color, glyph) {
    const z = 68, y = shift + z
    markers[name] = { x, z, width: 48, height: 40 }
    rect(clean, x, y, 48, 40, color)
    for (const [row, pattern] of glyph.entries()) {
      for (let col = 0; col < 5; col++) {
        if (pattern & (16 >> col)) rect(clean, x + 14 + col * 4, y + 6 + row * 4, 4, 4, [255, 255, 255])
      }
    }
  }
  label('onlyA', 24, [0, 124, 94], [14, 17, 17, 31, 17, 17, 17])
  label('onlyB', 288, [21, 95, 190], [30, 17, 17, 30, 17, 17, 30])
  if (gap) label('hidden', 156, [188, 67, 20], [17, 17, 10, 4, 10, 17, 17])

  const inset = gap ? 8 : 0
  const span = gap ? 244 : 168
  const topBar = { x: inset, y: inset, width: span, height: 116 - inset }
  const bottomBar = { x: width - inset - span, y: height - 116, width: span, height: 116 - inset }
  const maskA = new Uint8Array(width * height), maskB = new Uint8Array(width * height)
  function screen(offset, mask) {
    const rgba = clean.slice(offset * stride, (offset + height) * stride)
    for (const { x, y, width: w, height: h } of [topBar, bottomBar]) {
      rect(rgba, x, y, w, h, [22, 33, 63])
      rect(rgba, x + 3, y + 3, w - 6, h - 6, [172, 204, 225])
      rect(rgba, x + 6, y + 6, w - 12, h - 12, [43, 63, 94])
      for (let row = y + 8; row < y + h - 8; row += 8) {
        rect(rgba, x + 7, row, w - 14, 1, [67, 91, 126])
      }
      for (let i = x + 18; i < x + w - 30; i += 40) {
        rect(rgba, i, y + 38, 21, 21, [236, 243, 247])
        rect(rgba, i + 5, y + 43, 11, 11, [54, 94, 122])
        rect(rgba, i - 2, y + 67, 25, 4, [178, 198, 230])
      }
      for (let r = y; r < y + h; r++) mask.fill(1, r * width + x, r * width + x + w)
    }
    if (mode.startsWith('glass')) {
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue
        for (let c = 0; c < 3; c++) {
          const k = 4 * i + c
          rgba[k] = Math.round(0.73 * rgba[k] + 0.27 * clean[offset * stride + k])
        }
      }
    }
    return rgba
  }
  const a = screen(0, maskA), b = screen(shift, maskB)
  // Screen masks use 1 for occlusion. Overlap visibility uses bit 0 for a
  // clear A pixel and bit 1 for a clear B pixel. Zero means truly missing.
  const visibility = new Uint8Array(width * overlap)
  for (let i = 0; i < visibility.length; i++) {
    visibility[i] = (maskA[shift * width + i] ? 0 : 1) | (maskB[i] ? 0 : 2)
  }
  return { width, height, shift, overlap, a, b, frames: [a, b], clean, maskA, maskB,
    visibility, markers, topBar, bottomBar }
}
