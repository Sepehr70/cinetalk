import fs from 'node:fs'
import path from 'node:path'
import { buildScript } from '../electron/main/script/index.ts'
import { decodeSubtitle } from '../electron/main/subtitles/decode.ts'
import { parseSubtitles } from '../electron/main/subtitles/srt.ts'
import { describeMedia } from '../electron/main/media.ts'

/**
 * Runs the real pipeline (media identity -> SRT -> speakers -> profiles) on a
 * real video and a real subtitle file, then writes a JSON report.
 *
 *   node --experimental-transform-types scripts/run-pipeline.mjs <video> <srt> <out.json>
 */
const [video, srt, outFile] = process.argv.slice(2)
if (!video || !srt || !outFile) {
  console.error('usage: run-pipeline.mjs <video> <srt> <out.json>')
  process.exit(2)
}

const started = Date.now()
const buffer = fs.readFileSync(srt)
const decoded = decodeSubtitle(buffer)
const cues = parseSubtitles(decoded)
const media = describeMedia(path.resolve(video))

const doc = await buildScript({
  media,
  subtitlePath: path.resolve(srt),
  language: 'unknown',
  provider: null
})

const report = {
  generatedAt: new Date().toISOString(),
  durationMs: Date.now() - started,
  inputs: {
    video: path.resolve(video),
    subtitle: path.resolve(srt),
    subtitleBytes: buffer.length,
    encoding:
      buffer[0] === 0xff && buffer[1] === 0xfe
        ? 'utf-16le-bom'
        : buffer[0] === 0xfe && buffer[1] === 0xff
          ? 'utf-16be-bom'
          : buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
            ? 'utf-8-bom'
            : 'utf-8'
  },
  movie: {
    key: doc.movieKey,
    title: doc.title,
    year: doc.year,
    path: doc.path,
    subtitleHash: doc.subtitleHash,
    attribution: doc.attribution
  },
  totals: {
    cues: cues.length,
    attributedCues: doc.cues.filter((cue) => cue.speaker).length,
    characters: doc.characters.length
  },
  firstAttributedLines: doc.cues.slice(0, 20).map((cue) => ({
    index: cue.index,
    start: cue.start,
    end: cue.end,
    speaker: cue.speaker ?? null,
    confidence: cue.confidence ?? 0,
    text: cue.text.slice(0, 160)
  })),
  roster: doc.characters.map((character) => ({
    name: character.name,
    aliases: character.aliases,
    lineCount: character.lineCount,
    tone: character.tone,
    firstLine: character.firstLine,
    lastLine: character.lastLine,
    topWords: character.vocabulary.slice(0, 8).map((word) => `${word.word}(${word.count})`)
  })),
  fullProfile: doc.characters[0] ?? null
}

fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8')

console.log(`video      : ${report.inputs.video}`)
console.log(`subtitle   : ${report.inputs.subtitle} (${report.inputs.encoding}, ${buffer.length} bytes)`)
console.log(`cues       : ${report.totals.cues}`)
console.log(`attributed : ${report.totals.attributedCues}`)
console.log(`characters : ${report.totals.characters} ${report.roster.map((c) => `${c.name}(${c.lineCount})`).join(', ')}`)
console.log(`wrote      : ${outFile}`)
