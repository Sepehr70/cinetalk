import crypto from 'node:crypto'

/** Stable id for a subtitle's text, so chats can be keyed by it. */
export function hashText(text: string): string {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16)
}
