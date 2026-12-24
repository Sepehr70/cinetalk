import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { formatTime } from '../lib/format.ts'
import type { ScriptDoc } from '../shared/types.ts'

interface Props {
  script: ScriptDoc | null
  currentTime: number
  onSeek: (time: number) => void
  onClose: () => void
}

export default function SubtitlePanel({ script, currentTime, onSeek, onClose }: Props): JSX.Element {
  const [speaker, setSpeaker] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([])

  const visible = useMemo(() => {
    if (!script) return []
    const needle = query.trim().toLowerCase()
    return script.cues
      .filter((cue) => (speaker === 'all' ? true : cue.speaker === speaker))
      .filter((cue) => (needle ? cue.text.toLowerCase().includes(needle) : true))
      .slice(0, 800)
  }, [script, speaker, query])

  const searching = query.trim().length > 0

  useEffect(() => {
    setCursor(0)
  }, [query, speaker, script?.movieKey])

  useEffect(() => {
    setCursor((value) => Math.min(value, Math.max(0, visible.length - 1)))
  }, [visible.length])

  // Bring the focused search match into view.
  useEffect(() => {
    if (!searching || visible.length === 0) return
    lineRefs.current[cursor]?.scrollIntoView({ block: 'nearest' })
  }, [cursor, searching, visible.length, query, speaker])

  function stepMatch(direction: number): void {
    if (visible.length === 0) return
    setCursor((value) => (value + direction + visible.length) % visible.length)
  }

  const active = script?.cues.find((cue) => currentTime >= cue.start && currentTime <= cue.end)

  return (
    <aside className="script-panel">
      <header className="panel-head">
        <div>
          <span className="eyebrow">Script</span>
          <h3>{script ? `${script.cues.length} lines` : 'No subtitle loaded'}</h3>
        </div>
        <button className="ghost small" onClick={onClose} title="Close script">
          ✕
        </button>
      </header>

      {active && (
        <div className="now-line">
          <span className="now-time">{formatTime(active.start)}</span>
          <span className="now-text">
            {active.speaker ? <b>{active.speaker}: </b> : null}
            {active.text}
          </span>
        </div>
      )}

      <div className="script-filters">
        <select value={speaker} onChange={(event) => setSpeaker(event.target.value)}>
          <option value="all">All speakers</option>
          {script?.characters.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name} ({c.lineCount})
            </option>
          ))}
        </select>
        <input
          type="search"
          placeholder="Search dialogue"
          aria-label="Search dialogue"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              stepMatch(event.shiftKey ? -1 : 1)
            }
          }}
        />
      </div>

      {searching && (
        <div className="script-search-nav">
          <button
            className="ghost small search-prev"
            onClick={() => stepMatch(-1)}
            disabled={visible.length === 0}
            title="Previous match (Shift+Enter)"
            aria-label="Previous match"
          >
            ‹
          </button>
          <span className="search-count">
            {visible.length === 0 ? '0 / 0' : `${cursor + 1} / ${visible.length}`}
          </span>
          <button
            className="ghost small search-next"
            onClick={() => stepMatch(1)}
            disabled={visible.length === 0}
            title="Next match (Enter)"
            aria-label="Next match"
          >
            ›
          </button>
        </div>
      )}

      <div className="script-lines">
        {!script && (
          <p className="muted small panel-empty-inline">
            No subtitle loaded. Add one with + Manual sub or ⇩ Auto sub; the lines, speakers and
            search appear here.
          </p>
        )}
        {script && visible.length === 0 && (
          <p className="muted small panel-empty-inline">No lines match this filter.</p>
        )}
        {visible.map((cue, index) => (
          <button
            key={cue.index}
            ref={(element) => {
              lineRefs.current[index] = element
            }}
            className={`script-line ${currentTime >= cue.start && currentTime <= cue.end ? 'active' : ''} ${
              searching && index === cursor ? 'focused' : ''
            }`}
            onClick={() => onSeek(cue.start)}
            title="Jump to this line"
          >
            <span className="line-time">{formatTime(cue.start)}</span>
            <span className="line-text">
              {cue.speaker ? <b className="line-speaker">{cue.speaker}</b> : null} {cue.text}
            </span>
          </button>
        ))}
      </div>

      {script && (
        <footer className="script-foot">
          {visible.length < script.cues.length
            ? `${visible.length} of ${script.cues.length} lines · `
            : ''}
          {script.attribution} · {script.characters.length} characters
        </footer>
      )}
    </aside>
  )
}
