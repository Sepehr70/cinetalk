import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/**
 * Draws the PersonaPlay icon with signed distance fields, no image dependency:
 * dark rounded card, gold film-reel ring, crimson speech bubble outline.
 */
const SIZE = 512
const SS = 3
const out = new Uint8Array(SIZE * SIZE * 4)

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const mix = (a, b, t) => a + (b - a) * t

function sdRoundRect(x, y, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(x - cx) - (halfW - r)
  const qy = Math.abs(y - cy) - (halfH - r)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

function sdCircle(x, y, cx, cy, radius) {
  return Math.hypot(x - cx, y - cy) - radius
}

function sdTriangle(x, y, a, b, c) {
  const side = (p, q) => (x - p[0]) * (q[1] - p[1]) - (y - p[1]) * (q[0] - p[0])
  const s1 = side(a, b)
  const s2 = side(b, c)
  const s3 = side(c, a)
  const neg = s1 < 0 || s2 < 0 || s3 < 0
  const pos = s1 > 0 || s2 > 0 || s3 > 0
  return neg && pos ? 1 : -1
}

const CARD = 232
const cx = SIZE / 2
const cy = SIZE / 2
const reelX = cx - 40
const reelY = cy - 32
const bubbleX = cx + 44
const bubbleY = cy + 34

const holes = []
for (let i = 0; i < 5; i++) {
  const angle = (i / 5) * Math.PI * 2 - Math.PI / 2
  holes.push([reelX + Math.cos(angle) * 62, reelY + Math.sin(angle) * 62])
}

for (let py = 0; py < SIZE; py++) {
  for (let pxi = 0; pxi < SIZE; pxi++) {
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const x = pxi + (sx + 0.5) / SS
        const y = py + (sy + 0.5) / SS

        const card = sdRoundRect(x, y, cx, cy, CARD, CARD, 104)
        if (card > 1) continue

        // Card body: dark charcoal with a warm light from the top-left.
        const t = clamp(Math.hypot(x - 120, y - 100) / 520, 0, 1)
        let cr = mix(31, 11, t)
        let cg = mix(27, 10, t)
        let cb = mix(34, 15, t)

        // Film reel: gold ring with five holes.
        const ring = Math.abs(sdCircle(x, y, reelX, reelY, 132)) - 17
        if (ring < 0) {
          const gt = clamp((x - (reelX - 132) + (y - (reelY - 132))) / 528, 0, 1)
          cr = mix(238, 170, gt)
          cg = mix(199, 112, gt)
          cb = mix(118, 52, gt)
        }

        let holeHit = false
        for (const [hx, hy] of holes) {
          if (sdCircle(x, y, hx, hy, 22) < 0) holeHit = true
        }
        if (sdCircle(x, y, reelX, reelY, 34) < 0) holeHit = true
        if (holeHit) {
          cr = 12
          cg = 11
          cb = 16
        }

        // Speech bubble: crimson outline + solid tail.
        const bubble =
          sdRoundRect(x, y, bubbleX, bubbleY, 128, 104, 48) < 0 ||
          sdTriangle(x, y, [bubbleX - 78, bubbleY + 62], [bubbleX - 6, bubbleY + 62], [bubbleX - 96, bubbleY + 150]) < 0
        const bubbleEdge = Math.abs(sdRoundRect(x, y, bubbleX, bubbleY, 128, 104, 48)) < 20
        const tail = sdTriangle(x, y, [bubbleX - 78, bubbleY + 62], [bubbleX - 6, bubbleY + 62], [bubbleX - 96, bubbleY + 150]) < 0
        if (bubble && (bubbleEdge || tail)) {
          cr = 198
          cg = 62
          cb = 88
        }

        const cover = 1 - clamp(card, 0, 1)
        r += cr * cover
        g += cg * cover
        b += cb * cover
        a += 255 * cover
      }
    }
    const n = SS * SS
    const i = (py * SIZE + pxi) * 4
    out[i] = Math.round(r / n)
    out[i + 1] = Math.round(g / n)
    out[i + 2] = Math.round(b / n)
    out[i + 3] = Math.round(a / n)
  }
}

const crcTable = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([length, typeBuf, data, crcBuf])
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
const px = Buffer.from(out)
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0
  px.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4)
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8
ihdr[9] = 6

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
])

const target = path.join('build', 'icon.png')
fs.mkdirSync('build', { recursive: true })
fs.writeFileSync(target, png)
console.log(`wrote ${target} (${SIZE}x${SIZE}, ${Math.round(png.length / 1024)} KB)`)
