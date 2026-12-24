import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'

import {
  normalizeTitle,
  titleSlug,
  parseImdbSuggestions,
  pickImdbSuggestion,
  parseImdbTitle,
  parseRtSearch,
  pickRtCandidate,
  parseRtPage,
  parseMetacriticPage,
  parseLetterboxdPage,
  searchMovieTitles,
  fetchMovieFacts
} from '../electron/main/ratings/index.ts'
import {
  buildMovieMessages,
  buildMovieSystemPrompt,
  buildRatingsBlock,
  sampleTranscript,
  MOVIE_MAX_TOKENS,
  MOVIE_SHORT_MAX_TOKENS,
  movieMaxTokens
} from '../electron/main/chat/moviePrompt.ts'
import { ChatService } from '../electron/main/chat/service.ts'
import { Store } from '../electron/main/store.ts'
import {
  MOVIE_CHAT_KEY,
  MOVIE_SUGGESTIONS_EN,
  MOVIE_SUGGESTIONS_FA,
  movieSuggestionsFor,
  movieQuickAsksFor,
  splitTimestamps
} from '../src/shared/chat.ts'

const FILM_TITLE = 'The Wonderful Story of Henry Sugar'
const LB_URL = 'https://letterboxd.com/film/the-wonderful-story-of-henry-sugar/'
const LB_PAGE = `<script type="application/ld+json">{"@type":"Movie","aggregateRating":{"@type":"AggregateRating","ratingCount":646358,"bestRating":5,"worstRating":1,"ratingValue":3.83}}</script>`

const FACTS = {
  title: FILM_TITLE,
  year: 2023,
  kind: 'film',
  imdbId: 'tt16968450',
  plot: 'A rich playboy learns to see without using his eyes.',
  genres: ['Short', 'Adventure', 'Comedy'],
  runtime: '40 min',
  directors: ['Wes Anderson'],
  cast: ['Benedict Cumberbatch', 'Ralph Fiennes'],
  ratings: {
    imdb: { score: 7.4, votes: 91631, url: 'https://www.imdb.com/title/tt16968450/' },
    rottenTomatoes: {
      tomatometer: 95,
      audience: 82,
      reviews: 97,
      url: 'https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar'
    },
    metacritic: {
      score: 85,
      reviews: 31,
      url: 'https://www.metacritic.com/movie/the-wonderful-story-of-henry-sugar/'
    },
    letterboxd: {
      score: 3.83,
      votes: 646358,
      url: LB_URL
    }
  },
  sources: ['IMDb', 'Rotten Tomatoes', 'Metacritic', 'Letterboxd'],
  notes: [],
  fetchedAt: Date.UTC(2026, 11, 21)
}

const SRT = `1
00:00:01,000 --> 00:00:03,000
Narrator: The story begins in a quiet room.

2
00:01:00,000 --> 00:01:03,000
Henry: I can see without my eyes.

3
00:01:30,000 --> 00:01:33,000
Henry: The final secret is revealed at the end.
`

function makeScript() {
  return {
    movieKey: 'film-1',
    path: 'film.mp4',
    title: FILM_TITLE,
    year: 2023,
    language: 'en',
    subtitlePath: 'film.srt',
    subtitleHash: 'hash1',
    cues: [
      { index: 1, start: 1, end: 3, text: 'The story begins in a quiet room.', speaker: 'Narrator' },
      { index: 2, start: 60, end: 63, text: 'I can see without my eyes.', speaker: 'Henry' },
      { index: 3, start: 90, end: 93, text: 'The final secret is revealed at the end.', speaker: 'Henry' }
    ],
    characters: [],
    createdAt: 0,
    attribution: 'heuristic'
  }
}

