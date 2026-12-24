import { useState, type JSX } from 'react'
import { api } from '../api.ts'

interface Props {
  delay: number
  onClose: () => void
  onNotify: (message: string, kind?: 'info' | 'error') => void
}

/** Small dialog for setting the subtitle delay with an exact number of seconds. */
export default function SubtitleTimingModal({ delay, onClose, onNotify }: Props): JSX.Element {
  const [text, setText] = useState(String(Math.round(delay * 10) / 10))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function nudge(delta: number): void {
    const current = Number(text)
    const base = Number.isFinite(current) ? current : 0
    setText(String(Math.round((base + delta) * 10) / 10))
    setError(null)
  }

  async function apply(): Promise<void> {
    const value = Number(text)
    if (!Number.isFinite(value) || Math.abs(value) > 600) {
      setError('Enter a number between -600 and 600.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.command('sub-delay', value)
      onNotify(`Subtitle delay saved: ${value > 0 ? '+' : ''}${value.toFixed(1)} s`)
      onClose()
    } catch (err) {
      const message = (err as Error).message.replace(/^Error invoking remote method '.*?':\s*/, '')
      setError(message)
      onNotify(message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal timing" onMouseDown={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <h2>Subtitle timing</h2>
          <button className="ghost small" onClick={onClose} title="Close">
            ✕
          </button>
        </header>
        <div className="modal-body">
          <p className="hint">
            Positive values show subtitles later; negative values show them earlier. The value is saved
            for this film.
          </p>
          <label>
            Delay in seconds
            <input
              className="timing-input"
              type="number"
              step={0.1}
              value={text}
              autoFocus
              onChange={(event) => {
                setText(event.target.value)
                setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void apply()
                }
              }}
            />
          </label>
          <div className="row">
            <button className="secondary timing-minus" onClick={() => nudge(-0.5)}>
              −0.5 s
            </button>
            <button className="secondary timing-plus" onClick={() => nudge(0.5)}>
              +0.5 s
            </button>
            <button
              className="secondary timing-reset"
              onClick={() => {
                setText('0')
                setError(null)
              }}
            >
              Reset to 0
            </button>
          </div>
          {error && <p className="form-error">{error}</p>}
        </div>
        <footer className="modal-foot">
          <button className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="primary timing-apply" onClick={() => void apply()} disabled={busy}>
            {busy ? 'Saving…' : 'Apply'}
          </button>
        </footer>
      </div>
    </div>
  )
}
