/**
 * Subtitles in the wild are UTF-8, UTF-8 with BOM, UTF-16LE or UTF-16BE.
 * Reading a UTF-16 file as UTF-8 gives NUL bytes and destroys the timecodes,
 * so decode explicitly instead of trusting fs.readFileSync('utf8').
 */
export function decodeSubtitle(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buffer.subarray(3))
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2))
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2))
    swapped.swap16()
    return new TextDecoder('utf-16le').decode(swapped)
  }

  // No BOM: a UTF-16 text file has a zero byte in every odd (LE) or even (BE) index.
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096))
  let oddZeros = 0
  let evenZeros = 0
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) {
      if (i % 2 === 1) oddZeros++
      else evenZeros++
    }
  }
  if (oddZeros > sample.length / 8 && oddZeros > evenZeros * 4) {
    return new TextDecoder('utf-16le').decode(buffer)
  }
  if (evenZeros > sample.length / 8 && evenZeros > oddZeros * 4) {
    const swapped = Buffer.from(buffer)
    if (swapped.length % 2 !== 0) return new TextDecoder('utf-8').decode(buffer)
    swapped.swap16()
    return new TextDecoder('utf-16le').decode(swapped)
  }

  return new TextDecoder('utf-8').decode(buffer)
}
