import { app, BrowserWindow, clipboard, dialog, ipcMain, screen, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'

import type {
  ActiveSubtitleState,
  AppEvent,
  AppStatus,
  BackupResult,
  ChatMessage,
  CopyLogResult,
  LibraryFolderResult,
  MediaInfo,
  MovieCandidate,
  MovieFacts,
  MovieSendOptions,
  PlaybackState,
  ScriptDoc,
  SecondarySubtitleResult,
  Settings,
  SubtitleFetchReport,
  SubtitleMode,
  SubtitleSearchResponse,
  SubtitleSearchResult,
  TrackInfo,
  VideoBounds,
  WindowState
} from '../../src/shared/types.ts'
import { ActiveSubtitle } from './subtitles/active.ts'
import { MpvClient } from './mpv.ts'
import { SettingsStore, normalizeWindowState } from './settings.ts'
import { Store } from './store.ts'
import { SubtitleService } from './subtitles/service.ts'
import { buildScript } from './script/index.ts'
import { ChatService } from './chat/service.ts'
import { validateProvider } from './llm/registry.ts'
import { describeMedia, isVideoFile, videoFilters } from './media.ts'
import { parseSubtitles } from './subtitles/srt.ts'
import { buildSystemPrompt } from './chat/prompt.ts'
import { isCursorInBottomZone, shouldShowControls } from './fullscreen.ts'
import { UsageTracker } from './usage.ts'
import { ErrorLog } from './log.ts'
import { MPV_MISSING_MESSAGE } from '../../src/shared/mpv.ts'
import { SCENE_QUESTION } from '../../src/shared/chat.ts'
import { fetchMovieFacts, searchMovieTitles } from './ratings/index.ts'
import { formatTime } from '../../src/lib/format.ts'

// Chromium composes with DirectComposition on Windows, which paints over
// native child windows. mpv draws into a child window of our overlay, so the
// picture stayed black while the sound played. GDI composition keeps it visible.
app.commandLine.appendSwitch('disable-direct-composition')
// DirectComposition also needs the GPU compositor off, or the UI turns white.
app.disableHardwareAcceleration()

const dataDirEnv = process.env.CINETALK_DATA_DIR ?? process.env.PERSONAPLAY_DATA_DIR
if (!app.isPackaged && !dataDirEnv) {
  process.env.CINETALK_DATA_DIR = path.join(app.getAppPath(), '.devdata')
}

// Keep every byte of app state (database, cache, Chromium profile) in one
// folder when the user picks one, so nothing lands outside it.
const activeDataDir = process.env.CINETALK_DATA_DIR ?? process.env.PERSONAPLAY_DATA_DIR
if (activeDataDir) {
  app.setPath('userData', path.join(path.resolve(activeDataDir), 'electron'))
}

const isDev = !app.isPackaged
let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let mpv: MpvClient | null = null
let mpvReady: Promise<void> | null = null
let settingsStore: SettingsStore
let store: Store
let subtitles: SubtitleService
let chat: ChatService
let activeSubtitle: ActiveSubtitle
let usage: UsageTracker
const errorLog = new ErrorLog()
/** Search results from the last subtitle match list, for download labels. */
let lastSearchResults: SubtitleSearchResult[] = []
let lastPositionSaveAt = 0

let currentMedia: MediaInfo | null = null
let currentScript: ScriptDoc | null = null
/** Mode chosen in this session. Null means "use the saved default". */
let sessionMode: SubtitleMode | null = null
let videoBounds: VideoBounds = { x: 0, y: 0, width: 960, height: 540 }
let overlayVisible = true
let isFullscreenMode = false
let fullscreenCursorTimer: NodeJS.Timeout | null = null
let fullscreenControlsVisible = false
let fullscreenCursorMoveAt = 0
let fullscreenCursorPoint = { x: 0, y: 0 }
/** Second subtitle shown above the first (dual subtitles), when loaded. */
let secondarySubtitlePath: string | null = null
let secondarySubtitleId: number | null = null
const MOVIE_FACTS_TTL_MS = 7 * 24 * 60 * 60 * 1000
let windowSaveTimer: NodeJS.Timeout | null = null

const SPEED_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
const SUBTITLE_EXTENSIONS = ['.srt', '.vtt', '.ass', '.ssa', '.sub']

/** Subtitles stay loaded for the AI even when hidden on the video. */
let subtitleVisible = true
let broadcastTimer: NodeJS.Timeout | null = null

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
  app.whenReady().then(bootstrap)
}

app.on('window-all-closed', () => {
  mpv?.dispose()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  saveCurrentPosition()
  mpv?.dispose()
})

async function bootstrap(): Promise<void> {
  settingsStore = new SettingsStore()
  usage = new UsageTracker(settingsStore.dataDir)
  store = new Store(settingsStore.dataDir)
  subtitles = new SubtitleService({
    cacheDir: settingsStore.cacheDir,
    getSettings: () => settingsStore.get(),
    log: (message) => console.log('[subtitles]', message)
  })
  chat = new ChatService(store, () => settingsStore.get().provider)
  activeSubtitle = new ActiveSubtitle()

  // Register IPC before any window loads so the renderer's first calls succeed.
  registerIpc()
  createMainWindow()
  await createOverlayWindow()
  // Windows and IPC come first; mpv takes a moment to boot and connect.
  startMpv()
}

function savedWindowBounds(state: WindowState): { width: number; height: number; x?: number; y?: number } {
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.min(state.width, area.width)
  const height = Math.min(state.height, area.height)
  let { x, y } = state
  // Drop a saved position that is no longer on a connected screen.
  if (
    x === undefined ||
    y === undefined ||
    x + width < area.x + 100 ||
    y + height < area.y + 100 ||
    x > area.x + area.width - 100 ||
    y > area.y + area.height - 100
  ) {
    x = undefined
    y = undefined
  }
  return {
    width: Math.max(1080, width),
    height: Math.max(660, height),
    ...(x !== undefined && y !== undefined ? { x, y } : {})
  }
}

/** Saves the window size, position and modes for the next start. */
function saveWindowState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const maximized = mainWindow.isMaximized()
  const fullscreen = mainWindow.isFullScreen()
  const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds()
  const next: WindowState = {
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    maximized,
    fullscreen
  }
  const current = settingsStore.get().windowState
  if (JSON.stringify(current) === JSON.stringify(next)) return
  settingsStore.save({ windowState: next })
}

