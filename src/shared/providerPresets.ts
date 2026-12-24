import type { ProviderKind } from './types.ts'

/** UI presets for each language-model provider (default base URL and model). */
export const PRESETS: Record<ProviderKind, { label: string; baseUrl: string; model: string; hint: string }> = {
  'openai-compatible': {
    label: 'OpenAI-compatible (LM Studio, OpenRouter, Groq…)',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    hint: 'Any server that speaks the OpenAI API: LM Studio, llama.cpp, vLLM, OpenRouter, Groq.'
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    hint: 'Direct OpenAI API.'
  },
  anthropic: {
    label: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-5',
    hint: 'Direct Anthropic Messages API (Claude models).'
  },
  gemini: {
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-flash-lite-latest',
    hint: 'Google Gemini API. The default model gemini-flash-lite-latest stays current.'
  },
  ollama: {
    label: 'Ollama (local, offline)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.1',
    hint: 'Local Ollama. Works fully offline and needs no key.'
  }
}
