import test from 'node:test'
import assert from 'node:assert/strict'

import { parseSubtitles, cleanCueText, toSrt } from '../electron/main/subtitles/srt.ts'
import { hashBuffer } from '../electron/main/subtitles/hash.ts'
import { parseFileName, cacheFileName } from '../electron/main/subtitles/title.ts'
import { rankResults } from '../electron/main/subtitles/service.ts'
import { decodeSubtitle } from '../electron/main/subtitles/decode.ts'

test('parses SRT with BOM, CRLF and inline tags', () => {
  const raw =
    '\uFEFF1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>Hello</i> there,\r\nworld.\r\n\r\n' +
    '2\r\n00:00:04,000 --> 00:00:06,250\r\n{\\an8}Second line\r\n'
  const cues = parseSubtitles(raw)
  assert.equal(cues.length, 2)
  assert.equal(cues[0].start, 1)
  assert.equal(cues[0].end, 3.5)
  assert.equal(cues[0].text, 'Hello there, world.')
  assert.equal(cues[1].text, 'Second line')
})

test('parses WebVTT timecodes', () => {
  const raw = 'WEBVTT\n\n00:00:02.500 --> 00:00:04.000\nA dragon comes.\n'
  const cues = parseSubtitles(raw)
  assert.equal(cues.length, 1)
  assert.equal(cues[0].start, 2.5)
  assert.equal(cues[0].text, 'A dragon comes.')
})

test('ignores malformed blocks and keeps order', () => {
  const raw = 'not a cue\n\n1\n00:00:01,000 --> 00:00:02,000\nOne\n\n2\nbad time\nTwo\n'
  const cues = parseSubtitles(raw)
  assert.equal(cues.length, 1)
  assert.equal(cues[0].text, 'One')
  assert.equal(cues[0].index, 1)
})

test('round trips through toSrt', () => {
  const srt = toSrt([{ index: 1, start: 1.5, end: 2, text: 'Hi', speaker: 'Bob' }])
  assert.match(srt, /00:00:01,500 --> 00:00:02,000/)
  assert.match(srt, /Bob: Hi/)
  const again = parseSubtitles(srt)
  assert.equal(again[0].text, 'Bob: Hi')
})

test('cleans cue text', () => {
  assert.equal(cleanCueText('<i>Hey</i>  ♪\n <font color="red">you</font> '), 'Hey you')
})

test('decodes UTF-16 subtitles instead of mangling them', () => {
  const text = '1\n00:00:01,000 --> 00:00:02,000\nسلام کیتی\n'
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
  assert.equal(decodeSubtitle(le).trim(), text.trim())

  const beBody = Buffer.from(text, 'utf16le')
  beBody.swap16()
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), beBody])
  assert.equal(decodeSubtitle(be).trim(), text.trim())

  const utf8 = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')])
  assert.equal(decodeSubtitle(utf8).trim(), text.trim())
  assert.equal(decodeSubtitle(Buffer.from(text, 'utf8')).trim(), text.trim())
})

test('decodes headerless UTF-16 by looking at zero bytes', () => {
  const text = '1\n00:00:01,000 --> 00:00:02,000\nHello there friend\n'
  const buffer = Buffer.from(text, 'utf16le')
  assert.equal(decodeSubtitle(buffer).trim(), text.trim())
})

test('movie hash sums 64-bit words plus file size', () => {
  const data = Buffer.alloc(64, 0)
  assert.equal(hashBuffer(data, 8192), '0000000000002000')
  const ones = Buffer.alloc(8, 0)
  ones.writeBigUInt64LE(1n, 0)
  assert.equal(hashBuffer(ones, 0), '0000000000000001')
  assert.equal(hashBuffer(Buffer.alloc(0), 0), '0000000000000000')
  assert.equal(hashBuffer(data, 8192).length, 16)
})

test('derives title and year from release names', () => {
  assert.equal(parseFileName('The.Lord.of.the.Rings.2001.1080p.BluRay.x264-GROUP.mkv').title, 'The Lord of the Rings')
  assert.equal(parseFileName('The.Lord.of.the.Rings.2001.1080p.BluRay.x264-GROUP.mkv').year, 2001)
  assert.equal(parseFileName('/media/Blade Runner 2049 (2017).mkv').title, 'Blade Runner 2049')
  assert.equal(parseFileName('/media/Blade Runner 2049 (2017).mkv').year, 2017)
  assert.deepEqual(parseFileName('Amelie 2001 720p.mkv'), {
    title: 'Amelie',
    year: 2001,
    season: null,
    episode: null,
    isSeries: false
  })
  assert.equal(cacheFileName('The Lord of the Rings', 2001, 'en'), 'the-lord-of-the-rings-2001.en.srt')
})

test('ranks hash matches first', () => {
  const ranked = rankResults([
    { fileId: 1, language: 'en', title: 'A', release: 'a.srt', downloads: 90000, rating: 9, hashMatch: false, hearingImpaired: false },
    { fileId: 2, language: 'en', title: 'A', release: 'b.srt', downloads: 10, rating: 5, hashMatch: true, hearingImpaired: false }
  ])
  assert.equal(ranked[0].fileId, 2)
})

test('prefers the matching film title over unrelated popular results', () => {
  const media = {
    path: 'x/TheWonderfulStoryofHenrySugar.mp4',
    fileName: 'TheWonderfulStoryofHenrySugar.mp4',
    title: 'The Wonderful Story of Henry Sugar',
    year: null,
    hash: 'h',
    hashShort: 'h',
    size: 1,
    duration: 0,
    width: 0,
    height: 0
  }
  const ranked = rankResults(
    [
      { fileId: 10, language: 'en', title: 'Some Other Popular Film', release: 'Some.Other.Film.2019.1080p.WEB-DL', downloads: 120000, rating: 10, hashMatch: false, hearingImpaired: false },
      { fileId: 20, language: 'en', title: 'The Wonderful Story of Henry Sugar and Three More', release: 'The.Wonderful.Story.Of.Henry.Sugar.And.Three.More.2024.1080p.WEBRip', downloads: 3600, rating: 0, hashMatch: false, hearingImpaired: false },
      { fileId: 30, language: 'en', title: 'The Wonderful Story of Henry Sugar', release: 'The.Wonderful.Story.of.Henry.Sugar.2023.1080p.WEB.h264-ETHEL', downloads: 27000, rating: 10, hashMatch: false, hearingImpaired: false }
    ],
    media
  )
  assert.equal(ranked[0].fileId, 30)
  assert.equal(ranked[1].fileId, 20)
})
