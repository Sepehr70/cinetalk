import fs from 'node:fs'
import path from 'node:path'

import type {
  MediaInfo,
  Settings,
  SubtitleFetchReport,
  SubtitleSearchResponse,
  SubtitleSearchResult
} from '../../../src/shared/types.ts'
import { OpenSubtitlesClient, type SearchParams } from './opensubtitles.ts'
import { cacheFileName, cleanTitle, parseFileName } from './title.ts'
import { parseSubtitles } from './srt.ts'
import { decodeSubtitle } from './decode.ts'

export interface SubtitleServiceDeps {
  cacheDir: string
  getSettings: () => Settings
  log: (message: string) => void
}

interface SearchOutcome {
  results: SubtitleSearchResult[]
  lastError: string
}

/**
 * Finds the best subtitle for a film or a series episode: cache first, then
 * OpenSubtitles. Returns the local path so the player can attach it with mpv.
 */
export class SubtitleService {
  constructor(private readonly deps: SubtitleServiceDeps) {}

  private clientFor(settings: Settings): OpenSubtitlesClient | null {
    const apiKey = settings.opensubtitles.apiKey
    if (!apiKey) return null
    return new OpenSubtitlesClient({
      apiKey,
      username: settings.opensubtitles.username,
      password: settings.opensubtitles.password
    })
  }

  private async runSearch(
    client: OpenSubtitlesClient,
    media: MediaInfo,
    language: string
  ): Promise<SearchOutcome> {
    let results: SubtitleSearchResult[] = []
    let lastError = ''
    // Try exact hash first, then title + year + season/episode, then looser forms.
    for (const attempt of buildSearchAttempts(media, language)) {
      try {
        const found = await client.search(attempt)
        this.deps.log(`search ${describeAttempt(attempt)} -> ${found.length} results`)
        if (found.length > 0) {
          results = found
          break
        }
      } catch (error) {
        lastError = (error as Error).message
        this.deps.log(`search ${describeAttempt(attempt)} failed: ${lastError}`)
      }
    }
    return { results, lastError }
  }

  private async downloadToCache(
    client: OpenSubtitlesClient,
    media: MediaInfo,
    fileId: number | string,
    language: string
  ): Promise<{ path: string; cues: number }> {
    const text = decodeSubtitle(await client.downloadBuffer(fileId))
    const cues = parseSubtitles(text)
    if (cues.length === 0) throw new Error('Downloaded subtitle had no readable cues')
    const target = this.cachedPath(media.title, media.year, language, media.season ?? null, media.episode ?? null)
    fs.writeFileSync(target, text, 'utf8')
    this.deps.log(`Subtitle saved to ${target} (${cues.length} cues)`)
    return { path: target, cues: cues.length }
  }

  async fetchForMovie(media: MediaInfo, languageOverride?: string): Promise<SubtitleFetchReport> {
    const settings = this.deps.getSettings()
    const language = (languageOverride || settings.opensubtitles.language || 'en').toLowerCase()
    const season = media.season ?? null
    const episode = media.episode ?? null

    const cached = this.cachedPath(media.title, media.year, language, season, episode)
    if (fs.existsSync(cached)) {
      return { ok: true, source: 'cache', path: cached, language, message: 'Subtitle loaded from cache' }
    }

    const client = this.clientFor(settings)
    if (!client) {
      return {
        ok: false,
        source: 'none',
        language,
        message: 'No OpenSubtitles API key set. Add one in Settings, or add a subtitle file by hand.'
      }
    }

    const { results, lastError } = await this.runSearch(client, media, language)
    if (results.length === 0) {
      return {
        ok: false,
        source: 'opensubtitles',
        language,
        message: lastError || noResultMessage(media, language),
        results: []
      }
    }

    const best = rankResults(results, media)[0]
    try {
      const saved = await this.downloadToCache(client, media, best.fileId, language)
      const label = best.release || best.title
      return {
        ok: true,
        source: 'opensubtitles',
        language,
        path: saved.path,
        message: `Fetched "${label}" (${best.language.toUpperCase()}, ${best.downloads} downloads)`,
        results: results.slice(0, 10)
      }
    } catch (error) {
      return {
        ok: false,
        source: 'opensubtitles',
        language,
        message: `Subtitle fetch failed: ${(error as Error).message}`
      }
    }
  }

