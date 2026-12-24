const RELEASE_TAGS = [
  'bluray',
  'blu-ray',
  'brrip',
  'bdrip',
  'webrip',
  'web-dl',
  'web',
  'hdtv',
  'dvdrip',
  'dvdscr',
  'remux',
  'hdrip',
  'x264',
  'x265',
  'h264',
  'h265',
  'hevc',
  'avc',
  'xvid',
  'divx',
  'aac',
  'ac3',
  'eac3',
  'dts',
  'truehd',
  'atmos',
  'ddp',
  'dd5',
  '5-1',
  '7-1',
  '2-0',
  '10bit',
  '8bit',
  'hdr',
  'hdr10',
  'sdr',
  'proper',
  'repack',
  'extended',
  'unrated',
  'imax',
  'multi',
  'dual',
  'dubbed',
  'subbed',
  'farsi',
  'persian',
  'yts',
  'yify',
  'rarbg',
  'etrg',
  'evo',
  'ntb',
  'fgt',
  'mkv',
  'mp4',
  'avi'
]

const PAREN_YEAR = /[([{]((?:19|20)\d{2})[)\]]/
const YEAR_TOKEN = /(?:^|[.\s(_-])((?:19|20)\d{2})(?=[.\s)_-]|$)/g
// S01E02, S1E2E3, 1x02, Season 1 Episode 2, فصل ۱ قسمت ۲
const SEASON_EPISODE = /(?:^|[.\s(_-])(?:s(\d{1,2})[.\s_-]*e(\d{1,3})|(\d{1,2})x(\d{1,3}))(?=[.\s)_-]|$)/i
const WORDS_EPISODE = /(?:season|فصل)[.\s_-]*(\d{1,2})[.\s_-]*(?:episode|ep|قسمت)[.\s_-]*(\d{1,3})/i

export interface ParsedName {
  title: string
  year: number | null
  season: number | null
  episode: number | null
  isSeries: boolean
}

/**
 * Pulls a human title, year and season/episode out of a release filename.
 * "The.Last.of.Us.S01E03.1080p.WEB-DL" -> title "The Last of Us", 2023-like
 * year if present, season 1, episode 3, isSeries true.
 */
export function parseFileName(filePath: string): ParsedName {
  const base = filePath.split(/[\\/]/).pop() ?? filePath
  let withoutExt = base.replace(/\.[a-z0-9]{2,4}$/i, '')
  // Drop a site prefix such as "www.yts.mx_" so the film title starts clean.
  for (let i = 0; i < 3; i++) {
    const next = withoutExt.replace(/^(?:www\.)?[a-z0-9-]+\.(?:com|net|org|mx|ag|to|io|me|tv)[\s._-]+/i, '')
    if (next === withoutExt) break
    withoutExt = next
  }

  let season: number | null = null
  let episode: number | null = null
  let episodeIndex = withoutExt.length

  const se = SEASON_EPISODE.exec(withoutExt)
  const words = WORDS_EPISODE.exec(withoutExt)
  if (se) {
    season = Number(se[1] ?? se[3])
    episode = Number(se[2] ?? se[4])
    episodeIndex = se.index
  } else if (words) {
    season = Number(words[1])
    episode = Number(words[2])
    episodeIndex = words.index
  }

  let year: number | null = null
  let cut = episodeIndex
  const head = withoutExt.slice(0, episodeIndex)

  // A year in brackets is the release year: "Blade Runner 2049 (2017)".
  const bracketed = PAREN_YEAR.exec(head)
  if (bracketed) {
    year = Number(bracketed[1])
    cut = bracketed.index
  } else {
    const matches = [...head.matchAll(YEAR_TOKEN)]
    if (matches.length > 0) {
      const last = matches[matches.length - 1]
      year = Number(last[1])
      cut = last.index
    }
  }

  let titlePart = withoutExt.slice(0, cut).replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim()
  const tokens = titlePart.split(' ')
  const kept: string[] = []
  for (const word of tokens) {
    const lower = word.toLowerCase().replace(/[^a-z0-9-]/g, '')
    if (!lower) continue
    if (RELEASE_TAGS.includes(lower)) break
    if (/^\d{3,4}p$/.test(lower)) break
    kept.push(word)
  }
  if (kept.length > 0) titlePart = kept.map(splitCamelCase).join(' ')
  const title = cleanTitle(titlePart || withoutExt, year)
  return { title, year, season, episode, isSeries: season !== null && episode !== null }
}

/**
 * Guesses the clean film name used for an OpenSubtitles query: drops site
 * names, stray punctuation, glue words and a repeated year at the end.
 */
export function cleanTitle(title: string, year: number | null = null): string {
  // Site names keep their dots while we drop them; the film title is then cleaned.
  const pieces = String(title ?? '')
    .trim()
    .split(/\s+/)
    .filter((word) => {
      const lower = word.toLowerCase()
      if (/^(www\.|https?:)/.test(lower)) return false
      return !/\.(com|net|org|mx|ag|to|io|me|tv)$/.test(lower)
    })
    .join(' ')
    .replace(/[._]+/g, ' ')
    .split(' ')
    .filter((word) => {
      const isBareYear = /^[([{]?(19|20)\d{2}[)\]]?$/.test(word)
      const sameYear = year !== null && Number(word.replace(/[^0-9]/g, '')) === year
      return !(isBareYear && sameYear)
    })
    .join(' ')
  let cleaned = pieces.replace(/\s+/g, ' ').replace(/^[\s\-–—:.,]+|[\s\-–—:.,]+$/g, '')
  if (year !== null) {
    cleaned = cleaned.replace(new RegExp(`[\\s(\\[-]*${year}[\\s)\\]-]*$`), '').trim()
  }
  return cleaned
}

/**
 * "TheWonderfulStoryofHenrySugar" -> "The Wonderful Story of Henry Sugar".
 * A file name with no spaces or dots gives a useless OpenSubtitles query, so
 * long words with capital-letter boundaries are split into words. Short words
 * like "iPhone" or "YouTube" stay as they are.
 */
function splitCamelCase(word: string): string {
  const boundaries = word.match(/[a-z0-9][A-Z]/g)
  if (!boundaries) return word
  if (boundaries.length < 2 && word.length < 8) return word
  const spaced = word.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  return spaced
    .split(' ')
    .map(splitGluedOf)
    .join(' ')
}

/** "Storyof" -> "Story of" and "Lordofthe" -> "Lord of the"; "Proof" stays. */
function splitGluedOf(part: string): string {
  const ofThe = /^(.{4,})ofthe$/.exec(part)
  if (ofThe) return `${ofThe[1]} of the`
  const of = /^(.{4,})of$/.exec(part)
  if (of) return `${of[1]} of`
  return part
}

export function cacheFileName(
  title: string,
  year: number | null,
  language: string,
  season: number | null = null,
  episode: number | null = null
): string {
  const safe = title.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()
  const suffix = season !== null && episode !== null ? `-s${pad2(season)}e${pad2(episode)}` : ''
  return `${safe}${year ? `-${year}` : ''}${suffix}.${language}.srt`
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}
