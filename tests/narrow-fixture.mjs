// Two screenshots of a continuous document. The dock covers most of the
// common content, but a strip of the moving page remains visible below it.
// That strip can establish the scroll distance. A cut there would keep the
// dock in the result. Negative overlap means there is NO safe horizontal cut.
export function makeNarrowPair({
  width = 390, height = 844, columns = 2, dark = false, seed = 2317,
  header = .145, footer = .102, exposed = .024, overlap = 8, blank = false, sparse = false,
} = {}) {
  const h = n => Math.round(height * n), w = n => Math.round(width * n)
  const top = h(header), end = height - h(footer), below = height - h(exposed)
  const shift = end - top - overlap
  const stride = width * 4
  const page = new Uint8Array((height + shift) * stride).fill(255)
  const rand = n => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 8) % n
  function box(bytes, x, y, dx, dy, value) {
    for (let v = y; v < y + dy && v * stride < bytes.length; v++) {
      for (let i = v * stride + 4 * x; i < v * stride + 4 * (x + dx); i += 4) {
        bytes[i] = bytes[i + 1] = bytes[i + 2] = dark ? 255 - value : value
      }
    }
  }
  const char = Math.max(10, w(.034)), stroke = Math.max(1, Math.round(char / 7))
  function line(x, y, length) {
    for (let i = x; i + char < x + length; i += char) {
      const ink = 28 + rand(69)
      for (let j = 0; j < 4; j++) {
        const n = Math.floor(char * .48)
        box(page, i + rand(n), y + rand(char - stroke), n, stroke, ink)
        box(page, i + rand(char - stroke), y + rand(n), stroke, n, ink)
      }
    }
  }
  box(page, 0, 0, width, height + shift, 225)
  const pad = w(.022), card = Math.floor((width - pad) / columns) - pad
  for (let c = 0; c < columns; c++) {
    const x = pad + c * (card + pad)
    box(page, x, 0, card, height + shift, 253 - c * 24)
    for (let y = char; y < height + shift; y += char * 2) {
      if (y >= Math.min(end, top + shift) - char * 2 && y < height + char) continue
      line(x + stroke, y, card - rand(Math.floor(card / 3)) - stroke)
    }
    // The same card may have a mostly blank margin right at the seam.
    // For the other layout the first screen sees just the top of a title.
    if (!blank && (!sparse || c === 0)) line(x + stroke, end - Math.min(4, overlap), card - stroke)
    // This second text line is clearly visible in BOTH originals, but
    // below the dock on the first one, even when a true gap precedes it.
    if (sparse) line(x + Math.floor(card / 2), below + 1, char * 3)
    else line(x + stroke, below + 1, card - stroke)
    if (overlap < 0) {
      // A colored rule in the missing rows lets the test distinguish
      // identical-looking blank card margins from an actually complete page.
      box(page, x, end, card, -overlap, 143)
    }
  }
  const frames = [0, shift].map(offset => {
    const image = page.slice(offset * stride, (offset + height) * stride)
    box(image, 0, 0, width, top, 116)
    box(image, w(.11), h(.043), w(.78), h(.032), 249)
    box(image, w(.14), h(.052), w(.19), h(.013), 96)
    for (let i = 0; i < 3; i++) box(image, w(.07 + .32 * i), top - h(.037), w(.20), h(.019), 243)
    box(image, 0, top - 2, width, 2, 43)
    const inset = w(.05)
    for (let y = end; y < below; y++) {
      for (let x = inset; x < width - inset; x++) {
        const p = y * stride + x * 4
        const source = offset * stride + p
        const blur = (page[source - stroke * 4] + page[source] + page[source + stroke * 4]) / 3
        const value = Math.round(.84 * (dark ? 7 : 248) + .16 * blur)
        image[p] = image[p + 1] = image[p + 2] = value
      }
    }
    box(image, inset, end, width - 2 * inset, 2, 62)
    for (let i = 0; i < 5; i++) box(image, w(.10 + i * .18), end + h(.021), w(.078), h(.026), 49)
    return image
  })
  return { width, height, top, end, below, shift, overlap, frames, page }
}
