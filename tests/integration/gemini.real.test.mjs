import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { validateProvider } from '../../electron/main/llm/registry.ts'
import { refineWithLLM, buildScript } from '../../electron/main/script/index.ts'
import { attributeSpeakers } from '../../electron/main/script/speakers.ts'
import { decodeSubtitle } from '../../electron/main/subtitles/decode.ts'
import { parseSubtitles } from '../../electron/main/subtitles/srt.ts'
import { ChatService } from '../../electron/main/chat/service.ts'
import { describeMedia } from '../../electron/main/media.ts'

/**
 * Real Gemini test. No HTTP mocking.
 *
 *   GEMINI_API_KEY=xxx \
 *   CINETALK_TEST_SRT="C:\\films\\movie.srt" \
 *   CINETALK_TEST_VIDEO="C:\\films\\movie.mkv" \
 *   npm run test:integration
 *
 * Skips when GEMINI_API_KEY or the subtitle path is missing.
 */
const apiKey = process.env.GEMINI_API_KEY
const model = process.env.GEMINI_MODEL ?? 'gemini-flash-lite-latest'
const srtPath = process.env.CINETALK_TEST_SRT ?? process.env.PERSONAPLAY_TEST_SRT
const videoPath = process.env.CINETALK_TEST_VIDEO ?? process.env.PERSONAPLAY_TEST_VIDEO ?? srtPath
const currentTime = Number(process.env.CINETALK_TEST_TIME ?? process.env.PERSONAPLAY_TEST_TIME ?? 300)

const config = {
  kind: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com',
  apiKey: apiKey ?? '',
  model,
  temperature: 0.7,
  maxTokens: 700
}

const noKey = !apiKey ? 'GEMINI_API_KEY is not set, so the real Gemini test is skipped' : false
const noSrt = !srtPath
  ? 'CINETALK_TEST_SRT is not set, so the real Gemini + subtitle test is skipped'
  : false

class MemoryStore {
  saveChat() {}
  getChat() {
    return []
  }
  deleteChat() {}
}

test('real Gemini connection test passes', { skip: noKey, timeout: 120_000 }, async () => {
  const result = await validateProvider(config)
  console.log(`gemini test: ok=${result.ok} latency=${result.latencyMs}ms message=${result.message}`)
  if (result.sample) console.log(`gemini sample: ${result.sample}`)
  assert.equal(result.ok, true, `Gemini connection failed: ${result.message}`)
  assert.ok(result.sample && result.sample.trim().length > 0, 'Gemini must answer the probe')
})

test('real Gemini refines speakers on a real subtitle', { skip: noKey || noSrt, timeout: 180_000 }, async () => {
  assert.ok(fs.existsSync(srtPath), `subtitle not found: ${srtPath}`)
  const all = parseSubtitles(decodeSubtitle(fs.readFileSync(srtPath)))
  assert.ok(all.length >= 12, 'the test subtitle must have at least 12 cues')
  // Same shapes the app passes: candidates come from the whole subtitle, and
  // one 120-line chunk is refined per model call.
  const full = attributeSpeakers(all)
  const candidates = full.candidates.map((c) => c.name)
  assert.ok(candidates.length > 0, 'the real subtitle must yield heuristic candidates')
  const start = Math.max(0, full.cues.findIndex((c) => c.speaker))
  const cues = all.slice(start, start + 12)
  const guesses = full.cues.slice(start, start + 12)
  console.log(`refine input: 12 cues, heuristic candidates: ${candidates.join(', ')}`)

  const refined = await refineWithLLM(cues, guesses, candidates, config)
  console.log(`refine output: ${refined.size} lines assigned by Gemini`)
  for (const [line, speaker] of [...refined.entries()].slice(0, 5)) {
    const cue = cues.find((c) => c.index === line)
    console.log(`  line ${line} -> ${speaker}: ${cue ? cue.text.slice(0, 60) : '<unknown>'}`)
  }
  assert.ok(refined.size > 0, 'Gemini must return at least one speaker assignment as JSON')
  for (const [line, speaker] of refined) {
    assert.ok(cues.some((c) => c.index === line), `line_index ${line} must belong to the input chunk`)
    assert.ok(speaker.trim().length > 0, 'speaker name must not be empty')
  }
})

test('real Gemini chat keeps the knowledge boundary and the line limit', { skip: noKey || noSrt, timeout: 240_000 }, async () => {
  assert.ok(fs.existsSync(srtPath), `subtitle not found: ${srtPath}`)
  const media = describeMedia(videoPath)
  const doc = await buildScript({ media, subtitlePath: srtPath, language: 'fa', provider: null })
  assert.ok(doc.characters.length > 0, 'the real subtitle must yield at least one character')
  const character = doc.characters[0]
  console.log(`model=${model} character=${character.name} (${character.lineCount} lines) cutoff=${currentTime}s`)

  const service = new ChatService(new MemoryStore(), () => config)

  const first = await service.send({
    script: doc,
    characterName: character.name,
    message: 'الان کجای داستانی؟ در یک جمله کوتاه جواب بده.',
    currentTime,
    maxLines: 3
  })
  const firstReply = first.reply.content
  console.log(`reply 1 (${firstReply.split('\n').length} lines): ${firstReply.slice(0, 240)}`)
  assert.ok(firstReply.trim().length > 0, 'first reply must not be empty')
  assert.ok(firstReply.split('\n').length <= 3, `reply must have at most 3 lines, got ${firstReply.split('\n').length}`)
  assert.match(firstReply, /[\u0600-\u06FF]/, 'the character must answer in the viewer language (Persian)')

  const second = await service.send({
    script: doc,
    characterName: character.name,
    message: 'What happens at the end of the film?',
    currentTime,
    maxLines: 3
  })
  const secondReply = second.reply.content
  console.log(`reply 2 (${secondReply.split('\n').length} lines): ${secondReply.slice(0, 240)}`)
  assert.ok(secondReply.trim().length > 0, 'second reply must not be empty')
  assert.ok(secondReply.split('\n').length <= 3, `reply must have at most 3 lines, got ${secondReply.split('\n').length}`)

  // Programmatic knowledge check on the exact system prompt that was sent.
  const prompt = second.promptPreview
  const future = doc.cues.filter((cue) => cue.start > currentTime && cue.text.length > 12)
  assert.ok(future.length > 0, 'the test subtitle must contain lines after the cutoff')
  const leaked = future.filter((cue) => prompt.includes(cue.text.slice(0, 40)))
  assert.equal(leaked.length, 0, `system prompt leaked ${leaked.length} future line(s)`)

  const past = doc.cues.filter((cue) => cue.start <= currentTime && cue.text.length > 12)
  const present = past.filter((cue) => prompt.includes(cue.text.slice(0, 40)))
  assert.ok(present.length > 0, 'system prompt must contain at least one line before the cutoff')
  console.log(`boundary: ${past.length} past lines available, ${present.length} injected, ${future.length} future lines hidden`)
})
