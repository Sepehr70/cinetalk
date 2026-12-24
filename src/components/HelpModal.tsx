import type { JSX } from 'react'
import { SHORTCUT_DEFS, shortcutKeyLabel } from '../shared/shortcuts.ts'
import type { ShortcutMap } from '../shared/types.ts'
import { MPV_INSTALL_STEPS, MPV_MISSING_MESSAGE } from '../shared/mpv.ts'

interface Props {
  onClose: () => void
  shortcuts?: ShortcutMap
  mpvMissing?: boolean
}

export default function HelpModal({ onClose, shortcuts, mpvMissing }: Props): JSX.Element {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal help" onMouseDown={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <h2>Help &amp; shortcuts</h2>
          <button className="ghost small" onClick={onClose} title="Close">
            ✕
          </button>
        </header>

        <div className="modal-body">
          <section>
            <h4>Quick start</h4>
            <ol className="steps">
              <li>
                <b>Open a film.</b> Use <kbd>Ctrl</kbd>+<kbd>O</kbd> or the Open button in the title bar.
              </li>
              <li>
                <b>Add subtitles.</b> Pick a file with “+ Manual sub”, or let “⇩ Auto sub” find one on
                OpenSubtitles. Drop a subtitle file on the window to load it at once.
              </li>
              <li>
                <b>Talk to a character.</b> Open the Chat panel, choose a character and type a message.
              </li>
              <li>
                <b>Talk to the film itself.</b> Open the “🎬 The Film” tab in the Chat panel, or press the
                film-chat key (V by default). It knows the whole plot, its meaning and its ratings from
                IMDb, Rotten Tomatoes, Metacritic and Letterboxd. Click a timestamp like ▶ 00:12:30 in an
                answer to jump there. Use Short / Full for the answer size and ◨ to float the chat over
                the video.
              </li>
            </ol>
            <p className="hint">
              Characters know only what the film has shown up to the current playback time. If you hide
              subtitles on the video with H, the characters and the AI still read them. Each film
              remembers its subtitle and its subtitle timing, and clicking a line in the Script panel
              jumps to that moment. Use “⇆ Second sub” for two subtitles at once (the second one sits
              at the top), the ⏱ button for exact subtitle timing, and “⚖ Compare” in the chat to ask
              two characters the same question.
            </p>
          </section>

          {mpvMissing && (
            <section>
              <h4>Playback engine (mpv) is missing</h4>
              <p className="hint">{MPV_MISSING_MESSAGE}</p>
              <ol className="steps">
                {MPV_INSTALL_STEPS.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </section>
          )}

          <section>
            <h4>Keyboard shortcuts</h4>
            <div className="shortcut-list">
              {SHORTCUT_DEFS.map((def) => (
                <div className="shortcut-row" key={def.action}>
                  <span className="shortcut-keys">
                    <kbd>{shortcutKeyLabel(shortcuts?.[def.action] ?? def.key)}</kbd>
                  </span>
                  <span className="shortcut-desc">{def.label}</span>
                </div>
              ))}
              <div className="shortcut-row">
                <span className="shortcut-keys">
                  <kbd>Ctrl</kbd>
                  <kbd>O</kbd>
                </span>
                <span className="shortcut-desc">Open a video file</span>
              </div>
              <div className="shortcut-row">
                <span className="shortcut-keys">
                  <kbd>Esc</kbd>
                </span>
                <span className="shortcut-desc">Exit fullscreen or close a dialog</span>
              </div>
            </div>
            <p className="hint">Change these keys in Settings → Keyboard shortcuts.</p>
          </section>
        </div>
      </div>
    </div>
  )
}
