import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { PersonaApi } from '../../src/shared/types.ts'

const invoke = ipcRenderer.invoke.bind(ipcRenderer)

// Typed as PersonaApi so a new method in the renderer cannot be forgotten here.
const api: PersonaApi = {
  status: () => invoke('app:status'),
  info: () => invoke('app:info'),

  pickVideo: () => invoke('dialog:openVideo'),
  pickSubtitle: () => invoke('dialog:openSubtitle'),

  openMedia: (filePath: string) => invoke('media:open', filePath),
  command: (command: string, value?: unknown) => invoke('playback:command', command, value),
  setVideoBounds: (rect) => ipcRenderer.send('playback:setVideoBounds', rect),
  setOverlayVisible: (visible: boolean) => ipcRenderer.send('playback:setOverlayVisible', visible),

  toggleFullscreen: () => invoke('window:fullscreen'),
  minimize: () => invoke('window:minimize'),
  maximize: () => invoke('window:maximize'),
  close: () => invoke('window:close'),

  getScript: () => invoke('script:get'),
  library: () => invoke('library:list'),

  fetchSubtitles: (language?: string) => invoke('subtitle:fetch', language),
  chooseSubtitle: () => invoke('subtitle:choose'),
  setSubtitleMode: (mode) => invoke('subtitle:set-mode', mode),
  getSubtitleMode: () => invoke('subtitle:mode'),
  activeSubtitle: () => invoke('subtitle:active'),
  searchSubtitles: (language?: string) => invoke('subtitle:search', language),
  downloadSubtitle: (fileId: number | string, language?: string) => invoke('subtitle:download', fileId, language),
  importSubtitle: (filePath: string) => invoke('subtitle:import', filePath),
  chooseSecondarySubtitle: () => invoke('subtitle:choose-secondary'),
  setSecondarySubtitle: (filePath: string) => invoke('subtitle:set-secondary', filePath),
  clearSecondarySubtitle: () => invoke('subtitle:clear-secondary'),

  chatSend: (character: string, message: string) => invoke('chat:send', character, message),
  chatScene: (character: string) => invoke('chat:scene', character),
  chatHistory: (character: string) => invoke('chat:history', character),
  chatClear: (character: string) => invoke('chat:clear', character),
  clearAllChats: () => invoke('chat:clear-all'),
  previewPrompt: (character: string) => invoke('chat:preview-prompt', character),
  movieFacts: (refresh?: boolean) => invoke('movie:facts', refresh),
  searchMovies: (query: string) => invoke('movie:search', query),
  linkMovie: (candidate) => invoke('movie:link', candidate),
  movieSend: (message: string, options?: unknown) => invoke('chat:movie-send', message, options),
  movieHistory: () => invoke('chat:movie-history'),
  movieClear: () => invoke('chat:movie-clear'),
  previewMoviePrompt: () => invoke('chat:movie-preview-prompt'),

  usage: () => invoke('usage:get'),
  resetUsage: () => invoke('usage:reset'),
  errorLog: () => invoke('log:get'),
  clearErrorLog: () => invoke('log:clear'),
  exportBackup: (targetPath?: string) => invoke('backup:export', targetPath),
  importBackup: (sourcePath?: string) => invoke('backup:import', sourcePath),
  addLibraryFolder: (folderPath?: string) => invoke('library:add-folder', folderPath),
  copyLog: () => invoke('log:copy'),
  pathForFile: (file: File) => webUtils.getPathForFile(file),

  getSettings: () => invoke('settings:get'),
  saveSettings: (next: unknown) => invoke('settings:save', next),
  testProvider: (config: unknown) => invoke('settings:test', config),
  clearCache: () => invoke('cache:clear'),

  openPath: (target: string) => invoke('shell:open-path', target),

  onEvent: (callback) => {
    const listener = (_event: unknown, payload: unknown): void => callback(payload as Parameters<typeof callback>[0])
    ipcRenderer.on('app:event', listener)
    return () => {
      ipcRenderer.off('app:event', listener)
    }
  }
}

contextBridge.exposeInMainWorld('persona', api)
