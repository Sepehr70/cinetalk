import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

import type { ChatMessage, MovieFacts, ScriptDoc } from '../../src/shared/types.ts'

function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const require = createRequire(import.meta.url)

interface LibraryRow {
  movie_key: string
  path: string
  title: string
  year: number | null
  last_opened: number
  position: number
}

export interface SubtitleBinding {
  movie_key: string
  subtitle_path: string
  subtitle_hash: string
  source: 'manual' | 'auto' | 'cache'
  language: string
  /** Subtitle timing offset in seconds, saved per film. */
  sub_delay: number
  updated_at: number
}

/** Chats are stored per subtitle, so a new subtitle hides the old conversation. */
export function chatKey(movieKey: string, subtitleHash: string): string {
  return `${movieKey}::${subtitleHash}`
}

/**
 * Local persistence for scripts, characters and chat sessions.
 *
 * Uses Node's built-in SQLite (node:sqlite) when the runtime exposes it.
 * Electron builds that ship Node < 22.5 fall back to a JSON store with the
 * same API, so the app never fails to start because of a missing native module.
 */
export class Store {
  private db: any = null
  private readonly dir: string
  private readonly jsonDir: string
  private readonly jsonLibrary: string
  private readonly dbFile: string

  constructor(dataDir: string) {
    this.dir = ensureDir(path.join(dataDir, 'db'))
    this.jsonDir = ensureDir(path.join(this.dir, 'json'))
    this.jsonLibrary = path.join(this.dir, 'library.json')
    this.dbFile = path.join(this.dir, 'cinetalk.db')
    this.openSqlite()
  }

