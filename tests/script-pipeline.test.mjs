import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { attributeSpeakers, extractNameCandidates } from '../electron/main/script/speakers.ts'
import { buildProfiles } from '../electron/main/script/profiles.ts'
import { buildScript, parseJsonLines, refineWithProvider } from '../electron/main/script/index.ts'
import { buildSystemPrompt, buildChatMessages, sampleLines } from '../electron/main/chat/prompt.ts'
import { parseSubtitles } from '../electron/main/subtitles/srt.ts'

const SRT = `1
00:00:01,000 --> 00:00:04,000
Sauron, the ring cannot stay here.

2
00:00:05,000 --> 00:00:08,000
You are a fool, Gandalf. The ring is mine.

3
00:00:09,000 --> 00:00:12,000
Gandalf, listen to me. We must leave tonight.

4
00:00:13,000 --> 00:00:16,000
The mountain will burn, Sauron. I have seen the fire.

5
00:00:17,000 --> 00:00:20,000
Gandalf, you speak of fire and death again.

6
00:00:21,000 --> 00:00:24,000
Sauron, your death is closer than you think.

7
00:00:25,000 --> 00:00:28,000
I will fight you, Gandalf. I will destroy you.

8
00:30:00,000 --> 00:30:04,000
The future is dark, Gandalf. The ring will win.
`

test('extracts character names from dialogue', () => {
  const cues = parseSubtitles(SRT)
  const names = extractNameCandidates(cues).map((c) => c.name)
  assert.ok(names.includes('Sauron'), `expected Sauron in ${names}`)
  assert.ok(names.includes('Gandalf'), `expected Gandalf in ${names}`)
})

test('attributes speakers and builds profiles', () => {
  const cues = parseSubtitles(SRT)
  const { cues: attributed } = attributeSpeakers(cues)
  const spoken = attributed.filter((cue) => cue.speaker)
  assert.ok(spoken.length >= 6, 'most lines should get a speaker')

  const profiles = buildProfiles(attributed)
  assert.ok(profiles.length >= 2)
  const sauron = profiles.find((p) => p.name === 'Sauron')
  assert.ok(sauron, 'Sauron profile missing')
  assert.ok(sauron.lineCount > 0)
  assert.ok(sauron.vocabulary.some((v) => v.word === 'ring' || v.word === 'fight'))
})

const PERSIAN_SRT = `1
00:00:01,000 --> 00:00:04,000
کیتی، مشکل اون چیه؟

2
00:00:05,000 --> 00:00:08,000
هیچی، فقط یه بیماری به اسم ایکس‌پی داره

3
00:00:09,000 --> 00:00:12,000
چارلی، نور خورشید بهش صدمه میزنه

4
00:00:13,000 --> 00:00:16,000
می‌دونم، ولی کیتی نباید بیرون بره

5
00:00:17,000 --> 00:00:20,000
چارلی، منم زیاد نمی‌تونم زیر آفتاب باشم

6
00:00:21,000 --> 00:00:24,000
کیتی، می‌کنم هر کاری که لازم باشه
`

test('finds names in Persian dialogue and drops verbs', () => {
  const cues = parseSubtitles(PERSIAN_SRT)
  const names = extractNameCandidates(cues).map((c) => c.name)
  assert.ok(names.includes('کیتی'), `expected کیتی in ${names}`)
  assert.ok(names.includes('چارلی'), `expected چارلی in ${names}`)
  assert.ok(!names.some((name) => name.startsWith('می')), `verbs leaked: ${names}`)

  const { cues: attributed } = attributeSpeakers(cues)
  assert.ok(attributed.filter((cue) => cue.speaker).length >= 4)
  const profiles = buildProfiles(attributed)
  assert.ok(profiles.length >= 1)
  assert.ok(profiles[0].vocabulary.length > 0, 'Persian vocabulary must not be empty')
})

test('English contractions are not character names', () => {
  const srt = `1
00:00:01,000 --> 00:00:02,000
I'm sure I'll see Henry's boat tonight.

2
00:00:03,000 --> 00:00:04,000
Don't worry, Susan. It's fine, you're safe.

3
00:00:05,000 --> 00:00:06,000
I'm going to Henry's house now.

4
00:00:07,000 --> 00:00:08,000
Let's ask Susan, she's not home.
`
  const names = extractNameCandidates(parseSubtitles(srt)).map((c) => c.name)
  assert.ok(names.includes('Henry'), `expected Henry in ${names}`)
  assert.ok(names.includes('Susan'), `expected Susan in ${names}`)
  for (const bad of ["I'm", "I'll", "It's", "Don't", "Let's", "You're", "She's", 'Cause']) {
    assert.ok(!names.includes(bad), `contraction leaked as a name: ${bad} in ${names}`)
  }
})