test('film chat suggestions follow the subtitle language', () => {
  assert.deepEqual(movieSuggestionsFor('en', 'Hello there'), MOVIE_SUGGESTIONS_EN)
  assert.deepEqual(movieSuggestionsFor('fa', 'سلام'), MOVIE_SUGGESTIONS_FA)
  assert.deepEqual(movieSuggestionsFor('en', 'سلام دنیا'), MOVIE_SUGGESTIONS_FA)
  assert.ok(MOVIE_SUGGESTIONS_FA.some((s) => s.includes('IMDb')))
  assert.ok(MOVIE_SUGGESTIONS_EN.some((s) => /best moment/i.test(s)))
  assert.equal(MOVIE_CHAT_KEY, '__the_film__')
})

test('rating title helpers handle punctuation and accents', () => {
  assert.equal(normalizeTitle('  Amélie: Le Fabuleux Destin!  '), 'amelie le fabuleux destin')
  assert.equal(titleSlug('The Wonderful Story of Henry Sugar', '-'), 'the-wonderful-story-of-henry-sugar')
  assert.equal(titleSlug('The Wonderful Story of Henry Sugar', '_'), 'the_wonderful_story_of_henry_sugar')
})

test('IMDb suggestion picks the exact film or series and not a sequel', () => {
  const suggestions = parseImdbSuggestions({
    d: [
      { id: 'tt16968450', l: FILM_TITLE, y: 2023, qid: 'short', q: 'short' },
      {
        id: 'tt31800329',
        l: 'The Wonderful Story of Henry Sugar and Three More',
        y: 2024,
        qid: 'movie',
        q: 'feature'
      },
      { id: 'tt0903747', l: 'Breaking Bad', y: 2008, qid: 'tvSeries', q: 'TV series' },
      { id: 'tt9999999', l: 'Breaking Bad', y: 2019, qid: 'movie', q: 'movie' }
    ]
  })
  assert.equal(
    pickImdbSuggestion(suggestions, { title: FILM_TITLE, year: 2023, isSeries: false })?.id,
    'tt16968450'
  )
  assert.equal(
    pickImdbSuggestion(suggestions, { title: 'Breaking Bad', year: 2008, isSeries: true })?.id,
    'tt0903747'
  )
  assert.equal(
    pickImdbSuggestion(suggestions, { title: 'A Film That Is Not Here', year: 2020 })?.id,
    undefined
  )
})

test('IMDb GraphQL parser reads score, votes, plot, genres, cast and director', () => {
  const facts = parseImdbTitle({
    data: {
      title: {
        id: 'tt16968450',
        titleText: { text: FILM_TITLE },
        releaseYear: { year: 2023 },
        ratingsSummary: { aggregateRating: 7.4, voteCount: 91631 },
        plot: { plotText: { plainText: 'A rich playboy learns to see without using his eyes.' } },
        runtime: { seconds: 2400 },
        genres: { genres: [{ text: 'Short' }, { text: 'Adventure' }] },
        credits: {
          edges: [
            { node: { name: { nameText: { text: 'Benedict Cumberbatch' } }, category: { text: 'Actor' } } },
            { node: { name: { nameText: { text: 'Wes Anderson' } }, category: { text: 'Director' } } }
          ]
        }
      }
    }
  })
  assert.equal(facts.id, 'tt16968450')
  assert.equal(facts.score, 7.4)
  assert.equal(facts.votes, 91631)
  assert.equal(facts.runtimeSeconds, 2400)
  assert.deepEqual(facts.genres, ['Short', 'Adventure'])
  assert.deepEqual(facts.directors, ['Wes Anderson'])
  assert.deepEqual(facts.cast, ['Benedict Cumberbatch'])
  assert.equal(parseImdbTitle({ data: {} }), null)
})

