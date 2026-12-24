import { useEffect, useState, type JSX } from 'react'
import { api } from '../api.ts'
import { formatTime } from '../lib/format.ts'
import type { ActiveSubtitleState, PlaybackState, SubtitleMode, TrackInfo } from '../shared/types.ts'

interface Props {
  state: PlaybackState | null
  onToggleChat: () => void
  chatOpen: boolean
  onToggleScript: () => void
  scriptOpen: boolean
  subtitle: ActiveSubtitleState | null
  subtitleMode: SubtitleMode
  onToggleSubtitleMode: () => void
  onFetchSubtitles: () => void
  onBrowseSubtitles: () => void
  onImportSubtitle: () => void
  onOpenTiming: () => void
  fsHidden: boolean
}

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]

export default function Controls({
  state,
  onToggleChat,
  chatOpen,
  onToggleScript,
  scriptOpen,
  subtitle,
  subtitleMode,
  onToggleSubtitleMode,
  onFetchSubtitles,
  onBrowseSubtitles,
  onImportSubtitle,
  onOpenTiming,
  fsHidden
}: Props): JSX.Element {
  const autoMode = subtitleMode === 'auto'
  const delay = Number(state?.subDelay ?? 0)
  const delayLabel = `${delay > 0 ? '+' : ''}${delay.toFixed(1)} s`
  const subsHidden = state?.subVisible === false
  const [seeking, setSeeking] = useState<number | null>(null)
  const [volume, setVolume] = useState(100)

  useEffect(() => {
    if (state) setVolume(Math.round(state.volume))
  }, [state?.volume])

  const duration = state?.duration ?? 0
  const position = seeking ?? state?.timePos ?? 0
  const audioTracks = (state?.tracks ?? []).filter((track) => track.type === 'audio')
  const subTracks = (state?.tracks ?? []).filter((track) => track.type === 'sub')

  return (
    <div className={`controls ${fsHidden ? 'fs-hidden' : ''}`}>
      <input
        className="seek"
        type="range"
        min={0}
        max={Math.max(1, duration)}
        step={0.1}
        value={Math.min(position, duration || 1)}
        onChange={(event) => setSeeking(Number(event.target.value))}
        onMouseUp={() => {
          if (seeking !== null) void api.command('seek', seeking)
          setSeeking(null)
        }}
        onKeyUp={() => {
          if (seeking !== null) void api.command('seek', seeking)
          setSeeking(null)
        }}
        aria-label="Seek"
      />

      <div className="controls-row">
        <div className="controls-left">
          <button
            className="play"
            onClick={() => void api.command('toggle-pause')}
            disabled={!state?.file}
            title="Play / pause (Space)"
            aria-label={state?.file && state.playing ? 'Pause' : 'Play'}
          >
            {state?.file && state.playing ? '❚❚' : '▶'}
          </button>
          <button
            className="ghost"
            onClick={() => void api.command('seek-relative', -10)}
            title="Back 10 seconds (←)"
            aria-label="Back 10 seconds"
            disabled={!state?.file}
          >
            ⟲10
          </button>
          <button
            className="ghost"
            onClick={() => void api.command('seek-relative', 10)}
            title="Forward 10 seconds (→)"
            aria-label="Forward 10 seconds"
            disabled={!state?.file}
          >
            10⟳
          </button>

          <span className="time">
            {formatTime(position)} <span className="dim">/ {formatTime(duration)}</span>
          </span>

          <button
            className="ghost timing-btn"
            onClick={onOpenTiming}
            disabled={!state?.file}
            title="Set the subtitle delay with an exact number of seconds (saved for this film)"
          >
            ⏱ {delayLabel}
          </button>

          <div className="volume">
            <button
              className="ghost small"
              onClick={() => void api.command('mute', !state?.muted)}
              title="Mute / unmute (M)"
              aria-label={state?.muted ? 'Unmute' : 'Mute'}
              disabled={!state?.file}
            >
              {state?.muted || volume === 0 ? '🔇' : '🔊'}
            </button>
            <input
              type="range"
              min={0}
              max={130}
              value={volume}
              onChange={(event) => {
                const value = Number(event.target.value)
                setVolume(value)
                void api.command('volume', value)
              }}
              aria-label="Volume"
            />
          </div>
        </div>

        <div className="controls-right">
          <label className="select-group" title="Playback speed">
            <span>Speed</span>
            <select
              value={state?.speed ? String(state.speed) : '1'}
              onChange={(event) => void api.command('speed', Number(event.target.value))}
            >
              {SPEEDS.map((speed) => (
                <option key={speed} value={speed}>
                  {speed}×
                </option>
              ))}
            </select>
          </label>

          <label className="select-group" title="Audio track">
            <span>Audio</span>
            <select
              value={state?.audioId ?? 0}
              onChange={(event) => void api.command('audio-track', Number(event.target.value))}
            >
              {audioTracks.length === 0 && <option value={0}>—</option>}
              {audioTracks.map((track: TrackInfo) => (
                <option key={track.id} value={track.id}>
                  {track.title || track.lang || `Track ${track.id}`}
                </option>
              ))}
            </select>
          </label>

          <label className="select-group" title="Subtitle track (mpv shows two tracks when both are loaded)">
            <span>Subs</span>
            <select
              value={state?.subId ?? 0}
              onChange={(event) => void api.command('sub-track', Number(event.target.value))}
            >
              <option value={0}>Off</option>
              {subTracks.map((track) => (
                <option key={track.id} value={track.id}>
                  {track.title || track.lang || `Sub ${track.id}`}
                </option>
              ))}
            </select>
          </label>

          <button
            className={`sub-mode-pill ${autoMode ? 'auto' : 'manual'}`}
            onClick={onToggleSubtitleMode}
            title={
              autoMode
                ? 'Subtitle mode: AUTO (OpenSubtitles). Click to switch to MANUAL.'
                : 'Subtitle mode: MANUAL (local file). Click to switch to AUTO.'
            }
          >
            {autoMode ? 'SUB: AUTO' : 'SUB: MANUAL'}
          </button>

          <button
            className={`sub-vis-pill ${subsHidden ? 'hidden' : 'shown'}`}
            onClick={() => void api.command('toggle-sub-visible')}
            disabled={!state?.file}
            title={
              subsHidden
                ? 'Subtitles are hidden on the video (H). The AI still uses them for characters and chat. Click to show.'
                : 'Subtitles are shown on the video (H). Click to hide them; the AI still uses them.'
            }
          >
            {subsHidden ? 'SUB: HIDDEN' : 'SUB: SHOWN'}
          </button>

          {subtitle && (
            <span className="sub-active-name" title={subtitle.path}>
              {subtitle.fileName}
            </span>
          )}

          <button
            className="ghost"
            onClick={onBrowseSubtitles}
            title="Search OpenSubtitles and pick a match (shows year and language)"
            disabled={!state?.file}
          >
            ⌕ Matches
          </button>

          <button
            className="ghost"
            onClick={onFetchSubtitles}
            title="Add a subtitle automatically from OpenSubtitles"
            disabled={!state?.file}
          >
            ⇩ Auto sub
          </button>

          <button
            className="ghost"
            onClick={onImportSubtitle}
            title="Add a subtitle file by hand (.srt .vtt .ass .sub)"
            disabled={!state?.file}
          >
            ＋ Manual sub
          </button>

          {state?.secondarySubtitle ? (
            <button
              className="ghost active dual-pill"
              onClick={() => void api.clearSecondarySubtitle()}
              title={`Second subtitle: ${state.secondarySubtitle} (shown above the first). Click to remove.`}
            >
              ⇆ Dual: ON
            </button>
          ) : (
            <button
              className="ghost dual-btn"
              onClick={() => void api.chooseSecondarySubtitle()}
              disabled={!state?.file}
              title="Load a second subtitle and show it above the first (two languages at once)"
            >
              ⇆ Second sub
            </button>
          )}

          <button
            className="ghost"
            onClick={() => void api.command('screenshot')}
            disabled={!state?.file}
            title="Save a screenshot"
          >
            ⧉ Snap
          </button>

          <button
            className={`ghost ${state?.fullscreen ? 'active' : ''}`}
            onClick={() => void api.toggleFullscreen()}
            title="Fullscreen (F) · Esc exits"
          >
            ⛶ {state?.fullscreen ? 'Exit' : 'Fullscreen'}
          </button>

          <button
            className={`ghost ${scriptOpen ? 'active' : ''}`}
            onClick={onToggleScript}
            title="Script and subtitles"
          >
            ¶ Script
          </button>

          <button className={`ghost chat-toggle ${chatOpen ? 'active' : ''}`} onClick={onToggleChat}>
            ✦ Chat
          </button>
        </div>
      </div>
    </div>
  )
}
