import test from 'node:test'
import assert from 'node:assert/strict'

import { fetchMovieFacts } from '../../electron/main/ratings/index.ts'

/**
 * Real ratings lookup. No mocks, no API key.
 * Reads the public IMDb, Rotten Tomatoes, Metacritic and Letterboxd pages.
 * Fails loudly when a source is reachable but its data or parser is broken.
 */
test('real ratings for a film: IMDb, Rotten Tomatoes, Metacritic and Letterboxd', { timeout: 120_000 }, async () => {
  const facts = await fetchMovieFacts({
    title: 'The Wonderful Story of Henry Sugar',
    year: 2023,
    isSeries: false
  })
  console.log(
    'real film ratings:',
    JSON.stringify({
      imdb: facts.ratings.imdb,
      rt: facts.ratings.rottenTomatoes,
      metacritic: facts.ratings.metacritic,
      letterboxd: facts.ratings.letterboxd,
      sources: facts.sources,
      notes: facts.notes
    })
  )
  assert.equal(facts.imdbId, 'tt16968450')
  assert.ok(facts.sources.includes('IMDb'), `IMDb missing: ${facts.notes.join('; ')}`)
  assert.ok(facts.ratings.imdb, 'IMDb score missing')
  assert.ok(facts.ratings.imdb.score > 5 && facts.ratings.imdb.score <= 10)
  assert.ok(facts.ratings.imdb.votes > 1000)
  assert.ok(facts.sources.includes('Rotten Tomatoes'), `Rotten Tomatoes missing: ${facts.notes.join('; ')}`)
  assert.ok(facts.ratings.rottenTomatoes, 'Rotten Tomatoes score missing')
  assert.ok(facts.ratings.rottenTomatoes.tomatometer >= 0 && facts.ratings.rottenTomatoes.tomatometer <= 100)
  assert.ok(facts.ratings.rottenTomatoes.audience !== undefined)
  assert.ok(facts.sources.includes('Metacritic'), `Metacritic missing: ${facts.notes.join('; ')}`)
  assert.ok(facts.ratings.metacritic, 'Metacritic score missing')
  assert.ok(facts.ratings.metacritic.score > 0 && facts.ratings.metacritic.score <= 100)
  assert.ok(facts.ratings.metacritic.reviews > 0)
  assert.ok(facts.sources.includes('Letterboxd'), `Letterboxd missing: ${facts.notes.join('; ')}`)
  assert.ok(facts.ratings.letterboxd, 'Letterboxd score missing')
  assert.ok(facts.ratings.letterboxd.score > 0 && facts.ratings.letterboxd.score <= 5)
  assert.ok(facts.ratings.letterboxd.votes > 0)
  assert.match(facts.plot ?? '', /Henry|eyes|gambling|playboy|yoga/i)
  assert.ok(facts.directors.length > 0, 'director missing')
  assert.ok(facts.cast.length > 0, 'cast missing')
})

test('real ratings for a series: Breaking Bad', { timeout: 120_000 }, async () => {
  const facts = await fetchMovieFacts({ title: 'Breaking Bad', year: 2008, isSeries: true })
  console.log(
    'real series ratings:',
    JSON.stringify({
      imdb: facts.ratings.imdb,
      rt: facts.ratings.rottenTomatoes,
      metacritic: facts.ratings.metacritic,
      letterboxd: facts.ratings.letterboxd,
      sources: facts.sources,
      notes: facts.notes
    })
  )
  assert.equal(facts.imdbId, 'tt0903747')
  assert.equal(facts.kind, 'series')
  assert.ok(facts.sources.includes('IMDb'), `IMDb missing: ${facts.notes.join('; ')}`)
  assert.ok(facts.ratings.imdb && facts.ratings.imdb.score > 5)
  assert.ok(facts.sources.includes('Rotten Tomatoes'), `Rotten Tomatoes missing: ${facts.notes.join('; ')}`)
  assert.ok(facts.ratings.rottenTomatoes && facts.ratings.rottenTomatoes.tomatometer > 0)
  assert.ok(facts.sources.includes('Metacritic'), `Metacritic missing: ${facts.notes.join('; ')}`)
  assert.ok(facts.ratings.metacritic && facts.ratings.metacritic.score > 0)
  assert.equal(facts.ratings.letterboxd, undefined, 'series must not use Letterboxd')
  assert.ok(!facts.sources.includes('Letterboxd'))
})
