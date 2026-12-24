import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Opens a film in the app, drives its real UI over the Electron debugging port
 * and checks the visible result. No OS mouse or keyboard input is used.
 *
 *   node scripts/probe-ui.mjs <video>
 *
 * Optional environment for the real subtitle + chat path:
 *   PROBE_OS_KEY=<OpenSubtitles API key>   fills Settings and runs Auto sub
 *   PROBE_OS_USER / PROBE_OS_PASS          optional OpenSubtitles account
 *   PROBE_CHAT_MESSAGE="..."               chat text sent after the script is ready
 */
const video = process.argv[2] ?? 'C:\\Users\\tak\\Downloads\\TheWonderfulStoryofHenrySugar.mp4'
const port = 9333
const installed = process.env.PROBE_INSTALLED === '1'
const exe = process.env.PROBE_EXE ?? path.resolve('node_modules/electron/dist/electron.exe')
const args = installed
  ? [`--remote-debugging-port=${port}`]
  : [process.env.PROBE_APP ?? path.resolve('.'), `--remote-debugging-port=${port}`]
const env = {
  ...process.env,
  CINETALK_OPEN: video
}
if (!installed) env.CINETALK_DATA_DIR = path.resolve('.devdata')
const dataDir = installed ? path.join(process.env.APPDATA ?? '', 'CineTalk') : path.resolve('.devdata')
const shotsDir = installed
  ? path.join(process.env.LOCALAPPDATA ?? '', 'CineTalk', 'cache', 'screenshots')
  : path.join(dataDir, 'cache', 'screenshots')
const subtitleCacheDir = installed
  ? path.join(process.env.LOCALAPPDATA ?? '', 'CineTalk', 'cache', 'subtitles')
  : path.join(dataDir, 'cache', 'subtitles')
const osKey = process.env.PROBE_OS_KEY ?? ''
const osUser = process.env.PROBE_OS_USER ?? ''
const osPass = process.env.PROBE_OS_PASS ?? ''
const chatMessage = process.env.PROBE_CHAT_MESSAGE ?? 'What are you thinking right now?'
const chatTime = Number(process.env.PROBE_CHAT_TIME ?? 600)
delete env.CINETALK_CAPTURE
delete env.PERSONAPLAY_OPEN
delete env.PERSONAPLAY_CAPTURE
delete env.PERSONAPLAY_DATA_DIR

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  [${detail}]` : ''}`)
}

const child = spawn(exe, args, {
  env,
  stdio: ['ignore', 'pipe', 'pipe']
})
let appLog = ''
child.stdout.on('data', (d) => (appLog += d))
child.stderr.on('data', (d) => (appLog += d))

