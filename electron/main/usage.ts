import fs from 'node:fs'
import path from 'node:path'

import type { UsageStats } from '../../src/shared/types.ts'

/** Rough token estimate: about four characters per token. */
export function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.ceil(text.length / 4)
}

const EMPTY: UsageStats = {
  requests: 0,
  promptTokens: 0,
  completionTokens: 0,
  lastAt: null,
  byKind: {},
  tokensByKind: {}
}

/** Small local counter of model requests the app has sent. No network, no telemetry. */
export class UsageTracker {
  private file: string
  private current: UsageStats

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'usage.json')
    this.current = this.read()
  }

  private read(): UsageStats {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<UsageStats>
      const tokensByKind: UsageStats['tokensByKind'] = {}
      if (raw.tokensByKind && typeof raw.tokensByKind === 'object') {
        for (const [kind, value] of Object.entries(raw.tokensByKind)) {
          tokensByKind[kind] = {
            prompt: Number(value?.prompt) || 0,
            completion: Number(value?.completion) || 0
          }
        }
      }
      return {
        requests: Number(raw.requests) || 0,
        promptTokens: Number(raw.promptTokens) || 0,
        completionTokens: Number(raw.completionTokens) || 0,
        lastAt: typeof raw.lastAt === 'number' ? raw.lastAt : null,
        byKind: raw.byKind && typeof raw.byKind === 'object' ? { ...raw.byKind } : {},
        tokensByKind
      }
    } catch {
      return { ...EMPTY, byKind: {}, tokensByKind: {} }
    }
  }

  private write(): void {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.current, null, 2), 'utf8')
    } catch {
      /* usage statistics must never break playback or chat */
    }
  }

  record(kind: string, promptText: string, completionText: string): UsageStats {
    const prompt = estimateTokens(promptText)
    const completion = estimateTokens(completionText)
    this.current.requests += 1
    this.current.promptTokens += prompt
    this.current.completionTokens += completion
    this.current.lastAt = Date.now()
    this.current.byKind[kind] = (this.current.byKind[kind] ?? 0) + 1
    const totals = this.current.tokensByKind[kind] ?? { prompt: 0, completion: 0 }
    this.current.tokensByKind[kind] = {
      prompt: totals.prompt + prompt,
      completion: totals.completion + completion
    }
    this.write()
    return this.get()
  }

  get(): UsageStats {
    const tokensByKind: UsageStats['tokensByKind'] = {}
    for (const [kind, value] of Object.entries(this.current.tokensByKind)) {
      tokensByKind[kind] = { prompt: value.prompt, completion: value.completion }
    }
    return { ...this.current, byKind: { ...this.current.byKind }, tokensByKind }
  }

  reset(): UsageStats {
    this.current = { ...EMPTY, byKind: {}, tokensByKind: {} }
    this.write()
    return this.get()
  }
}
