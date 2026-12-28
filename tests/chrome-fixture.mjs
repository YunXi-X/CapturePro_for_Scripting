// Six views of one moving page. Four pairs lack a clear common strip.
// The first view has an extra 40 lines of content above the pinned tabs.
// Record the unoccluded page separately so tests need no detected geometry
// to decide whether any original content was omitted or duplicated.
export function makeChromeFeed({ dark = false } = {}) {
  const width = 360, height = 720, search = 72, top = 112, end = 660
  const offsets = [0]
  for (const overlap of [-8, -19, 140, -18, -9]) {
    offsets.push(offsets.at(-1) + end - top - overlap)
  }
  const stride = width * 4
  const page = new Uint8Array((offsets.at(-1) + height) * stride).fill(255)
  let state = 531
  const random = max => ((state = Math.imul(state, 1664525) + 1013904223) >>> 8) % max
  function fill(image, x, y, w, h, value) {
    for (let j = y; j < Math.min(y + h, image.length / stride); j++) {
      const row = j * stride
      for (let i = row + x * 4; i < row + (x + w) * 4; i += 4) {
        image[i] = image[i + 1] = image[i + 2] = dark ? 255 - value : value
      }
    }
  }
  // A dark section title on the first page, then two independent card columns.
  const depth = page.length / stride
  fill(page, 0, 0, width, depth, 238)
  for (const x of [5, 183]) {
    for (let y = search; y < depth;) {
      const rows = 55 + random(88)
      fill(page, x, y, 172, rows, 68 + random(112))
      for (let i = 0; i < 60; i++) {
        fill(page, x + random(132), y + random(rows - 15), 6 + random(34), 3 + random(12), random(250))
      }
      y += rows
      fill(page, x, y, 172, 43, 255)
      for (const line of [y + 6, y + 23]) {
        const count = 5 + random(7)
        for (let i = 0; i < count; i++) {
          fill(page, x + 6 + 14 * i, line + random(5), 10, 2, 35)
          fill(page, x + 6 + 14 * i + random(9), line, 2, 11, 35)
        }
      }
      y += 49
    }
  }
  fill(page, 0, search, width, top - search, 41)
  for (let i = 0; i < 12; i++) fill(page, 12 + 16 * i, search + 7, 10, 14 + random(11), 245)

  const frames = offsets.map((offset, n) => {
    const image = page.slice(offset * stride, (offset + height) * stride)
    fill(image, 0, 0, width, search, 155)
    // Changing clock digits and search suggestions on a fixed background.
    fill(image, 12, 7, 30, 10, 254)
    fill(image, 47, 7, 4 + n, 10, 254)
    fill(image, 297, 7, 50, 10, 254)
    fill(image, 25, 26, 310, 36, 245)
    fill(image, 40, 38, 70 + n * 12, 10, 57)
    if (n > 0) {
      fill(image, 0, search, width, top - search, 251)
      for (let i = 0; i < 4; i++) fill(image, 14 + 90 * i, search + 10, 60, 16, 25 + i * 20)
      fill(image, 15, top - 7, 58, 3, 65)
      fill(image, 0, top - 2, width, 2, 133)
    }
    // An inset row of opaque icons on glass. The underlying card colors
    // change along the whole bar; only the icons and separator are fixed.
    for (let p = end * stride; p < image.length; p += 4) {
      const shade = Math.round(0.20 * image[p] + 0.80 * (dark ? 6 : 249))
      image[p] = image[p + 1] = image[p + 2] = shade
    }
    fill(image, 0, end, width, 2, 53)
    for (let i = 0; i < 5; i++) {
      fill(image, 23 + i * 72, end + 10, 26, 22, 26 + i * 11)
      fill(image, 18 + i * 72, end + 39, 36, 6, 44)
    }
    return image
  })
  return { width, height, search, top, end, offsets, frames, page }
}
