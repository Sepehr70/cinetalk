import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MODEL_PRICES,
  USAGE_KIND_LABELS,
  normalizeModelName,
  lookupModelPrice,
  estimateCostUsd,
  formatUsd,
  estimateUsageCost,
  priceRateText
} from '../src/shared/pricing.ts'

function usageFixture() {
  return {
    requests: 5,
    promptTokens: 120_000,
    completionTokens: 30_000,
    lastAt: Date.now(),
    byKind: { movie: 3, chat: 2 },
    tokensByKind: {
      movie: { prompt: 90_000, completion: 20_000 },
      chat: { prompt: 30_000, completion: 10_000 }
    }
  }
}

test('model price table holds common models with sane prices', () => {
  assert.ok(MODEL_PRICES.length >= 15)
  const ids = new Set()
  for (const price of MODEL_PRICES) {
    assert.match(price.id, /^[a-z0-9.-]+$/, `bad id: ${price.id}`)
    assert.ok(!ids.has(price.id), `duplicate id: ${price.id}`)
    ids.add(price.id)
    assert.ok(price.inputPerMillion >= 0 && price.outputPerMillion >= 0, `negative price: ${price.id}`)
    assert.ok(price.outputPerMillion >= price.inputPerMillion, `output below input: ${price.id}`)
    assert.ok(price.label.length > 0)
  }
  // Common models people use in this app.
  assert.equal(lookupModelPrice('gpt-4o-mini')?.inputPerMillion, 0.15)
  assert.equal(lookupModelPrice('gpt-4o-mini')?.outputPerMillion, 0.6)
  assert.equal(lookupModelPrice('gemini-flash-lite-latest')?.inputPerMillion, 0.1)
  assert.equal(lookupModelPrice('claude-sonnet-4-5')?.outputPerMillion, 15)
  assert.equal(lookupModelPrice('claude-haiku-4-5')?.inputPerMillion, 1)
})

test('model lookup handles snapshots, vendor prefixes, dots and unknown names', () => {
  assert.equal(normalizeModelName('  Models/Gemini-2.5-Flash  '), 'gemini-2.5-flash')
  assert.equal(normalizeModelName('google/gemini-2.5-flash'), 'gemini-2.5-flash')
  assert.equal(normalizeModelName('openai/gpt-4o-mini:free'), 'gpt-4o-mini')

  assert.equal(lookupModelPrice('claude-sonnet-4-5-20250929')?.id, 'claude-sonnet-4-5')
  assert.equal(lookupModelPrice('anthropic/claude-sonnet-4.5')?.id, 'claude-sonnet-4-5')
  assert.equal(lookupModelPrice('google/gemini-2.5-flash')?.id, 'gemini-2.5-flash')
  assert.equal(lookupModelPrice('gemini-2.5-flash-lite-001')?.id, 'gemini-2.5-flash-lite')
  // The longer name wins: gpt-4o-mini must not take the gpt-4o price.
  assert.equal(lookupModelPrice('gpt-4o-mini')?.id, 'gpt-4o-mini')
  assert.equal(lookupModelPrice('gpt-5.4-mini')?.id, 'gpt-5.4-mini')

  assert.equal(lookupModelPrice('my-private-model'), null)
  assert.equal(lookupModelPrice('llama3.1'), null)
  assert.equal(lookupModelPrice(''), null)
  assert.equal(lookupModelPrice('   '), null)
})

test('cost estimate uses input and output token prices correctly', () => {
  const price = lookupModelPrice('gpt-4o-mini')
  // 1M input tokens at $0.15 plus 1M output tokens at $0.60 = $0.75.
  assert.ok(Math.abs(estimateCostUsd(1_000_000, 1_000_000, price) - 0.75) < 1e-9)
  // 1000 input + 500 output = 0.00015 + 0.0003 = 0.00045.
  assert.ok(Math.abs(estimateCostUsd(1000, 500, price) - 0.00045) < 1e-9)
  assert.equal(estimateCostUsd(0, 0, price), 0)
  assert.equal(estimateCostUsd(-50, Number.NaN, price), 0)
  assert.equal(estimateCostUsd(1000, 1000, { inputPerMillion: 0, outputPerMillion: 0 }), 0)
})

test('cost format is short and readable for small and large amounts', () => {
  assert.equal(formatUsd(0), '$0.0000')
  assert.equal(formatUsd(-1), '$0.0000')
  assert.equal(formatUsd(0.00004), '< $0.0001')
  assert.equal(formatUsd(0.00046), '$0.0005')
  assert.equal(formatUsd(0.012345), '$0.0123')
  assert.equal(formatUsd(1.2345), '$1.23')
  assert.equal(formatUsd(12), '$12.00')
})

test('usage cost gives total, average per request and per kind', () => {
  const usage = usageFixture()
  const cost = estimateUsageCost(usage, 'gpt-4o-mini')
  assert.ok(cost)
  assert.equal(cost.price.id, 'gpt-4o-mini')
  // prompt: 120000 * 0.15 / 1M = 0.018; completion: 30000 * 0.6 / 1M = 0.018; total 0.036
  assert.ok(Math.abs(cost.totalUsd - 0.036) < 1e-9)
  assert.ok(Math.abs(cost.perRequestUsd - 0.036 / 5) < 1e-9)
  assert.equal(cost.byKind.length, 2)
  const movie = cost.byKind.find((row) => row.kind === 'movie')
  const chat = cost.byKind.find((row) => row.kind === 'chat')
  // movie: 90000 * 0.15 / 1M + 20000 * 0.6 / 1M = 0.0135 + 0.012 = 0.0255 over 3 requests
  assert.ok(Math.abs(movie.usd - 0.0255) < 1e-9)
  assert.ok(Math.abs(movie.perRequestUsd - 0.0255 / 3) < 1e-9)
  assert.equal(movie.requests, 3)
  // chat: 30000 * 0.15 / 1M + 10000 * 0.6 / 1M = 0.0045 + 0.006 = 0.0105 over 2 requests
  assert.ok(Math.abs(chat.usd - 0.0105) < 1e-9)
  assert.ok(Math.abs(chat.perRequestUsd - 0.0105 / 2) < 1e-9)
  // Sorted by cost, highest first.
  assert.equal(cost.byKind[0].kind, 'movie')
})

test('usage cost handles an unknown model and empty counters', () => {
  assert.equal(estimateUsageCost(usageFixture(), 'my-private-model'), null)
  const empty = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    lastAt: null,
    byKind: {},
    tokensByKind: {}
  }
  const cost = estimateUsageCost(empty, 'gemini-flash-lite-latest')
  assert.ok(cost)
  assert.equal(cost.totalUsd, 0)
  assert.equal(cost.perRequestUsd, 0)
  assert.deepEqual(cost.byKind, [])
  assert.equal(cost.price.label.length > 0, true)
})

test('price rate text and usage kind labels are present', () => {
  const price = lookupModelPrice('claude-haiku-4-5')
  assert.equal(priceRateText(price), '$1 per 1M input tokens, $5 per 1M output tokens')
  for (const kind of ['movie', 'chat', 'scene', 'script']) {
    assert.ok(USAGE_KIND_LABELS[kind], `missing label for ${kind}`)
  }
})
