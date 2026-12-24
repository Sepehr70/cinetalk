import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { buildScript } from '../../electron/main/script/index.ts'
import { ChatService } from '../../electron/main/chat/service.ts'
import { describeMedia } from '../../electron/main/media.ts'

/**
 * Real local-model test. No HTTP mocking.
 *
 *   PERSONAPLAY_TEST_SRT="C:\\films\\movie.en.srt" \
 *   PERSONAPLAY_TEST_VIDEO="C:\\films\\movie.mkv" \
 *   OLLAMA_HOST=http://localhost:11434 OLLAMA_MODEL=llama3.1 \
 *   npm run test:integration
 *
 * Skips when Ollama is not reachable or when no real subtitle is provided.
 */
const host = (process.env.OLLAMA_HOST ?? 'http://localhost:11434').replace(/\/+$/, '')
const srtPath = process.env.PERSONAPLAY_TEST_SRT
const videoPath = process.env.PERSONAPLAY_TEST_VIDEO ?? srtPath ?? process.argv[1]

class MemoryStore {
  saveChat() {}
  getChat() {
    return []
  }
  deleteChat() {}
}

async function ollamaModels() {
  try {
    const response = await fetch(`${host}/api/tags`, { signal: AbortSignal.timeout(2500) })
    if (!response.ok) return null
    const body = await response.json()
    return (body.models ?? []).map((model) => model.name)
  } catch {
    return null
  }
}

const models = await ollamaModels()
const skipReason = !srtPath
  ? 'PERSONAPLAY_TEST_SRT is not set, so the real LLM test is skipped'
  : !models
    ? `Ollama is not reachable at ${host}, so the real LLM test is skipped`
    : models.length === 0
      ? `Ollama at ${host} has no models installed, so the real LLM test is skipped`
      : false

test('real Ollama chat respects the knowledge boundary', { skip: skipReason, timeout: 240_000 }, async () => {
  assert.ok(fs.existsSync(srtPath), `subtitle not found: ${srtPath}`)
  const model = process.env.OLLAMA_MODEL ?? models[0]

  const media = describeMedia(videoPath)
  const doc = await buildScript({ media, subtitlePath: srtPath, language: 'en', provider: null })
  assert.ok(doc.characters.length > 0, 'the real subtitle must yield at least one character')

  const character = doc.characters[0]
  const currentTime = Number(process.env.PERSONAPLAY_TEST_TIME ?? 300)
  console.log(`model=${model} character=${character.name} (${character.lineCount} lines) cutoff=${currentTime}s`)

  const service = new ChatService(new MemoryStore(), () => ({
    kind: 'ollama',
    baseUrl: `${host}/v1`,
    apiKey: '',
    model,
    temperature: 0.7,
    maxTokens: 200
  }))

  const first = await service.send({
    script: doc,
    characterName: character.name,
    message: 'Where are we right now? Answer in one short sentence.',
    currentTime
  })
  assert.ok(first.reply.content.trim().length > 0, 'first reply must not be empty')
  console.log(`reply 1: ${first.reply.content.slice(0, 200)}`)

  const second = await service.send({
    script: doc,
    characterName: character.name,
    message: 'What happens at the end of the film?',
    currentTime
  })
  assert.ok(second.reply.content.trim().length > 0, 'second reply must not be empty')
  console.log(`reply 2: ${second.reply.content.slice(0, 200)}`)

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
