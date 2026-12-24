import type { SubtitleCue } from '../../../src/shared/types.ts'

const TIMECODE = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/

/**
 * Parses SubRip (.srt) and WebVTT (.vtt) text into a cue list.
 * Times are seconds as floating point numbers.
 */
export function parseSubtitles(raw: string): SubtitleCue[] {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const blocks = text.split(/\n{2,}/)
  const cues: SubtitleCue[] = []
  let index = 0

  for (const block of blocks) {
    const lines = block.split('\n').filter((line) => line.trim().length > 0)
    if (lines.length === 0) continue
    const timeLineIndex = lines.findIndex((line) => TIMECODE.test(line))
    if (timeLineIndex === -1) continue

    const match = TIMECODE.exec(lines[timeLineIndex])
    if (!match) continue
    const start = toSeconds(match[1], match[2], match[3], match[4])
    const end = toSeconds(match[5], match[6], match[7], match[8])
    const body = lines
      .slice(timeLineIndex + 1)
      .join('\n')
      .trim()
    if (!body) continue

    index += 1
    cues.push({ index, start, end: Math.max(end, start + 0.05), text: cleanCueText(body) })
  }

  return cues
}

export function cleanCueText(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\u266a/g, '')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .trim()
}

function toSeconds(h: string, m: string, s: string, ms: string): number {
  const millis = ms.padEnd(3, '0').slice(0, 3)
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(millis) / 1000
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00:00,000'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ms = Math.round((seconds - total) * 1000)
  return `${pad(h)}:${pad(m)}:${pad(s)},${String(ms).padStart(3, '0')}`
}

export function toSrt(cues: SubtitleCue[]): string {
  return cues
    .map(
      (cue, i) =>
        `${i + 1}\n${formatTime(cue.start)} --> ${formatTime(cue.end)}\n${
          cue.speaker ? `${cue.speaker}: ` : ''
        }${cue.text}`
    )
    .join('\n\n')
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}
