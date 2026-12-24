import type { ProviderConfig, ProviderTestResult } from '../../../src/shared/types.ts'
import { createProvider, timeoutSignal } from './providers.ts'

export function getProvider(config: ProviderConfig) {
  return createProvider(config)
}

/** Round-trips a tiny prompt so the user can verify the settings. */
export async function validateProvider(config: ProviderConfig): Promise<ProviderTestResult> {
  const started = Date.now()
  if (!config.model.trim()) {
    return { ok: false, message: 'Model name is required', latencyMs: 0 }
  }
  if (config.kind !== 'ollama' && !config.apiKey.trim()) {
    return { ok: false, message: 'API key is required for this provider', latencyMs: 0 }
  }
  try {
    const provider = createProvider(config)
    const reply = await provider.complete(
      [
        { role: 'system', content: 'You are a connectivity probe. Answer with one short sentence.' },
        { role: 'user', content: 'Say: connection ready' }
      ],
      { maxTokens: 32, temperature: 0, signal: timeoutSignal() }
    )
    return {
      ok: true,
      message: `Connected to ${config.kind} (${config.model})`,
      latencyMs: Date.now() - started,
      sample: reply.slice(0, 120)
    }
  } catch (error) {
    return {
      ok: false,
      message: (error as Error).message,
      latencyMs: Date.now() - started
    }
  }
}
