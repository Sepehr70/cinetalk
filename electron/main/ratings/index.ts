import type {
  ImdbRating,
  LetterboxdRating,
  MetacriticRating,
  MovieCandidate,
  MovieFacts,
  RottenTomatoesRating
} from '../../../src/shared/types.ts'

/**
 * Real review scores and basic facts for the open film or series.
 *
 * IMDb uses its public suggestion and GraphQL endpoints. Rotten Tomatoes,
 * Metacritic and Letterboxd are public HTML pages, so the parsers below read
 * the numbers already embedded in those pages. No API key is needed. Every
 * source runs alone: one broken page never hides the others.
 */

export interface RatingsInput {
  title: string
  year: number | null
  isSeries?: boolean
  season?: number | null
  episode?: number | null
  /** IMDb id picked by hand; skips the title search. */
  imdbId?: string
}

type FetchLike = typeof fetch

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36'
const REQUEST_TIMEOUT_MS = 18_000
const IMDB_GRAPHQL = 'https://api.graphql.imdb.com/'

export function normalizeTitle(value: string): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function titleSlug(title: string, separator = '-'): string {
  return normalizeTitle(title).replace(/\s+/g, separator)
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
}

function formatCount(value: number): string {
  return Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : ''
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function getText(
  fetcher: FetchLike,
  url: string,
  options: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<string> {
  const response = await fetcher(url, {
    ...options,
    headers: {
      'User-Agent': USER_AGENT,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
      ...(options.headers ?? {})
    },
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.text()
}

// ---------------------------------------------------------------------------
// IMDb
// ---------------------------------------------------------------------------

export interface ImdbSuggestion {
  id: string
  title: string
  year: number | null
  kind: string
}

export function parseImdbSuggestions(json: unknown): ImdbSuggestion[] {
  const list = (json as { d?: unknown })?.d
  if (!Array.isArray(list)) return []
  const suggestions: ImdbSuggestion[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const row = item as { id?: unknown; l?: unknown; y?: unknown; qid?: unknown; q?: unknown }
    if (typeof row.id !== 'string' || !row.id.startsWith('tt')) continue
    suggestions.push({
      id: row.id,
      title: typeof row.l === 'string' ? row.l : '',
      year: Number.isFinite(Number(row.y)) ? Number(row.y) : null,
      kind: String(row.qid ?? row.q ?? '').toLowerCase()
    })
  }
  return suggestions
}

export function pickImdbSuggestion(list: ImdbSuggestion[], input: RatingsInput): ImdbSuggestion | null {
  const wantedTitle = normalizeTitle(input.title)
  const wantsSeries = Boolean(input.isSeries)
  let best: { item: ImdbSuggestion; score: number } | null = null
  for (const item of list) {
    const seriesKind = /tvseries|tvminiseries|tvminiseries|tv episode|tvshort/.test(item.kind)
    const filmKind = /movie|short|tv movie|tvmovie|video|feature/.test(item.kind)
    let score = 0
    const title = normalizeTitle(item.title)
    if (title === wantedTitle) score += 6
    else if (title.startsWith(wantedTitle) || wantedTitle.startsWith(title)) score += 2
    else continue
    if (wantsSeries) {
      if (seriesKind) score += 3
      else if (filmKind) score -= 4
    } else if (filmKind) score += 2
    else if (seriesKind) score -= 3
    if (input.year && item.year === input.year) score += 3
    else if (input.year && item.year && Math.abs(item.year - input.year) > 1) score -= 1
    if (!best || score > best.score) best = { item, score }
  }
  return best && best.score > 0 ? best.item : null
}

export interface ImdbFacts {
  id: string
  title?: string
  year?: number | null
  score?: number
  votes?: number
  plot?: string
  runtimeSeconds?: number
  genres: string[]
  directors: string[]
  cast: string[]
}

export function parseImdbTitle(json: unknown): ImdbFacts | null {
  const title = (json as { data?: { title?: any } })?.data?.title
  if (!title || typeof title !== 'object') return null
  const aggregate = Number(title.ratingsSummary?.aggregateRating)
  const votes = Number(title.ratingsSummary?.voteCount)
  const runtime = Number(title.runtime?.seconds)
  const genres = Array.isArray(title.genres?.genres)
    ? title.genres.genres
        .map((item: any) => String(item?.text ?? '').trim())
        .filter(Boolean)
    : []
  const directors: string[] = []
  const cast: string[] = []
  const collect = (edges: unknown, fallbackCategory: string): void => {
    if (!Array.isArray(edges)) return
    for (const edge of edges) {
      const name = String((edge as any)?.node?.name?.nameText?.text ?? '').trim()
      const category = String((edge as any)?.node?.category?.text ?? fallbackCategory).toLowerCase()
      if (!name) continue
      if (category === 'director') {
        if (!directors.includes(name)) directors.push(name)
      } else if (category === 'actor' || category === 'actress' || category === 'self') {
        if (!cast.includes(name)) cast.push(name)
      }
    }
  }
  collect(title.directors?.edges, 'director')
  collect(title.cast?.edges, 'actor')
  collect(title.credits?.edges, '')
  return {
    id: String(title.id ?? ''),
    title: title.titleText?.text ? String(title.titleText.text) : undefined,
    year: Number.isFinite(Number(title.releaseYear?.year)) ? Number(title.releaseYear.year) : null,
    score: Number.isFinite(aggregate) && aggregate > 0 ? aggregate : undefined,
    votes: Number.isFinite(votes) && votes > 0 ? votes : undefined,
    plot: title.plot?.plotText?.plainText ? String(title.plot.plotText.plainText) : undefined,
    runtimeSeconds: Number.isFinite(runtime) && runtime > 0 ? runtime : undefined,
    genres,
    directors,
    cast
  }
}

/** IMDb search hits for the manual picker. */
export async function searchMovieTitles(query: string, fetcher: FetchLike = globalThis.fetch as FetchLike): Promise<MovieCandidate[]> {
  const text = String(query ?? '').trim()
  if (!text) return []
  const suggestionUrl = `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(text)}.json`
  const suggestionText = await getText(fetcher, suggestionUrl)
  let parsed: unknown
  try {
    parsed = JSON.parse(suggestionText)
  } catch {
    throw new Error('IMDb search returned unreadable data')
  }
  return parseImdbSuggestions(parsed)
}

async function fetchImdb(
  input: RatingsInput,
  fetcher: FetchLike
): Promise<{ imdbId: string; facts: ImdbFacts; rating?: ImdbRating }> {
  let pickedId = /^tt\d+$/.test(String(input.imdbId ?? '')) ? String(input.imdbId) : ''
  if (!pickedId) {
    const suggestionUrl = `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(input.title)}.json`
    const suggestionText = await getText(fetcher, suggestionUrl)
    let parsed: unknown
    try {
      parsed = JSON.parse(suggestionText)
    } catch {
      throw new Error('IMDb search returned unreadable data')
    }
    const picked = pickImdbSuggestion(parseImdbSuggestions(parsed), input)
    if (!picked) throw new Error('IMDb title not found')
    pickedId = picked.id
  }
  const query = `query FilmFacts($id: ID!) {
    title(id: $id) {
      id
      titleText { text }
      releaseYear { year }
      ratingsSummary { aggregateRating voteCount }
      plot { plotText { plainText } }
      runtime { seconds }
      genres { genres { text } }
      directors: credits(first: 4, filter: { categories: ["director"] }) {
        edges { node { name { nameText { text } } category { text } } }
      }
      cast: credits(first: 10, filter: { categories: ["actor", "actress"] }) {
        edges { node { name { nameText { text } } category { text } } }
      }
    }
  }`
  const body = await getText(
    fetcher,
    IMDB_GRAPHQL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-imdb-client-name': 'imdb-web-next',
        'x-imdb-user-country': 'US',
        Origin: 'https://www.imdb.com',
        Referer: 'https://www.imdb.com/'
      },
      body: JSON.stringify({ query, variables: { id: pickedId } })
    }
  )
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    throw new Error('IMDb returned unreadable data')
  }
  const facts = parseImdbTitle(json)
  if (!facts) throw new Error('IMDb title not found')
  const rating =
    facts.score !== undefined
      ? {
          score: facts.score,
          votes: facts.votes ?? 0,
          url: `https://www.imdb.com/title/${pickedId}/`
        }
      : undefined
  return { imdbId: pickedId, facts, rating }
}

// ---------------------------------------------------------------------------
// Rotten Tomatoes
// ---------------------------------------------------------------------------

export interface RtCandidate {
  kind: 'movie' | 'tv'
  url: string
  title: string
  year: number | null
  score?: number
}

export function parseRtSearch(html: string): RtCandidate[] {
  const results: RtCandidate[] = []
  const rows = html.match(/<search-page-media-row[\s\S]*?<\/search-page-media-row>/g) ?? []
  for (const row of rows) {
    const link = /href="(https:\/\/www\.rottentomatoes\.com\/(m|tv)\/[^"]+)"/.exec(row)
    if (!link) continue
    const title = /data-qa="info-name"[^>]*>([\s\S]*?)<\/a>/.exec(row)
    const year = /release-year="(\d{4})"/.exec(row)
    const score = /tomatometer-score="(\d+)"/.exec(row)
    results.push({
      kind: link[2] === 'tv' ? 'tv' : 'movie',
      url: link[1],
      title: decodeEntities((title?.[1] ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()),
      year: year ? Number(year[1]) : null,
      score: score ? Number(score[1]) : undefined
    })
  }
  return results
}

