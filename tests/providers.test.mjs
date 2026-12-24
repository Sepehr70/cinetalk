import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import {
  createProvider,
  OpenAICompatibleProvider,
  AnthropicProvider,
  GeminiProvider
} from '../electron/main/llm/providers.ts'
import { fetchWithBackoff } from '../electron/main/subtitles/opensubtitles.ts'
import { validateProvider } from '../electron/main/llm/registry.ts'

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, port, base: `http://127.0.0.1:${port}` })
    })
  })
}

const baseConfig = {
  kind: 'openai-compatible',
  baseUrl: '',
  apiKey: 'test-key',
  model: 'test-model',
  temperature: 0.5,
  maxTokens: 100
}

test('OpenAI compatible chat completion is normalized', async () => {
  const { server, base } = await startServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      assert.equal(req.url, '/v1/chat/completions')
      assert.equal(req.headers.authorization, 'Bearer test-key')
      const parsed = JSON.parse(body)
      assert.equal(parsed.model, 'test-model')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: ' I am Sauron. ' } }] }))
    })
  })
  try {
    const provider = createProvider({ ...baseConfig, baseUrl: `${base}/v1` })
    assert.ok(provider instanceof OpenAICompatibleProvider)
    const answer = await provider.complete([{ role: 'user', content: 'Hello' }])
    assert.equal(answer, 'I am Sauron.')
  } finally {
    server.close()
  }
})

test('Ollama base url gets /v1 appended and no auth header', async () => {
  const { server, base } = await startServer((req, res) => {
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(req.headers.authorization, undefined)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: 'local answer' } }] }))
  })
  try {
    const provider = createProvider({ ...baseConfig, kind: 'ollama', apiKey: '', baseUrl: base, model: 'llama3' })
    assert.equal(await provider.complete([{ role: 'user', content: 'Hi' }]), 'local answer')
  } finally {
    server.close()
  }
})

test('Anthropic messages are normalized', async () => {
  const { server, base } = await startServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      assert.equal(req.url, '/v1/messages')
      assert.equal(req.headers['x-api-key'], 'test-key')
      const parsed = JSON.parse(body)
      assert.equal(parsed.system, 'You are a character')
      assert.deepEqual(parsed.messages, [{ role: 'user', content: 'Who are you?' }])
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ content: [{ type: 'text', text: 'I am Aragorn.' }] }))
    })
  })
  try {
    const provider = createProvider({ ...baseConfig, kind: 'anthropic', baseUrl: base, model: 'claude-test' })
    assert.ok(provider instanceof AnthropicProvider)
    const answer = await provider.complete([
      { role: 'system', content: 'You are a character' },
      { role: 'user', content: 'Who are you?' }
    ])
    assert.equal(answer, 'I am Aragorn.')
  } finally {
    server.close()
  }
})

test('Gemini generateContent is normalized', async () => {
  const { server, base } = await startServer((req, res) => {
    assert.equal(req.url, '/v1beta/models/gemini-test:generateContent')
    assert.equal(req.headers['x-goog-api-key'], 'test-key')
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'For Gondor!' }] } }] })
    )
  })
  try {
    const provider = createProvider({ ...baseConfig, kind: 'gemini', baseUrl: base, model: 'gemini-test' })
    assert.ok(provider instanceof GeminiProvider)
    assert.equal(await provider.complete([{ role: 'user', content: 'Hi' }]), 'For Gondor!')
  } finally {
    server.close()
  }
})

test('Gemini retries a transient 503 and then succeeds', async () => {
  let calls = 0
  const { server, base } = await startServer((_req, res) => {
    calls++
    if (calls === 1) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '0.05' })
      res.end(JSON.stringify({ error: { message: 'high demand' } }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'second try' }] } }] }))
  })
  try {
    const provider = createProvider({ ...baseConfig, kind: 'gemini', baseUrl: base, model: 'gemini-test' })
    assert.equal(await provider.complete([{ role: 'user', content: 'Hi' }]), 'second try')
    assert.equal(calls, 2)
  } finally {
    server.close()
  }
})

test('Gemini retries a plain HTML 403 page from the edge', async () => {
  let calls = 0
  const { server, base } = await startServer((_req, res) => {
    calls++
    if (calls === 1) {
      res.writeHead(403, { 'Content-Type': 'text/html' })
      res.end('<html><title>Error 403 (Forbidden)!!1</title></html>')
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'works now' }] } }] }))
  })
  try {
    const provider = createProvider({ ...baseConfig, kind: 'gemini', baseUrl: base, model: 'gemini-test' })
    assert.equal(await provider.complete([{ role: 'user', content: 'Hi' }]), 'works now')
    assert.equal(calls, 2)
  } finally {
    server.close()
  }
})

test('Gemini empty answer names the finish reason and strips the models/ prefix', async () => {
  const { server, base } = await startServer((req, res) => {
    assert.equal(req.url, '/v1beta/models/gemini-test:generateContent')
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS' }] }))
  })
  try {
    const provider = createProvider({ ...baseConfig, kind: 'gemini', baseUrl: base, model: 'models/gemini-test' })
    await assert.rejects(
      () => provider.complete([{ role: 'user', content: 'Hi' }]),
      /Gemini returned no text \(finish reason: MAX_TOKENS\)/
    )
  } finally {
    server.close()
  }
})

test('provider errors carry the server message', async () => {
  const { server, base } = await startServer((_req, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'Invalid API key provided' } }))
  })
  try {
    const provider = createProvider({ ...baseConfig, baseUrl: `${base}/v1` })
    await assert.rejects(
      () => provider.complete([{ role: 'user', content: 'Hi' }]),
      /Invalid API key provided/
    )
  } finally {
    server.close()
  }
})

test('validateProvider reports a readable result', async () => {
  const { server, base } = await startServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: 'connection ready' } }] }))
  })
  try {
    const result = await validateProvider({ ...baseConfig, baseUrl: `${base}/v1` })
    assert.equal(result.ok, true)
    assert.equal(result.sample, 'connection ready')
  } finally {
    server.close()
  }
  const missing = await validateProvider({ ...baseConfig, apiKey: '' })
  assert.equal(missing.ok, false)
})

test('fetchWithBackoff retries after 429', async () => {
  let calls = 0
  const { server, base } = await startServer((_req, res) => {
    calls++
    if (calls === 1) {
      res.writeHead(429, { 'Retry-After': '0.05' })
      res.end('slow down')
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('ok')
  })
  try {
    const response = await fetchWithBackoff(`${base}/x`, {})
    assert.equal(response.status, 200)
    assert.equal(calls, 2)
  } finally {
    server.close()
  }
})
