/** Texts shown when the playback engine (mpv) is missing. Shared by main and renderer. */
export const MPV_MISSING_MESSAGE =
  'Playback engine (mpv) was not found. CineTalk needs mpv to play video. Run "npm run vendor:mpv" or install mpv and put it on PATH, then restart CineTalk.'

export const MPV_INSTALL_STEPS = [
  'Run "npm run vendor:mpv" in the CineTalk folder, or install mpv from mpv.io.',
  'On Windows, make sure vendor/mpv/mpv.exe exists next to the app, or put mpv.exe on PATH.',
  'Restart CineTalk. The status bar then shows "mpv ready".'
]
