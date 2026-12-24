import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { suggestionsFor, CHAT_SUGGESTIONS_EN, CHAT_SUGGESTIONS_FA, SCENE_QUESTION } from '../src/shared/chat.ts'
import { DEFAULT_SHORTCUTS, SHORTCUT_DEFS, normalizeShortcuts, shortcutKeyLabel } from '../src/shared/shortcuts.ts'
import { Store } from '../electron/main/store.ts'

test('Persian subtitles get Persian opening suggestions', () => {
  assert.deepEqual(suggestionsFor('fa', 'سلام دنیا'), CHAT_SUGGESTIONS_FA)
  assert.deepEqual(suggestionsFor('fa-IR', ''), CHAT_SUGGESTIONS_FA)
})

test('Persian cue text switches suggestions even with an English language tag', () => {
  assert.deepEqual(suggestionsFor('en', '1\n00:00:01,000 --> 00:00:02,000\nسلام'), CHAT_SUGGESTIONS_FA)
})

test('English subtitles keep the English suggestions', () => {
  assert.deepEqual(suggestionsFor('en', 'Hello there'), CHAT_SUGGESTIONS_EN)
  assert.equal(SCENE_QUESTION, 'What is happening in this scene right now?')
})

test('shortcut map has speed keys and keeps old saved maps working', () => {
  assert.equal(SHORTCUT_DEFS.length, 13)
  assert.equal(DEFAULT_SHORTCUTS.movieChat, 'v')
  assert.equal(DEFAULT_SHORTCUTS.speedUp, '+')
  assert.equal(DEFAULT_SHORTCUTS.speedDown, '-')
  assert.equal(shortcutKeyLabel('+'), '+')
  assert.equal(shortcutKeyLabel('-'), '-')
  const old = { ...DEFAULT_SHORTCUTS }
  delete old.speedUp
  delete old.speedDown
  const normalized = normalizeShortcuts(old)
  assert.equal(normalized.speedUp, '+')
  assert.equal(normalized.speedDown, '-')
})

test('store clears all chats and restores a backup database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinetalk-store-test-'))
  const backup = path.join(dir, 'backup.db')
  try {
    const store = new Store(dir)
    store.saveChat('film', 'Alice', [{ role: 'user', content: 'hi', at: 1 }])
    store.saveChat('film', 'Bob', [{ role: 'user', content: 'hello', at: 2 }])
    assert.equal(store.backend, 'sqlite')
    fs.copyFileSync(path.join(dir, 'db', 'cinetalk.db'), backup)

    store.clearAllChats()
    assert.equal(store.getChat('film', 'Alice').length, 0)
    assert.equal(store.getChat('film', 'Bob').length, 0)

    const result = store.importDatabase(backup)
    assert.equal(result.ok, true, result.message)
    assert.equal(store.getChat('film', 'Alice')[0]?.content, 'hi')
    assert.equal(store.getChat('film', 'Bob')[0]?.content, 'hello')

    // A broken file is refused and the current data stays usable.
    const broken = path.join(dir, 'broken.db')
    fs.writeFileSync(broken, 'this is not a database')
    const refused = store.importDatabase(broken)
    assert.equal(refused.ok, false)
    assert.equal(store.getChat('film', 'Alice')[0]?.content, 'hi')

    // Importing the live database file itself is refused.
    const self = store.importDatabase(path.join(dir, 'db', 'cinetalk.db'))
    assert.equal(self.ok, false)
    store.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
