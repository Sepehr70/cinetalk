import fs from 'node:fs'
import path from 'node:path'

import type { ActiveSubtitleState, SubtitleCue } from '../../../src/shared/types.ts'
import { decodeSubtitle } from './decode.ts'
import { parseSubtitles } from './srt.ts'
import { convertToSrt } from './convert.ts'
import { hashText } from './text-hash.ts'

export interface ActiveSubtitleData {
  movieKey: string
  path: string
  fileName: string
  source: 'manual' | 'auto' | 'cache'
  language: string
  text: string
  subtitleHash: string
  cues: SubtitleCue[]
}

/**
 * Single source of truth for the subtitle the app is using.
 *
 * The parser, speaker attribution, profile builder and chat prompt all read
 * the text from here. Nothing else calls OpenSubtitles or opens a file picker.
 */
export class ActiveSubtitle {
  private current: ActiveSubtitleData | null = null

  /** Reads a subtitle file, normalises its format to SRT text and stores it. */
  load(input: {
    movieKey: string
    filePath: string
    source: 'manual' | 'auto' | 'cache'
    language: string
  }): ActiveSubtitleData {
    const raw = decodeSubtitle(fs.readFileSync(input.filePath))
    const text = convertToSrt(raw, path.extname(input.filePath).toLowerCase())
    const cues = parseSubtitles(text)
    if (cues.length === 0) throw new Error(`The subtitle file has no readable cues: ${input.filePath}`)
    this.current = {
      movieKey: input.movieKey,
      path: input.filePath,
      fileName: path.basename(input.filePath),
      source: input.source,
      language: input.language,
      text,
      subtitleHash: hashText(text),
      cues
    }
    return this.current
  }

  /** Uses subtitle text that is already in memory (tests and converted files). */
  adopt(input: {
    movieKey: string
    filePath: string
    source: 'manual' | 'auto' | 'cache'
    language: string
    text: string
  }): ActiveSubtitleData {
    const text = convertToSrt(input.text, path.extname(input.filePath).toLowerCase())
    const cues = parseSubtitles(text)
    if (cues.length === 0) throw new Error('The subtitle text has no readable cues')
    this.current = {
      movieKey: input.movieKey,
      path: input.filePath,
      fileName: path.basename(input.filePath),
      source: input.source,
      language: input.language,
      text,
      subtitleHash: hashText(text),
      cues
    }
    return this.current
  }

  get(): ActiveSubtitleData | null {
    return this.current
  }

  require(): ActiveSubtitleData {
    if (!this.current) throw new Error('No subtitle loaded')
    return this.current
  }

  clear(): void {
    this.current = null
  }

  state(): ActiveSubtitleState | null {
    if (!this.current) return null
    return {
      movieKey: this.current.movieKey,
      path: this.current.path,
      fileName: this.current.fileName,
      source: this.current.source,
      language: this.current.language,
      cues: this.current.cues.length,
      subtitleHash: this.current.subtitleHash
    }
  }
}