export function pickRtCandidate(list: RtCandidate[], input: RatingsInput): RtCandidate | null {
  const wantedTitle = normalizeTitle(input.title)
  const wantedKind = input.isSeries ? 'tv' : 'movie'
  let best: { item: RtCandidate; score: number } | null = null
  for (const item of list) {
    const title = normalizeTitle(item.title)
    let score = 0
    if (item.kind === wantedKind) score += 3
    else score -= 2
    if (title === wantedTitle) score += 6
    else if (title.startsWith(wantedTitle) || wantedTitle.startsWith(title)) score += 1
    else continue
    if (input.year && item.year === input.year) score += 3
    else if (input.year && item.year && Math.abs(item.year - input.year) > 1) score -= 1
    if (!best || score > best.score) best = { item, score }
  }
  return best && best.score > 0 ? best.item : null
}

function scoreBlock(html: string, key: string): string {
  const pattern = new RegExp(`"${key}":\\{([^{}]*)\\}`, 'g')
  let fallback = ''
  for (const match of html.matchAll(pattern)) {
    const block = match[1]
    if (!fallback) fallback = block
    if (/"scorePercent":"\d+%"|"scorePercent":null/.test(block)) return block
  }
  return fallback
}

export interface RtPageFacts {
  tomatometer?: number
  audience?: number
  reviews?: number
  audienceLabel?: string
}