function scheduleWindowSave(): void {
  if (windowSaveTimer) clearTimeout(windowSaveTimer)
  windowSaveTimer = setTimeout(() => {
    windowSaveTimer = null
    saveWindowState()
  }, 500)
}

function createMainWindow(): void {
  const savedWindow = settingsStore.get().windowState
  mainWindow = new BrowserWindow({
    ...savedWindowBounds(savedWindow),
    minWidth: 1080,
    minHeight: 660,
    show: false,
    frame: false,
    backgroundColor: '#08080b',
    title: 'CineTalk',
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    // Restore the last window modes. A probe or first start has defaults.
    if (savedWindow.maximized) mainWindow?.maximize()
    if (savedWindow.fullscreen) mainWindow?.setFullScreen(true)
  })

  // Dev helper: CINETALK_OPEN=<video> opens a file right after start-up.
  const startupFile = process.env.CINETALK_OPEN ?? process.env.PERSONAPLAY_OPEN
  if (startupFile) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        openMedia(startupFile).catch((error) =>
          emit({ type: 'error', message: (error as Error).message })
        )
      }, 600)
    })
  }

  // Dev helper: CINETALK_CAPTURE=<file.png> saves a UI screenshot and quits.
  const capturePath = process.env.CINETALK_CAPTURE ?? process.env.PERSONAPLAY_CAPTURE
  if (capturePath) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const image = await mainWindow!.webContents.capturePage()
          fs.mkdirSync(path.dirname(capturePath), { recursive: true })
          fs.writeFileSync(capturePath, image.toPNG())
          console.log(`[capture] saved ${capturePath}`)
        } catch (error) {
          console.error('[capture] failed', error)
        }
        app.quit()
      }, 6000)
    })
  }

  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    // The dev server may still be binding when Electron starts: retry.
    const devUrl = process.env.ELECTRON_RENDERER_URL
    let attempts = 0
    const loadDev = (): void => {
      mainWindow?.loadURL(devUrl).catch(() => {
        if (attempts++ < 30) setTimeout(loadDev, 300)
      })
    }
    loadDev()
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  const reapply = (): void => applyOverlayBounds()
  mainWindow.on('resize', () => {
    reapply()
    scheduleWindowSave()
  })
  mainWindow.on('move', () => {
    reapply()
    scheduleWindowSave()
  })
  mainWindow.on('maximize', () => {
    reapply()
    scheduleWindowSave()
  })
  mainWindow.on('unmaximize', () => {
    reapply()
    scheduleWindowSave()
  })
  mainWindow.on('enter-full-screen', () => {
    isFullscreenMode = true
    reapply()
    startFullscreenCursorWatch()
    emit({ type: 'fullscreen', value: true })
    scheduleBroadcast()
    scheduleWindowSave()
  })
  mainWindow.on('leave-full-screen', () => {
    isFullscreenMode = false
    const wasVisible = fullscreenControlsVisible
    stopFullscreenCursorWatch()
    if (wasVisible) emit({ type: 'fullscreen-controls', value: false })
    reapply()
    emit({ type: 'fullscreen', value: false })
    scheduleBroadcast()
    scheduleWindowSave()
  })
  mainWindow.on('close', () => {
    if (windowSaveTimer) {
      clearTimeout(windowSaveTimer)
      windowSaveTimer = null
    }
    saveWindowState()
  })
  mainWindow.on('closed', () => {
    stopFullscreenCursorWatch()
    mainWindow = null
  })
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
}

