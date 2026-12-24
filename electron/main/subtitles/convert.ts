import type { SubtitleCue } from '../../../src/shared/types.ts'
import { formatTime, parseSubtitles } from './srt.ts'

/**
 * Turns a subtitle file into SRT text.
 *
 * The AI pipeline only reads SRT/WebVTT, but users pick .ass and .sub files
 * too. Those are converted here, so one parser handles every format and the
 * player and the AI always see the same lines.
 */
export function convertToSrt(raw: string, extension: string): string {
  switch (extension) {
    case '.ass':
    case '.ssa':
      return fromAss(raw)
    case '.sub':
      return fromMicroDvd(raw)
    case '.vtt':
      return normalizeVtt(raw)
    default:
      return raw.replace(/^\uFEFF/, '')
  }
}

/** ASS/SSA `Dialogue:` lines, with override tags removed. */
export function fromAss(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  let inEvents = false
  const cues: SubtitleCue[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^\[events\]$/i.test(trimmed)) {
      inEvents = true
      continue
    }
    if (trimmed.startsWith('[') && !/^\[events\]$/i.test(trimmed)) inEvents = false
    if (!inEvents || !/^Dialogue:/i.test(trimmed)) continue
    const body = trimmed.slice('Dialogue:'.length)
    const parts = splitAss(body)
    if (parts.length < 10) continue
    const start = parseAssTime(parts[1])
    const end = parseAssTime(parts[2])
    const text = stripAssTags(parts[9] ?? '')
    if (!text || start === null || end === null) continue
    cues.push({ index: cues.length + 1, start, end: Math.max(end, start + 0.05), text })
  }
  return toSrtText(cues)
}

/** MicroDVD .sub: `{start}{end}text`, times in frames at a declared fps. */
export function fromMicroDvd(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  let fps = 23.976
  const cues: SubtitleCue[] = []
  for (const line of lines) {
    const match = /^\{(\d+)\}\{(\d+)\}(.*)$/.exec(line.trim())
    if (!match) continue
    const start = Number(match[1])
    const end = Number(match[2])
    const text = match[3].replace(/\{[^}]*\}/g, '').replace(/\|/g, ' ').trim()
    if (start === 1 && end === 1 && /^\d+(\.\d+)?$/.test(text)) {
      fps = Number(text)
      continue
    }
    if (!text) continue
    cues.push({
      index: cues.length + 1,
      start: start / fps,
      end: Math.max(end / fps, start / fps + 0.05),
      text
    })
  }
  return toSrtText(cues)
}

/** WebVTT is close to SRT; the parser already accepts `.` timecodes. */
function normalizeVtt(raw: string): string {
  return raw.replace(/^\uFEFF/, '')
}

/** ASS has 9 fixed commas before the text; the text itself may contain more. */
function splitAss(body: string): string[] {
  const parts: string[] = []
  let current = ''
  for (let i = 0; i < body.length; i++) {
    const char = body[i]
    if (char === ',' && parts.length < 9) {
      parts.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  parts.push(current.trim())
  return parts
}

function parseAssTime(value: string): number | null {
  const match = /^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/.exec(value.trim())
  if (!match) return null
  return (
    Number(match[1]) * 3600 +
    Number(match[2]) * 60 +
    Number(match[3]) +
    Number(match[4].padEnd(3, '0')) / 1000
  )
}

function stripAssTags(text: string): string {
  return text
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\N/gi, ' ')
    .replace(/\\h/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function toSrtText(cues: SubtitleCue[]): string {
  return cues
    .map((cue, i) => `${i + 1}\n${formatTime(cue.start)} --> ${formatTime(cue.end)}\n${cue.text}`)
    .join('\n\n')
}

/** True when the text parses as a subtitle. Used by the manual picker. */
export function looksLikeSubtitle(text: string): boolean {
  return parseSubtitles(text).length > 0
}