  /** Lists OpenSubtitles matches for the cleaned film title, with year and language. */
  async searchForMovie(media: MediaInfo, languageOverride?: string): Promise<SubtitleSearchResponse> {
    const settings = this.deps.getSettings()
    const language = (languageOverride || settings.opensubtitles.language || 'en').toLowerCase()
    const title = cleanTitle(media.title, media.year)
    const year = media.year ?? null
    const client = this.clientFor(settings)
    if (!client) {
      return {
        ok: false,
        title,
        year,
        language,
        message: 'No OpenSubtitles API key set. Add one in Settings, or add a subtitle file by hand.',
        results: []
      }
    }
    const cleanMedia = { ...media, title }
    const { results, lastError } = await this.runSearch(client, cleanMedia, language)
    if (results.length === 0) {
      return {
        ok: false,
        title,
        year,
        language,
        message: lastError || noResultMessage(cleanMedia, language),
        results: []
      }
    }
    const ranked = rankResults(results, cleanMedia)
    return {
      ok: true,
      title,
      year,
      language,
      message: `${ranked.length} match${ranked.length === 1 ? '' : 'es'}`,
      results: ranked.slice(0, 15)
    }
  }

  /** Downloads one chosen search result and stores it in the cache. */
  async fetchById(
    media: MediaInfo,
    fileId: number | string,
    languageOverride?: string,
    label?: string
  ): Promise<SubtitleFetchReport> {
    const settings = this.deps.getSettings()
    const language = (languageOverride || settings.opensubtitles.language || 'en').toLowerCase()
    const client = this.clientFor(settings)
    if (!client) {
      return {
        ok: false,
        source: 'none',
        language,
        message: 'No OpenSubtitles API key set. Add one in Settings, or add a subtitle file by hand.'
      }
    }
    try {
      const saved = await this.downloadToCache(client, media, fileId, language)
      return {
        ok: true,
        source: 'opensubtitles',
        language,
        path: saved.path,
        message: `Fetched "${label || 'subtitle ' + fileId}" (${language.toUpperCase()}, ${saved.cues} cues)`
      }
    } catch (error) {
      return {
        ok: false,
        source: 'opensubtitles',
        language,
        message: `Subtitle fetch failed: ${(error as Error).message}`
      }
    }
  }

  cachedPath(
    title: string,
    year: number | null,
    language: string,
    season: number | null = null,
    episode: number | null = null
  ): string {
    return path.join(this.deps.cacheDir, cacheFileName(title, year, language, season, episode))
  }

  /** Imports a user-picked subtitle file into the cache and returns its path. */
  importLocal(filePath: string): { path: string; cues: number } {
    // Normalise the encoding once so the cached file is always UTF-8.
    const raw = decodeSubtitle(fs.readFileSync(filePath))
    const cues = parseSubtitles(raw)
    const parsed = parseFileName(filePath)
    const target = path.join(this.deps.cacheDir, `${path.basename(filePath, path.extname(filePath))}.srt`)
    fs.writeFileSync(target, raw, 'utf8')
    this.deps.log(`Imported subtitle ${parsed.title} (${cues.length} cues)`)
    return { path: target, cues: cues.length }
  }
}

/**
 * Ordered OpenSubtitles queries for a film or an episode.
 * A series must send type=episode with season_number and episode_number;
 * a movie must not send season fields at all.
 */
export function buildSearchAttempts(media: MediaInfo, language: string): SearchParams[] {
  const attempts: SearchParams[] = []
  const isEpisode = Boolean(media.isSeries && media.season !== null && media.season !== undefined && media.episode !== null && media.episode !== undefined)
  const season = media.season ?? null
  const episode = media.episode ?? null

  // 1. Exact file hash: the same release, any language the user wants.
  attempts.push({
    language,
    moviehash: media.hash,
    moviebytesize: media.size,
    type: isEpisode ? 'episode' : 'movie',
    season: isEpisode ? season : undefined,
    episode: isEpisode ? episode : undefined
  })

  if (isEpisode) {
    // 2. Title + year + S/E.
    if (media.year) {
      attempts.push({ query: media.title, year: media.year, language, season, episode, type: 'episode' })
    }
    // 3. Title + S/E (year missing or wrong in the file name).
    attempts.push({ query: media.title, language, season, episode, type: 'episode' })
    // 4. Title + year (some uploads do not carry season fields).
    if (media.year) attempts.push({ query: media.title, year: media.year, language, type: 'episode' })
  } else {
    // 2. Title + year.
    if (media.year) attempts.push({ query: media.title, year: media.year, language, type: 'movie' })
    // 3. Title only (year missing or different between release and database).
    attempts.push({ query: media.title, language, type: 'movie' })
  }
  return attempts
}

