import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32, inflateSync } from 'node:zlib'
import { createPNGStream, encodePNG } from '../CapturePro/png.ts'

function check(width, height, segments, input) {
  const stride = width * 4
  const rgba = input ?? Buffer.alloc(stride * height)
  if (!input) for (let i = 0; i < rgba.length; i++) rgba[i] = i * 29 + (i >> 8)
  let png
  if (segments) {
    const output = []
    const stream = createPNGStream(width, height, bytes => output.push(bytes))
    assert.equal(output.length, 1)
    let row = 0
    for (const rows of segments) {
      const before = output.length
      stream.append(rgba.subarray(row * stride, (row + rows) * stride))
      assert.ok(output.length > before)
      row += rows
    }
    stream.finish()
    assert.ok(output.every(bytes => bytes.length <= 65535 + 5 + 6 + 12))
    png = Buffer.concat(output)
  } else {
    png = Buffer.from(encodePNG(width, height, rgba))
  }
  assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a')
  const chunks = []
  for (let pos = 8; pos < png.length;) {
    const end = pos + 8 + png.readUInt32BE(pos)
    assert.equal(crc32(png.subarray(pos + 4, end)), png.readUInt32BE(end))
    chunks.push([png.toString('ascii', pos + 4, pos + 8), png.subarray(pos + 8, end)])
    pos = end + 4
  }
  const data = chunks.slice(1, -1)
  if (segments) assert.ok(data.length >= segments.length)
  else assert.equal(data.length, 1)
  assert.deepEqual(chunks.map(([name]) => name), ['IHDR', ...data.map(() => 'IDAT'), 'IEND'])
  const header = chunks[0][1]
  assert.equal(header.readUInt32BE(0), width)
  assert.equal(header.readUInt32BE(4), height)
  assert.deepEqual([...header.subarray(8)], [8, 6, 0, 0, 0])
  assert.equal(chunks.at(-1)[1].length, 0)
  const compressed = Buffer.concat(data.map(([, bytes]) => bytes))
  const { buffer: raw, engine } = inflateSync(compressed, { info: true })
  assert.equal(engine.bytesWritten, compressed.length)
  assert.equal(raw.length, (stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const i = (stride + 1) * y
    assert.equal(raw[i], 0)
    assert.deepEqual(raw.subarray(i + 1, i + 1 + stride), rgba.subarray(y * stride, (y + 1) * stride))
  }
  return png.length
}

test('PNG round-trip preserves every RGBA channel across stored block boundaries', () => {
  check(1, 1)
  check(64, 255) // (64 * 4 + 1) * 255 = 65535
  check(64, 256)
  check(16384, 1) // split inside the last pixel
  check(750, 300)
})

test('PNG writer rejects invalid patch sizes before encoding', () => {
  for (const [w, h, count] of [[0, 1, 0], [-1, -1, 4], [1.5, 2, 12], [1, 2, 7]]) {
    assert.throws(() => encodePNG(w, h, new Uint8Array(count)), /RGBA/)
  }
})

test('PNG stream keeps one zlib stream across appends, scanlines and partial pixels', () => {
  check(1, 1, [1])
  check(64, 511, [255, 1, 255]) // first and last blocks are exactly 65535 bytes
  check(16384, 4, [1, 2, 1]) // a block ends in the middle of a pixel
  check(750, 300, [7, 258, 35]) // one append spans many IDATs
})

test('PNG stream compacts solid RGBA spans and preserves adjacent detail', () => {
  const width = 960, height = 140, stride = width * 4
  const rgba = Buffer.alloc(stride * height, Buffer.from([31, 85, 198, 117]))
  for (let y = 0; y < height; y++) {
    const start = y * stride + y * 4
    for (let i = 0; i < 94; i++) rgba[start + i] = y * 11 + i
  }
  assert.ok(check(width, height, [1, 100, 39], rgba) < rgba.length / 4)
  // One filter byte, one literal pixel, then exactly two 258-byte matches.
  check(130, 1, [1], Buffer.alloc(520, 127))
})

test('PNG stream rejects invalid dimensions, partial rows and incorrect final height', () => {
  const output = []
  const write = bytes => output.push(bytes)
  for (const [w, h] of [[0, 2], [2, -1], [1.5, 2], [2, 0x80000000]]) {
    assert.throws(() => createPNGStream(w, h, write))
  }
  assert.equal(output.length, 0)
  const stream = createPNGStream(2, 2, write)
  stream.append(new Uint8Array(8))
  const before = output.length
  for (const size of [0, 7, 9, 16]) assert.throws(() => stream.append(new Uint8Array(size)))
  assert.throws(() => stream.finish())
  assert.equal(output.length, before)
  stream.append(new Uint8Array(8))
  stream.finish()
  assert.throws(() => stream.append(new Uint8Array(8)))
  assert.throws(() => stream.finish())
})
