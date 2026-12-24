/** The message the "About this scene" button sends to a character. */
export const SCENE_QUESTION = 'What is happening in this scene right now?'

export const CHAT_SUGGESTIONS_EN = [
  'What are you thinking right now?',
  'What do you want most?',
  'Do you trust the people around you?',
  'Tell me about yourself.'
]

export const CHAT_SUGGESTIONS_FA = [
  'الان به چه چیزی فکر می‌کنی؟',
  'بیشتر از همه چه می‌خواهی؟',
  'به اطرافیانت اعتماد داری؟',
  'کمی از خودت بگو.'
]

/** Row name in the chats table for the film itself. */
export const MOVIE_CHAT_KEY = '__the_film__'

export const MOVIE_SUGGESTIONS_EN = [
  'Give me a spoiler-free summary.',
  'What is the deeper meaning?',
  'What is the best moment in the film?',
  'Explain the ending.',
  'Critique the film.',
  'What are the ratings on IMDb, Rotten Tomatoes, Metacritic and Letterboxd?'
]

export const MOVIE_SUGGESTIONS_FA = [
  'یک خلاصه بدون اسپویل بده.',
  'مفهوم اصلی فیلم چیه؟',
  'بهترین لحظه فیلم کجاست؟',
  'پایان فیلم را توضیح بده.',
  'فیلم رو نقد کن.',
  'امتیاز IMDb، راتن تومیتوز، متاکریتیک و لترباکس چند است؟'
]

/** Short quick-ask row shown above the film chat input. */
export const MOVIE_QUICK_ASKS_EN = ['Summary', 'Best moment', 'Ending explained', 'Meaning', 'Critique']
export const MOVIE_QUICK_ASKS_FA = ['خلاصه', 'بهترین لحظه', 'توضیح پایان', 'مفهوم', 'نقد']

/** Question sent for each quick-ask chip. */
export const MOVIE_QUICK_QUESTIONS: Record<string, { en: string; fa: string }> = {
  Summary: { en: 'Give me a brief summary.', fa: 'یک خلاصه کوتاه بده.' },
  'Best moment': { en: 'What is the best moment, and when does it happen?', fa: 'بهترین لحظه کجاست و در چه زمانی اتفاق می‌افتد؟' },
  'Ending explained': { en: 'Explain the ending.', fa: 'پایان را توضیح بده.' },
  Meaning: { en: 'What is the deeper meaning?', fa: 'مفهوم اصلی چیست؟' },
  Critique: { en: 'Critique the film.', fa: 'فیلم را نقد کن.' }
}

const PERSIAN_LETTERS = /[\u0600-\u06FF]/

/** Opening suggestions follow the subtitle language, or Persian text in the cues. */
export function suggestionsFor(language: string | undefined, sampleText: string): string[] {
  if ((language ?? '').toLowerCase().startsWith('fa') || PERSIAN_LETTERS.test(sampleText)) {
    return [...CHAT_SUGGESTIONS_FA]
  }
  return [...CHAT_SUGGESTIONS_EN]
}

/** True when the viewer's subtitles are Persian. */
export function isPersian(language: string | undefined, sampleText: string): boolean {
  return (language ?? '').toLowerCase().startsWith('fa') || PERSIAN_LETTERS.test(sampleText)
}

/** Opening suggestions for the film itself, in the subtitle language. */
export function movieSuggestionsFor(language: string | undefined, sampleText: string): string[] {
  return isPersian(language, sampleText) ? [...MOVIE_SUGGESTIONS_FA] : [...MOVIE_SUGGESTIONS_EN]
}

export interface MovieTextPart {
  type: 'text' | 'time'
  text: string
  /** Seconds for a timestamp part. */
  seconds?: number
}

/** Splits a film answer into plain text and [hh:mm:ss] or [mm:ss] timestamps. */
export function splitTimestamps(content: string): MovieTextPart[] {
  const parts: MovieTextPart[] = []
  const pattern = /\[(\d{1,2}):(\d{2})(?::(\d{2}))?\]/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(content)) !== null) {
    if (match.index > last) parts.push({ type: 'text', text: content.slice(last, match.index) })
    const [, a, b, c] = match
    const seconds = c !== undefined ? Number(a) * 3600 + Number(b) * 60 + Number(c) : Number(a) * 60 + Number(b)
    parts.push({ type: 'time', text: match[0].slice(1, -1), seconds })
    last = match.index + match[0].length
  }
  if (last < content.length) parts.push({ type: 'text', text: content.slice(last) })
  return parts
}

/** Quick-ask chips and the questions they send, in the viewer language. */
export function movieQuickAsksFor(
  language: string | undefined,
  sampleText: string
): Array<{ label: string; question: string }> {
  const fa = isPersian(language, sampleText)
  const labels = fa ? MOVIE_QUICK_ASKS_FA : MOVIE_QUICK_ASKS_EN
  const keys = MOVIE_QUICK_ASKS_EN
  return labels.map((label, index) => ({
    label,
    question: fa ? MOVIE_QUICK_QUESTIONS[keys[index]].fa : MOVIE_QUICK_QUESTIONS[keys[index]].en
  }))
}
