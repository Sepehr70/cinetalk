import { useState, type JSX } from 'react'
import { api } from '../api.ts'
import { PRESETS } from '../shared/providerPresets.ts'
import type { ProviderKind, Settings } from '../shared/types.ts'

interface Props {
  settings: Settings
  onDone: (settings: Settings) => void
  onNotify: (message: string, kind?: 'info' | 'error') => void
}

/** Three-step guide shown on the first start: model, OpenSubtitles, finish. */
export default function WelcomeModal({ settings, onDone, onNotify }: Props): JSX.Element {
  const [kind, setKind] = useState<ProviderKind>(settings.provider.kind)
  const [model, setModel] = useState(settings.provider.model)
  const [baseUrl, setBaseUrl] = useState(settings.provider.baseUrl)
  const [apiKey, setApiKey] = useState('')
  const [osKey, setOsKey] = useState('')
  const [osUser, setOsUser] = useState('')
  const [osPass, setOsPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const preset = PRESETS[kind]

  function changeKind(next: ProviderKind): void {
    setKind(next)
    setModel(PRESETS[next].model)
    setBaseUrl(PRESETS[next].baseUrl)
    setError(null)
  }

  async function finish(skip: boolean): Promise<void> {
    if (!skip) {
      if (!model.trim()) {
        setError('Enter a model name, or click “Skip for now”.')
        return
      }
      if (!/^https?:\/\//i.test(baseUrl.trim())) {
        setError('Base URL must start with http:// or https://.')
        return
      }
    }
    setBusy(true)
    setError(null)
    try {
      const saved = skip
        ? await api.saveSettings({ welcomeSeen: true })
        : await api.saveSettings({
            provider: {
              ...settings.provider,
              kind,
              model: model.trim(),
              baseUrl: baseUrl.trim(),
              apiKey: apiKey.trim()
            },
            opensubtitles: {
              ...settings.opensubtitles,
              apiKey: osKey.trim(),
              username: osUser.trim(),
              password: osPass.trim()
            },
            welcomeSeen: true
          })
      onDone(saved)
      onNotify(skip ? 'You can finish setup any time in Settings' : 'Setup saved — welcome to CineTalk')
    } catch (err) {
      const message = (err as Error).message.replace(/^Error invoking remote method '.*?':\s*/, '')
      setError(message)
      onNotify(message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal welcome">
        <header className="modal-head">
          <h2>Welcome to CineTalk</h2>
        </header>
        <div className="modal-body">
          <p className="hint">
            Three short steps. You can change every value later in Settings.
          </p>

          <section className="welcome-step welcome-step-1">
            <h4>1 · Language model</h4>
            <p className="hint">{preset.hint}</p>
            <div className="grid two">
              <label>
                Provider
                <select value={kind} onChange={(event) => changeKind(event.target.value as ProviderKind)}>
                  {(Object.keys(PRESETS) as ProviderKind[]).map((item) => (
                    <option key={item} value={item}>
                      {PRESETS[item].label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Model
                <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="gpt-4o-mini" />
              </label>
            </div>
            <label>
              Base URL
              <input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://api.openai.com/v1" />
            </label>
            <label>
              API key
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={kind === 'ollama' ? 'not needed for Ollama' : 'Your model API key'}
                autoComplete="off"
              />
            </label>
          </section>

          <section className="welcome-step welcome-step-2">
            <h4>2 · Subtitles (optional)</h4>
            <p className="hint">
              A free key from opensubtitles.com lets CineTalk find subtitles for you. Without it, load
              subtitle files yourself.
            </p>
            <label>
              OpenSubtitles API key
              <input
                type="password"
                value={osKey}
                onChange={(event) => setOsKey(event.target.value)}
                placeholder="Optional"
                autoComplete="off"
              />
            </label>
            <div className="grid two">
              <label>
                Username (for downloads)
                <input value={osUser} onChange={(event) => setOsUser(event.target.value)} autoComplete="off" />
              </label>
              <label>
                Password
                <input
                  type="password"
                  value={osPass}
                  onChange={(event) => setOsPass(event.target.value)}
                  autoComplete="off"
                />
              </label>
            </div>
          </section>

          <section className="welcome-step welcome-step-3">
            <h4>3 · Start watching</h4>
            <p className="hint">
              Open a film with <kbd>Ctrl</kbd>+<kbd>O</kbd> or the Open button, add a subtitle, then
              open the Chat panel to talk to the characters. Press <kbd>?</kbd> for help and shortcuts.
            </p>
            {error && <p className="form-error">{error}</p>}
          </section>
        </div>
        <footer className="modal-foot">
          <button className="ghost welcome-skip" onClick={() => void finish(true)} disabled={busy}>
            Skip for now
          </button>
          <button className="primary welcome-save" onClick={() => void finish(false)} disabled={busy}>
            {busy ? 'Saving…' : 'Save and start'}
          </button>
        </footer>
      </div>
    </div>
  )
}
