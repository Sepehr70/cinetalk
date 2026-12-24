import fs from 'node:fs'

/**
 * OpenSubtitles movie hash.
 *
 * Sum of the 64-bit little-endian words of the first and last 64 KiB of the
 * file plus the file size, modulo 2^64. See the OpenSubtitles hashing
 * reference implementation (moviehash.py).
 */
export function movieHash(filePath: string): string {
  const CHUNK = 65536
  const stat = fs.statSync(filePath)
  const size = stat.size
  const buffer = Buffer.alloc(CHUNK * 2)
  const fd = fs.openSync(filePath, 'r')
  try {
    const headRead = fs.readSync(fd, buffer, 0, CHUNK, 0)
    let tailRead = 0
    if (size > CHUNK) {
      tailRead = fs.readSync(fd, buffer, CHUNK, CHUNK, Math.max(0, size - CHUNK))
    }
    return hashBuffer(buffer.subarray(0, headRead + tailRead), size)
  } finally {
    fs.closeSync(fd)
  }
}

export function hashBuffer(data: Buffer, size: number): string {
  const MAX = 2n ** 64n
  let sum = 0n
  const words = Math.floor(data.length / 8)
  for (let i = 0; i < words; i++) {
    sum = (sum + data.readBigUInt64LE(i * 8)) % MAX
  }
  sum = (sum + BigInt(size)) % MAX
  return sum.toString(16).padStart(16, '0')
}