async function createOverlayWindow(): Promise<void> {
  overlayWindow = new BrowserWindow({
    parent: mainWindow ?? undefined,
    frame: false,
    resizable: false,
    movable: false,
    show: false,
    skipTaskbar: true,
    backgroundColor: '#000000',
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/overlay.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  await overlayWindow.loadURL(
    'data:text/html;charset=utf-8,' +
      encodeURIComponent(
        '<!doctype html><html><body style="margin:0;background:#000;overflow:hidden"></body></html>'
      )
  )
}

function startMpv(): void {
  const exe = findMpvBinary()
  if (!exe) {
    emit({ type: 'error', message: MPV_MISSING_MESSAGE })
    emit({ type: 'toast', message: 'mpv was not found — open Help (?) for install steps' })
    return
  }
  const wid = overlayWindow ? windowHandle(overlayWindow) : undefined
  mpv = new MpvClient(exe, { wid })
  mpv.on('property', () => scheduleBroadcast())
  mpv.on('mpv-event', (event: string) => {
    if (event === 'file-loaded') applyOverlayBounds()
  })
  mpv.on('exit', (code: number) => emit({ type: 'error', message: `Playback engine stopped (code ${code})` }))
  mpv.on('log', (line: string) => console.log('[mpv]', line))
  mpvReady = mpv
    .start()
    .then(() => {
      applyPlayerStyle()
      emit({ type: 'toast', message: 'Playback engine ready' })
    })
    .catch((error: Error) => {
      mpv = null
      emit({ type: 'error', message: `Playback engine failed to start: ${error.message}` })
    })
}

function findMpvBinary(): string | null {
  const candidates = app.isPackaged
    ? [
        process.platform === 'win32'
          ? path.join(process.resourcesPath, 'mpv', 'mpv.exe')
          : path.join(process.resourcesPath, 'mpv', 'mpv'),
        process.platform === 'win32'
          ? path.join(path.dirname(app.getPath('exe')), 'mpv', 'mpv.exe')
          : path.join(path.dirname(app.getPath('exe')), 'mpv', 'mpv')
      ]
    : [
        process.platform === 'win32'
          ? path.join(app.getAppPath(), 'vendor', 'mpv', 'mpv.exe')
          : path.join(app.getAppPath(), 'vendor', 'mpv', 'mpv')
      ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return process.platform === 'linux' ? 'mpv' : null
}

function windowHandle(win: BrowserWindow): string | undefined {
  try {
    const handle = win.getNativeWindowHandle()
    if (!handle || handle.length < 4) return undefined
    if (process.platform === 'win32') {
      if (handle.length >= 8) return handle.readBigUInt64LE(0).toString()
      return String(handle.readUInt32LE(0))
    }
    return String(handle.readUInt32LE(0))
  } catch {
    return undefined
  }
}

function iconPath(): string {
  return path.join(app.getAppPath(), 'build', 'icon.png')
}

function applyOverlayBounds(): void {
  if (!overlayWindow || !mainWindow) return
  const content = mainWindow.getContentBounds()
  // The renderer publishes the video-stage rectangle in both windowed and
  // fullscreen mode, so the controls bar stays visible below the picture.
  const bounds = {
    x: content.x + Math.round(videoBounds.x),
    y: content.y + Math.round(videoBounds.y),
    width: Math.max(16, Math.round(videoBounds.width)),
    height: Math.max(16, Math.round(videoBounds.height))
  }
  overlayWindow.setBounds(bounds)

  const shouldShow = Boolean(currentMedia) && overlayVisible
  if (shouldShow && !overlayWindow.isVisible()) overlayWindow.showInactive()
  if (!shouldShow && overlayWindow.isVisible()) overlayWindow.hide()
}

/**
 * In fullscreen the controls appear when the cursor moves into the bottom 100
 * px strip. They stay while the cursor rests on the bar and hide when it moves
 * away from the bar.
 */
function startFullscreenCursorWatch(): void {
  stopFullscreenCursorWatch()
  fullscreenCursorPoint = screen.getCursorScreenPoint()
  fullscreenCursorMoveAt = 0
  fullscreenCursorTimer = setInterval(() => {
    if (!mainWindow || !isFullscreenMode) return
    const point = screen.getCursorScreenPoint()
    const bounds = mainWindow.getContentBounds()
    // In fullscreen the space below the video is the controls bar. When the
    // bar is hidden the stage fills the window and this height is zero.
    const barHeight = Math.max(0, Math.round(bounds.height - videoBounds.height))
    if (point.x !== fullscreenCursorPoint.x || point.y !== fullscreenCursorPoint.y) {
      fullscreenCursorPoint = point
      if (isCursorInBottomZone(point, bounds)) fullscreenCursorMoveAt = Date.now()
    }
    const visible = shouldShowControls(point, bounds, fullscreenCursorMoveAt, Date.now(), {
      visible: fullscreenControlsVisible,
      barHeight
    })
    if (visible === fullscreenControlsVisible) return
    fullscreenControlsVisible = visible
    emit({ type: 'fullscreen-controls', value: visible })
  }, 100)
}

function stopFullscreenCursorWatch(): void {
  if (fullscreenCursorTimer) clearInterval(fullscreenCursorTimer)
  fullscreenCursorTimer = null
  fullscreenControlsVisible = false
}

function scheduleBroadcast(): void {
  if (broadcastTimer) return
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null
    if (!mpv) return
    saveCurrentPositionThrottled()
    emit({ type: 'state', state: currentState() })
  }, 120)
}

/** Writes the playback position to the library, at most every 5 seconds. */
function saveCurrentPositionThrottled(): void {
  if (!currentMedia || !mpv) return
  const now = Date.now()
  if (now - lastPositionSaveAt < 5000) return
  lastPositionSaveAt = now
  const position = mpv.getProperty<number>('time-pos')
  if (typeof position === 'number' && Number.isFinite(position) && position > 0) {
    store.savePosition(currentMedia.hashShort, position)
  }
}

function saveCurrentPosition(): void {
  if (!currentMedia || !mpv || !store) return
  const position = mpv.getProperty<number>('time-pos')
  if (typeof position === 'number' && Number.isFinite(position) && position > 0) {
    store.savePosition(currentMedia.hashShort, position)
  }
}

/** mpv state plus what we know from the open file, so the UI never loses the path. */
function currentState(): PlaybackState {
  const state = mpv!.snapshot()
  if (currentMedia) {
    if (!state.file) state.file = currentMedia.path
    if (!state.duration) state.duration = currentMedia.duration
    if (!state.title) state.title = currentMedia.fileName
  }
  state.fullscreen = isFullscreenMode
  state.secondarySubtitle = secondarySubtitlePath ? path.basename(secondarySubtitlePath) : ''
  return state
}

function emit(event: AppEvent): void {
  if (event.type === 'error') {
    console.error('[app]', event.message)
    errorLog.add(event.message)
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (win === overlayWindow) continue
    win.webContents.send('app:event', event)
  }
}

/** Cold starts can receive the startup file before mpv has been launched. */
async function waitForMpv(): Promise<void> {
  for (let i = 0; i < 150 && !mpvReady; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  await mpvReady?.catch(() => undefined)
}

// ---------------------------------------------------------------------------
// Media pipeline
// ---------------------------------------------------------------------------

/** Session mode wins; otherwise the saved default applies. */
function currentMode(): SubtitleMode {
  return sessionMode ?? settingsStore.get().subtitleMode
}

async function openMedia(filePath: string): Promise<void> {
  await waitForMpv()
  if (!mpv) throw new Error('Playback engine is not running')
  if (!fs.existsSync(filePath)) throw new Error(`File not found: ${filePath}`)

  // Remember where the viewer stopped before another film replaces it.
  saveCurrentPosition()
  lastPositionSaveAt = 0
  lastSearchResults = []
  currentMedia = describeMedia(filePath)
  const previousEntry = store.library().find((entry) => entry.movie_key === currentMedia!.hashShort)
  currentScript = null
  sessionMode = null
  secondarySubtitlePath = null
  secondarySubtitleId = null
  activeSubtitle.clear()
  emit({ type: 'script', doc: null })
  emit({ type: 'subtitle-state', state: null })
  emit({ type: 'toast', message: `Opening ${currentMedia.fileName}` })

  overlayVisible = true
  applyOverlayBounds()
  await mpv.load(filePath)
  await waitForEvent('file-loaded', 15000).catch(() => undefined)

  const state = currentState()
  currentMedia.duration = state.duration
  store.touchLibrary({
    movie_key: currentMedia.hashShort,
    path: filePath,
    title: currentMedia.title,
    year: currentMedia.year,
    position: 0
  })

  // Resume where this film stopped last time, when it is not at the very end.
  const resumeAt = previousEntry?.position ?? 0
  if (resumeAt > 10 && (state.duration <= 0 || resumeAt < state.duration - 10)) {
    try {
      await mpv.command('seek', resumeAt, 'absolute')
      emit({ type: 'toast', message: `Resumed at ${formatTime(resumeAt)}` })
    } catch {
      /* resume is a convenience, never a reason to fail the open */
    }
  }
  emit({ type: 'state', state: currentState() })
  scheduleBroadcast()

  const mode = currentMode()
  emit({ type: 'subtitle-mode', mode })

  // Re-attach the subtitle this film used last time, without asking again.
  const binding = store.getBinding(currentMedia.hashShort)
  if (binding && fs.existsSync(binding.subtitle_path)) {
    try {
      await loadSubtitleFile(binding.subtitle_path, binding.source, binding.language)
      return
    } catch (error) {
      emit({ type: 'error', message: `Could not re-attach the saved subtitle: ${(error as Error).message}` })
    }
  }

  if (mode === 'auto') {
    await autoSubtitles()
    return
  }
  emit({
    type: 'toast',
    message:
      mode === 'manual'
        ? 'Manual subtitle mode: load a subtitle file for this film'
        : 'No subtitle loaded yet. Use + Manual sub for a file, or ⇩ Auto sub to search online.'
  })
}

async function autoSubtitles(): Promise<void> {
  if (!currentMedia || !mpv) return
  const report = await subtitles.fetchForMovie(currentMedia)
  emit({ type: 'subtitle', report })
  if (!report.ok || !report.path) return
  try {
    await loadSubtitleFile(report.path, report.source === 'cache' ? 'cache' : 'auto', report.language)
  } catch (error) {
    emit({ type: 'error', message: `Subtitle could not be opened: ${(error as Error).message}` })
  }
}

/**
 * The only way a subtitle enters the app: manual pick, auto fetch or cache.
 * It sets the active subtitle, attaches it to mpv, remembers it for this film
 * and rebuilds the character script from exactly that text.
 */
async function loadSubtitleFile(
  filePath: string,
  source: 'manual' | 'auto' | 'cache',
  language?: string
): Promise<SubtitleFetchReport> {
  if (!currentMedia) throw new Error('Open a video first')
  const lang = language || settingsStore.get().opensubtitles.language || 'en'
  const loaded = activeSubtitle.load({
    movieKey: currentMedia.hashShort,
    filePath,
    source,
    language: lang
  })

  // A new primary subtitle starts a new pairing; the old second subtitle is removed.
  await removeSecondaryTrack()

  // Keep the timing offset this film already had saved.
  const savedDelay = store.getBinding(currentMedia.hashShort)?.sub_delay ?? 0
  await attachSubtitle(loaded.path, lang, savedDelay)
  store.bindSubtitle({
    movie_key: currentMedia.hashShort,
    subtitle_path: loaded.path,
    subtitle_hash: loaded.subtitleHash,
    source,
    language: lang,
    sub_delay: savedDelay
  })

  const report: SubtitleFetchReport = {
    ok: true,
    source: source === 'manual' ? 'local' : source === 'cache' ? 'cache' : 'opensubtitles',
    language: lang,
    path: loaded.path,
    message: `${loaded.cues.length} cues from ${loaded.fileName}`
  }
  emit({ type: 'subtitle', report })
  emit({ type: 'subtitle-state', state: activeSubtitle.state() })
  await prepareScript()
  return report
}

/** Applies saved subtitle appearance settings to mpv. */
function applyPlayerStyle(): void {
  if (!mpv) return
  const settings = settingsStore.get()
  const size = settings.subtitleSize ?? 100
  // mpv default sub-font-size is 55.
  const fontSize = Math.round((55 * size) / 100)
  const borderSize = settings.subtitleBorder === 'thick' ? 5 : settings.subtitleBorder === 'none' ? 0 : 3
  const position = settings.subtitlePosition === 'top' ? 8 : 100
  void mpv.setProperty('sub-font-size', fontSize).catch(() => undefined)
  void mpv.setProperty('sub-color', settings.subtitleColor || '#FFFFFF').catch(() => undefined)
  void mpv.setProperty('sub-border-size', borderSize).catch(() => undefined)
  void mpv.setProperty('sub-pos', position).catch(() => undefined)
}

async function attachSubtitle(filePath: string, language: string, delay = 0): Promise<void> {
  if (!mpv) return
  try {
    await mpv.command('sub-add', filePath, 'select', path.basename(filePath), language)
    await mpv.setProperty('sub-visibility', subtitleVisible)
    await mpv.setProperty('sub-delay', delay)
  } catch (error) {
    emit({ type: 'error', message: `Could not attach subtitle: ${(error as Error).message}` })
  }
}

/** Forgets the second subtitle and removes its track from mpv. */
async function removeSecondaryTrack(): Promise<void> {
  if (mpv) {
    try {
      await mpv.setProperty('secondary-sid', 'no')
    } catch {
      /* no secondary track */
    }
    if (secondarySubtitleId !== null) {
      try {
        await mpv.command('sub-remove', secondarySubtitleId)
      } catch {
        /* track is already gone */
      }
    }
  }
  secondarySubtitlePath = null
  secondarySubtitleId = null
}

/** Adds a second subtitle track and shows it above the primary one. */
async function setSecondarySubtitle(filePath: string): Promise<SecondarySubtitleResult> {
  await waitForMpv()
  if (!currentMedia || !mpv) throw new Error('Open a video first')
  if (!filePath || !fs.existsSync(filePath)) throw new Error('Subtitle file not found')
  const ext = path.extname(filePath).toLowerCase()
  if (!SUBTITLE_EXTENSIONS.includes(ext)) {
    throw new Error('Choose a .srt, .vtt, .ass, .ssa or .sub subtitle file')
  }
  await removeSecondaryTrack()
  const language = settingsStore.get().opensubtitles.language || 'en'
  const listTracks = async (): Promise<TrackInfo[]> =>
    ((await mpv!.command('get_property', 'track-list')) as TrackInfo[] | null) ?? []
  const before = await listTracks()
  // flags 'auto' adds the track without changing the main subtitle selection.
  await mpv.command('sub-add', filePath, 'auto', path.basename(filePath), language)
  const after = await listTracks()
  const added = after.find((track) => track.type === 'sub' && !before.some((old) => old.id === track.id))
  if (!added) throw new Error('The second subtitle could not be added')
  await mpv.setProperty('secondary-sid', added.id)
  secondarySubtitlePath = filePath
  secondarySubtitleId = added.id
  scheduleBroadcast()
  const message = `Second subtitle: ${path.basename(filePath)} (shown above the first)`
  emit({ type: 'toast', message })
  return { ok: true, fileName: path.basename(filePath), message }
}

async function clearSecondarySubtitle(): Promise<SecondarySubtitleResult> {
  const had = secondarySubtitlePath !== null
  await removeSecondaryTrack()
  scheduleBroadcast()
  if (had) emit({ type: 'toast', message: 'Second subtitle removed' })
  return { ok: true, message: had ? 'Second subtitle removed' : 'No second subtitle loaded' }
}

async function prepareScript(): Promise<void> {
  if (!currentMedia) return
  const active = activeSubtitle.get()
  if (!active) return
  const settings = settingsStore.get()
  const key = `${currentMedia.hashShort}::${active.subtitleHash}`
  const cached = store.getScript(key)
  if (cached) {
    currentScript = cached
    emit({ type: 'script', doc: cached })
    emit({ type: 'toast', message: `Loaded ${cached.characters.length} characters from the local database` })
    return
  }

  try {
    const doc = await buildScript({
      media: currentMedia,
      subtitlePath: active.path,
      subtitleText: active.text,
      subtitleHash: active.subtitleHash,
      language: active.language,
      provider: settings.provider.model ? settings.provider : null,
      onProgress: (message) => emit({ type: 'script-progress', message })
    })
    currentScript = doc
    store.saveScript(doc, key)
    usage.record('script', active.text, '')
    emit({ type: 'script', doc })
    emit({
      type: 'toast',
      message: `Script ready: ${doc.cues.length} lines, ${doc.characters.length} characters`
    })
  } catch (error) {
    emit({ type: 'error', message: `Script parsing failed: ${(error as Error).message}` })
  }
}

/** Switches the source for this session only; the saved default is untouched. */
async function setSubtitleMode(mode: SubtitleMode): Promise<SubtitleMode> {
  sessionMode = mode
  emit({ type: 'subtitle-mode', mode })
  return mode
}

function waitForEvent(name: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!mpv) return reject(new Error('mpv not ready'))
    const timer = setTimeout(() => {
      mpv?.off('mpv-event', handler)
      reject(new Error(`Timeout waiting for ${name}`))
    }, timeoutMs)
    const handler = (event: string): void => {
      if (event !== name) return
      clearTimeout(timer)
      mpv?.off('mpv-event', handler)
      resolve()
    }
    mpv.on('mpv-event', handler)
  })
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function registerIpc(): void {
  handle('app:status', (): AppStatus => ({
    mpvPath: mpv?.playerPath ?? '',
    dataDir: settingsStore.dataDir,
    providerReady: Boolean(settingsStore.get().provider.model && (settingsStore.get().provider.kind === 'ollama' || settingsStore.get().provider.apiKey)),
    opensubtitlesReady: Boolean(settingsStore.get().opensubtitles.apiKey),
    platform: process.platform
  }))

  handle('dialog:openVideo', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open a video',
      properties: ['openFile'],
      filters: videoFilters
    })
    return result.canceled ? null : result.filePaths[0]
  })

  handle('dialog:openSubtitle', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open a subtitle',
      properties: ['openFile'],
      filters: [{ name: 'Subtitle', extensions: ['srt', 'vtt', 'ass', 'ssa', 'sub'] }]
    })
    return result.canceled ? null : result.filePaths[0]
  })

  handle('media:open', async (_event, filePath: string) => {
    await openMedia(filePath)
    return true
  })

  handle('playback:command', async (_event, command: string, value?: unknown) => {
    if (!mpv) throw new Error('Playback engine is not running')
    switch (command) {
      case 'toggle-pause':
        await mpv.command('cycle', 'pause')
        break
      case 'play':
        await mpv.setProperty('pause', false)
        break
      case 'seek':
        await mpv.command('seek', Number(value), 'absolute')
        break
      case 'seek-relative':
        await mpv.command('seek', Number(value), 'relative')
        break
      case 'volume':
        await mpv.setProperty('volume', Number(value))
        break
      case 'mute':
        await mpv.setProperty('mute', Boolean(value))
        break
      case 'toggle-mute':
        await mpv.setProperty('mute', !mpv.getProperty<boolean>('mute'))
        break
      case 'speed':
        await mpv.setProperty('speed', Math.min(4, Math.max(0.25, Number(value))))
        break
      case 'audio-track':
        await mpv.setProperty('aid', Number(value))
        break
      case 'sub-track':
        await mpv.setProperty('sid', Number(value))
        break
      case 'sub-visible':
        subtitleVisible = Boolean(value)
        await mpv.setProperty('sub-visibility', subtitleVisible)
        break
      case 'toggle-sub-visible':
        subtitleVisible = !subtitleVisible
        await mpv.setProperty('sub-visibility', subtitleVisible)
        break
      case 'sub-delay': {
        const next = Math.round(Number(value) * 10) / 10
        await mpv.setProperty('sub-delay', next)
        if (currentMedia) store.setSubDelay(currentMedia.hashShort, next)
        const sign = next > 0 ? '+' : ''
        emit({ type: 'toast', message: `Subtitle delay: ${sign}${next.toFixed(1)} s` })
        // Let mpv report the new property value, then push fresh state to the UI.
        await new Promise((resolve) => setTimeout(resolve, 120))
        const fresh = currentState()
        fresh.subDelay = next
        emit({ type: 'state', state: fresh })
        return next
      }
      case 'speed-step': {
        const current = Number(mpv.getProperty<number>('speed') ?? 1)
        let nearest = 0
        for (let i = 1; i < SPEED_STEPS.length; i++) {
          if (Math.abs(SPEED_STEPS[i] - current) < Math.abs(SPEED_STEPS[nearest] - current)) nearest = i
        }
        const direction = Number(value) >= 0 ? 1 : -1
        const next = SPEED_STEPS[Math.min(SPEED_STEPS.length - 1, Math.max(0, nearest + direction))]
        await mpv.setProperty('speed', next)
        scheduleBroadcast()
        emit({ type: 'toast', message: `Speed: ${next}×` })
        return next
      }
      case 'sub-delay-nudge': {
        const current = Number(mpv.getProperty<number>('sub-delay') ?? 0)
        const next = Math.round((current + Number(value)) * 10) / 10
        await mpv.setProperty('sub-delay', next)
        if (currentMedia) store.setSubDelay(currentMedia.hashShort, next)
        const sign = next > 0 ? '+' : ''
        emit({ type: 'toast', message: `Subtitle delay: ${sign}${next.toFixed(1)} s` })
        return next
      }
      case 'audio-delay':
        await mpv.setProperty('audio-delay', Number(value))
        break
      case 'screenshot': {
        const file = await mpv.screenshot(settingsStore.shotsDir, 'subtitles')
        emit({ type: 'toast', message: `Screenshot saved: ${path.basename(file)}` })
        return file
      }
      case 'stop':
        await mpv.command('stop')
        break
      default:
        throw new Error(`Unknown playback command: ${command}`)
    }
    scheduleBroadcast()
    return true
  })

  ipcMain.on('playback:setVideoBounds', (_event, rect: VideoBounds) => {
    if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height)) return
    videoBounds = rect
    applyOverlayBounds()
  })

  ipcMain.on('playback:setOverlayVisible', (_event, visible: boolean) => {
    overlayVisible = Boolean(visible)
    applyOverlayBounds()
  })

  // Files dropped on the video overlay window go to the app window's drop handler.
  ipcMain.on('drop:files', (_event, paths: unknown) => {
    if (!Array.isArray(paths)) return
    const files = paths.filter((item): item is string => typeof item === 'string' && item.length > 0)
    if (files.length > 0) emit({ type: 'drop', paths: files })
  })

  handle('window:fullscreen', async () => {
    if (!mainWindow) return false
    const next = !mainWindow.isFullScreen()
    mainWindow.setFullScreen(next)
    return next
  })

  handle('window:minimize', async () => {
    mainWindow?.minimize()
    return true
  })

  handle('window:maximize', async () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return mainWindow.isMaximized()
  })

  handle('window:close', async () => {
    mainWindow?.close()
    return true
  })

  handle('script:get', () => currentScript)
  handle('library:list', () => store.library())
  handle('library:add-folder', (_event, folderPath?: string) => addLibraryFolder(folderPath))

  /** Auto mode: ask OpenSubtitles for this film (or episode). */
  handle('subtitle:fetch', async (_event, language?: string): Promise<SubtitleFetchReport> => {
    if (!currentMedia) throw new Error('Open a video first')
    const report = await subtitles.fetchForMovie(currentMedia, language)
    emit({ type: 'subtitle', report })
    if (report.ok && report.path) {
      return loadSubtitleFile(report.path, report.source === 'cache' ? 'cache' : 'auto', report.language)
    }
    return report
  })

  /** Manual mode: pick a file, attach it to mpv, and feed it to the AI. */
  handle('subtitle:choose', async (): Promise<SubtitleFetchReport> => {
    if (!currentMedia) throw new Error('Open a video first')
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open a subtitle',
      properties: ['openFile'],
      filters: [{ name: 'Subtitle', extensions: ['srt', 'vtt', 'ass', 'ssa', 'sub'] }]
    })
    if (picked.canceled || !picked.filePaths[0]) {
      return { ok: false, source: 'none', language: '', message: 'Cancelled' }
    }
    return loadSubtitleFile(picked.filePaths[0], 'manual')
  })

  handle('subtitle:set-mode', (_event, mode: SubtitleMode) => setSubtitleMode(mode))
  handle('subtitle:mode', () => currentMode())
  handle('subtitle:active', (): ActiveSubtitleState | null => activeSubtitle.state())

  /** Lists OpenSubtitles matches for the cleaned title, with year and language. */
  handle('subtitle:search', async (_event, language?: string): Promise<SubtitleSearchResponse> => {
    if (!currentMedia) throw new Error('Open a video first')
    const response = await subtitles.searchForMovie(currentMedia, language)
    lastSearchResults = response.results
    return response
  })

  /** Downloads one match the viewer picked from the list. */
  handle('subtitle:download', async (_event, fileId: number | string, language?: string) => {
    if (!currentMedia) throw new Error('Open a video first')
    const found = lastSearchResults.find((item) => String(item.fileId) === String(fileId))
    const report = await subtitles.fetchById(currentMedia, fileId, language, found?.release)
    emit({ type: 'subtitle', report })
    if (!report.ok || !report.path) return report
    return loadSubtitleFile(report.path, 'auto', report.language)
  })

  /** Drag and drop: a subtitle file dropped on the window becomes the active subtitle. */
  handle('subtitle:import', async (_event, filePath: string) => {
    if (!currentMedia) throw new Error('Open a video first')
    if (!filePath || !fs.existsSync(filePath)) throw new Error('Subtitle file not found')
    const ext = path.extname(filePath).toLowerCase()
    if (!['.srt', '.vtt', '.ass', '.ssa', '.sub'].includes(ext)) {
      throw new Error('Drop a .srt, .vtt, .ass, .ssa or .sub subtitle file')
    }
    return loadSubtitleFile(filePath, 'manual')
  })

  handle('subtitle:choose-secondary', async (): Promise<SecondarySubtitleResult> => {
    if (!currentMedia) throw new Error('Open a video first')
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'Open a second subtitle (shown above the first)',
      properties: ['openFile'],
      filters: [{ name: 'Subtitle', extensions: ['srt', 'vtt', 'ass', 'ssa', 'sub'] }]
    })
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, message: 'Cancelled' }
    return setSecondarySubtitle(picked.filePaths[0])
  })
  handle('subtitle:set-secondary', (_event, filePath: string) => setSecondarySubtitle(filePath))
  handle('subtitle:clear-secondary', () => clearSecondarySubtitle())

  /** One chat turn from the renderer, with usage counting. */
  async function chatTurn(character: string, message: string, scene = false): Promise<ChatMessage> {
    if (!currentScript) throw new Error('No subtitle loaded — load one to chat with characters.')
    const currentTime = mpv?.getProperty<number>('time-pos') ?? 0
    const { reply } = await chat.send({
      script: currentScript,
      characterName: character,
      message,
      currentTime,
      maxLines: settingsStore.get().maxReplyLines,
      scene
    })
    usage.record(scene ? 'scene' : 'chat', message, reply.content)
    return reply as ChatMessage
  }

  handle('chat:send', (_event, character: string, message: string) => chatTurn(character, message))
  handle('chat:scene', (_event, character: string) => chatTurn(character, SCENE_QUESTION, true))

  /** Real ratings and facts for the film chat, cached for a week per film. */
  async function getMovieFacts(force = false): Promise<MovieFacts> {
    if (!currentMedia) throw new Error('Open a video first')
    const key = currentMedia.hashShort
    const cached = store.getMovieFacts(key)
    const hasRatings = Boolean(
      cached && (cached.ratings.imdb || cached.ratings.rottenTomatoes || cached.ratings.metacritic)
    )
    // Old caches from before the Letterboxd source have no Letterboxd score or note.
    const hasLetterboxdState = Boolean(
      cached && (cached.ratings.letterboxd || cached.notes?.some((note) => note.startsWith('Letterboxd:')))
    )
    if (
      !force &&
      cached &&
      hasRatings &&
      hasLetterboxdState &&
      Date.now() - cached.fetchedAt < MOVIE_FACTS_TTL_MS
    ) {
      return cached
    }
    const link = store.getMovieLink(key)
    const facts = await fetchMovieFacts({
      title: link?.title || currentScript?.title || currentMedia.title,
      year: link ? link.year : (currentScript?.year ?? currentMedia.year),
      isSeries: Boolean(currentMedia.isSeries),
      season: currentMedia.season ?? null,
      episode: currentMedia.episode ?? null,
      imdbId: link?.imdbId
    })
    if (facts.sources.length > 0) {
      store.saveMovieFacts(key, facts)
      return facts
    }
    return cached ?? facts
  }

  function movieContext(): Omit<Parameters<ChatService['movieSend']>[0], 'message' | 'facts'> {
    if (!currentMedia) throw new Error('Open a video first')
    return {
      filmKey: currentMedia.hashShort,
      script: currentScript,
      title: currentScript?.title || currentMedia.title,
      year: currentScript?.year ?? currentMedia.year,
      isSeries: Boolean(currentMedia.isSeries),
      season: currentMedia.season ?? null,
      episode: currentMedia.episode ?? null
    }
  }

  handle('movie:facts', (_event, refresh?: boolean) => getMovieFacts(Boolean(refresh)))

  /** IMDb search hits for the manual film picker. */
  handle('movie:search', async (_event, query: string): Promise<MovieCandidate[]> => {
    return searchMovieTitles(String(query ?? ''))
  })

  /** Locks this file to the film the viewer picked by hand, or clears the pick. */
  handle('movie:link', async (_event, candidate: MovieCandidate | null) => {
    if (!currentMedia) throw new Error('Open a video first')
    const key = currentMedia.hashShort
    if (candidate && /^tt\d+$/.test(String(candidate.id))) {
      store.setMovieLink(key, {
        imdbId: candidate.id,
        title: String(candidate.title ?? '').trim(),
        year: candidate.year ?? null
      })
    } else {
      store.clearMovieLink(key)
    }
    store.deleteMovieFacts(key)
    return getMovieFacts(true)
  })

  handle('chat:movie-history', () => {
    if (!currentMedia) return []
    return chat.movieHistory(currentMedia.hashShort)
  })

  handle('chat:movie-clear', () => {
    if (!currentMedia) return false
    chat.movieClear(currentMedia.hashShort)
    return true
  })

  handle('chat:movie-send', async (_event, message: string, options?: MovieSendOptions) => {
    const context = movieContext()
    let facts: MovieFacts | null = null
    try {
      facts = await getMovieFacts(false)
    } catch (error) {
      console.error('[ratings]', (error as Error).message)
    }
    const cheapModel = settingsStore.get().cheapModel
    const modelOverride = options?.fast && cheapModel ? cheapModel : undefined
    const { reply } = await chat.movieSend({
      ...context,
      facts,
      message,
      answerLength: options?.answerLength === 'short' ? 'short' : 'full',
      modelOverride
    })
    usage.record('movie', message, reply.content)
    return reply
  })

  handle('chat:movie-preview-prompt', async () => {
    const context = movieContext()
    let facts: MovieFacts | null = null
    try {
      facts = await getMovieFacts(false)
    } catch (error) {
      console.error('[ratings]', (error as Error).message)
    }
    return chat.moviePreview({ ...context, facts })
  })

  handle('usage:get', () => usage.get())
  handle('usage:reset', () => usage.reset())
  handle('log:get', () => errorLog.list())
  handle('log:clear', () => {
    errorLog.clear()
    return true
  })
  handle('log:copy', () => copyLog())

  handle('backup:export', (_event, targetPath?: string) => exportBackup(targetPath))
  handle('backup:import', (_event, sourcePath?: string) => importBackup(sourcePath))

  handle('chat:history', (_event, character: string) => {
    if (!currentScript) return []
    return chat.history(chat.key(currentScript), character)
  })

  handle('chat:clear', (_event, character: string) => {
    if (!currentScript) return false
    chat.clear(chat.key(currentScript), character)
    return true
  })

  handle('chat:clear-all', () => {
    store.clearAllChats()
    emit({ type: 'chats-cleared' })
    emit({ type: 'toast', message: 'All chat history cleared' })
    return true
  })

  handle('chat:preview-prompt', async (_event, character: string) => {
    if (!currentScript) throw new Error('No subtitle loaded — load one to chat with characters.')
    const currentTime = mpv?.getProperty<number>('time-pos') ?? 0
    return buildSystemPrompt({
      character: chat.profile(currentScript, character),
      script: currentScript,
      currentTime,
      history: [],
      userMessage: '',
      maxLines: settingsStore.get().maxReplyLines
    })
  })

  handle('settings:get', () => settingsStore.getRedacted())
  handle('settings:save', (_event, next: Partial<Settings>) => {
    // Window size and modes are owned by the main process, not by the settings form.
    const { windowState: _ignoredWindowState, ...rest } = next
    settingsStore.save(rest)
    sessionMode = null
    applyPlayerStyle()
    emit({ type: 'subtitle-mode', mode: currentMode() })
    emit({ type: 'settings', settings: settingsStore.getRedacted() })
    return settingsStore.getRedacted()
  })
  handle('settings:test', (_event, config: Settings['provider']) => {
    // The renderer only knows the masked key; use the saved secret for the probe.
    const saved = settingsStore.get().provider
    const resolved = config.apiKey.includes('•') ? { ...config, apiKey: saved.apiKey } : config
    return validateProvider(resolved)
  })
  handle('cache:clear', () => settingsStore.clearSubtitleCache())

  handle('debug:parse-subtitle', (_event, text: string) => parseSubtitles(text))

  handle('shell:open-path', async (_event, target: string) => {
    await shell.openPath(target)
    return true
  })

  handle('app:info', () => ({
    version: app.getVersion(),
    dbBackend: store.backend,
    subtitleCache: settingsStore.cacheDir,
    screenshotDir: settingsStore.shotsDir,
    displayScale: screen.getPrimaryDisplay().scaleFactor
  }))
}

