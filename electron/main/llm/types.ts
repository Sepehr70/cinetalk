import type { ProviderConfig } from '../../../src/shared/types.ts'

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface CompletionOptions {
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}

export interface LLMProvider {
  readonly id: string
  complete(messages: ChatTurn[], options?: CompletionOptions): Promise<string>
}

export class LLMError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'LLMError'
  }
}

export type { ProviderConfig }
