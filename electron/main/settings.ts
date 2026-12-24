import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, safeStorage } from 'electron'

import type { ProviderConfig, ProviderKind, Settings, WindowState } from '../../src/shared/types.ts'
import { normalizeShortcuts } from '../../src/shared/shortcuts.ts'

const SECRET_PREFIX = 'enc:v1:'

export const PROVIDER_PRESETS: Record<ProviderKind, Omit<ProviderConfig, 'apiKey' | 'kind'>> = {
  'openai-compatible': {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    temperature: 0.8,
    maxTokens: 700
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    temperature: 0.8,
    maxTokens: 700
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-5',
    temperature: 0.8,
    maxTokens: 700
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-flash-lite-latest',
    temperature: 0.8,
    maxTokens: 700
  },
  ollama: {
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.1',
    temperature: 0.8,
    maxTokens: 700
  }
}

/** Config folder. Standard Windows location is %APPDATA%\PersonaPlay. */
/** Env override for tests and power users. New name first, old name still works. */
export function dataDirOverride(): string | undefined {
  const value = process.env.CINETALK_DATA_DIR ?? process.env.PERSONAPLAY_DATA_DIR
  return value && value.trim() ? path.resolve(value.trim()) : undefined
}

export function resolveDataDir(): string {
  const override = dataDirOverride()
  if (override) return override
  return app.getPath('userData')
}

/**
 * Cache folder (subtitles, screenshots). Standard Windows location is
 * %LOCALAPPDATA%\PersonaPlay\cache. PERSONAPLAY_DATA_DIR keeps everything in
 * one folder instead.
 */
export function resolveCacheDir(dataDir: string): string {
  if (dataDirOverride()) return path.join(dataDir, 'cache')
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
    return path.join(localAppData, 'CineTalk', 'cache')
  }
  const xdg = process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache')
  return path.join(xdg, 'cinetalk')
}

export function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function defaults(dataDir: string): Settings {
  return {
    provider: {
      kind: 'openai-compatible',
      apiKey: '',
      ...PROVIDER_PRESETS['openai-compatible']
    },
    opensubtitles: { apiKey: '', username: '', password: '', language: 'en' },
    subtitleMode: 'manual',
    maxReplyLines: 3,
    subtitleSize: 100,
    subtitleColor: '#FFFFFF',
    subtitleBorder: 'outline',
    subtitlePosition: 'bottom',
    welcomeSeen: false,
    shortcuts: normalizeShortcuts(undefined),
    cheapModel: '',
    chatLayout: 'side',
    windowState: { width: 1440, height: 900, maximized: false, fullscreen: false },
    dataDir
  }
}

/** Keeps a saved window size usable even on a smaller screen. */
export function normalizeWindowState(value: unknown): WindowState {
  const base: WindowState = { width: 1440, height: 900, maximized: false, fullscreen: false }
  if (!value || typeof value !== 'object') return base
  const raw = value as Partial<WindowState>
  const width = Math.round(Number(raw.width))
  const height = Math.round(Number(raw.height))
  const result: WindowState = {
    width: Number.isFinite(width) ? Math.min(8000, Math.max(1080, width)) : base.width,
    height: Number.isFinite(height) ? Math.min(8000, Math.max(660, height)) : base.height,
    maximized: Boolean(raw.maximized),
    fullscreen: Boolean(raw.fullscreen)
  }
  if (Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.y))) {
    result.x = Math.round(Number(raw.x))
    result.y = Math.round(Number(raw.y))
  }
  return result
}

function normalizeChatLayout(value: unknown): Settings['chatLayout'] {
  return value === 'overlay' ? 'overlay' : 'side'
}

