import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type JSX } from 'react'
import { api, type AppInfo } from './api.ts'
import TitleBar from './components/TitleBar.tsx'
import VideoStage from './components/VideoStage.tsx'
import Controls from './components/Controls.tsx'
import Playlist from './components/Playlist.tsx'
import ChatPanel from './components/ChatPanel.tsx'
import SubtitlePanel from './components/SubtitlePanel.tsx'
import SettingsModal from './components/SettingsModal.tsx'
import HelpModal from './components/HelpModal.tsx'
import SubtitleMatchesModal from './components/SubtitleMatchesModal.tsx'
import SubtitleTimingModal from './components/SubtitleTimingModal.tsx'
import WelcomeModal from './components/WelcomeModal.tsx'
import Toasts, { type Toast } from './components/Toasts.tsx'
import { DEFAULT_SHORTCUTS, normalizeShortcutKey } from './shared/shortcuts.ts'
import type {
  ActiveSubtitleState,
  AppStatus,
  PlaybackState,
  ScriptDoc,
  Settings,
  SubtitleFetchReport,
  SubtitleMode,
  SubtitleSearchResponse
} from './shared/types.ts'

type Modal = 'settings' | 'prompt' | 'help' | null

const VIDEO_EXTENSIONS = ['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.webm', '.wmv', '.flv', '.ts', '.mpg', '.mpeg', '.ogv']
const SUBTITLE_EXTENSIONS = ['.srt', '.vtt', '.ass', '.ssa', '.sub']

function extensionOf(filePath: string): string {
  const dot = filePath.lastIndexOf('.')
  return dot >= 0 ? filePath.slice(dot).toLowerCase() : ''
}

