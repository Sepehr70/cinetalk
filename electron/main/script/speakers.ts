import type { SubtitleCue } from '../../../src/shared/types.ts'

/**
 * Speaker attribution without an LLM.
 *
 * Subtitles almost never name the speaker. This module uses three cheap
 * signals in order:
 *  1. an explicit "NAME:" prefix (rare, but exact),
 *  2. a vocative at the start of a line ("Sauron, listen to me" / "کیتی، گوش کن")
 *     which identifies the listener, so the speaker is the other person,
 *  3. turn-taking inside a scene window: two speakers alternate, and a line
 *     that names one person is usually said by the other.
 *
 * Name candidates come from capitalised Latin words and from words that sit
 * directly before a comma (which works for Persian, Arabic and other scripts
 * that have no capital letters).
 *
 * The LLM pass (see script/index.ts) refines the result when a provider is
 * configured; this module is the offline fallback.
 */

const STOPWORDS = new Set([
  'the','and','you','your','yours','we','our','they','their','them','this','that','these','those',
  'what','who','why','how','when','where','which','there','here','not','yes','no','maybe','okay','ok',
  'i','me','my','mine','he','she','his','her','hers','it','its','is','are','was','were','be','been',
  'do','does','did','can','could','would','should','will','shall','may','might','must','have','has',
  'had','for','but','if','then','than','so','just','now','time','get','got','go','going','gone','know',
  'think','want','need','come','came','look','say','said','tell','told','good','great','well',
  'man','boy','girl','woman','sir','madam','mister','mrs','mr','miss','yeah','hey','oh','ah','uh',
  'god','damn','hell','please','thank','thanks','sorry','right','left','one','two','three','new','old',
  'all','any','some','more','most','other','only','also','very','too','much','many','back','out','up',
  'down','off','over','again','still','even','never','always','nothing','something','anything','everyone',
  'somebody','nobody','thing','things','people','life','way','day','night','year','goodbye','hello','hi',
  'cause','gonna','wanna','gotta',
  'him','us','see','saw','seen','once','twice','four','five','six','seven','eight','nine','ten',
  'monday','tuesday','wednesday','thursday','friday','saturday','sunday',
  'january','february','march','april','june','july','august','september','october','november','december'
])

/** Stems of English contractions (I'll, it's, don't) are never character names. */
const CONTRACTION_STEMS = new Set([
  'i','it','that','there','here','who','what','where','when','why','how','he','she','we','you','they',
  'let','this','these','those','do','does','did','is','are','was','were','have','has','had',
  'would','could','should','will','can','wo','ai','must','need','sha','dare','ought','used',
  'everyone','everybody','someone','somebody','nobody','nothing','something','anything','everything',
  'ma','one'
])

/** Fillers that sit before a comma but are not names (Persian, Arabic). */
const NON_LATIN_STOPWORDS = new Set([
  'نه','بله','آره','آره','خب','خوب','اوه','وای','هی','هوم','بابا','مامان','ببینم','ببین','چرا','چی',
  'میدونی','میدانم','میگم','بگو','بیا','بده','باشه','باش','راستی','حالا','الان','اینجا','اونجا','اون',
  'این','چطور','چیه','کجا','کِی','سلام','خداحافظ','ممنون','مرسی','خواهش','ببخشید','بله،','من','تو',
  'ما','شما','اونا','حتی','فقط','دیگه','همیشه','هیچ','چیز','یکی','دوتا','خدا','رفیق','عزیزم','باشه،',
  'درسته','درست','مطمئن','پس','پس،','بعد','قبل','امروز','فردا','دیشب','صبح','شب','مثل','واقعا',
  'البته','شاید','حتما','دقیقا','کاملا','اصلا','یعنی','مثلا','خیلی','توی','برای','با','از','به',
  'لا','لا،','اوکی','اوکی،','دکتر','پروفسور','آقا','خانم','جناب','بچه','پسر','دختر','مرد','زن',
  'وایسا','صبرکن','صبر','گوش','بذار','ولم','ولش','بریم','برو','بیا','بمیرم','میرم','میره','میرن',
  'ببین','ببين','ببینم','ببينم','نگاه','نگاهم','گوش‌کن',
  'میدونم','نمیدونم','میخوام','نمیخوام','میخوای','میخواد','میتونم','نمیتونم','میفهمم','نمیفهمم'
])

export interface NameCandidate {
  name: string
  count: number
}