test('Rotten Tomatoes search and page parsers read real score blocks', () => {
  const searchHtml = `
    <search-page-media-row release-year="2024" tomatometer-score="">
      <a href="https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar_and_three_more" data-qa="thumbnail-link"></a>
      <a href="https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar_and_three_more" data-qa="info-name">The Wonderful Story of Henry Sugar and Three More</a>
    </search-page-media-row>
    <search-page-media-row release-year="2023" tomatometer-score="95">
      <a href="https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar" data-qa="thumbnail-link"></a>
      <a href="https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar" data-qa="info-name">The Wonderful Story of Henry Sugar</a>
    </search-page-media-row>`
  const hits = parseRtSearch(searchHtml)
  assert.equal(hits.length, 2)
  assert.equal(hits[1].kind, 'movie')
  assert.equal(hits[1].year, 2023)
  assert.equal(hits[1].score, 95)
  assert.equal(pickRtCandidate(hits, { title: FILM_TITLE, year: 2023 })?.url.includes('/m/the_wonderful'), true)
  assert.equal(pickRtCandidate(hits, { title: FILM_TITLE, year: 2023 })?.title, FILM_TITLE)

  const moviePage = `
    {"audienceScore":{"averageRating":"4","bandedRatingCount":"1,000+ Ratings","certified":false,"scorePercent":"82%","sentiment":"POSITIVE","title":"Popcornmeter"},
     "criticsScore":{"averageRating":"8.40","certified":true,"likedCount":92,"notLikedCount":5,"ratingCount":97,"reviewCount":97,"scorePercent":"95%","sentiment":"POSITIVE","title":"Tomatometer"}}`
  const rt = parseRtPage(moviePage)
  assert.equal(rt.tomatometer, 95)
  assert.equal(rt.audience, 82)
  assert.equal(rt.reviews, 97)
  assert.equal(rt.audienceLabel, '1,000+ Ratings')

  const tvPage = `
    {"audienceScore":{"bandedRatingCount":"25,000+ Ratings","scorePercent":"97%","title":"Avg. Popcornmeter"},
     "criticsScore":{"reviewCount":250,"scorePercent":"96%","title":"Avg. Tomatometer"}}`
  const tv = parseRtPage(tvPage)
  assert.equal(tv.tomatometer, 96)
  assert.equal(tv.audience, 97)
  assert.equal(tv.reviews, 250)
})

test('Metacritic parser reads the Metascore JSON-LD block', () => {
  const html = `
    <title>The Wonderful Story of Henry Sugar Reviews - Metacritic</title>
    {"@type":"AggregateRating","name":"Metascore","description":"Metascore is a single score.","bestRating":100,"worstRating":0,"ratingValue":85,"reviewCount":31,"url":"https://www.metacritic.com/movie/the-wonderful-story-of-henry-sugar/critic-reviews/"}
    {"@type":"AggregateRating","name":"User Rating","ratingValue":7.1,"reviewCount":12}`
  const mc = parseMetacriticPage(html)
  assert.equal(mc.score, 85)
  assert.equal(mc.reviews, 31)
  assert.equal(parseMetacriticPage('<html><title>No score</title></html>').score, undefined)
  assert.equal(
    parseMetacriticPage('{"@type":"TVSeries","name":"Breaking Bad"}').title,
    'Breaking Bad'
  )
})

const IMDB_SUGGESTION = JSON.stringify({
  d: [{ id: 'tt16968450', l: FILM_TITLE, y: 2023, qid: 'short', q: 'short' }]
})
const IMDB_GRAPHQL = JSON.stringify({
  data: {
    title: {
      id: 'tt16968450',
      titleText: { text: FILM_TITLE },
      releaseYear: { year: 2023 },
      ratingsSummary: { aggregateRating: 7.4, voteCount: 91631 },
      plot: { plotText: { plainText: 'A rich playboy learns to see without using his eyes.' } },
      runtime: { seconds: 2400 },
      genres: { genres: [{ text: 'Short' }, { text: 'Adventure' }] },
      credits: {
        edges: [
          { node: { name: { nameText: { text: 'Benedict Cumberbatch' } }, category: { text: 'Actor' } } },
          { node: { name: { nameText: { text: 'Wes Anderson' } }, category: { text: 'Director' } } }
        ]
      }
    }
  }
})
const RT_SEARCH = `<search-page-media-row release-year="2023" tomatometer-score="95">
  <a href="https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar" data-qa="thumbnail-link"></a>
  <a href="https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar" data-qa="info-name">The Wonderful Story of Henry Sugar</a>
</search-page-media-row>`
const RT_PAGE = `{"audienceScore":{"bandedRatingCount":"1,000+ Ratings","scorePercent":"82%"},"criticsScore":{"reviewCount":97,"scorePercent":"95%"}}`
const MC_PAGE = `<title>The Wonderful Story of Henry Sugar Reviews - Metacritic</title>
{"@type":"Movie","name":"The Wonderful Story of Henry Sugar"}
{"@type":"AggregateRating","name":"Metascore","ratingValue":85,"reviewCount":31}`

