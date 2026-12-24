import type { ProviderConfig } from '../../../src/shared/types.ts'
import { LLMError, type ChatTurn, type CompletionOptions, type LLMProvider } from './types.ts'

const TIMEOUT_MS = 90_000

export function createProvider(config: ProviderConfig): LLMProvider {
  switch (config.kind) {
    case 'anthropic':
      return new AnthropicProvider(config)
    case 'gemini':
      return new GeminiProvider(config)
    case 'ollama':
      return new OpenAICompatibleProvider(config, true)
    case 'openai':
    case 'openai-compatible':
    default:
      return new OpenAICompatibleProvider(config, false)
  }
}

function joinUrl(base: string, suffix: string): string {
  const trimmed = base.replace(/\/+$/, '')
  return trimmed + suffix
}

function timeoutSignal(): AbortSignal {
  return AbortSignal.timeout(TIMEOUT_MS)
}

async function readError(response: Response): Promise<string> {
  const text = await response.text().catch(() => '')
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
    if (typeof parsed.error === 'string') return parsed.error
    if (parsed.error?.message) return parsed.error.message
    if (parsed.message) return parsed.message
  } catch {
    /* not JSON */
  }
  return text.slice(0, 300) || response.statusText
}

/** OpenAI SDK compatible endpoint: OpenAI, Ollama (/v1), LM Studio, llama.cpp, vLLM. */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string

  constructor(
    private readonly config: ProviderConfig,
    private readonly isOllama: boolean
  ) {
    this.id = `${config.kind}:${config.model}`
  }

  async complete(messages: ChatTurn[], options: CompletionOptions = {}): Promise<string> {
    let base = this.config.baseUrl.trim()
    if (this.isOllama && !/\/v\d+$/.test(base)) base = joinUrl(base, '/v1')
    const url = joinUrl(base, '/chat/completions')

    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.config.apiKey && !this.isOllama) headers.Authorization = `Bearer ${this.config.apiKey}`

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: this.config.model,
          messages,
          temperature: options.temperature ?? this.config.temperature ?? 0.8,
          max_tokens: options.maxTokens ?? this.config.maxTokens ?? 700,
          stream: false
        }),
        signal: options.signal ?? timeoutSignal()
      })
    } catch (error) {
      throw new LLMError(withHint(url, (error as Error).message))
    }

    if (!response.ok) throw new LLMError(withHint(url, await readError(response)), response.status)
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>
    }
    const content = body.choices?.[0]?.message?.content
    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.join('') : ''
    if (!text.trim()) throw new LLMError('The provider returned an empty answer')
    return text.trim()
  }
}

export class AnthropicProvider implements LLMProvider {
  readonly id: string

  constructor(private readonly config: ProviderConfig) {
    this.id = `anthropic:${config.model}`
  }

  async complete(messages: ChatTurn[], options: CompletionOptions = {}): Promise<string> {
    const base = this.config.baseUrl.trim() || 'https://api.anthropic.com'
    const url = joinUrl(base.replace(/\/v1$/, ''), '/v1/messages')
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
    const turns = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }))

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.config.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: this.config.model,
          max_tokens: options.maxTokens ?? this.config.maxTokens ?? 700,
          temperature: options.temperature ?? this.config.temperature ?? 0.8,
          system,
          messages: turns
        }),
        signal: options.signal ?? timeoutSignal()
      })
    } catch (error) {
      throw new LLMError(withHint(url, (error as Error).message))
    }
    if (!response.ok) throw new LLMError(withHint(url, await readError(response)), response.status)

    const body = (await response.json()) as {
      content?: Array<{ type: string; text?: string }>
    }
    const text = (body.content ?? [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('')
    if (!text.trim()) throw new LLMError('The provider returned an empty answer')
    return text.trim()
  }
}

export class GeminiProvider implements LLMProvider {
  readonly id: string

  constructor(private readonly config: ProviderConfig) {
    this.id = `gemini:${config.model}`
  }

  async complete(messages: ChatTurn[], options: CompletionOptions = {}): Promise<string> {
    const base = this.config.baseUrl.trim() || 'https://generativelanguage.googleapis.com'
    const model = this.config.model.trim().replace(/^models\//, '')
    const url = joinUrl(base.replace(/\/v1beta$/, ''), `/v1beta/models/${model}:generateContent`)
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }))

    const request = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.config.apiKey },
      body: JSON.stringify({
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents,
        generationConfig: {
          temperature: options.temperature ?? this.config.temperature ?? 0.8,
          maxOutputTokens: options.maxTokens ?? this.config.maxTokens ?? 700
        }
      }),
      signal: options.signal ?? timeoutSignal()
    }

    // Gemini sometimes resets a connection or answers 503 under load. Retry
    // those transient failures; a wrong key or a bad request is not retried.
    const transient = new Set([429, 500, 502, 503, 504])
    let response: Response | null = null
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await fetch(url, request)
      } catch (error) {
        if (attempt < 2) {
          await sleep(600 * 2 ** attempt)
          continue
        }
        throw new LLMError(withHint('Gemini', errorText(error)))
      }
      const htmlForbidden =
        response.status === 403 && (response.headers.get('content-type') ?? '').includes('text/html')
      if (response.ok || attempt === 2 || (!transient.has(response.status) && !htmlForbidden)) break
      await sleep(retryDelay(response, 600 * 2 ** attempt))
    }
    if (!response) throw new LLMError(withHint('Gemini', 'no response'))
    if (!response.ok) throw new LLMError(withHint('Gemini', await readError(response)), response.status)

    const body = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> }
        finishReason?: string
      }>
      promptFeedback?: { blockReason?: string }
    }
    const candidate = body.candidates?.[0]
    const text = (candidate?.content?.parts ?? []).map((p) => p.text ?? '').join('')
    if (!text.trim()) {
      const why = body.promptFeedback?.blockReason
        ? `prompt blocked: ${body.promptFeedback.blockReason}`
        : candidate?.finishReason && candidate.finishReason !== 'STOP'
          ? `finish reason: ${candidate.finishReason}`
          : 'empty response'
      throw new LLMError(`Gemini returned no text (${why})`)
    }
    return text.trim()
  }
}

function withHint(target: string, message: string): string {
  return `${message} (${target})`
}

function errorText(error: unknown): string {
  const err = error as Error & { cause?: { message?: string } }
  return err.cause?.message ? `${err.message}: ${err.cause.message}` : err.message
}

function retryDelay(response: Response, fallbackMs: number): number {
  const header = Number(response.headers.get('retry-after'))
  return Number.isFinite(header) && header > 0 ? Math.min(10_000, header * 1000) : fallbackMs
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export { timeoutSignal }