function describeAttempt(attempt: SearchParams): string {
  const parts: string[] = []
  if (attempt.moviehash) parts.push('hash')
  if (attempt.query) parts.push(`query="${attempt.query}"`)
  if (attempt.year) parts.push(`year=${attempt.year}`)
  if (attempt.season !== null && attempt.season !== undefined) parts.push(`S${attempt.season}`)
  if (attempt.episode !== null && attempt.episode !== undefined) parts.push(`E${attempt.episode}`)
  if (attempt.type) parts.push(`type=${attempt.type}`)
  return parts.join(' ')
}

function noResultMessage(media: MediaInfo, language: string): string {
  const label = media.isSeries && media.season !== null && media.season !== undefined && media.episode !== null && media.episode !== undefined
    ? `"${media.title}" S${String(media.season).padStart(2, '0')}E${String(media.episode).padStart(2, '0')}`
    : media.year
      ? `"${media.title}" (${media.year})`
      : `"${media.title}"`
  return `No ${language.toUpperCase()} subtitle found for ${label}`
}

export function rankResults(results: SubtitleSearchResult[], media?: MediaInfo): SubtitleSearchResult[] {
  return [...results].sort((a, b) => score(b, media) - score(a, media))
}

function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** How well a search result title or release name matches the open film. */
function titleMatchScore(item: SubtitleSearchResult, media?: MediaInfo): number {
  if (!media) return 0
  const want = normalizeTitle(media.title)
  if (!want) return 0
  const have = normalizeTitle(item.title)
  const release = normalizeTitle(item.release)
  if (have === want) return 2000
  if (release === want || release.startsWith(`${want} `)) return 1600
  // A compilation or sequel title starts with the film title; rank it below an exact match.
  if (have.startsWith(`${want} `)) return 900
  const wantTokens = want.split(' ').filter(Boolean)
  if (wantTokens.length === 0) return 0
  if (wantTokens.length === 1) {
    const token = wantTokens[0]
    if (have === token) return 1500
    return release.split(' ').includes(token) ? 700 : 0
  }
  const haveTokens = new Set(have.split(' '))
  const releaseTokens = new Set(release.split(' '))
  const inTitle = wantTokens.filter((token) => haveTokens.has(token)).length / wantTokens.length
  const inRelease = wantTokens.filter((token) => releaseTokens.has(token)).length / wantTokens.length
  return Math.max(inTitle * 1200, inRelease * 900)
}

function score(item: SubtitleSearchResult, media?: MediaInfo): number {
  let value = 0
  if (item.hashMatch) value += 1000
  if (media?.isSeries && media.season !== null && media.season !== undefined && media.episode !== null && media.episode !== undefined) {
    if (item.season === media.season && item.episode === media.episode) value += 400
    else if (item.season !== null && item.season !== undefined && item.episode !== null && item.episode !== undefined) value -= 400
  }
  // OpenSubtitles search is fuzzy: unrelated films with many downloads come back too.
  value += titleMatchScore(item, media)
  if (media?.year) {
    const release = item.release.toLowerCase()
    if (release.includes(String(media.year))) value += 80
    if (item.year && Number(item.year) === media.year) value += 60
  }
  if (media) {
    const release = item.release.toLowerCase()
    const source = media.fileName.toLowerCase()
    for (const token of ['web-dl', 'webrip', 'bluray', 'brrip', 'hdtv', 'x264', 'x265', 'hevc', '1080p', '720p', '2160p', 'remux']) {
      if (source.includes(token) && release.includes(token)) value += 12
    }
  }
  value += Math.min(200, item.downloads / 50)
  value += item.rating
  if (item.hearingImpaired) value -= 20
  if (/srt|sub/i.test(item.release)) value += 5
  return value
}
