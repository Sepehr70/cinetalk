import type { SubtitleSearchResult } from '../../../src/shared/types.ts'

const BASE = 'https://api.opensubtitles.com/api/v1'
const USER_AGENT = 'CineTalk v1.0.0'

export class OpenSubtitlesError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfter?: number
  ) {
    super(message)
    this.name = 'OpenSubtitlesError'
  }
}

export interface OpenSubtitlesOptions {
  apiKey: string
  username?: string
  password?: string
}

export interface SearchParams {
  query?: string
  year?: number | null
  language: string
  moviehash?: string
  moviebytesize?: number
  season?: number | null
  episode?: number | null
  type?: 'movie' | 'episode'
}

/**
 * Minimal OpenSubtitles REST v1 client.
 *
 * Authentication: `Api-Key` header for search, and either a JWT from
 * /login (username + password) or an API key with download rights for
 * /download. Rate limits come back as X-RateLimit-Remaining and 429
 * with Retry-After; both are honoured.
 */
export class OpenSubtitlesClient {
  private token: string | null = null
  private lastRemaining: number | null = null

  constructor(private readonly options: OpenSubtitlesOptions) {}

  get hasKey(): boolean {
    return Boolean(this.options.apiKey && this.options.apiKey.trim())
  }

  get rateLimitRemaining(): number | null {
    return this.lastRemaining
  }

  private headers(withAuth = false): Record<string, string> {
    const headers: Record<string, string> = {
      'Api-Key': this.options.apiKey.trim(),
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
      Accept: 'application/json'
    }
    if (withAuth && this.token) headers.Authorization = `Bearer ${this.token}`
    return headers
  }

  async login(): Promise<void> {
    if (this.token) return
    const { username, password } = this.options
    if (!username || !password) return
    const response = await this.request('POST', '/login', { username, password })
    const body = (await response.json()) as { token?: string }
    if (body.token) this.token = body.token
  }

  async search(params: SearchParams): Promise<SubtitleSearchResult[]> {
    await this.login().catch(() => undefined)
    const query = new URLSearchParams()
    if (params.query) query.set('query', params.query)
    if (params.year) query.set('year', String(params.year))
    query.set('languages', params.language)
    if (params.moviehash) {
      query.set('moviehash', params.moviehash)
    }
    if (params.moviebytesize) query.set('moviebytesize', String(params.moviebytesize))
    // Series need season_number + episode_number + type=episode; otherwise the
    // API returns unrelated films or nothing at all.
    if (params.season !== null && params.season !== undefined) query.set('season_number', String(params.season))
    if (params.episode !== null && params.episode !== undefined) query.set('episode_number', String(params.episode))
    query.set('type', params.type ?? (params.season !== null && params.season !== undefined ? 'episode' : 'movie'))
    query.set('order_by', 'download_count')
    query.set('order_direction', 'desc')

    const response = await this.request('GET', `/subtitles?${query.toString()}`)
    const body = (await response.json()) as { data?: any[] }
    const results: SubtitleSearchResult[] = []
    for (const item of body.data ?? []) {
      const attr = item?.attributes ?? {}
      const file = Array.isArray(attr.files) ? attr.files[0] : null
      if (!file?.file_id) continue
      results.push({
        fileId: file.file_id,
        language: String(attr.language ?? params.language),
        title: String(attr.feature_details?.title ?? attr.feature_details?.movie_name ?? params.query ?? ''),
        release: String(attr.release ?? file.file_name ?? ''),
        downloads: Number(attr.download_count ?? 0),
        rating: Number(attr.ratings ?? 0),
        hashMatch: Boolean(params.moviehash && attr.moviehash_match),
        hearingImpaired: Boolean(attr.hearing_impaired),
        year: Number(attr.feature_details?.year) || null,
        season: attr.feature_details?.season_number ?? null,
        episode: attr.feature_details?.episode_number ?? null
      })
    }
    return results
  }

  async downloadUrl(fileId: number | string): Promise<{ link: string; remaining?: number }> {
    await this.login().catch(() => undefined)
    const response = await this.request('POST', '/download', { file_id: Number(fileId), sub_format: 'srt' })
    const body = (await response.json()) as { link?: string; remaining?: number; message?: string }
    if (!body.link) {
      throw new OpenSubtitlesError(body.message ?? 'OpenSubtitles did not return a download link')
    }
    return { link: body.link, remaining: body.remaining }
  }

  async downloadBuffer(fileId: number | string): Promise<Buffer> {
    const { link } = await this.downloadUrl(fileId)
    const file = await fetchWithBackoff(link, { headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity' } })
    if (!file.ok) throw new OpenSubtitlesError(`Subtitle download failed (${file.status})`, file.status)
    return Buffer.from(await file.arrayBuffer())
  }

  /** request() adds backoff, 429 handling and rate-limit tracking. */
  private async request(method: 'GET' | 'POST', endpoint: string, body?: unknown): Promise<Response> {
    const response = await fetchWithBackoff(`${BASE}${endpoint}`, {
      method,
      headers: this.headers(true),
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const remaining = response.headers.get('x-ratelimit-remaining')
    if (remaining !== null) this.lastRemaining = Number(remaining)
    if (response.status === 401) {
      this.token = null
      throw new OpenSubtitlesError('OpenSubtitles rejected the credentials (401)', 401)
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new OpenSubtitlesError(
        `OpenSubtitles ${method} ${endpoint} failed: ${response.status} ${text.slice(0, 200)}`,
        response.status
      )
    }
    return response
  }
}

/** Exponential backoff for 429/5xx, honouring Retry-After. */
export async function fetchWithBackoff(
  url: string,
  init: RequestInit,
  attempts = 4
): Promise<Response> {
  let lastResponse: Response | null = null
  for (let attempt = 0; attempt < attempts; attempt++) {
    const response = await fetch(url, init)
    if (response.status !== 429 && response.status < 500) return response
    lastResponse = response
    const retryAfter = Number(response.headers.get('retry-after') ?? 0)
    const delay = retryAfter > 0 ? retryAfter * 1000 : Math.min(8000, 400 * 2 ** attempt)
    await new Promise((resolve) => setTimeout(resolve, delay))
  }
  if (lastResponse) return lastResponse
  throw new OpenSubtitlesError('OpenSubtitles request failed after retries')
}