export default function App(): JSX.Element {
  const [state, setState] = useState<PlaybackState | null>(null)
  const [script, setScript] = useState<ScriptDoc | null>(null)
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [report, setReport] = useState<SubtitleFetchReport | null>(null)
  const [subtitle, setSubtitle] = useState<ActiveSubtitleState | null>(null)
  const [subMode, setSubMode] = useState<SubtitleMode>('manual')
  const [progress, setProgress] = useState('')
  const [toasts, setToasts] = useState<Toast[]>([])
  const [modal, setModal] = useState<Modal>(null)
  const [promptText, setPromptText] = useState('')
  const [promptTitle, setPromptTitle] = useState('Character context')
  const [matches, setMatches] = useState<SubtitleSearchResponse | null>(null)
  const [matchesBusyId, setMatchesBusyId] = useState<string | null>(null)
  const [chatOpen, setChatOpen] = useState(true)
  const [focusMovieToken, setFocusMovieToken] = useState(0)
  const [scriptOpen, setScriptOpen] = useState(false)
  const [playlistOpen, setPlaylistOpen] = useState(true)
  const [libraryToken, setLibraryToken] = useState(0)
  const [chatResetToken, setChatResetToken] = useState(0)
  const [timingOpen, setTimingOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [fsHover, setFsHover] = useState(false)
  const [fsPeek, setFsPeek] = useState(false)
  const [dragging, setDragging] = useState(false)
  const toastId = useRef(1)
  const peekTimer = useRef<number | null>(null)
  const dropHandlerRef = useRef<(paths: string[]) => void>(() => undefined)

  const shortcuts = useMemo(
    () => ({ ...DEFAULT_SHORTCUTS, ...(settings?.shortcuts ?? {}) }),
    [settings?.shortcuts]
  )

  // Keys and toasts bring the fullscreen controls back for a short moment.
  const peekControls = useCallback((ms = 1800) => {
    setFsPeek(true)
    if (peekTimer.current) window.clearTimeout(peekTimer.current)
    peekTimer.current = window.setTimeout(() => {
      peekTimer.current = null
      setFsPeek(false)
    }, ms)
  }, [])

  const notify = useCallback(
    (message: string, kind: 'info' | 'error' = 'info') => {
      const id = toastId.current++
      setToasts((prev) => [...prev.slice(-3), { id, message, kind }])
      if (document.body.classList.contains('is-fullscreen')) peekControls(2800)
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id))
      }, kind === 'error' ? 9000 : 4500)
    },
    [peekControls]
  )

  useEffect(() => {
    void api.status().then(setStatus).catch(() => undefined)
    void api.info().then(setInfo).catch(() => undefined)
    void api.getSettings().then(setSettings).catch(() => undefined)
    void api.getSubtitleMode().then(setSubMode).catch(() => undefined)
    void api.activeSubtitle().then(setSubtitle).catch(() => undefined)
    void api
      .getScript()
      .then(setScript)
      .catch(() => undefined)
    // The playback engine starts a moment after the window; keep the status line honest.
    const timer = window.setInterval(() => {
      void api.status().then(setStatus).catch(() => undefined)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const unsubscribe = api.onEvent((event) => {
      switch (event.type) {
        case 'state':
          setState(event.state)
          break
        case 'script':
          setScript(event.doc)
          break
        case 'script-progress':
          setProgress(event.message)
          break
        case 'subtitle':
          setReport(event.report)
          if (!event.report.ok && event.report.message) notify(event.report.message, 'error')
          break
        case 'subtitle-state':
          setSubtitle(event.state)
          break
        case 'subtitle-mode':
          setSubMode(event.mode)
          break
        case 'settings':
          setSettings(event.settings)
          break
        case 'toast':
          notify(event.message)
          break
        case 'error':
          notify(event.message, 'error')
          break
        case 'fullscreen':
          document.body.classList.toggle('is-fullscreen', event.value)
          setFullscreen(event.value)
          if (!event.value) {
            setFsHover(false)
            setFsPeek(false)
            if (peekTimer.current) window.clearTimeout(peekTimer.current)
            peekTimer.current = null
          }
          break
        case 'fullscreen-controls':
          setFsHover(event.value)
          break
        case 'drop':
          dropHandlerRef.current(event.paths)
          break
        case 'chats-cleared':
          setChatResetToken((token) => token + 1)
          break
        case 'library-changed':
          setLibraryToken((token) => token + 1)
          break
      }
    })
    return unsubscribe
  }, [notify])

  // Used by the CSS that keeps toasts away from the fullscreen control bar.
  useEffect(() => {
    document.body.classList.toggle('fs-controls', fullscreen && (fsHover || fsPeek))
  }, [fullscreen, fsHover, fsPeek])

  // The video is a native window on top of the renderer: hide it while a modal
  // covers that area so the dialog stays visible.
  const welcomeOpen = modal === null && matches === null && settings !== null && settings.welcomeSeen === false
  useEffect(() => {
    api.setOverlayVisible(modal === null && matches === null && !timingOpen && !welcomeOpen)
  }, [modal, matches, timingOpen, welcomeOpen])

  const openPath = useCallback(
    async (filePath: string) => {
      try {
        setProgress('Opening…')
        await api.openMedia(filePath)
        setLibraryToken((token) => token + 1)
      } catch (error) {
        notify((error as Error).message.replace(/^Error invoking remote method '.*?':\s*/, ''), 'error')
      } finally {
        setProgress('')
      }
    },
    [notify]
  )

  const pickVideo = useCallback(async () => {
    const filePath = await api.pickVideo()
    if (filePath) await openPath(filePath)
  }, [openPath])

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (event.key === 'Escape' && matches) {
        setMatches(null)
        return
      }
      if (document.querySelector('.modal-backdrop')) {
        if (event.key === 'Escape') {
          setModal(null)
          setMatches(null)
          setTimingOpen(false)
        }
        return
      }
      if (event.key === 'Escape') {
        if (document.body.classList.contains('is-fullscreen')) void api.toggleFullscreen()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
        event.preventDefault()
        void pickVideo()
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      // Any key brings the fullscreen controls back for a short moment.
      if (fullscreen) peekControls()
      const key = normalizeShortcutKey(event.key)
      if (key === shortcuts.help) {
        setModal('help')
        return
      }
      const actions = (Object.keys(shortcuts) as Array<keyof typeof shortcuts>).filter(
        (action) => shortcuts[action] === key
      )
      if (actions.length === 0) return
      for (const action of actions) {
        switch (action) {
          case 'playPause':
            event.preventDefault()
            void api.command('toggle-pause')
            break
          case 'seekBack':
            void api.command('seek-relative', -10)
            break
          case 'seekForward':
            void api.command('seek-relative', 10)
            break
          case 'subEarlier':
            void api.command('sub-delay-nudge', -0.5)
            break
          case 'subLater':
            void api.command('sub-delay-nudge', 0.5)
            break
          case 'fullscreen':
            void api.toggleFullscreen()
            break
          case 'toggleSubtitles':
            void api.command('toggle-sub-visible')
            break
          case 'mute':
            void api.command('toggle-mute')
            break
          case 'toggleChat':
            setChatOpen((open) => !open)
            break
          case 'help':
            setModal('help')
            break
          case 'speedUp':
            void api.command('speed-step', 1)
            break
          case 'speedDown':
            void api.command('speed-step', -1)
            break
          case 'movieChat':
            setChatOpen(true)
            setFocusMovieToken((token) => token + 1)
            break
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickVideo, fullscreen, peekControls, shortcuts, matches])

  const toggleChatLayout = useCallback(async () => {
    const next = (settings?.chatLayout ?? 'side') === 'overlay' ? 'side' : 'overlay'
    try {
      setSettings(await api.saveSettings({ chatLayout: next }))
      notify(next === 'overlay' ? 'Chat floats over the video' : 'Chat docked beside the video')
    } catch (error) {
      notify((error as Error).message, 'error')
    }
  }, [settings?.chatLayout, notify])

  // A different subtitle means a different chat. Ask before the roster is rebuilt.
  const confirmSwitch = useCallback((): boolean => {
    if (!script) return true
    return window.confirm('Switching subtitles will reset the character chat. Continue?')
  }, [script])

  async function handleDropPaths(paths: string[]): Promise<void> {
    for (const filePath of paths) {
      const ext = extensionOf(filePath)
      if (VIDEO_EXTENSIONS.includes(ext)) {
        await openPath(filePath)
        return
      }
      if (SUBTITLE_EXTENSIONS.includes(ext)) {
        if (!confirmSwitch()) return
        try {
          const result = await api.importSubtitle(filePath)
          if (result.ok) notify(result.message)
        } catch (error) {
          notify((error as Error).message.replace(/^Error invoking remote method '.*?':\s*/, ''), 'error')
        }
        return
      }
      notify('Drop a video file or a subtitle file (.srt, .vtt, .ass, .ssa, .sub)', 'error')
    }
  }

  // Drops over the video overlay arrive as an app event; the same handler runs.
  dropHandlerRef.current = (paths) => void handleDropPaths(paths)

  async function handleDrop(event: DragEvent<HTMLDivElement>): Promise<void> {
    event.preventDefault()
    setDragging(false)
    const paths: string[] = []
    for (const file of Array.from(event.dataTransfer.files ?? [])) {
      try {
        const filePath = api.pathForFile(file)
        if (filePath) paths.push(filePath)
      } catch {
        /* skip files without a local path */
      }
    }
    await handleDropPaths(paths)
  }

  const addSubtitleAutomatically = useCallback(async () => {
    if (!confirmSwitch()) return
    try {
      await api.setSubtitleMode('auto')
      const result = await api.fetchSubtitles()
      if (!result.ok) notify(`${result.message} — you can add a subtitle file by hand instead.`, 'error')
      else notify(result.message)
    } catch (error) {
      notify((error as Error).message, 'error')
    }
  }, [confirmSwitch, notify])

  const browseSubtitles = useCallback(async () => {
    try {
      const response = await api.searchSubtitles()
      setMatches(response)
    } catch (error) {
      notify((error as Error).message.replace(/^Error invoking remote method '.*?':\s*/, ''), 'error')
    }
  }, [notify])

  const pickMatch = useCallback(
    async (fileId: number | string) => {
      if (!matches || matchesBusyId !== null) return
      if (!confirmSwitch()) return
      setMatchesBusyId(String(fileId))
      try {
        await api.setSubtitleMode('auto')
        const result = await api.downloadSubtitle(fileId, matches.language)
        if (result.ok) {
          notify(result.message)
          setMatches(null)
        } else {
          notify(result.message, 'error')
        }
      } catch (error) {
        notify((error as Error).message.replace(/^Error invoking remote method '.*?':\s*/, ''), 'error')
      } finally {
        setMatchesBusyId(null)
      }
    },
    [confirmSwitch, matches, matchesBusyId, notify]
  )

  const addSubtitleManually = useCallback(async () => {
    if (!confirmSwitch()) return
    try {
      await api.setSubtitleMode('manual')
      const result = await api.chooseSubtitle()
      if (result.ok) notify(result.message)
    } catch (error) {
      notify((error as Error).message, 'error')
    }
  }, [confirmSwitch, notify])

  const toggleSubtitleMode = useCallback(async () => {
    if (!confirmSwitch()) return
    const next: SubtitleMode = subMode === 'auto' ? 'manual' : 'auto'
    try {
      await api.setSubtitleMode(next)
      notify(next === 'auto' ? 'Subtitle mode: AUTO' : 'Subtitle mode: MANUAL')
      if (next === 'auto') {
        // One fetch only: the main process no longer fetches when the mode changes.
        const result = await api.fetchSubtitles()
        if (!result.ok) notify(`${result.message} — you can add a subtitle file by hand instead.`, 'error')
        else notify(result.message)
      }
    } catch (error) {
      notify((error as Error).message, 'error')
    }
  }, [confirmSwitch, notify, subMode])

  const hasMedia = Boolean(state?.file)
  const mpvMissing = status !== null && !status.mpvPath

  return (
    <div
      className={`app ${dragging ? 'is-dragging' : ''}`}
      onDragOver={(event) => {
        event.preventDefault()
        if (!dragging) setDragging(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false)
      }}
      onDrop={(event) => void handleDrop(event)}
    >
      <TitleBar
        fileName={state?.title || state?.file || ''}
        onOpen={() => void pickVideo()}
        onSettings={() => setModal('settings')}
        onHelp={() => setModal('help')}
        onMinimize={() => void api.minimize()}
        onMaximize={() => void api.maximize()}
        onClose={() => void api.close()}
      />

      <div className={`workspace ${chatOpen ? 'with-chat' : ''} ${scriptOpen ? 'with-script' : ''} ${
        playlistOpen ? 'with-playlist' : ''
      } ${chatOpen && settings?.chatLayout === 'overlay' ? 'chat-overlay-mode' : ''}`}>
        {playlistOpen && (
          <Playlist
            currentPath={state?.file ?? ''}
            refreshToken={libraryToken}
            onOpen={(path) => void openPath(path)}
            onPick={() => void pickVideo()}
            onNotify={notify}
            onClose={() => setPlaylistOpen(false)}
          />
        )}

        <main className="center">
          <VideoStage
            hasMedia={hasMedia}
            report={report}
            progress={progress}
            onOpen={() => void pickVideo()}
            mpvMissing={mpvMissing}
            onShowHelp={() => setModal('help')}
          />
          <Controls
            state={state}
            chatOpen={chatOpen}
            scriptOpen={scriptOpen}
            subtitle={subtitle}
            subtitleMode={subMode}
            onToggleChat={() => setChatOpen((open) => !open)}
            onToggleScript={() => setScriptOpen((open) => !open)}
            onToggleSubtitleMode={() => void toggleSubtitleMode()}
            onFetchSubtitles={() => void addSubtitleAutomatically()}
            onBrowseSubtitles={() => void browseSubtitles()}
            onImportSubtitle={() => void addSubtitleManually()}
            onOpenTiming={() => setTimingOpen(true)}
            fsHidden={fullscreen && !fsHover && !fsPeek}
          />
        </main>

        {scriptOpen && (
          <SubtitlePanel
            script={script}
            currentTime={state?.timePos ?? 0}
            onSeek={(time) => void api.command('seek', time)}
            onClose={() => setScriptOpen(false)}
          />
        )}

        {chatOpen && (
          <ChatPanel
            script={script}
            currentTime={state?.timePos ?? 0}
            resetToken={chatResetToken}
            hasMedia={hasMedia}
            mediaTitle={script?.title || state?.title || state?.file || ''}
            cheapModel={settings?.cheapModel ?? ''}
            layout={settings?.chatLayout ?? 'side'}
            focusMovieToken={focusMovieToken}
            onToggleLayout={() => void toggleChatLayout()}
            onClose={() => setChatOpen(false)}
            onNotify={notify}
            onPreviewPrompt={async (character) => {
              try {
                setPromptTitle('Character context')
                setPromptText(await api.previewPrompt(character))
                setModal('prompt')
              } catch (error) {
                notify((error as Error).message, 'error')
              }
            }}
            onPreviewMoviePrompt={async () => {
              try {
                setPromptTitle('Film context')
                setPromptText(await api.previewMoviePrompt())
                setModal('prompt')
              } catch (error) {
                notify((error as Error).message, 'error')
              }
            }}
            onLoadSubtitleManually={() => void addSubtitleManually()}
            onLoadSubtitleAutomatically={() => void addSubtitleAutomatically()}
          />
        )}
      </div>

      <footer className="statusbar">
        <span>{status?.platform === 'win32' ? 'Windows' : 'Linux'}</span>
        <span className="dot">·</span>
        <button
          className="status-link"
          onClick={() => setModal('help')}
          title={status?.mpvPath ? 'Playback engine is ready' : 'Playback engine is missing — open help for install steps'}
        >
          {status?.mpvPath ? `mpv ready` : 'mpv missing'}
        </button>
        <span className="dot">·</span>
        <button className="status-link" onClick={() => setModal('settings')} title="Open settings to change the language model">
          {status?.providerReady ? 'model connected' : 'no model'}
        </button>
        <span className="dot">·</span>
        <button className="status-link" onClick={() => setModal('settings')} title="Open settings to change OpenSubtitles">
          {status?.opensubtitlesReady ? 'OpenSubtitles ready' : 'no subtitle key'}
        </button>
        <span className="spacer" />
        {script && (
          <span>
            {script.cues.length} lines · {script.characters.length} characters · {script.attribution}
          </span>
        )}
        <span className="dot">·</span>
        <span>v{info?.version ?? '—'}</span>
      </footer>

      {modal === 'settings' && settings && (
        <SettingsModal
          settings={settings}
          info={info}
          status={status}
          onClose={() => setModal(null)}
          onSaved={setSettings}
          onNotify={notify}
          onOpenHelp={() => setModal('help')}
        />
      )}

      {modal === 'help' && (
        <HelpModal onClose={() => setModal(null)} shortcuts={shortcuts} mpvMissing={mpvMissing} />
      )}

      {timingOpen && state && (
        <SubtitleTimingModal delay={Number(state.subDelay ?? 0)} onClose={() => setTimingOpen(false)} onNotify={notify} />
      )}

      {welcomeOpen && settings && (
        <WelcomeModal
          settings={settings}
          onNotify={notify}
          onDone={(saved) => {
            setSettings(saved)
          }}
        />
      )}

      {matches && (
        <SubtitleMatchesModal
          response={matches}
          busyId={matchesBusyId}
          onPick={(fileId) => void pickMatch(fileId)}
          onClose={() => setMatches(null)}
        />
      )}

      {modal === 'prompt' && (
        <div className="modal-backdrop" onMouseDown={() => setModal(null)}>
          <div className="modal prompt" onMouseDown={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <h2>{promptTitle}</h2>
              <button className="ghost small" onClick={() => setModal(null)}>
                ✕
              </button>
            </header>
            <pre>{promptText}</pre>
          </div>
        </div>
      )}

      <Toasts toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((toast) => toast.id !== id))} />
    </div>
  )
}
