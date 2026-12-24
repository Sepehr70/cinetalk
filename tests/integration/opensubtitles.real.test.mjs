import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { OpenSubtitlesClient } from '../../electron/main/subtitles/opensubtitles.ts'
import { rankResults } from '../../electron/main/subtitles/service.ts'
import { decodeSubtitle } from '../../electron/main/subtitles/decode.ts'
import { parseSubtitles } from '../../electron/main/subtitles/srt.ts'

/**
 * Real network test: no HTTP mocking.
 *
 *   OPENSUBTITLES_API_KEY=xxx OPENSUBTITLES_USERNAME=me OPENSUBTITLES_PASSWORD=pw \
 *     npm run test:integration
 *
 * The download endpoint of the REST v1 API needs a login token for most plans,
 * so username and password are optional but recommended.
 */
const apiKey = process.env.OPENSUBTITLES_API_KEY
const missing = !apiKey
  ? 'OPENSUBTITLES_API_KEY is not set, so the real OpenSubtitles test is skipped'
  : false

test('downloads a real subtitle for a well-known film', { skip: missing, timeout: 180_000 }, async () => {
  const client = new OpenSubtitlesClient({
    apiKey,
    username: process.env.OPENSUBTITLES_USERNAME,
    password: process.env.OPENSUBTITLES_PASSWORD
  })

  const query = process.env.OPENSUBTITLES_TEST_QUERY ?? 'The Matrix'
  const year = Number(process.env.OPENSUBTITLES_TEST_YEAR ?? 1999)

  const results = await client.search({ query, year, language: 'en' })
  assert.ok(Array.isArray(results), 'search must return an array')
  assert.ok(results.length > 0, `OpenSubtitles returned no results for "${query}" (${year})`)
  console.log(`search: ${results.length} results for "${query}" ${year}`)
  console.log(`best  : ${results[0].release} (${results[0].downloads} downloads, hash=${results[0].hashMatch})`)

  const media = {
    path: '',
    fileName: '',
    title: query,
    year: Number.isFinite(year) ? year : null,
    hash: '',
    hashShort: '',
    size: 0,
    duration: 0,
    width: 0,
    height: 0
  }
  const best = rankResults(results, media)[0]
  const buffer = await client.downloadBuffer(best.fileId)
  assert.ok(buffer.length > 0, 'downloaded subtitle must not be empty')

  const text = decodeSubtitle(buffer)
  const cues = parseSubtitles(text)
  console.log(`download: file_id=${best.fileId} bytes=${buffer.length} cues=${cues.length}`)
  assert.ok(cues.length >= 100, `expected at least 100 cues, got ${cues.length}`)

  // Save it like the app does and re-read it from disk.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'personaplay-os-'))
  const target = path.join(dir, 'downloaded.srt')
  fs.writeFileSync(target, text, 'utf8')
  const stat = fs.statSync(target)
  assert.ok(stat.size > 1000, 'saved .srt must not be empty')
  const fromDisk = parseSubtitles(decodeSubtitle(fs.readFileSync(target)))
  assert.equal(fromDisk.length, cues.length)
  fs.rmSync(dir, { recursive: true, force: true })
})