export function parseRtPage(html: string): RtPageFacts {
  const critics = scoreBlock(html, 'criticsScore')
  const audience = scoreBlock(html, 'audienceScore')
  const tomatometer = Number(/"scorePercent":"(\d+)%"/.exec(critics)?.[1])
  const audienceScore = Number(/"scorePercent":"(\d+)%"/.exec(audience)?.[1])
  const reviews = Number(/"reviewCount":(\d+)/.exec(critics)?.[1])
  const audienceLabel = /"bandedRatingCount":"([^"]+)"/.exec(audience)?.[1]
  return {
    tomatometer: Number.isFinite(tomatometer) ? tomatometer : undefined,
    audience: Number.isFinite(audienceScore) ? audienceScore : undefined,
    reviews: Number.isFinite(reviews) ? reviews : undefined,
    audienceLabel
  }
}

function pageTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  return normalizeTitle(decodeEntities((match?.[1] ?? '').replace(/<[^>]+>/g, ' ')))
}

function rtUrlBasics(url: string): string {
  return url.replace(/\/+$/, '')
}

async function fetchRt(
  input: RatingsInput,
  fetcher: FetchLike
): Promise<{ rating: RottenTomatoesRating; url: string }> {
  let url = ''
  try {
    const searchHtml = await getText(
      fetcher,
      `https://www.rottentomatoes.com/search?search=${encodeURIComponent(input.title)}`
    )
    const picked = pickRtCandidate(parseRtSearch(searchHtml), input)
    if (picked) url = picked.url
  } catch {
    /* fall back to a guessed URL below */
  }
  if (!url) {
    // Direct slugs: /m/name_with_underscores or /tv/name-with-hyphens.
    const dashed = titleSlug(input.title, '-')
    const underscored = titleSlug(input.title, '_')
    const candidates = input.isSeries
      ? [`https://www.rottentomatoes.com/tv/${dashed}`, `https://www.rottentomatoes.com/tv/${underscored}`]
      : [`https://www.rottentomatoes.com/m/${underscored}`, `https://www.rottentomatoes.com/tv/${underscored}`]
    for (const candidate of candidates) {
      try {
        const html = await getText(fetcher, candidate)
        const facts = parseRtPage(html)
        if (facts.tomatometer !== undefined || facts.audience !== undefined) {
          url = candidate
          break
        }
      } catch {
        /* try the next guess */
      }
    }
  }
  if (!url) throw new Error('Rotten Tomatoes page not found')
  const html = await getText(fetcher, url)
  const facts = parseRtPage(html)
  if (facts.tomatometer === undefined && facts.audience === undefined) {
    throw new Error('Rotten Tomatoes scores not found on the page')
  }
  const crispUrl = rtUrlBasics(url)
  return {
    url: crispUrl,
    rating: {
      tomatometer: facts.tomatometer ?? 0,
      audience: facts.audience,
      reviews: facts.reviews,
      url: crispUrl
    }
  }
}