test('parses messy LLM JSON', () => {
  assert.deepEqual(parseJsonLines('{"lines":[{"line_index":3,"speaker":"Sauron"}]}'), [
    { line_index: 3, speaker: 'Sauron' }
  ])
  assert.deepEqual(parseJsonLines('Sure! [{"line_index":1,"speaker":"Gandalf"}]'), [
    { line_index: 1, speaker: 'Gandalf' }
  ])
  assert.deepEqual(parseJsonLines('no json here'), [])
})

test('splits a chunk when the model reply is cut short', async () => {
  const cues = Array.from({ length: 40 }, (_, i) => ({
    index: i + 1,
    start: i * 2,
    end: i * 2 + 1,
    text: `Line ${i + 1}`
  }))
  const heuristic = attributeSpeakers(cues).cues
  const calls = []
  const provider = {
    id: 'fake',
    async complete(messages) {
      const input = messages[1].content
      const rows = input.split('\n').filter((line) => /^\d+\|/.test(line))
      calls.push(rows.length)
      if (rows.length > 20) return '{"lines": [{"line_index": 1, "speaker": "Sauron"}, {"line_index": 2, "spe' // truncated
      return JSON.stringify({ lines: rows.map((row) => ({ line_index: Number(row.split('|')[0]), speaker: 'Gandalf' })) })
    }
  }
  const result = await refineWithProvider(provider, cues, heuristic, ['Sauron', 'Gandalf'])
  assert.ok(calls.some((n) => n > 20), `expected a split call, got ${calls}`)
  assert.ok(calls.some((n) => n <= 20), `expected smaller retry chunks, got ${calls}`)
  assert.equal(result.size, cues.length)
  assert.equal(result.get(cues[0].index), 'Gandalf')
})

test('builds a full script offline', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'personaplay-test-'))
  const file = path.join(dir, 'The.Lord.of.the.Rings.2001.1080p.mkv')
  fs.writeFileSync(file, Buffer.alloc(2048))
  const subtitlePath = path.join(dir, 'subs.srt')
  fs.writeFileSync(subtitlePath, SRT, 'utf8')

  const doc = await buildScript({
    media: {
      path: file,
      fileName: path.basename(file),
      title: 'The Lord of the Rings',
      year: 2001,
      hash: 'abc',
      hashShort: 'abc-2048',
      size: 2048,
      duration: 0,
      width: 0,
      height: 0
    },
    subtitlePath,
    language: 'en',
    provider: null
  })

  assert.equal(doc.attribution, 'heuristic')
  assert.equal(doc.cues.length, 8)
  assert.equal(doc.title, 'The Lord of the Rings')
  assert.ok(doc.characters.length >= 1)
  assert.ok(doc.subtitleHash.length === 16)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('system prompt respects the knowledge boundary', () => {
  const cues = parseSubtitles(SRT).map((cue) => ({
    ...cue,
    speaker: cue.index % 2 === 0 ? 'Gandalf' : 'Sauron'
  }))
  const doc = {
    movieKey: 'k',
    path: 'x',
    title: 'The Lord of the Rings',
    year: 2001,
    language: 'en',
    subtitlePath: 'x.srt',
    subtitleHash: 'h',
    cues,
    characters: [],
    createdAt: 0,
    attribution: 'heuristic'
  }
  const character = buildProfiles(cues)[0]

  const early = buildSystemPrompt({
    character,
    script: doc,
    currentTime: 20,
    history: [],
    userMessage: ''
  })
  assert.match(early, /The Lord of the Rings/)
  assert.match(early, /You only know what/)
  assert.ok(!early.includes('The future is dark'), 'must not leak a line from 00:30:00')

  const late = buildSystemPrompt({ character, script: doc, currentTime: 1900, history: [], userMessage: '' })
  assert.ok(late.includes('The future is dark'), 'later knowledge appears only after that point')
  assert.ok(late.includes('[00:30:00]'))
})

test('chat messages include history and the user turn', () => {
  const cues = parseSubtitles(SRT).map((cue) => ({ ...cue, speaker: 'Sauron' }))
  const doc = {
    movieKey: 'k',
    path: 'x',
    title: 'Film',
    year: null,
    language: 'en',
    subtitlePath: 'x',
    subtitleHash: 'h',
    cues,
    characters: [],
    createdAt: 0,
    attribution: 'heuristic'
  }
  const character = buildProfiles(cues)[0]
  const messages = buildChatMessages({
    character,
    script: doc,
    currentTime: 100,
    history: [
      { role: 'user', content: 'Hi', at: 1 },
      { role: 'assistant', content: 'What do you want?', at: 2 }
    ],
    userMessage: 'Tell me about the ring.'
  })
  assert.equal(messages[0].role, 'system')
  assert.equal(messages.at(-1).content, 'Tell me about the ring.')
  assert.equal(messages.length, 4)
})

test('sampleLines never exceeds the limit', () => {
  const cues = parseSubtitles(SRT).map((cue) => ({ ...cue, speaker: 'Gandalf' }))
  const profile = buildProfiles(cues)[0]
  assert.ok(sampleLines(profile, cues, 3).length <= 3)
})
