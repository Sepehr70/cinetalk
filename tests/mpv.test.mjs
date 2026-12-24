import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { MpvClient } from '../electron/main/mpv.ts'

const mpvPath = path.resolve('vendor/mpv/mpv.exe')
const sample = process.env.MPV_TEST_VIDEO || path.join(os.tmpdir(), 'sample.mp4')
const canRun = fs.existsSync(mpvPath) && fs.existsSync(sample)

function waitFor(predicate, timeoutMs = 12000) {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve(true)
      if (Date.now() - started > timeoutMs) return reject(new Error('timeout'))
      setTimeout(tick, 100)
    }
    tick()
  })
}

test('mpv loads a video, reports duration and accepts a subtitle', { skip: !canRun && 'mpv or sample video missing' }, async () => {
  const client = new MpvClient(mpvPath, { extraArgs: ['--vo=null', '--ao=null', '--really-quiet'] })
  try {
    await client.start()
    await client.load(sample)

    await waitFor(() => (client.getProperty('duration') ?? 0) > 0)
    const duration = client.getProperty('duration')
    assert.ok(duration > 1, `duration should be positive, got ${duration}`)

    await client.setProperty('speed', 1.5)
    await waitFor(() => client.getProperty('speed') === 1.5, 3000)
    assert.equal(client.getProperty('speed'), 1.5)
    await client.setProperty('speed', 1)

    await client.setProperty('pause', false)
    await waitFor(() => (client.getProperty('time-pos') ?? 0) > 0.3)
    assert.ok(client.getProperty('time-pos') > 0)

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'personaplay-mpv-'))
    const sub = path.join(dir, 'test.srt')
    fs.writeFileSync(sub, '1\n00:00:00,500 --> 00:00:04,000\nHello from the script.\n', 'utf8')
    await client.command('sub-add', sub, 'select', 'en', 'English')
    await waitFor(() => Boolean(client.getProperty('sid')))
    assert.ok(client.getProperty('sid'))

    const snapshot = client.snapshot()
    assert.equal(snapshot.playing, true)
    assert.ok(snapshot.tracks.some((track) => track.type === 'sub'))
    fs.rmSync(dir, { recursive: true, force: true })
  } finally {
    client.dispose()
  }
})

test('mpv rejects an unknown command without hanging', { skip: !canRun && 'mpv or sample video missing' }, async () => {
  const client = new MpvClient(mpvPath, { extraArgs: ['--vo=null', '--ao=null', '--really-quiet'] })
  try {
    await client.start()
    await assert.rejects(() => client.command('not_a_command'), /invalid parameter|not_a_command/)
  } finally {
    client.dispose()
  }
})
