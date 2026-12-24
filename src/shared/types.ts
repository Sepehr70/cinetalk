/**
 * Types shared by the Electron main process and the renderer.
 * Keep this file free of Node/DOM APIs.
 */

export type ProviderKind =
  | 'openai-compatible'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'ollama'

export interface ProviderConfig {
  kind: ProviderKind
  baseUrl: string
  apiKey: string
  model: string
  temperature: number
  maxTokens: number
}

export interface OpenSubtitlesConfig {
  apiKey: string
  username: string
  password: string
  /** Preferred subtitle language, ISO 639-1. */
  language: string
}

/** Where a subtitle comes from. Manual is the default and never touches the network. */
export type SubtitleMode = 'manual' | 'auto' | 'ask'

export type ShortcutAction =
  | 'playPause'
  | 'seekBack'
  | 'seekForward'
  | 'subEarlier'
  | 'subLater'
  | 'fullscreen'
  | 'toggleSubtitles'
  | 'mute'
  | 'toggleChat'
  | 'help'
  | 'speedUp'
  | 'speedDown'
  | 'movieChat'

export type ShortcutMap = Record<ShortcutAction, string>

export interface Settings {
  provider: ProviderConfig
  opensubtitles: OpenSubtitlesConfig
  /** Default source for a newly opened film. */
  subtitleMode: SubtitleMode
  /** Hard limit for a character reply, 1 to 6 lines. */
  maxReplyLines: number
  /** Subtitle text size on the video, percent: 80, 100, 120 or 140. */
  subtitleSize: number
  /** Subtitle text color as #RRGGBB. */
  subtitleColor: string
  /** Outline thickness of the subtitle text: thin, normal or thick. */
  subtitleBorder: 'none' | 'outline' | 'thick'
  /** Where subtitles sit on the video. */
  subtitlePosition: 'bottom' | 'top'
  /** True after the first-run setup was saved or skipped. */
  welcomeSeen: boolean
  /** Key for each player action. */
  shortcuts: ShortcutMap
  /** Optional cheaper model for quick film questions. Empty means use the main model. */
  cheapModel: string
  /** Chat panel sits beside the video or floats over it. */
  chatLayout: 'side' | 'overlay'
  /** Last window size and modes, restored on the next start. */
  windowState: WindowState
  dataDir: string
}

export interface WindowState {
  width: number
  height: number
  x?: number
  y?: number
  maximized: boolean
  fullscreen: boolean
}

/** The one subtitle the app is using right now, whatever its source. */
export interface ActiveSubtitleState {
  movieKey: string
  path: string
  fileName: string
  source: 'manual' | 'auto' | 'cache'
  language: string
  cues: number
  subtitleHash: string
}

export interface TrackInfo {
  id: number
  type: 'audio' | 'sub' | 'video'
  title: string
  lang: string
  selected: boolean
  external: boolean
}

export interface PlaybackState {
  file: string
  title: string
  playing: boolean
  timePos: number
  duration: number
  volume: number
  speed: number
  muted: boolean
  subVisible: boolean
  fullscreen: boolean
  audioDelay: number
  subDelay: number
  tracks: TrackInfo[]
  audioId: number
  subId: number
  /** File name of the second subtitle shown at the top, or empty. */
  secondarySubtitle: string
}

export interface MediaInfo {
  path: string
  fileName: string
  title: string
  year: number | null
  /** Series fields, parsed from the file name. Null for films. */
  season?: number | null
  episode?: number | null
  isSeries?: boolean
  hash: string
  hashShort: string
  size: number
  duration: number
  width: number
  height: number
}

export interface SubtitleCue {
  index: number
  start: number
  end: number
  text: string
  speaker?: string
  confidence?: number
}

export interface CharacterRelationship {
  name: string
  weight: number
}

export interface CharacterProfile {
  name: string
  aliases: string[]
  lineCount: number
  firstLine: number
  lastLine: number
  vocabulary: Array<{ word: string; count: number }>
  tone: string
  toneScores: Record<string, number>
  relationships: CharacterRelationship[]
  sampleLines: string[]
}

