// A scrolling card feed with a header that pins after the first screen and
// a raised translucent dock. Offsets describe the page before compositing.
// Positive overlaps are clear rows in both frames, as a fraction of height.
export function makeFeed({
  width = 1206, height = 2622, columns = 2, dark = false, seed = 123,
  overlaps = [.25, .035, .18, .024, -.18],
  searchRatio = .105, topRatio = .16, bottomRatio = .095,
} = {}) {
  const h = f => Math.round(f * height), w = f => Math.round(f * width)
  const search = h(searchRatio), top = h(topRatio), end = height - h(bottomRatio)
  const clear = overlaps.map(h)
  const shifts = clear.map(rows => end - top - rows)
  const offsets = [0]
  for (const dy of shifts) offsets.push(offsets.at(-1) + dy)
  const pageHeight = offsets.at(-1) + height
  const random = n => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 8) % n

  // Build one continuous page so the expected displacement is independent
  // of any crop or feature detector. Each column has its own card heights.
  const page = new Uint8Array(width * pageHeight).fill(226)
  function box(canvas, x, y, dx, dy, shade) {
    for (let r = y; r < y + dy; r++) {
      const start = r * width + x
      canvas.fill(shade, start, start + dx)
    }
  }
  const gutter = w(.018), card = Math.floor((width - (columns + 1) * gutter) / columns)
  const glyph = w(.032)
  for (let col = 0; col < columns; col++) {
    const x = gutter + col * (card + gutter)
    for (let y = 0; y < pageHeight;) {
      const picture = h(.13) + random(h(.10)), lines = 1 + random(2)
      const depth = picture + (lines + 2) * glyph
      box(page, x, y, card, depth, 253)
      // Overlapping shapes and slanted edges create detail at
      // several scales, including within the very short overlaps.
      const base = 60 + random(94), slope = (random(150) - 75) / 100
      for (let row = 0; row < picture; row++) {
        const start = (y + row) * width + x
        const phase = Math.round(slope * row) + card
        for (let i = 0; i < card; i++) {
          page[start + i] = base + ((phase + i) % glyph) + random(19)
        }
      }
      for (let k = 0; k < 45; k++) {
        const dx = 2 + random(Math.floor(card / 3)), dy = 2 + random(Math.floor(picture / 3))
        box(page, x + random(card - dx), y + random(picture - dy), dx, dy, 28 + random(212))
      }
      const foot = y + picture + Math.floor(glyph / 2)
      const stroke = Math.max(1, Math.round(glyph / 9))
      for (let line = 0; line < lines; line++) {
        const len = Math.floor(card / glyph) - 1 - random(4)
        for (let i = 0; i < len; i++) {
          const cx = x + Math.floor(glyph / 2) + i * glyph, cy = foot + line * glyph
          for (let j = 0; j < 3; j++) {
            const r = Math.floor(glyph / 2)
            box(page, cx + random(r), cy + random(stroke * 3), stroke, r, 32)
            box(page, cx + random(stroke * 3), cy + random(r), r, stroke, 32)
          }
        }
      }
      box(page, x + gutter, foot + lines * glyph, Math.floor(card * .42), Math.ceil(glyph * .48), 149)
      y += depth + gutter
    }
  }

  // A search field stays stationary. Only the later screens show the tab row.
  const dockHeight = height - end
  const icons = end + Math.round(.28 * dockHeight)
  const tabs = top - h(.009) + h(.005)
  const frames = offsets.map((offset, index) => {
    const screen = page.slice(offset * width, (offset + height) * width)
    box(screen, 0, 0, width, search, 89)
    box(screen, w(.09), Math.round(.48 * search), w(.82), Math.round(search * .40), 245)
    box(screen, w(.12), Math.round(.57 * search), w(.29), Math.round(.13 * search), 121)
    if (index > 0) {
      box(screen, 0, search, width, top - search, 248)
      for (let i = 0; i < 4; i++) {
        box(screen, w(.04 + .25 * i), search + h(.013), w(.16), h(.017), 58 + 28 * i)
      }
      box(screen, w(.05), top - h(.009), w(.14), h(.005), 64)
      box(screen, 0, top - 2, width, 2, 186)
    }
    // The dock leaves the page visible below it and at either side. The
    // fixed icons sit well inside its edges. Its backing changes with scroll.
    const edge = w(.063), blur = Math.max(1, w(.004))
    for (let y = end; y < height - Math.round(dockHeight * .16); y++) {
      for (let x = edge; x < width - edge; x++) {
        const p = (offset + y) * width + x
        const intensity = (page[p - blur] + page[p] + page[p + blur]) / 3
        screen[y * width + x] = Math.round(248 * .78 + intensity * .22)
      }
    }
    for (let i = 0; i < 5; i++) {
      box(screen, w(.108 + .175 * i), icons, w(.075), Math.round(.29 * dockHeight), 44 + i * 10)
    }
    const rgba = new Uint8Array(screen.length * 4)
    for (let i = 0; i < screen.length; i++) {
      const v = dark ? 255 - screen[i] : screen[i]
      rgba[4 * i] = v
      rgba[4 * i + 1] = v
      rgba[4 * i + 2] = v
      rgba[4 * i + 3] = 255
    }
    return rgba
  })
  return { width, height, frames, offsets, shifts, search, top, end, icons, tabs, overlaps: clear }
}
