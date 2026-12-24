import type {
  ChatMessage,
  CharacterProfile,
  MovieAnswerLength,
  MovieFacts,
  ProviderConfig,
  ScriptDoc
} from '../../../src/shared/types.ts'
import { chatKey, type Store } from '../store.ts'
import { getProvider } from '../llm/registry.ts'
import { buildChatMessages, buildSystemPrompt, emptyProfile } from './prompt.ts'
import {
  buildMovieMessages,
  buildMovieSystemPrompt,
  movieMaxTokens,
  type MoviePromptInput
} from './moviePrompt.ts'
import { MOVIE_CHAT_KEY } from '../../../src/shared/chat.ts'

export const DEFAULT_MAX_LINES = 3

export interface MovieSendInput {
  filmKey: string
  script: ScriptDoc | null
  title: string
  year: number | null
  isSeries: boolean
  season?: number | null
  episode?: number | null
  facts: MovieFacts | null
  message: string
  answerLength?: MovieAnswerLength
  /** Use this model for the turn instead of the saved one (fast model). */
  modelOverride?: string
}

export interface SendInput {
  script: ScriptDoc
  characterName: string
  message: string
  currentTime: number
  /** Hard limit for reply lines; the token budget follows it. */
  maxLines?: number
  /** True for the "About this scene" button. */
  scene?: boolean
}

export class ChatService {
  constructor(
    private readonly store: Store,
    private readonly getProviderConfig: () => ProviderConfig
  ) {}

  profile(script: ScriptDoc, characterName: string): CharacterProfile {
    return (
      script.characters.find((c) => c.name === characterName) ?? emptyProfile(characterName)
    )
  }

  /** Chats belong to one subtitle: a new subtitle starts a new row. */
  key(script: ScriptDoc): string {
    return chatKey(script.movieKey, script.subtitleHash)
  }

  history(key: string, characterName: string): ChatMessage[] {
    return this.store.getChat(key, characterName)
  }

  clear(key: string, characterName: string): void {
    this.store.deleteChat(key, characterName)
  }

  movieHistory(filmKey: string): ChatMessage[] {
    return this.store.getChat(filmKey, MOVIE_CHAT_KEY)
  }

  movieClear(filmKey: string): void {
    this.store.deleteChat(filmKey, MOVIE_CHAT_KEY)
  }

  moviePromptInput(input: Omit<MovieSendInput, 'message'>): MoviePromptInput {
    return {
      script: input.script,
      title: input.title,
      year: input.year,
      isSeries: input.isSeries,
      season: input.season,
      episode: input.episode,
      facts: input.facts,
      history: this.movieHistory(input.filmKey),
      userMessage: '',
      answerLength: input.answerLength
    }
  }

  /** One turn with the film itself: whole-story prompt, exact ratings, longer reply. */
  async movieSend(input: MovieSendInput): Promise<{ reply: ChatMessage; promptPreview: string }> {
    const savedConfig = this.getProviderConfig()
    if (!savedConfig.model || (savedConfig.kind !== 'ollama' && !savedConfig.apiKey)) {
      throw new Error('No language model configured. Open Settings and connect a provider.')
    }
    const config = input.modelOverride
      ? { ...savedConfig, model: String(input.modelOverride).trim() }
      : savedConfig
    const history = this.movieHistory(input.filmKey)
    const promptInput: MoviePromptInput = {
      script: input.script,
      title: input.title,
      year: input.year,
      isSeries: input.isSeries,
      season: input.season,
      episode: input.episode,
      facts: input.facts,
      history,
      userMessage: input.message,
      answerLength: input.answerLength
    }
    const messages = buildMovieMessages(promptInput)
    const provider = getProvider(config)
    const raw = await provider.complete(messages, {
      maxTokens: movieMaxTokens(input.answerLength),
      temperature: Math.min(0.8, config.temperature ?? 0.6)
    })
    const answer = raw.trim()
    const now = Date.now()
    const userTurn: ChatMessage = { role: 'user', content: input.message, at: now }
    const reply: ChatMessage = { role: 'assistant', content: answer, at: now }
    const next = [...history, userTurn, reply].slice(-60)
    this.store.saveChat(input.filmKey, MOVIE_CHAT_KEY, next)
    return { reply, promptPreview: buildMovieSystemPrompt(promptInput) }
  }

  moviePreview(input: Omit<MovieSendInput, 'message'>): string {
    return buildMovieSystemPrompt(this.moviePromptInput(input))
  }

  /** One chat turn: prompt building, provider call, persistence. */
  async send(input: SendInput): Promise<{ reply: ChatMessage; promptPreview: string }> {
    const config = this.getProviderConfig()
    if (!config.model || (config.kind !== 'ollama' && !config.apiKey)) {
      throw new Error('No language model configured. Open Settings and connect a provider.')
    }

    const maxLines = clampLines(input.maxLines ?? DEFAULT_MAX_LINES)
    const character = this.profile(input.script, input.characterName)
    const key = this.key(input.script)
    const history = this.history(key, input.characterName)
    const promptInput = {
      character,
      script: input.script,
      currentTime: Math.max(0, input.currentTime),
      history,
      userMessage: input.message,
      maxLines,
      sceneQuestion: input.scene
    }
    const messages = buildChatMessages(promptInput)
    const provider = getProvider(config)
    const raw = await provider.complete(messages, { maxTokens: maxLines * 40 })
    const answer = truncateReply(raw, maxLines)

    const userTurn: ChatMessage = {
      role: 'user',
      content: input.message,
      at: Date.now(),
      knowledgeTime: promptInput.currentTime
    }
    const reply: ChatMessage = {
      role: 'assistant',
      content: answer,
      at: Date.now(),
      knowledgeTime: promptInput.currentTime
    }
    const next = [...history, userTurn, reply].slice(-80)
    this.store.saveChat(key, input.characterName, next)

    return { reply, promptPreview: buildSystemPrompt(promptInput) }
  }
}

export function clampLines(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MAX_LINES
  return Math.min(6, Math.max(1, Math.round(value)))
}

/**
 * Keeps the reply short. A longer answer is cut at the limit and marked with
 * an ellipsis, so the cut is visible instead of silent.
 */
export function truncateReply(text: string, maxLines: number): string {
  const limit = clampLines(maxLines)
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n')
  if (lines.length <= limit) return lines.join('\n')
  const kept = lines.slice(0, limit)
  const last = kept[kept.length - 1] ?? ''
  kept[kept.length - 1] = `${last.replace(/[\s.,;:!?…]+$/, '')} …`
  return kept.join('\n')
}