export interface ScriptDoc {
  movieKey: string
  path: string
  title: string
  year: number | null
  language: string
  subtitlePath: string
  subtitleHash: string
  cues: SubtitleCue[]
  characters: CharacterProfile[]
  createdAt: number
  attribution: 'heuristic' | 'heuristic+llm'
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  at: number
  /** Playback time the character "knew about" when it answered. */
  knowledgeTime?: number
}

export interface ChatSession {
  movieKey: string
  character: string
  messages: ChatMessage[]
}

export interface SubtitleSearchResult {
  fileId: number | string
  language: string
  title: string
  release: string
  downloads: number
  rating: number
  hashMatch: boolean
  hearingImpaired: boolean
  year?: number | null
  season?: number | null
  episode?: number | null
}

export interface SubtitleSearchResponse {
  ok: boolean
  /** The clean title the search used. */
  title: string
  year: number | null
  language: string
  message: string
  results: SubtitleSearchResult[]
}

export interface BackupResult {
  ok: boolean
  path?: string
  message: string
}

export interface SecondarySubtitleResult {
  ok: boolean
  fileName?: string
  message: string
}

export interface LibraryFolderResult {
  ok: boolean
  folder?: string
  added: number
  total: number
  skipped: number
  message: string
}

export interface CopyLogResult {
  ok: boolean
  copied: number
  message: string
}

export interface ImdbRating {
  score: number
  votes: number
  url: string
}

export interface RottenTomatoesRating {
  tomatometer: number
  audience?: number
  reviews?: number
  url: string
}

export interface MetacriticRating {
  score: number
  reviews?: number
  url: string
}

export interface LetterboxdRating {
  /** Average score from 0.5 to 5. */
  score: number
  votes: number
  url: string
}

export interface MovieRatings {
  imdb?: ImdbRating
  rottenTomatoes?: RottenTomatoesRating
  metacritic?: MetacriticRating
  letterboxd?: LetterboxdRating
}

/** One IMDb search hit the viewer can pick by hand. */
export interface MovieCandidate {
  id: string
  title: string
  year: number | null
  kind: string
}

/** Answer size for the film chat. */
export type MovieAnswerLength = 'short' | 'full'

export interface MovieSendOptions {
  answerLength?: MovieAnswerLength
  /** Send this turn to the optional fast model from Settings. */
  fast?: boolean
}

/** Real facts and review scores fetched for the open film or series. */
export interface MovieFacts {
  title: string
  year: number | null
  kind: 'film' | 'series'
  season?: number | null
  episode?: number | null
  imdbId?: string
  plot?: string
  genres: string[]
  runtime?: string
  directors: string[]
  cast: string[]
  ratings: MovieRatings
  /** Sites that answered, for example iTunes, Rotten Tomatoes, Metacritic. */
  sources: string[]
  /** Problems for sources that could not be read. */
  notes: string[]
  fetchedAt: number
}

export interface UsageStats {
  requests: number
  promptTokens: number
  completionTokens: number
  lastAt: number | null
  byKind: Record<string, number>
  /** Token totals for each kind, for example movie or chat. */
  tokensByKind: Record<string, { prompt: number; completion: number }>
}

export interface LogEntry {
  at: number
  message: string
}

export interface SubtitleFetchReport {
  ok: boolean
  source: 'cache' | 'opensubtitles' | 'local' | 'none'
  language: string
  path?: string
  message: string
  results?: SubtitleSearchResult[]
}

export interface ProviderTestResult {
  ok: boolean
  message: string
  latencyMs: number
  sample?: string
}

export interface AppStatus {
  mpvPath: string
  dataDir: string
  providerReady: boolean
  opensubtitlesReady: boolean
  platform: string
}