/** Copies the SQLite database (or a JSON bundle) to a backup file. */
async function exportBackup(targetPath?: string): Promise<BackupResult> {
  let target = targetPath?.trim()
  if (!target) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: 'Export CineTalk backup',
      defaultPath: path.join(settingsStore.dataDir, `CineTalk-backup-${stamp}.db`),
      filters: [{ name: 'CineTalk backup', extensions: ['db', 'json'] }]
    })
    if (result.canceled || !result.filePath) return { ok: false, message: 'Backup cancelled' }
    target = result.filePath
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const dbFile = path.join(settingsStore.dataDir, 'db', 'cinetalk.db')
    if (store.backend === 'sqlite' && fs.existsSync(dbFile)) {
      if (path.resolve(dbFile) === path.resolve(target)) {
        return { ok: false, message: 'Choose a different file name for the backup' }
      }
      fs.copyFileSync(dbFile, target)
    } else {
      const jsonDir = path.join(settingsStore.dataDir, 'db', 'json')
      const files: Record<string, unknown> = {}
      if (fs.existsSync(jsonDir)) {
        for (const name of fs.readdirSync(jsonDir)) {
          if (!name.endsWith('.json')) continue
          try {
            files[name] = JSON.parse(fs.readFileSync(path.join(jsonDir, name), 'utf8'))
          } catch {
            /* skip unreadable file */
          }
        }
      }
      const bundle = { exportedAt: new Date().toISOString(), backend: 'json', library: store.library(), files }
      fs.writeFileSync(target, JSON.stringify(bundle, null, 2), 'utf8')
    }
    const message = `Backup saved: ${path.basename(target)}`
    emit({ type: 'toast', message })
    return { ok: true, path: target, message }
  } catch (error) {
    return { ok: false, message: `Backup failed: ${(error as Error).message}` }
  }
}