function fakeResponse(body, status = 200, contentType = 'application/json') {
  return new Response(body, { status, headers: { 'Content-Type': contentType } })
}

function fakeRatingsFetch(overrides = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const text = String(url)
    calls.push(text)
    if (overrides[text]) return overrides[text](init)
    if (text.includes('sg.media-imdb.com')) return fakeResponse(IMDB_SUGGESTION)
    if (text.includes('api.graphql.imdb.com')) return fakeResponse(IMDB_GRAPHQL)
    if (text.includes('rottentomatoes.com/search')) return fakeResponse(RT_SEARCH, 200, 'text/html')
    if (text === 'https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar') {
      return fakeResponse(RT_PAGE, 200, 'text/html')
    }
    if (text.startsWith('https://www.metacritic.com/movie/the-wonderful-story-of-henry-sugar')) {
      return fakeResponse(MC_PAGE, 200, 'text/html')
    }
    if (text === LB_URL) return fakeResponse(LB_PAGE, 200, 'text/html')
    return fakeResponse('not found', 404, 'text/html')
  }
  return { fetchImpl, calls }
}

test('fetchMovieFacts combines IMDb, Rotten Tomatoes, Metacritic and Letterboxd without keys', async () => {
  const { fetchImpl, calls } = fakeRatingsFetch()
  const facts = await fetchMovieFacts(
    { title: FILM_TITLE, year: 2023, isSeries: false },
    { fetchImpl, now: () => Date.UTC(2026, 11, 21) }
  )
  assert.equal(facts.title, FILM_TITLE)
  assert.equal(facts.year, 2023)
  assert.equal(facts.kind, 'film')
  assert.equal(facts.imdbId, 'tt16968450')
  assert.equal(facts.ratings.imdb.score, 7.4)
  assert.equal(facts.ratings.imdb.votes, 91631)
  assert.equal(facts.ratings.rottenTomatoes.tomatometer, 95)
  assert.equal(facts.ratings.rottenTomatoes.audience, 82)
  assert.equal(facts.ratings.rottenTomatoes.reviews, 97)
  assert.equal(facts.ratings.metacritic.score, 85)
  assert.equal(facts.ratings.metacritic.reviews, 31)
  assert.equal(facts.ratings.letterboxd.score, 3.83)
  assert.equal(facts.ratings.letterboxd.votes, 646358)
  assert.equal(facts.ratings.letterboxd.url, LB_URL)
  assert.deepEqual(facts.sources, ['IMDb', 'Rotten Tomatoes', 'Metacritic', 'Letterboxd'])
  assert.deepEqual(facts.notes, [])
  assert.equal(facts.runtime, '40 min')
  assert.deepEqual(facts.directors, ['Wes Anderson'])
  assert.deepEqual(facts.genres, ['Short', 'Adventure'])
  assert.equal(facts.fetchedAt, Date.UTC(2026, 11, 21))
  assert.ok(calls.some((url) => url.includes('api.graphql.imdb.com')))
  assert.ok(calls.some((url) => url.includes('rottentomatoes.com')))
  assert.ok(calls.some((url) => url.includes('metacritic.com')))
  assert.ok(calls.includes(LB_URL))
})

