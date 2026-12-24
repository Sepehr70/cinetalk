import fs from 'node:fs'
import crypto from 'node:crypto'

import type { MediaInfo, ScriptDoc, SubtitleCue } from '../../../src/shared/types.ts'
import { parseSubtitles } from '../subtitles/srt.ts'
import { decodeSubtitle } from '../subtitles/decode.ts'
import { attributeSpeakers, isStopword, normalizeName } from './speakers.ts'
import { buildProfiles } from './profiles.ts'
import { getProvider } from '../llm/registry.ts'
import type { LLMProvider } from '../llm/types.ts'
import type { ProviderConfig } from '../../../src/shared/types.ts'

export interface BuildScriptInput {
  media: MediaInfo
  subtitlePath: string
  language: string
  /** Text from the active-subtitle store. Falls back to the file on disk. */
  subtitleText?: string
  /** Hash computed by the active-subtitle store, so chat rows match it. */
  subtitleHash?: string
  provider?: ProviderConfig | null
  onProgress?: (message: string) => void
}

/**
 * Subtitle file -> structured script with speakers -> character profiles.
 * The LLM pass is optional; without a provider the heuristic pass is used.
 */
export async function buildScript(input: BuildScriptInput): Promise<ScriptDoc> {
  const raw = input.subtitleText ?? decodeSubtitle(fs.readFileSync(input.subtitlePath))
  const cues = parseSubtitles(raw)
  if (cues.length === 0) throw new Error('The subtitle file has no cues')

  input.onProgress?.(`Parsed ${cues.length} subtitle lines`)
  const heuristic = attributeSpeakers(cues)
  let attributed: SubtitleCue[] = heuristic.cues
  let attribution: ScriptDoc['attribution'] = 'heuristic'

  if (input.provider && input.provider.model && (input.provider.kind === 'ollama' || input.provider.apiKey)) {
    try {
      input.onProgress?.('Asking the model to attribute speakers…')
      const refined = await refineWithLLM(cues, heuristic.cues, heuristic.candidates.map((c) => c.name), input.provider)
      if (refined.size > 0) {
        attributed = attributed.map((cue) => {
          const name = refined.get(cue.index)
          if (!name) return cue
          return { ...cue, speaker: name, confidence: 0.85 }
        })
        attribution = 'heuristic+llm'
      }
    } catch (error) {
      input.onProgress?.(`Model attribution skipped: ${(error as Error).message}`)
    }
  }

  const characters = buildProfiles(attributed)
  input.onProgress?.(`Found ${characters.length} characters`)

  return {
    movieKey: input.media.hashShort,
    path: input.media.path,
    title: input.media.title,
    year: input.media.year,
    language: input.language,
    subtitlePath: input.subtitlePath,
    subtitleHash:
      input.subtitleHash ?? crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16),
    cues: attributed,
    characters,
    createdAt: Date.now(),
    attribution
  }
}

/**
 * Sends the dialogue to the configured model in chunks and expects
 * [{line_index, speaker, confidence}] back. Bad JSON is ignored, so a weak
 * model can never break the pipeline.
 */
export async function refineWithLLM(
  cues: SubtitleCue[],
  heuristic: SubtitleCue[],
  candidates: string[],
  config: ProviderConfig
): Promise<Map<number, string>> {
  return refineWithProvider(getProvider(config), cues, heuristic, candidates)
}

/**
 * Asks the model to name the speaker of each line. A reply cut short by the
 * token limit has no valid JSON, so that chunk is split in half and retried
 * instead of silently keeping the heuristic guess.
 */
export async function refineWithProvider(
  provider: LLMProvider,
  cues: SubtitleCue[],
  heuristic: SubtitleCue[],
  candidates: string[]
): Promise<Map<number, string>> {
  const result = new Map<number, string>()
  const CHUNK = 80
  const MIN_SPLIT = 20
  let lastError: unknown = null

  const refineRange = async (offset: number, count: number): Promise<void> => {
    const chunk = cues.slice(offset, offset + count)
    const guess = heuristic.slice(offset, offset + count)
    const lines = chunk
      .map((cue, i) => `${cue.index}|${guess[i]?.speaker ?? '?'}|${cue.text}`)
      .join('\n')

    const answer = await provider.complete(
      [
        {
          role: 'system',
          content:
            'You label who speaks each line in a movie subtitle. Reply with JSON only: {"lines":[{"line_index":number,"speaker":string}]}. Use the real character names that fit the dialogue (people\'s names, or a role such as "Narrator" for voice-over). The current guess after the first | is only a weak hint and is often wrong. Ignore sound captions like [mumbling] and never use common words, places or sentence starters as speaker names. No prose.'
        },
        {
          role: 'user',
          content: `Suggested names (may be incomplete): ${candidates.join(', ')}\n\nFormat: line_index|current_guess|text\n${lines}`
        }
      ],
      { temperature: 0.1, maxTokens: 4096 }
    )

    const parsed = parseJsonLines(answer)
    if (parsed.length === 0) {
      if (count > MIN_SPLIT) {
        const half = Math.ceil(count / 2)
        await refineRange(offset, half)
        await refineRange(offset + half, count - half)
      }
      return
    }
    const valid = new Set(chunk.map((cue) => cue.index))
    for (const item of parsed) {
      const index = Number(item.line_index)
      if (!valid.has(index) || typeof item.speaker !== 'string') continue
      const name = normalizeName(item.speaker)
      if (!name || isStopword(name)) continue
      result.set(index, name)
    }
  }

  for (let offset = 0; offset < cues.length; offset += CHUNK) {
    const count = Math.min(CHUNK, cues.length - offset)
    try {
      await refineRange(offset, count)
    } catch (error) {
      lastError = error
    }
  }

  if (result.size === 0 && lastError) throw lastError
  return result
}

export function parseJsonLines(answer: string): Array<{ line_index: number; speaker: string }> {
  const match = /\{[\s\S]*\}/.exec(answer)
  if (!match) return []
  try {
    const parsed = JSON.parse(match[0]) as { lines?: unknown }
    if (Array.isArray(parsed.lines)) return parsed.lines as Array<{ line_index: number; speaker: string }>
  } catch {
    /* fall through */
  }
  const arrayMatch = /\[[\s\S]*\]/.exec(answer)
  if (arrayMatch) {
    try {
      const parsed = JSON.parse(arrayMatch[0])
      if (Array.isArray(parsed)) return parsed
    } catch {
      /* ignore */
    }
  }
  return []
}