/** Copies the error log text so the user can paste it into a support message. */
function copyLog(): CopyLogResult {
  const entries = errorLog.list()
  if (entries.length === 0) {
    clipboard.writeText('CineTalk error log: no errors recorded in this session.')
    return { ok: true, copied: 0, message: 'No errors recorded; copied a short note to the clipboard' }
  }
  const lines = entries.map((entry) => `[${new Date(entry.at).toISOString()}] ${entry.message}`)
  clipboard.writeText(`CineTalk error log (${entries.length} entries)\n${lines.join('\n')}`)
  return {
    ok: true,
    copied: entries.length,
    message: `Copied ${entries.length} log line${entries.length === 1 ? '' : 's'} to the clipboard`
  }
}

/** Adds every video file in a folder (and its subfolders) to the library. */
async function addLibraryFolder(folderPath?: string): Promise<LibraryFolderResult> {
  let folder = folderPath?.trim()
  if (!folder) {
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'Add films from a folder',
      properties: ['openDirectory']
    })
    if (picked.canceled || !picked.filePaths[0]) {
      return { ok: false, added: 0, total: 0, skipped: 0, message: 'Cancelled' }
    }
    folder = picked.filePaths[0]
  }
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error('Folder not found')
  const files: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > 4 || files.length >= 500) return
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (files.length >= 500) break
      if (entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, depth + 1)
      } else if (entry.isFile() && isVideoFile(entry.name)) {
        files.push(full)
      }
    }
  }
  walk(folder, 0)
  if (files.length === 0) {
    const message = `No video files found in ${path.basename(folder)}`
    emit({ type: 'toast', message })
    return { ok: false, folder, added: 0, total: 0, skipped: 0, message }
  }
  const existing = new Set(store.library().map((entry) => entry.path.toLowerCase()))
  let added = 0
  let skipped = 0
  const base = Date.now()
  files.forEach((file, index) => {
    try {
      const media = describeMedia(file)
      store.touchLibrary({
        movie_key: media.hashShort,
        path: file,
        title: media.title,
        year: media.year,
        position: 0,
        last_opened: base - index
      })
      if (!existing.has(file.toLowerCase())) added++
    } catch {
      skipped++
    }
  })
  const known = files.length - skipped - added
  const message = `Added ${added} new film${added === 1 ? '' : 's'} from ${path.basename(folder)}${
    known > 0 ? ` (${known} already in the library)` : ''
  }${skipped > 0 ? ` · ${skipped} skipped` : ''}`
  emit({ type: 'toast', message })
  emit({ type: 'library-changed' })
  return { ok: true, folder, added, total: files.length, skipped, message }
}

/** Replaces the library, scripts and chats with a backup copy. */
async function importBackup(sourcePath?: string): Promise<BackupResult> {
  let source = sourcePath?.trim()
  if (!source) {
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'Import CineTalk backup',
      properties: ['openFile'],
      filters: [{ name: 'CineTalk backup', extensions: ['db', 'json'] }]
    })
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, message: 'Import cancelled' }
    source = picked.filePaths[0]
  }
  const result = store.importDatabase(source)
  if (!result.ok) return { ok: false, path: source, message: result.message }
  emit({ type: 'library-changed' })
  emit({ type: 'chats-cleared' })
  emit({ type: 'toast', message: result.message })
  return { ok: true, path: source, message: result.message }
}

function handle(channel: string, fn: (...args: any[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await fn(event, ...args)
    } catch (error) {
      const message = (error as Error).message ?? String(error)
      console.error(`[ipc] ${channel} failed:`, message)
      errorLog.add(message)
      emit({ type: 'error', message })
      throw new Error(message)
    }
  })
}

export { isVideoFile }