test('fetchMovieFacts keeps the other sources when one page fails', async () => {
  const rtUrl = 'https://www.rottentomatoes.com/search?search=The%20Wonderful%20Story%20of%20Henry%20Sugar'
  const rtPage = 'https://www.rottentomatoes.com/m/the_wonderful_story_of_henry_sugar'
  const { fetchImpl } = fakeRatingsFetch({
    [rtUrl]: () => fakeResponse('blocked', 503, 'text/html'),
    [rtPage]: () => fakeResponse('blocked', 503, 'text/html')
  })
  const facts = await fetchMovieFacts(
    { title: FILM_TITLE, year: 2023, isSeries: false },
    { fetchImpl, now: () => 1 }
  )
  assert.equal(facts.ratings.imdb.score, 7.4)
  assert.equal(facts.ratings.metacritic.score, 85)
  assert.equal(facts.ratings.rottenTomatoes, undefined)
  assert.ok(facts.notes.some((note) => note.startsWith('Rotten Tomatoes:')))
  assert.deepEqual(facts.sources, ['IMDb', 'Metacritic', 'Letterboxd'])
})

test('fetchMovieFacts reports missing scores instead of guessing', async () => {
  const { fetchImpl } = fakeRatingsFetch({
    'https://v3.sg.media-imdb.com/suggestion/x/The%20Wonderful%20Story%20of%20Henry%20Sugar.json': () =>
      fakeResponse('offline', 503, 'text/plain'),
    [LB_URL]: () => fakeResponse('missing', 404, 'text/html')
  })
  const facts = await fetchMovieFacts(
    { title: FILM_TITLE, year: 2023, isSeries: false },
    { fetchImpl, now: () => 1 }
  )
  assert.equal(facts.ratings.imdb, undefined)
  assert.ok(facts.notes.some((note) => note.startsWith('IMDb:')))
  assert.equal(facts.ratings.letterboxd, undefined)
  assert.ok(facts.notes.some((note) => note.startsWith('Letterboxd:')))
  assert.ok(!facts.sources.includes('Letterboxd'))
  // Other two sources still answer.
  assert.ok(facts.ratings.rottenTomatoes)
  assert.ok(facts.ratings.metacritic)
})

test('Letterboxd parser reads the JSON-LD score and votes', () => {
  const page = parseLetterboxdPage(LB_PAGE)
  assert.equal(page.score, 3.83)
  assert.equal(page.votes, 646358)
  assert.equal(parseLetterboxdPage('<html>no score</html>').score, undefined)
  assert.equal(parseLetterboxdPage('{"ratingValue":9.5}').score, undefined)
  assert.equal(parseLetterboxdPage('{"ratingValue":0}').score, undefined)
})

test('series skip Letterboxd with a clear note', async () => {
  const { fetchImpl, calls } = fakeRatingsFetch()
  const facts = await fetchMovieFacts(
    { title: 'Breaking Bad', year: 2008, isSeries: true },
    { fetchImpl, now: () => 1 }
  )
  assert.equal(facts.ratings.letterboxd, undefined)
  assert.ok(facts.notes.includes('Letterboxd: Letterboxd lists films only'))
  assert.ok(!facts.sources.includes('Letterboxd'))
  assert.ok(!calls.some((url) => url.includes('letterboxd.com')))
})

test('a hand-picked IMDb id skips the title search', async () => {
  const { fetchImpl, calls } = fakeRatingsFetch()
  const facts = await fetchMovieFacts(
    { title: FILM_TITLE, year: 2023, isSeries: false, imdbId: 'tt16968450' },
    { fetchImpl, now: () => 1 }
  )
  assert.equal(facts.imdbId, 'tt16968450')
  assert.equal(facts.ratings.imdb.score, 7.4)
  assert.ok(!calls.some((url) => url.includes('sg.media-imdb.com')))
  assert.ok(calls.some((url) => url.includes('api.graphql.imdb.com')))
})

test('searchMovieTitles returns IMDb candidates for the manual picker', async () => {
  const { fetchImpl } = fakeRatingsFetch()
  const list = await searchMovieTitles('Breaking Bad', fetchImpl)
  assert.equal(list.length, 1)
  assert.equal(list[0].id, 'tt16968450')
  assert.equal(list[0].title, FILM_TITLE)
  assert.equal(list[0].year, 2023)
  assert.deepEqual(await searchMovieTitles('   ', fetchImpl), [])
  await assert.rejects(searchMovieTitles('Nope', async () => fakeResponse('x', 500, 'text/plain')))
})

