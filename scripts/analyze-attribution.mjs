import fs from 'node:fs'
import { decodeSubtitle } from '../electron/main/subtitles/decode.ts'
import { parseSubtitles } from '../electron/main/subtitles/srt.ts'
import { attributeSpeakers } from '../electron/main/script/speakers.ts'
import { buildProfiles } from '../electron/main/script/profiles.ts'

/**
 * Diagnoses speaker attribution on a real subtitle:
 *   node --experimental-transform-types scripts/analyze-attribution.mjs <srt> [out.json]
 */
const srt = process.argv[2]
const outFile = process.argv[3]
const cues = parseSubtitles(decodeSubtitle(fs.readFileSync(srt)))
const { cues: attributed, candidates } = attributeSpeakers(cues)
const profiles = buildProfiles(attributed)

const unattributed = attributed.filter((cue) => !cue.speaker)
const byIndex = new Map(attributed.map((cue) => [cue.index, cue]))

const firstUnattributed = unattributed.slice(0, 20).map((cue) => ({
  index: cue.index,
  start: cue.start,
  text: cue.text,
  previousAttributed: (() => {
    for (let i = cue.index - 2; i >= 0; i--) {
      const found = byIndex.get(i + 1)
      if (found?.speaker) return `#${found.index} ${found.speaker}: ${found.text.slice(0, 60)}`
    }
    return null
  })(),
  nextAttributed: (() => {
    for (let i = cue.index; i < attributed.length; i++) {
      const found = byIndex.get(i + 1)
      if (found?.speaker) return `#${found.index} ${found.speaker}: ${found.text.slice(0, 60)}`
    }
    return null
  })()
}))

const gaps = []
let last = null
for (const cue of attributed) {
  if (cue.speaker) {
    if (last !== null) gaps.push(Number((cue.start - last).toFixed(1)))
    last = cue.start
  }
}
gaps.sort((a, b) => a - b)

const report = {
  subtitle: srt,
  totalCues: cues.length,
  attributedCues: attributed.length - unattributed.length,
  unattributedCues: unattributed.length,
  candidates: candidates.map((c) => ({ name: c.name, count: c.count })),
  profiles: profiles.map((p) => ({ name: p.name, lines: p.lineCount })),
  gapsBetweenAttributedLines: {
    median: gaps[Math.floor(gaps.length / 2)] ?? null,
    over12s: gaps.filter((g) => g > 12).length,
    over60s: gaps.filter((g) => g > 60).length,
    max: gaps.length ? gaps[gaps.length - 1] : null
  },
  first20Unattributed: firstUnattributed
}

console.log(`total=${report.totalCues} attributed=${report.attributedCues} unattributed=${report.unattributedCues}`)
console.log(`candidates: ${report.candidates.map((c) => `${c.name}(${c.count})`).join(', ')}`)
console.log(`profiles  : ${report.profiles.map((p) => `${p.name}(${p.lines})`).join(', ')}`)
console.log(`gaps      : median=${report.gapsBetweenAttributedLines.median}s over12s=${report.gapsBetweenAttributedLines.over12s} over60s=${report.gapsBetweenAttributedLines.over60s} max=${report.gapsBetweenAttributedLines.max}s`)
console.log('unattributed #1-20:')
for (const line of firstUnattributed) {
  console.log(`  #${line.index} [${line.start.toFixed(1)}s] ${line.text.slice(0, 70)}`)
}

if (outFile) {
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8')
  console.log(`wrote ${outFile}`)
}