export type AppEvent =
  | { type: 'state'; state: PlaybackState }
  | { type: 'subtitle'; report: SubtitleFetchReport }
  | { type: 'subtitle-state'; state: ActiveSubtitleState | null }
  | { type: 'subtitle-mode'; mode: SubtitleMode }
  | { type: 'script'; doc: ScriptDoc | null }
  | { type: 'script-progress'; message: string }
  | { type: 'error'; message: string }
  | { type: 'toast'; message: string }
  | { type: 'fullscreen'; value: boolean }
  | { type: 'fullscreen-controls'; value: boolean }
  | { type: 'settings'; settings: Settings }
  | { type: 'drop'; paths: string[] }
  | { type: 'chats-cleared' }
  | { type: 'library-changed' }

export interface VideoBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface LibraryEntry {
  movie_key: string
  path: string
  title: string
  year: number | null
  last_opened: number
  position: number
}

export interface AppInfo {
  version: string
  dbBackend: 'sqlite' | 'json'
  subtitleCache: string
  screenshotDir: string
  displayScale: number
}

/** Every method the preload bridge exposes to the renderer as window.persona. */
export interface PersonaApi {
  status(): Promise<AppStatus>
  info(): Promise<AppInfo>
  pickVideo(): Promise<string | null>
  pickSubtitle(): Promise<string | null>
  openMedia(filePath: string): Promise<boolean>
  command(command: string, value?: unknown): Promise<unknown>
  setVideoBounds(rect: VideoBounds): void
  setOverlayVisible(visible: boolean): void
  toggleFullscreen(): Promise<boolean>
  minimize(): Promise<boolean>
  maximize(): Promise<boolean>
  close(): Promise<boolean>
  getScript(): Promise<ScriptDoc | null>
  library(): Promise<LibraryEntry[]>
  fetchSubtitles(language?: string): Promise<SubtitleFetchReport>
  chooseSubtitle(): Promise<SubtitleFetchReport>
  setSubtitleMode(mode: SubtitleMode): Promise<SubtitleMode>
  getSubtitleMode(): Promise<SubtitleMode>
  activeSubtitle(): Promise<ActiveSubtitleState | null>
  searchSubtitles(language?: string): Promise<SubtitleSearchResponse>
  downloadSubtitle(fileId: number | string, language?: string): Promise<SubtitleFetchReport>
  importSubtitle(filePath: string): Promise<SubtitleFetchReport>
  chooseSecondarySubtitle(): Promise<SecondarySubtitleResult>
  setSecondarySubtitle(filePath: string): Promise<SecondarySubtitleResult>
  clearSecondarySubtitle(): Promise<SecondarySubtitleResult>
  chatSend(character: string, message: string): Promise<ChatMessage>
  chatScene(character: string): Promise<ChatMessage>
  chatHistory(character: string): Promise<ChatMessage[]>
  chatClear(character: string): Promise<boolean>
  clearAllChats(): Promise<boolean>
  previewPrompt(character: string): Promise<string>
  movieFacts(refresh?: boolean): Promise<MovieFacts>
  searchMovies(query: string): Promise<MovieCandidate[]>
  linkMovie(candidate: MovieCandidate | null): Promise<MovieFacts>
  movieSend(message: string, options?: MovieSendOptions): Promise<ChatMessage>
  movieHistory(): Promise<ChatMessage[]>
  movieClear(): Promise<boolean>
  previewMoviePrompt(): Promise<string>
  usage(): Promise<UsageStats>
  resetUsage(): Promise<UsageStats>
  errorLog(): Promise<LogEntry[]>
  clearErrorLog(): Promise<boolean>
  exportBackup(targetPath?: string): Promise<BackupResult>
  importBackup(sourcePath?: string): Promise<BackupResult>
  addLibraryFolder(folderPath?: string): Promise<LibraryFolderResult>
  copyLog(): Promise<CopyLogResult>
  pathForFile(file: File): string
  getSettings(): Promise<Settings>
  saveSettings(next: Partial<Settings>): Promise<Settings>
  testProvider(config: ProviderConfig): Promise<ProviderTestResult>
  clearCache(): Promise<{ removed: number }>
  openPath(target: string): Promise<boolean>
  onEvent(callback: (event: AppEvent) => void): () => void
}