test('film prompt carries exact ratings, no-guess rule and the whole transcript', () => {
  const script = makeScript()
  const prompt = buildMovieSystemPrompt({
    script,
    title: FILM_TITLE,
    year: 2023,
    isSeries: false,
    facts: FACTS,
    history: [],
    userMessage: 'What is the best moment in the film?'
  })
  assert.match(prompt, /You are the film itself/)
  assert.ok(prompt.includes('IMDb: 7.4/10 from 91,631 votes'))
  assert.ok(prompt.includes('Tomatometer 95%, 97 critic reviews, Audience score 82%'))
  assert.ok(prompt.includes('Metacritic: Metascore 85/100 from 31 critic reviews'))
  assert.ok(prompt.includes('Letterboxd: 3.83/5 from 646,358 ratings'))
  assert.ok(prompt.includes('[hh:mm:ss]'))
  assert.ok(prompt.includes('Never round, change, estimate or invent a score'))
  assert.ok(prompt.includes('The final secret is revealed at the end.'), 'ending line must be in the prompt')
  assert.ok(prompt.includes('[00:01:30] Henry:'))
  assert.match(prompt, /may discuss any part of the story, including the ending and spoilers/)
  assert.match(prompt, /Do not cut the answer to 3 lines/)
  assert.ok(prompt.includes('Wes Anderson'))
  assert.ok(prompt.includes('A rich playboy learns to see without using his eyes.'))
})

