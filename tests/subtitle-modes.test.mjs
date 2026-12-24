import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { parseFileName, cacheFileName } from '../electron/main/subtitles/title.ts'
import { buildSearchAttempts, rankResults } from '../electron/main/subtitles/service.ts'
import { fromAss, fromMicroDvd, convertToSrt } from '../electron/main/subtitles/convert.ts'
import { parseSubtitles } from '../electron/main/subtitles/srt.ts'
import { ActiveSubtitle } from '../electron/main/subtitles/active.ts'
import { buildScript } from '../electron/main/script/index.ts'
import { buildChatMessages, buildSystemPrompt, REPLY_RULE } from '../electron/main/chat/prompt.ts'
import { ChatService, truncateReply } from '../electron/main/chat/service.ts'
import { Store, chatKey } from '../electron/main/store.ts'

const MANUAL_SRT = `1
00:00:01,000 --> 00:00:04,000
Sauron, the ring cannot stay here.

2
00:00:05,000 --> 00:00:08,000
You are a fool, Gandalf. The ring is mine.

3
00:00:09,000 --> 00:00:12,000
Gandalf, listen to me. We must leave tonight.

4
00:00:13,000 --> 00:00:16,000
The mountain will burn, Sauron. I have seen the fire.

5
00:00:17,000 --> 00:00:20,000
Gandalf, you speak of fire and death again.

6
00:00:21,000 --> 00:00:24,000
Sauron, your death is closer than you think.

7
00:01:00,000 --> 00:01:04,000
The mountain will burn before the end, Gandalf.
`

function mediaFor(file) {
  return {
    path: file,
    fileName: path.basename(file),
    title: 'The Lord of the Rings',
    year: 2001,
    hash: 'abc',
    hashShort: 'abc-2048',
    size: 2048,
    duration: 0,
    width: 0,
    height: 0
  }
}

test('file names of films and series give title, year, season and episode', () => {
  assert.deepEqual(parseFileName('The.Last.of.Us.S01E03.1080p.WEB-DL.mkv'), {
    title: 'The Last of Us',
    year: null,
    season: 1,
    episode: 3,
    isSeries: true
  })
  assert.deepEqual(parseFileName('Dark.S02E07.720p.BluRay.mkv'), {
    title: 'Dark',
    year: null,
    season: 2,
    episode: 7,
    isSeries: true
  })
  assert.deepEqual(parseFileName('Show Name 1x02 HDTV.mkv'), {
    title: 'Show Name',
    year: null,
    season: 1,
    episode: 2,
    isSeries: true
  })
  assert.deepEqual(parseFileName('The.Lord.of.the.Rings.2001.1080p.BluRay.mkv'), {
    title: 'The Lord of the Rings',
    year: 2001,
    season: null,
    episode: null,
    isSeries: false
  })
  assert.equal(cacheFileName('The Last of Us', 2023, 'en', 1, 3), 'the-last-of-us-2023-s01e03.en.srt')
})

test('a file name without spaces still searches with a readable title', () => {
  const parsed = parseFileName('C:\\Users\\tak\\Downloads\\TheWonderfulStoryofHenrySugar.mp4')
  assert.deepEqual(parsed, {
    title: 'The Wonderful Story of Henry Sugar',
    year: null,
    season: null,
    episode: null,
    isSeries: false
  })
  assert.equal(parseFileName('iPhone.Movie.2020.mkv').title, 'iPhone Movie')
  const attempts = buildSearchAttempts({ ...mediaFor('TheWonderfulStoryofHenrySugar.mp4'), ...parsed }, 'en')
  assert.equal(attempts[0].type, 'movie')
  assert.equal(attempts[0].season, undefined)
  assert.ok(attempts.some((a) => a.query === 'The Wonderful Story of Henry Sugar' && a.type === 'movie'))
})

test('episode searches send type=episode with season and episode numbers', () => {
  const episode = {
    ...mediaFor('The.Last.of.Us.S01E03.1080p.WEB-DL.mkv'),
    title: 'The Last of Us',
    year: 2023,
    season: 1,
    episode: 3,
    isSeries: true
  }
  const attempts = buildSearchAttempts(episode, 'en')
  assert.equal(attempts[0].moviehash, 'abc')
  assert.equal(attempts[0].type, 'episode')
  assert.equal(attempts[0].season, 1)
  assert.equal(attempts[0].episode, 3)
  const withSeason = attempts.find((a) => a.query && a.year && a.season === 1 && a.episode === 3)
  assert.ok(withSeason, 'must try title + year + S/E')
  assert.equal(withSeason.type, 'episode')
  assert.ok(attempts.some((a) => a.query && !a.year && a.season === 1 && a.episode === 3))

  const movie = { ...mediaFor('The.Lord.of.the.Rings.2001.1080p.BluRay.mkv'), season: null, episode: null, isSeries: false }
  const movieAttempts = buildSearchAttempts(movie, 'fa')
  assert.equal(movieAttempts[0].type, 'movie')
  assert.equal(movieAttempts[0].season, undefined)
  assert.ok(movieAttempts.every((a) => a.season === undefined && a.episode === undefined))
})

