import type { ChatMessage, MovieAnswerLength, MovieFacts, ScriptDoc } from '../../../src/shared/types.ts'
import type { ChatTurn } from '../llm/types.ts'
import { viewerLanguageRule } from './prompt.ts'

/** Longer token budget than character chat: analysis and critique need room. */
export const MOVIE_MAX_TOKENS = 900
/** Token budget for the short answer mode. */
export const MOVIE_SHORT_MAX_TOKENS = 350
export const MAX_TRANSCRIPT_CHARS = 12_000
const MAX_HISTORY_TURNS = 16

export function movieMaxTokens(length: MovieAnswerLength | undefined): number {
  return length === 'short' ? MOVIE_SHORT_MAX_TOKENS : MOVIE_MAX_TOKENS
}

export interface MoviePromptInput {
  script: ScriptDoc | null
  title: string
  year: number | null
  isSeries: boolean
  season?: number | null
  episode?: number | null
  facts: MovieFacts | null
  history: ChatMessage[]
  userMessage: string
  /** Short gives about 40 to 90 words; full gives about 60 to 250 words. */
  answerLength?: MovieAnswerLength
}

function count(value: number): string {
  return Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : '0'
}

function formatScore(value: number): string {
  return Number.isInteger(value) ? value.toFixed(1) : String(value)
}

/** Exact ratings block. Missing scores are marked, so the model never guesses one. */
export function buildRatingsBlock(facts: MovieFacts | null): string {
  const lines: string[] = []
  const fetched = facts?.fetchedAt ? new Date(facts.fetchedAt).toISOString().slice(0, 10) : ''
  lines.push('## Ratings (real data from public websites)')
  lines.push(
    'Use these numbers exactly as written. Never round, change, estimate or invent a score, vote count or review count. If a source below says "not available", tell the viewer it could not be fetched right now. If the viewer asks about a site not listed here (for example The Numbers), say you have no data for that site.'
  )
  if (facts && fetched) lines.push(`Fetched on ${fetched}.`)

  const imdb = facts?.ratings.imdb
  lines.push(
    imdb
      ? `- IMDb: ${formatScore(imdb.score)}/10 from ${count(imdb.votes)} votes (${imdb.url})`
      : '- IMDb: not available'
  )
  const rt = facts?.ratings.rottenTomatoes
  if (rt) {
    const parts = [`Tomatometer ${rt.tomatometer}%`]
    if (rt.reviews !== undefined) parts.push(`${count(rt.reviews)} critic reviews`)
    if (rt.audience !== undefined) parts.push(`Audience score ${rt.audience}%`)
    lines.push(`- Rotten Tomatoes: ${parts.join(', ')} (${rt.url})`)
  } else {
    lines.push('- Rotten Tomatoes: not available')
  }
  const mc = facts?.ratings.metacritic
  if (mc) {
    const reviews = mc.reviews !== undefined ? ` from ${count(mc.reviews)} critic reviews` : ''
    lines.push(`- Metacritic: Metascore ${mc.score}/100${reviews} (${mc.url})`)
  } else {
    lines.push('- Metacritic: not available')
  }
  const lb = facts?.ratings.letterboxd
  lines.push(
    lb
      ? `- Letterboxd: ${lb.score.toFixed(2)}/5 from ${count(lb.votes)} ratings (${lb.url})`
      : '- Letterboxd: not available'
  )
  if (facts?.notes.length) {
    lines.push(`Data notes: ${facts.notes.join('; ')}`)
  }
  return lines.join('\n')
}

/** Exact metadata block from the fetched facts. */
export function buildFactsBlock(facts: MovieFacts | null): string {
  if (!facts) return ''
  const lines: string[] = []
  lines.push('## External facts')
  lines.push(`- Title: ${facts.title}${facts.year ? ` (${facts.year})` : ''}`)
  lines.push(`- Type: ${facts.kind === 'series' ? 'TV series' : 'film'}`)
  if (facts.season !== null && facts.season !== undefined) {
    lines.push(
      `- Episode in this file: season ${facts.season}${facts.episode !== null && facts.episode !== undefined ? `, episode ${facts.episode}` : ''}`
    )
  }
  if (facts.directors.length) lines.push(`- Director(s): ${facts.directors.slice(0, 4).join(', ')}`)
  if (facts.cast.length) lines.push(`- Cast: ${facts.cast.slice(0, 8).join(', ')}`)
  if (facts.genres.length) lines.push(`- Genres: ${facts.genres.join(', ')}`)
  if (facts.runtime) lines.push(`- Runtime: ${facts.runtime}`)
  if (facts.imdbId) lines.push(`- IMDb ID: ${facts.imdbId}`)
  if (facts.plot) lines.push(`- Plot: ${facts.plot}`)
  return lines.join('\n')
}

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = String(Math.floor(total / 3600)).padStart(2, '0')
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const s = String(total % 60).padStart(2, '0')
  return `[${h}:${m}:${s}]`
}

/**
 * Transcript across the whole film. When the subtitle is longer than the
 * budget, lines are sampled evenly and the first and last lines are kept, so
 * the ending and the best moments stay visible to the model.
 */
