import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { connect, type Socket } from 'node:net'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { PlaybackState, TrackInfo } from '../../src/shared/types.ts'

const OBSERVED = [
  'pause',
  'time-pos',
  'duration',
  'volume',
  'speed',
  'mute',
  'sid',
  'aid',
  'sub-visibility',
  'track-list',
  'media-title',
  'path',
  'audio-delay',
  'sub-delay',
  'video-params/w',
  'video-params/h'
] as const

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/**
 * Thin mpv JSON IPC client. mpv is the media engine; we never decode video
 * ourselves. Each call is `{command: [...], request_id}` on a newline framed
 * JSON stream, as documented in the mpv manual (input.rst).
 */
export class MpvClient extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null
  private socket: Socket | null = null
  private buffer = ''
  private requestId = 0
  private pending = new Map<number, Pending>()
  private props = new Map<string, unknown>()
  private stderrTail = ''
  private disposed = false
  private ipcPath: string
  private readyPromise: Promise<void> | null = null

  constructor(
    private readonly exe: string,
    private readonly options: { wid?: string; extraArgs?: string[] } = {}
  ) {
    super()
    this.ipcPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\personaplay-${process.pid}-${randomUUID().slice(0, 8)}`
        : path.join(tmpdir(), `personaplay-${process.pid}-${randomUUID().slice(0, 8)}.sock`)
  }

  get playerPath(): string {
    return this.exe
  }

  get lastError(): string {
    return this.stderrTail.trim()
  }

  async start(): Promise<void> {
    if (this.readyPromise) return this.readyPromise
    this.readyPromise = this.launch()
    return this.readyPromise
  }

  private async launch(): Promise<void> {
    const args = [
      `--input-ipc-server=${this.ipcPath}`,
      '--idle=yes',
      '--force-window=no',
      '--terminal=no',
      '--msg-level=all=warn',
      '--hwdec=auto-safe',
      '--vo=gpu',
      '--keep-open=always',
      '--osc=no',
      '--osd-level=1',
      '--sub-auto=no',
      '--audio-file-auto=no',
      '--screenshot-format=png',
      '--screenshot-tag-colorspace=yes',
      `--screenshot-directory=${path.join(tmpdir(), 'personaplay-shots')}`,
      '--ytdl=no',
      '--input-default-bindings=yes',
      '--input-vo-keyboard=yes'
    ]
    if (this.options.wid) args.push(`--wid=${this.options.wid}`)
    if (this.options.extraArgs) args.push(...this.options.extraArgs)

    this.proc = spawn(this.exe, args, { windowsHide: true, stdio: 'pipe' })
    this.proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      this.stderrTail = (this.stderrTail + text).slice(-4000)
      for (const line of text.split('\n')) {
        if (/error|failed|cannot|could not/i.test(line)) this.emit('log', line.trim())
      }
    })
    this.proc.on('exit', (code) => {
      if (this.disposed) return
      this.emit('exit', code)
      for (const [, p] of this.pending) {
        clearTimeout(p.timer)
        p.reject(new Error('mpv exited'))
      }
      this.pending.clear()
    })

    await this.connectWithRetry()
  }

  private async connectWithRetry(attempts = 60): Promise<void> {
    let lastError: Error = new Error('mpv IPC socket not ready')
    for (let i = 0; i < attempts; i++) {
      try {
        await this.connectOnce()
        await this.observeAll()
        return
      } catch (error) {
        lastError = error as Error
        await new Promise((r) => setTimeout(r, 150))
      }
    }
    throw lastError
  }

  private connectOnce(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = connect(this.ipcPath)
      const onError = (error: Error): void => {
        socket.destroy()
        reject(error)
      }
      socket.once('error', onError)
      socket.once('connect', () => {
        socket.off('error', onError)
        this.socket = socket
        socket.setEncoding('utf8')
        socket.on('data', (chunk: string) => this.onData(chunk))
        socket.on('error', () => undefined)
        socket.on('close', () => this.emit('disconnect'))
        resolve()
      })
    })
  }

  private async observeAll(): Promise<void> {
    // mpv only accepts integer reply_userdata for observe_property.
    let id = 1
    for (const name of OBSERVED) {
      try {
        await this.command('observe_property', id, name)
      } catch (error) {
        this.emit('log', `observe ${name} failed: ${(error as Error).message}`)
      }
      id++
    }
  }

  private onData(chunk: string): void {
    this.buffer += chunk
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 1)
      if (line.trim()) this.onMessage(line)
      index = this.buffer.indexOf('\n')
    }
  }

  private onMessage(line: string): void {
    let message: any
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (typeof message.request_id === 'number') {
      const pending = this.pending.get(message.request_id)
      if (!pending) return
      this.pending.delete(message.request_id)
      clearTimeout(pending.timer)
      if (message.error && message.error !== 'success') {
        pending.reject(new Error(`${message.error}: ${message.command?.join(' ')}`))
      } else {
        pending.resolve(message.data)
      }
      return
    }
    if (message.event === 'property-change') {
      this.props.set(message.name, message.data)
      this.emit('property', message.name, message.data)
      return
    }
    if (message.event) this.emit('mpv-event', message.event, message)
  }

  command(...args: unknown[]): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.socket) return reject(new Error('mpv IPC is not connected'))
      const id = ++this.requestId
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`mpv command timed out: ${args.join(' ')}`))
      }, 15000)
      this.pending.set(id, { resolve, reject, timer })
      this.socket.write(JSON.stringify({ command: args, request_id: id }) + '\n')
    })
  }

  getProperty<T = unknown>(name: string): T | undefined {
    return this.props.get(name) as T | undefined
  }

  async setProperty(name: string, value: unknown): Promise<void> {
    await this.command('set_property', name, value)
  }

  async load(file: string): Promise<void> {
    await this.command('loadfile', file, 'replace')
    this.props.clear()
  }

  snapshot(): PlaybackState {
    const tracks = (this.getProperty<TrackInfo[]>('track-list') ?? []).map(normalizeTrack)
    return {
      file: (this.getProperty<string>('path') as string) ?? '',
      title: (this.getProperty<string>('media-title') as string) ?? '',
      playing: !this.getProperty<boolean>('pause'),
      timePos: this.getProperty<number>('time-pos') ?? 0,
      duration: this.getProperty<number>('duration') ?? 0,
      volume: this.getProperty<number>('volume') ?? 100,
      speed: this.getProperty<number>('speed') ?? 1,
      muted: this.getProperty<boolean>('mute') ?? false,
      subVisible: this.getProperty<boolean>('sub-visibility') ?? true,
      fullscreen: false,
      audioDelay: this.getProperty<number>('audio-delay') ?? 0,
      subDelay: this.getProperty<number>('sub-delay') ?? 0,
      tracks,
      audioId: this.getProperty<number>('aid') ?? 0,
      subId: this.getProperty<number>('sid') ?? 0,
      secondarySubtitle: ''
    }
  }

  async screenshot(targetDir: string, mode: 'video' | 'subtitles' = 'subtitles'): Promise<string> {
    const file = path.join(targetDir, `personaplay-${Date.now()}.png`)
    await this.command('screenshot-to-file', file, mode)
    return file
  }

  dispose(): void {
    this.disposed = true
    this.socket?.destroy()
    this.socket = null
    this.proc?.kill()
    this.proc = null
  }
}

function normalizeTrack(raw: any): TrackInfo {
  return {
    id: Number(raw?.id ?? 0),
    type: raw?.type === 'audio' ? 'audio' : raw?.type === 'sub' ? 'sub' : 'video',
    title: String(raw?.title ?? raw?.lang ?? ''),
    lang: String(raw?.lang ?? ''),
    selected: Boolean(raw?.selected),
    external: Boolean(raw?.external)
  }
}
