import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { buildScript } from '../electron/main/script/index.ts'
import { ChatService } from '../electron/main/chat/service.ts'

class MemoryStore {
  constructor() {
    this.scripts = new Map()
    this.chats = new Map()
  }
  saveScript(doc) {
    this.scripts.set(doc.movieKey, doc)
  }
  getScript(key) {
    return this.scripts.get(key) ?? null
  }
  saveChat(movieKey, character, messages) {
    this.chats.set(`${movieKey}:${character}`, messages)
  }
  getChat(movieKey, character) {
    return this.chats.get(`${movieKey}:${character}`) ?? []
  }
  deleteChat(movieKey, character) {
    this.chats.delete(`${movieKey}:${character}`)
  }
}

function startMockLLM(onRequest) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        onRequest(JSON.parse(body))
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ choices: [{ message: { content: 'The ring answers to no one.' } }] }))
      })
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

const SRT = `1
00:00:02,000 --> 00:00:05,000
Sauron, the ring cannot stay here.

2
00:00:06,000 --> 00:00:09,000
You are a fool, Gandalf. The ring is mine.

3
00:00:10,000 --> 00:00:13,000
Gandalf, listen to me. We must leave tonight.

4
00:00:14,000 --> 00:00:17,000
The mountain will burn, Sauron. I have seen the fire.

5
00:00:18,000 --> 00:00:21,000
Gandalf, you speak of fire and death again.

6
00:00:22,000 --> 00:00:25,000
Sauron, your death is closer than you think.

7
01:30:00,000 --> 01:30:04,000
The ring will win in the end, Gandalf.
`

test('chat turn uses a character prompt with a time boundary', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'personaplay-chat-'))
  const subtitlePath = path.join(dir, 'movie.srt')
  fs.writeFileSync(subtitlePath, SRT, 'utf8')

  const doc = await buildScript({
    media: {
      path: path.join(dir, 'movie.mkv'),
      fileName: 'movie.mkv',
      title: 'Test Film',
      year: 2001,
      hash: 'h',
      hashShort: 'h-1',
      size: 1,
      duration: 0,
      width: 0,
      height: 0
    },
    subtitlePath,
    language: 'en',
    provider: null
  })
  assert.ok(doc.characters.length >= 2)
  const character = doc.characters[0].name

  let captured
  const { server, port } = await startMockLLM((body) => {
    captured = body
  })

  const store = new MemoryStore()
  const service = new ChatService(store, () => ({
    kind: 'openai-compatible',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: 'k',
    model: 'test',
    temperature: 0.5,
    maxTokens: 200
  }))

  try {
    const { reply } = await service.send({
      script: doc,
      characterName: character,
      message: 'What happens at the end?',
      currentTime: 20
    })
    assert.equal(reply.role, 'assistant')
    assert.match(reply.content, /ring/)
    assert.equal(reply.knowledgeTime, 20)

    const system = captured.messages[0].content
    assert.match(system, new RegExp(character))
    assert.match(system, /You only know what/)
    assert.ok(!system.includes('The ring will win in the end'), 'future line must not be injected')
    assert.equal(captured.messages.at(-1).role, 'user')

    const key = service.key(doc)
    const history = service.history(key, character)
    assert.equal(history.length, 2)
    service.clear(key, character)
    assert.equal(service.history(key, character).length, 0)
  } finally {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('chat refuses to run without a provider', async () => {
  const service = new ChatService(new MemoryStore(), () => ({
    kind: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    model: '',
    temperature: 0.5,
    maxTokens: 100
  }))
  await assert.rejects(
    () =>
      service.send({
        script: { movieKey: 'k', cues: [], characters: [] },
        characterName: 'Sauron',
        message: 'hi',
        currentTime: 0
      }),
    /No language model configured/
  )
})
