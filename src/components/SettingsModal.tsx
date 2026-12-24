import { useCallback, useEffect, useMemo, useState, type JSX } from 'react'
import { api, type AppInfo } from '../api.ts'
import { PRESETS } from '../shared/providerPresets.ts'
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFS,
  normalizeShortcutKey,
  shortcutKeyLabel
} from '../shared/shortcuts.ts'
import type {
  AppStatus,
  LogEntry,
  ProviderConfig,
  ProviderKind,
  ProviderTestResult,
  Settings,
  UsageStats
} from '../shared/types.ts'
import {
  USAGE_KIND_LABELS,
  PRICING_CHECKED,
  estimateUsageCost,
  formatUsd,
  priceRateText
} from '../shared/pricing.ts'

interface Props {
  settings: Settings
  info: AppInfo | null
  status: AppStatus | null
  onClose: () => void
  onSaved: (settings: Settings) => void
  onNotify: (message: string, kind?: 'info' | 'error') => void
  onOpenHelp: () => void
}

const LANGUAGES = [
  ['en', 'English'],
  ['fa', 'Persian'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['ru', 'Russian'],
  ['tr', 'Turkish'],
  ['ar', 'Arabic'],
  ['hi', 'Hindi'],
  ['zh', 'Chinese']
]

const SUBTITLE_SIZES: Array<[number, string]> = [
  [80, 'Small'],
  [100, 'Normal (default)'],
  [120, 'Large'],
  [140, 'Extra large']
]

const SUBTITLE_COLORS: Array<[string, string]> = [
  ['#FFFFFF', 'White (default)'],
  ['#FFD27D', 'Warm yellow'],
  ['#7DE3FF', 'Cyan'],
  ['#A8E6B0', 'Light green']
]

const SUBTITLE_BORDERS: Array<[Settings['subtitleBorder'], string]> = [
  ['outline', 'Normal outline (default)'],
  ['thick', 'Thick outline'],
  ['none', 'No outline']
]

const SUBTITLE_POSITIONS: Array<[Settings['subtitlePosition'], string]> = [
  ['bottom', 'Bottom of the video (default)'],
  ['top', 'Top of the video']
]

function validate(form: Settings): string | null {
  if (!form.provider.model.trim()) return 'Enter a model name.'
  if (!/^https?:\/\//i.test(form.provider.baseUrl.trim())) {
    return 'Base URL must start with http:// or https://.'
  }
  if (!Number.isFinite(form.provider.maxTokens) || form.provider.maxTokens < 64 || form.provider.maxTokens > 8000) {
    return 'Max tokens must be between 64 and 8000.'
  }
  return null
}

export default function SettingsModal({
  settings,
  info,
  status,
  onClose,
  onSaved,
  onNotify,
  onOpenHelp
}: Props): JSX.Element {
  const [form, setForm] = useState<Settings>(settings)
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<ProviderTestResult | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reveal, setReveal] = useState({ providerKey: false, osKey: false, osPass: false })
  const [usage, setUsage] = useState<UsageStats | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [backupNote, setBackupNote] = useState('')
  const [logNote, setLogNote] = useState('')
  const [chatsNote, setChatsNote] = useState('')

  const provider = form.provider
  const costLocal = provider.kind === 'ollama'
  const usageCost = useMemo(
    () => (usage && !costLocal ? estimateUsageCost(usage, provider.model) : null),
    [usage, provider.model, costLocal]
  )
  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(settings), [form, settings])

  const requestClose = useCallback((): void => {
    if (dirty && !window.confirm('You have unsaved settings changes. Close without saving?')) return
    onClose()
  }, [dirty, onClose])

  // Ask before dropping unsaved changes when the dialog is closed with Escape.
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      if (!document.querySelector('.modal.settings')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      requestClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [requestClose])

  useEffect(() => {
    void api.usage().then(setUsage).catch(() => undefined)
    void api.errorLog().then(setLogs).catch(() => undefined)
  }, [])

  function refreshLogs(): void {
    void api.errorLog().then(setLogs).catch(() => undefined)
  }

  /** Records a new key for one action. A key already used by another action is swapped. */
  function captureShortcut(action: keyof Settings['shortcuts'], rawKey: string): void {
    const key = normalizeShortcutKey(rawKey)
    if (['control', 'shift', 'alt', 'meta', 'tab', 'escape'].includes(key)) return
    setForm((prev) => {
      const next = { ...prev.shortcuts }
      const previous = next[action]
      for (const def of SHORTCUT_DEFS) {
        if (def.action !== action && next[def.action] === key) next[def.action] = previous
      }
      next[action] = key
      return { ...prev, shortcuts: next }
    })
    setError(null)
  }

  function updateProvider(patch: Partial<ProviderConfig>): void {
    setForm((prev) => ({ ...prev, provider: { ...prev.provider, ...patch } }))
    setTest(null)
    setError(null)
  }

  function changeKind(kind: ProviderKind): void {
    const preset = PRESETS[kind]
    updateProvider({ kind, baseUrl: preset.baseUrl, model: preset.model })
  }

  function restoreDefaults(): void {
    const preset = PRESETS[provider.kind]
    updateProvider({
      baseUrl: preset.baseUrl,
      model: preset.model,
      temperature: 0.8,
      maxTokens: 700
    })
  }

  async function runTest(): Promise<void> {
    const problem = validate(form)
    if (problem) {
      setError(problem)
      return
    }
    setTesting(true)
    setTest(null)
    setError(null)
    try {
      const result = await api.testProvider(provider)
      setTest(result)
    } catch (err) {
      setTest({ ok: false, message: (err as Error).message, latencyMs: 0 })
    } finally {
      setTesting(false)
    }
  }

  async function save(): Promise<void> {
    const problem = validate(form)
    if (problem) {
      setError(problem)
      return
    }
    setSaving(true)
    setError(null)
    try {
      const saved = await api.saveSettings({
        ...form,
        provider: {
          ...form.provider,
          model: form.provider.model.trim(),
          baseUrl: form.provider.baseUrl.trim()
        }
      })
      onSaved(saved)
      onNotify('Settings saved')
      onClose()
    } catch (err) {
      const message = (err as Error).message
      setError(message)
      onNotify(message, 'error')
    } finally {
      setSaving(false)
    }
  }

  function toggleReveal(key: keyof typeof reveal): void {
    setReveal((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  return (
    <div className="modal-backdrop" onMouseDown={requestClose}>
      <div className="modal settings" onMouseDown={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <h2>Settings</h2>
          <button className="ghost small" onClick={requestClose} title="Close">
            ✕
          </button>
        </header>

        <div className="modal-body">
          <div className="settings-status" aria-label="Current status">
            <span className={`status-chip ${status?.mpvPath ? 'ok' : 'bad'}`}>
              {status?.mpvPath ? 'Playback engine ready' : 'Playback engine missing'}
            </span>
            <span className={`status-chip ${status?.providerReady ? 'ok' : 'warn'}`}>
              {status?.providerReady ? 'Language model ready' : 'Language model not set'}
            </span>
            <span className={`status-chip ${status?.opensubtitlesReady ? 'ok' : 'warn'}`}>
              {status?.opensubtitlesReady ? 'OpenSubtitles ready' : 'OpenSubtitles key missing'}
            </span>
          </div>

          <section>
            <h4>Language model</h4>
            <p className="hint">{PRESETS[provider.kind].hint}</p>
            <div className="grid two">
              <label>
                Provider
                <select value={provider.kind} onChange={(event) => changeKind(event.target.value as ProviderKind)}>
                  {(Object.keys(PRESETS) as ProviderKind[]).map((kind) => (
                    <option key={kind} value={kind}>
                      {PRESETS[kind].label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Model
                <input
                  value={provider.model}
                  onChange={(event) => updateProvider({ model: event.target.value })}
                  placeholder="gpt-4o-mini"
                />
              </label>
            </div>
            <label>
              Base URL
              <input
                value={provider.baseUrl}
                onChange={(event) => updateProvider({ baseUrl: event.target.value })}
                placeholder="https://api.openai.com/v1"
              />
            </label>
            <label>
              API key
              <div className="secret-field">
                <input
                  type={reveal.providerKey ? 'text' : 'password'}
                  value={provider.apiKey}
                  onChange={(event) => updateProvider({ apiKey: event.target.value })}
                  placeholder={provider.kind === 'ollama' ? 'not needed for Ollama' : 'sk-…'}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="eye-btn"
                  onClick={() => toggleReveal('providerKey')}
                  title={reveal.providerKey ? 'Hide API key' : 'Show API key'}
                  aria-label={reveal.providerKey ? 'Hide API key' : 'Show API key'}
                >
                  {reveal.providerKey ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>
            <div className="grid two">
              <label>
                Temperature ({provider.temperature.toFixed(2)})
                <input
                  type="range"
                  min={0}
                  max={1.4}
                  step={0.05}
                  value={provider.temperature}
                  onChange={(event) => updateProvider({ temperature: Number(event.target.value) })}
                />
              </label>
              <label>
                Max tokens
                <input
                  type="number"
                  min={64}
                  max={8000}
                  value={provider.maxTokens}
                  onChange={(event) => updateProvider({ maxTokens: Number(event.target.value) })}
                />
              </label>
            </div>
            <div className="row">
              <button className="secondary" onClick={() => void runTest()} disabled={testing}>
                {testing ? 'Testing…' : 'Test connection'}
              </button>
              <button className="secondary" onClick={restoreDefaults} title="Fill in the defaults for this provider">
                Restore defaults
              </button>
              {test && (
                <span className={`test-result ${test.ok ? 'ok' : 'bad'}`}>
                  {test.ok ? `✓ ${test.message} · ${test.latencyMs} ms` : `✕ ${test.message}`}
                </span>
              )}
            </div>
            {error && <p className="form-error">{error}</p>}
          </section>

          <section>
            <h4>OpenSubtitles</h4>
            <p className="hint">
              Free key from opensubtitles.com (Consumer plan). Search needs the key; downloads need the
              account too. Keys are stored encrypted and masked in this window.
            </p>
            <label>
              API key
              <div className="secret-field">
                <input
                  type={reveal.osKey ? 'text' : 'password'}
                  value={form.opensubtitles.apiKey}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      opensubtitles: { ...prev.opensubtitles, apiKey: event.target.value }
                    }))
                  }
                  autoComplete="off"
                  placeholder="API key"
                />
                <button
                  type="button"
                  className="eye-btn"
                  onClick={() => toggleReveal('osKey')}
                  title={reveal.osKey ? 'Hide API key' : 'Show API key'}
                  aria-label={reveal.osKey ? 'Hide API key' : 'Show API key'}
                >
                  {reveal.osKey ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>
            <div className="grid two">
              <label>
                Username
                <input
                  value={form.opensubtitles.username}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      opensubtitles: { ...prev.opensubtitles, username: event.target.value }
                    }))
                  }
                  autoComplete="off"
                />
              </label>
              <label>
                Password
                <div className="secret-field">
                  <input
                    type={reveal.osPass ? 'text' : 'password'}
                    value={form.opensubtitles.password}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        opensubtitles: { ...prev.opensubtitles, password: event.target.value }
                      }))
                    }
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="eye-btn"
                    onClick={() => toggleReveal('osPass')}
                    title={reveal.osPass ? 'Hide password' : 'Show password'}
                    aria-label={reveal.osPass ? 'Hide password' : 'Show password'}
                  >
                    {reveal.osPass ? 'Hide' : 'Show'}
                  </button>
                </div>
              </label>
            </div>
            <label>
              Subtitle language
              <select
                value={form.opensubtitles.language}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    opensubtitles: { ...prev.opensubtitles, language: event.target.value }
                  }))
                }
              >
                {LANGUAGES.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name} ({code})
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section>
            <h4>Subtitles</h4>
            <label>
              Default subtitle source
              <select
                value={form.subtitleMode}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, subtitleMode: event.target.value as Settings['subtitleMode'] }))
                }
              >
                <option value="manual">Manual — pick a subtitle file (no network)</option>
                <option value="auto">Auto — search OpenSubtitles when a film opens</option>
                <option value="ask">Ask each time — nothing loads on its own</option>
              </select>
            </label>
            <p className="hint">
              The SUB pill in the player changes this for the current session only. Hiding subtitles on
              the video (SUB: HIDDEN) never removes them from the AI script or the chat.
            </p>

            <h4 className="sub-head">Subtitle appearance</h4>
            <div className="grid two">
              <label>
                Text size on the video
                <select
                  value={String(form.subtitleSize)}
                  onChange={(event) => setForm((prev) => ({ ...prev, subtitleSize: Number(event.target.value) }))}
                >
                  {SUBTITLE_SIZES.map(([size, label]) => (
                    <option key={size} value={size}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Text color
                <select
                  className="sub-color-select"
                  value={form.subtitleColor}
                  onChange={(event) => setForm((prev) => ({ ...prev, subtitleColor: event.target.value }))}
                >
                  {SUBTITLE_COLORS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid two">
              <label>
                Text outline
                <select
                  className="sub-border-select"
                  value={form.subtitleBorder}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, subtitleBorder: event.target.value as Settings['subtitleBorder'] }))
                  }
                >
                  {SUBTITLE_BORDERS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Position on the video
                <select
                  className="sub-position-select"
                  value={form.subtitlePosition}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      subtitlePosition: event.target.value as Settings['subtitlePosition']
                    }))
                  }
                >
                  {SUBTITLE_POSITIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="hint">
              Drop a second subtitle on the film with “⇆ Second sub” to show two languages at once.
            </p>
          </section>

          <section>
            <h4>Chat replies</h4>
            <label>
              Max reply length: {form.maxReplyLines} {form.maxReplyLines === 1 ? 'line' : 'lines'}
              <input
                type="range"
                min={1}
                max={6}
                step={1}
                value={form.maxReplyLines}
                onChange={(event) => setForm((prev) => ({ ...prev, maxReplyLines: Number(event.target.value) }))}
              />
            </label>
            <p className="hint">
              Enforced three ways: in the prompt, in the token budget ({form.maxReplyLines * 40}), and by cutting
              the reply. Replies match the language of your message.
            </p>
            <label>
              Fast model for quick questions (optional)
              <input
                className="cheap-model-input"
                value={form.cheapModel}
                onChange={(event) => setForm((prev) => ({ ...prev, cheapModel: event.target.value }))}
                placeholder="For example gemini-2.5-flash-lite"
              />
            </label>
            <p className="hint">
              Leave empty to use the main model for everything. When set, the film chat shows a
              “⚡ Fast model” button that sends the next answers to this model.
            </p>
            <label>
              Chat panel position
              <select
                className="chat-layout-select"
                value={form.chatLayout}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, chatLayout: event.target.value as Settings['chatLayout'] }))
                }
              >
                <option value="side">Beside the video (default)</option>
                <option value="overlay">Float over the video</option>
              </select>
            </label>
            <p className="hint">The ◨ button in the chat header switches the layout at any time.</p>
            <div className="row">
              <button
                className="secondary clear-chats"
                onClick={async () => {
                  if (!window.confirm('Delete all chat history for all characters and films? This cannot be undone.')) return
                  try {
                    await api.clearAllChats()
                    setChatsNote('All chat history cleared')
                    onNotify('All chat history cleared')
                  } catch (err) {
                    setChatsNote((err as Error).message)
                  }
                }}
                title="Delete every saved conversation for every film and character"
              >
                Clear all chats
              </button>
              {chatsNote && <span className="hint chats-note">{chatsNote}</span>}
            </div>
          </section>

          <section>
            <h4>Storage and help</h4>
            <p className="hint">
              Data folder: <code>{form.dataDir}</code>
              {info ? ` · database: ${info.dbBackend}` : ''}
            </p>
            {info && (
              <p className="hint">
                Subtitles: <code>{info.subtitleCache}</code>
              </p>
            )}
            <div className="row">
              <button
                className="secondary"
                onClick={async () => {
                  const result = await api.clearCache()
                  onNotify(`Removed ${result.removed} cached subtitle files`)
                }}
              >
                Clear subtitle cache
              </button>
              <button
                className="secondary"
                onClick={() => info && void api.openPath(info.subtitleCache)}
                title="Open the folder that holds cached subtitles"
              >
                Open subtitle folder
              </button>
              <button
                className="secondary"
                onClick={() => void api.openPath(form.dataDir)}
                title="Open the folder that holds settings, library and chat history"
              >
                Open data folder
              </button>
              <button className="secondary" onClick={onOpenHelp} title="Show the quick start guide and all shortcuts">
                Keyboard shortcuts…
              </button>
              <button
                className="secondary"
                onClick={async () => {
                  try {
                    setBackupNote((await api.exportBackup()).message)
                  } catch (err) {
                    setBackupNote((err as Error).message)
                  }
                }}
                title="Save a copy of the library, scripts and chat history database"
              >
                Export backup…
              </button>
              <button
                className="secondary import-backup"
                onClick={async () => {
                  try {
                    const result = await api.importBackup()
                    setBackupNote(result.message)
                    if (!result.ok && result.message !== 'Import cancelled') onNotify(result.message, 'error')
                  } catch (err) {
                    setBackupNote((err as Error).message)
                  }
                }}
                title="Replace the library, scripts and chats with a backup file"
              >
                Import backup…
              </button>
            </div>
            {backupNote && <p className="hint">{backupNote}</p>}
            <p className="hint version-line">
              CineTalk {info?.version ?? ''} · Press ? in the player to open this help again.
            </p>
          </section>

          <section>
            <h4>Keyboard shortcuts</h4>
            <p className="hint">
              Click a key box and press the new key. If another action already uses that key, the two
              actions swap keys.
            </p>
            <div className="shortcut-grid">
              {SHORTCUT_DEFS.map((def) => (
                <label key={def.action} className="shortcut-edit">
                  <span>{def.label}</span>
                  <input
                    className="shortcut-input"
                    readOnly
                    value={shortcutKeyLabel(form.shortcuts[def.action])}
                    onKeyDown={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      if (event.key === 'Tab') return
                      captureShortcut(def.action, event.key)
                    }}
                    aria-label={`Key for ${def.label}`}
                  />
                </label>
              ))}
            </div>
            <div className="row">
              <button
                className="secondary"
                onClick={() => setForm((prev) => ({ ...prev, shortcuts: { ...DEFAULT_SHORTCUTS } }))}
              >
                Reset shortcuts
              </button>
            </div>
          </section>

          <section>
            <h4>Usage</h4>
            <p className="hint">
              {usage
                ? `Model requests: ${usage.requests} · Estimated tokens: ${usage.promptTokens + usage.completionTokens} (prompt ${usage.promptTokens}, replies ${usage.completionTokens})${
                    usage.lastAt ? ` · last request: ${new Date(usage.lastAt).toLocaleString()}` : ''
                  }`
                : 'Loading usage…'}
            </p>
            <p className="hint">
              Counts only the requests CineTalk sends to your model. Tokens are estimated (about four
              characters per token). No data leaves your computer for this counter.
            </p>
            <div className="hint usage-cost">
              {!usage ? null : costLocal ? (
                <p>Estimated cost: $0.0000 · Ollama runs on your own computer, so there is no API charge.</p>
              ) : usageCost ? (
                <>
                  <p>
                    Estimated cost: <b>{formatUsd(usageCost.totalUsd)}</b> total ·{' '}
                    <b>{formatUsd(usageCost.perRequestUsd)}</b> per request
                    {usage.requests === 0 ? ' · no requests recorded yet' : ''}.
                  </p>
                  <p>
                    Price used for {provider.model || 'the current model'} ({usageCost.price.label}):{' '}
                    {priceRateText(usageCost.price)}. Public list price checked {PRICING_CHECKED}.
                  </p>
                  {usageCost.byKind.length > 0 && (
                    <p className="usage-cost-kinds">
                      Average per request:{' '}
                      {usageCost.byKind
                        .map(
                          (row) =>
                            `${USAGE_KIND_LABELS[row.kind] ?? row.kind} ${formatUsd(row.perRequestUsd)} (${row.requests})`
                        )
                        .join(' · ')}
                    </p>
                  )}
                </>
              ) : (
                <p>
                  Estimated cost: no public price is known for model "{provider.model || 'not set'}". Use one
                  of the common model names to see an estimate.
                </p>
              )}
              <p>
                Approximate only: based on estimated tokens and standard list prices. Free tiers, caching,
                batch rates, fast-model requests and provider discounts are not included.
              </p>
            </div>
            <div className="row">
              <button className="secondary" onClick={() => void api.usage().then(setUsage).catch(() => undefined)}>
                Refresh
              </button>
              <button
                className="secondary"
                onClick={async () => {
                  setUsage(await api.resetUsage())
                  onNotify('Usage counters reset')
                }}
              >
                Reset usage
              </button>
            </div>
          </section>

          <section>
            <h4>Error log</h4>
            <p className="hint">
              The latest problems (missing files, network errors, model errors) appear here.
            </p>
            <div className="log-list">
              {logs.length === 0 && <p className="hint">No errors recorded in this session.</p>}
              {logs
                .slice(-10)
                .reverse()
                .map((entry, index) => (
                  <div className="log-row" key={`${entry.at}-${index}`}>
                    <span className="log-time">{new Date(entry.at).toLocaleTimeString()}</span>
                    <span className="log-text">{entry.message}</span>
                  </div>
                ))}
            </div>
            <div className="row">
              <button className="secondary" onClick={refreshLogs}>
                Refresh log
              </button>
              <button
                className="secondary"
                onClick={async () => {
                  await api.clearErrorLog()
                  setLogs([])
                  setLogNote('')
                }}
              >
                Clear log
              </button>
              <button
                className="secondary copy-log"
                onClick={async () => {
                  try {
                    const result = await api.copyLog()
                    setLogNote(result.message)
                  } catch (err) {
                    setLogNote((err as Error).message)
                  }
                }}
                title="Copy the error log text to the clipboard so you can send it"
              >
                Copy log
              </button>
            </div>
            {logNote && <p className="hint log-note">{logNote}</p>}
          </section>
        </div>

        <footer className="modal-foot">
          <button className="ghost" onClick={requestClose}>
            Cancel
          </button>
          <button className="primary" onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : 'Save settings'}
          </button>
        </footer>
      </div>
    </div>
  )
}
