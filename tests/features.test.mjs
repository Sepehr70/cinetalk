import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFS,
  normalizeShortcutKey,
  normalizeShortcuts,
  shortcutKeyLabel
} from '../src/shared/shortcuts.ts'
import { cleanTitle, parseFileName } from '../electron/main/subtitles/title.ts'
import { UsageTracker, estimateTokens } from '../electron/main/usage.ts'
import { ErrorLog } from '../electron/main/log.ts'
import { MPV_MISSING_MESSAGE, MPV_INSTALL_STEPS } from '../src/shared/mpv.ts'
import { SCENE_QUESTION } from '../src/shared/chat.ts'
import { buildSystemPrompt, emptyProfile } from '../electron/main/chat/prompt.ts'

test('shortcut defaults cover every action and user keys are normalized', () => {
  assert.equal(SHORTCUT_DEFS.length, Object.keys(DEFAULT_SHORTCUTS).length)
  assert.equal(DEFAULT_SHORTCUTS.playPause, ' ')
  assert.equal(DEFAULT_SHORTCUTS.subEarlier, '[')
  assert.equal(DEFAULT_SHORTCUTS.subLater, ']')
  assert.equal(normalizeShortcutKey('F'), 'f')
  assert.equal(normalizeShortcutKey('Spacebar'), ' ')
  assert.equal(normalizeShortcutKey('ArrowLeft'), 'arrowleft')
  assert.equal(shortcutKeyLabel(' '), 'Space')
  assert.equal(shortcutKeyLabel('['), '[')

  const merged = normalizeShortcuts({ mute: 'n', help: '', seekBack: 42 })
  assert.equal(merged.mute, 'n')
  assert.equal(merged.help, '?')
  assert.equal(merged.seekBack, 'arrowleft')
  assert.equal(merged.toggleSubtitles, 'h')
  assert.deepEqual(normalizeShortcuts(undefined), DEFAULT_SHORTCUTS)
})

test('clean title guesses a usable OpenSubtitles query', () => {
  assert.equal(cleanTitle('  The.Wonderful.Story.of.Henry.Sugar  '), 'The Wonderful Story of Henry Sugar')
  assert.equal(cleanTitle('www.example.com - Amelie 2001', 2001), 'Amelie')
  assert.equal(cleanTitle('Blade Runner 2049', 2017), 'Blade Runner 2049')
  assert.equal(cleanTitle(': Heat (1995)', 1995), 'Heat')
  assert.equal(parseFileName('www.yts.mx_TheWonderfulStoryofHenrySugar_1080p.mp4').title, 'The Wonderful Story of Henry Sugar')
})

test('usage tracker counts requests and tokens and persists them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetalk-usage-'))
  try {
    assert.equal(estimateTokens(''), 0)
    assert.equal(estimateTokens('abcdefgh'), 2)
    const tracker = new UsageTracker(dir)
    assert.equal(tracker.get().requests, 0)
    tracker.record('chat', 'hello there', 'hi')
    tracker.record('scene', 'what happens', 'a fight')
    const stats = tracker.get()
    assert.equal(stats.requests, 2)
    assert.equal(stats.byKind.chat, 1)
    assert.equal(stats.byKind.scene, 1)
    assert.ok(stats.promptTokens > 0)
    assert.ok(stats.lastAt > 0)
    assert.equal(stats.tokensByKind.chat.prompt, estimateTokens('hello there'))
    assert.equal(stats.tokensByKind.chat.completion, estimateTokens('hi'))
    assert.equal(stats.tokensByKind.scene.prompt, estimateTokens('what happens'))
    assert.equal(stats.tokensByKind.scene.completion, estimateTokens('a fight'))

    tracker.record('movie', 'film prompt', 'film answer')
    assert.equal(tracker.get().tokensByKind.movie.prompt, estimateTokens('film prompt'))
    assert.equal(tracker.get().tokensByKind.movie.completion, estimateTokens('film answer'))

    const again = new UsageTracker(dir)
    assert.equal(again.get().requests, 3)
    assert.equal(again.get().tokensByKind.movie.completion, estimateTokens('film answer'))
    const reset = again.reset()
    assert.equal(reset.requests, 0)
    assert.deepEqual(reset.tokensByKind, {})
    assert.equal(new UsageTracker(dir).get().requests, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('error log keeps the newest entries and clears', () => {
  const log = new ErrorLog(3)
  for (let i = 1; i <= 5; i++) log.add(`error ${i}`, i)
  const entries = log.list()
  assert.equal(entries.length, 3)
  assert.equal(entries[0].message, 'error 3')
  assert.equal(entries[2].message, 'error 5')
  log.add('   ')
  assert.equal(log.list().length, 3)
  log.clear()
  assert.equal(log.list().length, 0)

  assert.match(MPV_MISSING_MESSAGE, /mpv/)
  assert.ok(MPV_INSTALL_STEPS.length >= 2)
})

test('scene question widens the recent-scene window in the prompt', () => {
  const script = {
    movieKey: 'k',
    path: 'film.mp4',
    title: 'Test Film',
    year: 2020,
    language: 'en',
    subtitlePath: 'film.srt',
    subtitleHash: 'h',
    cues: [
      { index: 1, start: 300, end: 302, text: 'A quiet old line from earlier.', speaker: 'Bob' },
      { index: 2, start: 495, end: 498, text: 'The door opens slowly.', speaker: 'Alice' }
    ],
    characters: [],
    createdAt: 0,
    attribution: 'heuristic'
  }
  const character = emptyProfile('Alice')
  const normal = buildSystemPrompt({ character, script, currentTime: 500, history: [], userMessage: 'Hello' })
  assert.ok(!normal.includes('A quiet old line from earlier.'))
  assert.ok(normal.includes('The door opens slowly.'))

  const scene = buildSystemPrompt({
    character,
    script,
    currentTime: 500,
    history: [],
    userMessage: SCENE_QUESTION,
    sceneQuestion: true
  })
  assert.ok(scene.includes('A quiet old line from earlier.'))
  assert.match(scene, /asking about the scene playing right now/)
})
