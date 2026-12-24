import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

/**
 * Downloads the bundled mpv runtime for Windows into vendor/mpv.
 * Safe to run many times; it does nothing when mpv.exe is already present.
 */
const MPV_VERSION = 'mpv-x86_64-20221218-git-f9d0b0c'
const URL = `https://sourceforge.net/projects/mpv-player-windows/files/64bit/${MPV_VERSION}.7z/download`
const target = path.join('vendor', 'mpv')

if (process.platform !== 'win32') {
  console.log('Bundled mpv is Windows-only. On Linux install the mpv package.')
  process.exit(0)
}

if (fs.existsSync(path.join(target, 'mpv.exe'))) {
  console.log('vendor/mpv/mpv.exe already present')
  process.exit(0)
}

fs.mkdirSync(target, { recursive: true })
const archive = path.join('vendor', 'mpv.7z')

if (!fs.existsSync(archive)) {
  console.log(`downloading ${MPV_VERSION} …`)
  execFileSync('curl', ['-L', '--fail', '-o', archive, URL], { stdio: 'inherit' })
}

const sevenZip = path.join('node_modules', '7zip-bin', 'win', 'x64', '7za.exe')
const extractDir = path.join('vendor', 'mpv-extract')
fs.mkdirSync(extractDir, { recursive: true })
execFileSync(sevenZip, ['x', '-y', `-o${extractDir}`, archive], { stdio: 'inherit' })

for (const name of ['mpv.exe', 'mpv.com', 'd3dcompiler_43.dll']) {
  const from = path.join(extractDir, name)
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(target, name))
}
if (fs.existsSync(path.join(extractDir, 'fonts'))) {
  fs.cpSync(path.join(extractDir, 'fonts'), path.join(target, 'fonts'), { recursive: true })
}

fs.rmSync(extractDir, { recursive: true, force: true })
console.log('vendor/mpv ready')