test('episode ranking puts a matching S01E03 before a looser match', () => {
  const episode = {
    ...mediaFor('Show.S01E03.1080p.WEB-DL.mkv'),
    title: 'Show',
    year: null,
    season: 1,
    episode: 3,
    isSeries: true
  }
  const ranked = rankResults(
    [
      { fileId: 1, language: 'en', title: 'Show', release: 'Show.S01E04.WEB-DL', downloads: 9000, rating: 8, hashMatch: false, hearingImpaired: false, season: 1, episode: 4 },
      { fileId: 2, language: 'en', title: 'Show', release: 'Show.S01E03.WEB-DL', downloads: 100, rating: 7, hashMatch: false, hearingImpaired: false, season: 1, episode: 3 }
    ],
    episode
  )
  assert.equal(ranked[0].fileId, 2)
})

test('ASS and MicroDVD subtitles convert to cues', () => {
  const ass = `[Script Info]
Title: test

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\an8}Hello there, friend.\\NSecond line
Dialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,Bye.
`
  const cues = parseSubtitles(convertToSrt(ass, '.ass'))
  assert.equal(cues.length, 2)
  assert.equal(cues[0].start, 1)
  assert.equal(cues[0].end, 3.5)
  assert.equal(cues[0].text, 'Hello there, friend. Second line')

  const micro = '{1}{1}25\n{25}{75}Hello|world\n{100}{150}Again'
  const microCues = parseSubtitles(fromMicroDvd(micro))
  assert.equal(microCues.length, 2)
  assert.equal(microCues[0].start, 1)
  assert.equal(microCues[0].text, 'Hello world')

  assert.equal(fromAss(ass).includes('-->'), true)
})

