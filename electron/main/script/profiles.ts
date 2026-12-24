import type { CharacterProfile, CharacterRelationship, SubtitleCue } from '../../../src/shared/types.ts'
import { isStopword } from './speakers.ts'

const STOPWORDS = new Set([
  'the','and','a','an','to','of','in','on','at','is','are','was','were','be','been','being','i','you',
  'he','she','it','we','they','me','him','her','us','them','my','your','his','its','our','their','this',
  'that','these','those','what','who','which','when','where','why','how','not','no','yes','do','does',
  'did','have','has','had','will','would','can','could','should','shall','may','might','must','for',
  'but','if','then','than','so','just','now','oh','ah','uh','um','get','got','go','going','gone','come',
  'came','know','think','like','want','need','look','see','say','said','tell','told','well','right',
  'all','any','some','more','most','other','only','also','very','too','much','many','back','out','up',
  'down','off','over','again','still','even','never','always','one','two','three','there','here','with',
  'from','by','as','about','into','than','them','sir','mister','miss','mrs','mr','okay','yeah','hey'
])

const TONE_LEXICON: Record<string, string[]> = {
  aggressive: ['kill','die','dead','hate','stupid','shut','fight','war','blood','destroy','threat','anger','fool','damn','hell','attack','enemy','slay'],
  warm: ['love','friend','thank','please','heart','home','family','kind','hope','care','dear','gentle','together','welcome','beautiful'],
  sarcastic: ['obviously','sure','really','seriously','brilliant','wonderful','great','funny','whatever','apparently','nice'],
  fearful: ['afraid','scared','danger','run','hide','help','worry','fear','terrible','dark','lost','alone'],
  formal: ['indeed','perhaps','certainly','shall','must','honor','duty','lord','king','council','majesty','command'],
  playful: ['joke','fun','laugh','silly','game','play','happy','crazy','wow','cool','dance']
}

/** Builds one profile per attributed character. */
export function buildProfiles(cues: SubtitleCue[]): CharacterProfile[] {
  const byName = new Map<string, SubtitleCue[]>()
  for (const cue of cues) {
    if (!cue.speaker) continue
    const list = byName.get(cue.speaker) ?? []
    list.push(cue)
    byName.set(cue.speaker, list)
  }

  const profiles: CharacterProfile[] = []
  for (const [name, lines] of byName) {
    if (lines.length < 2) continue
    const wordCounts = new Map<string, number>()
    const toneScores: Record<string, number> = {}
    for (const tone of Object.keys(TONE_LEXICON)) toneScores[tone] = 0

    for (const line of lines) {
      // \p{L} so non-Latin dialogue (Persian, Arabic, Cyrillic) builds vocabulary too.
      const words = line.text.toLowerCase().match(/[\p{L}'’]{3,}/gu) ?? []
      for (const word of words) {
        if (STOPWORDS.has(word) || isStopword(word)) continue
        wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1)
        for (const [tone, lexicon] of Object.entries(TONE_LEXICON)) {
          if (lexicon.includes(word)) toneScores[tone] += 1
        }
      }
    }

    const vocabulary = [...wordCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([word, count]) => ({ word, count }))

    const tone =
      Object.entries(toneScores).sort((a, b) => b[1] - a[1])[0]?.[1] > 0
        ? Object.entries(toneScores).sort((a, b) => b[1] - a[1])[0][0]
        : 'neutral'

    const sampleLines: string[] = []
    const step = Math.max(1, Math.floor(lines.length / 8))
    for (let i = 0; i < lines.length && sampleLines.length < 8; i += step) {
      const text = lines[i].text.trim()
      if (text.length > 4 && text.length < 240 && !sampleLines.includes(text)) sampleLines.push(text)
    }

    profiles.push({
      name,
      aliases: findAliases(name, byName),
      lineCount: lines.length,
      firstLine: lines[0].start,
      lastLine: lines[lines.length - 1].start,
      vocabulary,
      tone,
      toneScores,
      relationships: relationshipsFor(name, cues),
      sampleLines
    })
  }

  return profiles.sort((a, b) => b.lineCount - a.lineCount)
}

function findAliases(name: string, byName: Map<string, SubtitleCue[]>): string[] {
  const parts = name.split(' ')
  if (parts.length < 2) return []
  const last = parts[parts.length - 1].toLowerCase()
  const aliases: string[] = []
  for (const other of byName.keys()) {
    if (other === name) continue
    if (other.toLowerCase().split(' ').pop() === last) aliases.push(other)
  }
  return aliases
}

function relationshipsFor(name: string, cues: SubtitleCue[]): CharacterRelationship[] {
  const weights = new Map<string, number>()
  for (const cue of cues) {
    if (cue.speaker !== name) continue
    for (const other of cues) {
      if (!other.speaker || other.speaker === name) continue
      const distance = Math.abs(other.start - cue.start)
      if (distance < 20) {
        weights.set(other.speaker, (weights.get(other.speaker) ?? 0) + 1)
      }
    }
  }
  return [...weights.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([other, weight]) => ({ name: other, weight }))
}
