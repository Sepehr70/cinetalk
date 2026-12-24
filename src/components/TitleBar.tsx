import type { JSX } from 'react'

interface Props {
  fileName: string
  onOpen: () => void
  onSettings: () => void
  onHelp: () => void
  onMinimize: () => void
  onMaximize: () => void
  onClose: () => void
}

export default function TitleBar({
  fileName,
  onOpen,
  onSettings,
  onHelp,
  onMinimize,
  onMaximize,
  onClose
}: Props): JSX.Element {
  return (
    <header className="titlebar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-name">CineTalk</span>
        <span className="brand-tag">talk to the characters</span>
      </div>

      <div className="titlebar-file" title={fileName}>
        {fileName || 'No film loaded'}
      </div>

      <div className="titlebar-actions">
        <button className="tb-btn" onClick={onOpen} title="Open video (Ctrl+O)">
          Open
        </button>
        <button className="tb-btn icon" onClick={onHelp} title="Help and shortcuts (?)">
          ?
        </button>
        <button className="tb-btn icon" onClick={onSettings} title="Settings">
          ⚙
        </button>
        <div className="window-controls">
          <button className="wc" onClick={onMinimize} title="Minimize">
            ─
          </button>
          <button className="wc" onClick={onMaximize} title="Maximize">
            □
          </button>
          <button className="wc close" onClick={onClose} title="Close">
            ✕
          </button>
        </div>
      </div>
    </header>
  )
}