let ws
try {
  let page = null
  for (let i = 0; i < 80 && !page; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      page = list.find((t) => t.type === 'page' && t.url.includes('index.html'))
    } catch {
      /* not up yet */
    }
    if (!page) await sleep(300)
  }
  if (!page) throw new Error('devtools page target not found')

  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  let seq = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(JSON.stringify(msg.error)))
      else resolve(msg.result)
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? JSON.stringify(res.exceptionDetails))
    return res.result.value
  }
  const bodyText = () => evaluate('document.body.innerText')
  const waitFor = async (fn, timeout = 30000, interval = 300) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      const value = await fn()
      if (value) return value
      await sleep(interval)
    }
    return null
  }
  const fillInput = (selector, value) =>
    evaluate(`(() => {
      const el = ${selector}
      if (!el) return false
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
      setter.call(el, ${JSON.stringify(value)})
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })()`)

  const bridge = await waitFor(async () => {
    try {
      return await evaluate(`typeof window.persona === 'object' && window.persona !== null`)
    } catch {
      return false
    }
  }, 15000)
  if (!bridge) {
    console.log('window.persona missing; body text:', (await bodyText()).slice(0, 200))
  }
  const status = await evaluate(`(async () => {
    for (let i = 0; i < 80; i++) {
      const s = await window.persona.status()
      if (s.mpvPath) return s
      await new Promise((r) => setTimeout(r, 250))
    }
    return null
  })()`)
  check('app status: mpv ready', Boolean(status?.mpvPath), status?.mpvPath ?? 'none')

  const methods = await evaluate(
    `['status','info','fetchSubtitles','chooseSubtitle','setSubtitleMode','getSubtitleMode','activeSubtitle','chatSend','getSettings','saveSettings','testProvider'].map((k) => typeof window.persona[k]).join(',')`
  )
  check('preload exposes every UI method', !methods.includes('undefined'), methods)

  const filmLoaded = await waitFor(
    () => evaluate(`document.querySelector('.titlebar-file')?.textContent?.includes('TheWonderfulStoryofHenrySugar') === true`),
    25000
  )
  check('startup file opens in the player', Boolean(filmLoaded))
  const durationReady = await waitFor(
    () => evaluate(`(() => { const t = document.querySelector('.controls .time')?.textContent ?? ''; return !t.includes('00:00:00 / 00:00:00') })()`),
    15000
  )
  check('video duration is reported', Boolean(durationReady))
  const initial = await bodyText()
  console.log('--- visible UI text ---')
  console.log(initial.split('\n').filter(Boolean).slice(0, 40).join(' | '))
  console.log('-----------------------')
  check('title bar shows the film', initial.includes('TheWonderfulStoryofHenrySugar'))
  check(
    'film chat opens without a subtitle',
    await evaluate(
      `Boolean(document.querySelector('.chat-panel.movie-mode .movie-hint')) && (document.querySelector('.chat-panel .eyebrow')?.textContent ?? '').toLowerCase().includes('talking to the film')`
    )
  )
  check(
    'character chat is gated without a subtitle',
    await evaluate(
      `Boolean(document.querySelector('.characters-tab:disabled')) && !document.querySelector('.character-roster') && !document.querySelector('.cast-picker')`
    )
  )
  check(
    'film chat input is available without a subtitle',
    await evaluate(`Boolean(document.querySelector('.chat-input.movie-input textarea'))`)
  )
  check(
    'chat panel offers subtitle buttons when empty',
    initial.includes('Load subtitle file') && initial.includes('Find subtitle online')
  )
  check('subtitle pill starts in MANUAL', initial.includes('SUB: MANUAL'))
  check('subtitle visibility pill exists', initial.includes('SUB: SHOWN'))
  check('fullscreen button exists', await evaluate(`[...document.querySelectorAll('button')].some((b) => b.title.startsWith('Fullscreen'))`))
  check('auto and manual subtitle buttons exist', initial.includes('⇩ Auto sub') && initial.includes('＋ Manual sub'))
  check('status bar: model connected', initial.includes('model connected'))
  let osKeyWasSaved = false
  try {
    const pre = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'))
    osKeyWasSaved = Boolean(pre.opensubtitles?.apiKey)
  } catch {
    /* no settings file yet */
  }
  check(
    osKeyWasSaved ? 'status bar: OpenSubtitles key is already saved' : 'status bar: no subtitle key',
    osKeyWasSaved ? initial.includes('OpenSubtitles ready') : initial.includes('no subtitle key')
  )

  const time1 = await evaluate(`document.querySelector('.controls .time')?.textContent ?? ''`)
  await sleep(2500)
  const time2 = await evaluate(`document.querySelector('.controls .time')?.textContent ?? ''`)
  check('playback time advances', time1 !== time2 && time2.length > 0, `${time1.trim()} -> ${time2.trim()}`)

  await evaluate(`window.persona.command('seek', 60)`)
  await sleep(1200)
  const afterSeek = await evaluate(`document.querySelector('.controls .time')?.textContent ?? ''`)
  check('seek to 01:00 works', /01:0\d/.test(afterSeek), afterSeek.replace(/\s+/g, ' ').trim())

  const playBefore = await evaluate(`document.querySelector('button.play')?.textContent ?? ''`)
  await evaluate(`document.querySelector('button.play').click()`)
  await sleep(900)
  const playAfter = await evaluate(`document.querySelector('button.play')?.textContent ?? ''`)
  check('play/pause button toggles', playBefore !== playAfter, `${playBefore} -> ${playAfter}`)
  await evaluate(`document.querySelector('button.play').click()`)

  // Fullscreen: the video fills the whole window and controls stay hidden until asked.
  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.title.startsWith('Fullscreen')).click()`)
  const enteredFs = await waitFor(() => evaluate(`document.body.classList.contains('is-fullscreen')`), 6000)
  check('fullscreen button enters fullscreen', Boolean(enteredFs))
  const fsFull = await waitFor(
    () =>
      evaluate(`(() => {
        const controls = document.querySelector('.controls')
        const titlebar = document.querySelector('.titlebar')
        const stage = document.querySelector('.video-stage')
        const hidden = !controls || getComputedStyle(controls).display === 'none'
        const s = stage?.getBoundingClientRect()
        const ok = hidden && Boolean(titlebar && getComputedStyle(titlebar).display === 'none') &&
          s && Math.abs(s.width - window.innerWidth) <= 2 && Math.abs(s.height - window.innerHeight) <= 2
        return ok
          ? JSON.stringify({ width: Math.round(s.width), height: Math.round(s.height), windowWidth: window.innerWidth, windowHeight: window.innerHeight })
          : ''
      })()`),
    6000
  )
  check('fullscreen hides controls and fills the whole window with video', Boolean(fsFull), String(fsFull ?? ''))

  // A key press reveals the controls for a moment; the video shrinks to make room.
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }))`)
  const fsShown = await waitFor(
    () =>
      evaluate(`(() => {
        const controls = document.querySelector('.controls')
        const stage = document.querySelector('.video-stage')
        if (!controls || getComputedStyle(controls).display === 'none') return ''
        const c = controls.getBoundingClientRect()
        const s = stage.getBoundingClientRect()
        return c.height > 0 && s.height < window.innerHeight - 10 && Math.abs(s.width - window.innerWidth) <= 2
          ? JSON.stringify({ controlsHeight: Math.round(c.height), stageHeight: Math.round(s.height), windowHeight: window.innerHeight })
          : ''
      })()`),
    5000
  )
  check('fullscreen controls appear on demand without covering the video', Boolean(fsShown), String(fsShown ?? ''))
  const fsHiddenAgain = await waitFor(
    () => evaluate(`(() => { const c = document.querySelector('.controls'); return !c || getComputedStyle(c).display === 'none' })()`),
    6000
  )
  check('fullscreen controls hide again automatically', Boolean(fsHiddenAgain))

  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  const leftFs = await waitFor(() => evaluate(`!document.body.classList.contains('is-fullscreen')`), 6000)
  check('Escape exits fullscreen', Boolean(leftFs))

  // Help dialog: ? opens it and Escape closes it.
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }))`)
  const helpOpen = await waitFor(() => evaluate(`Boolean(document.querySelector('.modal.help'))`), 4000)
  const helpText = helpOpen ? await bodyText() : ''
  check('? opens the help dialog', Boolean(helpOpen))
  check(
    'help lists the keyboard shortcuts',
    helpText.toLowerCase().includes('keyboard shortcuts') && helpText.includes('Seek back 10 seconds')
  )
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  const helpClosed = await waitFor(() => evaluate(`!document.querySelector('.modal.help')`), 4000)
  check('Escape closes the help dialog', Boolean(helpClosed))

  // Mute shortcut.
  const muteBefore = await evaluate(`document.querySelector('.volume button')?.textContent ?? ''`)
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' }))`)
  const muteAfter = await waitFor(async () => {
    const t = await evaluate(`document.querySelector('.volume button')?.textContent ?? ''`)
    return t !== muteBefore ? t : null
  }, 4000)
  check('M key toggles mute', Boolean(muteAfter), `${muteBefore} -> ${muteAfter}`)
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' }))`)
  await sleep(500)

  await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '⧉ Snap').click()`)
  const snapToast = await waitFor(async () => {
    const t = await bodyText()
    return t.includes('Screenshot saved:') ? t : null
  }, 5000)
  check('screenshot button saves a file', Boolean(snapToast))
  const shots = fs.existsSync(shotsDir) ? fs.readdirSync(shotsDir) : []
  check('screenshot file exists on disk', shots.length > 0, shots.slice(-1).join('') || shotsDir)

  if (!osKey) {
    // Without a key: the old gating path only.
    await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '⇩ Auto sub').click()`)
    const autoText = await waitFor(async () => {
      const t = await bodyText()
      return t.includes('No OpenSubtitles API key set') ? t : null
    }, 8000)
    check('auto subtitle reports the missing OpenSubtitles key', Boolean(autoText))
    check('auto subtitle switches the pill to AUTO', Boolean(autoText?.includes('SUB: AUTO')))

    await evaluate(`document.querySelector('.sub-mode-pill').click()`)
    const manualAgain = await waitFor(async () => {
      const t = await bodyText()
      return t.includes('SUB: MANUAL') && t.includes('Subtitle mode: MANUAL') ? t : null
    }, 5000)
    check('pill switches back to MANUAL', Boolean(manualAgain))
  }

  await evaluate(`document.querySelector('button[title="Settings"]').click()`)
  await waitFor(async () => (await bodyText()).includes('Language model'), 5000)
  const formState = await evaluate(`(() => {
    const select = document.querySelector('.modal.settings select')
    const inputs = [...document.querySelectorAll('.modal.settings input')]
    const passwords = inputs.filter((i) => i.type === 'password')
    const texts = inputs.filter((i) => i.type === 'text')
    return JSON.stringify({
      provider: select?.value ?? null,
      model: texts[0]?.value ?? null,
      baseUrl: texts[1]?.value ?? null,
      keyMasked: passwords[0]?.value.includes('•') ?? false,
      key: passwords[0]?.value ?? ''
    })
  })()`)
  const form = JSON.parse(formState)
  console.log('settings form:', JSON.stringify({ ...form, key: form.keyMasked ? `${form.key.slice(0, 4)}… (masked)` : form.key ? 'visible' : 'empty' }))
  check('settings shows provider gemini', form.provider === 'gemini', form.provider)
  check('settings shows working Gemini model', form.model === 'gemini-flash-lite-latest', form.model)
  check('API key is masked in the UI', form.keyMasked)

  // New settings UI: status chips, reveal buttons, subtitle appearance and help links.
  const settingsUi = await evaluate(`(() => {
    const modal = document.querySelector('.modal.settings')
    const txt = modal?.innerText ?? ''
    const selects = [...(modal?.querySelectorAll('select') ?? [])]
    const sizeSelect = selects.find((s) => [...s.options].some((o) => o.value === '100'))
    return JSON.stringify({
      statusChips: modal?.querySelectorAll('.status-chip').length ?? 0,
      revealButtons: modal?.querySelectorAll('.eye-btn').length ?? 0,
      hasAppearance: txt.toLowerCase().includes('subtitle appearance'),
      hasHelpSection: txt.includes('Keyboard shortcuts'),
      size: sizeSelect?.value ?? null,
      hasOpenData: txt.includes('Open data folder'),
      providerLabel: selects[0]?.selectedOptions?.[0]?.textContent ?? ''
    })
  })()`)
  const su = JSON.parse(settingsUi)
  console.log('settings ui:', settingsUi)
  check('settings shows live status chips', su.statusChips === 3, String(su.statusChips))
  check('settings has reveal buttons for secret fields', su.revealButtons === 3, String(su.revealButtons))
  check('settings has subtitle appearance controls', su.hasAppearance && su.size === '100', `${su.hasAppearance}/${su.size}`)
  check('settings shows a readable provider name', /Gemini/.test(su.providerLabel), su.providerLabel)
  check('settings links to help and data folder', su.hasHelpSection && su.hasOpenData, `${su.hasHelpSection}/${su.hasOpenData}`)

  // Reveal button toggles a password field and back.
  await evaluate(`document.querySelector('.modal.settings .eye-btn').click()`)
  const revealed = await waitFor(() => evaluate(`document.querySelector('.modal.settings .secret-field input')?.type === 'text'`), 3000)
  check('Show button reveals the secret value', Boolean(revealed))
  await evaluate(`document.querySelector('.modal.settings .eye-btn').click()`)
  const rehidden = await waitFor(() => evaluate(`document.querySelector('.modal.settings .secret-field input')?.type === 'password'`), 3000)
  check('Hide button masks the secret value again', Boolean(rehidden))

  // Validation blocks a broken base URL instead of saving it.
  const baseUrlSel = `[...document.querySelectorAll('.modal.settings input')].filter((i) => i.type === 'text')[1]`
  await fillInput(baseUrlSel, 'not-a-url')
  await evaluate(`[...document.querySelectorAll('.modal.settings button')].find((b) => b.textContent.includes('Test connection')).click()`)
  const formError = await waitFor(async () => {
    const t = await evaluate(`document.querySelector('.modal.settings .form-error')?.textContent ?? ''`)
    return t ? t : null
  }, 3000)
  check('settings validation catches a bad base URL', Boolean(formError && formError.includes('http')), String(formError))
  await fillInput(baseUrlSel, 'https://generativelanguage.googleapis.com')
  await sleep(200)

  await evaluate(`[...document.querySelectorAll('.modal.settings button')].find((b) => b.textContent.includes('Test connection')).click()`)
  const verdict = await waitFor(async () => {
    const t = await evaluate(`document.querySelector('.test-result')?.textContent ?? ''`)
    return t.trim() ? t.trim() : null
  }, 90000)
  console.log('test connection result:', verdict)
  check('Test connection reaches real Gemini', Boolean(verdict?.startsWith('✓')), verdict ?? 'no result')

  if (osKey) {
    await fillInput(`[...document.querySelectorAll('.modal.settings input')].filter((i) => i.type === 'password')[1]`, osKey)
    if (osUser) await fillInput(`[...document.querySelectorAll('.modal.settings input')].filter((i) => i.type === 'text')[2]`, osUser)
    if (osPass) await fillInput(`[...document.querySelectorAll('.modal.settings input')].filter((i) => i.type === 'password')[2]`, osPass)
    const keyFieldsFilled = await evaluate(`(() => {
      const passwords = [...document.querySelectorAll('.modal.settings input')].filter((i) => i.type === 'password')
      return passwords[1]?.value.length > 0
    })()`)
    check('OpenSubtitles API key is entered in Settings', keyFieldsFilled)
  }

  // Subtitle appearance: choose color, outline and position before saving.
  const appearanceUi = await evaluate(`(() => {
    const setSel = (sel, value) => {
      const el = document.querySelector(sel)
      if (!el) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
      setter.call(el, value)
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    }
    const okColor = setSel('.modal.settings .sub-color-select', '#FFD27D')
    const okBorder = setSel('.modal.settings .sub-border-select', 'thick')
    const okPos = setSel('.modal.settings .sub-position-select', 'top')
    return JSON.stringify({ okColor, okBorder, okPos })
  })()`)
  const au = JSON.parse(appearanceUi)
  check('settings has color, outline and position controls for subtitles', au.okColor && au.okBorder && au.okPos, appearanceUi)
  await sleep(200)

  await evaluate(`[...document.querySelectorAll('.modal.settings button')].find((b) => b.textContent.trim() === 'Save settings').click()`)
  const savedToast = await waitFor(async () => {
    const t = await bodyText()
    return t.includes('Settings saved') && !(await evaluate(`Boolean(document.querySelector('.modal.settings'))`)) ? t : null
  }, 5000)
  check('settings save closes the modal and confirms', Boolean(savedToast))
  const settingsFile = path.join(dataDir, 'settings.json')
  const savedSettings = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : ''
  let savedKeyEncrypted = false
  let savedOsKeyEncrypted = false
  try {
    const parsed = JSON.parse(savedSettings)
    savedKeyEncrypted = String(parsed.provider?.apiKey ?? '').startsWith('enc:v1:')
    savedOsKeyEncrypted = String(parsed.opensubtitles?.apiKey ?? '').startsWith('enc:v1:')
    check('settings file keeps provider gemini', parsed.provider?.kind === 'gemini' && parsed.provider?.model === 'gemini-flash-lite-latest', `${parsed.provider?.kind}/${parsed.provider?.model}`)
    check('settings file stores subtitle size', parsed.subtitleSize === 100, String(parsed.subtitleSize))
    check(
      'settings file stores subtitle color, outline and position',
      parsed.subtitleColor === '#FFD27D' && parsed.subtitleBorder === 'thick' && parsed.subtitlePosition === 'top',
      `${parsed.subtitleColor}/${parsed.subtitleBorder}/${parsed.subtitlePosition}`
    )
    check('existing installs do not see the first-run guide again', parsed.welcomeSeen === true, String(parsed.welcomeSeen))
    if (osKey) check('OpenSubtitles API key is stored encrypted', savedOsKeyEncrypted, savedOsKeyEncrypted ? 'enc:v1' : 'plain text')
  } catch {
    check('settings file is valid JSON', false, settingsFile)
  }
  console.log('settings file:', settingsFile, 'provider key encrypted:', savedKeyEncrypted, 'opensubtitles key encrypted:', savedOsKeyEncrypted)
  const secrets = JSON.parse(fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : '{}')
  check('API key is not stored in clear text', savedKeyEncrypted || secrets.provider?.apiKey === '' || !String(secrets.provider?.apiKey ?? '').startsWith('AQ.'), savedKeyEncrypted ? 'enc:v1' : 'plain text')

  if (osKey) {
    const osReady = await waitFor(async () => {
      const t = await bodyText()
      return t.includes('OpenSubtitles ready') ? t : null
    }, 8000)
    check('status bar shows OpenSubtitles ready', Boolean(osReady))

    // Start Auto sub from an empty cache and no loaded subtitle so the download path is tested.
    try {
      if (fs.existsSync(subtitleCacheDir)) {
        for (const name of fs.readdirSync(subtitleCacheDir)) fs.rmSync(path.join(subtitleCacheDir, name), { force: true })
      }
    } catch {
      /* ignore */
    }
    await evaluate(`window.persona.openMedia(${JSON.stringify(video)})`)
    await waitFor(async () => {
      try {
        const sub = await evaluate(`window.persona.activeSubtitle()`)
        return sub === null ? 'clear' : null
      } catch {
        return null
      }
    }, 15000, 300)
    await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '⇩ Auto sub').click()`)
    const active = await waitFor(async () => {
      try {
        const sub = await evaluate(`window.persona.activeSubtitle()`)
        return sub && sub.cues > 100 ? sub : null
      } catch {
        return null
      }
    }, 90000, 500)
    if (!active) {
      const t = await bodyText()
      console.log('--- UI text while waiting for auto subtitle ---')
      console.log(t.split('\n').filter(Boolean).slice(-15).join(' | '))
    }
    check('auto subtitle downloads and loads a real subtitle', Boolean(active), active ? `${active.cues} cues, source=${active.source}, lang=${active.language}` : 'none')
    if (active) {
      check('active subtitle comes from OpenSubtitles (not cache)', active.source === 'auto', active.source)
      check('downloaded subtitle is the English track', active.language === 'en', active.language)
      check('subtitle file exists in the cache folder', fs.existsSync(active.path) && active.path.startsWith(subtitleCacheDir), active.path)
      const cacheFiles = fs.existsSync(subtitleCacheDir) ? fs.readdirSync(subtitleCacheDir) : []
      console.log('subtitle cache files:', cacheFiles.join(', '))
    }

    const script = await waitFor(async () => {
      try {
        return await evaluate(`window.persona.getScript()`)
      } catch {
        return null
      }
    }, 240000, 1000)
    if (!script) {
      const t = await bodyText()
      console.log('--- UI text while waiting for script ---')
      console.log(t.split('\n').filter(Boolean).slice(-15).join(' | '))
      console.log('--- app log tail ---')
      console.log(appLog.split('\n').slice(-25).join('\n'))
    }
    check('character script is built from the downloaded subtitle', Boolean(script) && script.cues?.length > 100 && script.characters?.length > 0, script ? `${script.cues.length} cues, ${script.characters.length} characters` : 'none')
    if (script) {
      check('script is refined by the real Gemini model', script.attribution === 'heuristic+llm', script.attribution)
      console.log('characters:', script.characters.slice(0, 8).map((c) => `${c.name}(${c.lineCount})`).join(', '))
    }
    const rosterCount = await waitFor(async () => {
      const n = await evaluate(`document.querySelectorAll('.character-roster .char-chip').length`)
      return n > 0 ? n : null
    }, 10000, 300)
    check('character roster is visible in the chat panel', Boolean(rosterCount), String(rosterCount ?? 0))
    const afterScript = await bodyText()
    check('status bar shows lines and characters', /\d+ lines · \d+ characters/.test(afterScript), (afterScript.match(/\d+ lines · \d+ characters · \w+/) ?? [''])[0])
    check('chat input is available after the subtitle loads', await evaluate(`Boolean(document.querySelector('.chat-input textarea'))`))

    // Hide subtitles on the video: the AI script and chat must keep working.
    const visShown = await evaluate(`document.querySelector('.sub-vis-pill')?.textContent?.trim() ?? ''`)
    check('subtitle visibility pill starts SHOWN', visShown === 'SUB: SHOWN', visShown)
    await evaluate(`document.querySelector('.sub-vis-pill').click()`)
    const visHidden = await waitFor(async () => {
      const t = await evaluate(`document.querySelector('.sub-vis-pill')?.textContent?.trim() ?? ''`)
      return t === 'SUB: HIDDEN' ? t : null
    }, 5000)
    check('subtitle can be hidden from the video', Boolean(visHidden), String(visHidden))
    const scriptWhileHidden = await evaluate(`window.persona.getScript()`)
    check(
      'AI script stays loaded while subtitles are hidden',
      Boolean(scriptWhileHidden) && scriptWhileHidden.cues?.length > 100,
      scriptWhileHidden ? `${scriptWhileHidden.cues.length} cues` : 'none'
    )

    if (script && script.characters?.length) {
      await evaluate(`window.persona.command('seek', ${chatTime})`)
      await sleep(1200)
      const nowTime = await evaluate(`document.querySelector('.controls .time')?.textContent ?? ''`)
      console.log('chat time on screen:', nowTime.replace(/\s+/g, ' ').trim())
      const character = script.characters[0].name
      await fillInput(`document.querySelector('.chat-input textarea')`, chatMessage)
      await sleep(200)
      await evaluate(`document.querySelector('.chat-input button[type="submit"]').click()`)
      const reply = await waitFor(async () => {
        const t = await evaluate(`(() => {
          const bubbles = [...document.querySelectorAll('.bubble.assistant .bubble-text')]
          return bubbles.length ? bubbles[bubbles.length - 1].textContent ?? '' : ''
        })()`)
        const pending = await evaluate(`Boolean(document.querySelector('.typing'))`)
        return !pending && t.trim() ? t.trim() : null
      }, 120000, 700)
      if (!reply) {
        const t = await bodyText()
        console.log('--- UI text while waiting for chat reply ---')
        console.log(t.split('\n').filter(Boolean).slice(-15).join(' | '))
      }
      check('chat returns a reply from real Gemini', Boolean(reply), reply ? reply.slice(0, 120).replace(/\n/g, ' / ') : 'none')
      if (reply) {
        const lines = reply.split('\n').filter((l) => l.trim().length > 0)
        check('chat reply respects the 3-line limit', lines.length <= 3, `${lines.length} line(s)`)
        console.log('chat character:', character)
        console.log('chat reply:', JSON.stringify(reply))
      }
      const hiddenDuringChat = await evaluate(`document.querySelector('.sub-vis-pill')?.textContent?.trim() ?? ''`)
      check('subtitles stay hidden during chat', hiddenDuringChat === 'SUB: HIDDEN', hiddenDuringChat)
      await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }))`)
      const visShownAgain = await waitFor(async () => {
        const t = await evaluate(`document.querySelector('.sub-vis-pill')?.textContent?.trim() ?? ''`)
        return t === 'SUB: SHOWN' ? t : null
      }, 5000)
      check('H key shows subtitles again', Boolean(visShownAgain))
      try {
        const history = await evaluate(`window.persona.chatHistory(${JSON.stringify(character)})`)
        check('chat history is saved for this film and subtitle', Array.isArray(history) && history.length >= 2, `${history?.length ?? 0} messages`)
      } catch (error) {
        check('chat history is saved for this film and subtitle', false, error.message)
      }
    }

    // Pill switch mid-session asks for confirmation before resetting the chat.
    await evaluate(`window.__confirmMsg = null; window.confirm = (m) => { window.__confirmMsg = m; return true }`)
    await evaluate(`document.querySelector('.sub-mode-pill').click()`)
    const confirmText = await evaluate(`window.__confirmMsg`)
    check('switching subtitle mode mid-session asks to reset the chat', confirmText === 'Switching subtitles will reset the character chat. Continue?', String(confirmText))
    const manualAfterScript = await waitFor(async () => {
      const t = await bodyText()
      return t.includes('SUB: MANUAL') ? t : null
    }, 5000)
    check('pill switches to MANUAL after confirmation', Boolean(manualAfterScript))
  }

  // ---------------- new features ----------------
  const toastCss = await evaluate(`(async () => {
    document.body.classList.add('is-fullscreen')
    document.body.classList.remove('fs-controls')
    const bottom = getComputedStyle(document.querySelector('.toasts')).bottom
    document.body.classList.add('fs-controls')
    await new Promise((r) => setTimeout(r, 350))
    const opacity = getComputedStyle(document.querySelector('.toasts')).opacity
    document.body.classList.remove('is-fullscreen', 'fs-controls')
    return JSON.stringify({ bottom, opacity })
  })()`)
  const tc = JSON.parse(toastCss)
  check('fullscreen toasts move above the bar and hide while the bar is open', tc.bottom === '150px' && tc.opacity === '0', toastCss)

  // Help lists the new subtitle timing keys and the custom-key hint.
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }))`)
  const helpOpen2 = await waitFor(() => evaluate(`Boolean(document.querySelector('.modal.help'))`), 4000)
  const help2 = await evaluate(`document.querySelector('.modal.help')?.innerText ?? ''`)
  check(
    'help lists the subtitle timing keys and the custom key hint',
    Boolean(helpOpen2) && help2.includes('Show subtitles 0.5 s earlier') && help2.includes('Change these keys in Settings'),
    help2.slice(0, 80).replace(/\n/g, ' | ')
  )
  check(
    'help explains the film chat, timestamps, answer size and layout',
    help2.includes('Talk to the film itself') &&
      help2.includes('Letterboxd') &&
      help2.includes('▶ 00:12:30') &&
      help2.includes('Short / Full') &&
      help2.includes('film-chat key'),
    help2.includes('Talk to the film itself') ? 'film chat step present' : 'missing'
  )
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  await waitFor(() => evaluate(`!document.querySelector('.modal.help')`), 4000)

  check('preload exposes the drag and drop path helper', (await evaluate(`typeof window.persona.pathForFile`)) === 'function')

  // Usage counter.
  const usage = await evaluate(`window.persona.usage()`)
  check(
    'usage counter records real model requests',
    Boolean(usage) && usage.requests > 0 && usage.promptTokens > 0,
    usage ? `${usage.requests} requests, ${usage.promptTokens + usage.completionTokens} estimated tokens, kinds=${Object.keys(usage.byKind).join(',')}` : 'none'
  )

  // Error log: a real failed call is recorded and shown in Settings.
  await evaluate(`window.persona.importSubtitle('C:/definitely-missing-subtitle.srt').catch(() => null)`)
  const logEntries = await evaluate(`window.persona.errorLog()`)
  check(
    'error log records a real failure',
    Array.isArray(logEntries) && logEntries.some((entry) => /Subtitle file not found/.test(entry.message)),
    logEntries?.at(-1)?.message ?? 'none'
  )

  // Backup export.
  const backupPath = path.join(os.tmpdir(), `cinetalk-backup-${Date.now()}.db`)
  const backup = await evaluate(`window.persona.exportBackup(${JSON.stringify(backupPath)})`)
  const backupSize = fs.existsSync(backupPath) ? fs.statSync(backupPath).size : 0
  check('backup file is written to disk', Boolean(backup?.ok) && backupSize > 0, backup ? `${backup.message} (${backupSize} bytes)` : 'none')
  fs.rmSync(backupPath, { force: true })

  // Settings extras: shortcut editor, usage, error log, backup button.
  await evaluate(`document.querySelector('button[title="Settings"]').click()`)
  await waitFor(async () => {
    const t = await bodyText()
    if (!t.includes('Keyboard shortcuts')) return false
    return (await evaluate(`document.querySelectorAll('.modal.settings .log-row').length`)) > 0
  }, 6000)
  const extras = await evaluate(`(() => {
    const modal = document.querySelector('.modal.settings')
    const txt = modal?.innerText ?? ''
    return JSON.stringify({
      shortcutInputs: modal?.querySelectorAll('.shortcut-input').length ?? 0,
      hasUsage: txt.includes('Model requests:'),
      hasCost: txt.includes('Estimated cost:') && txt.includes('per 1M input tokens') && txt.includes('per request'),
      costLine: (txt.split('Estimated cost:')[1] ?? '').split(String.fromCharCode(10))[0].trim(),
      hasErrorLog: txt.toLowerCase().includes('error log') && (modal?.querySelectorAll('.log-row').length ?? 0) > 0,
      hasBackup: [...(modal?.querySelectorAll('button') ?? [])].some((b) => b.textContent.includes('Export backup')),
      hasReset: [...(modal?.querySelectorAll('button') ?? [])].some((b) => b.textContent.includes('Reset shortcuts'))
    })
  })()`)
  const ex = JSON.parse(extras)
  console.log('settings extras:', extras)
  check('settings has the shortcuts editor for every action', ex.shortcutInputs === 13, String(ex.shortcutInputs))
  check('settings shows real usage numbers', ex.hasUsage)
  check('settings shows the estimated cost for the saved model', ex.hasCost, String(ex.costLine).slice(0, 100))
  check('settings error log shows the recorded failure', ex.hasErrorLog)
  check('settings has backup and reset shortcut buttons', ex.hasBackup && ex.hasReset, `${ex.hasBackup}/${ex.hasReset}`)

  // Capture a new key for mute (8th action) and save.
  await evaluate(`(() => { const el = document.querySelectorAll('.shortcut-input')[7]; el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true })) })()`)
  const newKeyValue = await evaluate(`document.querySelectorAll('.shortcut-input')[7]?.value ?? ''`)
  check('shortcut capture records the new key', newKeyValue === 'N', newKeyValue)
  await evaluate(`[...document.querySelectorAll('.modal.settings button')].find((b) => b.textContent.trim() === 'Save settings').click()`)
  await waitFor(async () => !(await evaluate(`Boolean(document.querySelector('.modal.settings'))`)), 5000)
  let savedShortcut = null
  try {
    savedShortcut = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).shortcuts?.mute ?? null
  } catch {
    savedShortcut = null
  }
  check('custom shortcut is saved in settings', savedShortcut === 'n', String(savedShortcut))

  // The new key really mutes, then unmutes.
  const muteIconBefore = await evaluate(`document.querySelector('.volume button')?.textContent ?? ''`)
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))`)
  const muteByN = await waitFor(async () => {
    const t = await evaluate(`document.querySelector('.volume button')?.textContent ?? ''`)
    return t && t !== muteIconBefore ? t : null
  }, 6000)
  check('custom shortcut key works in the player', Boolean(muteByN), `${muteIconBefore} -> ${muteByN}`)
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))`)
  await waitFor(async () => ((await evaluate(`document.querySelector('.volume button')?.textContent ?? ''`)) === muteIconBefore ? true : false), 6000)

  // Reset shortcuts back to defaults.
  await evaluate(`document.querySelector('button[title="Settings"]').click()`)
  await waitFor(async () => (await bodyText()).includes('Keyboard shortcuts'), 5000)
  await evaluate(`[...document.querySelectorAll('.modal.settings button')].find((b) => b.textContent.includes('Reset shortcuts')).click()`)
  await sleep(200)
  await evaluate(`[...document.querySelectorAll('.modal.settings button')].find((b) => b.textContent.trim() === 'Save settings').click()`)
  await waitFor(async () => !(await evaluate(`Boolean(document.querySelector('.modal.settings'))`)), 5000)
  let shortcutReset = null
  try {
    shortcutReset = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).shortcuts?.mute ?? null
  } catch {
    shortcutReset = null
  }
  check('Reset shortcuts restores the default key', shortcutReset === 'm', String(shortcutReset))

  if (osKey) {
    // Cast picker: list and a typed name.
    const castInfo = await evaluate(`(() => {
      const sel = document.querySelector('.cast-select')
      return JSON.stringify({ options: sel ? sel.options.length : 0, chips: document.querySelectorAll('.character-roster .char-chip').length })
    })()`)
    const cast = JSON.parse(castInfo)
    check('chat has a cast list beside the character chips', cast.options >= 2 && cast.chips > 0, castInfo)
    await fillInput(`document.querySelector('.cast-name')`, 'The Narrator')
    await sleep(150)
    await evaluate(`document.querySelector('.cast-picker .secondary').click()`)
    const typedName = await evaluate(`document.querySelector('.chat-panel h3')?.textContent ?? ''`)
    check('a typed character name starts a chat with that name', typedName === 'The Narrator', typedName)
    const pickedName = await evaluate(`(() => {
      const sel = document.querySelector('.cast-select')
      const opt = sel.options[1]
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
      setter.call(sel, opt.value)
      sel.dispatchEvent(new Event('change', { bubbles: true }))
      return opt.value
    })()`)
    await sleep(300)
    const pickedHeader = await evaluate(`document.querySelector('.chat-panel h3')?.textContent ?? ''`)
    check('choosing a character from the cast list switches the chat', pickedHeader === pickedName && Boolean(pickedName), `${pickedName} -> ${pickedHeader}`)

    // About this scene: real model reply about the current scene.
    const beforeScene = await evaluate(`document.querySelectorAll('.bubble.assistant .bubble-text').length`)
    await evaluate(`document.querySelector('.scene-ask').click()`)
    const sceneReply = await waitFor(async () => {
      const count = await evaluate(`document.querySelectorAll('.bubble.assistant .bubble-text').length`)
      const pending = await evaluate(`Boolean(document.querySelector('.typing'))`)
      if (count <= beforeScene || pending) return null
      return await evaluate(`(() => { const bubbles = [...document.querySelectorAll('.bubble.assistant .bubble-text')]; return bubbles[bubbles.length - 1]?.textContent ?? '' })()`)
    }, 120000, 700)
    if (!sceneReply) console.log('--- UI text while waiting for scene reply ---', (await bodyText()).split('\n').slice(-12).join(' | '))
    check('About this scene returns a reply from the real model', Boolean(sceneReply && sceneReply.trim()), sceneReply ? sceneReply.slice(0, 100).replace(/\n/g, ' / ') : 'none')
    if (sceneReply) {
      const sceneLines = sceneReply.split('\n').filter((line) => line.trim().length > 0)
      check('scene reply respects the 3-line limit', sceneLines.length <= 3, `${sceneLines.length} line(s)`)
    }
    const sceneUser = await evaluate(`(() => { const bubbles = [...document.querySelectorAll('.bubble.user .bubble-text')]; return bubbles[bubbles.length - 1]?.textContent ?? '' })()`)
    check('scene question appears in the chat', sceneUser.includes('What is happening in this scene right now?'), sceneUser.slice(0, 60))

    // Chat history search filters the visible bubbles.
    await fillInput(`document.querySelector('.chat-search input')`, 'What is happening')
    await sleep(250)
    const searchState = await evaluate(`(() => {
      const list = document.querySelector('.chat-list')
      return JSON.stringify({
        count: document.querySelector('.chat-search-count')?.textContent ?? '',
        bubbles: list ? [...list.children].filter((el) => el.classList.contains('bubble')).length : 0
      })
    })()`)
    const searchParsed = JSON.parse(searchState)
    const searchNumber = Number((/^(\d+)/.exec(searchParsed.count) ?? [])[1] ?? -1)
    const visibleMatchTexts = await evaluate(`[...document.querySelectorAll('.chat-list .bubble')].map((b) => b.querySelector('.bubble-text')?.textContent ?? '')`)
    check(
      'chat search filters the history to matching messages',
      searchNumber >= 1 && searchParsed.bubbles === searchNumber && visibleMatchTexts.every((t) => t.toLowerCase().includes('what is happening')),
      searchState
    )
    await fillInput(`document.querySelector('.chat-search input')`, 'zzzz-not-in-chat')
    await sleep(200)
    const noMatch = await evaluate(`document.querySelector('.chat-search-empty')?.textContent ?? ''`)
    check('chat search shows an empty state for no matches', noMatch.includes('No messages match'), noMatch.slice(0, 60))
    await fillInput(`document.querySelector('.chat-search input')`, '')
    await sleep(200)

    // Compare: one question goes to two characters, both replies sit side by side.
    const compareReady = await evaluate(`(() => ({ toggle: Boolean(document.querySelector('.compare-toggle')), cards: document.querySelectorAll('.character-roster .char-chip').length }))()`)
    await evaluate(`document.querySelector('.compare-toggle').click()`)
    const compareBar = await waitFor(() => evaluate(`Boolean(document.querySelector('.compare-bar .compare-select'))`), 3000)
    const compareTarget = await evaluate(`document.querySelector('.compare-select')?.value ?? ''`)
    check('compare mode lets the user pick a second character', Boolean(compareReady.toggle) && Boolean(compareBar) && Boolean(compareTarget), compareTarget)
    const compareQuestion = 'What do you want most?'
    await fillInput(`document.querySelector('.chat-input textarea')`, compareQuestion)
    await sleep(200)
    await evaluate(`document.querySelector('.chat-input button[type="submit"]').click()`)
    const compareDone = await waitFor(async () => {
      const info = await evaluate(`(() => {
        const cols = [...document.querySelectorAll('.compare-result .compare-col')]
        return JSON.stringify({
          n: cols.length,
          typing: document.querySelectorAll('.compare-result .typing').length,
          texts: cols.map((c) => c.querySelector('.bubble-text')?.textContent ?? '')
        })
      })()`)
      const parsed = JSON.parse(info)
      return parsed.n === 2 && parsed.typing === 0 && parsed.texts.every((t) => t.trim().length > 0) ? parsed : null
    }, 120000, 700)
    if (!compareDone) console.log('--- UI text while waiting for compare ---', (await bodyText()).split('\n').slice(-10).join(' | '))
    check(
      'Compare asks both characters and shows two replies',
      Boolean(compareDone),
      compareDone ? compareDone.texts.map((t) => t.slice(0, 45).replace(/\n/g, ' / ')).join(' || ') : 'none'
    )
    const compareQ = await evaluate(`document.querySelector('.compare-q')?.textContent ?? ''`)
    check('compare result shows the shared question', compareQ.includes(compareQuestion), compareQ.slice(0, 70))
    const compareCurrent = await evaluate(`document.querySelector('.chat-panel h3')?.textContent ?? ''`)
    const compareHistories = await evaluate(`Promise.all([window.persona.chatHistory(${JSON.stringify(compareCurrent)}), window.persona.chatHistory(${JSON.stringify(compareTarget)})]).then((lists) => lists.map((h) => h.length))`)
    check(
      'compare replies are saved to both chat histories',
      Array.isArray(compareHistories) && compareHistories.length === 2 && compareHistories.every((n) => n >= 2),
      compareHistories?.join(' / ') ?? 'none'
    )
    await evaluate(`document.querySelector('.compare-toggle').click()`)
    const compareOff = await waitFor(() => evaluate(`!document.querySelector('.compare-bar')`), 3000)
    check('compare mode can be turned off again', Boolean(compareOff))

    // Talk to the film: real ratings card and a real model answer from the film.
    await evaluate(`document.querySelector('.movie-tab').click()`)
    const movieModeOn = await waitFor(() => evaluate(`Boolean(document.querySelector('.chat-panel.movie-mode'))`), 5000)
    check('The Film tab opens the film chat', Boolean(movieModeOn))
    const movieFactsLoaded = await waitFor(async () => {
      const info = await evaluate(`(() => ({
        chips: [...document.querySelectorAll('.movie-facts .rating-chip')].map((el) => el.textContent.replace(/\\s+/g, ' ').trim()),
        loading: Boolean(document.querySelector('.movie-facts .facts-loading')),
        missing: Boolean(document.querySelector('.movie-facts .facts-missing'))
      }))()`)
      return !info.loading && info.chips.length >= 3 ? info : null
    }, 90000, 700)
    const movieChips = movieFactsLoaded?.chips.join(' | ') ?? ''
    check(
      'film tab shows real IMDb, Rotten Tomatoes and Metacritic ratings',
      Boolean(movieFactsLoaded) &&
        /IMDb 7\.4\/10/.test(movieChips) &&
        /RT 95% · 82% audience/.test(movieChips) &&
        /Metacritic 85\/100/.test(movieChips),
      movieChips
    )
    const movieExtras = await evaluate(`(() => ({
      cast: document.querySelector('.movie-facts .facts-cast')?.textContent ?? '',
      sources: document.querySelector('.movie-facts .facts-sources')?.textContent ?? '',
      quick: document.querySelectorAll('.movie-quick-asks .movie-quick-ask').length,
      usage: document.querySelector('.movie-usage')?.textContent ?? '',
      fullActive: Boolean(document.querySelector('.movie-length-full.active')),
      shortButton: Boolean(document.querySelector('.movie-length-short')),
      layoutButton: Boolean(document.querySelector('.chat-layout-toggle'))
    }))()`)
    check(
      'film card shows Letterboxd, cast, sources and update time',
      /Letterboxd 3\.83\/5/.test(movieChips) &&
        movieExtras.cast.includes('Benedict Cumberbatch') &&
        movieExtras.sources.includes('Letterboxd') &&
        movieExtras.sources.includes('updated'),
      `${movieExtras.cast.slice(0, 40)} | ${movieExtras.sources.slice(0, 90)}`
    )
    check(
      'film chat has quick asks, Short/Full switch, layout button and token counter',
      movieExtras.quick === 5 &&
        movieExtras.fullActive &&
        movieExtras.shortButton &&
        movieExtras.layoutButton &&
        /\d/.test(movieExtras.usage) &&
        /tokens/.test(movieExtras.usage),
      `quick=${movieExtras.quick} usage=${movieExtras.usage}`
    )
    const moviePrompt = await evaluate(`window.persona.previewMoviePrompt()`)
    const transcriptPart = moviePrompt.split('Your transcript')[1] ?? ''
    check(
      'film prompt includes fetched ratings, Letterboxd, timestamp rule and the transcript',
      moviePrompt.includes('IMDb: 7.4/10 from') &&
        moviePrompt.includes('Tomatometer 95%') &&
        moviePrompt.includes('Metascore 85/100') &&
        moviePrompt.includes('Letterboxd: 3.83/5 from') &&
        moviePrompt.includes('[hh:mm:ss]') &&
        transcriptPart.includes('[00:00:') &&
        transcriptPart.includes('\n'),
      moviePrompt.split('\n').filter((line) => /IMDb:|Tomatometer|Metascore|Letterboxd:/.test(line)).join(' || ').slice(0, 220)
    )
    const movieQuestion = 'In one short sentence: what is the IMDb rating and the Rotten Tomatoes score? Then name one short moment from the transcript with its timestamp in the form [hh:mm:ss].'
    const beforeMovieReply = await evaluate(`document.querySelectorAll('.chat-list .bubble.assistant .bubble-text').length`)
    await fillInput(`document.querySelector('.chat-input.movie-input textarea')`, movieQuestion)
    await sleep(200)
    await evaluate(`document.querySelector('.chat-input.movie-input button[type="submit"]').click()`)
    const movieReply = await waitFor(async () => {
      const count = await evaluate(`document.querySelectorAll('.chat-list .bubble.assistant .bubble-text').length`)
      const pending = await evaluate(`Boolean(document.querySelector('.chat-list .typing'))`)
      if (count <= beforeMovieReply || pending) return null
      return await evaluate(`(() => { const bubbles = [...document.querySelectorAll('.chat-list .bubble.assistant .bubble-text')]; return bubbles[bubbles.length - 1]?.textContent ?? '' })()`)
    }, 120000, 700)
    if (!movieReply) console.log('--- UI text while waiting for film reply ---', (await bodyText()).split('\n').slice(-10).join(' | '))
    check(
      'the film answers with the real ratings from the model',
      Boolean(movieReply) && movieReply.includes('7.4') && movieReply.includes('95'),
      movieReply ? movieReply.slice(0, 140).replace(/\n/g, ' / ') : 'none'
    )
    const movieHistoryLen = await evaluate(`window.persona.movieHistory().then((h) => h.length)`)
    check('film conversation is saved in its own history', Number(movieHistoryLen) >= 2, String(movieHistoryLen))
    // Quick-ask chip: Best moment asks for a timestamp, which must become a seek button.
    const bubblesBeforeQuick = await evaluate(`document.querySelectorAll('.chat-list .bubble.assistant .bubble-text').length`)
    await evaluate(`[...document.querySelectorAll('.movie-quick-ask')].find((b) => b.textContent.trim() === 'Best moment')?.click()`)
    const quickReply = await waitFor(async () => {
      const count = await evaluate(`document.querySelectorAll('.chat-list .bubble.assistant .bubble-text').length`)
      const pending = await evaluate(`Boolean(document.querySelector('.chat-list .typing'))`)
      if (count <= bubblesBeforeQuick || pending) return null
      return await evaluate(`(() => { const bubbles = [...document.querySelectorAll('.chat-list .bubble.assistant .bubble-text')]; return bubbles[bubbles.length - 1]?.textContent ?? '' })()`)
    }, 120000, 700)
    check(
      'quick ask Best moment sends the question and gets a film reply',
      Boolean(quickReply),
      quickReply ? quickReply.slice(0, 90).replace(/\n/g, ' / ') : 'none'
    )
    const quickTimes = await evaluate(`[...document.querySelectorAll('.chat-list .bubble.assistant .bubble-time')].map((b) => b.textContent.trim())`)
    if (quickTimes.length > 0) {
      const timeBeforeSeek = await evaluate(`document.querySelector('.controls .time')?.textContent ?? ''`)
      await evaluate(`document.querySelector('.chat-list .bubble.assistant .bubble-time')?.click()`)
      const seekWorked = await waitFor(async () => {
        const now = await evaluate(`document.querySelector('.controls .time')?.textContent ?? ''`)
        return now && now !== timeBeforeSeek ? now : null
      }, 6000)
      check(
        'timestamp in the film answer is a button that seeks the video',
        Boolean(seekWorked),
        `${quickTimes.join(', ')} | ${String(timeBeforeSeek).replace(/\s+/g, ' ').trim()} -> ${String(seekWorked).replace(/\s+/g, ' ').trim()}`
      )
    } else {
      console.log('timestamp button check skipped: the Best moment reply had no [hh:mm:ss] timestamp')
    }
    const usageAfterMovie = await evaluate(`window.persona.usage()`)
    check(
      'film chat tokens are counted under the movie kind',
      Number(usageAfterMovie?.tokensByKind?.movie?.prompt ?? 0) > 0 &&
        Number(usageAfterMovie?.tokensByKind?.movie?.completion ?? 0) > 0,
      JSON.stringify(usageAfterMovie?.tokensByKind?.movie ?? null)
    )
    const movieUsageText = await waitFor(async () => {
      const text = await evaluate(`document.querySelector('.movie-usage')?.textContent ?? ''`)
      return /≈\s*[1-9]/.test(text) ? text.trim() : null
    }, 5000)
    check('token counter in the film footer updates after a reply', Boolean(movieUsageText), String(movieUsageText))

    // Pick a film by hand: search IMDb, pick Breaking Bad, then reset.
    await evaluate(`document.querySelector('.movie-link-toggle').click()`)
    const linkBoxOpen = await waitFor(() => evaluate(`Boolean(document.querySelector('.movie-link-input'))`), 3000)
    await fillInput(`document.querySelector('.movie-link-input')`, 'Breaking Bad')
    await evaluate(`document.querySelector('.movie-link-search').click()`)
    const linkResultCount = await waitFor(() => evaluate(`document.querySelectorAll('.movie-link-result').length`), 15000, 400)
    check(
      'manual film picker searches IMDb and lists matches',
      Boolean(linkBoxOpen) && linkResultCount > 0,
      `${linkResultCount} results`
    )
    const linkTexts = await evaluate(`[...document.querySelectorAll('.movie-link-result')].map((el) => el.textContent.trim())`)
    const pickedLink = await evaluate(`(() => {
      const btns = [...document.querySelectorAll('.movie-link-result')]
      const clean = (el) => el.textContent.trim()
      const btn = btns.find((el) => clean(el).startsWith('Breaking Bad') && clean(el).includes('2008'))
      if (!btn) return ''
      btn.click()
      return clean(btn)
    })()`)
    const linkedFacts = await waitFor(async () => {
      const info = await evaluate(`(() => ({
        chips: [...document.querySelectorAll('.movie-facts .rating-chip')].map((el) => el.textContent.trim()).join(' | '),
        reset: Boolean(document.querySelector('.movie-link-reset'))
      }))()`)
      return /IMDb 9\.5\/10/.test(info.chips) ? info : null
    }, 90000, 700)
    check(
      'picking a title by hand loads that title\u2019s real ratings',
      Boolean(pickedLink) && Boolean(linkedFacts) && linkedFacts.reset,
      pickedLink ? `${pickedLink} | ${linkedFacts?.chips.slice(0, 110) ?? 'none'}` : `not found in: ${Array.isArray(linkTexts) ? linkTexts.join(' / ') : String(linkTexts)}`
    )
    await evaluate(`document.querySelector('.movie-link-reset')?.click()`)
    const restoredFacts = await waitFor(async () => {
      const info = await evaluate(`(() => ({
        chips: [...document.querySelectorAll('.movie-facts .rating-chip')].map((el) => el.textContent.trim()).join(' | '),
        reset: Boolean(document.querySelector('.movie-link-reset'))
      }))()`)
      return /IMDb 7\.4\/10/.test(info.chips) && /Letterboxd 3\.83\/5/.test(info.chips) && !info.reset ? info : null
    }, 90000, 700)
    check(
      'Automatic match restores the original film ratings',
      Boolean(restoredFacts),
      restoredFacts?.chips.slice(0, 140) ?? 'none'
    )

    // Layout button: float the chat over the video and dock it again.
    const layoutBefore = await evaluate(`Boolean(document.querySelector('.workspace.chat-overlay-mode'))`)
    await evaluate(`document.querySelector('.chat-layout-toggle').click()`)
    const overlayOn = await waitFor(() => evaluate(`Boolean(document.querySelector('.workspace.chat-overlay-mode')) && Boolean(document.querySelector('.chat-panel.is-overlay'))`), 5000)
    check('layout button floats the chat over the video', !layoutBefore && Boolean(overlayOn))
    await evaluate(`document.querySelector('.chat-layout-toggle').click()`)
    const overlayOff = await waitFor(() => evaluate(`!document.querySelector('.workspace.chat-overlay-mode') && !document.querySelector('.chat-panel.is-overlay')`), 5000)
    check('layout button docks the chat beside the video again', Boolean(overlayOff))

    // Film-chat shortcut: V opens the film tab and focuses its box.
    await evaluate(`document.querySelector('.chat-panel .panel-head button[title="Close chat"]').click()`)
    const chatClosed = await waitFor(() => evaluate(`!document.querySelector('.chat-panel')`), 4000)
    await sleep(250)
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v' }))`)
    const movieFocused = await waitFor(async () => {
      const info = await evaluate(`(() => ({
        movieMode: Boolean(document.querySelector('.chat-panel.movie-mode')),
        focused: document.activeElement === document.querySelector('.movie-input textarea')
      }))()`)
      return info.movieMode && info.focused ? info : null
    }, 6000, 200)
    check(
      'V opens the film chat and puts the cursor in the film box',
      Boolean(chatClosed) && Boolean(movieFocused),
      `closed=${Boolean(chatClosed)} focused=${Boolean(movieFocused)}`
    )
    await evaluate(`document.querySelector('.characters-tab').click()`)
    const backToCharacters = await waitFor(() => evaluate(`Boolean(document.querySelector('.character-roster'))`), 5000)
    check('switching back shows the character roster again', Boolean(backToCharacters))

    // Subtitle timing keys [ and ]: shift and save per film.
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ']' }))`)
    const delayToast1 = await waitFor(async () => { const t = await bodyText(); return t.includes('Subtitle delay: +0.5 s') ? t : null }, 5000)
    check('] key delays subtitles by 0.5 s', Boolean(delayToast1))
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ']' }))`)
    const delayToast2 = await waitFor(async () => { const t = await bodyText(); return t.includes('Subtitle delay: +1.0 s') ? t : null }, 5000)
    check('second ] press reaches +1.0 s', Boolean(delayToast2))
    let savedDelay = null
    try {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(path.join(dataDir, 'db', 'cinetalk.db'), { readOnly: true })
      const row = db.prepare('SELECT sub_delay FROM subtitle_bindings ORDER BY updated_at DESC LIMIT 1').get()
      savedDelay = row?.sub_delay ?? null
      db.close()
    } catch (error) {
      savedDelay = `error: ${error.message}`
    }
    check('subtitle delay is saved for this film', Math.abs(Number(savedDelay) - 1) < 0.01, String(savedDelay))
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '[' }))`)
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '[' }))`)
    const delayBack = await waitFor(async () => { const t = await bodyText(); return t.includes('Subtitle delay: 0.0 s') ? t : null }, 5000)
    check('[ key moves the delay back to zero', Boolean(delayBack))

    // Subtitle matches picker: clean title, year and language in the list.
    await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '⌕ Matches').click()`)
    const matchOpen = await waitFor(() => evaluate(`Boolean(document.querySelector('.modal.matches'))`), 90000, 500)
    const matchInfoRaw = await evaluate(`(() => {
      const m = document.querySelector('.modal.matches')
      return JSON.stringify({
        query: m?.querySelector('.match-query strong')?.textContent ?? '',
        lang: m?.querySelector('.match-lang')?.textContent ?? '',
        rows: m?.querySelectorAll('.match-row').length ?? 0,
        meta: m?.querySelector('.match-meta')?.textContent ?? '',
        text: m?.innerText ?? ''
      })
    })()`)
    const mi = JSON.parse(matchInfoRaw)
    console.log('matches modal:', JSON.stringify({ query: mi.query, lang: mi.lang, rows: mi.rows, meta: mi.meta.trim() }))
    check(
      'Matches opens the picker with the clean film title and language',
      Boolean(matchOpen) && mi.query.includes('The Wonderful Story of Henry Sugar') && mi.lang === 'EN',
      `${mi.query} / ${mi.lang}`
    )
    check(
      'match list shows results with year, language and download counts',
      mi.rows > 0 && /downloads/i.test(mi.meta) && mi.meta.includes('EN'),
      `${mi.rows} rows: ${mi.meta.trim().slice(0, 90)}`
    )
    await evaluate(`document.querySelector('.modal.matches .modal-head .ghost').click()`)
    await waitFor(() => evaluate(`!document.querySelector('.modal.matches')`), 4000)

    // Resume position: save a position, reopen the same film, it resumes.
    await evaluate(`window.persona.command('seek', 600)`)
    await evaluate(`window.persona.command('play')`)
    await sleep(6200)
    await evaluate(`window.persona.command('toggle-pause')`)
    await sleep(400)
    const savedPos = await evaluate(`(async () => { const lib = await window.persona.library(); return lib[0]?.position ?? 0 })()`)
    check('playback position is saved to the library', savedPos >= 590 && savedPos <= 700, String(savedPos))
    await evaluate(`document.querySelector('.playlist .panel-head-actions button')?.click()`)
    await sleep(600)
    const libMeta = await evaluate(`[...document.querySelectorAll('.playlist-meta')].map((e) => e.textContent).join(' | ')`)
    check('library list shows the resume time', /Resume \d\d:\d\d:\d\d/.test(libMeta), libMeta.slice(0, 100))
    await evaluate(`window.persona.openMedia(${JSON.stringify(video)})`)
    const resumedToast = await waitFor(async () => { const t = await bodyText(); return t.includes('Resumed at') ? t : null }, 20000)
    await sleep(800)
    const resumedTime = await evaluate(`document.querySelector('.controls .time')?.textContent ?? ''`)
    const resumedSeconds = (() => {
      const m = /(\d\d):(\d\d):(\d\d)/.exec(resumedTime)
      return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0
    })()
    check(
      'reopening the film resumes near the saved position',
      Boolean(resumedToast) && Math.abs(resumedSeconds - savedPos) < 20,
      `${resumedTime.replace(/\s+/g, ' ').trim()} vs saved ${Number(savedPos).toFixed(1)}`
    )

    // Dropped subtitle file path (same handler as drag and drop).
    const dropSrt = path.join(os.tmpdir(), `cinetalk-drop-${Date.now()}.srt`)
    fs.writeFileSync(
      dropSrt,
      '1\n00:00:01,000 --> 00:00:03,000\nAlice: Hello there.\n\n2\n00:00:04,000 --> 00:00:06,000\nBob: Hi Alice.\n\n3\n00:00:07,000 --> 00:00:09,000\nAlice: How are you?\n',
      'utf8'
    )
    await evaluate(`window.confirm = () => true`)
    const imported = await evaluate(`window.persona.importSubtitle(${JSON.stringify(dropSrt)})`)
    check(
      'dropped subtitle file loads through the import path',
      Boolean(imported?.ok) && String(imported.path).includes(path.basename(dropSrt)),
      imported?.message ?? 'none'
    )
    fs.rmSync(dropSrt, { force: true })

    // Script panel search: match count and previous / next buttons.
    await waitFor(async () => {
      const doc = await evaluate(`window.persona.getScript()`).catch(() => null)
      return doc && doc.cues?.length === 3 ? doc : null
    }, 60000, 500)
    await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '¶ Script').click()`)
    const scriptPanelOpen = await waitFor(() => evaluate(`Boolean(document.querySelector('.script-panel'))`), 4000)
    check('Script panel opens from the controls', Boolean(scriptPanelOpen))
    await fillInput(`document.querySelector('.script-filters input')`, 'o')
    await sleep(250)
    const match1 = await evaluate(`document.querySelector('.search-count')?.textContent ?? ''`)
    check('script search shows the match count', match1.trim() === '1 / 2', match1)
    await evaluate(`document.querySelector('.script-search-nav .search-next').click()`)
    await sleep(200)
    const match2 = await evaluate(`document.querySelector('.search-count')?.textContent ?? ''`)
    const focusedText = await evaluate(`document.querySelector('.script-line.focused .line-text')?.textContent ?? ''`)
    check('next match moves to the second match', match2.trim() === '2 / 2' && focusedText.includes('How are you'), `${match2} | ${focusedText.slice(0, 40)}`)
    await evaluate(`document.querySelector('.script-search-nav .search-prev').click()`)
    await sleep(200)
    const match3 = await evaluate(`document.querySelector('.search-count')?.textContent ?? ''`)
    check('previous match goes back to the first match', match3.trim() === '1 / 2', match3)
    await fillInput(`document.querySelector('.script-filters input')`, '')
    await evaluate(`document.querySelector('.script-panel .panel-head .ghost.small').click()`)
    await waitFor(() => evaluate(`!document.querySelector('.script-panel')`), 3000)

    // Dual subtitles: add a second track, show the pill, then remove it.
    const secondSrt = path.join(os.tmpdir(), `cinetalk-second-${Date.now()}.srt`)
    fs.writeFileSync(secondSrt, '1\n00:00:01,000 --> 00:00:03,000\nSecond track line.\n', 'utf8')
    const dual = await evaluate(`window.persona.setSecondarySubtitle(${JSON.stringify(secondSrt)})`)
    check(
      'second subtitle attaches as a dual track',
      Boolean(dual?.ok) && dual.fileName === path.basename(secondSrt),
      dual?.message ?? 'none'
    )
    const dualPill = await waitFor(() => evaluate(`document.querySelector('.dual-pill')?.textContent?.trim() ?? ''`), 4000)
    const dualTitle = await evaluate(`document.querySelector('.dual-pill')?.getAttribute('title') ?? ''`)
    check('player shows the Dual: ON pill', dualPill.includes('Dual: ON'), String(dualPill))
    check(
      'dual pill names the second subtitle and replaces the add button',
      dualTitle.includes(path.basename(secondSrt)) && !(await evaluate(`Boolean(document.querySelector('.dual-btn'))`)),
      dualTitle.slice(0, 80)
    )
    await evaluate(`window.persona.clearSecondarySubtitle()`)
    const dualGone = await waitFor(() => evaluate(`Boolean(document.querySelector('.dual-btn')) && !document.querySelector('.dual-pill')`), 4000)
    check('clearing the second subtitle brings back the Second sub button', Boolean(dualGone))
    fs.rmSync(secondSrt, { force: true })

    // Exact subtitle timing dialog.
    await evaluate(`document.querySelector('.timing-btn').click()`)
    const timingOpen = await waitFor(() => evaluate(`Boolean(document.querySelector('.modal.timing'))`), 3000)
    check('timing button opens the subtitle timing dialog', Boolean(timingOpen))
    await fillInput(`document.querySelector('.timing-input')`, '1.5')
    await sleep(150)
    await evaluate(`document.querySelector('.timing-apply').click()`)
    await waitFor(() => evaluate(`!document.querySelector('.modal.timing')`), 4000)
    await waitFor(() => evaluate(`(document.querySelector('.timing-btn')?.textContent ?? '').includes('1.5')`), 4000)
    let exactDelay = null
    try {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(path.join(dataDir, 'db', 'cinetalk.db'), { readOnly: true })
      const row = db.prepare('SELECT sub_delay FROM subtitle_bindings ORDER BY updated_at DESC LIMIT 1').get()
      exactDelay = row?.sub_delay ?? null
      db.close()
    } catch (error) {
      exactDelay = `error: ${error.message}`
    }
    check('manual timing saves the exact delay for this film', Math.abs(Number(exactDelay) - 1.5) < 0.01, String(exactDelay))
    await evaluate(`document.querySelector('.timing-btn').click()`)
    await waitFor(() => evaluate(`Boolean(document.querySelector('.modal.timing'))`), 3000)
    const timingValue = await evaluate(`document.querySelector('.timing-input')?.value ?? ''`)
    check('timing dialog opens with the saved delay', timingValue === '1.5', timingValue)
    await evaluate(`document.querySelector('.timing-reset').click()`)
    await evaluate(`document.querySelector('.timing-apply').click()`)
    await waitFor(() => evaluate(`!document.querySelector('.modal.timing')`), 4000)
    let exactDelayZero = null
    try {
      const { DatabaseSync } = await import('node:sqlite')
      const db = new DatabaseSync(path.join(dataDir, 'db', 'cinetalk.db'), { readOnly: true })
      const row = db.prepare('SELECT sub_delay FROM subtitle_bindings ORDER BY updated_at DESC LIMIT 1').get()
      exactDelayZero = row?.sub_delay ?? null
      db.close()
    } catch (error) {
      exactDelayZero = `error: ${error.message}`
    }
    check('Reset to 0 sets the delay back to zero', Math.abs(Number(exactDelayZero)) < 0.01, String(exactDelayZero))

    // Speed keys + and -.
    const speedBefore = await evaluate(`document.querySelector('.controls-right .select-group select')?.value ?? ''`)
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }))`)
    const speedUp = await waitFor(async () => {
      const v = await evaluate(`document.querySelector('.controls-right .select-group select')?.value ?? ''`)
      const t = await bodyText()
      return v !== speedBefore && t.includes('Speed: 1.25×') ? v : null
    }, 5000)
    check('+ key speeds up playback', speedUp === '1.25', `${speedBefore} -> ${speedUp}`)
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }))`)
    const speedBack = await waitFor(async () => {
      const v = await evaluate(`document.querySelector('.controls-right .select-group select')?.value ?? ''`)
      const t = await bodyText()
      return v === '1' && t.includes('Speed: 1×') ? v : null
    }, 5000)
    check('- key slows playback back to 1x', Boolean(speedBack), `1.25 -> ${speedBack}`)

    // Add folder: every video in the folder joins the library.
    const folderDir = path.join(os.tmpdir(), `cinetalk-folder-${Date.now()}`)
    fs.mkdirSync(folderDir, { recursive: true })
    fs.writeFileSync(path.join(folderDir, 'Folder Film One (2020).mp4'), 'dummy video one')
    fs.writeFileSync(path.join(folderDir, 'Folder Film Two (2021).mp4'), 'dummy video two two')
    const folderResult = await evaluate(`window.persona.addLibraryFolder(${JSON.stringify(folderDir)})`)
    check(
      'Add folder scans the folder and adds its videos',
      Boolean(folderResult?.ok) && folderResult.added === 2 && folderResult.total === 2,
      folderResult?.message ?? 'none'
    )
    const libraryAfterFolder = await waitFor(async () => {
      const lib = await evaluate(`window.persona.library()`)
      return Array.isArray(lib) && lib.some((e) => e.path.includes('Folder Film One')) ? lib : null
    }, 5000)
    const playlistHasFolder = await waitFor(async () => (await bodyText()).includes('Folder Film One'), 5000)
    check('library and playlist show films added from a folder', Boolean(libraryAfterFolder) && Boolean(playlistHasFolder))
    fs.rmSync(folderDir, { recursive: true, force: true })

    // Backup import, clear all chats, copy log and unsaved-change warning.
    const countChatRows = async () => {
      try {
        const { DatabaseSync } = await import('node:sqlite')
        const db = new DatabaseSync(path.join(dataDir, 'db', 'cinetalk.db'), { readOnly: true })
        const row = db.prepare('SELECT count(*) AS n FROM chats').get()
        db.close()
        return row?.n ?? 0
      } catch {
        return -1
      }
    }
    const restorePath = path.join(os.tmpdir(), `cinetalk-restore-${Date.now()}.db`)
    const exported = await evaluate(`window.persona.exportBackup(${JSON.stringify(restorePath)})`)
    check('backup export writes a restore file', Boolean(exported?.ok) && fs.existsSync(restorePath), exported?.message ?? 'none')
    const chatRowsBefore = await countChatRows()
    await evaluate(`document.querySelector('button[title="Settings"]').click()`)
    await waitFor(() => evaluate(`Boolean(document.querySelector('.modal.settings'))`), 5000)
    const extraButtons = await evaluate(`(() => { const m = document.querySelector('.modal.settings'); return JSON.stringify({ clear: Boolean(m?.querySelector('.clear-chats')), import: Boolean(m?.querySelector('.import-backup')), copy: Boolean(m?.querySelector('.copy-log')) }) })()`)
    check('settings has clear chats, import backup and copy log buttons', JSON.parse(extraButtons).clear && JSON.parse(extraButtons).import && JSON.parse(extraButtons).copy, extraButtons)
    await evaluate(`window.__confirmMsg = null; window.confirm = (m) => { window.__confirmMsg = m; return true }`)
    await evaluate(`document.querySelector('.modal.settings .clear-chats').click()`)
    const chatsCleared = await waitFor(async () => {
      const t = await evaluate(`document.querySelector('.modal.settings .chats-note')?.textContent ?? ''`)
      return t.includes('All chat history cleared') ? t : null
    }, 5000)
    const chatRowsAfter = await countChatRows()
    check(
      'Clear all chats removes saved conversations',
      Boolean(chatsCleared) && chatRowsBefore > 0 && chatRowsAfter === 0,
      `${chatRowsBefore} -> ${chatRowsAfter}`
    )
    await sleep(400)
    const bubblesAfterClear = await evaluate(`document.querySelectorAll('.chat-list .bubble').length`)
    check('chat panel empties after Clear all chats', bubblesAfterClear === 0, String(bubblesAfterClear))
    const importedBackup = await evaluate(`window.persona.importBackup(${JSON.stringify(restorePath)})`)
    const rowsRestored = await waitFor(async () => {
      const n = await countChatRows()
      return n === chatRowsBefore ? n : null
    }, 5000)
    check(
      'Import backup restores the chats database',
      Boolean(importedBackup?.ok) && rowsRestored === chatRowsBefore,
      `${chatRowsBefore} -> ${chatRowsAfter} -> ${rowsRestored}`
    )
    fs.rmSync(restorePath, { force: true })
    await evaluate(`document.querySelector('.modal.settings .copy-log').click()`)
    const logNote = await waitFor(async () => {
      const t = await evaluate(`document.querySelector('.modal.settings .log-note')?.textContent ?? ''`)
      return t.includes('Copied') ? t : null
    }, 4000)
    const logCopyApi = await evaluate(`window.persona.copyLog()`)
    check('Copy log copies the recorded errors', Boolean(logNote) && Boolean(logCopyApi?.ok) && logCopyApi.copied > 0, `${logNote} · copied=${logCopyApi?.copied}`)

    // Unsaved changes warning when closing Settings.
    await evaluate(`(() => { const sel = document.querySelector('.modal.settings .sub-color-select'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(sel, '#7DE3FF'); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await evaluate(`window.__closeAsks = 0; window.confirm = (m) => { window.__closeAsks++; window.__confirmMsg = m; return false }`)
    await evaluate(`[...document.querySelectorAll('.modal.settings button')].find((b) => b.textContent.trim() === 'Cancel').click()`)
    await sleep(300)
    const dirtyState = await evaluate(`(() => ({ modalOpen: Boolean(document.querySelector('.modal.settings')), asks: window.__closeAsks, msg: window.__confirmMsg }))()`)
    check(
      'closing Settings with unsaved changes asks first',
      dirtyState.modalOpen && dirtyState.asks === 1 && dirtyState.msg === 'You have unsaved settings changes. Close without saving?',
      JSON.stringify(dirtyState)
    )
    await evaluate(`(() => { const sel = document.querySelector('.modal.settings .sub-color-select'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(sel, '#FFD27D'); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await evaluate(`window.__closeAsks = 0; window.confirm = () => { window.__closeAsks++; return false }`)
    await evaluate(`[...document.querySelectorAll('.modal.settings button')].find((b) => b.textContent.trim() === 'Cancel').click()`)
    const cleanClose = await waitFor(() => evaluate(`!document.querySelector('.modal.settings')`), 3000)
    check(
      'closing Settings without changes does not ask',
      Boolean(cleanClose) && (await evaluate(`window.__closeAsks`)) === 0
    )
  }

  const finalText = await bodyText()
  check('film still open at the end', finalText.includes('TheWonderfulStoryofHenrySugar'))
  if (!osKey) {
    check('still no script with no subtitle (gating holds)', finalText.includes('No subtitle loaded'))
  }

  const windowStateBefore = await evaluate(`window.persona.getSettings().then((s) => s.windowState ?? null)`)
  check(
    'settings exposes the saved window size',
    Boolean(windowStateBefore) && windowStateBefore.width >= 1080 && windowStateBefore.height >= 660,
    JSON.stringify(windowStateBefore)
  )
  void evaluate(`window.persona.close()`).catch(() => undefined)
  await sleep(1500)
  let savedWindowState = null
  try {
    savedWindowState = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).windowState ?? null
  } catch {
    savedWindowState = null
  }
  check(
    'window size and fullscreen state are saved to settings on close',
    Boolean(savedWindowState) &&
      savedWindowState.width >= 1080 &&
      savedWindowState.height >= 660 &&
      savedWindowState.fullscreen === false,
    JSON.stringify(savedWindowState)
  )
} catch (error) {
  check('probe completed without error', false, error.message)
  console.log('--- app log ---')
  console.log(appLog.split('\n').slice(-25).join('\n'))
} finally {
  try {
    ws?.close()
  } catch {
    /* ignore */
  }
  await sleep(500)
  if (child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
  process.exit(failed.length ? 1 : 0)
}