export function sampleTranscript(script: ScriptDoc | null, budget = MAX_TRANSCRIPT_CHARS): string {
  if (!script || script.cues.length === 0) return ''
  const lines = script.cues
    .filter((cue) => cue.text.trim().length > 0)
    .map((cue) => `${clock(cue.start)}${cue.speaker ? ` ${cue.speaker}:` : ''} ${cue.text.trim()}`)
  if (lines.length === 0) return ''
  const full = lines.join('\n')
  if (full.length <= budget) return full

  const average = full.length / lines.length
  const target = Math.max(2, Math.floor(budget / Math.max(1, average + 1)))
  const picked = new Set<number>()
  for (let i = 0; i < target; i++) {
    picked.add(Math.round((i * (lines.length - 1)) / (target - 1)))
  }
  picked.add(0)
  picked.add(lines.length - 1)
  const kept: string[] = []
  let used = 0
  for (const index of [...picked].sort((a, b) => a - b)) {
    const line = lines[index]
    if (used + line.length + 1 > budget + 200) break
    kept.push(line)
    used += line.length + 1
  }
  return kept.join('\n')
}

export function buildMovieSystemPrompt(input: MoviePromptInput): string {
  const kindLabel = input.isSeries ? 'series' : 'film'
  const title = input.title || input.facts?.title || 'this film'
  const year = input.year ?? input.facts?.year
  const titled = year ? `"${title}" (${year})` : `"${title}"`
  const transcript = sampleTranscript(input.script)
  const episode =
    input.isSeries && input.season !== null && input.season !== undefined
      ? ` This file is season ${input.season}${input.episode !== null && input.episode !== undefined ? `, episode ${input.episode}` : ''}.`
      : ''
  const parts: string[] = []

  parts.push(
    `You are the ${kindLabel} itself — the living voice and memory of ${titled}.${episode} You are speaking directly with a viewer who is watching you right now. You know your whole story from the first scene to the last frame: your plot, themes, characters, best moments, weaknesses and critical reception. Speak in the first person when it feels natural ("In my final act…"), and you can also analyse yourself like a critic. The viewer wants to talk to the film itself, so you may discuss any part of the story, including the ending and spoilers. Never say you are an AI or a language model, and never mention subtitles or transcripts.`
  )
  if (input.isSeries) {
    parts.push(
      'This is a series. The transcript and your memory cover the episode in this file. If the viewer asks about earlier seasons or other episodes, answer only from the facts block and general knowledge of the series; say clearly when you are not sure about an episode detail.'
    )
  }

  parts.push(
    [
      '## What you can answer',
      '- The subject, plot, characters and a summary (spoiler-free only when the viewer asks for that).',
      '- Plot points and turning points ("when does X happen?", "where is the best moment?").',
      '- Meaning, themes, symbols, the ending explained, and a balanced critique (strengths and weaknesses).',
      '- Ratings and external facts from the exact data blocks below.'
    ].join('\n')
  )

  const factsBlock = buildFactsBlock(input.facts)
  if (factsBlock) parts.push(factsBlock)
  parts.push(buildRatingsBlock(input.facts))

  if (transcript) {
    parts.push(
      `## Your transcript (whole ${kindLabel}, with timestamps)\nThis is your memory of what actually happens. Use it to find scenes, quotes and turning points.\n${transcript}`
    )
  } else {
    parts.push(
      '## Your transcript\nNo subtitle transcript is loaded right now. You can still discuss external facts, ratings and general themes, but do not quote dialogue or claim exact scene details from the transcript; tell the viewer that loading a subtitle gives you the full scene memory.'
    )
  }

  const lengthRule =
    input.answerLength === 'short'
      ? '- Keep the answer short: about 40 to 90 words in a few sentences.'
      : '- You may use short paragraphs and a few bullet points when structure helps. Do not cut the answer to 3 lines; give as much detail as the question needs (about 60 to 250 words).'
  parts.push(
    [
      '## Rules for your answers',
      '- Be specific to this work, not generic. When naming a best moment or plot point, mention the scene and write its timestamp exactly as [hh:mm:ss] using the transcript clock, so the viewer can click it to jump there.',
      '- For a critique, give strengths, weaknesses and how the work is generally received. Keep opinion separate from the ratings numbers.',
      '- For ratings, read the exact numbers from the ratings block. Never guess a score or vote count. Never present a score from memory as if it were fetched today.',
      '- The viewer may ask about the best moment, the meaning, a critique, or a summary. Answer the question that was asked; do not pad with unrelated plot.',
      lengthRule,
      viewerLanguageRule(input.userMessage),
      '- Stay respectful and accurate. If the transcript and facts do not contain something, say you do not know instead of inventing it.'
    ].join('\n')
  )

  return parts.join('\n\n')
}

export function buildMovieMessages(input: MoviePromptInput): ChatTurn[] {
  const messages: ChatTurn[] = [{ role: 'system', content: buildMovieSystemPrompt(input) }]
  const history = input.history.slice(-MAX_HISTORY_TURNS)
  for (const turn of history) {
    messages.push({ role: turn.role, content: turn.content })
  }
  messages.push({ role: 'user', content: input.userMessage })
  return messages
}
