import type { ShortcutAction, ShortcutMap } from './types.ts'

export interface ShortcutDef {
  action: ShortcutAction
  label: string
  /** Default key value, in the form of KeyboardEvent.key (lowercase for letters). */
  key: string
}

export const SHORTCUT_DEFS: ShortcutDef[] = [
  { action: 'playPause', label: 'Play or pause', key: ' ' },
  { action: 'seekBack', label: 'Seek back 10 seconds', key: 'arrowleft' },
  { action: 'seekForward', label: 'Seek forward 10 seconds', key: 'arrowright' },
  { action: 'subEarlier', label: 'Show subtitles 0.5 s earlier', key: '[' },
  { action: 'subLater', label: 'Show subtitles 0.5 s later', key: ']' },
  { action: 'fullscreen', label: 'Fullscreen on or off', key: 'f' },
  { action: 'toggleSubtitles', label: 'Show or hide subtitles on the video (the AI keeps using them)', key: 'h' },
  { action: 'mute', label: 'Mute or unmute', key: 'm' },
  { action: 'toggleChat', label: 'Show or hide the chat panel', key: 'c' },
  { action: 'help', label: 'Open this help', key: '?' },
  { action: 'speedUp', label: 'Play faster', key: '+' },
  { action: 'speedDown', label: 'Play slower', key: '-' },
  { action: 'movieChat', label: 'Open the film chat and type a question', key: 'v' }
]

export const DEFAULT_SHORTCUTS: ShortcutMap = Object.fromEntries(
  SHORTCUT_DEFS.map((def) => [def.action, def.key])
) as ShortcutMap

/** Turns a keyboard event key into the value we store. */
export function normalizeShortcutKey(key: string): string {
  if (key === ' ') return ' '
  const lower = key.toLowerCase()
  if (lower === 'spacebar') return ' '
  if (lower === 'esc') return 'escape'
  return lower
}

/** Human readable label for a stored key. */
export function shortcutKeyLabel(key: string): string {
  if (key === ' ') return 'Space'
  if (key === 'arrowleft') return '←'
  if (key === 'arrowright') return '→'
  if (key === 'arrowup') return '↑'
  if (key === 'arrowdown') return '↓'
  if (key === 'escape') return 'Esc'
  if (key.length === 1) return key.toUpperCase()
  return key.charAt(0).toUpperCase() + key.slice(1)
}

/** Fills in defaults and drops empty or over-long values. */
export function normalizeShortcuts(value: Partial<ShortcutMap> | undefined): ShortcutMap {
  const result: ShortcutMap = { ...DEFAULT_SHORTCUTS }
  if (!value || typeof value !== 'object') return result
  for (const def of SHORTCUT_DEFS) {
    const raw = (value as Record<string, unknown>)[def.action]
    if (typeof raw === 'string' && raw.length > 0 && raw.length <= 24) {
      result[def.action] = normalizeShortcutKey(raw)
    }
  }
  return result
}
