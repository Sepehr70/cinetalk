import { useEffect, useRef, useState, type JSX } from 'react'
import { api } from '../api.ts'
import { MPV_MISSING_MESSAGE } from '../shared/mpv.ts'
import type { SubtitleFetchReport } from '../shared/types.ts'

interface Props {
  hasMedia: boolean
  report: SubtitleFetchReport | null
  progress: string
  onOpen: () => void
  mpvMissing?: boolean
  onShowHelp?: () => void
}

/**
 * The video is drawn by mpv into a native child window that sits exactly over
 * this element. We only publish its pixel rectangle to the main process, and
 * the controls live outside it so nothing overlaps the video surface.
 */
export default function VideoStage({
  hasMedia,
  report,
  progress,
  onOpen,
  mpvMissing,
  onShowHelp
}: Props): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const publish = (): void => {
      const rect = element.getBoundingClientRect()
      setSize({ width: Math.round(rect.width), height: Math.round(rect.height) })
      api.setVideoBounds({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height
      })
    }
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(element)
    window.addEventListener('resize', publish)
    const timer = window.setInterval(publish, 700)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', publish)
      window.clearInterval(timer)
    }
  }, [])

  return (
    <div className="video-stage" ref={ref}>
      {mpvMissing && (
        <div className="mpv-banner" role="alert">
          <span>{MPV_MISSING_MESSAGE}</span>
          {onShowHelp && (
            <button className="secondary" onClick={onShowHelp}>
              How to install mpv
            </button>
          )}
        </div>
      )}

      {!hasMedia && (
        <div className="stage-empty">
          <div className="stage-glyph">▶</div>
          <h2>Open a film to begin</h2>
          <ol className="steps">
            <li>
              <b>Open a video</b> with <kbd>Ctrl</kbd>+<kbd>O</kbd> or the button below.
            </li>
            <li>
              <b>Add subtitles.</b> Pick a file by hand (default) or let Auto find one online.
            </li>
            <li>
              <b>Talk to the characters.</b> They know only what you have watched so far.
            </li>
          </ol>
          <button className="primary" onClick={onOpen}>
            Choose a video file
          </button>
          <p className="stage-keys">
            <kbd>Space</kbd> play · <kbd>F</kbd> fullscreen · <kbd>H</kbd> hide subtitles ·{' '}
            <kbd>?</kbd> help
          </p>
        </div>
      )}

      {hasMedia && (
        <div className="stage-badges">
          {report && (
            <span className={`badge ${report.ok ? 'ok' : 'warn'}`} title={report.message}>
              {report.ok ? `subs · ${report.language.toUpperCase()}` : 'no subtitles'}
            </span>
          )}
          {progress && <span className="badge soft">{progress}</span>}
        </div>
      )}

      <div className="stage-hint">Click to play · Space play/pause · F fullscreen · H hide subs · ? help</div>

      <div className="stage-size" data-size={`${size.width}×${size.height}`} />
    </div>
  )
}
