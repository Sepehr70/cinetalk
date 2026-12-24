import type { JSX } from 'react'
import type { SubtitleSearchResponse } from '../shared/types.ts'

interface Props {
  response: SubtitleSearchResponse
  busyId: string | null
  onPick: (fileId: number | string) => void
  onClose: () => void
}

/** Shows OpenSubtitles matches for the cleaned film title, with year and language. */
export default function SubtitleMatchesModal({ response, busyId, onPick, onClose }: Props): JSX.Element {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal matches" onMouseDown={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <h2>Subtitle matches</h2>
          <button className="ghost small" onClick={onClose} title="Close">
            ✕
          </button>
        </header>

        <div className="match-query">
          <span className="eyebrow">Search title</span>
          <strong>
            {response.title}
            {response.year ? ` (${response.year})` : ''}
          </strong>
          <span className="match-lang">{response.language.toUpperCase()}</span>
        </div>

        <div className="match-list">
          {!response.ok && <p className="muted small panel-empty-inline">{response.message}</p>}
          {response.ok &&
            response.results.map((item) => (
              <div className="match-row" key={String(item.fileId)}>
                <div className="match-info">
                  <div className="match-release">{item.release || item.title}</div>
                  <div className="match-meta">
                    {item.title}
                    {item.year ? ` · ${item.year}` : ''} · {item.language.toUpperCase()} ·{' '}
                    {item.downloads.toLocaleString()} downloads
                    {item.hashMatch ? ' · exact file match' : ''}
                    {item.hearingImpaired ? ' · hearing impaired' : ''}
                  </div>
                </div>
                <button
                  className="secondary"
                  disabled={busyId !== null}
                  onClick={() => onPick(item.fileId)}
                  title="Download this subtitle and use it for the film"
                >
                  {busyId === String(item.fileId) ? 'Loading…' : 'Use'}
                </button>
              </div>
            ))}
        </div>
      </div>
    </div>
  )
}