// ---------------------------------------------------------------------------
// Metacritic
// ---------------------------------------------------------------------------

export interface MetaCriticPageFacts {
  score?: number
  reviews?: number
  userScore?: number
  title?: string
}

export function parseMetacriticPage(html: string): MetaCriticPageFacts {
  let score: number | undefined
  let reviews: number | undefined
  // JSON-LD: {"@type":"AggregateRating","name":"Metascore",...,"ratingValue":85,"reviewCount":31}
  for (const match of html.matchAll(/\{[^{}]*"@type":"AggregateRating"[^{}]*\}/g)) {
    const block = match[0]
    if (!/"name":"Metascore"/.test(block)) continue
    const value = Number(/"ratingValue":(\d+)/.exec(block)?.[1])
    const count = Number(/"reviewCount":(\d+)/.exec(block)?.[1])
    if (Number.isFinite(value)) score = value
    if (Number.isFinite(count)) reviews = count
    break
  }
  const user = /"name":"User Score"[^{}]*?"ratingValue":([\d.]+)/.exec(html)?.[1]
  const title = /"@type":"Movie"[^{}]*?"name":"((?:[^"\\]|\\.)*)"/.exec(html)?.[1] ?? /"@type":"TVSeries"[^{}]*?"name":"((?:[^"\\]|\\.)*)"/.exec(html)?.[1]
  return {
    score,
    reviews,
    userScore: user !== undefined && Number.isFinite(Number(user)) ? Number(user) : undefined,
    title: title ? title.replace(/\\"/g, '"') : undefined
  }
}

function mcUrlFor(kind: 'film' | 'series', slug: string): string {
  return `https://www.metacritic.com/${kind === 'series' ? 'tv' : 'movie'}/${slug}/`
}

async function fetchMetaCritic(
  input: RatingsInput,
  fetcher: FetchLike
): Promise<{ rating: MetacriticRating; url: string }> {
  const kind = input.isSeries ? 'series' : 'film'
  const slugs = [titleSlug(input.title, '-')]
  const tried = new Set<string>()
  for (const slug of slugs) {
    const url = mcUrlFor(kind, slug)
    tried.add(url)
    try {
      const html = await getText(fetcher, url)
      const page = parseMetacriticPage(html)
      const titleOk = page.title
        ? normalizeTitle(page.title) === normalizeTitle(input.title)
        : pageTitle(html).includes(normalizeTitle(input.title))
      if (page.score === undefined || !titleOk) continue
      return {
        url,
        rating: { score: page.score, reviews: page.reviews, url }
      }
    } catch {
      /* use search next */
    }
  }
  const searchHtml = await getText(
    fetcher,
    `https://www.metacritic.com/search/${encodeURIComponent(input.title)}/`
  )
  const wantedSlug = titleSlug(input.title, '-')
  const prefix = kind === 'series' ? 'tv' : 'movie'
  const links = [...searchHtml.matchAll(new RegExp(`href="/(${prefix})/([a-z0-9-]+)/"`, 'g'))]
  const candidates: string[] = []
  for (const match of links) {
    const slug = match[2]
    if (slug === 'all' || tried.has(mcUrlFor(kind, slug))) continue
    if (slug === wantedSlug) candidates.unshift(slug)
    else if (slug.startsWith(wantedSlug) || wantedSlug.startsWith(slug)) candidates.push(slug)
  }
  for (const slug of candidates.slice(0, 3)) {
    const url = mcUrlFor(kind, slug)
    try {
      const html = await getText(fetcher, url)
      const page = parseMetacriticPage(html)
      if (page.score === undefined) continue
      return {
        url,
        rating: { score: page.score, reviews: page.reviews, url }
      }
    } catch {
      /* try the next search hit */
    }
  }
  throw new Error('Metacritic score not found')
}

// ---------------------------------------------------------------------------
// Letterboxd (films only)
// ---------------------------------------------------------------------------

export interface LetterboxdPageFacts {
  score?: number
  votes?: number
}

/** Reads the score from the page JSON-LD: "ratingValue":3.83,"ratingCount":646358 */
export function parseLetterboxdPage(html: string): LetterboxdPageFacts {
  const value = Number(/"ratingValue":\s*([\d.]+)/.exec(html)?.[1])
  const votes = Number(/"ratingCount":\s*(\d+)/.exec(html)?.[1])
  const score = Number.isFinite(value) && value > 0 && value <= 5 ? value : undefined
  return {
    score,
    votes: Number.isFinite(votes) && votes > 0 ? votes : undefined
  }
}

async function fetchLetterboxd(
  input: RatingsInput,
  fetcher: FetchLike
): Promise<{ rating: LetterboxdRating; url: string }> {
  if (input.isSeries) throw new Error('Letterboxd lists films only')
  // Letterboxd search blocks scripts, so use the direct film page.
  const url = `https://letterboxd.com/film/${titleSlug(input.title, '-')}/`
  const html = await getText(fetcher, url)
  const facts = parseLetterboxdPage(html)
  if (facts.score === undefined) throw new Error('Letterboxd score not found on the page')
  return {
    url,
    rating: { score: facts.score, votes: facts.votes ?? 0, url }
  }
}

// ---------------------------------------------------------------------------
// Public lookup
// ---------------------------------------------------------------------------

export interface FetchMovieFactsOptions {
  fetchImpl?: FetchLike
  now?: () => number
}

export async function fetchMovieFacts(
  input: RatingsInput,
  options: FetchMovieFactsOptions = {}
): Promise<MovieFacts> {
  const fetcher = options.fetchImpl ?? (globalThis.fetch as FetchLike)
  const now = options.now ?? Date.now
  const [imdb, rt, mc, lb] = await Promise.allSettled([
    fetchImdb(input, fetcher),
    fetchRt(input, fetcher),
    fetchMetaCritic(input, fetcher),
    fetchLetterboxd(input, fetcher)
  ])

  const notes: string[] = []
  const sources: string[] = []
  const ratings: MovieFacts['ratings'] = {}

  let imdbFacts: ImdbFacts | null = null
  let imdbId: string | undefined
  if (imdb.status === 'fulfilled') {
    imdbFacts = imdb.value.facts
    imdbId = imdb.value.imdbId
    sources.push('IMDb')
    if (imdb.value.rating) ratings.imdb = imdb.value.rating
    else notes.push('IMDb: score not available')
  } else {
    notes.push(`IMDb: ${errorMessage(imdb.reason)}`)
  }
  if (rt.status === 'fulfilled') {
    sources.push('Rotten Tomatoes')
    ratings.rottenTomatoes = rt.value.rating
  } else {
    notes.push(`Rotten Tomatoes: ${errorMessage(rt.reason)}`)
  }
  if (mc.status === 'fulfilled') {
    sources.push('Metacritic')
    ratings.metacritic = mc.value.rating
  } else {
    notes.push(`Metacritic: ${errorMessage(mc.reason)}`)
  }
  if (lb.status === 'fulfilled') {
    sources.push('Letterboxd')
    ratings.letterboxd = lb.value.rating
  } else {
    notes.push(`Letterboxd: ${errorMessage(lb.reason)}`)
  }

  const runtime =
    imdbFacts?.runtimeSeconds && imdbFacts.runtimeSeconds > 0
      ? `${Math.round(imdbFacts.runtimeSeconds / 60)} min`
      : undefined

  return {
    title: imdbFacts?.title || input.title,
    year: input.year ?? imdbFacts?.year ?? null,
    kind: input.isSeries ? 'series' : 'film',
    season: input.season ?? null,
    episode: input.episode ?? null,
    imdbId,
    plot: imdbFacts?.plot,
    genres: imdbFacts?.genres ?? [],
    runtime,
    directors: imdbFacts?.directors ?? [],
    cast: imdbFacts?.cast ?? [],
    ratings,
    sources,
    notes,
    fetchedAt: now()
  }
}

export function formatRatingLine(label: string, value: string | undefined): string {
  return `${label}: ${value ?? 'not available'}`
}

export { formatCount }