test('a manual subtitle is the single source for parser, profiles and the prompt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetalk-manual-'))
  const subtitlePath = path.join(dir, 'film.srt')
  fs.writeFileSync(subtitlePath, MANUAL_SRT, 'utf8')

  const active = new ActiveSubtitle()
  const loaded = active.load({ movieKey: 'm1', filePath: subtitlePath, source: 'manual', language: 'en' })
  assert.equal(loaded.cues.length, 7)
  assert.equal(active.state().source, 'manual')

  const doc = await buildScript({
    media: mediaFor(path.join(dir, 'film.mkv')),
    subtitlePath,
    subtitleText: active.require().text,
    subtitleHash: active.require().subtitleHash,
    language: 'en',
    provider: null
  })
  assert.ok(doc.characters.length >= 2, 'profiles must come from the manual subtitle')

  // Temporal boundary: at 30s nothing at 00:01:00 may enter the prompt.
  for (const name of doc.characters.map((c) => c.name)) {
    const prompt = buildSystemPrompt({
      character: doc.characters.find((c) => c.name === name),
      script: doc,
      currentTime: 30,
      history: [],
      userMessage: '',
      maxLines: 3
    })
    assert.ok(!prompt.includes('The mountain will burn before the end'), `${name} saw a future line`)
    for (const line of prompt.split('\n')) {
      const m = /^\[(\d\d):(\d\d):(\d\d)\]/.exec(line.trim())
      if (!m) continue
      const at = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
      assert.ok(at <= 30, `prompt contains a line at ${line.slice(0, 9)} for currentTime 30`)
    }
  }

  // Manual mode must not touch OpenSubtitles: state has source manual.
  assert.equal(active.state().source, 'manual')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('the reply rule is in the prompt and max_tokens follows the line limit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetalk-reply-'))
  const subtitlePath = path.join(dir, 'film.srt')
  fs.writeFileSync(subtitlePath, MANUAL_SRT, 'utf8')
  const doc = await buildScript({
    media: mediaFor(path.join(dir, 'film.mkv')),
    subtitlePath,
    language: 'en',
    provider: null
  })
  const character = doc.characters[0].name

  let captured = null
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      captured = JSON.parse(body)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      // A fake 5-line answer: the service must cut it.
      res.end(JSON.stringify({ choices: [{ message: { content: 'One\nTwo\nThree\nFour\nFive' } }] }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  const service = new ChatService(new Store(path.join(dir, 'data')), () => ({
    kind: 'openai-compatible',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: 'k',
    model: 'test',
    temperature: 0.5,
    maxTokens: 700
  }))

  const { reply } = await service.send({
    script: doc,
    characterName: character,
    message: 'What happens later?',
    currentTime: 20,
    maxLines: 3
  })
  assert.equal(reply.content.split('\n').length, 3)
  assert.ok(reply.content.endsWith('…'), 'cut must be visible')
  assert.equal(captured.max_tokens, 120)
  const system = captured.messages[0].content
  assert.ok(system.includes(REPLY_RULE(3)))
  assert.ok(system.includes('Respond in at most 3 short lines. Never exceed 3 lines. No paragraphs, no lists, no markdown. Speak like a character in a film, not like an assistant.'))
  assert.ok(!system.includes('The mountain will burn before the end'))

  server.close()
  service.store.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('truncateReply keeps short replies and cuts long ones at the limit', () => {
  assert.equal(truncateReply('One\nTwo', 3), 'One\nTwo')
  const cut = truncateReply('One\nTwo\nThree\nFour\nFive', 3)
  assert.equal(cut.split('\n').length, 3)
  assert.equal(cut, 'One\nTwo\nThree …')
  assert.equal(truncateReply('A\nB\nC\nD', 1), 'A …')
  assert.equal(truncateReply('A\nB\nC\nD\nE\nF\nG', 6).split('\n').length, 6)
})

test('switching subtitles keeps the old chat row and starts a new one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetalk-switch-'))
  const store = new Store(path.join(dir, 'data'))
  assert.equal(store.backend, 'sqlite')

  const keyA = chatKey('movie-1', 'hashAAAA')
  const keyB = chatKey('movie-1', 'hashBBBB')
  store.saveChat(keyA, 'Sauron', [{ role: 'user', content: 'hello', at: 1 }])
  store.saveChat(keyB, 'Gandalf', [{ role: 'user', content: 'new subtitle', at: 2 }])

  assert.equal(store.getChat(keyA, 'Sauron').length, 1, 'old chat must stay in its own row')
  assert.equal(store.getChat(keyB, 'Gandalf').length, 1)
  assert.equal(store.getChat(keyB, 'Sauron').length, 0)

  store.bindSubtitle({ movie_key: 'movie-1', subtitle_path: 'C:/subs/a.srt', subtitle_hash: 'hashAAAA', source: 'manual', language: 'en' })
  const bound = store.getBinding('movie-1')
  assert.equal(bound.subtitle_hash, 'hashAAAA')
  store.bindSubtitle({ movie_key: 'movie-1', subtitle_path: 'C:/subs/b.srt', subtitle_hash: 'hashBBBB', source: 'auto', language: 'fa' })
  assert.equal(store.getBinding('movie-1').subtitle_hash, 'hashBBBB')

  // Scripts are cached per subtitle, so a new subtitle reparses.
  const baseDoc = { movieKey: 'movie-1', title: 'Film', year: 2018, language: 'en', path: 'x', subtitlePath: 'x', cues: [], characters: [], createdAt: 1, attribution: 'heuristic' }
  store.saveScript({ ...baseDoc, subtitleHash: 'hashAAAA' }, 'movie-1::hashAAAA')
  store.saveScript({ ...baseDoc, subtitleHash: 'hashBBBB' }, 'movie-1::hashBBBB')
  assert.equal(store.getScript('movie-1::hashAAAA').subtitleHash, 'hashAAAA')
  assert.equal(store.getScript('movie-1::hashBBBB').subtitleHash, 'hashBBBB')
  store.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('chat messages do not include a subtitle line after the current time', () => {
  const cues = parseSubtitles(MANUAL_SRT).map((cue) => ({ ...cue, speaker: 'Gandalf' }))
  const doc = {
    movieKey: 'k',
    path: 'x',
    title: 'Film',
    year: null,
    language: 'en',
    subtitlePath: 'x',
    subtitleHash: 'h',
    cues,
    characters: [],
    createdAt: 0,
    attribution: 'heuristic'
  }
  const messages = buildChatMessages({
    character: { name: 'Gandalf', aliases: [], lineCount: 3, firstLine: 0, lastLine: 60, vocabulary: [], tone: 'neutral', toneScores: {}, relationships: [], sampleLines: [] },
    script: doc,
    currentTime: 30,
    history: [],
    userMessage: 'What happens next?',
    maxLines: 3
  })
  const all = messages.map((m) => m.content).join('\n')
  assert.ok(!all.includes('The mountain will burn before the end'))
  assert.ok(all.includes('The ring is mine'))
})