/** Shared stopword test: English function words plus Persian/Arabic fillers. */
export function isStopword(word: string): boolean {
  const lower = word.toLowerCase()
  return STOPWORDS.has(lower) || NON_LATIN_STOPWORDS.has(lower)
}

/** Extracts likely character names from the dialogue. */
/** A line that starts with a bracketed speaker label, e.g. "[Roald] Hmm. Yes." */
export const BRACKET_SPEAKER = /^\[([A-Z][A-Za-z'’.-]*(?:\s+[A-Z][A-Za-z'’.-]*){0,2})\]\s*/

export function extractNameCandidates(cues: SubtitleCue[]): NameCandidate[] {
  const counts = new Map<string, number>()
  const midSentence = new Set<string>()
  const prefixed = new Set<string>()
  const minCount = cues.length < 60 ? 2 : 3

  for (const cue of cues) {
    const explicit = /^([A-Z][A-Za-z'’.\- ]{1,24}):\s+/.exec(cue.text)
    if (explicit) {
      const label = normalizeName(explicit[1])
      bump(counts, label)
      prefixed.add(label)
    }
    const bracket = BRACKET_SPEAKER.exec(cue.text.trim())
    if (bracket) {
      const label = cleanCandidate(bracket[1])
      if (label) {
        bump(counts, label)
        prefixed.add(label)
      }
    }

    const words = cue.text.split(/\s+/)
    for (let i = 0; i < words.length; i++) {
      const cleaned = words[i].replace(/^["'“‘(\[]+|["'”’)\],.!?;:]+$/g, '')
      if (!/^[A-Z][a-z'’-]{2,}$/.test(cleaned)) {
        // ALL CAPS names are common in subtitles (e.g. SAURON).
        if (/^[A-Z]{3,}$/.test(cleaned) && !STOPWORDS.has(cleaned.toLowerCase())) {
          bump(counts, normalizeName(cleaned))
        }
        continue
      }
      const name = cleanCandidate(cleaned)
      if (!name) continue
      bump(counts, name)
      if (i > 0) midSentence.add(name)
    }

    // Many languages address people with a comma: "کیتی، بیا اینجا".
    for (const match of cue.text.matchAll(/(?:^|[\s"'“„(])([^\s،,:.!?]{2,24})[،,]/g)) {
      const token = stripMarks(match[1])
      if (token.length < 3) continue
      if (!/[\p{L}]/u.test(token)) continue
      // Persian progressive verb forms (می‌کنم "I do") are never character names.
      if (/^(می|نمی)[\u200c]?/.test(token)) continue
      const name = cleanCandidate(token)
      if (!name) continue
      bump(counts, name)
    }
  }

  return [...counts.entries()]
    .filter(([name, count]) => {
      if (prefixed.has(name)) return true
      if (count < minCount) return false
      // A Latin word that only ever starts a sentence is usually not a name.
      if (isLatin(name)) return midSentence.has(name)
      return true
    })
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 24)
}

/**
 * Turns a raw token into a usable character name, or null for function words,
 * fillers and English contractions. Possessives ("Henry's") become the name.
 */
export function cleanCandidate(token: string): string | null {
  const cleaned = stripMarks(token).replace(/^["'“‘(\[]+|["'”’)\],.!?;:]+$/g, '')
  if (!cleaned) return null
  const lower = cleaned.toLowerCase()
  if (STOPWORDS.has(lower) || NON_LATIN_STOPWORDS.has(lower)) return null
  if (!/[\p{L}]/u.test(cleaned)) return null
  if (!isLatin(cleaned)) {
    if (/^(می|نمی)[\u200c]?/.test(cleaned)) return null
    return normalizeName(cleaned)
  }
  const quoted = cleaned.replace(/’/g, "'")
  if (quoted.includes("'")) {
    if (/^(y'all|ma'am|o'clock|cause|'cause|'em|'til|'round)$/i.test(quoted)) return null
    const match = /^([A-Za-z]+)'(s|m|re|ll|ve|d|t|em|cause)$/.exec(quoted)
    if (!match) return normalizeName(quoted)
    const stem = match[1]
    const suffix = match[2]
    if (CONTRACTION_STEMS.has(stem.toLowerCase()) || (suffix === 't' && stem.toLowerCase().endsWith('n'))) return null
    // Possessive: Henry's boat -> Henry.
    if (suffix === 's') return normalizeName(stem)
    return normalizeName(quoted)
  }
  return normalizeName(cleaned)
}

/** Assigns speakers with confidence values in [0, 1]. */
export function attributeSpeakers(cues: SubtitleCue[]): {
  cues: SubtitleCue[]
  candidates: NameCandidate[]
} {
  const candidates = extractNameCandidates(cues)
  const known = new Set(candidates.map((c) => c.name))
  const result: SubtitleCue[] = []
  let lastSpeaker: string | null = null
  let lastSpeakerTime = -Infinity
  // Seed the scene with the two strongest names so turn-taking can start at once.
  const recent = new Map<string, number>()
  for (const candidate of candidates.slice(0, 2)) recent.set(candidate.name, -1)

  for (let cue of cues) {
    const explicit = /^([A-Z][A-Za-z'’.\- ]{1,24}):\s+(.*)$/.exec(cue.text)
    const bracket = BRACKET_SPEAKER.exec(cue.text.trim())
    const bracketName = bracket ? normalizeName(stripMarks(bracket[1])) : null
    let text = cue.text
    let speaker: string | undefined
    let confidence = 0

    if (bracket && bracketName && known.has(bracketName)) {
      speaker = bracketName
      confidence = 0.9
      text = cue.text.trim().slice(bracket[0].length)
      cue = { ...cue, text }
    } else if (explicit && known.has(normalizeName(explicit[1]))) {
      speaker = normalizeName(explicit[1])
      confidence = 0.95
      text = explicit[2]
      cue = { ...cue, text }
    } else {
      const vocative = /^([^\s،,.:!?]{2,24})[،,]/.exec(text)
      const vocativeName = vocative ? normalizeName(stripMarks(vocative[1])) : null
      const gap = cue.start - lastSpeakerTime
      const scened = gap < 12
      const mentioned = mentionedNames(text, known)

      if (vocativeName && known.has(vocativeName) && scened && lastSpeaker && lastSpeaker !== vocativeName) {
        // The line addresses someone else, so it is likely not that person talking.
        speaker = lastSpeaker
        confidence = 0.6
      } else if (lastSpeaker && scened && mentioned.includes(lastSpeaker)) {
        // A line naming the previous speaker is probably a reply.
        speaker = pickPartner(recent, lastSpeaker)
        confidence = 0.5
      } else if (lastSpeaker && (scened || mentioned.length > 0)) {
        // Two people alternate inside a scene.
        speaker = pickPartner(recent, lastSpeaker)
        confidence = scened ? 0.35 : 0.25
      } else {
        speaker = mentioned.length === 1 ? mentioned[0] : undefined
        confidence = mentioned.length === 1 ? 0.25 : 0
      }
    }

    if (speaker) {
      recent.set(speaker, cue.start)
      lastSpeaker = speaker
      lastSpeakerTime = cue.start
    }

    result.push({ ...cue, speaker, confidence })
  }

  return { cues: result, candidates }
}

function pickPartner(recent: Map<string, number>, previous: string): string | undefined {
  let best: string | undefined
  let bestTime = -Infinity
  for (const [name, time] of recent) {
    if (name === previous) continue
    if (time > bestTime) {
      best = name
      bestTime = time
    }
  }
  return best
}

function mentionedNames(text: string, known: Set<string>): string[] {
  const lower = text.toLowerCase().normalize('NFC')
  const found: string[] = []
  for (const name of known) {
    const needle = name.toLowerCase().normalize('NFC')
    if (isLatin(name)) {
      const pattern = new RegExp(`(^|[^\\p{L}])${escapeRegExp(needle)}([^\\p{L}]|$)`, 'u')
      if (pattern.test(lower)) found.push(name)
    } else if (lower.includes(needle)) {
      found.push(name)
    }
  }
  return found
}

/** Removes bidi marks and zero-width characters that RTL subtitles carry. */
export function stripMarks(value: string): string {
  return value.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u200b\u200c\u200d\ufeff]/g, '').trim()
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

function isLatin(value: string): boolean {
  return /^[A-Za-z]/.test(value)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function normalizeName(name: string): string {
  const cleaned = stripMarks(name)
    .trim()
    .replace(/[.:]+$/, '')
    .replace(/\s+/g, ' ')
  if (!isLatin(cleaned)) return cleaned
  return cleaned
    .toLowerCase()
    .replace(/(^|\s)([a-z])/g, (_m, space: string, letter: string) => space + letter.toUpperCase())
}
