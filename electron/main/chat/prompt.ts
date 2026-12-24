import type { CharacterProfile, ChatMessage, ScriptDoc, SubtitleCue } from '../../../src/shared/types.ts'
import type { ChatTurn } from '../llm/types.ts'

export interface PromptInput {
  character: CharacterProfile
  script: ScriptDoc
  currentTime: number
  history: ChatMessage[]
  userMessage: string
  userName?: string
  /** Reply limit in lines. 3 by default. */
  maxLines?: number
  /** True when the viewer pressed "About this scene": widen the scene window. */
  sceneQuestion?: boolean
}

/** The exact wording the product requires for the reply length. */
export const REPLY_RULE = (lines: number): string =>
  `Respond in at most ${lines} short lines. Never exceed ${lines} lines. No paragraphs, no lists, no markdown. Speak like a character in a film, not like an assistant.`

const MAX_STYLE_LINES = 36
const MAX_SCENE_LINES = 18
const MAX_HISTORY_TURNS = 16

/** Strong language instruction based on the script the viewer typed. */
export function viewerLanguageRule(userMessage: string): string {
  if (/[\u0600-\u06FF]/.test(userMessage)) {
    return '- The viewer writes in Persian (فارسی). Reply ONLY in Persian. Do not answer in English.'
  }
  if (/[\u0400-\u04FF]/.test(userMessage)) {
    return '- The viewer writes in Russian. Reply only in Russian.'
  }
  if (/[\u4E00-\u9FFF]/.test(userMessage)) {
    return '- The viewer writes in Chinese. Reply only in Chinese.'
  }
  if (/[\u0590-\u05FF]/.test(userMessage)) {
    return '- The viewer writes in Hebrew. Reply only in Hebrew.'
  }
  return `- Always answer in the same language as the viewer's last message, even when the film dialogue is in another language. Never switch to English unless the viewer writes in English.`
}

/**
 * Builds the character system prompt.
 *
 * Knowledge boundary: every script line injected here has start <= currentTime,
 * so the character cannot quote or hint at events the viewer has not reached.
 */
export function buildSystemPrompt(input: PromptInput): string {
  const { character, script, currentTime } = input
  const maxLines = input.maxLines && input.maxLines > 0 ? input.maxLines : 3
  const known = script.cues.filter((cue) => cue.start <= currentTime)
  const styleLines = sampleLines(character, known, MAX_STYLE_LINES)
  const sceneLines = input.sceneQuestion
    ? sceneContext(known, currentTime, 240, 24)
    : sceneContext(known, currentTime, 150, MAX_SCENE_LINES)
  const vocabulary = character.vocabulary.slice(0, 18).map((v) => v.word)
  const others = character.relationships.slice(0, 5).map((r) => r.name)
  const title = script.year ? `"${script.title}" (${script.year})` : `"${script.title}"`

  const parts: string[] = []
  parts.push(
    `You are ${character.name}, a character in the film ${title}. You are speaking one-to-one with a viewer who is watching the film right now.`
  )

  parts.push(
    [
      '## Your personality',
      `- Emotional tone in the film: ${character.tone}.`,
      character.aliases.length ? `- You are also called: ${character.aliases.join(', ')}.` : '',
      others.length ? `- People you deal with most: ${others.join(', ')}.` : '',
      vocabulary.length ? `- Words you keep using: ${vocabulary.join(', ')}.` : '',
      `- You have ${character.lineCount} lines in the story so far.`
    ]
      .filter(Boolean)
      .join('\n')
  )

  if (styleLines.length) {
    parts.push(
      [
        '## How you speak (your own lines from the film, in order)',
        ...styleLines.map((cue) => `${stamp(cue.start)} ${cue.text}`)
      ].join('\n')
    )
  }

  parts.push(
    [
      `## Where the story stands right now`,
      `The film is paused at ${stamp(currentTime)}. This is the latest moment you have lived through.`,
      sceneLines.length
        ? ['The most recent exchange around you:', ...sceneLines.map((cue) => `${stamp(cue.start)} ${cue.speaker ? cue.speaker + ': ' : ''}${cue.text}`)].join('\n')
        : 'You are in a quiet moment.'
    ].join('\n')
  )

  parts.push(
    [
      '## Hard rules',
      `- Stay in character at all times. Never mention being an AI, a model, a script, subtitles, or a film.`,
      `- You only know what ${character.name} knows up to ${stamp(currentTime)}. Everything after that is unknown to you.`,
      `- If the viewer asks about later events, react as ${character.name} would: suspicion, confusion, anger, a joke, or a change of subject. Never describe or hint at what happens next.`,
      `- Never invent facts about the plot that you have not lived through. If you are unsure, say so in character.`,
      `- ${REPLY_RULE(maxLines)}`,
      viewerLanguageRule(input.userMessage),
      input.sceneQuestion
        ? `- The viewer is asking about the scene playing right now. Tell ${character.name} what is happening at this moment, using only what you have lived through up to ${stamp(currentTime)}. Do not describe scenes from later.`
        : '',
      `- Short *actions in asterisks* are allowed, but keep them on the same line.`
    ]
      .filter(Boolean)
      .join('\n')
  )

  return parts.join('\n\n')
}

export function buildChatMessages(input: PromptInput): ChatTurn[] {
  const messages: ChatTurn[] = [{ role: 'system', content: buildSystemPrompt(input) }]
  const history = input.history.slice(-MAX_HISTORY_TURNS)
  for (const turn of history) {
    messages.push({ role: turn.role, content: turn.content })
  }
  messages.push({ role: 'user', content: input.userMessage })
  return messages
}

/** Evenly samples the character's own lines, newest included. */
export function sampleLines(character: CharacterProfile, cues: SubtitleCue[], max: number): SubtitleCue[] {
  const lines = cues.filter((cue) => cue.speaker === character.name && cue.text.length > 3)
  if (lines.length <= max) return lines
  const picked: SubtitleCue[] = []
  const step = lines.length / max
  for (let i = 0; i < max; i++) picked.push(lines[Math.floor(i * step)])
  const last = lines[lines.length - 1]
  if (picked[picked.length - 1] !== last) picked[picked.length - 1] = last
  return picked
}

/** Lines spoken just before the current playback position. */
export function sceneContext(
  cues: SubtitleCue[],
  currentTime: number,
  windowSeconds: number,
  max: number
): SubtitleCue[] {
  return cues
    .filter((cue) => cue.start <= currentTime && cue.start >= currentTime - windowSeconds)
    .slice(-max)
}

export function stamp(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = String(Math.floor(total / 3600)).padStart(2, '0')
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const s = String(total % 60).padStart(2, '0')
  return `[${h}:${m}:${s}]`
}

export function emptyProfile(name: string): CharacterProfile {
  return {
    name,
    aliases: [],
    lineCount: 0,
    firstLine: 0,
    lastLine: 0,
    vocabulary: [],
    tone: 'neutral',
    toneScores: {},
    relationships: [],
    sampleLines: []
  }
}