function canEncrypt(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

function encryptSecret(value: string): string {
  if (!value) return ''
  if (!canEncrypt()) return value
  return SECRET_PREFIX + safeStorage.encryptString(value).toString('base64')
}

function decryptSecret(value: string): string {
  if (!value) return ''
  if (!value.startsWith(SECRET_PREFIX)) return value
  try {
    return safeStorage.decryptString(Buffer.from(value.slice(SECRET_PREFIX.length), 'base64'))
  } catch {
    return ''
  }
}

export class SettingsStore {
  readonly dataDir: string
  readonly cacheDir: string
  readonly shotsDir: string
  private file: string
  private current: Settings

  constructor() {
    this.dataDir = ensureDir(resolveDataDir())
    const cacheRoot = ensureDir(resolveCacheDir(this.dataDir))
    this.cacheDir = ensureDir(path.join(cacheRoot, 'subtitles'))
    this.shotsDir = ensureDir(path.join(cacheRoot, 'screenshots'))
    this.file = path.join(this.dataDir, 'settings.json')
    this.current = this.read()
  }

  get cacheRoot(): string {
    return path.dirname(this.cacheDir)
  }

  private read(): Settings {
    const base = defaults(this.dataDir)
    if (!fs.existsSync(this.file)) return base
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Settings> & {
        provider?: ProviderConfig
        opensubtitles?: Settings['opensubtitles']
      }
      const legacy = raw as Partial<Settings> & { autoFetchSubtitles?: boolean }
      const merged: Settings = {
        ...base,
        ...raw,
        provider: { ...base.provider, ...(raw.provider ?? {}) },
        opensubtitles: { ...base.opensubtitles, ...(raw.opensubtitles ?? {}) },
        dataDir: this.dataDir
      }
      // Old config: one boolean meant "fetch automatically".
      if (!('subtitleMode' in raw) && typeof legacy.autoFetchSubtitles === 'boolean') {
        merged.subtitleMode = legacy.autoFetchSubtitles ? 'auto' : 'manual'
      }
      merged.subtitleMode = normalizeMode(merged.subtitleMode)
      merged.maxReplyLines = Math.min(6, Math.max(1, Math.round(merged.maxReplyLines || 3)))
      merged.subtitleSize = normalizeSubtitleSize(merged.subtitleSize)
      merged.subtitleColor = normalizeSubtitleColor(merged.subtitleColor)
      merged.subtitleBorder = normalizeSubtitleBorder(merged.subtitleBorder)
      merged.subtitlePosition = normalizeSubtitlePosition(merged.subtitlePosition)
      // Existing installs already finished setup; only a brand-new settings file starts the guide.
      if (!('welcomeSeen' in raw)) merged.welcomeSeen = true
      merged.welcomeSeen = Boolean(merged.welcomeSeen)
      merged.shortcuts = normalizeShortcuts(merged.shortcuts)
      merged.cheapModel = String(merged.cheapModel ?? '').trim()
      merged.chatLayout = normalizeChatLayout(merged.chatLayout)
      merged.windowState = normalizeWindowState(merged.windowState)
      merged.provider.apiKey = decryptSecret(raw.provider?.apiKey ?? '')
      merged.opensubtitles.apiKey = decryptSecret(raw.opensubtitles?.apiKey ?? '')
      merged.opensubtitles.password = decryptSecret(raw.opensubtitles?.password ?? '')
      return merged
    } catch {
      return base
    }
  }

  get(): Settings {
    return this.current
  }

  /** Values for the UI. Secrets are masked, never sent in clear text. */
  getRedacted(): Settings {
    const copy: Settings = {
      ...this.current,
      provider: { ...this.current.provider, apiKey: mask(this.current.provider.apiKey) },
      opensubtitles: {
        ...this.current.opensubtitles,
        apiKey: mask(this.current.opensubtitles.apiKey),
        password: mask(this.current.opensubtitles.password)
      }
    }
    return copy
  }

  save(next: Partial<Settings>): Settings {
    const merged: Settings = {
      ...this.current,
      ...next,
      provider: { ...this.current.provider, ...(next.provider ?? {}) },
      opensubtitles: { ...this.current.opensubtitles, ...(next.opensubtitles ?? {}) },
      dataDir: this.dataDir
    }
    merged.subtitleMode = normalizeMode(merged.subtitleMode)
    merged.maxReplyLines = Math.min(6, Math.max(1, Math.round(merged.maxReplyLines || 3)))
    merged.subtitleSize = normalizeSubtitleSize(merged.subtitleSize)
    merged.subtitleColor = normalizeSubtitleColor(merged.subtitleColor)
    merged.subtitleBorder = normalizeSubtitleBorder(merged.subtitleBorder)
    merged.subtitlePosition = normalizeSubtitlePosition(merged.subtitlePosition)
    merged.welcomeSeen = Boolean(merged.welcomeSeen)
    merged.shortcuts = normalizeShortcuts(merged.shortcuts)
    merged.cheapModel = String(merged.cheapModel ?? '').trim()
    merged.chatLayout = normalizeChatLayout(merged.chatLayout)
    // Window size comes only from the main process; the settings IPC strips it from forms.
    merged.windowState = normalizeWindowState(next.windowState ?? this.current.windowState)
    // A masked value means "keep the existing secret".
    if (!merged.provider.apiKey || merged.provider.apiKey.includes('•')) {
      merged.provider.apiKey = this.current.provider.apiKey
    }
    if (!merged.opensubtitles.apiKey || merged.opensubtitles.apiKey.includes('•')) {
      merged.opensubtitles.apiKey = this.current.opensubtitles.apiKey
    }
    if (!merged.opensubtitles.password || merged.opensubtitles.password.includes('•')) {
      merged.opensubtitles.password = this.current.opensubtitles.password
    }

    const onDisk = {
      ...merged,
      provider: { ...merged.provider, apiKey: encryptSecret(merged.provider.apiKey) },
      opensubtitles: {
        ...merged.opensubtitles,
        apiKey: encryptSecret(merged.opensubtitles.apiKey),
        password: encryptSecret(merged.opensubtitles.password)
      }
    }
    fs.writeFileSync(this.file, JSON.stringify(onDisk, null, 2), 'utf8')
    this.current = merged
    return merged
  }

  clearSubtitleCache(): { removed: number } {
    let removed = 0
    for (const name of fs.readdirSync(this.cacheDir)) {
      const full = path.join(this.cacheDir, name)
      try {
        const stat = fs.statSync(full)
        if (stat.isFile()) {
          fs.rmSync(full)
          removed++
        }
      } catch {
        /* ignore */
      }
    }
    return { removed }
  }
}

function normalizeMode(value: string | undefined): Settings['subtitleMode'] {
  return value === 'auto' || value === 'ask' || value === 'manual' ? value : 'manual'
}

function normalizeSubtitleSize(value: unknown): number {
  const size = Number(value)
  return size === 80 || size === 100 || size === 120 || size === 140 ? size : 100
}

export const SUBTITLE_COLORS = ['#FFFFFF', '#FFD27D', '#7DE3FF', '#A8E6B0'] as const

export function normalizeSubtitleColor(value: unknown): string {
  const upper = String(value ?? '').toUpperCase()
  return (SUBTITLE_COLORS as readonly string[]).includes(upper) ? upper : '#FFFFFF'
}

export function normalizeSubtitleBorder(value: unknown): Settings['subtitleBorder'] {
  return value === 'none' || value === 'outline' || value === 'thick' ? value : 'outline'
}

export function normalizeSubtitlePosition(value: unknown): Settings['subtitlePosition'] {
  return value === 'top' || value === 'bottom' ? value : 'bottom'
}

function mask(value: string): string {
  if (!value) return ''
  if (value.length <= 8) return '••••'
  return `${value.slice(0, 4)}${'•'.repeat(Math.min(16, value.length - 8))}${value.slice(-4)}`
}


