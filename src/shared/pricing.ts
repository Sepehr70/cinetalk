import type { UsageStats } from './types.ts'

/**
 * Approximate API list prices, in US dollars per 1 million tokens.
 * Checked in December 2026 from the public provider price pages.
 * Estimates only: free tiers, caching, batch rates and discounts are not included.
 */
export const PRICING_CHECKED = 'December 2026'

export interface ModelPrice {
  /** Model id or family prefix, lowercase. */
  id: string
  label: string
  /** USD per 1 million input (prompt) tokens. */
  inputPerMillion: number
  /** USD per 1 million output (reply) tokens. */
  outputPerMillion: number
}

export const MODEL_PRICES: ModelPrice[] = [
  // Google Gemini
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', inputPerMillion: 0.1, outputPerMillion: 0.4 },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', inputPerMillion: 0.25, outputPerMillion: 1.5 },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', inputPerMillion: 0.3, outputPerMillion: 2.5 },
  {
    id: 'gemini-flash-lite-latest',
    label: 'Gemini Flash-Lite (latest alias, 2.5 Flash-Lite rates)',
    inputPerMillion: 0.1,
    outputPerMillion: 0.4
  },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', inputPerMillion: 0.3, outputPerMillion: 2.5 },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', inputPerMillion: 0.75, outputPerMillion: 3.75 },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', inputPerMillion: 0.75, outputPerMillion: 3.75 },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', inputPerMillion: 1.25, outputPerMillion: 10 },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro', inputPerMillion: 2, outputPerMillion: 12 },
  // OpenAI
  { id: 'gpt-4o-mini', label: 'GPT-4o mini', inputPerMillion: 0.15, outputPerMillion: 0.6 },
  { id: 'gpt-4o', label: 'GPT-4o', inputPerMillion: 2.5, outputPerMillion: 10 },
  { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', inputPerMillion: 0.4, outputPerMillion: 1.6 },
  { id: 'gpt-4.1', label: 'GPT-4.1', inputPerMillion: 2, outputPerMillion: 8 },
  { id: 'gpt-5-mini', label: 'GPT-5 mini', inputPerMillion: 0.25, outputPerMillion: 2 },
  { id: 'gpt-5-nano', label: 'GPT-5 nano', inputPerMillion: 0.05, outputPerMillion: 0.4 },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', inputPerMillion: 0.75, outputPerMillion: 4.5 },
  { id: 'gpt-5.2', label: 'GPT-5.2', inputPerMillion: 1.75, outputPerMillion: 14 },
  { id: 'gpt-5.4', label: 'GPT-5.4', inputPerMillion: 2.5, outputPerMillion: 15 },
  // Anthropic Claude
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', inputPerMillion: 1, outputPerMillion: 5 },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', inputPerMillion: 0.1, outputPerMillion: 0.5 },
  { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', inputPerMillion: 3, outputPerMillion: 15 },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', inputPerMillion: 3, outputPerMillion: 15 },
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5', inputPerMillion: 2, outputPerMillion: 10 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', inputPerMillion: 2, outputPerMillion: 10 },
  { id: 'claude-opus-4-5', label: 'Claude Opus 4.5', inputPerMillion: 5, outputPerMillion: 25 },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', inputPerMillion: 4, outputPerMillion: 20 }
]

/** Names for the request kinds used by the usage counter. */
export const USAGE_KIND_LABELS: Record<string, string> = {
  movie: 'Film chat',
  chat: 'Character chat',
  scene: 'Scene question',
  script: 'Script build'
}

/** Lowercase model name without provider, "models/" or router suffixes. */
export function normalizeModelName(model: string): string {
  let name = String(model ?? '').trim().toLowerCase()
  if (!name) return ''
  name = name.replace(/^models\//, '')
  const slash = name.lastIndexOf('/')
  if (slash >= 0) name = name.slice(slash + 1)
  name = name.replace(/[:@].*$/, '')
  return name
}

/**
 * Finds the public price for a model name. Accepts exact ids, dated snapshots
 * (claude-sonnet-4-5-20250929), vendor prefixes (google/gemini-2.5-flash) and
 * dotted Claude names (claude-sonnet-4.5).
 */
export function lookupModelPrice(model: string): ModelPrice | null {
  const name = normalizeModelName(model)
  if (!name) return null
  const candidates = [name]
  const dotted = name.replace(/\./g, '-')
  if (dotted !== name) candidates.push(dotted)
  const sorted = [...MODEL_PRICES].sort((a, b) => b.id.length - a.id.length)
  for (const candidate of candidates) {
    for (const price of sorted) {
      if (candidate === price.id || candidate.startsWith(price.id)) return price
    }
  }
  return null
}

/** Approximate cost in USD for one request with the given token counts. */
export function estimateCostUsd(promptTokens: number, completionTokens: number, price: ModelPrice): number {
  const prompt = Number.isFinite(promptTokens) && promptTokens > 0 ? promptTokens : 0
  const completion = Number.isFinite(completionTokens) && completionTokens > 0 ? completionTokens : 0
  return (prompt * price.inputPerMillion + completion * price.outputPerMillion) / 1_000_000
}

/** Short dollar string for small amounts, for example $0.0042. */
export function formatUsd(amount: number): string {
  const value = Number.isFinite(amount) && amount > 0 ? amount : 0
  if (value === 0) return '$0.0000'
  if (value < 0.0001) return '< $0.0001'
  if (value < 1) return `$${value.toFixed(4)}`
  return `$${value.toFixed(2)}`
}

export interface UsageKindCost {
  kind: string
  requests: number
  usd: number
  perRequestUsd: number
}

export interface UsageCost {
  price: ModelPrice
  totalUsd: number
  /** Total divided by all recorded requests; 0 when there are no requests. */
  perRequestUsd: number
  byKind: UsageKindCost[]
}

/** Estimated cost for the saved usage counters with one model price. Null when the model price is unknown. */
export function estimateUsageCost(usage: UsageStats, model: string): UsageCost | null {
  const price = lookupModelPrice(model)
  if (!price) return null
  const totalUsd = estimateCostUsd(usage.promptTokens, usage.completionTokens, price)
  const requests = Number.isFinite(usage.requests) && usage.requests > 0 ? usage.requests : 0
  const byKind: UsageKindCost[] = []
  for (const [kind, tokens] of Object.entries(usage.tokensByKind ?? {})) {
    const count = Number(usage.byKind?.[kind]) || 0
    const usd = estimateCostUsd(tokens?.prompt ?? 0, tokens?.completion ?? 0, price)
    byKind.push({ kind, requests: count, usd, perRequestUsd: count > 0 ? usd / count : 0 })
  }
  byKind.sort((a, b) => b.usd - a.usd)
  return { price, totalUsd, perRequestUsd: requests > 0 ? totalUsd / requests : 0, byKind }
}

export function priceRateText(price: ModelPrice): string {
  const input = `$${price.inputPerMillion}`
  const output = `$${price.outputPerMillion}`
  return `${input} per 1M input tokens, ${output} per 1M output tokens`
}