  private openSqlite(): void {
    this.db = null
    try {
      const sqlite = require('node:sqlite')
      this.db = new sqlite.DatabaseSync(this.dbFile)
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS scripts (
          movie_key TEXT PRIMARY KEY,
          title TEXT,
          year INTEGER,
          language TEXT,
          doc TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chats (
          movie_key TEXT NOT NULL,
          character TEXT NOT NULL,
          messages TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (movie_key, character)
        );
        CREATE TABLE IF NOT EXISTS library (
          movie_key TEXT PRIMARY KEY,
          path TEXT NOT NULL,
          title TEXT,
          year INTEGER,
          last_opened INTEGER NOT NULL,
          position REAL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS subtitle_bindings (
          movie_key TEXT PRIMARY KEY,
          subtitle_path TEXT NOT NULL,
          subtitle_hash TEXT NOT NULL,
          source TEXT NOT NULL,
          language TEXT,
          sub_delay REAL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS movie_facts (
          movie_key TEXT PRIMARY KEY,
          facts TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS movie_links (
          movie_key TEXT PRIMARY KEY,
          imdb_id TEXT NOT NULL,
          title TEXT NOT NULL,
          year INTEGER,
          updated_at INTEGER NOT NULL
        );
      `)
      // Older databases have no sub_delay column yet.
      try {
        this.db.exec('ALTER TABLE subtitle_bindings ADD COLUMN sub_delay REAL DEFAULT 0')
      } catch {
        /* column already exists */
      }
    } catch {
      this.db = null
    }
  }

  get backend(): 'sqlite' | 'json' {
    return this.db ? 'sqlite' : 'json'
  }

  /** Releases the SQLite file. Needed on Windows before a folder can be removed. */
  close(): void {
    try {
      this.db?.close()
    } catch {
      /* already closed */
    }
    this.db = null
  }

  saveScript(doc: ScriptDoc, key: string = doc.movieKey): void {
    if (this.db) {
      this.db
        .prepare(
          `INSERT INTO scripts (movie_key, title, year, language, doc, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(movie_key) DO UPDATE SET doc=excluded.doc, language=excluded.language, created_at=excluded.created_at`
        )
        .run(key, doc.title, doc.year, doc.language, JSON.stringify(doc), doc.createdAt)
      return
    }
    this.writeJson(`script-${hashKey(key)}`, doc)
  }

  getScript(movieKey: string): ScriptDoc | null {
    if (this.db) {
      const row = this.db.prepare('SELECT doc FROM scripts WHERE movie_key = ?').get(movieKey) as
        | { doc: string }
        | undefined
      return row ? (JSON.parse(row.doc) as ScriptDoc) : null
    }
    return this.readJson<ScriptDoc>(`script-${hashKey(movieKey)}`)
  }

  saveChat(movieKey: string, character: string, messages: ChatMessage[]): void {
    const now = Date.now()
    if (this.db) {
      this.db
        .prepare(
          `INSERT INTO chats (movie_key, character, messages, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(movie_key, character) DO UPDATE SET messages=excluded.messages, updated_at=excluded.updated_at`
        )
        .run(movieKey, character, JSON.stringify(messages), now)
      return
    }
    this.writeJson(`chat-${hashKey(`${movieKey}::${character}`)}`, messages)
  }

  getChat(movieKey: string, character: string): ChatMessage[] {
    if (this.db) {
      const row = this.db
        .prepare('SELECT messages FROM chats WHERE movie_key = ? AND character = ?')
        .get(movieKey, character) as { messages: string } | undefined
      return row ? (JSON.parse(row.messages) as ChatMessage[]) : []
    }
    return this.readJson<ChatMessage[]>(`chat-${hashKey(`${movieKey}::${character}`)}`) ?? []
  }

  deleteChat(movieKey: string, character: string): void {
    if (this.db) {
      this.db.prepare('DELETE FROM chats WHERE movie_key = ? AND character = ?').run(movieKey, character)
      return
    }
    this.removeJson(`chat-${hashKey(`${movieKey}::${character}`)}`)
  }

  /** Removes every saved conversation for every film and character. */
  clearAllChats(): void {
    if (this.db) {
      this.db.prepare('DELETE FROM chats').run()
      return
    }
    try {
      for (const name of fs.readdirSync(this.jsonDir)) {
        if (name.startsWith('chat-') && name.endsWith('.json')) {
          fs.rmSync(path.join(this.jsonDir, name), { force: true })
        }
      }
    } catch {
      /* nothing to clear */
    }
  }

  /**
   * Replaces the library, scripts and chats with a backup file made by export.
   * SQLite data folders take a .db file; JSON data folders take a .json bundle.
   */
  importDatabase(sourceFile: string): { ok: boolean; message: string } {
    if (!sourceFile || !fs.existsSync(sourceFile)) return { ok: false, message: 'Backup file not found' }
    let raw: Buffer
    try {
      raw = fs.readFileSync(sourceFile)
    } catch (error) {
      return { ok: false, message: `Cannot read backup: ${(error as Error).message}` }
    }
    const isSqlite = raw.length >= 16 && raw.subarray(0, 16).toString('latin1') === 'SQLite format 3\u0000'
    if (this.db) {
      if (!isSqlite) return { ok: false, message: 'Choose a .db backup file for this data folder' }
      if (path.resolve(sourceFile) === path.resolve(this.dbFile)) {
        return { ok: false, message: 'This is the current database file; choose a backup copy' }
      }
      const before = `${this.dbFile}.before-import`
      try {
        fs.copyFileSync(this.dbFile, before)
        this.close()
        for (const suffix of ['-wal', '-shm']) {
          try {
            fs.rmSync(`${this.dbFile}${suffix}`)
          } catch {
            /* file does not exist */
          }
        }
        fs.copyFileSync(sourceFile, this.dbFile)
        this.openSqlite()
        if (!this.db) throw new Error('The file is not a CineTalk database')
        this.db.prepare('SELECT count(*) AS n FROM scripts').get()
        this.db.prepare('SELECT count(*) AS n FROM chats').get()
        this.db.prepare('SELECT count(*) AS n FROM library').get()
        try {
          fs.rmSync(before)
        } catch {
          /* optional cleanup */
        }
        return { ok: true, message: 'Backup imported. Library, scripts and chats were replaced.' }
      } catch (error) {
        try {
          this.close()
          fs.copyFileSync(before, this.dbFile)
          this.openSqlite()
          fs.rmSync(before)
        } catch {
          /* keep the error message below */
        }
        return { ok: false, message: `Import failed: ${(error as Error).message}` }
      }
    }
    if (isSqlite) return { ok: false, message: 'This folder uses the JSON store; import a .json backup instead' }
    try {
      const bundle = JSON.parse(raw.toString('utf8')) as {
        library?: unknown
        files?: Record<string, unknown>
      }
      if (!bundle || typeof bundle !== 'object' || typeof bundle.files !== 'object' || bundle.files === null) {
        return { ok: false, message: 'Not a CineTalk backup file' }
      }
      for (const name of fs.readdirSync(this.jsonDir)) {
        if (name.endsWith('.json')) fs.rmSync(path.join(this.jsonDir, name), { force: true })
      }
      fs.writeFileSync(
        this.jsonLibrary,
        JSON.stringify(Array.isArray(bundle.library) ? bundle.library : [], null, 2),
        'utf8'
      )
      for (const [name, value] of Object.entries(bundle.files)) {
        if (!/^[\w.-]+\.json$/.test(name)) continue
        fs.writeFileSync(path.join(this.jsonDir, name), JSON.stringify(value), 'utf8')
      }
      return { ok: true, message: 'Backup imported. Library, scripts and chats were replaced.' }
    } catch (error) {
      return { ok: false, message: `Import failed: ${(error as Error).message}` }
    }
  }

  bindSubtitle(
    binding: Omit<SubtitleBinding, 'updated_at' | 'sub_delay'> & {
      updated_at?: number
      sub_delay?: number
    }
  ): void {
    const updated = binding.updated_at ?? Date.now()
    const delay = Number.isFinite(binding.sub_delay) ? Number(binding.sub_delay) : 0
    if (this.db) {
      this.db
        .prepare(
          `INSERT INTO subtitle_bindings (movie_key, subtitle_path, subtitle_hash, source, language, sub_delay, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(movie_key) DO UPDATE SET subtitle_path=excluded.subtitle_path, subtitle_hash=excluded.subtitle_hash, source=excluded.source, language=excluded.language, sub_delay=excluded.sub_delay, updated_at=excluded.updated_at`
        )
        .run(binding.movie_key, binding.subtitle_path, binding.subtitle_hash, binding.source, binding.language, delay, updated)
      return
    }
    const list = this.bindings().filter((item) => item.movie_key !== binding.movie_key)
    list.unshift({ ...binding, sub_delay: delay, updated_at: updated })
    fs.writeFileSync(
      path.join(this.jsonDir, 'subtitle-bindings.json'),
      JSON.stringify(list.slice(0, 500), null, 2),
      'utf8'
    )
  }

  getBinding(movieKey: string): SubtitleBinding | null {
    if (this.db) {
      const row = this.db
        .prepare('SELECT * FROM subtitle_bindings WHERE movie_key = ?')
        .get(movieKey) as SubtitleBinding | undefined
      if (!row) return null
      return { ...row, sub_delay: Number(row.sub_delay) || 0 }
    }
    const found = this.bindings().find((item) => item.movie_key === movieKey)
    return found ? { ...found, sub_delay: Number(found.sub_delay) || 0 } : null
  }

  /** Saves the subtitle timing offset for this film so it survives a restart. */
  setSubDelay(movieKey: string, delay: number): void {
    const value = Number.isFinite(delay) ? delay : 0
    if (this.db) {
      this.db.prepare('UPDATE subtitle_bindings SET sub_delay = ? WHERE movie_key = ?').run(value, movieKey)
      return
    }
    const list = this.bindings().map((item) =>
      item.movie_key === movieKey ? { ...item, sub_delay: value } : item
    )
    fs.writeFileSync(
      path.join(this.jsonDir, 'subtitle-bindings.json'),
      JSON.stringify(list, null, 2),
      'utf8'
    )
  }

  private bindings(): SubtitleBinding[] {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.jsonDir, 'subtitle-bindings.json'), 'utf8')) as SubtitleBinding[]
    } catch {
      return []
    }
  }

  /** Cached ratings and facts for the film chat. */
  saveMovieFacts(movieKey: string, facts: MovieFacts): void {
    const now = Date.now()
    if (this.db) {
      this.db
        .prepare(
          `INSERT INTO movie_facts (movie_key, facts, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(movie_key) DO UPDATE SET facts=excluded.facts, updated_at=excluded.updated_at`
        )
        .run(movieKey, JSON.stringify(facts), now)
      return
    }
    this.writeJson(`facts-${hashKey(movieKey)}`, facts)
  }

  getMovieFacts(movieKey: string): MovieFacts | null {
    if (this.db) {
      const row = this.db.prepare('SELECT facts FROM movie_facts WHERE movie_key = ?').get(movieKey) as
        | { facts: string }
        | undefined
      return row ? (JSON.parse(row.facts) as MovieFacts) : null
    }
    return this.readJson<MovieFacts>(`facts-${hashKey(movieKey)}`)
  }

  /** Removes the cached facts for one film so the next read fetches them again. */
  deleteMovieFacts(movieKey: string): void {
    if (this.db) {
      this.db.prepare('DELETE FROM movie_facts WHERE movie_key = ?').run(movieKey)
      return
    }
    this.removeJson(`facts-${hashKey(movieKey)}`)
  }

  /** Remembers the film the viewer picked by hand for this file. */
  setMovieLink(movieKey: string, link: { imdbId: string; title: string; year: number | null }): void {
    const now = Date.now()
    if (this.db) {
      this.db
        .prepare(
          `INSERT INTO movie_links (movie_key, imdb_id, title, year, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(movie_key) DO UPDATE SET imdb_id=excluded.imdb_id, title=excluded.title, year=excluded.year, updated_at=excluded.updated_at`
        )
        .run(movieKey, link.imdbId, link.title, link.year, now)
      return
    }
    this.writeJson(`link-${hashKey(movieKey)}`, link)
  }

  getMovieLink(movieKey: string): { imdbId: string; title: string; year: number | null } | null {
    if (this.db) {
      const row = this.db
        .prepare('SELECT imdb_id, title, year FROM movie_links WHERE movie_key = ?')
        .get(movieKey) as { imdb_id: string; title: string; year: number | null } | undefined
      return row ? { imdbId: row.imdb_id, title: row.title, year: row.year ?? null } : null
    }
    return this.readJson<{ imdbId: string; title: string; year: number | null }>(`link-${hashKey(movieKey)}`)
  }

  clearMovieLink(movieKey: string): void {
    if (this.db) {
      this.db.prepare('DELETE FROM movie_links WHERE movie_key = ?').run(movieKey)
      return
    }
    this.removeJson(`link-${hashKey(movieKey)}`)
  }

  touchLibrary(row: Omit<LibraryRow, 'last_opened'> & { last_opened?: number }): void {
    const lastOpened = row.last_opened ?? Date.now()
    if (this.db) {
      this.db
        .prepare(
          `INSERT INTO library (movie_key, path, title, year, last_opened, position) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(movie_key) DO UPDATE SET last_opened=excluded.last_opened, path=excluded.path, title=excluded.title, year=excluded.year`
        )
        .run(row.movie_key, row.path, row.title, row.year, lastOpened, row.position)
      return
    }
    const all = this.library()
    const existing = all.find((item) => item.movie_key === row.movie_key)
    const list = all.filter((item) => item.movie_key !== row.movie_key)
    list.unshift({ ...row, position: existing?.position ?? row.position, last_opened: lastOpened })
    fs.writeFileSync(this.jsonLibrary, JSON.stringify(list.slice(0, 200), null, 2), 'utf8')
  }

  /** Remembers where the viewer stopped, for resume on the next open. */
  savePosition(movieKey: string, position: number): void {
    const value = Number.isFinite(position) && position > 0 ? position : 0
    if (this.db) {
      this.db.prepare('UPDATE library SET position = ? WHERE movie_key = ?').run(value, movieKey)
      return
    }
    const list = this.library().map((item) =>
      item.movie_key === movieKey ? { ...item, position: value } : item
    )
    fs.writeFileSync(this.jsonLibrary, JSON.stringify(list, null, 2), 'utf8')
  }

  library(): LibraryRow[] {
    if (this.db) {
      return this.db
        .prepare('SELECT * FROM library ORDER BY last_opened DESC LIMIT 200')
        .all() as LibraryRow[]
    }
    try {
      return JSON.parse(fs.readFileSync(this.jsonLibrary, 'utf8')) as LibraryRow[]
    } catch {
      return []
    }
  }

  private writeJson(name: string, value: unknown): void {
    fs.writeFileSync(path.join(this.jsonDir, `${name}.json`), JSON.stringify(value), 'utf8')
  }

  private readJson<T>(name: string): T | null {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.jsonDir, `${name}.json`), 'utf8')) as T
    } catch {
      return null
    }
  }

  private removeJson(name: string): void {
    try {
      fs.rmSync(path.join(this.jsonDir, `${name}.json`))
    } catch {
      /* ignore */
    }
  }
}

function hashKey(value: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}
