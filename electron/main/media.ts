import fs from 'node:fs'
import path from 'node:path'

import type { MediaInfo } from '../../src/shared/types.ts'
import { movieHash } from './subtitles/hash.ts'
import { parseFileName } from './subtitles/title.ts'

const VIDEO_EXTENSIONS = ['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.webm', '.wmv', '.flv', '.ts', '.mpg', '.mpeg', '.ogv']

export function isVideoFile(filePath: string): boolean {
  return VIDEO_EXTENSIONS.includes(path.extname(filePath).toLowerCase())
}

export const videoFilters = [
  { name: 'Video', extensions: VIDEO_EXTENSIONS.map((ext) => ext.slice(1)) }
]

/**
 * Media identity for subtitle lookup and the script database.
 * ffprobe is not required: mpv exposes duration, resolution and track metadata
 * over IPC, and the OpenSubtitles hash is computed here in pure Node.
 */
export function describeMedia(filePath: string): MediaInfo {
  const stat = fs.statSync(filePath)
  const { title, year, season, episode, isSeries } = parseFileName(filePath)
  const hash = movieHash(filePath)
  return {
    path: filePath,
    fileName: path.basename(filePath),
    title,
    year,
    season,
    episode,
    isSeries,
    hash,
    hashShort: `${hash.slice(0, 12)}-${stat.size}`,
    size: stat.size,
    duration: 0,
    width: 0,
    height: 0
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}
