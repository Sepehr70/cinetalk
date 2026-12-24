import type { LogEntry } from '../../src/shared/types.ts'

/** Keeps the latest app errors in memory so the Settings window can show them. */
export class ErrorLog {
  private entries: LogEntry[] = []

  constructor(private readonly limit = 100) {}

  add(message: string, at: number = Date.now()): void {
    const text = String(message ?? '').trim()
    if (!text) return
    this.entries.push({ at, message: text })
    if (this.entries.length > this.limit) this.entries = this.entries.slice(-this.limit)
  }

  list(): LogEntry[] {
    return this.entries.map((entry) => ({ ...entry }))
  }

  clear(): void {
    this.entries = []
  }
}