test('film prompt marks missing ratings as unavailable and follows the viewer language', () => {
  const partial = {
    ...FACTS,
    ratings: { imdb: FACTS.ratings.imdb },
    sources: ['IMDb']
  }
  const block = buildRatingsBlock(partial)
  assert.ok(block.includes('IMDb: 7.4/10'))
  assert.ok(block.includes('- Rotten Tomatoes: not available'))
  assert.ok(block.includes('- Metacritic: not available'))
  assert.ok(block.includes('- Letterboxd: not available'))
  assert.ok(block.includes('Never round, change, estimate or invent a score'))

  const script = makeScript()
  const noFacts = buildMovieSystemPrompt({
    script: null,
    title: FILM_TITLE,
    year: 2023,
    isSeries: false,
    facts: null,
    history: [],
    userMessage: 'امتیاز این فیلم چنده؟'
  })
  assert.ok(noFacts.includes('- IMDb: not available'))
  assert.ok(noFacts.includes('- Rotten Tomatoes: not available'))
  assert.ok(noFacts.includes('- Letterboxd: not available'))
  assert.ok(noFacts.includes('No subtitle transcript is loaded right now'))
  assert.match(noFacts, /viewer writes in Persian \(فارسی\)\. Reply ONLY in Persian/)

  // Persian script text also triggers Persian instructions even with a Latin message.
  const persian = buildMovieSystemPrompt({
    script,
    title: FILM_TITLE,
    year: 2023,
    isSeries: false,
    facts: FACTS,
    history: [],
    userMessage: 'Explain the ending'
  })
  assert.match(persian, /same language as the viewer's last message/)
})

test('series prompt identifies the episode and uses series wording', () => {
  const prompt = buildMovieSystemPrompt({
    script: null,
    title: 'Breaking Bad',
    year: 2008,
    isSeries: true,
    season: 1,
    episode: 3,
    facts: {
      ...FACTS,
      title: 'Breaking Bad',
      year: 2008,
      kind: 'series',
      season: 1,
      episode: 3,
      ratings: {
        imdb: { score: 9.5, votes: 2717848, url: 'https://www.imdb.com/title/tt0903747/' },
        rottenTomatoes: { tomatometer: 96, audience: 97, reviews: 250, url: 'https://www.rottentomatoes.com/tv/breaking_bad' },
        metacritic: { score: 87, reviews: 98, url: 'https://www.metacritic.com/tv/breaking-bad/' }
      }
    },
    history: [],
    userMessage: 'What is this episode about?'
  })
  assert.match(prompt, /You are the series itself/)
  assert.ok(prompt.includes('season 1, episode 3'))
  assert.ok(prompt.includes('IMDb: 9.5/10 from 2,717,848 votes'))
  assert.ok(prompt.includes('Tomatometer 96%'))
  assert.ok(prompt.includes('Metascore 87/100'))
  assert.ok(prompt.includes('If the viewer asks about earlier seasons or other episodes'))
})

test('quick asks follow the language and timestamps become seek targets', () => {
  const en = movieQuickAsksFor('en', 'hello')
  assert.equal(en.length, 5)
  assert.equal(en[0].label, 'Summary')
  assert.equal(en.find((ask) => ask.label === 'Ending explained').question, 'Explain the ending.')
  const fa = movieQuickAsksFor('fa', 'سلام')
  assert.equal(fa.length, 5)
  assert.equal(fa[0].label, 'خلاصه')
  assert.equal(fa.find((ask) => ask.label === 'توضیح پایان').question, 'پایان را توضیح بده.')

  const parts = splitTimestamps('The best scene is at [01:02:03] and it ends at [12:30].')
  assert.deepEqual(
    parts.filter((part) => part.type === 'time').map((part) => part.seconds),
    [3723, 750]
  )
  assert.ok(parts.some((part) => part.type === 'text' && part.text.includes('The best scene is at')))
  assert.deepEqual(splitTimestamps('No times here'), [{ type: 'text', text: 'No times here' }])
})

test('short answer mode uses a smaller token budget and prompt rule', () => {
  assert.equal(movieMaxTokens('short'), MOVIE_SHORT_MAX_TOKENS)
  assert.equal(movieMaxTokens('full'), MOVIE_MAX_TOKENS)
  assert.equal(movieMaxTokens(undefined), MOVIE_MAX_TOKENS)
  const prompt = buildMovieSystemPrompt({
    script: makeScript(),
    title: FILM_TITLE,
    year: 2023,
    isSeries: false,
    facts: FACTS,
    history: [],
    userMessage: 'Critique the film.',
    answerLength: 'short'
  })
  assert.ok(prompt.includes('Keep the answer short'))
  assert.ok(!prompt.includes('Do not cut the answer to 3 lines'))
})

test('long transcripts are sampled evenly and keep the ending', () => {
  const cues = Array.from({ length: 2000 }, (_, i) => ({
    index: i + 1,
    start: i * 2,
    end: i * 2 + 1,
    text: `Line number ${i + 1} with enough dialogue words to fill the transcript budget.`,
    speaker: i % 2 ? 'Alice' : 'Bob'
  }))
  const script = { ...makeScript(), cues }
  const transcript = sampleTranscript(script, 800)
  assert.ok(transcript.length <= 1000, `too long: ${transcript.length}`)
  assert.ok(transcript.includes('Line number 1 with'), 'first line must be kept')
  assert.ok(transcript.includes('Line number 2000 with'), 'last line must be kept')
  assert.ok(transcript.split('\n').length < 30)
})

test('film chat sends ratings to the model, keeps long answers and saves history', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetalk-movie-chat-'))
  let captured = null
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      captured = JSON.parse(body)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  'This short film is about Henry Sugar and his stolen book.\nIt themes greed and generosity.\nThe best moment is the yoga demonstration.\nIts ending ties the moral together.\nA fair critique notes the runtime is short.'
              }
            }
          ]
        })
      )
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const store = new Store(path.join(dir, 'data'))
  const service = new ChatService(store, () => ({
    kind: 'openai-compatible',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: 'k',
    model: 'test',
    temperature: 0.5,
    maxTokens: 700
  }))
  const script = makeScript()

  const { reply } = await service.movieSend({
    filmKey: 'film-1',
    script,
    title: FILM_TITLE,
    year: 2023,
    isSeries: false,
    facts: FACTS,
    message: 'Critique the film.'
  })
  assert.equal(reply.role, 'assistant')
  assert.equal(reply.content.split('\n').length, 5, 'film answers must not be cut to 3 lines')
  assert.equal(captured.max_tokens, MOVIE_MAX_TOKENS)
  const system = captured.messages[0].content
  assert.ok(system.includes('IMDb: 7.4/10 from 91,631 votes'))
  assert.ok(system.includes('Tomatometer 95%'))
  assert.ok(system.includes('Metascore 85/100'))
  assert.ok(system.includes('The final secret is revealed at the end.'))
  assert.equal(captured.messages.at(-1).content, 'Critique the film.')

  const history = service.movieHistory('film-1')
  assert.equal(history.length, 2)
  assert.equal(history[0].role, 'user')
  assert.equal(history[0].content, 'Critique the film.')
  assert.equal(history[1].content, reply.content)
  assert.equal(store.getChat('film-1', MOVIE_CHAT_KEY).length, 2)
  // Character chats stay separate from the film chat.
  assert.equal(store.getChat('film-1', 'Henry').length, 0)

  const preview = service.moviePreview({
    filmKey: 'film-1',
    script,
    title: FILM_TITLE,
    year: 2023,
    isSeries: false,
    facts: FACTS
  })
  assert.ok(preview.includes('IMDb: 7.4/10'))
  assert.ok(preview.includes('The final secret is revealed at the end.'))

  const messages = buildMovieMessages({
    script,
    title: FILM_TITLE,
    year: 2023,
    isSeries: false,
    facts: FACTS,
    history,
    userMessage: 'Now explain the meaning.'
  })
  assert.equal(messages.length, 4)
  assert.equal(messages[0].role, 'system')
  assert.equal(messages.at(-1).content, 'Now explain the meaning.')

  await service.movieSend({
    filmKey: 'film-1',
    script,
    title: FILM_TITLE,
    year: 2023,
    isSeries: false,
    facts: FACTS,
    message: 'Short one.',
    answerLength: 'short',
    modelOverride: 'fast-model'
  })
  assert.equal(captured.max_tokens, MOVIE_SHORT_MAX_TOKENS)
  assert.equal(captured.model, 'fast-model')
  assert.ok(captured.messages[0].content.includes('Keep the answer short'))

  service.movieClear('film-1')
  assert.equal(service.movieHistory('film-1').length, 0)
  server.close()
  store.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('store caches movie facts separately from chat history', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetalk-facts-store-'))
  try {
    const store = new Store(dir)
    store.saveMovieFacts('film-1', FACTS)
    const loaded = store.getMovieFacts('film-1')
    assert.equal(loaded.title, FILM_TITLE)
    assert.equal(loaded.ratings.imdb.score, 7.4)
    assert.equal(loaded.ratings.rottenTomatoes.tomatometer, 95)
    assert.equal(loaded.ratings.metacritic.score, 85)

    store.saveChat('film-1', MOVIE_CHAT_KEY, [{ role: 'user', content: 'hi', at: 1 }])
    store.clearAllChats()
    assert.equal(store.getChat('film-1', MOVIE_CHAT_KEY).length, 0)
    assert.equal(store.getMovieFacts('film-1').ratings.imdb.score, 7.4, 'clear-all keeps cached ratings')

    store.setMovieLink('film-1', { imdbId: 'tt16968450', title: FILM_TITLE, year: 2023 })
    assert.deepEqual(store.getMovieLink('film-1'), { imdbId: 'tt16968450', title: FILM_TITLE, year: 2023 })
    store.close()

    const again = new Store(dir)
    assert.equal(again.getMovieFacts('film-1').title, FILM_TITLE)
    assert.equal(again.getMovieLink('film-1')?.imdbId, 'tt16968450')
    again.deleteMovieFacts('film-1')
    assert.equal(again.getMovieFacts('film-1'), null)
    again.clearMovieLink('film-1')
    assert.equal(again.getMovieLink('film-1'), null)
    again.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
