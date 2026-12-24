import { useEffect, useState, type JSX } from 'react'
import { api, type LibraryEntry } from '../api.ts'
import { formatRelative, formatTime } from '../lib/format.ts'

interface Props {
  currentPath: string
  refreshToken: number
  onOpen: (path: string) => void
  onPick: () => void
  onNotify: (message: string, kind?: 'info' | 'error') => void
  onClose: () => void
}

export default function Playlist({
  currentPath,
  refreshToken,
  onOpen,
  onPick,
  onNotify,
  onClose
}: Props): JSX.Element {
  const [entries, setEntries] = useState<LibraryEntry[]>([])
  const [busy, setBusy] = useState(false)

  function load(): void {
    void api
      .library()
      .then(setEntries)
      .catch(() => undefined)
  }

  useEffect(() => {
    load()
  }, [refreshToken])

  return (
    <aside className="playlist">
      <header className="panel-head">
        <div>
          <span className="eyebrow">Library</span>
          <h3>Recent films</h3>
        </div>
        <div className="panel-head-actions">
          <button className="ghost small" onClick={load} title="Refresh list">
            ↻
          </button>
          <button className="ghost small" onClick={onClose} title="Hide library">
            ✕
          </button>
        </div>
      </header>

      <button className="primary full" onClick={onPick}>
        + Add video
      </button>
      <button
        className="secondary full add-folder-btn"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            const result = await api.addLibraryFolder()
            if (!result.ok && result.message !== 'Cancelled') onNotify(result.message, 'error')
          } catch (error) {
            onNotify((error as Error).message.replace(/^Error invoking remote method '.*?':\s*/, ''), 'error')
          } finally {
            setBusy(false)
          }
        }}
        title="Add every video file in a folder (and its subfolders) to the library"
      >
        {busy ? 'Adding folder…' : '+ Add folder'}
      </button>

      <div className="playlist-items">
        {entries.length === 0 && (
          <p className="muted small panel-empty-inline">
            No films yet. Add a video to start, or press Ctrl+O in the player.
          </p>
        )}
        {entries.map((entry) => (
          <button
            key={entry.movie_key}
            className={`playlist-item ${entry.path === currentPath ? 'active' : ''}`}
            onClick={() => onOpen(entry.path)}
            title={entry.path}
          >
            <span className="playlist-title">{entry.title}</span>
            <span className="playlist-meta">
              {entry.year ?? '—'} · {formatRelative(entry.last_opened)}
              {entry.position > 10
                ? ` · Resume ${formatTime(entry.position)} · ${Math.max(1, Math.round(entry.position / 60))} min watched`
                : ''}
            </span>
          </button>
        ))}
      </div>
    </aside>
  )
}
